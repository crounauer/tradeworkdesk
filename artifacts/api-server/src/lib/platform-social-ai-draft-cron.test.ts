import test from "node:test";
import assert from "node:assert/strict";

const { isLondonDraftDue } = await import("./platform-social-ai-draft-cron");
const { getLondonScheduledTime } = await import("./platform-social-ai-drafts");

test("catches up a missed daily draft after the London start time", () => {
  assert.equal(isLondonDraftDue(new Date("2026-12-18T07:30:00Z")), false);
  assert.equal(isLondonDraftDue(new Date("2026-12-18T08:00:00Z")), true);
  assert.equal(isLondonDraftDue(new Date("2026-12-18T16:00:00Z")), true);
});

test("pre-schedules drafts for 09:00 and 17:00 Europe/London", () => {
  assert.equal(getLondonScheduledTime("2026-12-18", "morning"), "2026-12-18T09:00:00.000Z");
  assert.equal(getLondonScheduledTime("2026-12-18", "evening"), "2026-12-18T17:00:00.000Z");
  assert.equal(getLondonScheduledTime("2026-06-18", "morning"), "2026-06-18T08:00:00.000Z");
  assert.equal(getLondonScheduledTime("2026-06-18", "evening"), "2026-06-18T16:00:00.000Z");
  assert.equal(
    getLondonScheduledTime("2026-12-18", "morning", new Date("2026-12-18T16:00:00Z")),
    "2026-12-19T09:00:00.000Z",
  );
});
