import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { once } from "node:events";
import { after, before, test } from "node:test";

const templates = [
  "modern-trade", "classic-trade", "professional-trade", "eco-renewables-trade",
  "bold-industrial-trade", "local-plumbing-pro", "clean-minimal-trade", "default",
];
const page = {
  id: "page-1", slug: "home", page_type: "home", title: "Home", status: "published",
  meta_title: null, meta_description: null, og_image_url: null, canonical_url: null,
  no_index: false, schema_markup: null, show_in_nav: true, nav_label: null,
  nav_order: 0, published_at: null,
};
const blocks = [
  { id: "hero", block_type: "hero", content: { title: "Test business" }, sort_order: 0 },
  { id: "contact", block_type: "contact_form", content: { website_id: "site-1" }, sort_order: 1 },
  { id: "booking", block_type: "online_booking", content: { tenant_id: "tenant-1" }, sort_order: 2 },
];

function site(template) {
  return {
    website: {
      id: "site-1", tenant_id: "tenant-1", site_name: "Test business", tagline: null,
      logo_url: null, favicon_url: null, theme: {}, template_slug: template,
      default_meta_title: null, default_meta_description: null,
      google_analytics_id: "G-TEST123", social_links: null, status: "published",
    },
    pages: [page, { ...page, id: "page-2", slug: "service", page_type: "service", title: "Service" }],
    blog_posts: [], testimonials: [], gallery: [], company: null,
  };
}

let api;
let renderer;
let baseUrl;
let output = "";

before(async () => {
  api = createServer((req, res) => {
    const url = new URL(req.url, "http://localhost");
    let data;
    if (url.pathname.startsWith("/api/public/website/by-domain/")) {
      const domain = decodeURIComponent(url.pathname.split("/").pop());
      data = site(domain.split(".")[0]);
    } else if (url.pathname.startsWith("/api/public/website/preview-data/")) {
      if (url.pathname !== "/api/public/website/preview-data/site-1" || req.headers["x-preview-token"] !== "valid-preview-token") {
        res.writeHead(401).end();
        return;
      }
      data = site("modern-trade");
    } else if (url.pathname.startsWith("/api/public/website/preview-blocks/")) {
      if (req.headers["x-preview-token"] !== "valid-preview-token") {
        res.writeHead(401).end();
        return;
      }
      data = blocks;
    } else if (url.pathname.startsWith("/api/public/website/pages/")) {
      data = { ...page, blocks };
    } else {
      res.writeHead(404).end();
      return;
    }
    res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(data));
  });
  api.listen(0, "127.0.0.1");
  await once(api, "listening");

  const reservation = createServer();
  reservation.listen(0, "127.0.0.1");
  await once(reservation, "listening");
  const port = reservation.address().port;
  await new Promise((resolve) => reservation.close(resolve));
  baseUrl = `http://127.0.0.1:${port}`;
  renderer = spawn(process.execPath, ["node_modules/next/dist/bin/next", "start", "-H", "127.0.0.1", "-p", String(port)], {
    cwd: process.cwd(),
    env: { ...process.env, API_BASE_URL: `http://127.0.0.1:${api.address().port}` },
    stdio: ["ignore", "pipe", "pipe"],
  });
  renderer.stdout.on("data", (chunk) => { output += chunk; });
  renderer.stderr.on("data", (chunk) => { output += chunk; });

  for (let attempt = 0; attempt < 100; attempt++) {
    if (renderer.exitCode !== null) throw new Error(`Renderer exited: ${output}`);
    try {
      if ((await fetch(`${baseUrl}/api/health`)).ok) return;
    } catch {
      // The server may still be starting.
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`Renderer did not become ready: ${output}`);
});

after(async () => {
  if (renderer && renderer.exitCode === null) {
    renderer.kill();
    await once(renderer, "exit");
  }
  if (api?.listening) await new Promise((resolve) => api.close(resolve));
});

function nonceFrom(policy) {
  const match = policy?.match(/'nonce-([^']+)'/);
  assert.ok(match, "CSP must contain a nonce");
  return match[1];
}

test("tenant HTML responses use a fresh report-only policy across template variants", async () => {
  let previousNonce;
  for (const template of templates) {
    const response = await fetch(baseUrl, {
      headers: { host: `${template}.example.test`, "x-csp-nonce": "attacker", "content-security-policy": "script-src 'unsafe-inline'" },
    });
    assert.equal(response.status, 200, template);
    assert.match(response.headers.get("content-type"), /text\/html/);
    assert.equal(response.headers.get("content-security-policy"), null);
    const policy = response.headers.get("content-security-policy-report-only");
    const nonce = nonceFrom(policy);
    assert.notEqual(nonce, previousNonce);
    assert.notEqual(nonce, "attacker");
    assert.match(policy, /object-src 'none'/);
    assert.match(policy, /frame-ancestors 'self'/);
    assert.doesNotMatch(policy, /unsafe-eval|script-src[^;]*unsafe-inline/);
    assert.equal(response.headers.get("x-frame-options"), "SAMEORIGIN");
    assert.equal(response.headers.get("x-content-type-options"), "nosniff");
    assert.equal(response.headers.get("referrer-policy"), "strict-origin-when-cross-origin");
    assert.equal(response.headers.get("strict-transport-security"), "max-age=31536000; includeSubDomains");
    assert.equal(response.headers.get("cross-origin-opener-policy"), "same-origin");
    const html = await response.text();
    assert.match(html, /Test business/);
    assert.ok(html.includes(`nonce="${nonce}"`), "Next.js scripts must receive the policy nonce");
    previousNonce = nonce;
  }
});

test("preview remains embeddable and receives the same report-only protections", async () => {
  const response = await fetch(`${baseUrl}/preview/site-1?token=valid-preview-token`, { headers: { host: "preview.example.test" } });
  assert.equal(response.status, 200);
  const policy = response.headers.get("content-security-policy-report-only");
  nonceFrom(policy);
  assert.doesNotMatch(policy, /frame-ancestors/);
  assert.equal(response.headers.get("x-frame-options"), null);
  assert.equal(response.headers.get("referrer-policy"), "no-referrer");
  assert.match(await response.text(), /Test business/);
});

test("preview does not reveal draft content without a valid site-bound token", async () => {
  for (const path of ["/preview/site-1", "/preview/site-1?token=invalid", "/preview/site-2?token=valid-preview-token"]) {
    const response = await fetch(`${baseUrl}${path}`, { headers: { host: "preview.example.test" } });
    assert.equal(response.status, 404, path);
    assert.doesNotMatch(await response.text(), /Test business/);
  }
});

test("tenant inner and blog pages receive the policy", async () => {
  for (const path of ["/service", "/blog"]) {
    const response = await fetch(`${baseUrl}${path}`, { headers: { host: "modern-trade.example.test" } });
    assert.equal(response.status, 200, path);
    nonceFrom(response.headers.get("content-security-policy-report-only"));
    assert.match(response.headers.get("content-type"), /text\/html/);
  }
});
