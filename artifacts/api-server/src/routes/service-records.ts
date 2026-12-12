import { Router, type IRouter } from "express";
import { supabaseAdmin } from "../lib/supabase";
import { requireAuth, requireTenant, requireRole, type AuthenticatedRequest } from "../middlewares/auth";
import {
  CreateServiceRecordBody,
  GetServiceRecordParams,
  GetServiceRecordResponse,
  UpdateServiceRecordParams,
  UpdateServiceRecordBody,
  UpdateServiceRecordResponse,
  GetServiceRecordByJobParams,
  GetServiceRecordByJobResponse,
} from "@workspace/api-zod";
import { verifyJobAccess } from "../lib/verify-job-access";

const router: IRouter = Router();


router.post("/service-records", requireAuth, requireTenant, async (req: AuthenticatedRequest, res): Promise<void> => {
  const parsed = CreateServiceRecordBody.safeParse(req.body);
  if (!parsed.success) { res.status(400).json({ error: parsed.error.message }); return; }
  const recordData = parsed.data as typeof parsed.data & { appliance_id?: string | null };

  const access = await verifyJobAccess(req, recordData.job_id);
  if (!access.allowed) { res.status(403).json({ error: access.error }); return; }

  if (recordData.appliance_id) {
    const { data: job, error: jobError } = await supabaseAdmin.from("jobs").select("property_id, appliance_id").eq("id", recordData.job_id).eq("tenant_id", req.tenantId!).maybeSingle();
    const { data: appliance, error: applianceError } = await supabaseAdmin.from("appliances").select("property_id").eq("id", recordData.appliance_id).eq("tenant_id", req.tenantId!).maybeSingle();
    if (jobError || applianceError) { res.status(500).json({ error: (jobError || applianceError)!.message }); return; }
    if (!job || !appliance) { res.status(400).json({ error: "Appliance does not belong to this job" }); return; }
    if (job.property_id !== appliance.property_id && job.appliance_id !== recordData.appliance_id) {
      const { data: assignment, error: assignmentError } = await supabaseAdmin.from("job_appliances").select("id")
        .eq("job_id", recordData.job_id).eq("appliance_id", recordData.appliance_id).eq("tenant_id", req.tenantId!).maybeSingle();
      if (assignmentError) { res.status(500).json({ error: assignmentError.message }); return; }
      if (!assignment) {
        const { data: record, error: recordError } = await supabaseAdmin.from("service_records").select("id")
          .eq("job_id", recordData.job_id).eq("appliance_id", recordData.appliance_id).eq("tenant_id", req.tenantId!).limit(1).maybeSingle();
        if (recordError) { res.status(500).json({ error: recordError.message }); return; }
        if (!record) { res.status(400).json({ error: "Appliance does not belong to this job property" }); return; }
      }
    }
  }

  const { data, error } = await supabaseAdmin.from("service_records").insert({ ...recordData, tenant_id: req.tenantId }).select().single();
  if (error) { res.status(500).json({ error: error.message }); return; }

  if (recordData.next_service_due) {
    const { data: job } = await supabaseAdmin.from("jobs").select("appliance_id, property_id").eq("id", recordData.job_id).single();
    const targetApplianceId = recordData.appliance_id || job?.appliance_id;
    if (targetApplianceId && job) {
      await supabaseAdmin.from("appliances").update({
        last_service_date: new Date().toISOString().split("T")[0],
        next_service_due: recordData.next_service_due,
      }).eq("id", targetApplianceId).eq("property_id", job.property_id);
    }
  }

  res.status(201).json(GetServiceRecordResponse.parse(data));
});

router.get("/service-records/:id", requireAuth, requireTenant, async (req: AuthenticatedRequest, res): Promise<void> => {
  const params = GetServiceRecordParams.safeParse(req.params);
  if (!params.success) { res.status(400).json({ error: params.error.message }); return; }

  let getQ = supabaseAdmin.from("service_records").select("*").eq("id", params.data.id);
  if (req.tenantId) getQ = getQ.eq("tenant_id", req.tenantId);
  const { data, error } = await getQ.single();
  if (error || !data) { res.status(404).json({ error: "Service record not found" }); return; }

  const access = await verifyJobAccess(req, data.job_id);
  if (!access.allowed) { res.status(403).json({ error: access.error }); return; }

  res.json(GetServiceRecordResponse.parse(data));
});

router.patch("/service-records/:id", requireAuth, requireTenant, async (req: AuthenticatedRequest, res): Promise<void> => {
  const params = UpdateServiceRecordParams.safeParse(req.params);
  if (!params.success) { res.status(400).json({ error: params.error.message }); return; }
  const body = UpdateServiceRecordBody.safeParse(req.body);
  if (!body.success) {
    console.error("[service-records] Update validation failed:", body.error.issues.map(i => `${i.path.join(".")}: ${i.message}`).join(", "));
    res.status(400).json({ error: body.error.message }); return;
  }

  const updateKeys = Object.keys(body.data).filter(k => (body.data as Record<string, unknown>)[k] !== undefined);
  console.log(`[service-records] Updating ${params.data.id}: ${updateKeys.length} fields: [${updateKeys.join(",")}]`);

  let existQ = supabaseAdmin.from("service_records").select("job_id").eq("id", params.data.id);
  if (req.tenantId) existQ = existQ.eq("tenant_id", req.tenantId);
  const { data: existing } = await existQ.single();
  if (!existing) { res.status(404).json({ error: "Service record not found" }); return; }

  const access = await verifyJobAccess(req, existing.job_id);
  if (!access.allowed) { res.status(403).json({ error: access.error }); return; }

  const { data, error } = await supabaseAdmin
    .from("service_records").update(body.data).eq("id", params.data.id).select().single();
  if (error || !data) {
    console.error("[service-records] Supabase update error:", error);
    res.status(404).json({ error: error?.message || "Service record not found" }); return;
  }
  res.json(UpdateServiceRecordResponse.parse(data));
});

router.get("/service-records/job/:jobId", requireAuth, requireTenant, async (req: AuthenticatedRequest, res): Promise<void> => {
  const params = GetServiceRecordByJobParams.safeParse(req.params);
  if (!params.success) { res.status(400).json({ error: params.error.message }); return; }

  const access = await verifyJobAccess(req, params.data.jobId);
  if (!access.allowed) { res.status(403).json({ error: access.error }); return; }

  let jobRecQ = supabaseAdmin.from("service_records").select("*").eq("job_id", params.data.jobId).order("created_at", { ascending: false }).limit(1);
  const applianceId = typeof req.query.appliance_id === "string" ? req.query.appliance_id : null;
  if (applianceId) jobRecQ = jobRecQ.eq("appliance_id", applianceId);
  if (req.tenantId) jobRecQ = jobRecQ.eq("tenant_id", req.tenantId);
  const { data, error } = await jobRecQ.maybeSingle();
  if (error) { res.status(500).json({ error: error.message }); return; }
  if (!data) { res.json(null); return; }
  res.json(GetServiceRecordByJobResponse.parse(data));
});

router.delete("/service-records/:id", requireAuth, requireTenant, requireRole("admin"), async (req: AuthenticatedRequest, res): Promise<void> => {
  const id = req.params.id;
  let q = supabaseAdmin.from("service_records").select("job_id").eq("id", id);
  if (req.tenantId) q = q.eq("tenant_id", req.tenantId);
  const { data: existing } = await q.single();
  if (!existing) { res.status(404).json({ error: "Service record not found" }); return; }
  const { error } = await supabaseAdmin.from("service_records").delete().eq("id", id);
  if (error) { res.status(500).json({ error: error.message }); return; }
  res.json({ success: true });
});

export default router;
