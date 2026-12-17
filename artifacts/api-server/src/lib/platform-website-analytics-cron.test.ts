import test from "node:test";
import assert from "node:assert/strict";

process.env.SUPABASE_URL = "https://website-analytics-test.invalid";
process.env.SUPABASE_SERVICE_ROLE_KEY = "test-key";

const { findTrafficAlerts, getLondonSchedule } = await import("./platform-website-analytics-cron");
const baseInsights = {
  pageViews30d: 100,
  uniqueVisitors30d: 50,
  trafficLast24h: 10,
  trafficPrevious24h: 10,
  trafficLast7d: 70,
  trafficPrev7d: 70,
  growth7dPercent: 0,
  topChannels: [],
  topPages: [],
};

test("detects material traffic losses without alerting on normal variation", () => {
  assert.deepEqual(findTrafficAlerts(baseInsights), []);
  const alerts = findTrafficAlerts({
    ...baseInsights,
    trafficLast24h: 4,
    trafficPrevious24h: 20,
    trafficLast7d: 20,
    trafficPrev7d: 80,
  });
  assert.equal(alerts.length, 2);
  assert.match(alerts.join(" "), /down sharply/);
});

test("builds the report schedule in Europe/London", () => {
  assert.deepEqual(getLondonSchedule(new Date("2026-06-01T08:00:00Z")), {
    dateKey: "2026-06-01",
    weekday: "Mon",
    day: "01",
    hour: "09",
  });
});
