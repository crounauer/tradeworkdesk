#!/usr/bin/env node
/**
 * Build-time prerender for public marketing pages and location pages.
 *
 * Runs AFTER `vite build`. It writes a route-specific static index.html into
 * dist/public containing SEO <head> tags and crawlable heading content, then
 * boots the normal SPA and replaces the static shell on the client.
 *
 * Content and schema here are kept in sync with src/pages/marketing/location.tsx.
 */
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, "..");
const DIST = resolve(ROOT, "dist", "public");
const SITE_URL = "https://www.tradeworkdesk.co.uk";
const SITE_NAME = "TradeWorkDesk";
const LAST_UPDATED = process.env.VITE_BUILD_DATE || new Date().toISOString().slice(0, 10);
const PUBLISHER = { "@type": "Organization", name: SITE_NAME, url: SITE_URL, logo: `${SITE_URL}/icon-512.png` };

const COUNTRY_LABELS = { england: "England", scotland: "Scotland", ireland: "Republic of Ireland" };
const COUNTRY_SLUGS = Object.keys(COUNTRY_LABELS);
const FEATURED_SLUGS = {
  england: ["london", "manchester", "birmingham", "leeds", "liverpool", "bristol", "sheffield", "newcastle-upon-tyne", "nottingham", "leicester", "coventry", "sunderland"],
  scotland: ["glasgow", "edinburgh", "aberdeen", "dundee", "inverness", "perth", "stirling", "paisley"],
  ireland: ["dublin", "cork", "limerick", "galway", "waterford", "drogheda", "dundalk", "swords"],
};
const TRADES = ["Gas Engineers", "Boiler Service & Repair", "Heat Pump Engineers", "Oil & OFTEC Engineers", "Plumbers", "Landlord Gas Safety"];

const locations = JSON.parse(readFileSync(resolve(ROOT, "src", "data", "locations.json"), "utf8"));
const byCountry = new Map();
const byKey = new Map();
for (const l of locations) {
  if (!byCountry.has(l.countrySlug)) byCountry.set(l.countrySlug, []);
  byCountry.get(l.countrySlug).push(l);
  byKey.set(`${l.countrySlug}/${l.slug}`, l);
}

function esc(s) {
  return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function haversineMiles(a, b) {
  const toRad = (v) => (v * Math.PI) / 180;
  const R = 3958.8;
  const dLat = toRad(b.lat - a.lat), dLon = toRad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.sin(dLon / 2) ** 2 * Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat));
  return 2 * R * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
}

function nearby(loc, count = 12) {
  const list = byCountry.get(loc.countrySlug) ?? [];
  if (loc.lat != null && loc.lng != null) {
    return list
      .filter((l) => l.slug !== loc.slug && l.lat != null && l.lng != null)
      .map((l) => ({ ...l, distanceMiles: Math.round(haversineMiles(loc, l)) }))
      .sort((a, b) => a.distanceMiles - b.distanceMiles)
      .slice(0, count);
  }
  const idx = list.findIndex((l) => l.slug === loc.slug);
  if (idx === -1) return list.slice(0, count);
  const half = Math.floor(count / 2);
  const end = Math.min(list.length, Math.max(0, idx - half) + count + 1);
  const start = Math.max(0, end - count - 1);
  return list.slice(start, end).filter((l) => l.slug !== loc.slug);
}

function featured(countrySlug) {
  return (FEATURED_SLUGS[countrySlug] ?? []).map((s) => byKey.get(`${countrySlug}/${s}`)).filter(Boolean);
}

function readStringBlocks(sourcePath, pattern) {
  const source = readFileSync(resolve(ROOT, sourcePath), "utf8");
  return [...source.matchAll(pattern)].map((match) => match.slice(1));
}

const CORE_PAGES = [
  ["/", "Your website. Your jobs. Your business, together.", "Job Management Software & Websites for UK Trades", "Build a website and run your UK heating or plumbing business. Manage jobs, customers, digital forms, and compliance from one place."],
  ["/features", "Tools for heating engineers and plumbers, in one platform", "Features — Heating and Plumbing Business Tools", "Explore TradeWorkDesk's job management, quotes, invoices, expenses, digital forms, customer portal, website builder and AI assistant access for heating engineers and plumbers."],
  ["/pricing", "Your website and jobs, one price.", "Pricing — Website and job management together", "Job management and a trade website together in one monthly subscription, including two users."],
  ["/about", "Built by tradespeople, for tradespeople", "About TradeWorkDesk — Built for Gas, Oil, Heat Pump & Plumbing Trades", "TradeWorkDesk was created by a working plumber who could not find job management software built for the trade."],
  ["/contact", "Get in touch", "Contact Us — Get in Touch", "Contact the TradeWorkDesk team for support, sales questions, or partnership enquiries."],
  ["/industries", "Choose the workflow for your trade and business", "TradeWorkDesk Workflows for Heating & Plumbing Trades", "Choose the right TradeWorkDesk workflow for gas, oil, heat-pump or plumbing work, sole traders, multi-engineer teams and landlord gas-safety services."],
  ["/alternatives", "Why heating & plumbing engineers choose TradeWorkDesk", "TradeWorkDesk vs Generic Field Service Software — Why Purpose-Built Wins", "See why heating and plumbing engineers choose purpose-built job management software."],
  ["/find", "Find a Heating & Plumbing Engineer", "Find a Local Heating & Plumbing Engineer", "Search our directory of verified heating engineers, boiler service specialists, gas engineers, and plumbers."],
  ["/blog", "Blog", "Blog — Guides & Resources for Heating Engineers", "Practical guides, compliance tips, and business advice for gas, oil, and heat pump engineers."],
  ["/privacy-policy", "Privacy Policy", "Privacy Policy", "Read the TradeWorkDesk privacy policy and learn how we handle your data."],
  ["/terms-of-service", "Terms of Service", "Terms of Service", "Read the terms that apply to using TradeWorkDesk."],
];

const TOOL_PAGES = [
  ["/tools", "Engineering Tools", "Free Engineering Calculators for Heating Engineers", "Free UK heating engineering calculators and checklists for gas, oil and heat pump engineers."],
  ["/tools/hot-water-cost", "Hot Water Heating Cost", "Hot Water Heating Cost Calculator", "Compare the cost of heating a hot water cylinder using oil, gas or electricity."],
  ["/tools/radiator-sizing", "Radiator Sizing Calculator", "Radiator Sizing Calculator", "Calculate room heat loss and corrected radiator output at any system flow temperature."],
  ["/tools/oil-tank-location", "Oil Tank Location Helper", "Oil Tank Location Helper", "Check oil tank siting distances, bund requirements and secondary containment volumes."],
  ["/tools/ventilation-calculator", "Ventilation Air Calculator", "Ventilation Air Calculator", "Calculate combustion air openings for oil-fired appliances."],
  ["/tools/gas-flue-siting", "Gas Flue Siting Checklist", "Gas Flue Siting Checklist", "Check gas flue terminal clearances against current requirements."],
  ["/tools/flue-siting", "Flue Siting Checklist", "Oil Flue Siting Checklist", "Check oil flue terminal clearances from windows, doors, boundaries and other obstacles."],
  ["/tools/condensate-pipe", "Condensate Pipe Sizing", "Condensate Pipe Sizing Calculator", "Size condensate pipework and check routing, falls, trap depth and freeze protection."],
  ["/tools/expansion-vessel", "Expansion Vessel Calculator", "Expansion Vessel Calculator", "Calculate the minimum expansion vessel size for a sealed heating system."],
  ["/tools/pump-head", "Pump Head & Pipe Sizing", "Pump Head & Pipe Sizing Calculator", "Size pipework, check velocities and calculate total pump head."],
];

const COMPARISON_PAGES = [
  ["/compare/tradeworkdesk-vs-spreadsheets", "TradeWorkDesk or spreadsheets for a heating business?", "TradeWorkDesk vs Spreadsheets for Heating Businesses", "A practical comparison of spreadsheets and TradeWorkDesk for customers, jobs, service records, quoting, invoicing and recurring boiler-service work."],
  ["/compare/tradeworkdesk-vs-generic-field-service-software", "How to compare TradeWorkDesk with generic field-service software", "TradeWorkDesk vs Generic Field Service Software", "Compare purpose-built heating software with generic field-service platforms using a verifiable checklist for compliance forms, appliance history, migration and team workflows."],
];

function tradePages() {
  return readStringBlocks(
    "src/pages/marketing/trade-landing.tsx",
    /slug:\s*"([^"]+)"\s*,\s*h1:\s*"([^"]+)"\s*,\s*title:\s*"([^"]+)"\s*,\s*description:\s*"([^"]+)"/g,
  ).map(([slug, h1, title, description]) => [`/${slug}`, h1, title, description]);
}

function blogPages() {
  const source = readFileSync(resolve(ROOT, "src", "data", "blog-posts.ts"), "utf8");
  return [...source.matchAll(/slug:\s*"([^"]+)"\s*,\s*title:\s*"([^"]+)"\s*,\s*description:\s*"([^"]+)"/g)]
    .map(([, slug, title, description]) => [`/blog/${slug}`, title, title, description]);
}

function introVariant(loc, countryLabel, nearest) {
  const town = loc.town, region = loc.region, population = loc.population;
  const where = region ? `${town}, in ${region},` : `${town} in ${countryLabel}`;
  const pop = population ? ` Home to around ${population.toLocaleString()} people,` : "";
  const near = nearest ? ` It also puts you within reach of engineers covering nearby ${nearest}.` : "";
  const variants = [
    `Looking for a reliable heating engineer, boiler specialist, gas engineer or plumber in ${town}?${pop} ${where} is served by tradespeople who manage their jobs, customers and compliance through TradeWorkDesk.${near}`,
    `Need a trusted gas engineer, plumber or heat pump installer in ${town}?${pop} Browse local, verified tradespeople covering ${town} and the surrounding ${region ?? countryLabel} area — every one of them runs their business on TradeWorkDesk.${near}`,
    `Find heating and plumbing professionals serving ${town}.${pop} From annual boiler services and breakdowns to full heat pump and oil installations, the engineers listed here cover ${where.replace(/,$/, "")} and keep their qualifications and records up to date.${near}`,
  ];
  let h = 0;
  for (let i = 0; i < loc.slug.length; i++) h = (h * 31 + loc.slug.charCodeAt(i)) >>> 0;
  return variants[h % variants.length];
}

function faqItems(loc, countryLabel) {
  const area = loc.region ? `${loc.town}, ${loc.region}` : `${loc.town}, ${countryLabel}`;
  return [
    [`How do I find a heating engineer or plumber in ${loc.town}?`, `Browse the verified tradespeople listed on this page, or search our wider directory. Every business on TradeWorkDesk manages their jobs and compliance through the platform, so you can compare trades, reviews and contact details before getting in touch.`],
    [`Are the tradespeople serving ${area} qualified?`, `Listings show each engineer's trades and any registrations they've added, such as Gas Safe or OFTEC. Always confirm a tradesperson's registration with the relevant body before work begins.`],
    [`I'm a tradesperson in ${loc.town} — how do I get listed?`, `Start a free 30-day trial of TradeWorkDesk. A directory listing for ${loc.town} is included on every plan, helping local customers find you.`],
  ];
}

function head({ title, description, canonical, schema, noindex }) {
  const fullTitle = `${title} | ${SITE_NAME}`;
  const tags = [
    `<title>${esc(fullTitle)}</title>`,
    `<meta name="description" content="${esc(description)}" />`,
    noindex ? `<meta name="robots" content="noindex,nofollow" />` : "",
    `<link rel="canonical" href="${esc(canonical)}" />`,
    `<meta property="og:title" content="${esc(title)}" />`,
    `<meta property="og:description" content="${esc(description)}" />`,
    `<meta property="og:url" content="${esc(canonical)}" />`,
    `<meta property="og:type" content="website" />`,
    `<meta property="og:site_name" content="${SITE_NAME}" />`,
    `<meta property="og:image" content="${SITE_URL}/opengraph.jpg" />`,
    `<meta name="twitter:card" content="summary_large_image" />`,
  ].filter(Boolean);
  for (const s of schema) tags.push(`<script type="application/ld+json">${JSON.stringify(s).replace(/</g, "\\u003c")}</script>`);
  return tags.join("\n    ");
}

function chip(href, label, extra = "") {
  return `<a href="${esc(href)}" class="px-3 py-1.5 rounded-lg bg-white border border-slate-200 text-sm text-slate-600 hover:border-primary/40 hover:text-primary transition-colors">${esc(label)}${extra}</a>`;
}

function fact(label, value, href, hint) {
  const inner = `<dt class="text-xs uppercase tracking-wide text-slate-400">${esc(label)}</dt><dd class="text-sm font-semibold mt-0.5"><span class="${href ? "text-primary" : "text-slate-800"}">${esc(value)}</span>${hint ? ` <span class="text-slate-400 font-normal">${esc(hint)}</span>` : ""}</dd>`;
  return href
    ? `<a href="${esc(href)}" class="block rounded-lg border border-slate-200 bg-white p-3">${inner}</a>`
    : `<div class="rounded-lg border border-slate-200 bg-white p-3">${inner}</div>`;
}

function townBody(loc) {
  const countryLabel = COUNTRY_LABELS[loc.countrySlug];
  const near = nearby(loc, 12);
  const feat = featured(loc.countrySlug).filter((f) => f.slug !== loc.slug).slice(0, 8);
  const nearest = near[0]?.town ?? null;
  const facts = [
    fact("Country", countryLabel),
    loc.region ? fact("Area", loc.region) : "",
    loc.population != null ? fact("Population", loc.population.toLocaleString()) : "",
    nearest && near[0]?.distanceMiles != null ? fact("Nearest town", nearest, `/find/${near[0].countrySlug}/${near[0].slug}`, `(${near[0].distanceMiles} mi)`) : "",
  ].filter(Boolean).join("");
  return `
<nav class="text-sm"><a href="/find">Find a Tradesperson</a> / <a href="/find/${loc.countrySlug}">${esc(countryLabel)}</a> / <span>${esc(loc.town)}</span></nav>
<h1 class="font-display text-4xl font-bold text-slate-900">Find a Heating &amp; Plumbing Engineer in ${esc(loc.town)}</h1>
<p class="text-lg text-slate-600">${esc(introVariant(loc, countryLabel, nearest))}</p>
<div class="flex flex-wrap gap-2">${TRADES.map((t) => `<span class="px-2.5 py-1 rounded-md bg-slate-100 text-sm">${esc(t)}</span>`).join("")}</div>
<dl class="grid grid-cols-2 sm:grid-cols-4 gap-4">${facts}</dl>
<h2 class="text-xl font-bold text-slate-900">Tradespeople near ${esc(loc.town)}</h2>
<section>
  <h2 class="font-semibold text-slate-900">How listings work</h2>
  <p class="text-sm text-slate-600">Every business shown in ${esc(loc.town)} runs its jobs, certificates and customer records on TradeWorkDesk. Listings display the trades and registrations each engineer provides — always confirm a tradesperson's registration before work begins.</p>
  <h2 class="font-semibold text-slate-900">Check their qualifications</h2>
  <p class="text-sm text-slate-600">Gas work must be done by a <a href="https://www.gassaferegister.co.uk/" rel="noopener nofollow">Gas Safe registered</a> engineer; oil heating work should be carried out by an <a href="https://www.oftec.org/" rel="noopener nofollow">OFTEC registered</a> technician. You can verify any registration directly with those bodies.</p>
  <p class="text-xs text-slate-400">Listings updated ${esc(LAST_UPDATED)}.</p>
</section>
<section>
  <h2 class="text-lg font-bold text-slate-900">Towns near ${esc(loc.town)}</h2>
  <div class="flex flex-wrap gap-2">${near.map((n) => chip(`/find/${n.countrySlug}/${n.slug}`, n.town, n.distanceMiles != null ? ` · ${n.distanceMiles} mi` : "")).join("")}</div>
  <p><a href="/find/${loc.countrySlug}">See all towns in ${esc(countryLabel)}</a></p>
  ${feat.length ? `<h2 class="text-lg font-bold text-slate-900">Popular areas in ${esc(countryLabel)}</h2><div class="flex flex-wrap gap-2">${feat.map((f) => chip(`/find/${f.countrySlug}/${f.slug}`, f.town)).join("")}</div>` : ""}
</section>
<section>
  <h2 class="text-xl font-bold text-slate-900">Finding a tradesperson in ${esc(loc.town)}</h2>
  ${faqItems(loc, countryLabel).map(([q, a]) => `<h3 class="font-semibold text-slate-900">${esc(q)}</h3><p class="text-slate-600">${esc(a)}</p>`).join("")}
</section>
<section>
  <h2 class="text-xl font-bold text-slate-900">Are you a heating engineer or plumber in ${esc(loc.town)}?</h2>
  <p class="text-slate-600">Get your business listed in our ${esc(loc.town)} directory — free with any TradeWorkDesk plan.</p>
  <a href="/register">Start 30-Day Free Trial</a> <a href="/find">Browse the directory</a>
</section>`;
}

function townSchema(loc) {
  const countryLabel = COUNTRY_LABELS[loc.countrySlug];
  const canonical = `${SITE_URL}/find/${loc.countrySlug}/${loc.slug}`;
  const title = `Find a Heating & Plumbing Engineer in ${loc.town} | ${SITE_NAME}`;
  const org = { "@type": "Organization", name: PUBLISHER.name, url: PUBLISHER.url, logo: { "@type": "ImageObject", url: PUBLISHER.logo } };
  const webPage = {
    "@context": "https://schema.org", "@type": "WebPage", name: title, url: canonical,
    dateModified: LAST_UPDATED, isPartOf: { "@type": "WebSite", name: PUBLISHER.name, url: PUBLISHER.url }, publisher: org,
  };
  const breadcrumb = {
    "@context": "https://schema.org", "@type": "BreadcrumbList",
    itemListElement: [
      { "@type": "ListItem", position: 1, name: "Find a Tradesperson", item: `${SITE_URL}/find` },
      { "@type": "ListItem", position: 2, name: countryLabel, item: `${SITE_URL}/find/${loc.countrySlug}` },
      { "@type": "ListItem", position: 3, name: loc.town, item: canonical },
    ],
  };
  const service = {
    "@context": "https://schema.org", "@type": "Service", name: `Heating & plumbing engineers in ${loc.town}`,
    serviceType: "Heating, gas and plumbing engineers", provider: org, url: canonical,
    areaServed: loc.lat != null && loc.lng != null
      ? { "@type": "GeoCircle", geoMidpoint: { "@type": "GeoCoordinates", latitude: loc.lat, longitude: loc.lng }, geoRadius: 25000 }
      : { "@type": "City", name: loc.town },
  };
  const faq = {
    "@context": "https://schema.org", "@type": "FAQPage",
    mainEntity: faqItems(loc, countryLabel).map(([q, a]) => ({ "@type": "Question", name: q, acceptedAnswer: { "@type": "Answer", text: a } })),
  };
  return [webPage, breadcrumb, service, faq];
}

function hubBody(countrySlug) {
  const countryLabel = COUNTRY_LABELS[countrySlug];
  const towns = byCountry.get(countrySlug) ?? [];
  const links = towns.map((t) => chip(`/find/${t.countrySlug}/${t.slug}`, t.town)).join("");
  return `
<nav class="text-sm"><a href="/find">Find a Tradesperson</a> / <span>${esc(countryLabel)}</span></nav>
<h1 class="font-display text-4xl font-bold text-slate-900">Find a Tradesperson in ${esc(countryLabel)}</h1>
<p class="text-lg text-slate-600">Choose a town or city to find local, verified heating engineers, boiler specialists, gas engineers and plumbers across ${esc(countryLabel)}.</p>
<div class="flex flex-wrap gap-2">${links}</div>`;
}

function hubSchema(countrySlug) {
  const countryLabel = COUNTRY_LABELS[countrySlug];
  const canonical = `${SITE_URL}/find/${countrySlug}`;
  const org = { "@type": "Organization", name: PUBLISHER.name, url: PUBLISHER.url, logo: { "@type": "ImageObject", url: PUBLISHER.logo } };
  return [
    { "@context": "https://schema.org", "@type": "WebPage", name: `Find a Heating & Plumbing Engineer in ${countryLabel} | ${SITE_NAME}`, url: canonical, dateModified: LAST_UPDATED, isPartOf: { "@type": "WebSite", name: PUBLISHER.name, url: PUBLISHER.url }, publisher: org },
    {
      "@context": "https://schema.org", "@type": "BreadcrumbList",
      itemListElement: [
        { "@type": "ListItem", position: 1, name: "Find a Tradesperson", item: `${SITE_URL}/find` },
        { "@type": "ListItem", position: 2, name: countryLabel, item: canonical },
      ],
    },
  ];
}

function simpleBody(page) {
  const [path, h1, , description] = page;
  if (path.startsWith("/blog/")) return blogStaticBody(path, h1, description);
  if (path === "/tools" || path.startsWith("/tools/")) {
    const product =
      /oil|flue-siting|ventilation/.test(path)
        ? ["/oil-engineer-software", "Oil engineer software"]
        : /gas-flue|condensate/.test(path)
          ? ["/gas-engineer-software", "Gas engineer software"]
          : ["/job-management-software-heating-engineers", "Heating engineer job management"];
    return `
<main>
  <h1 class="font-display text-4xl font-bold text-slate-900">${esc(h1)}</h1>
  <p class="mt-4 text-lg text-slate-600">${esc(description)}</p>
  <section><h2>Save results to the job</h2><p>Keep this calculation with the customer, property, appliance and job history in TradeWorkDesk.</p><p><a href="${product[0]}">${product[1]}</a> · <a href="/register">Start 30-Day Free Trial</a></p></section>
</main>`;
  }
  if (path.startsWith("/compare/")) {
    const criteria = [
      "Which system is the source of truth for customers, properties and appliances?",
      "How many times must the office re-key a customer, quote or job?",
      "Can the engineer access the latest service history while on site?",
      "Can recurring boiler-service work be reviewed without another report?",
      "Which migration, setup and add-on costs are included in the first-year total?",
    ];
    return `
<main>
  <h1 class="font-display text-4xl font-bold text-slate-900">${esc(h1)}</h1>
  <p class="mt-4 text-lg text-slate-600">${esc(description)}</p>
  <h2>Questions to resolve during evaluation</h2>
  <ul>${criteria.map((item) => `<li>${esc(item)}</li>`).join("")}</ul>
  <p>TradeWorkDesk is evaluated against the implemented workflow, while every alternative should be verified with current vendor documentation and a live demonstration.</p>
  <p><a href="/pricing">View current pricing</a> · <a href="/register">Start 30-Day Free Trial</a></p>
</main>`;
  }
  const tradeSource = readFileSync(resolve(ROOT, "src/pages/marketing/trade-landing.tsx"), "utf8");
  const slug = path.replace(/^\//, "");
  const start = tradeSource.indexOf(`  "${slug}": {`);
  const remainder = start >= 0 ? tradeSource.slice(start) : "";
  const next = remainder.slice(1).search(/\n  "[^"]+": \{\n    slug:/);
  const block = next >= 0 ? remainder.slice(0, next + 1) : remainder;
  const painPoints = block.match(/painPoints: \[([\s\S]*?)\],\n    workflow:/)?.[1];
  const workflow = block.match(/workflow: \[([\s\S]*?)\],\n    migration:/)?.[1];
  const migration = block.match(/migration: \[([\s\S]*?)\],\n    relatedLinks:/)?.[1];
  const extractSteps = (source) =>
    source
      ? [...source.matchAll(/\{ title: "([^"]+)", body: "([^"]+)" \}/g)]
          .map(([, title, body]) => ({ title, body }))
      : [];
  const workflowSteps = extractSteps(workflow);
  const migrationSteps = extractSteps(migration);
  const problems = painPoints
    ? [...painPoints.matchAll(/"([^"]+)"/g)].map(([, value]) => value)
    : [];

  return `
<main>
  <h1 class="font-display text-4xl font-bold text-slate-900">${esc(h1)}</h1>
  <p class="mt-4 text-lg text-slate-600">${esc(description)}</p>
  ${problems.length ? `<section><h2>Replace disconnected admin with one clear process</h2><ul>${problems.map((item) => `<li>${esc(item)}</li>`).join("")}</ul></section>` : ""}
  ${workflowSteps.length ? `<section><h2>A complete product workflow</h2>${workflowSteps.map((item) => `<h3>${esc(item.title)}</h3><p>${esc(item.body)}</p>`).join("")}</section>` : ""}
  ${migrationSteps.length ? `<section><h2>Move from spreadsheets or another system</h2>${migrationSteps.map((item) => `<h3>${esc(item.title)}</h3><p>${esc(item.body)}</p>`).join("")}</section>` : ""}
</main>`;
}

function blogStaticBody(path, h1, description) {
  const slug = path.replace("/blog/", "");
  const source = readFileSync(resolve(ROOT, "src/data/blog-posts.ts"), "utf8");
  const start = source.indexOf(`slug: "${slug}"`);
  const remainder = start >= 0 ? source.slice(start) : "";
  const body = remainder.match(/body: `([\s\S]*?)`\s*,\n  }/)?.[1] ?? "";
  const inline = (value) =>
    esc(value).replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
  const sections = body.split("\n\n").map((raw) => {
    const trimmed = raw.trim();
    if (!trimmed) return "";
    if (trimmed.startsWith("## ")) return `<h2>${inline(trimmed.slice(3))}</h2>`;
    if (trimmed.startsWith("### ")) return `<h3>${inline(trimmed.slice(4))}</h3>`;
    if (/^(?:- |\d+\. )/.test(trimmed)) {
      const ordered = /^\d+\.\s/.test(trimmed);
      const items = trimmed.split("\n").map((line) => `<li>${inline(line.replace(/^(?:- |\d+\.\s)/, ""))}</li>`).join("");
      return ordered ? `<ol>${items}</ol>` : `<ul>${items}</ul>`;
    }
    return `<p>${inline(trimmed).replace(/\n/g, " ")}</p>`;
  }).join("\n");
  const lower = `${h1} ${description} ${body}`.toLowerCase().replaceAll("-", " ");
  const cta =
    lower.includes("heat pump") || lower.includes("mcs")
      ? ["/heat-pump-engineer-software", "Heat-pump engineer software"]
      : lower.includes("cp12") || lower.includes("landlord")
        ? ["/landlord-gas-safety-software", "Landlord gas-safety software"]
        : lower.includes("boiler service")
          ? ["/boiler-service-management-software", "Boiler service management software"]
          : ["/gas-engineer-software", "Gas engineer software"];
  return `
<main>
  <h1 class="font-display text-4xl font-bold text-slate-900">${esc(h1)}</h1>
  <p class="mt-4 text-lg text-slate-600">${esc(description)}</p>
  ${sections}
  <section><h2>Put the workflow into practice</h2><p>Keep the customer, property, appliance, job and follow-up record connected in TradeWorkDesk.</p><p><a href="${cta[0]}">${cta[1]}</a> · <a href="/register">Start 30-Day Free Trial</a></p></section>
</main>`;
}

function pageSchema(path, title, description) {
  const canonical = `${SITE_URL}${path === "/" ? "" : path}`;
  const breadcrumb = {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: [
      {
        "@type": "ListItem",
        position: 1,
        name: "Home",
        item: SITE_URL,
      },
      {
        "@type": "ListItem",
        position: 2,
        name: title,
        item: canonical,
      },
    ],
  };

  if (path.startsWith("/blog/")) {
    return [
      breadcrumb,
      {
        "@context": "https://schema.org",
        "@type": "BlogPosting",
        headline: title,
        description,
        url: canonical,
        image: `${SITE_URL}/opengraph.jpg`,
        author: { "@type": "Person", name: "Simon Ruddy" },
        publisher: PUBLISHER,
        mainEntityOfPage: { "@type": "WebPage", "@id": canonical },
      },
    ];
  }

  if (path.startsWith("/tools/")) {
    return [
      breadcrumb,
      {
        "@context": "https://schema.org",
        "@type": "WebApplication",
        name: title,
        description,
        url: canonical,
        applicationCategory: "BusinessApplication",
        operatingSystem: "Web",
        isAccessibleForFree: true,
        provider: PUBLISHER,
      },
    ];
  }

  if (path.startsWith("/compare/")) {
    return [
      breadcrumb,
      {
        "@context": "https://schema.org",
        "@type": "WebPage",
        name: title,
        description,
        url: canonical,
        isPartOf: { "@type": "WebSite", name: SITE_NAME, url: SITE_URL },
      },
    ];
  }

  if (path !== "/" && tradePageCountForSchema(path)) {
    return [
      breadcrumb,
      {
        "@context": "https://schema.org",
        "@type": "SoftwareApplication",
        name: SITE_NAME,
        description,
        applicationCategory: "BusinessApplication",
        operatingSystem: "Web",
        url: canonical,
      },
    ];
  }

  return [
    breadcrumb,
    {
      "@context": "https://schema.org",
      "@type": "WebPage",
      name: title,
      description,
      url: canonical,
      isPartOf: { "@type": "WebSite", name: SITE_NAME, url: SITE_URL },
    },
  ];
}

function tradePageCountForSchema(path) {
  return tradePages().some(([tradePath]) => tradePath === path);
}

function main() {
  const indexPath = resolve(DIST, "index.html");
  let template = readFileSync(indexPath, "utf8");
  template = template
    .replace(/<title>[\s\S]*?<\/title>/, "")
    .replace(/<meta name="description"[^>]*>/, "")
    // Drop the SPA's modulepreload hints on these content-first marketing pages.
    // They eagerly fetch large chunks (e.g. charts) the location page never uses,
    // starving the CSS/first paint on slow connections. The chunks still load on
    // demand when the app boots; dropping the hints improves LCP/FCP.
    .replace(/\s*<link rel="modulepreload"[^>]*>/g, "");

  function render(pathname, headHtml, bodyHtml) {
    const fonts = ["manrope", "source"].map(name =>
      `<link rel="preload" href="/desk/${name}.woff2" as="font" type="font/woff2" crossorigin>`
    ).join("\n");
    let html = template.replace("</head>", `    ${fonts}\n    ${headHtml}\n  </head>`);
    html = html.replace('<div id="root"></div>', `<div id="root"><div class="twd-prerender max-w-4xl mx-auto px-4 py-10 space-y-6">${bodyHtml}</div></div>`);
    const outDir = resolve(DIST, pathname.replace(/^\//, ""));
    mkdirSync(outDir, { recursive: true });
    writeFileSync(resolve(outDir, "index.html"), html);
  }

  const prerenderPages = [...CORE_PAGES, ...TOOL_PAGES, ...COMPARISON_PAGES, ...tradePages(), ...blogPages()];
  const tradePageCount = prerenderPages.filter(([path]) =>
    path !== "/" &&
    !CORE_PAGES.some(([corePath]) => corePath === path) &&
    !TOOL_PAGES.some(([toolPath]) => toolPath === path) &&
    !COMPARISON_PAGES.some(([comparisonPath]) => comparisonPath === path) &&
    !path.startsWith("/blog/")
  ).length;
  if (tradePageCount !== 13) {
    throw new Error(`Expected 13 trade landing pages, found ${tradePageCount}`);
  }

  let count = 0;
  for (const page of prerenderPages) {
    const [path, , title, description] = page;
    render(path, head({
      title,
      description,
      canonical: `${SITE_URL}${path === "/" ? "" : path}`,
      schema: pageSchema(path, title, description),
      noindex: false,
    }), simpleBody(page));
    count++;
  }

  for (const cs of COUNTRY_SLUGS) {
    const label = COUNTRY_LABELS[cs];
    const total = (byCountry.get(cs) ?? []).length;
    render(`/find/${cs}`, head({
      title: `Find a Heating & Plumbing Engineer in ${label}`,
      description: `Browse ${total} towns and cities across ${label} to find local, verified heating engineers, gas engineers, boiler specialists and plumbers on TradeWorkDesk.`,
      canonical: `${SITE_URL}/find/${cs}`, schema: hubSchema(cs), noindex: false,
    }), hubBody(cs));
    count++;
  }

  for (const loc of locations) {
    const countryLabel = COUNTRY_LABELS[loc.countrySlug];
    const areaLabel = loc.region ? `${loc.town}, ${loc.region}` : `${loc.town}, ${countryLabel}`;
    render(`/find/${loc.countrySlug}/${loc.slug}`, head({
      title: `Find a Heating & Plumbing Engineer in ${loc.town}`,
      description: `Find local, verified heating engineers, gas engineers, boiler specialists and plumbers in ${areaLabel}. Compare trades, reviews and contact details on TradeWorkDesk.`,
      canonical: `${SITE_URL}/find/${loc.countrySlug}/${loc.slug}`,
      schema: townSchema(loc),
      noindex: !loc.indexable,
    }), townBody(loc));
    count++;
  }

  const indexable = locations.filter((l) => l.indexable).length;
  console.log(`Prerendered ${count} marketing and location pages into ${DIST} (${indexable} towns indexable, ${locations.length - indexable} noindex)`);
}

main();
