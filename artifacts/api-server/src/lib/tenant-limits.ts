import { supabaseAdmin } from "./supabase";

// Extra users are billed via Stripe (no hard DB cap beyond the
// base plan max_users=2 — Stripe handles the billing for additional seats).
// Jobs use 9999 as the unlimited sentinel.

export interface EffectiveLimits {
  maxUsers: number;
  maxJobsPerMonth: number; // 9999 = unlimited
  baseMaxUsers: number;
  baseMaxJobsPerMonth: number;
  addonExtraUsers: number;
  addonExtraJobs: number;
  isTrial: boolean;
}

interface PreFetchedTenantData {
  status?: string;
  trial_ends_at?: string | null;
  plans?: { max_users?: number } | null;
}

function computeLimitsFromData(
  tenant: PreFetchedTenantData | null,
): EffectiveLimits {
  const tenantStatus = tenant?.status;
  const trialEndsAt = tenant?.trial_ends_at;
  const isTrial = tenantStatus === "trial" && !!trialEndsAt && new Date(trialEndsAt) > new Date();

  const plans = tenant?.plans;
  // max_users = 2 on the new plan; 9999 represents unlimited jobs.
  const baseMaxUsers = plans?.max_users ?? 2;
  const baseMaxJobsPerMonth = 9999; // unlimited — new plan has no job cap

  return {
    maxUsers: isTrial ? 999 : baseMaxUsers,
    maxJobsPerMonth: 9999,
    baseMaxUsers,
    baseMaxJobsPerMonth,
    addonExtraUsers: 0,
    addonExtraJobs: 0,
    isTrial,
  };
}

export function getEffectiveLimitsFromCache(
  tenant: PreFetchedTenantData | null,
): EffectiveLimits {
  return computeLimitsFromData(tenant);
}

export async function getEffectiveLimits(tenantId: string): Promise<EffectiveLimits> {
  const { data: tenantRes } = await supabaseAdmin
    .from("tenants")
    .select("plan_id, status, trial_ends_at, plans(max_users)")
    .eq("id", tenantId)
    .single();

  return computeLimitsFromData(tenantRes as PreFetchedTenantData | null);
}

export async function getCurrentUserCount(tenantId: string): Promise<number> {
  const { count, error } = await supabaseAdmin
    .from("profiles")
    .select("id", { count: "exact", head: true })
    .eq("tenant_id", tenantId)
    .eq("is_active", true);
  if (error || count == null) throw new Error(`Failed to count active users: ${error?.message ?? "count unavailable"}`);
  return count;
}

export async function getActiveInviteCount(tenantId: string): Promise<number> {
  const { count } = await supabaseAdmin
    .from("invite_codes")
    .select("id", { count: "exact", head: true })
    .eq("tenant_id", tenantId)
    .eq("is_active", true)
    .is("used_at", null);
  return count || 0;
}

export async function hasActiveAddon(tenantId: string, featureKey: string, strict = false): Promise<boolean> {
  const { data, error } = await supabaseAdmin
    .from("tenant_addons")
    .select("id, addons(feature_keys)")
    .eq("tenant_id", tenantId)
    .eq("is_active", true);

  if (strict && error) throw new Error(`Failed to load active add-ons: ${error.message}`);
  if (!data) return false;

  return data.some((ta) => {
    const keys = (ta.addons as { feature_keys?: string[] } | null)?.feature_keys ?? [];
    return keys.includes(featureKey);
  });
}

/**
 * Check whether a specific user within a tenant has been assigned a per-seat addon.
 */
export async function hasUserAddon(tenantId: string, userId: string, featureKey: string): Promise<boolean> {
  const { data } = await supabaseAdmin
    .from("user_addons")
    .select("id, addons(feature_keys)")
    .eq("tenant_id", tenantId)
    .eq("user_id", userId)
    .eq("is_active", true);

  if (!data) return false;

  return data.some((ua) => {
    const keys = (ua.addons as { feature_keys?: string[] } | null)?.feature_keys ?? [];
    return keys.includes(featureKey);
  });
}

/**
 * Sync the tenant_addons.quantity for an addon to match the count of active user_addons rows.
 * Also updates the Stripe subscription item quantity if one exists.
 */
export async function syncUserAddonSeats(tenantId: string, addonId: string): Promise<void> {
  const { count } = await supabaseAdmin
    .from("user_addons")
    .select("id", { count: "exact", head: true })
    .eq("tenant_id", tenantId)
    .eq("addon_id", addonId)
    .eq("is_active", true);

  const activeCount = count ?? 0;

  // Update tenant_addons quantity
  await supabaseAdmin
    .from("tenant_addons")
    .update({ quantity: activeCount } as Record<string, unknown>)
    .eq("tenant_id", tenantId)
    .eq("addon_id", addonId);

  // Update Stripe if subscription item is set
  const { requireStripe } = await import("./stripe");
  const stripeClient = requireStripe(false);
  if (!stripeClient) return;

  const { data: tenantAddon } = await supabaseAdmin
    .from("tenant_addons")
    .select("stripe_subscription_item_id")
    .eq("tenant_id", tenantId)
    .eq("addon_id", addonId)
    .maybeSingle();

  const itemId = (tenantAddon as { stripe_subscription_item_id?: string | null } | null)?.stripe_subscription_item_id;
  if (!itemId) return;

  await stripeClient.subscriptionItems.update(itemId, {
    quantity: activeCount,
    proration_behavior: "always_invoice",
  });
}

export async function getJobsThisMonth(tenantId: string): Promise<number> {
  const now = new Date();
  const startOfMonthUTC = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)).toISOString();
  const { count } = await supabaseAdmin
    .from("jobs")
    .select("id", { count: "exact", head: true })
    .eq("tenant_id", tenantId)
    .gte("created_at", startOfMonthUTC);
  return count || 0;
}

// ─── Usage-credit helpers ────────────────────────────────────────────────────

/**
 * Get remaining credits for a tenant/addon (by feature key).
 * Returns null if the addon is not usage-based or no credits row exists yet.
 */
export async function getAddonCredits(tenantId: string, featureKey: string, strict = false): Promise<{ credits_remaining: number; addon_id: string; bundle_size: number; bundle_price: number } | null> {
  const { data: addon, error: addonError } = await supabaseAdmin
    .from("addons")
    .select("id, billing_model, usage_bundle_size, usage_bundle_price, feature_keys")
    .eq("billing_model", "usage")
    .eq("is_active", true)
    .contains("feature_keys", [featureKey])
    .maybeSingle();

  if (strict && addonError) throw new Error(`Failed to load add-on: ${addonError.message}`);
  if (!addon) return null;
  const a = addon as { id: string; billing_model: string; usage_bundle_size: number | null; usage_bundle_price: number | null };

  const { data: credits, error: creditError } = await supabaseAdmin
    .from("tenant_addon_credits")
    .select("credits_remaining")
    .eq("tenant_id", tenantId)
    .eq("addon_id", a.id)
    .maybeSingle();

  if (strict && creditError) throw new Error(`Failed to load add-on credits: ${creditError.message}`);
  return {
    addon_id: a.id,
    credits_remaining: (credits as { credits_remaining: number } | null)?.credits_remaining ?? 0,
    bundle_size: a.usage_bundle_size ?? 1000,
    bundle_price: a.usage_bundle_price ?? 10,
  };
}

export async function deductAddonCredit(tenantId: string, featureKey: string, strict = false): Promise<boolean> {
  return deductAddonCreditsAmount(tenantId, featureKey, 1, strict);
}

// A concurrent payment or usage event must never be overwritten by a stale balance.
export async function deductAddonCreditsAmount(tenantId: string, featureKey: string, amount: number, strict = false): Promise<boolean> {
  const debit = Math.ceil(amount);
  if (!Number.isSafeInteger(debit) || debit < 1) return false;
  const { data: addon, error } = await supabaseAdmin.from("addons").select("id")
    .eq("billing_model", "usage").eq("is_active", true).contains("feature_keys", [featureKey]).maybeSingle();
  if (strict && error) throw error;
  if (!addon) return false;
  for (let attempt = 0; attempt < 5; attempt++) {
    const { data: row, error: readError } = await supabaseAdmin.from("tenant_addon_credits")
      .select("id, credits_remaining").eq("tenant_id", tenantId).eq("addon_id", addon.id).maybeSingle();
    if (strict && readError) throw readError;
    if (!row || row.credits_remaining < debit) return false;
    const { data: changed, error: writeError } = await supabaseAdmin.from("tenant_addon_credits")
      .update({ credits_remaining: row.credits_remaining - debit, updated_at: new Date().toISOString() })
      .eq("id", row.id).eq("credits_remaining", row.credits_remaining).select("id").maybeSingle();
    if (strict && writeError) throw writeError;
    if (writeError) return false;
    if (changed) return true;
  }
  return false;
}

export async function addAddonCreditsAmount(tenantId: string, featureKey: string, amount: number): Promise<boolean> {
  const credit = Math.ceil(amount);
  if (!Number.isSafeInteger(credit) || credit < 1) return false;
  const { data: addon, error } = await supabaseAdmin.from("addons").select("id")
    .eq("billing_model", "usage").eq("is_active", true).contains("feature_keys", [featureKey]).maybeSingle();
  if (error) throw error;
  if (!addon) return false;

  for (let attempt = 0; attempt < 5; attempt++) {
    const { data: row, error: readError } = await supabaseAdmin.from("tenant_addon_credits")
      .select("id, credits_remaining").eq("tenant_id", tenantId).eq("addon_id", addon.id).maybeSingle();
    if (readError) throw readError;
    if (!row) return false;
    const { data: changed, error: writeError } = await supabaseAdmin.from("tenant_addon_credits")
      .update({ credits_remaining: row.credits_remaining + credit, updated_at: new Date().toISOString() })
      .eq("id", row.id).eq("credits_remaining", row.credits_remaining).select("id").maybeSingle();
    if (writeError) throw writeError;
    if (changed) return true;
  }
  return false;
}

export const TRIAL_USAGE_CREDITS: Record<string, number> = {
  sms_messaging: 10,
  uk_address_lookup: 10,
  ai_blog_writing: 100,
};

export async function grantTrialUsageCredits(tenantId: string): Promise<void> {
  const features = Object.keys(TRIAL_USAGE_CREDITS);
  const { data: addons } = await supabaseAdmin
    .from("addons")
    .select("id, feature_keys, usage_bundle_size, usage_bundle_price")
    .eq("billing_model", "usage")
    .eq("is_active", true);

  const usageAddons = (addons ?? []) as Array<{
    id: string;
    feature_keys: string[] | null;
    usage_bundle_size: number | null;
    usage_bundle_price: number | null;
  }>;

  const trialAddonIds: string[] = [];

  for (const feature of features) {
    const amount = TRIAL_USAGE_CREDITS[feature] || 0;
    if (amount <= 0) continue;

    const addon = usageAddons.find((a) => Array.isArray(a.feature_keys) && a.feature_keys.includes(feature));
    if (!addon) continue;

    trialAddonIds.push(addon.id);

    const { data: existing } = await supabaseAdmin
      .from("tenant_addon_credits")
      .select("id, credits_remaining")
      .eq("tenant_id", tenantId)
      .eq("addon_id", addon.id)
      .maybeSingle();

    const row = existing as { id: string; credits_remaining: number } | null;

    if (row) {
      await supabaseAdmin
        .from("tenant_addon_credits")
        .update({ credits_remaining: row.credits_remaining + amount, updated_at: new Date().toISOString() } as Record<string, unknown>)
        .eq("id", row.id);
    } else {
      await supabaseAdmin
        .from("tenant_addon_credits")
        .insert({
          tenant_id: tenantId,
          addon_id: addon.id,
          credits_remaining: amount,
          total_purchased: 0,
        } as Record<string, unknown>);
    }
  }

  if (trialAddonIds.length > 0) {
    const nowIso = new Date().toISOString();
    const addonRows = trialAddonIds.map((addonId) => ({
      tenant_id: tenantId,
      addon_id: addonId,
      is_active: true,
      quantity: 1,
      activated_at: nowIso,
      deactivated_at: null,
    }));

    await supabaseAdmin
      .from("tenant_addons")
      .upsert(addonRows as Record<string, unknown>[], { onConflict: "tenant_id,addon_id" });
  }
}

export async function resetTrialUsageCredits(tenantId: string): Promise<void> {
  const features = Object.keys(TRIAL_USAGE_CREDITS);
  const { data: addons } = await supabaseAdmin
    .from("addons")
    .select("id, feature_keys")
    .eq("billing_model", "usage")
    .eq("is_active", true);

  const addonIds = ((addons ?? []) as Array<{ id: string; feature_keys: string[] | null }>)
    .filter((a) => Array.isArray(a.feature_keys) && a.feature_keys.some((key) => features.includes(key)))
    .map((a) => a.id);

  if (addonIds.length === 0) return;

  const { data: creditRows } = await supabaseAdmin
    .from("tenant_addon_credits")
    .select("id, credits_remaining, total_purchased")
    .eq("tenant_id", tenantId)
    .in("addon_id", addonIds);

  for (const row of (creditRows ?? []) as Array<{ id: string; credits_remaining: number; total_purchased: number }>) {
    const remaining = Number(row.credits_remaining || 0);
    const paidPurchased = Number(row.total_purchased || 0);
    const newRemaining = Math.min(remaining, paidPurchased);

    if (newRemaining !== remaining) {
      await supabaseAdmin
        .from("tenant_addon_credits")
        .update({ credits_remaining: newRemaining, updated_at: new Date().toISOString() } as Record<string, unknown>)
        .eq("id", row.id);
    }
  }
}

// ─── Photo storage limits ────────────────────────────────────────────────────

export const DEFAULT_STORAGE_LIMIT_GB = 10;
export const STORAGE_PACK_GB = 10;
export const EXTRA_STORAGE_FEATURE_KEY = "extra_photo_storage";

export async function getEffectiveStorageLimit(tenantId: string): Promise<number> {
  const [tenantResult, legacyCredits, storageSubscription, addon] = await Promise.all([
    supabaseAdmin.from("tenants").select("storage_base_limit_gb").eq("id", tenantId).maybeSingle(),
    supabaseAdmin.from("addons").select("id,tenant_addon_credits!inner(credits_remaining)")
      .contains("feature_keys", [EXTRA_STORAGE_FEATURE_KEY])
      .eq("tenant_addon_credits.tenant_id", tenantId)
      .maybeSingle(),
    supabaseAdmin.from("tenant_storage_subscriptions")
      .select("packs").eq("tenant_id", tenantId).eq("is_active", true).maybeSingle(),
    supabaseAdmin.from("addons").select("id")
      .contains("feature_keys", [EXTRA_STORAGE_FEATURE_KEY]).eq("is_active", true).maybeSingle(),
  ]);
  const baseGB = Number((tenantResult.data as { storage_base_limit_gb?: number } | null)?.storage_base_limit_gb ?? DEFAULT_STORAGE_LIMIT_GB);
  const legacyGB = Number((legacyCredits.data as { tenant_addon_credits?: { credits_remaining: number }[] } | null)?.tenant_addon_credits?.[0]?.credits_remaining ?? 0);
  const subscribedPacks = addon.data && storageSubscription.data
    ? Number((storageSubscription.data as { packs: number }).packs || 0)
    : 0;
  return (baseGB + legacyGB + subscribedPacks * STORAGE_PACK_GB) * 1024 * 1024 * 1024;
}

export async function getStorageUsed(tenantId: string): Promise<number> {
  const { data } = await supabaseAdmin
    .from("file_attachments")
    .select("file_size")
    .eq("tenant_id", tenantId)
    .not("file_size", "is", null);
  return ((data ?? []) as { file_size: number }[])
    .reduce((sum, row) => sum + (row.file_size || 0), 0);
}
