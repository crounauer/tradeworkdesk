import assert from "node:assert/strict";
import test from "node:test";
import express from "express";

process.env.SUPABASE_URL = "https://appliance-service-test.invalid";
process.env.SUPABASE_SERVICE_ROLE_KEY = "test-database-key";
const { default: router } = await import("./service-records");

test("service records can use moved appliances only when linked to the original job", async (t) => {
  const tenant = "11111111-1111-4111-8111-111111111111";
  const job = "22222222-2222-4222-8222-222222222222";
  const appliance = "33333333-3333-4333-8333-333333333333";
  const technician = "44444444-4444-4444-8444-444444444444";
  let assigned = true;
  let priorRecord = false;
  let inserts = 0;
  const originalFetch = globalThis.fetch;
  t.mock.method(globalThis, "fetch", async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (url.hostname === "127.0.0.1") return originalFetch(input, init);
    assert.equal(url.hostname, "appliance-service-test.invalid");
    const table = url.pathname.split("/").pop();
    if (init?.method !== "POST") assert.equal(url.searchParams.get("tenant_id"), `eq.${tenant}`);
    if (table === "jobs" && url.searchParams.get("select") === "assigned_technician_id") {
      return Response.json({ assigned_technician_id: technician });
    }
    if (table === "jobs") return Response.json([{ property_id: "original-property", appliance_id: null }]);
    if (table === "appliances") return Response.json([{ property_id: "new-property" }]);
    if (table === "job_appliances") return Response.json(assigned ? [{ id: "assignment" }] : []);
    if (table === "service_records" && init?.method === "POST") {
      inserts++;
      return Response.json({
        id: "55555555-5555-4555-8555-555555555555", job_id: job, appliance_id: appliance,
        technician_id: technician, created_at: "2026-01-01T00:00:00Z", updated_at: "2026-01-01T00:00:00Z",
      });
    }
    if (table === "service_records") return Response.json(priorRecord ? [{ id: "previous-record" }] : []);
    assert.fail(`Unexpected table ${table}`);
  });

  const route = router.stack.find((layer) => layer.route?.path === "/service-records" && layer.route.stack.some((handler) => handler.method === "post"))?.route;
  assert.ok(route);
  const app = express();
  app.use(express.json(), (req, _res, next) => {
    Object.assign(req, { tenantId: tenant });
    next();
  });
  app.post("/service-records", ...route.stack.slice(2).map((layer) => layer.handle));
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server.once("listening", resolve));
  t.after(() => new Promise<void>((resolve) => server.close(() => resolve())));
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const create = () => fetch(`http://127.0.0.1:${address.port}/service-records`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ job_id: job, appliance_id: appliance, technician_id: technician }),
  });
  assert.equal((await create()).status, 201);
  assigned = false;
  assert.equal((await create()).status, 400);
  priorRecord = true;
  assert.equal((await create()).status, 201);
  assert.equal(inserts, 2);
});
