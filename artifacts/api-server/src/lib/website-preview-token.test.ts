import assert from "node:assert/strict";
import test from "node:test";
import { createWebsitePreviewToken, verifyWebsitePreviewToken } from "./website-preview-token";

const now = 1_800_000_000_000;
const secret = "test-preview-secret";

test("preview token is scoped to the website and expires", () => {
  const token = createWebsitePreviewToken("site-a", secret, now);
  assert.equal(verifyWebsitePreviewToken("site-a", token, secret, now), true);
  assert.equal(verifyWebsitePreviewToken("site-b", token, secret, now), false);
  assert.equal(verifyWebsitePreviewToken("site-a", token, secret, now + 15 * 60 * 1000), false);
});

test("invalid, modified and unconfigured tokens fail closed", () => {
  const token = createWebsitePreviewToken("site-a", secret, now);
  assert.equal(verifyWebsitePreviewToken("site-a", undefined, secret, now), false);
  assert.equal(verifyWebsitePreviewToken("site-a", "invalid", secret, now), false);
  assert.equal(verifyWebsitePreviewToken("site-a", `${token.slice(0, -1)}${token.endsWith("0") ? "1" : "0"}`, secret, now), false);
  assert.equal(verifyWebsitePreviewToken("site-a", token, undefined, now), false);
  assert.throws(() => createWebsitePreviewToken("site-a", "", now), /not configured/);
});
