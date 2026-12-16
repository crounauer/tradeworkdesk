import React from "react";
import assert from "node:assert/strict";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import SchemaMarkup from "./SchemaMarkup";
import type { SiteData } from "../lib/api";

function siteData(): SiteData {
  return {
    website: {
      id: "site-1",
      tenant_id: "tenant-1",
      site_name: "Heating Co",
      tagline: null,
      logo_url: null,
      favicon_url: null,
      llms_txt: null,
      theme: {},
      template_id: null,
      template_slug: null,
      default_meta_title: null,
      default_meta_description: null,
      google_analytics_id: null,
      social_links: {
        facebook: "facebook.com/heatingco",
        instagram: "https://instagram.com/heatingco",
        invalid: "javascript:alert(1)",
      },
      status: "published",
    },
    company: {
      name: "Heating Co",
      trading_name: null,
      phone: "0123456789",
      email: "hello@example.com",
      website: null,
      address_line1: "1 High Street",
      address_line2: "Unit 2",
      city: "York",
      county: "North Yorkshire",
      postcode: "YO1 1AA",
      service_area: "York and surrounding villages",
      coverage_radius_miles: null,
      gas_safe_number: null,
      oftec_number: null,
      logo_url: null,
    },
    pages: [],
    blog_posts: [],
    testimonials: [],
    gallery: [],
  };
}

test("business markup includes tenant-provided service area, full address and valid social links", () => {
  const html = renderToStaticMarkup(<SchemaMarkup site={siteData()} domain="example.com" pageType="home" />);
  const scripts = [...html.matchAll(/<script type="application\/ld\+json">(.*?)<\/script>/g)];
  const business = JSON.parse(scripts[0][1]);
  assert.equal(business["@type"], "LocalBusiness");
  assert.equal(business["@id"], "https://example.com/#business");
  assert.equal(business.areaServed, "York and surrounding villages");
  assert.equal(business.address.streetAddress, "1 High Street, Unit 2");
  assert.deepEqual(business.sameAs, ["https://facebook.com/heatingco", "https://instagram.com/heatingco"]);
  const organization = JSON.parse(scripts[1][1]);
  assert.equal(organization["@type"], "Organization");
  assert.equal(organization["@id"], business["@id"]);
  assert.equal(organization.name, business.name);
  assert.equal(organization.url, business.url);
  assert.deepEqual(organization.address, business.address);
  assert.deepEqual(organization.sameAs, business.sameAs);
  assert.equal(JSON.parse(scripts[2][1]).publisher["@id"], organization["@id"]);
});

test("organization uses the website logo or falls back to the company logo", () => {
  const site = siteData();
  assert.ok(site.company);
  site.company.logo_url = "https://example.com/company-logo.png";
  const markup = () => {
    const html = renderToStaticMarkup(<SchemaMarkup site={site} domain="example.com" pageType="home" />);
    return [...html.matchAll(/<script type="application\/ld\+json">(.*?)<\/script>/g)]
      .map((match) => JSON.parse(match[1]));
  };
  assert.equal(markup()[1].logo, site.company.logo_url);
  site.website.logo_url = "https://example.com/website-logo.png";
  assert.equal(markup()[1].logo, site.website.logo_url);
});

test("markup omits missing optional details and safely serializes tenant text", () => {
  const site = siteData();
  site.company = null;
  site.website.site_name = "</script><script>alert(1)</script>";
  site.website.social_links = null;
  const html = renderToStaticMarkup(<SchemaMarkup site={site} domain="example.com" />);
  assert.equal((html.match(/<script/g) || []).length, 1);
  const content = html.match(/<script type="application\/ld\+json">(.*?)<\/script>/)?.[1];
  assert.ok(content);
  const business = JSON.parse(content);
  assert.equal(business.name, site.website.site_name);
  assert.equal(business.address, undefined);
  assert.equal(business.areaServed, undefined);
  assert.equal(business.sameAs, undefined);
});
