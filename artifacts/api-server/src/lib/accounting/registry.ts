import type { AccountingProvider, AccountingIntegrationRow, AvailableProvider } from "./types";
import { ZohoInvoiceProvider } from "./zoho";
import { XeroProvider } from "./xero";
import { QuickBooksProvider } from "./quickbooks";
import { supabaseAdmin } from "../supabase";
import { decryptToken, encryptToken } from "./crypto";

const providerMeta: Map<string, { displayName: string; description: string }> = new Map([
  ["zoho_invoice", { displayName: "Zoho Invoice", description: "Send invoices directly to Zoho Invoice" }],
  ["xero", { displayName: "Xero", description: "Cloud accounting for small businesses" }],
  ["quickbooks", { displayName: "QuickBooks", description: "Accounting software by Intuit" }],
]);

export function getProvider(name: string): AccountingProvider | undefined {
  if (name === "zoho_invoice") return new ZohoInvoiceProvider();
  if (name === "xero") return new XeroProvider();
  if (name === "quickbooks") return new QuickBooksProvider();
  return undefined;
}

export function getProviderWithCredentials(name: string, clientId: string, clientSecret: string, dc?: string): AccountingProvider | undefined {
  if (name === "zoho_invoice") return new ZohoInvoiceProvider(clientId, clientSecret, dc);
  if (name === "xero") return new XeroProvider(clientId, clientSecret);
  if (name === "quickbooks") return new QuickBooksProvider(clientId, clientSecret);
  return undefined;
}

export async function getProviderForTenant(name: string, tenantId: string): Promise<AccountingProvider | undefined> {
  const { data: row } = await supabaseAdmin
    .from("accounting_integrations")
    .select("extra_config")
    .eq("tenant_id", tenantId)
    .eq("provider", name)
    .maybeSingle();

  const config = (row?.extra_config || {}) as Record<string, unknown>;
  const clientId = config.client_id ? decryptToken(config.client_id as string) : "";
  const clientSecret = config.client_secret ? decryptToken(config.client_secret as string) : "";

  const dc = (config.dc as string) || "uk";
  if (name === "zoho_invoice") return new ZohoInvoiceProvider(clientId, clientSecret, dc);
  if (name === "xero") return new XeroProvider(clientId, clientSecret);
  if (name === "quickbooks") return new QuickBooksProvider(clientId, clientSecret);
  return undefined;
}

export function getAllProviderInfo(): Array<{ key: string; displayName: string; description: string; status: "available" | "coming_soon" }> {
  const available = Array.from(providerMeta.entries()).map(([key, meta]) => ({
    key,
    displayName: meta.displayName,
    description: meta.description,
    status: "available" as const,
  }));

  const comingSoon = [
    { key: "sage", displayName: "Sage", description: "Business accounting & payroll", status: "coming_soon" as const },
    { key: "freeagent", displayName: "FreeAgent", description: "Accounting for freelancers & small businesses", status: "coming_soon" as const },
  ];

  return [...available, ...comingSoon];
}

export async function getActiveIntegration(tenantId: string): Promise<AccountingIntegrationRow | null> {
  const { data } = await supabaseAdmin
    .from("accounting_integrations")
    .select("*")
    .eq("tenant_id", tenantId)
    .eq("is_active", true)
    .not("access_token", "is", null)
    .maybeSingle();
  return data as AccountingIntegrationRow | null;
}

export async function getIntegrationByProvider(tenantId: string, provider: string): Promise<AccountingIntegrationRow | null> {
  const { data } = await supabaseAdmin
    .from("accounting_integrations")
    .select("*")
    .eq("tenant_id", tenantId)
    .eq("provider", provider)
    .maybeSingle();
  return data as AccountingIntegrationRow | null;
}

export async function getAvailableProvidersWithStatus(tenantId: string): Promise<AvailableProvider[]> {
  const allInfo = getAllProviderInfo();

  const { data: integrations } = await supabaseAdmin
    .from("accounting_integrations")
    .select("*")
    .eq("tenant_id", tenantId);

  const intMap = new Map<string, AccountingIntegrationRow>();
  if (integrations) {
    for (const i of integrations) {
      intMap.set(i.provider, i as AccountingIntegrationRow);
    }
  }

  return allInfo.map((p) => {
    const integration = intMap.get(p.key);
    const config = (integration?.extra_config || {}) as Record<string, unknown>;
    const hasCreds = !!(config.client_id && config.client_secret);
    return {
      ...p,
      connected: !!(integration && integration.is_active && integration.access_token),
      has_credentials: hasCreds,
      organisation_id: integration?.organisation_id ?? null,
      connected_at: integration?.connected_at ?? null,
    };
  });
}

export async function ensureFreshToken(integration: AccountingIntegrationRow): Promise<string> {
  let clientId: string;
  let clientSecret: string;
  let dc: string;
  let decryptedIntegration: typeof integration & { access_token: string | null; refresh_token: string | null };

  try {
    const config = (integration.extra_config || {}) as Record<string, unknown>;
    clientId = config.client_id ? decryptToken(config.client_id as string) : "";
    clientSecret = config.client_secret ? decryptToken(config.client_secret as string) : "";
    dc = (config.dc as string) || "uk";
    decryptedIntegration = {
      ...integration,
      access_token: integration.access_token ? decryptToken(integration.access_token) : null,
      refresh_token: integration.refresh_token ? decryptToken(integration.refresh_token) : null,
    };
  } catch (err) {
    throw new Error(`Decryption failed. Please go to Company Settings → Accounting Integrations, disconnect, and reconnect the accounting provider. (${(err as Error).message})`);
  }

  const provider = getProviderWithCredentials(integration.provider, clientId, clientSecret, dc);
  if (!provider) throw new Error(`Unknown provider: ${integration.provider}`);

  const refreshNeeded = Boolean(
    integration.refresh_token
    && integration.token_expires_at
    && Date.now() >= new Date(integration.token_expires_at).getTime() - 5 * 60_000
  );
  let refreshLease = false;
  if (refreshNeeded) {
    const staleLease = new Date(Date.now() - 2 * 60_000).toISOString();
    const { data: locked, error: lockError } = await supabaseAdmin.from("accounting_integrations")
      .update({ token_refresh_started_at: new Date().toISOString() })
      .eq("id", integration.id)
      .eq("refresh_token", integration.refresh_token)
      .or(`token_refresh_started_at.is.null,token_refresh_started_at.lt.${staleLease}`)
      .select("id")
      .maybeSingle();
    if (lockError) throw new Error(`Could not reserve accounting token refresh: ${lockError.message}`);
    if (!locked) throw new Error("This accounting connection is refreshing. Please try again in a moment.");
    refreshLease = true;
  }

  let refreshed: Awaited<ReturnType<typeof provider.refreshTokenIfNeeded>> = null;
  try {
    refreshed = await provider.refreshTokenIfNeeded(decryptedIntegration);
  } catch (err) {
    console.error(`[accounting] Token refresh failed for tenant integration ${integration.id}: ${(err as Error).message}`);
    const message = (err as Error).message.toLowerCase();
    if (message.includes("invalid_code") || message.includes("invalid_client") || message.includes("invalid_grant") || message.includes("invalid_refresh")) {
      await supabaseAdmin
        .from("accounting_integrations")
        .update({
          access_token: null,
          refresh_token: null,
          token_expires_at: null,
          is_active: false,
          token_refresh_started_at: null,
          updated_at: new Date().toISOString(),
        })
        .eq("id", integration.id)
        .eq("refresh_token", integration.refresh_token);
    }
    throw new Error("Your accounting connection has expired. Please go to Company Settings → Accounting Integrations and click Connect to reconnect.");
  } finally {
    if (refreshLease && !refreshed) {
      await supabaseAdmin.from("accounting_integrations")
        .update({ token_refresh_started_at: null })
        .eq("id", integration.id)
        .eq("refresh_token", integration.refresh_token);
    }
  }

  if (!refreshed) {
    if (!decryptedIntegration.access_token) throw new Error("No access token available. Please reconnect your accounting integration in Company Settings.");
    return decryptedIntegration.access_token;
  }

  const { data: rotated, error: rotateError } = await supabaseAdmin
    .from("accounting_integrations")
    .update({
      access_token: encryptToken(refreshed.access_token),
      refresh_token: encryptToken(refreshed.refresh_token),
      token_expires_at: refreshed.token_expires_at.toISOString(),
      token_refresh_started_at: null,
      updated_at: new Date().toISOString(),
    })
    .eq("id", integration.id)
    .eq("refresh_token", integration.refresh_token)
    .select("id")
    .maybeSingle();
  if (rotateError) throw new Error(`Could not save refreshed accounting token: ${rotateError.message}`);
  if (!rotated) {
    const { data: latest, error: latestError } = await supabaseAdmin.from("accounting_integrations")
      .select("access_token, is_active")
      .eq("id", integration.id)
      .maybeSingle();
    if (latestError) throw new Error(`Could not reload refreshed accounting token: ${latestError.message}`);
    if (!latest?.is_active || !latest.access_token) {
      throw new Error("Your accounting connection expired while refreshing. Please reconnect it in Company Settings.");
    }
    return decryptToken(latest.access_token);
  }

  return refreshed.access_token;
}
