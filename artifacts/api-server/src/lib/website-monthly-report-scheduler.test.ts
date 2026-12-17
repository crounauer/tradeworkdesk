import test from "node:test";
import assert from "node:assert/strict";

process.env.SUPABASE_URL = "https://monthly-reports-test.invalid";
process.env.SUPABASE_SERVICE_ROLE_KEY = "test-key";
process.env.RESEND_API_KEY = "test-resend-key";
const { runWebsiteMonthlyReports } = await import("./website-monthly-report-scheduler");

test("persists one tenant-scoped report, retries a missing recipient, and sends only once", async (t) => {
  let state: string | null = null;
  let recipient = "";
  let emailCount = 0;
  let idempotencyKey = "";
  let stored: Record<string, unknown> | null = null;
  const site = { id: "site-1", tenant_id: "tenant-1", site_name: "Example", published_at: "2099-01-01T00:00:00Z", status: "published" };

  t.mock.method(globalThis, "fetch", async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    const method = init?.method || "GET";
    if (url.hostname === "api.resend.com") {
      emailCount++;
      idempotencyKey = new Headers(init?.headers).get("idempotency-key") || "";
      return Response.json({ id: "mail-1" });
    }
    assert.equal(url.hostname, "monthly-reports-test.invalid");
    if (url.pathname.endsWith("/rpc/request_website_technical_crawl")) {
      return Response.json([{
        id: "crawl-1", mode: "cached",
        result: { status: "complete", crawledAt: "2026-12-01T10:00:00Z", startUrl: "https://example.test", pagesCrawled: 1, pagesDiscovered: 1, truncated: false, errors: 0, warnings: 0, notices: 0, issues: [], crawlErrors: [] },
      }]);
    }
    const table = url.pathname.split("/").pop();
    const body = init?.body ? JSON.parse(String(init.body)) : null;
    if (table === "website_monthly_report_scheduler_state") {
      if (method === "GET") return Response.json(state ? [{ last_enqueued_month: state }] : []);
      if (method === "POST") { state ||= body.last_enqueued_month; return new Response(null, { status: 201 }); }
      if (method === "PATCH") { state = body.last_enqueued_month; return new Response(null, { status: 204 }); }
    }
    if (table === "websites") {
      if (url.searchParams.has("tenant_id")) assert.equal(url.searchParams.get("tenant_id"), "eq.tenant-1");
      return Response.json([site]);
    }
    if (table === "website_monthly_reports") {
      if (method === "POST") {
        stored ||= { ...body[0], id: "report-1", report: null, email_sent_at: null, lock_token: null, locked_until: null };
        return new Response(null, { status: 201 });
      }
      if (method === "GET") {
        if (url.searchParams.has("period_end")) {
          assert.equal(url.searchParams.get("tenant_id"), "eq.tenant-1");
          return Response.json([]);
        }
        const due = !stored?.next_attempt_at || new Date(String(stored.next_attempt_at)) <= new Date();
        return Response.json(stored && !stored.email_sent_at && due ? [stored] : []);
      }
      if (method === "PATCH") {
        assert.ok(stored);
        Object.assign(stored, body);
        return url.searchParams.has("select") ? Response.json(stored) : new Response(null, { status: 204 });
      }
    }
    if (table === "tenants") return Response.json([{ contact_email: recipient }]);
    if (table === "tenant_email_audit_log") return new Response(null, { status: 201 });
    if (["website_pages", "website_forms", "website_form_submissions", "enquiries"].includes(String(table))) {
      assert.equal(url.searchParams.get("tenant_id"), "eq.tenant-1");
      return new Response(null, { status: 200, headers: { "content-range": "0-0/1" } });
    }
    if (table === "website_traffic_events") {
      assert.equal(url.searchParams.get("tenant_id"), "eq.tenant-1");
      assert.equal(url.searchParams.get("website_id"), "eq.site-1");
      assert.deepEqual(url.searchParams.getAll("created_at"), [
        `gte.${stored?.period_start}T00:00:00.000Z`, `lt.${stored?.period_end}T00:00:00.000Z`,
      ]);
      return Response.json([]);
    }
    assert.fail(`Unexpected request: ${method} ${url}`);
  });

  await runWebsiteMonthlyReports();
  assert.ok(stored);
  const saved = stored as Record<string, unknown>;
  assert.ok(saved.report, "report remains available even when email cannot be sent");
  assert.match(String(saved.last_error), /no contact email/i);
  assert.ok(new Date(String(saved.next_attempt_at)) > new Date());
  assert.equal(emailCount, 0);

  recipient = "owner@example.com";
  await runWebsiteMonthlyReports();
  assert.equal(emailCount, 0, "does not retry before the backoff expires");
  saved.next_attempt_at = new Date(Date.now() - 1000).toISOString();
  await runWebsiteMonthlyReports();
  assert.equal(emailCount, 1);
  assert.equal(idempotencyKey, "website-report/report-1");
  assert.ok(saved.email_sent_at);
  assert.equal(saved.last_error, null);
  await runWebsiteMonthlyReports();
  assert.equal(emailCount, 1);
});

test("catches up each missed calendar month after an outage without re-queuing them", async (t) => {
  let state = "2027-11-01";
  const queued: string[] = [];
  t.mock.method(globalThis, "fetch", async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    const method = init?.method || "GET";
    const table = url.pathname.split("/").pop();
    const body = init?.body ? JSON.parse(String(init.body)) : null;
    if (table === "website_monthly_report_scheduler_state") {
      if (method === "GET") return Response.json([{ last_enqueued_month: state }]);
      if (method === "PATCH") state = body.last_enqueued_month;
      return new Response(null, { status: method === "POST" ? 201 : 204 });
    }
    if (table === "websites") return Response.json([{ id: "site-1", tenant_id: "tenant-1", published_at: "2020-01-01T00:00:00Z" }]);
    if (table === "website_monthly_reports" && method === "POST") {
      queued.push(body[0].period_start);
      return new Response(null, { status: 201 });
    }
    if (table === "website_monthly_reports" && method === "GET") return Response.json([]);
    assert.fail(`Unexpected request: ${method} ${url}`);
  });
  await runWebsiteMonthlyReports(new Date("2028-03-16T00:00:00Z"));
  assert.deepEqual(queued, ["2027-12-01", "2028-01-01", "2028-02-01"]);
  assert.equal(state, "2028-02-01");
  await runWebsiteMonthlyReports(new Date("2028-03-17T00:00:00Z"));
  assert.equal(queued.length, 3);
});
