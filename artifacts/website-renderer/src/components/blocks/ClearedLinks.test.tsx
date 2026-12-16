import React from "react";
import assert from "node:assert/strict";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import CtaBlock from "./CtaBlock";
import StickyMobileCtaBlock from "./StickyMobileCtaBlock";

test("cleared CTA links do not fall back to another destination", () => {
  const html = renderToStaticMarkup(<CtaBlock content={{
    cta_text: "Contact", cta_url: "", primaryCtaHref: "/old",
    secondaryCtaLabel: "Call", secondary_cta_url: "", phone: "123",
  }} />);
  assert.doesNotMatch(html, /<a\b/);
  assert.match(renderToStaticMarkup(<CtaBlock content={{ cta_text: "Contact", cta_url: "/contact" }} />), /href="\/contact"/);
  assert.match(renderToStaticMarkup(<CtaBlock content={{ cta_text: "Contact" }} />), /href="#contact"/);
});

test("sticky CTA renders only destinations that have not been cleared", () => {
  for (const layout of ["dual-pill", "split-label", "stacked-copy"]) {
    const html = renderToStaticMarkup(<StickyMobileCtaBlock content={{
      layout, primary_href: "", secondary_href: "/contact",
    }} />);
    assert.match(html, /href="\/contact"/);
    assert.doesNotMatch(html, /href="tel:|href="\/book"/);
  }
  assert.equal(renderToStaticMarkup(<StickyMobileCtaBlock content={{ primary_href: "", secondary_href: "" }} />), "");
});
