import { createHash, randomBytes } from "node:crypto";
import { supabaseAdmin } from "./supabase";
import { ACCESS_TOKEN_PREFIX } from "./assistant-access";

const REFRESH_TOKEN_PREFIX = "twr_";
export const ACCESS_LIFETIME_SECONDS = 60 * 60;
/** Counted from the last renewal, so only assistants nobody uses drop off. */
const REFRESH_LIFETIME_MS = 60 * 86_400_000;
/** Matches how long Supabase accepts a sign-in code. */
const APPROVAL_LIFETIME_MS = 10 * 60_000;
/** An assistant may retry a renewal if it never received the reply. */
const RETRY_WINDOW_MS = 60_000;

export interface AssistantConnection {
  id: string;
  user_id: string;
  client_id: string;
  two_factor: boolean;
}

export interface AssistantTokens {
  access_token: string;
  token_type: "bearer";
  expires_in: number;
  refresh_token: string;
  scope: string;
}

const hash = (value: string) => createHash("sha256").update(value).digest("hex");
const inFuture = (ms: number) => new Date(Date.now() + ms).toISOString();

function newTokens() {
  const access = ACCESS_TOKEN_PREFIX + randomBytes(32).toString("base64url");
  const refresh = REFRESH_TOKEN_PREFIX + randomBytes(32).toString("base64url");
  const tokens: AssistantTokens = {
    access_token: access, token_type: "bearer", expires_in: ACCESS_LIFETIME_SECONDS, refresh_token: refresh, scope: "email",
  };
  const row = {
    access_hash: hash(access),
    access_expires_at: inFuture(ACCESS_LIFETIME_SECONDS * 1000),
    refresh_hash: hash(refresh),
    refresh_expires_at: inFuture(REFRESH_LIFETIME_MS),
  };
  return { tokens, row };
}

function check(error: { message: string } | null, action: string): void {
  if (error) throw new Error(`Could not ${action}: ${error.message}`);
}

/** Records that a two-factor verified user approved the connection this code belongs to. */
export async function recordTwoFactorApproval(userId: string, code: string): Promise<void> {
  await supabaseAdmin.from("assistant_approvals").delete().eq("user_id", userId).lt("expires_at", new Date().toISOString());
  const { error } = await supabaseAdmin.from("assistant_approvals")
    .insert({ code_hash: hash(code), user_id: userId, expires_at: inFuture(APPROVAL_LIFETIME_MS) });
  check(error, "record assistant approval");
}

/**
 * Call only once Supabase has accepted the code. The code is the only link to the
 * approval: matching on user or time would let someone with just the password
 * connect their own assistant alongside a genuine approval.
 */
export async function createConnection(input: { userId: string; clientId: string; code: string }): Promise<AssistantTokens> {
  const { data: approvals, error: approvalError } = await supabaseAdmin.from("assistant_approvals").delete()
    .eq("code_hash", hash(input.code)).eq("user_id", input.userId).gt("expires_at", new Date().toISOString()).select("user_id");
  check(approvalError, "check assistant approval");

  const { data: client } = await supabaseAdmin.auth.admin.oauth.getClient(input.clientId);
  const { tokens, row } = newTokens();
  const { error } = await supabaseAdmin.from("assistant_connections").insert({
    user_id: input.userId,
    client_id: input.clientId,
    client_name: client?.client_name || "AI assistant",
    two_factor: (approvals ?? []).length > 0,
    ...row,
  });
  check(error, "save assistant connection");
  return tokens;
}

/** Returns null when the token is unknown, expired or disconnected. */
export async function findConnection(accessToken: string): Promise<AssistantConnection | null> {
  const { data, error } = await supabaseAdmin.from("assistant_connections")
    .select("id, user_id, client_id, two_factor")
    .eq("access_hash", hash(accessToken))
    .gt("access_expires_at", new Date().toISOString())
    .is("revoked_at", null)
    .maybeSingle();
  check(error, "check assistant connection");
  return data as AssistantConnection | null;
}

export async function revokeConnection(id: string): Promise<void> {
  const { error } = await supabaseAdmin.from("assistant_connections")
    .update({ revoked_at: new Date().toISOString() }).eq("id", id).is("revoked_at", null);
  check(error, "disconnect assistant");
}

/** Swaps a renewal token for a new pair. Returns null when the assistant must connect again. */
export async function renewConnection(refreshToken: string, clientId: string): Promise<AssistantTokens | null> {
  const presented = hash(refreshToken);
  const live = () => supabaseAdmin.from("assistant_connections").select("id, refreshed_at")
    .eq("client_id", clientId).gt("refresh_expires_at", new Date().toISOString()).is("revoked_at", null);
  const { tokens, row } = newTokens();
  const now = new Date();

  const { data: current, error } = await live().eq("refresh_hash", presented).maybeSingle();
  check(error, "check assistant connection");
  if (current) {
    const { data: renewed, error: renewError } = await supabaseAdmin.from("assistant_connections")
      .update({ ...row, previous_refresh_hash: presented, refreshed_at: now.toISOString() })
      .eq("id", current.id).eq("refresh_hash", presented).is("revoked_at", null).select("id");
    check(renewError, "renew assistant connection");
    if (renewed?.length) return tokens;
  }

  const { data: used, error: usedError } = await live().eq("previous_refresh_hash", presented).maybeSingle();
  check(usedError, "check assistant connection");
  if (!used) return null;
  if (now.getTime() - new Date(used.refreshed_at as string).getTime() > RETRY_WINDOW_MS) {
    // Each renewal token works once, so seeing an old one again suggests it was copied.
    console.warn(`[assistant-oauth] renewal token reused, disconnecting ${used.id}`);
    await revokeConnection(used.id as string);
    return null;
  }
  const { error: retryError } = await supabaseAdmin.from("assistant_connections").update(row).eq("id", used.id).is("revoked_at", null);
  check(retryError, "renew assistant connection");
  return tokens;
}

export interface ConnectedAssistant {
  client_id: string;
  client_name: string;
  connected_at: string;
  last_renewed_at: string;
}

/** One entry per assistant, newest first, even if it was connected more than once. */
export async function listConnections(userId: string): Promise<ConnectedAssistant[]> {
  const { data, error } = await supabaseAdmin.from("assistant_connections")
    .select("client_id, client_name, created_at, refreshed_at")
    .eq("user_id", userId).is("revoked_at", null).gt("refresh_expires_at", new Date().toISOString())
    .order("created_at", { ascending: false });
  check(error, "list assistants");
  const byClient = new Map<string, ConnectedAssistant>();
  for (const row of data ?? []) {
    if (byClient.has(row.client_id)) continue;
    byClient.set(row.client_id, {
      client_id: row.client_id, client_name: row.client_name, connected_at: row.created_at, last_renewed_at: row.refreshed_at,
    });
  }
  return [...byClient.values()];
}

export async function disconnectClient(userId: string, clientId: string): Promise<void> {
  const { error } = await supabaseAdmin.from("assistant_connections")
    .update({ revoked_at: new Date().toISOString() }).eq("user_id", userId).eq("client_id", clientId).is("revoked_at", null);
  check(error, "disconnect assistant");
}
