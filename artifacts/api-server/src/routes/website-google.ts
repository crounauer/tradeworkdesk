import crypto from "node:crypto";
import { Router, type IRouter } from "express";
import { decryptToken, encryptToken } from "../lib/accounting/crypto";
import { supabaseAdmin as db } from "../lib/supabase";
import { requireAuth, requirePlanFeature, requireRole, requireTenant, type AuthenticatedRequest } from "../middlewares/auth";
import {
  googleWebsiteScopes as scopes, googleWebsiteProvider as providerOf, googleWebsiteConfig as config,
  websiteForTenant, googleRequest, googleWebsiteAccessToken as accessToken,
  loadGoogleWebsiteConnection as loadConnection, listGoogleWebsiteProperties as listProperties,
  googlePropertyMatchesWebsite as matchesWebsite, type GoogleWebsiteProvider as Provider,
} from "../lib/website-google";

const router: IRouter = Router();

function hashState(state: string): string {
  return crypto.createHash("sha256").update(state).digest("hex");
}

const admin = [requireAuth, requireTenant, requireRole("admin"), requirePlanFeature("website_builder")];

router.get("/website/google/callback", (req, res) => {
  let origin: string;
  try { origin = config().origin; } catch { res.status(503).send("Google integration is not configured."); return; }
  const code = typeof req.query.code === "string" ? req.query.code : "";
  const state = typeof req.query.state === "string" ? req.query.state : "";
  const error = typeof req.query.error === "string" ? req.query.error : "";
  if (code.length > 4000 || state.length > 200 || error.length > 200) { res.status(400).send("Invalid response."); return; }
  const message = JSON.stringify({ type: "website-google-oauth", code, state, error }).replace(/</g, "\\u003c");
  res.set({
    "Cache-Control": "no-store",
    "Referrer-Policy": "no-referrer",
    "Cross-Origin-Opener-Policy": "unsafe-none",
  }).type("html").send(
    `<!doctype html><title>Google connection</title><p>You can close this window and return to TradeWorkDesk.</p><script>if(window.opener){window.opener.postMessage(${message},${JSON.stringify(origin)});window.close()}</script>`,
  );
});

router.get("/website/google", ...admin, async (req: AuthenticatedRequest, res) => {
  try {
    const websiteId = await websiteForTenant(req.tenantId!);
    const { data, error } = await db.from("website_google_connections").select("provider, selected_property, connected_at")
      .eq("tenant_id", req.tenantId!).eq("website_id", websiteId);
    if (error) throw new Error(`Could not load connections: ${error.message}`);
    res.set("Cache-Control", "private, no-store").json(data);
  } catch (error) {
    console.error("[website-google] Load connections failed:", error);
    res.status(500).json({ error: "Could not load Google connections." });
  }
});

router.post("/website/google/:provider/start", ...admin, async (req: AuthenticatedRequest, res) => {
  const provider = providerOf(req.params.provider);
  if (!provider) { res.status(400).json({ error: "Unknown Google service." }); return; }
  try {
    const { clientId, redirectUri, origin } = config();
    const websiteId = await websiteForTenant(req.tenantId!);
    const { error: cleanupError } = await db.from("website_google_oauth_states").delete().lt("expires_at", new Date().toISOString());
    if (cleanupError) throw new Error(`Could not remove expired OAuth states: ${cleanupError.message}`);
    const state = crypto.randomBytes(32).toString("base64url");
    const verifier = crypto.randomBytes(32).toString("base64url");
    const challenge = crypto.createHash("sha256").update(verifier).digest("base64url");
    const { error } = await db.from("website_google_oauth_states").insert({
      state_hash: hashState(state), tenant_id: req.tenantId, website_id: websiteId, user_id: req.userId,
      provider, verifier: encryptToken(verifier), expires_at: new Date(Date.now() + 10 * 60_000).toISOString(),
    });
    if (error) throw new Error(`Could not create OAuth state: ${error.message}`);
    const url = new URL("https://accounts.google.com/o/oauth2/v2/auth");
    url.search = new URLSearchParams({
      client_id: clientId, redirect_uri: redirectUri, response_type: "code", scope: scopes[provider],
      access_type: "offline", include_granted_scopes: "true", prompt: "consent", state,
      code_challenge: challenge, code_challenge_method: "S256",
    }).toString();
    res.set("Cache-Control", "no-store").json({ url: url.toString(), origin });
  } catch (error) {
    console.error("[website-google] Start failed:", error);
    res.status(500).json({ error: "Could not start Google connection. Check integration configuration." });
  }
});

router.post("/website/google/complete", ...admin, async (req: AuthenticatedRequest, res) => {
  const { state, code } = req.body as { state?: unknown; code?: unknown };
  if (typeof state !== "string" || state.length > 200 || !state || typeof code !== "string" || code.length > 4000 || !code) {
    res.status(400).json({ error: "Invalid Google connection response." }); return;
  }
  try {
    const websiteId = await websiteForTenant(req.tenantId!);
    const { data, error } = await db.from("website_google_oauth_states").select("provider, verifier")
      .eq("state_hash", hashState(state)).eq("tenant_id", req.tenantId!).eq("website_id", websiteId)
      .eq("user_id", req.userId!).gt("expires_at", new Date().toISOString()).maybeSingle();
    if (error) throw new Error(`Could not load OAuth state: ${error.message}`);
    if (!data || !providerOf(data.provider)) { res.status(400).json({ error: "Google connection expired or is invalid. Start again." }); return; }
    const { clientId, clientSecret, redirectUri } = config();
    const result = await googleRequest("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        client_id: clientId, client_secret: clientSecret, redirect_uri: redirectUri, code,
        code_verifier: decryptToken(String(data.verifier)), grant_type: "authorization_code",
      }),
    }) as { refresh_token?: string; scope?: string };
    if (!result.refresh_token || !result.scope?.split(" ").includes(scopes[data.provider as Provider])) {
      throw new Error("Google did not grant offline access and the required read-only permission.");
    }
    const { data: saved, error: saveError } = await db.rpc("complete_website_google_connection", {
      p_state_hash: hashState(state), p_tenant_id: req.tenantId, p_website_id: websiteId,
      p_user_id: req.userId, p_refresh_token: encryptToken(result.refresh_token),
    });
    if (saveError) throw new Error(`Could not save connection: ${saveError.message}`);
    if (!saved) { res.status(400).json({ error: "Google connection expired or was cancelled. Start again." }); return; }
    res.json({ provider: data.provider });
  } catch (error) {
    console.error("[website-google] Complete failed:", error);
    res.status(500).json({ error: "Could not complete Google connection. Please try again." });
  }
});

router.get("/website/google/:provider/properties", ...admin, async (req: AuthenticatedRequest, res) => {
  const provider = providerOf(req.params.provider);
  if (!provider) { res.status(400).json({ error: "Unknown Google service." }); return; }
  try {
    const websiteId = await websiteForTenant(req.tenantId!);
    const connection = await loadConnection(req.tenantId!, websiteId, provider);
    const properties = await listProperties(provider, await accessToken(connection.refresh_token));
    res.set("Cache-Control", "private, no-store").json(properties);
  } catch (error) {
    console.error("[website-google] List properties failed:", error);
    res.status(500).json({ error: "Could not load Google properties. Check your connection and permissions." });
  }
});

router.put("/website/google/:provider/property", ...admin, async (req: AuthenticatedRequest, res) => {
  const provider = providerOf(req.params.provider);
  const property = (req.body as { property?: unknown }).property;
  if (!provider || typeof property !== "string" || !property || property.length > 2048) {
    res.status(400).json({ error: "Invalid Google property." }); return;
  }
  try {
    const websiteId = await websiteForTenant(req.tenantId!);
    const connection = await loadConnection(req.tenantId!, websiteId, provider);
    const token = await accessToken(connection.refresh_token);
    const properties = await listProperties(provider, token);
    if (!properties.some((item) => item.id === property)) { res.status(400).json({ error: "Property is not accessible to this connection." }); return; }
    if (!await matchesWebsite(provider, property, token, req.tenantId!, websiteId)) {
      res.status(400).json({ error: "Property does not exclusively match this website's active domains. Search Console domain-wide properties are not supported yet; select a URL-prefix property." }); return;
    }
    const { data: updated, error } = await db.from("website_google_connections").update({ selected_property: property, updated_at: new Date().toISOString() })
      .eq("id", connection.id).eq("tenant_id", req.tenantId!).eq("website_id", websiteId)
      .eq("updated_at", connection.updated_at).select("id").maybeSingle();
    if (error) throw new Error(`Could not save property: ${error.message}`);
    if (!updated) { res.status(409).json({ error: "Connection changed. Please reconnect and try again." }); return; }
    res.json({ selected_property: property });
  } catch (error) {
    console.error("[website-google] Save property failed:", error);
    res.status(500).json({ error: "Could not save Google property." });
  }
});

router.delete("/website/google/:provider", ...admin, async (req: AuthenticatedRequest, res) => {
  const provider = providerOf(req.params.provider);
  if (!provider) { res.status(400).json({ error: "Unknown Google service." }); return; }
  try {
    const websiteId = await websiteForTenant(req.tenantId!);
    const { error } = await db.rpc("disconnect_website_google_connection", {
      p_tenant_id: req.tenantId, p_website_id: websiteId, p_provider: provider,
    });
    if (error) throw new Error(`Could not disconnect: ${error.message}`);
    res.status(204).end();
  } catch (error) {
    console.error("[website-google] Disconnect failed:", error);
    res.status(500).json({ error: "Could not disconnect Google account." });
  }
});

export default router;
