// Server component — renders JSON-LD structured data for SEO.
// Google and other crawlers parse JSON-LD from anywhere in the document.
import React from "react";
import type { SiteData } from "@/lib/api";

interface BreadcrumbItem {
  name: string;
  url: string;
}

interface Props {
  site: SiteData;
  domain: string;
  pageType?: "home" | "inner";
  breadcrumb?: BreadcrumbItem[];
}

export default function SchemaMarkup({ site, domain, pageType = "inner", breadcrumb }: Props) {
  const { website, company } = site;
  const siteUrl = `https://${domain}`;
  const displayName = company?.trading_name || company?.name || website.site_name;
  const testimonials = Array.isArray(site.testimonials) ? site.testimonials : [];

  const schemas: object[] = [];

  // ── LocalBusiness ────────────────────────────────────────────────────────
  const localBusiness: Record<string, unknown> = {
    "@context": "https://schema.org",
    "@type": "LocalBusiness",
    "@id": `${siteUrl}/#business`,
    name: displayName,
    url: siteUrl,
  };

  if (company?.phone) localBusiness.telephone = company.phone;
  if (company?.email) localBusiness.email = company.email;
  if (website.tagline) localBusiness.description = website.tagline;
  const logoUrl = website.logo_url || company?.logo_url;
  if (logoUrl) {
    localBusiness.logo = logoUrl;
    localBusiness.image = logoUrl;
  }

  const streetAddress = [company?.address_line1, company?.address_line2]
    .map((line) => line?.trim())
    .filter(Boolean)
    .join(", ");
  if (streetAddress || company?.city || company?.county || company?.postcode) {
    localBusiness.address = {
      "@type": "PostalAddress",
      ...(streetAddress ? { streetAddress } : {}),
      ...(company?.city ? { addressLocality: company.city } : {}),
      ...(company?.county ? { addressRegion: company.county } : {}),
      ...(company?.postcode ? { postalCode: company.postcode } : {}),
      addressCountry: "GB",
    };
  }

  if (company?.service_area?.trim()) localBusiness.areaServed = company.service_area.trim();

  if (website.social_links) {
    const sameAs = [...new Set(Object.values(website.social_links).flatMap((value) => {
      if (typeof value !== "string" || !value.trim() || value.trim().startsWith("#")) return [];
      const raw = value.trim();
      if (/^[a-z][a-z0-9+.-]*:/i.test(raw) && !/^https?:\/\//i.test(raw)) return [];
      try {
        const url = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`);
        return (url.protocol === "https:" || url.protocol === "http:") && url.hostname.includes(".")
          ? [url.href]
          : [];
      } catch {
        return [];
      }
    }))];
    if (sameAs.length > 0) localBusiness.sameAs = sameAs;
  }

  if (testimonials.length > 0) {
    const ratedTestimonials = testimonials.filter((item) => typeof item.rating === "number" && Number.isFinite(item.rating));

    if (ratedTestimonials.length > 0) {
      const ratingSum = ratedTestimonials.reduce((sum, item) => sum + Number(item.rating), 0);
      localBusiness.aggregateRating = {
        "@type": "AggregateRating",
        ratingValue: Number((ratingSum / ratedTestimonials.length).toFixed(1)),
        reviewCount: ratedTestimonials.length,
      };
    }

    const mappedReviews = testimonials
      .filter((item) => Boolean(item.body) && Boolean(item.author_name))
      .slice(0, 10)
      .map((item) => ({
        "@type": "Review",
        author: {
          "@type": "Person",
          name: item.author_name,
        },
        reviewBody: item.body,
        ...(typeof item.rating === "number" && Number.isFinite(item.rating)
          ? {
              reviewRating: {
                "@type": "Rating",
                ratingValue: item.rating,
                bestRating: 5,
                worstRating: 1,
              },
            }
          : {}),
      }));

    if (mappedReviews.length > 0) {
      localBusiness.review = mappedReviews;
    }
  }

  schemas.push(localBusiness);

  // ── WebSite (homepage only) ──────────────────────────────────────────────
  if (pageType === "home") {
    schemas.push({
      "@context": "https://schema.org",
      "@type": "Organization",
      "@id": localBusiness["@id"],
      name: displayName,
      url: siteUrl,
      ...(localBusiness.description ? { description: localBusiness.description } : {}),
      ...(localBusiness.logo ? { logo: localBusiness.logo } : {}),
      ...(localBusiness.telephone ? { telephone: localBusiness.telephone } : {}),
      ...(localBusiness.email ? { email: localBusiness.email } : {}),
      ...(localBusiness.address ? { address: localBusiness.address } : {}),
      ...(localBusiness.sameAs ? { sameAs: localBusiness.sameAs } : {}),
    });
    schemas.push({
      "@context": "https://schema.org",
      "@type": "WebSite",
      "@id": `${siteUrl}/#website`,
      name: displayName,
      url: siteUrl,
      publisher: { "@id": `${siteUrl}/#business` },
    });
  }

  // ── BreadcrumbList (inner pages) ─────────────────────────────────────────
  if (breadcrumb && breadcrumb.length > 0) {
    schemas.push({
      "@context": "https://schema.org",
      "@type": "BreadcrumbList",
      itemListElement: [
        {
          "@type": "ListItem",
          position: 1,
          name: displayName,
          item: siteUrl,
        },
        ...breadcrumb.map((crumb, i) => ({
          "@type": "ListItem",
          position: i + 2,
          name: crumb.name,
          item: crumb.url,
        })),
      ],
    });
  }

  return (
    <>
      {schemas.map((schema, i) => (
        <script
          key={i}
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: JSON.stringify(schema).replace(/</g, "\\u003c") }}
        />
      ))}
    </>
  );
}
