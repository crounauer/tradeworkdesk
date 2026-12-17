import * as cheerio from "cheerio";
import robotsParser from "robots-parser";
import { publicWebsiteUrl, requestPage, type PageRequest } from "./company-enrichment-crawl";

const USER_AGENT = "TradeWorkDeskReportBot/1.0 (+https://tradeworkdesk.co.uk)";
const MAX_PAGES = 75;
const MAX_BYTES = 1_000_000;
const MAX_LINKS_PER_PAGE = 250;
const CRAWL_TIMEOUT_MS = 90_000;

export type TechnicalIssueCode =
  | "broken_internal_link"
  | "redirect"
  | "duplicate_title"
  | "duplicate_meta_description"
  | "missing_title"
  | "long_title"
  | "missing_meta_description"
  | "short_meta_description"
  | "missing_h1"
  | "multiple_h1"
  | "missing_open_graph"
  | "missing_canonical"
  | "canonical_mismatch"
  | "noindex"
  | "image_missing_alt"
  | "orphan_page";

export type TechnicalCrawlIssue = {
  code: TechnicalIssueCode;
  severity: "error" | "warning" | "notice";
  url: string;
  title: string;
  detail: string;
  relatedUrl?: string;
  fixHref?: string;
};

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
  issues: TechnicalCrawlIssue[];
  crawlErrors: string[];
};

type CrawlPage = {
  url: string;
  status: number;
  redirectTarget?: string;
  title: string | null;
  metaDescription: string | null;
  h1Count: number;
  canonical: string | null;
  noindex: boolean;
  missingImageAlt: number;
  missingOpenGraph: string[];
  internalLinks: string[];
};

function normalizeHost(host: string): string {
  return host.toLowerCase().replace(/^www\./, "");
}

function normalizeUrl(value: URL): string {
  const url = new URL(value.href);
  url.hash = "";
  url.search = "";
  if (url.pathname !== "/") url.pathname = url.pathname.replace(/\/+$/, "");
  return url.href;
}

function sameSite(start: URL, candidate: URL): boolean {
  return normalizeHost(start.hostname) === normalizeHost(candidate.hostname)
    && ["http:", "https:"].includes(candidate.protocol);
}

function metadataIssue(
  page: CrawlPage,
  code: TechnicalIssueCode,
  severity: TechnicalCrawlIssue["severity"],
  title: string,
  detail: string,
): TechnicalCrawlIssue {
  return { code, severity, url: page.url, title, detail };
}

async function robotsState(start: URL, fetchPage: PageRequest): Promise<ReturnType<typeof robotsParser>> {
  const robotsUrl = new URL("/robots.txt", start);
  const response = await fetchPage(robotsUrl, 128_000);
  if (response.status === 404 || response.status === 410) return robotsParser(robotsUrl.href, "");
  if (response.status !== 200) throw new Error(`robots.txt returned HTTP ${response.status}`);
  return robotsParser(robotsUrl.href, response.body);
}

export async function crawlTechnicalWebsite(input: {
  domain: string;
  knownPaths: string[];
  now?: Date;
  fetchPage?: PageRequest;
  onProgress?: (pagesCrawled: number, pagesDiscovered: number) => Promise<void>;
  adminRoutes?: Record<string, string>;
}): Promise<TechnicalCrawl> {
  const startedAt = Date.now();
  const fetched: CrawlPage[] = [];
  const crawlErrors: string[] = [];
  const issues: TechnicalCrawlIssue[] = [];
  const fetchPage = input.fetchPage || requestPage;
  let truncated = false;
  let start: URL | null = null;

  try {
    start = publicWebsiteUrl(`https://${input.domain}`);
  } catch (error) {
    return {
      status: "unavailable", crawledAt: (input.now || new Date()).toISOString(), startUrl: null,
      pagesCrawled: 0, pagesDiscovered: 0, truncated: false, errors: 0, warnings: 0, notices: 0,
      issues: [], crawlErrors: [error instanceof Error ? error.message : "Invalid website domain"],
    };
  }

  const queue = [...new Set(["/", ...input.knownPaths])].map((path) => normalizeUrl(new URL(path, start!)));
  const queued = new Set(queue);
  const visited = new Set<string>();
  const inLinks = new Map<string, Set<string>>();
  const adminRouteFor = (url: string): string | undefined => {
    const routes = input.adminRoutes || {};
    return routes[url] || routes[normalizeUrl(new URL(url, start!))];
  };
  let robots: ReturnType<typeof robotsParser>;
  try {
    robots = await robotsState(start, fetchPage);
    if (typeof robots.getCrawlDelay(USER_AGENT) === "number") {
      throw new Error("robots.txt requests a crawl delay; the bounded report crawl was skipped");
    }
  } catch (error) {
    return {
      status: "unavailable", crawledAt: (input.now || new Date()).toISOString(), startUrl: start.href,
      pagesCrawled: 0, pagesDiscovered: queue.length, truncated: false, errors: 0, warnings: 0, notices: 0,
      issues: [], crawlErrors: [error instanceof Error ? error.message : "Could not read robots.txt"],
    };
  }

  while (queue.length && visited.size < MAX_PAGES && Date.now() - startedAt < CRAWL_TIMEOUT_MS) {
    const urlText = queue.shift()!;
    if (visited.has(urlText)) continue;
    visited.add(urlText);
    const url = new URL(urlText);
    if (robots.isAllowed(url.href, USER_AGENT) === false) {
      crawlErrors.push(`Skipped ${urlText}: robots.txt disallows TradeWorkDeskReportBot.`);
      continue;
    }
    try {
      const response = await fetchPage(url, MAX_BYTES);
      if (response.status >= 300 && response.status < 400) {
        const target = response.location ? normalizeUrl(publicWebsiteUrl(new URL(response.location, url).href)) : undefined;
        fetched.push({ url: urlText, status: response.status, redirectTarget: target, title: null, metaDescription: null, h1Count: 0, canonical: null, noindex: false, missingImageAlt: 0, missingOpenGraph: [], internalLinks: [] });
        issues.push({
          ...metadataIssue(fetched[fetched.length - 1], "redirect", "notice", "Redirect", `Returned HTTP ${response.status}${target ? ` to ${target}` : "."}`),
          ...(adminRouteFor(urlText) ? { fixHref: adminRouteFor(urlText) } : {}),
        });
        if (target && sameSite(start, new URL(target)) && !queued.has(target)) {
          queue.push(target);
          queued.add(target);
        }
        continue;
      }
      if (response.status !== 200 || !/^text\/html(?:;|$)/i.test(response.contentType)) {
        fetched.push({ url: urlText, status: response.status, title: null, metaDescription: null, h1Count: 0, canonical: null, noindex: false, missingImageAlt: 0, missingOpenGraph: [], internalLinks: [] });
        const severity = response.status >= 400 ? "error" : "warning";
        const source = [...(inLinks.get(urlText) || [])][0];
        issues.push({
          code: "broken_internal_link", severity, url: urlText,
          title: response.status >= 400 ? `HTTP ${response.status}` : "Non-HTML response",
          detail: `${response.status ? `Returned HTTP ${response.status}.` : "No HTTP status was returned."}${source ? ` Linked from ${source}.` : ""}`,
          ...(source ? { relatedUrl: source } : {}),
          ...(source && adminRouteFor(source) ? { fixHref: adminRouteFor(source) } : {}),
        });
        continue;
      }

      const $ = cheerio.load(response.body);
      const pageUrl = normalizeUrl(url);
      const internalLinks: string[] = [];
      $("a[href]").slice(0, MAX_LINKS_PER_PAGE).each((_, element) => {
        const href = ($(element).attr("href") || "").trim();
        if (!href || href.startsWith("#") || /^(?:mailto:|tel:|javascript:)/i.test(href)) return;
        try {
          const target = publicWebsiteUrl(new URL(href, url).href);
          if (!sameSite(start!, target)) return;
          const normalized = normalizeUrl(target);
          internalLinks.push(normalized);
          if (!queued.has(normalized) && queue.length < MAX_PAGES * 3) {
            queue.push(normalized);
            queued.add(normalized);
          }
        } catch {
          // Invalid links are reported by browser tooling, but are not safe crawl targets.
        }
      });
      for (const target of new Set(internalLinks)) {
        const sources = inLinks.get(target) || new Set<string>();
        sources.add(pageUrl);
        inLinks.set(target, sources);
      }
      const robotsMeta = $('meta[name="robots"]').attr("content") || "";
      const description = $('meta[name="description"]').attr("content")?.trim() || null;
      const missingOpenGraph = ["og:title", "og:description", "og:type", "og:url", "og:image"].filter((property) => !$(`meta[property="${property}"]`).attr("content")?.trim());
      let canonical: string | null = null;
      try {
        const canonicalHref = $('link[rel~="canonical"]').attr("href");
        if (canonicalHref) canonical = normalizeUrl(publicWebsiteUrl(new URL(canonicalHref, url).href));
      } catch {
        // Treat invalid canonical values as missing without dropping the rest of the page audit.
      }
      const page: CrawlPage = {
        url: pageUrl, status: response.status, title: $("title").first().text().trim() || null,
        metaDescription: description, h1Count: $("h1").filter((_, heading) => Boolean($(heading).text().trim())).length,
        canonical,
        noindex: /\bnoindex\b/i.test(robotsMeta), missingImageAlt: $("img").filter((_, image) => !$(image).attr("alt")?.trim()).length,
        missingOpenGraph, internalLinks,
      };
      fetched.push(page);

      const addPageIssue = (
        code: TechnicalIssueCode,
        severity: TechnicalCrawlIssue["severity"],
        title: string,
        detail: string,
      ) => issues.push({
        ...metadataIssue(page, code, severity, title, detail),
        ...(adminRouteFor(page.url) ? { fixHref: adminRouteFor(page.url) } : {}),
      });
      if (!page.title) addPageIssue("missing_title", "error", "Missing page title", "The page has no non-empty <title> tag.");
      else if (page.title.length > 60) addPageIssue("long_title", "warning", "Page title is too long", `${page.title.length} characters; aim for 60 or fewer.`);
      if (!page.metaDescription) addPageIssue("missing_meta_description", "warning", "Missing meta description", "Add a concise page description.");
      else if (page.metaDescription.length < 120) addPageIssue("short_meta_description", "notice", "Meta description is short", `${page.metaDescription.length} characters; aim for 120-160 where appropriate.`);
      if (page.h1Count === 0) addPageIssue("missing_h1", "error", "Missing H1", "The page has no H1 heading.");
      else if (page.h1Count > 1) addPageIssue("multiple_h1", "notice", "Multiple H1 headings", `The page has ${page.h1Count} H1 headings.`);
      if (missingOpenGraph.length) addPageIssue("missing_open_graph", "notice", "Incomplete Open Graph metadata", `Missing ${missingOpenGraph.join(", ")}.`);
      if (!page.canonical) addPageIssue("missing_canonical", "warning", "Missing canonical URL", "The page has no canonical link.");
      else if (page.canonical !== page.url) addPageIssue("canonical_mismatch", "warning", "Canonical URL differs from page URL", `Canonical points to ${page.canonical}.`);
      if (page.noindex) addPageIssue("noindex", "notice", "Page is noindex", "The robots meta tag contains noindex.");
      if (page.missingImageAlt) addPageIssue("image_missing_alt", "warning", "Images missing alt text", `${page.missingImageAlt} image element(s) have no alt text.`);
    } catch (error) {
      crawlErrors.push(`${urlText}: ${error instanceof Error ? error.message : "Page request failed"}`);
    } finally {
      if (input.onProgress) await input.onProgress(fetched.length, queued.size);
    }
  }

  if (queue.length) truncated = true;
  const htmlPages = fetched.filter((page) => page.status === 200);
  const byTitle = groupDuplicatePages(htmlPages, (page) => page.title);
  const byDescription = groupDuplicatePages(htmlPages, (page) => page.metaDescription);
  for (const pages of byTitle.values()) for (const page of pages) {
    issues.push({ ...metadataIssue(page, "duplicate_title", "warning", "Duplicate page title", `Shared with ${pages.length - 1} other crawled page(s).`), ...(adminRouteFor(page.url) ? { fixHref: adminRouteFor(page.url) } : {}) });
  }
  for (const pages of byDescription.values()) for (const page of pages) {
    issues.push({ ...metadataIssue(page, "duplicate_meta_description", "notice", "Duplicate meta description", `Shared with ${pages.length - 1} other crawled page(s).`), ...(adminRouteFor(page.url) ? { fixHref: adminRouteFor(page.url) } : {}) });
  }
  for (const urlText of input.knownPaths.map((path) => normalizeUrl(new URL(path, start!)))) {
    if (urlText !== normalizeUrl(start) && !inLinks.get(urlText)?.size) {
      issues.push({ code: "orphan_page", severity: "warning", url: urlText, title: "Orphan page", detail: "No crawled internal page links to this published URL.", ...(adminRouteFor(urlText) ? { fixHref: adminRouteFor(urlText) } : {}) });
    }
  }

  const resultIssues = issues.sort((a, b) => severityRank(a.severity) - severityRank(b.severity));
  return {
    status: crawlErrors.length || truncated ? "partial" : "complete",
    crawledAt: (input.now || new Date()).toISOString(), startUrl: start.href,
    pagesCrawled: fetched.length, pagesDiscovered: queued.size, truncated,
    errors: resultIssues.filter((issue) => issue.severity === "error").length,
    warnings: resultIssues.filter((issue) => issue.severity === "warning").length,
    notices: resultIssues.filter((issue) => issue.severity === "notice").length,
    issues: resultIssues, crawlErrors,
  };
}

function severityRank(value: TechnicalCrawlIssue["severity"]): number {
  return { error: 0, warning: 1, notice: 2 }[value];
}

function groupDuplicatePages(pages: CrawlPage[], value: (page: CrawlPage) => string | null): Map<string, CrawlPage[]> {
  const groups = new Map<string, CrawlPage[]>();
  for (const page of pages) {
    const key = value(page)?.trim().toLowerCase();
    if (!key) continue;
    groups.set(key, [...(groups.get(key) || []), page]);
  }
  return new Map([...groups].filter(([, matches]) => matches.length > 1));
}
