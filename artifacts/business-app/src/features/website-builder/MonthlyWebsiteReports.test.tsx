import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ data: [] as unknown[], error: null as Error | null }));
vi.mock("@tanstack/react-query", () => ({ useQuery: () => ({ data: mocks.data, error: mocks.error, isLoading: false }) }));
vi.mock("wouter", () => ({
  Link: ({ href, className, children }: { href: string; className?: string; children: React.ReactNode }) => <a href={href} className={className}>{children}</a>,
}));

import MonthlyWebsiteReports, { createReportPdf, type Report } from "./MonthlyWebsiteReports";

const report: Report = {
  siteName: "Example", periodStart: "2026-11-01", periodEnd: "2026-12-01",
  generatedAt: "2026-12-02T10:00:00Z", score: null, scoreComponents: ["published_pages"],
  scoreChange: null, improvements: [],
  recommendations: [{ priority: "medium", title: "Review draft pages", why: "Draft pages are not visible.", action: "Publish ready pages.", metric: "2 draft pages.", href: "/website/pages" }],
  topPages: [{ path: "/services", views: 10 }],
  metrics: { pageViews: 10, uniqueVisitors: 8, sessions: 8, bounceRate: 50, submissions: 1, leads: 1, searchViews: 0, publishedPages: 4, draftPages: 2, activeForms: 1, newLeads: 0 },
  technicalCrawl: {
    status: "complete", crawledAt: "2026-12-02T09:00:00Z", startUrl: "https://example.co.uk",
    pagesCrawled: 4, pagesDiscovered: 5, truncated: false, errors: 1, warnings: 1, notices: 0, crawlErrors: [],
    issues: [{ code: "broken_internal_link", severity: "error", url: "https://example.co.uk/missing", title: "HTTP 404", detail: "Returned HTTP 404." }],
  },
};

describe("monthly website reports", () => {
  it("shows recommendations, their links and the low-traffic limitation", () => {
    mocks.data = [{ id: "1", report, email_sent_at: null }];
    mocks.error = null;
    const html = renderToStaticMarkup(<MonthlyWebsiteReports />);
    expect(html).toContain("November 2026");
    expect(html).toContain("Not enough traffic data");
    expect(html).toContain("Review draft pages");
    expect(html).toContain('href="/website/pages"');
    expect(html).toContain("Email pending");
    expect(html).toContain("Technical website crawl");
    expect(html).toContain("HTTP 404");
  });

  it("shows report loading errors rather than an empty success state", () => {
    mocks.data = [];
    mocks.error = new Error("Could not load monthly reports.");
    const html = renderToStaticMarkup(<MonthlyWebsiteReports />);
    expect(html).toContain("Could not load monthly reports.");
    expect(html).not.toContain("Your first report");
  });

  it("creates a PDF containing the month, metrics and recommendations", async () => {
    const pdf = await createReportPdf(report);
    const output = pdf.output();
    expect(output.startsWith("%PDF-")).toBe(true);
    expect(output).toContain("November 2026");
    expect(output).toContain("Page views: 10");
    expect(output).toContain("Review draft pages");
    expect(output).toContain("Not enough traffic data");
    expect(output).toContain("Technical website crawl");
    expect(output).toContain("HTTP 404");
  });
});
