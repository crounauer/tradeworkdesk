import crypto from "crypto";

// Longer than typical payment terms; each reminder email carries a fresh link.
const TOKEN_LIFETIME_SECONDS = 90 * 24 * 60 * 60;

function sign(payload: string): Buffer {
  const secret = process.env.QUOTE_ACTION_TOKEN_SECRET || process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!secret) throw new Error("Invoice payment link signing secret is not configured");
  return crypto.createHmac("sha256", secret).update("invoice-pay\0").update(payload).digest();
}

export function createInvoicePayToken(tenantId: string, invoiceId: string): string {
  const payload = Buffer.from(JSON.stringify({
    tenantId, invoiceId, exp: Math.floor(Date.now() / 1000) + TOKEN_LIFETIME_SECONDS,
  })).toString("base64url");
  return `${payload}.${sign(payload).toString("base64url")}`;
}

export function verifyInvoicePayToken(token: unknown): { tenantId: string; invoiceId: string } | null {
  if (typeof token !== "string") return null;
  const [payload, signature, extra] = token.split(".");
  if (!payload || !signature || extra !== undefined) return null;
  const provided = Buffer.from(signature, "base64url");
  const expected = sign(payload);
  if (provided.length !== expected.length || !crypto.timingSafeEqual(provided, expected)) return null;
  try {
    const { tenantId, invoiceId, exp } = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
    if (typeof tenantId !== "string" || typeof invoiceId !== "string" ||
        typeof exp !== "number" || exp <= Date.now() / 1000) return null;
    return { tenantId, invoiceId };
  } catch {
    return null;
  }
}
