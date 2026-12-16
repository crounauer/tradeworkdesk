import React from "react";
import assert from "node:assert/strict";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import ServicesBlock from "./ServicesBlock";
import type { SitePage } from "../../lib/api";

const page = (slug: string, page_type = "standard"): SitePage => ({
  id: slug, slug, page_type, title: slug, status: "published",
  meta_title: null, meta_description: null, og_image_url: null, canonical_url: null,
  no_index: false, schema_markup: null, show_in_nav: true, nav_label: null,
  nav_order: 1, published_at: null,
});

function renderServices(pages: SitePage[] | undefined, href: string, layout = "card-grid") {
  return renderToStaticMarkup(
    <ServicesBlock pages={pages} content={{ layout, services: [{ title: "Repairs", href }] }} />,
  );
}

test("service links are omitted when the site has no services page", () => {
  for (const layout of ["card-grid", "split-list", "icon-panels", "compact-rows"]) {
    const html = renderServices([page("contact", "contact")], "/services", layout);
    assert.match(html, /Repairs/);
    assert.doesNotMatch(html, /href="\/services"/);
    assert.doesNotMatch(html, /href="\/contact"/);
  }
});

test("valid and custom service destinations remain unchanged", () => {
  assert.match(renderServices([page("services"), page("contact", "contact")], "/services"), /href="\/services"/);
  assert.match(renderServices([page("contact", "contact")], "/heating"), /href="\/heating"/);
  assert.match(renderServices(undefined, "/services"), /href="\/services"/);
  assert.doesNotMatch(renderServices([], "/services"), /href="\/services"/);
});
