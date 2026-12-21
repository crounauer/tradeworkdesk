import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import express, { type RequestHandler } from "express";

process.env.SUPABASE_URL = "https://search-test.invalid";
process.env.SUPABASE_SERVICE_ROLE_KEY = "search-test-key";

const { default: router } = await import("./search");
const tenantId = "11111111-1111-4111-8111-111111111111";

async function request(t: TestContext, query: string, database: (url: URL) => Response) {
  const originalFetch = globalThis.fetch;
  t.mock.method(globalThis, "fetch", async (...[input, init]: Parameters<typeof fetch>) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (url.hostname === "127.0.0.1") return originalFetch(input, init);
    assert.equal(url.hostname, "search-test.invalid");
    return database(url);
  });
  const layer = router.stack.find((item) => item.route?.path === "/search");
  assert.ok(layer?.route);
  const handler: RequestHandler = layer.route.stack[layer.route.stack.length - 1].handle;
  const app = express();
  app.use((req, _res, next) => { Object.assign(req, { tenantId }); next(); });
  app.get("/search", handler);
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server.once("listening", resolve));
  t.after(() => new Promise<void>((resolve, reject) => server.close((err) => err ? reject(err) : resolve())));
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  return fetch(`http://127.0.0.1:${address.port}/search?${query}`);
}

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json" } });
}

function customer(index: number) {
  return {
    id: `00000000-0000-4000-8000-${String(index).padStart(12, "0")}`,
    first_name: "Rob",
    last_name: index === 11 ? "Gordon" : `Roberts${index}`,
    is_active: true,
    created_at: "2026-01-01T00:00:00Z",
    updated_at: "2026-01-01T00:00:00Z",
  };
}

test("customer search returns subsequent matches with stable tenant-scoped pagination", async (t) => {
  const rows = Array.from({ length: 11 }, (_, i) => customer(i + 1));
  const database = (url: URL) => {
    if (!url.pathname.endsWith("/customers")) return json([]);
    assert.equal(url.searchParams.get("tenant_id"), `eq.${tenantId}`);
    assert.equal(url.searchParams.get("is_active"), "eq.true");
    assert.equal(url.searchParams.get("order"), "last_name.asc,first_name.asc,id.asc");
    assert.equal(url.searchParams.get("limit"), "11");
    const offset = Number(url.searchParams.get("offset"));
    return json(rows.slice(offset, offset + 11));
  };
  const first = await request(t, "q=rob", database);
  assert.equal(first.status, 200);
  const firstBody = await first.json() as { customers: Array<{ id: string }>; customers_has_more: boolean };
  assert.equal(firstBody.customers.length, 10);
  assert.equal(firstBody.customers_has_more, true);

  const second = await request(t, "q=rob&customer_offset=10", database);
  assert.equal(second.status, 200);
  const secondBody = await second.json() as { customers: Array<{ id: string }>; customers_has_more: boolean };
  assert.equal(secondBody.customers[0].id, customer(11).id);
  assert.equal(secondBody.customers_has_more, false);
});

test("customer search matches a full name across first and last name fields", async (t) => {
  const response = await request(t, "q=rob%20gordon", (url) => {
    if (!url.pathname.endsWith("/customers")) return json([]);
    assert.match(url.searchParams.get("or") || "", /and\(first_name\.ilike\."%rob%",last_name\.ilike\."%gordon%"\)/);
    return json([customer(11)]);
  });
  assert.equal(response.status, 200);
  const body = await response.json() as { customers: Array<{ last_name: string }> };
  assert.equal(body.customers[0].last_name, "Gordon");
});

test("customer search escapes punctuation and supports multi-part names", async (t) => {
  const response = await request(t, `q=${encodeURIComponent('Anne Marie O"Brien, Jr')}`, (url) => {
    if (!url.pathname.endsWith("/customers")) return json([]);
    assert.ok((url.searchParams.get("or") || "").includes(
      'and(first_name.ilike."%Anne Marie%",last_name.ilike."%O\\"Brien, Jr%")',
    ));
    return json([]);
  });
  assert.equal(response.status, 200);
});

test("customer search rejects invalid page offsets", async (t) => {
  const response = await request(t, "q=rob&customer_offset=-1", () => {
    assert.fail("Invalid offsets must not query the database");
  });
  assert.equal(response.status, 400);
});

test("customer search reports database errors instead of claiming no results", async (t) => {
  const response = await request(t, "q=rob", (url) =>
    url.pathname.endsWith("/customers") ? json({ message: "Database unavailable" }, 500) : json([]));
  assert.equal(response.status, 500);
});
