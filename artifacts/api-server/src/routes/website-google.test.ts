import assert from "node:assert/strict";
import crypto from "node:crypto";
import test from "node:test";
import express from "express";

process.env.SUPABASE_URL = "https://google-route-test.invalid";
process.env.SUPABASE_SERVICE_ROLE_KEY = "test-database-key";
process.env.SOCIAL_ENCRYPTION_KEY = "01".repeat(32);
process.env.GOOGLE_WEBSITE_CLIENT_ID = "test-client";
process.env.GOOGLE_WEBSITE_CLIENT_SECRET = "test-secret";
process.env.APP_URL = "https://app.example";

const { encryptToken, decryptToken } = await import("../lib/accounting/crypto");
const { default: router } = await import("./website-google");

async function serve(t: test.TestContext, method: "post" | "put", path: string, handlerIndex = -1) {
  const route = router.stack.find((layer) => layer.route?.path === path)?.route;
  assert.ok(route);
  assert.equal(route.stack.length, 5);
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    Object.assign(req, {
      tenantId: req.headers["x-tenant"] || "tenant-1",
      userId: req.headers["x-user"] || "user-1",
    });
    next();
  });
  app[method](path, route.stack.at(handlerIndex)!.handle);
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server.once("listening", resolve));
  t.after(() => new Promise<void>((resolve, reject) => server.close((err) => err ? reject(err) : resolve())));
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  return `http://127.0.0.1:${address.port}`;
}

test("OAuth start uses a tenant-bound state and PKCE with a read-only scope", async (t) => {
  const originalFetch = globalThis.fetch;
  let stateRow: Record<string, unknown> | undefined;
  t.mock.method(globalThis, "fetch", async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (url.hostname === "127.0.0.1") return originalFetch(input, init);
    if (url.pathname.endsWith("/websites")) return Response.json([{ id: "site-1" }]);
    assert.ok(url.pathname.endsWith("/website_google_oauth_states"));
    if (init?.method === "POST") stateRow = JSON.parse(String(init.body)) as Record<string, unknown>;
    return Response.json(null);
  });
  const base = await serve(t, "post", "/website/google/:provider/start");
  const response = await fetch(`${base}/website/google/analytics/start`, { method: "POST" });
  assert.equal(response.status, 200);
  const result = await response.json() as { url: string; origin: string };
  const url = new URL(result.url);
  assert.equal(url.origin, "https://accounts.google.com");
  assert.equal(result.origin, "https://app.example");
  assert.equal(url.searchParams.get("scope"), "https://www.googleapis.com/auth/analytics.readonly");
  assert.equal(url.searchParams.get("redirect_uri"), "https://app.example/api/website/google/callback");
  assert.equal(url.searchParams.get("code_challenge_method"), "S256");
  assert.equal(stateRow?.tenant_id, "tenant-1");
  assert.equal(stateRow?.website_id, "site-1");
  assert.equal(stateRow?.user_id, "user-1");
  assert.equal(stateRow?.state_hash, crypto.createHash("sha256").update(url.searchParams.get("state")!).digest("hex"));
  const verifier = decryptToken(String(stateRow?.verifier));
  assert.equal(url.searchParams.get("code_challenge"), crypto.createHash("sha256").update(verifier).digest("base64url"));
});

test("OAuth completion is tenant- and user-bound, single-use, and encrypts the refresh token", async (t) => {
  const originalFetch = globalThis.fetch;
  let consumed = false;
  let exchanged = 0;
  let saved: Record<string, unknown> | undefined;
  t.mock.method(globalThis, "fetch", async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (url.hostname === "127.0.0.1") return originalFetch(input, init);
    if (url.hostname === "oauth2.googleapis.com") {
      exchanged++;
      const body = new URLSearchParams(String(init?.body));
      assert.equal(body.get("code_verifier"), "test-verifier");
      return Response.json({ refresh_token: "private-refresh-token", scope: "https://www.googleapis.com/auth/analytics.readonly" });
    }
    assert.equal(url.hostname, "google-route-test.invalid");
    if (url.pathname.endsWith("/websites")) return Response.json([{ id: "site-1" }]);
    if (url.pathname.endsWith("/website_google_oauth_states")) {
      assert.equal(url.searchParams.get("state_hash"), `eq.${crypto.createHash("sha256").update("test-state").digest("hex")}`);
      if (url.searchParams.get("tenant_id") !== "eq.tenant-1" || url.searchParams.get("user_id") !== "eq.user-1" || consumed) return Response.json([]);
      return Response.json([{ provider: "analytics", verifier: encryptToken("test-verifier") }]);
    }
    assert.ok(url.pathname.endsWith("/rpc/complete_website_google_connection"));
    saved = JSON.parse(String(init?.body)) as Record<string, unknown>;
    consumed = true;
    return Response.json(true);
  });
  const base = await serve(t, "post", "/website/google/complete");
  const send = (headers: Record<string, string> = {}) => fetch(`${base}/website/google/complete`, {
    method: "POST", headers: { "Content-Type": "application/json", ...headers },
    body: JSON.stringify({ state: "test-state", code: "authorization-code" }),
  });
  assert.equal((await send({ "x-user": "wrong-user" })).status, 400);
  assert.equal((await send({ "x-tenant": "wrong-tenant" })).status, 400);
  assert.equal(exchanged, 0);
  assert.equal((await send()).status, 200);
  assert.equal(exchanged, 1);
  assert.equal(saved?.p_tenant_id, "tenant-1");
  assert.equal(saved?.p_website_id, "site-1");
  assert.notEqual(saved?.p_refresh_token, "private-refresh-token");
  assert.equal(decryptToken(String(saved?.p_refresh_token)), "private-refresh-token");
  assert.equal((await send()).status, 400);
  assert.equal(exchanged, 1);
});

test("Search Console property selection requires an accessible URL prefix for an active tenant domain", async (t) => {
  const originalFetch = globalThis.fetch;
  let saved = 0;
  let connectionChanged = false;
  t.mock.method(globalThis, "fetch", async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (url.hostname === "127.0.0.1") return originalFetch(input, init);
    if (url.hostname === "oauth2.googleapis.com") return Response.json({ access_token: "access" });
    if (url.hostname === "www.googleapis.com") return Response.json({ siteEntry: [
      { siteUrl: "https://tenant.example/", permissionLevel: "siteOwner" },
      { siteUrl: "https://other.example/", permissionLevel: "siteOwner" },
      { siteUrl: "sc-domain:tenant.example", permissionLevel: "siteOwner" },
    ] });
    assert.equal(url.hostname, "google-route-test.invalid");
    assert.equal(url.searchParams.get("tenant_id"), "eq.tenant-1");
    if (url.pathname.endsWith("/websites")) return Response.json([{ id: "site-1" }]);
    if (url.pathname.endsWith("/website_domains")) {
      assert.equal(url.searchParams.get("website_id"), "eq.site-1");
      assert.equal(url.searchParams.get("is_active"), "eq.true");
      return Response.json([{ domain: "tenant.example" }]);
    }
    assert.ok(url.pathname.endsWith("/website_google_connections"));
    if (init?.method === "PATCH") {
      assert.equal(url.searchParams.get("updated_at"), "eq.2026-12-01T00:00:00Z");
      if (connectionChanged) return Response.json(null);
      saved++;
      return Response.json({ id: "connection-1" });
    }
    return Response.json([{ id: "connection-1", refresh_token: encryptToken("token"), selected_property: null, updated_at: "2026-12-01T00:00:00Z" }]);
  });
  const base = await serve(t, "put", "/website/google/:provider/property");
  const choose = (property: string) => fetch(`${base}/website/google/search_console/property`, {
    method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ property }),
  });
  assert.equal((await choose("https://other.example/")).status, 400);
  assert.equal((await choose("sc-domain:tenant.example")).status, 400);
  assert.equal((await choose("https://not-accessible.example/")).status, 400);
  assert.equal(saved, 0);
  assert.equal((await choose("https://tenant.example/")).status, 200);
  assert.equal(saved, 1);
  connectionChanged = true;
  assert.equal((await choose("https://tenant.example/")).status, 409);
  assert.equal(saved, 1);
});

test("Analytics properties cannot include streams for another website", async (t) => {
  const originalFetch = globalThis.fetch;
  let mixedStreams = true;
  let saved = 0;
  t.mock.method(globalThis, "fetch", async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (url.hostname === "127.0.0.1") return originalFetch(input, init);
    if (url.hostname === "oauth2.googleapis.com") return Response.json({ access_token: "access" });
    if (url.hostname === "analyticsadmin.googleapis.com") {
      if (url.pathname.endsWith("/accountSummaries")) {
        return Response.json({ accountSummaries: [{ propertySummaries: [{ property: "properties/123", displayName: "Website" }] }] });
      }
      assert.equal(url.pathname, "/v1beta/properties/123/dataStreams");
      return Response.json({ dataStreams: [
        { type: "WEB_DATA_STREAM", webStreamData: { defaultUri: "https://tenant.example/" } },
        ...(mixedStreams ? [{ type: "WEB_DATA_STREAM", webStreamData: { defaultUri: "https://other.example/" } }] : []),
      ] });
    }
    if (url.pathname.endsWith("/websites")) return Response.json([{ id: "site-1" }]);
    if (url.pathname.endsWith("/website_domains")) return Response.json([{ domain: "tenant.example" }]);
    assert.ok(url.pathname.endsWith("/website_google_connections"));
    if (init?.method === "PATCH") { saved++; return Response.json({ id: "connection-1" }); }
    return Response.json([{ id: "connection-1", refresh_token: encryptToken("token"), updated_at: "2026-12-01T00:00:00Z" }]);
  });
  const base = await serve(t, "put", "/website/google/:provider/property");
  const choose = () => fetch(`${base}/website/google/analytics/property`, {
    method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ property: "properties/123" }),
  });
  assert.equal((await choose()).status, 400);
  assert.equal(saved, 0);
  mixedStreams = false;
  assert.equal((await choose()).status, 200);
  assert.equal(saved, 1);
});

test("Google connection routes reject unauthenticated requests", async (t) => {
  const app = express();
  app.use(router);
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server.once("listening", resolve));
  t.after(() => new Promise<void>((resolve, reject) => server.close((err) => err ? reject(err) : resolve())));
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  assert.equal((await fetch(`http://127.0.0.1:${address.port}/website/google`)).status, 401);
});

test("OAuth callback safely returns the response to the opener", async (t) => {
  const app = express();
  app.use(router);
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server.once("listening", resolve));
  t.after(() => new Promise<void>((resolve, reject) => server.close((err) => err ? reject(err) : resolve())));
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const response = await fetch(`http://127.0.0.1:${address.port}/website/google/callback?code=${encodeURIComponent("</script>")}&state=test`);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cross-origin-opener-policy"), "unsafe-none");
  assert.equal(response.headers.get("referrer-policy"), "no-referrer");
  const html = await response.text();
  assert.ok(!html.includes('code":"</script>'));
  assert.ok(html.includes('code":"\\u003c/script>'));
  assert.ok(html.includes('"https://app.example"'));
});
