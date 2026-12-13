import assert from "node:assert/strict";
import test from "node:test";

process.env.SUPABASE_URL = "https://enrichment-worker-test.invalid";
process.env.SUPABASE_SERVICE_ROLE_KEY = "test-database-key";
process.env.BRAVE_SEARCH_API_KEY = "test-brave-key";
const { runCompanyEnrichmentWorkerOnce } = await import("./company-enrichment");

test("worker persists completed work and stops the pilot on Brave failures", async t => {
  let braveStatus = 200;
  const completed: Array<Record<string, unknown>> = [];
  t.mock.method(globalThis, "fetch", async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (url.hostname === "api.search.brave.com") {
      return braveStatus === 200
        ? Response.json({ type: "search", query: { original: "example" } })
        : Response.json({ error: "quota" }, { status: braveStatus });
    }
    assert.equal(url.hostname, "enrichment-worker-test.invalid");
    if (url.pathname.endsWith("/rpc/claim_company_enrichment_task_v2")) {
      return Response.json([{
        task_id: "task-1", token: "lease-1", company_number: "00123456",
        company_name: "Example", registered_town: "London", source: "brave", overture_import_id: null,
      }]);
    }
    assert.ok(url.pathname.endsWith("/rpc/finish_company_enrichment_task"));
    completed.push(JSON.parse(String(init?.body)));
    return Response.json(true);
  });

  await runCompanyEnrichmentWorkerOnce();
  assert.deepEqual(completed[0], {
    p_task_id: "task-1", p_token: "lease-1", p_error: null, p_fatal: false, p_candidates: [],
  });
  braveStatus = 429;
  await runCompanyEnrichmentWorkerOnce();
  assert.deepEqual(completed[1], {
    p_task_id: "task-1", p_token: "lease-1", p_error: "Brave Search returned HTTP 429", p_fatal: true, p_candidates: [],
  });
});

test("Overture tasks use their pinned snapshot without requiring a Brave key", async t => {
    const key = process.env.BRAVE_SEARCH_API_KEY;
    delete process.env.BRAVE_SEARCH_API_KEY;
    t.after(() => { if (key !== undefined) process.env.BRAVE_SEARCH_API_KEY = key; });
    let finished: Record<string, unknown> | undefined;
    const candidate = {
      source_id: "release:place", website_url: null, search_url: "https://docs.overturemaps.org/guides/places/",
      search_title: "Example", search_description: "", contacts: [{ type: "phone", value: "123" }], pages: [], scrape_error: null,
    };
    t.mock.method(globalThis, "fetch", async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
      const url = new URL(input instanceof Request ? input.url : String(input));
      assert.equal(url.hostname, "enrichment-worker-test.invalid");
      if (url.pathname.endsWith("/rpc/claim_company_enrichment_task_v2")) {
        return Response.json([{ task_id: "task-2", token: "lease-2", company_number: "00123456",
          company_name: "Example", registered_town: "London", source: "overture", overture_import_id: "snapshot-1" }]);
      }
      if (url.pathname.endsWith("/overture_company_matches")) {
        assert.equal(url.searchParams.get("import_id"), "eq.snapshot-1");
        assert.equal(url.searchParams.get("company_number"), "eq.00123456");
        return Response.json([{ candidate }]);
      }
      assert.ok(url.pathname.endsWith("/rpc/finish_company_enrichment_task"));
      finished = JSON.parse(String(init?.body));
      return Response.json(true);
    });
    assert.equal(await runCompanyEnrichmentWorkerOnce(), true);
    assert.deepEqual(finished?.p_candidates, [candidate]);
    assert.equal(finished?.p_error, null);
});
