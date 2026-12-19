import { Router, type IRouter } from "express";
import { supabaseAdmin as db } from "../lib/supabase";
import { analyseGoogleReport, collectGoogleReportSources, googleReportPeriod } from "../lib/website-google-report";
import { websiteForTenant } from "../lib/website-google";
import { requireAuth, requirePlanFeature, requireRole, requireTenant, type AuthenticatedRequest } from "../middlewares/auth";

const router: IRouter = Router();
const readAccess = [requireAuth, requireTenant, requireRole("admin", "office_staff", "bookkeeper", "accountant"), requirePlanFeature("website_builder")];
const adminAccess = [requireAuth, requireTenant, requireRole("admin"), requirePlanFeature("website_builder")];
const reportFields = "id, period_start, period_end, status, sources, analysis, error, created_at, completed_at, expires_at";
const PAGE_SIZE = 30;

router.get("/website/google-reports", ...readAccess, async (req: AuthenticatedRequest, res) => {
  const offset = req.query.offset === undefined ? 0 : Number(req.query.offset);
  if (!Number.isSafeInteger(offset) || offset < 0 || offset > 1_000_000) {
    res.status(400).json({ error: "Invalid report offset." }); return;
  }
  try {
    const websiteId = await websiteForTenant(req.tenantId!);
    const { data, error } = await db.from("website_google_ai_reports").select(reportFields)
      .eq("tenant_id", req.tenantId!).eq("website_id", websiteId)
      .gt("expires_at", new Date().toISOString()).order("created_at", { ascending: false })
      .order("id", { ascending: false }).range(offset, offset + PAGE_SIZE);
    if (error || !data) throw new Error(`Could not load Google reports: ${error?.message || "no data"}`);
    res.set("Cache-Control", "private, no-store").json({ reports: data.slice(0, PAGE_SIZE), has_more: data.length > PAGE_SIZE });
  } catch (error) {
    console.error("[website-google-report] Load failed:", error);
    res.status(500).json({ error: "Could not load Google reports." });
  }
});

router.post("/website/google-reports", ...adminAccess, (_req, res) => {
  res.status(503).json({ error: "Google AI reports are unavailable while prepaid billing is being prepared. No credits have been charged." });
}, async (req: AuthenticatedRequest, res) => {
  if ((req.body as { consent?: unknown })?.consent !== true) {
    res.status(400).json({ error: "Confirm that aggregate Google data may be sent to the AI provider." }); return;
  }
  let reportId: string | undefined;
  let websiteId: string | undefined;
  try {
    websiteId = await websiteForTenant(req.tenantId!);
    const period = googleReportPeriod();
    const { data: created, error: createError } = await db.from("website_google_ai_reports").insert({
      tenant_id: req.tenantId, website_id: websiteId, requested_by: req.userId,
      consented_at: new Date().toISOString(), period_start: period.start, period_end: period.end,
    }).select("id").single();
    if (createError?.code === "23505") { res.status(409).json({ error: "A Google report is already being generated." }); return; }
    if (createError || !created) throw new Error(`Could not create report: ${createError?.message || "no data"}`);
    reportId = String(created.id);
    const { error: auditError } = await db.from("tenant_audit_log").insert({
      tenant_id: req.tenantId, actor_id: req.userId, actor_email: req.userEmail, actor_role: req.userRole,
      event_type: "website_google_report_requested", entity_type: "website_google_report", entity_id: reportId,
      detail: { website_id: websiteId },
    });
    if (auditError) throw new Error(`Could not audit report request: ${auditError.message}`);
    const sources = await collectGoogleReportSources(req.tenantId!, websiteId, period.start, period.end);
    const { data: savedSources, error: sourceError } = await db.from("website_google_ai_reports")
      .update({ sources }).eq("id", reportId).eq("tenant_id", req.tenantId!).eq("website_id", websiteId)
      .eq("status", "running").select("id").maybeSingle();
    if (sourceError || !savedSources) throw new Error(`Could not save report data: ${sourceError?.message || "report no longer running"}`);
    const analysis = await analyseGoogleReport(req.tenantId!, req.userId!, period.start, period.end, sources);
    const { data: finished, error: finishError } = await db.from("website_google_ai_reports")
      .update({ status: "complete", analysis, completed_at: new Date().toISOString() })
      .eq("id", reportId).eq("tenant_id", req.tenantId!).eq("website_id", websiteId)
      .eq("status", "running").select(reportFields).maybeSingle();
    if (finishError || !finished) throw new Error(`Could not finish report: ${finishError?.message || "report no longer running"}`);
    res.set("Cache-Control", "private, no-store").status(201).json(finished);
  } catch (error) {
    console.error("[website-google-report] Generation failed:", error);
    if (reportId && websiteId) {
      const { error: updateError } = await db.from("website_google_ai_reports").update({
        status: "failed", error: "Report generation failed. Check your Google connections and try again.",
        completed_at: new Date().toISOString(),
      }).eq("id", reportId).eq("tenant_id", req.tenantId!).eq("website_id", websiteId).eq("status", "running");
      if (updateError) console.error("[website-google-report] Could not record failure:", updateError);
    }
    res.status(500).json({ error: "Could not generate the report. Check your Google connections and try again." });
  }
});

export default router;
