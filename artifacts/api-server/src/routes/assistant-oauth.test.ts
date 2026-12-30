import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test, { type TestContext } from "node:test";
import express from "express";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { UnauthorizedError, type OAuthClientProvider } from "@modelcontextprotocol/sdk/client/auth.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import type { OAuthTokens } from "@modelcontextprotocol/sdk/shared/auth.js";

process.env.SUPABASE_URL = "https://assistant-test.invalid";
process.env.SUPABASE_SERVICE_ROLE_KEY = "assistant-test-key";
const { default: oauthRouter, assistantOAuthMetadataRouter } = await import("./assistant-oauth");
const { default: mcpRouter, mcpMetadataRouter } = await import("./mcp");

type Row = Record<string, unknown>;
const tenantId = "11111111-1111-4111-8111-111111111111";
const clientId = "claude-client";
const jwt = (claims: Row) => `h.${Buffer.from(JSON.stringify(claims)).toString("base64url")}.s`;
const listTools = { jsonrpc: "2.0", id: 1, method: "tools/list" };

/** Fresh IDs per test because the API briefly remembers each user's two-factor status. */
async function start(t: TestContext, { twoFactor = false } = {}) {
  process.env.MCP_TENANT_IDS = tenantId;
  process.env.MCP_DISABLED_TOOLS = "";
  const userId = randomUUID();
  const otherId = randomUUID();
  const account = { bannedUntil: null as string | null, supabaseDown: false, dbDown: false };
  const codes = new Map<string, string>();
  const forwarded: URLSearchParams[] = [];
  const registrations: Array<Record<string, unknown>> = [];
  const db: Record<string, Row[]> = {
    profiles: [userId, otherId].map((id) => ({ id, role: "admin", tenant_id: tenantId })),
    tenants: [{ id: tenantId, status: "active", stripe_subscription_id: "sub", plan_id: "plan" }],
    assistant_approvals: [], assistant_connections: [],
  };
  const sessions: Record<string, string> = {
    verified: jwt({ sub: userId, aal: "aal2" }), passwordOnly: jwt({ sub: userId, aal: "aal1" }), other: jwt({ sub: otherId, aal: "aal1" }),
  };
  const originalFetch = globalThis.fetch;
  for (const method of ["log", "warn", "error"] as const) t.mock.method(console, method, () => {});
  t.mock.method(globalThis, "fetch", async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (url.hostname === "127.0.0.1") return originalFetch(input, init);
    assert.equal(url.hostname, "assistant-test.invalid");
    const headers = new Headers(init?.headers);
    if (url.pathname === "/auth/v1/user") {
      const token = headers.get("authorization")!.replace("Bearer ", "");
      return Object.values(sessions).includes(token)
        ? Response.json({ id: JSON.parse(Buffer.from(token.split(".")[1], "base64url").toString()).sub, email: "u@test.invalid" })
        : Response.json({}, { status: 401 });
    }
    if (url.pathname === "/auth/v1/oauth/token") {
      if (account.supabaseDown) throw new Error("offline");
      const form = new URLSearchParams(String(init?.body));
      forwarded.push(form);
      const owner = codes.get(form.get("code")!);
      if (!owner || form.get("code_verifier") !== "right") return Response.json({ error: "invalid_grant" }, { status: 400 });
      codes.delete(form.get("code")!);
      return Response.json({ access_token: jwt({ sub: owner, client_id: form.get("client_id"), session_id: randomUUID() }), refresh_token: "supabase-refresh" });
    }
    if (url.pathname === "/auth/v1/admin/oauth/clients" && init?.method === "POST") {
      assert.equal(headers.get("authorization"), "Bearer assistant-test-key");
      assert.equal(headers.get("apikey"), "assistant-test-key");
      const body = JSON.parse(String(init.body)) as Record<string, unknown>;
      registrations.push(body);
      return Response.json({ client_id: `chatgpt-${registrations.length}`, ...body }, { status: 201 });
    }
    if (url.pathname.includes("/oauth/clients/")) return Response.json({ client_id: clientId, client_name: "Claude" });
    if (url.pathname.endsWith("/factors")) return Response.json(twoFactor ? [{ id: "f", factor_type: "totp", status: "verified" }] : []);
    if (url.pathname.startsWith("/auth/v1/admin/users/")) {
      return Response.json({ id: url.pathname.split("/").pop(), email: "u@test.invalid", banned_until: account.bannedUntil });
    }

    const table = url.pathname.split("/").pop()!;
    if (account.dbDown && table.startsWith("assistant_")) return Response.json({ message: "down" }, { status: 500 });
    const method = init?.method || "GET";
    const all = (db[table] ??= []);
    let rows: Row[];
    if (method === "POST") {
      rows = [{ id: randomUUID(), created_at: new Date().toISOString(), refreshed_at: new Date().toISOString(), revoked_at: null, previous_refresh_hash: null, ...JSON.parse(String(init?.body)) }];
      all.push(...rows);
    } else {
      rows = all.filter((row) => [...url.searchParams].every(([field, filter]) => {
        const [, op, value] = filter.match(/^(eq|gt|lt|is)\.(.*)$/) ?? [];
        const actual = row[field] ?? null;
        if (op === "eq") return String(actual) === value;
        if (op === "gt") return String(actual) > value;
        if (op === "lt") return String(actual) < value;
        return op === "is" ? actual === null : true;
      }));
      if (method === "PATCH") for (const row of rows) Object.assign(row, JSON.parse(String(init?.body)));
      if (method === "DELETE") db[table] = all.filter((row) => !rows.includes(row));
    }
    if (method === "HEAD") return new Response(null, { headers: { "content-range": `0-0/${rows.length}` } });
    if (!headers.get("accept")?.includes("vnd.pgrst.object")) return Response.json(rows);
    return rows.length === 1 ? Response.json(rows[0]) : Response.json({ code: "PGRST116", message: "No rows", details: "The result contains 0 rows" }, { status: 406 });
  });

  const app = express();
  app.use(express.json(), express.urlencoded({ extended: true }));
  app.use(mcpMetadataRouter, assistantOAuthMetadataRouter);
  app.use("/api", oauthRouter, mcpRouter);
  const server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  t.after(() => new Promise((resolve) => { server.closeAllConnections(); server.close(resolve); }));
  const origin = `http://127.0.0.1:${(server.address() as { port: number }).port}`;

  const token = async (fields: Record<string, string>) => {
    const response = await fetch(`${origin}/api/oauth/token`, { method: "POST", body: new URLSearchParams({ client_id: clientId, ...fields }) });
    return { status: response.status, body: await response.json() as Record<string, string> };
  };
  const send = (method: string, path: string, bearer: string, body?: unknown) => fetch(`${origin}/api${path}`, {
    method, body: body ? JSON.stringify(body) : undefined,
    headers: { authorization: `Bearer ${bearer}`, "content-type": "application/json", accept: "application/json, text/event-stream" },
  });
  return {
    db, account, codes, forwarded, registrations, sessions, userId, otherId, origin, token, send,
    use: async (accessToken: string) => (await send("POST", "/mcp", accessToken, listTools)).status,
    approve: async (bearer: string, code: string) => (await send("POST", "/assistant-connections/approve", bearer, { code })).status,
    /** Stands in for the user approving at Supabase. */
    issueCode: (owner = userId) => { const code = randomUUID(); codes.set(code, owner); return code; },
    connect: (code: string) => token({ grant_type: "authorization_code", code, code_verifier: "right", redirect_uri: "https://claude.ai/cb" }),
  };
}

test("connecting gives the assistant our tokens and never Supabase's", async (t) => {
  const { db, forwarded, issueCode, connect, use, token, origin } = await start(t);
  const metadata = await (await fetch(`${origin}/.well-known/oauth-authorization-server`)).json() as Row;
  assert.equal(metadata.issuer, "https://www.tradeworkdesk.co.uk", "must match the address it is listed under");
  assert.equal(metadata.token_endpoint, "https://www.tradeworkdesk.co.uk/api/oauth/token");
  assert.equal(metadata.registration_endpoint, "https://www.tradeworkdesk.co.uk/api/oauth/register");

  const { status, body } = await connect(issueCode());
  assert.equal(status, 200);
  assert.match(body.access_token, /^twa_/);
  assert.match(body.refresh_token, /^twr_/);
  assert.equal(forwarded[0].get("redirect_uri"), "https://claude.ai/cb");
  assert.equal(await use(body.access_token), 200);
  const stored = JSON.stringify(db.assistant_connections);
  for (const secret of [body.access_token, body.refresh_token, "supabase-refresh"]) assert.ok(!stored.includes(secret));

  const wrongProof = await token({ grant_type: "authorization_code", code: issueCode(), code_verifier: "wrong" });
  assert.deepEqual([wrongProof.status, wrongProof.body.error], [400, "invalid_grant"]);
  assert.equal((await token({ grant_type: "password", username: "a", password: "b" })).body.error, "unsupported_grant_type");
  assert.equal(forwarded.length, 2, "other sign-in methods are never forwarded");
});

test("ChatGPT can register a public OAuth client with its official callback", async (t) => {
  const { origin, registrations } = await start(t);
  const metadata = await (await fetch(`${origin}/.well-known/oauth-authorization-server`)).json() as Row;
  const redirectUri = "https://chatgpt.com/connector/oauth/callback_123";
  const response = await fetch(String(metadata.registration_endpoint).replace(
    "https://www.tradeworkdesk.co.uk", origin,
  ), {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      client_name: "ChatGPT",
      redirect_uris: [redirectUri],
      token_endpoint_auth_method: "none",
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
    }),
  });
  assert.equal(response.status, 201);
  assert.deepEqual(registrations, [{
    name: "ChatGPT",
    redirect_uris: [redirectUri],
    client_type: "public",
    token_endpoint_auth_method: "none",
  }]);
  const registered = await response.json() as Row;
  assert.equal(registered.client_id, "chatgpt-1");
  assert.equal(registered.token_endpoint_auth_method, "none");
  assert.deepEqual(registered.redirect_uris, [redirectUri]);
  assert.equal(response.headers.get("cache-control"), "no-store");
});

test("assistant registration refuses non-ChatGPT callbacks and client secrets", async (t) => {
  const { origin, registrations } = await start(t);
  const register = (body: Row) => fetch(`${origin}/api/oauth/register`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });

  assert.equal((await register({
    redirect_uris: ["https://attacker.invalid/callback"],
  })).status, 400);
  assert.equal((await register({
    redirect_uris: ["https://chatgpt.com.evil.invalid/connector/oauth/callback"],
  })).status, 400);
  assert.equal((await register({
    redirect_uris: ["https://chatgpt.com/connector/oauth/callback?next=https://attacker.invalid"],
  })).status, 400);
  assert.equal((await register({
    redirect_uris: ["https://chatgpt.com/connector/oauth/callback"],
    token_endpoint_auth_method: "client_secret_basic",
  })).status, 400);
  assert.equal((await register({
    redirect_uris: ["https://chatgpt.com/connector/oauth/callback"],
    grant_types: ["client_credentials"],
  })).status, 400);
  assert.deepEqual(registrations, [], "invalid clients never reach Supabase");
});

test("a standard MCP client can find the sign-in, connect and renew by itself", async (t) => {
  const { db, origin, issueCode } = await start(t);
  process.env.MCP_PUBLIC_URL = `${origin}/api/mcp`;
  t.after(() => { delete process.env.MCP_PUBLIC_URL; });
  let saved: OAuthTokens | undefined;
  let sentTo: URL | undefined;
  const provider: OAuthClientProvider = {
    redirectUrl: "https://claude.ai/cb",
    clientMetadata: { redirect_uris: ["https://claude.ai/cb"], token_endpoint_auth_method: "none" },
    clientInformation: () => ({ client_id: clientId }),
    tokens: () => saved,
    saveTokens: (tokens) => { saved = tokens; },
    redirectToAuthorization: (url) => { sentTo = url; },
    saveCodeVerifier: () => {},
    codeVerifier: () => "right",
  };
  const transport = () => new StreamableHTTPClientTransport(new URL(`${origin}/api/mcp`), { authProvider: provider });
  const first = transport();
  await assert.rejects(new Client({ name: "test", version: "1" }).connect(first), UnauthorizedError);
  assert.equal(`${sentTo!.origin}${sentTo!.pathname}`, "https://assistant-test.invalid/auth/v1/oauth/authorize");
  assert.equal(sentTo!.searchParams.get("client_id"), clientId);
  await first.finishAuth(issueCode());

  const listed = async () => {
    const client = new Client({ name: "test", version: "1" });
    await client.connect(transport());
    const { tools } = await client.listTools();
    await client.close();
    return tools.length;
  };
  assert.ok(await listed() > 0);
  const before = saved!.access_token;
  db.assistant_connections[0].access_expires_at = "2020-01-01T00:00:00Z";
  assert.ok(await listed() > 0, "renews without asking the user again");
  assert.notEqual(saved!.access_token, before);
});

test("a two-factor account's assistant works only when two-factor approved that exact connection", async (t) => {
  const { db, sessions, issueCode, connect, use, approve, token } = await start(t, { twoFactor: true });
  const genuineCode = issueCode();
  const stolenCode = issueCode();
  assert.equal(await approve(sessions.passwordOnly, stolenCode), 403, "a password alone cannot approve");
  assert.equal(await approve(sessions.verified, genuineCode), 204);
  assert.ok(!JSON.stringify(db.assistant_approvals).includes(genuineCode));

  // Someone with only the password connects while the genuine approval is waiting.
  const stolen = (await connect(stolenCode)).body;
  assert.equal(await use(stolen.access_token), 401);
  assert.equal((await token({ grant_type: "refresh_token", refresh_token: stolen.refresh_token })).status, 400, "it is ended, not just refused");

  const genuine = (await connect(genuineCode)).body;
  assert.equal(await use(genuine.access_token), 200);
  assert.equal(await approve(genuine.access_token, issueCode()), 403, "an assistant cannot approve another");
  const renewed = await token({ grant_type: "refresh_token", refresh_token: genuine.refresh_token });
  assert.equal(await use(renewed.body.access_token), 200, "renewal keeps the two-factor approval");
});

test("an approval cannot be used for another user or after it expires", async (t) => {
  const { db, sessions, otherId, issueCode, connect, approve } = await start(t, { twoFactor: true });
  const otherCode = issueCode(otherId);
  await approve(sessions.verified, otherCode);
  await connect(otherCode);
  const lateCode = issueCode();
  await approve(sessions.verified, lateCode);
  for (const row of db.assistant_approvals) row.expires_at = "2020-01-01T00:00:00Z";
  await connect(lateCode);
  assert.deepEqual(db.assistant_connections.map((row) => row.two_factor), [false, false]);
});

test("renewal replaces both tokens, tolerates a lost reply and ends a copied connection", async (t) => {
  const { db, issueCode, connect, use, token } = await start(t);
  const renew = (refresh_token: string, extra = {}) => token({ grant_type: "refresh_token", refresh_token, ...extra });
  const first = (await connect(issueCode())).body;
  assert.equal((await renew(first.refresh_token, { client_id: "someone-else" })).status, 400);
  const second = (await renew(first.refresh_token)).body;
  assert.equal(await use(first.access_token), 401);
  assert.equal(await use(second.access_token), 200);

  const retried = (await renew(first.refresh_token)).body;
  assert.equal(await use(retried.access_token), 200, "a prompt retry still works");

  db.assistant_connections[0].refreshed_at = "2020-01-01T00:00:00Z";
  assert.equal((await renew(first.refresh_token)).status, 400);
  assert.equal(await use(retried.access_token), 401, "late reuse disconnects everything");
  assert.equal((await renew(retried.refresh_token)).status, 400);
});

test("access ends on disconnect, expiry or a ban", async (t) => {
  const { db, account, sessions, issueCode, connect, use, send } = await start(t);
  const list = async (bearer: string) => (await (await send("GET", "/assistant-connections", bearer)).json() as { connections: Row[] }).connections;
  const one = (await connect(issueCode())).body;
  const two = (await connect(issueCode())).body;
  assert.deepEqual((await list(sessions.verified)).map((row) => row.client_name), ["Claude"], "listed once per assistant");
  assert.equal((await list(sessions.other)).length, 0);

  await send("DELETE", `/assistant-connections/${clientId}`, sessions.other);
  assert.equal(await use(one.access_token), 200, "someone else cannot disconnect it");
  assert.equal((await send("DELETE", `/assistant-connections/${clientId}`, one.access_token)).status, 403);

  account.bannedUntil = "2099-01-01T00:00:00Z";
  assert.equal(await use(one.access_token), 401);
  account.bannedUntil = null;
  db.assistant_connections[0].access_expires_at = "2020-01-01T00:00:00Z";
  assert.equal(await use(one.access_token), 401);

  assert.equal((await send("DELETE", `/assistant-connections/${clientId}`, sessions.verified)).status, 204);
  assert.equal(await use(two.access_token), 401);
  assert.equal((await list(sessions.verified)).length, 0);
});

test("outages are reported as temporary, never as permission", async (t) => {
  const { account, issueCode, connect, use } = await start(t);
  const { access_token } = (await connect(issueCode())).body;
  account.dbDown = true;
  assert.equal(await use(access_token), 503);
  assert.equal((await connect(issueCode())).status, 503);
  account.dbDown = false;
  account.supabaseDown = true;
  assert.equal((await connect(issueCode())).status, 503);
});
