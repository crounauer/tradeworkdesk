import { Router, type Request, type Response } from "express";
import crypto from "crypto";
import type Stripe from "stripe";
import { Resend } from "resend";
import { getStripe } from "../lib/stripe";
import { supabaseAdmin } from "../lib/supabase";
import {
  notifyEmailDeliveryFailure,
  sendInvoiceEmail,
  sendPaymentFailedEmail,
  sendSimpleNotification,
  updateTenantEmailAuditLifecycleByMessageId,
} from "../lib/email";
import { sendPaymentReceiptEmail } from "../lib/invoice-email";
import { generateInvoicePdf } from "../lib/invoice-pdf";
import { recordInvoicePayment } from "../lib/invoice-payments";
import { invoiceBalancePence } from "../lib/invoice-checkout";
import { paidReceipt, verifiedMerchant } from "../lib/addon-payments";
import { notifyUsersForEvent } from "../lib/push-events";
import { syncSeats } from "./billing";
import { bustInitCache } from "./platform";
import { getPlatformSetting } from "../lib/geocode";

const router = Router();

/** Fetch invoice + customer + company, generate PDF, send a payment receipt email. */
async function sendReceiptForInvoice(invoiceId: string, tenantId: string, paidAmount: number, paymentMethod: string): Promise<void> {
  try {
    const [{ data: inv }, { data: lineItems }] = await Promise.all([
      supabaseAdmin
        .from("invoices")
        .select("tenant_id, invoice_number, currency, customer_id, job_id, issue_date, due_date, expiry_date, subtotal, discount_type, discount_value, discount_amount, vat_rate, vat_amount, total, works_order, customer_notes")
        .eq("id", invoiceId)
        .eq("tenant_id", tenantId)
        .single(),
      supabaseAdmin
        .from("invoice_line_items")
        .select("*")
        .eq("invoice_id", invoiceId)
        .order("sort_order"),
    ]);
    if (!inv) return;

    const [{ data: customer }, { data: cs }] = await Promise.all([
      supabaseAdmin
        .from("customers")
        .select("first_name, last_name, email, phone, mobile, address_line1, address_line2, city, county, postcode")
        .eq("id", (inv as any).customer_id)
        .maybeSingle(),
      supabaseAdmin
        .from("company_settings")
        .select("*")
        .eq("tenant_id", tenantId)
        .eq("singleton_id", "default")
        .maybeSingle(),
    ]);

    const customerEmail: string | null = (customer as any)?.email ?? null;
    if (!customerEmail) return;

    const customerName = customer
      ? `${(customer as any).first_name} ${(customer as any).last_name}`.trim()
      : "Customer";

    let propertyData: Record<string, unknown> | null = null;
    if ((inv as any).job_id) {
      const { data: job } = await supabaseAdmin.from("jobs").select("property_id").eq("id", (inv as any).job_id).maybeSingle();
      if ((job as any)?.property_id) {
        const { data: prop } = await supabaseAdmin.from("properties").select("address_line1, address_line2, city, county, postcode").eq("id", (job as any).property_id).maybeSingle();
        propertyData = prop as Record<string, unknown> | null;
      }
    }

    const i = inv as any;
    const c = customer as any;
    const s = cs as any;

    const pdfBuffer = generateInvoicePdf({
      type: "invoice",
      invoice_number: i.invoice_number,
      issue_date: i.issue_date,
      due_date: i.due_date,
      expiry_date: i.expiry_date,
      currency: i.currency || "GBP",
      company_name: s?.name || null,
      company_trading_name: s?.trading_name || null,
      company_address_line1: s?.address_line1 || null,
      company_address_line2: s?.address_line2 || null,
      company_city: s?.city || null,
      company_county: s?.county || null,
      company_postcode: s?.postcode || null,
      company_phone: s?.phone || null,
      company_email: s?.email || null,
      company_website: s?.website || null,
      company_vat_number: s?.vat_number || null,
      company_gas_safe_number: s?.gas_safe_number || null,
      company_oftec_number: s?.oftec_number || null,
      company_footer_text: s?.invoice_footer_text || null,
      company_bank_details: s?.show_bank_details_on_invoices === false ? null : (s?.invoice_bank_details || null),
      company_additional_text: s?.invoice_additional_text || null,
      customer_name: customerName,
      customer_address_line1: c?.address_line1 || (propertyData as any)?.address_line1 || null,
      customer_address_line2: c?.address_line2 || (propertyData as any)?.address_line2 || null,
      customer_city: c?.city || (propertyData as any)?.city || null,
      customer_county: c?.county || (propertyData as any)?.county || null,
      customer_postcode: c?.postcode || (propertyData as any)?.postcode || null,
      customer_email: customerEmail,
      customer_phone: c?.phone || c?.mobile || null,
      job_reference: null,
      job_description: null,
      line_items: (lineItems || []).map((l: any) => ({
        description: l.description,
        quantity: Number(l.quantity),
        unit_price: Number(l.unit_price),
        total: Number(l.total),
        item_type: l.item_type,
      })),
      subtotal: Number(i.subtotal),
      discount_type: inv.discount_type === "percentage" || inv.discount_type === "fixed" ? inv.discount_type : null,
      discount_value: Number(inv.discount_value ?? 0),
      discount_amount: Number(inv.discount_amount ?? 0),
      vat_rate: Number(i.vat_rate),
      vat_amount: Number(i.vat_amount),
      total: Number(i.total),
      works_order: i.works_order || null,
      customer_notes: i.customer_notes || null,
    });

    await sendPaymentReceiptEmail({
      tenantId: String(i.tenant_id || ""),
      to: customerEmail,
      invoiceNumber: i.invoice_number,
      customerName,
      paidAmount,
      currency: (i.currency || "GBP").toUpperCase(),
      paymentMethod,
      pdfBuffer,
      company: {
        name: s?.name || null,
        trading_name: s?.trading_name || null,
        email: s?.email || null,
        notification_emails: s?.notification_emails || null,
        logo_url: s?.logo_url || null,
        rates_url: s?.rates_url || null,
        trading_terms_url: s?.trading_terms_url || null,
      },
    });
  } catch (err) {
    // Receipt email failure must never break the webhook response
    console.error(`[receipt-email] Failed for invoice ${invoiceId}:`, (err as Error).message);
  }
}

const BILLING_URL = process.env.APP_URL
  ? `${process.env.APP_URL}/billing`
  : "https://tradeworkdesk.co.uk/billing";

router.post(
  "/webhooks/resend",
  async (req: Request, res: Response): Promise<void> => {
    const secret = process.env.RESEND_WEBHOOK_SECRET;
    if (secret) {
      const authHeader = String(req.headers.authorization || "");
      const headerSecret = String(req.headers["x-webhook-secret"] || "");
      const bearerOk = authHeader.startsWith("Bearer ") && authHeader.slice(7) === secret;
      const directOk = headerSecret === secret;
      if (!bearerOk && !directOk) {
        res.status(401).json({ error: "Unauthorized" });
        return;
      }
    }

    const payload = req.body as Record<string, unknown>;
    const eventType = String(payload?.type || payload?.event || "").toLowerCase();
    const data = (payload?.data as Record<string, unknown> | undefined) || payload;
    const messageId = String(
      data?.email_id
      || data?.id
      || data?.message_id
      || (data?.email as Record<string, unknown> | undefined)?.id
      || "",
    ).trim();

    if (!messageId) {
      res.status(400).json({ error: "Missing provider message id" });
      return;
    }

    const bounceReason = String(data?.reason || data?.error || data?.description || "").trim() || null;
    const occurredAt = String(data?.created_at || data?.timestamp || new Date().toISOString());

    let mappedStatus: "accepted" | "delivered" | "deferred" | "bounced" | "complained" | "suppressed" | "failed" = "accepted";
    if (eventType.includes("delivered")) mappedStatus = "delivered";
    else if (eventType.includes("delivery_delayed") || eventType.includes("deferred")) mappedStatus = "deferred";
    else if (eventType.includes("bounced") || eventType.includes("hard_bounce") || eventType.includes("soft_bounce")) mappedStatus = "bounced";
    else if (eventType.includes("complained") || eventType.includes("complaint")) mappedStatus = "complained";
    else if (eventType.includes("suppressed")) mappedStatus = "suppressed";
    else if (eventType.includes("failed")) mappedStatus = "failed";
    else if (eventType.includes("sent") || eventType.includes("queued")) mappedStatus = "accepted";

    await updateTenantEmailAuditLifecycleByMessageId({
      providerMessageId: messageId,
      status: mappedStatus,
      errorMessage: bounceReason,
      providerEventAt: occurredAt,
      metadataPatch: {
        resend_event_type: eventType || null,
        resend_payload_excerpt: {
          type: payload?.type || payload?.event || null,
          created_at: data?.created_at || null,
          reason: data?.reason || data?.error || null,
        },
      },
    });

    if (["failed", "bounced", "suppressed", "complained"].includes(mappedStatus)) {
      try {
        const { data: latestAudit } = await supabaseAdmin
          .from("tenant_email_audit_log")
          .select("id, to_email, subject, from_email, reply_to, metadata")
          .eq("provider_message_id", messageId)
          .order("created_at", { ascending: false })
          .limit(1)
          .maybeSingle();

        if (latestAudit?.id) {
          const metadata = ((latestAudit.metadata as Record<string, unknown> | null) || {});
          const alreadyAlerted = typeof metadata.delivery_failure_alert_sent_at === "string";

          if (!alreadyAlerted) {
            await notifyEmailDeliveryFailure({
              to: String(latestAudit.to_email || "unknown"),
              subject: String(latestAudit.subject || "Email delivery failure"),
              reason: bounceReason || `Delivery status: ${mappedStatus}`,
              from: latestAudit.from_email ? String(latestAudit.from_email) : undefined,
              replyTo: latestAudit.reply_to ? String(latestAudit.reply_to) : undefined,
            });

            await supabaseAdmin
              .from("tenant_email_audit_log")
              .update({
                metadata: {
                  ...metadata,
                  delivery_failure_alert_sent_at: new Date().toISOString(),
                  delivery_failure_alert_status: mappedStatus,
                  delivery_failure_alert_reason: bounceReason,
                },
              })
              .eq("id", latestAudit.id);
          }
        }
      } catch (alertErr) {
        console.error("[webhooks/resend] Failed to send delivery failure alert:", (alertErr as Error).message);
      }
    }

    res.json({ received: true, status: mappedStatus });
  },
);

// Inbound customer email replies (Resend inbound). Threads replies sent to the
// tokenised reply-to address (enq-<enquiryId>@INBOUND_REPLY_DOMAIN) back to the
// originating enquiry. No-op unless inbound is configured and routed here.

async function fetchInboundEmailBody(emailId: string): Promise<string> {
  const apiKey = process.env.RESEND_API_KEY;
  if (!apiKey || !emailId) throw new Error("Inbound email retrieval is not configured");
  const resp = await fetch(`https://api.resend.com/emails/receiving/${encodeURIComponent(emailId)}`, {
    headers: { Authorization: `Bearer ${apiKey}` },
    signal: AbortSignal.timeout(15000),
  });
  if (!resp.ok) throw new Error(`Inbound email retrieval failed (${resp.status})`);
  const json = (await resp.json()) as { text?: string | null; html?: string | null };
  const text = String(json.text || "").trim();
  if (text) return text;
  return String(json.html || "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
}

router.post(
  "/webhooks/resend-inbound",
  async (req: Request & { rawBody?: Buffer }, res: Response): Promise<void> => {
    const secret = process.env.RESEND_INBOUND_WEBHOOK_SECRET || process.env.RESEND_WEBHOOK_SECRET;
    if (!secret || !req.rawBody) {
      console.error("[webhooks/resend-inbound] Signature verification is not configured");
      res.status(503).json({ error: "Inbound webhook verification unavailable" });
      return;
    }
    try {
      new Resend(process.env.RESEND_API_KEY).webhooks.verify({
        payload: req.rawBody.toString("utf8"),
        headers: {
          id: String(req.headers["svix-id"] || ""),
          timestamp: String(req.headers["svix-timestamp"] || ""),
          signature: String(req.headers["svix-signature"] || ""),
        },
        webhookSecret: secret,
      });
    } catch {
      res.status(401).json({ error: "Invalid webhook signature" });
      return;
    }

    const payload = req.body as Record<string, unknown>;
    if (payload.type !== "email.received") {
      res.json({ received: true, matched: false });
      return;
    }
    const data = (payload?.data as Record<string, unknown> | undefined) || payload;

    const toRaw = data?.to;
    const recipients: string[] = Array.isArray(toRaw)
      ? toRaw.map((v) => String(v))
      : [String(toRaw || "")];
    const headersTo = String((data?.headers as Record<string, unknown> | undefined)?.to || "");
    const haystack = [...recipients, headersTo].join(" ");

    const match = haystack.match(/enq-([0-9a-fA-F-]{36})@/);
    const enquiryId = match?.[1] || "";
    if (!enquiryId) {
      res.json({ received: true, matched: false });
      return;
    }

    const { data: enquiry } = await supabaseAdmin
      .from("enquiries")
      .select("id, tenant_id, linked_job_id")
      .eq("id", enquiryId)
      .maybeSingle() as { data: { id: string; tenant_id: string; linked_job_id: string | null } | null };

    if (!enquiry) {
      res.json({ received: true, matched: false });
      return;
    }

    const fromEmail = String(data?.from || (data?.sender as string) || "").trim();
    const subject = String(data?.subject || "").trim();
    let bodyText = String(data?.text || data?.body_text || data?.stripped_text || "").trim()
      || String(data?.html || "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
    const providerMessageId = String(data?.email_id || data?.id || data?.message_id || "").trim() || null;
    const receivedAt = String(data?.created_at || data?.timestamp || new Date().toISOString());

    // Some Resend inbound payloads carry only metadata; fetch the full message
    // body via the API when the webhook didn't include it.
    if (!bodyText && providerMessageId) {
      try {
        bodyText = await fetchInboundEmailBody(providerMessageId);
      } catch (error) {
        console.error("[webhooks/resend-inbound] Failed to fetch reply:", error);
        res.status(502).json({ error: "Unable to retrieve reply; retry delivery" });
        return;
      }
    }

    const { error } = await supabaseAdmin.from("enquiry_email_replies").insert({
      tenant_id: enquiry.tenant_id,
      enquiry_id: enquiry.id,
      job_id: enquiry.linked_job_id,
      from_email: fromEmail || null,
      to_email: recipients[0] || null,
      subject: subject || null,
      body_text: bodyText || null,
      provider_message_id: providerMessageId,
      received_at: receivedAt,
    });

    if (error) {
      console.error("[webhooks/resend-inbound] Failed to store reply:", error.message);
      res.status(500).json({ error: "Failed to store reply" });
      return;
    }

    // Notify the office that a customer has replied.
    try {
      await notifyUsersForEvent({
        tenantId: String(enquiry.tenant_id),
        eventType: "customer_communications",
        title: "New customer reply",
        body: `${fromEmail || "A customer"} replied${subject ? `: ${subject}` : ""}`,
        url: `/enquiries/${enquiry.id}`,
        eventKey: providerMessageId ? `enquiry_reply:${providerMessageId}` : undefined,
        targetRoles: ["admin", "office_staff"],
        data: { type: "enquiry_email_reply", enquiryId: enquiry.id, jobId: enquiry.linked_job_id },
      });
    } catch (notifyErr) {
      console.error("[webhooks/resend-inbound] Notification failed:", (notifyErr as Error).message);
    }

    res.json({ received: true, matched: true });
  },
);

router.post(
  "/webhooks/stripe",
  async (req: Request & { rawBody?: Buffer }, res: Response): Promise<void> => {
    const sig = req.headers["stripe-signature"] as string;
    const webhookSecret = await getPlatformSetting("stripe_webhook_secret", "STRIPE_WEBHOOK_SECRET").catch(() => null);

    if (!webhookSecret) {
      res.status(500).json({ error: "Webhook secret not configured" });
      return;
    }

    const stripeClient = await getStripe();
    let event;

    try {
      const rawBody = req.rawBody ?? Buffer.from(JSON.stringify(req.body));
      event = stripeClient.webhooks.constructEvent(rawBody, sig, webhookSecret);
    } catch (err) {
      console.error("[webhook] Signature verification failed:", err);
      res.status(400).json({ error: "Invalid signature" });
      return;
    }

    try {
      switch (event.type) {
        case "checkout.session.async_payment_succeeded":
        case "checkout.session.completed": {
          const checkout = event.data.object;
          if (checkout.payment_status !== "paid") break;
          if (checkout.metadata?.type === "credit_topup") {
            if (!await verifiedMerchant()) throw new Error("Unverified Stripe merchant");
            const receipt = paidReceipt(checkout);
            const { error } = await supabaseAdmin.rpc("fulfil_addon_payment", receipt);
            if (error) throw new Error("Failed to fulfil add-on payment: " + error.message);
            bustInitCache(receipt.p_tenant);
            break;
          }
          if (checkout.mode !== "subscription" || !checkout.metadata?.plan_id ||
              typeof checkout.customer !== "string" || typeof checkout.subscription !== "string") break;
          const session = { metadata: checkout.metadata, customer: checkout.customer, subscription: checkout.subscription };
          const tenantId = session.metadata?.tenant_id;
          if (!tenantId) break;

          const updates: Record<string, unknown> = {
            status: "active",
            trial_ends_at: null,
            subscription_started_at: new Date().toISOString(),
          };
          if (session.customer) updates.stripe_customer_id = session.customer;
          if (session.subscription) updates.stripe_subscription_id = session.subscription;
          if (session.metadata?.plan_id) updates.plan_id = session.metadata.plan_id;

          if (session.subscription) {
            const sub = await stripeClient.subscriptions.retrieve(session.subscription as string);
            const periodEnd = sub.items.data[0]?.current_period_end;
            if (!periodEnd) throw new Error("Subscription has no current billing period");
            updates.subscription_renewal_at = new Date(periodEnd * 1000).toISOString();
            const seatPriceId = sub.metadata.additional_user_price_id;
            updates.stripe_per_seat_item_id = sub.items.data.find((item) => item.price.id === seatPriceId)?.id ?? null;
          }

          const { error: updateError } = await supabaseAdmin.from("tenants").update(updates).eq("id", tenantId);
          if (updateError) throw new Error(`Failed to activate subscription: ${updateError.message}`);
          bustInitCache(tenantId);
          if (session.subscription) await syncSeats(tenantId);

          await supabaseAdmin.from("platform_audit_log").insert({
            event_type: "subscription_activated",
            entity_type: "tenant",
            entity_id: tenantId,
            detail: { stripe_customer: session.customer, stripe_subscription: session.subscription },
          });
          break;
        }

        case "invoice.payment_succeeded": {
          const invoice = event.data.object as {
            customer?: string;
            subscription?: string;
            parent?: { subscription_details?: { subscription?: string | { id: string } } | null } | null;
            amount_paid?: number;
            currency?: string;
            hosted_invoice_url?: string;
            lines?: { data?: Array<{ period?: { end?: number } }> };
          };

          const { data: tenant } = await supabaseAdmin
            .from("tenants")
            .select("id, contact_email, company_name")
            .eq("stripe_customer_id", invoice.customer!)
            .maybeSingle();

          const subscriptionRef = invoice.parent?.subscription_details?.subscription ?? invoice.subscription;
          const subscriptionId = typeof subscriptionRef === "string" ? subscriptionRef : subscriptionRef?.id;
          if (tenant && subscriptionId) {
            const sub = await stripeClient.subscriptions.retrieve(subscriptionId);
            const periodEnd = sub.items.data[0]?.current_period_end;
            if (!periodEnd) throw new Error("Subscription has no current billing period");
            const renewalAt = new Date(periodEnd * 1000).toISOString();

            await supabaseAdmin.from("tenants").update({
              status: "active",
              subscription_renewal_at: renewalAt,
            }).eq("id", tenant.id);

            await supabaseAdmin.from("platform_audit_log").insert({
              actor_email: "stripe",
              event_type: "subscription_renewed",
              entity_type: "tenant",
              entity_id: tenant.id,
              detail: { amount_paid: invoice.amount_paid, currency: invoice.currency, renewal_at: renewalAt },
            });

            if (tenant.contact_email && invoice.amount_paid && invoice.currency && invoice.hosted_invoice_url) {
              await sendInvoiceEmail(
                tenant.contact_email,
                tenant.company_name,
                invoice.amount_paid,
                invoice.currency,
                renewalAt,
                invoice.hosted_invoice_url,
              );
            }
          }
          break;
        }

        case "invoice.payment_failed": {
          const invoice = event.data.object as {
            customer?: string;
            amount_due?: number;
            currency?: string;
          };

          const { data: tenant } = await supabaseAdmin
            .from("tenants")
            .select("id, contact_email, company_name")
            .eq("stripe_customer_id", invoice.customer!)
            .maybeSingle();

          if (tenant) {
            await supabaseAdmin.from("tenants").update({ status: "payment_overdue" }).eq("id", tenant.id);

            if (tenant.contact_email && invoice.amount_due && invoice.currency) {
              await sendPaymentFailedEmail(
                tenant.contact_email,
                tenant.company_name,
                invoice.amount_due,
                invoice.currency,
                BILLING_URL,
              );
            }
          }
          break;
        }

        case "customer.subscription.updated": {
          // No addon sync needed in the simplified plan model.
          // Per-seat quantity changes are pushed from the API, not pulled from Stripe.
          break;
        }

        case "customer.subscription.deleted": {
          const sub = event.data.object as { customer?: string };

          const { data: tenant } = await supabaseAdmin
            .from("tenants")
            .select("id")
            .eq("stripe_customer_id", sub.customer!)
            .maybeSingle();

          if (tenant) {
            await Promise.all([
              supabaseAdmin.from("tenants").update({
                status: "cancelled",
                stripe_subscription_id: null,
              }).eq("id", tenant.id),
              supabaseAdmin.from("tenant_storage_subscriptions").update({
                is_active: false,
                updated_at: new Date().toISOString(),
              }).eq("tenant_id", tenant.id),
            ]);

            await supabaseAdmin.from("platform_audit_log").insert({
              event_type: "subscription_cancelled",
              entity_type: "tenant",
              entity_id: tenant.id,
              detail: { stripe_customer: sub.customer },
            });
          }
          break;
        }

        default:
          break;
      }

      res.json({ received: true });
    } catch (err) {
      console.error("[webhook] Handler error:", err);
      res.status(500).json({ error: "Webhook handler failed" });
    }
  }
);

async function recordInvoiceCheckout(session: Stripe.Checkout.Session, accountId: string | undefined): Promise<void> {
  const invoiceId = session.metadata?.invoice_id;
  const tenantId = session.metadata?.tenant_id;
  if (!invoiceId || !tenantId || session.payment_status !== "paid") return;

  // Connected accounts control their own session metadata, so the tenant ID in
  // it is only trusted when the event came from that tenant's Stripe account.
  const { data: tenant, error: tenantError } = await supabaseAdmin.from("tenants")
    .select("stripe_connect_account_id").eq("id", tenantId).maybeSingle();
  if (tenantError) throw new Error(`Failed to load tenant: ${tenantError.message}`);
  if (!accountId || tenant?.stripe_connect_account_id !== accountId) {
    console.error(`[webhook-connect] Ignored session ${session.id}: account ${accountId} does not belong to tenant ${tenantId}`);
    return;
  }

  const [{ data: invoice, error: invoiceError }, { data: recorded, error: recordedError }] = await Promise.all([
    supabaseAdmin.from("invoices")
      .select("id, type, status, invoice_number, total, paid_amount, currency")
      .eq("id", invoiceId).eq("tenant_id", tenantId).maybeSingle(),
    supabaseAdmin.from("invoice_payments").select("id")
      .eq("invoice_id", invoiceId).eq("tenant_id", tenantId).eq("payment_reference", session.id).limit(1),
  ]);
  if (invoiceError || recordedError) throw new Error(`Failed to load invoice: ${(invoiceError ?? recordedError)!.message}`);
  if (!invoice || invoice.type !== "invoice") {
    console.error(`[webhook-connect] Paid session ${session.id} has no matching invoice ${invoiceId}`);
    return;
  }
  if (recorded?.length) return;
  if (session.currency !== String(invoice.currency || "gbp").toLowerCase()) {
    console.error(`[webhook-connect] Paid session ${session.id} currency does not match invoice ${invoiceId}`);
    return;
  }

  const receivedPence = session.amount_total ?? 0;
  const closed = ["paid", "cancelled", "declined", "converted"].includes(invoice.status);
  const owedPence = closed ? 0 : invoiceBalancePence(invoice);
  const appliedPence = Math.min(receivedPence, owedPence);

  if (appliedPence > 0) {
    await recordInvoicePayment({
      invoiceId,
      tenantId,
      amount: appliedPence / 100,
      paymentDate: new Date().toISOString().slice(0, 10),
      paymentMethod: "card",
      paymentReference: session.id,
    });
    console.log(`[webhook-connect] Recorded card payment for invoice ${invoiceId}`);
    void sendReceiptForInvoice(invoiceId, tenantId, appliedPence / 100, "card");
  }
  if (receivedPence > appliedPence) {
    await notifyExcessCardPayment(tenantId, String(invoice.invoice_number), session, receivedPence - appliedPence);
  }
}

/** Tells the tenant about card money that could not be applied to the invoice, so they can refund it. */
async function notifyExcessCardPayment(tenantId: string, invoiceNumber: string, session: Stripe.Checkout.Session, excessPence: number): Promise<void> {
  console.error(`[webhook-connect] Session ${session.id} exceeds the balance of invoice ${invoiceNumber} by ${excessPence}`);
  try {
    const { data: company } = await supabaseAdmin.from("company_settings").select("email, name, trading_name")
      .eq("tenant_id", tenantId).eq("singleton_id", "default").maybeSingle();
    if (!company?.email) return;
    const excess = new Intl.NumberFormat("en-GB", { style: "currency", currency: session.currency || "gbp" }).format(excessPence / 100);
    const paymentId = typeof session.payment_intent === "string" ? session.payment_intent : session.id;
    await sendSimpleNotification(
      company.email,
      `Card overpayment on invoice ${invoiceNumber}`,
      `A customer paid ${excess} more than was due on invoice ${invoiceNumber}. This can happen if the invoice was changed, cancelled or paid another way while they were checking out.\n\nThe extra amount is in your Stripe account but is not recorded against the invoice. You may need to refund it in Stripe.\n\nStripe payment: ${paymentId}`,
      { tenantId, emailType: "card_overpayment", companyDetails: company, idempotencyKey: `card-overpayment-${session.id}` },
    );
  } catch (error) {
    console.error("[webhook-connect] Overpayment notification failed:", (error as Error).message);
  }
}

// ── POST /webhooks/stripe-connect ────────────────────────────────────────────
// Handles events from connected accounts (e.g. customer invoice payments).
// Stripe sends these with a Stripe-Account header identifying the tenant account.

router.post(
  "/webhooks/stripe-connect",
  async (req: Request & { rawBody?: Buffer }, res: Response): Promise<void> => {
    const sig = req.headers["stripe-signature"] as string;
    const webhookSecret = await getPlatformSetting("stripe_connect_webhook_secret", "STRIPE_CONNECT_WEBHOOK_SECRET").catch(() => null);

    if (!webhookSecret) {
      console.error("[webhook-connect] Event ignored: stripe_connect_webhook_secret is not configured");
      res.json({ received: true });
      return;
    }

    const stripeClient = await getStripe();
    let event;

    try {
      const rawBody = req.rawBody ?? Buffer.from(JSON.stringify(req.body));
      event = stripeClient.webhooks.constructEvent(rawBody, sig, webhookSecret);
    } catch (err) {
      console.error("[webhook-connect] Signature verification failed:", err);
      res.status(400).json({ error: "Invalid signature" });
      return;
    }

    try {
      if (event.type === "checkout.session.completed") {
        await recordInvoiceCheckout(event.data.object, event.account);
      }

      res.json({ received: true });
    } catch (err) {
      console.error("[webhook-connect] Handler error:", err);
      res.status(500).json({ error: "Webhook handler failed" });
    }
  }
);

// ─── GoCardless webhook ───────────────────────────────────────────────────────
// POST /webhooks/gocardless
// Listens for billing_request.fulfilled events and marks invoices paid.
router.post(
  "/webhooks/gocardless",
  async (req: Request & { rawBody?: Buffer }, res: Response): Promise<void> => {
    const webhookSecret = await getPlatformSetting("gocardless_webhook_secret", "GOCARDLESS_WEBHOOK_SECRET").catch(() => null);
    if (!webhookSecret) { res.json({ received: true }); return; }

    // Verify HMAC-SHA256 signature
    const sig = req.headers["webhook-signature"] as string | undefined;
    if (!sig) { res.status(400).json({ error: "Missing signature" }); return; }

    const rawBody = req.rawBody ?? Buffer.from(JSON.stringify(req.body));
    const expected = crypto.createHmac("sha256", webhookSecret).update(rawBody).digest("hex");
    if (!crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) {
      res.status(400).json({ error: "Invalid signature" });
      return;
    }

    try {
      const { events } = req.body as {
        events: Array<{
          resource_type: string;
          action: string;
          links: { billing_request?: string };
        }>;
      };

      for (const event of events || []) {
        if (event.resource_type === "billing_requests" && event.action === "fulfilled") {
          const billingRequestId = event.links.billing_request;
          if (!billingRequestId) continue;

          const { data: inv } = await supabaseAdmin
            .from("invoices")
            .select("id, status, total, tenant_id")
            .eq("gocardless_billing_request_id", billingRequestId)
            .maybeSingle();

          if (inv && !["paid", "cancelled"].includes((inv as any).status)) {
            const nowIso = new Date().toISOString();
            const gcTotal = Number((inv as any).total);

            await recordInvoicePayment({
              invoiceId: (inv as any).id,
              tenantId: (inv as any).tenant_id,
              amount: gcTotal,
              paymentDate: nowIso.slice(0, 10),
              paymentMethod: "direct_debit",
              paymentReference: billingRequestId || null,
            });

            console.log(`[webhook-gc] Invoice ${(inv as any).id} marked paid via GoCardless`);
            void sendReceiptForInvoice((inv as any).id, (inv as any).tenant_id, gcTotal, "gocardless");
          }
        }
      }

      res.json({ received: true });
    } catch (err) {
      console.error("[webhook-gc] Handler error:", err);
      res.status(500).json({ error: "Webhook handler failed" });
    }
  },
);

export default router;
