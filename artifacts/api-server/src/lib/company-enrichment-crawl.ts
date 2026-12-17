import { lookup } from "node:dns/promises";
import { request as httpRequest } from "node:http";
import { request as httpsRequest } from "node:https";
import { isIP } from "node:net";
import * as cheerio from "cheerio";
import ipaddr from "ipaddr.js";
import robotsParser from "robots-parser";

const USER_AGENT = "TradeWorkDeskResearchBot/1.0 (+https://tradeworkdesk.co.uk)";
const MAX_BYTES = 1_000_000;

export type Contact = { type: "email" | "phone"; value: string; source_url: string };
export type CrawlResult = { contacts: Contact[]; pages: string[]; scrape_error: string | null };

export function publicWebsiteUrl(value: string): URL {
  const url = new URL(value);
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password || url.port ||
      !url.hostname || url.hostname.toLowerCase() === "localhost" || url.hostname.toLowerCase().endsWith(".local") ||
      url.hostname.includes(":") || isIP(url.hostname) === 6) {
    throw new Error("Unsupported website address");
  }
  if (isIP(url.hostname) === 4 && !isPublicIpv4(url.hostname)) throw new Error("Website uses a non-public address");
  url.hash = "";
  return url;
}

export function isPublicIpv4(address: string): boolean {
  return ipaddr.isValid(address) && ipaddr.parse(address).kind() === "ipv4" && ipaddr.parse(address).range() === "unicast";
}

async function publicAddress(hostname: string): Promise<string> {
  const addresses = await Promise.race([
    lookup(hostname, { family: 4, all: true }),
    new Promise<never>((_, reject) => {
      const timer = setTimeout(() => reject(new Error("DNS lookup timed out")), 5000);
      timer.unref();
    }),
  ]);
  if (!addresses.length || addresses.some(entry => !isPublicIpv4(entry.address))) {
    throw new Error("Website resolves to a non-public address");
  }
  return addresses[0].address;
}

export type PageResponse = {
  status: number;
  body: string;
  location: string | undefined;
  contentType: string;
  headers?: Record<string, string | string[] | undefined>;
  elapsedMs?: number;
  bodyBuffer?: Buffer;
};
export type PageRequest = (url: URL, maxBytes: number) => Promise<PageResponse>;

export async function requestPage(url: URL, maxBytes: number): Promise<PageResponse> {
  const address = await publicAddress(url.hostname);
  const startedAt = Date.now();
  return new Promise((resolve, reject) => {
    const request = (url.protocol === "https:" ? httpsRequest : httpRequest)(url, {
      family: 4,
      lookup: (_hostname, _options, callback) => callback(null, address, 4),
      headers: { "User-Agent": USER_AGENT, Accept: "text/html,text/plain;q=0.9,*/*;q=0.1" },
      timeout: 8000,
      signal: AbortSignal.timeout(8000),
    }, response => {
      const chunks: Buffer[] = [];
      let size = 0;
      response.on("data", (chunk: Buffer) => {
        size += chunk.length;
        if (size > maxBytes) {
          response.destroy(new Error("Website response is too large"));
          return;
        }
        chunks.push(chunk);
      });
      response.on("error", reject);
      response.on("end", () => {
        const bodyBuffer = Buffer.concat(chunks);
        resolve({
        status: response.statusCode || 0,
        body: bodyBuffer.toString("utf8"),
        location: response.headers.location,
        contentType: response.headers["content-type"] || "",
        headers: response.headers,
        elapsedMs: Date.now() - startedAt,
        bodyBuffer,
      });
      });
    });
    request.on("timeout", () => request.destroy(new Error("Website request timed out")));
    request.on("error", reject);
    request.end();
  });
}

function sameSite(a: URL, b: URL): boolean {
  return a.hostname.toLowerCase().replace(/^www\./, "") === b.hostname.toLowerCase().replace(/^www\./, "");
}

async function allowedByRobots(url: URL, fetchPage: PageRequest): Promise<boolean> {
  const robotsUrl = new URL("/robots.txt", url);
  const response = await fetchPage(robotsUrl, 128_000);
  if (response.status === 404 || response.status === 410) return true;
  if (response.status !== 200) throw new Error(`robots.txt returned HTTP ${response.status}`);
  const robots = robotsParser(robotsUrl.href, response.body);
  const delay = robots.getCrawlDelay(USER_AGENT);
  if (typeof delay === "number" && delay > 0) throw new Error("robots.txt specifies a crawl delay; automatic crawling skipped");
  return robots.isAllowed(url.href, USER_AGENT) === true;
}

async function readHtml(initial: URL, fetchPage: PageRequest): Promise<{ url: URL; html: string }> {
  let url = initial;
  for (let redirects = 0; redirects <= 3; redirects++) {
    if (!await allowedByRobots(url, fetchPage)) throw new Error("robots.txt disallows this page");
    const response = await fetchPage(url, MAX_BYTES);
    if (response.status >= 300 && response.status < 400 && response.location) {
      const target = publicWebsiteUrl(new URL(response.location, url).href);
      if (!sameSite(initial, target)) throw new Error("Website redirects to a different domain");
      url = target;
      continue;
    }
    if (response.status !== 200) throw new Error(`Website returned HTTP ${response.status}`);
    if (!/^text\/html(?:;|$)/i.test(response.contentType)) throw new Error("Website did not return HTML");
    return { url, html: response.body };
  }
  throw new Error("Too many website redirects");
}

function extractContacts(html: string, url: URL): { contacts: Contact[]; contactPage: URL | null } {
  const $ = cheerio.load(html);
  $("script, style, noscript").remove();
  const contacts: Contact[] = [];
  const seen = new Set<string>();
  const add = (type: Contact["type"], value: string) => {
    const cleaned = value.trim();
    const key = `${type}:${cleaned.toLowerCase()}`;
    if (!cleaned || seen.has(key) || contacts.length >= 30) return;
    if (type === "email" && !/^[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}$/i.test(cleaned)) return;
    if (type === "phone" && !/^\+?[\d ()-]+$/.test(cleaned)) return;
    if (type === "phone" && (cleaned.replace(/\D/g, "").length < 10 || cleaned.replace(/\D/g, "").length > 15)) return;
    seen.add(key);
    contacts.push({ type, value: cleaned, source_url: url.href });
  };
  let contactPage: URL | null = null;
  $("a[href]").each((_, element) => {
    const href = $(element).attr("href") || "";
    if (/^mailto:/i.test(href)) add("email", href.slice(7).split("?")[0]);
    else if (/^tel:/i.test(href)) add("phone", href.slice(4).split("?")[0]);
    else if (!contactPage && /contact/i.test(href)) {
      try {
        const candidate = publicWebsiteUrl(new URL(href, url).href);
        if (sameSite(url, candidate) && candidate.href !== url.href) contactPage = candidate;
      } catch {
        // Invalid links are not candidates for crawling.
      }
    }
  });
  const text = $("body").text();
  for (const match of text.matchAll(/\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi)) add("email", match[0]);
  for (const match of text.matchAll(/(?:\+44\s?\(?0?\)?|0)(?:[\d ()-]{9,18})\d/g)) add("phone", match[0]);
  return { contacts, contactPage };
}

export async function crawlCompanyWebsite(website: string, fetchPage: PageRequest = requestPage): Promise<CrawlResult> {
  const pages: string[] = [];
  const contacts: Contact[] = [];
  try {
    const home = await readHtml(publicWebsiteUrl(website), fetchPage);
    pages.push(home.url.href);
    const extracted = extractContacts(home.html, home.url);
    contacts.push(...extracted.contacts);
    if (extracted.contactPage) {
      const contact = await readHtml(extracted.contactPage, fetchPage);
      pages.push(contact.url.href);
      contacts.push(...extractContacts(contact.html, contact.url).contacts);
    }
    return { contacts, pages, scrape_error: null };
  } catch (error) {
    return { contacts, pages, scrape_error: error instanceof Error ? error.message : "Website request failed" };
  }
}
