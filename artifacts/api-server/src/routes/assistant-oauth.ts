import { Router, type IRouter } from "express";
import rateLimit from "express-rate-limit";
import { ApproveAssistantConnectionBody } from "@workspace/api-zod";
import { requireAuth, type AuthenticatedRequest } from "../middlewares/auth";
import { tokenClaims } from "../lib/assistant-access";
import {
  createConnection, disconnectClient, listConnections, recordTwoFactorApproval, renewConnection,
} from "../lib/assistant-connections";
import { publicMcpUrl, requireMcpEnabled } from "./mcp";

const REQUEST_TIMEOUT_MS = 20_000;
const router: IRouter = Router();
const CHATGPT_CONNECTOR_ORIGIN = "https://chatgpt.com";
const CHATGPT_REDIRECT_PATH = /^\/connector\/oauth\/[A-Za-z0-9_-]+$/;
const CHATGPT_STABLE_REDIRECT_PATH = "/connector_platform_oauth_redirect";

/** Mounted at the site root because the discovery path is fixed by RFC 8414. */
export const assistantOAuthMetadataRouter: IRouter = Router();

// Supabase signs people in and asks for approval. We issue the tokens, so an
// assistant never holds a Supabase login that could reach the rest of the system.
assistantOAuthMetadataRouter.get("/.well-known/oauth-authorization-server", requireMcpEnabled, (_req, res) => {
  const { origin } = publicMcpUrl();
  res.json({
    issuer: origin,
    authorization_endpoint: `${process.env.SUPABASE_URL}/auth/v1/oauth/authorize`,
    token_endpoint: `${origin}/api/oauth/token`,
    registration_endpoint: `${origin}/api/oauth/register`,
    response_types_supported: ["code"],
    grant_types_supported: ["authorization_code", "refresh_token"],
    token_endpoint_auth_methods_supported: ["none"],
    code_challenge_methods_supported: ["S256"],
    scopes_supported: ["email"],
  });
});

function isChatGptRedirect(value: unknown): value is string {
  if (typeof value !== "string") return false;
  try {
    const url = new URL(value);
    return url.origin === CHATGPT_CONNECTOR_ORIGIN
      && url.search === ""
      && url.hash === ""
      && (CHATGPT_REDIRECT_PATH.test(url.pathname) || url.pathname === CHATGPT_STABLE_REDIRECT_PATH);
  } catch {
    return false;
  }
}

const tokenLimiter = rateLimit({
  windowMs: 60_000,
  max: 60,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: "temporarily_unavailable", error_description: "Too many requests. Please try again in a minute." },
});

const registrationLimiter = rateLimit({
  windowMs: 60 * 60_000,
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: "temporarily_unavailable", error_description: "Too many assistant registrations. Please try again later." },
});

/** ChatGPT uses RFC 7591 registration; only its fixed callback host is accepted. */
router.post("/oauth/register", requireMcpEnabled, registrationLimiter, async (req, res): Promise<void> => {
  const input = (req.body ?? {}) as Record<string, unknown>;
  const redirectUris = input.redirect_uris;
  if (!Array.isArray(redirectUris) || redirectUris.length < 1 || redirectUris.length > 5 || !redirectUris.every(isChatGptRedirect)) {
    res.status(400).json({ error: "invalid_redirect_uri", error_description: "Only official ChatGPT connector callbacks are supported" });
    return;
  }
  if (input.token_endpoint_auth_method !== undefined && input.token_endpoint_auth_method !== "none") {
    res.status(400).json({ error: "invalid_client_metadata", error_description: "token_endpoint_auth_method must be none" });
    return;
  }
  if (input.grant_types !== undefined && (
    !Array.isArray(input.grant_types)
    || input.grant_types.some((value) => value !== "authorization_code" && value !== "refresh_token")
  )) {
    res.status(400).json({ error: "invalid_client_metadata", error_description: "Unsupported grant type" });
    return;
  }
  if (input.response_types !== undefined && (
    !Array.isArray(input.response_types)
    || input.response_types.some((value) => value !== "code")
  )) {
    res.status(400).json({ error: "invalid_client_metadata", error_description: "Only the code response type is supported" });
    return;
  }

  const clientName = typeof input.client_name === "string" ? input.client_name.trim().slice(0, 80) : "";
  const response = await fetch(`${process.env.SUPABASE_URL}/auth/v1/admin/oauth/clients`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${process.env.SUPABASE_SERVICE_ROLE_KEY}`,
      apikey: process.env.SUPABASE_SERVICE_ROLE_KEY!,
      "content-type": "application/json",
      accept: "application/json",
    },
    body: JSON.stringify({
      name: clientName || "ChatGPT",
      redirect_uris: redirectUris,
      client_type: "public",
      token_endpoint_auth_method: "none",
    }),
    redirect: "error",
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  }).catch((error: Error) => {
    console.error("[assistant-oauth] ChatGPT client registration failed:", error.message);
    return null;
  });
  if (!response) {
    res.status(503).json({ error: "temporarily_unavailable", error_description: "Client registration is unavailable" });
    return;
  }
  const registered = await response.json().catch(() => null) as Record<string, unknown> | null;
  if (!response.ok || typeof registered?.client_id !== "string") {
    console.error(`[assistant-oauth] Supabase refused ChatGPT client registration (${response.status})`);
    res.status(502).json({ error: "invalid_client_metadata", error_description: "Could not register this assistant client" });
    return;
  }

  res.status(201).set("Cache-Control", "no-store").json({
    client_id: registered.client_id,
    client_id_issued_at: Math.floor(Date.now() / 1000),
    client_name: clientName || "ChatGPT",
    redirect_uris: redirectUris,
    response_types: ["code"],
    grant_types: ["authorization_code", "refresh_token"],
    token_endpoint_auth_method: "none",
  });
});

/** Supabase checks the code, its PKCE proof, the client and the return address. */
async function exchangeWithSupabase(fields: Record<string, string>): Promise<
  { ok: true; userId: string; clientId: string } | { ok: false; status: number; body: Record<string, unknown> }
> {
  const response = await fetch(`${process.env.SUPABASE_URL}/auth/v1/oauth/token`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" },
    body: new URLSearchParams({ grant_type: "authorization_code", ...fields }).toString(),
    redirect: "error",
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  const body = await response.json() as Record<string, unknown>;
  if (!response.ok) return { ok: false, status: response.status, body };
  // Straight from Supabase, so the claims can be trusted. The login itself is dropped here.
  const claims = typeof body.access_token === "string" ? tokenClaims(body.access_token) : null;
  if (typeof claims?.sub !== "string" || claims.client_id !== fields.client_id) throw new Error("unexpected token from Supabase");
  return { ok: true, userId: claims.sub, clientId: fields.client_id };
}

router.post("/oauth/token", requireMcpEnabled, tokenLimiter, async (req, res): Promise<void> => {
  res.set("Cache-Control", "no-store");
  const input = (req.body ?? {}) as Record<string, unknown>;
  const field = (name: string) => (typeof input[name] === "string" ? input[name] as string : "");
  const clientId = field("client_id");
  if (!clientId) { res.status(400).json({ error: "invalid_request", error_description: "client_id is required" }); return; }

  try {
    if (field("grant_type") === "refresh_token") {
      const tokens = await renewConnection(field("refresh_token"), clientId);
      if (!tokens) { res.status(400).json({ error: "invalid_grant" }); return; }
      res.json(tokens);
      return;
    }
    if (field("grant_type") !== "authorization_code") { res.status(400).json({ error: "unsupported_grant_type" }); return; }

    const code = field("code");
    const verifier = field("code_verifier");
    if (!code || !verifier) { res.status(400).json({ error: "invalid_request", error_description: "code and code_verifier are required" }); return; }
    const optional = Object.fromEntries(["redirect_uri", "resource"].map((name) => [name, field(name)]).filter(([, value]) => value));
    const exchanged = await exchangeWithSupabase({ code, code_verifier: verifier, client_id: clientId, ...optional });
    if (!exchanged.ok) { res.status(exchanged.status).json(exchanged.body); return; }
    res.json(await createConnection({ userId: exchanged.userId, clientId: exchanged.clientId, code }));
  } catch (error) {
    console.error("[assistant-oauth] token request failed:", (error as Error).message);
    res.status(503).json({ error: "temporarily_unavailable" });
  }
});

router.post("/assistant-connections/approve", requireMcpEnabled, requireAuth, async (req: AuthenticatedRequest, res): Promise<void> => {
  const parsed = ApproveAssistantConnectionBody.safeParse(req.body);
  if (!parsed.success) { res.status(400).json({ error: "A valid code is required" }); return; }
  if (tokenClaims((req.headers.authorization || "").replace(/^Bearer /, ""))?.aal !== "aal2") {
    res.status(403).json({ error: "Two-factor verification required" });
    return;
  }
  await recordTwoFactorApproval(req.userId!, parsed.data.code);
  res.status(204).send();
});

router.get("/assistant-connections", requireAuth, async (req: AuthenticatedRequest, res): Promise<void> => {
  res.set("Cache-Control", "private, no-store").json({ connections: await listConnections(req.userId!) });
});

router.delete("/assistant-connections/:clientId", requireAuth, async (req: AuthenticatedRequest, res): Promise<void> => {
  await disconnectClient(req.userId!, String(req.params.clientId));
  res.status(204).send();
});

export default router;
