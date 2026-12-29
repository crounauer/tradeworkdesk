import assert from "node:assert/strict";
import test from "node:test";
import express from "express";

process.env.SUPABASE_URL = "https://instagram-test.invalid";
process.env.SUPABASE_SERVICE_ROLE_KEY = "test-database-key";
process.env.SOCIAL_ENCRYPTION_KEY = "11".repeat(32);
process.env.META_APP_ID = "test-app";
process.env.META_APP_SECRET = "test-app-secret";
process.env.APP_URL = "https://app.example";

const { default: router } = await import("./social");
const { decryptCredentials } = await import("../lib/social-crypto");

async function serve(t: test.TestContext, role: string) {
  const app = express();
  app.use(express.json());
  app.use(express.urlencoded({ extended: true }));
  app.use((req, _res, next) => {
    Object.assign(req, { tenantId: "tenant-1", userId: "user-1", userRole: role });
    next();
  });
  for (const [method, path] of [
    ["post", "/admin/social/instagram/oauth/start"],
    ["get", "/admin/social/instagram/callback"],
    ["post", "/admin/social/instagram/oauth/select"],
    ["post", "/admin/social/bulk-schedule"],
    ["post", "/admin/social/post"],
  ] as const) {
    const route = router.stack.find((layer) => layer.route?.path === path)?.route;
    assert.ok(route);
    app[method](path, route.stack.at(-1)!.handle);
  }
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server.once("listening", resolve));
  t.after(() => new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve())));
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  return `http://127.0.0.1:${address.port}`;
}

for (const role of ["admin", "super_admin"]) {
  test(`bulk scheduling rejects an Instagram post without an image in ${role} scope`, async (t) => {
    const base = await serve(t, role);
    for (const imageUrl of [undefined, "", "   "]) {
      const response = await fetch(`${base}/admin/social/bulk-schedule`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ posts: [{ platform: "instagram", content: "Hello", imageUrl }] }),
      });
      assert.equal(response.status, 400);
      assert.match((await response.json() as { error: string }).error, /Instagram requires an image/);
    }
  });

  test(`scheduled posts reject invalid or past dates in ${role} scope`, async (t) => {
    const base = await serve(t, role);
    for (const scheduledFor of ["not-a-date", "2020-01-01T00:00:00.000Z"]) {
      const response = await fetch(`${base}/admin/social/post`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ platform: "instagram", content: "Hello", imageUrl: "https://images.example/photo.jpg", scheduledFor }),
      });
      assert.equal(response.status, 400);
      assert.match((await response.json() as { error: string }).error, /valid future datetime/);
    }
  });
}

test("bulk scheduling accepts an Instagram image and other platforms without one", async (t) => {
  const originalFetch = globalThis.fetch;
  t.mock.method(globalThis, "fetch", async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (url.hostname === "127.0.0.1") return originalFetch(input, init);
    assert.equal(url.hostname, "instagram-test.invalid");
    assert.equal(url.pathname, "/rest/v1/platform_social_posts");
    const rows = JSON.parse(String(init?.body)) as Array<{ image_url: string | null }>;
    assert.equal(rows[0].image_url, "https://images.example/photo.jpg");
    assert.equal(rows[1].image_url, null);
    return Response.json(rows);
  });
  const base = await serve(t, "super_admin");
  const response = await fetch(`${base}/admin/social/bulk-schedule`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      posts: [
        { platform: "instagram", content: "Hello", imageUrl: "https://images.example/photo.jpg" },
        { platform: "facebook", content: "Hello" },
      ],
    }),
  });
  assert.equal(response.status, 200);
  assert.equal((await response.json() as { scheduled: number }).scheduled, 2);
});

for (const role of ["admin", "super_admin"]) {
  test(`Instagram selection connects only chosen accounts in ${role} scope`, async (t) => {
    const originalFetch = globalThis.fetch;
    const expectedStateTable = role === "admin" ? "instagram_oauth_states" : "platform_instagram_oauth_states";
    const expectedAccountTable = role === "admin" ? "social_accounts" : "platform_social_accounts";
    let state: Record<string, unknown> | undefined;
    let used = false;
    let expired = false;
    const saved: Record<string, unknown>[] = [];
    t.mock.method(globalThis, "fetch", async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
      const url = new URL(input instanceof Request ? input.url : String(input));
      if (url.hostname === "127.0.0.1") return originalFetch(input, init);
      if (url.hostname === "graph.facebook.com") {
        assert.ok(url.pathname.startsWith("/v27.0/"));
        if (url.pathname.endsWith("/oauth/access_token")) return Response.json({ access_token: "test-user-token", expires_in: 3600 });
        assert.equal(url.pathname, "/v27.0/me/accounts");
        if (url.searchParams.get("after")) {
          assert.equal(url.searchParams.get("after"), "next-page");
          return Response.json({ data: [{ id: "page-2", name: "Second", access_token: "test-page-token-2", instagram_business_account: { id: "ig-2", username: "second" } }] });
        }
        return Response.json({
          data: [{ id: "page-1", name: "First", access_token: "test-page-token-1", instagram_business_account: { id: "ig-1", username: "first" } }],
          paging: { next: "https://graph.facebook.com/next", cursors: { after: "next-page" } },
        });
      }
      assert.equal(url.hostname, "instagram-test.invalid");
      const table = url.pathname.split("/").pop();
      const method = init?.method || "GET";
      if (table === "instagram_oauth_states" || table === "platform_instagram_oauth_states") {
        if (method === "POST") {
          assert.equal(table, expectedStateTable);
          state = JSON.parse(String(init?.body)) as Record<string, unknown>;
          return Response.json(null);
        }
        if (method === "GET") {
          return Response.json(table === expectedStateTable && state && !used ? [{ id: "state-1", ...state }] : []);
        }
        assert.equal(method, "PATCH");
        assert.equal(table, expectedStateTable);
        if (role === "admin") assert.equal(url.searchParams.get("tenant_id"), "eq.tenant-1");
        if (used || expired) return Response.json(null);
        used = true;
        return Response.json({ id: "state-1" });
      }
      assert.equal(table, expectedAccountTable);
      if (method === "GET") return Response.json([]);
      assert.equal(method, "POST");
      saved.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
      return Response.json(null);
    });

    const base = await serve(t, role);
    const start = await fetch(`${base}/admin/social/instagram/oauth/start`, { method: "POST" });
    assert.equal(start.status, 200);
    const auth = new URL((await start.json() as { authUrl: string }).authUrl);
    assert.equal(auth.pathname, "/v27.0/dialog/oauth");
    const oauthState = auth.searchParams.get("state");
    assert.ok(oauthState);
    assert.equal(state?.tenant_id, role === "admin" ? "tenant-1" : undefined);

    const callback = await fetch(`${base}/admin/social/instagram/callback?state=${oauthState}&code=test-code`);
    assert.equal(callback.status, 200);
    assert.equal(callback.headers.get("cache-control"), "no-store");
    const html = await callback.text();
    assert.match(html, /@first/);
    assert.match(html, /@second/);
    assert.doesNotMatch(html, /test-page-token/);
    assert.equal(saved.length, 0);
    const payload = html.match(/name="payload" value="([^"]+)"/)?.[1];
    assert.ok(payload);
    const submit = (pageIds: string, token = oauthState) => fetch(`${base}/admin/social/instagram/oauth/select`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ state: token, payload, pageIds }),
      redirect: "manual",
    });
    assert.equal((await submit("ig-unknown")).status, 400);
    assert.equal((await submit("ig-2", "wrong-state")).status, 400);
    assert.equal(used, false);
    expired = true;
    assert.equal((await submit("ig-2")).status, 400);
    expired = false;
    const result = await submit("ig-2");
    assert.equal(result.status, 303);
    assert.match(result.headers.get("location") || "", /instagram_oauth=success.*connected=1/);
    assert.equal(saved.length, 1);
    assert.equal(saved[0].instagram_business_id, "ig-2");
    assert.equal(saved[0].tenant_id, role === "admin" ? "tenant-1" : undefined);
    assert.equal(decryptCredentials(String(saved[0].encrypted_credentials)).accessToken, "test-page-token-2");
    assert.equal((await submit("ig-2")).status, 400);
    assert.equal(saved.length, 1);
  });
}
