import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "wouter";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";

export type TechnicalCrawl = {
  status: "complete" | "partial" | "unavailable";
  crawledAt: string;
  startUrl: string | null;
  pagesCrawled: number;
  pagesDiscovered: number;
  truncated: boolean;
  errors: number;
  warnings: number;
  notices: number;
  crawlErrors: string[];
  issues: Array<{
    code: string; severity: "error" | "warning" | "notice"; url: string;
    title: string; detail: string; relatedUrl?: string; fixHref?: string;
  }>;
  performance?: {
    averageResponseMs: number | null;
    slowestResponseMs: number | null;
    coreWebVitals: "measured" | "unavailable";
    lcpMs?: number;
    cls?: number;
    inpMs?: number;
    note: string;
  };
};

export type Report = {
  siteName: string;
  periodStart: string;
  periodEnd: string;
  generatedAt: string;
  score: number | null;
  scoreComponents: string[];
  scoreChange: number | null;
  improvements: string[];
  recommendations: Array<{ priority: "high" | "medium" | "low"; title: string; why: string; action: string; metric: string; href: string }>;
  topPages: Array<{ path: string; views: number }>;
  technicalCrawl?: TechnicalCrawl;
  metrics: {
    pageViews: number; uniqueVisitors: number; sessions: number; bounceRate: number | null;
    submissions: number; leads: number; searchViews: number; publishedPages: number;
    draftPages: number; activeForms: number; newLeads: number;
  };
};
type ReportRow = { id: string; report: Report; email_sent_at: string | null; email_failed: boolean };
type CrawlJob = {
  id: string;
  status: "queued" | "running" | "succeeded" | "failed";
  mode?: "queued" | "in_progress" | "cached" | "rate_limited";
  requested_at: string;
  started_at: string | null;
  completed_at: string | null;
  next_allowed_at: string;
  pages_crawled: number;
  pages_discovered: number;
  progress: number;
  result: TechnicalCrawl | null;
  error: string | null;
};

function monthLabel(date: string): string {
  return new Intl.DateTimeFormat("en-GB", { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${date}T00:00:00Z`));
}

const MINIMIZED_STORAGE_KEY = "website-monthly-reports-minimized";

function initiallyMinimized(): boolean {
  if (typeof window === "undefined") return false;
  try {
    return window.localStorage.getItem(MINIMIZED_STORAGE_KEY) === "true";
  } catch {
    return false;
  }
}

function TechnicalCrawlDetails({
  crawl,
  title = "Technical website crawl",
  adminRoutes,
}: {
  crawl: TechnicalCrawl;
  title?: string;
  adminRoutes: Map<string, string>;
}) {
  const fixHref = (issue: TechnicalCrawl["issues"][number]) => {
    if (issue.fixHref) return issue.fixHref;
    const target = issue.relatedUrl || issue.url;
    try {
      const path = new URL(target).pathname.replace(/\/+$/, "") || "/";
      return adminRoutes.get(path);
    } catch {
      return undefined;
    }
  };
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-semibold text-sm">{title}</h3>
        <Badge variant="outline">{crawl.status}</Badge>
      </div>
      <div className="grid grid-cols-2 md:grid-cols-5 gap-2 text-sm">
        {[
          ["Pages crawled", crawl.pagesCrawled], ["Pages found", crawl.pagesDiscovered],
          ["Errors", crawl.errors], ["Warnings", crawl.warnings], ["Notices", crawl.notices],
        ].map(([label, value]) => <div key={label} className="rounded border p-2"><p className="text-muted-foreground">{label}</p><strong>{value}</strong></div>)}
      </div>
      {crawl.performance && (
        <div className="rounded border p-3 text-sm space-y-1">
          <strong>Performance</strong>
          <p className="text-muted-foreground">
            Average response: {crawl.performance.averageResponseMs === null ? "Not measured" : `${crawl.performance.averageResponseMs} ms`} ·
            Slowest response: {crawl.performance.slowestResponseMs === null ? "Not measured" : `${crawl.performance.slowestResponseMs} ms`}
          </p>
          <p className="text-xs text-muted-foreground">
            Core Web Vitals: {crawl.performance.coreWebVitals === "measured"
              ? `LCP ${crawl.performance.lcpMs == null ? "n/a" : `${crawl.performance.lcpMs} ms`} · CLS ${crawl.performance.cls == null ? "n/a" : crawl.performance.cls} · INP ${crawl.performance.inpMs == null ? "n/a" : `${crawl.performance.inpMs} ms`}`
              : "unavailable"}. {crawl.performance.note}
          </p>
        </div>
      )}
      {crawl.truncated && <p className="text-xs text-amber-700">The crawl reached its safety limit, so some discovered URLs were not checked.</p>}
      {crawl.crawlErrors.length > 0 && <div className="text-xs text-muted-foreground space-y-1">{crawl.crawlErrors.map((error) => <p key={error}>Crawl note: {error}</p>)}</div>}
      {crawl.issues.length === 0 ? (
        <p className="text-sm text-muted-foreground">{crawl.status === "unavailable" ? "The technical crawl could not run. Review the crawl note above." : "No technical issues were found in the crawled pages."}</p>
      ) : (
        <div className="space-y-2">
          {crawl.issues.map((issue, index) => (
            <details key={`${issue.code}-${issue.url}-${index}`} className="rounded-lg border p-3 text-sm">
              <summary className="cursor-pointer"><strong>{issue.title}</strong> <span className="text-muted-foreground">— {issue.severity} · {issue.url}</span></summary>
              <p className="mt-2 text-muted-foreground">{issue.detail}</p>
              <div className="mt-3 flex flex-wrap gap-3">
                {fixHref(issue) && <Link href={fixHref(issue)!} className="text-primary underline" onClick={(event) => event.stopPropagation()}>Fix in website editor</Link>}
                <a href={issue.url} target="_blank" rel="noreferrer" className="text-primary underline" onClick={(event) => event.stopPropagation()}>View live page</a>
              </div>
            </details>
          ))}
        </div>
      )}
      <p className="text-xs text-muted-foreground">Crawled {new Date(crawl.crawledAt).toLocaleString("en-GB")}. This bounded, robots-aware check is not a replacement for Search Console or an external crawl.</p>
    </div>
  );
}

export async function createReportPdf(report: Report) {
  const { jsPDF } = await import("jspdf");
  const doc = new jsPDF();
  let y = 20;
  const write = (text: string, size = 10) => {
    doc.setFontSize(size);
    const lines: string[] = doc.splitTextToSize(text, 175);
    for (const line of lines) {
      if (y > 275) { doc.addPage(); y = 20; }
      doc.text(line, 18, y);
      y += size * 0.48 + 2;
    }
    y += 2;
  };
  write(`${report.siteName} - ${monthLabel(report.periodStart)}`, 16);
  write(`Monthly report score: ${report.score === null ? "Not enough traffic data" : `${report.score}/100`}${report.scoreChange === null ? "" : ` (${report.scoreChange >= 0 ? "+" : ""}${report.scoreChange} vs previous month)`}`, 12);
  write("Traffic and submissions cover the calendar month in UTC; the site may not have been live for the whole month. Page, form and follow-up status reflects the time this report was generated. Technical findings come from a bounded live-site crawl.");
  write(`Generated: ${new Date(report.generatedAt).toLocaleString("en-GB")}`);
  const m = report.metrics;
  write(`Page views: ${m.pageViews} | Visitors: ${m.uniqueVisitors} | Sessions: ${m.sessions}`);
  write(`Single-page sessions: ${m.bounceRate === null ? "Not available" : `${m.bounceRate}%`} | Form submissions: ${m.submissions} | Website leads: ${m.leads}`);
  write(`Published pages: ${m.publishedPages} | Draft pages: ${m.draftPages} | Active forms: ${m.activeForms} | New website enquiries: ${m.newLeads}`);
  write("What improved", 13);
  if (!report.improvements.length) write("No improvements to report, or no previous month is available.");
  report.improvements.forEach((item) => write(`- ${item}`));
  write("Recommended actions", 13);
  if (!report.recommendations.length) write("No priority actions identified from the available data.");
  report.recommendations.forEach((item) => {
    write(`${item.priority.toUpperCase()}: ${item.title}`, 11);
    write(`${item.why} ${item.action} ${item.metric}`);
    write(`In the app: ${item.href}`);
  });
  if (report.topPages.length) {
    write("Most viewed pages", 13);
    report.topPages.forEach((page) => write(`${page.path}: ${page.views} views`));
  }
  if (report.technicalCrawl) {
    const crawl = report.technicalCrawl;
    write("Technical website crawl", 13);
    write(`Status: ${crawl.status} | Pages crawled: ${crawl.pagesCrawled} | Discovered: ${crawl.pagesDiscovered}`);
    write(`Errors: ${crawl.errors} | Warnings: ${crawl.warnings} | Notices: ${crawl.notices}`);
    if (crawl.performance) {
      write(`Average response: ${crawl.performance.averageResponseMs === null ? "Not measured" : `${crawl.performance.averageResponseMs} ms`} | Slowest: ${crawl.performance.slowestResponseMs === null ? "Not measured" : `${crawl.performance.slowestResponseMs} ms`}`);
      write(`Core Web Vitals: ${crawl.performance.coreWebVitals === "measured" ? `LCP ${crawl.performance.lcpMs ?? "n/a"} ms, CLS ${crawl.performance.cls ?? "n/a"}, INP ${crawl.performance.inpMs ?? "n/a"} ms` : "unavailable"}. ${crawl.performance.note}`);
    }
    if (crawl.truncated) write("The crawl reached its safety limit; some additional URLs were not checked.");
    crawl.crawlErrors.forEach((error) => write(`Crawl limit: ${error}`));
    if (!crawl.issues.length) write("No technical issues were found in the crawled pages.");
    crawl.issues.forEach((issue) => {
      write(`${issue.severity.toUpperCase()}: ${issue.title} - ${issue.url}`, 10);
      write(issue.detail);
    });
  }
  write("The score uses published pages and technical crawl health; submission rate and single-page sessions are included only when at least 20 page views or sessions respectively are recorded. Technical health is included when pages were crawled. It is not the same as the live dashboard score.");
  write("The technical crawl is bounded and robots-aware. Search Console, Ahrefs and other external crawlers may report additional issues.");
  return doc;
}

export default function MonthlyWebsiteReports() {
  const [selectedId, setSelectedId] = useState("");
  const [minimized, setMinimized] = useState(initiallyMinimized);
  const [downloadError, setDownloadError] = useState("");
  const [crawlMessage, setCrawlMessage] = useState("");
  const queryClient = useQueryClient();
  const { data: reports, isLoading, error } = useQuery<ReportRow[]>({
    queryKey: ["/api/website/monthly-reports"],
    queryFn: async () => {
      const response = await fetch("/api/website/monthly-reports");
      if (!response.ok) throw new Error("Could not load monthly reports. Please try again later.");
      return response.json();
    },
  });
  const selected = reports?.find((row) => row.id === selectedId) || reports?.[0];
  const report = selected?.report;
  const m = report?.metrics;
  const crawlQuery = useQuery<{ job: CrawlJob | null }>({
    queryKey: ["/api/website/technical-crawl"],
    queryFn: async () => {
      const response = await fetch("/api/website/technical-crawl");
      if (!response.ok) throw new Error("Could not load technical crawl status.");
      return response.json();
    },
    refetchInterval: (query) => {
      const job = (query.state.data as { job: CrawlJob | null } | undefined)?.job;
      return job && (job.status === "queued" || job.status === "running") ? 2000 : false;
    },
  });
  const crawlMutation = useMutation<{ job: CrawlJob }, Error>({
    mutationFn: async () => {
      const response = await fetch("/api/website/technical-crawl", { method: "POST" });
      const body = await response.json() as { error?: string; job?: CrawlJob };
      if (!response.ok) throw new Error(body.error || "Could not start technical crawl.");
      return { job: body.job! };
    },
    onSuccess: ({ job }) => {
      setCrawlMessage(job.mode === "cached" ? "Showing the crawl completed within the last 24 hours." : job.mode === "in_progress" ? "A crawl is already in progress." : "Technical crawl queued.");
      queryClient.setQueryData(["/api/website/technical-crawl"], { job });
    },
  });
  const crawlJob = crawlQuery.data?.job || crawlMutation.data?.job;
  const crawlActive = crawlJob?.status === "queued" || crawlJob?.status === "running";
  const { data: editablePages = [] } = useQuery<Array<{ id: string; slug: string; page_type: string }>>({
    queryKey: ["/api/website/pages"],
    queryFn: async () => {
      const response = await fetch("/api/website/pages");
      if (!response.ok) throw new Error("Could not load website pages.");
      return response.json();
    },
  });
  const { data: editablePosts = [] } = useQuery<Array<{ id: string; slug: string }>>({
    queryKey: ["/api/website/blog"],
    queryFn: async () => {
      const response = await fetch("/api/website/blog");
      if (!response.ok) throw new Error("Could not load website posts.");
      return response.json();
    },
  });
  const adminRoutes = new Map<string, string>([
    ...editablePages.map((page): [string, string] => [
      page.page_type === "home" ? "/" : `/${String(page.slug || "").replace(/^\/+|\/+$/g, "")}`,
      `/website/pages/${page.id}`,
    ]),
    ...editablePosts.map((post): [string, string] => [`/blog/${String(post.slug || "").replace(/^\/+/, "")}`, `/website/blog/${post.id}`]),
  ]);

  return (
    <Card>
      <CardHeader>
        <div className="flex items-center justify-between gap-3">
          <CardTitle className="text-base">Monthly website reports</CardTitle>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            aria-expanded={!minimized}
            aria-controls="monthly-website-reports-content"
            onClick={() => {
              const next = !minimized;
              setMinimized(next);
              try { window.localStorage.setItem(MINIMIZED_STORAGE_KEY, String(next)); } catch { /* Storage is optional. */ }
            }}
          >
            {minimized ? "Expand" : "Minimize"}
          </Button>
        </div>
      </CardHeader>
      {!minimized && <CardContent id="monthly-website-reports-content" className="space-y-4">
        <div className="rounded-lg border p-3 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="font-semibold text-sm">Technical website crawl</h3>
              <p className="text-xs text-muted-foreground">Runs in the background, limited to one crawl per 24 hours. Recent results are reused.</p>
            </div>
            <Button
              variant="outline"
              disabled={crawlActive || crawlMutation.isPending}
              onClick={() => { setCrawlMessage(""); crawlMutation.mutate(); }}
            >
              {crawlMutation.isPending ? "Requesting..." : crawlActive ? "Crawl in progress" : "Run technical crawl"}
            </Button>
          </div>
          {crawlQuery.error && <p role="alert" className="text-sm text-destructive">{crawlQuery.error.message}</p>}
          {crawlMutation.error && <p role="alert" className="text-sm text-destructive">{crawlMutation.error.message}</p>}
          {crawlMessage && <p className="text-sm text-muted-foreground">{crawlMessage}</p>}
          {crawlJob && (crawlJob.status === "queued" || crawlJob.status === "running") && (
            <div className="space-y-2">
              <div className="flex justify-between text-sm"><span>{crawlJob.status === "queued" ? "Queued" : "Crawling website"}</span><span>{crawlJob.progress}%</span></div>
              <div className="h-2 overflow-hidden rounded bg-muted"><div className="h-full bg-primary transition-all" style={{ width: `${crawlJob.progress}%` }} /></div>
              <p className="text-xs text-muted-foreground">{crawlJob.pages_crawled} of {crawlJob.pages_discovered || "?"} pages checked. This page updates automatically.</p>
            </div>
          )}
          {crawlJob?.status === "failed" && <p className="text-sm text-destructive">Latest crawl failed: {crawlJob.error || "Unknown error"}</p>}
          {crawlJob?.result && <TechnicalCrawlDetails crawl={crawlJob.result} title="Latest manual crawl" adminRoutes={adminRoutes} />}
        </div>
        {isLoading && <p className="text-sm text-muted-foreground">Loading reports...</p>}
        {error && <p role="alert" className="text-sm text-destructive">{error.message}</p>}
        {!error && reports?.length === 0 && <p className="text-sm text-muted-foreground">Your first report is generated after the first calendar month in which your website is published. Reports cover the previous month (UTC).</p>}
        {report && m && selected && (
          <>
            <div className="flex flex-wrap items-end justify-between gap-3">
              <label className="text-sm font-medium">Report month
                <select className="ml-2 rounded-md border bg-background px-2 py-1" value={selected.id} onChange={(event) => setSelectedId(event.target.value)}>
                  {reports?.map((row) => <option key={row.id} value={row.id}>{monthLabel(row.report.periodStart)}</option>)}
                </select>
              </label>
              <Button variant="outline" onClick={() => {
                setDownloadError("");
                void createReportPdf(report)
                  .then((doc) => doc.save(`website-report-${report.periodStart.slice(0, 7)}.pdf`))
                  .catch(() => setDownloadError("Could not create the PDF. Please try again."));
              }}>Download PDF</Button>
            </div>
            {downloadError && <p role="alert" className="text-sm text-destructive">{downloadError}</p>}
            <div className="flex items-center gap-3 flex-wrap">
              <span className="text-3xl font-bold">{report.score === null ? "Not enough traffic data" : <>{report.score}<span className="text-sm text-muted-foreground">/100</span></>}</span>
              <span className="text-sm">{report.scoreChange === null ? "No comparable previous score" : `${report.scoreChange >= 0 ? "+" : ""}${report.scoreChange} points vs previous month`}</span>
              <Badge variant="outline">{selected.email_sent_at ? "Email accepted for delivery" : selected.email_failed ? "Email needs attention" : "Email pending"}</Badge>
            </div>
            {selected.email_failed && <p className="text-sm text-destructive">Email delivery will be retried. Check the tenant contact email or contact support if this continues.</p>}
            <p className="text-xs text-muted-foreground">
              This report uses its own score, not the live dashboard score. It checks published pages
              {report.scoreComponents.includes("technical_seo") ? ", technical website health" : ""}
              {report.scoreComponents.includes("submission_rate") ? ", submission rate" : ""}
              {report.scoreComponents.includes("bounce_rate") ? ", single-page sessions" : ""}.
              Traffic checks need at least 20 views or sessions. Technical findings contribute to the score when pages were crawled. An email is sent to the tenant contact email.
            </p>
            <div className="grid grid-cols-2 md:grid-cols-3 gap-3 text-sm">
              {[
                ["Page views", m.pageViews], ["Visitors", m.uniqueVisitors], ["Sessions", m.sessions],
                ["Single-page sessions", m.bounceRate === null ? "Not available" : `${m.bounceRate}%`],
                ["Form submissions", m.submissions], ["Website leads", m.leads],
              ].map(([label, value]) => <div key={label} className="rounded border p-3"><p className="text-muted-foreground">{label}</p><p className="font-semibold">{value}</p></div>)}
            </div>
            <div>
              <h3 className="font-semibold text-sm mb-2">What improved</h3>
              {report.improvements.length ? <ul className="list-disc pl-5 text-sm space-y-1">{report.improvements.map((item) => <li key={item}>{item}</li>)}</ul> : <p className="text-sm text-muted-foreground">No improvements to report, or no previous month is available.</p>}
            </div>
            <div className="space-y-3">
              <h3 className="font-semibold text-sm">Recommended actions</h3>
              {report.recommendations.length === 0 && <p className="text-sm text-muted-foreground">No priority actions identified from the available data.</p>}
              {report.recommendations.map((item) => (
                <div key={item.title} className="rounded-lg border p-3 text-sm space-y-1">
                  <div className="flex flex-wrap justify-between gap-2"><strong>{item.title}</strong><Badge variant="outline">{item.priority} priority</Badge></div>
                  <p className="text-muted-foreground">{item.why}</p>
                  <p><strong>Action:</strong> {item.action}</p>
                  <p className="text-xs text-muted-foreground">{item.metric}</p>
                  <Link href={item.href} className="text-primary underline">Review and make changes</Link>
                </div>
              ))}
            </div>
            {report.topPages.length > 0 && <div><h3 className="font-semibold text-sm mb-2">Most viewed pages</h3><ul className="space-y-1 text-sm">{report.topPages.map((page) => <li key={page.path}>{page.path} - {page.views} views</li>)}</ul></div>}
            {report.technicalCrawl && !crawlJob?.result && <TechnicalCrawlDetails crawl={report.technicalCrawl} adminRoutes={adminRoutes} />}
            <p className="text-xs text-muted-foreground">Traffic and submissions cover the calendar month in UTC; the site may not have been live for the whole month. Page, form and follow-up status reflects the time the report was generated ({new Date(report.generatedAt).toLocaleString("en-GB")}). Traffic depends on recorded analytics.</p>
          </>
        )}
      </CardContent>}
    </Card>
  );
}
