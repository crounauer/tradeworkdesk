# website-renderer

A Next.js 15 app that serves tenant websites built with the TradeWorkDesk website builder.

## How it works

1. A custom domain is added by the tenant in the business app
2. The API normalizes likely apex submissions (for example `example.co.uk`) to `www.example.co.uk` for simpler onboarding
3. The tenant follows the default one-record setup: add a CNAME for `www` to the configured platform target
4. Apex root setup (A/AAAA) is treated as an advanced option only when needed
5. When DNS propagates, the tenant clicks "Check Status"; the API verifies DNS and requests a Fly ACME certificate for the domain
6. Fly provisions an SSL certificate automatically
7. The middleware reads the `Host` header and forwards it as `x-tenant-domain`
8. Pages call `getSiteByDomain()` which hits the platform API to get all site data
9. Live pages are cached with ISR and on-demand revalidation

## Tenant DNS Scenarios

### 1) Free platform subdomain (default)

- Every tenant website has a free platform subdomain managed by TradeWorkDesk.
- No tenant DNS changes are required for this scenario.
- This is the fastest path to go live.

### 2) Custom domain (tenant-owned)

Default path (recommended):

- Use `www` and add one CNAME record:
  - `CNAME www -> <PLATFORM_CNAME_TARGET>`
- Example current target: `wlemk58.tradeworkdesk-renderer.fly.dev`

Optional advanced path (apex/root domain):

- If a tenant needs the bare domain (for example `example.co.uk`) to resolve directly, use A/AAAA records:
  - `A @ -> <FLY_PUBLIC_IPV4>`
  - `AAAA @ -> <FLY_PUBLIC_IPV6>`
- Keep this as advanced guidance only.

Notes:

- `PLATFORM_CNAME_TARGET` must resolve to Fly before using it in tenant instructions.
- If a tenant enters an apex domain, onboarding may normalize it to `www.<domain>` for a simpler one-record setup.

## Environment variables

| Variable | Description |
|---|---|
| `API_BASE_URL` | Platform API base URL (e.g. `https://api.tradeworkdesk.co.uk`) |
| `RENDERER_SECRET` | Shared secret for renderer → API server calls |
| `PUBLIC_SITE_CACHE_TTL_SECONDS` | Renderer fetch cache TTL for live website data (default `60`, min `5`, max `600`) |
| `PLATFORM_CNAME_TARGET` | Hostname used for default tenant CNAME onboarding (recommended: a Fly-served hostname). |

### API server env vars (for domain provisioning)

| Variable | Description |
|---|---|
| `FLY_API_TOKEN` | Fly API token with access to the renderer app |
| `FLY_RENDERER_APP_NAME` | Fly app name of the website renderer (default `tradeworkdesk-renderer`) |
| `RENDERER_BASE_URL` | Public URL of this renderer used by API server for preview links and revalidation calls |
| `RENDERER_PREVIEW_SECRET` | API-server-only signing secret for short-lived, website-scoped preview links. Preview is unavailable when unset. |
| `PLATFORM_CNAME_TARGET` | Shared hostname tenants should CNAME `www` to (must currently resolve to Fly). |
| `FLY_PUBLIC_IPV4` | Fly IPv4 address used for apex-domain A records |
| `FLY_PUBLIC_IPV6` | Fly IPv6 address used for apex-domain AAAA records |
| `PUBLIC_SITE_API_CACHE_MAX_AGE_SECONDS` | API cache TTL for live public site data (default `30`) |
| `PUBLIC_SITE_API_CACHE_SWR_SECONDS` | API stale-while-revalidate window for live public site data (default `120`) |
| `CANONICAL_DOMAIN_CACHE_MAX_AGE_SECONDS` | API cache TTL for canonical-domain checks (default `60`) |
| `CANONICAL_DOMAIN_CACHE_SWR_SECONDS` | API stale-while-revalidate window for canonical-domain checks (default `300`) |

Fly renderer domain setup:

- Default onboarding: ask tenants for `www` and provide a single CNAME record.
- Ensure `PLATFORM_CNAME_TARGET` points to a Fly-served hostname before using it in tenant instructions.
- Transitional safety: if your shared hostname is not yet migrated, point tenant `www` directly to the renderer Fly hostname returned by `fly certs setup` (for example `wlemk58.tradeworkdesk-renderer.fly.dev`).
- Keep apex/root A+AAAA instructions in an advanced section only.

## Cache and Revalidation Ops

- Live site data is cached by both the renderer fetch layer and API response headers.
- Preview routes remain uncached (`no-store`).
- Preview links expire after 15 minutes; the business app refreshes its website
  data every 10 minutes, which also reloads the preview iframe. Set
  `RENDERER_PREVIEW_SECRET` to a high-entropy value on the API server before
  deploying preview authorization, and keep it distinct from other secrets.
- Apply [migration 0192](../../supabase/migrations/0192_tenant_authorization_hardening.sql)
  in the Supabase SQL Editor and verify its policies and grants before releasing
  the authorization changes. Coordinate the API and renderer deployments:
  deploying the API first temporarily disables previews until the renderer
  forwards the new token.
- When website content/domain/blog publish events happen in the API server, it calls renderer `POST /api/revalidate` to clear cache tags.
- Tenant HTML is rendered per request because domain resolution reads request headers. CSP uses a fresh per-response nonce; do not cache and reuse the HTML or its CSP independently. Cached site-data fetches are unaffected.

`POST /api/revalidate` payload:

```json
{
  "domains": ["example.com"],
  "websiteIds": ["uuid"],
  "reason": "page_publish"
}
```

Headers:

- `x-renderer-secret: <RENDERER_SECRET>` (required when `RENDERER_SECRET` is set)

## Content Security Policy rollout

The shared middleware sends `Content-Security-Policy-Report-Only` on tenant and
preview pages. This does not block resources or resolve the CSP scanner finding.
Next.js receives the same policy on the internal request so it can nonce its
scripts; analytics receives the nonce after cookie consent. The policy does not
permit inline scripts or `unsafe-eval`. Inline styles remain allowed because the
templates use style attributes and style elements; HTTPS images are allowed
because tenants can configure external image URLs. Preview pages omit
`frame-ancestors` so the business app can embed them.

Before changing the response header to enforced `Content-Security-Policy`, deploy
report-only with approval and use browser developer tools to check violations
on representative real tenants and every template, including navigation,
preview embedding, analytics consent, fonts, images, maps, booking and contact
forms, uploads and Turnstile. Exercise configured third-party integrations and
review blocked origins without recording sensitive page URLs or form data.
There is no reporting endpoint: checks must be performed in the browser.
Fix and retest any violations before enforcing, then verify the enforced header
and repeat the checks. Do not treat report-only as enforcement.

Run the local HTTP header regression tests against a production build:

```bash
pnpm --filter @workspace/website-renderer build
pnpm --filter @workspace/website-renderer test:security-headers
```

## Contact forms

The shared contact form uses separate First Name (`first_name`) and Surname
(`last_name`) inputs. Legacy `name`, `full_name`, and `contact_name` fields are
split at render time, so existing tenant forms do not need to be regenerated.
Submissions retain the separate fields and a combined `name` (plus any configured
legacy name aliases) for compatibility with enquiry creation and notifications.

## Development

```bash
pnpm dev
```

The app runs on port 3001 by default in dev. You can test different tenant sites by setting the `x-tenant-domain` header in a browser extension or by adding hosts entries.

## Architecture

```
artifacts/website-renderer/
  src/
    app/
      layout.tsx          — root layout (no site-specific data)
      page.tsx            — home page (resolved by domain)
      [...slug]/page.tsx  — dynamic pages
      blog/
        page.tsx          — blog index
        [slug]/page.tsx   — blog post
      sitemap.ts          — dynamic sitemap
      robots.ts           — dynamic robots.txt
      not-found.tsx       — 404 page
    lib/
      api.ts              — client for platform API
    middleware.ts         — host header → x-tenant-domain
    components/
      PageRenderer.tsx    — fetches + renders page blocks
      layout/
        SiteLayout.tsx    — header + footer wrapper
        SiteHeader.tsx    — nav header
        SiteFooter.tsx    — footer with company info
        GoogleAnalytics.tsx
      blocks/
        BlockRenderer.tsx — routes block_type to component
        HeroBlock.tsx
        TextBlock.tsx
        ImageBlock.tsx
        CtaBlock.tsx
        ServicesBlock.tsx
        ContactFormBlock.tsx
        TestimonialsBlock.tsx
        GalleryBlock.tsx
        AccreditationsBlock.tsx
        SpacerBlock.tsx
      blog/
        BlogList.tsx
        BlogPostContent.tsx
```

## Deployment (Fly)

Deploy from the monorepo root using the renderer config explicitly:

```bash
fly deploy -c artifacts/website-renderer/fly.toml --no-cache
```

Do not use `fly deploy --app tradeworkdesk-renderer` from the monorepo root: it
can use the root API Dockerfile while targeting the renderer app. The renderer
config includes a `/api/health` check that rejects the API image. After deploying,
verify `https://tradeworkdesk-renderer.fly.dev/api/health` returns `200` and load
a tenant domain.

- **App name**: `tradeworkdesk-renderer`
- **Base URL**: `https://tradeworkdesk-renderer.fly.dev`
- **API base**: `https://tradeworkdesk-api.fly.dev`

After deploying, set `RENDERER_BASE_URL` on the API app to the renderer Fly URL so preview links and revalidation point at the correct host.
