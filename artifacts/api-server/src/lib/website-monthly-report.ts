import type { TechnicalCrawl } from "./website-technical-crawl";

export type MonthlyMetrics = {
  pageViews: number;
  uniqueVisitors: number;
  sessions: number;
  bounceRate: number | null;
  submissions: number;
  leads: number;
  searchViews: number;
  publishedPages: number;
  draftPages: number;
  activeForms: number;
  newLeads: number;
};

export type MonthlyReport = {
  siteName: string;
  periodStart: string;
  periodEnd: string;
  generatedAt: string;
  metrics: MonthlyMetrics;
  score: number | null;
  scoreComponents: string[];
  scoreChange: number | null;
  improvements: string[];
  recommendations: Array<{
    priority: "high" | "medium" | "low";
    title: string;
    why: string;
    action: string;
    metric: string;
    href: string;
  }>;
  topPages: Array<{ path: string; views: number }>;
  technicalCrawl?: TechnicalCrawl;
};

export function previousCalendarMonth(now: Date): { start: string; end: string } {
  const end = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1));
  return { start: start.toISOString().slice(0, 10), end: end.toISOString().slice(0, 10) };
}
export function createMonthlyReport(input: {
  siteName: string;
  periodStart: string;
  periodEnd: string;
  generatedAt: string;
  metrics: MonthlyMetrics;
  topPages: MonthlyReport["topPages"];
  previous: MonthlyReport | null;
  technicalCrawl?: TechnicalCrawl;
}): MonthlyReport {
  const { metrics: m, previous } = input;
  const components: Array<{ name: string; points: number; weight: number }> = [
    { name: "published_pages", points: m.publishedPages > 0 ? 100 : 0, weight: 40 },
  ];
  if (input.technicalCrawl && input.technicalCrawl.pagesCrawled > 0) {
    const crawl = input.technicalCrawl;
    const points = Math.max(0, 100 - crawl.errors * 15 - crawl.warnings * 4 - crawl.notices * 0.25);
    components.push({ name: "technical_seo", points, weight: 60 });
  }
  if (m.pageViews >= 20) {
    components.push({ name: "submission_rate", points: m.submissions / m.pageViews >= 0.015 ? 100 : m.submissions / m.pageViews >= 0.008 ? 65 : 30, weight: 30 });
  }
  if (m.sessions >= 20 && m.bounceRate !== null) {
    components.push({ name: "bounce_rate", points: m.bounceRate <= 50 ? 100 : m.bounceRate <= 65 ? 65 : 30, weight: 30 });
  }
  const score = components.length > 1
    ? Math.round(components.reduce((sum, item) => sum + item.points * item.weight, 0) / components.reduce((sum, item) => sum + item.weight, 0))
    : null;
  const scoreComponents = components.map((item) => item.name);
  const scoreChange = score !== null && previous && previous.score !== null && previous.periodEnd === input.periodStart &&
    JSON.stringify(previous.scoreComponents) === JSON.stringify(scoreComponents)
    ? score - previous.score : null;
  const recommendations: MonthlyReport["recommendations"] = [];
  if (input.technicalCrawl && input.technicalCrawl.errors > 0) recommendations.push({
    priority: "high", title: "Fix technical website errors", why: "The monthly crawl found errors that can prevent pages from being indexed or displayed correctly.",
    action: "Open the technical crawl below and fix the error-level findings first.",
    metric: `${input.technicalCrawl.errors} technical error(s) across ${input.technicalCrawl.pagesCrawled} crawled pages.`, href: "/reporting?tab=analytics",
  });
  if (input.technicalCrawl && input.technicalCrawl.warnings > 0) recommendations.push({
    priority: "medium", title: "Improve technical website warnings", why: "The monthly crawl found issues that can weaken search appearance and internal navigation.",
    action: "Review broken links, metadata, canonical URLs and orphan-page warnings in the technical crawl.",
    metric: `${input.technicalCrawl.warnings} technical warning(s) found.`, href: "/reporting?tab=analytics",
  });
  if (m.publishedPages === 0) recommendations.push({
    priority: "high", title: "Publish a page", why: "Visitors cannot view pages that are not published.",
    action: "Review and publish your main pages.", metric: "No published pages at report generation.", href: "/website/pages",
  });
  if (m.activeForms === 0) recommendations.push({
    priority: "medium", title: "Test your contact form",
    why: "No configured active forms were recorded; your site may still use the default contact form.",
    action: "Test that your contact form works and review its settings.", metric: "No configured active forms at report generation.", href: "/website/settings?tab=forms",
  });
  if (m.pageViews >= 20 && m.submissions / m.pageViews < 0.008) recommendations.push({
    priority: "high", title: "Make it easier to enquire", why: "Few form submissions were recorded compared with page views.",
    action: "Review your calls to action and contact form on popular pages.", metric: `${m.submissions} submissions from ${m.pageViews} page views.`, href: "/website/pages",
  });
  if (m.sessions >= 20 && m.bounceRate !== null && m.bounceRate > 65) recommendations.push({
    priority: "high", title: "Review pages visitors leave quickly", why: "Many recorded sessions included only one page view.",
    action: "Check that popular pages clearly explain your services and link to relevant next steps.", metric: `${m.bounceRate}% single-page sessions.`, href: "/website/pages",
  });
  if (m.newLeads > 0) recommendations.push({
    priority: "medium", title: "Follow up new website enquiries", why: "Some website enquiries are still marked as new.",
    action: "Review your enquiries and update their status after following up.", metric: `${m.newLeads} new website enquiries at report generation.`, href: "/enquiries",
  });
  if (m.draftPages > 0) recommendations.push({
    priority: "medium", title: "Review draft pages", why: "Draft pages are not visible to visitors.",
    action: "Publish any pages that are ready, or leave them as drafts until needed.", metric: `${m.draftPages} draft pages at report generation.`, href: "/website/pages",
  });
  if (m.pageViews === 0) recommendations.push({
    priority: "medium", title: "Check website visibility and analytics", why: "No page views were recorded during the month.",
    action: "Check that your site is published and share it with customers. Recorded analytics may not include every visit.",
    metric: "No recorded page views.", href: "/website",
  });
  if (m.pageViews >= 20 && m.searchViews === 0) recommendations.push({
    priority: "low", title: "Review search visibility", why: "No recorded page views had a recognised search-engine referrer.",
    action: "Review your page titles and local business information; check Search Console for more detail.", metric: "No recognised search referrals recorded.", href: "/website/pages",
  });
  const improvements: string[] = [];
  if (previous && previous.periodEnd === input.periodStart) {
    if (m.pageViews > previous.metrics.pageViews) improvements.push(`Page views increased from ${previous.metrics.pageViews} to ${m.pageViews}.`);
    if (m.leads > previous.metrics.leads) improvements.push(`Website leads increased from ${previous.metrics.leads} to ${m.leads}.`);
    if (m.submissions > previous.metrics.submissions) improvements.push(`Form submissions increased from ${previous.metrics.submissions} to ${m.submissions}.`);
    if (scoreChange !== null && scoreChange > 0) improvements.push(`Report score improved by ${scoreChange} points.`);
  }
  return {
    siteName: input.siteName, periodStart: input.periodStart, periodEnd: input.periodEnd,
    generatedAt: input.generatedAt, metrics: m, topPages: input.topPages,
    ...(input.technicalCrawl ? { technicalCrawl: input.technicalCrawl } : {}),
    score, scoreComponents, scoreChange, improvements,
    recommendations: recommendations.sort((a, b) => ({ high: 0, medium: 1, low: 2 }[a.priority] - { high: 0, medium: 1, low: 2 }[b.priority])).slice(0, 5),
  };
}
