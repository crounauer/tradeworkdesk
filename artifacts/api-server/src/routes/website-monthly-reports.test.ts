import assert from "node:assert/strict";
import test from "node:test";
import express from "express";

process.env.SUPABASE_URL = "https://monthly-reports-route-test.invalid";
process.env.SUPABASE_SERVICE_ROLE_KEY = "test-database-key";
const { default: router } = await import("./website");

test("monthly report API scopes website and report queries to the authenticated tenant", async (t) => {
  const tenantId = "11111111-1111-4111-8111-111111111111";
  let reportFailure = false;
  const originalFetch = globalThis.fetch;
  t.mock.method(globalThis, "fetch", async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (url.hostname === "127.0.0.1") return originalFetch(input, init);
    assert.equal(url.hostname, "monthly-reports-route-test.invalid");
    assert.equal(url.searchParams.get("tenant_id"), `eq.${tenantId}`);
    if (url.pathname.endsWith("/websites")) return Response.json([{ id: "site-1" }]);
    assert.ok(url.pathname.endsWith("/website_monthly_reports"));
    assert.equal(url.searchParams.get("website_id"), "eq.site-1");
    if (reportFailure) return Response.json({ message: "database unavailable" }, { status: 500 });
    return Response.json([{ id: "report-1", report: { periodStart: "2026-11-01" }, email_sent_at: null, last_error: "internal details" }]);
  });
  const route = router.stack.find((layer) => layer.route?.path === "/website/monthly-reports")?.route;
  assert.ok(route);
  assert.equal(route.stack.length, 4);
  const app = express();
  app.use((req, _res, next) => { Object.assign(req, { tenantId }); next(); });
  app.get("/website/monthly-reports", route.stack[3].handle);
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server.once("listening", resolve));
  t.after(() => new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve())));
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const url = `http://127.0.0.1:${address.port}/website/monthly-reports`;
  const response = await fetch(url);
  assert.equal(response.status, 200);
  assert.match(response.headers.get("cache-control") || "", /no-store/);
  const rows = await response.json() as Array<{ id: string; email_failed: boolean; last_error?: string }>;
  assert.equal(rows[0].id, "report-1");
  assert.equal(rows[0].email_failed, true);
  assert.equal(rows[0].last_error, undefined);
  reportFailure = true;
  assert.equal((await fetch(url)).status, 500);
});

test("technical crawl endpoint returns cached jobs and exposes the 24-hour limit", async (t) => {
  const tenantId = "22222222-2222-4222-8222-222222222222";
  let mode = "queued";
  const originalFetch = globalThis.fetch;
  t.mock.method(globalThis, "fetch", async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (url.hostname === "127.0.0.1") return originalFetch(input, init);
    assert.equal(url.hostname, "monthly-reports-route-test.invalid");
    if (url.pathname.endsWith("/websites")) {
      assert.equal(url.searchParams.get("tenant_id"), `eq.${tenantId}`);
      return Response.json([{ id: "site-2", status: "published" }]);
    }
    assert.ok(url.pathname.endsWith("/rpc/request_website_technical_crawl"));
    const body = JSON.parse(String(init?.body));
    assert.equal(body.p_tenant_id, tenantId);
    return Response.json([{
      id: "crawl-1", status: mode === "rate_limited" ? "failed" : "succeeded", mode,
      requested_at: "2026-12-17T00:00:00Z", started_at: "2026-12-17T00:00:01Z",
      completed_at: "2026-12-17T00:01:00Z", next_allowed_at: "2026-12-18T00:00:00Z",
      pages_crawled: 3, pages_discovered: 3, progress: 100, result: null, error: "crawl failed",
    }]);
  });
  const route = router.stack.filter((layer) => layer.route?.path === "/website/technical-crawl")[1]?.route;
  assert.ok(route);
  const app = express();
  app.use((req, _res, next) => { Object.assign(req, { tenantId }); next(); });
  app.post("/website/technical-crawl", route.stack[3].handle);
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server.once("listening", resolve));
  t.after(() => new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve())));
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const url = `http://127.0.0.1:${address.port}/website/technical-crawl`;

  mode = "cached";
  const cached = await fetch(url, { method: "POST" });
  assert.equal(cached.status, 200);
  assert.equal((await cached.json() as { job: { mode: string } }).job.mode, "cached");

  mode = "rate_limited";
  const limited = await fetch(url, { method: "POST" });
  assert.equal(limited.status, 429);
  assert.ok(limited.headers.get("retry-after"));
  assert.match(String((await limited.json() as { error: string }).error), /24 hours/i);
});
