import { Router, type IRouter, type NextFunction, type Response } from "express";
import rateLimit from "express-rate-limit";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { requireAuth, requireRole, requireTenant, type AuthenticatedRequest } from "../middlewares/auth";
import { createMcpServer } from "../lib/mcp-server";

const router: IRouter = Router();

function envList(name: string): Set<string> {
  return new Set((process.env[name] || "").split(",").map((value) => value.trim()).filter(Boolean));
}

/** MCP_TENANT_IDS is both the pilot allowlist and the kill switch: when empty, the endpoint does not exist. */
function requireMcpEnabled(_req: AuthenticatedRequest, res: Response, next: NextFunction): void {
  if (envList("MCP_TENANT_IDS").size === 0) {
    res.status(404).json({ error: "Not found" });
    return;
  }
  next();
}

function requirePilotTenant(req: AuthenticatedRequest, res: Response, next: NextFunction): void {
  // Super admins skip tenant filtering in the API, so they are never allowed through this adapter.
  if (req.userRole === "super_admin" || !req.tenantId || !envList("MCP_TENANT_IDS").has(req.tenantId)) {
    res.status(403).json({ error: "Assistant access is not enabled for this account" });
    return;
  }
  next();
}

const mcpLimiter = rateLimit({
  windowMs: 60_000,
  max: 60,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => (req as AuthenticatedRequest).userId!,
  message: { error: "Too many assistant requests. Please try again in a minute." },
});

router.post(
  "/mcp",
  requireMcpEnabled,
  requireAuth,
  requireTenant,
  requireRole("admin", "office_staff", "technician", "bookkeeper", "accountant"),
  requirePilotTenant,
  mcpLimiter,
  async (req: AuthenticatedRequest, res): Promise<void> => {
    // A batch would let one rate-limited request run many tools.
    if (Array.isArray(req.body)) {
      res.status(400).json({ jsonrpc: "2.0", error: { code: -32600, message: "Batch requests are not supported" }, id: null });
      return;
    }

    const server = createMcpServer({
      apiOrigin: `http://127.0.0.1:${req.socket.localPort}`,
      authorization: req.headers.authorization!,
      userId: req.userId!,
      tenantId: req.tenantId!,
      disabledTools: envList("MCP_DISABLED_TOOLS"),
    });
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    res.on("close", () => {
      void transport.close();
      void server.close();
    });
    await server.connect(transport);
    await transport.handleRequest(req, res, req.body);
  },
);

// Stateless server: there are no sessions to resume (GET) or end (DELETE).
router.all("/mcp", requireMcpEnabled, (_req, res) => {
  res.status(405).set("Allow", "POST").json({ error: "Method not allowed" });
});

export default router;
