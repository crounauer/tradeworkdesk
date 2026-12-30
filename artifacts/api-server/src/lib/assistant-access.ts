import { randomBytes, timingSafeEqual } from "node:crypto";
import type { Request } from "express";

const MCP_PATH = "/api/mcp";
const ADAPTER_HEADER = "x-twd-assistant-adapter";

// Random per process and never sent anywhere but this process's own port,
// so holding an assistant token is not enough to call the API directly.
const adapterSecret = randomBytes(32).toString("hex");

export const adapterHeaders: Readonly<Record<string, string>> = { [ADAPTER_HEADER]: adapterSecret };

/** Supabase puts client_id only in tokens issued to OAuth clients. Verify the token before relying on this. */
export function isAssistantToken(token: string): boolean {
  try {
    const payload: unknown = JSON.parse(Buffer.from(token.split(".")[1] ?? "", "base64url").toString("utf8"));
    return !!payload && typeof payload === "object" && !!(payload as Record<string, unknown>).client_id;
  } catch {
    return false;
  }
}

/** Assistant tokens carry the user's full identity, so they are limited to the MCP endpoint and its own read calls. */
export function isAssistantRequestAllowed(req: Request): boolean {
  if (req.originalUrl.split("?")[0] === MCP_PATH) return true;
  const supplied = req.headers[ADAPTER_HEADER];
  return req.method === "GET"
    && typeof supplied === "string"
    && supplied.length === adapterSecret.length
    && timingSafeEqual(Buffer.from(supplied), Buffer.from(adapterSecret));
}
