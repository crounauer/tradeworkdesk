import { Router } from "express";
import { requireAuth, requireTenant, requireRole, type AuthenticatedRequest } from "../middlewares/auth";
import { getStripe, requireStripe } from "../lib/stripe";
import { supabaseAdmin } from "../lib/supabase";
import { getCurrentUserCount, topUpAddonCredits, getStorageUsed, getEffectiveStorageLimit } from "../lib/tenant-limits";
import { bustInitCache } from "./platform";
import { matchesMonthlyGbpPrice, defaultBundleId, checkoutIssue, verifyMonthlyPlan, type MonthlyPlan } from "../lib/plan-stripe-price";

const router = Router();

const APP_URL = process.env.APP_URL || "https://tradeworkdesk.co.uk";

// Returns the combined plan used for new subscriptions.
async function getActivePlan(id = defaultBundleId) {
  const { data, error } = await supabaseAdmin
    .from("plans")
    .select("id, stripe_price_id, stripe_per_seat_price_id, monthly_price, per_user_price, max_users")
    .eq("id", id)
    .neq("id", "00000000-0000-0000-0000-000000000000")
    .eq("is_active", true)
    .eq("is_legacy", false)
    .maybeSingle();
  if (error) throw new Error(`Failed to load the active plan: ${error.message}`);
  return data as (MonthlyPlan & { id: string }) | null;
}

/**
 * Sync the per-seat Stripe subscription item quantity for a tenant.
 * Called after a user is added or removed. Safe to call even if the tenant
 * is on a trial or does not yet have a subscription.
 */
export async function syncSeats(tenantId: string): Promise<void> {
  const { data: tenantRaw, error: tenantError } = await supabaseAdmin
    .from("tenants")
    .select("stripe_subscription_id, stripe_per_seat_item_id")
    .eq("id", tenantId)
    .single();
  if (tenantError) throw new Error(`Failed to load subscription: ${tenantError.message}`);
  const tenant = tenantRaw as { stripe_subscription_id: string | null; stripe_per_seat_item_id: string | null } | null;

  if (!tenant?.stripe_subscription_id) return; // No active subscription yet

  const stripeClient = await getStripe();
  const userCount = await getCurrentUserCount(tenantId);
  const extraSeats = Math.max(0, userCount - 2);

  if (tenant.stripe_per_seat_item_id && extraSeats === 0) {
    await stripeClient.subscriptionItems.del(tenant.stripe_per_seat_item_id, {
      proration_behavior: "always_invoice",
    });
    const { error } = await supabaseAdmin
      .from("tenants")
      .update({ stripe_per_seat_item_id: null } as Record<string, unknown>)
      .eq("id", tenantId);
    if (error) throw new Error(`Failed to clear additional-user subscription item: ${error.message}`);
  } else if (tenant.stripe_per_seat_item_id) {
    await stripeClient.subscriptionItems.update(tenant.stripe_per_seat_item_id, {
      quantity: extraSeats,
      proration_behavior: "always_invoice",
    });
  } else if (extraSeats > 0) {
    const subscription = await stripeClient.subscriptions.retrieve(tenant.stripe_subscription_id);
    const storedPriceId = subscription.metadata.additional_user_price_id;
    const storedPence = subscription.metadata.additional_user_amount_pence;
    const plan = storedPriceId ? null : await getActivePlan();
    const priceId = storedPriceId || plan?.stripe_per_seat_price_id;
    const amount = storedPriceId ? Number(storedPence) / 100 : Number(plan?.per_user_price);
    if (!priceId) throw new Error("Additional-user Stripe pricing is not configured");
    if (!Number.isFinite(amount) || amount <= 0) {
      throw new Error("Additional-user subscription price is invalid");
    }
    const existingItem = subscription.items.data.find((item) => item.price.id === priceId);
    let itemId: string;
    if (existingItem) {
      if (existingItem.quantity !== extraSeats) {
        await stripeClient.subscriptionItems.update(existingItem.id, {
          quantity: extraSeats,
          proration_behavior: "always_invoice",
        });
      }
      itemId = existingItem.id;
    } else {
      const price = await stripeClient.prices.retrieve(priceId);
      if (!matchesMonthlyGbpPrice(price, amount)) {
        throw new Error("Additional-user Stripe price does not match the plan");
      }
      const item = await stripeClient.subscriptionItems.create({
        subscription: tenant.stripe_subscription_id,
        price: priceId,
        quantity: extraSeats,
        proration_behavior: "always_invoice",
      });
      itemId = item.id;
    }
    const { error } = await supabaseAdmin
      .from("tenants")
      .update({ stripe_per_seat_item_id: itemId } as Record<string, unknown>)
      .eq("id", tenantId);
    if (error) throw new Error(`Failed to store additional-user subscription item: ${error.message}`);
  }
  // else: extraSeats === 0 and no per-seat item — nothing to do
}

router.post("/billing/checkout", requireAuth, requireTenant, requireRole("admin"), async (req: AuthenticatedRequest, res): Promise<void> => {
  const plan = await getActivePlan(req.body?.plan_id);
  if (!plan) { res.status(404).json({ error: "No active plan found" }); return; }
  const stripeClient = await getStripe(false);
  if (!stripeClient || !plan.stripe_price_id || !plan.stripe_per_seat_price_id) {
    res.status(400).json({ error: "Checkout is unavailable. Please contact support." }); return;
  }
  const issue = await verifyMonthlyPlan(plan, id => stripeClient.prices.retrieve(id));
  if (issue) { res.status(400).json({ error: issue }); return; }

  const { data: tenantRaw } = await supabaseAdmin.from("tenants").select("*").eq("id", req.tenantId!).single();
  if (!tenantRaw) { res.status(404).json({ error: "Tenant not found" }); return; }
  if (tenantRaw.stripe_subscription_id) {
    res.status(409).json({ error: "This account already has a subscription." }); return;
  }
  const tenant = tenantRaw as { stripe_customer_id: string | null; contact_email?: string; company_name?: string };

  let customerId: string | undefined = tenant.stripe_customer_id ?? undefined;

  if (!customerId) {
    const customer = await stripeClient.customers.create({
      email: tenant.contact_email || req.userEmail,
      name: tenant.company_name,
      metadata: { tenant_id: req.tenantId! },
    });
    customerId = customer.id;
    const { error } = await supabaseAdmin.from("tenants").update({ stripe_customer_id: customerId } as Record<string, unknown>).eq("id", req.tenantId!);
    if (error) throw new Error(`Failed to store Stripe customer: ${error.message}`);
  }

  const userCount = await getCurrentUserCount(req.tenantId!);
  const extraSeats = Math.max(0, userCount - 2);

  const lineItems: Array<{ price: string; quantity: number }> = [
    { price: plan.stripe_price_id, quantity: 1 },
  ];

  if (plan.stripe_per_seat_price_id && extraSeats > 0) {
    lineItems.push({ price: plan.stripe_per_seat_price_id, quantity: extraSeats });
  }

  const session = await stripeClient.checkout.sessions.create({
    mode: "subscription",
    customer: customerId,
    customer_update: { address: "auto" },
    billing_address_collection: "required",
    line_items: lineItems,
    automatic_tax: { enabled: true },
    subscription_data: {
      metadata: {
        additional_user_price_id: plan.stripe_per_seat_price_id,
        additional_user_amount_pence: String(Math.round(Number(plan.per_user_price) * 100)),
      },
    },
    success_url: `${APP_URL}/billing?success=1`,
    cancel_url: `${APP_URL}/billing?cancelled=1`,
    metadata: {
      tenant_id: req.tenantId!,
      plan_id: plan.id,
    },
    allow_promotion_codes: true,
  });

  res.json({ url: session.url });
});

/**
 * GET /api/billing/plans
 * Returns all active, non-legacy, non-free plans for the plan selector UI.
 */
router.get("/billing/plans", requireAuth, requireTenant, async (_req: AuthenticatedRequest, res): Promise<void> => {
  const { data, error } = await supabaseAdmin
    .from("plans")
    .select("id, name, description, monthly_price, annual_price, per_user_price, max_users, is_popular, sort_order, stripe_price_id, stripe_per_seat_price_id")
    .eq("is_active", true)
    .eq("is_legacy", false)
    .neq("id", "00000000-0000-0000-0000-000000000000")
    .gt("monthly_price", 0)
    .order("sort_order", { ascending: true });

  if (error) { res.status(500).json({ error: error.message }); return; }
  res.json((data ?? []).map(plan => {
    const { stripe_price_id, stripe_per_seat_price_id, ...fields } = plan;
    return { ...fields, is_default: plan.id === defaultBundleId, checkout_configured: !checkoutIssue(plan) };
  }));
});

router.get("/billing/seat-price", requireAuth, requireTenant, requireRole("admin"), async (req: AuthenticatedRequest, res): Promise<void> => {
  const { data: tenant, error } = await supabaseAdmin
    .from("tenants")
    .select("stripe_subscription_id, stripe_per_seat_item_id")
    .eq("id", req.tenantId!)
    .single();
  if (error || !tenant) { res.status(500).json({ error: "Could not load subscription pricing" }); return; }
  if (!tenant.stripe_subscription_id) { res.json({ per_user_price: null }); return; }

  const stripeClient = await getStripe();
  const subscription = await stripeClient.subscriptions.retrieve(tenant.stripe_subscription_id);
  const item = subscription.items.data.find((entry) => entry.id === tenant.stripe_per_seat_item_id);
  const rawPence = item?.price.unit_amount ?? Number(subscription.metadata.additional_user_amount_pence);
  const pence = Number.isFinite(rawPence) && rawPence > 0 ? rawPence : null;
  res.json({ per_user_price: pence == null ? null : pence / 100 });
});

/**
 * POST /api/billing/switch-plan
 * Switch the tenant's plan. For trial tenants, just updates the DB.
 * For active subscribers, also attempts to update the Stripe subscription.
 */
router.post("/billing/switch-plan", requireAuth, requireTenant, requireRole("admin"), async (req: AuthenticatedRequest, res): Promise<void> => {
  const { plan_id } = req.body as { plan_id: string };
  if (!plan_id) { res.status(400).json({ error: "plan_id is required" }); return; }

  const newPlan = await getActivePlan(plan_id);
  if (!newPlan) { res.status(404).json({ error: "Plan not found or inactive" }); return; }

  // Get current tenant
  const { data: tenantRaw } = await supabaseAdmin
    .from("tenants")
    .select("id, status, plan_id, stripe_subscription_id")
    .eq("id", req.tenantId!)
    .single();
  const tenant = tenantRaw as { id: string; status: string; plan_id: string | null; stripe_subscription_id: string | null } | null;

  if (!tenant) { res.status(404).json({ error: "Tenant not found" }); return; }
  if (tenant.plan_id === plan_id) { res.json({ success: true }); return; }

  if (!tenant.stripe_subscription_id) {
    res.status(409).json({ error: "Complete checkout before changing paid plans." }); return;
  }
  const client = await getStripe(false);
  if (!client || !newPlan.stripe_price_id || !newPlan.stripe_per_seat_price_id) {
    res.status(409).json({ error: "Checkout is unavailable for this plan." }); return;
  }
  const issue = await verifyMonthlyPlan(newPlan, id => client.prices.retrieve(id));
  if (issue) { res.status(409).json({ error: issue }); return; }
  const { data: previous } = await supabaseAdmin.from("plans").select("stripe_price_id").eq("id", tenant.plan_id!).maybeSingle();
  const sub = await client.subscriptions.retrieve(tenant.stripe_subscription_id);
  const main = sub.items.data.find(item => item.price.id === previous?.stripe_price_id);
  if (!main || sub.metadata.additional_user_price_id !== newPlan.stripe_per_seat_price_id) {
    res.status(409).json({ error: "Contact support to review existing subscription pricing before switching." }); return;
  }
  try {
    await client.subscriptions.update(sub.id, {
      items: [{ id: main.id, price: newPlan.stripe_price_id }],
      proration_behavior: "always_invoice",
      payment_behavior: "error_if_incomplete",
    });
  } catch {
    res.status(502).json({ error: "Stripe could not confirm the plan change." }); return;
  }
  const { error, data: updated } = await supabaseAdmin.from("tenants")
    .update({ plan_id } as Record<string, unknown>).eq("id", req.tenantId!).select("id").single();
  if (error || !updated) {
    res.status(500).json({ error: "Stripe updated the subscription. Contact support to reconcile your plan." }); return;
  }

  bustInitCache(req.tenantId!);
  res.json({ success: true });
});

// Internal endpoint: re-sync per-seat quantity for the current tenant
router.post("/billing/sync-seats", requireAuth, requireTenant, requireRole("admin"), async (req: AuthenticatedRequest, res): Promise<void> => {
  try {
    await syncSeats(req.tenantId!);
    res.json({ success: true });
  } catch (err) {
    console.error("[syncSeats]", err);
    res.status(500).json({ error: "Failed to sync seats" });
  }
});


router.get("/billing/portal", requireAuth, requireTenant, requireRole("admin"), async (req: AuthenticatedRequest, res): Promise<void> => {
  const stripeClient = await getStripe();

  const { data: tenantRaw } = await supabaseAdmin.from("tenants").select("stripe_customer_id").eq("id", req.tenantId!).single();
  const tenant = tenantRaw as { stripe_customer_id: string | null } | null;
  if (!tenant?.stripe_customer_id) {
    res.status(400).json({ error: "No billing account found. Please upgrade to a paid plan first." });
    return;
  }

  const session = await stripeClient.billingPortal.sessions.create({
    customer: tenant.stripe_customer_id,
    return_url: `${APP_URL}/billing`,
  });

  res.json({ url: session.url });
});

router.get("/billing/payment-method", requireAuth, requireTenant, requireRole("admin"), async (req: AuthenticatedRequest, res): Promise<void> => {
  const stripeClient = await getStripe();

  const { data: tenantRaw } = await supabaseAdmin.from("tenants").select("stripe_customer_id").eq("id", req.tenantId!).single();
  const tenant = tenantRaw as { stripe_customer_id: string | null } | null;
  if (!tenant?.stripe_customer_id) {
    res.json(null);
    return;
  }

  const paymentMethods = await stripeClient.paymentMethods.list({
    customer: tenant.stripe_customer_id,
    type: "card",
    limit: 1,
  });

  const pm = paymentMethods.data[0];
  if (!pm) { res.json(null); return; }

  res.json({
    brand: pm.card?.brand,
    last4: pm.card?.last4,
    exp_month: pm.card?.exp_month,
    exp_year: pm.card?.exp_year,
  });
});

const FREE_PLAN_ID = "00000000-0000-0000-0000-000000000000";

router.post("/me/switch-to-free", requireAuth, requireTenant, requireRole("admin"), async (req: AuthenticatedRequest, res): Promise<void> => {
  const { data: tenantRaw } = await supabaseAdmin
    .from("tenants")
    .select("id, status, plan_id")
    .eq("id", req.tenantId!)
    .single();
  const tenant = tenantRaw as { id: string; status: string; plan_id: string | null } | null;

  if (!tenant) {
    res.status(404).json({ error: "Tenant not found" });
    return;
  }

  if (tenant.status !== "trial") {
    res.status(400).json({ error: "Only trial accounts can switch to the free plan" });
    return;
  }

  const { error } = await supabaseAdmin
    .from("tenants")
    .update({
      plan_id: FREE_PLAN_ID,
      status: "active" as const,
      trial_ends_at: null,
    } as Record<string, unknown>)
    .eq("id", req.tenantId!);

  if (error) {
    res.status(500).json({ error: error.message });
    return;
  }

  await (supabaseAdmin.from("platform_audit_log") as unknown as { insert: (v: Record<string, unknown>) => Promise<unknown> }).insert({
    actor_id: req.userId,
    actor_email: req.userEmail,
    event_type: "switched_to_free_plan",
    entity_type: "tenant",
    entity_id: req.tenantId,
    detail: { previous_status: tenant.status, previous_plan_id: tenant.plan_id },
  });

  res.json({ success: true });
});

// ─────────────────────────────────────────────────────────────────────────────
// Usage credit management
// ─────────────────────────────────────────────────────────────────────────────

/**
 * GET /api/billing/credits
 * Returns credit balances for all usage-based addons this tenant has access to.
 */
router.get("/billing/credits", requireAuth, requireTenant, requireRole("admin"), async (req: AuthenticatedRequest, res): Promise<void> => {
  // Show credits for addons the tenant is subscribed to, PLUS always include
  // key usage addons so tenants can buy credits without subscribing first.
  const [subscriptionsResult, extraStorageAddonResult, aiBlogAddonResult, smsAddonResult, addressLookupAddonResult] = await Promise.all([
    supabaseAdmin.from("tenant_addons").select("addon_id").eq("tenant_id", req.tenantId!).eq("is_active", true),
    supabaseAdmin.from("addons").select("id").eq("billing_model", "usage").eq("is_active", true).contains("feature_keys", ["extra_photo_storage"]).maybeSingle(),
    supabaseAdmin.from("addons").select("id").eq("billing_model", "usage").eq("is_active", true).contains("feature_keys", ["ai_blog_writing"]).maybeSingle(),
    supabaseAdmin.from("addons").select("id").eq("billing_model", "usage").eq("is_active", true).contains("feature_keys", ["sms_messaging"]).maybeSingle(),
    supabaseAdmin.from("addons").select("id").eq("billing_model", "usage").eq("is_active", true).contains("feature_keys", ["uk_address_lookup"]).maybeSingle(),
  ]);

  const subscribedAddonIds = ((subscriptionsResult.data ?? []) as { addon_id: string }[]).map(a => a.addon_id);
  const extraStorageAddonId = (extraStorageAddonResult.data as { id: string } | null)?.id ?? null;
  const aiBlogAddonId = (aiBlogAddonResult.data as { id: string } | null)?.id ?? null;
  const smsAddonId = (smsAddonResult.data as { id: string } | null)?.id ?? null;
  const addressLookupAddonId = (addressLookupAddonResult.data as { id: string } | null)?.id ?? null;

  // Always include these addons so tenants can purchase without requiring a prior subscription toggle
  const addonIdSet = new Set(subscribedAddonIds);
  if (extraStorageAddonId) addonIdSet.add(extraStorageAddonId);
  if (aiBlogAddonId) addonIdSet.add(aiBlogAddonId);
  if (smsAddonId) addonIdSet.add(smsAddonId);
  if (addressLookupAddonId) addonIdSet.add(addressLookupAddonId);

  if (addonIdSet.size === 0) { res.json([]); return; }

  const { data: usageAddons } = await supabaseAdmin
    .from("addons")
    .select("id, name, description, feature_keys, usage_unit_label, usage_bundle_size, usage_bundle_price, small_bundle_size, small_bundle_price")
    .eq("billing_model", "usage")
    .eq("is_active", true)
    .in("id", Array.from(addonIdSet))
    .order("sort_order");

  if (!usageAddons || usageAddons.length === 0) { res.json([]); return; }

  const addonIds = (usageAddons as { id: string }[]).map(a => a.id);

  const { data: credits } = await supabaseAdmin
    .from("tenant_addon_credits")
    .select("addon_id, credits_remaining, total_purchased, updated_at")
    .eq("tenant_id", req.tenantId!)
    .in("addon_id", addonIds);

  const creditMap = new Map<string, { credits_remaining: number; total_purchased: number; updated_at: string }>();
  for (const c of (credits ?? []) as { addon_id: string; credits_remaining: number; total_purchased: number; updated_at: string }[]) {
    creditMap.set(c.addon_id, c);
  }

  const result = (usageAddons as Record<string, unknown>[]).map(a => ({
    ...a,
    credits_remaining: creditMap.get(a.id as string)?.credits_remaining ?? 0,
    total_purchased: creditMap.get(a.id as string)?.total_purchased ?? 0,
    last_topped_up: creditMap.get(a.id as string)?.updated_at ?? null,
  }));

  res.json(result);
});

/**
 * POST /api/billing/credits/:addonId/buy
 * Body: { bundles: number }  — number of bundles to purchase
 * Takes payment through Stripe before updating the credit balance.
 */
router.post("/billing/credits/:addonId/buy", requireAuth, requireTenant, requireRole("admin"), async (req: AuthenticatedRequest, res): Promise<void> => {
  const addonId = Array.isArray(req.params.addonId) ? req.params.addonId[0] : req.params.addonId;
  const bundles = Math.max(1, Math.floor(Number(req.body.bundles) || 1));
  const bundleType: "small" | "standard" = req.body.bundle_type === "small" ? "small" : "standard";

  const { data: addonRaw } = await supabaseAdmin
    .from("addons")
    .select("id, name, billing_model, usage_bundle_size, usage_bundle_price, small_bundle_size, small_bundle_price, stripe_price_id")
    .eq("id", addonId)
    .eq("billing_model", "usage")
    .eq("is_active", true)
    .maybeSingle();

  if (!addonRaw) { res.status(404).json({ error: "Usage-based addon not found" }); return; }
  const addon = addonRaw as { id: string; name: string; usage_bundle_size: number | null; usage_bundle_price: number | null; small_bundle_size: number | null; small_bundle_price: number | null; stripe_price_id: string | null };

  const useSmall = bundleType === "small" && addon.small_bundle_size != null && addon.small_bundle_price != null;
  const effectiveBundleSize = useSmall ? addon.small_bundle_size! : (addon.usage_bundle_size ?? 1000);
  const bundlePrice = useSmall ? addon.small_bundle_price! : (addon.usage_bundle_price ?? 10);
  const totalCharge = bundlePrice * bundles;

  // Stripe: charge now if tenant has active subscription; otherwise start a one-off checkout.
  const stripeClient = await getStripe(false);
  if (!stripeClient || !addon.stripe_price_id || !Number.isFinite(totalCharge) || totalCharge <= 0) {
    console.error("[billing/credits/buy] Stripe or credit pricing is not configured");
    res.status(503).json({ error: "Credit purchases are temporarily unavailable. Please contact support." });
    return;
  }
  {
    const { data: tenantRaw } = await supabaseAdmin
      .from("tenants")
      .select("stripe_customer_id, stripe_subscription_id, contact_email, company_name")
      .eq("id", req.tenantId!)
      .single();
    const tenant = tenantRaw as {
      stripe_customer_id: string | null;
      stripe_subscription_id: string | null;
      contact_email: string | null;
      company_name: string | null;
    } | null;

    let customerId = tenant?.stripe_customer_id ?? null;
    if (!customerId) {
      const customer = await stripeClient.customers.create({
        email: tenant?.contact_email || req.userEmail,
        name: tenant?.company_name || undefined,
        metadata: { tenant_id: req.tenantId! },
      });
      customerId = customer.id;
      await supabaseAdmin.from("tenants").update({ stripe_customer_id: customerId } as Record<string, unknown>).eq("id", req.tenantId!);
    }
    if (!customerId) {
      res.status(503).json({ error: "Could not set up payment. Please contact support." });
      return;
    }

    if (tenant?.stripe_subscription_id) {
      try {
        // Create an invoice item so the charge appears on their next invoice
        await stripeClient.invoiceItems.create({
          customer: customerId,
          amount: Math.round(totalCharge * 100), // pence
          currency: "gbp",
          description: `${addon.name} — ${bundles} × ${effectiveBundleSize.toLocaleString()} credits`,
        });
        // Immediately finalise via a one-off invoice
        const invoice = await stripeClient.invoices.create({
          customer: customerId,
          auto_advance: true,
        });
        await stripeClient.invoices.finalizeInvoice(invoice.id);
        const paidInvoice = await stripeClient.invoices.pay(invoice.id);
        if (paidInvoice.status !== "paid") throw new Error("Stripe invoice is not paid");
      } catch (stripeErr) {
        console.error("[billing/credits/buy] Stripe error:", stripeErr);
        res.status(402).json({ error: "Payment failed. Please check your payment method." });
        return;
      }
    } else {
      const lineItem = !useSmall
        ? { price: addon.stripe_price_id, quantity: bundles }
        : {
            price_data: {
              currency: "gbp",
              product_data: { name: `${addon.name} credits` },
              unit_amount: Math.round(bundlePrice * 100),
            },
            quantity: bundles,
          };

      const session = await stripeClient.checkout.sessions.create({
        mode: "payment",
        customer: customerId,
        line_items: [lineItem as any],
        success_url: `${APP_URL}/billing?credits_success=1`,
        cancel_url: `${APP_URL}/billing?credits_cancelled=1`,
        metadata: {
          type: "credit_topup",
          tenant_id: req.tenantId!,
          addon_id: addonId || "",
          bundles: String(bundles),
          bundle_size: String(effectiveBundleSize),
          bundle_type: String(bundleType || ""),
        },
      });

      res.json({ ok: true, pending_payment: true, checkout_url: session.url });
      return;
    }
  }

  const result = await topUpAddonCredits(req.tenantId!, addonId, bundles, useSmall ? effectiveBundleSize : undefined);
  res.json({ ok: true, ...result, bundles_purchased: bundles, total_charged: totalCharge });
});

// ─────────────────────────────────────────────────────────────────────────────
// Self-service addon management
// ─────────────────────────────────────────────────────────────────────────────

/**
 * GET /api/billing/storage-usage
 * Returns fresh (uncached) storage stats for the current tenant.
 */
router.get("/billing/storage-usage", requireAuth, requireTenant, requireRole("admin"), async (req: AuthenticatedRequest, res): Promise<void> => {
  const [usedBytes, limitBytes, fileCountResult] = await Promise.all([
    getStorageUsed(req.tenantId!),
    getEffectiveStorageLimit(req.tenantId!),
    supabaseAdmin.from("file_attachments").select("id", { count: "exact", head: true }).eq("tenant_id", req.tenantId!),
  ]);

  res.json({ used_bytes: usedBytes, file_count: fileCountResult.count ?? 0, limit_bytes: limitBytes });
});

/**
 * GET /api/billing/addons
 * Returns all available addons together with the tenant's current subscription status for each.
 */
router.get("/billing/addons", requireAuth, requireTenant, requireRole("admin"), async (req: AuthenticatedRequest, res): Promise<void> => {
  const [{ data: addons }, { data: tenantAddons }] = await Promise.all([
    supabaseAdmin
      .from("addons")
      .select("id, name, description, feature_keys, monthly_price, annual_price, is_per_seat, sort_order, is_active")
      .eq("is_active", true)
      .order("sort_order"),
    supabaseAdmin
      .from("tenant_addons")
      .select("addon_id, is_active, quantity, stripe_subscription_item_id")
      .eq("tenant_id", req.tenantId!),
  ]);

  const tenantAddonMap = new Map<string, { is_active: boolean; quantity: number; stripe_subscription_item_id: string | null }>();
  for (const ta of (tenantAddons ?? []) as { addon_id: string; is_active: boolean; quantity: number; stripe_subscription_item_id: string | null }[]) {
    tenantAddonMap.set(ta.addon_id, ta);
  }

  const result = (addons ?? []).map((a: Record<string, unknown>) => ({
    ...(a as object),
    subscribed: tenantAddonMap.get(a.id as string)?.is_active ?? false,
    quantity: tenantAddonMap.get(a.id as string)?.quantity ?? 0,
  }));

  res.json(result);
});

/**
 * POST /api/billing/addons/:addonId/subscribe
 * Subscribe the tenant to an addon. Updates Stripe if subscription exists.
 */
router.post("/billing/addons/:addonId/subscribe", requireAuth, requireTenant, requireRole("admin"), async (req: AuthenticatedRequest, res): Promise<void> => {
  const { addonId } = req.params;

  const { data: addon } = await supabaseAdmin
    .from("addons")
    .select("id, name, monthly_price, stripe_price_id, is_active")
    .eq("id", addonId)
    .eq("is_active", true)
    .maybeSingle();

  if (!addon) { res.status(404).json({ error: "Addon not found or inactive" }); return; }

  // Upsert tenant_addon row
  const { error: upsertError } = await supabaseAdmin
    .from("tenant_addons")
    .upsert(
      {
        tenant_id: req.tenantId!,
        addon_id: addonId,
        is_active: true,
        quantity: 1,
        activated_at: new Date().toISOString(),
      } as Record<string, unknown>,
      { onConflict: "tenant_id,addon_id" }
    );

  if (upsertError) {
    console.error("[billing/subscribe] upsert error:", upsertError);
    res.status(500).json({ error: upsertError.message }); return;
  }

  // Bust init cache so features activate immediately
  if (req.tenantId) bustInitCache(req.tenantId);

  // Stripe: add subscription item if tenant has an active subscription and addon has a price ID
  const stripeClient = requireStripe(false);
  const addonRow = addon as { stripe_price_id: string | null };
  if (stripeClient && addonRow.stripe_price_id) {
    const { data: tenantRaw } = await supabaseAdmin
      .from("tenants")
      .select("stripe_subscription_id")
      .eq("id", req.tenantId!)
      .single();
    const stripeSubId = (tenantRaw as { stripe_subscription_id: string | null } | null)?.stripe_subscription_id;

    if (stripeSubId) {
      try {
        const item = await stripeClient.subscriptionItems.create({
          subscription: stripeSubId,
          price: addonRow.stripe_price_id,
          quantity: 1,
          proration_behavior: "always_invoice",
        });
        await supabaseAdmin
          .from("tenant_addons")
          .update({ stripe_subscription_item_id: item.id } as Record<string, unknown>)
          .eq("tenant_id", req.tenantId!)
          .eq("addon_id", addonId);
      } catch (stripeErr) {
        console.error("[billing/addons/subscribe] Stripe error:", stripeErr);
        // Non-fatal: DB is already updated
      }
    }
  }

  res.json({ success: true });
});

/**
 * DELETE /api/billing/addons/:addonId/subscribe
 * Unsubscribe the tenant from an addon. Updates Stripe if subscription item exists.
 */
router.delete("/billing/addons/:addonId/subscribe", requireAuth, requireTenant, requireRole("admin"), async (req: AuthenticatedRequest, res): Promise<void> => {
  const { addonId } = req.params;

  const { data: existing, error: fetchError } = await supabaseAdmin
    .from("tenant_addons")
    .select("id, stripe_subscription_item_id")
    .eq("tenant_id", req.tenantId!)
    .eq("addon_id", addonId)
    .maybeSingle();

  if (fetchError) {
    console.error("[billing/addons/unsubscribe] fetch error:", fetchError);
    res.status(500).json({ error: fetchError.message }); return;
  }

  // Idempotent: if no row exists the addon is already inactive — succeed silently
  if (!existing) {
    res.json({ success: true }); return;
  }

  const row = existing as { id: string; stripe_subscription_item_id: string | null };

  const { error } = await supabaseAdmin
    .from("tenant_addons")
    .update({ is_active: false, deactivated_at: new Date().toISOString() } as Record<string, unknown>)
    .eq("tenant_id", req.tenantId!)
    .eq("addon_id", addonId);

  if (error) { res.status(500).json({ error: error.message }); return; }

  // Bust init cache so features deactivate immediately
  if (req.tenantId) bustInitCache(req.tenantId);

  // Stripe: remove subscription item
  if (row.stripe_subscription_item_id) {
    const stripeClient = requireStripe(false);
    if (stripeClient) {
      try {
        await stripeClient.subscriptionItems.del(row.stripe_subscription_item_id, {
          proration_behavior: "always_invoice",
        });
        await supabaseAdmin
          .from("tenant_addons")
          .update({ stripe_subscription_item_id: null } as Record<string, unknown>)
          .eq("tenant_id", req.tenantId!)
          .eq("addon_id", addonId);
      } catch (stripeErr) {
        console.error("[billing/addons/unsubscribe] Stripe error:", stripeErr);
      }
    }
  }

  res.json({ success: true });
});

export default router;
