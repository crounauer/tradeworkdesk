import assert from "node:assert/strict";
import test from "node:test";
import express from "express";

process.env.SUPABASE_URL = "https://google-reports-api-test.invalid";
process.env.SUPABASE_SERVICE_ROLE_KEY = "test-database-key";
process.env.SOCIAL_ENCRYPTION_KEY = "03".repeat(32);
process.env.GOOGLE_WEBSITE_CLIENT_ID = "test-client";
process.env.GOOGLE_WEBSITE_CLIENT_SECRET = "test-secret";
process.env.APP_URL = "https://app.example";
process.env.AI_INTEGRATIONS_OPENAI_BASE_URL = "https://ai-test.invalid";
process.env.AI_INTEGRATIONS_OPENAI_API_KEY = "test-ai-key";

const { encryptToken } = await import("../lib/accounting/crypto");
const { default: router } = await import("./website-google-reports");

async function serve(t: test.TestContext, withGenerationGate = false) {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    Object.assign(req, { tenantId: "tenant-1", userId: "user-1", userRole: "admin", userEmail: "admin@example.test" });
    next();
  });
  const routes = router.stack.filter((layer) => layer.route?.path === "/website/google-reports").map((layer) => layer.route!);
  assert.equal(routes.length, 2);
  assert.equal(routes[0].stack.length, 5);
  assert.equal(routes[1].stack.length, 6);
  app.get("/website/google-reports", routes[0].stack.at(-1)!.handle);
  const postHandlers = withGenerationGate ? routes[1].stack.slice(4) : routes[1].stack.slice(-1);
  app.post("/website/google-reports", ...postHandlers.map((layer) => layer.handle));
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server.once("listening", resolve));
  t.after(() => new Promise<void>((resolve, reject) => server.close((err) => err ? reject(err) : resolve())));
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  return `http://127.0.0.1:${address.port}`;
}

test("manual reports are unavailable until prepaid billing is ready", async (t) => {
  const base = await serve(t, true);
  const response = await fetch(`${base}/website/google-reports`, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ consent: true }),
  });
  assert.equal(response.status, 503);
  assert.match((await response.json() as { error: string }).error, /No credits have been charged/);
});

test("report generation handler requires consent and persists tenant-scoped aggregate data", async (t) => {
  const originalFetch = globalThis.fetch;
  let created: Record<string, unknown> | undefined;
  let sourcesSaved = false;
  let auditSaved = false;
  let aiCalls = 0;
  t.mock.method(globalThis, "fetch", async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (url.hostname === "127.0.0.1") return originalFetch(input, init);
    if (url.hostname === "oauth2.googleapis.com") return Response.json({ access_token: "google-access" });
    if (url.hostname === "www.googleapis.com") {
      assert.match(url.pathname, /searchAnalytics\/query$/);
      return Response.json({ rows: [{ clicks: 4, impressions: 100, ctr: 0.04, position: 7 }] });
    }
    if (url.hostname === "ai-test.invalid") {
      aiCalls++;
      const request = JSON.parse(String(init?.body)) as { messages: Array<{ content: string }> };
      const inputText = request.messages[1].content;
      assert.match(inputText, /"clicks":4/);
      assert.ok(!inputText.includes("tenant.example"));
      assert.ok(!inputText.includes("google-access"));
      assert.ok(!inputText.includes("user-1"));
      return Response.json({
        choices: [{ message: { content: JSON.stringify({ summary: "Search visibility", observations: [], recommendations: [] }) } }],
        usage: { prompt_tokens: 10, completion_tokens: 5 },
      });
    }
    assert.equal(url.hostname, "google-reports-api-test.invalid");
    const table = url.pathname.split("/").pop();
    const method = init?.method || "GET";
    const body = init?.body ? JSON.parse(String(init.body)) as Record<string, unknown> : null;
    if (table === "websites") {
      assert.equal(url.searchParams.get("tenant_id"), "eq.tenant-1");
      return Response.json([{ id: "site-1" }]);
    }
    if (table === "website_google_ai_reports") {
      if (method === "POST") { created = body!; return Response.json({ id: "report-1" }); }
      assert.equal(url.searchParams.get("tenant_id"), "eq.tenant-1");
      assert.equal(url.searchParams.get("website_id"), "eq.site-1");
      assert.equal(url.searchParams.get("status"), "eq.running");
      if (body?.sources) { sourcesSaved = true; return Response.json({ id: "report-1" }); }
      assert.equal(body?.status, "complete");
      return Response.json({ id: "report-1", status: "complete", analysis: body?.analysis });
    }
    if (table === "tenant_audit_log") { auditSaved = true; return new Response(null, { status: 201 }); }
    if (table === "ai_usage_log") return new Response(null, { status: 201 });
    if (table === "website_domains") {
      assert.equal(url.searchParams.get("tenant_id"), "eq.tenant-1");
      return Response.json([{ domain: "tenant.example" }]);
    }
    assert.equal(table, "website_google_connections");
    assert.equal(url.searchParams.get("tenant_id"), "eq.tenant-1");
    assert.equal(url.searchParams.get("website_id"), "eq.site-1");
    if (url.searchParams.get("select") === "id") return Response.json([{ id: "connection-1" }]);
    return Response.json([{
      id: "connection-1", provider: "search_console", selected_property: "https://tenant.example/",
      refresh_token: encryptToken("refresh"), updated_at: "2026-12-01T00:00:00Z",
    }]);
  });
  const base = await serve(t);
  const send = (consent: boolean) => fetch(`${base}/website/google-reports`, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ consent }),
  });
  assert.equal((await send(false)).status, 400);
  assert.equal(aiCalls, 0);
  const response = await send(true);
  assert.equal(response.status, 201);
  assert.equal((await response.json() as { status: string }).status, "complete");
  assert.equal(created?.tenant_id, "tenant-1");
  assert.equal(created?.website_id, "site-1");
  assert.equal(created?.requested_by, "user-1");
  assert.ok(created?.consented_at);
  assert.equal(auditSaved, true);
  assert.equal(sourcesSaved, true);
  assert.equal(aiCalls, 1);
});

test("report history is tenant-scoped, excludes expired records and is paginated", async (t) => {
  const originalFetch = globalThis.fetch;
  t.mock.method(globalThis, "fetch", async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (url.hostname === "127.0.0.1") return originalFetch(input, init);
    assert.equal(url.searchParams.get("tenant_id"), "eq.tenant-1");
    if (url.pathname.endsWith("/websites")) return Response.json([{ id: "site-1" }]);
    assert.ok(url.pathname.endsWith("/website_google_ai_reports"));
    assert.equal(url.searchParams.get("website_id"), "eq.site-1");
    assert.match(url.searchParams.get("expires_at") || "", /^gt\./);
    assert.equal(url.searchParams.get("offset"), "30");
    return Response.json(Array.from({ length: 31 }, (_, index) => ({ id: `report-${index}` })));
  });
  const base = await serve(t);
  assert.equal((await fetch(`${base}/website/google-reports?offset=-1`)).status, 400);
  const response = await fetch(`${base}/website/google-reports?offset=30`);
  assert.equal(response.status, 200);
  assert.match(response.headers.get("cache-control") || "", /no-store/);
  const body = await response.json() as { reports: unknown[]; has_more: boolean };
  assert.equal(body.reports.length, 30);
  assert.equal(body.has_more, true);
});
