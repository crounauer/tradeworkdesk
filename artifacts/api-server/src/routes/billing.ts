import { salesEnabled, verifiedMerchant, verifiedPack, verifiedStoragePack, quotePack, type CreditPack } from "../lib/addon-payments";
import { planManagedFilter } from "../lib/plan-managed-addons";
import { Router } from "express";
import { requireAuth, requireTenant, requireRole, type AuthenticatedRequest } from "../middlewares/auth";
import { getStripe } from "../lib/stripe";
import { supabaseAdmin } from "../lib/supabase";
import { getCurrentUserCount, getStorageUsed, getEffectiveStorageLimit } from "../lib/tenant-limits";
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
    supabaseAdmin.from("addons").select("id").eq("is_active", true).contains("feature_keys", ["extra_photo_storage"]).maybeSingle(),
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
    .select("id, name, description, feature_keys, billing_model, monthly_price, usage_unit_label, usage_bundle_size, usage_bundle_price, small_bundle_size, small_bundle_price, stripe_price_id")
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

  const merchant = salesEnabled() ? await verifiedMerchant() : null;
  const result = await Promise.all(usageAddons.map(async (a) => {
    const { stripe_price_id, ...fields } = a;
    const isStorage = (a.feature_keys as string[]).includes("extra_photo_storage");
    return {
      ...fields,
      purchase_available: !!merchant && (isStorage
        ? await verifiedStoragePack(merchant, a)
        : await verifiedPack(merchant, a)),
      credits_remaining: creditMap.get(a.id)?.credits_remaining ?? 0,
      total_purchased: creditMap.get(a.id)?.total_purchased ?? 0,
      last_topped_up: creditMap.get(a.id)?.updated_at ?? null,
    };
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
  const unavailable = () => { res.status(503).json({ error: "Credit purchases are temporarily unavailable. Existing balances are unchanged." }); };
  if (!salesEnabled()) return unavailable();
  const { data, error } = await supabaseAdmin.from("addons")
    .select("id, name, feature_keys, usage_bundle_size, usage_bundle_price, small_bundle_size, small_bundle_price, stripe_price_id")
    .eq("id", addonId).eq("billing_model", "usage").eq("is_active", true).maybeSingle();
  if (error) return unavailable();
  if (!data) { res.status(404).json({ error: "Credit package not found" }); return; }
  const addon = data as CreditPack;
  const quote = quotePack(addon, req.body?.bundle_type ?? "standard", req.body?.bundles);
  if (!quote) { res.status(400).json({ error: "Invalid package or quantity" }); return; }
  if (!addon.stripe_price_id) return unavailable();
  const client = await verifiedMerchant();
  if (!client || !await verifiedPack(client, addon)) return unavailable();

  const { data: tenant, error: tenantError } = await supabaseAdmin.from("tenants")
    .select("stripe_customer_id, contact_email, company_name").eq("id", req.tenantId!).single();
  if (tenantError || !tenant) return unavailable();
  let customer = tenant.stripe_customer_id;
  if (!customer) {
    const created = await client.customers.create({
      email: tenant.contact_email || req.userEmail, name: tenant.company_name || undefined,
      metadata: { tenant_id: req.tenantId! },
    }, { idempotencyKey: "addon-customer-" + req.tenantId });
    const saved = await supabaseAdmin.from("tenants").update({ stripe_customer_id: created.id })
      .eq("id", req.tenantId!).is("stripe_customer_id", null).select("id").single();
    if (saved.error || !saved.data) return unavailable();
    customer = created.id;
  }
  const session = await client.checkout.sessions.create({
    mode: "payment", customer, automatic_tax: { enabled: true }, customer_update: { address: "auto" },
    line_items: [quote.variant === "small"
      ? { price_data: { currency: "gbp", tax_behavior: "exclusive", product_data: { name: addon.name + " credits" }, unit_amount: quote.pence }, quantity: quote.quantity }
      : { price: addon.stripe_price_id, quantity: quote.quantity }],
    success_url: APP_URL + "/billing?credits_success=1", cancel_url: APP_URL + "/billing?credits_cancelled=1",
    metadata: { type: "credit_topup", tenant_id: req.tenantId!, addon_id: addon.id,
      bundles: String(quote.quantity), bundle_size: String(quote.size), bundle_type: quote.variant,
      subtotal_pence: String(quote.quantity * quote.pence) },
  });
  if (!session.url) return unavailable();
  res.json({ ok: true, pending_payment: true, checkout_url: session.url });
});

router.post("/billing/storage/:addonId/subscribe", requireAuth, requireTenant, requireRole("admin"), async (req: AuthenticatedRequest, res): Promise<void> => {
  const packs = Number(req.body?.packs);
  if (!Number.isSafeInteger(packs) || packs < 1 || packs > 100) {
    res.status(400).json({ error: "packs must be between 1 and 100" });
    return;
  }
  if (!salesEnabled()) {
    res.status(503).json({ error: "Storage purchases are temporarily unavailable." });
    return;
  }

  const [{ data: addon, error: addonError }, { data: tenant, error: tenantError }, { data: existing }] = await Promise.all([
    supabaseAdmin.from("addons")
      .select("id, feature_keys, monthly_price, stripe_price_id")
      .eq("id", req.params.addonId)
      .eq("billing_model", "monthly")
      .eq("is_active", true)
      .contains("feature_keys", ["extra_photo_storage"])
      .maybeSingle(),
    supabaseAdmin.from("tenants").select("stripe_customer_id, stripe_subscription_id").eq("id", req.tenantId!).single(),
    supabaseAdmin.from("tenant_storage_subscriptions")
      .select("stripe_subscription_item_id, packs").eq("tenant_id", req.tenantId!).eq("addon_id", req.params.addonId).eq("is_active", true).maybeSingle(),
  ]);
  if (addonError || tenantError || !addon || !tenant?.stripe_subscription_id || !tenant.stripe_customer_id) {
    res.status(503).json({ error: "Storage is unavailable until a paid subscription is active." });
    return;
  }

  const client = await verifiedMerchant();
  if (!client || !await verifiedStoragePack(client, addon)) {
    res.status(503).json({ error: "Storage pricing is not configured for the verified merchant." });
    return;
  }

  const previous = existing as { stripe_subscription_item_id?: string; packs?: number } | null;
  let itemId = previous?.stripe_subscription_item_id;
  if (itemId) {
    const item = await client.subscriptionItems.update(itemId, {
      quantity: packs,
      proration_behavior: "always_invoice",
      payment_behavior: "error_if_incomplete",
    });
    itemId = item.id;
  } else {
    const item = await client.subscriptionItems.create({
      subscription: tenant.stripe_subscription_id,
      price: addon.stripe_price_id!,
      quantity: packs,
      proration_behavior: "always_invoice",
      payment_behavior: "error_if_incomplete",
    });
    itemId = item.id;
  }

  const { error } = await supabaseAdmin.from("tenant_storage_subscriptions").upsert({
    tenant_id: req.tenantId,
    addon_id: addon.id,
    stripe_subscription_item_id: itemId,
    packs,
    is_active: true,
    updated_at: new Date().toISOString(),
  }, { onConflict: "tenant_id,addon_id" });
  if (error) {
    try {
      if (previous?.stripe_subscription_item_id && previous.packs) {
        await client.subscriptionItems.update(previous.stripe_subscription_item_id, {
          quantity: previous.packs,
          proration_behavior: "none",
        });
      } else if (itemId) {
        await client.subscriptionItems.del(itemId, { proration_behavior: "none" });
      }
    } catch (rollbackError) {
      console.error("[billing/storage] Stripe rollback failed", rollbackError);
    }
    res.status(500).json({ error: "Storage was updated in Stripe but could not be saved locally. Contact support." });
    return;
  }

  bustInitCache(req.tenantId!);
  res.json({ success: true, packs, extra_gb: packs * 10 });
});

router.delete("/billing/storage/:addonId/subscribe", requireAuth, requireTenant, requireRole("admin"), async (req: AuthenticatedRequest, res): Promise<void> => {
  const { data: existing, error } = await supabaseAdmin.from("tenant_storage_subscriptions")
    .select("stripe_subscription_item_id").eq("tenant_id", req.tenantId!).eq("addon_id", req.params.addonId).maybeSingle();
  if (error) { res.status(500).json({ error: error.message }); return; }
  if (!existing) { res.json({ success: true }); return; }

  const client = await verifiedMerchant();
  if (!client) { res.status(503).json({ error: "Cannot confirm cancellation with Stripe." }); return; }
  const { error: updateError } = await supabaseAdmin.from("tenant_storage_subscriptions")
    .update({ is_active: false, updated_at: new Date().toISOString() })
    .eq("tenant_id", req.tenantId!).eq("addon_id", req.params.addonId);
  if (updateError) { res.status(500).json({ error: "Storage cancellation could not be saved." }); return; }
  try {
    await client.subscriptionItems.del((existing as { stripe_subscription_item_id: string }).stripe_subscription_item_id, {
      proration_behavior: "none",
    });
  } catch (stripeError) {
    await supabaseAdmin.from("tenant_storage_subscriptions")
      .update({ is_active: true, updated_at: new Date().toISOString() })
      .eq("tenant_id", req.tenantId!).eq("addon_id", req.params.addonId);
    console.error("[billing/storage] Stripe cancellation failed", stripeError);
    res.status(502).json({ error: "Stripe could not cancel extra storage. It remains active." });
    return;
  }
  bustInitCache(req.tenantId!);
  res.json({ success: true });
});

/**
 * GET /api/billing/storage-usage
 * Returns fresh (uncached) storage stats for the current tenant.
 */
router.get("/billing/storage-usage", requireAuth, requireTenant, requireRole("admin"), async (req: AuthenticatedRequest, res): Promise<void> => {
  const [usedBytes, limitBytes, fileCountResult, tenantResult, storageSubscription] = await Promise.all([
    getStorageUsed(req.tenantId!),
    getEffectiveStorageLimit(req.tenantId!),
    supabaseAdmin.from("file_attachments").select("id", { count: "exact", head: true }).eq("tenant_id", req.tenantId!),
    supabaseAdmin.from("tenants").select("storage_base_limit_gb").eq("id", req.tenantId!).maybeSingle(),
    supabaseAdmin.from("tenant_storage_subscriptions").select("packs").eq("tenant_id", req.tenantId!).eq("is_active", true).maybeSingle(),
  ]);

  const recurringPacks = Number((storageSubscription.data as { packs?: number } | null)?.packs ?? 0);
  res.json({
    used_bytes: usedBytes,
    file_count: fileCountResult.count ?? 0,
    limit_bytes: limitBytes,
    base_limit_gb: Number((tenantResult.data as { storage_base_limit_gb?: number } | null)?.storage_base_limit_gb ?? 10),
    recurring_extra_packs: recurringPacks,
    recurring_extra_gb: recurringPacks * 10,
  });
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
      .not("feature_keys", "ov", planManagedFilter)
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
 * Re-enable a prepaid feature with an existing balance.
 */
router.post("/billing/addons/:addonId/subscribe", requireAuth, requireTenant, requireRole("admin"), async (req: AuthenticatedRequest, res): Promise<void> => {
  const { addonId } = req.params;

  // Only re-enable existing prepaid balances. A toggle cannot purchase a package.
  const { data: addon } = await supabaseAdmin.from("addons").select("id")
    .eq("id", addonId).eq("billing_model", "usage").eq("is_active", true)
    .not("feature_keys", "ov", planManagedFilter).not("feature_keys", "ov", "{extra_photo_storage}").maybeSingle();
  if (!addon) { res.status(409).json({ error: "This package cannot be activated here." }); return; }
  const { data: balance } = await supabaseAdmin.from("tenant_addon_credits").select("credits_remaining")
    .eq("tenant_id", req.tenantId!).eq("addon_id", addonId).gt("credits_remaining", 0).maybeSingle();
  if (!balance) { res.status(409).json({ error: "An existing credit balance is required." }); return; }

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

  if (row.stripe_subscription_item_id) {
    const client = await verifiedMerchant();
    if (!client) { res.status(503).json({ error: "Cannot confirm cancellation with Stripe." }); return; }
    await client.subscriptionItems.del(row.stripe_subscription_item_id, { proration_behavior: "always_invoice" });
  }

  const { error } = await supabaseAdmin.from("tenant_addons")
    .update({ is_active: false, deactivated_at: new Date().toISOString(), stripe_subscription_item_id: null })
    .eq("tenant_id", req.tenantId!).eq("addon_id", addonId);
  if (error) { res.status(500).json({ error: "Could not save cancellation." }); return; }
  bustInitCache(req.tenantId!);
  res.json({ success: true });
});

export default router;
