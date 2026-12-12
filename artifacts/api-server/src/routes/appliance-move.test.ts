import assert from "node:assert/strict";
import test from "node:test";
import express from "express";

process.env.SUPABASE_URL = "https://appliance-move-test.invalid";
process.env.SUPABASE_SERVICE_ROLE_KEY = "test-database-key";
const { default: router } = await import("./appliances");

test("moves only between the same customer's properties and rejects stale moves", async (t) => {
  const tenant = "11111111-1111-4111-8111-111111111111";
  const appliance = "22222222-2222-4222-8222-222222222222";
  const source = "33333333-3333-4333-8333-333333333333";
  const destination = "44444444-4444-4444-8444-444444444444";
  let currentProperty = source;
  let destinationCustomer = "customer";
  let destinationVisible = true;
  let writes = 0;
  const originalFetch = globalThis.fetch;
  t.mock.method(globalThis, "fetch", async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (url.hostname === "127.0.0.1") return originalFetch(input, init);
    assert.equal(url.hostname, "appliance-move-test.invalid");
    assert.equal(url.searchParams.get("tenant_id"), `eq.${tenant}`);
    const table = url.pathname.split("/").pop();
    if (table === "appliances" && init?.method === "PATCH") {
      writes++;
      assert.equal(url.searchParams.get("property_id"), `eq.${currentProperty}`);
      const body = JSON.parse(String(init.body)) as Record<string, unknown>;
      assert.equal(body.expected_property_id, undefined);
      currentProperty = String(body.property_id);
      return Response.json({
        id: appliance, property_id: currentProperty, is_active: true,
        created_at: "2026-01-01T00:00:00Z", updated_at: "2026-01-01T00:00:00Z",
      });
    }
    if (table === "appliances") return Response.json([{ property_id: currentProperty }]);
    if (table === "properties") return Response.json([
      { id: currentProperty, customer_id: "customer", is_active: true },
      ...(destinationVisible ? [{ id: destination, customer_id: destinationCustomer, is_active: true }] : []),
    ]);
    assert.fail(`Unexpected table ${table}`);
  });

  const route = router.stack.find((layer) => layer.route?.path === "/appliances/:id" && layer.route.stack.some((handler) => handler.method === "patch"))?.route;
  assert.ok(route);
  const app = express();
  app.use(express.json(), (req, _res, next) => {
    Object.assign(req, { tenantId: tenant });
    next();
  });
  app.patch("/appliances/:id", ...route.stack.slice(2).map((layer) => layer.handle));
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server.once("listening", resolve));
  t.after(() => new Promise<void>((resolve) => server.close(() => resolve())));
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const move = () => fetch(`http://127.0.0.1:${address.port}/appliances/${appliance}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ property_id: destination, expected_property_id: source }),
  });

  destinationCustomer = "another-customer";
  assert.equal((await move()).status, 400);
  destinationCustomer = "customer";
  destinationVisible = false;
  assert.equal((await move()).status, 400);
  destinationVisible = true;
  assert.equal((await move()).status, 200);
  assert.equal(currentProperty, destination);
  assert.equal((await move()).status, 409);
  assert.equal(writes, 1);
});

test("appliance deletion reports database failures and missing appliances", async (t) => {
  const tenant = "11111111-1111-4111-8111-111111111111";
  const appliance = "22222222-2222-4222-8222-222222222222";
  let outcome: "success" | "missing" | "failure" = "success";
  const originalFetch = globalThis.fetch;
  t.mock.method(globalThis, "fetch", async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (url.hostname === "127.0.0.1") return originalFetch(input, init);
    assert.equal(url.pathname, "/rest/v1/appliances");
    assert.equal(url.searchParams.get("tenant_id"), `eq.${tenant}`);
    assert.equal(url.searchParams.get("id"), `eq.${appliance}`);
    assert.equal(init?.method, "PATCH");
    assert.deepEqual(JSON.parse(String(init.body)), { is_active: false });
    if (outcome === "failure") return Response.json({ message: "Database update failed" }, { status: 500 });
    return Response.json(outcome === "missing" ? null : { id: appliance });
  });
  const route = router.stack.find((layer) => layer.route?.path === "/appliances/:id" && layer.route.stack.some((handler) => handler.method === "delete"))?.route;
  assert.ok(route);
  const app = express();
  app.use((req, _res, next) => {
    Object.assign(req, { tenantId: tenant });
    next();
  });
  app.delete("/appliances/:id", ...route.stack.slice(3).map((layer) => layer.handle));
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server.once("listening", resolve));
  t.after(() => new Promise<void>((resolve) => server.close(() => resolve())));
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const remove = () => fetch(`http://127.0.0.1:${address.port}/appliances/${appliance}`, { method: "DELETE" });
  assert.equal((await remove()).status, 204);
  outcome = "missing";
  assert.equal((await remove()).status, 404);
  outcome = "failure";
  const failure = await remove();
  assert.equal(failure.status, 500);
  assert.deepEqual(await failure.json(), { error: "Database update failed" });
});

test("creating appliances saves each burner stage and rejects invalid stages", async (t) => {
  const tenant = "11111111-1111-4111-8111-111111111111";
  const property = "22222222-2222-4222-8222-222222222222";
  const stages: string[] = [];
  const originalFetch = globalThis.fetch;
  t.mock.method(globalThis, "fetch", async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (url.hostname === "127.0.0.1") return originalFetch(input, init);
    if (url.pathname === "/rest/v1/properties") return Response.json({ tenant_id: tenant });
    assert.equal(url.pathname, "/rest/v1/appliances");
    assert.equal(init?.method, "POST");
    const body = JSON.parse(String(init.body)) as { burner_stage: string; tenant_id: string };
    assert.equal(body.tenant_id, tenant);
    stages.push(body.burner_stage);
    return Response.json(body);
  });
  const route = router.stack.find((layer) => layer.route?.path === "/appliances" && layer.route.stack.some((handler) => handler.method === "post"))?.route;
  assert.ok(route);
  const app = express();
  app.use(express.json(), (req, _res, next) => {
    Object.assign(req, { tenantId: tenant });
    next();
  });
  app.post("/appliances", ...route.stack.slice(2).map((layer) => layer.handle));
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server.once("listening", resolve));
  t.after(() => new Promise<void>((resolve) => server.close(() => resolve())));
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const create = (stage: string) => fetch(`http://127.0.0.1:${address.port}/appliances`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ property_id: property, fuel_type: "oil", boiler_type: "boiler", burner_stage: stage }),
  });
  for (const stage of ["single", "two", "fully_modulating"]) {
    const response = await create(stage);
    assert.equal(response.status, 201);
    const saved = await response.json() as { burner_stage: string };
    assert.equal(saved.burner_stage, stage);
  }
  assert.equal((await create("invalid")).status, 400);
  assert.deepEqual(stages, ["single", "two", "fully_modulating"]);
});
