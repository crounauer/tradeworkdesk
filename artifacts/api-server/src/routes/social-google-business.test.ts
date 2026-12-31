import assert from "node:assert/strict";
import test from "node:test";
import express from "express";

process.env.SUPABASE_URL = "https://google-business-test.invalid";
process.env.SUPABASE_SERVICE_ROLE_KEY = "test-database-key";
process.env.SOCIAL_ENCRYPTION_KEY = "11".repeat(32);
process.env.GOOGLE_BUSINESS_OAUTH_CLIENT_ID = "google-business-client-id";
process.env.GOOGLE_BUSINESS_OAUTH_CLIENT_SECRET = "google-business-client-secret";
process.env.APP_URL = "https://app.example";

const { default: router } = await import("./social");

async function serve(t: test.TestContext) {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    Object.assign(req, { tenantId: "tenant-1", userId: "user-1", userRole: "admin" });
    next();
  });
  for (const [method, path] of [
    ["post", "/admin/social/google-business/oauth/start"],
    ["get", "/admin/social/google-business/callback"],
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

test("Google Business OAuth stores every v1 location without requesting Calendar scope", async (t) => {
  const originalFetch = globalThis.fetch;
  let oauthState: Record<string, unknown> | undefined;
  const savedAccounts: Array<Record<string, unknown>> = [];

  t.mock.method(globalThis, "fetch", async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (url.hostname === "127.0.0.1") return originalFetch(input, init);

    if (url.hostname === "oauth2.googleapis.com") {
      return Response.json({
        access_token: "short-lived-access-token",
        refresh_token: "encrypted-refresh-token",
        expires_in: 3600,
      });
    }

    if (url.hostname === "mybusinessaccountmanagement.googleapis.com") {
      return Response.json({ accounts: [{ name: "accounts/123", type: "LOCATION_GROUP" }] });
    }

    if (url.hostname === "mybusinessbusinessinformation.googleapis.com") {
      assert.equal(url.pathname, "/v1/accounts/123/locations");
      assert.equal(url.searchParams.get("readMask"), "name,title");
      return Response.json({
        locations: [
          { name: "locations/1", title: "North East Ecoheat Ltd" },
          { name: "locations/2", title: "Second profile" },
          { name: "locations/3", title: "Third profile" },
          { name: "locations/4", title: "Fourth profile" },
        ],
      });
    }

    assert.equal(url.hostname, "google-business-test.invalid");
    const table = url.pathname.split("/").pop();
    const method = init?.method || "GET";
    if (table === "google_business_oauth_states" && method === "POST") {
      oauthState = JSON.parse(String(init?.body)) as Record<string, unknown>;
      return Response.json(null);
    }
    if (table === "google_business_oauth_states" && method === "GET") {
      return Response.json(oauthState ? [{ id: "state-1", ...oauthState }] : []);
    }
    if (table === "platform_google_business_oauth_states" && method === "GET") {
      return Response.json([]);
    }
    if (
      (table === "google_business_oauth_states" || table === "platform_google_business_oauth_states")
      && method === "PATCH"
    ) {
      return Response.json(null);
    }

    assert.equal(table, "social_accounts");
    if (method === "GET") return Response.json([]);
    assert.equal(method, "POST");
    savedAccounts.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
    return Response.json(null);
  });

  const base = await serve(t);
  const startResponse = await fetch(`${base}/admin/social/google-business/oauth/start`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ returnPath: "/admin/social?tab=accounts" }),
  });
  assert.equal(startResponse.status, 200);
  const { authUrl } = await startResponse.json() as { authUrl: string };
  const authorizationUrl = new URL(authUrl);
  assert.equal(authorizationUrl.searchParams.get("scope"), "https://www.googleapis.com/auth/business.manage");
  assert.equal(authorizationUrl.searchParams.has("include_granted_scopes"), false);

  const callbackUrl = new URL(`${base}/admin/social/google-business/callback`);
  callbackUrl.searchParams.set("state", authorizationUrl.searchParams.get("state") || "");
  callbackUrl.searchParams.set("code", "oauth-code");
  const callbackResponse = await fetch(callbackUrl, { redirect: "manual" });

  assert.equal(callbackResponse.status, 302);
  const redirect = new URL(callbackResponse.headers.get("location") || "");
  assert.equal(redirect.searchParams.get("google_business_oauth"), "success");
  assert.equal(redirect.searchParams.get("connected"), "4");
  assert.equal(savedAccounts.length, 4);
  assert.deepEqual(savedAccounts.map((account) => account.is_active), [true, false, false, false]);
  assert.deepEqual(
    savedAccounts.map((account) => account.instagram_business_id),
    ["1", "2", "3", "4"],
  );
  assert.ok(savedAccounts.every((account) => account.tenant_id === "tenant-1"));
});
