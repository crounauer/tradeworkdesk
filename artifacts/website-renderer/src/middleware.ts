/**
 * Middleware: reads the Host header and resolves the tenant site.
 * Passes tenant/website context to the route as request headers.
 *
 * For platform subdomains (*.tradeworkdesk.co.uk), checks whether the tenant
 * has an active custom domain and issues a 301 redirect if so, preventing
 * duplicate content and split SEO ranking.
 */
import { NextResponse, type NextRequest } from "next/server";

const API_BASE = process.env.API_BASE_URL || "https://tradeworkdesk-api.fly.dev";
const RENDERER_SECRET = process.env.RENDERER_SECRET || "";
const PLATFORM_SUBDOMAIN_BASE = process.env.PLATFORM_SUBDOMAIN_BASE || "tradeworkdesk.co.uk";

export async function middleware(req: NextRequest) {
  const host = req.headers.get("host") || "";
  const domain = host.replace(/:\d+$/, "");

  // Only do the redirect check for platform subdomains
  if (domain.endsWith(`.${PLATFORM_SUBDOMAIN_BASE}`)) {
    try {
      const checkRes = await fetch(
        `${API_BASE}/api/public/website/canonical-domain/${encodeURIComponent(domain)}`,
        {
          headers: {
            "Content-Type": "application/json",
            ...(RENDERER_SECRET ? { "x-renderer-secret": RENDERER_SECRET } : {}),
          },
          // Short timeout — don't let a slow API stall the middleware
          signal: AbortSignal.timeout(3000),
        },
      );
      if (checkRes.ok) {
        const { canonical } = await checkRes.json() as { canonical: string | null };
        if (canonical) {
          const redirectUrl = new URL(req.url);
          redirectUrl.hostname = canonical;
          redirectUrl.port = "";
          return NextResponse.redirect(redirectUrl.toString(), { status: 301 });
        }
      }
    } catch {
      // Silently continue if the check fails — serve the subdomain normally
    }
  }

  // Pass the domain to the route as a request header so server components can
  // read it via headers(). Response headers set on NextResponse.next() are NOT
  // visible to server components — only request headers are.
  const requestHeaders = new Headers(req.headers);
  requestHeaders.set("x-tenant-domain", domain);
  const nonce = btoa(crypto.randomUUID());
  const apiOrigins = new Set(["https://tradeworkdesk-api.fly.dev"]);
  for (const value of [process.env.API_BASE_URL, process.env.NEXT_PUBLIC_API_BASE_URL]) {
    if (value) {
      try {
        apiOrigins.add(new URL(value).origin);
      } catch {
        console.error("[renderer] Invalid API URL in CSP configuration");
      }
    }
  }
  const directives = [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' https://www.googletagmanager.com https://challenges.cloudflare.com`,
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    "font-src 'self' https://fonts.gstatic.com",
    "img-src 'self' https: data: blob:",
    `connect-src 'self' ${[...apiOrigins].join(" ")} https://www.google-analytics.com https://region1.google-analytics.com https://www.googletagmanager.com https://challenges.cloudflare.com`,
    "frame-src https://challenges.cloudflare.com https://www.google.com https://maps.google.com",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    ...(!req.nextUrl.pathname.startsWith("/preview/") ? ["frame-ancestors 'self'"] : []),
  ];
  const csp = directives.join("; ");
  // Next.js reads this request header to nonce its own inline scripts.
  requestHeaders.set("Content-Security-Policy", csp);
  requestHeaders.set("x-csp-nonce", nonce);
  const response = NextResponse.next({
    request: { headers: requestHeaders },
  });
  response.headers.set("Content-Security-Policy-Report-Only", csp);
  return response;
}

export const config = {
  // Run on all paths except Next.js internals and static assets
  matcher: [
    "/((?!_next/static|_next/image|favicon.ico|robots.txt|sitemap.xml|llms.txt).*)",
  ],
};
