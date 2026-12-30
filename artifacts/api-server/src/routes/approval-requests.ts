import { createHash } from "node:crypto";
import { Router, type IRouter } from "express";
import { ListApprovalRequestsQueryParams, RequestJobInvoiceApprovalBody } from "@workspace/api-zod";
import type { AuthenticatedRequest } from "../middlewares/auth";
import { assistantClientId } from "../lib/assistant-access";
import { getCustomerDisplayName } from "../lib/invoice-pdf-data";
import { supabaseAdmin } from "../lib/supabase";
import { loadInvoiceableJob, prepareJobInvoice, protect, saveJobInvoice, type JobInvoicePlan } from "./invoices";

const ACTION = "create_job_invoice";
const EXPIRY_DAYS = 7;
const UNIQUE_VIOLATION = "23505";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

interface InvoicePreview {
  job_id: string;
  job_ref: string;
  customer_id: string;
  customer_name: string;
  currency: string;
  lines: { description: string; quantity: number; unit_price: number; total: number; to_order: boolean }[];
  subtotal: number;
  vat_rate: number;
  vat_amount: number;
  total: number;
  works_order: string | null;
  customer_notes: string | null;
  internal_notes: string | null;
  warnings: string[];
}

interface ApprovalRow {
  id: string;
  entity_id: string;
  action: string;
  status: string;
  preview: InvoicePreview;
  fingerprint: string;
  requested_by: string | null;
  requested_client_id: string | null;
  decided_by: string | null;
  decided_at: string | null;
  result: { invoice_id?: string; invoice_number?: string; error?: string } | null;
  expires_at: string;
  created_at: string;
}

type Prepared =
  | { ok: true; plan: JobInvoicePlan; preview: InvoicePreview; fingerprint: string }
  | { ok: false; status: number; error: string };

const router: IRouter = Router();

function buildWarnings(lines: InvoicePreview["lines"]): string[] {
  const unpriced = lines.filter((line) => !line.to_order && line.total === 0).length;
  const toOrder = lines.filter((line) => line.to_order).length;
  const count = (n: number) => `${n} ${n === 1 ? "line" : "lines"}`;
  return [
    ...(unpriced ? [`${count(unpriced)} with no charge`] : []),
    ...(toOrder ? [`${count(toOrder)} still to order, so not charged`] : []),
  ];
}

/** Covers every saved field, not just the displayed ones. Dates are left out because they follow the day of approval. */
function fingerprintOf(plan: JobInvoicePlan, preview: InvoicePreview): string {
  const { issueDate: _issueDate, dueDate: _dueDate, mergedLineItems, ...rest } = plan;
  // The database does not guarantee the order of parts, so order must not count as a change.
  const lines = mergedLineItems.map(({ sort_order: _order, ...line }) => JSON.stringify(line)).sort();
  return createHash("sha256").update(JSON.stringify({ ...rest, lines, customer_name: preview.customer_name })).digest("hex");
}

async function prepare(jobId: string, tenantId: string): Promise<Prepared> {
  const loaded = await loadInvoiceableJob(jobId, tenantId);
  if (!loaded.ok) return loaded;
  if (loaded.job.status !== "completed") {
    return { ok: false, status: 409, error: "This job has already been invoiced" };
  }

  const [{ data: activeJob, error: jobError }, { data: invoices, error: invoiceError }, { data: customer, error: customerError }] = await Promise.all([
    supabaseAdmin.from("jobs").select("id").eq("id", jobId).eq("tenant_id", tenantId).eq("is_active", true).maybeSingle(),
    supabaseAdmin.from("invoices").select("invoice_number, status").eq("tenant_id", tenantId).eq("job_id", jobId)
      .eq("type", "invoice").neq("status", "cancelled").limit(1),
    supabaseAdmin.from("customers").select("first_name, last_name, business_name").eq("id", loaded.job.customer_id)
      .eq("tenant_id", tenantId).maybeSingle(),
  ]);
  const lookupError = jobError || invoiceError || customerError;
  if (lookupError) return { ok: false, status: 500, error: lookupError.message };
  if (!activeJob) return { ok: false, status: 404, error: "Job not found" };
  if (invoices?.[0]) {
    return { ok: false, status: 409, error: `This job already has invoice ${invoices[0].invoice_number} (${invoices[0].status})` };
  }

  const prepared = await prepareJobInvoice(loaded.job, tenantId);
  if (!prepared.ok) return prepared;
  const { plan } = prepared;
  if (plan.existingDraftInvoice) {
    return { ok: false, status: 409, error: `This job already has invoice ${plan.existingDraftInvoice.invoice_number} (draft)` };
  }
  if (plan.totals.total <= 0) {
    return { ok: false, status: 400, error: "This job has nothing to charge. Add its time, parts or services first." };
  }

  const lines = plan.mergedLineItems.map((line) => {
    const toOrder = line.status === "to_order";
    return {
      description: line.description,
      quantity: line.quantity,
      unit_price: line.unit_price,
      total: toOrder ? 0 : Math.round(line.quantity * line.unit_price * 100) / 100,
      to_order: toOrder,
    };
  });
  const preview: InvoicePreview = {
    job_id: jobId,
    job_ref: plan.jobRef ?? `JOB-${jobId.slice(0, 8).toUpperCase()}`,
    customer_id: plan.customerId,
    customer_name: getCustomerDisplayName(customer, "Unknown customer"),
    currency: plan.sourceCurrency ?? "GBP",
    lines,
    subtotal: plan.totals.subtotal,
    vat_rate: Number(plan.sourceVatRate),
    vat_amount: plan.totals.vat_amount,
    total: plan.totals.total,
    works_order: plan.sourceWorksOrder,
    customer_notes: plan.sourceCustomerNotes,
    internal_notes: plan.sourceNotes,
    warnings: buildWarnings(lines),
  };
  return { ok: true, plan, preview, fingerprint: fingerprintOf(plan, preview) };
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
    status: row.status === "pending" && new Date(row.expires_at).getTime() <= Date.now() ? "expired" : row.status,
    preview: row.preview,
    requested_by_name: (row.requested_by && names.get(row.requested_by)) || null,
    requested_by_assistant: row.requested_client_id !== null,
    decided_by_name: (row.decided_by && names.get(row.decided_by)) || null,
    decided_at: row.decided_at,
    invoice_id: row.result?.invoice_id ?? null,
    invoice_number: row.result?.invoice_number ?? null,
    error: row.result?.error ?? null,
    expires_at: row.expires_at,
    created_at: row.created_at,
  }));
}

async function audit(req: AuthenticatedRequest, event: string, row: Pick<ApprovalRow, "id" | "preview">, detail: Record<string, unknown> = {}): Promise<void> {
  const { error } = await supabaseAdmin.from("tenant_audit_log").insert({
    tenant_id: req.tenantId,
    actor_id: req.userId,
    actor_email: req.userEmail ?? null,
    actor_role: req.userRole ?? null,
    event_type: `approval_${event}`,
    entity_type: "approval_request",
    entity_id: row.id,
    detail: { action: ACTION, job_ref: row.preview.job_ref, total: row.preview.total, currency: row.preview.currency, ...detail },
  });
  // The request row already records the decision, so a failed log entry must not undo it.
  if (error) console.error("[approvals] audit log failed:", error.message);
}

/**
 * Moves a request on only if it is still in the expected state, so two people
 * (or a double click) cannot both act on it.
 */
async function moveFrom(from: string, id: string, tenantId: string, changes: Record<string, unknown>): Promise<ApprovalRow | null> {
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

async function findPending(jobId: string, tenantId: string): Promise<ApprovalRow | null> {
  const { data, error } = await supabaseAdmin
    .from("approval_requests")
    .select("*")
    .eq("tenant_id", tenantId)
    .eq("action", ACTION)
    .eq("entity_id", jobId)
    .eq("status", "pending")
    .maybeSingle();
  if (error) throw new Error(`Could not load approval requests: ${error.message}`);
  return data as ApprovalRow | null;
}

const isExpired = (row: ApprovalRow) => new Date(row.expires_at).getTime() <= Date.now();

router.get("/approval-requests", ...protect, async (req: AuthenticatedRequest, res): Promise<void> => {
  const query = ListApprovalRequestsQueryParams.safeParse(req.query);
  if (!query.success) { res.status(400).json({ error: "Invalid status" }); return; }

  let q = supabaseAdmin
    .from("approval_requests")
    .select("*")
    .eq("tenant_id", req.tenantId!)
    .order("created_at", { ascending: false })
    .limit(50);
  if (query.data.status) q = q.eq("status", query.data.status).gt("expires_at", new Date().toISOString());
  const { data, error } = await q;
  if (error) { res.status(500).json({ error: "Could not load approval requests" }); return; }
  res.set("Cache-Control", "private, no-store").json({ requests: await toResponse((data || []) as ApprovalRow[], req.tenantId!) });
});

router.post("/approval-requests/job-invoice", ...protect, async (req: AuthenticatedRequest, res): Promise<void> => {
  const body = RequestJobInvoiceApprovalBody.safeParse(req.body);
  if (!body.success) { res.status(400).json({ error: "A valid job_id is required" }); return; }
  const jobId = body.data.job_id;
  const tenantId = req.tenantId!;

  const prepared = await prepare(jobId, tenantId);
  if (!prepared.ok) { res.status(prepared.status).json({ error: prepared.error }); return; }

  const waiting = await findPending(jobId, tenantId);
  if (waiting) {
    if (!isExpired(waiting) && waiting.fingerprint === prepared.fingerprint) {
      res.json((await toResponse([waiting], tenantId))[0]);
      return;
    }
    await moveFrom("pending", waiting.id, tenantId, { status: isExpired(waiting) ? "expired" : "outdated" });
  }

  const { data: created, error } = await supabaseAdmin
    .from("approval_requests")
    .insert({
      tenant_id: tenantId,
      action: ACTION,
      entity_id: jobId,
      preview: prepared.preview,
      fingerprint: prepared.fingerprint,
      requested_by: req.userId,
      requested_client_id: assistantClientId((req.headers.authorization || "").replace(/^Bearer /, "")),
      expires_at: new Date(Date.now() + EXPIRY_DAYS * 86_400_000).toISOString(),
    })
    .select("*")
    .single();

  if (error?.code === UNIQUE_VIOLATION) {
    const other = await findPending(jobId, tenantId);
    if (other && other.fingerprint === prepared.fingerprint) {
      res.json((await toResponse([other], tenantId))[0]);
      return;
    }
    res.status(409).json({ error: "Another request for this job was just made. Please try again." });
    return;
  }
  if (error || !created) { res.status(500).json({ error: "Could not record the approval request" }); return; }

  await audit(req, "requested", created as ApprovalRow, { via_assistant: (created as ApprovalRow).requested_client_id !== null });
  res.status(201).json((await toResponse([created as ApprovalRow], tenantId))[0]);
});

async function loadRequest(req: AuthenticatedRequest): Promise<ApprovalRow | null> {
  const requestId = String(req.params.id);
  if (!UUID.test(requestId)) return null;
  const { data, error } = await supabaseAdmin
    .from("approval_requests").select("*").eq("id", requestId).eq("tenant_id", req.tenantId!).maybeSingle();
  if (error) throw new Error(`Could not load approval request: ${error.message}`);
  return data as ApprovalRow | null;
}

const ALREADY_DECIDED = "This request has already been dealt with. Refresh to see the latest.";

router.post("/approval-requests/:id/approve", ...protect, async (req: AuthenticatedRequest, res): Promise<void> => {
  const tenantId = req.tenantId!;
  const request = await loadRequest(req);
  if (!request) { res.status(404).json({ error: "Approval request not found" }); return; }
  if (request.status !== "pending") { res.status(409).json({ error: ALREADY_DECIDED }); return; }
  if (isExpired(request)) {
    await moveFrom("pending", request.id, tenantId, { status: "expired" });
    res.status(409).json({ error: "This request has expired. Ask for a new one." });
    return;
  }

  // Claim it first, so only one approval can go on to create an invoice.
  const claimed = await moveFrom("pending", request.id, tenantId, {
    status: "approved", decided_by: req.userId, decided_at: new Date().toISOString(),
  });
  if (!claimed) { res.status(409).json({ error: ALREADY_DECIDED }); return; }

  const finish = async (status: "completed" | "outdated" | "failed", result: NonNullable<ApprovalRow["result"]>) => {
    const row = await moveFrom("approved", claimed.id, tenantId, { status, result });
    await audit(req, status, claimed, result);
    return row ?? { ...claimed, status, result };
  };

  let invoice: { id: string; invoice_number: string };
  try {
    const prepared = await prepare(claimed.entity_id, tenantId);
    if (!prepared.ok && prepared.status >= 500) throw new Error(prepared.error);
    if (!prepared.ok || prepared.fingerprint !== claimed.fingerprint) {
      const reason = prepared.ok ? "The job changed after this was prepared." : `${prepared.error}.`.replace(/\.\.$/, ".");
      await finish("outdated", { error: reason });
      res.status(409).json({ error: `${reason} No invoice was created.` });
      return;
    }

    const saved = await saveJobInvoice(prepared.plan, tenantId, req.userId);
    if (!saved.ok) throw new Error(saved.error);
    invoice = saved.invoice;
  } catch (error) {
    console.error("[approvals] approval failed:", (error as Error).message);
    await finish("failed", { error: "The draft invoice could not be created." }).catch((e: Error) => console.error("[approvals]", e.message));
    res.status(500).json({ error: "The draft invoice could not be created. Check the job's invoices before asking again." });
    return;
  }

  // The invoice exists from here on, so a bookkeeping failure must not be reported as "not created".
  const result = { invoice_id: invoice.id, invoice_number: invoice.invoice_number };
  const row = await finish("completed", result).catch((error: Error): ApprovalRow => {
    console.error("[approvals] could not record completion:", error.message);
    return { ...claimed, result };
  });
  res.json((await toResponse([row], tenantId))[0]);
});

router.post("/approval-requests/:id/reject", ...protect, async (req: AuthenticatedRequest, res): Promise<void> => {
  const request = await loadRequest(req);
  if (!request) { res.status(404).json({ error: "Approval request not found" }); return; }
  const rejected = await moveFrom("pending", request.id, req.tenantId!, {
    status: "rejected", decided_by: req.userId, decided_at: new Date().toISOString(),
  });
  if (!rejected) { res.status(409).json({ error: ALREADY_DECIDED }); return; }
  await audit(req, "rejected", rejected);
  res.json((await toResponse([rejected], req.tenantId!))[0]);
});

export default router;
