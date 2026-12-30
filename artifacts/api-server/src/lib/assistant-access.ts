import { randomBytes, timingSafeEqual } from "node:crypto";
import type { Request } from "express";

const MCP_PATH = "/api/mcp";
// The only thing an assistant may write: a request that a person must then approve.
const REQUEST_PATHS: ReadonlySet<string> = new Set(["/api/approval-requests/job-invoice"]);
const ADAPTER_HEADER = "x-twd-assistant-adapter";

// Random per process and never sent anywhere but this process's own port,
// so holding an assistant token is not enough to call the API directly.
const adapterSecret = randomBytes(32).toString("hex");

export const adapterHeaders: Readonly<Record<string, string>> = { [ADAPTER_HEADER]: adapterSecret };

/** Supabase puts client_id only in tokens issued to OAuth clients. Verify the token before relying on this. */
export function assistantClientId(token: string): string | null {
  try {
    const payload: unknown = JSON.parse(Buffer.from(token.split(".")[1] ?? "", "base64url").toString("utf8"));
    const clientId = payload && typeof payload === "object" ? (payload as Record<string, unknown>).client_id : null;
    return clientId ? String(clientId) : null;
  } catch {
    return null;
  }
}

export function isAssistantToken(token: string): boolean {
  return assistantClientId(token) !== null;
}

/** Assistant tokens carry the user's full identity, so they are limited to the MCP endpoint and the calls its tools make. */
export function isAssistantRequestAllowed(req: Request): boolean {
  const path = req.originalUrl.split("?")[0];
  if (path === MCP_PATH) return true;
  if (req.method !== "GET" && !(req.method === "POST" && REQUEST_PATHS.has(path))) return false;
  const supplied = req.headers[ADAPTER_HEADER];
  return typeof supplied === "string"
    && supplied.length === adapterSecret.length
    && timingSafeEqual(Buffer.from(supplied), Buffer.from(adapterSecret));
}
