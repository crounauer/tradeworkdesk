import assert from "node:assert/strict";
import test from "node:test";
import { containsPlanFeature } from "./plan-managed-addons";

test("plan features cannot be sold as add-ons, including in combined packages", () => {
  for (const key of ["additional_users", "shopping_lists", "community_mvp", "photo_storage", "photos"]) {
    assert.ok(containsPlanFeature([key]));
    assert.ok(containsPlanFeature(["extra_photo_storage", key]));
  }
  assert.equal(containsPlanFeature(["extra_photo_storage", "sms_messaging", "uk_address_lookup", "ai_blog_writing"]), false);
});
