import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  data: [] as unknown[], error: null as Error | null,
  crawlJob: null as Record<string, unknown> | null,
  pages: [] as Array<{ id: string; slug: string; page_type: string }>,
  posts: [] as Array<{ id: string; slug: string }>,
}));
vi.mock("@tanstack/react-query", () => ({
  useQuery: ({ queryKey }: { queryKey: string[] }) => queryKey[0].endsWith("technical-crawl")
    ? { data: { job: mocks.crawlJob }, error: null, isLoading: false }
    : queryKey[0].endsWith("/pages")
      ? { data: mocks.pages, error: null, isLoading: false }
      : queryKey[0].endsWith("/blog")
        ? { data: mocks.posts, error: null, isLoading: false }
      : { data: mocks.data, error: mocks.error, isLoading: false },
  useMutation: () => ({ mutate: vi.fn(), isPending: false, error: null, data: undefined }),
  useQueryClient: () => ({ setQueryData: vi.fn() }),
}));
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
    issues: [{ code: "broken_internal_link", severity: "error", url: "https://example.co.uk/missing", title: "HTTP 404", detail: "Returned HTTP 404.", relatedUrl: "https://example.co.uk/", fixHref: "/website/pages/home-1" }],
  },
};

describe("monthly website reports", () => {
  it("shows recommendations, their links and the low-traffic limitation", () => {
    mocks.data = [{ id: "1", report, email_sent_at: null }];
    mocks.error = null;
    mocks.crawlJob = null;
    mocks.pages = [];
    mocks.posts = [];
    const html = renderToStaticMarkup(<MonthlyWebsiteReports />);
    expect(html).toContain("November 2026");
    expect(html).toContain("Not enough traffic data");
    expect(html).toContain("Review draft pages");
    expect(html).toContain("Run technical crawl");
    expect(html).toContain("Minimize");
    expect(html).toContain('aria-expanded="true"');
    expect(html).toContain('href="/website/pages"');
    expect(html).toContain("Email pending");
    expect(html).toContain("Technical website crawl");
    expect(html).toContain("HTTP 404");
    expect(html).toContain('href="/website/pages/home-1"');
    expect(html).toContain("Fix in website editor");
  });

  it("shows report loading errors rather than an empty success state", () => {
    mocks.data = [];
    mocks.error = new Error("Could not load monthly reports.");
    mocks.crawlJob = null;
    const html = renderToStaticMarkup(<MonthlyWebsiteReports />);
    expect(html).toContain("Could not load monthly reports.");
    expect(html).not.toContain("Your first report");
  });

  it("shows background crawl progress and prevents a second request", () => {
    mocks.data = [{ id: "1", report, email_sent_at: null }];
    mocks.error = null;
    mocks.crawlJob = {
      id: "crawl-1", status: "running", requested_at: "2026-12-17T00:00:00Z",
      started_at: "2026-12-17T00:00:01Z", completed_at: null, next_allowed_at: "2026-12-18T00:00:00Z",
      pages_crawled: 8, pages_discovered: 20, progress: 40, result: null, error: null,
    };
    const html = renderToStaticMarkup(<MonthlyWebsiteReports />);
    expect(html).toContain("Crawling website");
    expect(html).toContain("8 of 20 pages checked");
    expect(html).toContain("disabled");
  });

  it("resolves editor links for crawl results stored before fix links existed", () => {
    mocks.data = [{
      id: "1",
      report: {
        ...report,
        technicalCrawl: {
          ...report.technicalCrawl!,
          issues: [{ code: "missing_h1", severity: "error", url: "https://example.co.uk/about", title: "Missing H1", detail: "No H1 heading." }],
        },
      },
      email_sent_at: null,
    }];
    mocks.error = null;
    mocks.crawlJob = null;
    mocks.pages = [{ id: "about-1", slug: "about", page_type: "standard" }];
    const html = renderToStaticMarkup(<MonthlyWebsiteReports />);
    expect(html).toContain('href="/website/pages/about-1"');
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
