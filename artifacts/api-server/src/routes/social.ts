import { Router, type IRouter } from "express";
import crypto from "crypto";
import multer from "multer";
import { requireAuth, requireTenant, requireRole, requirePlanFeature, type AuthenticatedRequest } from "../middlewares/auth";
import { supabaseAdmin } from "../lib/supabase";
import { decryptCredentials, encryptCredentials } from "../lib/social-crypto";
import { dispatchPost } from "../lib/social-platforms";
import {
  beginSocialDeliveryAttempt,
  markSocialDeliveryAttemptFailed,
  markSocialDeliveryAttemptSucceeded,
} from "../lib/social-delivery-attempts";
import {
  allocateSuggestionCreditValues,
  allocateSuggestionCreditShares,
  generatePostSuggestions,
  generateSocialImage,
  splitCreditBalance,
  type SuggestionItem,
} from "../lib/social-ai";
import { hasActiveAddon, addAddonCreditsAmount, deductAddonCreditsAmount, getAddonCredits } from "../lib/tenant-limits";
import { aiCostToCredits } from "../lib/blog-ai";
import {
  SOCIAL_POST_TYPES,
  type SocialPostType,
  buildUtmTaggedUrl,
  listPromotionPages,
  resolvePromotionPageUrl,
} from "../lib/social-website-promotion";
import { generatePlatformFacebookDrafts } from "../lib/platform-social-ai-drafts";
import { INSTAGRAM_GRAPH_VERSION } from "../lib/instagram-graph";
import { fetchGoogleBusinessLocations } from "../lib/google-business";

const SUPPORTED_PLATFORMS = ["x", "facebook", "instagram", "google_business"] as const;
type SupportedPlatform = (typeof SUPPORTED_PLATFORMS)[number];
const SUPPORTED_SOCIAL_CHANNELS = ["x", "facebook", "google_business", "instagram"] as const;

const FACEBOOK_POST_PERMISSIONS = [
  "facebook_post_create",
  "facebook_post_publish",
  "facebook_post_schedule",
  "facebook_post_manage_connections",
] as const;

const FACEBOOK_GRAPH_VERSION = "v19.0";
const FACEBOOK_STATE_TTL_MS = 10 * 60 * 1000;
const X_STATE_TTL_MS = 10 * 60 * 1000;
const GOOGLE_BUSINESS_STATE_TTL_MS = 10 * 60 * 1000;
const INSTAGRAM_STATE_TTL_MS = 10 * 60 * 1000;
const AI_HELPER_FEATURE = "ai_blog_writing";
const AI_HELPER_CONTENT_CREDIT_COST = 10;
const MAX_SOCIAL_SUGGESTION_PROMPT_LENGTH = 500;
const AI_HELPER_IMAGE_CREDIT_COST = aiCostToCredits(0.04);
const socialImageUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 8 * 1024 * 1024 } });
const FACEBOOK_OAUTH_SCOPES = [
  "pages_show_list",
  "pages_read_engagement",
  "pages_manage_posts",
  "business_management",
] as const;
const INSTAGRAM_OAUTH_SCOPES = [
  "pages_show_list",
  "pages_read_engagement",
  "instagram_basic",
  "instagram_content_publish",
  "business_management",
] as const;
const X_OAUTH_SCOPES = ["tweet.read", "tweet.write", "users.read", "offline.access", "media.write"] as const;
const GOOGLE_BUSINESS_OAUTH_SCOPES = [
  "https://www.googleapis.com/auth/business.manage",
] as const;

type FacebookPostPermission = (typeof FACEBOOK_POST_PERMISSIONS)[number];

const FACEBOOK_ROLE_PERMISSIONS: Record<string, Set<FacebookPostPermission>> = {
  admin: new Set(FACEBOOK_POST_PERMISSIONS),
  super_admin: new Set(FACEBOOK_POST_PERMISSIONS),
};

function isSupportedPlatform(p: string): p is SupportedPlatform {
  return (SUPPORTED_PLATFORMS as readonly string[]).includes(p);
}

function normalizeSocialEntityType(value: unknown): "product" | "category" | "article" | null {
  const normalized = String(value || "").trim().toLowerCase();
  return normalized === "product" || normalized === "category" || normalized === "article"
    ? normalized
    : null;
}

function getRequiredEnv(name: string): string {
  const value = String(process.env[name] || "").trim();
  if (!value) throw new Error(`Missing required environment variable: ${name}`);
  return value;
}

function normalizeOrigin(origin: string): string {
  return origin.replace(/\/+$/, "");
}

function getPublicAppOrigin(req: AuthenticatedRequest): string {
  const configured = String(process.env.APP_URL || "").trim();
  if (configured) return normalizeOrigin(configured);

  const forwardedProto = String(req.headers["x-forwarded-proto"] || "").split(",")[0]?.trim();
  const proto = forwardedProto || req.protocol || "https";
  const host = req.get("host") || "localhost:3001";
  return normalizeOrigin(`${proto}://${host}`);
}

function getFacebookCallbackUrl(req: AuthenticatedRequest): string {
  return `${getPublicAppOrigin(req)}/api/admin/social/facebook/callback`;
}

function getInstagramCallbackUrl(req: AuthenticatedRequest): string {
  return `${getPublicAppOrigin(req)}/api/admin/social/instagram/callback`;
}

function getXCallbackUrl(req: AuthenticatedRequest): string {
  return `${getPublicAppOrigin(req)}/api/admin/social/x/callback`;
}

function getGoogleBusinessCallbackUrl(req: AuthenticatedRequest): string {
  return `${getPublicAppOrigin(req)}/api/admin/social/google-business/callback`;
}

function normalizeXHandle(raw: unknown): string {
  const value = String(raw || "").trim().toLowerCase();
  return value.replace(/^@+/, "");
}

function addExpectedXHandleToReturnPath(returnPath: string, expectedHandle: string): string {
  const normalized = normalizeXHandle(expectedHandle);
  if (!normalized) return returnPath;

  const url = new URL(returnPath, "https://local.invalid");
  url.searchParams.set("expected_x_handle", normalized);
  return `${url.pathname}${url.search}`;
}

function readExpectedXHandleFromReturnPath(returnPath: string): string {
  try {
    const url = new URL(returnPath, "https://local.invalid");
    return normalizeXHandle(url.searchParams.get("expected_x_handle"));
  } catch {
    return "";
  }
}

async function resolveAndValidateXOAuth1ProfileName(args: {
  requestedProfileName: string;
  credentials: Record<string, unknown>;
}): Promise<string> {
  const requestedProfileName = String(args.requestedProfileName || "").trim();
  const expectedHandle = normalizeXHandle(requestedProfileName);
  const enforceExpectedHandle = /^[a-z0-9_]{1,15}$/i.test(expectedHandle);
  const tokenType = String(args.credentials.tokenType || "").trim().toLowerCase() || "oauth1";

  let actualUsername = "";
  if (tokenType === "oauth2") {
    const accessToken = String(args.credentials.accessToken || "").trim();
    if (!accessToken) {
      throw new Error("Unable to verify X OAuth2 credentials: missing access token.");
    }

    try {
      const profile = await fetchXProfile(accessToken);
      actualUsername = String(profile.username || "").trim();
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      throw new Error(`Unable to verify X OAuth2 credentials: ${message}`);
    }
  } else {
    const appKey = String(args.credentials.appKey || "").trim();
    const appSecret = String(args.credentials.appSecret || "").trim();
    const accessToken = String(args.credentials.accessToken || "").trim();
    const accessSecret = String(args.credentials.accessSecret || "").trim();

    if (!appKey || !appSecret || !accessToken || !accessSecret) {
      throw new Error("X manual connection requires Consumer Key, Consumer Secret, Access Token, and Access Token Secret.");
    }

    const { TwitterApi } = await import("twitter-api-v2");
    const client = new TwitterApi({ appKey, appSecret, accessToken, accessSecret });

    try {
      const me = await client.v2.me({ "user.fields": ["username", "name"] });
      actualUsername = String(me.data?.username || "").trim();
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      throw new Error(`Unable to verify X OAuth1 credentials: ${message}`);
    }
  }

  if (!actualUsername) {
    throw new Error("Unable to verify X OAuth1 credentials: X API did not return a username.");
  }

  if (enforceExpectedHandle && expectedHandle !== normalizeXHandle(actualUsername)) {
    throw new Error(`Connected X credentials belong to @${actualUsername}, not ${requestedProfileName}. Use tokens for the intended account.`);
  }

  return `@${actualUsername}`;
}

function getScopedRequiredEnv(isPlatformScope: boolean, tenantNames: string[], platformNames: string[]): string {
  const names = isPlatformScope ? platformNames : tenantNames;
  for (const name of names) {
    const value = String(process.env[name] || "").trim();
    if (value) return value;
  }
  throw new Error(`Missing required environment variable: ${names.join(" or ")}`);
}

function getScopedOptionalEnv(isPlatformScope: boolean, tenantNames: string[], platformNames: string[]): string | undefined {
  const names = isPlatformScope ? [...platformNames, ...tenantNames] : tenantNames;
  for (const name of names) {
    const value = String(process.env[name] || "").trim();
    if (value) return value;
  }
  return undefined;
}

function sanitizeReturnPath(raw: unknown): string {
  const fallback = "/admin/social?tab=accounts";
  const value = String(raw || "").trim();
  if (!value.startsWith("/") || value.startsWith("//")) return fallback;
  return value;
}

function sha256(input: string): string {
  return crypto.createHash("sha256").update(input, "utf8").digest("hex");
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (char) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    "\"": "&quot;",
    "'": "&#39;",
  })[char] || char);
}

function renderFacebookPageSelection(args: {
  pages: Array<{ id: string; name: string }>;
  payload: string;
  state: string;
  cancelUrl: string;
  instagram?: boolean;
}): string {
  const pageOptions = args.pages.map((page) => `
    <label class="page">
      <input type="checkbox" name="pageIds" value="${escapeHtml(page.id)}">
      <span>${escapeHtml(page.name)}</span>
    </label>`).join("");

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Choose ${args.instagram ? "Instagram accounts" : "Facebook Pages"} | TradeWorkDesk</title>
  <style>
    body{font:16px system-ui,sans-serif;background:#f5f7fb;color:#172033;margin:0;padding:32px 16px}
    main{max-width:560px;margin:5vh auto;background:white;padding:28px;border-radius:12px;box-shadow:0 4px 24px #17203312}
    h1{font-size:22px;margin:0 0 8px}p{color:#596579;line-height:1.5}
    .page{display:flex;align-items:center;gap:12px;padding:14px;border:1px solid #dce2eb;border-radius:8px;margin:10px 0;cursor:pointer}
    input{width:18px;height:18px;accent-color:#5b5ce2}
    button{width:100%;margin-top:16px;padding:12px;border:0;border-radius:8px;background:#5b5ce2;color:white;font-size:16px;font-weight:600;cursor:pointer}
    a{display:block;text-align:center;margin-top:16px;color:#596579}
  </style>
</head>
<body>
  <main>
    <h1>${args.instagram ? "Choose Instagram accounts to connect" : "Choose the Facebook Page(s) to connect"}</h1>
    <p>${args.instagram ? "Select only the Instagram accounts you want TradeWorkDesk to publish to." : "Select only the business Page(s) you want TradeWorkDesk to publish to. Your personal Facebook profile is not connected."}</p>
    <form method="post" action="/api/admin/social/${args.instagram ? "instagram" : "facebook"}/oauth/select">
      <input type="hidden" name="state" value="${escapeHtml(args.state)}">
      <input type="hidden" name="payload" value="${escapeHtml(args.payload)}">
      ${pageOptions}
      <button type="submit">${args.instagram ? "Connect selected accounts" : "Connect selected Pages"}</button>
    </form>
    <a href="${escapeHtml(args.cancelUrl)}">Cancel</a>
  </main>
</body>
</html>`;
}

async function exchangeFacebookCodeForToken(code: string, redirectUri: string, graphVersion = FACEBOOK_GRAPH_VERSION): Promise<{ accessToken: string; expiresIn: number | null; tokenSource: "long_lived" | "short_lived" }> {
  const appId = getRequiredEnv("META_APP_ID");
  const appSecret = getRequiredEnv("META_APP_SECRET");

  const shortTokenUrl = new URL(`https://graph.facebook.com/${graphVersion}/oauth/access_token`);
  shortTokenUrl.searchParams.set("client_id", appId);
  shortTokenUrl.searchParams.set("client_secret", appSecret);
  shortTokenUrl.searchParams.set("redirect_uri", redirectUri);
  shortTokenUrl.searchParams.set("code", code);

  const shortRes = await fetch(shortTokenUrl.toString());
  if (!shortRes.ok) {
    throw new Error(`Facebook token exchange failed (${shortRes.status})`);
  }

  const shortJson = await shortRes.json() as { access_token?: string; expires_in?: number };
  const shortToken = String(shortJson.access_token || "").trim();
  if (!shortToken) {
    throw new Error("Facebook token exchange did not return an access token");
  }

  const longTokenUrl = new URL(`https://graph.facebook.com/${graphVersion}/oauth/access_token`);
  longTokenUrl.searchParams.set("grant_type", "fb_exchange_token");
  longTokenUrl.searchParams.set("client_id", appId);
  longTokenUrl.searchParams.set("client_secret", appSecret);
  longTokenUrl.searchParams.set("fb_exchange_token", shortToken);

  const longRes = await fetch(longTokenUrl.toString());
  if (longRes.ok) {
    const longJson = await longRes.json() as { access_token?: string; expires_in?: number };
    const longToken = String(longJson.access_token || "").trim();
    if (longToken) {
      return {
        accessToken: longToken,
        expiresIn: typeof longJson.expires_in === "number" ? longJson.expires_in : null,
        tokenSource: "long_lived",
      };
    }
  }

  return {
    accessToken: shortToken,
    expiresIn: typeof shortJson.expires_in === "number" ? shortJson.expires_in : null,
    tokenSource: "short_lived",
  };
}

async function fetchFacebookPages(userAccessToken: string): Promise<Array<{ id: string; name: string; access_token: string }>> {
  const pagesUrl = new URL(`https://graph.facebook.com/${FACEBOOK_GRAPH_VERSION}/me/accounts`);
  pagesUrl.searchParams.set("fields", "id,name,access_token");
  pagesUrl.searchParams.set("access_token", userAccessToken);

  const pagesRes = await fetch(pagesUrl.toString());
  if (!pagesRes.ok) {
    throw new Error(`Failed to fetch Facebook pages (${pagesRes.status})`);
  }

  const pagesJson = await pagesRes.json() as { data?: Array<{ id?: string; name?: string; access_token?: string }> };
  const rows = pagesJson.data || [];
  return rows
    .map((row) => ({
      id: String(row.id || "").trim(),
      name: String(row.name || "").trim(),
      access_token: String(row.access_token || "").trim(),
    }))
    .filter((row) => !!row.id && !!row.name && !!row.access_token);
}

async function fetchInstagramBusinessAccounts(userAccessToken: string): Promise<Array<{
  pageId: string;
  pageName: string;
  pageAccessToken: string;
  instagramBusinessId: string;
  instagramUsername: string;
}>> {
  const pagesUrl = new URL(`https://graph.facebook.com/${INSTAGRAM_GRAPH_VERSION}/me/accounts`);
  pagesUrl.searchParams.set("fields", "id,name,access_token,instagram_business_account{id,username}");
  pagesUrl.searchParams.set("access_token", userAccessToken);

  const rows: Array<{
    id?: string;
    name?: string;
    access_token?: string;
    instagram_business_account?: { id?: string; username?: string };
  }> = [];
  const seenCursors = new Set<string>();
  while (true) {
    const pagesRes = await fetch(pagesUrl.toString());
    if (!pagesRes.ok) {
      throw new Error(`Failed to fetch Instagram-linked pages (${pagesRes.status})`);
    }

    const pagesJson = await pagesRes.json() as {
      data?: typeof rows;
      paging?: { next?: string; cursors?: { after?: string } };
    };
    rows.push(...(pagesJson.data || []));
    if (!pagesJson.paging?.next) break;
    const after = pagesJson.paging.cursors?.after;
    if (!after || seenCursors.has(after)) {
      throw new Error("Unable to paginate Instagram-linked pages");
    }
    seenCursors.add(after);
    pagesUrl.searchParams.set("after", after);
  }
  return rows
    .map((row) => ({
      pageId: String(row.id || "").trim(),
      pageName: String(row.name || "").trim(),
      pageAccessToken: String(row.access_token || "").trim(),
      instagramBusinessId: String(row.instagram_business_account?.id || "").trim(),
      instagramUsername: String(row.instagram_business_account?.username || "").trim(),
    }))
    .filter((row) => !!row.pageId && !!row.pageAccessToken && !!row.instagramBusinessId);
}

async function fetchXProfile(accessToken: string): Promise<{ id: string; username: string; name: string }> {
  const profileRes = await fetch("https://api.twitter.com/2/users/me?user.fields=username,name", {
    headers: {
      Authorization: `Bearer ${accessToken}`,
    },
  });

  if (!profileRes.ok) {
    throw new Error(`Failed to fetch X profile (${profileRes.status})`);
  }

  const profileJson = await profileRes.json() as {
    data?: { id?: string; username?: string; name?: string };
  };

  const id = String(profileJson.data?.id || "").trim();
  const username = String(profileJson.data?.username || "").trim();
  const name = String(profileJson.data?.name || "").trim();
  if (!id || !username) {
    throw new Error("X profile response missing required fields");
  }

  return { id, username, name: name || username };
}

type GoogleBusinessTokenResult = {
  accessToken: string;
  refreshToken: string;
  expiresIn: number | null;
};

async function exchangeGoogleBusinessCodeForTokens(args: {
  code: string;
  redirectUri: string;
  clientId: string;
  clientSecret: string;
}): Promise<GoogleBusinessTokenResult> {
  const tokenRes = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: new URLSearchParams({
      code: args.code,
      client_id: args.clientId,
      client_secret: args.clientSecret,
      redirect_uri: args.redirectUri,
      grant_type: "authorization_code",
    }).toString(),
  });

  if (!tokenRes.ok) {
    const errBody = await tokenRes.text();
    throw new Error(`Google token exchange failed (${tokenRes.status}): ${errBody}`);
  }

  const tokenJson = await tokenRes.json() as {
    access_token?: string;
    refresh_token?: string;
    expires_in?: number;
  };

  const accessToken = String(tokenJson.access_token || "").trim();
  const refreshToken = String(tokenJson.refresh_token || "").trim();

  if (!accessToken || !refreshToken) {
    throw new Error("Google token exchange did not return required tokens");
  }

  return {
    accessToken,
    refreshToken,
    expiresIn: typeof tokenJson.expires_in === "number" ? tokenJson.expires_in : null,
  };
}

function hasFacebookPermission(req: AuthenticatedRequest, permission: FacebookPostPermission): boolean {
  if (!req.userRole) return false;
  return FACEBOOK_ROLE_PERMISSIONS[req.userRole]?.has(permission) ?? false;
}

function isPlatformSocialScope(req: AuthenticatedRequest): boolean {
  return req.userRole === "super_admin";
}

function resolveTenantId(req: AuthenticatedRequest): string | undefined {
  return req.tenantId;
}

function getSocialScopeErrorMessage(req: AuthenticatedRequest): string {
  if (req.userRole === "super_admin") {
    return "Unable to resolve platform marketing social scope";
  }
  return "Unable to resolve social tenant scope";
}

function coercePostType(value: unknown): SocialPostType {
  const raw = String(value || "business");
  return (SOCIAL_POST_TYPES as readonly string[]).includes(raw)
    ? (raw as SocialPostType)
    : "business";
}

function normalizeContentForPlatform(platform: string, content: string): string {
  const text = String(content || "").trim();
  if (platform !== "x" || text.length <= 280) {
    return text;
  }

  const urlMatch = text.match(/\bhttps?:\/\/\S+$/);
  if (!urlMatch) {
    return `${text.slice(0, 277).trimEnd()}...`;
  }

  const url = urlMatch[0];
  const prefix = text.slice(0, urlMatch.index).trimEnd();
  const separator = prefix ? "\n\n" : "";
  const availablePrefixLength = 280 - url.length - separator.length;

  if (availablePrefixLength <= 0) {
    return url.slice(0, 280);
  }

  if (prefix.length <= availablePrefixLength) {
    return `${prefix}${separator}${url}`.trim();
  }

  const clippedPrefix = availablePrefixLength > 3
    ? `${prefix.slice(0, availablePrefixLength - 3).trimEnd()}...`
    : prefix.slice(0, availablePrefixLength);
  return `${clippedPrefix}${separator}${url}`.trim();
}

function ensureXAiContentQuality(content: string, prompt: string): string {
  const normalized = normalizeContentForPlatform("x", content);
  if (normalized.length >= 80) {
    return normalized;
  }

  const promptText = String(prompt || "").trim().replace(/[.!?\s]+$/g, "");
  const seed = promptText || "Keep your boiler running efficiently";
  const enriched = `${seed}. Regular servicing helps prevent breakdowns, improve efficiency, and keep your home comfortable. Book your service today. #BoilerService #HomeMaintenance`;
  return normalizeContentForPlatform("x", enriched);
}

async function isActiveTrialTenant(tenantId: string): Promise<boolean> {
  const { data } = await supabaseAdmin
    .from("tenants")
    .select("status, trial_ends_at")
    .eq("id", tenantId)
    .maybeSingle();

  const status = String((data as { status?: string } | null)?.status || "").toLowerCase();
  const trialEndsAt = (data as { trial_ends_at?: string | null } | null)?.trial_ends_at || null;
  return status === "trial" && !!trialEndsAt && new Date(trialEndsAt).getTime() > Date.now();
}

async function resolveAiHelperAccess(isPlatformScope: boolean, tenantId?: string): Promise<{ enabled: boolean; reason: string | null }> {
  if (isPlatformScope) return { enabled: true, reason: null };
  if (!tenantId) return { enabled: false, reason: "Unable to resolve tenant scope" };

  const [addonActive, trialActive] = await Promise.all([
    hasActiveAddon(tenantId, AI_HELPER_FEATURE),
    isActiveTrialTenant(tenantId),
  ]);

  if (addonActive || trialActive) {
    return { enabled: true, reason: null };
  }

  return {
    enabled: false,
    reason: "AI Helper requires the add-on, or an active free trial.",
  };
}

async function resolveAiHelperCredits(
  isPlatformScope: boolean,
  tenantId?: string,
): Promise<{
  creditsRemaining: number | null;
  trialCreditsRemaining: number | null;
  purchasedCreditsRemaining: number | null;
  bundleSize: number | null;
  bundlePrice: number | null;
}> {
  if (isPlatformScope || !tenantId) {
    return {
      creditsRemaining: null,
      trialCreditsRemaining: null,
      purchasedCreditsRemaining: null,
      bundleSize: null,
      bundlePrice: null,
    };
  }

  const { data: addon, error: addonError } = await supabaseAdmin
    .from("addons")
    .select("id, usage_bundle_size, usage_bundle_price")
    .eq("billing_model", "usage")
    .eq("is_active", true)
    .contains("feature_keys", [AI_HELPER_FEATURE])
    .maybeSingle();

  if (addonError) throw new Error(`Failed to load AI credit package: ${addonError.message}`);

  const addonId = String((addon as { id?: string } | null)?.id || "").trim();
  if (!addonId) {
    return {
      creditsRemaining: 0,
      trialCreditsRemaining: 0,
      purchasedCreditsRemaining: 0,
      bundleSize: null,
      bundlePrice: null,
    };
  }

  const { data: credit, error: creditError } = await supabaseAdmin
    .from("tenant_addon_credits")
    .select("credits_remaining, total_purchased")
    .eq("tenant_id", tenantId)
    .eq("addon_id", addonId)
    .maybeSingle();

  if (creditError) throw new Error(`Failed to load AI credit balance: ${creditError.message}`);

  const creditsRemainingRaw = (credit as { credits_remaining?: number | null } | null)?.credits_remaining;
  const totalPurchasedRaw = (credit as { total_purchased?: number | null } | null)?.total_purchased;
  const bundleSizeRaw = (addon as { usage_bundle_size?: number | null } | null)?.usage_bundle_size;
  const bundlePriceRaw = (addon as { usage_bundle_price?: number | null } | null)?.usage_bundle_price;
  const creditsRemaining = Math.max(0, Number(creditsRemainingRaw || 0));
  const creditBreakdown = splitCreditBalance(creditsRemaining, Number(totalPurchasedRaw || 0));

  return {
    creditsRemaining,
    ...creditBreakdown,
    bundleSize: typeof bundleSizeRaw === "number" ? bundleSizeRaw : null,
    bundlePrice: typeof bundlePriceRaw === "number" ? bundlePriceRaw : null,
  };
}

function sanitizeCampaignValue(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9-_]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 80);
}

function buildWebsitePromotionContent(platform: string, content: string, finalLinkUrl: string | null): string {
  const base = String(content || "").trim();
  if (!finalLinkUrl) return base;

  const lowerPlatform = String(platform || "").toLowerCase();
  if (lowerPlatform === "x" || lowerPlatform === "instagram") {
    if (base.includes(finalLinkUrl)) return base;
    return `${base}\n\n${finalLinkUrl}`.trim();
  }

  return base;
}

async function buildDefaultCampaign(tenantId: string, postType: SocialPostType): Promise<string> {
  const { data: company } = await supabaseAdmin
    .from("company_settings")
    .select("name, trading_name")
    .eq("tenant_id", tenantId)
    .eq("singleton_id", "default")
    .maybeSingle();

  const rawName = String(company?.name || company?.trading_name || "platform");
  const normalizedName = sanitizeCampaignValue(rawName) || "platform";
  const date = new Date().toISOString().slice(0, 10).replace(/-/g, "");
  return `${postType}-${normalizedName}-${date}`;
}

async function resolveDefaultBusinessLinkUrl(tenantId: string): Promise<string | null> {
  const pages = await listPromotionPages(tenantId);
  if (pages.length === 0) return null;

  const publishedWithUrl = pages.filter((page) => page.status === "published" && !!page.pageUrl);
  if (publishedWithUrl.length === 0) return null;

  const homeLike = publishedWithUrl.find((page) => page.pageType === "home")
    || publishedWithUrl.find((page) => {
      const slug = String(page.slug || "").trim().toLowerCase();
      return slug === "" || slug === "home" || slug === "index";
    });

  return homeLike?.pageUrl || publishedWithUrl[0]?.pageUrl || null;
}

async function markSocialSuggestionsHandled(
  suggestionIds: unknown[],
  isPlatformScope: boolean,
  tenantId: string | undefined,
  status: "used" | "scheduled",
): Promise<void> {
  const ids = Array.from(new Set(suggestionIds.map((id) => String(id || "").trim()).filter(Boolean)));
  if (ids.length === 0) return;

  let query = supabaseAdmin
    .from("social_suggestions")
    .update({ status, updated_at: new Date().toISOString() })
    .in("id", ids)
    .eq("is_platform_scope", isPlatformScope)
    .eq("status", "pending");

  if (isPlatformScope) {
    query = query.is("tenant_id", null);
  } else if (tenantId) {
    query = query.eq("tenant_id", tenantId);
  } else {
    throw new Error("Cannot update tenant social suggestions without a tenant");
  }

  const { error } = await query;
  if (error) throw new Error(`Failed to update social suggestions: ${error.message}`);
}

type AutoPostMode = "immediate" | "scheduled";

type AutoPostAccount = {
  id: string;
  platform: string;
  is_active: boolean;
  auto_post: boolean;
  auto_post_requires_approval: boolean;
  auto_post_mode: AutoPostMode;
};

type SavedSocialSuggestion = {
  id: string;
  suggestion_index: number;
  entity_type: string;
  entity_id: string;
  platform: string;
  content: string;
  image_url: string | null;
};

type AutoPostSummary = {
  queuedImmediately: number;
  scheduled: number;
  awaitingApproval: number;
  skipped: number;
  handledSuggestionIds: string[];
  error?: string;
};

async function queueAutoPostSuggestions({
  suggestions,
  generatedSuggestions,
  accounts,
  isPlatformScope,
  tenantId,
  userId,
  canPublish,
  canSchedule,
  initialScheduledFor,
  intervalMinutes,
}: {
  suggestions: SavedSocialSuggestion[];
  generatedSuggestions: Array<{
    platform: string;
    content: string;
    imageUrl?: string;
    entityType: string;
    entityId: string;
  }>;
  accounts: AutoPostAccount[];
  isPlatformScope: boolean;
  tenantId?: string;
  userId?: string;
  canPublish: boolean;
  canSchedule: boolean;
  initialScheduledFor?: Date;
  intervalMinutes?: number;
}): Promise<AutoPostSummary> {
  const summary: AutoPostSummary = {
    queuedImmediately: 0,
    scheduled: 0,
    awaitingApproval: 0,
    skipped: 0,
    handledSuggestionIds: [],
  };
  type AutoPostQueueEntry = {
    saved: SavedSocialSuggestion;
    generated: (typeof generatedSuggestions)[number];
    account: AutoPostAccount;
    scheduledFor: Date;
  };
  const scheduledEntries: AutoPostQueueEntry[] = [];
  const immediateEntries: AutoPostQueueEntry[] = [];
  const now = new Date();

  for (const saved of suggestions) {
    const activeAutoPostAccounts = accounts.filter((account) =>
      account.platform === saved.platform && account.is_active && account.auto_post,
    );
    if (activeAutoPostAccounts.length === 0) continue;
    if (activeAutoPostAccounts.length > 1) {
      summary.skipped += 1;
      continue;
    }

    const account = activeAutoPostAccounts[0];
    if (account.auto_post_requires_approval) {
      summary.awaitingApproval += 1;
      continue;
    }

    const generated = generatedSuggestions[saved.suggestion_index];
    if (!generated || (saved.platform === "instagram" && !saved.image_url)) {
      summary.skipped += 1;
      continue;
    }

    if (account.auto_post_mode === "scheduled") {
      if (!canSchedule) {
        summary.skipped += 1;
        continue;
      }
      if (!initialScheduledFor || intervalMinutes === undefined) {
        throw new Error("Auto-post schedule settings are missing");
      }
      scheduledEntries.push({
        saved,
        generated,
        account,
        scheduledFor: new Date(initialScheduledFor.getTime() + scheduledEntries.length * intervalMinutes * 60 * 1000),
      });
    } else {
      if (!canPublish) {
        summary.skipped += 1;
        continue;
      }
      immediateEntries.push({ saved, generated, account, scheduledFor: now });
    }
  }

  const entries = [...immediateEntries, ...scheduledEntries];
  if (entries.length === 0) return summary;

  const defaultLinkUrl = !isPlatformScope && tenantId
    ? await resolveDefaultBusinessLinkUrl(tenantId)
    : null;
  const campaign = isPlatformScope
    ? `business-tradeworkdesk-${new Date().toISOString().slice(0, 10).replace(/-/g, "")}`
    : await buildDefaultCampaign(tenantId!, "business");
  const rows = entries.map(({ saved, generated, account, scheduledFor }) => {
    const row: Record<string, unknown> = {
      created_by_user_id: userId || null,
      account_id: account.id,
      platform: saved.platform,
      content: normalizeContentForPlatform(saved.platform, generated.content),
      image_url: saved.image_url,
      video_url: null,
      link_url: defaultLinkUrl,
      post_type: "business",
      website_page_id: null,
      website_page_url: null,
      final_link_url: defaultLinkUrl,
      utm_source: saved.platform,
      utm_medium: "social",
      utm_campaign: campaign,
      utm_content: null,
      scheduled_for: scheduledFor.toISOString(),
      status: "scheduled",
      entity_type: normalizeSocialEntityType(saved.entity_type),
      entity_id: saved.entity_id,
    };

    if (!isPlatformScope) row.tenant_id = tenantId;
    return row;
  });

  const { error } = await supabaseAdmin
    .from(isPlatformScope ? "platform_social_posts" : "social_posts")
    .insert(rows);
  if (error) throw new Error(`Failed to queue auto-posts: ${error.message}`);

  summary.queuedImmediately = immediateEntries.length;
  summary.scheduled = scheduledEntries.length;
  summary.handledSuggestionIds = entries.map(({ saved }) => saved.id);
  try {
    await markSocialSuggestionsHandled(summary.handledSuggestionIds, isPlatformScope, tenantId, "scheduled");
  } catch (error) {
    console.error("[social] Auto-posts queued but suggestions could not be marked handled:", error);
    summary.error = "Posts were queued, but some suggestions may still appear for review.";
  }

  return summary;
}

const router: IRouter = Router();

router.post(
  "/admin/social/facebook/oauth/start",
  requireAuth,
  requireTenant,
  requireRole("admin", "super_admin"),
  requirePlanFeature("social_media"),
  async (req: AuthenticatedRequest, res): Promise<void> => {
    if (!hasFacebookPermission(req, "facebook_post_manage_connections")) {
      res.status(403).json({ error: "Insufficient permissions" });
      return;
    }

    try {
      if (!req.userId) {
        res.status(401).json({ error: "Unauthenticated user" });
        return;
      }

      const tenantId = resolveTenantId(req);
      const isPlatformScope = isPlatformSocialScope(req);
      if (!isPlatformScope && !tenantId) {
        res.status(400).json({ error: getSocialScopeErrorMessage(req) });
        return;
      }

      const appId = getRequiredEnv("META_APP_ID");
      const configurationId = getRequiredEnv("META_CONFIGURATION_ID");
      const callbackUrl = getFacebookCallbackUrl(req);
      const returnPath = sanitizeReturnPath(req.body?.returnPath);

      const state = crypto.randomBytes(32).toString("hex");
      const stateHash = sha256(state);
      const expiresAt = new Date(Date.now() + FACEBOOK_STATE_TTL_MS).toISOString();

      const { error: insertError } = await supabaseAdmin
        .from(isPlatformScope ? "platform_facebook_oauth_states" : "facebook_oauth_states")
        .insert(
          isPlatformScope
            ? {
              created_by_user_id: req.userId,
              state_hash: stateHash,
              return_path: returnPath,
              expires_at: expiresAt,
            }
            : {
              tenant_id: tenantId,
              created_by_user_id: req.userId,
              state_hash: stateHash,
              return_path: returnPath,
              expires_at: expiresAt,
            },
        );

      if (insertError) {
        res.status(500).json({ error: insertError.message });
        return;
      }

      const authUrl = new URL(`https://www.facebook.com/${FACEBOOK_GRAPH_VERSION}/dialog/oauth`);
      authUrl.searchParams.set("client_id", appId);
      authUrl.searchParams.set("redirect_uri", callbackUrl);
      authUrl.searchParams.set("state", state);
      authUrl.searchParams.set("response_type", "code");
      authUrl.searchParams.set("scope", FACEBOOK_OAUTH_SCOPES.join(","));
      authUrl.searchParams.set("config_id", configurationId);

      res.json({ authUrl: authUrl.toString(), callbackUrl });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      res.status(500).json({ error: message });
    }
  },
);

router.get(
  "/admin/social/facebook/callback",
  async (req: AuthenticatedRequest, res): Promise<void> => {
    const appOrigin = getPublicAppOrigin(req);
    const fallbackReturnPath = "/admin/social?tab=accounts";
    const fallbackRedirect = (status: string, message?: string) => {
      const url = new URL(fallbackReturnPath, appOrigin);
      url.searchParams.set("facebook_oauth", status);
      if (message) url.searchParams.set("message", message);
      res.redirect(url.toString());
    };

    try {
      const oauthError = String(req.query.error || "").trim();
      const oauthErrorReason = String(req.query.error_reason || "").trim();
      const oauthErrorDescription = String(req.query.error_description || "").trim();
      const state = String(req.query.state || "").trim();
      const code = String(req.query.code || "").trim();

      if (!state) {
        fallbackRedirect("error", "missing_state");
        return;
      }

      const stateHash = sha256(state);
      const nowIso = new Date().toISOString();
      const { data: tenantState, error: tenantStateError } = await supabaseAdmin
        .from("facebook_oauth_states")
        .select("id, tenant_id, return_path, expires_at")
        .eq("state_hash", stateHash)
        .is("used_at", null)
        .gt("expires_at", nowIso)
        .maybeSingle();

      const { data: platformState, error: platformStateError } = await supabaseAdmin
        .from("platform_facebook_oauth_states")
        .select("id, return_path, expires_at")
        .eq("state_hash", stateHash)
        .is("used_at", null)
        .gt("expires_at", nowIso)
        .maybeSingle();

      const pendingState = tenantState || platformState;
      const tenantScopeTenantId = tenantState?.tenant_id || null;
      const isPlatformScope = !!platformState;
      const stateError = tenantStateError || platformStateError;

      if (stateError || !pendingState) {
        fallbackRedirect("error", "invalid_or_expired_state");
        return;
      }

      const returnPath = sanitizeReturnPath(pendingState.return_path);
      const redirectWith = (status: string, message?: string, connectedCount?: number) => {
        const redirectUrl = new URL(returnPath, appOrigin);
        redirectUrl.searchParams.set("facebook_oauth", status);
        if (message) redirectUrl.searchParams.set("message", message);
        if (typeof connectedCount === "number") redirectUrl.searchParams.set("connected", String(connectedCount));
        res.redirect(redirectUrl.toString());
      };

      const consumeState = async () => {
        await supabaseAdmin
          .from(isPlatformScope ? "platform_facebook_oauth_states" : "facebook_oauth_states")
          .update({ used_at: new Date().toISOString() })
          .eq("id", pendingState.id)
          .is("used_at", null);
      };

      if (oauthError) {
        await consumeState();
        const message = oauthErrorDescription || oauthErrorReason || oauthError;
        redirectWith("error", message);
        return;
      }

      if (!code) {
        await consumeState();
        redirectWith("error", "missing_code");
        return;
      }

      const callbackUrl = getFacebookCallbackUrl(req);
      const tokenResult = await exchangeFacebookCodeForToken(code, callbackUrl);
      const pages = await fetchFacebookPages(tokenResult.accessToken);

      if (pages.length === 0) {
        await consumeState();
        redirectWith("error", "no_pages_found");
        return;
      }

      const selectionPayload = encryptCredentials({
        selectionData: JSON.stringify({
          stateHash,
          tenantId: tenantScopeTenantId || "",
          appOrigin,
          returnPath,
          isPlatformScope: String(isPlatformScope),
          tokenSource: tokenResult.tokenSource,
          expiresIn: String(tokenResult.expiresIn || ""),
          pages: JSON.stringify(pages),
        }),
      });
      const cancelUrl = new URL(returnPath, appOrigin).toString();
      res
        .setHeader("Cache-Control", "no-store")
        .type("html")
        .send(renderFacebookPageSelection({
          pages,
          payload: selectionPayload,
          state,
          cancelUrl,
        }));
    } catch (err) {
      const message = err instanceof Error ? err.message : "oauth_callback_failed";
      fallbackRedirect("error", message);
    }
  },
);

router.post(
  "/admin/social/facebook/oauth/select",
  async (req, res): Promise<void> => {
    try {
      const state = String(req.body?.state || "").trim();
      const payload = String(req.body?.payload || "").trim();
      const rawPageIds = req.body?.pageIds;
      const selectedPageIds = [...new Set(
        (Array.isArray(rawPageIds) ? rawPageIds : [rawPageIds])
          .map((id: unknown) => String(id || "").trim())
          .filter(Boolean),
      )];

      if (!state || !payload || selectedPageIds.length === 0) {
        res.status(400).type("text").send("Select at least one Facebook Page, then try again.");
        return;
      }

      const encryptedPayload = decryptCredentials(payload);
      const selectionData = JSON.parse(String(encryptedPayload.selectionData || "")) as {
        stateHash?: string;
        tenantId?: string;
        appOrigin?: string;
        returnPath?: string;
        isPlatformScope?: string;
        tokenSource?: string;
        expiresIn?: string;
        pages?: string;
      };
      const stateHash = sha256(state);
      const isPlatformScope = selectionData.isPlatformScope === "true";

      if (selectionData.stateHash !== stateHash || !selectionData.pages) {
        res.status(400).type("text").send("This Facebook connection has expired. Start again from TradeWorkDesk.");
        return;
      }

      const accountTable = isPlatformScope ? "platform_social_accounts" : "social_accounts";
      const nowIso = new Date().toISOString();
      let pendingStateId: string | null = null;
      let pendingTenantId: string | null = null;
      let stateLookupError: string | null = null;
      if (isPlatformScope) {
        const stateResult = await supabaseAdmin
          .from("platform_facebook_oauth_states")
          .select("id")
          .eq("state_hash", stateHash)
          .is("used_at", null)
          .gt("expires_at", nowIso)
          .maybeSingle();
        pendingStateId = stateResult.data?.id || null;
        stateLookupError = stateResult.error?.message || null;
      } else {
        const stateResult = await supabaseAdmin
          .from("facebook_oauth_states")
          .select("id, tenant_id")
          .eq("state_hash", stateHash)
          .is("used_at", null)
          .gt("expires_at", nowIso)
          .maybeSingle();
        pendingStateId = stateResult.data?.id || null;
        pendingTenantId = stateResult.data?.tenant_id || null;
        stateLookupError = stateResult.error?.message || null;
      }

      if (stateLookupError || !pendingStateId) {
        res.status(400).type("text").send("This Facebook connection has expired or was already used. Start again from TradeWorkDesk.");
        return;
      }

      const tenantId = isPlatformScope ? null : pendingTenantId;
      if ((!isPlatformScope && (!tenantId || tenantId !== selectionData.tenantId)) ||
        (isPlatformScope && selectionData.tenantId)) {
        res.status(400).type("text").send("The Facebook connection scope could not be verified.");
        return;
      }

      const pages = JSON.parse(selectionData.pages) as Array<{
        id: string;
        name: string;
        access_token: string;
      }>;
      const selectedPages = pages.filter((page) => selectedPageIds.includes(page.id));
      if (selectedPages.length !== selectedPageIds.length) {
        res.status(400).type("text").send("The selected Pages could not be verified.");
        return;
      }

      const consumeResult = isPlatformScope
        ? await supabaseAdmin
          .from("platform_facebook_oauth_states")
          .update({ used_at: nowIso })
          .eq("id", pendingStateId)
          .is("used_at", null)
          .select("id")
          .maybeSingle()
        : await supabaseAdmin
          .from("facebook_oauth_states")
          .update({ used_at: nowIso })
          .eq("id", pendingStateId)
          .is("used_at", null)
          .select("id")
          .maybeSingle();
      const consumedState = consumeResult.data;
      const consumeError = consumeResult.error;

      if (consumeError || !consumedState) {
        res.status(400).type("text").send("This Facebook connection has expired or was already used. Start again from TradeWorkDesk.");
        return;
      }

      const expiresIn = Number(selectionData.expiresIn || 0);
      const expiresAt = expiresIn > 0 ? new Date(Date.now() + expiresIn * 1000).toISOString() : null;

      for (const page of selectedPages) {
        const accountPayload = {
          platform: "facebook",
          encrypted_credentials: encryptCredentials({ accessToken: page.access_token }),
          profile_name: page.name,
          page_id: page.id,
          page_name: page.name,
          expires_at: expiresAt,
          is_active: true,
          connection_method: "facebook_oauth",
          token_metadata: {
            type: "facebook_page_access_token",
            oauth_flow: "facebook_login_for_business",
            token_source: selectionData.tokenSource || "long_lived",
            connected_at: new Date().toISOString(),
            user_token_expires_in_seconds: expiresIn || null,
            configuration_id: String(process.env.META_CONFIGURATION_ID || "").trim() || null,
          },
          updated_at: new Date().toISOString(),
        };
        const scopedPayload = isPlatformScope
          ? accountPayload
          : { ...accountPayload, tenant_id: tenantId };

        let findQuery = supabaseAdmin
          .from(accountTable)
          .select("id")
          .eq("platform", "facebook")
          .eq("page_id", page.id)
          .limit(1);

        if (!isPlatformScope) {
          findQuery = findQuery.eq("tenant_id", tenantId);
        }

        const { data: existingAccount, error: findError } = await findQuery.maybeSingle();
        if (findError) throw new Error(findError.message);

        if (existingAccount?.id) {
          let updateQuery = supabaseAdmin
            .from(accountTable)
            .update(scopedPayload)
            .eq("id", existingAccount.id);
          if (!isPlatformScope) updateQuery = updateQuery.eq("tenant_id", tenantId);
          const { error: updateError } = await updateQuery;
          if (updateError) throw new Error(updateError.message);
          continue;
        }

        const { error: insertError } = await supabaseAdmin
          .from(accountTable)
          .insert(scopedPayload);
        if (insertError) throw new Error(insertError.message);
      }

      const returnPath = sanitizeReturnPath(selectionData.returnPath);
      const redirectUrl = new URL(
        returnPath,
        selectionData.appOrigin || "https://tradeworkdesk.co.uk",
      );
      redirectUrl.searchParams.set("facebook_oauth", "success");
      redirectUrl.searchParams.set("connected", String(selectedPages.length));
      res.redirect(303, redirectUrl.toString());
    } catch (err) {
      const message = err instanceof Error ? err.message : "facebook_page_selection_failed";
      res.status(500).type("text").send(`Unable to connect selected Facebook Pages: ${escapeHtml(message)}`);
    }
  },
);

router.delete(
  "/admin/social/facebook/oauth/accounts/:id",
  requireAuth,
  requireTenant,
  requireRole("admin", "super_admin"),
  requirePlanFeature("social_media"),
  async (req: AuthenticatedRequest, res): Promise<void> => {
    if (!hasFacebookPermission(req, "facebook_post_manage_connections")) {
      res.status(403).json({ error: "Insufficient permissions" });
      return;
    }

    const tenantId = resolveTenantId(req);
    const isPlatformScope = isPlatformSocialScope(req);
    if (!isPlatformScope && !tenantId) {
      res.status(400).json({ error: getSocialScopeErrorMessage(req) });
      return;
    }

    const { id } = req.params;
    let deleteQuery = supabaseAdmin
      .from(isPlatformScope ? "platform_social_accounts" : "social_accounts")
      .delete()
      .eq("id", id)
      .eq("platform", "facebook");

    if (!isPlatformScope) {
      deleteQuery = deleteQuery.eq("tenant_id", tenantId!);
    }

    const { error } = await deleteQuery;

    if (error) {
      res.status(404).json({ error: "Facebook account not found" });
      return;
    }

    res.json({ success: true });
  },
);

router.post(
  "/admin/social/instagram/oauth/start",
  requireAuth,
  requireTenant,
  requireRole("admin", "super_admin"),
  requirePlanFeature("social_media"),
  async (req: AuthenticatedRequest, res): Promise<void> => {
    if (!hasFacebookPermission(req, "facebook_post_manage_connections")) {
      res.status(403).json({ error: "Insufficient permissions" });
      return;
    }

    try {
      if (!req.userId) {
        res.status(401).json({ error: "Unauthenticated user" });
        return;
      }

      const tenantId = resolveTenantId(req);
      const isPlatformScope = isPlatformSocialScope(req);
      if (!isPlatformScope && !tenantId) {
        res.status(400).json({ error: getSocialScopeErrorMessage(req) });
        return;
      }

      const appId = getRequiredEnv("META_APP_ID");
      const configurationId = String(process.env.INSTAGRAM_CONFIGURATION_ID || process.env.META_CONFIGURATION_ID || "").trim();
      const callbackUrl = getInstagramCallbackUrl(req);
      const returnPath = sanitizeReturnPath(req.body?.returnPath);

      const state = crypto.randomBytes(32).toString("hex");
      const stateHash = sha256(state);
      const expiresAt = new Date(Date.now() + INSTAGRAM_STATE_TTL_MS).toISOString();

      const { error: insertError } = await supabaseAdmin
        .from(isPlatformScope ? "platform_instagram_oauth_states" : "instagram_oauth_states")
        .insert(
          isPlatformScope
            ? {
              created_by_user_id: req.userId,
              state_hash: stateHash,
              return_path: returnPath,
              expires_at: expiresAt,
            }
            : {
              tenant_id: tenantId,
              created_by_user_id: req.userId,
              state_hash: stateHash,
              return_path: returnPath,
              expires_at: expiresAt,
            },
        );

      if (insertError) {
        res.status(500).json({ error: insertError.message });
        return;
      }

      const authUrl = new URL(`https://www.facebook.com/${INSTAGRAM_GRAPH_VERSION}/dialog/oauth`);
      authUrl.searchParams.set("client_id", appId);
      authUrl.searchParams.set("redirect_uri", callbackUrl);
      authUrl.searchParams.set("state", state);
      authUrl.searchParams.set("response_type", "code");
      authUrl.searchParams.set("scope", INSTAGRAM_OAUTH_SCOPES.join(","));
      if (configurationId) {
        authUrl.searchParams.set("config_id", configurationId);
      }

      res.json({ authUrl: authUrl.toString(), callbackUrl });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      res.status(500).json({ error: message });
    }
  },
);

router.get(
  "/admin/social/instagram/callback",
  async (req: AuthenticatedRequest, res): Promise<void> => {
    const appOrigin = getPublicAppOrigin(req);
    const fallbackReturnPath = "/admin/social?tab=accounts";
    const fallbackRedirect = (status: string, message?: string) => {
      const url = new URL(fallbackReturnPath, appOrigin);
      url.searchParams.set("instagram_oauth", status);
      if (message) url.searchParams.set("message", message);
      res.redirect(url.toString());
    };

    try {
      const oauthError = String(req.query.error || "").trim();
      const oauthErrorReason = String(req.query.error_reason || "").trim();
      const oauthErrorDescription = String(req.query.error_description || "").trim();
      const state = String(req.query.state || "").trim();
      const code = String(req.query.code || "").trim();

      if (!state) {
        fallbackRedirect("error", "missing_state");
        return;
      }

      const stateHash = sha256(state);
      const nowIso = new Date().toISOString();
      const { data: tenantState, error: tenantStateError } = await supabaseAdmin
        .from("instagram_oauth_states")
        .select("id, tenant_id, return_path, expires_at")
        .eq("state_hash", stateHash)
        .is("used_at", null)
        .gt("expires_at", nowIso)
        .maybeSingle();

      const { data: platformState, error: platformStateError } = await supabaseAdmin
        .from("platform_instagram_oauth_states")
        .select("id, return_path, expires_at")
        .eq("state_hash", stateHash)
        .is("used_at", null)
        .gt("expires_at", nowIso)
        .maybeSingle();

      const pendingState = tenantState || platformState;
      const tenantScopeTenantId = tenantState?.tenant_id || null;
      const isPlatformScope = !!platformState;
      const stateError = tenantStateError || platformStateError;

      if (stateError || !pendingState) {
        fallbackRedirect("error", "invalid_or_expired_state");
        return;
      }

      const returnPath = sanitizeReturnPath(pendingState.return_path);
      const redirectWith = (status: string, message?: string, connectedCount?: number) => {
        const redirectUrl = new URL(returnPath, appOrigin);
        redirectUrl.searchParams.set("instagram_oauth", status);
        if (message) redirectUrl.searchParams.set("message", message);
        if (typeof connectedCount === "number") redirectUrl.searchParams.set("connected", String(connectedCount));
        res.redirect(redirectUrl.toString());
      };

      if (oauthError) {
        const { error: consumeError } = await supabaseAdmin
          .from(isPlatformScope ? "platform_instagram_oauth_states" : "instagram_oauth_states")
          .update({ used_at: new Date().toISOString() })
          .eq("id", pendingState.id)
          .is("used_at", null);
        if (consumeError) throw new Error(`Failed to close Instagram connection: ${consumeError.message}`);
        const message = oauthErrorDescription || oauthErrorReason || oauthError;
        redirectWith("error", message);
        return;
      }

      if (!code) {
        redirectWith("error", "missing_code");
        return;
      }

      const callbackUrl = getInstagramCallbackUrl(req);
      const tokenResult = await exchangeFacebookCodeForToken(code, callbackUrl, INSTAGRAM_GRAPH_VERSION);
      const accounts = await fetchInstagramBusinessAccounts(tokenResult.accessToken);

      if (accounts.length === 0) {
        redirectWith("error", "no_instagram_business_accounts_found");
        return;
      }

      const selectionPayload = encryptCredentials({
        selectionData: JSON.stringify({
          stateHash,
          tenantId: tenantScopeTenantId || "",
          appOrigin,
          returnPath,
          isPlatformScope,
          tokenSource: tokenResult.tokenSource,
          expiresAt: tokenResult.expiresIn && tokenResult.expiresIn > 0
            ? new Date(Date.now() + tokenResult.expiresIn * 1000).toISOString()
            : null,
          expiresIn: tokenResult.expiresIn,
          accounts,
        }),
      });
      res
        .setHeader("Cache-Control", "no-store")
        .setHeader("Referrer-Policy", "no-referrer")
        .type("html")
        .send(renderFacebookPageSelection({
          pages: accounts.map((account) => ({
            id: account.instagramBusinessId,
            name: account.instagramUsername ? `@${account.instagramUsername} (${account.pageName})` : account.pageName,
          })),
          payload: selectionPayload,
          state,
          cancelUrl: new URL(returnPath, appOrigin).toString(),
          instagram: true,
        }));
    } catch (err) {
      const message = err instanceof Error ? err.message : "oauth_callback_failed";
      fallbackRedirect("error", message);
    }
  },
);

router.post(
  "/admin/social/instagram/oauth/select",
  async (req, res): Promise<void> => {
    try {
      const state = String(req.body?.state || "").trim();
      const payload = String(req.body?.payload || "").trim();
      const rawIds = req.body?.pageIds;
      const selectedIds = [...new Set(
        (Array.isArray(rawIds) ? rawIds : [rawIds])
          .map((id: unknown) => String(id || "").trim())
          .filter(Boolean),
      )];
      if (!state || !payload || selectedIds.length === 0) {
        res.status(400).type("text").send("Select at least one Instagram account, then try again.");
        return;
      }

      let selection: {
        stateHash: string;
        tenantId: string;
        appOrigin: string;
        returnPath: string;
        isPlatformScope: boolean;
        tokenSource: string;
        expiresAt: string | null;
        expiresIn: number | null;
        accounts: Array<{
          pageId: string;
          pageName: string;
          pageAccessToken: string;
          instagramBusinessId: string;
          instagramUsername: string;
        }>;
      };
      try {
        const encryptedPayload = decryptCredentials(payload);
        selection = JSON.parse(String(encryptedPayload.selectionData || ""));
      } catch {
        console.warn("[instagram-oauth] Invalid account selection payload");
        res.status(400).type("text").send("This Instagram connection is invalid. Start again from TradeWorkDesk.");
        return;
      }
      if (!selection || typeof selection !== "object") {
        res.status(400).type("text").send("This Instagram connection is invalid. Start again from TradeWorkDesk.");
        return;
      }
      const stateHash = sha256(state);
      if (selection.stateHash !== stateHash || !Array.isArray(selection.accounts)) {
        res.status(400).type("text").send("This Instagram connection has expired. Start again from TradeWorkDesk.");
        return;
      }

      const selectedAccounts = selection.accounts.filter((account) => selectedIds.includes(account.instagramBusinessId));
      if (selectedAccounts.length !== selectedIds.length) {
        res.status(400).type("text").send("The selected Instagram accounts could not be verified.");
        return;
      }

      const isPlatformScope = selection.isPlatformScope === true;
      const stateTable = isPlatformScope ? "platform_instagram_oauth_states" : "instagram_oauth_states";
      const nowIso = new Date().toISOString();
      let stateQuery = supabaseAdmin
        .from(stateTable)
        .update({ used_at: nowIso })
        .eq("state_hash", stateHash)
        .is("used_at", null)
        .gt("expires_at", nowIso);
      if (!isPlatformScope) stateQuery = stateQuery.eq("tenant_id", selection.tenantId);
      else if (selection.tenantId) {
        res.status(400).type("text").send("The Instagram connection scope could not be verified.");
        return;
      }
      const { data: consumedState, error: consumeError } = await stateQuery.select("id").maybeSingle();
      if (consumeError) throw new Error(`Failed to confirm Instagram connection: ${consumeError.message}`);
      if (!consumedState) {
        res.status(400).type("text").send("This Instagram connection has expired or was already used. Start again from TradeWorkDesk.");
        return;
      }

      for (const account of selectedAccounts) {
        const encryptedCredentials = encryptCredentials({ accessToken: account.pageAccessToken });
        const tokenMetadata = {
          type: "instagram_page_access_token",
          oauth_flow: "facebook_login_for_business",
          token_source: selection.tokenSource,
          connected_at: new Date().toISOString(),
          user_token_expires_in_seconds: selection.expiresIn,
          configuration_id: String(process.env.INSTAGRAM_CONFIGURATION_ID || process.env.META_CONFIGURATION_ID || "").trim() || null,
        };

        const accountPayload = {
          platform: "instagram",
          encrypted_credentials: encryptedCredentials,
          profile_name: account.instagramUsername || account.pageName,
          page_id: account.pageId,
          page_name: account.pageName,
          instagram_business_id: account.instagramBusinessId,
          expires_at: selection.expiresAt,
          is_active: true,
          connection_method: "instagram_oauth",
          token_metadata: tokenMetadata,
          updated_at: new Date().toISOString(),
        };

        const accountTable = isPlatformScope ? "platform_social_accounts" : "social_accounts";
        const scopedPayload = isPlatformScope
          ? accountPayload
          : { ...accountPayload, tenant_id: selection.tenantId };

        let findQuery = supabaseAdmin
          .from(accountTable)
          .select("id")
          .eq("platform", "instagram")
          .eq("instagram_business_id", account.instagramBusinessId)
          .limit(1);

        if (!isPlatformScope) {
          findQuery = findQuery.eq("tenant_id", selection.tenantId);
        }

        const { data: existingAccount, error: findError } = await findQuery.maybeSingle();

        if (findError) {
          throw new Error(findError.message);
        }

        if (existingAccount?.id) {
          let updateQuery = supabaseAdmin
            .from(accountTable)
            .update(scopedPayload)
            .eq("id", existingAccount.id);

          if (!isPlatformScope) {
            updateQuery = updateQuery.eq("tenant_id", selection.tenantId);
          }

          const { error: updateError } = await updateQuery;

          if (updateError) {
            throw new Error(updateError.message);
          }
          continue;
        }

        const { error: insertError } = await supabaseAdmin
          .from(accountTable)
          .insert(scopedPayload);

        if (insertError) {
          throw new Error(insertError.message);
        }
      }

      const redirectUrl = new URL(sanitizeReturnPath(selection.returnPath), selection.appOrigin);
      redirectUrl.searchParams.set("instagram_oauth", "success");
      redirectUrl.searchParams.set("connected", String(selectedAccounts.length));
      res.redirect(303, redirectUrl.toString());
    } catch (err) {
      console.error("[instagram-oauth] Account selection failed:", err instanceof Error ? err.message : String(err));
      res.status(500).type("text").send("Unable to connect selected Instagram accounts. Some may already be connected; check your accounts before trying again.");
    }
  },
);

router.delete(
  "/admin/social/instagram/oauth/accounts/:id",
  requireAuth,
  requireTenant,
  requireRole("admin", "super_admin"),
  requirePlanFeature("social_media"),
  async (req: AuthenticatedRequest, res): Promise<void> => {
    if (!hasFacebookPermission(req, "facebook_post_manage_connections")) {
      res.status(403).json({ error: "Insufficient permissions" });
      return;
    }

    const tenantId = resolveTenantId(req);
    const isPlatformScope = isPlatformSocialScope(req);
    if (!isPlatformScope && !tenantId) {
      res.status(400).json({ error: getSocialScopeErrorMessage(req) });
      return;
    }

    const { id } = req.params;
    let deleteQuery = supabaseAdmin
      .from(isPlatformScope ? "platform_social_accounts" : "social_accounts")
      .delete()
      .eq("id", id)
      .eq("platform", "instagram");

    if (!isPlatformScope) {
      deleteQuery = deleteQuery.eq("tenant_id", tenantId!);
    }

    const { error } = await deleteQuery;

    if (error) {
      res.status(404).json({ error: "Instagram account not found" });
      return;
    }

    res.json({ success: true });
  },
);

router.post(
  "/admin/social/x/oauth/start",
  requireAuth,
  requireTenant,
  requireRole("admin", "super_admin"),
  requirePlanFeature("social_media"),
  async (req: AuthenticatedRequest, res): Promise<void> => {
    if (!hasFacebookPermission(req, "facebook_post_manage_connections")) {
      res.status(403).json({ error: "Insufficient permissions" });
      return;
    }

    try {
      if (!req.userId) {
        res.status(401).json({ error: "Unauthenticated user" });
        return;
      }

      const tenantId = resolveTenantId(req);
      const isPlatformScope = isPlatformSocialScope(req);
      if (!isPlatformScope && !tenantId) {
        res.status(400).json({ error: getSocialScopeErrorMessage(req) });
        return;
      }

      const authMode = String(req.body?.authMode || "oauth1").trim().toLowerCase();
      const { TwitterApi } = await import("twitter-api-v2");
      const callbackUrl = getXCallbackUrl(req);
      const returnPath = sanitizeReturnPath(req.body?.returnPath);
      const expectedHandle = normalizeXHandle(req.body?.expectedHandle);
      const persistedReturnPath = addExpectedXHandleToReturnPath(returnPath, expectedHandle);
      let stateKey = "";
      let verifierSecret = "";
      let authUrl = "";

      if (authMode === "oauth2") {
        const clientId = getScopedRequiredEnv(
          isPlatformScope,
          ["X_OAUTH_CLIENT_ID"],
          ["PLATFORM_X_OAUTH_CLIENT_ID"],
        );
        const clientSecret = getScopedRequiredEnv(
          isPlatformScope,
          ["X_OAUTH_CLIENT_SECRET"],
          ["PLATFORM_X_OAUTH_CLIENT_SECRET"],
        );

        const client = new TwitterApi({ clientId, clientSecret });
        const authLink = client.generateOAuth2AuthLink(callbackUrl, {
          scope: [...X_OAUTH_SCOPES],
        });
        stateKey = authLink.state;
        verifierSecret = authLink.codeVerifier;
        authUrl = authLink.url;
      } else {
        const appKey = getScopedOptionalEnv(
          isPlatformScope,
          ["X_APP_KEY", "X_OAUTH1_APP_KEY"],
          ["PLATFORM_X_APP_KEY", "PLATFORM_X_OAUTH1_APP_KEY"],
        );
        const appSecret = getScopedOptionalEnv(
          isPlatformScope,
          ["X_APP_SECRET", "X_OAUTH1_APP_SECRET"],
          ["PLATFORM_X_APP_SECRET", "PLATFORM_X_OAUTH1_APP_SECRET"],
        );
        if (!appKey || !appSecret) {
          res.status(500).json({ error: "Missing X OAuth1 app key/secret in environment" });
          return;
        }

        const client = new TwitterApi({ appKey, appSecret });
        const authLink = await client.generateAuthLink(callbackUrl, {
          linkMode: "authorize",
        });
        stateKey = authLink.oauth_token;
        verifierSecret = authLink.oauth_token_secret;
        authUrl = authLink.url;
      }

      const stateHash = sha256(stateKey);
      const expiresAt = new Date(Date.now() + X_STATE_TTL_MS).toISOString();

      const { error: insertError } = await supabaseAdmin
        .from(isPlatformScope ? "platform_x_oauth_states" : "x_oauth_states")
        .insert(
          isPlatformScope
            ? {
              created_by_user_id: req.userId,
              state_hash: stateHash,
              code_verifier: verifierSecret,
              return_path: persistedReturnPath,
              expires_at: expiresAt,
            }
            : {
              tenant_id: tenantId,
              created_by_user_id: req.userId,
              state_hash: stateHash,
              code_verifier: verifierSecret,
              return_path: persistedReturnPath,
              expires_at: expiresAt,
            },
        );

      if (insertError) {
        res.status(500).json({ error: insertError.message });
        return;
      }

      res.json({ authUrl, callbackUrl });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      res.status(500).json({ error: message });
    }
  },
);

router.get(
  "/admin/social/x/callback",
  async (req: AuthenticatedRequest, res): Promise<void> => {
    const appOrigin = getPublicAppOrigin(req);
    const fallbackReturnPath = "/admin/social?tab=accounts";
    const fallbackRedirect = (status: string, message?: string) => {
      const url = new URL(fallbackReturnPath, appOrigin);
      url.searchParams.set("x_oauth", status);
      if (message) url.searchParams.set("message", message);
      res.redirect(url.toString());
    };

    try {
      const oauthError = String(req.query.error || "").trim();
      const oauthErrorDescription = String(req.query.error_description || "").trim();
      const state = String(req.query.state || "").trim();
      const code = String(req.query.code || "").trim();
      const oauthToken = String(req.query.oauth_token || "").trim();
      const oauthVerifier = String(req.query.oauth_verifier || "").trim();
      const oauth1Mode = !!oauthToken && !!oauthVerifier;

      if (!state && !oauth1Mode) {
        fallbackRedirect("error", "missing_state");
        return;
      }

      const stateHash = sha256(oauth1Mode ? oauthToken : state);
      const nowIso = new Date().toISOString();
      const { data: tenantState, error: tenantStateError } = await supabaseAdmin
        .from("x_oauth_states")
        .select("id, tenant_id, code_verifier, return_path, expires_at")
        .eq("state_hash", stateHash)
        .is("used_at", null)
        .gt("expires_at", nowIso)
        .maybeSingle();

      const { data: platformState, error: platformStateError } = await supabaseAdmin
        .from("platform_x_oauth_states")
        .select("id, code_verifier, return_path, expires_at")
        .eq("state_hash", stateHash)
        .is("used_at", null)
        .gt("expires_at", nowIso)
        .maybeSingle();

      const pendingState = tenantState || platformState;
      const tenantScopeTenantId = tenantState?.tenant_id || null;
      const isPlatformScope = !!platformState;
      const stateError = tenantStateError || platformStateError;

      if (stateError || !pendingState) {
        fallbackRedirect("error", "invalid_or_expired_state");
        return;
      }

      const returnPath = sanitizeReturnPath(pendingState.return_path);
      const redirectWith = (status: string, message?: string, connectedCount?: number) => {
        const redirectUrl = new URL(returnPath, appOrigin);
        redirectUrl.searchParams.set("x_oauth", status);
        if (message) redirectUrl.searchParams.set("message", message);
        if (typeof connectedCount === "number") redirectUrl.searchParams.set("connected", String(connectedCount));
        res.redirect(redirectUrl.toString());
      };

      await supabaseAdmin
        .from(isPlatformScope ? "platform_x_oauth_states" : "x_oauth_states")
        .update({ used_at: new Date().toISOString() })
        .eq("id", pendingState.id)
        .is("used_at", null);

      if (oauthError) {
        redirectWith("error", oauthErrorDescription || oauthError);
        return;
      }

      const expectedHandle = readExpectedXHandleFromReturnPath(returnPath);
      const { TwitterApi } = await import("twitter-api-v2");
      let accountPayload: Record<string, unknown>;
      let connectedPageId: string | null = null;
      let connectedPageName: string | null = null;

      if (oauth1Mode) {
        const appKey = getScopedOptionalEnv(
          isPlatformScope,
          ["X_APP_KEY", "X_OAUTH1_APP_KEY"],
          ["PLATFORM_X_APP_KEY", "PLATFORM_X_OAUTH1_APP_KEY"],
        );
        const appSecret = getScopedOptionalEnv(
          isPlatformScope,
          ["X_APP_SECRET", "X_OAUTH1_APP_SECRET"],
          ["PLATFORM_X_APP_SECRET", "PLATFORM_X_OAUTH1_APP_SECRET"],
        );
        if (!appKey || !appSecret) {
          redirectWith("error", "missing_x_oauth1_app_credentials");
          return;
        }

        const oauthTokenSecret = String(pendingState.code_verifier || "").trim();
        if (!oauthTokenSecret) {
          redirectWith("error", "missing_oauth_token_secret");
          return;
        }

        const client = new TwitterApi({ appKey, appSecret, accessToken: oauthToken, accessSecret: oauthTokenSecret });
        const loginResult = await client.login(oauthVerifier);
        const accessToken = String(loginResult.accessToken || "").trim();
        const accessSecret = String(loginResult.accessSecret || "").trim();
        const username = String(loginResult.screenName || "").trim();
        const userId = String(loginResult.userId || "").trim();
        connectedPageId = userId || null;
        connectedPageName = username || null;

        if (!accessToken || !accessSecret || !username) {
          redirectWith("error", "missing_x_oauth1_tokens");
          return;
        }

        if (expectedHandle && normalizeXHandle(username) !== expectedHandle) {
          redirectWith(
            "error",
            `Connected @${username}, but expected @${expectedHandle}. Switch account in X and try again.`,
          );
          return;
        }

        const encryptedCredentials = encryptCredentials({
          tokenType: "oauth1",
          appKey,
          appSecret,
          accessToken,
          accessSecret,
        });

        accountPayload = {
          platform: "x",
          encrypted_credentials: encryptedCredentials,
          profile_name: `@${username}`,
          page_id: userId || null,
          page_name: username,
          expires_at: null,
          is_active: true,
          connection_method: "x_oauth1",
          token_metadata: {
            type: "x_oauth1_user_token",
            oauth_flow: "x_oauth1",
            connected_at: new Date().toISOString(),
          },
          updated_at: new Date().toISOString(),
        };
      } else {
        if (!code) {
          redirectWith("error", "missing_code");
          return;
        }

        const codeVerifier = String(pendingState.code_verifier || "").trim();
        if (!codeVerifier) {
          redirectWith("error", "missing_code_verifier");
          return;
        }

        const clientId = getScopedRequiredEnv(
          isPlatformScope,
          ["X_OAUTH_CLIENT_ID"],
          ["PLATFORM_X_OAUTH_CLIENT_ID"],
        );
        const clientSecret = getScopedRequiredEnv(
          isPlatformScope,
          ["X_OAUTH_CLIENT_SECRET"],
          ["PLATFORM_X_OAUTH_CLIENT_SECRET"],
        );
        const callbackUrl = getXCallbackUrl(req);

        const client = new TwitterApi({ clientId, clientSecret });
        const loginResult = await client.loginWithOAuth2({ code, codeVerifier, redirectUri: callbackUrl });

        const accessToken = String(loginResult.accessToken || "").trim();
        const refreshToken = String(loginResult.refreshToken || "").trim();
        if (!accessToken || !refreshToken) {
          redirectWith("error", "missing_x_tokens");
          return;
        }

        const profile = await fetchXProfile(accessToken);
        connectedPageId = String(profile.id || "").trim() || null;
        connectedPageName = String(profile.username || "").trim() || null;
        if (expectedHandle && normalizeXHandle(profile.username) !== expectedHandle) {
          redirectWith(
            "error",
            `Connected @${profile.username}, but expected @${expectedHandle}. Switch account in X and try again.`,
          );
          return;
        }

        const expiresAt = loginResult.expiresIn && loginResult.expiresIn > 0
          ? new Date(Date.now() + loginResult.expiresIn * 1000).toISOString()
          : null;

        const encryptedCredentials = encryptCredentials({
          tokenType: "oauth2",
          accessToken,
          refreshToken,
        });

        accountPayload = {
          platform: "x",
          encrypted_credentials: encryptedCredentials,
          profile_name: `@${profile.username}`,
          page_id: profile.id,
          page_name: profile.name,
          expires_at: expiresAt,
          is_active: true,
          connection_method: "x_oauth",
          token_metadata: {
            type: "x_oauth2_user_token",
            oauth_flow: "x_oauth2",
            connected_at: new Date().toISOString(),
            expires_in_seconds: loginResult.expiresIn ?? null,
          },
          updated_at: new Date().toISOString(),
        };
      }

      const accountTable = isPlatformScope ? "platform_social_accounts" : "social_accounts";
      const scopedPayload = isPlatformScope
        ? accountPayload
        : { ...accountPayload, tenant_id: tenantScopeTenantId };

      let findQuery = supabaseAdmin
        .from(accountTable)
        .select("id")
        .eq("platform", "x")
        .limit(1);

      if (connectedPageId) {
        findQuery = findQuery.eq("page_id", connectedPageId);
      } else if (connectedPageName) {
        findQuery = findQuery.eq("page_name", connectedPageName);
      }

      if (!isPlatformScope) {
        findQuery = findQuery.eq("tenant_id", tenantScopeTenantId);
      }

      const { data: existingAccount, error: findError } = await findQuery.maybeSingle();
      if (findError) {
        throw new Error(findError.message);
      }

      let activeAccountId = "";

      if (existingAccount?.id) {
        activeAccountId = String(existingAccount.id);
        let updateQuery = supabaseAdmin
          .from(accountTable)
          .update(scopedPayload)
          .eq("id", existingAccount.id);

        if (!isPlatformScope) {
          updateQuery = updateQuery.eq("tenant_id", tenantScopeTenantId);
        }

        const { error: updateError } = await updateQuery;
        if (updateError) {
          throw new Error(updateError.message);
        }
      } else {
        const { data: insertedAccount, error: insertError } = await supabaseAdmin
          .from(accountTable)
          .insert(scopedPayload)
          .select("id")
          .single();
        if (insertError) {
          throw new Error(insertError.message);
        }
        activeAccountId = String(insertedAccount?.id || "");
      }

      if (activeAccountId) {
        let deactivateQuery = supabaseAdmin
          .from(accountTable)
          .update({ is_active: false, updated_at: new Date().toISOString() })
          .eq("platform", "x")
          .neq("id", activeAccountId);

        if (!isPlatformScope) {
          deactivateQuery = deactivateQuery.eq("tenant_id", tenantScopeTenantId);
        }

        await deactivateQuery;
      }

      redirectWith("success", undefined, 1);
    } catch (err) {
      const message = err instanceof Error ? err.message : "oauth_callback_failed";
      fallbackRedirect("error", message);
    }
  },
);

router.delete(
  "/admin/social/x/oauth/accounts/:id",
  requireAuth,
  requireTenant,
  requireRole("admin", "super_admin"),
  requirePlanFeature("social_media"),
  async (req: AuthenticatedRequest, res): Promise<void> => {
    if (!hasFacebookPermission(req, "facebook_post_manage_connections")) {
      res.status(403).json({ error: "Insufficient permissions" });
      return;
    }

    const tenantId = resolveTenantId(req);
    const isPlatformScope = isPlatformSocialScope(req);
    if (!isPlatformScope && !tenantId) {
      res.status(400).json({ error: getSocialScopeErrorMessage(req) });
      return;
    }

    const { id } = req.params;
    let deleteQuery = supabaseAdmin
      .from(isPlatformScope ? "platform_social_accounts" : "social_accounts")
      .delete()
      .eq("id", id)
      .eq("platform", "x");

    if (!isPlatformScope) {
      deleteQuery = deleteQuery.eq("tenant_id", tenantId!);
    }

    const { error } = await deleteQuery;

    if (error) {
      res.status(404).json({ error: "X account not found" });
      return;
    }

    res.json({ success: true });
  },
);

router.post(
  "/admin/social/google-business/oauth/start",
  requireAuth,
  requireTenant,
  requireRole("admin", "super_admin"),
  requirePlanFeature("social_media"),
  async (req: AuthenticatedRequest, res): Promise<void> => {
    if (!hasFacebookPermission(req, "facebook_post_manage_connections")) {
      res.status(403).json({ error: "Insufficient permissions" });
      return;
    }

    try {
      if (!req.userId) {
        res.status(401).json({ error: "Unauthenticated user" });
        return;
      }

      const tenantId = resolveTenantId(req);
      const isPlatformScope = isPlatformSocialScope(req);
      if (!isPlatformScope && !tenantId) {
        res.status(400).json({ error: getSocialScopeErrorMessage(req) });
        return;
      }

      const clientId = getScopedRequiredEnv(
        isPlatformScope,
        ["GOOGLE_BUSINESS_OAUTH_CLIENT_ID", "GOOGLE_BUSINESS_CLIENT_ID"],
        ["PLATFORM_GOOGLE_BUSINESS_OAUTH_CLIENT_ID", "PLATFORM_GOOGLE_BUSINESS_CLIENT_ID"],
      );
      getScopedRequiredEnv(
        isPlatformScope,
        ["GOOGLE_BUSINESS_OAUTH_CLIENT_SECRET", "GOOGLE_BUSINESS_CLIENT_SECRET"],
        ["PLATFORM_GOOGLE_BUSINESS_OAUTH_CLIENT_SECRET", "PLATFORM_GOOGLE_BUSINESS_CLIENT_SECRET"],
      );

      const callbackUrl = getGoogleBusinessCallbackUrl(req);
      const returnPath = sanitizeReturnPath(req.body?.returnPath);
      const state = crypto.randomBytes(32).toString("hex");
      const stateHash = sha256(state);
      const expiresAt = new Date(Date.now() + GOOGLE_BUSINESS_STATE_TTL_MS).toISOString();

      const { error: insertError } = await supabaseAdmin
        .from(isPlatformScope ? "platform_google_business_oauth_states" : "google_business_oauth_states")
        .insert(
          isPlatformScope
            ? {
              created_by_user_id: req.userId,
              state_hash: stateHash,
              return_path: returnPath,
              expires_at: expiresAt,
            }
            : {
              tenant_id: tenantId,
              created_by_user_id: req.userId,
              state_hash: stateHash,
              return_path: returnPath,
              expires_at: expiresAt,
            },
        );

      if (insertError) {
        res.status(500).json({ error: insertError.message });
        return;
      }

      const authUrl = new URL("https://accounts.google.com/o/oauth2/v2/auth");
      authUrl.searchParams.set("client_id", clientId);
      authUrl.searchParams.set("redirect_uri", callbackUrl);
      authUrl.searchParams.set("response_type", "code");
      authUrl.searchParams.set("scope", GOOGLE_BUSINESS_OAUTH_SCOPES.join(" "));
      authUrl.searchParams.set("state", state);
      authUrl.searchParams.set("access_type", "offline");
      authUrl.searchParams.set("prompt", "consent");

      res.json({ authUrl: authUrl.toString(), callbackUrl });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      res.status(500).json({ error: message });
    }
  },
);

router.get(
  "/admin/social/google-business/callback",
  async (req: AuthenticatedRequest, res): Promise<void> => {
    const appOrigin = getPublicAppOrigin(req);
    const fallbackReturnPath = "/admin/social?tab=accounts";
    const fallbackRedirect = (status: string, message?: string) => {
      const url = new URL(fallbackReturnPath, appOrigin);
      url.searchParams.set("google_business_oauth", status);
      if (message) url.searchParams.set("message", message);
      res.redirect(url.toString());
    };

    try {
      const oauthError = String(req.query.error || "").trim();
      const oauthErrorDescription = String(req.query.error_description || "").trim();
      const state = String(req.query.state || "").trim();
      const code = String(req.query.code || "").trim();

      if (!state) {
        fallbackRedirect("error", "missing_state");
        return;
      }

      const stateHash = sha256(state);
      const nowIso = new Date().toISOString();
      const { data: tenantState, error: tenantStateError } = await supabaseAdmin
        .from("google_business_oauth_states")
        .select("id, tenant_id, return_path, expires_at")
        .eq("state_hash", stateHash)
        .is("used_at", null)
        .gt("expires_at", nowIso)
        .maybeSingle();

      const { data: platformState, error: platformStateError } = await supabaseAdmin
        .from("platform_google_business_oauth_states")
        .select("id, return_path, expires_at")
        .eq("state_hash", stateHash)
        .is("used_at", null)
        .gt("expires_at", nowIso)
        .maybeSingle();

      const pendingState = tenantState || platformState;
      const tenantScopeTenantId = tenantState?.tenant_id || null;
      const isPlatformScope = !!platformState;
      const stateError = tenantStateError || platformStateError;

      if (stateError || !pendingState) {
        fallbackRedirect("error", "invalid_or_expired_state");
        return;
      }

      const returnPath = sanitizeReturnPath(pendingState.return_path);
      const redirectWith = (status: string, message?: string, connectedCount?: number) => {
        const redirectUrl = new URL(returnPath, appOrigin);
        redirectUrl.searchParams.set("google_business_oauth", status);
        if (message) redirectUrl.searchParams.set("message", message);
        if (typeof connectedCount === "number") redirectUrl.searchParams.set("connected", String(connectedCount));
        res.redirect(redirectUrl.toString());
      };

      await supabaseAdmin
        .from(isPlatformScope ? "platform_google_business_oauth_states" : "google_business_oauth_states")
        .update({ used_at: new Date().toISOString() })
        .eq("id", pendingState.id)
        .is("used_at", null);

      if (oauthError) {
        redirectWith("error", oauthErrorDescription || oauthError);
        return;
      }

      if (!code) {
        redirectWith("error", "missing_code");
        return;
      }

      const clientId = getScopedRequiredEnv(
        isPlatformScope,
        ["GOOGLE_BUSINESS_OAUTH_CLIENT_ID", "GOOGLE_BUSINESS_CLIENT_ID"],
        ["PLATFORM_GOOGLE_BUSINESS_OAUTH_CLIENT_ID", "PLATFORM_GOOGLE_BUSINESS_CLIENT_ID"],
      );
      const clientSecret = getScopedRequiredEnv(
        isPlatformScope,
        ["GOOGLE_BUSINESS_OAUTH_CLIENT_SECRET", "GOOGLE_BUSINESS_CLIENT_SECRET"],
        ["PLATFORM_GOOGLE_BUSINESS_OAUTH_CLIENT_SECRET", "PLATFORM_GOOGLE_BUSINESS_CLIENT_SECRET"],
      );
      const callbackUrl = getGoogleBusinessCallbackUrl(req);
      const tokenResult = await exchangeGoogleBusinessCodeForTokens({
        code,
        clientId,
        clientSecret,
        redirectUri: callbackUrl,
      });
      const locations = await fetchGoogleBusinessLocations(tokenResult.accessToken);

      if (locations.length === 0) {
        redirectWith("error", "no_business_locations_found");
        return;
      }

      const expiresAt = tokenResult.expiresIn && tokenResult.expiresIn > 0
        ? new Date(Date.now() + tokenResult.expiresIn * 1000).toISOString()
        : null;

      const accountTable = isPlatformScope ? "platform_social_accounts" : "social_accounts";
      let existingAccountsQuery = supabaseAdmin
        .from(accountTable)
        .select("id,page_id,instagram_business_id,is_active")
        .eq("platform", "google_business");

      if (!isPlatformScope) {
        existingAccountsQuery = existingAccountsQuery.eq("tenant_id", tenantScopeTenantId);
      }

      const { data: existingRows, error: existingAccountsError } = await existingAccountsQuery;
      if (existingAccountsError) {
        throw new Error(existingAccountsError.message);
      }

      const existingAccounts = new Map(
        (existingRows || []).map((account) => [
          `${String(account.page_id || "").trim()}:${String(account.instagram_business_id || "").trim()}`,
          account,
        ]),
      );
      const encryptedCredentials = encryptCredentials({
        refreshToken: tokenResult.refreshToken,
      });
      let hasActiveAccount = (existingRows || []).some((account) => account.is_active === true);
      const isFirstConnection = (existingRows || []).length === 0;

      for (const location of locations) {
        const accountPayload = {
          platform: "google_business",
          encrypted_credentials: encryptedCredentials,
          profile_name: location.locationName,
          page_id: location.accountName,
          page_name: location.locationName,
          instagram_business_id: location.locationId,
          expires_at: expiresAt,
          connection_method: "google_business_oauth",
          token_metadata: {
            type: "google_business_refresh_token",
            oauth_flow: "google_business_oauth",
            connected_at: new Date().toISOString(),
            access_token_expires_in_seconds: tokenResult.expiresIn,
          },
          updated_at: new Date().toISOString(),
        };

        const scopedPayload = isPlatformScope
          ? accountPayload
          : { ...accountPayload, tenant_id: tenantScopeTenantId };

        const existingAccount = existingAccounts.get(`${location.accountName}:${location.locationId}`);

        if (existingAccount?.id) {
          let updateQuery = supabaseAdmin
            .from(accountTable)
            .update(scopedPayload)
            .eq("id", existingAccount.id);

          if (!isPlatformScope) {
            updateQuery = updateQuery.eq("tenant_id", tenantScopeTenantId);
          }

          const { error: updateError } = await updateQuery;
          if (updateError) {
            throw new Error(updateError.message);
          }
        } else {
          const isActive = isFirstConnection && !hasActiveAccount;
          hasActiveAccount ||= isActive;
          const { error: insertError } = await supabaseAdmin
            .from(accountTable)
            .insert({ ...scopedPayload, is_active: isActive });
          if (insertError) {
            throw new Error(insertError.message);
          }
        }
      }

      redirectWith("success", undefined, locations.length);
    } catch (err) {
      const message = err instanceof Error ? err.message : "oauth_callback_failed";
      fallbackRedirect("error", message);
    }
  },
);

router.delete(
  "/admin/social/google-business/oauth/accounts/:id",
  requireAuth,
  requireTenant,
  requireRole("admin", "super_admin"),
  requirePlanFeature("social_media"),
  async (req: AuthenticatedRequest, res): Promise<void> => {
    if (!hasFacebookPermission(req, "facebook_post_manage_connections")) {
      res.status(403).json({ error: "Insufficient permissions" });
      return;
    }

    const tenantId = resolveTenantId(req);
    const isPlatformScope = isPlatformSocialScope(req);
    if (!isPlatformScope && !tenantId) {
      res.status(400).json({ error: getSocialScopeErrorMessage(req) });
      return;
    }

    const { id } = req.params;
    let deleteQuery = supabaseAdmin
      .from(isPlatformScope ? "platform_social_accounts" : "social_accounts")
      .delete()
      .eq("id", id)
      .eq("platform", "google_business");

    if (!isPlatformScope) {
      deleteQuery = deleteQuery.eq("tenant_id", tenantId!);
    }

    const { error } = await deleteQuery;

    if (error) {
      res.status(404).json({ error: "Google Business account not found" });
      return;
    }

    res.json({ success: true });
  },
);

router.get(
  "/admin/social/context",
  requireAuth,
  requireTenant,
  requireRole("admin", "super_admin"),
  requirePlanFeature("social_media"),
  async (req: AuthenticatedRequest, res): Promise<void> => {
    const isPlatformScope = isPlatformSocialScope(req);
    const tenantId = resolveTenantId(req);
    const [aiHelper, aiHelperCredits] = await Promise.all([
      resolveAiHelperAccess(isPlatformScope, tenantId),
      resolveAiHelperCredits(isPlatformScope, tenantId),
    ]);

    if (isPlatformSocialScope(req)) {
      res.json({
        tenantId: null,
        scope: "platform_marketing",
        socialChannels: SUPPORTED_SOCIAL_CHANNELS,
        postTypes: SOCIAL_POST_TYPES,
        permissions: FACEBOOK_POST_PERMISSIONS.filter((permission) => hasFacebookPermission(req, permission)),
        aiHelper: {
          ...aiHelper,
          creditsRemaining: aiHelperCredits.creditsRemaining,
          trialCreditsRemaining: aiHelperCredits.trialCreditsRemaining,
          purchasedCreditsRemaining: aiHelperCredits.purchasedCreditsRemaining,
          bundleSize: aiHelperCredits.bundleSize,
          bundlePrice: aiHelperCredits.bundlePrice,
          generationCost: isPlatformScope ? 0 : AI_HELPER_CONTENT_CREDIT_COST,
        },
        websitePromotion: {
          enabled: false,
          disabledMessage: "Website Promotion Post is only available in tenant social workspaces.",
        },
      });
      return;
    }

    if (!tenantId) {
      res.status(400).json({ error: getSocialScopeErrorMessage(req) });
      return;
    }

    const pages = await listPromotionPages(tenantId);
    const availablePromotionPages = pages.filter((p) => p.status === "published" && !!p.pageUrl);

    res.json({
      tenantId,
      scope: req.userRole === "super_admin" ? "platform_marketing" : "tenant_business",
      socialChannels: SUPPORTED_SOCIAL_CHANNELS,
      postTypes: SOCIAL_POST_TYPES,
      permissions: FACEBOOK_POST_PERMISSIONS.filter((permission) => hasFacebookPermission(req, permission)),
      aiHelper: {
        ...aiHelper,
        creditsRemaining: aiHelperCredits.creditsRemaining,
        trialCreditsRemaining: aiHelperCredits.trialCreditsRemaining,
        purchasedCreditsRemaining: aiHelperCredits.purchasedCreditsRemaining,
        bundleSize: aiHelperCredits.bundleSize,
        bundlePrice: aiHelperCredits.bundlePrice,
        generationCost: isPlatformScope ? 0 : AI_HELPER_CONTENT_CREDIT_COST,
      },
      websitePromotion: {
        enabled: availablePromotionPages.length > 0,
        disabledMessage: availablePromotionPages.length === 0
          ? "Website required to use Website Promotion Post"
          : null,
      },
    });
  },
);

router.get(
  "/admin/social/website-pages",
  requireAuth,
  requireTenant,
  requireRole("admin", "super_admin"),
  requirePlanFeature("social_media"),
  async (req: AuthenticatedRequest, res): Promise<void> => {
    if (isPlatformSocialScope(req)) {
      res.json({
        enabled: false,
        disabledMessage: "Website Promotion Post is only available in tenant social workspaces.",
        pages: [],
      });
      return;
    }

    const tenantId = await resolveTenantId(req);
    if (!tenantId) {
      res.status(400).json({ error: getSocialScopeErrorMessage(req) });
      return;
    }

    const pages = await listPromotionPages(tenantId);
    const publishedPages = pages.filter((p) => p.status === "published" && !!p.pageUrl);

    res.json({
      enabled: publishedPages.length > 0,
      disabledMessage: publishedPages.length === 0
        ? "Website required to use Website Promotion Post"
        : null,
      pages: publishedPages,
    });
  },
);

router.get(
  "/admin/social/accounts",
  requireAuth,
  requireTenant,
  requireRole("admin", "super_admin"),
  requirePlanFeature("social_media"),
  async (req: AuthenticatedRequest, res): Promise<void> => {
    if (!hasFacebookPermission(req, "facebook_post_manage_connections")) {
      res.status(403).json({ error: "Insufficient permissions" });
      return;
    }

    const isPlatformScope = isPlatformSocialScope(req);
    const tenantId = resolveTenantId(req);
    if (!isPlatformScope && !tenantId) {
      res.status(400).json({ error: getSocialScopeErrorMessage(req) });
      return;
    }

    let query = supabaseAdmin
      .from(isPlatformScope ? "platform_social_accounts" : "social_accounts")
      .select("id, platform, page_id, page_name, instagram_business_id, profile_name, expires_at, is_active, auto_post, auto_post_requires_approval, auto_post_mode, created_at")
      .order("created_at", { ascending: false });

    if (!isPlatformScope) {
      query = query.eq("tenant_id", tenantId!);
    }

    const { data, error } = await query;

    if (error) {
      res.status(500).json({ error: error.message });
      return;
    }

    res.json(data);
  },
);

router.post(
  "/admin/social/accounts/test-x-credentials",
  requireAuth,
  requireTenant,
  requireRole("admin", "super_admin"),
  requirePlanFeature("social_media"),
  async (req: AuthenticatedRequest, res): Promise<void> => {
    if (!hasFacebookPermission(req, "facebook_post_manage_connections")) {
      res.status(403).json({ error: "Insufficient permissions" });
      return;
    }

    const { profileName, credentials } = req.body as {
      profileName?: unknown;
      credentials?: unknown;
    };

    if (typeof credentials !== "object" || credentials === null || Array.isArray(credentials)) {
      res.status(400).json({ error: "credentials must be an object" });
      return;
    }

    const tokenType = String((credentials as Record<string, unknown>).tokenType || "oauth1").trim().toLowerCase() || "oauth1";
    if (tokenType !== "oauth2") {
      res.status(400).json({ error: "Manual X OAuth1 tokens are disabled. Use Connect X (Login)." });
      return;
    }

    try {
      const resolvedProfileName = await resolveAndValidateXOAuth1ProfileName({
        requestedProfileName: String(profileName || "").trim(),
        credentials: credentials as Record<string, unknown>,
      });

      res.json({ ok: true, profileName: resolvedProfileName });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      res.status(400).json({ error: message });
    }
  },
);

router.post(
  "/admin/social/accounts/:id/test-x-credentials",
  requireAuth,
  requireTenant,
  requireRole("admin", "super_admin"),
  requirePlanFeature("social_media"),
  async (req: AuthenticatedRequest, res): Promise<void> => {
    if (!hasFacebookPermission(req, "facebook_post_manage_connections")) {
      res.status(403).json({ error: "Insufficient permissions" });
      return;
    }

    const { id } = req.params;
    const isPlatformScope = isPlatformSocialScope(req);
    const tenantId = resolveTenantId(req);

    if (!isPlatformScope && !tenantId) {
      res.status(400).json({ error: getSocialScopeErrorMessage(req) });
      return;
    }

    let accountQuery = supabaseAdmin
      .from(isPlatformScope ? "platform_social_accounts" : "social_accounts")
      .select("id, platform, encrypted_credentials")
      .eq("id", id)
      .limit(1);

    if (!isPlatformScope) {
      accountQuery = accountQuery.eq("tenant_id", tenantId!);
    }

    const { data: account } = await accountQuery.maybeSingle();
    if (!account) {
      res.status(404).json({ error: "Account not found" });
      return;
    }

    if (String(account.platform || "") !== "x") {
      res.status(400).json({ error: "This test is only available for X accounts" });
      return;
    }

    try {
      const decrypted = decryptCredentials(String(account.encrypted_credentials || ""));
      const resolvedProfileName = await resolveAndValidateXOAuth1ProfileName({
        requestedProfileName: "",
        credentials: decrypted as Record<string, unknown>,
      });

      res.json({ ok: true, profileName: resolvedProfileName });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      res.status(400).json({ error: message });
    }
  },
);

router.post(
  "/admin/social/accounts",
  requireAuth,
  requireTenant,
  requireRole("admin", "super_admin"),
  requirePlanFeature("social_media"),
  async (req: AuthenticatedRequest, res): Promise<void> => {
    if (!hasFacebookPermission(req, "facebook_post_manage_connections")) {
      res.status(403).json({ error: "Insufficient permissions" });
      return;
    }

    const { platform, credentials, profileName, pageId, pageName, instagramBusinessId } = req.body;
    const isPlatformScope = isPlatformSocialScope(req);
    const tenantId = resolveTenantId(req);

    if (!isPlatformScope && !tenantId) {
      res.status(400).json({ error: getSocialScopeErrorMessage(req) });
      return;
    }

    if (!platform || !credentials || !profileName) {
      res.status(400).json({ error: "platform, credentials, and profileName are required" });
      return;
    }

    if (!isSupportedPlatform(platform)) {
      res.status(400).json({ error: `Platform "${platform}" is not supported. Supported: ${SUPPORTED_PLATFORMS.join(", ")}` });
      return;
    }

    if (platform === "x") {
      res.status(400).json({ error: "Manual X account setup is disabled. Use Connect X (Login)." });
      return;
    }

    const credentialsRecord = credentials as Record<string, unknown>;
    const resolvedProfileName = String(profileName || "").trim();

    const encrypted = encryptCredentials(credentialsRecord as Record<string, string>);

    const payload = {
      platform,
      encrypted_credentials: encrypted,
      profile_name: resolvedProfileName,
      page_id: pageId || null,
      page_name: pageName || null,
      instagram_business_id: instagramBusinessId || null,
    };

    const { data, error } = await supabaseAdmin
      .from(isPlatformScope ? "platform_social_accounts" : "social_accounts")
      .insert(isPlatformScope ? payload : { ...payload, tenant_id: tenantId })
      .select("id, platform, profile_name, page_id, page_name, instagram_business_id, is_active, auto_post, auto_post_requires_approval, auto_post_mode, created_at")
      .single();

    if (error) {
      res.status(500).json({ error: error.message });
      return;
    }

    // Keep exactly one active account per platform in this scope.
    let deactivateQuery = supabaseAdmin
      .from(isPlatformScope ? "platform_social_accounts" : "social_accounts")
      .update({ is_active: false, updated_at: new Date().toISOString() })
      .eq("platform", platform)
      .neq("id", String(data.id));

    if (!isPlatformScope) {
      deactivateQuery = deactivateQuery.eq("tenant_id", tenantId!);
    }

    await deactivateQuery;

    res.json(data);
  },
);

router.patch(
  "/admin/social/accounts/:id",
  requireAuth,
  requireTenant,
  requireRole("admin", "super_admin"),
  requirePlanFeature("social_media"),
  async (req: AuthenticatedRequest, res): Promise<void> => {
    if (!hasFacebookPermission(req, "facebook_post_manage_connections")) {
      res.status(403).json({ error: "Insufficient permissions" });
      return;
    }

    const { id } = req.params;
    const {
      isActive,
      autoPost,
      autoPostRequiresApproval,
      autoPostMode,
      profileName,
      pageId,
      pageName,
      instagramBusinessId,
      credentials,
    } = req.body;
    const isPlatformScope = isPlatformSocialScope(req);
    const tenantId = resolveTenantId(req);
    if (!isPlatformScope && !tenantId) {
      res.status(400).json({ error: getSocialScopeErrorMessage(req) });
      return;
    }

    let existingQuery = supabaseAdmin
      .from(isPlatformScope ? "platform_social_accounts" : "social_accounts")
      .select("id, platform, profile_name, encrypted_credentials")
      .eq("id", id)
      .limit(1);

    if (!isPlatformScope) {
      existingQuery = existingQuery.eq("tenant_id", tenantId!);
    }

    const { data: existingAccount } = await existingQuery.maybeSingle();
    if (!existingAccount) {
      res.status(404).json({ error: "Account not found" });
      return;
    }

    const updates: Record<string, unknown> = { updated_at: new Date().toISOString() };
    if (isActive !== undefined) updates.is_active = isActive;
    if (autoPost !== undefined) updates.auto_post = autoPost;
    if (autoPostRequiresApproval !== undefined) {
      if (typeof autoPostRequiresApproval !== "boolean") {
        res.status(400).json({ error: "autoPostRequiresApproval must be a boolean" });
        return;
      }
      updates.auto_post_requires_approval = autoPostRequiresApproval;
    }
    if (autoPostMode !== undefined) {
      if (autoPostMode !== "immediate" && autoPostMode !== "scheduled") {
        res.status(400).json({ error: "autoPostMode must be immediate or scheduled" });
        return;
      }
      updates.auto_post_mode = autoPostMode;
    }
    if (profileName !== undefined) {
      const trimmed = String(profileName).trim();
      if (!trimmed) {
        res.status(400).json({ error: "profileName cannot be empty" });
        return;
      }
      updates.profile_name = trimmed;
    }
    if (pageId !== undefined) updates.page_id = pageId ? String(pageId).trim() : null;
    if (pageName !== undefined) updates.page_name = pageName ? String(pageName).trim() : null;
    if (instagramBusinessId !== undefined) {
      updates.instagram_business_id = instagramBusinessId ? String(instagramBusinessId).trim() : null;
    }
    if (credentials !== undefined) {
      if (typeof credentials !== "object" || credentials === null || Array.isArray(credentials)) {
        res.status(400).json({ error: "credentials must be an object" });
        return;
      }

      if (String(existingAccount.platform || "") === "x") {
        res.status(400).json({ error: "Manual X credential updates are disabled. Reconnect via Connect X (Login)." });
        return;
      }

      const credentialValues = Object.values(credentials as Record<string, unknown>);
      if (credentialValues.length === 0 || credentialValues.some((value) => !String(value || "").trim())) {
        res.status(400).json({ error: "credentials must include non-empty values" });
        return;
      }

      if (String(existingAccount.platform || "") === "x") {
        const resolvedProfileName = await resolveAndValidateXOAuth1ProfileName({
          requestedProfileName: profileName !== undefined
            ? String(profileName || "")
            : String(existingAccount.profile_name || ""),
          credentials: credentials as Record<string, unknown>,
        });
        updates.profile_name = resolvedProfileName;
      }

      updates.encrypted_credentials = encryptCredentials(credentials as Record<string, string>);
    }

    if (credentials === undefined && profileName !== undefined && String(existingAccount.platform || "") === "x") {
      const decrypted = decryptCredentials(String(existingAccount.encrypted_credentials || ""));
      const resolvedProfileName = await resolveAndValidateXOAuth1ProfileName({
        requestedProfileName: String(profileName || ""),
        credentials: decrypted as Record<string, unknown>,
      });
      updates.profile_name = resolvedProfileName;
    }

    if (isActive === true) {
      let deactivateQuery = supabaseAdmin
        .from(isPlatformScope ? "platform_social_accounts" : "social_accounts")
        .update({ is_active: false, updated_at: new Date().toISOString() })
        .eq("platform", String(existingAccount.platform || ""))
        .neq("id", id);

      if (!isPlatformScope) {
        deactivateQuery = deactivateQuery.eq("tenant_id", tenantId!);
      }

      await deactivateQuery;
    }

    let query = supabaseAdmin
      .from(isPlatformScope ? "platform_social_accounts" : "social_accounts")
      .update(updates)
      .eq("id", id);

    if (!isPlatformScope) {
      query = query.eq("tenant_id", tenantId!);
    }

    const { data, error } = await query
      .select("id, platform, profile_name, page_id, page_name, instagram_business_id, is_active, auto_post")
      .single();

    if (error) {
      res.status(404).json({ error: "Account not found" });
      return;
    }

    res.json(data);
  },
);

router.delete(
  "/admin/social/accounts/:id",
  requireAuth,
  requireTenant,
  requireRole("admin", "super_admin"),
  requirePlanFeature("social_media"),
  async (req: AuthenticatedRequest, res): Promise<void> => {
    if (!hasFacebookPermission(req, "facebook_post_manage_connections")) {
      res.status(403).json({ error: "Insufficient permissions" });
      return;
    }

    const { id } = req.params;
    const isPlatformScope = isPlatformSocialScope(req);
    const tenantId = resolveTenantId(req);
    if (!isPlatformScope && !tenantId) {
      res.status(400).json({ error: getSocialScopeErrorMessage(req) });
      return;
    }

    let query = supabaseAdmin
      .from(isPlatformScope ? "platform_social_accounts" : "social_accounts")
      .delete()
      .eq("id", id);

    if (!isPlatformScope) {
      query = query.eq("tenant_id", tenantId!);
    }

    const { error } = await query;

    if (error) {
      res.status(404).json({ error: "Account not found" });
      return;
    }

    res.json({ success: true });
  },
);

router.get(
  "/admin/social/posts",
  requireAuth,
  requireTenant,
  requireRole("admin", "super_admin"),
  requirePlanFeature("social_media"),
  async (req: AuthenticatedRequest, res): Promise<void> => {
    const { status, platform, page = "1", limit = "20", postType } = req.query as Record<string, string>;
    const isPlatformScope = isPlatformSocialScope(req);
    const tenantId = resolveTenantId(req);
    if (!isPlatformScope && !tenantId) {
      res.status(400).json({ error: getSocialScopeErrorMessage(req) });
      return;
    }
    const pageNum = parseInt(page, 10);
    const limitNum = parseInt(limit, 10);
    const offset = (pageNum - 1) * limitNum;

    let query = supabaseAdmin
      .from(isPlatformScope ? "platform_social_posts" : "social_posts")
      .select("*", { count: "exact" })
      .order("created_at", { ascending: false })
      .range(offset, offset + limitNum - 1);
    if (!isPlatformScope) {
      query = query.eq("tenant_id", tenantId!);
    }
    if (status) query = query.eq("status", status);
    if (platform) query = query.eq("platform", platform);
    if (postType) query = query.eq("post_type", postType);

    const { data, error, count } = await query;

    if (error) {
      res.status(500).json({ error: error.message });
      return;
    }

    res.json({ posts: data, total: count ?? 0 });
  },
);

router.post(
  "/admin/social/post",
  requireAuth,
  requireTenant,
  requireRole("admin", "super_admin"),
  requirePlanFeature("social_media"),
  async (req: AuthenticatedRequest, res): Promise<void> => {
    if (!hasFacebookPermission(req, "facebook_post_create")) {
      res.status(403).json({ error: "Insufficient permissions" });
      return;
    }

    const {
      platform,
      content,
      imageUrl,
      videoUrl,
      linkUrl,
      scheduledFor,
      postType: rawPostType,
      websitePageId,
      utmSource,
      utmMedium,
      utmCampaign,
      utmContent,
      suggestionId,
    } = req.body;
    const isPlatformScope = isPlatformSocialScope(req);
    const tenantId = resolveTenantId(req);

    if (!isPlatformScope && !tenantId) {
      res.status(400).json({ error: getSocialScopeErrorMessage(req) });
      return;
    }

    if (!platform || !content) {
      res.status(400).json({ error: "platform and content are required" });
      return;
    }

    if (!isSupportedPlatform(platform)) {
      res.status(400).json({ error: `Platform "${platform}" is not supported. Supported: ${SUPPORTED_PLATFORMS.join(", ")}` });
      return;
    }

    const scheduledDate = scheduledFor ? new Date(scheduledFor) : null;
    if (scheduledDate && (Number.isNaN(scheduledDate.getTime()) || scheduledDate.getTime() <= Date.now())) {
      res.status(400).json({ error: "scheduledFor must be a valid future datetime" });
      return;
    }

    const postType = coercePostType(rawPostType);

    let activeAccountQuery = supabaseAdmin
      .from(isPlatformScope ? "platform_social_accounts" : "social_accounts")
      .select("id")
      .eq("platform", platform)
      .eq("is_active", true)
      .limit(2);

    if (!isPlatformScope) {
      activeAccountQuery = activeAccountQuery.eq("tenant_id", tenantId!);
    }

    const { data: activeAccounts, error: activeAccountError } = await activeAccountQuery;
    if (activeAccountError) {
      res.status(500).json({ error: activeAccountError.message });
      return;
    }

    if (!activeAccounts || activeAccounts.length === 0) {
      res.status(400).json({ error: `No active ${platform} account connected` });
      return;
    }

    if (activeAccounts.length > 1) {
      res.status(400).json({ error: `Multiple active ${platform} accounts found. Keep only one active account for this platform before publishing.` });
      return;
    }

    const selectedAccountId = String(activeAccounts[0].id || "").trim();
    if (!selectedAccountId) {
      res.status(500).json({ error: `Failed to resolve active ${platform} account` });
      return;
    }

    const isScheduled = !!scheduledDate;

    if (isScheduled && !hasFacebookPermission(req, "facebook_post_schedule")) {
      res.status(403).json({ error: "Insufficient permissions" });
      return;
    }
    if (!isScheduled && !hasFacebookPermission(req, "facebook_post_publish")) {
      res.status(403).json({ error: "Insufficient permissions" });
      return;
    }

    const campaignDefault = isPlatformScope
      ? `${postType}-tradeworkdesk-${new Date().toISOString().slice(0, 10).replace(/-/g, "")}`
      : await buildDefaultCampaign(tenantId!, postType);
    const normalizedUtm = {
      source: String(utmSource || "facebook").trim() || "facebook",
      medium: String(utmMedium || "social").trim() || "social",
      campaign: String(utmCampaign || campaignDefault).trim() || campaignDefault,
      content: utmContent ? String(utmContent).trim() : null,
    };

    let resolvedWebsitePageId: string | null = null;
    let resolvedWebsitePageUrl: string | null = null;
    let finalLinkUrl: string | null = linkUrl ? String(linkUrl) : null;

    if (postType === "website_promotion" && isPlatformScope) {
      res.status(400).json({ error: "Website Promotion Post is not available in superadmin social workspace" });
      return;
    }

    if (postType === "website_promotion") {
      if (!websitePageId) {
        res.status(400).json({ error: "websitePageId is required for Website Promotion Post" });
        return;
      }

      const page = await resolvePromotionPageUrl({
        tenantId: tenantId!,
        websitePageId: String(websitePageId),
        requirePublished: true,
      });

      resolvedWebsitePageId = page.pageId;
      resolvedWebsitePageUrl = page.pageUrl;
      finalLinkUrl = buildUtmTaggedUrl(page.pageUrl, normalizedUtm);
    }

    if (postType === "business" && !finalLinkUrl && !isPlatformScope) {
      finalLinkUrl = await resolveDefaultBusinessLinkUrl(tenantId!);
    }

    const finalContent = postType === "website_promotion"
      ? buildWebsitePromotionContent(platform, String(content || ""), finalLinkUrl)
      : String(content || "").trim();
    const normalizedContent = normalizeContentForPlatform(platform, finalContent);

    const { data: post, error: insertError } = await supabaseAdmin
      .from(isPlatformScope ? "platform_social_posts" : "social_posts")
      .insert(isPlatformScope
        ? {
          created_by_user_id: req.userId || null,
          platform,
          content: normalizedContent,
          image_url: imageUrl || null,
          video_url: videoUrl || null,
          account_id: selectedAccountId,
          link_url: finalLinkUrl,
          post_type: postType,
          website_page_id: resolvedWebsitePageId,
          website_page_url: resolvedWebsitePageUrl,
          final_link_url: finalLinkUrl,
          utm_source: normalizedUtm.source,
          utm_medium: normalizedUtm.medium,
          utm_campaign: normalizedUtm.campaign,
          utm_content: normalizedUtm.content,
          scheduled_for: scheduledDate ? scheduledDate.toISOString() : null,
          status: isScheduled ? "scheduled" : "draft",
        }
        : {
          tenant_id: tenantId,
          created_by_user_id: req.userId || null,
          platform,
          content: normalizedContent,
          image_url: imageUrl || null,
          video_url: videoUrl || null,
          account_id: selectedAccountId,
          link_url: finalLinkUrl,
          post_type: postType,
          website_page_id: resolvedWebsitePageId,
          website_page_url: resolvedWebsitePageUrl,
          final_link_url: finalLinkUrl,
          utm_source: normalizedUtm.source,
          utm_medium: normalizedUtm.medium,
          utm_campaign: normalizedUtm.campaign,
          utm_content: normalizedUtm.content,
          scheduled_for: scheduledDate ? scheduledDate.toISOString() : null,
          status: isScheduled ? "scheduled" : "draft",
        })
      .select()
      .single();

    if (insertError || !post) {
      res.status(500).json({ error: insertError?.message ?? "Failed to create post" });
      return;
    }

    if (!isScheduled) {
      let accountQuery = supabaseAdmin
        .from(isPlatformScope ? "platform_social_accounts" : "social_accounts")
        .select("*")
        .eq("id", selectedAccountId)
        .eq("is_active", true)
        .limit(1);

      if (!isPlatformScope) {
        accountQuery = accountQuery.eq("tenant_id", tenantId!);
      }

      const { data: account } = await accountQuery.single();

      if (!account) {
        await supabaseAdmin
          .from(isPlatformScope ? "platform_social_posts" : "social_posts")
          .update({ status: "failed", error: `No active ${platform} account found`, updated_at: new Date().toISOString() })
          .eq("id", post.id);
        res.status(400).json({ error: `No active ${platform} account connected` });
        return;
      }

      let attempt = null;
      try {
        attempt = await beginSocialDeliveryAttempt({
          post,
          account,
          scope: {
            isPlatformScope,
            tenantId: tenantId || null,
            createdByUserId: req.userId || null,
          },
          triggerSource: "manual",
        });

        const result = await dispatchPost(post, account);
        await markSocialDeliveryAttemptSucceeded({ attempt, result });
        const { data: updated } = await supabaseAdmin
          .from(isPlatformScope ? "platform_social_posts" : "social_posts")
          .update({
            status: "posted",
            post_id: result.postId || null,
            post_url: result.postUrl || null,
            updated_at: new Date().toISOString(),
          })
          .eq("id", post.id)
          .select()
          .single();
        if (suggestionId) {
          try {
            await markSocialSuggestionsHandled([suggestionId], isPlatformScope, tenantId, "used");
          } catch (suggestionError) {
            console.error("[social] Failed to mark suggestion as used:", suggestionError);
          }
        }
        res.json(updated);
        return;
      } catch (err) {
        await markSocialDeliveryAttemptFailed({ attempt, err });
        const message = err instanceof Error ? err.message : String(err);
        await supabaseAdmin
          .from(isPlatformScope ? "platform_social_posts" : "social_posts")
          .update({ status: "failed", error: message, updated_at: new Date().toISOString() })
          .eq("id", post.id);
        res.status(500).json({ error: message });
        return;
      }
    }

    if (suggestionId) {
      try {
        await markSocialSuggestionsHandled([suggestionId], isPlatformScope, tenantId, "scheduled");
      } catch (suggestionError) {
        console.error("[social] Failed to mark suggestion as scheduled:", suggestionError);
      }
    }

    res.json(post);
  },
);

router.get(
  "/admin/social/posts/:id/delivery-attempts",
  requireAuth,
  requireTenant,
  requireRole("admin", "super_admin"),
  requirePlanFeature("social_media"),
  async (req: AuthenticatedRequest, res): Promise<void> => {
    const { id } = req.params;
    const isPlatformScope = isPlatformSocialScope(req);
    const tenantId = resolveTenantId(req);

    if (!isPlatformScope && !tenantId) {
      res.status(400).json({ error: getSocialScopeErrorMessage(req) });
      return;
    }

    const table = isPlatformScope ? "platform_social_posts" : "social_posts";
    let postLookup = supabaseAdmin
      .from(table)
      .select("id")
      .eq("id", id)
      .limit(1);

    if (!isPlatformScope) {
      postLookup = postLookup.eq("tenant_id", tenantId!);
    }

    const { data: postRow } = await postLookup.maybeSingle();
    if (!postRow) {
      res.status(404).json({ error: "Post not found" });
      return;
    }

    let attemptsQuery = supabaseAdmin
      .from("social_post_delivery_attempts")
      .select("id, post_id, tenant_id, account_id, platform, is_platform_scope, trigger_source, correlation_id, attempt_number, request_snapshot, result_snapshot, error_message, error_snapshot, started_at, finished_at, duration_ms")
      .eq("post_id", id)
      .eq("is_platform_scope", isPlatformScope)
      .order("attempt_number", { ascending: false })
      .order("started_at", { ascending: false })
      .limit(25);

    if (!isPlatformScope) {
      attemptsQuery = attemptsQuery.eq("tenant_id", tenantId!);
    }

    const { data: attempts, error } = await attemptsQuery;
    if (error) {
      res.status(500).json({ error: error.message });
      return;
    }

    res.json({ postId: id, isPlatformScope, attempts: attempts || [] });
  },
);

router.post(
  "/admin/social/bulk-schedule",
  requireAuth,
  requireTenant,
  requireRole("admin", "super_admin"),
  requirePlanFeature("social_media"),
  async (req: AuthenticatedRequest, res): Promise<void> => {
    if (!hasFacebookPermission(req, "facebook_post_schedule")) {
      res.status(403).json({ error: "Insufficient permissions" });
      return;
    }

    const { posts, intervalMinutes = 60, initialScheduledFor } = req.body;
    const isPlatformScope = isPlatformSocialScope(req);
    const tenantId = resolveTenantId(req);

    if (!isPlatformScope && !tenantId) {
      res.status(400).json({ error: getSocialScopeErrorMessage(req) });
      return;
    }

    if (!Array.isArray(posts) || posts.length === 0) {
      res.status(400).json({ error: "posts array is required" });
      return;
    }

    const parsedIntervalMinutes = Number(intervalMinutes);
    if (!Number.isFinite(parsedIntervalMinutes) || parsedIntervalMinutes < 1) {
      res.status(400).json({ error: "intervalMinutes must be a positive number" });
      return;
    }

    const initialSchedule = initialScheduledFor ? new Date(String(initialScheduledFor)) : new Date();
    if (Number.isNaN(initialSchedule.getTime())) {
      res.status(400).json({ error: "initialScheduledFor must be a valid datetime" });
      return;
    }
    if (initialScheduledFor && initialSchedule.getTime() <= Date.now()) {
      res.status(400).json({ error: "initialScheduledFor must be in the future" });
      return;
    }

    const rows: Array<Record<string, unknown>> = [];
    for (let i = 0; i < posts.length; i += 1) {
      const p = posts[i] as Record<string, unknown>;
      const postType = coercePostType(p.postType);
      const platform = String(p.platform || "");
      const content = String(p.content || "").trim();
      if (!isSupportedPlatform(platform)) {
        res.status(400).json({ error: `Platform "${platform}" is not supported` });
        return;
      }
      if (!content) {
        res.status(400).json({ error: `Post ${i + 1} content is required` });
        return;
      }
      if (platform === "instagram" && (typeof p.imageUrl !== "string" || !p.imageUrl.trim())) {
        res.status(400).json({ error: `Post ${i + 1}: Instagram requires an image` });
        return;
      }

      const websitePageId = p.websitePageId ? String(p.websitePageId) : null;
      const campaignDefault = isPlatformScope
        ? `${postType}-tradeworkdesk-${new Date().toISOString().slice(0, 10).replace(/-/g, "")}`
        : await buildDefaultCampaign(tenantId!, postType);
      const normalizedUtm = {
        source: String(p.utmSource || "facebook").trim() || "facebook",
        medium: String(p.utmMedium || "social").trim() || "social",
        campaign: String(p.utmCampaign || campaignDefault).trim() || campaignDefault,
        content: p.utmContent ? String(p.utmContent).trim() : null,
      };

      let resolvedWebsitePageId: string | null = null;
      let resolvedWebsitePageUrl: string | null = null;
      let finalLinkUrl: string | null = p.linkUrl ? String(p.linkUrl) : null;

      if (postType === "website_promotion" && isPlatformScope) {
        res.status(400).json({ error: "Website Promotion Post is not available in superadmin social workspace" });
        return;
      }

      if (postType === "website_promotion") {
        if (!websitePageId) {
          res.status(400).json({ error: "websitePageId is required for Website Promotion Post" });
          return;
        }

        const page = await resolvePromotionPageUrl({
          tenantId: tenantId!,
          websitePageId,
          requirePublished: true,
        });
        resolvedWebsitePageId = page.pageId;
        resolvedWebsitePageUrl = page.pageUrl;
        finalLinkUrl = buildUtmTaggedUrl(page.pageUrl, normalizedUtm);
      }

      if (postType === "business" && !finalLinkUrl && !isPlatformScope) {
        finalLinkUrl = await resolveDefaultBusinessLinkUrl(tenantId!);
      }

      const finalContent = postType === "website_promotion"
        ? buildWebsitePromotionContent(platform, content, finalLinkUrl)
        : content;
      const entityType = normalizeSocialEntityType(p.entityType);

      rows.push(isPlatformScope
        ? {
          created_by_user_id: req.userId || null,
          platform,
          content: finalContent,
          image_url: p.imageUrl || null,
          video_url: p.videoUrl || null,
          link_url: finalLinkUrl,
          post_type: postType,
          website_page_id: resolvedWebsitePageId,
          website_page_url: resolvedWebsitePageUrl,
          final_link_url: finalLinkUrl,
          utm_source: normalizedUtm.source,
          utm_medium: normalizedUtm.medium,
          utm_campaign: normalizedUtm.campaign,
          utm_content: normalizedUtm.content,
          scheduled_for: new Date(initialSchedule.getTime() + i * parsedIntervalMinutes * 60 * 1000).toISOString(),
          status: "scheduled",
          entity_type: entityType,
          entity_id: p.entityId || null,
        }
        : {
          tenant_id: tenantId,
          created_by_user_id: req.userId || null,
          platform,
          content: finalContent,
          image_url: p.imageUrl || null,
          video_url: p.videoUrl || null,
          link_url: finalLinkUrl,
          post_type: postType,
          website_page_id: resolvedWebsitePageId,
          website_page_url: resolvedWebsitePageUrl,
          final_link_url: finalLinkUrl,
          utm_source: normalizedUtm.source,
          utm_medium: normalizedUtm.medium,
          utm_campaign: normalizedUtm.campaign,
          utm_content: normalizedUtm.content,
          scheduled_for: new Date(initialSchedule.getTime() + i * parsedIntervalMinutes * 60 * 1000).toISOString(),
          status: "scheduled",
          entity_type: entityType,
          entity_id: p.entityId || null,
        });
    }

    const { data, error } = await supabaseAdmin
      .from(isPlatformScope ? "platform_social_posts" : "social_posts")
      .insert(rows)
      .select();

    if (error) {
      res.status(500).json({ error: error.message });
      return;
    }

    const suggestionIds = posts
      .map((post: unknown) => (post && typeof post === "object" ? (post as Record<string, unknown>).suggestionId : undefined))
      .filter(Boolean);
    if (suggestionIds.length > 0) {
      try {
        await markSocialSuggestionsHandled(suggestionIds, isPlatformScope, tenantId, "scheduled");
      } catch (suggestionError) {
        console.error("[social] Failed to mark bulk-scheduled suggestions:", suggestionError);
      }
    }

    res.json({ scheduled: data?.length ?? 0, posts: data });
  },
);

// The live sitemaps list only towns with real nearby listings, so we never promote noindex pages.
async function pickIndexableTownItems(site: string, count: number): Promise<SuggestionItem[]> {
  const urls: string[] = [];
  for (const country of ["scotland", "england", "ireland"]) {
    try {
      const r = await fetch(`${site}/sitemap-${country}.xml`);
      if (!r.ok) continue;
      const xml = await r.text();
      for (const m of xml.matchAll(/<loc>([^<]*\/find\/[^<]+\/[^<]+)<\/loc>/g)) urls.push(m[1]);
    } catch {
      // Town pages are optional; skip on failure.
    }
  }
  const picked = urls.sort(() => Math.random() - 0.5).slice(0, count);
  return picked.map((url) => {
    const [country, slug] = url.split("/find/")[1].split("/");
    const town = slug.split("-").map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(" ");
    return {
      entityType: "article" as const,
      entityId: `town-${country}-${slug}`,
      title: `Find a heating and plumbing tradesperson in ${town}`,
      description: `Local page for customers in ${town} to find listed heating and plumbing businesses nearby, and for tradespeople in the area to get listed`,
      url,
    };
  });
}

router.get(
  "/admin/social/suggestions",
  requireAuth,
  requireTenant,
  requireRole("admin", "super_admin"),
  requirePlanFeature("social_media"),
  async (req: AuthenticatedRequest, res): Promise<void> => {
    const isPlatformScope = isPlatformSocialScope(req);
    const tenantId = resolveTenantId(req);
    if (!isPlatformScope && !tenantId) {
      res.status(400).json({ error: getSocialScopeErrorMessage(req) });
      return;
    }

    let query = supabaseAdmin
      .from("social_suggestions")
      .select("id, generation_credits_used, entity_type, entity_id, platform, content, image_url, credits_used, credit_value_gbp")
      .eq("is_platform_scope", isPlatformScope)
      .eq("status", "pending")
      .order("suggestion_index", { ascending: true });

    if (isPlatformScope) {
      query = query.is("tenant_id", null);
    } else {
      query = query.eq("tenant_id", tenantId!);
    }

    const [{ data: rows, error }, credits] = await Promise.all([
      query,
      resolveAiHelperCredits(isPlatformScope, tenantId),
    ]);

    if (error) {
      console.error("[social] Failed to load saved suggestions:", error.message);
      res.status(500).json({ error: "Failed to load saved suggestions" });
      return;
    }

    res.json({
      suggestions: (rows ?? []).map((row) => ({
        id: row.id,
        entityType: row.entity_type,
        entityId: row.entity_id,
        platform: row.platform,
        content: row.content,
        ...(row.image_url ? { imageUrl: row.image_url } : {}),
        creditsUsed: Number(row.credits_used || 0),
        ...(row.credit_value_gbp == null ? {} : { creditValueGbp: Number(row.credit_value_gbp) }),
      })),
      credits: {
        ...credits,
        generationCost: isPlatformScope ? 0 : AI_HELPER_CONTENT_CREDIT_COST,
        creditsUsed: Number(rows?.[0]?.generation_credits_used || 0),
      },
    });
  },
);

router.post(
  "/admin/social/suggestions",
  requireAuth,
  requireTenant,
  requireRole("admin", "super_admin"),
  requirePlanFeature("social_media"),
  async (req: AuthenticatedRequest, res): Promise<void> => {
    const isPlatformScope = isPlatformSocialScope(req);
    const tenantId = resolveTenantId(req);
    let reservedCredits = 0;

    try {
      const rawFocusPrompt = req.body?.prompt;
      if (rawFocusPrompt !== undefined && typeof rawFocusPrompt !== "string") {
        res.status(400).json({ error: "prompt must be a string" });
        return;
      }
      const focusPrompt = (rawFocusPrompt || "").trim();
      if (focusPrompt.length > MAX_SOCIAL_SUGGESTION_PROMPT_LENGTH) {
        res.status(400).json({
          error: `prompt must be ${MAX_SOCIAL_SUGGESTION_PROMPT_LENGTH} characters or fewer`,
        });
        return;
      }

      if (!isPlatformScope && !tenantId) {
        res.status(400).json({ error: getSocialScopeErrorMessage(req) });
        return;
      }

      let accountQuery = supabaseAdmin
        .from(isPlatformScope ? "platform_social_accounts" : "social_accounts")
        .select("id, platform, is_active, auto_post, auto_post_requires_approval, auto_post_mode");
      if (!isPlatformScope) {
        accountQuery = accountQuery.eq("tenant_id", tenantId!);
      }

      const { data: accountRows, error: accountError } = await accountQuery;
      if (accountError) {
        res.status(500).json({ error: "Failed to load auto-post settings" });
        return;
      }
      const autoPostAccounts = (accountRows || []) as AutoPostAccount[];
      const activeAutoPostAccounts = autoPostAccounts.filter((account) => account.is_active && account.auto_post);
      const canPublish = hasFacebookPermission(req, "facebook_post_publish");
      const canSchedule = hasFacebookPermission(req, "facebook_post_schedule");
      const needsAutoPostSchedule = activeAutoPostAccounts.some((account) =>
        !account.auto_post_requires_approval
        && account.auto_post_mode === "scheduled"
        && canSchedule,
      );
      let autoPostStart: Date | undefined;
      let autoPostIntervalMinutes: number | undefined;
      if (needsAutoPostSchedule) {
        const schedule = req.body?.autoPostSchedule;
        const initialScheduledFor = new Date(String(schedule?.initialScheduledFor || ""));
        const intervalMinutes = Number(schedule?.intervalMinutes);
        if (
          !schedule
          || Number.isNaN(initialScheduledFor.getTime())
          || initialScheduledFor.getTime() <= Date.now()
          || !Number.isInteger(intervalMinutes)
          || intervalMinutes < 1
        ) {
          res.status(400).json({
            error: "A future auto-post start time and positive interval are required for scheduled auto-posting.",
          });
          return;
        }
        autoPostStart = initialScheduledFor;
        autoPostIntervalMinutes = intervalMinutes;
      }

      if (!isPlatformScope) {
        const aiHelper = await resolveAiHelperAccess(false, tenantId);
        const currentCredits = await resolveAiHelperCredits(false, tenantId);
        if (!aiHelper.enabled) {
          res.status(402).json({ error: aiHelper.reason || "AI Helper is not available", credits: currentCredits });
          return;
        }

        if ((currentCredits.creditsRemaining ?? 0) < AI_HELPER_CONTENT_CREDIT_COST) {
          res.status(402).json({
            error: "Not enough AI credits to generate suggestions. Top up your AI credits and try again.",
            code: "insufficient_ai_credits",
            creditsRequired: AI_HELPER_CONTENT_CREDIT_COST,
            credits: currentCredits,
          });
          return;
        }

        const reserved = await deductAddonCreditsAmount(
          tenantId!,
          AI_HELPER_FEATURE,
          AI_HELPER_CONTENT_CREDIT_COST,
          true,
        );
        if (!reserved) {
          const updatedCredits = await resolveAiHelperCredits(false, tenantId);
          res.status(402).json({
            error: "Not enough AI credits to generate suggestions. Top up your AI credits and try again.",
            code: "insufficient_ai_credits",
            creditsRequired: AI_HELPER_CONTENT_CREDIT_COST,
            credits: updatedCredits,
          });
          return;
        }
        reservedCredits = AI_HELPER_CONTENT_CREDIT_COST;
      }

      const items: SuggestionItem[] = [];

      const recentJobs = isPlatformScope
        ? []
        : (await supabaseAdmin
          .from("jobs")
          .select("id, job_type, status")
          .eq("tenant_id", tenantId)
          .eq("is_active", true)
          .order("created_at", { ascending: false })
          .limit(5)).data;

      for (const job of recentJobs ?? []) {
        items.push({
          entityType: "article",
          entityId: `job-${job.id}`,
          title: `${job.job_type.charAt(0).toUpperCase() + job.job_type.slice(1)} Job ${job.status === "completed" ? "Completed" : "Update"}`,
          description: `Create a general update about a ${job.job_type} job that is ${job.status}. Do not include customer or job identifying details.`,
        });
      }

      const recentCustomers = isPlatformScope
        ? []
        : (await supabaseAdmin
          .from("customers")
          .select("id")
          .eq("tenant_id", tenantId)
          .eq("is_active", true)
          .order("created_at", { ascending: false })
          .limit(3)).data;

      for (const customer of recentCustomers ?? []) {
        items.push({
          entityType: "article",
          entityId: `customer-${customer.id}`,
          title: "Recent customer work",
          description: "Create a general post about completed work for a customer without identifying them or inventing service details.",
        });
      }

      if (items.length === 0 && isPlatformScope) {
        const site = "https://www.tradeworkdesk.co.uk";
        items.push(
          {
            entityType: "product",
            entityId: "page-invoicing",
            title: "Invoicing software for trades",
            description: "Create and send invoices from the job, and take card payments through Stripe",
            url: `${site}/invoicing-software`,
          },
          {
            entityType: "product",
            entityId: "page-scheduling",
            title: "Scheduling and appointment software",
            description: "Book visits, spot clashes with other jobs and leave, and email customers when their annual service is due",
            url: `${site}/scheduling-software`,
          },
          {
            entityType: "product",
            entityId: "page-quoting",
            title: "Quoting software",
            description: "Build and send quotes for gas, oil, heat pump and plumbing work",
            url: `${site}/quoting-software`,
          },
          {
            entityType: "product",
            entityId: "page-job-management",
            title: "Job management software for trades",
            description: "Jobs, customers, certificates and service records in one place. Base Plan is £8.50/month with a 30-day free trial",
            url: `${site}/best-job-management-software-for-trades`,
          },
          {
            entityType: "article",
            entityId: "page-find-tradesperson",
            title: "Find a tradesperson directory",
            description: "Customers can find local heating and plumbing businesses, and tradespeople can be listed",
            url: `${site}/find`,
          },
          ...(await pickIndexableTownItems(site, 3)),
        );
      }

      const requestedPlatforms = Array.isArray(req.body?.platforms)
        ? req.body.platforms.map((platform: unknown) => String(platform || "").trim()).filter(isSupportedPlatform)
        : [];
      const platforms = requestedPlatforms.length > 0
        ? requestedPlatforms
        : Array.from(new Set([
          "x",
          "facebook",
          "instagram",
          ...activeAutoPostAccounts.map((account) => account.platform).filter(isSupportedPlatform),
        ]));
      const suggestions = await generatePostSuggestions(items, platforms, {
        tenantId: isPlatformScope ? undefined : tenantId,
        userId: req.userId || undefined,
        focusPrompt,
      });

      const recentJobIds = (recentJobs ?? []).map((job) => String(job.id || "")).filter(Boolean);
      const photoRows = isPlatformScope || recentJobIds.length === 0
        ? []
        : (await supabaseAdmin
          .from("file_attachments")
          .select("entity_id, storage_path")
          .eq("tenant_id", tenantId)
          .eq("entity_type", "job")
          .in("entity_id", recentJobIds)
          .ilike("file_type", "image/%")
          .order("created_at", { ascending: false })
          .limit(100)).data;

      const photoUrlsByJobId = new Map<string, string[]>();
      for (const photo of photoRows ?? []) {
        const jobId = String((photo as { entity_id?: string | null }).entity_id || "").trim();
        const storagePath = String((photo as { storage_path?: string | null }).storage_path || "").trim();
        if (!jobId || !storagePath) continue;
        const { data } = supabaseAdmin.storage
          .from("service-photos")
          .getPublicUrl(storagePath);
        if (!data.publicUrl) continue;
        const urls = photoUrlsByJobId.get(jobId) || [];
        urls.push(data.publicUrl);
        photoUrlsByJobId.set(jobId, urls);
      }
      const allJobPhotoUrls = Array.from(photoUrlsByJobId.values()).flat();

      const creditsUsed = !isPlatformScope && suggestions.length > 0
        ? AI_HELPER_CONTENT_CREDIT_COST
        : 0;
      if (reservedCredits > creditsUsed && tenantId) {
        const refundAmount = reservedCredits - creditsUsed;
        reservedCredits = 0;
        const refunded = await addAddonCreditsAmount(tenantId, AI_HELPER_FEATURE, refundAmount);
        if (!refunded) {
          throw new Error(`Failed to refund ${refundAmount} reserved AI credits after empty suggestion generation`);
        }
      }

      const credits = await resolveAiHelperCredits(isPlatformScope, tenantId);
      const creditShares = allocateSuggestionCreditShares(creditsUsed, suggestions.length);
      const creditValuesGbp = allocateSuggestionCreditValues(
        creditsUsed,
        suggestions.length,
        credits.bundleSize ?? 0,
        credits.bundlePrice ?? Number.NaN,
      );
      const generationId = crypto.randomUUID();
      const suggestionsWithAssets = suggestions.map((suggestion, index) => {
        const sourceJobId = suggestion.entityId.startsWith("job-")
          ? suggestion.entityId.slice("job-".length)
          : "";
        const sourceJobPhotos = photoUrlsByJobId.get(sourceJobId) || [];
        const availablePhotos = sourceJobPhotos.length > 0 ? sourceJobPhotos : allJobPhotoUrls;
        return {
          ...suggestion,
          ...(availablePhotos.length > 0
            ? { imageUrl: availablePhotos[index % availablePhotos.length] }
            : {}),
          creditsUsed: creditShares[index] ?? 0,
          ...(creditValuesGbp[index] == null ? {} : { creditValueGbp: creditValuesGbp[index] }),
        };
      });
      const rowsToInsert = suggestionsWithAssets.map((suggestion, index) => ({
        tenant_id: isPlatformScope ? null : tenantId,
        is_platform_scope: isPlatformScope,
        generation_id: generationId,
        generation_credits_used: creditsUsed,
        suggestion_index: index,
        entity_type: suggestion.entityType,
        entity_id: suggestion.entityId,
        platform: suggestion.platform,
        content: suggestion.content,
        image_url: suggestion.imageUrl ?? null,
        credits_used: suggestion.creditsUsed,
        credit_value_gbp: suggestion.creditValueGbp ?? null,
        created_by_user_id: req.userId || null,
        status: "pending",
      }));

      let savedSuggestions: Array<{
        id: string;
        suggestion_index: number;
        entity_type: string;
        entity_id: string;
        platform: string;
        content: string;
        image_url: string | null;
        credits_used: number;
        credit_value_gbp: number | null;
      }> = [];
      if (rowsToInsert.length > 0) {
        const { data, error } = await supabaseAdmin
          .from("social_suggestions")
          .insert(rowsToInsert)
          .select("id, suggestion_index, entity_type, entity_id, platform, content, image_url, credits_used, credit_value_gbp");

        if (error || !data) {
          throw new Error(`Failed to save generated suggestions: ${error?.message || "No rows returned"}`);
        }
        savedSuggestions = data;
      }

      let replaceQuery = supabaseAdmin
        .from("social_suggestions")
        .update({ status: "replaced", updated_at: new Date().toISOString() })
        .eq("is_platform_scope", isPlatformScope)
        .eq("status", "pending")
        .neq("generation_id", generationId);
      if (isPlatformScope) {
        replaceQuery = replaceQuery.is("tenant_id", null);
      } else {
        replaceQuery = replaceQuery.eq("tenant_id", tenantId!);
      }

      const { error: replaceError } = await replaceQuery;
      if (replaceError) {
        if (savedSuggestions.length > 0) {
          let cleanupQuery = supabaseAdmin
            .from("social_suggestions")
            .delete()
            .eq("generation_id", generationId)
            .eq("is_platform_scope", isPlatformScope);
          if (isPlatformScope) {
            cleanupQuery = cleanupQuery.is("tenant_id", null);
          } else {
            cleanupQuery = cleanupQuery.eq("tenant_id", tenantId!);
          }
          const { error: cleanupError } = await cleanupQuery;
          if (cleanupError) {
            console.error("[social] Failed to remove uncommitted suggestion batch:", cleanupError.message);
          }
        }
        throw new Error(`Failed to replace previous suggestions: ${replaceError.message}`);
      }

      reservedCredits = 0;
      let autoPostSummary: AutoPostSummary = {
        queuedImmediately: 0,
        scheduled: 0,
        awaitingApproval: 0,
        skipped: 0,
        handledSuggestionIds: [],
      };
      try {
        autoPostSummary = await queueAutoPostSuggestions({
          suggestions: savedSuggestions,
          generatedSuggestions: suggestionsWithAssets,
          accounts: autoPostAccounts,
          isPlatformScope,
          tenantId,
          userId: req.userId,
          canPublish,
          canSchedule,
          initialScheduledFor: autoPostStart,
          intervalMinutes: autoPostIntervalMinutes,
        });
      } catch (autoPostError) {
        console.error("[social] Failed to queue auto-post suggestions:", autoPostError);
        autoPostSummary.error = "Suggestions were saved, but automatic posts could not be queued.";
      }

      const autoHandledIds = new Set(autoPostSummary.handledSuggestionIds);
      const suggestionsForReview = savedSuggestions.filter((suggestion) => !autoHandledIds.has(suggestion.id));
      res.json({
        suggestions: suggestionsForReview.map((suggestion) => ({
          id: suggestion.id,
          entityType: suggestion.entity_type,
          entityId: suggestion.entity_id,
          platform: suggestion.platform,
          content: suggestion.content,
          ...(suggestion.image_url ? { imageUrl: suggestion.image_url } : {}),
          creditsUsed: Number(suggestion.credits_used || 0),
          ...(suggestion.credit_value_gbp == null
            ? {}
            : { creditValueGbp: Number(suggestion.credit_value_gbp) }),
        })),
        autoPost: {
          queuedImmediately: autoPostSummary.queuedImmediately,
          scheduled: autoPostSummary.scheduled,
          awaitingApproval: autoPostSummary.awaitingApproval,
          skipped: autoPostSummary.skipped,
          ...(autoPostSummary.error ? { error: autoPostSummary.error } : {}),
        },
        credits: {
          ...credits,
          generationCost: isPlatformScope ? 0 : AI_HELPER_CONTENT_CREDIT_COST,
          creditsUsed,
        },
      });
    } catch (err) {
      if (reservedCredits > 0 && tenantId) {
        const refundAmount = reservedCredits;
        reservedCredits = 0;
        try {
          const refunded = await addAddonCreditsAmount(tenantId, AI_HELPER_FEATURE, refundAmount);
          if (!refunded) {
            console.error("[social] Failed to refund AI suggestion reservation", tenantId, refundAmount);
          }
        } catch (refundError) {
          console.error("[social] Failed to refund AI suggestion reservation", tenantId, refundError);
        }
      }
      const message = err instanceof Error ? err.message : String(err);
      console.error("[social] Suggestions error:", message);
      res.status(500).json({ error: "Failed to generate suggestions" });
    }
  },
);

router.post(
  "/admin/social/ai-drafts/generate",
  requireAuth,
  requireTenant,
  requireRole("super_admin"),
  requirePlanFeature("social_media"),
  async (req: AuthenticatedRequest, res): Promise<void> => {
    try {
      const result = await generatePlatformFacebookDrafts(req.userId);
      res.json({
        draft: result.draft,
        drafts: result.drafts,
        created: result.created,
        notificationSent: result.notificationSent,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      console.error("[social] Platform AI draft generation failed:", message);
      res.status(500).json({ error: message });
    }
  },
);

router.post(
  "/admin/social/ai-helper",
  requireAuth,
  requireTenant,
  requireRole("admin", "super_admin"),
  requirePlanFeature("social_media"),
  async (req: AuthenticatedRequest, res): Promise<void> => {
    const { prompt, platforms, includeImage = true } = req.body as {
      prompt?: string;
      platforms?: string[];
      includeImage?: boolean;
    };

    if (!prompt || !String(prompt).trim()) {
      res.status(400).json({ error: "prompt is required" });
      return;
    }

    const isPlatformScope = isPlatformSocialScope(req);
    const tenantId = resolveTenantId(req);
    if (!isPlatformScope && !tenantId) {
      res.status(400).json({ error: getSocialScopeErrorMessage(req) });
      return;
    }

    const aiHelper = await resolveAiHelperAccess(isPlatformScope, tenantId);
    if (!aiHelper.enabled) {
      res.status(402).json({ error: aiHelper.reason || "AI Helper is not available" });
      return;
    }

    let creditsRemaining: number | null = null;
    if (!isPlatformScope && tenantId) {
      const creditsToDeduct = AI_HELPER_CONTENT_CREDIT_COST + (includeImage ? AI_HELPER_IMAGE_CREDIT_COST : 0);
      const deducted = await deductAddonCreditsAmount(tenantId, AI_HELPER_FEATURE, creditsToDeduct);
      if (!deducted) {
        const current = await getAddonCredits(tenantId, AI_HELPER_FEATURE);
        res.status(402).json({
          error: "Insufficient AI credits. Please top up to continue.",
          creditsRemaining: current?.credits_remaining ?? 0,
        });
        return;
      }

      const updated = await getAddonCredits(tenantId, AI_HELPER_FEATURE);
      creditsRemaining = updated?.credits_remaining ?? 0;
    }

    const requestedPlatforms = Array.isArray(platforms)
      ? platforms.map((p) => String(p || "").trim()).filter((p): p is SupportedPlatform => isSupportedPlatform(p))
      : [];

    let activePlatforms = requestedPlatforms;
    if (activePlatforms.length === 0) {
      let accountQuery = supabaseAdmin
        .from(isPlatformScope ? "platform_social_accounts" : "social_accounts")
        .select("platform")
        .eq("is_active", true);
      if (!isPlatformScope) {
        accountQuery = accountQuery.eq("tenant_id", tenantId!);
      }

      const { data: accounts } = await accountQuery;
      const unique = new Set<string>();
      for (const row of (accounts || []) as Array<{ platform?: string }>) {
        if (row.platform && isSupportedPlatform(row.platform)) unique.add(row.platform);
      }
      activePlatforms = Array.from(unique) as SupportedPlatform[];
    }

    if (activePlatforms.length === 0) {
      activePlatforms = ["facebook", "instagram", "x", "google_business"];
    }

    const suggestions = await generatePostSuggestions(
      [
        {
          entityType: "article",
          entityId: "ai-helper",
          title: String(prompt).trim(),
          description: "Create a high-performing social post pack for all connected channels",
        },
      ],
      activePlatforms,
      { tenantId: tenantId || undefined, userId: req.userId || undefined },
    );

    const byPlatform: Record<string, string> = {};
    for (const p of activePlatforms) {
      const hit = suggestions.find((s) => s.platform === p)?.content?.trim();
      if (hit) byPlatform[p] = hit;
    }

    if (byPlatform.x) {
      byPlatform.x = ensureXAiContentQuality(byPlatform.x, String(prompt).trim());
    }

    const fallbackContent = byPlatform.facebook || byPlatform.instagram || byPlatform.x || byPlatform.google_business || String(prompt).trim();
    const content = activePlatforms.includes("x")
      ? (byPlatform.x || ensureXAiContentQuality(fallbackContent, String(prompt).trim()))
      : fallbackContent;
    let imageUrl: string | null = null;

    if (includeImage) {
      try {
        imageUrl = await generateSocialImage(String(prompt).trim(), {
          tenantId: tenantId || undefined,
          userId: req.userId || undefined,
        });
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        console.error("[social] AI helper image generation failed:", message);
        // Still return the generated content — the image is optional.
      }
    }

    res.json({
      content,
      imageUrl,
      platforms: activePlatforms,
      perPlatform: byPlatform,
      creditsRemaining,
    });
  },
);

router.post(
  "/admin/social/generate-image",
  requireAuth,
  requireTenant,
  requireRole("admin", "super_admin"),
  requirePlanFeature("social_media"),
  async (req: AuthenticatedRequest, res): Promise<void> => {
    const { prompt } = req.body;
    if (!prompt) {
      res.status(400).json({ error: "prompt is required" });
      return;
    }

    try {
      const url = await generateSocialImage(prompt);
      res.json({ url });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      console.error("[social] Image generation error:", message);
      res.status(500).json({ error: "Failed to generate image" });
    }
  },
);

router.post(
  "/admin/social/upload-image",
  requireAuth,
  requireTenant,
  requireRole("admin", "super_admin"),
  requirePlanFeature("social_media"),
  socialImageUpload.single("image"),
  async (req: AuthenticatedRequest, res): Promise<void> => {
    const file = req.file;
    if (!file) {
      res.status(400).json({ error: "image file is required" });
      return;
    }

    if (!file.mimetype.startsWith("image/")) {
      res.status(400).json({ error: "Only image uploads are supported" });
      return;
    }

    const fileExt = file.mimetype.includes("png")
      ? "png"
      : file.mimetype.includes("webp")
        ? "webp"
        : "jpg";

    const isPlatformScope = isPlatformSocialScope(req);
    const tenantId = resolveTenantId(req);
    const scopePrefix = isPlatformScope ? "platform" : String(tenantId || "tenant");
    const storagePath = `social-images/${scopePrefix}/${crypto.randomUUID()}.${fileExt}`;

    const { error } = await supabaseAdmin.storage
      .from("service-photos")
      .upload(storagePath, file.buffer, {
        contentType: file.mimetype,
        upsert: false,
      });

    if (error) {
      console.error("[social] upload-image error:", error.message);
      res.status(500).json({ error: "Failed to upload image" });
      return;
    }

    const { data: publicData } = supabaseAdmin.storage
      .from("service-photos")
      .getPublicUrl(storagePath);

    res.json({ url: publicData.publicUrl });
  },
);

router.get(
  "/admin/social/job-images",
  requireAuth,
  requireTenant,
  requireRole("admin", "super_admin"),
  requirePlanFeature("social_media"),
  async (req: AuthenticatedRequest, res): Promise<void> => {
    const isPlatformScope = isPlatformSocialScope(req);
    const tenantId = resolveTenantId(req);

    if (isPlatformScope) {
      res.json({ images: [] });
      return;
    }

    if (!tenantId) {
      res.status(400).json({ error: getSocialScopeErrorMessage(req) });
      return;
    }

    const limit = Math.min(60, Math.max(1, Number(req.query.limit || 60)));
    const offset = Math.max(0, Math.floor(Number(req.query.offset || 0)));
    if (!Number.isFinite(offset)) {
      res.status(400).json({ error: "offset must be a non-negative number" });
      return;
    }

    const { data: attachments, error } = await supabaseAdmin
      .from("file_attachments")
      .select("id, entity_id, file_name, file_type, storage_path, created_at")
      .eq("tenant_id", tenantId)
      .eq("entity_type", "job")
      .ilike("file_type", "image/%")
      .order("created_at", { ascending: false })
      .range(offset, offset + limit);

    if (error) {
      res.status(500).json({ error: "Failed to load job images" });
      return;
    }

    const rows = ((attachments || []) as Array<{
      id: string;
      entity_id: string | null;
      file_name: string | null;
      storage_path: string | null;
      created_at: string | null;
    }>).slice(0, limit);
    const hasMore = (attachments || []).length > limit;

    const jobIds = Array.from(new Set(rows.map((row) => String(row.entity_id || "")).filter(Boolean)));
    const { data: jobs } = jobIds.length > 0
      ? await supabaseAdmin
          .from("jobs")
          .select("id, job_ref")
          .in("id", jobIds)
          .eq("tenant_id", tenantId) as { data: Array<{ id: string; job_ref: string | null }> | null }
      : { data: [] as Array<{ id: string; job_ref: string | null }> };

    const jobRefById = new Map((jobs || []).map((job) => [job.id, job.job_ref || null]));

    const images = (await Promise.all(rows.map(async (row) => {
      const storagePath = String(row.storage_path || "").trim();
      if (!storagePath) return null;

      const { data: signedData, error: signError } = await supabaseAdmin.storage
        .from("service-photos")
        .createSignedUrl(storagePath, 60 * 60);

      if (signError || !signedData?.signedUrl) return null;

      return {
        id: row.id,
        imageUrl: signedData.signedUrl,
        fileName: row.file_name || "job-image",
        jobId: row.entity_id || null,
        jobRef: row.entity_id ? (jobRefById.get(String(row.entity_id)) || null) : null,
        createdAt: row.created_at,
      };
    })))
      .filter((row): row is {
        id: string;
        imageUrl: string;
        fileName: string;
        jobId: string | null;
        jobRef: string | null;
        createdAt: string | null;
      } => Boolean(row));

    res.json({
      images,
      hasMore,
      nextOffset: hasMore ? offset + limit : null,
    });
  },
);

router.get(
  "/admin/social/preview-image-url",
  requireAuth,
  requireTenant,
  requireRole("admin", "super_admin"),
  requirePlanFeature("social_media"),
  async (req: AuthenticatedRequest, res): Promise<void> => {
    const rawUrl = String(req.query.url || "").trim();
    if (!rawUrl) {
      res.status(400).json({ error: "url is required" });
      return;
    }

    try {
      const parsed = new URL(rawUrl);
      const markers = [
        "/storage/v1/object/public/",
        "/storage/v1/object/sign/",
        "/storage/v1/object/authenticated/",
      ];

      const marker = markers.find((m) => parsed.pathname.includes(m));
      if (!marker) {
        res.json({ url: rawUrl });
        return;
      }

      const idx = parsed.pathname.indexOf(marker);
      const storagePath = parsed.pathname.slice(idx + marker.length);
      const firstSlash = storagePath.indexOf("/");
      if (firstSlash === -1) {
        res.json({ url: rawUrl });
        return;
      }

      const bucket = decodeURIComponent(storagePath.slice(0, firstSlash));
      const objectPath = decodeURIComponent(storagePath.slice(firstSlash + 1));
      if (!bucket || !objectPath) {
        res.json({ url: rawUrl });
        return;
      }

      const { data, error } = await supabaseAdmin.storage
        .from(bucket)
        .createSignedUrl(objectPath, 60 * 60);

      if (error || !data?.signedUrl) {
        res.json({ url: rawUrl });
        return;
      }

      res.json({ url: data.signedUrl });
    } catch {
      res.json({ url: rawUrl });
    }
  },
);

router.patch(
  "/admin/social/posts/:id",
  requireAuth,
  requireTenant,
  requireRole("admin", "super_admin"),
  requirePlanFeature("social_media"),
  async (req: AuthenticatedRequest, res): Promise<void> => {
    if (!hasFacebookPermission(req, "facebook_post_create")) {
      res.status(403).json({ error: "Insufficient permissions" });
      return;
    }

    const { id } = req.params;
    const isPlatformScope = isPlatformSocialScope(req);
    const tenantId = resolveTenantId(req);
    if (!isPlatformScope && !tenantId) {
      res.status(400).json({ error: getSocialScopeErrorMessage(req) });
      return;
    }

    let existingQuery = supabaseAdmin
      .from(isPlatformScope ? "platform_social_posts" : "social_posts")
      .select("id, status, post_type, content, image_url, link_url, final_link_url, scheduled_for, account_id, platform, created_by_user_id, website_page_id, website_page_url, utm_source, utm_medium, utm_campaign, utm_content, post_id, post_url, error")
      .eq("id", id)
      .limit(1);

    if (!isPlatformScope) {
      existingQuery = existingQuery.eq("tenant_id", tenantId!);
    }

    const { data: existingRow, error: existingError } = await existingQuery.maybeSingle();
    if (existingError) {
      res.status(500).json({ error: existingError.message });
      return;
    }
    if (!existingRow) {
      res.status(404).json({ error: "Post not found" });
      return;
    }

    const existingStatus = String(existingRow.status || "");
    if (existingStatus === "posted") {
      res.status(400).json({ error: "Posted posts cannot be edited. Use Reuse to create a new post." });
      return;
    }

    const body = req.body as {
      content?: unknown;
      imageUrl?: unknown;
      linkUrl?: unknown;
      scheduledFor?: unknown;
      publishNow?: unknown;
    };

    const shouldPublishNow = body.publishNow === true || body.publishNow === "true";

    if (shouldPublishNow && !hasFacebookPermission(req, "facebook_post_publish")) {
      res.status(403).json({ error: "Insufficient permissions" });
      return;
    }

    const updateData: Record<string, unknown> = {
      updated_at: new Date().toISOString(),
    };

    if (body.content !== undefined) {
      const content = String(body.content || "").trim();
      if (!content) {
        res.status(400).json({ error: "content is required" });
        return;
      }
      updateData.content = content;
    }

    if (body.imageUrl !== undefined) {
      const imageUrl = String(body.imageUrl || "").trim();
      updateData.image_url = imageUrl || null;
    }

    if (body.linkUrl !== undefined && String(existingRow.post_type || "business") === "business") {
      const linkUrl = String(body.linkUrl || "").trim();
      updateData.link_url = linkUrl || null;
      updateData.final_link_url = linkUrl || null;
    }

    if (body.scheduledFor !== undefined) {
      const raw = String(body.scheduledFor || "").trim();
      if (!raw) {
        updateData.scheduled_for = null;
        if (existingStatus === "scheduled") {
          updateData.status = "draft";
        }
      } else {
        const parsed = new Date(raw);
        if (Number.isNaN(parsed.getTime())) {
          res.status(400).json({ error: "scheduledFor must be a valid datetime" });
          return;
        }
        updateData.scheduled_for = parsed.toISOString();
        if (parsed.getTime() > Date.now()) {
          updateData.status = "scheduled";
        }
      }
    }

    if (shouldPublishNow) {
      updateData.scheduled_for = null;
      updateData.status = "draft";
    }

    let updateQuery = supabaseAdmin
      .from(isPlatformScope ? "platform_social_posts" : "social_posts")
      .update(updateData)
      .eq("id", id);

    if (!isPlatformScope) {
      updateQuery = updateQuery.eq("tenant_id", tenantId!);
    }

    const { data, error } = await updateQuery.select().single();
    if (error) {
      res.status(500).json({ error: error.message });
      return;
    }

    if (shouldPublishNow) {
      const accountId = String(data.account_id || existingRow.account_id || "").trim();
      if (!accountId) {
        res.status(500).json({ error: "Unable to resolve active account for publish" });
        return;
      }

      let accountQuery = supabaseAdmin
        .from(isPlatformScope ? "platform_social_accounts" : "social_accounts")
        .select("*")
        .eq("id", accountId)
        .eq("is_active", true)
        .limit(1);

      if (!isPlatformScope) {
        accountQuery = accountQuery.eq("tenant_id", tenantId!);
      }

      const { data: account } = await accountQuery.single();
      if (!account) {
        await supabaseAdmin
          .from(isPlatformScope ? "platform_social_posts" : "social_posts")
          .update({ status: "failed", error: `No active ${data.platform} account found`, updated_at: new Date().toISOString() })
          .eq("id", id);
        res.status(400).json({ error: `No active ${data.platform} account connected` });
        return;
      }

      let attempt = null;
      try {
        attempt = await beginSocialDeliveryAttempt({
          post: data,
          account,
          scope: {
            isPlatformScope,
            tenantId: tenantId || null,
            createdByUserId: req.userId || null,
          },
          triggerSource: "manual",
        });

        const result = await dispatchPost(data, account);
        await markSocialDeliveryAttemptSucceeded({ attempt, result });
        const { data: updated } = await supabaseAdmin
          .from(isPlatformScope ? "platform_social_posts" : "social_posts")
          .update({
            status: "posted",
            post_id: result.postId || null,
            post_url: result.postUrl || null,
            scheduled_for: null,
            updated_at: new Date().toISOString(),
          })
          .eq("id", id)
          .select()
          .single();
        res.json(updated);
        return;
      } catch (err) {
        await markSocialDeliveryAttemptFailed({ attempt, err });
        const message = err instanceof Error ? err.message : String(err);
        await supabaseAdmin
          .from(isPlatformScope ? "platform_social_posts" : "social_posts")
          .update({ status: "failed", error: message, updated_at: new Date().toISOString() })
          .eq("id", id);
        res.status(500).json({ error: message });
        return;
      }
    }

    res.json(data);
  },
);

router.delete(
  "/admin/social/posts/:id",
  requireAuth,
  requireTenant,
  requireRole("admin", "super_admin"),
  requirePlanFeature("social_media"),
  async (req: AuthenticatedRequest, res): Promise<void> => {
    if (!hasFacebookPermission(req, "facebook_post_create")) {
      res.status(403).json({ error: "Insufficient permissions" });
      return;
    }

    const { id } = req.params;
    const isPlatformScope = isPlatformSocialScope(req);
    const tenantId = resolveTenantId(req);
    if (!isPlatformScope && !tenantId) {
      res.status(400).json({ error: getSocialScopeErrorMessage(req) });
      return;
    }

    let deleteQuery = supabaseAdmin
      .from(isPlatformScope ? "platform_social_posts" : "social_posts")
      .delete()
      .eq("id", id);

    if (!isPlatformScope) {
      deleteQuery = deleteQuery.eq("tenant_id", tenantId!);
    }

    const { error } = await deleteQuery;
    if (error) {
      res.status(404).json({ error: "Post not found" });
      return;
    }

    res.json({ success: true });
  },
);

router.patch(
  "/admin/social/posts/:id/dismiss",
  requireAuth,
  requireTenant,
  requireRole("admin", "super_admin"),
  requirePlanFeature("social_media"),
  async (req: AuthenticatedRequest, res): Promise<void> => {
    const { id } = req.params;
    const isPlatformScope = isPlatformSocialScope(req);
    const tenantId = resolveTenantId(req);
    if (!isPlatformScope && !tenantId) {
      res.status(400).json({ error: getSocialScopeErrorMessage(req) });
      return;
    }

    let query = supabaseAdmin
      .from(isPlatformScope ? "platform_social_posts" : "social_posts")
      .update({ status: "dismissed", updated_at: new Date().toISOString() })
      .eq("id", id);

    if (!isPlatformScope) {
      query = query.eq("tenant_id", tenantId!);
    }

    const { data, error } = await query.select().single();

    if (error) {
      res.status(404).json({ error: "Post not found" });
      return;
    }

    res.json(data);
  },
);

export default router;
