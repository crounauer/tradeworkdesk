import React from "react";
import assert from "node:assert/strict";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import SiteFooter from "./SiteFooter";
import type { SitePage } from "../../lib/api";

const contactPage: SitePage = {
  id: "contact-page",
  slug: "contact",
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

function renderFooter(pages: SitePage[], href: string, layout = "four-column") {
  return renderToStaticMarkup(
    <SiteFooter
      siteName="Heating Co"
      company={null}
      socialLinks={null}
      theme={{ footer_layout: layout }}
      pages={pages}
      footerContent={{ navItems: [{ label: "Contact", href }] }}
    />,
  );
}

test("legacy footer contact links follow the contact page across layouts", () => {
  for (const layout of ["four-column", "centered-stack", "compact-inline", "minimal-columns"]) {
    assert.match(renderFooter([contactPage], "/contact-us", layout), /href="\/contact"[^>]*>Contact<\/a>/);
  }
});

test("existing contact-us pages and explicit destinations are preserved", () => {
  const contactUsPage = { ...contactPage, slug: "contact-us" };
  assert.match(renderFooter([contactUsPage], "/contact-us"), /href="\/contact-us"[^>]*>Contact<\/a>/);
  assert.match(renderFooter([], "/contact-us"), /href="\/contact-us"[^>]*>Contact<\/a>/);
  assert.match(renderFooter([contactPage], "https://example.com/contact-us"), /href="https:\/\/example.com\/contact-us"[^>]*>Contact<\/a>/);
});

test("footer omits services links when there is no services page", () => {
  for (const templateSlug of ["", "local-plumbing-pro"]) {
    const html = renderToStaticMarkup(
      <SiteFooter siteName="Heating Co" company={null} socialLinks={null} theme={{}} templateSlug={templateSlug} />,
    );
    assert.doesNotMatch(html, /href="\/services"/);
  }
  assert.doesNotMatch(renderFooter([contactPage], "/services"), /href="\/services"/);
});

test("footer preserves configured services links when the page exists outside navigation", () => {
  const servicePage = { ...contactPage, id: "services", slug: "services", page_type: "standard", show_in_nav: false };
  const html = renderToStaticMarkup(
    <SiteFooter
      siteName="Heating Co"
      company={null}
      socialLinks={null}
      theme={{}}
      pages={[contactPage]}
      allPages={[contactPage, servicePage]}
      footerContent={{ navItems: [{ label: "Services", href: "/services" }] }}
    />,
  );
  assert.match(html, /href="\/services"[^>]*>Services<\/a>/);
});

test("footer resolves contact pages hidden from navigation", () => {
  const html = renderToStaticMarkup(
    <SiteFooter siteName="Heating Co" company={null} socialLinks={null} theme={{}} pages={[]}
      allPages={[{ ...contactPage, show_in_nav: false }]}
      footerContent={{ navItems: [{ label: "Contact", href: "/contact-us" }] }} />,
  );
  assert.match(html, /href="\/contact"[^>]*>Contact<\/a>/);
});

test("cleared footer links do not link to the current page", () => {
  for (const layout of ["four-column", "centered-stack", "compact-inline", "minimal-columns"]) {
    const html = renderFooter([contactPage], "", layout);
    assert.match(html, /<a(?![^>]*href=)[^>]*>Contact<\/a>/);
  }
});
