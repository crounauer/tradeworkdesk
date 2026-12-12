import { Router, type IRouter } from "express";
import { supabaseAdmin } from "../lib/supabase";
import { requireAuth, requireRole, requireTenant, type AuthenticatedRequest } from "../middlewares/auth";
import { verifyMultipleTenantOwnership } from "../lib/tenant-validation";
import {
  ListAppliancesQueryParams,
  ListAppliancesResponse,
  CreateApplianceBody,
  GetApplianceParams,
  GetApplianceResponse,
  UpdateApplianceParams,
  UpdateApplianceBody,
  UpdateApplianceResponse,
  DeleteApplianceParams,
} from "@workspace/api-zod";
import { normalizeAppliancePayload } from "../lib/appliance-enum-normalization";

interface ApplianceRow {
  id: string;
  property_id: string;
  manufacturer: string | null;
  model: string | null;
  serial_number: string | null;
  boiler_type: string | null;
  fuel_type: string | null;
  system_type: string | null;
  installation_date: string | null;
  warranty_expiry: string | null;
  burner_make: string | null;
  burner_model: string | null;
  nozzle_size: string | null;
  pump_pressure: string | null;
  controls: string | null;
  last_service_date: string | null;
  next_service_due: string | null;
  notes: string | null;
  is_active: boolean;
  created_at: string;
  updated_at: string;
  properties?: { address_line1: string } | null;
}

interface ApplianceJobRow {
  id: string;
  customer_id: string;
  property_id: string;
  status: string;
  job_type: string;
  service_catalogue_id: string | null;
  scheduled_date: string;
  description: string | null;
  assigned_technician_id: string | null;
  customers?: { first_name: string; last_name: string } | null;
  properties?: { address_line1: string } | null;
  profiles?: { full_name: string } | null;
  [key: string]: unknown;
}

const router: IRouter = Router();

router.get("/appliances", requireAuth, requireTenant, async (req: AuthenticatedRequest, res): Promise<void> => {
  const query = ListAppliancesQueryParams.safeParse(req.query);
  let q = supabaseAdmin.from("appliances").select("*, properties(address_line1)").eq("is_active", true).order("manufacturer");

  if (req.tenantId) q = q.eq("tenant_id", req.tenantId);

  if (query.success) {
    if (query.data.property_id) q = q.eq("property_id", query.data.property_id);
    if (query.data.search) {
      const s = `%${query.data.search}%`;
      q = q.or(`manufacturer.ilike.${s},model.ilike.${s},serial_number.ilike.${s}`);
    }
  }

  const { data, error } = await q;
  if (error) { res.status(500).json({ error: error.message }); return; }

  const mapped = (data as ApplianceRow[] || []).map((a) => ({
    ...a,
    property_address: a.properties?.address_line1 || null,
    properties: undefined,
  }));

  res.json(ListAppliancesResponse.parse(mapped));
});

router.post("/appliances", requireAuth, requireTenant, async (req: AuthenticatedRequest, res): Promise<void> => {
  const parsed = CreateApplianceBody.safeParse(req.body);
  if (!parsed.success) { res.status(400).json({ error: parsed.error.message }); return; }

  const { valid, failedTable } = await verifyMultipleTenantOwnership(
    [{ table: "properties", id: parsed.data.property_id }], req.tenantId
  );
  if (!valid) { res.status(403).json({ error: `Referenced ${failedTable} does not belong to your company.` }); return; }

  const payload = normalizeAppliancePayload(parsed.data);
  const { data, error } = await supabaseAdmin.from("appliances").insert({ ...payload, tenant_id: req.tenantId, is_active: true }).select().single();
  if (error) { res.status(500).json({ error: error.message }); return; }
  res.status(201).json(data);
});

router.get("/appliances/:id", requireAuth, requireTenant, async (req: AuthenticatedRequest, res): Promise<void> => {
  const params = GetApplianceParams.safeParse(req.params);
  if (!params.success) { res.status(400).json({ error: params.error.message }); return; }

  let q = supabaseAdmin.from("appliances").select("*").eq("id", params.data.id);
  if (req.tenantId) q = q.eq("tenant_id", req.tenantId);
  const { data: appliance, error } = await q.single();
  if (error || !appliance) { res.status(404).json({ error: "Appliance not found" }); return; }

  const { data: property } = await supabaseAdmin
    .from("properties").select("*").eq("id", appliance.property_id).single();

  const { data: jobs } = await supabaseAdmin
    .from("jobs").select("*, customers(first_name, last_name), profiles(full_name), properties(address_line1)")
    .eq("appliance_id", params.data.id).eq("is_active", true).order("scheduled_date", { ascending: false }).limit(10);

  const jobIds = (jobs as ApplianceJobRow[] || []).map((j) => j.id);

  const serviceCatalogueIds = [...new Set((jobs as ApplianceJobRow[] || []).map((j) => j.service_catalogue_id).filter((v): v is string => !!v))];
  const { data: serviceCatalogueRows } = serviceCatalogueIds.length
    ? await supabaseAdmin.from("service_catalogue").select("id, name").in("id", serviceCatalogueIds)
    : { data: [] };
  const serviceNameById = new Map((serviceCatalogueRows || []).map((s: { id: string; name: string }) => [s.id, s.name]));

  const [{ data: serviceRecords }, { data: jobParts }] = jobIds.length
    ? await Promise.all([
        supabaseAdmin.from("service_records").select("job_id, work_completed").in("job_id", jobIds),
        supabaseAdmin.from("job_parts").select("id, job_id, part_name, quantity, serial_number, unit_price, status").in("job_id", jobIds),
      ])
    : [{ data: [] }, { data: [] }];

  const workCompletedByJob = new Map((serviceRecords || []).map((sr) => [sr.job_id, sr.work_completed]));
  const partsByJob = new Map<string, unknown[]>();
  for (const part of jobParts || []) {
    const list = partsByJob.get(part.job_id) || [];
    list.push(part);
    partsByJob.set(part.job_id, list);
  }

  const mappedJobs = (jobs as ApplianceJobRow[] || []).map((j) => ({
    ...j,
    customer_name: j.customers ? `${j.customers.first_name} ${j.customers.last_name}` : null,
    property_address: j.properties?.address_line1 || null,
    technician_name: j.profiles?.full_name || null,
    job_type_name: (j.service_catalogue_id ? serviceNameById.get(j.service_catalogue_id) : null) ?? j.job_type?.replace(/_/g, " ") ?? null,
    work_completed: workCompletedByJob.get(j.id) || null,
    parts_used: partsByJob.get(j.id) || [],
    customers: undefined,
    profiles: undefined,
    properties: undefined,
  }));

  res.json(GetApplianceResponse.parse({
    ...appliance,
    property: property || undefined,
    recent_jobs: mappedJobs,
  }));
});

router.patch("/appliances/:id", requireAuth, requireTenant, async (req: AuthenticatedRequest, res): Promise<void> => {
  const params = UpdateApplianceParams.safeParse(req.params);
  if (!params.success) { res.status(400).json({ error: params.error.message }); return; }
  const body = UpdateApplianceBody.safeParse(req.body);
  if (!body.success) { res.status(400).json({ error: body.error.message }); return; }

  const { expected_property_id: expectedPropertyId, ...update } = body.data;
  const propertyId = update.property_id;
  if (expectedPropertyId && !propertyId) { res.status(400).json({ error: "Destination property is required" }); return; }
  let originalPropertyId: string | undefined;
  if (propertyId) {
    const { data: appliance, error: applianceError } = await supabaseAdmin.from("appliances")
      .select("property_id").eq("id", params.data.id).eq("tenant_id", req.tenantId!).maybeSingle();
    if (applianceError) { res.status(500).json({ error: applianceError.message }); return; }
    if (!appliance) { res.status(404).json({ error: "Appliance not found" }); return; }
    originalPropertyId = appliance.property_id;
    if (expectedPropertyId && originalPropertyId !== expectedPropertyId) {
      res.status(409).json({ error: "Appliance was moved elsewhere. Refresh and try again." }); return;
    }

    const { data: properties, error: propertiesError } = await supabaseAdmin.from("properties")
      .select("id, customer_id, is_active").in("id", [originalPropertyId, propertyId]).eq("tenant_id", req.tenantId!);
    if (propertiesError) { res.status(500).json({ error: propertiesError.message }); return; }
    const source = properties?.find((property) => property.id === originalPropertyId);
    const destination = properties?.find((property) => property.id === propertyId);
    if (!source || !destination || !destination.is_active || source.customer_id !== destination.customer_id) {
      res.status(400).json({ error: "The destination must be an active property belonging to the same customer." }); return;
    }
  }

  const payload = normalizeAppliancePayload(update);
  let q = supabaseAdmin.from("appliances").update(payload).eq("id", params.data.id);
  if (req.tenantId) q = q.eq("tenant_id", req.tenantId);
  if (originalPropertyId) q = q.eq("property_id", originalPropertyId);
  const { data, error } = await q.select().maybeSingle();
  if (error) { res.status(500).json({ error: error.message }); return; }
  if (!data) { res.status(originalPropertyId ? 409 : 404).json({ error: originalPropertyId ? "Appliance was moved elsewhere. Refresh and try again." : "Appliance not found" }); return; }
  res.json(UpdateApplianceResponse.parse(data));
});

router.delete("/appliances/:id", requireAuth, requireTenant, requireRole("admin"), async (req: AuthenticatedRequest, res): Promise<void> => {
  const params = DeleteApplianceParams.safeParse(req.params);
  if (!params.success) { res.status(400).json({ error: params.error.message }); return; }

  let q = supabaseAdmin.from("appliances").update({ is_active: false }).eq("id", params.data.id);
  if (req.tenantId) q = q.eq("tenant_id", req.tenantId);
  const { data, error } = await q.select("id").maybeSingle();
  if (error) { res.status(500).json({ error: error.message }); return; }
  if (!data) { res.status(404).json({ error: "Appliance not found" }); return; }
  res.sendStatus(204);
});

export default router;
