import type { PublishedPageLink } from "./PublishedPageLinkField";

const LINK_KEYS = new Set([
  "href", "cta_url", "ctaHref", "cta_href", "ctaUrl", "primaryCtaHref", "secondaryCtaHref",
  "primaryButtonUrl", "secondaryButtonUrl", "primary_href", "primaryHref", "secondary_href",
  "secondaryHref", "secondary_cta_url", "button_url", "link_url", "linkUrl", "affiliate_url", "booking_url", "contact_url", "source_url",
]);
const HTML_KEYS = new Set(["html", "body", "text"]);

function collectLinks(value: unknown, key = ""): string[] {
  if (typeof value === "string") {
    if (LINK_KEYS.has(key)) return value.trim() ? [value.trim()] : [];
    if (HTML_KEYS.has(key) && /<a\b/i.test(value)) {
      const document = new DOMParser().parseFromString(value, "text/html");
      return [...document.querySelectorAll("a[href]")].map((link) => link.getAttribute("href")?.trim() || "").filter(Boolean);
    }
    return [];
  }
  if (Array.isArray(value)) return value.flatMap((item) => collectLinks(item));
  if (value && typeof value === "object") {
    return Object.entries(value).flatMap(([name, item]) => collectLinks(item, name));
  }
  return [];
}

export function findNewInvalidPageLinks(
  content: unknown,
  original: unknown,
  pages: PublishedPageLink[],
  domains: string[],
  pagesReady: boolean,
  domainsReady: boolean,
): string[] {
  const previous = new Set(collectLinks(original));
  return [...new Set(collectLinks(content))].filter((link) => {
    if (previous.has(link) || link.startsWith("#") || /^(tel:|mailto:)/i.test(link)) return false;
    let url: URL;
    try {
      url = new URL(link, "https://internal.invalid/");
    } catch {
      return true;
    }
    if (!["http:", "https:"].includes(url.protocol)) return true;
    const relative = url.hostname === "internal.invalid";
    if (!relative && !domainsReady) return true;
    const internal = relative || domains.some((domain) =>
      url.hostname.toLowerCase().replace(/^www\./, "") === domain.toLowerCase().replace(/^www\./, ""),
    );
    if (!internal) return false;
    if (!pagesReady) return true;
    const path = url.pathname.replace(/\/+$/, "") || "/";
    return !pages.some((page) => page.href === path);
  });
}
