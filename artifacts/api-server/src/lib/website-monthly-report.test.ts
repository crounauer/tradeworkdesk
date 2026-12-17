import test from "node:test";
import assert from "node:assert/strict";
import { createMonthlyReport, previousCalendarMonth, type MonthlyMetrics, type MonthlyReport } from "./website-monthly-report";

const metrics: MonthlyMetrics = {
  pageViews: 100, uniqueVisitors: 80, sessions: 40, bounceRate: 75,
  submissions: 0, leads: 0, searchViews: 0, publishedPages: 4, draftPages: 2,
  activeForms: 1, newLeads: 3,
};

function report(overrides: Partial<Parameters<typeof createMonthlyReport>[0]> = {}): MonthlyReport {
  return createMonthlyReport({
    siteName: "Example", periodStart: "2026-11-01", periodEnd: "2026-12-01",
    generatedAt: "2026-12-01T10:00:00Z", metrics, topPages: [], previous: null, ...overrides,
  });
}

test("calendar months use UTC and cross year boundaries", () => {
  assert.deepEqual(previousCalendarMonth(new Date("2027-01-01T00:01:00Z")), { start: "2026-12-01", end: "2027-01-01" });
  assert.deepEqual(previousCalendarMonth(new Date("2024-03-15T12:00:00Z")), { start: "2024-02-01", end: "2024-03-01" });
});

test("report prioritises measured issues and links to the relevant editor or enquiries", () => {
  const result = report();
  assert.deepEqual(result.recommendations.map((item) => item.title), [
    "Make it easier to enquire", "Review pages visitors leave quickly",
    "Follow up new website enquiries", "Review draft pages", "Review search visibility",
  ]);
  assert.equal(result.recommendations[2].href, "/enquiries");
  assert.equal(result.recommendations[0].priority, "high");
  assert.equal(result.score, 58);
});

test("low traffic does not produce a misleading score or bounce recommendation", () => {
  const result = report({ metrics: { ...metrics, pageViews: 0, sessions: 0, bounceRate: null, newLeads: 0 } });
  assert.equal(result.score, null);
  assert.equal(result.scoreChange, null);
  assert.ok(result.recommendations.some((item) => item.title === "Check website visibility and analytics"));
  assert.ok(!result.recommendations.some((item) => item.title === "Review pages visitors leave quickly"));
});

test("a missing configured form does not penalise the score because the default form can work", () => {
  const result = report({ metrics: { ...metrics, activeForms: 0 } });
  assert.equal(result.score, report().score);
  assert.ok(result.recommendations.some((item) => item.title === "Test your contact form"));
});

test("technical crawl findings contribute to the report score", () => {
  const healthy = report({
    technicalCrawl: {
      status: "complete", crawledAt: "2026-12-01T00:00:00Z", startUrl: "https://example.test",
      pagesCrawled: 4, pagesDiscovered: 4, truncated: false, errors: 0, warnings: 0, notices: 0,
      issues: [], crawlErrors: [],
      performance: { averageResponseMs: 100, slowestResponseMs: 150, coreWebVitals: "unavailable", note: "Not measured." },
    },
  });
  const broken = report({
    technicalCrawl: {
      ...healthy.technicalCrawl!, errors: 4, warnings: 5, notices: 20,
    },
  });
  assert.ok(broken.score! < healthy.score!);
  assert.ok(healthy.scoreComponents.includes("technical_seo"));
  assert.equal(healthy.score, 74);
  assert.equal(broken.score, 42);
});

test("compares only adjacent reports with the same available score components", () => {
  const previous = report({ periodStart: "2026-10-01", periodEnd: "2026-11-01", metrics: { ...metrics, pageViews: 50, leads: 0 } });
  const next = report({ previous, metrics: { ...metrics, pageViews: 120, leads: 2 } });
  assert.ok(next.improvements.includes("Page views increased from 50 to 120."));
  assert.ok(next.improvements.includes("Website leads increased from 0 to 2."));
  assert.equal(next.scoreChange, 0);
  const insufficient = report({ previous, metrics: { ...metrics, pageViews: 10, sessions: 10 } });
  assert.equal(insufficient.scoreChange, null);
  assert.equal(report({ previous: { ...previous, periodEnd: "2026-10-01" } }).improvements.length, 0);
});
