import { decryptCredentials } from "./social-crypto";
import { supabaseAdmin } from "./supabase";

type GoogleReview = {
  id: string;
  author_name: string;
  location: string | null;
  rating: number | null;
  body: string;
  sort_order: number;
};

type ReviewCache = { expiresAt: number; reviews: GoogleReview[] };
const reviewCache = new Map<string, ReviewCache>();
const CACHE_MS = 10 * 60 * 1000;

function starRating(value: unknown): number | null {
  const text = String(value || "").toUpperCase();
  const mapped: Record<string, number> = { ONE: 1, TWO: 2, THREE: 3, FOUR: 4, FIVE: 5 };
  if (mapped[text]) return mapped[text];
  const number = Number(value);
  return Number.isFinite(number) && number >= 1 && number <= 5 ? number : null;
}

async function refreshAccessToken(refreshToken: string): Promise<string | null> {
  const clientId = process.env.GOOGLE_BUSINESS_OAUTH_CLIENT_ID || process.env.GOOGLE_BUSINESS_CLIENT_ID;
  const clientSecret = process.env.GOOGLE_BUSINESS_OAUTH_CLIENT_SECRET || process.env.GOOGLE_BUSINESS_CLIENT_SECRET;
  if (!clientId || !clientSecret) return null;
  const response = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret,
      refresh_token: refreshToken,
      grant_type: "refresh_token",
    }),
  });
  if (!response.ok) return null;
  const body = await response.json() as { access_token?: string };
  return String(body.access_token || "").trim() || null;
}

export async function getGoogleBusinessReviews(tenantId: string): Promise<GoogleReview[]> {
  const cached = reviewCache.get(tenantId);
  if (cached && cached.expiresAt > Date.now()) return cached.reviews;

  const { data: account } = await supabaseAdmin
    .from("social_accounts")
    .select("page_id, instagram_business_id, encrypted_credentials")
    .eq("tenant_id", tenantId)
    .eq("platform", "google_business")
    .eq("is_active", true)
    .limit(1)
    .maybeSingle();
  if (!account?.encrypted_credentials || !account.page_id || !account.instagram_business_id) return [];

  const credentials = decryptCredentials(String(account.encrypted_credentials));
  const accessToken = await refreshAccessToken(String(credentials.refreshToken || ""));
  if (!accessToken) return [];

  const accountName = String(account.page_id).replace(/^\/+/, "");
  const locationId = String(account.instagram_business_id).replace(/^locations\//, "");
  const response = await fetch(
    `https://mybusiness.googleapis.com/v4/${accountName}/locations/${locationId}/reviews?pageSize=50&orderBy=updateTime%20desc`,
    { headers: { Authorization: `Bearer ${accessToken}` }, signal: AbortSignal.timeout(8000) },
  );
  if (!response.ok) {
    console.warn("[google-reviews] Failed to fetch reviews", response.status);
    return [];
  }

  const body = await response.json() as {
    reviews?: Array<{
      name?: string;
      reviewer?: { displayName?: string };
      starRating?: string | number;
      comment?: string;
      createTime?: string;
    }>;
  };
  const reviews = (body.reviews || [])
    .filter((review) => String(review.comment || "").trim())
    .map((review, index) => ({
      id: String(review.name || `google-${index}`),
      author_name: String(review.reviewer?.displayName || "Google reviewer"),
      location: null,
      rating: starRating(review.starRating),
      body: String(review.comment || "").trim(),
      sort_order: index,
    }));

  reviewCache.set(tenantId, { reviews, expiresAt: Date.now() + CACHE_MS });
  return reviews;
}
