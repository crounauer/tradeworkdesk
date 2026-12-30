import type Stripe from "stripe";
import { getStripe } from "./stripe";
import { getPlatformSetting } from "./geocode";
import { supabaseAdmin } from "./supabase";
import { createInvoicePayToken } from "./invoice-pay-token";

// Stripe retries failed webhook deliveries for up to three days.
const UNRECORDED_PAYMENT_WINDOW_SECONDS = 3 * 24 * 60 * 60;

type PayableInvoice = {
  id: string;
  tenant_id: string;
  invoice_number: string;
  total: number | string;
  paid_amount?: number | string | null;
  currency?: string | null;
  stripe_checkout_session_id?: string | null;
};

export type InvoiceCheckout = { status: "open"; url: string } | { status: "processing" };

export function invoiceBalancePence(invoice: { total: unknown; paid_amount?: unknown }): number {
  return Math.max(0, Math.round(Number(invoice.total ?? 0) * 100) - Math.round(Number(invoice.paid_amount ?? 0) * 100));
}

export function invoicePayUrl(tenantId: string, invoiceId: string): string {
  const appUrl = (process.env.APP_URL || "https://tradeworkdesk.co.uk").replace(/\/+$/, "");
  return `${appUrl}/api/public/invoices/pay?token=${encodeURIComponent(createInvoicePayToken(tenantId, invoiceId))}`;
}

/** Returns the tenant's connected account ID when it can currently take card payments. */
export async function getCardPaymentAccount(tenantId: string): Promise<string | null> {
  const [{ data: tenant, error: tenantError }, { data: settings, error: settingsError }, stripe, webhookSecret] = await Promise.all([
    supabaseAdmin.from("tenants")
      .select("stripe_connect_account_id, stripe_connect_charges_enabled").eq("id", tenantId).maybeSingle(),
    supabaseAdmin.from("company_settings")
      .select("stripe_payments_enabled").eq("tenant_id", tenantId).eq("singleton_id", "default").maybeSingle(),
    getStripe(false),
    getPlatformSetting("stripe_connect_webhook_secret", "STRIPE_CONNECT_WEBHOOK_SECRET"),
  ]);
  if (tenantError || settingsError) {
    throw new Error(`Failed to load card payment settings: ${(tenantError ?? settingsError)!.message}`);
  }
  // Without the webhook, customers would be charged but invoices never marked paid.
  if (!stripe || !webhookSecret || settings?.stripe_payments_enabled === false || !tenant?.stripe_connect_charges_enabled) return null;
  return (tenant.stripe_connect_account_id as string | null) || null;
}

async function isPaymentRecorded(invoice: PayableInvoice, sessionId: string): Promise<boolean> {
  const { data, error } = await supabaseAdmin.from("invoice_payments").select("id")
    .eq("invoice_id", invoice.id).eq("tenant_id", invoice.tenant_id).eq("payment_reference", sessionId).limit(1);
  if (error) throw new Error(`Failed to check invoice payments: ${error.message}`);
  return !!data?.length;
}

/**
 * Returns a Checkout Session for the invoice's outstanding balance. Only one
 * session is kept open per invoice so a customer cannot pay the same balance twice.
 */
export async function createInvoiceCheckout(opts: {
  invoice: PayableInvoice;
  accountId: string;
  successUrl: string;
  cancelUrl: string;
  customerEmail?: string;
}): Promise<InvoiceCheckout> {
  const { invoice, accountId } = opts;
  const stripe = await getStripe();
  const account = { stripeAccount: accountId };
  const amount = invoiceBalancePence(invoice);
  if (amount <= 0) throw new Error("Invoice has no balance to pay");
  const currency = (invoice.currency || "gbp").toLowerCase();

  if (invoice.stripe_checkout_session_id) {
    let previous: Stripe.Checkout.Session | null = null;
    try {
      previous = await stripe.checkout.sessions.retrieve(invoice.stripe_checkout_session_id, account);
    } catch (error) {
      // The session belongs to a previously connected account.
      if ((error as { code?: string }).code !== "resource_missing") throw error;
    }
    if (previous?.status === "open") {
      if (previous.url && previous.amount_total === amount && previous.currency === currency &&
          previous.success_url === opts.successUrl) {
        return { status: "open", url: previous.url };
      }
      await stripe.checkout.sessions.expire(previous.id, account);
    } else if (previous?.payment_status === "paid" &&
        previous.created > Date.now() / 1000 - UNRECORDED_PAYMENT_WINDOW_SECONDS &&
        !await isPaymentRecorded(invoice, previous.id)) {
      return { status: "processing" };
    }
  }

  const session = await stripe.checkout.sessions.create({
    mode: "payment",
    payment_method_types: ["card"],
    line_items: [{
      price_data: { currency, unit_amount: amount, product_data: { name: `Invoice ${invoice.invoice_number}` } },
      quantity: 1,
    }],
    metadata: { invoice_id: invoice.id, tenant_id: invoice.tenant_id },
    ...(opts.customerEmail ? { customer_email: opts.customerEmail } : {}),
    success_url: opts.successUrl,
    cancel_url: opts.cancelUrl,
  }, account);
  if (!session.url) throw new Error("Stripe did not return a checkout URL");

  const { error } = await supabaseAdmin.from("invoices").update({
    stripe_payment_link_url: session.url,
    stripe_checkout_session_id: session.id,
    updated_at: new Date().toISOString(),
  }).eq("id", invoice.id).eq("tenant_id", invoice.tenant_id);
  if (error) {
    await stripe.checkout.sessions.expire(session.id, account);
    throw new Error(`Failed to save checkout session: ${error.message}`);
  }
  return { status: "open", url: session.url };
}
