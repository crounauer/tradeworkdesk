import assert from "node:assert/strict";
import test from "node:test";
import express from "express";

process.env.SUPABASE_URL = "https://heat-pump-service-test.invalid";
process.env.SUPABASE_SERVICE_ROLE_KEY = "test-database-key";
const { default: router } = await import("./heat-pump-service-records");

test("saving a heat pump service preserves the appliance due date unless explicitly supplied", async (t) => {
  const tenant = "11111111-1111-4111-8111-111111111111";
  const job = "22222222-2222-4222-8222-222222222222";
  const appliance = "33333333-3333-4333-8333-333333333333";
  const technician = "44444444-4444-4444-8444-444444444444";
  const record = {
    id: "55555555-5555-4555-8555-555555555555",
    job_id: job, technician_id: technician, service_date: "2026-01-01",
    next_service_due: "2027-01-01", created_at: "2026-01-01T00:00:00Z", updated_at: "2026-01-01T00:00:00Z",
  };
  const applianceUpdates: Record<string, unknown>[] = [];
  const originalFetch = globalThis.fetch;
  t.mock.method(globalThis, "fetch", async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (url.hostname === "127.0.0.1") return originalFetch(input, init);
    assert.equal(url.hostname, "heat-pump-service-test.invalid");
    const table = url.pathname.split("/").pop();
    if (table === "jobs" && url.searchParams.get("select") === "assigned_technician_id") {
      return Response.json({ assigned_technician_id: technician });
    }
    if (table === "jobs") return Response.json({ appliance_id: appliance });
    if (table === "heat_pump_service_records" && init?.method === "GET") return Response.json([{ id: record.id }]);
    if (table === "heat_pump_service_records") return Response.json(record);
    if (table === "appliances" && init?.method === "PATCH") {
      applianceUpdates.push(JSON.parse(String(init.body)));
      return new Response(null, { status: 204 });
    }
    assert.fail(`Unexpected request ${init?.method} ${table}`);
  });

  const app = express();
  app.use(express.json(), (req, _res, next) => {
    Object.assign(req, { tenantId: tenant, userId: technician });
    next();
  });
  for (const method of ["post", "patch"] as const) {
    const route = router.stack.find((layer) => layer.route?.path === "/jobs/:jobId/heat-pump-service"
      && layer.route.stack.some((handler) => handler.method === method))?.route;
    assert.ok(route);
    app[method]("/jobs/:jobId/heat-pump-service", ...route.stack.slice(3).map((layer) => layer.handle));
  }
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server.once("listening", resolve));
  t.after(() => new Promise<void>((resolve) => server.close(() => resolve())));
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const save = (method: "POST" | "PATCH", nextServiceDue?: string) => fetch(
    `http://127.0.0.1:${address.port}/jobs/${job}/heat-pump-service`,
    {
      method,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ service_date: "2026-02-01", next_service_due: nextServiceDue }),
    },
  );
  assert.equal((await save("POST")).status, 201);
  assert.equal((await save("PATCH")).status, 200);
  assert.equal((await save("POST", "2028-02-01")).status, 201);
  assert.equal((await save("PATCH", "2028-02-01")).status, 200);
  assert.equal(applianceUpdates.length, 4);
  assert.deepEqual(applianceUpdates.slice(0, 2), [
    { last_service_date: "2026-02-01" },
    { last_service_date: "2026-02-01" },
  ]);
  assert.equal(applianceUpdates[2].next_service_due, "2028-02-01");
  assert.equal(applianceUpdates[3].next_service_due, "2028-02-01");
});
