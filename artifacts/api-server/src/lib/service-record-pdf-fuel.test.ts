import assert from "node:assert/strict";
import test from "node:test";

process.env.SUPABASE_URL = "https://supabase.example";
process.env.SUPABASE_SERVICE_ROLE_KEY = "test-key";

const { getFormFuelType } = await import("./service-record-pdf-fuel");

test("service record PDF uses its appliance fuel, not the job's linked appliance", async (t) => {
  t.mock.method(globalThis, "fetch", async (input: Parameters<typeof fetch>[0]) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    assert.equal(url.searchParams.get("id"), "eq.oil-appliance");
    assert.equal(url.searchParams.get("tenant_id"), "eq.tenant");
    return Response.json([{ fuel_type: "oil" }]);
  });
  assert.equal(await getFormFuelType("service_record", { appliance_id: "oil-appliance" }, "tenant", "gas"), "oil");
});

test("legacy and other forms retain the job fuel", async () => {
  assert.equal(await getFormFuelType("service_record", {}, "tenant", "gas"), "gas");
  assert.equal(await getFormFuelType("other", { appliance_id: "oil-appliance" }, "tenant", "gas"), "gas");
});

test("a missing service appliance fails instead of producing the wrong PDF", async (t) => {
  t.mock.method(globalThis, "fetch", async () => Response.json([]));
  await assert.rejects(getFormFuelType("service_record", { appliance_id: "missing" }, "tenant", "gas"), /Unable to load/);
});
