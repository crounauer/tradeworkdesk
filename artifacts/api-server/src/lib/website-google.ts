import { decryptToken } from "./accounting/crypto";
import { isEncryptionConfigured } from "./accounting/crypto";
import { supabaseAdmin as db } from "./supabase";

export const googleWebsiteScopes = {
  analytics: "https://www.googleapis.com/auth/analytics.readonly",
  search_console: "https://www.googleapis.com/auth/webmasters.readonly",
} as const;
export type GoogleWebsiteProvider = keyof typeof googleWebsiteScopes;

export function googleWebsiteProvider(value: unknown): GoogleWebsiteProvider | null {
  return value === "analytics" || value === "search_console" ? value : null;
}

export function googleWebsiteConfig() {
  const clientId = process.env.GOOGLE_WEBSITE_CLIENT_ID;
  const clientSecret = process.env.GOOGLE_WEBSITE_CLIENT_SECRET;
  const appUrl = process.env.APP_URL;
  if (!clientId || !clientSecret || !appUrl || !isEncryptionConfigured()) {
    throw new Error("Google website integration is not configured. Contact your administrator.");
  }
  const parsed = new URL(appUrl);
  if (parsed.protocol !== "https:" && parsed.hostname !== "localhost") {
    throw new Error("Google website integration requires an HTTPS APP_URL.");
  }
  return { clientId, clientSecret, origin: parsed.origin, redirectUri: `${parsed.origin}/api/website/google/callback` };
}

export async function websiteForTenant(tenantId: string): Promise<string> {
  const { data, error } = await db.from("websites").select("id").eq("tenant_id", tenantId).maybeSingle();
  if (error) throw new Error(`Could not load website: ${error.message}`);
  if (!data) throw new Error("Create a website before connecting Google.");
  return String(data.id);
}

export async function googleRequest(url: string, init?: RequestInit): Promise<unknown> {
  const response = await fetch(url, { ...init, signal: AbortSignal.timeout(15_000) });
  if (!response.ok) throw new Error(`Google request failed (HTTP ${response.status}). Reconnect if access has expired.`);
  return response.json();
}

export async function googleWebsiteAccessToken(refreshToken: string): Promise<string> {
  const { clientId, clientSecret } = googleWebsiteConfig();
  const result = await googleRequest("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: clientId, client_secret: clientSecret, refresh_token: decryptToken(refreshToken), grant_type: "refresh_token" }),
  }) as { access_token?: string };
  if (!result.access_token) throw new Error("Google did not return an access token. Reconnect your account.");
  return result.access_token;
}

export async function loadGoogleWebsiteConnection(tenantId: string, websiteId: string, provider: GoogleWebsiteProvider) {
  const { data, error } = await db.from("website_google_connections").select("id, refresh_token, selected_property, updated_at")
    .eq("tenant_id", tenantId).eq("website_id", websiteId).eq("provider", provider).maybeSingle();
  if (error) throw new Error(`Could not load connection: ${error.message}`);
  if (!data) throw new Error("Connect this Google account first.");
  return data as { id: string; refresh_token: string; selected_property: string | null; updated_at: string };
}

export type GoogleWebsiteProperty = { id: string; name: string };
export async function listGoogleWebsiteProperties(provider: GoogleWebsiteProvider, token: string): Promise<GoogleWebsiteProperty[]> {
  const headers = { Authorization: `Bearer ${token}` };
  if (provider === "search_console") {
    const result = await googleRequest("https://www.googleapis.com/webmasters/v3/sites", { headers }) as {
      siteEntry?: Array<{ siteUrl?: string; permissionLevel?: string }>;
    };
    return (result.siteEntry || [])
      .filter((site) => site.siteUrl && site.permissionLevel !== "siteUnverifiedUser")
      .map((site) => ({ id: site.siteUrl!, name: site.siteUrl! }));
  }
  const properties: GoogleWebsiteProperty[] = [];
  let pageToken = "";
  let pages = 0;
  do {
    if (++pages > 20) throw new Error("Too many Google Analytics property pages.");
    const url = new URL("https://analyticsadmin.googleapis.com/v1beta/accountSummaries");
    url.searchParams.set("pageSize", "200");
    if (pageToken) url.searchParams.set("pageToken", pageToken);
    const result = await googleRequest(url.toString(), { headers }) as {
      accountSummaries?: Array<{ propertySummaries?: Array<{ property?: string; displayName?: string }> }>;
      nextPageToken?: string;
    };
    for (const account of result.accountSummaries || []) {
      for (const property of account.propertySummaries || []) {
        if (property.property && /^properties\/\d+$/.test(property.property)) {
          properties.push({ id: property.property, name: property.displayName || property.property });
        }
      }
    }
    pageToken = result.nextPageToken || "";
    if (properties.length > 2000) throw new Error("Too many Google Analytics properties to display.");
  } while (pageToken);
  return properties;
}

export async function googlePropertyMatchesWebsite(provider: GoogleWebsiteProvider, property: string, token: string, tenantId: string, websiteId: string): Promise<boolean> {
  const { data, error } = await db.from("website_domains").select("domain")
    .eq("tenant_id", tenantId).eq("website_id", websiteId).eq("is_active", true);
  if (error) throw new Error(`Could not load website domains: ${error.message}`);
  const domains = new Set((data || []).map((row: { domain: string }) => row.domain.toLowerCase()));
  if (!domains.size) return false;
  if (provider === "search_console") {
    try {
      const url = new URL(property);
      return (url.protocol === "https:" || url.protocol === "http:") &&
        url.pathname === "/" && !url.search && !url.hash && domains.has(url.hostname.toLowerCase());
    } catch {
      return false;
    }
  }
  if (!/^properties\/\d+$/.test(property)) return false;
  let pageToken = "";
  let count = 0;
  let pages = 0;
  do {
    if (++pages > 20) throw new Error("Too many Google Analytics data streams.");
    const url = new URL(`https://analyticsadmin.googleapis.com/v1beta/${property}/dataStreams`);
    url.searchParams.set("pageSize", "200");
    if (pageToken) url.searchParams.set("pageToken", pageToken);
    const result = await googleRequest(url.toString(), { headers: { Authorization: `Bearer ${token}` } }) as {
      dataStreams?: Array<{ type?: string; webStreamData?: { defaultUri?: string } }>;
      nextPageToken?: string;
    };
    for (const stream of result.dataStreams || []) {
      if (stream.type !== "WEB_DATA_STREAM" || !stream.webStreamData?.defaultUri) return false;
      try {
        if (!domains.has(new URL(stream.webStreamData.defaultUri).hostname.toLowerCase())) return false;
      } catch {
        return false;
      }
      count++;
    }
    pageToken = result.nextPageToken || "";
  } while (pageToken);
  return count > 0;
}
