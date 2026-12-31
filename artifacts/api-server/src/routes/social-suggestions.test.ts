import assert from "node:assert/strict";
import test from "node:test";
import express from "express";

process.env.SUPABASE_URL = "https://social-suggestions-test.invalid";
process.env.SUPABASE_SERVICE_ROLE_KEY = "test-database-key";
process.env.SOCIAL_ENCRYPTION_KEY = "33".repeat(32);
process.env.AI_INTEGRATIONS_OPENAI_API_KEY = "test-openai-key";
process.env.AI_INTEGRATIONS_OPENAI_BASE_URL = "https://api.openai.com/v1";

const { default: router } = await import("./social");

test("suggestion generation is blocked before calling AI when the tenant has too few credits", async (t) => {
  const originalFetch = globalThis.fetch;
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    Object.assign(req, { tenantId: "tenant-1", userId: "user-1", userRole: "admin" });
    next();
  });

  const route = router.stack.filter((layer) => layer.route?.path === "/admin/social/suggestions")[1]?.route;
  assert.ok(route);
  app.post("/admin/social/suggestions", route.stack.at(-1)!.handle);

  t.mock.method(globalThis, "fetch", async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (url.hostname === "127.0.0.1") return originalFetch(input, init);

    assert.equal(url.hostname, "social-suggestions-test.invalid");
    const table = url.pathname.split("/").pop();
    if (table === "social_accounts") return Response.json([]);
    if (table === "tenant_addons") {
      return Response.json([{ id: "addon-1", addons: { feature_keys: ["ai_blog_writing"] } }]);
    }
    if (table === "tenants") {
      return Response.json([{ status: "trial", trial_ends_at: "2099-01-01T00:00:00.000Z" }]);
    }
    if (table === "addons") {
      return Response.json([{ id: "addon-1", usage_bundle_size: 1000, usage_bundle_price: 10 }]);
    }
    if (table === "tenant_addon_credits") {
      assert.equal(init?.method || "GET", "GET");
      return Response.json([{ credits_remaining: 9, total_purchased: 0 }]);
    }
    assert.fail(`Unexpected API request: ${url.pathname}`);
  });

  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server.once("listening", resolve));
  t.after(() => new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve())));
  const address = server.address();
  assert.ok(address && typeof address !== "string");

  const response = await fetch(`http://127.0.0.1:${address.port}/admin/social/suggestions`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({}),
  });

  assert.equal(response.status, 402);
  assert.deepEqual(await response.json(), {
    error: "Not enough AI credits to generate suggestions. Top up your AI credits and try again.",
    code: "insufficient_ai_credits",
    creditsRequired: 10,
    credits: {
      creditsRemaining: 9,
      trialCreditsRemaining: 9,
      purchasedCreditsRemaining: 0,
      bundleSize: 1000,
      bundlePrice: 10,
    },
  });
});

test("suggestion prompts longer than the limit are rejected before reserving credits", async (t) => {
  const originalFetch = globalThis.fetch;
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    Object.assign(req, { tenantId: "tenant-1", userId: "user-1", userRole: "admin" });
    next();
  });

  const route = router.stack.filter((layer) => layer.route?.path === "/admin/social/suggestions")[1]?.route;
  assert.ok(route);
  app.post("/admin/social/suggestions", route.stack.at(-1)!.handle);

  t.mock.method(globalThis, "fetch", async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (url.hostname === "127.0.0.1") return originalFetch(input, init);
    assert.fail(`Unexpected API request before prompt validation: ${url.pathname}`);
  });

  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server.once("listening", resolve));
  t.after(() => new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve())));
  const address = server.address();
  assert.ok(address && typeof address !== "string");

  const response = await fetch(`http://127.0.0.1:${address.port}/admin/social/suggestions`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ prompt: "x".repeat(501) }),
  });

  assert.equal(response.status, 400);
  assert.deepEqual(await response.json(), {
    error: "prompt must be 500 characters or fewer",
  });
});

test("tenant suggestions respect privacy and auto-post approval settings", async (t) => {
  let creditsRemaining = 100;
  let openAiCalls = 0;
  let insertedSuggestions: Array<Record<string, unknown>> = [];
  let insertedAutoPosts: Array<Record<string, unknown>> = [];
  let replacedPendingSuggestions = false;
  let handledAutoPostSuggestions = false;
  const originalFetch = globalThis.fetch;
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    Object.assign(req, { tenantId: "tenant-1", userId: "user-1", userRole: "admin" });
    next();
  });

  const route = router.stack.filter((layer) => layer.route?.path === "/admin/social/suggestions")[1]?.route;
  assert.ok(route);
  app.post("/admin/social/suggestions", route.stack.at(-1)!.handle);

  t.mock.method(globalThis, "fetch", async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (url.hostname === "127.0.0.1") return originalFetch(input, init);

    if (url.hostname === "api.openai.com") {
      openAiCalls++;
      const requestBody = JSON.parse(String(init?.body)) as {
        messages: Array<{ role: string; content: string }>;
      };
      const systemPrompt = requestBody.messages.find((message) => message.role === "system")?.content || "";
      const userPrompt = requestBody.messages.find((message) => message.role === "user")?.content || "";
      const tenantGeneration = systemPrompt.includes("on behalf of that business, not TradeWorkDesk");
      if (tenantGeneration) {
        assert.match(systemPrompt, /Treat job and customer details as private/);
        assert.match(systemPrompt, /optional user focus as topic, audience, or target-area guidance/);
        assert.match(userPrompt, /Focus on winter boiler checks in Inverurie/);
        assert.doesNotMatch(userPrompt, /Geoff Catto|Ellon|JOB-0303/);
      }
      const generatedContent = tenantGeneration
        ? [
            { entityId: "job-job-1", platform: "x", content: "X post" },
            { entityId: "job-job-1", platform: "facebook", content: "Facebook post" },
            { entityId: "job-job-1", platform: "instagram", content: "TradeWorkDesk makes it easier to manage jobs." },
          ]
        : [{
            entityId: userPrompt.match(/Item IDs in order: ([^,\n]+)/)?.[1],
            platform: "facebook",
            content: "A marketing update for trades.",
          }];
      return Response.json({
        id: "chatcmpl-test",
        object: "chat.completion",
        created: 1,
        model: "gpt-4o-mini",
        choices: [{
          index: 0,
          finish_reason: "stop",
          message: {
            role: "assistant",
            content: JSON.stringify(generatedContent),
          },
        }],
        usage: { prompt_tokens: 100, completion_tokens: 50, total_tokens: 150 },
      });
    }

    assert.equal(url.hostname, "social-suggestions-test.invalid");
    const table = url.pathname.split("/").pop();
    if (table === "social_accounts") {
      return Response.json([
        {
          id: "facebook-account",
          platform: "facebook",
          is_active: true,
          auto_post: true,
          auto_post_requires_approval: false,
          auto_post_mode: "immediate",
        },
        {
          id: "facebook-review-only-account",
          platform: "facebook",
          is_active: true,
          auto_post: false,
          auto_post_requires_approval: true,
          auto_post_mode: "immediate",
        },
        {
          id: "x-account",
          platform: "x",
          is_active: true,
          auto_post: true,
          auto_post_requires_approval: true,
          auto_post_mode: "immediate",
        },
      ]);
    }
    if (table === "tenant_addons") {
      return Response.json([{ id: "addon-1", addons: { feature_keys: ["ai_blog_writing"] } }]);
    }
    if (table === "tenants") {
      return Response.json([{ status: "trial", trial_ends_at: "2099-01-01T00:00:00.000Z" }]);
    }
    if (table === "addons") {
      return Response.json([{ id: "addon-1", usage_bundle_size: 2500, usage_bundle_price: 25 }]);
    }
    if (table === "tenant_addon_credits") {
      if (init?.method === "PATCH") {
        creditsRemaining = JSON.parse(String(init.body)).credits_remaining;
        return Response.json([{ id: "credit-row" }]);
      }
      return Response.json([{ id: "credit-row", credits_remaining: creditsRemaining, total_purchased: 30 }]);
    }
    if (table === "social_suggestions") {
      if (init?.method === "POST") {
        insertedSuggestions = JSON.parse(String(init.body)) as Array<Record<string, unknown>>;
        return Response.json(insertedSuggestions.map((row, index) => ({
          ...row,
          id: `suggestion-${index + 1}`,
        })), { status: 201 });
      }
      if (init?.method === "PATCH") {
        const update = JSON.parse(String(init.body)) as Record<string, unknown>;
        assert.equal(typeof update.updated_at, "string");
        if (update.status === "replaced") replacedPendingSuggestions = true;
        if (update.status === "scheduled") handledAutoPostSuggestions = true;
        return new Response(null, { status: 204 });
      }
    }
    if (table === "website_pages" || table === "company_settings") return Response.json([]);
    if (table === "social_posts" && init?.method === "POST") {
      insertedAutoPosts = JSON.parse(String(init.body)) as Array<Record<string, unknown>>;
      return new Response(null, { status: 201 });
    }
    if (table === "jobs") {
      return Response.json([{
        id: "job-1",
        job_type: "repair",
        description: "Fix a leaking tap",
        status: "completed",
      }]);
    }
    if (table === "customers") {
      return Response.json([{ id: "customer-1", first_name: "Geoff", last_name: "Catto", city: "Ellon" }]);
    }
    if (table === "file_attachments") {
      assert.equal(url.searchParams.get("entity_type"), "eq.job");
      assert.equal(url.searchParams.get("entity_id"), "in.(job-1)");
      return Response.json([
        { entity_id: "job-1", storage_path: "job/job-1/completed-work.jpg" },
        { entity_id: "job-1", storage_path: "job/job-1/work-in-progress.jpg" },
      ]);
    }
    if (table === "ai_usage_log") return new Response(null, { status: 201 });
    assert.fail(`Unexpected API request: ${url.pathname}`);
  });

  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server.once("listening", resolve));
  t.after(() => new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve())));
  const address = server.address();
  assert.ok(address && typeof address !== "string");

  const response = await fetch(`http://127.0.0.1:${address.port}/admin/social/suggestions`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ prompt: "Focus on winter boiler checks in Inverurie" }),
  });

  assert.equal(response.status, 200);
  assert.equal(openAiCalls, 1);
  const body = await response.json() as {
    credits: {
      creditsRemaining: number;
      trialCreditsRemaining: number;
      purchasedCreditsRemaining: number;
      creditsUsed: number;
      bundlePrice: number;
    };
    suggestions: Array<{ id: string; creditsUsed: number; creditValueGbp: number }>;
    autoPost: {
      queuedImmediately: number;
      scheduled: number;
      awaitingApproval: number;
      skipped: number;
    };
  };
  assert.equal(creditsRemaining, 90);
  assert.equal(body.credits.creditsRemaining, 90);
  assert.equal(body.credits.trialCreditsRemaining, 60);
  assert.equal(body.credits.purchasedCreditsRemaining, 30);
  assert.equal(body.credits.creditsUsed, 10);
  assert.equal(body.credits.bundlePrice, 25);
  assert.deepEqual(body.suggestions.map((suggestion) => suggestion.creditsUsed), [5]);
  assert.deepEqual(body.suggestions.map((suggestion) => suggestion.creditValueGbp), [0.05]);
  assert.equal(body.suggestions.length, 1);
  assert.deepEqual(body.suggestions.map((suggestion) => suggestion.id), ["suggestion-1"]);
  assert.equal(insertedSuggestions.length, 2);
  assert.ok(insertedSuggestions.every((row) => row.status === "pending" && row.generation_credits_used === 10));
  assert.deepEqual(insertedSuggestions.map((row) => row.credits_used), [5, 5]);
  assert.ok(insertedSuggestions.every((row) =>
    String(row.image_url).includes("/storage/v1/object/public/service-photos/job/job-1/"),
  ));
  assert.equal(replacedPendingSuggestions, true);
  assert.equal(handledAutoPostSuggestions, true);
  assert.deepEqual(body.autoPost, {
    queuedImmediately: 1,
    scheduled: 0,
    awaitingApproval: 1,
    skipped: 0,
  });
  assert.equal(insertedAutoPosts.length, 1);
  assert.equal(insertedAutoPosts[0].platform, "facebook");
  assert.equal(insertedAutoPosts[0].status, "scheduled");
  assert.equal(insertedAutoPosts[0].account_id, "facebook-account");
  assert.equal(new Date(String(insertedAutoPosts[0].scheduled_for)).getTime() <= Date.now(), true);
  assert.doesNotMatch(JSON.stringify(body.suggestions), /TradeWorkDesk|tradeworkdesk/);
});

test("platform suggestions are scheduled automatically when review is disabled", async (t) => {
  const originalFetch = globalThis.fetch;
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    Object.assign(req, { userId: "admin-1", userRole: "super_admin" });
    next();
  });

  const route = router.stack.filter((layer) => layer.route?.path === "/admin/social/suggestions")[1]?.route;
  assert.ok(route);
  app.post("/admin/social/suggestions", route.stack.at(-1)!.handle);

  let insertedSuggestions: Array<Record<string, unknown>> = [];
  let insertedPosts: Array<Record<string, unknown>> = [];
  const scheduleStart = new Date(Date.now() + 60 * 60 * 1000).toISOString();
  t.mock.method(globalThis, "fetch", async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (url.hostname === "127.0.0.1") return originalFetch(input, init);

    if (url.hostname === "www.tradeworkdesk.co.uk") {
      return new Response("", { status: 404 });
    }
    if (url.hostname === "api.openai.com") {
      return Response.json({
        choices: [{
          message: {
            content: JSON.stringify([
              { entityId: "page-invoicing", platform: "facebook", content: "A marketing update for trades." },
            ]),
          },
        }],
        usage: { prompt_tokens: 10, completion_tokens: 10 },
      });
    }

    assert.equal(url.hostname, "social-suggestions-test.invalid");
    const table = url.pathname.split("/").pop();
    if (table === "platform_social_accounts") {
      return Response.json([{
        id: "platform-facebook-account",
        platform: "facebook",
        is_active: true,
        auto_post: true,
        auto_post_requires_approval: false,
        auto_post_mode: "scheduled",
      }]);
    }
    if (table === "social_suggestions") {
      if (init?.method === "POST") {
        insertedSuggestions = JSON.parse(String(init.body)) as Array<Record<string, unknown>>;
        return Response.json(insertedSuggestions.map((row) => ({
          ...row,
          id: "platform-suggestion-1",
        })), { status: 201 });
      }
      if (init?.method === "PATCH") return new Response(null, { status: 204 });
    }
    if (table === "platform_social_posts" && init?.method === "POST") {
      insertedPosts = JSON.parse(String(init.body)) as Array<Record<string, unknown>>;
      return new Response(null, { status: 201 });
    }
    return Response.json({ message: `Unexpected API request: ${url.pathname}` }, { status: 500 });
  });

  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server.once("listening", resolve));
  t.after(() => new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve())));
  const address = server.address();
  assert.ok(address && typeof address !== "string");

  const response = await fetch(`http://127.0.0.1:${address.port}/admin/social/suggestions`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      autoPostSchedule: { initialScheduledFor: scheduleStart, intervalMinutes: 45 },
    }),
  });

  assert.equal(response.status, 200, await response.clone().text());
  const body = await response.json() as {
    suggestions: Array<Record<string, unknown>>;
    autoPost: { queuedImmediately: number; scheduled: number; awaitingApproval: number; skipped: number };
  };
  assert.deepEqual(body.suggestions, []);
  assert.deepEqual(body.autoPost, {
    queuedImmediately: 0,
    scheduled: 1,
    awaitingApproval: 0,
    skipped: 0,
  });
  assert.equal(insertedSuggestions[0].status, "pending");
  assert.equal(insertedPosts.length, 1);
  assert.equal(insertedPosts[0].account_id, "platform-facebook-account");
  assert.equal(insertedPosts[0].scheduled_for, scheduleStart);
  assert.equal(insertedPosts[0].status, "scheduled");
});

test("saved suggestions can be loaded after a page reload", async (t) => {
  const originalFetch = globalThis.fetch;
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    Object.assign(req, { tenantId: "tenant-1", userId: "user-1", userRole: "admin" });
    next();
  });

  const route = router.stack.find((layer) => layer.route?.path === "/admin/social/suggestions")?.route;
  assert.ok(route);
  app.get("/admin/social/suggestions", route.stack.at(-1)!.handle);

  t.mock.method(globalThis, "fetch", async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (url.hostname === "127.0.0.1") return originalFetch(input, init);
    assert.equal(url.hostname, "social-suggestions-test.invalid");

    const table = url.pathname.split("/").pop();
    if (table === "social_suggestions") {
      assert.equal(init?.method || "GET", "GET");
      return Response.json([{
        id: "saved-suggestion-1",
        generation_credits_used: 10,
        entity_type: "article",
        entity_id: "job-job-1",
        platform: "facebook",
        content: "Persisted post",
        image_url: "https://images.example/photo.jpg",
        credits_used: 10,
        credit_value_gbp: 0.1,
      }]);
    }
    if (table === "tenant_addons") {
      return Response.json([{ id: "addon-1", addons: { feature_keys: ["ai_blog_writing"] } }]);
    }
    if (table === "tenants") {
      return Response.json([{ status: "trial", trial_ends_at: "2099-01-01T00:00:00.000Z" }]);
    }
    if (table === "addons") {
      return Response.json([{ id: "addon-1", usage_bundle_size: 1000, usage_bundle_price: 10 }]);
    }
    if (table === "tenant_addon_credits") {
      return Response.json([{ credits_remaining: 90, total_purchased: 0 }]);
    }
    assert.fail(`Unexpected API request: ${url.pathname}`);
  });

  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server.once("listening", resolve));
  t.after(() => new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve())));
  const address = server.address();
  assert.ok(address && typeof address !== "string");

  const response = await fetch(`http://127.0.0.1:${address.port}/admin/social/suggestions`);
  assert.equal(response.status, 200);
  const body = await response.json() as {
    suggestions: Array<Record<string, unknown>>;
    credits: { creditsUsed: number; creditsRemaining: number };
  };
  assert.deepEqual(body.suggestions, [{
    id: "saved-suggestion-1",
    entityType: "article",
    entityId: "job-job-1",
    platform: "facebook",
    content: "Persisted post",
    imageUrl: "https://images.example/photo.jpg",
    creditsUsed: 10,
    creditValueGbp: 0.1,
  }]);
  assert.equal(body.credits.creditsUsed, 10);
  assert.equal(body.credits.creditsRemaining, 90);
});

test("job image library paginates all tenant job photos", async (t) => {
  const originalFetch = globalThis.fetch;
  const app = express();
  app.use((req, _res, next) => {
    Object.assign(req, { tenantId: "tenant-1", userId: "user-1", userRole: "admin" });
    next();
  });

  const route = router.stack.find((layer) => layer.route?.path === "/admin/social/job-images")?.route;
  assert.ok(route);
  app.get("/admin/social/job-images", route.stack.at(-1)!.handle);

  t.mock.method(globalThis, "fetch", async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (url.hostname === "127.0.0.1") return originalFetch(input, init);
    assert.equal(url.hostname, "social-suggestions-test.invalid");

    if (url.pathname.startsWith("/storage/v1/object/sign/service-photos/")) {
      return Response.json({ signedURL: `/signed${url.pathname}` });
    }
    if (url.pathname.endsWith("/rest/v1/file_attachments")) {
      assert.equal(url.searchParams.get("tenant_id"), "eq.tenant-1");
      assert.equal(url.searchParams.get("entity_type"), "eq.job");
      assert.equal(url.searchParams.get("offset"), "0");
      assert.equal(url.searchParams.get("limit"), "61");
      return Response.json(Array.from({ length: 61 }, (_, index) => ({
        id: `photo-${index}`,
        entity_id: "job-1",
        file_name: `photo-${index}.jpg`,
        file_type: "image/jpeg",
        storage_path: `job/job-1/photo-${index}.jpg`,
        created_at: "2026-12-31T00:00:00.000Z",
      })));
    }
    if (url.pathname.endsWith("/rest/v1/jobs")) {
      assert.equal(url.searchParams.get("tenant_id"), "eq.tenant-1");
      return Response.json([{ id: "job-1", job_ref: "JOB-1" }]);
    }
    assert.fail(`Unexpected API request: ${url.pathname}`);
  });

  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server.once("listening", resolve));
  t.after(() => new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve())));
  const address = server.address();
  assert.ok(address && typeof address !== "string");

  const response = await fetch(`http://127.0.0.1:${address.port}/admin/social/job-images?limit=60&offset=0`);
  assert.equal(response.status, 200, await response.clone().text());
  const body = await response.json() as {
    images: Array<{ jobId: string | null; jobRef: string | null }>;
    hasMore: boolean;
    nextOffset: number | null;
  };
  assert.equal(body.images.length, 60);
  assert.equal(body.hasMore, true);
  assert.equal(body.nextOffset, 60);
  assert.ok(body.images.every((image) => image.jobId === "job-1" && image.jobRef === "JOB-1"));
});
