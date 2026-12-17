import { randomUUID } from "node:crypto";
import { supabaseAdmin as db } from "./supabase";
import { databaseGuardedTask } from "./database-readiness";
import { sendSimpleNotification } from "./email";
import { createMonthlyReport, previousCalendarMonth, type MonthlyMetrics, type MonthlyReport } from "./website-monthly-report";
import { crawlTechnicalWebsite } from "./website-technical-crawl";

type Website = { id: string; tenant_id: string; site_name: string | null };
type ReportRow = {
  id: string; website_id: string; tenant_id: string; period_start: string; period_end: string;
  report: MonthlyReport | null; email_sent_at: string | null;
};
type TrafficEvent = { id: string; event_type: string; session_id: string | null; visitor_id: string | null; path: string | null; referrer: string | null };

const PAGE_SIZE = 1000;
const POLL_MS = 5 * 60_000;
const LEASE_MS = 30 * 60_000;
const RETRY_MS = 6 * 60 * 60_000;
let timer: NodeJS.Timeout | undefined;
let lastEnqueuedDate = "";

function assertSuccess(error: { message: string } | null, operation: string): void {
  if (error) throw new Error(`${operation}: ${error.message}`);
}

async function enqueueReports(start: string, end: string): Promise<void> {
  let offset = 0;
  for (;;) {
    const { data, error } = await db.from("websites")
      .select("id, tenant_id, site_name")
      .eq("status", "published").lt("created_at", `${end}T00:00:00.000Z`)
      .order("id").range(offset, offset + PAGE_SIZE - 1);
    assertSuccess(error, "Load published websites");
    if (!data) throw new Error("Load published websites: no data returned");
    const sites = data as Website[];
    if (sites.length) {
      const { error: insertError } = await db.from("website_monthly_reports").upsert(
        sites.map((site) => ({ website_id: site.id, tenant_id: site.tenant_id, period_start: start, period_end: end })),
        { onConflict: "website_id,period_start", ignoreDuplicates: true },
      );
      assertSuccess(insertError, "Queue monthly reports");
    }
    if (sites.length < PAGE_SIZE) break;
    offset += PAGE_SIZE;
  }
}

async function createReport(row: ReportRow, site: Website, now: Date): Promise<MonthlyReport> {
  const start = `${row.period_start}T00:00:00.000Z`;
  const end = `${row.period_end}T00:00:00.000Z`;
  const [publishedPages, draftPages, forms, submissions, leads, newLeads, previous, domains, pages, posts] = await Promise.all([
    db.from("website_pages").select("id", { count: "exact", head: true }).eq("website_id", row.website_id).eq("tenant_id", row.tenant_id).eq("status", "published"),
    db.from("website_pages").select("id", { count: "exact", head: true }).eq("website_id", row.website_id).eq("tenant_id", row.tenant_id).eq("status", "draft"),
    db.from("website_forms").select("id", { count: "exact", head: true }).eq("website_id", row.website_id).eq("tenant_id", row.tenant_id).eq("is_active", true),
    db.from("website_form_submissions").select("id", { count: "exact", head: true }).eq("website_id", row.website_id).eq("tenant_id", row.tenant_id).neq("status", "spam").gte("created_at", start).lt("created_at", end),
    db.from("enquiries").select("id", { count: "exact", head: true }).eq("tenant_id", row.tenant_id).in("source", ["website", "website_contact_form", "website_free_survey"]).gte("created_at", start).lt("created_at", end),
    db.from("enquiries").select("id", { count: "exact", head: true }).eq("tenant_id", row.tenant_id).in("source", ["website", "website_contact_form", "website_free_survey"]).eq("status", "new"),
    db.from("website_monthly_reports").select("report").eq("website_id", row.website_id).eq("tenant_id", row.tenant_id).eq("period_end", row.period_start).not("report", "is", null).maybeSingle(),
    db.from("website_domains").select("domain, is_primary, is_platform_subdomain").eq("website_id", row.website_id).eq("tenant_id", row.tenant_id).eq("is_active", true),
    db.from("website_pages").select("slug, page_type").eq("website_id", row.website_id).eq("tenant_id", row.tenant_id).eq("status", "published"),
    db.from("website_blog_posts").select("slug").eq("website_id", row.website_id).eq("tenant_id", row.tenant_id).eq("status", "published"),
  ]);
  for (const [name, result] of Object.entries({ publishedPages, draftPages, forms, submissions, leads, newLeads, previous, domains, pages, posts })) assertSuccess(result.error, `Load ${name}`);
  for (const [name, result] of Object.entries({ publishedPages, draftPages, forms, submissions, leads, newLeads })) {
    if (result.count == null) throw new Error(`Load ${name}: count unavailable`);
  }

  const visitors = new Set<string>();
  const sessions = new Map<string, number>();
  const paths = new Map<string, number>();
  let pageViews = 0;
  let searchViews = 0;
  let offset = 0;
  for (;;) {
    const { data, error } = await db.from("website_traffic_events")
      .select("id, event_type, session_id, visitor_id, path, referrer")
      .eq("website_id", row.website_id).eq("tenant_id", row.tenant_id).eq("event_type", "page_view")
      .gte("created_at", start).lt("created_at", end).order("created_at").order("id")
      .range(offset, offset + PAGE_SIZE - 1);
    assertSuccess(error, "Load website traffic");
    if (!data) throw new Error("Load website traffic: no data returned");
    const events = data as TrafficEvent[];
    for (const event of events) {
      pageViews++;
      if (event.visitor_id) visitors.add(event.visitor_id);
      if (event.session_id) sessions.set(event.session_id, (sessions.get(event.session_id) || 0) + 1);
      const path = event.path || "/";
      paths.set(path, (paths.get(path) || 0) + 1);
      if (/(google\.|bing\.|duckduckgo\.|yahoo\.)/i.test(event.referrer || "")) searchViews++;
    }
    if (events.length < PAGE_SIZE) break;
    offset += PAGE_SIZE;
  }
  const sessionCount = sessions.size;
  const metrics: MonthlyMetrics = {
    pageViews, uniqueVisitors: visitors.size, sessions: sessionCount,
    bounceRate: sessionCount ? Math.round([...sessions.values()].filter((count) => count === 1).length / sessionCount * 1000) / 10 : null,
    submissions: submissions.count!, leads: leads.count!, searchViews,
    publishedPages: publishedPages.count!, draftPages: draftPages.count!,
    activeForms: forms.count!, newLeads: newLeads.count!,
  };
  const activeDomains = (domains.data || []) as Array<{ domain: string; is_primary: boolean; is_platform_subdomain: boolean | null }>;
  const customDomains = activeDomains.filter((item) => !item.is_platform_subdomain);
  const selectedDomain = (customDomains.find((item) => item.is_primary) || customDomains[0] || activeDomains.find((item) => item.is_primary) || activeDomains[0])?.domain;
  const pagePaths = ((pages.data || []) as Array<{ slug: string; page_type: string }>).map((page) => page.page_type === "home" ? "/" : `/${String(page.slug || "").replace(/^\/+/, "")}`);
  const postPaths = ((posts.data || []) as Array<{ slug: string }>).map((post) => `/blog/${String(post.slug || "").replace(/^\/+/, "")}`);
  const technicalCrawl = selectedDomain
    ? await crawlTechnicalWebsite({ domain: selectedDomain, knownPaths: [...pagePaths, ...postPaths], now })
    : {
        status: "unavailable" as const, crawledAt: now.toISOString(), startUrl: null,
        pagesCrawled: 0, pagesDiscovered: 0, truncated: false, errors: 0, warnings: 0, notices: 0,
        issues: [], crawlErrors: ["No active website domain is available."],
      };
  return createMonthlyReport({
    siteName: site.site_name || "Your website", periodStart: row.period_start, periodEnd: row.period_end,
    generatedAt: now.toISOString(), metrics,
    topPages: [...paths.entries()].map(([path, views]) => ({ path, views })).sort((a, b) => b.views - a.views).slice(0, 5),
    previous: (previous.data?.report || null) as MonthlyReport | null,
    technicalCrawl,
  });
}

async function processReport(row: ReportRow, now: Date): Promise<void> {
  const token = randomUUID();
  const { data: claim, error: claimError } = await db.from("website_monthly_reports")
    .update({ lock_token: token, locked_until: new Date(now.getTime() + LEASE_MS).toISOString() })
    .eq("id", row.id).is("email_sent_at", null).lte("next_attempt_at", now.toISOString())
    .or(`locked_until.is.null,locked_until.lt.${now.toISOString()}`).select("*").maybeSingle();
  assertSuccess(claimError, "Claim monthly report");
  if (!claim) return;
  const claimed = claim as ReportRow;
  try {
    const { data: site, error: siteError } = await db.from("websites").select("id, tenant_id, site_name, status")
      .eq("id", claimed.website_id).eq("tenant_id", claimed.tenant_id).maybeSingle();
    assertSuccess(siteError, "Load website");
    if (!site || site.status !== "published") throw new Error("Website is not published");
    let report = claimed.report;
    if (!report) {
      report = await createReport(claimed, site as Website, now);
      const { data: saved, error: saveError } = await db.from("website_monthly_reports")
        .update({ report, generated_at: report.generatedAt }).eq("id", claimed.id).eq("lock_token", token).select("id").maybeSingle();
      assertSuccess(saveError, "Save monthly report");
      if (!saved) throw new Error("Monthly report lease expired before saving");
    }
    const { data: tenant, error: tenantError } = await db.from("tenants").select("contact_email")
      .eq("id", claimed.tenant_id).maybeSingle();
    assertSuccess(tenantError, "Load tenant contact");
    const recipient = String(tenant?.contact_email || "").trim();
    if (!recipient) throw new Error("Tenant has no contact email");
    const { data: renewed, error: renewError } = await db.from("website_monthly_reports")
      .update({ locked_until: new Date(Date.now() + LEASE_MS).toISOString() })
      .eq("id", claimed.id).eq("lock_token", token).gt("locked_until", new Date().toISOString()).select("id").maybeSingle();
    assertSuccess(renewError, "Renew monthly report lease");
    if (!renewed) throw new Error("Monthly report lease expired before email");
    const appUrl = (process.env.APP_URL || "https://tradeworkdesk.co.uk").replace(/\/$/, "");
    const actions = report.recommendations.map((item, index) => `${index + 1}. ${item.title}: ${item.action}`).join("\n");
    const month = new Intl.DateTimeFormat("en-GB", { month: "long", year: "numeric", timeZone: "UTC" })
      .format(new Date(`${claimed.period_start}T00:00:00.000Z`));
    await sendSimpleNotification(
      recipient, `Your monthly website report - ${month}`,
      `${report.siteName} monthly report for ${month} (UTC)\n\nReport score: ${report.score === null ? "Not enough traffic data" : `${report.score}/100`}\nPage views: ${report.metrics.pageViews}\nWebsite leads: ${report.metrics.leads}\nTechnical crawl: ${report.technicalCrawl ? `${report.technicalCrawl.pagesCrawled} pages, ${report.technicalCrawl.errors} errors, ${report.technicalCrawl.warnings} warnings` : "Not available"}\n\n${actions || "No priority actions were identified from the available data."}\n\nPage and form settings reflect the time this report was generated. The technical crawl is a bounded live-site check; Search Console and third-party tools may report additional issues.\n\nView your report and download a PDF: ${appUrl}/reporting?tab=analytics`,
      { tenantId: claimed.tenant_id, emailType: "website_monthly_report", idempotencyKey: `website-report/${claimed.id}` },
    );
    const { data: completed, error: completeError } = await db.from("website_monthly_reports")
      .update({ email_sent_at: new Date().toISOString(), lock_token: null, locked_until: null, last_error: null })
      .eq("id", claimed.id).eq("lock_token", token).select("id").maybeSingle();
    assertSuccess(completeError, "Mark report email sent");
    if (!completed) throw new Error("Monthly report lease expired before completing");
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`[website-monthly-report] Report ${claimed.id} failed:`, message);
    const { error: releaseError } = await db.from("website_monthly_reports")
      .update({ lock_token: null, locked_until: null, next_attempt_at: new Date(Date.now() + RETRY_MS).toISOString(), last_error: message.slice(0, 1000) })
      .eq("id", claimed.id).eq("lock_token", token);
    assertSuccess(releaseError, "Release monthly report");
  }
}

export async function runWebsiteMonthlyReports(now = new Date()): Promise<void> {
  const today = now.toISOString().slice(0, 10);
  if (lastEnqueuedDate !== today) {
    const target = previousCalendarMonth(now).start;
    const { data: state, error: stateError } = await db.from("website_monthly_report_scheduler_state")
      .select("last_enqueued_month").eq("id", true).maybeSingle();
    assertSuccess(stateError, "Load monthly scheduler state");
    const next = state?.last_enqueued_month
      ? new Date(`${state.last_enqueued_month}T00:00:00.000Z`)
      : new Date(`${target}T00:00:00.000Z`);
    if (state?.last_enqueued_month) next.setUTCMonth(next.getUTCMonth() + 1);
    while (next.toISOString().slice(0, 10) <= target) {
      const start = next.toISOString().slice(0, 10);
      next.setUTCMonth(next.getUTCMonth() + 1);
      const end = next.toISOString().slice(0, 10);
      await enqueueReports(start, end);
      const { error: insertError } = await db.from("website_monthly_report_scheduler_state")
        .upsert({ id: true, last_enqueued_month: start }, { onConflict: "id", ignoreDuplicates: true });
      assertSuccess(insertError, "Initialize monthly scheduler state");
      const { error: updateError } = await db.from("website_monthly_report_scheduler_state")
        .update({ last_enqueued_month: start }).eq("id", true).lt("last_enqueued_month", start);
      assertSuccess(updateError, "Advance monthly scheduler state");
    }
    lastEnqueuedDate = today;
  }
  const { data, error } = await db.from("website_monthly_reports").select("*")
    .is("email_sent_at", null).lte("next_attempt_at", now.toISOString())
    .or(`locked_until.is.null,locked_until.lt.${now.toISOString()}`)
    .order("created_at").limit(30);
  assertSuccess(error, "Load pending monthly reports");
  if (!data) throw new Error("Load pending monthly reports: no data returned");
  for (const row of data as ReportRow[]) await processReport(row, new Date());
}

export function startWebsiteMonthlyReportScheduler(): void {
  if (timer) return;
  const tick = databaseGuardedTask("website-monthly-report", () => runWebsiteMonthlyReports());
  timer = setInterval(() => { void tick(); }, POLL_MS);
  void tick();
}
