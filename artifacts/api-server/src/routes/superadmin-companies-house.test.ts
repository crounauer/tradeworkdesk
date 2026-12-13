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

test("enrichment pilots and individual reviews require super-admin access", async t => {
  const originalKey = process.env.BRAVE_SEARCH_API_KEY;
  delete process.env.BRAVE_SEARCH_API_KEY;
  t.after(() => {
    if (originalKey === undefined) delete process.env.BRAVE_SEARCH_API_KEY;
    else process.env.BRAVE_SEARCH_API_KEY = originalKey;
  });
  let role = "admin";
  let currentStatus = "pending";
  let writes = 0;
  let overtureReady = false;
  let extractionQueued = false;
  const candidateId = "22222222-2222-4222-8222-222222222222";
  const userId = "11111111-1111-4111-8111-111111111111";
  const originalFetch = globalThis.fetch;
  t.mock.method(globalThis, "fetch", async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (url.hostname === "127.0.0.1") return originalFetch(input, init);
    assert.equal(url.hostname, "companies-house-test.invalid");
    if (url.pathname.endsWith("/rpc/create_company_enrichment_job")) {
      writes++;
      const body = JSON.parse(String(init?.body));
      assert.equal(body.p_requested_by, userId);
      assert.equal(body.p_limit, 100);
      if (body.p_source === "overture" && !overtureReady) {
        return Response.json({ message: "No completed Overture import", code: "P0001" }, { status: 400 });
      }
      assert.ok(["brave", "overture"].includes(body.p_source));
      return Response.json(candidateId);
    }
    if (url.pathname.endsWith("/rpc/request_overture_extraction")) {
      writes++;
      assert.deepEqual(JSON.parse(String(init?.body)), { p_requested_by: userId });
      if (extractionQueued) return Response.json({ code: "23505", message: "duplicate" }, { status: 409 });
      extractionQueued = true;
      return Response.json(candidateId);
    }
    if (url.pathname.endsWith("/overture_extraction_jobs")) return Response.json(null);
    if (url.pathname.endsWith("/overture_extraction_worker")) return Response.json(null);
    if (url.pathname.endsWith("/company_enrichment_jobs")) return Response.json(null);
    if (url.pathname.endsWith("/overture_company_imports")) return Response.json(null);
    assert.equal(url.pathname, "/rest/v1/company_enrichment_candidates");
    if (init?.method === "PATCH") {
      writes++;
      const expected = url.searchParams.get("status");
      if (expected !== `eq.${currentStatus}`) return Response.json(null);
      const body = JSON.parse(String(init.body)) as { status: string; reviewed_by: string };
      assert.equal(body.reviewed_by, userId);
      currentStatus = body.status;
      return Response.json({ id: candidateId, status: currentStatus });
    }
    assert.equal(url.searchParams.get("status"), "eq.pending");
    return Response.json([{ id: candidateId, status: "pending" }], { headers: { "content-range": "0-0/1" } });
  });

  const app = express();
  app.use(express.json());
  app.use("/api", router);
  app.use((req, _res, next) => { Object.assign(req, { userRole: role, userId }); next(); });
  for (const [method, path] of [
    ["get", "/platform/companies-house-enrichment/job"],
    ["post", "/platform/companies-house-enrichment/job"],
    ["get", "/platform/companies-house-enrichment/overture-import"],
    ["post", "/platform/companies-house-enrichment/overture-import"],
    ["get", "/platform/companies-house-enrichment/candidates"],
    ["patch", "/platform/companies-house-enrichment/candidates/:id"],
  ] as const) {
    const route = router.stack.find(layer => layer.route?.path === path && layer.route.stack.some(entry => entry.method === method))?.route;
    assert.ok(route);
    app[method](path, ...route.stack.slice(1).map(layer => layer.handle));
  }
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>(resolve => server.once("listening", resolve));
  t.after(() => new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve())));
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const base = `http://127.0.0.1:${address.port}`;
  const request = (path: string, method: string, body?: object) => fetch(`${base}${path}`, {
    method, headers: { "Content-Type": "application/json" }, body: body && JSON.stringify(body),
  });

  assert.equal((await request("/api/platform/companies-house-enrichment/job", "POST")).status, 401);
  assert.equal((await request("/platform/companies-house-enrichment/job", "POST")).status, 403);
  assert.equal((await request("/platform/companies-house-enrichment/overture-import", "GET")).status, 403);
  assert.equal((await request("/platform/companies-house-enrichment/overture-import", "POST")).status, 403);
  assert.equal((await request(`/platform/companies-house-enrichment/candidates/${candidateId}`, "PATCH", { status: "approved", expected_status: "pending" })).status, 403);
  assert.equal(writes, 0);

  role = "super_admin";
  const extraction = await request("/platform/companies-house-enrichment/overture-import", "GET");
  assert.deepEqual(await extraction.json(), { job: null, worker_online: false });
  assert.match(extraction.headers.get("cache-control") || "", /no-store/);
  assert.equal((await request("/platform/companies-house-enrichment/overture-import", "POST")).status, 201);
  assert.equal((await request("/platform/companies-house-enrichment/overture-import", "POST")).status, 409);
  const job = await request("/platform/companies-house-enrichment/job", "GET");
  assert.deepEqual(await job.json(), { job: null, configured: false, overture: null });
  assert.equal((await request("/platform/companies-house-enrichment/job", "POST")).status, 503);
  assert.equal((await request("/platform/companies-house-enrichment/job", "POST", { source: "invalid" })).status, 400);
  assert.equal((await request("/platform/companies-house-enrichment/job", "POST", { source: "overture" })).status, 409);
  overtureReady = true;
  assert.equal((await request("/platform/companies-house-enrichment/job", "POST", { source: "overture" })).status, 201);
  process.env.BRAVE_SEARCH_API_KEY = "test-key";
  assert.equal((await request("/platform/companies-house-enrichment/job", "POST")).status, 201);
  const list = await request("/platform/companies-house-enrichment/candidates?status=pending", "GET");
  assert.equal(list.status, 200);
  assert.equal((await list.json() as { total: number }).total, 1);
  const decision = { status: "approved", expected_status: "pending" };
  assert.equal((await request(`/platform/companies-house-enrichment/candidates/${candidateId}`, "PATCH", decision)).status, 200);
  assert.equal((await request(`/platform/companies-house-enrichment/candidates/${candidateId}`, "PATCH", decision)).status, 409);
  assert.equal(currentStatus, "approved");
});
