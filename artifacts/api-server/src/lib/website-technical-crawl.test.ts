import test from "node:test";
import assert from "node:assert/strict";
import { crawlTechnicalWebsite } from "./website-technical-crawl";
import type { TechnicalIssueCode } from "./website-technical-crawl";
import type { PageRequest } from "./company-enrichment-crawl";

test("technical crawl reports HTTP, metadata, headings, Open Graph, links and orphan pages", async () => {
  const responses = new Map<string, Awaited<ReturnType<PageRequest>>>([
    ["https://example.co.uk/robots.txt", { status: 200, body: "User-agent: *\nAllow: /", location: undefined, contentType: "text/plain" }],
    ["https://example.co.uk/", {
      status: 200,
      body: `<html><head><title>Example</title><meta name="description" content="Short"><link rel="canonical" href="/"></head>
        <body><h1>Example</h1><h1>Duplicate heading</h1><a href="/broken">Broken</a><a href="/old">Old</a><img src="/a.png"></body></html>`,
      location: undefined, contentType: "text/html; charset=utf-8",
    }],
    ["https://example.co.uk/broken", { status: 404, body: "Not found", location: undefined, contentType: "text/html" }],
    ["https://example.co.uk/old", { status: 301, body: "", location: "/new", contentType: "text/html" }],
    ["https://example.co.uk/new", {
      status: 200,
      body: `<html><head><title>Example</title><meta name="description" content="Short">
        <meta property="og:title" content="New"><meta property="og:description" content="New page">
        <meta property="og:image" content="/image.jpg"></head><body><h1>New</h1></body></html>`,
      location: undefined, contentType: "text/html",
    }],
    ["https://example.co.uk/orphan", {
      status: 200,
      body: "<html><head><title>Orphan</title></head><body><h1></h1></body></html>",
      location: undefined, contentType: "text/html",
    }],
  ]);
  const fetchPage: PageRequest = async (url) => {
    const response = responses.get(url.href);
    assert.ok(response, `Unexpected URL: ${url.href}`);
    return response;
  };

  const result = await crawlTechnicalWebsite({
    domain: "example.co.uk",
    knownPaths: ["/", "/orphan"],
    adminRoutes: {
      "https://example.co.uk/": "/website/pages/home-1",
      "https://example.co.uk/orphan": "/website/pages/orphan-1",
    },
    now: new Date("2026-12-17T00:00:00Z"),
    fetchPage,
  });

  assert.equal(result.status, "complete");
  assert.equal(result.pagesCrawled, 5);
  assert.ok(result.errors > 0);
  const codes = new Set(result.issues.map((issue) => issue.code));
  for (const code of [
    "broken_internal_link", "redirect", "short_meta_description", "multiple_h1",
    "missing_open_graph", "missing_canonical", "image_missing_alt", "duplicate_title", "orphan_page", "missing_h1",
  ] as TechnicalIssueCode[]) assert.ok(codes.has(code), `Missing issue ${code}`);
  assert.equal(result.issues.find((issue) => issue.code === "broken_internal_link")?.fixHref, "/website/pages/home-1");
  assert.equal(result.issues.find((issue) => issue.code === "orphan_page")?.fixHref, "/website/pages/orphan-1");
  assert.equal(result.issues.find((issue) => issue.code === "missing_h1")?.fixHref, "/website/pages/orphan-1");
});

test("technical crawl records unavailable status when robots policy blocks the audit", async () => {
  const fetchPage: PageRequest = async () => ({
    status: 200, body: "User-agent: *\nCrawl-delay: 10", location: undefined, contentType: "text/plain",
  });
  const result = await crawlTechnicalWebsite({ domain: "example.co.uk", knownPaths: [], fetchPage });
  assert.equal(result.status, "unavailable");
  assert.equal(result.pagesCrawled, 0);
  assert.match(result.crawlErrors.join(" "), /crawl delay/i);
});
