import assert from "node:assert/strict";
import test from "node:test";
import express from "express";

process.env.SUPABASE_URL = "https://portal-report-test.invalid";
process.env.SUPABASE_SERVICE_ROLE_KEY = "test-database-key";
const { default: router } = await import("./reports");
const { default: customerRouter } = await import("./customers");
const { bustInvoicingCache } = await import("../middlewares/require-tenant-invoicing");

test("portal report drilldowns match their counts, include all pages and enforce tenant and access restrictions", async (t) => {
  const tenantId = "tenant-1";
  const now = Date.now();
  const ago = (days: number) => new Date(now - days * 24 * 60 * 60 * 1000).toISOString();
  const customers = [
    { id: "c1", first_name: "Alice", last_name: "Active", business_name: null, is_active: true },
    { id: "c2", first_name: "Bob", last_name: "Inactive", business_name: null, is_active: false },
  ];
  const tables: Record<string, Array<Record<string, unknown>>> = {
    customers,
    customer_portal_users: [
      { id: "p1", customer_id: "c1", auth_user_id: "auth", is_active: false, invite_expires_at: null },
      { id: "p2", customer_id: "c1", auth_user_id: null, is_active: true, invite_expires_at: null },
      { id: "p3", customer_id: "c2", auth_user_id: "auth", is_active: true, invite_expires_at: null },
    ],
    customer_portal_access_requests: [
      { id: "r1", customer_id: "c1", status: "pending", requested_at: ago(1), requested_email: "one@example.test" },
      { id: "r2", customer_id: "c1", status: "pending", requested_at: ago(2), requested_email: "two@example.test" },
    ],
    invoices: [
      { id: "visible", customer_id: "c1", type: "invoice", status: "sent", invoice_number: "INV-1" },
      ...Array.from({ length: 1001 }, (_, index) => ({
        id: `hidden-${String(index).padStart(4, "0")}`, customer_id: index === 0 ? null : "c2",
        type: "invoice", status: index === 0 ? null : index === 1 ? "unexpected" : "draft", invoice_number: `INV-${index + 2}`,
      })),
      { id: "quote", customer_id: "c1", type: "quote", status: "sent", invoice_number: "Q-1" },
    ],
    tenant_audit_log: [
      { id: "a1", entity_id: "p1", created_at: ago(1) },
      { id: "a2", entity_id: "p3", created_at: ago(10) },
      { id: "a3", entity_id: "unknown", created_at: ago(1) },
    ],
  };
  let role = "admin";
  let invoicingEnabled = true;
  let failCustomers = false;
  const originalFetch = globalThis.fetch;
  t.mock.method(globalThis, "fetch", async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (url.hostname === "127.0.0.1") return originalFetch(input, init);
    assert.equal(url.hostname, "portal-report-test.invalid");
    assert.equal(url.searchParams.get("tenant_id"), `eq.${tenantId}`);
    const table = url.pathname.split("/").pop()!;
    if (table === "company_settings") return Response.json({ invoices_enabled: invoicingEnabled });
    if (table === "customers" && failCustomers) return Response.json({ message: "database unavailable" }, { status: 500 });
    let rows = [...tables[table]];
    if (table === "customers" && url.searchParams.get("is_active") === "eq.true") rows = rows.filter((row) => row.is_active);
    if (table === "customers" && url.searchParams.has("id")) {
      const ids = url.searchParams.get("id")!.slice(4, -1).split(",");
      rows = rows.filter((row) => ids.includes(String(row.id)));
    }
    if (table === "invoices") {
      assert.equal(url.searchParams.get("type"), "eq.invoice");
      rows = rows.filter((row) => row.type === "invoice");
    }
    if (table === "tenant_audit_log") {
      assert.equal(url.searchParams.get("event_type"), "eq.customer_portal_activity");
      assert.equal(url.searchParams.get("actor_role"), "eq.customer_portal");
    }
    if (init?.method === "HEAD") {
      return new Response(null, { headers: { "content-range": `0-0/${rows.length}` } });
    }
    const offset = Number(url.searchParams.get("offset") || 0);
    const limit = Number(url.searchParams.get("limit") || 1000);
    return Response.json(rows.slice(offset, offset + limit));
  });

  const route = router.stack.find((layer) => layer.route?.path === "/reports/customer-portal")?.route;
  assert.ok(route);
  const app = express();
  app.use((req, _res, next) => { Object.assign(req, { tenantId, userRole: role }); next(); });
  app.get("/reports/customer-portal", ...route.stack.slice(4).map((layer) => layer.handle));
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server.once("listening", resolve));
  t.after(() => new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve())));
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const base = `http://127.0.0.1:${address.port}/reports/customer-portal`;
  const summary = await (await fetch(base)).json() as { kpis: Record<string, number> };
  const metrics: Record<string, string> = {
    registered_enabled: "registered_and_enabled", disabled_access: "disabled",
    pending_access_requests: "pending_access_requests", total_active_customers: "total_customers",
    active_7d: "active_customers_7d", active_30d: "active_customers_30d",
    visible_invoices: "visible_invoices_total", hidden_invoices: "hidden_invoices_total",
    customers_visible_invoices: "customers_with_visible_invoices", customers_hidden_invoices: "customers_with_hidden_invoices",
  };
  const results: Record<string, Array<{ id: string; label: string; description: string; href: string }>> = {};
  for (const [detail, kpi] of Object.entries(metrics)) {
    const response = await fetch(`${base}?detail=${detail}`);
    assert.equal(response.status, 200, detail);
    assert.match(response.headers.get("cache-control") || "", /no-store/);
    const body = await response.json() as { items: typeof results[string] };
    assert.equal(body.items.length, summary.kpis[kpi], detail);
    results[detail] = body.items;
  }
  assert.equal(results.hidden_invoices.length, 1001);
  assert.ok(results.hidden_invoices.some((item) => item.description.includes("unknown")));
  assert.ok(results.hidden_invoices.some((item) => item.description.includes("unexpected")));
  assert.deepEqual(results.customers_hidden_invoices.map((item) => item.label), ["Bob Inactive (inactive)"]);
  assert.deepEqual(results.pending_access_requests.map((item) => item.href), [
    "/customers/c1?portal=1&request=r1", "/customers/c1?portal=1&request=r2",
  ]);
  assert.equal((await fetch(`${base}?detail=invalid`)).status, 400);
  role = "bookkeeper";
  assert.equal((await fetch(`${base}?detail=pending_access_requests`)).status, 403);
  bustInvoicingCache(tenantId);
  invoicingEnabled = false;
  assert.equal((await fetch(`${base}?detail=hidden_invoices`)).status, 403);
  role = "admin";
  failCustomers = true;
  assert.equal((await fetch(`${base}?detail=disabled_access`)).status, 500);
});

test("portal status selects the requested pending request within the customer's tenant", async (t) => {
  const tenantId = "tenant-1";
  const customerId = "customer-1";
  const requestId = "request-1";
  const originalFetch = globalThis.fetch;
  t.mock.method(globalThis, "fetch", async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (url.hostname === "127.0.0.1") return originalFetch(input, init);
    assert.equal(url.searchParams.get("tenant_id"), `eq.${tenantId}`);
    assert.equal(url.searchParams.get("customer_id"), `eq.${customerId}`);
    if (url.pathname.endsWith("/customer_portal_access_requests")) {
      assert.equal(url.searchParams.get("id"), `eq.${requestId}`);
      assert.equal(url.searchParams.get("status"), "eq.pending");
      return Response.json({ id: requestId, requested_email: "selected@example.test", requested_at: "2026-01-01T00:00:00Z" });
    }
    if (url.pathname.endsWith("/customer_portal_users")) return Response.json(null);
    assert.ok(url.pathname.endsWith("/invoices"));
    return Response.json([]);
  });
  const route = customerRouter.stack.find((layer) => layer.route?.path === "/customers/:id/portal-status")?.route;
  assert.ok(route);
  const app = express();
  app.use((req, _res, next) => { Object.assign(req, { tenantId }); next(); });
  app.get("/customers/:id/portal-status", route.stack[route.stack.length - 1].handle);
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server.once("listening", resolve));
  t.after(() => new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve())));
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const response = await fetch(`http://127.0.0.1:${address.port}/customers/${customerId}/portal-status?request_id=${requestId}`);
  assert.equal(response.status, 200);
  const body = await response.json() as { pending_access_request: { id: string } };
  assert.equal(body.pending_access_request.id, requestId);
});
