import { randomBytes, timingSafeEqual } from "node:crypto";
import type { Request } from "express";

const MCP_PATH = "/api/mcp";
// The only thing an assistant may write: a request that a person must then approve.
const REQUEST_PATHS: ReadonlySet<string> = new Set(
  ["job-invoice", "quote", "customer", "enquiry", "job", "move-job", "message"].map((path) => `/api/approval-requests/${path}`),
);
const ADAPTER_HEADER = "x-twd-assistant-adapter";

// Random per process and never sent anywhere but this process's own port,
// so holding an assistant token is not enough to call the API directly.
const adapterSecret = randomBytes(32).toString("hex");

export const adapterHeaders: Readonly<Record<string, string>> = { [ADAPTER_HEADER]: adapterSecret };

/** Reads a token without checking it. Verify the token before relying on this. */
export function tokenClaims(token: string): Record<string, unknown> | null {
  try {
    const payload: unknown = JSON.parse(Buffer.from(token.split(".")[1] ?? "", "base64url").toString("utf8"));
    return payload && typeof payload === "object" ? payload as Record<string, unknown> : null;
  } catch {
    return null;
  }
}

/** Marks the tokens we issue to assistants. */
export const ACCESS_TOKEN_PREFIX = "twa_";

/** True for our own tokens, and for Supabase's, which carry client_id only when issued to an OAuth client. */
export function isAssistantToken(token: string): boolean {
  return token.startsWith(ACCESS_TOKEN_PREFIX) || !!tokenClaims(token)?.client_id;
}

/** Assistant tokens act as the user, so they are limited to the MCP endpoint and the calls its tools make. */
export function isAssistantRequestAllowed(req: Request): boolean {
  const path = req.originalUrl.split("?")[0];
  if (path === MCP_PATH) return true;
  if (req.method !== "GET" && !(req.method === "POST" && REQUEST_PATHS.has(path))) return false;
  const supplied = req.headers[ADAPTER_HEADER];
  return typeof supplied === "string"
    && supplied.length === adapterSecret.length
    && timingSafeEqual(Buffer.from(supplied), Buffer.from(adapterSecret));
}
