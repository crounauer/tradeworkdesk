import type { Request, Response, NextFunction } from "express";
import { supabaseAdmin } from "../lib/supabase";
import { resetTrialUsageCredits } from "../lib/tenant-limits";
import { ACCESS_TOKEN_PREFIX, isAssistantRequestAllowed, isAssistantToken } from "../lib/assistant-access";
import { findConnection, revokeConnection, type AssistantConnection } from "../lib/assistant-connections";

// ---------------------------------------------------------------------------
// PATCH: withTimeout
// supabaseAdmin.auth.getUser() (and other admin Auth API calls) have no
// built-in timeout. On a local/non-Replit environment they can stall
// indefinitely if the Supabase URL is unreachable, the service-role key is
// wrong, or an outbound network path is blocked — causing every protected
// route to hang and return 0 bytes.
//
// withTimeout() races the original promise against a rejection timer so the
// caller always gets a settled result within `ms` milliseconds.
// ---------------------------------------------------------------------------
function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  return Promise.race([
    promise,
    new Promise<T>((_, reject) =>
      setTimeout(
        () => reject(new Error(`Supabase call timed out after ${ms}ms: ${label}`)),
        ms,
      )
    ),
  ]);
}

const SUPABASE_TIMEOUT_MS = 8_000; // 8 s — adjust down if you want faster 401s

const planFeaturesCache = new Map<string, { features: Record<string, unknown>; expiresAt: number }>();
const PLAN_CACHE_TTL_MS = 60_000;

const tenantStatusCache = new Map<string, {
  status: string;
  trial_ends_at: string | null;
  notes: string | null;
  plan_id: string | null;
  stripe_subscription_id: string | null;
  expiresAt: number;
}>();
const TENANT_STATUS_CACHE_TTL_MS = 60_000;

const SUPERADMIN_OVERRIDE_MARKER = "superadmin_access_override=true";
function hasSuperAdminAccessOverride(notes: unknown): boolean {
  return typeof notes === "string" && notes.includes(SUPERADMIN_OVERRIDE_MARKER);
}

const profileCache = new Map<string, { role: string; tenant_id: string | null; expiresAt: number }>();
const PROFILE_CACHE_TTL_MS = 120_000;

// Call after any direct DB write to profiles.role/tenant_id (e.g. accepting an
// invite, changing a user's role) so the next request doesn't serve stale
// cached auth data for up to PROFILE_CACHE_TTL_MS.
export function invalidateProfileCache(userId: string): void {
  profileCache.delete(userId);
}

const mfaCache = new Map<string, { hasVerifiedTotp: boolean; expiresAt: number }>();
const MFA_CACHE_TTL_MS = 120_000;

let adminExistsConfirmedUntil = 0;

type CachedUser = { id: string; email?: string; user_metadata?: Record<string, unknown> };
const tokenInflight = new Map<string, Promise<CachedUser | null>>();

async function resolveTokenUser(token: string): Promise<CachedUser | null> {
  const inflight = tokenInflight.get(token);
  if (inflight) return inflight;

  const promise = (async (): Promise<CachedUser | null> => {
    try {
      // PATCH: wrapped with withTimeout — previously hung indefinitely when
      // Supabase was unreachable (wrong URL, bad key, blocked outbound network).
      const { data: { user: fetchedUser }, error } = await withTimeout(
        supabaseAdmin.auth.getUser(token),
        SUPABASE_TIMEOUT_MS,
        "auth.getUser",
      );
      if (error || !fetchedUser) return null;
      return {
        id: fetchedUser.id,
        email: fetchedUser.email,
        user_metadata: fetchedUser.user_metadata,
      };
    } catch (err) {
      console.error("[auth] resolveTokenUser failed:", (err as Error).message);
      return null;
    }
  })();

  tokenInflight.set(token, promise);
  try {
    return await promise;
  } finally {
    tokenInflight.delete(token);
  }
}

export interface AuthenticatedRequest extends Request {
  userId?: string;
  userRole?: string;
  userEmail?: string;
  tenantId?: string;
  isReadOnlyMode?: boolean;
  supportTenantId?: string;
  /** Set when an AI assistant is making the request for the user. */
  assistantClientId?: string;
}

/** Returns null when the account no longer exists or has been banned. */
async function loadAssistantUser(userId: string): Promise<CachedUser | null> {
  const { data, error } = await withTimeout(supabaseAdmin.auth.admin.getUserById(userId), SUPABASE_TIMEOUT_MS, "auth.admin.getUserById");
  if (error) {
    if (error.status === 404) return null;
    throw new Error(`Could not load assistant user: ${error.message}`);
  }
  const { user } = data;
  if (user.banned_until && new Date(user.banned_until).getTime() > Date.now()) return null;
  return { id: user.id, email: user.email, user_metadata: user.user_metadata };
}

export async function requireAuth(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction,
): Promise<void> {
  const t0 = Date.now();
  const authHeader = req.headers.authorization;
  if (!authHeader?.startsWith("Bearer ")) {
    res.status(401).json({ error: "Missing or invalid authorization header" });
    return;
  }

  const token = authHeader.substring(7);

  if (isAssistantToken(token) && !isAssistantRequestAllowed(req)) {
    res.status(403).json({ error: "Assistant access is limited to the assistant endpoint" });
    return;
  }

  let user: CachedUser | null;
  let assistant: AssistantConnection | null = null;
  if (token.startsWith(ACCESS_TOKEN_PREFIX)) {
    try {
      assistant = await findConnection(token);
      user = assistant && await loadAssistantUser(assistant.user_id);
    } catch (err) {
      console.error("[auth]", (err as Error).message);
      res.status(503).json({ error: "Unable to verify authentication requirements" });
      return;
    }
  } else {
    // Assistants must use our tokens. Supabase's own could be used outside this API.
    user = isAssistantToken(token) ? null : await resolveTokenUser(token);
  }
  if (!user) {
    res.status(401).json({ error: "Invalid or expired token" });
    return;
  }

  const now = Date.now();

  const cachedMfa = mfaCache.get(user.id);
  const cachedProfile = profileCache.get(user.id);
  const needsMfa = !cachedMfa || cachedMfa.expiresAt <= now;
  const needsProfile = !cachedProfile || cachedProfile.expiresAt <= now;

  const parallel: PromiseLike<unknown>[] = [];
  let mfaLookupFailed = false;

  if (needsMfa) {
    parallel.push(
      // PATCH: wrapped with withTimeout — listFactors is also an admin Auth
      // API call and carries the same silent-hang risk as getUser.
      withTimeout(
        supabaseAdmin.auth.admin.mfa.listFactors({ userId: user.id }),
        SUPABASE_TIMEOUT_MS,
        "auth.admin.mfa.listFactors",
      ).then(({ data: factors, error: mfaError }) => {
        if (mfaError) {
          mfaLookupFailed = true;
          console.error("[auth] listFactors failed:", mfaError.message);
          return;
        }
        const hasVerifiedTotp = factors?.factors?.some((f: { status: string; factor_type: string }) => f.factor_type === "totp" && f.status === "verified") ?? false;
        mfaCache.set(user.id, { hasVerifiedTotp, expiresAt: Date.now() + MFA_CACHE_TTL_MS });
      }).catch((err: Error) => {
        mfaLookupFailed = true;
        console.error("[auth] listFactors failed:", err.message);
      })
    );
  }

  if (needsProfile) {
    parallel.push(
      supabaseAdmin
        .from("profiles")
        .select("role, tenant_id")
        .eq("id", user.id)
        .single()
        .then(({ data: dbProfile }) => {
          if (dbProfile) {
            profileCache.set(user.id, { ...dbProfile, expiresAt: Date.now() + PROFILE_CACHE_TTL_MS });
          }
        })
    );
  }

  if (parallel.length > 0) await Promise.all(parallel);

  if (mfaLookupFailed) {
    res.status(503).json({ error: "Unable to verify authentication requirements" });
    return;
  }

  const mfaEntry = mfaCache.get(user.id);
  const hasVerifiedTotp = mfaEntry?.hasVerifiedTotp ?? false;

  if (hasVerifiedTotp) {
    if (assistant) {
      if (!assistant.two_factor) {
        // Two-factor was not used to approve this connection, and that cannot change later.
        await revokeConnection(assistant.id).catch((err: Error) => console.error("[auth]", err.message));
        res.status(401).json({ error: "Reconnect your assistant to confirm two-factor authentication" });
        return;
      }
    } else if (decodeJwtPayload(token)?.aal !== "aal2") {
      res.status(403).json({ error: "MFA verification required" });
      return;
    }
  }

  const profileEntry = profileCache.get(user.id);
  let profile: { role: string; tenant_id: string | null } | null = profileEntry
    ? { role: profileEntry.role, tenant_id: profileEntry.tenant_id }
    : null;

  if (!profile) {
    const fullName =
      user.user_metadata?.full_name ||
      user.email?.split("@")[0] ||
      "User";

    const { count: adminCount } = await supabaseAdmin
      .from("profiles")
      .select("id", { count: "exact", head: true })
      .eq("role", "admin");

    const role = (adminCount ?? 0) === 0 ? "admin" : "technician";

    const { data: created } = await supabaseAdmin
      .from("profiles")
      .insert({ id: user.id, email: user.email, full_name: fullName, role })
      .select("role, tenant_id")
      .single();

    profile = created;
    if (profile) {
      profileCache.set(user.id, { ...profile, expiresAt: Date.now() + PROFILE_CACHE_TTL_MS });
    }
  } else if (profile.role === "technician" && Date.now() > adminExistsConfirmedUntil) {
    const { count: adminCount } = await supabaseAdmin
      .from("profiles")
      .select("id", { count: "exact", head: true })
      .eq("role", "admin");

    if ((adminCount ?? 0) === 0) {
      await supabaseAdmin
        .from("profiles")
        .update({ role: "admin" })
        .eq("id", user.id);
      profile = { ...profile, role: "admin" };
      profileCache.set(user.id, { ...profile, expiresAt: Date.now() + PROFILE_CACHE_TTL_MS });
    } else {
      adminExistsConfirmedUntil = Date.now() + 5 * 60_000;
    }
  }

  req.userId = user.id;
  req.assistantClientId = assistant?.client_id;
  req.userRole = profile?.role || "technician";
  req.userEmail = user.email;
  req.tenantId = profile?.tenant_id || undefined;

  const supportTenantHeader = String(req.headers["x-superadmin-tenant-id"] || "").trim();
  const supportReadOnlyHeader = String(req.headers["x-superadmin-readonly"] || "").trim();
  const supportTenantRequested = req.userRole === "super_admin" && supportTenantHeader.length > 0;

  if (supportTenantRequested) {
    const { data: supportTenant } = await supabaseAdmin
      .from("tenants")
      .select("id")
      .eq("id", supportTenantHeader)
      .maybeSingle();

    if (!supportTenant) {
      res.status(400).json({ error: "Invalid support tenant id" });
      return;
    }

    req.tenantId = supportTenantHeader;
    req.isReadOnlyMode = supportReadOnlyHeader === "1";
    req.supportTenantId = supportTenantHeader;
  }

  if (req.isReadOnlyMode) {
    const method = req.method.toUpperCase();
    const isWriteMethod = method !== "GET" && method !== "HEAD" && method !== "OPTIONS";
    if (isWriteMethod) {
      res.status(403).json({
        error: "read_only_mode",
        message: "This request is blocked because you are in superadmin read-only support mode.",
      });
      return;
    }
  }

  if (req.userRole !== "super_admin" && req.tenantId) {
    const FREE_PLAN_ID = "00000000-0000-0000-0000-000000000000";
    const path = req.path || "";
    const allowDuringLock =
      path.startsWith("/billing") ||
      path === "/me/init" ||
      path === "/me/tenant" ||
      path.startsWith("/auth/profile");

    const nowTs = Date.now();
    let tenantState = tenantStatusCache.get(req.tenantId);
    if (!tenantState || tenantState.expiresAt <= nowTs) {
      const { data: tenant } = await supabaseAdmin
        .from("tenants")
        .select("status, trial_ends_at, notes, plan_id, stripe_subscription_id")
        .eq("id", req.tenantId)
        .single();

      if (tenant) {
        tenantState = {
          status: tenant.status,
          trial_ends_at: tenant.trial_ends_at,
          notes: tenant.notes,
          plan_id: tenant.plan_id,
          stripe_subscription_id: tenant.stripe_subscription_id,
          expiresAt: Date.now() + TENANT_STATUS_CACHE_TTL_MS,
        };
        tenantStatusCache.set(req.tenantId, tenantState);
      }
    }

    if (tenantState) {
      const hasOverride = hasSuperAdminAccessOverride(tenantState.notes);
      const trialExpired = !!tenantState.trial_ends_at && new Date(tenantState.trial_ends_at).getTime() < nowTs;
      const shouldSuspendNoPaid = !hasOverride && tenantState.status === "active" && !tenantState.stripe_subscription_id;
      const shouldSuspendExpiredTrial = !hasOverride && tenantState.status === "trial" && trialExpired;

      if (shouldSuspendNoPaid || shouldSuspendExpiredTrial) {
        await Promise.all([
          supabaseAdmin
            .from("tenants")
            .update({ status: "suspended" })
            .eq("id", req.tenantId),
          supabaseAdmin
            .from("tenant_addons")
            .update({ is_active: false })
            .eq("tenant_id", req.tenantId)
            .eq("is_active", true),
        ]);
        if (shouldSuspendExpiredTrial) {
          await resetTrialUsageCredits(req.tenantId).catch((e) => {
            console.error("[trial-credits] Failed to reset trial credits on expiry", req.tenantId, e);
          });
        }
        tenantState.status = "suspended";
        tenantStatusCache.set(req.tenantId, { ...tenantState, expiresAt: Date.now() + TENANT_STATUS_CACHE_TTL_MS });
      }

      const lockedTrialExpired =
        !hasOverride && (
          (tenantState.status === "trial" && trialExpired) ||
          (tenantState.status === "suspended" && trialExpired) ||
          (tenantState.status === "suspended" && tenantState.plan_id === FREE_PLAN_ID && !tenantState.stripe_subscription_id) ||
          (tenantState.status === "suspended" && !tenantState.stripe_subscription_id)
        );

      if (lockedTrialExpired && !allowDuringLock) {
        res.status(403).json({
          error: "account_trial_expired",
          message: "Your trial has ended. Please start a paid subscription to restore access.",
        });
        return;
      }
    }
  }

  const authMs = Date.now() - t0;
  if (authMs > 200) {
    console.log(`[perf] requireAuth ${req.path} ${authMs}ms (user:${user.id.slice(0,8)})`);
  }

  next();
}

export function requireRole(...roles: string[]) {
  return (
    req: AuthenticatedRequest,
    res: Response,
    next: NextFunction,
  ): void => {
    if (!req.userRole || (!roles.includes(req.userRole) && req.userRole !== "super_admin")) {
      res.status(403).json({ error: "Insufficient permissions" });
      return;
    }
    next();
  };
}

export function requireSuperAdmin(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction,
): void {
  if (req.userRole !== "super_admin") {
    res.status(403).json({ error: "Super admin access required" });
    return;
  }
  next();
}

export async function requireTenant(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction,
): Promise<void> {
  if (req.userRole === "super_admin") {
    next();
    return;
  }
  if (!req.tenantId) {
    res.status(403).json({ error: "No tenant associated with this account" });
    return;
  }

  const FREE_PLAN_ID = "00000000-0000-0000-0000-000000000000";
  const isBillingPath = req.path.startsWith("/billing");
  const now = Date.now();
  let cached = tenantStatusCache.get(req.tenantId);
  if (!cached || cached.expiresAt <= now) {
    const { data: tenant } = await supabaseAdmin
      .from("tenants")
      .select("status, trial_ends_at, notes, plan_id, stripe_subscription_id")
      .eq("id", req.tenantId)
      .single();

    if (tenant) {
      cached = {
        status: tenant.status,
        trial_ends_at: tenant.trial_ends_at,
        notes: tenant.notes,
        plan_id: tenant.plan_id,
        stripe_subscription_id: tenant.stripe_subscription_id,
        expiresAt: Date.now() + TENANT_STATUS_CACHE_TTL_MS,
      };
      tenantStatusCache.set(req.tenantId, cached);
    }
  }

  if (cached) {
    const hasOverride = hasSuperAdminAccessOverride(cached.notes);
    if (cached.status === "cancelled") {
      res.status(403).json({ error: "account_cancelled", message: "This account has been cancelled." });
      return;
    }
    if (!hasOverride && cached.status === "trial" && cached.trial_ends_at) {
      const trialEnd = new Date(cached.trial_ends_at).getTime();
      if (trialEnd < now) {
        await Promise.all([
          supabaseAdmin
            .from("tenants")
            .update({ status: "suspended" })
            .eq("id", req.tenantId),
          supabaseAdmin
            .from("tenant_addons")
            .update({ is_active: false })
            .eq("tenant_id", req.tenantId!)
            .eq("is_active", true),
        ]);
        await resetTrialUsageCredits(req.tenantId!).catch((e) => {
          console.error("[trial-credits] Failed to reset trial credits on expiry", req.tenantId, e);
        });
        cached.status = "suspended";
        tenantStatusCache.set(req.tenantId!, { ...cached, expiresAt: Date.now() + TENANT_STATUS_CACHE_TTL_MS });
      }
    }
    const legacyNoPlan = !hasOverride && cached.status === "active" && cached.plan_id === FREE_PLAN_ID && !cached.stripe_subscription_id;
    const activeWithoutPaidSubscription = !hasOverride && cached.status === "active" && !cached.stripe_subscription_id;
    if (legacyNoPlan) {
      await Promise.all([
        supabaseAdmin
          .from("tenants")
          .update({ status: "suspended" })
          .eq("id", req.tenantId),
        supabaseAdmin
          .from("tenant_addons")
          .update({ is_active: false })
          .eq("tenant_id", req.tenantId!)
          .eq("is_active", true),
      ]);
      cached.status = "suspended";
      tenantStatusCache.set(req.tenantId!, { ...cached, expiresAt: Date.now() + TENANT_STATUS_CACHE_TTL_MS });
    }
    else if (activeWithoutPaidSubscription) {
      await Promise.all([
        supabaseAdmin
          .from("tenants")
          .update({ status: "suspended" })
          .eq("id", req.tenantId),
        supabaseAdmin
          .from("tenant_addons")
          .update({ is_active: false })
          .eq("tenant_id", req.tenantId!)
          .eq("is_active", true),
      ]);
      cached.status = "suspended";
      tenantStatusCache.set(req.tenantId!, { ...cached, expiresAt: Date.now() + TENANT_STATUS_CACHE_TTL_MS });
    }
    if (cached.status === "suspended") {
      const trialExpired =
        !hasOverride && (
          (!!cached.trial_ends_at && new Date(cached.trial_ends_at).getTime() < now) ||
          (cached.plan_id === FREE_PLAN_ID && !cached.stripe_subscription_id) ||
          !cached.stripe_subscription_id
        );
      if (isBillingPath) {
        next();
        return;
      }
      if (trialExpired) {
        res.status(403).json({
          error: "account_trial_expired",
          message: "Your trial has ended. Please start a paid subscription to restore access.",
        });
        return;
      }
      res.status(403).json({ error: "account_suspended", message: "This account has been suspended. Please contact support or update your payment method." });
      return;
    }
  }

  next();
}

export async function getTenantFeatures(tenantId: string): Promise<Record<string, unknown> | null> {
  const now = Date.now();
  const cached = planFeaturesCache.get(tenantId);
  if (cached && cached.expiresAt > now) {
    return cached.features;
  }

  // All plan features are included flat-rate. Only addon feature_keys still matter.
  const addonsRes = await supabaseAdmin
    .from("tenant_addons")
    .select("addon_id, addons(feature_keys)")
    .eq("tenant_id", tenantId)
    .eq("is_active", true);

  const features: Record<string, unknown> = {};

  if (addonsRes.data) {
    for (const ta of addonsRes.data) {
      const addon = ta.addons as { feature_keys?: string[] } | null;
      if (addon?.feature_keys) {
        for (const key of addon.feature_keys) {
          features[key] = true;
        }
      }
    }
  }

  planFeaturesCache.set(tenantId, { features, expiresAt: now + PLAN_CACHE_TTL_MS });
  return features;
}

export function requirePlanFeature(_featureName: string) {
  // All plans are flat-rate — every feature is included. This middleware is
  // kept as a no-op so existing route declarations don't need to change.
  return (_req: AuthenticatedRequest, _res: Response, next: NextFunction): void => {
    next();
  };
}

function decodeJwtPayload(token: string): Record<string, unknown> | null {
  try {
    const parts = token.split(".");
    if (parts.length !== 3) return null;
    const payload = Buffer.from(parts[1], "base64url").toString("utf8");
    return JSON.parse(payload);
  } catch {
    return null;
  }
}
