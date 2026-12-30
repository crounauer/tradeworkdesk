import { Router, type IRouter, type NextFunction, type Response } from "express";
import { ApproveApprovalRequestBody, ListApprovalRequestsQueryParams } from "@workspace/api-zod";
import { requireAuth, requireRole, requireTenant, type AuthenticatedRequest } from "../middlewares/auth";
import { requireTenantInvoicing } from "../middlewares/require-tenant-invoicing";
import { APPROVAL_ACTIONS, ApprovalRefused, type ApprovalContext, type ApprovalResult } from "../lib/approval-actions";
import { supabaseAdmin } from "../lib/supabase";

const EXPIRY_DAYS = 7;
const MAX_WAITING = 50;
const CALL_TIMEOUT_MS = 30_000;
const UNIQUE_VIOLATION = "23505";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ALREADY_DECIDED = "This request has already been dealt with. Refresh to see the latest.";

type Row = Record<string, unknown>;

interface ApprovalRow {
  id: string;
  entity_id: string;
  action: string;
  status: string;
  input: Row | null;
  preview: Row;
  fingerprint: string;
  requested_by: string | null;
  requested_client_id: string | null;
  decided_by: string | null;
  decided_at: string | null;
  result: (ApprovalResult & { error?: string }) | null;
  expires_at: string;
  created_at: string;
}

const router: IRouter = Router();
const protect = [requireAuth, requireTenant, requireRole("admin", "office_staff", "bookkeeper", "accountant")];

const isExpired = (row: ApprovalRow) => new Date(row.expires_at).getTime() <= Date.now();
const canUse = (action: string, role: string | undefined) => role === "super_admin" || !!APPROVAL_ACTIONS[action]?.roles.includes(role ?? "");

/** Each action needs the same role and settings as doing it by hand. Returns false once it has replied. */
async function checkAccess(action: string, req: AuthenticatedRequest, res: Response): Promise<boolean> {
  if (!canUse(action, req.userRole)) {
    res.status(403).json({ error: "Insufficient permissions" });
    return false;
  }
  if (!APPROVAL_ACTIONS[action].needsInvoicing) return true;
  let allowed = false;
  await requireTenantInvoicing(req, res, (() => { allowed = true; }) as NextFunction);
  return allowed;
}

function contextFor(req: AuthenticatedRequest): ApprovalContext {
  const headers: Record<string, string> = { "content-type": "application/json", authorization: req.headers.authorization! };
  for (const name of ["x-superadmin-tenant-id", "x-superadmin-readonly"]) {
    const value = req.headers[name];
    if (typeof value === "string") headers[name] = value;
  }
  return {
    tenantId: req.tenantId!,
    userId: req.userId,
    async call(method, path, body) {
      const response = await fetch(`http://127.0.0.1:${req.socket.localPort}/api${path}`, {
        method, headers, body: JSON.stringify(body), redirect: "error", signal: AbortSignal.timeout(CALL_TIMEOUT_MS),
      });
      const reply = await response.json().catch(() => ({})) as Row;
      if (response.ok) return reply;
      const reason = String(reply.message || reply.error || "The request was refused");
      if (response.status < 500) throw new ApprovalRefused(response.status, reason);
      throw new Error(`${method} ${path} returned ${response.status}: ${reason}`);
    },
  };
}

async function toResponse(rows: ApprovalRow[], tenantId: string) {
  const ids = [...new Set(rows.flatMap((row) => [row.requested_by, row.decided_by]).filter((id): id is string => !!id))];
  const { data: people } = ids.length
    ? await supabaseAdmin.from("profiles").select("id, full_name").eq("tenant_id", tenantId).in("id", ids)
    : { data: [] };
  const names = new Map((people || []).map((person) => [person.id as string, person.full_name as string | null]));
  return rows.map((row) => ({
    id: row.id,
    action: row.action,
    status: row.status === "pending" && isExpired(row) ? "expired" : row.status,
    preview: row.preview,
    requested_by_name: (row.requested_by && names.get(row.requested_by)) || null,
    requested_by_assistant: row.requested_client_id !== null,
    decided_by_name: (row.decided_by && names.get(row.decided_by)) || null,
    decided_at: row.decided_at,
    invoice_id: row.result?.invoice_id ?? null,
    invoice_number: row.result?.invoice_number ?? null,
    job_id: row.result?.job_id ?? null,
    customer_id: row.result?.customer_id ?? null,
    enquiry_id: row.result?.enquiry_id ?? null,
    error: row.result?.error ?? null,
    expires_at: row.expires_at,
    created_at: row.created_at,
  }));
}

async function audit(req: AuthenticatedRequest, event: string, row: Pick<ApprovalRow, "id" | "action" | "preview">, detail: Row = {}): Promise<void> {
  const { error } = await supabaseAdmin.from("tenant_audit_log").insert({
    tenant_id: req.tenantId,
    actor_id: req.userId,
    actor_email: req.userEmail ?? null,
    actor_role: req.userRole ?? null,
    event_type: `approval_${event}`,
    entity_type: "approval_request",
    entity_id: row.id,
    detail: { action: row.action, ...APPROVAL_ACTIONS[row.action].describe(row.preview), ...detail },
  });
  // The request row already records the decision, so a failed log entry must not undo it.
  if (error) console.error("[approvals] audit log failed:", error.message);
}

/**
 * Moves a request on only if it is still in the expected state, so two people
 * (or a double click) cannot both act on it.
 */
async function moveFrom(from: string, id: string, tenantId: string, changes: Row): Promise<ApprovalRow | null> {
  const { data, error } = await supabaseAdmin
    .from("approval_requests")
    .update({ ...changes, updated_at: new Date().toISOString() })
    .eq("id", id)
    .eq("tenant_id", tenantId)
    .eq("status", from)
    .select("*")
    .maybeSingle();
  if (error) throw new Error(`Could not update approval request: ${error.message}`);
  return data as ApprovalRow | null;
}

async function findPending(action: string, entityId: string, tenantId: string): Promise<ApprovalRow | null> {
  const { data, error } = await supabaseAdmin
    .from("approval_requests")
    .select("*")
    .eq("tenant_id", tenantId)
    .eq("action", action)
    .eq("entity_id", entityId)
    .eq("status", "pending")
    .maybeSingle();
  if (error) throw new Error(`Could not load approval requests: ${error.message}`);
  return data as ApprovalRow | null;
}

router.get("/approval-requests", ...protect, async (req: AuthenticatedRequest, res): Promise<void> => {
  const query = ListApprovalRequestsQueryParams.safeParse(req.query);
  if (!query.success) { res.status(400).json({ error: "Invalid status" }); return; }

  let q = supabaseAdmin
    .from("approval_requests")
    .select("*")
    .eq("tenant_id", req.tenantId!)
    .in("action", Object.keys(APPROVAL_ACTIONS).filter((action) => canUse(action, req.userRole)))
    .order("created_at", { ascending: false })
    .limit(50);
  if (query.data.status) q = q.eq("status", query.data.status).gt("expires_at", new Date().toISOString());
  const { data, error } = await q;
  if (error) { res.status(500).json({ error: "Could not load approval requests" }); return; }
  res.set("Cache-Control", "private, no-store").json({ requests: await toResponse((data || []) as ApprovalRow[], req.tenantId!) });
});

async function requestApproval(action: string, req: AuthenticatedRequest, res: Response): Promise<void> {
  if (!await checkAccess(action, req, res)) return;
  const tenantId = req.tenantId!;
  let prepared;
  try {
    prepared = await APPROVAL_ACTIONS[action].prepare(req.body, contextFor(req));
  } catch (error) {
    if (!(error instanceof ApprovalRefused)) throw error;
    res.status(error.status).json({ error: error.message });
    return;
  }

  const waiting = await findPending(action, prepared.entityId, tenantId);
  if (waiting) {
    if (!isExpired(waiting) && waiting.fingerprint === prepared.fingerprint) {
      res.json((await toResponse([waiting], tenantId))[0]);
      return;
    }
    await moveFrom("pending", waiting.id, tenantId, { status: isExpired(waiting) ? "expired" : "outdated" });
  }
  const replaces = (req.body as Row).replaces;
  if (typeof replaces === "string" && UUID.test(replaces)) {
    const { error } = await supabaseAdmin.from("approval_requests")
      .update({ status: "outdated", result: { error: "Replaced by a corrected request." }, updated_at: new Date().toISOString() })
      .eq("id", replaces).eq("tenant_id", tenantId).eq("action", action).eq("status", "pending");
    if (error) throw new Error(`Could not replace approval request: ${error.message}`);
  }

  const { count, error: countError } = await supabaseAdmin.from("approval_requests").select("id", { count: "exact", head: true })
    .eq("tenant_id", tenantId).eq("status", "pending").gt("expires_at", new Date().toISOString());
  if (countError) throw new Error(`Could not count approval requests: ${countError.message}`);
  if ((count ?? 0) >= MAX_WAITING) {
    res.status(409).json({ error: `${MAX_WAITING} requests are already waiting. Deal with some of those first.` });
    return;
  }

  const { data: created, error } = await supabaseAdmin
    .from("approval_requests")
    .insert({
      tenant_id: tenantId,
      action,
      entity_id: prepared.entityId,
      input: prepared.input,
      preview: prepared.preview,
      fingerprint: prepared.fingerprint,
      requested_by: req.userId,
      requested_client_id: req.assistantClientId ?? null,
      expires_at: new Date(Date.now() + EXPIRY_DAYS * 86_400_000).toISOString(),
    })
    .select("*")
    .single();

  if (error?.code === UNIQUE_VIOLATION) {
    const other = await findPending(action, prepared.entityId, tenantId);
    if (other && other.fingerprint === prepared.fingerprint) {
      res.json((await toResponse([other], tenantId))[0]);
      return;
    }
    res.status(409).json({ error: "Another request for this was just made. Please try again." });
    return;
  }
  if (error || !created) { res.status(500).json({ error: "Could not record the approval request" }); return; }

  await audit(req, "requested", created as ApprovalRow, { via_assistant: (created as ApprovalRow).requested_client_id !== null });
  res.status(201).json((await toResponse([created as ApprovalRow], tenantId))[0]);
}

for (const [path, action] of [
  ["job-invoice", "create_job_invoice"], ["quote", "create_quote"], ["customer", "create_customer"],
  ["enquiry", "create_enquiry"], ["job", "create_job"], ["move-job", "move_job"], ["message", "send_message"],
] as const) {
  router.post(`/approval-requests/${path}`, ...protect, (req: AuthenticatedRequest, res) => requestApproval(action, req, res));
}

/** Returns null once it has replied. */
async function loadRequest(req: AuthenticatedRequest, res: Response): Promise<ApprovalRow | null> {
  const requestId = String(req.params.id);
  const { data, error } = UUID.test(requestId)
    ? await supabaseAdmin.from("approval_requests").select("*").eq("id", requestId).eq("tenant_id", req.tenantId!).maybeSingle()
    : { data: null, error: null };
  if (error) throw new Error(`Could not load approval request: ${error.message}`);
  const request = data as ApprovalRow | null;
  if (!request || !APPROVAL_ACTIONS[request.action]) { res.status(404).json({ error: "Approval request not found" }); return null; }
  return await checkAccess(request.action, req, res) ? request : null;
}

router.post("/approval-requests/:id/approve", ...protect, async (req: AuthenticatedRequest, res): Promise<void> => {
  const tenantId = req.tenantId!;
  const request = await loadRequest(req, res);
  if (!request) return;
  const action = APPROVAL_ACTIONS[request.action];
  const edits = ApproveApprovalRequestBody.safeParse(req.body ?? {});
  if (!edits.success) { res.status(400).json({ error: "The subject or message is empty or too long" }); return; }
  if (!action.acceptsEdits && Object.keys(edits.data).length > 0) {
    res.status(400).json({ error: "Only emails can be edited before approval" });
    return;
  }
  if (request.status !== "pending") { res.status(409).json({ error: ALREADY_DECIDED }); return; }
  if (isExpired(request)) {
    await moveFrom("pending", request.id, tenantId, { status: "expired" });
    res.status(409).json({ error: "This request has expired. Ask for a new one." });
    return;
  }

  // Claim it first, so only one approval can go on to carry it out.
  const claimed = await moveFrom("pending", request.id, tenantId, {
    status: "approved", decided_by: req.userId, decided_at: new Date().toISOString(),
  });
  if (!claimed) { res.status(409).json({ error: ALREADY_DECIDED }); return; }

  const finish = async (status: "completed" | "outdated" | "failed", result: NonNullable<ApprovalRow["result"]>, preview = claimed.preview) => {
    const row = await moveFrom("approved", claimed.id, tenantId, { status, result, preview });
    await audit(req, status, { ...claimed, preview }, { ...result });
    return row ?? { ...claimed, status, result, preview };
  };

  let started = false;
  let done: { result: ApprovalResult; preview?: Row };
  try {
    const prepared = await action.prepare(claimed.input ?? { job_id: claimed.entity_id }, contextFor(req));
    if (prepared.fingerprint !== claimed.fingerprint) throw new ApprovalRefused(409, "The details changed after this was prepared");
    started = true;
    done = await prepared.execute(edits.data);
  } catch (error) {
    if (error instanceof ApprovalRefused) {
      const reason = `${error.message.replace(/\.$/, "")}.`;
      await finish("outdated", { error: reason });
      res.status(409).json({ error: `${reason} Nothing was done.` });
      return;
    }
    console.error("[approvals] approval failed:", (error as Error).message);
    if (!started) {
      await moveFrom("approved", claimed.id, tenantId, { status: "pending", decided_by: null, decided_at: null });
      res.status(503).json({ error: "This couldn't be checked just now, so nothing was done. Please try again." });
      return;
    }
    await finish("failed", { error: "This may not have gone through. Check before asking again." })
      .catch((e: Error) => console.error("[approvals]", e.message));
    res.status(500).json({ error: "This may not have gone through. Check before asking again." });
    return;
  }

  // It has happened from here on, so a bookkeeping failure must not be reported as "not done".
  const row = await finish("completed", done.result, done.preview).catch((error: Error): ApprovalRow => {
    console.error("[approvals] could not record completion:", error.message);
    return { ...claimed, result: done.result, preview: done.preview ?? claimed.preview };
  });
  res.json((await toResponse([row], tenantId))[0]);
});

router.post("/approval-requests/:id/reject", ...protect, async (req: AuthenticatedRequest, res): Promise<void> => {
  const request = await loadRequest(req, res);
  if (!request) return;
  const rejected = await moveFrom("pending", request.id, req.tenantId!, {
    status: "rejected", decided_by: req.userId, decided_at: new Date().toISOString(),
  });
  if (!rejected) { res.status(409).json({ error: ALREADY_DECIDED }); return; }
  await audit(req, "rejected", rejected);
  res.json((await toResponse([rejected], req.tenantId!))[0]);
});

export default router;
