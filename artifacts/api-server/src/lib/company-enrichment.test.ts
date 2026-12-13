import assert from "node:assert/strict";
import test from "node:test";
import { crawlCompanyWebsite, isPublicIpv4, publicWebsiteUrl, type PageResponse } from "./company-enrichment-crawl";
import { searchCompanyWebsites } from "./company-enrichment";

test("crawler rejects local, reserved and IPv6 destinations", async () => {
  for (const address of ["127.0.0.1", "10.0.0.1", "169.254.169.254", "100.64.0.1", "192.0.2.1"]) {
    assert.equal(isPublicIpv4(address), false);
  }
  assert.equal(isPublicIpv4("8.8.8.8"), true);
  for (const url of ["http://localhost/", "https://[::1]/", "http://example.com:8080/", "http://user@example.com/"]) {
    assert.throws(() => publicWebsiteUrl(url));
  }
  const result = await crawlCompanyWebsite("http://127.0.0.1/");
  assert.match(result.scrape_error || "", /non-public/);
});

test("crawler respects robots rules and blocks cross-domain redirects", async () => {
  const requests: string[] = [];
  const blocked = await crawlCompanyWebsite("https://example.com/", async url => {
    requests.push(url.href);
    return { status: 200, body: "User-agent: *\nDisallow: /", location: undefined, contentType: "text/plain" };
  });
  assert.match(blocked.scrape_error || "", /disallows/);
  assert.deepEqual(requests, ["https://example.com/robots.txt"]);

  const delayed = await crawlCompanyWebsite("https://example.com/", async () => ({
    status: 200, body: "User-agent: *\nCrawl-delay: 10", location: undefined, contentType: "text/plain",
  }));
  assert.match(delayed.scrape_error || "", /crawl delay/);

  const redirected = await crawlCompanyWebsite("https://example.com/", async url => url.pathname === "/robots.txt"
    ? { status: 404, body: "", location: undefined, contentType: "text/plain" }
    : { status: 302, body: "", location: "http://169.254.169.254/", contentType: "text/html" });
  assert.match(redirected.scrape_error || "", /non-public|different domain/);
});

test("crawler records contact values with their source pages", async () => {
  const responses: Record<string, PageResponse> = {
    "/robots.txt": { status: 404, body: "", location: undefined, contentType: "text/plain" },
    "/": {
      status: 200, body: '<a href="mailto:hello@example.com">Email</a><a href="/contact">Contact us</a>',
      location: undefined, contentType: "text/html; charset=utf-8",
    },
    "/contact": {
      status: 200, body: '<a href="tel:01234567890">Call</a>',
      location: undefined, contentType: "text/html",
    },
  };
  const result = await crawlCompanyWebsite("https://example.com/", async url => responses[url.pathname]);
  assert.equal(result.scrape_error, null);
  assert.deepEqual(result.pages, ["https://example.com/", "https://example.com/contact"]);
  assert.deepEqual(result.contacts, [
    { type: "email", value: "hello@example.com", source_url: "https://example.com/" },
    { type: "phone", value: "01234567890", source_url: "https://example.com/contact" },
  ]);
});

test("Brave search keeps distinct website suggestions and surfaces API errors", async t => {
  t.mock.method(globalThis, "fetch", async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const url = new URL(String(input));
    assert.equal(url.hostname, "api.search.brave.com");
    assert.equal(url.searchParams.get("country"), "GB");
    assert.equal(new Headers(init?.headers).get("X-Subscription-Token"), "test-key");
    return Response.json({
      type: "search", query: { original: "example" }, web: { results: [
        { url: "https://www.facebook.com/example", title: "directory" },
        { url: "https://example.com/contact", title: "Example", description: "Plumbers" },
        { url: "https://www.example.com/", title: "Duplicate" },
      ] },
    });
  });
  assert.deepEqual(await searchCompanyWebsites("Example Ltd", "London", "test-key"), [
    { url: "https://example.com/", sourceUrl: "https://example.com/contact", title: "Example", description: "Plumbers" },
  ]);
  t.mock.reset();
  t.mock.method(globalThis, "fetch", async () => Response.json({ error: "quota" }, { status: 429 }));
  await assert.rejects(() => searchCompanyWebsites("Example Ltd", null, "test-key"), /HTTP 429/);
});

test("a valid Brave response with no web results is an empty result", async t => {
  t.mock.method(globalThis, "fetch", async () => Response.json({ type: "search", query: { original: "example" } }));
  assert.deepEqual(await searchCompanyWebsites("Example Ltd", null, "test-key"), []);
});
