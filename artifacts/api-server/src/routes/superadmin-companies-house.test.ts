import assert from "node:assert/strict";
import test from "node:test";
import express from "express";

process.env.SUPABASE_URL = "https://companies-house-test.invalid";
process.env.SUPABASE_SERVICE_ROLE_KEY = "test-service-key";
const { default: router } = await import("./superadmin-companies-house");

test("Companies House records are restricted to super admins and searched in pages", async t => {
  let role = "admin";
  let reads = 0;
  const originalFetch = globalThis.fetch;
  t.mock.method(globalThis, "fetch", async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (url.hostname === "127.0.0.1") return originalFetch(input, init);
    assert.equal(url.hostname, "companies-house-test.invalid");
    assert.equal(url.pathname, "/rest/v1/companies_house_businesses");
    reads++;
    if (url.searchParams.has("company_number")) {
      assert.equal(url.searchParams.get("company_number"), "eq.00123456");
      return Response.json({ company_number: "00123456", company_name: "Example", source_data: { CompanyName: "Example" }, imported_at: "2026-01-01" });
    }
    assert.equal(url.searchParams.get("offset"), "50");
    assert.equal(url.searchParams.get("limit"), "50");
    assert.equal(url.searchParams.get("order"), "company_name.asc,company_number.asc");
    assert.equal(url.searchParams.get("or"), '(company_name.ilike."%a,b%",company_number.ilike."%a,b%",registered_town.ilike."%a,b%",registered_postcode.ilike."%a,b%")');
    return Response.json([{ company_number: "00123456" }], { headers: { "content-range": "50-50/51" } });
  });

  const app = express();
  app.use("/api", router);
  app.use((req, _res, next) => { Object.assign(req, { userRole: role }); next(); });
  for (const path of ["/platform/companies-house", "/platform/companies-house/:number"]) {
    const route = router.stack.find(layer => layer.route?.path === path)?.route;
    assert.ok(route);
    app.get(path, ...route.stack.slice(1).map(layer => layer.handle));
  }
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>(resolve => server.once("listening", resolve));
  t.after(() => new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve())));
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const base = `http://127.0.0.1:${address.port}`;

  assert.equal((await fetch(`${base}/api/platform/companies-house`)).status, 401);
  assert.equal((await fetch(`${base}/platform/companies-house`)).status, 403);
  assert.equal((await fetch(`${base}/platform/companies-house/00123456`)).status, 403);
  assert.equal(reads, 0);

  role = "super_admin";
  assert.equal((await fetch(`${base}/platform/companies-house?page=-1`)).status, 400);
  assert.equal((await fetch(`${base}/platform/companies-house/invalid-number`)).status, 400);
  const list = await fetch(`${base}/platform/companies-house?page=1&search=a%2Cb`);
  assert.equal(list.status, 200);
  assert.match(list.headers.get("cache-control") || "", /no-store/);
  assert.deepEqual(await list.json(), { businesses: [{ company_number: "00123456" }], total: 51, page: 1, pageSize: 50 });
  const details = await fetch(`${base}/platform/companies-house/00123456`);
  assert.equal(details.status, 200);
  assert.match(details.headers.get("cache-control") || "", /no-store/);
  const detailBody = await details.json() as { source_data: Record<string, string> };
  assert.deepEqual(detailBody.source_data, { CompanyName: "Example" });
  assert.equal(reads, 2);
});
