import assert from "node:assert/strict";
import test, { after, mock } from "node:test";

process.env.SUPABASE_URL = "https://social-images-test.invalid";
process.env.SUPABASE_SERVICE_ROLE_KEY = "social-images-test-key";
process.env.AI_INTEGRATIONS_OPENAI_BASE_URL = "https://image-provider-test.invalid/v1";
process.env.AI_INTEGRATIONS_OPENAI_API_KEY = "image-test-key";

const { generateImageBuffer } = await import("@workspace/integrations-openai-ai-server/image");
const { generatePlatformFacebookDraft } = await import("./platform-social-ai-drafts");
let handleFetch: typeof fetch;
const fetchMock = mock.method(globalThis, "fetch", (...args: Parameters<typeof fetch>) => handleFetch(...args));
after(() => fetchMock.mock.restore());

const imageBytes = Buffer.from("test-image-bytes");
const draft = {
  id: "draft-1",
  status: "draft",
  entity_type: "article",
  entity_id: "ai-analytics:2026-12-21:morning",
  content: "Manage jobs and invoices with TradeWorkDesk.",
  image_url: null,
  approval_notified_at: "2026-12-21T08:00:00Z",
  ai_rationale: "Introduce practical trade business software.",
  scheduled_for: "2026-12-22T09:00:00Z",
};

test("image generation uses the available model and decodes base64 image data", async () => {
  handleFetch = async (_input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const body = JSON.parse(String(init?.body));
    assert.equal(body.model, "gpt-image-2");
    assert.equal(body.prompt, "A clean software workflow");
    return Response.json({ data: [{ b64_json: imageBytes.toString("base64") }] });
  };
  assert.deepEqual(await generateImageBuffer("A clean software workflow"), imageBytes);
});

test("image generation downloads URL-based image responses", async () => {
  handleFetch = async (input: Parameters<typeof fetch>[0]) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (url.hostname === "image-provider-test.invalid") {
      return Response.json({ data: [{ url: "https://generated-image-test.invalid/image.png" }] });
    }
    assert.equal(url.hostname, "generated-image-test.invalid");
    return new Response(imageBytes);
  };
  assert.deepEqual(await generateImageBuffer("A clean software workflow"), imageBytes);
});

test("missing draft images are regenerated and saved without changing the post or notifying again", async () => {
  let saved: Record<string, unknown> | undefined;
  handleFetch = async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (url.hostname === "image-provider-test.invalid") {
      assert.equal(JSON.parse(String(init?.body)).model, "gpt-image-2");
      return Response.json({ data: [{ b64_json: imageBytes.toString("base64") }] });
    }
    assert.equal(url.hostname, "social-images-test.invalid");
    if (url.pathname.startsWith("/storage/v1/object/")) return Response.json({ Key: "image.png" });
    assert.ok(url.pathname.endsWith("/platform_social_posts"));
    if (init?.method === "PATCH") {
      assert.equal(url.searchParams.get("id"), "eq.draft-1");
      assert.equal(url.searchParams.get("status"), "eq.draft");
      assert.equal(url.searchParams.get("image_url"), "is.null");
      saved = JSON.parse(String(init.body));
      assert.deepEqual(Object.keys(saved!), ["image_url"]);
      return Response.json({ ...draft, ...saved });
    }
    return Response.json(draft);
  };
  const result = await generatePlatformFacebookDraft(undefined, "2026-12-21");
  assert.equal(result.created, false);
  assert.match(result.draft.image_url || "", /\/storage\/v1\/object\/public\/service-photos\/social-images\//);
  assert.equal(result.draft.content, draft.content);
  assert.equal(result.draft.scheduled_for, draft.scheduled_for);
  assert.ok(saved);
});

for (const status of ["scheduled", "posted"]) {
  test(`missing images do not change ${status} posts`, async () => {
    handleFetch = async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
      const url = new URL(input instanceof Request ? input.url : String(input));
      assert.equal(url.hostname, "social-images-test.invalid");
      assert.ok(url.pathname.endsWith("/platform_social_posts"));
      assert.equal(init?.method || "GET", "GET");
      return Response.json({ ...draft, status });
    };
    const result = await generatePlatformFacebookDraft(undefined, "2026-12-21");
    assert.equal(result.draft.image_url, null);
  });
}

test("draft image failures are surfaced so the daily task can retry instead of declaring success", async () => {
  let imageRequests = 0;
  handleFetch = async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (url.hostname === "image-provider-test.invalid") {
      imageRequests++;
      return Response.json({ error: { message: "Image access denied", code: "model_not_found" } }, { status: 400 });
    }
    assert.equal(url.hostname, "social-images-test.invalid");
    assert.equal(init?.method || "GET", "GET");
    return Response.json({ ...draft, approval_notified_at: null });
  };
  await assert.rejects(generatePlatformFacebookDraft(undefined, "2026-12-21"), /Image access denied/);
  assert.equal(imageRequests, 1, "do not fall back to another unavailable legacy model");
});

test("new drafts are not saved or sent for approval when image generation fails", async () => {
  handleFetch = async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (url.hostname === "image-provider-test.invalid") {
      if (url.pathname.endsWith("/chat/completions")) {
        return Response.json({ choices: [{ message: { content: JSON.stringify({
          content: draft.content,
          rationale: draft.ai_rationale,
          linkUrl: "https://www.tradeworkdesk.co.uk",
          imageAction: "generate",
          imagePrompt: "An organised trade business software workflow",
        }) } }] });
      }
      assert.ok(url.pathname.endsWith("/images/generations"));
      return Response.json({ error: { message: "Image access denied" } }, { status: 400 });
    }
    assert.equal(url.hostname, "social-images-test.invalid");
    assert.equal(init?.method || "GET", "GET", "do not save a text-only draft or send an approval");
    if (url.pathname.endsWith("/platform_social_posts")) return Response.json(null);
    if (url.pathname.endsWith("/platform_social_accounts")) return Response.json([{ id: "facebook-account-1" }]);
    assert.ok(url.pathname.endsWith("/marketing_site_traffic_events"));
    return Response.json([]);
  };
  await assert.rejects(generatePlatformFacebookDraft(undefined, "2026-12-21"), /Image access denied/);
});
