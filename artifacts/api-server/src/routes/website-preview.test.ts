import assert from "node:assert/strict";
import test from "node:test";
import express from "express";
import { createWebsitePreviewToken } from "../lib/website-preview-token";

process.env.SUPABASE_URL = "https://preview-route-test.invalid";
process.env.SUPABASE_SERVICE_ROLE_KEY = "test-database-key";
process.env.RENDERER_SECRET = "test-renderer-secret";
process.env.RENDERER_PREVIEW_SECRET = "test-preview-secret";

const { default: router } = await import("./website-domains-blog");

test("preview API requires a valid website-scoped capability for data and blocks", async (t) => {
  const originalFetch = globalThis.fetch;
  const queriedTables: string[] = [];
  t.mock.method(globalThis, "fetch", async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (url.hostname === "127.0.0.1") return originalFetch(input, init);
    assert.equal(url.hostname, "preview-route-test.invalid");
    const table = url.pathname.split("/").pop()!;
    queriedTables.push(table);
    if (table === "website_pages") return Response.json({ website_id: "site-a" });
    if (table === "website_blocks") return Response.json([{ id: "block-1", block_type: "text", content: { text: "draft" }, sort_order: 0 }]);
    return Response.json(null);
  });

  const app = express();
  app.use(router);
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server.once("listening", resolve));
  t.after(() => new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve())));
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const base = `http://127.0.0.1:${address.port}`;
  const token = createWebsitePreviewToken("site-a", process.env.RENDERER_PREVIEW_SECRET!);
  const otherToken = createWebsitePreviewToken("site-b", process.env.RENDERER_PREVIEW_SECRET!);
  const expiredToken = createWebsitePreviewToken("site-a", process.env.RENDERER_PREVIEW_SECRET!, Date.now() - 16 * 60 * 1000);
  const request = (path: string, previewToken?: string) => fetch(`${base}${path}`, {
    headers: {
      "x-renderer-secret": "test-renderer-secret",
      ...(previewToken ? { "x-preview-token": previewToken } : {}),
    },
  });

  for (const candidate of [undefined, "invalid", otherToken, expiredToken]) {
    assert.equal((await request("/public/website/preview-data/site-a", candidate)).status, 401);
  }
  assert.deepEqual(queriedTables, []);
  assert.equal((await request("/public/website/preview-data/site-a", token)).status, 404);
  assert.deepEqual(queriedTables, ["websites"]);

  queriedTables.length = 0;
  assert.equal((await request("/public/website/preview-blocks/page-a", otherToken)).status, 401);
  assert.deepEqual(queriedTables, ["website_pages"]);
  const allowed = await request("/public/website/preview-blocks/page-a", token);
  assert.equal(allowed.status, 200);
  assert.match(JSON.stringify(await allowed.json()), /draft/);

  delete process.env.RENDERER_PREVIEW_SECRET;
  assert.equal((await request("/public/website/preview-data/site-a", token)).status, 503);
});
