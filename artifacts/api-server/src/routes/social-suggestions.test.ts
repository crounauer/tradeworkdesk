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

test("tenant suggestions are privacy-safe, tenant-focused, and return the reserved credit shares", async (t) => {
  let creditsRemaining = 100;
  let openAiCalls = 0;
  let insertedSuggestions: Array<Record<string, unknown>> = [];
  let replacedPendingSuggestions = false;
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
      assert.match(systemPrompt, /on behalf of that business, not TradeWorkDesk/);
      assert.match(systemPrompt, /Treat job and customer details as private/);
      assert.match(systemPrompt, /optional user focus as topic, audience, or target-area guidance/);
      assert.match(userPrompt, /Focus on winter boiler checks in Inverurie/);
      assert.doesNotMatch(userPrompt, /Geoff Catto|Ellon|JOB-0303/);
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
            content: JSON.stringify([
              { entityId: "job-job-1", platform: "x", content: "X post" },
              { entityId: "job-job-1", platform: "facebook", content: "Facebook post" },
              { entityId: "job-job-1", platform: "instagram", content: "TradeWorkDesk makes it easier to manage jobs." },
            ]),
          },
        }],
        usage: { prompt_tokens: 100, completion_tokens: 50, total_tokens: 150 },
      });
    }

    assert.equal(url.hostname, "social-suggestions-test.invalid");
    const table = url.pathname.split("/").pop();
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
        replacedPendingSuggestions = true;
        const update = JSON.parse(String(init.body)) as Record<string, unknown>;
        assert.equal(update.status, "replaced");
        assert.equal(typeof update.updated_at, "string");
        return new Response(null, { status: 204 });
      }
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
    if (table === "file_attachments") return Response.json([]);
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
  };
  assert.equal(creditsRemaining, 90);
  assert.equal(body.credits.creditsRemaining, 90);
  assert.equal(body.credits.trialCreditsRemaining, 60);
  assert.equal(body.credits.purchasedCreditsRemaining, 30);
  assert.equal(body.credits.creditsUsed, 10);
  assert.equal(body.credits.bundlePrice, 25);
  assert.deepEqual(body.suggestions.map((suggestion) => suggestion.creditsUsed), [5, 5]);
  assert.deepEqual(body.suggestions.map((suggestion) => suggestion.creditValueGbp), [0.05, 0.05]);
  assert.equal(body.suggestions.length, 2);
  assert.deepEqual(body.suggestions.map((suggestion) => suggestion.id), ["suggestion-1", "suggestion-2"]);
  assert.equal(insertedSuggestions.length, 2);
  assert.ok(insertedSuggestions.every((row) => row.status === "pending" && row.generation_credits_used === 10));
  assert.equal(replacedPendingSuggestions, true);
  assert.doesNotMatch(JSON.stringify(body.suggestions), /TradeWorkDesk|tradeworkdesk/);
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
