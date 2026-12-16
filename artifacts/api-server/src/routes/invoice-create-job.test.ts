import assert from "node:assert/strict";
import test from "node:test";
import express, { type RequestHandler } from "express";

process.env.SUPABASE_URL = "https://quote-booking-test.invalid";
process.env.SUPABASE_SERVICE_ROLE_KEY = "quote-booking-test-key";
const { default: invoicesRouter } = await import("./invoices");

test("Quote booking checks the sole technician's clashes and leave before creating a job", async t => {
  const tenantId = "tenant-1";
  let onLeave = false;
  const inserts: Array<Record<string, unknown>> = [];
  const originalFetch = globalThis.fetch;
  t.mock.method(globalThis, "fetch", async (input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (url.hostname === "127.0.0.1") return originalFetch(input, init);
    assert.equal(url.hostname, "quote-booking-test.invalid");
    const table = url.pathname.split("/").pop();
    let data: unknown;
    if (table === "invoices") data = init?.method === "PATCH" ? {} : { id: "quote-1", type: "quote", status: "accepted", customer_id: "customer-1", job_id: null };
    else if (table === "properties") data = { id: "property-1" };
    else if (table === "invoice_line_items") data = [];
    else if (table === "profiles") data = [{ id: "tech-1" }];
    else if (table === "calendar_holidays") data = onLeave ? [{
      technician_id: "tech-1", holiday_type: "technician_leave", name: "Annual leave",
      start_date: "2026-10-26", end_date: "2026-10-26", allow_bookings: false, profiles: { full_name: "Engineer" },
    }] : [];
    else if (table === "job_schedule_entries") {
      assert.equal(url.searchParams.get("assigned_technician_id"), "eq.tech-1");
      data = [{ id: "existing", job_ref: "JOB-2", scheduled_date: "2026-10-26", scheduled_time: "09:00", all_day: false, estimated_duration: 60, status: "scheduled" }];
    } else if (table === "company_settings") data = { job_number_prefix: "JOB", job_number_next: 1 };
    else if (table === "jobs" && init?.method === "POST") {
      inserts.push(JSON.parse(String(init.body)));
      data = { id: "new-job" };
    } else assert.fail(`Unexpected database access: ${table}`);
    return Response.json(data);
  });

  const layer = invoicesRouter.stack.find(layer => layer.route?.path === "/invoices/:id/create-job");
  assert.ok(layer?.route);
  const handler: RequestHandler = layer.route.stack[layer.route.stack.length - 1].handle;
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => { Object.assign(req, { tenantId, userId: "admin-1" }); next(); });
  app.post("/invoices/:id/create-job", handler);
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>(resolve => server.once("listening", resolve));
  t.after(() => new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve())));
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const book = (allow_job_clash: boolean) => fetch(`http://127.0.0.1:${address.port}/invoices/quote-1/create-job`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ property_id: "property-1", scheduled_date: "2026-10-26", scheduled_time: "09:00", allow_job_clash }),
  });

  const clash = await book(false);
  assert.equal(clash.status, 409);
  assert.equal((await clash.json() as { code: string }).code, "TECHNICIAN_JOB_CLASH");
  assert.equal(inserts.length, 0);
  const confirmed = await book(true);
  assert.equal(confirmed.status, 201, await confirmed.clone().text());
  assert.equal(inserts[0].assigned_technician_id, "tech-1");
  onLeave = true;
  const leave = await book(true);
  assert.equal(leave.status, 409);
  assert.equal((await leave.json() as { code: string }).code, "TECHNICIAN_LEAVE_CONFLICT");
  assert.equal(inserts.length, 1);
});
