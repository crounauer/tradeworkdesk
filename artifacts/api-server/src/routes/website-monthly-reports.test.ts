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
