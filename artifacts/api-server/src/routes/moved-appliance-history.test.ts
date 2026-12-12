import assert from "node:assert/strict";
import test from "node:test";
import express from "express";

process.env.SUPABASE_URL = "https://appliance-history-test.invalid";
process.env.SUPABASE_SERVICE_ROLE_KEY = "test-database-key";
const { default: router } = await import("./jobs");

test("the original job retains its moved appliance and rejects unrelated appliances", async (t) => {
  const tenant = "11111111-1111-4111-8111-111111111111";
  const job = "22222222-2222-4222-8222-222222222222";
  const property = "33333333-3333-4333-8333-333333333333";
  const moved = "44444444-4444-4444-8444-444444444444";
  const local = "55555555-5555-4555-8555-555555555555";
  const unrelated = "66666666-6666-4666-8666-666666666666";
  let writes = 0;
  const originalFetch = globalThis.fetch;
  t.mock.method(globalThis, "fetch", async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (url.hostname === "127.0.0.1") return originalFetch(input, init);
    assert.equal(url.hostname, "appliance-history-test.invalid");
    const table = url.pathname.split("/").pop();
    if (table !== "job_appliances" || init?.method !== "POST") {
      assert.equal(url.searchParams.get("tenant_id"), `eq.${tenant}`);
    }
    if (table === "jobs") return Response.json({ id: job, property_id: property, appliance_id: moved });
    if (table === "job_appliances" && (init?.method === "DELETE" || init?.method === "POST")) {
      writes++;
      return new Response(null, { status: 204 });
    }
    if (table === "job_appliances") return Response.json([{ appliance_id: moved }]);
    if (table === "service_records") return Response.json([{ appliance_id: moved }]);
    if (table === "appliances") {
      if (url.searchParams.has("property_id")) {
        const ids = url.searchParams.get("id");
        return Response.json(!ids || ids.includes(local) ? [{ id: local, property_id: property, fuel_type: "oil" }] : []);
      }
      return Response.json([{ id: moved, property_id: "new-property", fuel_type: "oil" }]);
    }
    assert.fail(`Unexpected table ${table}`);
  });

  const route = router.stack.find((layer) => layer.route?.path === "/jobs/:id/appliances" && layer.route.stack.some((handler) => handler.method === "get"))?.route;
  const updateRoute = router.stack.find((layer) => layer.route?.path === "/jobs/:id/appliances" && layer.route.stack.some((handler) => handler.method === "put"))?.route;
  assert.ok(route && updateRoute);
  const app = express();
  app.use(express.json(), (req, _res, next) => {
    Object.assign(req, { tenantId: tenant });
    next();
  });
  app.get("/jobs/:id/appliances", ...route.stack.slice(3).map((layer) => layer.handle));
  app.put("/jobs/:id/appliances", ...updateRoute.stack.slice(4).map((layer) => layer.handle));
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server.once("listening", resolve));
  t.after(() => new Promise<void>((resolve) => server.close(() => resolve())));
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const url = `http://127.0.0.1:${address.port}/jobs/${job}/appliances`;
  const list = await fetch(url);
  assert.equal(list.status, 200);
  const appliances = await list.json() as Array<{ id: string; assigned: boolean; linked: boolean }>;
  assert.deepEqual(appliances.find((item) => item.id === moved), { id: moved, property_id: "new-property", fuel_type: "oil", assigned: true, linked: true });

  const update = (ids: string[]) => fetch(url, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ appliance_ids: ids }),
  });
  assert.equal((await update([moved, unrelated])).status, 400);
  assert.equal(writes, 0);
  assert.equal((await update([moved, local])).status, 200);
  assert.equal(writes, 2);
});
