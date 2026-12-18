import test from "node:test";
import assert from "node:assert/strict";

const { isLondonDraftDue } = await import("./platform-social-ai-draft-cron");

test("catches up a missed daily draft after the London start time", () => {
  assert.equal(isLondonDraftDue(new Date("2026-12-18T07:30:00Z")), false);
  assert.equal(isLondonDraftDue(new Date("2026-12-18T08:00:00Z")), true);
  assert.equal(isLondonDraftDue(new Date("2026-12-18T16:00:00Z")), true);
});
