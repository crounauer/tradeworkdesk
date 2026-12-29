import { createHmac, timingSafeEqual } from "node:crypto";

const PREVIEW_TOKEN_TTL_MS = 15 * 60 * 1000;

function signature(websiteId: string, expiresAt: string, secret: string): string {
  return createHmac("sha256", secret).update(`${websiteId}.${expiresAt}`).digest("hex");
}

export function createWebsitePreviewToken(websiteId: string, secret: string, now = Date.now()): string {
  if (!secret) throw new Error("RENDERER_PREVIEW_SECRET is not configured");
  const expiresAt = String(now + PREVIEW_TOKEN_TTL_MS);
  return `${expiresAt}.${signature(websiteId, expiresAt, secret)}`;
}

export function verifyWebsitePreviewToken(
  websiteId: string,
  token: string | undefined,
  secret: string | undefined,
  now = Date.now(),
): boolean {
  if (!secret || !token || !/^\d{13}\.[a-f0-9]{64}$/.test(token)) return false;
  const [expiresAt, suppliedSignature] = token.split(".");
  const expiry = Number(expiresAt);
  if (expiry <= now || expiry > now + PREVIEW_TOKEN_TTL_MS) return false;
  const expected = Buffer.from(signature(websiteId, expiresAt, secret), "hex");
  return timingSafeEqual(expected, Buffer.from(suppliedSignature, "hex"));
}
