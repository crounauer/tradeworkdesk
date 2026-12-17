import * as cheerio from "cheerio";
import robotsParser from "robots-parser";
import { gunzipSync } from "node:zlib";
import sharp from "sharp";
import { publicWebsiteUrl, requestPage, type PageRequest } from "./company-enrichment-crawl";

const USER_AGENT = "TradeWorkDeskReportBot/1.0 (+https://tradeworkdesk.co.uk)";
const MAX_PAGES = 75;
const MAX_BYTES = 1_000_000;
const MAX_LINKS_PER_PAGE = 250;
const MAX_EXTERNAL_LINKS = 10;
const CRAWL_TIMEOUT_MS = 90_000;

export type TechnicalIssueCode =
  | "broken_internal_link"
  | "redirect"
  | "redirect_chain"
  | "redirect_loop"
  | "broken_external_link"
  | "duplicate_title"
  | "duplicate_meta_description"
  | "long_meta_description"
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
  | "orphan_page"
  | "missing_sitemap"
  | "invalid_sitemap"
  | "sitemap_url_not_crawled"
  | "robots_index_conflict"
  | "robots_blocked"
  | "x_robots_noindex"
  | "invalid_structured_data"
  | "missing_structured_data"
  | "mixed_content"
  | "missing_security_header"
  | "unsafe_external_link"
  | "missing_lang"
  | "missing_viewport"
  | "invalid_heading_order"
  | "duplicate_h1"
  | "generic_link_text"
  | "large_html"
  | "slow_response"
  | "http_page"
  | "missing_favicon"
  | "unlabelled_form_control"
  | "empty_button"
  | "missing_landmarks"
  | "invalid_open_graph_image"
  | "invalid_open_graph_url"
  | "image_missing_dimensions"
  | "missing_tw_card"
  | "duplicate_canonical"
  | "invalid_lang"
  | "invalid_hreflang"
  | "missing_hreflang_return_link"
  | "invalid_pagination"
  | "soft_404"
  | "duplicate_content"
  | "deep_url"
  | "long_url"
  | "parameter_url"
  | "sitemap_index_error"
  | "compressed_sitemap_error"
  | "sitemap_url_blocked"
  | "canonical_chain"
  | "cross_domain_redirect"
  | "temporary_redirect"
  | "invalid_open_graph_image_dimensions";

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
  performance: {
    averageResponseMs: number | null;
    slowestResponseMs: number | null;
    coreWebVitals: "measured" | "unavailable";
    lcpMs?: number;
    cls?: number;
    inpMs?: number;
    note: string;
  };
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
  responseMs: number | null;
  bodySignature: string;
  hreflang: Array<{ lang: string; href: string }>;
  lang: string;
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
      performance: unavailablePerformance(),
    };
  }

  const queue = [...new Set(["/", ...input.knownPaths])].map((path) => normalizeUrl(new URL(path, start!)));
  const queued = new Set(queue);
  const visited = new Set<string>();
  const inLinks = new Map<string, Set<string>>();
  const externalLinks = new Map<string, Set<string>>();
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
      performance: unavailablePerformance(),
    };
  }

  await discoverSitemapUrls(
    new URL("/sitemap.xml", start),
    start,
    fetchPage,
    robots,
    queue,
    queued,
    issues,
    new Set(),
    0,
  );

  while (queue.length && visited.size < MAX_PAGES && Date.now() - startedAt < CRAWL_TIMEOUT_MS) {
    const urlText = queue.shift()!;
    if (visited.has(urlText)) continue;
    visited.add(urlText);
    const url = new URL(urlText);
    if (robots.isAllowed(url.href, USER_AGENT) === false) {
      crawlErrors.push(`Skipped ${urlText}: robots.txt disallows TradeWorkDeskReportBot.`);
      issues.push({ code: "robots_blocked", severity: "warning", url: urlText, title: "Page blocked by robots.txt", detail: "robots.txt disallows crawling this URL.", ...(adminRouteFor(urlText) ? { fixHref: adminRouteFor(urlText) } : {}) });
      continue;
    }
    try {
      const response = await fetchPage(url, MAX_BYTES);
      if (response.status >= 300 && response.status < 400) {
        const target = response.location ? normalizeUrl(publicWebsiteUrl(new URL(response.location, url).href)) : undefined;
        fetched.push({ url: urlText, status: response.status, redirectTarget: target, title: null, metaDescription: null, h1Count: 0, canonical: null, noindex: false, missingImageAlt: 0, missingOpenGraph: [], internalLinks: [], responseMs: response.elapsedMs ?? null, bodySignature: "", hreflang: [], lang: "" });
        issues.push({
          ...metadataIssue(fetched[fetched.length - 1], "redirect", "notice", "Redirect", `Returned HTTP ${response.status}${target ? ` to ${target}` : "."}`),
          ...(adminRouteFor(urlText) ? { fixHref: adminRouteFor(urlText) } : {}),
        });
        if (target && !sameSite(start, new URL(target))) {
          issues.push({ code: "cross_domain_redirect", severity: "warning", url: urlText, title: "Cross-domain redirect", detail: `Redirects to ${target}. Confirm the canonical domain is intentional.` });
        }
        if ([302, 303, 307].includes(response.status)) {
          issues.push({ code: "temporary_redirect", severity: "notice", url: urlText, title: `Temporary HTTP ${response.status} redirect`, detail: `A ${response.status} redirect is used${target ? ` to ${target}` : ""}; use a permanent 301/308 when the move is permanent.` });
        }
        if (target && sameSite(start, new URL(target))) {
          const chain = [urlText];
          let current = target;
          for (let redirects = 0; redirects < 5 && Date.now() - startedAt < CRAWL_TIMEOUT_MS; redirects++) {
            if (chain.includes(current)) {
              issues.push({ code: "redirect_loop", severity: "error", url: urlText, title: "Redirect loop", detail: `Redirect loop detected at ${current}.`, fixHref: adminRouteFor(urlText) });
              break;
            }
            chain.push(current);
            const next = await fetchPage(new URL(current), MAX_BYTES);
            if (next.status < 300 || next.status >= 400 || !next.location) break;
            current = normalizeUrl(publicWebsiteUrl(new URL(next.location, current).href));
            if (chain.length >= 3) issues.push({ code: "redirect_chain", severity: "warning", url: urlText, title: "Redirect chain", detail: `${chain.length} redirects before the final response.` });
          }
          if (!queued.has(target)) {
            queue.push(target);
            queued.add(target);
          }
        }
        continue;
      }
      if (response.status !== 200 || !/^text\/html(?:;|$)/i.test(response.contentType)) {
        fetched.push({ url: urlText, status: response.status, title: null, metaDescription: null, h1Count: 0, canonical: null, noindex: false, missingImageAlt: 0, missingOpenGraph: [], internalLinks: [], responseMs: response.elapsedMs ?? null, bodySignature: "", hreflang: [], lang: "" });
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
          if (target.search) {
            issues.push({ code: "parameter_url", severity: "notice", url: target.href, title: "Parameter URL", detail: `Internal link contains query parameters: ${target.search}`, relatedUrl: pageUrl, fixHref: adminRouteFor(pageUrl) });
          }
          if (!sameSite(start!, target)) {
            const sources = externalLinks.get(target.href) || new Set<string>();
            sources.add(pageUrl);
            externalLinks.set(target.href, sources);
            if (!$(element).attr("rel")?.split(/\s+/).includes("noopener") && $(element).attr("target") === "_blank") {
              issues.push({ code: "unsafe_external_link", severity: "notice", url: pageUrl, title: "Unsafe new-tab link", detail: `External link to ${target.href} uses target="_blank" without rel="noopener".`, fixHref: adminRouteFor(pageUrl) });
            }
            return;
          }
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
      const xRobots = String(response.headers?.["x-robots-tag"] || "");
      const description = $('meta[name="description"]').attr("content")?.trim() || null;
      const lang = ($("html").attr("lang") || "").trim();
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
        responseMs: response.elapsedMs ?? null,
        bodySignature: bodySignature($("body").text()),
        hreflang: $('link[rel="alternate"][hreflang]').map((_, link) => ({
          lang: String($(link).attr("hreflang") || "").trim(),
          href: String($(link).attr("href") || "").trim(),
        })).get(),
        lang,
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
      else if (page.metaDescription.length > 160) addPageIssue("long_meta_description", "warning", "Meta description is too long", `${page.metaDescription.length} characters; aim for 160 or fewer.`);
      if (page.h1Count === 0) addPageIssue("missing_h1", "error", "Missing H1", "The page has no H1 heading.");
      else if (page.h1Count > 1) addPageIssue("multiple_h1", "notice", "Multiple H1 headings", `The page has ${page.h1Count} H1 headings.`);
      const h1Values = $("h1").map((_, heading) => $(heading).text().trim().toLowerCase()).get().filter(Boolean);
      if (new Set(h1Values).size !== h1Values.length) addPageIssue("duplicate_h1", "notice", "Duplicate H1 text", "Multiple H1 headings contain the same text.");
      const headingLevels = $("h1, h2, h3, h4, h5, h6").map((_, heading) => Number(heading.tagName.slice(1))).get();
      if (headingLevels.some((level, index) => index > 0 && level > headingLevels[index - 1] + 1)) addPageIssue("invalid_heading_order", "warning", "Heading levels are skipped", "Heading levels jump by more than one, for example H2 directly to H4.");
      const genericLinks = $("a[href]").filter((_, link) => /^(click here|here|read more|learn more|link)$/i.test($(link).text().trim())).length;
      if (genericLinks) addPageIssue("generic_link_text", "notice", "Generic link text", `${genericLinks} link(s) use non-descriptive text such as "click here".`);
      if (missingOpenGraph.length) addPageIssue("missing_open_graph", "notice", "Incomplete Open Graph metadata", `Missing ${missingOpenGraph.join(", ")}.`);
      const ogImage = $('meta[property="og:image"]').attr("content")?.trim();
      if (ogImage) {
        try {
          const ogImageUrl = publicWebsiteUrl(new URL(ogImage, url).href);
          const imageResponse = await fetchPage(ogImageUrl, 2_000_000);
          if (imageResponse.status !== 200) {
            addPageIssue("invalid_open_graph_image", "warning", "Open Graph image cannot be reached", `og:image returned HTTP ${imageResponse.status}.`);
          } else if (imageResponse.bodyBuffer) {
            const metadata = await sharp(imageResponse.bodyBuffer).metadata();
            if ((metadata.width || 0) < 200 || (metadata.height || 0) < 200) {
              addPageIssue("invalid_open_graph_image_dimensions", "warning", "Small Open Graph image", `The og:image is ${metadata.width}×${metadata.height}; use at least 200×200px, ideally 1200×630px.`);
            }
          }
        } catch (error) {
          addPageIssue("invalid_open_graph_image", "warning", "Invalid Open Graph image", error instanceof Error ? error.message : `The og:image value is invalid or unsafe: ${ogImage}`);
        }
      }
      const ogUrl = $('meta[property="og:url"]').attr("content")?.trim();
      if (ogUrl && normalizeUrl(new URL(ogUrl, url)) !== page.url) addPageIssue("invalid_open_graph_url", "warning", "Open Graph URL mismatch", `og:url is ${ogUrl}, but the current URL is ${page.url}.`);
      if (!$('meta[name="twitter:card"]').attr("content")?.trim()) addPageIssue("missing_tw_card", "notice", "Missing Twitter/X card", "No twitter:card metadata was found.");
      if (!page.canonical) addPageIssue("missing_canonical", "warning", "Missing canonical URL", "The page has no canonical link.");
      else if (page.canonical !== page.url) addPageIssue("canonical_mismatch", "warning", "Canonical URL differs from page URL", `Canonical points to ${page.canonical}.`);
      if (page.noindex) addPageIssue("noindex", "notice", "Page is noindex", "The robots meta tag contains noindex.");
      if (/\bnoindex\b/i.test(xRobots)) addPageIssue("x_robots_noindex", "warning", "X-Robots-Tag noindex", "The HTTP response sets X-Robots-Tag to noindex.");
      if ((page.noindex || /\bnoindex\b/i.test(xRobots)) && robots.isAllowed(page.url, USER_AGENT) !== false) addPageIssue("robots_index_conflict", "warning", "Indexability conflict", "The page is allowed by robots.txt but explicitly marked noindex. Confirm this is intentional.");
      if (page.missingImageAlt) addPageIssue("image_missing_alt", "warning", "Images missing alt text", `${page.missingImageAlt} image element(s) have no alt text.`);
      const imagesMissingDimensions = $("img").filter((_, image) => !$(image).attr("width") || !$(image).attr("height")).length;
      if (imagesMissingDimensions) addPageIssue("image_missing_dimensions", "notice", "Images missing dimensions", `${imagesMissingDimensions} image(s) lack width or height attributes, which can cause layout shift.`);
      if (!lang) addPageIssue("missing_lang", "notice", "Missing HTML language", "The <html> element has no lang attribute.");
      else if (!/^[a-z]{2,3}(?:-[a-z0-9]{2,8})?$/i.test(lang)) addPageIssue("invalid_lang", "notice", "Invalid HTML language", `The html lang value "${lang}" is not a normal language tag.`);
      if (!$('meta[name="viewport"]').attr("content")) addPageIssue("missing_viewport", "warning", "Missing viewport metadata", "No mobile viewport meta tag was found.");
      if (!$('link[rel~="icon"]').attr("href")) addPageIssue("missing_favicon", "notice", "Missing favicon", "No favicon link was found in the page head.");
      const unlabelledControls = $("input, select, textarea").filter((_, control) => {
        const element = $(control);
        if (String(element.attr("type") || "").toLowerCase() === "hidden") return false;
        const aria = (element.attr("aria-label") || element.attr("aria-labelledby") || "").trim();
        const id = element.attr("id");
        const hasLabel = Boolean(id && $("label[for]").filter((__, label) => $(label).attr("for") === id).length);
        return !aria && !hasLabel;
      }).length;
      if (unlabelledControls) addPageIssue("unlabelled_form_control", "warning", "Unlabelled form controls", `${unlabelledControls} form control(s) lack a visible label or ARIA label.`);
      const emptyButtons = $("button").filter((_, button) => !$(button).text().trim() && !$(button).attr("aria-label")?.trim()).length;
      if (emptyButtons) addPageIssue("empty_button", "warning", "Unlabelled buttons", `${emptyButtons} button(s) have no accessible name.`);
      if (!$("main").length || !$("header").length || !$("footer").length) addPageIssue("missing_landmarks", "notice", "Missing page landmarks", "The page is missing one or more of the main, header or footer landmarks.");
      const mixedContent = $("[src], [href]").filter((_, element) => /^(?:src|href)$/i.test(element.name || "") && String($(element).attr("src") || $(element).attr("href") || "").startsWith("http://")).length;
      if (page.url.startsWith("https:") && mixedContent) addPageIssue("mixed_content", "warning", "Mixed content", `${mixedContent} resource or link URL(s) use HTTP on an HTTPS page.`);
      const structuredScripts = $('script[type="application/ld+json"]');
      if (!structuredScripts.length) addPageIssue("missing_structured_data", "notice", "Missing structured data", "No JSON-LD structured data was found.");
      else structuredScripts.each((_, script) => {
        try {
          const schema = JSON.parse($(script).text());
          const nodes = Array.isArray(schema?.["@graph"]) ? schema["@graph"] : [schema];
          if (!schema?.["@context"] || nodes.some((node: Record<string, unknown>) => !node?.["@type"])) {
            addPageIssue("invalid_structured_data", "warning", "Incomplete structured data", "A JSON-LD block is missing @context or @type.");
          }
          for (const node of nodes) {
            for (const error of semanticSchemaErrors(node)) {
              addPageIssue("invalid_structured_data", "warning", "Structured data validation issue", error);
            }
          }
        } catch { addPageIssue("invalid_structured_data", "warning", "Invalid structured data", "A JSON-LD script contains invalid JSON."); }
      });
      const hasBusinessSchema = structuredScripts.toArray().some((script) => /"(?:LocalBusiness|Plumber|HomeAndConstructionBusiness|HVACBusiness)"\s*:?\s*/i.test($(script).text()));
      if (page.url === normalizeUrl(start) && !hasBusinessSchema) addPageIssue("missing_structured_data", "notice", "Missing local-business structured data", "The homepage has no LocalBusiness or relevant trade-business JSON-LD type.");
      if ((response.elapsedMs ?? 0) > 2500) addPageIssue("slow_response", "warning", "Slow server response", `HTML response took ${response.elapsedMs}ms.`);
      if (url.protocol === "http:") addPageIssue("http_page", "error", "Page served over HTTP", "The page was fetched over unencrypted HTTP.");
      if (response.body.length > 750_000) addPageIssue("large_html", "notice", "Large HTML response", `The HTML response was ${Math.round(response.body.length / 1024)} KB.`);
      const headers = Object.fromEntries(Object.entries(response.headers || {}).map(([key, value]) => [key.toLowerCase(), value]));
      for (const header of ["content-security-policy", "x-content-type-options", "referrer-policy", "strict-transport-security"]) {
        if (!headers[header]) addPageIssue("missing_security_header", "notice", `Missing ${header}`, `The response does not include the ${header} security header.`);
      }
      const path = new URL(page.url).pathname;
      const depth = path.split("/").filter(Boolean).length;
      if (depth > 4) addPageIssue("deep_url", "notice", "Deep URL structure", `The URL has ${depth} path levels; consider a shallower hierarchy.`);
      if (page.url.length > 115) addPageIssue("long_url", "notice", "Long URL", `The URL is ${page.url.length} characters long.`);
      const soft404Text = `${page.title || ""} ${$("body").text()}`.toLowerCase();
      if (/\b(?:page (?:does not|could not|cannot) be found|page not found|404 not found|not found|no longer exists|nothing was found)\b/.test(soft404Text)) {
        addPageIssue("soft_404", "error", "Possible soft 404", "A 200 response contains language indicating a missing page.");
      }
      const pagination = {
        prev: $('link[rel~="prev"]').attr("href"),
        next: $('link[rel~="next"]').attr("href"),
      };
      for (const [name, href] of Object.entries(pagination)) {
        if (!href) continue;
        try {
          const target = publicWebsiteUrl(new URL(href, url).href);
          if (target.href === url.href) addPageIssue("invalid_pagination", "warning", `Invalid ${name} pagination`, `The ${name} link points to the current page.`);
        } catch {
          addPageIssue("invalid_pagination", "warning", `Invalid ${name} pagination`, `The ${name} link is not a valid URL.`);
        }
      }
      for (const alternate of page.hreflang) {
        if (!alternate.lang || !/^(?:x-default|[a-z]{2,3}(?:-[a-z0-9]{2,8})*)$/i.test(alternate.lang)) {
          addPageIssue("invalid_hreflang", "warning", "Invalid hreflang language", `Invalid hreflang value: ${alternate.lang || "(empty)"}`);
          continue;
        }
        try {
          alternate.href = normalizeUrl(publicWebsiteUrl(new URL(alternate.href, url).href));
        } catch {
          addPageIssue("invalid_hreflang", "warning", "Invalid hreflang URL", `Invalid alternate URL: ${alternate.href}`);
        }
      }
      if (page.hreflang.length && !lang) addPageIssue("invalid_hreflang", "notice", "Hreflang without page language", "The page declares hreflang alternates but its html lang is missing.");
    } catch (error) {
      crawlErrors.push(`${urlText}: ${error instanceof Error ? error.message : "Page request failed"}`);
    } finally {
      if (input.onProgress) await input.onProgress(fetched.length, queued.size);
    }
  }

  if (queue.length) {
    truncated = true;
    for (const url of queue.slice(0, 20)) {
      issues.push({ code: "sitemap_url_not_crawled", severity: "notice", url, title: "URL discovered but not crawled", detail: "The URL was discovered from known pages or the sitemap but the crawl safety limit was reached." });
    }
  }
  const htmlPages = fetched.filter((page) => page.status === 200);
  const byTitle = groupDuplicatePages(htmlPages, (page) => page.title);
  const byDescription = groupDuplicatePages(htmlPages, (page) => page.metaDescription);
  for (const pages of byTitle.values()) for (const page of pages) {
    issues.push({ ...metadataIssue(page, "duplicate_title", "warning", "Duplicate page title", `Shared with ${pages.length - 1} other crawled page(s).`), ...(adminRouteFor(page.url) ? { fixHref: adminRouteFor(page.url) } : {}) });
  }
  for (const pages of byDescription.values()) for (const page of pages) {
    issues.push({ ...metadataIssue(page, "duplicate_meta_description", "notice", "Duplicate meta description", `Shared with ${pages.length - 1} other crawled page(s).`), ...(adminRouteFor(page.url) ? { fixHref: adminRouteFor(page.url) } : {}) });
  }
  const byCanonical = groupDuplicatePages(htmlPages, (page) => page.canonical);
  for (const pages of byCanonical.values()) for (const page of pages) {
    issues.push({
      ...metadataIssue(page, "duplicate_canonical", "warning", "Duplicate canonical target", `Shared with ${pages.length - 1} other crawled page(s).`),
      ...(adminRouteFor(page.url) ? { fixHref: adminRouteFor(page.url) } : {}),
    });
  }
  const pagesByUrl = new Map(htmlPages.map((page) => [page.url, page]));
  for (const page of htmlPages) {
    if (page.canonical && page.canonical !== page.url) {
      const canonicalTarget = pagesByUrl.get(page.canonical);
      if (canonicalTarget?.canonical && canonicalTarget.canonical !== canonicalTarget.url) {
        issues.push({
          code: "canonical_chain", severity: "warning", url: page.url, title: "Canonical chain",
          detail: `${page.url} canonicals to ${page.canonical}, which itself canonicals to ${canonicalTarget.canonical}.`,
          ...(adminRouteFor(page.url) ? { fixHref: adminRouteFor(page.url) } : {}),
        });
      }
      const canonicalHost = normalizeHost(new URL(page.canonical).hostname);
      if (canonicalHost !== normalizeHost(start!.hostname)) {
        issues.push({
          code: "canonical_mismatch", severity: "warning", url: page.url, title: "Cross-domain canonical",
          detail: `Canonical points to a different host: ${page.canonical}.`,
          ...(adminRouteFor(page.url) ? { fixHref: adminRouteFor(page.url) } : {}),
        });
      }
    }
    for (const alternate of page.hreflang) {
      if (alternate.lang === "x-default") continue;
      const target = pagesByUrl.get(alternate.href);
      if (target && !target.hreflang.some((item) => item.href === page.url && (item.lang === page.lang || item.lang === "x-default"))) {
        issues.push({
          code: "missing_hreflang_return_link", severity: "warning", url: page.url, title: "Missing hreflang return link",
          detail: `${alternate.href} does not reference ${page.url} with a matching hreflang alternate.`,
          ...(adminRouteFor(page.url) ? { fixHref: adminRouteFor(page.url) } : {}),
        });
      }
    }
  }
  const byBody = new Map<string, CrawlPage[]>();
  for (const page of htmlPages) {
    if (!page.bodySignature) continue;
    byBody.set(page.bodySignature, [...(byBody.get(page.bodySignature) || []), page]);
  }
  for (const pages of byBody.values()) {
    if (pages.length < 2) continue;
    for (const page of pages) {
      issues.push({
        code: "duplicate_content", severity: "warning", url: page.url, title: "Duplicate page content",
        detail: `Substantially identical main-page text is shared with ${pages.length - 1} other page(s).`,
        ...(adminRouteFor(page.url) ? { fixHref: adminRouteFor(page.url) } : {}),
      });
    }
  }
  const compared = new Set<string>();
  for (let i = 0; i < htmlPages.length; i++) {
    for (let j = i + 1; j < htmlPages.length; j++) {
      const a = htmlPages[i];
      const b = htmlPages[j];
      const key = `${a.url}|${b.url}`;
      if (compared.has(key) || a.bodySignature === b.bodySignature) continue;
      compared.add(key);
      if (bodySimilarity(a.bodySignature, b.bodySignature) >= 0.9) {
        for (const [page, other] of [[a, b], [b, a]] as const) {
          issues.push({
            code: "duplicate_content", severity: "warning", url: page.url,
            title: "Highly similar page content",
            detail: `Page body is at least 90% similar to ${other.url}.`,
            ...(adminRouteFor(page.url) ? { fixHref: adminRouteFor(page.url) } : {}),
          });
        }
      }
    }
  }
  for (const urlText of input.knownPaths.map((path) => normalizeUrl(new URL(path, start!)))) {
    if (urlText !== normalizeUrl(start) && !inLinks.get(urlText)?.size) {
      issues.push({ code: "orphan_page", severity: "warning", url: urlText, title: "Orphan page", detail: "No crawled internal page links to this published URL.", ...(adminRouteFor(urlText) ? { fixHref: adminRouteFor(urlText) } : {}) });
    }
  }

  let externalChecked = 0;
  for (const [externalUrl, sources] of externalLinks) {
    if (externalChecked >= MAX_EXTERNAL_LINKS || Date.now() - startedAt >= CRAWL_TIMEOUT_MS) break;
    externalChecked++;
    try {
      const response = await fetchPage(publicWebsiteUrl(externalUrl), 256_000);
      if (response.status >= 400) {
        const source = [...sources][0];
        issues.push({
          code: "broken_external_link", severity: "warning", url: externalUrl,
          title: `External HTTP ${response.status}`,
          detail: `The external URL returned HTTP ${response.status}${source ? ` when linked from ${source}` : ""}.`,
          ...(source ? { relatedUrl: source, fixHref: adminRouteFor(source) } : {}),
        });
      }
    } catch (error) {
      const source = [...sources][0];
      issues.push({
        code: "broken_external_link", severity: "warning", url: externalUrl,
        title: "External link could not be reached",
        detail: `${error instanceof Error ? error.message : "The request failed."}${source ? ` Linked from ${source}.` : ""}`,
        ...(source ? { relatedUrl: source, fixHref: adminRouteFor(source) } : {}),
      });
    }
  }
  if (externalChecked < externalLinks.size) {
    crawlErrors.push(`Checked ${externalChecked} of ${externalLinks.size} external links due to the crawl safety limit.`);
  }

  const responseTimes = fetched.map((page) => page.responseMs).filter((value): value is number => typeof value === "number");
  const webVitals = await loadCoreWebVitals(start);
  const resultIssues = issues.sort((a, b) => severityRank(a.severity) - severityRank(b.severity));
  return {
    status: crawlErrors.length || truncated ? "partial" : "complete",
    crawledAt: (input.now || new Date()).toISOString(), startUrl: start.href,
    pagesCrawled: fetched.length, pagesDiscovered: queued.size, truncated,
    errors: resultIssues.filter((issue) => issue.severity === "error").length,
    warnings: resultIssues.filter((issue) => issue.severity === "warning").length,
    notices: resultIssues.filter((issue) => issue.severity === "notice").length,
    issues: resultIssues, crawlErrors,
    performance: {
      averageResponseMs: responseTimes.length ? Math.round(responseTimes.reduce((sum, value) => sum + value, 0) / responseTimes.length) : null,
      slowestResponseMs: responseTimes.length ? Math.max(...responseTimes) : null,
      ...webVitals,
    },
  };
}

function unavailablePerformance(): TechnicalCrawl["performance"] {
  return {
    averageResponseMs: null,
    slowestResponseMs: null,
    coreWebVitals: "unavailable",
    note: "The crawl did not collect performance data.",
  };
}

async function loadCoreWebVitals(start: URL): Promise<Pick<TechnicalCrawl["performance"], "coreWebVitals" | "lcpMs" | "cls" | "inpMs" | "note">> {
  const apiKey = process.env.PAGESPEED_INSIGHTS_API_KEY;
  if (!apiKey) {
    return {
      coreWebVitals: "unavailable",
      note: "Server response timings are measured. LCP, CLS and INP require PageSpeed Insights; configure PAGESPEED_INSIGHTS_API_KEY to measure them.",
    };
  }
  const endpoint = new URL("https://www.googleapis.com/pagespeedonline/v5/runPagespeed");
  endpoint.searchParams.set("url", start.href);
  endpoint.searchParams.set("strategy", "mobile");
  endpoint.searchParams.set("category", "performance");
  endpoint.searchParams.set("key", apiKey);
  try {
    const response = await fetch(endpoint, { signal: AbortSignal.timeout(30_000) });
    if (!response.ok) throw new Error(`PageSpeed Insights returned HTTP ${response.status}`);
    const data = await response.json() as {
      loadingExperience?: { metrics?: Record<string, { percentile?: number }> };
      lighthouseResult?: { audits?: Record<string, { numericValue?: number }> };
    };
    const field = data.loadingExperience?.metrics || {};
    const audits = data.lighthouseResult?.audits || {};
    const lcpMs = field.LARGEST_CONTENTFUL_PAINT_MS?.percentile ?? audits["largest-contentful-paint"]?.numericValue;
    const cls = field.CUMULATIVE_LAYOUT_SHIFT_SCORE?.percentile != null
      ? field.CUMULATIVE_LAYOUT_SHIFT_SCORE.percentile / 100
      : audits["cumulative-layout-shift"]?.numericValue;
    const inpMs = field.INTERACTION_TO_NEXT_PAINT?.percentile ?? audits["interaction-to-next-paint"]?.numericValue;
    if (lcpMs == null && cls == null && inpMs == null) throw new Error("PageSpeed Insights returned no Core Web Vitals data");
    return {
      coreWebVitals: "measured",
      ...(lcpMs != null ? { lcpMs: Math.round(lcpMs) } : {}),
      ...(cls != null ? { cls: Math.round(cls * 1000) / 1000 } : {}),
      ...(inpMs != null ? { inpMs: Math.round(inpMs) } : {}),
      note: "Core Web Vitals use PageSpeed Insights mobile field data where available, with Lighthouse lab fallbacks.",
    };
  } catch (error) {
    return {
      coreWebVitals: "unavailable",
      note: `PageSpeed Insights measurement was unavailable: ${error instanceof Error ? error.message : "unknown error"}`,
    };
  }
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

function bodySignature(body: string): string {
  return body.toLowerCase()
    .replace(/<[^>]*>/g, " ")
    .replace(/\b(?:copyright|\d{4})\b/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .split(" ")
    .slice(0, 500)
    .join(" ");
}

function bodySimilarity(a: string, b: string): number {
  if (a.length < 100 || b.length < 100) return 0;
  const aWords = new Set(a.split(" "));
  const bWords = new Set(b.split(" "));
  let intersection = 0;
  for (const word of aWords) if (bWords.has(word)) intersection++;
  return intersection / (aWords.size + bWords.size - intersection || 1);
}

function semanticSchemaErrors(value: unknown): string[] {
  if (!value || typeof value !== "object" || Array.isArray(value)) return ["A JSON-LD node must be an object."];
  const node = value as Record<string, unknown>;
  const rawType = Array.isArray(node["@type"]) ? node["@type"][0] : node["@type"];
  const type = String(rawType || "");
  const errors: string[] = [];
  const require = (field: string) => {
    if (node[field] == null || node[field] === "") errors.push(`${type || "Schema"} is missing required property "${field}".`);
  };
  if (/(?:LocalBusiness|Organization|Corporation|HomeAndConstructionBusiness|HVACBusiness|Plumber)$/.test(type)) {
    require("name");
    if (type !== "Organization" && !node.address) errors.push(`${type} is missing address information.`);
  }
  if (type === "Product") {
    require("name");
    if (!node.offers) errors.push("Product is missing an offers object.");
  }
  if (type === "Article" || type === "BlogPosting" || type === "NewsArticle") {
    for (const field of ["headline", "datePublished", "author"]) require(field);
  }
  if (type === "FAQPage" && !Array.isArray(node.mainEntity)) errors.push("FAQPage requires a mainEntity array.");
  if (type === "BreadcrumbList" && (!Array.isArray(node.itemListElement) || !node.itemListElement.length)) errors.push("BreadcrumbList requires itemListElement items.");
  if (type === "Review") {
    require("itemReviewed");
    require("reviewRating");
  }
  if (node.url != null && typeof node.url !== "string") errors.push(`${type} property "url" must be a string.`);
  if (node.image != null && !["string", "object"].includes(typeof node.image) && !Array.isArray(node.image)) errors.push(`${type} property "image" must be a URL or image object.`);
  return errors;
}

async function discoverSitemapUrls(
  sitemapUrl: URL,
  start: URL,
  fetchPage: PageRequest,
  robots: ReturnType<typeof robotsParser>,
  queue: string[],
  queued: Set<string>,
  issues: TechnicalCrawlIssue[],
  visited: Set<string>,
  depth: number,
): Promise<void> {
  if (depth > 2 || visited.has(sitemapUrl.href) || visited.size >= 10) return;
  visited.add(sitemapUrl.href);
  try {
    const response = await fetchPage(sitemapUrl, MAX_BYTES);
    if (response.status === 404 || response.status === 410) {
      if (depth === 0) issues.push({ code: "missing_sitemap", severity: "warning", url: sitemapUrl.href, title: "Missing sitemap", detail: "No sitemap.xml was found.", fixHref: "/website/settings" });
      else issues.push({ code: "sitemap_index_error", severity: "warning", url: sitemapUrl.href, title: "Missing sitemap child", detail: "A sitemap referenced by the sitemap index was not found." });
      return;
    }
    if (response.status !== 200) throw new Error(`HTTP ${response.status}`);
    let xml: string;
    try {
      xml = sitemapUrl.pathname.endsWith(".gz")
        ? gunzipSync(response.bodyBuffer || Buffer.from(response.body, "latin1")).toString("utf8")
        : response.body;
    } catch {
      issues.push({ code: "compressed_sitemap_error", severity: "warning", url: sitemapUrl.href, title: "Invalid compressed sitemap", detail: "The gzip sitemap could not be decompressed." });
      return;
    }
    const locations = [...xml.matchAll(/<loc>\s*([^<]+)\s*<\/loc>/gi)].map((match) => match[1].trim());
    if (!locations.length) {
      issues.push({ code: "invalid_sitemap", severity: "warning", url: sitemapUrl.href, title: "Empty sitemap", detail: "The sitemap contains no loc entries." });
      return;
    }
    const isIndex = /<sitemapindex[\s>]/i.test(xml);
    for (const value of locations) {
      try {
        const target = publicWebsiteUrl(value);
        if (!sameSite(start, target)) {
          issues.push({ code: "invalid_sitemap", severity: "warning", url: sitemapUrl.href, title: "Cross-domain sitemap URL", detail: `${value} is outside the primary website domain.`, relatedUrl: value });
          continue;
        }
        if (target.search) {
          issues.push({ code: "parameter_url", severity: "notice", url: target.href, title: "Parameter URL in sitemap", detail: `The sitemap contains a URL with query parameters: ${target.search}` });
        }
        if (isIndex) {
          if (/\.xml(?:\.gz)?$/i.test(target.pathname)) await discoverSitemapUrls(target, start, fetchPage, robots, queue, queued, issues, visited, depth + 1);
          else issues.push({ code: "sitemap_index_error", severity: "warning", url: sitemapUrl.href, title: "Invalid sitemap index child", detail: `${value} is not an XML sitemap URL.`, relatedUrl: value });
          continue;
        }
        if (robots.isAllowed(target.href, USER_AGENT) === false) {
          issues.push({ code: "sitemap_url_blocked", severity: "warning", url: target.href, title: "Sitemap URL blocked by robots.txt", detail: `The URL is listed in ${sitemapUrl.href} but disallowed by robots.txt.` });
        }
        const normalized = normalizeUrl(target);
        if (!queued.has(normalized)) {
          queue.push(normalized);
          queued.add(normalized);
        }
      } catch {
        issues.push({ code: "invalid_sitemap", severity: "warning", url: sitemapUrl.href, title: "Invalid sitemap URL", detail: `Invalid or unsafe URL: ${value}`, relatedUrl: value });
      }
    }
  } catch (error) {
    issues.push({
      code: sitemapUrl.pathname.endsWith(".gz") ? "compressed_sitemap_error" : depth ? "sitemap_index_error" : "invalid_sitemap",
      severity: "warning",
      url: sitemapUrl.href,
      title: "Sitemap could not be checked",
      detail: error instanceof Error ? error.message : "The sitemap request failed.",
    });
  }
}
