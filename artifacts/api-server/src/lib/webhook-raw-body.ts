import type { IncomingMessage, ServerResponse } from "node:http";

// Signature checks need the exact bytes received, not re-serialised JSON.
const RAW_BODY_PATHS = new Set(["/api/webhooks/resend-inbound", "/api/webhooks/stripe-connect"]);

export function captureWebhookRawBody(
  req: IncomingMessage & { originalUrl?: string; rawBody?: Buffer },
  _res: ServerResponse,
  buffer: Buffer,
): void {
  if (RAW_BODY_PATHS.has((req.originalUrl ?? "").split("?")[0]!)) req.rawBody = Buffer.from(buffer);
}
