import React from "react";
import assert from "node:assert/strict";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import SiteHeader from "./SiteHeader";
import type { SitePage } from "../../lib/api";

const contactPage: SitePage = {
  id: "contact-page",
  slug: "contact-us",
  page_type: "contact",
  title: "Contact",
  status: "published",
  meta_title: null,
  meta_description: null,
  og_image_url: null,
  canonical_url: null,
  no_index: false,
  schema_markup: null,
  show_in_nav: true,
  nav_label: null,
  nav_order: 1,
  published_at: null,
};

function ctaLinks(props: Partial<React.ComponentProps<typeof SiteHeader>> = {}) {
  const html = renderToStaticMarkup(
    <SiteHeader
      siteName="Heating Co"
      logoUrl={null}
      pages={[contactPage]}
      theme={{}}
      headerContent={{ ctaLabel: "Book a visit", ctaHref: "#contact" }}
      {...props}
    />,
  );
  const links = [...html.matchAll(/<a href="([^"]*)"[^>]*>Book a visit<\/a>/g)].map(match => match[1].replace(/&amp;/g, "&"));
  assert.equal(links.length, 2, "Desktop and mobile should both display the booking CTA");
  return links;
}

test("legacy contact CTAs navigate to the contact page in every shared header template", () => {
  for (const templateSlug of ["local-plumbing-pro", "modern-trade", ""]) {
    for (const key of ["ctaHref", "cta_url", "cta_href"]) {
      assert.deepEqual(ctaLinks({
        templateSlug,
        headerContent: { ctaLabel: "Book a visit", [key]: " #contact " },
      }), ["/contact-us", "/contact-us"]);
    }
  }
});

test("contact navigation keeps preview routing and its token", () => {
  const href = "/preview/site-1?page=contact-us&token=preview-token";
  assert.deepEqual(ctaLinks({ basePath: "/preview/site-1", previewToken: "preview-token" }), [href, href]);
});

test("legacy contact navigation uses the contact route when no contact page is listed", () => {
  assert.deepEqual(ctaLinks({ pages: [] }), ["/contact", "/contact"]);
  const href = "/preview/site-1?page=contact&token=preview-token";
  assert.deepEqual(ctaLinks({ pages: [], basePath: "/preview/site-1", previewToken: "preview-token" }), [href, href]);
});

test("explicit booking, phone, external and other anchor destinations remain unchanged", () => {
  for (const href of ["/booking", "tel:0123456789", "https://example.com/book", "#services"]) {
    assert.deepEqual(ctaLinks({ headerContent: { ctaLabel: "Book a visit", ctaHref: href } }), [href, href]);
  }
});

test("company phone is always shown in the local plumbing header", () => {
  const html = renderToStaticMarkup(
    <SiteHeader
      siteName="Ruddy Plumbing"
      logoUrl={null}
      pages={[contactPage]}
      company={{ phone: "+447805364901", email: null }}
      theme={{}}
      headerContent={{ ctaLabel: "Book a visit", ctaHref: "#contact", phone: "0111 1111111" }}
      templateSlug="local-plumbing-pro"
    />,
  );
  assert.match(html, /href="tel:\+447805364901"/);
  assert.doesNotMatch(html, /0111 1111111/);
});

test("company name replaces generic logo placeholder text", () => {
  const html = renderToStaticMarkup(
    <SiteHeader
      siteName="Ruddy Plumbing"
      logoUrl={null}
      pages={[contactPage]}
      theme={{}}
      headerContent={{ logoText: "Your Business", ctaLabel: "Book a visit", ctaHref: "#contact" }}
      templateSlug="local-plumbing-pro"
    />,
  );
  assert.match(html, /Ruddy Plumbing/);
  assert.doesNotMatch(html, /Your Business/);
});
