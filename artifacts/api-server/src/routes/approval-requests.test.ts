import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import test, { type TestContext } from "node:test";
import express from "express";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

process.env.SUPABASE_URL = "https://approvals-test.invalid";
process.env.SUPABASE_SERVICE_ROLE_KEY = "approvals-test-key";
process.env.RESEND_API_KEY = "re_test";
const { default: approvalsRouter } = await import("./approval-requests");
const { default: mcpRouter } = await import("./mcp");
const { default: invoicesRouter } = await import("./invoices");
const { default: jobsRouter } = await import("./jobs");
const { default: customersRouter } = await import("./customers");
const { default: enquiriesRouter } = await import("./enquiries");

type Row = Record<string, unknown>;
const tenantA = "11111111-1111-4111-8111-111111111111";
const tenantB = "22222222-2222-4222-8222-222222222222";
const jobId = "33333333-3333-4333-8333-333333333333";
const customerId = "44444444-4444-4444-8444-444444444444";
const propertyId = "55555555-5555-4555-8555-555555555555";
const enquiryId = "66666666-6666-4666-8666-666666666666";
const priceId = "77777777-7777-4777-8777-777777777777";
const bookedJobId = "88888888-8888-4888-8888-888888888888";
const engineerId = "b0000000-0000-4000-8000-000000000002";
const assistant = "twa_claude";
const user = (n: number, role: string, tenant_id = tenantA) => ({ id: `b0000000-0000-4000-8000-00000000000${n}`, role, tenant_id, full_name: `User ${n}`, is_active: true, can_be_assigned_jobs: role === "technician" });
const users: Record<string, ReturnType<typeof user>> = {
  office: user(1, "office_staff"), technician: user(2, "technician"), outsider: user(3, "admin", tenantB), [assistant]: user(4, "admin"),
};

/** A small in-memory stand-in for the database, so state carries over between requests. */
async function start(t: TestContext) {
  process.env.MCP_TENANT_IDS = tenantA;
  process.env.MCP_DISABLED_TOOLS = "";
  const db: Record<string, Row[]> = {
    profiles: Object.values(users),
    tenants: [tenantA, tenantB].map((id) => ({ id, status: "active", stripe_subscription_id: "sub", plan_id: "plan" })),
    company_settings: [{ tenant_id: tenantA, singleton_id: "default", default_vat_rate: 20, currency: "GBP", invoices_enabled: true }],
    customers: [{ id: customerId, tenant_id: tenantA, first_name: "Jane", last_name: "Smith", email: "jane@private.test", is_active: true }],
    properties: [{ id: propertyId, tenant_id: tenantA, customer_id: customerId, address_line1: "1 High Street", postcode: "AB1 2CD", is_active: true }],
    enquiries: [{ id: enquiryId, tenant_id: tenantA, status: "new", contact_name: "Bob Jones", contact_email: "bob@private.test", contact_phone: "07700 900123", address_line1: "2 Low Road", postcode: "AB1 3EF", description: "New boiler please. Call 07700 900123 or bob@private.test", linked_customer_id: null }],
    product_catalogue: [{ id: priceId, tenant_id: tenantA, name: "Boiler", default_price: 1500, is_active: true }],
    service_catalogue: [], job_schedule_entries: [], calendar_holidays: [],
    jobs: [{ id: jobId, tenant_id: tenantA, customer_id: customerId, status: "completed", is_active: true, job_ref: "JOB-0001", job_type: "service", description: "Boiler service", from_quote_id: null, created_at: "2026-12-01T00:00:00Z" }, {
      id: bookedJobId, tenant_id: tenantA, customer_id: customerId, property_id: propertyId, status: "scheduled", is_active: true, job_ref: "JOB-0002", job_type: "service",
      priority: "medium", scheduled_date: "2098-06-02", scheduled_end_date: "2098-06-03", scheduled_time: "09:00:00", all_day: false, estimated_duration: 90,
      assigned_technician_id: engineerId, customer_confirmation_status: "confirmed", created_at: "2026-12-01T00:00:00Z", updated_at: "2026-12-01T00:00:00Z",
    }],
    job_services: [{ id: "s1", tenant_id: tenantA, job_id: jobId, service_name: "Annual service", quantity: 1, unit_price: 100 }],
    job_parts: [{ id: "p1", tenant_id: tenantA, job_id: jobId, part_name: "Filter", quantity: 2, unit_price: 10, status: "fitted" }],
    invoices: [], invoice_line_items: [], approval_requests: [], tenant_audit_log: [],
    assistant_connections: [{
      id: "c1", user_id: users[assistant].id, client_id: "claude", two_factor: false, access_hash: createHash("sha256").update(assistant).digest("hex"),
      access_expires_at: "2099-01-01T00:00:00Z", revoked_at: null,
    }],
  };
  const failures = new Set<string>();
  const emails: Row[] = [];
  const originalFetch = globalThis.fetch;
  t.mock.method(console, "log", () => {});
  t.mock.method(console, "error", () => {});
  t.mock.method(globalThis, "fetch", async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (url.hostname === "127.0.0.1") return originalFetch(input, init);
    if (url.hostname === "api.resend.com") {
      if (failures.has("email")) return Response.json({ name: "validation_error", message: "bad", statusCode: 422 }, { status: 422 });
      emails.push(JSON.parse(String(init?.body)));
      return Response.json({ id: "email-1" });
    }
    assert.equal(url.hostname, "approvals-test.invalid");
    const headers = new Headers(init?.headers);
    if (url.pathname === "/auth/v1/user") {
      const found = users[headers.get("authorization")!.replace("Bearer ", "")];
      return found ? Response.json({ id: found.id, email: "u@test.invalid" }) : Response.json({}, { status: 401 });
    }
    if (url.pathname.endsWith("/factors")) return Response.json([]);
    if (url.pathname.startsWith("/auth/v1/admin/users/")) return Response.json({ id: url.pathname.split("/").pop(), email: "u@test.invalid" });
    if (url.pathname.endsWith("/rpc/next_invoice_number")) return Response.json("INV-0001");

    const table = url.pathname.split("/").pop()!;
    const method = init?.method || "GET";
    if (failures.has(`${method} ${table}`)) return Response.json({ message: "database failure" }, { status: 500 });
    const all = (db[table] ??= []);
    const matches = (row: Row) => [...url.searchParams].every(([field, filter]) => {
      const [, op, value] = filter.match(/^(eq|neq|gt|gte|lt|lte|in|is)\.(.*)$/) ?? [];
      if (!op) return true;
      const actual = String(row[field] ?? "");
      if (op === "eq") return actual === value;
      if (op === "neq") return actual !== value;
      if (op === "gt") return actual > value;
      if (op === "gte") return actual >= value;
      if (op === "lt") return actual < value;
      if (op === "lte") return actual <= value;
      if (op === "in") return value.includes(actual);
      return true;
    });
    let rows: Row[];
    if (method === "POST") {
      const bodies = [JSON.parse(String(init?.body))].flat() as Row[];
      if (table === "approval_requests" && all.some((row) => row.status === "pending" && row.action === bodies[0].action && row.entity_id === bodies[0].entity_id)) {
        return Response.json({ code: "23505", message: "duplicate" }, { status: 409 });
      }
      rows = bodies.map((body) => ({ id: randomUUID(), created_at: new Date().toISOString(), ...(table === "approval_requests" ? { status: "pending" } : {}), decided_by: null, decided_at: null, result: null, ...body }));
      all.push(...rows);
    } else {
      rows = all.filter(matches);
      if (method === "PATCH") for (const row of rows) Object.assign(row, JSON.parse(String(init?.body)));
      if (method === "DELETE") db[table] = all.filter((row) => !rows.includes(row));
    }
    const responseHeaders = { "content-range": `0-0/${rows.length}` };
    if (method === "HEAD") return new Response(null, { headers: responseHeaders });
    if (!headers.get("accept")?.includes("vnd.pgrst.object")) return Response.json(rows, { headers: responseHeaders });
    return rows.length === 1 ? Response.json(rows[0]) : Response.json({ code: "PGRST116", message: "No rows", details: "The result contains 0 rows" }, { status: 406 });
  });

  const app = express();
  app.use(express.json());
  app.use("/api", approvalsRouter, invoicesRouter, jobsRouter, customersRouter, enquiriesRouter, mcpRouter);
  const server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  t.after(() => new Promise((resolve) => { server.closeAllConnections(); server.close(resolve); }));
  const origin = `http://127.0.0.1:${(server.address() as { port: number }).port}/api`;

  const post = async (token: string, path: string, body?: Row) => {
    const response = await fetch(`${origin}${path}`, {
      method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: JSON.stringify(body ?? {}),
    });
    return { status: response.status, body: await response.json() as Row };
  };
  return {
    db, failures, emails, post,
    ask: (token = "office") => post(token, "/approval-requests/job-invoice", { job_id: jobId }),
    async callTool(name: string, args: Row) {
      const client = new Client({ name: "test", version: "1" });
      await client.connect(new StreamableHTTPClientTransport(new URL(`${origin}/mcp`), { requestInit: { headers: { authorization: `Bearer ${assistant}` } } }));
      const result = await client.callTool({ name, arguments: args });
      await client.close();
      return { isError: result.isError === true, text: (result.content as { text: string }[])[0].text };
    },
  };
}

test("an assistant can ask, but only a person's approval creates the draft invoice", async (t) => {
  const { db, post, callTool } = await start(t);
  const asked = await callTool("request_invoice_approval", { job_id: jobId });
  assert.equal(asked.isError, false, asked.text);
  const { data } = JSON.parse(asked.text);
  assert.equal(data.request.total, 144);
  assert.equal(data.status, "pending");
  assert.equal(db.invoices.length, 0, "asking must not create an invoice");
  assert.equal(db.approval_requests[0].requested_client_id, "claude");

  for (const action of ["approve", "reject"]) {
    assert.equal((await post(assistant, `/approval-requests/${data.id}/${action}`)).status, 403, `assistant must not ${action}`);
  }
  assert.equal(db.approval_requests[0].status, "pending");

  const approved = await post("office", `/approval-requests/${data.id}/approve`);
  assert.equal(approved.status, 200, JSON.stringify(approved.body));
  assert.equal(approved.body.status, "completed");
  assert.equal(approved.body.decided_by_name, "User 1");
  assert.equal(db.invoices.length, 1);
  assert.equal(db.invoices[0].status, "draft");
  assert.equal(db.invoices[0].total, 144);
  assert.equal(db.invoices[0].created_by, users.office.id);
  assert.equal(db.invoice_line_items.length, 2);
  assert.deepEqual(db.tenant_audit_log.map((entry) => entry.event_type), ["approval_requested", "approval_completed"]);

  const seen = JSON.parse((await callTool("find_approval_requests", {})).text).data.requests[0];
  assert.equal(seen.status, "completed");
  assert.equal(seen.invoice_number, "INV-0001");
});

test("approving twice at once creates one invoice", async (t) => {
  const { db, post, ask } = await start(t);
  const { body } = await ask();
  const results = await Promise.all([1, 2].map(() => post("office", `/approval-requests/${body.id}/approve`)));
  assert.deepEqual(results.map((result) => result.status).sort(), [200, 409]);
  assert.equal(db.invoices.length, 1);
});

for (const [change, apply] of Object.entries<(db: Record<string, Row[]>) => void>({
  "a price": (db) => { db.job_services[0].unit_price = 500; },
  "the customer": (db) => { db.customers[0].last_name = "Jones"; },
  "an extra part": (db) => { db.job_parts.push({ ...db.job_parts[0], id: "p2", part_name: "Valve" }); },
  "the job being reopened": (db) => { db.jobs[0].status = "in_progress"; },
  "the job being deleted": (db) => { db.jobs[0].is_active = false; },
  "an invoice made by hand": (db) => { db.invoices.push({ id: randomUUID(), tenant_id: tenantA, job_id: jobId, type: "invoice", status: "sent", invoice_number: "INV-9" }); },
})) {
  test(`approval is refused after a change to ${change}`, async (t) => {
    const { db, post, ask } = await start(t);
    const { body } = await ask();
    apply(db);
    const before = db.invoices.length;
    assert.equal((await post("office", `/approval-requests/${body.id}/approve`)).status, 409);
    assert.equal(db.invoices.length, before);
    assert.equal(db.approval_requests[0].status, "outdated");
  });
}

test("asking again reuses an unchanged request and replaces an outdated one", async (t) => {
  const { db, ask } = await start(t);
  const first = await ask();
  assert.equal(first.status, 201);
  db.job_parts.push({ ...db.job_parts[0], id: "p2", part_name: "Valve" });
  const second = await ask();
  assert.equal(second.status, 201);
  assert.deepEqual(db.approval_requests.map((row) => row.status), ["outdated", "pending"]);
  db.job_parts.reverse();
  const third = await ask();
  assert.equal(third.status, 200, "database row order is not a change");
  assert.equal(third.body.id, second.body.id);
});

test("rejected and expired requests cannot be approved", async (t) => {
  const { db, post, ask } = await start(t);
  const { body } = await ask();
  assert.equal((await post("office", `/approval-requests/${body.id}/reject`)).status, 200);
  assert.equal((await post("office", `/approval-requests/${body.id}/approve`)).status, 409);
  const again = await ask();
  db.approval_requests[1].expires_at = "2020-01-01T00:00:00Z";
  assert.equal((await post("office", `/approval-requests/${again.body.id}/approve`)).status, 409);
  assert.equal(db.approval_requests[1].status, "expired");
  assert.equal(db.invoices.length, 0);
});

test("requests stay within the company and the invoicing roles", async (t) => {
  const { db, post, ask } = await start(t);
  assert.equal((await ask("technician")).status, 403);
  assert.equal((await ask("outsider")).status, 404);
  const { body } = await ask();
  assert.equal((await post("technician", `/approval-requests/${body.id}/approve`)).status, 403);
  for (const action of ["approve", "reject"]) {
    assert.equal((await post("outsider", `/approval-requests/${body.id}/${action}`)).status, 404);
  }
  assert.equal(db.approval_requests[0].status, "pending");
});

test("jobs that cannot be invoiced are refused with a reason", async (t) => {
  const { db, ask } = await start(t);
  db.job_services = [];
  db.job_parts = [];
  assert.match(String((await ask()).body.error), /nothing to charge/);
  db.jobs[0].status = "scheduled";
  assert.equal((await ask()).status, 400);
  assert.equal(db.approval_requests.length, 0);
});

test("a failed save is recorded, and a failed record never hides a real invoice", async (t) => {
  await t.test("save fails", async (t) => {
    const { db, failures, post, ask } = await start(t);
    const { body } = await ask();
    failures.add("POST invoice_line_items");
    assert.equal((await post("office", `/approval-requests/${body.id}/approve`)).status, 500);
    assert.equal(db.approval_requests[0].status, "failed");
    assert.equal(db.invoices.length, 0);
  });
  await t.test("audit log fails", async (t) => {
    const { db, failures, post, ask } = await start(t);
    const { body } = await ask();
    failures.add("POST tenant_audit_log");
    const approved = await post("office", `/approval-requests/${body.id}/approve`);
    assert.equal(approved.status, 200);
    assert.equal(approved.body.invoice_number, "INV-0001");
    assert.equal(db.approval_requests[0].status, "completed");
  });
});

const quote = { enquiry_id: enquiryId, works_order: "Replace boiler", lines: [
  { description: "Boiler", quantity: 1, unit_price: 1500, item_type: "product", price_list_id: priceId },
  { description: "Fitting", quantity: 8, unit_price: 50, item_type: "labour" },
] };
const booking = { customer_id: customerId, property_id: propertyId, job_type: "service", date: "2098-06-10", time: "10:30", duration_minutes: 60, description: "Annual service" };
const move = { job_id: bookedJobId, date: "2098-06-09", time: "13:00" };
const email = { customer_id: customerId, subject: "Your part has arrived", body: "Hi Jane,\n\nYour part is here." };
const clash = { id: "other", job_id: "other", tenant_id: tenantA, assigned_technician_id: engineerId, job_ref: "JOB-0009", status: "scheduled", is_active: true, all_day: false, estimated_duration: 60 };

test("an assistant can request a customer, but only approval creates it", async (t) => {
  const { db, post, callTool } = await start(t);
  const asked = await callTool("request_customer_approval", {
    first_name: "Alice", last_name: "Green", business_name: "Green Plumbing",
    email: "alice@private.test", phone: "07700 900456", postcode: "NE1 1AA",
  });
  assert.equal(asked.isError, false, asked.text);
  assert.doesNotMatch(asked.text, /private\.test|07700/);
  const { data } = JSON.parse(asked.text);
  assert.equal(data.request.customer_name, "Alice Green");
  assert.equal(db.customers.length, 1);

  const approved = await post("office", `/approval-requests/${data.id}/approve`);
  assert.equal(approved.status, 200, JSON.stringify(approved.body));
  assert.equal(db.customers.length, 2);
  assert.equal(approved.body.customer_id, db.customers[1].id);
  assert.deepEqual(
    [db.customers[1].first_name, db.customers[1].last_name, db.customers[1].business_name, db.customers[1].email],
    ["Alice", "Green", "Green Plumbing", "alice@private.test"],
  );
});

test("an enquiry approval creates its linked customer without sending an acknowledgement", async (t) => {
  const { db, post, callTool, emails } = await start(t);
  const asked = await callTool("request_enquiry_approval", {
    contact_name: "Chris Brown",
    contact_email: "chris@private.test",
    contact_phone: "07700 900789",
    description: "Please quote for a new boiler",
    postcode: "NE2 2BB",
  });
  assert.equal(asked.isError, false, asked.text);
  assert.doesNotMatch(asked.text, /private\.test|07700/);
  assert.equal(db.enquiries.length, 1);
  assert.equal(db.customers.length, 1);
  const { data } = JSON.parse(asked.text);
  assert.equal(data.request.creates_customer, true);

  const approved = await post("office", `/approval-requests/${data.id}/approve`);
  assert.equal(approved.status, 200, JSON.stringify(approved.body));
  assert.equal(db.enquiries.length, 2);
  assert.equal(db.customers.length, 2);
  assert.equal(db.enquiries[1].linked_customer_id, db.customers[1].id);
  assert.deepEqual([db.enquiries[1].source, db.enquiries[1].priority], ["other", "medium"]);
  assert.equal(approved.body.enquiry_id, db.enquiries[1].id);
  assert.equal(approved.body.customer_id, db.customers[1].id);
  assert.equal(emails.length, 0);
});

test("a quote for a new enquiry adds the customer and creates a draft, only on approval", async (t) => {
  const { db, post, callTool, emails } = await start(t);
  const asked = await callTool("request_quote_approval", quote);
  assert.equal(asked.isError, false, asked.text);
  const { data } = JSON.parse(asked.text);
  assert.equal(data.request.total, 2280);
  assert.deepEqual(data.request.warnings, ["1 price not from your price list"]);
  assert.equal(data.request.creates_customer, true);
  assert.doesNotMatch(asked.text, /private\.test|07700/, "contact details are for the approver only");
  assert.equal((db.approval_requests[0].preview as Row & { new_customer: Row }).new_customer.email, "bob@private.test");
  assert.equal(db.customers.length, 1);
  assert.equal((await post(assistant, `/approval-requests/${data.id}/approve`)).status, 403);

  const approved = await post("office", `/approval-requests/${data.id}/approve`);
  assert.equal(approved.status, 200, JSON.stringify(approved.body));
  assert.equal(db.invoices.length, 1);
  assert.deepEqual([db.invoices[0].type, db.invoices[0].status, db.invoices[0].total, db.invoices[0].works_order], ["quote", "draft", 2280, "Replace boiler"]);
  assert.deepEqual(db.invoice_line_items.map((line) => [line.description, line.catalogue_item_id]), [["Boiler", priceId], ["Fitting", null]]);
  const added = db.customers[1];
  assert.deepEqual([added.first_name, added.last_name, added.email], ["Bob", "Jones", "bob@private.test"]);
  assert.equal(db.invoices[0].customer_id, added.id);
  assert.equal(db.enquiries[0].linked_customer_id, added.id);
  assert.equal(emails.length, 0, "nothing is sent");
});

test("a booking and a move go through the normal job routes", async (t) => {
  const { db, post } = await start(t);
  const asked = await post("office", "/approval-requests/job", booking);
  assert.equal(asked.status, 201, JSON.stringify(asked.body));
  assert.deepEqual((asked.body.preview as Row).schedule, { date: "2098-06-10", time: "10:30", end_date: null, duration_minutes: 60, engineer_name: "User 2" });
  assert.equal(db.jobs.length, 2);
  const booked = await post("office", `/approval-requests/${asked.body.id}/approve`);
  assert.equal(booked.status, 200, JSON.stringify(booked.body));
  const job = db.jobs[2];
  assert.equal(booked.body.job_id, job.id);
  assert.deepEqual([job.scheduled_time, job.estimated_duration, job.assigned_technician_id, job.description], ["10:30", 60, engineerId, "Annual service"]);

  const moving = await post("office", "/approval-requests/move-job", move);
  assert.equal(moving.status, 201, JSON.stringify(moving.body));
  assert.deepEqual((moving.body.preview as Row).warnings, ["the customer confirmed the old time, so let them know"]);
  await post("office", `/approval-requests/${moving.body.id}/approve`);
  const moved = db.jobs[1];
  assert.equal(new Date(String(moved.scheduled_date)).toISOString().slice(0, 10), "2098-06-09");
  assert.deepEqual([moved.scheduled_time, moved.scheduled_end_date, moved.estimated_duration], ["13:00", "2098-06-10", 90], "keeps its length");
});

test("an email goes to the address on file, once, with the approver's wording", async (t) => {
  const { db, post, callTool, emails } = await start(t);
  const asked = await callTool("request_email_approval", { ...email, body: `${email.body} See http://evil.test or [your name]` });
  assert.doesNotMatch(asked.text, /jane@private/);
  const { data } = JSON.parse(asked.text);
  assert.equal(data.request.warnings.length, 2);
  assert.equal(emails.length, 0);

  const path = `/approval-requests/${data.id}/approve`;
  assert.equal((await post("office", path, { subject: "" })).status, 400);
  const results = await Promise.all([1, 2].map(() => post("office", path, { subject: "Part arrived", body: "Hi Jane, it is here." })));
  assert.deepEqual(results.map((result) => result.status).sort(), [200, 409]);
  assert.equal(emails.length, 1);
  assert.equal(emails[0].to, "jane@private.test");
  assert.equal(emails[0].subject, "Part arrived");
  assert.match(String(emails[0].html), /it is here/);
  assert.doesNotMatch(String(emails[0].html), /evil/);
  assert.deepEqual((({ subject, edited }) => ({ subject, edited }))(db.approval_requests[0].preview as Row), { subject: "Part arrived", edited: true });

  const reply = await post("office", "/approval-requests/message", { enquiry_id: enquiryId, subject: "Your enquiry", body: "Thanks Bob" });
  assert.equal((await post("office", `/approval-requests/${reply.body.id}/approve`)).status, 200);
  assert.equal(emails[1].to, "bob@private.test");
});

for (const [name, path, body, change] of [
  ["a quote after the enquiry is lost", "quote", quote, (db) => { db.enquiries[0].status = "lost"; }],
  ["a quote after the price list changes", "quote", quote, (db) => { db.product_catalogue[0].default_price = 1800; }],
  ["a booking after the engineer gets another job", "job", booking, (db) => { db.job_schedule_entries.push({ ...clash, scheduled_date: "2098-06-10", scheduled_time: "10:00" }); }],
  ["a move after someone else moved the job", "move-job", move, (db) => { Object.assign(db.jobs[1], { scheduled_date: "2098-06-05", scheduled_end_date: "2098-06-06" }); }],
  ["a move after the job is finished", "move-job", move, (db) => { db.jobs[1].status = "completed"; }],
  ["an email after the address changes", "message", email, (db) => { db.customers[0].email = "new@private.test"; }],
  ["a customer after a duplicate is added", "customer", { first_name: "Alice", last_name: "Green", email: "alice@private.test" }, (db) => {
    db.customers.push({ id: randomUUID(), tenant_id: tenantA, first_name: "Alice", last_name: "Green", email: "alice@private.test", is_active: true });
  }],
] as [string, string, Row, (db: Record<string, Row[]>) => void][]) {
  test(`approval is refused for ${name}`, async (t) => {
    const { db, post, emails } = await start(t);
    const asked = await post("office", `/approval-requests/${path}`, body);
    assert.equal(asked.status, 201, JSON.stringify(asked.body));
    change(db);
    const before = JSON.stringify([db.jobs, db.invoices, db.customers]);
    const approved = await post("office", `/approval-requests/${asked.body.id}/approve`);
    assert.equal(approved.status, 409);
    assert.match(String(approved.body.error), /Nothing was done/);
    assert.equal(JSON.stringify([db.jobs, db.invoices, db.customers]), before);
    assert.equal(emails.length, 0);
    assert.equal(db.approval_requests[0].status, "outdated");
  });
}

test("requests that cannot work are refused with a reason the assistant can act on", async (t) => {
  const { db, post } = await start(t);
  const ask = async (path: string, body: Row, token = "office") => { const { status, body: reply } = await post(token, `/approval-requests/${path}`, body); return `${status} ${reply.error}`; };
  assert.match(await ask("job", { ...booking, date: "2020-01-01" }), /^400 .*already passed/);
  assert.match(await ask("job", { ...booking, date: "2098-02-30" }), /^400 .*real date/);
  assert.match(await ask("job", { ...booking, property_id: customerId }), /^404/);
  assert.match(await ask("job", { ...booking, engineer_id: users.office.id }), /^404 .*assigned jobs/);
  db.job_schedule_entries.push({ ...clash, scheduled_date: "2098-06-10", scheduled_time: "10:00" });
  assert.match(await ask("job", booking), /^409 User 2 already has JOB-0009/);
  assert.match(await ask("move-job", { job_id: bookedJobId, date: "2098-06-02" }), /^400 .*already booked for then/);
  assert.match(await ask("move-job", { job_id: jobId, date: "2098-06-02" }), /^409 .*completed/);
  assert.match(await ask("quote", { ...quote, customer_id: customerId }), /^400/);
  assert.match(await ask("quote", { ...quote, lines: [] }), /^400/);
  db.customers[0].email = null;
  assert.match(await ask("message", email), /^400 .*no email address/);
  for (const path of ["quote", "job", "move-job", "message"]) {
    assert.match(await ask(path, { quote, job: booking, "move-job": move, message: email }[path]!, "outsider"), /^404/, `${path} stays within the company`);
  }
  for (const path of ["quote", "customer", "enquiry", "job", "move-job", "message"]) {
    assert.match(await ask(path, {}, "technician"), /^403/);
  }
  assert.equal(db.approval_requests.length, 0);
});

test("different requests wait side by side, and a correction replaces the one it names", async (t) => {
  const { db, post } = await start(t);
  const first = await post("office", "/approval-requests/message", email);
  assert.equal((await post("office", "/approval-requests/message", email)).body.id, first.body.id, "a retry does not queue twice");
  await post("office", "/approval-requests/message", { ...email, subject: "Something else" });
  assert.deepEqual(db.approval_requests.map((row) => row.status), ["pending", "pending"]);
  await post("office", "/approval-requests/message", { ...email, subject: "Corrected", replaces: first.body.id });
  assert.deepEqual(db.approval_requests.map((row) => row.status), ["outdated", "pending", "pending"]);
  const filler = Array.from({ length: 50 }, () => ({ ...db.approval_requests[1], id: randomUUID(), entity_id: randomUUID() }));
  db.approval_requests.push(...filler);
  assert.equal((await post("office", "/approval-requests/message", { ...email, subject: "One more" })).status, 409);
});

test("a finance user sees and decides only what their role allows", async (t) => {
  users.bookkeeper = user(5, "bookkeeper");
  t.after(() => { delete users.bookkeeper; });
  const { post } = await start(t);
  const asked = await post("office", "/approval-requests/message", email);
  assert.equal((await post("bookkeeper", `/approval-requests/${asked.body.id}/approve`)).status, 403);
  assert.equal((await post("bookkeeper", `/approval-requests/${asked.body.id}/reject`)).status, 403);
  assert.equal((await post("bookkeeper", "/approval-requests/message", email)).status, 403);
  assert.equal((await post("bookkeeper", "/approval-requests/job-invoice", { job_id: jobId })).status, 201);
});

test("a request goes back to waiting if it could not be checked", async (t) => {
  const { db, failures, post, emails } = await start(t);
  const asked = await post("office", "/approval-requests/message", email);
  failures.add("GET customers");
  assert.equal((await post("office", `/approval-requests/${asked.body.id}/approve`)).status, 503);
  assert.deepEqual([db.approval_requests[0].status, db.approval_requests[0].decided_by, emails.length], ["pending", null, 0]);
  failures.clear();
  assert.equal((await post("office", `/approval-requests/${asked.body.id}/approve`)).status, 200);
});

test("an email that may not have been sent is never offered as safe to repeat", async (t) => {
  const { db, failures, post } = await start(t);
  const asked = await post("office", "/approval-requests/message", email);
  failures.add("email");
  const approved = await post("office", `/approval-requests/${asked.body.id}/approve`);
  assert.equal(approved.status, 500);
  assert.match(String(approved.body.error), /Check before asking again/);
  assert.equal(db.approval_requests[0].status, "failed");
});
