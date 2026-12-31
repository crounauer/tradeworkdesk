import assert from "node:assert/strict";
import test from "node:test";

process.env.SUPABASE_URL = "https://google-publish-test.invalid";
process.env.SUPABASE_SERVICE_ROLE_KEY = "test-database-key";
process.env.SOCIAL_ENCRYPTION_KEY = "11".repeat(32);
process.env.GOOGLE_BUSINESS_OAUTH_CLIENT_ID = "google-business-client-id";
process.env.GOOGLE_BUSINESS_OAUTH_CLIENT_SECRET = "google-business-client-secret";

const { encryptCredentials } = await import("./social-crypto");
const { dispatchPost } = await import("./social-platforms");

test("Google Business standard posts include the required topic type", async (t) => {
  t.mock.method(globalThis, "fetch", async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (url.hostname === "oauth2.googleapis.com") {
      return Response.json({ access_token: "access-token" });
    }

    assert.equal(url.hostname, "mybusiness.googleapis.com");
    assert.equal(url.pathname, "/v4/accounts/123/locations/456/localPosts");
    assert.deepEqual(JSON.parse(String(init?.body)), {
      languageCode: "en-GB",
      summary: "A heating update",
      topicType: "STANDARD",
    });
    return Response.json({ name: "accounts/123/locations/456/localPosts/789" });
  });

  const result = await dispatchPost(
    {
      id: "post-1",
      platform: "google_business",
      content: "A heating update",
      status: "publishing",
    },
    {
      id: "account-1",
      tenant_id: "tenant-1",
      platform: "google_business",
      encrypted_credentials: encryptCredentials({ refreshToken: "refresh-token" }),
      page_id: "accounts/123",
      instagram_business_id: "locations/456",
      profile_name: "North East Ecoheat Ltd",
      is_active: true,
      auto_post: false,
    },
  );

  assert.equal(result.postId, "accounts/123/locations/456/localPosts/789");
});
