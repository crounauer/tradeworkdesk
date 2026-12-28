import type Stripe from "stripe";
import { getStripe } from "./stripe";

export function salesEnabled() {
  return process.env.ADDON_SALES_ENABLED === "true" && !!process.env.TRADEWORKDESK_STRIPE_ACCOUNT_ID;
}

export async function verifiedMerchant() {
  const expected = process.env.TRADEWORKDESK_STRIPE_ACCOUNT_ID;
  if (!expected) return null;
  try {
    const client = await getStripe(false);
    if (!client || (await client.accounts.retrieve()).id !== expected) return null;
    return client;
  } catch {
    return null;
  }
}

export type CreditPack = {
  id: string; name: string; feature_keys: string[]; stripe_price_id: string | null;
  usage_bundle_size: number | null; usage_bundle_price: number | null;
  small_bundle_size: number | null; small_bundle_price: number | null;
};

export function quotePack(pack: CreditPack, variant: unknown, quantity: unknown) {
  if (pack.feature_keys?.length !== 1 || !["ai_blog_writing","sms_messaging","uk_address_lookup"].includes(pack.feature_keys[0]!)) return null;
  if (variant !== "small" && variant !== "standard") return null;
  if (typeof quantity !== "number" || !Number.isSafeInteger(quantity) || quantity < 1 || quantity > 100) return null;
  const size = Number(variant === "small" ? pack.small_bundle_size : pack.usage_bundle_size);
  const pounds = Number(variant === "small" ? pack.small_bundle_price : pack.usage_bundle_price);
  const pence = Math.round(pounds * 100);
  if (!Number.isSafeInteger(size) || size <= 0 || size * quantity > 2147483647 ||
      !Number.isSafeInteger(pence) || pence <= 0 || pence / 100 !== pounds || pence * quantity > 99999999) return null;
  return { size, pence, quantity, variant };
}

export async function verifiedPack(client: Stripe, pack: CreditPack) {
  const standard = quotePack(pack, "standard", 1);
  if (!standard || !pack.stripe_price_id) return false;
  try {
    const price = await client.prices.retrieve(pack.stripe_price_id);
    return price.active && price.currency === "gbp" && price.type === "one_time" &&
      price.tax_behavior === "exclusive" && price.billing_scheme === "per_unit" && price.unit_amount === standard.pence;
  } catch { return false; }
}

export function paidReceipt(session: Stripe.Checkout.Session) {
  const meta = session.metadata;
  const bundles = Number(meta?.bundles);
  const size = Number(meta?.bundle_size);
  const subtotal = Number(meta?.subtotal_pence);
  if (session.mode !== "payment" || session.payment_status !== "paid" || session.currency !== "gbp" ||
      meta?.type !== "credit_topup" || !meta.tenant_id || !meta.addon_id ||
      typeof session.customer !== "string" || typeof session.payment_intent !== "string" ||
      !Number.isSafeInteger(bundles) || bundles < 1 || bundles > 100 ||
      !Number.isSafeInteger(size) || size <= 0 || size * bundles > 2147483647 ||
      !Number.isSafeInteger(subtotal) || subtotal <= 0 || session.amount_subtotal !== subtotal ||
      (session.amount_total ?? 0) < subtotal || (session.total_details?.amount_discount ?? 0) !== 0)
    throw new Error("Invalid add-on payment receipt");
  return { p_session: session.id, p_intent: session.payment_intent, p_customer: session.customer,
    p_tenant: meta.tenant_id, p_addon: meta.addon_id, p_credits: size * bundles, p_subtotal: subtotal };
}
