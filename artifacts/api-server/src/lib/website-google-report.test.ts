import assert from "node:assert/strict";
import test from "node:test";

process.env.SUPABASE_URL = "https://google-report-test.invalid";
process.env.SUPABASE_SERVICE_ROLE_KEY = "test-key";
process.env.SOCIAL_ENCRYPTION_KEY = "02".repeat(32);
process.env.GOOGLE_WEBSITE_CLIENT_ID = "test-client";
process.env.GOOGLE_WEBSITE_CLIENT_SECRET = "test-secret";
process.env.APP_URL = "https://app.example";

const { encryptToken } = await import("./accounting/crypto");
const { collectGoogleReportSources, googleReportPeriod } = await import("./website-google-report");
const { maintainGoogleReports } = await import("./website-google-report-retention");

test("report period ends three days ago and covers 28 inclusive days", () => {
  assert.deepEqual(googleReportPeriod(new Date("2028-03-03T19:00:00Z")), { start: "2028-02-02", end: "2028-02-29" });
});

test("reports distinguish an unavailable source from genuine zero metrics", async (t) => {
  let googleFails = false;
  t.mock.method(globalThis, "fetch", async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (url.hostname === "oauth2.googleapis.com") return Response.json({ access_token: "test-access" });
    if (url.hostname === "analyticsadmin.googleapis.com") {
      return Response.json({ dataStreams: [{ type: "WEB_DATA_STREAM", webStreamData: { defaultUri: "https://tenant.example/" } }] });
    }
    if (url.hostname === "analyticsdata.googleapis.com") {
      const body = JSON.parse(String(init?.body)) as { dateRanges: Array<{ startDate: string; endDate: string }> };
      assert.deepEqual(body.dateRanges, [{ startDate: "2026-11-01", endDate: "2026-11-28" }]);
      return googleFails ? Response.json({}, { status: 503 }) : Response.json({ metadata: { timeZone: "Europe/London" } });
    }
    assert.equal(url.hostname, "google-report-test.invalid");
    assert.equal(url.searchParams.get("tenant_id"), "eq.tenant-1");
    assert.equal(url.searchParams.get("website_id"), "eq.site-1");
    if (url.pathname.endsWith("/website_domains")) return Response.json([{ domain: "tenant.example" }]);
    assert.ok(url.pathname.endsWith("/website_google_connections"));
    if (url.searchParams.get("select") === "id") return Response.json([{ id: "connection-1" }]);
    return Response.json([{
      id: "connection-1", provider: "analytics", selected_property: "properties/123",
      refresh_token: encryptToken("refresh"), updated_at: "2026-11-01T00:00:00Z",
    }]);
  });
  const first = await collectGoogleReportSources("tenant-1", "site-1", "2026-11-01", "2026-11-28");
  assert.equal(first.analytics.status, "available");
  assert.deepEqual(first.analytics.metrics, { pageViews: 0, users: 0, sessions: 0 });
  assert.equal(first.analytics.timeZone, "Europe/London");
  assert.equal(first.searchConsole.status, "not_connected");
  assert.equal(first.searchConsole.metrics, null);
  googleFails = true;
  const second = await collectGoogleReportSources("tenant-1", "site-1", "2026-11-01", "2026-11-28");
  assert.equal(second.analytics.status, "unavailable");
  assert.equal(second.analytics.metrics, null);
});

test("retention marks interrupted runs failed and deletes expired reports", async (t) => {
  const operations: Array<{ method: string; url: URL; body: Record<string, unknown> | null }> = [];
  t.mock.method(globalThis, "fetch", async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    operations.push({
      method: init?.method || "GET", url,
      body: init?.body ? JSON.parse(String(init.body)) as Record<string, unknown> : null,
    });
    return new Response(null, { status: 204 });
  });
  await maintainGoogleReports(new Date("2026-12-19T12:00:00Z"));
  assert.equal(operations.length, 2);
  assert.equal(operations[0].method, "PATCH");
  assert.equal(operations[0].url.searchParams.get("status"), "eq.running");
  assert.equal(operations[0].url.searchParams.get("created_at"), "lt.2026-12-19T11:45:00.000Z");
  assert.equal(operations[0].body?.status, "failed");
  assert.equal(operations[1].method, "DELETE");
  assert.equal(operations[1].url.searchParams.get("expires_at"), "lte.2026-12-19T12:00:00.000Z");
});
