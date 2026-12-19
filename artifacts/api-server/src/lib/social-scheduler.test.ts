import test from "node:test";
import assert from "node:assert/strict";

test("records failed scheduled deliveries against their attempt", async () => {
  process.env.SUPABASE_URL = "https://supabase.invalid";
  process.env.SUPABASE_SERVICE_ROLE_KEY = "test-key";
  process.env.SOCIAL_ENCRYPTION_KEY = "00".repeat(32);

  const originalFetch = globalThis.fetch;
  const attemptUpdates: Record<string, unknown>[] = [];
  globalThis.fetch = async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    const method = init?.method || "GET";
    const body = typeof init?.body === "string" ? JSON.parse(init.body) as Record<string, unknown> : {};
    let response: unknown = null;
    if (url.pathname.endsWith("/social_posts") && method === "PATCH" && body.status === "processing") {
      response = [{ id: "post-1", tenant_id: "tenant-1", account_id: "account-1", platform: "facebook", content: "Test", status: "processing" }];
    } else if (url.pathname.endsWith("/social_accounts") && method === "GET") {
      response = { id: "account-1", platform: "facebook", encrypted_credentials: "invalid" };
    } else if (url.pathname.endsWith("/social_post_delivery_attempts")) {
      if (method === "POST") response = { id: "attempt-1" };
      else if (method === "PATCH") attemptUpdates.push(body);
      else if (url.searchParams.get("select") === "started_at") response = { started_at: new Date().toISOString() };
      else response = [];
    }
    return new Response(JSON.stringify(response), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  };

  try {
    const { processScheduledPosts } = await import("./social-scheduler");
    await processScheduledPosts();
    assert.ok(attemptUpdates.some((update) => typeof update.error_message === "string" && !!update.finished_at));
  } finally {
    globalThis.fetch = originalFetch;
  }
});
