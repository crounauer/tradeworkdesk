/**
 * API client for fetching site data from the platform API server.
 * Used in server components for ISR (Incremental Static Regeneration).
 */

const API_BASE = process.env.API_BASE_URL || "https://tradeworkdesk-api.fly.dev";
const RENDERER_SECRET = process.env.RENDERER_SECRET || "";

function liveRevalidateSeconds(): number {
  const parsed = Number(process.env.PUBLIC_SITE_CACHE_TTL_SECONDS || "60");
  if (!Number.isFinite(parsed)) return 60;
  return Math.min(600, Math.max(5, Math.floor(parsed)));
}


export interface SiteBlock {
  id: string;
  block_type: string;
  content: Record<string, unknown>;
  sort_order: number;
}

export interface SitePage {
  id: string;
  slug: string;
  page_type: string;
  title: string;
  status: "published" | "draft";
  meta_title: string | null;
  meta_description: string | null;
  og_image_url: string | null;
  canonical_url: string | null;
  no_index: boolean;
  schema_markup: Record<string, unknown> | null;
  show_in_nav: boolean;
  nav_label: string | null;
  nav_order: number;
  published_at: string | null;
}

export interface BlogPost {
  id: string;
  slug: string;
  title: string;
  excerpt: string | null;
  content: unknown;
  featured_image_url: string | null;
  published_at: string | null;
  meta_title: string | null;
  meta_description: string | null;
  website_blog_categories: { name: string; slug: string } | null;
}

export interface Testimonial {
  id: string;
  author_name: string;
  location: string | null;
  rating: number | null;
  body: string;
  sort_order: number;
}

export interface GalleryItem {
  id: string;
  image_url: string;
  caption: string | null;
  alt_text: string | null;
  category: string | null;
  sort_order: number;
}

export interface Website {
  id: string;
  tenant_id: string;
  site_name: string;
  tagline: string | null;
  logo_url: string | null;
  favicon_url: string | null;
  llms_txt: string | null;
  theme: Record<string, unknown>;
  template_id: string | null;
  template_slug: string | null;
  default_meta_title: string | null;
  default_meta_description: string | null;
  google_analytics_id: string | null;
  social_links: Record<string, string> | null;
  status: "draft" | "published";
}

export interface CompanySettings {
  name: string;
  trading_name: string | null;
  phone: string | null;
  email: string | null;
  website: string | null;
  address_line1: string | null;
  address_line2: string | null;
  city: string | null;
  county: string | null;
  postcode: string | null;
  service_area: string | null;
  coverage_radius_miles: number | null;
  gas_safe_number: string | null;
  oftec_number: string | null;
  logo_url: string | null;
  rates_url?: string | null;
  trading_terms_url?: string | null;
  website_closure_notice_enabled?: boolean | null;
  website_closure_notice_message?: string | null;
  website_closure_notice_start_date?: string | null;
  website_closure_notice_end_date?: string | null;
}

export interface PlatformAnnouncement {
  id: string;
  title: string;
  body: string;
  severity: string;
  starts_at: string;
  ends_at: string | null;
}

export interface BookingSettingsPublic {
  is_enabled: boolean;
}

export interface ServiceCatalogueWebsiteRate {
  id: string;
  name: string;
  default_price: number | null;
  booking_duration_minutes: number | null;
  online_booking_enabled?: boolean | null;
  website_service_description: string | null;
  website_service_badge: string | null;
  website_service_price_text: string | null;
  website_service_cta_text: string | null;
  website_service_cta_url: string | null;
  website_service_display_order: number | null;
}

export interface SiteData {
  website: Website;
  pages: SitePage[];
  blog_posts: BlogPost[];
  testimonials: Testimonial[];
  gallery: GalleryItem[];
  company: CompanySettings | null;
  booking?: BookingSettingsPublic | null;
  service_catalogue?: ServiceCatalogueWebsiteRate[];
  platform_announcements?: PlatformAnnouncement[];
  review_config?: {
    google_review_url: string | null;
    source: "google" | "testimonials" | "none";
  };
}

function apiHeaders(): Record<string, string> {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (RENDERER_SECRET) {
    headers["x-renderer-secret"] = RENDERER_SECRET;
  }
  return headers;
}

/**
 * Fetch all site data by website ID (no domain required).
 * Used by the /preview/[websiteId] route — returns draft pages too.
 */
export async function getSiteByWebsiteId(websiteId: string, previewToken: string): Promise<SiteData | null> {
  try {
    const res = await fetch(
      `${API_BASE}/api/public/website/preview-data/${encodeURIComponent(websiteId)}`,
      {
        headers: { ...apiHeaders(), "x-preview-token": previewToken },
        // Always fresh — this is a live preview
        cache: "no-store",
      },
    );

    if (res.status === 404) return null;
    if (!res.ok) {
      console.error(`[renderer] getSiteByWebsiteId(${websiteId}) → ${res.status}`);
      return null;
    }

    return res.json() as Promise<SiteData>;
  } catch (err) {
    console.error(`[renderer] getSiteByWebsiteId error:`, err);
    return null;
  }
}

/**
 * Fetch all site data for a domain.
 * Returns null if the domain is not found or not active.
 */
export async function getSiteByDomain(domain: string): Promise<SiteData | null> {
  try {
    const normalizedDomain = String(domain || "").toLowerCase();
    const res = await fetch(
      `${API_BASE}/api/public/website/by-domain/${encodeURIComponent(normalizedDomain)}`,
      {
        headers: apiHeaders(),
        next: {
          revalidate: liveRevalidateSeconds(),
          tags: [`site-domain:${normalizedDomain}`],
        },
      },
    );

    if (res.status === 404) return null;
    if (!res.ok) {
      console.error(`[renderer] getSiteByDomain(${normalizedDomain}) → ${res.status}`);
      return null;
    }

    return res.json() as Promise<SiteData>;
  } catch (err) {
    console.error(`[renderer] getSiteByDomain error:`, err);
    return null;
  }
}

/**
 * Fetch blocks for a page by ID, regardless of publish status.
 * Used in the /preview/[websiteId] route.
 */
export async function getPreviewBlocksByPageId(pageId: string, previewToken: string): Promise<SiteBlock[]> {
  try {
    const res = await fetch(
      `${API_BASE}/api/public/website/preview-blocks/${encodeURIComponent(pageId)}`,
      {
        headers: { ...apiHeaders(), "x-preview-token": previewToken },
        cache: "no-store",
      },
    );
    if (!res.ok) throw new Error(`Preview blocks request failed: ${res.status}`);
    return res.json() as Promise<SiteBlock[]>;
  } catch (error) {
    console.error("[renderer] Failed to load preview blocks:", error);
    throw error;
  }
}

/**
 * Fetch a single page's blocks.
 * Returns null if the page is not found or not published.
 */
export async function getPageBySlug(
  websiteId: string,
  slug: string,
): Promise<(SitePage & { blocks: SiteBlock[] }) | null> {
  try {
    const normalizedWebsiteId = String(websiteId || "");
    const normalizedSlug = String(slug || "");
    const res = await fetch(
      `${API_BASE}/api/public/website/pages/${encodeURIComponent(normalizedWebsiteId)}/${encodeURIComponent(normalizedSlug)}`,
      {
        headers: apiHeaders(),
        next: {
          revalidate: liveRevalidateSeconds(),
          tags: [`site-website:${normalizedWebsiteId}`],
        },
      },
    );

    if (res.status === 404) return null;
    if (!res.ok) return null;

    return res.json() as Promise<SitePage & { blocks: SiteBlock[] }>;
  } catch {
    return null;
  }
}

/**
 * Submit a form on the public website.
 * Called client-side from contact forms.
 */
export async function submitForm(
  formId: string,
  data: Record<string, unknown>,
): Promise<{ ok: boolean; error?: string }> {
  try {
    const res = await fetch(`${API_BASE}/api/website/forms/${formId}/submissions`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ data }),
    });

    const json = await res.json() as { ok?: boolean; error?: string };

    if (!res.ok) return { ok: false, error: json.error || "Submission failed" };
    return { ok: true };
  } catch {
    return { ok: false, error: "Network error. Please try again." };
  }
}

/**
 * Submit a website contact form by website ID.
 * The API resolves (or creates) the active contact form internally.
 */
export async function submitWebsiteForm(
  websiteId: string,
  data: Record<string, unknown>,
): Promise<{ ok: boolean; error?: string }> {
  try {
    const res = await fetch(`${API_BASE}/api/public/website/forms/website/${websiteId}/submissions`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ data }),
    });

    const json = await res.json() as { ok?: boolean; error?: string };

    if (!res.ok) return { ok: false, error: json.error || "Submission failed" };
    return { ok: true };
  } catch {
    return { ok: false, error: "Network error. Please try again." };
  }
}

/**
 * Look up UK addresses for a postcode on the public website contact form.
 * Returns an empty list if lookup is unavailable or not configured.
 */
export interface PostcodeAddress {
  line_1?: string;
  line_2?: string;
  post_town?: string;
  county?: string;
  postcode?: string;
  display: string;
}

export async function lookupWebsitePostcode(
  websiteId: string,
  postcode: string,
): Promise<{ addresses: PostcodeAddress[]; error?: string; available: boolean }> {
  try {
    const res = await fetch(`${API_BASE}/api/public/website/${encodeURIComponent(websiteId)}/postcode-lookup`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ postcode }),
    });
    const json = await res.json().catch(() => ({})) as { addresses?: PostcodeAddress[]; error?: string; available?: boolean };
    // 402/404 with available:false means the tenant isn't entitled — hide the widget.
    if (json.available === false) return { addresses: [], error: json.error, available: false };
    if (!res.ok) return { addresses: [], error: json.error || "No addresses found", available: true };
    return { addresses: json.addresses ?? [], available: true };
  } catch {
    return { addresses: [], error: "Lookup unavailable", available: true };
  }
}

/**
 * Upload photos for a form submission.
 * Returns an array of public URLs, or an empty array on failure.
 */
export async function uploadFormPhotos(
  formId: string,
  files: File[],
): Promise<string[]> {
  try {
    const body = new FormData();
    for (const file of files) body.append("photos", file);
    const res = await fetch(`${API_BASE}/api/public/website/forms/${formId}/upload-photos`, {
      method: "POST",
      body,
    });
    if (!res.ok) return [];
    const json = await res.json() as { urls?: string[] };
    return json.urls ?? [];
  } catch {
    return [];
  }
}
