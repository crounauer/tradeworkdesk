import assert from "node:assert/strict";
import test from "node:test";

process.env.SUPABASE_URL = "https://assignable-technician-test.invalid";
process.env.SUPABASE_SERVICE_ROLE_KEY = "assignable-technician-test-key";
const { resolveJobTechnician } = await import("./assignable-technician");

test("Only a sole active eligible technician is automatically assigned", async t => {
  let rows: Array<{ id: string }> = [{ id: "tech-1" }];
  let fail = false;
  t.mock.method(globalThis, "fetch", async (input: Parameters<typeof fetch>[0]) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    assert.equal(url.searchParams.get("tenant_id"), "eq.tenant-1");
    assert.equal(url.searchParams.get("is_active"), "eq.true");
    assert.equal(url.searchParams.get("can_be_assigned_jobs"), "eq.true");
    assert.equal(url.searchParams.get("limit"), "2");
    return Response.json(fail ? { message: "Database unavailable" } : rows, { status: fail ? 500 : 200 });
  });

  assert.equal((await resolveJobTechnician("tenant-1", null)).technicianId, "tech-1");
  assert.equal((await resolveJobTechnician("tenant-1", "former-tech")).technicianId, "tech-1");
  rows = [{ id: "tech-1" }, { id: "tech-2" }];
  assert.equal((await resolveJobTechnician("tenant-1", "tech-2")).technicianId, "tech-2");
  assert.equal((await resolveJobTechnician("tenant-1")).technicianId, null);
  rows = [];
  assert.equal((await resolveJobTechnician("tenant-1", "former-tech")).technicianId, null);
  fail = true;
  assert.equal((await resolveJobTechnician("tenant-1")).error?.message, "Database unavailable");
});
