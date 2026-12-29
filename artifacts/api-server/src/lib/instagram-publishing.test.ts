import assert from "node:assert/strict";
import test from "node:test";

process.env.SUPABASE_URL = "https://instagram-publishing-test.invalid";
process.env.SUPABASE_SERVICE_ROLE_KEY = "test-database-key";
process.env.SOCIAL_ENCRYPTION_KEY = "22".repeat(32);

const { encryptCredentials } = await import("./social-crypto");
const { dispatchPost } = await import("./social-platforms");

for (const tenantId of ["tenant-1", null]) {
  test(`publishes an Instagram image and uses Meta's permalink in ${tenantId ? "tenant" : "platform"} scope`, async (t) => {
    const calls: string[] = [];
    t.mock.method(globalThis, "fetch", async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
      const url = new URL(input instanceof Request ? input.url : String(input));
      calls.push(url.pathname);
      assert.equal(url.hostname, "graph.facebook.com");
      if (url.pathname.endsWith("/ig-1/media")) {
        assert.equal(JSON.parse(String(init?.body)).image_url, "https://images.example/image.jpg");
        return Response.json({ id: "container-1" });
      }
      if (url.pathname.endsWith("/ig-1/media_publish")) {
        assert.equal(JSON.parse(String(init?.body)).creation_id, "container-1");
        return Response.json({ id: "media-123" });
      }
      assert.equal(url.pathname, "/v27.0/media-123");
      assert.equal(url.searchParams.get("fields"), "permalink");
      return Response.json({ permalink: "https://www.instagram.com/p/shortcode/" });
    });
    const result = await dispatchPost(
      { id: "post-1", platform: "instagram", content: "Hello", image_url: "https://images.example/image.jpg", status: "draft" },
      { id: "account-1", tenant_id: tenantId, platform: "instagram", instagram_business_id: "ig-1", encrypted_credentials: encryptCredentials({ accessToken: "test-page-token" }), profile_name: "Test", is_active: true, auto_post: false },
    );
    assert.deepEqual(result, { postId: "media-123", postUrl: "https://www.instagram.com/p/shortcode/" });
    assert.deepEqual(calls, ["/v27.0/ig-1/media", "/v27.0/ig-1/media_publish", "/v27.0/media-123"]);
  });
}

test("a failed permalink lookup does not report a successful publish as failed", async (t) => {
  const warning = t.mock.method(console, "warn", () => {});
  t.mock.method(globalThis, "fetch", async (input: Parameters<typeof fetch>[0]) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (url.pathname.endsWith("/media")) return Response.json({ id: "container-1" });
    if (url.pathname.endsWith("/media_publish")) return Response.json({ id: "media-123" });
    return Response.json({ error: "unavailable" }, { status: 403 });
  });
  const result = await dispatchPost(
    { id: "post-1", platform: "instagram", content: "Hello", image_url: "https://images.example/image.jpg", status: "draft" },
    { id: "account-1", platform: "instagram", instagram_business_id: "ig-1", encrypted_credentials: encryptCredentials({ accessToken: "test-page-token" }), profile_name: "Test", is_active: true, auto_post: false },
  );
  assert.equal(result.postId, "media-123");
  assert.equal(result.postUrl, undefined);
  assert.equal(warning.mock.callCount(), 1);
});
