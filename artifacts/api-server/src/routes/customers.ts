import { randomUUID } from "node:crypto";
import { Router, type IRouter, type Response } from "express";
import { supabaseAdmin } from "../lib/supabase";
import { requireAuth, requireRole, requireTenant, type AuthenticatedRequest } from "../middlewares/auth";
import {
  ListCustomersQueryParams,
  ListCustomersResponse,
  CreateCustomerBody,
  GetCustomerParams,
  GetCustomerResponse,
  UpdateCustomerParams,
  UpdateCustomerBody,
  UpdateCustomerResponse,
  DeleteCustomerParams,
} from "@workspace/api-zod";
import { z } from "zod";
import { createPortalImpersonationSession, generateInviteToken, portalUserCache } from "./portal";
import { isCcAdminRequested, sendPortalInviteEmail, sendSimpleNotification, type EmailCompanyDetails } from "../lib/email";
import { parseEmailAttachments } from "../lib/email-attachments";
import { COMPANY_ACCOUNT_EMAIL_ERROR, isCompanyAccountEmail } from "../lib/customer-email-policy";
import { buildPortalAccessGuide } from "../lib/portal-access-guide";
import { findMatchingCustomer } from "../lib/customer-duplicates";
import { getDuplicatePropertyGroups } from "../lib/property-duplicates";
import { addressesHaveSameLocation } from "../lib/property-duplicates";

const router: IRouter = Router();

async function insertTenantAuditLog(opts: {
  tenantId?: string;
  actorId?: string;
  actorEmail?: string;
  actorRole?: string;
  eventType: string;
  entityType?: string | null;
  entityId?: string | null;
  detail?: Record<string, unknown>;
}) {
  if (!opts.tenantId) return;
  await supabaseAdmin.from("tenant_audit_log").insert({
    tenant_id: opts.tenantId,
    actor_id: opts.actorId || null,
    actor_email: opts.actorEmail || null,
    actor_role: opts.actorRole || null,
    event_type: opts.eventType,
    entity_type: opts.entityType || null,
    entity_id: opts.entityId || null,
    detail: opts.detail || {},
  });
}

router.get("/customers", requireAuth, requireTenant, async (req: AuthenticatedRequest, res): Promise<void> => {
  const query = ListCustomersQueryParams.safeParse(req.query);
  let q = supabaseAdmin.from("customers").select("*").order("last_name");

  if (req.tenantId) q = q.eq("tenant_id", req.tenantId);

  if (query.success) {
    if (query.data.is_active !== undefined) {
      q = q.eq("is_active", query.data.is_active);
    } else {
      q = q.eq("is_active", true);
    }
    if (query.data.search) {
      const s = `%${query.data.search}%`;
      q = q.or(`business_name.ilike.${s},first_name.ilike.${s},last_name.ilike.${s},email.ilike.${s},phone.ilike.${s},mobile.ilike.${s},address_line1.ilike.${s},address_line2.ilike.${s},city.ilike.${s},county.ilike.${s},postcode.ilike.${s}`);
    }
  } else {
    q = q.eq("is_active", true);
  }

  const { data, error } = await q;
  if (error) { res.status(500).json({ error: error.message }); return; }
  res.json(ListCustomersResponse.parse(data || []));
});

router.get("/admin/customer-email-conflicts", requireAuth, requireTenant, requireRole("admin"), async (req: AuthenticatedRequest, res): Promise<void> => {
  const [{ data: tenant }, { data: settings }] = await Promise.all([
    supabaseAdmin.from("tenants").select("contact_email").eq("id", req.tenantId!).maybeSingle(),
    supabaseAdmin.from("company_settings").select("email").eq("tenant_id", req.tenantId!).eq("singleton_id", "default").maybeSingle(),
  ]);
  const companyEmails = [...new Set([tenant?.contact_email, settings?.email]
    .map((value) => String(value || "").trim().toLowerCase())
    .filter(Boolean))];
  if (companyEmails.length === 0) { res.json([]); return; }

  const { data: customers, error } = await supabaseAdmin
    .from("customers")
    .select("id, first_name, last_name, email, is_active")
    .eq("tenant_id", req.tenantId!)
    .or(companyEmails.map((email) => `email.ilike.${email}`).join(","));
  if (error) { res.status(500).json({ error: error.message }); return; }
  res.json((customers || []).map((customer) => ({
    ...customer,
    conflict_email: companyEmails.find((email) => email === String(customer.email || "").trim().toLowerCase()) || null,
  })));
});

router.post("/customers", requireAuth, requireTenant, requireRole("admin", "office_staff"), async (req: AuthenticatedRequest, res): Promise<void> => {
  const parsed = CreateCustomerBody.safeParse(req.body);
  if (!parsed.success) { res.status(400).json({ error: parsed.error.message }); return; }
  if (await isCompanyAccountEmail(req.tenantId!, parsed.data.email)) {
    res.status(409).json({ error: COMPANY_ACCOUNT_EMAIL_ERROR });
    return;
  }

  const duplicate = await findMatchingCustomer(supabaseAdmin, req.tenantId!, parsed.data);
  if (duplicate) {
    const { data: existing, error: existingError } = await supabaseAdmin
      .from("customers")
      .select("*")
      .eq("id", duplicate.id)
      .eq("tenant_id", req.tenantId!)
      .single();
    if (existingError || !existing) {
      res.status(500).json({ error: existingError?.message || "Existing customer could not be loaded" });
      return;
    }
    res.status(200).json(existing);
    return;
  }

  const { data, error } = await supabaseAdmin.from("customers").insert({ ...parsed.data, tenant_id: req.tenantId }).select().single();
  if (error) { res.status(500).json({ error: error.message }); return; }

  await insertTenantAuditLog({
    tenantId: req.tenantId,
    actorId: req.userId,
    actorEmail: req.userEmail,
    actorRole: req.userRole,
    eventType: "customer_created",
    entityType: "customer",
    entityId: String((data as { id?: string })?.id || ""),
    detail: {
      first_name: (data as Record<string, unknown>).first_name,
      last_name: (data as Record<string, unknown>).last_name,
    },
  });

  res.status(201).json(data);
});

router.get("/customers/:id", requireAuth, requireTenant, async (req: AuthenticatedRequest, res): Promise<void> => {
  const params = GetCustomerParams.safeParse(req.params);
  if (!params.success) { res.status(400).json({ error: params.error.message }); return; }

  let q = supabaseAdmin.from("customers").select("*").eq("id", params.data.id);
  if (req.tenantId) q = q.eq("tenant_id", req.tenantId);
  const { data: customer, error } = await q.single();
  if (error || !customer) { res.status(404).json({ error: "Customer not found" }); return; }

  const { data: properties } = await supabaseAdmin
    .from("properties").select("*").eq("customer_id", params.data.id).eq("is_active", true).order("address_line1");

  res.json(GetCustomerResponse.parse({ ...customer, properties: properties || [] }));
});

router.patch("/customers/:id", requireAuth, requireTenant, requireRole("admin", "office_staff"), async (req: AuthenticatedRequest, res): Promise<void> => {
  const params = UpdateCustomerParams.safeParse(req.params);
  if (!params.success) { res.status(400).json({ error: params.error.message }); return; }
  const body = UpdateCustomerBody.extend({
    latitude: z.number().nullable().optional(),
    longitude: z.number().nullable().optional(),
  }).safeParse(req.body);
  if (!body.success) { res.status(400).json({ error: body.error.message }); return; }

  let q = supabaseAdmin.from("customers").update(body.data).eq("id", params.data.id);
  if (req.tenantId) q = q.eq("tenant_id", req.tenantId);
  const { data, error } = await q.select().single();
  if (error || !data) { res.status(404).json({ error: "Customer not found" }); return; }

  if (data.latitude != null && data.longitude != null) {
    const { data: properties, error: propertyLookupError } = await supabaseAdmin
      .from("properties")
      .select("id, address_line1, postcode")
      .eq("customer_id", data.id)
      .eq("tenant_id", req.tenantId!)
      .eq("is_active", true);
    if (propertyLookupError) { res.status(500).json({ error: propertyLookupError.message }); return; }
    const matchingIds = (properties || [])
      .filter((property) => addressesHaveSameLocation(property, data))
      .map((property) => property.id);
    if (matchingIds.length > 0) {
      const { error: propertyUpdateError } = await supabaseAdmin
        .from("properties")
        .update({ latitude: data.latitude, longitude: data.longitude })
        .in("id", matchingIds)
        .eq("tenant_id", req.tenantId!);
      if (propertyUpdateError) { res.status(500).json({ error: propertyUpdateError.message }); return; }
    }
  }

  await insertTenantAuditLog({
    tenantId: req.tenantId,
    actorId: req.userId,
    actorEmail: req.userEmail,
    actorRole: req.userRole,
    eventType: "customer_updated",
    entityType: "customer",
    entityId: params.data.id,
    detail: {
      updated_fields: Object.keys(body.data),
    },
  });

  res.json(UpdateCustomerResponse.parse(data));
});

router.delete("/customers/:id", requireAuth, requireTenant, requireRole("admin"), async (req: AuthenticatedRequest, res): Promise<void> => {
  const params = DeleteCustomerParams.safeParse(req.params);
  if (!params.success) { res.status(400).json({ error: params.error.message }); return; }

  const customerId = params.data.id;
  const tenantId = req.tenantId!;
  const { data: customer, error: customerError } = await supabaseAdmin
    .from("customers")
    .select("id, tenant_id")
    .eq("id", customerId)
    .eq("tenant_id", tenantId)
    .maybeSingle();
  if (customerError) { res.status(500).json({ error: customerError.message }); return; }
  if (!customer) { res.status(404).json({ error: "Customer not found" }); return; }

  const { data: properties, error: propertiesError } = await supabaseAdmin
    .from("properties")
    .select("id")
    .eq("customer_id", customerId)
    .eq("tenant_id", tenantId);
  if (propertiesError) { res.status(500).json({ error: propertiesError.message }); return; }

  const { data: invoices, error: invoicesError } = await supabaseAdmin
    .from("invoices")
    .select("id")
    .eq("customer_id", customerId)
    .eq("tenant_id", tenantId);
  if (invoicesError) { res.status(500).json({ error: invoicesError.message }); return; }

  const { data: jobs, error: jobsError } = await supabaseAdmin
    .from("jobs")
    .select("id")
    .eq("customer_id", customerId)
    .eq("tenant_id", tenantId);
  if (jobsError) { res.status(500).json({ error: jobsError.message }); return; }

  const propertyIds = (properties || []).map((row) => row.id as string);
  const invoiceIds = (invoices || []).map((row) => row.id as string);
  const jobIds = (jobs || []).map((row) => row.id as string);

  const deleteByIds = async (table: string, column: string, ids: string[]) => {
    if (ids.length === 0) return;
    const { error } = await supabaseAdmin.from(table).delete().in(column, ids).eq("tenant_id", tenantId);
    if (error) throw new Error(`Failed to delete ${table}: ${error.message}`);
  };
  const deleteByCustomer = async (table: string, column = "customer_id") => {
    const { error } = await supabaseAdmin.from(table).delete().eq(column, customerId).eq("tenant_id", tenantId);
    if (error) throw new Error(`Failed to delete ${table}: ${error.message}`);
  };

  try {
    // Remove restrictive customer-linked records before deleting invoices/jobs.
    await deleteByCustomer("customer_portal_users");
    await deleteByCustomer("customer_portal_access_requests");
    await deleteByCustomer("maintenance_plan_subscriptions");
    await deleteByCustomer("service_reminders");
    await deleteByCustomer("sms_messages");
    await deleteByCustomer("missed_call_logs");
    await deleteByCustomer("campaign_recipients");
    await deleteByCustomer("job_confirmation_responses");
    await deleteByCustomer("dhw_cylinder_commissioning_records");
    await deleteByCustomer("follow_ups");
    const { error: invoiceReferenceError } = await supabaseAdmin
      .from("invoices")
      .update({ converted_to_invoice_id: null })
      .eq("customer_id", customerId)
      .eq("tenant_id", tenantId);
    if (invoiceReferenceError) throw new Error(`Failed to clear invoice references: ${invoiceReferenceError.message}`);
    await deleteByCustomer("invoices");
    await deleteByCustomer("enquiries", "linked_customer_id");

    // These records are linked through jobs/properties rather than customer_id.
    await deleteByIds("review_requests", "job_id", jobIds);
    await deleteByIds("review_requests", "invoice_id", invoiceIds);
    await deleteByIds("automation_logs", "entity_id", [...jobIds, ...propertyIds, ...invoiceIds]);
    await deleteByIds("jobs", "id", jobIds);
    await deleteByIds("properties", "id", propertyIds);

    const { error: customerDeleteError } = await supabaseAdmin
      .from("customers")
      .delete()
      .eq("id", customerId)
      .eq("tenant_id", tenantId);
    if (customerDeleteError) throw new Error(`Failed to delete customer: ${customerDeleteError.message}`);
  } catch (error) {
    res.status(500).json({ error: (error as Error).message });
    return;
  }

  await insertTenantAuditLog({
    tenantId,
    actorId: req.userId,
    actorEmail: req.userEmail,
    actorRole: req.userRole,
    eventType: "customer_deleted",
    entityType: "customer",
    entityId: customerId,
  });

  res.sendStatus(204);
});

// Tables with a customer_id (or linked_customer_id) column that must be repointed to the
// surviving customer when merging two duplicate customer records.
const MERGE_TABLES: { table: string; column: string }[] = [
  { table: "properties", column: "customer_id" },
  { table: "jobs", column: "customer_id" },
  { table: "invoices", column: "customer_id" },
  { table: "follow_ups", column: "customer_id" },
  { table: "job_confirmation_responses", column: "customer_id" },
  { table: "dhw_cylinder_commissioning_records", column: "customer_id" },
  { table: "customer_portal_access_requests", column: "customer_id" },
  { table: "maintenance_plan_subscriptions", column: "customer_id" },
  { table: "service_reminders", column: "customer_id" },
  { table: "sms_messages", column: "customer_id" },
  { table: "missed_call_logs", column: "customer_id" },
  { table: "campaign_recipients", column: "customer_id" },
  { table: "enquiries", column: "linked_customer_id" },
];

const PROPERTY_MERGE_TABLES = [
  "appliances",
  "jobs",
  "invoices",
  "follow_ups",
  "maintenance_plan_subscriptions",
  "service_reminders",
] as const;

const PROPERTY_FILLABLE_FIELDS = [
  "address_line2",
  "city",
  "county",
  "property_type",
  "occupancy_type",
  "access_notes",
  "parking_notes",
  "boiler_location",
  "flue_location",
  "tank_location",
  "notes",
  "latitude",
  "longitude",
] as const;

router.post("/customers/:id/merge", requireAuth, requireTenant, requireRole("admin"), async (req: AuthenticatedRequest, res): Promise<void> => {
  const params = GetCustomerParams.safeParse(req.params);
  if (!params.success) { res.status(400).json({ error: params.error.message }); return; }
  const duplicateParams = GetCustomerParams.safeParse({ id: req.body?.duplicate_customer_id });
  if (!duplicateParams.success) { res.status(400).json({ error: "A valid duplicate customer ID is required" }); return; }
  const primaryId = params.data.id.toLowerCase();
  const duplicateId = duplicateParams.data.id.toLowerCase();
  if (duplicateId === primaryId) { res.status(400).json({ error: "Cannot merge a customer into itself" }); return; }

  const tenantId = req.tenantId!;
  const mergeId = randomUUID();
  const { error: lockError } = await supabaseAdmin.from("customer_merge_locks").insert(
    [primaryId, duplicateId].sort().map(customerId => ({
      tenant_id: tenantId,
      customer_id: customerId,
      merge_id: mergeId,
    })),
  );
  if (lockError?.code === "23505") {
    res.status(409).json({ error: "A merge is already in progress for one of these customers. Refresh and try again." });
    return;
  }
  if (lockError) {
    console.error("[customers/merge] Could not acquire merge locks:", lockError.message);
    res.status(503).json({ error: "Customer merging is temporarily unavailable." });
    return;
  }

  try {
    await mergeCustomerRecords(req, res, tenantId, primaryId, duplicateId);
  } finally {
    const { error } = await supabaseAdmin.from("customer_merge_locks")
      .delete()
      .eq("tenant_id", tenantId)
      .eq("merge_id", mergeId);
    if (error) console.error(`[customers/merge] Could not release merge ${mergeId}:`, error.message);
  }
});

async function mergeCustomerRecords(req: AuthenticatedRequest, res: Response, tenantId: string, primaryId: string, duplicateId: string): Promise<void> {
  const [{ data: primary, error: primaryError }, { data: duplicate, error: duplicateError }] = await Promise.all([
    supabaseAdmin.from("customers").select("*").eq("id", primaryId).eq("tenant_id", tenantId).maybeSingle(),
    supabaseAdmin.from("customers").select("*").eq("id", duplicateId).eq("tenant_id", tenantId).maybeSingle(),
  ]);
  if (primaryError || duplicateError) {
    console.error("[customers/merge] Could not load customer records:", primaryError?.message || duplicateError?.message);
    res.status(500).json({ error: "Could not load the customer records for this merge." }); return;
  }
  if (!primary) { res.status(404).json({ error: "Customer not found" }); return; }
  if (!duplicate) { res.status(404).json({ error: "Duplicate customer not found" }); return; }
  if (primary.is_active !== true || duplicate.is_active !== true) {
    res.status(409).json({ error: "Both customers must be active to merge. Refresh and open the active customer record." }); return;
  }

  const [
    { data: primaryProperties, error: primaryPropertiesError },
    { data: duplicateProperties, error: duplicatePropertiesError },
  ] = await Promise.all([
    supabaseAdmin.from("properties").select("*").eq("customer_id", primary.id).eq("tenant_id", tenantId).eq("is_active", true),
    supabaseAdmin.from("properties").select("*").eq("customer_id", duplicate.id).eq("tenant_id", tenantId).eq("is_active", true),
  ]);
  if (primaryPropertiesError || duplicatePropertiesError) {
    console.error(
      "[customers/merge] Could not load customer properties:",
      primaryPropertiesError?.message || duplicatePropertiesError?.message,
    );
    res.status(500).json({ error: "Could not load the customer properties for this merge." });
    return;
  }
  const primaryPropertyIds = new Set<string>(
    (primaryProperties || []).map((property) => String(property.id)),
  );

  // Fill any contact fields that are blank on the surviving customer using the duplicate's
  // values — never overwrites anything the primary already has set.
  const FILLABLE_FIELDS = ["title", "business_name", "email", "phone", "mobile", "address_line1", "address_line2", "city", "county", "postcode"] as const;
  const fillPatch: Record<string, unknown> = {};
  const filledFields: string[] = [];
  for (const field of FILLABLE_FIELDS) {
    const primaryValue = (primary as Record<string, unknown>)[field];
    const duplicateValue = (duplicate as Record<string, unknown>)[field];
    if ((primaryValue === null || primaryValue === undefined || primaryValue === "") && duplicateValue) {
      fillPatch[field] = duplicateValue;
      filledFields.push(field);
    }
  }
  if (filledFields.length > 0) {
    await supabaseAdmin.from("customers").update(fillPatch).eq("id", primary.id).eq("tenant_id", tenantId);
  }

  const movedCounts: Record<string, number> = {};

  let propertiesMoved = true;
  for (const { table, column } of MERGE_TABLES) {
    try {
      const { data, error: moveErr } = await supabaseAdmin
        .from(table)
        .update({ [column]: primary.id })
        .eq(column, duplicate.id)
        .eq("tenant_id", tenantId)
        .select("id");
      if (moveErr) {
        console.error(`[customers/merge] Failed to move ${table}:`, moveErr.message);
        if (table === "properties") propertiesMoved = false;
        continue;
      }
      movedCounts[table] = (data || []).length;
    } catch (e) {
      // Table may not exist in this environment yet — skip rather than aborting the whole merge.
      console.error(`[customers/merge] Skipped ${table}:`, (e as Error).message);
      if (table === "properties") propertiesMoved = false;
    }
  }

  if (propertiesMoved) {
    const properties = [...(primaryProperties || []), ...(duplicateProperties || [])]
      .map((property) => property as {
        id: string;
        address_line1: string | null;
        postcode: string | null;
        created_at?: string | null;
        [key: string]: unknown;
      });
    const duplicatePropertyGroups = getDuplicatePropertyGroups(properties, primaryPropertyIds);

    for (const [survivor, ...duplicates] of duplicatePropertyGroups) {
      const survivorPatch: Record<string, unknown> = {};
      const survivorRecord = survivor as Record<string, unknown>;
      for (const duplicateProperty of duplicates) {
        for (const field of PROPERTY_FILLABLE_FIELDS) {
          if ((survivorRecord[field] === null || survivorRecord[field] === undefined || survivorRecord[field] === "") &&
              (duplicateProperty as Record<string, unknown>)[field]) {
            const value = (duplicateProperty as Record<string, unknown>)[field];
            survivorRecord[field] = value;
            survivorPatch[field] = value;
          }
        }
      }
      if (Object.keys(survivorPatch).length > 0) {
        const { error } = await supabaseAdmin.from("properties")
          .update(survivorPatch)
          .eq("id", survivor.id)
          .eq("tenant_id", tenantId);
        if (error) {
          console.error(`[customers/merge] Failed to fill property ${survivor.id}:`, error.message);
          continue;
        }
      }

      for (const duplicateProperty of duplicates) {
        let moveFailed = false;
        for (const table of PROPERTY_MERGE_TABLES) {
          try {
            const { data, error } = await supabaseAdmin.from(table)
              .update({ property_id: survivor.id })
              .eq("property_id", duplicateProperty.id)
              .eq("tenant_id", tenantId)
              .select("id");
            if (error) {
              moveFailed = true;
              console.error(`[customers/merge] Failed to move ${table} from property ${duplicateProperty.id}:`, error.message);
              continue;
            }
            movedCounts[`${table}:property`] = (movedCounts[`${table}:property`] || 0) + (data || []).length;
          } catch (e) {
            moveFailed = true;
            console.error(`[customers/merge] Skipped ${table} for property ${duplicateProperty.id}:`, (e as Error).message);
          }
        }

        for (const [entityType, table] of [["property", "file_attachments"], ["property", "automation_logs"]] as const) {
          try {
            const { data, error } = await supabaseAdmin.from(table)
              .update({ entity_id: survivor.id })
              .eq("entity_type", entityType)
              .eq("entity_id", duplicateProperty.id)
              .eq("tenant_id", tenantId)
              .select("id");
            if (error) {
              moveFailed = true;
              console.error(`[customers/merge] Failed to move ${table} from property ${duplicateProperty.id}:`, error.message);
              continue;
            }
            movedCounts[`${table}:property`] = (movedCounts[`${table}:property`] || 0) + (data || []).length;
          } catch (e) {
            moveFailed = true;
            console.error(`[customers/merge] Skipped ${table} for property ${duplicateProperty.id}:`, (e as Error).message);
          }
        }

        if (moveFailed) continue;
        const mergeNote = `[Merged into property ${survivor.id} during customer merge]`;
        const { error } = await supabaseAdmin.from("properties")
          .update({ is_active: false, notes: [duplicateProperty.notes, mergeNote].filter(Boolean).join("\n\n") })
          .eq("id", duplicateProperty.id)
          .eq("tenant_id", tenantId);
        if (error) {
          console.error(`[customers/merge] Failed to archive property ${duplicateProperty.id}:`, error.message);
        } else {
          movedCounts.merged_properties = (movedCounts.merged_properties || 0) + 1;
        }
      }
    }
  }

  // Portal accounts: avoid ending up with two *active* logins for the same merged customer.
  try {
    const { data: primaryPortalUsers } = await supabaseAdmin
      .from("customer_portal_users")
      .select("id")
      .eq("customer_id", primary.id)
      .eq("is_active", true)
      .limit(1);
    const { data: movedPortalUsers } = await supabaseAdmin
      .from("customer_portal_users")
      .update({ customer_id: primary.id })
      .eq("customer_id", duplicate.id)
      .eq("tenant_id", tenantId)
      .select("id");
    movedCounts.customer_portal_users = (movedPortalUsers || []).length;
    if ((primaryPortalUsers || []).length > 0 && (movedPortalUsers || []).length > 0) {
      await supabaseAdmin
        .from("customer_portal_users")
        .update({ is_active: false })
        .in("id", (movedPortalUsers || []).map((r) => (r as { id: string }).id));
    }
  } catch (e) {
    console.error("[customers/merge] Skipped customer_portal_users:", (e as Error).message);
  }

  // File attachments use a generic entity_type/entity_id pattern rather than a customer_id column.
  try {
    const { data: movedFiles } = await supabaseAdmin
      .from("file_attachments")
      .update({ entity_id: primary.id })
      .eq("entity_type", "customer")
      .eq("entity_id", duplicate.id)
      .eq("tenant_id", tenantId)
      .select("id");
    movedCounts.file_attachments = (movedFiles || []).length;
  } catch (e) {
    console.error("[customers/merge] Skipped file_attachments:", (e as Error).message);
  }

  // Verify nothing still references the duplicate before treating the merge as complete —
  // a failed/skipped table above must not be silently reported as a success.
  const unmigrated: Record<string, number> = {};
  for (const { table, column } of MERGE_TABLES) {
    try {
      const { count } = await supabaseAdmin
        .from(table)
        .select("id", { count: "exact", head: true })
        .eq(column, duplicate.id)
        .eq("tenant_id", tenantId);
      if (count && count > 0) unmigrated[table] = count;
    } catch {
      // Table doesn't exist in this environment — nothing to verify.
    }
  }
  try {
    const { count: portalCount } = await supabaseAdmin
      .from("customer_portal_users")
      .select("id", { count: "exact", head: true })
      .eq("customer_id", duplicate.id)
      .eq("tenant_id", tenantId);
    if (portalCount && portalCount > 0) unmigrated.customer_portal_users = portalCount;
  } catch { /* ignore */ }
  try {
    const { count: fileCount } = await supabaseAdmin
      .from("file_attachments")
      .select("id", { count: "exact", head: true })
      .eq("entity_type", "customer")
      .eq("entity_id", duplicate.id)
      .eq("tenant_id", tenantId);
    if (fileCount && fileCount > 0) unmigrated.file_attachments = fileCount;
  } catch { /* ignore */ }

  if (propertiesMoved) {
    const duplicateGroups = getDuplicatePropertyGroups(
      [...(primaryProperties || []), ...(duplicateProperties || [])] as Array<{
        id: string;
        address_line1: string | null;
        postcode: string | null;
      }>,
      primaryPropertyIds,
    );
    for (const [, ...duplicates] of duplicateGroups) {
      for (const duplicateProperty of duplicates) {
        for (const table of PROPERTY_MERGE_TABLES) {
          try {
            const { count } = await supabaseAdmin.from(table)
              .select("id", { count: "exact", head: true })
              .eq("property_id", duplicateProperty.id)
              .eq("tenant_id", tenantId);
            if (count && count > 0) unmigrated[`${table}:property:${duplicateProperty.id}`] = count;
          } catch { /* table may not exist */ }
        }
        for (const table of ["file_attachments", "automation_logs"]) {
          try {
            const { count } = await supabaseAdmin.from(table)
              .select("id", { count: "exact", head: true })
              .eq("entity_type", "property")
              .eq("entity_id", duplicateProperty.id)
              .eq("tenant_id", tenantId);
            if (count && count > 0) unmigrated[`${table}:property:${duplicateProperty.id}`] = count;
          } catch { /* table may not exist */ }
        }
        const { data: propertyState, error } = await supabaseAdmin.from("properties")
          .select("is_active")
          .eq("id", duplicateProperty.id)
          .eq("tenant_id", tenantId)
          .maybeSingle();
        if (!error && propertyState?.is_active === true) {
          unmigrated[`properties:${duplicateProperty.id}`] = 1;
        }
      }
    }
  }

  if (Object.keys(unmigrated).length > 0) {
    // Leave the duplicate active so it stays visible and the merge can be retried.
    await insertTenantAuditLog({
      tenantId,
      actorId: req.userId,
      actorEmail: req.userEmail,
      actorRole: req.userRole,
      eventType: "customer_merge_incomplete",
      entityType: "customer",
      entityId: primary.id,
      detail: {
        merged_customer_id: duplicate.id,
        moved_counts: movedCounts,
        unmigrated,
      },
    });
    res.status(207).json({
      success: false,
      primary_customer_id: primary.id,
      moved_counts: movedCounts,
      filled_fields: filledFields,
      unmigrated,
      error: "Some records could not be moved. The duplicate customer was left active so you can retry the merge.",
    });
    return;
  }

  // Deactivate the duplicate record — kept (not hard-deleted) so historical references/audit stay valid.
  const mergeNote = `[Merged into ${primary.business_name || `${primary.first_name} ${primary.last_name}`} on ${new Date().toISOString().slice(0, 10)}]`;
  const { data: archived, error: archiveError } = await supabaseAdmin
    .from("customers")
    .update({
      is_active: false,
      notes: [duplicate.notes, mergeNote].filter(Boolean).join("\n\n"),
    })
    .eq("id", duplicate.id)
    .eq("tenant_id", tenantId)
    .eq("is_active", true)
    .select("id")
    .maybeSingle();
  if (archiveError || !archived) {
    console.error("[customers/merge] Could not archive duplicate:", archiveError?.message || "Customer no longer active");
    res.status(500).json({ error: "The duplicate could not be archived. Review the customer records before retrying." });
    return;
  }

  await insertTenantAuditLog({
    tenantId,
    actorId: req.userId,
    actorEmail: req.userEmail,
    actorRole: req.userRole,
    eventType: "customer_merged",
    entityType: "customer",
    entityId: primary.id,
    detail: {
      merged_customer_id: duplicate.id,
      merged_customer_name: duplicate.business_name || `${duplicate.first_name} ${duplicate.last_name}`,
      moved_counts: movedCounts,
      filled_fields: filledFields,
    },
  });

  res.json({ success: true, primary_customer_id: primary.id, moved_counts: movedCounts, filled_fields: filledFields });
}

router.post("/customers/:id/send-email", requireAuth, requireTenant, requireRole("admin", "office_staff"), async (req: AuthenticatedRequest, res): Promise<void> => {
  const params = GetCustomerParams.safeParse(req.params);
  if (!params.success) { res.status(400).json({ error: params.error.message }); return; }

  const subject = String(req.body?.subject || "").trim();
  const body = String(req.body?.body || "").trim();
  const recipientOverride = typeof req.body?.recipient_email === "string" ? req.body.recipient_email.trim() : "";
  if (!subject) { res.status(400).json({ error: "Subject is required" }); return; }
  if (!body) { res.status(400).json({ error: "Message body is required" }); return; }
  if (recipientOverride && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(recipientOverride)) { res.status(400).json({ error: "Enter a valid recipient email address" }); return; }
  const parsedAttachments = parseEmailAttachments(req.body?.attachments);
  if ("error" in parsedAttachments) { res.status(400).json({ error: parsedAttachments.error }); return; }

  let q = supabaseAdmin.from("customers").select("id, email, first_name, last_name").eq("id", params.data.id);
  if (req.tenantId) q = q.eq("tenant_id", req.tenantId);
  const { data: customer, error } = await q.maybeSingle();
  if (error || !customer) { res.status(404).json({ error: "Customer not found" }); return; }
  if (!customer.email && !recipientOverride) { res.status(400).json({ error: "This customer has no email address on file" }); return; }

  const { data: settings } = await supabaseAdmin
    .from("company_settings")
    .select("*")
    .eq("tenant_id", req.tenantId!)
    .eq("singleton_id", "default")
    .maybeSingle();

  const companyDetails: EmailCompanyDetails | undefined = settings ? {
    name: settings.name,
    trading_name: settings.trading_name,
    logo_url: settings.logo_url,
    email: settings.email,
    notification_emails: settings.notification_emails as string[] | null,
    phone: settings.phone,
    website: settings.website,
    address_line1: settings.address_line1,
    address_line2: settings.address_line2,
    city: settings.city,
    county: settings.county,
    postcode: settings.postcode,
    vat_number: settings.vat_number,
  } : undefined;

  try {
    await sendSimpleNotification(recipientOverride || customer.email, subject, body, {
      companyDetails,
      tenantId: req.tenantId!,
      emailType: "customer_message",
      extraCc: isCcAdminRequested(req.body?.cc_admin) && req.userEmail ? [req.userEmail] : undefined,
      attachments: parsedAttachments.attachments,
    });
  } catch (e) {
    res.status(500).json({ error: (e as Error).message }); return;
  }

  await insertTenantAuditLog({
    tenantId: req.tenantId,
    actorId: req.userId,
    actorEmail: req.userEmail,
    actorRole: req.userRole,
    eventType: "customer_email_sent",
    entityType: "customer",
    entityId: params.data.id,
    detail: { subject, ...(parsedAttachments.attachments.length ? { attachments: parsedAttachments.attachments.map(({ filename }) => filename) } : {}) },
  });

  res.json({ success: true, sent_to: recipientOverride || customer.email });
});

const ImportCustomerRow = z.object({
  title: z.string().optional(),
  business_name: z.string().optional(),
  first_name: z.string().min(1),
  last_name: z.string().min(1),
  email: z.string().optional(),
  phone: z.string().optional(),
  mobile: z.string().optional(),
  address_line1: z.string().optional(),
  address_line2: z.string().optional(),
  city: z.string().optional(),
  county: z.string().optional(),
  postcode: z.string().optional(),
  notes: z.string().optional(),
});

const ImportCustomersBody = z.object({
  customers: z.array(z.record(z.string(), z.string().optional())),
  skipDuplicates: z.boolean().default(true),
});

router.post("/customers/import", requireAuth, requireTenant, requireRole("admin", "office_staff"), async (req: AuthenticatedRequest, res): Promise<void> => {
  const parsed = ImportCustomersBody.safeParse(req.body);
  if (!parsed.success) { res.status(400).json({ error: parsed.error.message }); return; }

  const { customers: rows, skipDuplicates } = parsed.data;
  const tenantId = req.tenantId!;

  const { data: existing } = await supabaseAdmin
    .from("customers")
    .select("email, phone, last_name")
    .eq("tenant_id", tenantId)
    .eq("is_active", true);

  const emailSet = new Set<string>();
  const phoneLastNameSet = new Set<string>();
  for (const c of existing || []) {
    if (c.email) emailSet.add(c.email.toLowerCase().trim());
    if (c.phone && c.last_name) phoneLastNameSet.add(`${c.phone.trim()}|${c.last_name.toLowerCase().trim()}`);
  }

  let created = 0;
  let skipped = 0;
  const failed: { row: number; reason: string }[] = [];
  const toInsert: { data: Record<string, unknown>; csvRow: number }[] = [];

  for (let i = 0; i < rows.length; i++) {
    const raw = rows[i];
    const cleaned: Record<string, string | undefined> = {};
    for (const [k, v] of Object.entries(raw)) {
      cleaned[k] = v?.trim() || undefined;
    }

    const v = ImportCustomerRow.safeParse(cleaned);
    if (!v.success) {
      failed.push({ row: i + 1, reason: "Missing required fields (first_name, last_name)" });
      continue;
    }

    const row = v.data;
        if (await isCompanyAccountEmail(tenantId, row.email)) {
          failed.push({ row: i + 1, reason: COMPANY_ACCOUNT_EMAIL_ERROR });
          continue;
        }
    let isDuplicate = false;
    if (row.email && emailSet.has(row.email.toLowerCase().trim())) {
      isDuplicate = true;
    }
    if (!isDuplicate && row.phone && row.last_name) {
      const key = `${row.phone.trim()}|${row.last_name.toLowerCase().trim()}`;
      if (phoneLastNameSet.has(key)) isDuplicate = true;
    }

    if (isDuplicate && skipDuplicates) {
      skipped++;
      continue;
    }

    toInsert.push({ data: { ...row, tenant_id: tenantId }, csvRow: i + 1 });
    if (row.email) emailSet.add(row.email.toLowerCase().trim());
    if (row.phone && row.last_name) phoneLastNameSet.add(`${row.phone.trim()}|${row.last_name.toLowerCase().trim()}`);
  }

  if (toInsert.length > 0) {
    const batchSize = 500;
    for (let i = 0; i < toInsert.length; i += batchSize) {
      const batch = toInsert.slice(i, i + batchSize);
      const { error } = await supabaseAdmin.from("customers").insert(batch.map(b => b.data));
      if (error) {
        for (const item of batch) {
          failed.push({ row: item.csvRow, reason: error.message });
        }
      } else {
        created += batch.length;
      }
    }
  }

  res.json({ created, skipped, failed, total: rows.length });
});

router.post("/customers/check-duplicates", requireAuth, requireTenant, requireRole("admin", "office_staff"), async (req: AuthenticatedRequest, res): Promise<void> => {
  const body = z.object({ customers: z.array(z.record(z.string(), z.string().optional())) }).safeParse(req.body);
  if (!body.success) { res.status(400).json({ error: body.error.message }); return; }

  const tenantId = req.tenantId!;
  const { data: existing } = await supabaseAdmin
    .from("customers")
    .select("email, phone, last_name")
    .eq("tenant_id", tenantId)
    .eq("is_active", true);

  const emailSet = new Set<string>();
  const phoneLastNameSet = new Set<string>();
  for (const c of existing || []) {
    if (c.email) emailSet.add(c.email.toLowerCase().trim());
    if (c.phone && c.last_name) phoneLastNameSet.add(`${c.phone.trim()}|${c.last_name.toLowerCase().trim()}`);
  }

  const duplicates: number[] = [];
  for (let i = 0; i < body.data.customers.length; i++) {
    const row = body.data.customers[i];
    const email = row.email?.trim().toLowerCase();
    const phone = row.phone?.trim();
    const lastName = row.last_name?.trim().toLowerCase();

    let isDup = false;
    if (email && emailSet.has(email)) isDup = true;
    if (!isDup && phone && lastName && phoneLastNameSet.has(`${phone}|${lastName}`)) isDup = true;

    if (isDup) duplicates.push(i);
  }

  res.json({ duplicates });
});

router.post("/customers/portal-invite/bulk", requireAuth, requireTenant, requireRole("admin"), async (req: AuthenticatedRequest, res): Promise<void> => {
  const body = z.object({ dry_run: z.boolean().optional() }).safeParse(req.body || {});
  if (!body.success) {
    res.status(400).json({ error: body.error.message });
    return;
  }

  const dryRun = !!body.data.dry_run;

  const { data: customers, error: customerErr } = await supabaseAdmin
    .from("customers")
    .select("id, first_name, last_name, email")
    .eq("tenant_id", req.tenantId!)
    .eq("is_active", true);

  if (customerErr) {
    res.status(500).json({ error: customerErr.message });
    return;
  }

  const allCustomers = (customers || []) as Array<{ id: string; first_name: string; last_name: string; email: string | null }>;
  const eligible = allCustomers.filter((c) => !!c.email?.trim());
  const skippedNoEmail = allCustomers.length - eligible.length;

  if (eligible.length === 0) {
    res.json({
      success: true,
      dry_run: dryRun,
      total_customers: allCustomers.length,
      eligible_with_email: 0,
      invited: 0,
      reenabled: 0,
      already_active: 0,
      email_failed: 0,
      failed: 0,
      skipped_no_email: skippedNoEmail,
    });
    return;
  }

  const eligibleIds = eligible.map((c) => c.id);
  const { data: existingPortalUsers, error: portalErr } = await supabaseAdmin
    .from("customer_portal_users")
    .select("id, customer_id, auth_user_id, is_active, invite_token, invite_expires_at")
    .eq("tenant_id", req.tenantId!)
    .in("customer_id", eligibleIds);

  if (portalErr) {
    res.status(500).json({ error: portalErr.message });
    return;
  }

  const portalByCustomer = new Map<string, { id: string; auth_user_id: string | null; is_active: boolean; invite_token: string | null; invite_expires_at: string | null }>();
  for (const row of (existingPortalUsers || []) as Array<{ id: string; customer_id: string; auth_user_id: string | null; is_active: boolean; invite_token: string | null; invite_expires_at: string | null }>) {
    portalByCustomer.set(row.customer_id, {
      id: row.id,
      auth_user_id: row.auth_user_id,
      is_active: row.is_active,
      invite_token: row.invite_token,
      invite_expires_at: row.invite_expires_at,
    });
  }

  const { data: tenant } = await supabaseAdmin
    .from("tenants")
    .select("company_name")
    .eq("id", req.tenantId!)
    .single();

  const { data: cs } = await supabaseAdmin
    .from("company_settings")
    .select("name, trading_name, phone, email, notification_emails, website, logo_url, email_from_name, email_reply_to, email_templates")
    .eq("tenant_id", req.tenantId!)
    .eq("singleton_id", "default")
    .maybeSingle();

  const companyName = (cs as { name?: string; trading_name?: string } | null)?.name
    || (cs as { name?: string; trading_name?: string } | null)?.trading_name
    || (tenant as { company_name?: string } | null)?.company_name
    || "Your Service Provider";

  const baseUrl = process.env.APP_URL
    || (process.env.REPLIT_DEV_DOMAIN ? `https://${process.env.REPLIT_DEV_DOMAIN}` : "https://tradeworkdesk.co.uk");

  let invited = 0;
  let reenabled = 0;
  let alreadyActive = 0;
  let emailFailed = 0;
  let failed = 0;
  const pendingInviteEmails: Array<{ to: string; customerName: string; registerUrl: string }> = [];
  const nowMs = Date.now();

  for (const customer of eligible) {
    const email = customer.email?.toLowerCase().trim();
    if (!email) continue;

    const existing = portalByCustomer.get(customer.id);

    if (existing?.auth_user_id && existing.is_active) {
      alreadyActive += 1;
      continue;
    }

    if (existing?.auth_user_id && !existing.is_active) {
      if (!dryRun) {
        const { error: reenableErr } = await supabaseAdmin
          .from("customer_portal_users")
          .update({ is_active: true, updated_at: new Date().toISOString() })
          .eq("id", existing.id);

        if (reenableErr) {
          failed += 1;
          continue;
        }

        portalUserCache.delete(existing.auth_user_id);
      }

      reenabled += 1;
      continue;
    }

    const hasReusableInvite = !!(
      existing?.invite_token
      && existing?.invite_expires_at
      && new Date(existing.invite_expires_at).getTime() > nowMs
      && existing.is_active
      && !existing.auth_user_id
    );

    const token = hasReusableInvite ? String(existing!.invite_token) : generateInviteToken();
    const expiresAt = hasReusableInvite
      ? String(existing!.invite_expires_at)
      : new Date(nowMs + 7 * 24 * 60 * 60 * 1000).toISOString();

    if (!dryRun) {
      if (existing) {
        const { error: updateErr } = await supabaseAdmin
          .from("customer_portal_users")
          .update({
            invite_token: token,
            invite_email: email,
            invite_expires_at: expiresAt,
            is_active: true,
            auth_user_id: null,
            updated_at: new Date().toISOString(),
          })
          .eq("id", existing.id);

        if (updateErr) {
          failed += 1;
          continue;
        }
      } else {
        const { error: insertErr } = await supabaseAdmin
          .from("customer_portal_users")
          .insert({
            customer_id: customer.id,
            tenant_id: req.tenantId!,
            invite_token: token,
            invite_email: email,
            invite_expires_at: expiresAt,
          });

        if (insertErr) {
          failed += 1;
          continue;
        }
      }

      const registerUrl = `${baseUrl}/portal/register?token=${token}`;
      const customerName = `${customer.first_name || ""} ${customer.last_name || ""}`.trim() || "Customer";
      pendingInviteEmails.push({
        to: customer.email!,
        customerName,
        registerUrl,
      });
    }

    invited += 1;
  }

  if (!dryRun && pendingInviteEmails.length > 0) {
    const batchSize = 10;
    for (let i = 0; i < pendingInviteEmails.length; i += batchSize) {
      const batch = pendingInviteEmails.slice(i, i + batchSize);
      const results = await Promise.allSettled(
        batch.map((entry) =>
          sendPortalInviteEmail(entry.to, entry.customerName, companyName, entry.registerUrl, {
            name: (cs as { name?: string } | null)?.name,
            trading_name: (cs as { trading_name?: string } | null)?.trading_name,
            email: (cs as { email?: string } | null)?.email,
            notification_emails: (cs as { notification_emails?: string[] } | null)?.notification_emails,
            logo_url: (cs as { logo_url?: string } | null)?.logo_url,
            phone: (cs as { phone?: string } | null)?.phone,
            website: (cs as { website?: string } | null)?.website,
            email_from_name: (cs as { email_from_name?: string } | null)?.email_from_name,
            email_reply_to: (cs as { email_reply_to?: string } | null)?.email_reply_to,
            email_templates: (cs as { email_templates?: EmailCompanyDetails["email_templates"] } | null)?.email_templates,
          })
        )
      );

      for (const result of results) {
        if (result.status === "rejected") {
          emailFailed += 1;
          console.error("[portal] Bulk invite email failed:", result.reason);
        }
      }
    }
  }

  res.json({
    success: true,
    dry_run: dryRun,
    total_customers: allCustomers.length,
    eligible_with_email: eligible.length,
    invited,
    reenabled,
    already_active: alreadyActive,
    email_failed: emailFailed,
    failed,
    skipped_no_email: skippedNoEmail,
  });
});

router.post("/customers/portal-invite/extend-bulk", requireAuth, requireTenant, requireRole("admin"), async (req: AuthenticatedRequest, res): Promise<void> => {
  const body = z.object({ dry_run: z.boolean().optional() }).safeParse(req.body || {});
  if (!body.success) {
    res.status(400).json({ error: body.error.message });
    return;
  }

  const dryRun = !!body.data.dry_run;

  const { data: pendingPortalUsers, error } = await supabaseAdmin
    .from("customer_portal_users")
    .select("id, invite_token")
    .eq("tenant_id", req.tenantId!)
    .eq("is_active", true)
    .is("auth_user_id", null);

  if (error) {
    res.status(500).json({ error: error.message });
    return;
  }

  const rows = (pendingPortalUsers || []) as Array<{ id: string; invite_token: string | null }>;
  const now = Date.now();
  const inviteExpiresAt = new Date(now + 7 * 24 * 60 * 60 * 1000).toISOString();

  let extended = 0;
  let failed = 0;

  for (const row of rows) {
    if (dryRun) {
      extended += 1;
      continue;
    }

    const token = row.invite_token || generateInviteToken();
    const { error: updateErr } = await supabaseAdmin
      .from("customer_portal_users")
      .update({
        invite_token: token,
        invite_expires_at: inviteExpiresAt,
        updated_at: new Date().toISOString(),
      })
      .eq("id", row.id);

    if (updateErr) {
      failed += 1;
      continue;
    }

    extended += 1;
  }

  res.json({
    success: true,
    dry_run: dryRun,
    pending_total: rows.length,
    extended,
    failed,
    invite_expires_at: inviteExpiresAt,
  });
});

router.post("/customers/:id/portal-invite", requireAuth, requireTenant, requireRole("admin", "office_staff"), async (req: AuthenticatedRequest, res): Promise<void> => {
  const { id } = req.params;

  let q = supabaseAdmin.from("customers").select("id, first_name, last_name, email, tenant_id").eq("id", id);
  if (req.tenantId) q = q.eq("tenant_id", req.tenantId);
  const { data: customer, error: custErr } = await q.single();

  if (custErr || !customer) {
    res.status(404).json({ error: "Customer not found" });
    return;
  }

  if (!customer.email) {
    res.status(400).json({ error: "Customer does not have an email address. Add an email first." });
    return;
  }

  const { data: existing } = await supabaseAdmin
    .from("customer_portal_users")
    .select("id, auth_user_id, is_active, invite_token, invite_expires_at")
    .eq("customer_id", id)
    .eq("tenant_id", req.tenantId!)
    .maybeSingle();

  if (existing?.auth_user_id && existing.is_active) {
    res.status(400).json({ error: "Customer already has portal access" });
    return;
  }

  const nowMs = Date.now();
  const hasReusableInvite = !!(
    existing?.invite_token
    && existing?.invite_expires_at
    && new Date(existing.invite_expires_at).getTime() > nowMs
    && existing.is_active
    && !existing.auth_user_id
  );

  const token = hasReusableInvite ? String(existing!.invite_token) : generateInviteToken();
  const expiresAt = hasReusableInvite
    ? String(existing!.invite_expires_at)
    : new Date(nowMs + 7 * 24 * 60 * 60 * 1000).toISOString();

  if (existing) {
    await supabaseAdmin
      .from("customer_portal_users")
      .update({
        invite_token: token,
        invite_email: customer.email.toLowerCase().trim(),
        invite_expires_at: expiresAt,
        is_active: true,
        auth_user_id: null,
        updated_at: new Date().toISOString(),
      })
      .eq("id", existing.id);
  } else {
    const { error: insertErr } = await supabaseAdmin
      .from("customer_portal_users")
      .insert({
        customer_id: id,
        tenant_id: req.tenantId!,
        invite_token: token,
        invite_email: customer.email.toLowerCase().trim(),
        invite_expires_at: expiresAt,
      });

    if (insertErr) {
      res.status(500).json({ error: "Failed to create portal invite" });
      return;
    }
  }

  const { data: tenant } = await supabaseAdmin
    .from("tenants")
    .select("company_name")
    .eq("id", req.tenantId!)
    .single();

  const { data: cs } = await supabaseAdmin
    .from("company_settings")
    .select("name, trading_name, phone, email, notification_emails, website, logo_url, email_from_name, email_reply_to, email_templates")
    .eq("tenant_id", req.tenantId!)
    .eq("singleton_id", "default")
    .maybeSingle();

  const companyName = (cs as any)?.name || (cs as any)?.trading_name || tenant?.company_name || "Your Service Provider";

  const baseUrl = process.env.APP_URL
    || (process.env.REPLIT_DEV_DOMAIN ? `https://${process.env.REPLIT_DEV_DOMAIN}` : "https://tradeworkdesk.co.uk");
  const registerUrl = `${baseUrl}/portal/register?token=${token}`;

  const customerName = `${customer.first_name} ${customer.last_name}`;

  try {
    await sendPortalInviteEmail(customer.email, customerName, companyName, registerUrl, {
      name: (cs as any)?.name,
      trading_name: (cs as any)?.trading_name,
      email: (cs as any)?.email,
      notification_emails: (cs as any)?.notification_emails,
      logo_url: (cs as any)?.logo_url,
      phone: (cs as any)?.phone,
      website: (cs as any)?.website,
      email_from_name: (cs as any)?.email_from_name,
      email_reply_to: (cs as any)?.email_reply_to,
      email_templates: (cs as any)?.email_templates,
    });
  } catch (e) {
    const msg = e instanceof Error ? e.message : "Failed to send invite email";
    console.error("[portal] Failed to send invite email:", e);
    res.status(502).json({ error: msg });
    return;
  }

  res.json({ success: true, sent_to: customer.email });
});

router.post("/customers/:id/portal-access-guide", requireAuth, requireTenant, requireRole("admin", "office_staff"), async (req: AuthenticatedRequest, res): Promise<void> => {
  const { id } = req.params;
  const { data: customer, error: customerError } = await supabaseAdmin
    .from("customers")
    .select("id, first_name, last_name, email")
    .eq("id", id)
    .eq("tenant_id", req.tenantId!)
    .maybeSingle();

  if (customerError) {
    console.error("[portal] Failed to load customer for access guide:", customerError);
    res.status(500).json({ error: "Could not load customer" });
    return;
  }
  if (!customer) {
    res.status(404).json({ error: "Customer not found" });
    return;
  }
  if (!customer.email) {
    res.status(400).json({ error: "Add a customer email address before sending the portal guide." });
    return;
  }

  const { data: portalUser, error: portalError } = await supabaseAdmin
    .from("customer_portal_users")
    .select("is_active, auth_user_id, invite_token, invite_email, invite_expires_at")
    .eq("customer_id", id)
    .eq("tenant_id", req.tenantId!)
    .maybeSingle();

  if (portalError) {
    console.error("[portal] Failed to load portal access for guide:", portalError);
    res.status(500).json({ error: "Could not check portal access" });
    return;
  }
  if (!portalUser?.is_active) {
    res.status(400).json({ error: "Send a portal invitation or enable portal access before sending the guide." });
    return;
  }
  if (!portalUser.auth_user_id && (
    !portalUser.invite_token
    || !portalUser.invite_expires_at
    || !(new Date(portalUser.invite_expires_at).getTime() > Date.now())
    || (portalUser.invite_email && portalUser.invite_email.toLowerCase().trim() !== customer.email.toLowerCase().trim())
  )) {
    res.status(400).json({ error: "Resend the portal invitation before sending the guide." });
    return;
  }

  const [{ data: settings, error: settingsError }, { data: tenant, error: tenantError }] = await Promise.all([
    supabaseAdmin.from("company_settings")
      .select("name, trading_name, email, phone, email_from_name, email_reply_to")
      .eq("tenant_id", req.tenantId!).eq("singleton_id", "default").maybeSingle(),
    supabaseAdmin.from("tenants").select("company_name").eq("id", req.tenantId!).single(),
  ]);
  if (settingsError || tenantError) {
    console.error("[portal] Failed to load company details for guide:", settingsError || tenantError);
    res.status(500).json({ error: "Could not load company details" });
    return;
  }

  const companyName = settings?.name || settings?.trading_name || tenant?.company_name || "Your Service Provider";
  const baseUrl = (
    process.env.APP_URL
    || (process.env.REPLIT_DEV_DOMAIN ? `https://${process.env.REPLIT_DEV_DOMAIN}` : "https://tradeworkdesk.co.uk")
  ).replace(/\/$/, "");
  const body = buildPortalAccessGuide({
    customerName: `${customer.first_name || ""} ${customer.last_name || ""}`.trim() || "Customer",
    customerEmail: customer.email,
    companyName,
    loginUrl: `${baseUrl}/portal/login`,
    contactEmail: settings?.email,
    contactPhone: settings?.phone,
    ...(portalUser.auth_user_id
      ? { isRegistered: true }
      : {
        isRegistered: false,
        registerUrl: `${baseUrl}/portal/register?token=${encodeURIComponent(portalUser.invite_token)}`,
        inviteExpiresAt: portalUser.invite_expires_at,
      }),
  });

  try {
    await sendSimpleNotification(customer.email, `${companyName} - Your customer portal access guide`, body, {
      tenantId: req.tenantId!,
      emailType: "portal_access_guide",
      companyDetails: settings || { name: companyName },
    });
  } catch (error) {
    console.error("[portal] Failed to send access guide:", error);
    res.status(502).json({ error: error instanceof Error ? error.message : "Could not send portal access guide" });
    return;
  }

  res.json({ success: true, sent_to: customer.email });
});

router.get("/customers/:id/portal-status", requireAuth, requireTenant, requireRole("admin", "office_staff"), async (req: AuthenticatedRequest, res): Promise<void> => {
  const { id } = req.params;
  const visibleInvoiceStatuses = ["sent", "paid", "overdue", "accepted", "declined", "converted"] as const;
  const requestId = typeof req.query.request_id === "string" ? req.query.request_id : "";

  let pendingRequestQuery = supabaseAdmin
    .from("customer_portal_access_requests")
    .select("id, requested_email, requested_postcode, requested_at")
    .eq("customer_id", id)
    .eq("tenant_id", req.tenantId!)
    .eq("status", "pending");
  if (requestId) pendingRequestQuery = pendingRequestQuery.eq("id", requestId);
  const { data: pendingRequest, error: pendingRequestError } = await pendingRequestQuery
    .order("requested_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (pendingRequestError) { res.status(500).json({ error: pendingRequestError.message }); return; }

  const { data: portalUser } = await supabaseAdmin
    .from("customer_portal_users")
    .select("id, auth_user_id, is_active, invite_token, invite_expires_at, created_at")
    .eq("customer_id", id)
    .eq("tenant_id", req.tenantId!)
    .maybeSingle();

  const { data: invoices } = await supabaseAdmin
    .from("invoices")
    .select("id, status, invoice_number, issue_date")
    .eq("customer_id", id)
    .eq("tenant_id", req.tenantId!)
    .order("issue_date", { ascending: false })
    .limit(200);

  const rows = (invoices || []) as Array<{ id: string; status: string | null; invoice_number: string | null; issue_date: string | null }>;
  const visibleInvoices = rows.filter((row) => !!row.status && visibleInvoiceStatuses.includes(row.status as (typeof visibleInvoiceStatuses)[number]));
  const hiddenByStatus = new Map<string, number>();
  for (const row of rows) {
    const status = row.status || "unknown";
    if (!visibleInvoiceStatuses.includes(status as (typeof visibleInvoiceStatuses)[number])) {
      hiddenByStatus.set(status, (hiddenByStatus.get(status) || 0) + 1);
    }
  }

  const portalDiagnostics = {
    visible_invoice_statuses: [...visibleInvoiceStatuses],
    invoice_totals: {
      total: rows.length,
      visible_in_portal: visibleInvoices.length,
      hidden_from_portal: rows.length - visibleInvoices.length,
    },
    hidden_status_breakdown: Array.from(hiddenByStatus.entries()).map(([status, count]) => ({ status, count })),
    latest_invoices: rows.slice(0, 5).map((row) => ({
      id: row.id,
      invoice_number: row.invoice_number,
      status: row.status,
      issue_date: row.issue_date,
      visible_in_portal: !!row.status && visibleInvoiceStatuses.includes(row.status as (typeof visibleInvoiceStatuses)[number]),
    })),
  };

  if (!portalUser) {
    res.json({
      has_portal: false,
      is_active: false,
      is_registered: false,
      pending_access_request: pendingRequest || null,
      diagnostics: portalDiagnostics,
    });
    return;
  }

  const inviteExpiresAt = portalUser.invite_expires_at ? new Date(portalUser.invite_expires_at).getTime() : null;
  const inviteExpired = inviteExpiresAt !== null && inviteExpiresAt < Date.now();

  res.json({
    has_portal: true,
    portal_user_id: portalUser.id,
    is_active: portalUser.is_active,
    is_registered: !!portalUser.auth_user_id,
    has_auth_user_id: !!portalUser.auth_user_id,
    has_invite_token: !!portalUser.invite_token,
    invite_expires_at: portalUser.invite_expires_at,
    invite_expired: inviteExpired,
    created_at: portalUser.created_at,
    pending_access_request: pendingRequest || null,
    diagnostics: portalDiagnostics,
  });
});

router.post("/customers/:id/portal-impersonation", requireAuth, requireTenant, requireRole("admin", "office_staff"), async (req: AuthenticatedRequest, res): Promise<void> => {
  const id = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;

  const { data: customer } = await supabaseAdmin
    .from("customers")
    .select("id, email")
    .eq("id", id)
    .eq("tenant_id", req.tenantId!)
    .maybeSingle();

  if (!customer) {
    res.status(404).json({ error: "Customer not found" });
    return;
  }

  const { data: portalUser } = await supabaseAdmin
    .from("customer_portal_users")
    .select("id, is_active")
    .eq("customer_id", id)
    .eq("tenant_id", req.tenantId!)
    .maybeSingle();

  if (!portalUser) {
    res.status(400).json({ error: "Customer does not have portal access yet" });
    return;
  }

  if (!portalUser.is_active) {
    res.status(400).json({ error: "Customer portal access is disabled" });
    return;
  }

  const { token, expiresAt } = createPortalImpersonationSession({
    portalUserId: portalUser.id,
    customerId: id,
    tenantId: req.tenantId!,
    customerEmail: customer.email,
    createdByUserId: req.userId,
    createdByEmail: req.userEmail,
  });

  const originHeader = String(req.headers.origin || "");
  const appBaseUrl = originHeader.startsWith("http")
    ? originHeader.replace(/\/$/, "")
    : String(process.env.APP_URL || "https://tradeworkdesk.co.uk").replace(/\/$/, "");

  res.json({
    portal_url: `${appBaseUrl}/portal?impersonation=${encodeURIComponent(token)}`,
    expires_at: expiresAt,
  });
});

router.post("/customers/:id/portal-access-requests/:requestId/approve", requireAuth, requireTenant, requireRole("admin", "office_staff"), async (req: AuthenticatedRequest, res): Promise<void> => {
  const { id, requestId } = req.params;

  const { data: requestRow, error: requestErr } = await supabaseAdmin
    .from("customer_portal_access_requests")
    .select("id, customer_id, tenant_id, status")
    .eq("id", requestId)
    .eq("customer_id", id)
    .eq("tenant_id", req.tenantId!)
    .single();

  if (requestErr || !requestRow) {
    res.status(404).json({ error: "Portal access request not found" });
    return;
  }

  if (requestRow.status !== "pending") {
    res.status(400).json({ error: "Portal access request has already been processed" });
    return;
  }

  const { data: customer } = await supabaseAdmin
    .from("customers")
    .select("id, first_name, last_name, email, tenant_id")
    .eq("id", id)
    .eq("tenant_id", req.tenantId!)
    .single();

  if (!customer) {
    res.status(404).json({ error: "Customer not found" });
    return;
  }

  if (!customer.email) {
    res.status(400).json({ error: "Customer does not have an email address. Add an email first." });
    return;
  }

  const { data: existing } = await supabaseAdmin
    .from("customer_portal_users")
    .select("id, auth_user_id, is_active, invite_token, invite_expires_at")
    .eq("customer_id", id)
    .eq("tenant_id", req.tenantId!)
    .maybeSingle();

  const nowMs = Date.now();
  const hasReusableInvite = !!(
    existing?.invite_token
    && existing?.invite_expires_at
    && new Date(existing.invite_expires_at).getTime() > nowMs
    && existing.is_active
    && !existing.auth_user_id
  );

  const token = hasReusableInvite ? String(existing!.invite_token) : generateInviteToken();
  const expiresAt = hasReusableInvite
    ? String(existing!.invite_expires_at)
    : new Date(nowMs + 7 * 24 * 60 * 60 * 1000).toISOString();

  if (existing) {
    await supabaseAdmin
      .from("customer_portal_users")
      .update({
        invite_token: token,
        invite_email: customer.email.toLowerCase().trim(),
        invite_expires_at: expiresAt,
        is_active: true,
        auth_user_id: null,
        updated_at: new Date().toISOString(),
      })
      .eq("id", existing.id);
  } else {
    const { error: insertErr } = await supabaseAdmin
      .from("customer_portal_users")
      .insert({
        customer_id: id,
        tenant_id: req.tenantId!,
        invite_token: token,
        invite_email: customer.email.toLowerCase().trim(),
        invite_expires_at: expiresAt,
      });

    if (insertErr) {
      res.status(500).json({ error: "Failed to create portal invite" });
      return;
    }
  }

  const { data: tenant } = await supabaseAdmin
    .from("tenants")
    .select("company_name")
    .eq("id", req.tenantId!)
    .single();

  const { data: cs } = await supabaseAdmin
    .from("company_settings")
    .select("name, trading_name, phone, email, notification_emails, website, logo_url, email_from_name, email_reply_to, email_templates")
    .eq("tenant_id", req.tenantId!)
    .eq("singleton_id", "default")
    .maybeSingle();

  const companyName = (cs as any)?.name || (cs as any)?.trading_name || tenant?.company_name || "Your Service Provider";

  const baseUrl = process.env.APP_URL
    || (process.env.REPLIT_DEV_DOMAIN ? `https://${process.env.REPLIT_DEV_DOMAIN}` : "https://tradeworkdesk.co.uk");
  const registerUrl = `${baseUrl}/portal/register?token=${token}`;

  const customerName = `${customer.first_name} ${customer.last_name}`;

  try {
    await sendPortalInviteEmail(customer.email, customerName, companyName, registerUrl, {
      name: (cs as any)?.name,
      trading_name: (cs as any)?.trading_name,
      email: (cs as any)?.email,
      notification_emails: (cs as any)?.notification_emails,
      logo_url: (cs as any)?.logo_url,
      phone: (cs as any)?.phone,
      website: (cs as any)?.website,
      email_from_name: (cs as any)?.email_from_name,
      email_reply_to: (cs as any)?.email_reply_to,
      email_templates: (cs as any)?.email_templates,
    });
  } catch (e) {
    const msg = e instanceof Error ? e.message : "Failed to send invite email";
    console.error("[portal] Failed to send invite email on request approval:", e);
    res.status(502).json({ error: msg });
    return;
  }

  await supabaseAdmin
    .from("customer_portal_access_requests")
    .update({
      status: "approved",
      reviewed_at: new Date().toISOString(),
      reviewed_by: req.userId,
      review_notes: "Approved and portal invite sent",
      updated_at: new Date().toISOString(),
    })
    .eq("id", requestId)
    .eq("tenant_id", req.tenantId!);

  res.json({ success: true, sent_to: customer.email });
});

router.post("/customers/:id/portal-access-requests/:requestId/reject", requireAuth, requireTenant, requireRole("admin", "office_staff"), async (req: AuthenticatedRequest, res): Promise<void> => {
  const { id, requestId } = req.params;
  const reviewNotes = typeof req.body?.review_notes === "string" ? req.body.review_notes.trim() : "";

  const { data: requestRow, error: requestErr } = await supabaseAdmin
    .from("customer_portal_access_requests")
    .select("id, customer_id, tenant_id, status")
    .eq("id", requestId)
    .eq("customer_id", id)
    .eq("tenant_id", req.tenantId!)
    .single();

  if (requestErr || !requestRow) {
    res.status(404).json({ error: "Portal access request not found" });
    return;
  }

  if (requestRow.status !== "pending") {
    res.status(400).json({ error: "Portal access request has already been processed" });
    return;
  }

  const { error: updateErr } = await supabaseAdmin
    .from("customer_portal_access_requests")
    .update({
      status: "rejected",
      reviewed_at: new Date().toISOString(),
      reviewed_by: req.userId,
      review_notes: reviewNotes || "Rejected by staff",
      updated_at: new Date().toISOString(),
    })
    .eq("id", requestId)
    .eq("tenant_id", req.tenantId!);

  if (updateErr) {
    res.status(500).json({ error: updateErr.message });
    return;
  }

  res.json({ success: true });
});

router.patch("/customers/:id/portal-toggle", requireAuth, requireTenant, requireRole("admin", "office_staff"), async (req: AuthenticatedRequest, res): Promise<void> => {
  const { id } = req.params;
  const { is_active } = req.body;

  if (typeof is_active !== "boolean") {
    res.status(400).json({ error: "is_active must be a boolean" });
    return;
  }

  const { data: portalUser, error } = await supabaseAdmin
    .from("customer_portal_users")
    .select("id")
    .eq("customer_id", id)
    .eq("tenant_id", req.tenantId!)
    .maybeSingle();

  if (!portalUser) {
    res.status(404).json({ error: "No portal record found for this customer" });
    return;
  }

  const { data: fullPortalUser } = await supabaseAdmin
    .from("customer_portal_users")
    .select("id, auth_user_id")
    .eq("id", portalUser.id)
    .single();

  await supabaseAdmin
    .from("customer_portal_users")
    .update({ is_active, updated_at: new Date().toISOString() })
    .eq("id", portalUser.id);

  if (fullPortalUser?.auth_user_id) {
    portalUserCache.delete(fullPortalUser.auth_user_id);
  }

  res.json({ success: true, is_active });
});

router.post("/customers/:id/portal-invite/extend", requireAuth, requireTenant, requireRole("admin", "office_staff"), async (req: AuthenticatedRequest, res): Promise<void> => {
  const { id } = req.params;

  const { data: portalUser } = await supabaseAdmin
    .from("customer_portal_users")
    .select("id, auth_user_id, is_active, invite_token")
    .eq("customer_id", id)
    .eq("tenant_id", req.tenantId!)
    .maybeSingle();

  if (!portalUser) {
    res.status(404).json({ error: "No portal record found for this customer" });
    return;
  }

  if (portalUser.auth_user_id) {
    res.status(400).json({ error: "Customer already has a registered portal account" });
    return;
  }

  if (!portalUser.is_active) {
    res.status(400).json({ error: "Portal access is disabled. Enable access before extending invite." });
    return;
  }

  const token = portalUser.invite_token || generateInviteToken();
  const inviteExpiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();

  const { error: updateErr } = await supabaseAdmin
    .from("customer_portal_users")
    .update({
      invite_token: token,
      invite_expires_at: inviteExpiresAt,
      updated_at: new Date().toISOString(),
    })
    .eq("id", portalUser.id);

  if (updateErr) {
    res.status(500).json({ error: updateErr.message });
    return;
  }

  res.json({ success: true, invite_expires_at: inviteExpiresAt });
});

// ─── GET /customers/:id/email-log ─────────────────────────────────────────────
// All email logs for this customer, newest first.
router.get("/customers/:id/email-log", requireAuth, requireTenant, async (req: AuthenticatedRequest, res): Promise<void> => {
  const { id } = req.params;

  // Verify customer belongs to this tenant
  const { data: customer } = await supabaseAdmin
    .from("customers")
    .select("id, email")
    .eq("id", id)
    .eq("tenant_id", req.tenantId!)
    .maybeSingle();

  if (!customer) { res.status(404).json({ error: "Customer not found" }); return; }
  const customerEmail = String((customer as { email?: string | null })?.email || "").trim();

  // Step 1: collect all job IDs for this customer
  const { data: jobs } = await supabaseAdmin
    .from("jobs")
    .select("id, job_ref")
    .eq("customer_id", id)
    .eq("tenant_id", req.tenantId!);

  // Step 1b: collect all invoice/quote IDs for this customer so quote/invoice emails
  // are included even when they are not linked to a job.
  const { data: docs, error: docsError } = await supabaseAdmin
    .from("invoices")
    .select("id, invoice_number, type, status, sent_at")
    .eq("customer_id", id)
    .eq("tenant_id", req.tenantId!);

  if (docsError) { res.status(500).json({ error: docsError.message }); return; }

  const jobIds = (jobs || []).map((j: { id: string }) => j.id);
  const docRows = (docs || []) as Array<{ id: string; invoice_number: string | null; type: string | null; status: string | null; sent_at: string | null }>;
  const docIdSet = new Set(docRows.map((d) => String(d.id)));
  const jobRefMap: Record<string, string | null> = {};
  for (const j of jobs as { id: string; job_ref: string | null }[]) {
    jobRefMap[j.id] = j.job_ref;
  }

  type EmailLogAttachment = {
    photo_id?: string;
    file_name?: string;
    file_type?: string | null;
    signed_url?: string | null;
    thumbnail_signed_url?: string | null;
  };
  type CustomerEmailLogResponseEntry = {
    id: unknown;
    job_id: unknown;
    job_ref: unknown;
    sent_to: unknown;
    subject: unknown;
    forms_included: unknown;
    photos_included: unknown;
    body_text: unknown;
    sent_by_name: unknown;
    created_at: unknown;
  };

  const getLoggedAttachmentIds = (emailLogs: Array<Record<string, unknown>>): string[] => {
    const ids = new Set<string>();
    for (const log of emailLogs) {
      const attachments = Array.isArray(log.photos_included) ? log.photos_included as Array<Record<string, unknown>> : [];
      for (const attachment of attachments) {
        const id = String(attachment.photo_id || attachment.id || "").trim();
        if (id) ids.add(id);
      }
    }
    return Array.from(ids);
  };

  const buildLoggedAttachmentsById = async (emailLogs: Array<Record<string, unknown>>): Promise<Map<string, EmailLogAttachment[] | null>> => {
    const attachmentIds = getLoggedAttachmentIds(emailLogs);
    const fileRowsById = new Map<string, Record<string, unknown>>();

    if (attachmentIds.length > 0) {
      const { data: fileRows, error: fileRowsError } = await supabaseAdmin
        .from("file_attachments")
        .select("id, file_name, file_type, storage_path, thumbnail_storage_path")
        .eq("tenant_id", req.tenantId!)
        .in("id", attachmentIds);

      if (fileRowsError) throw fileRowsError;
      for (const fileRow of fileRows || []) {
        fileRowsById.set(String((fileRow as Record<string, unknown>).id), fileRow as Record<string, unknown>);
      }
    }

    const signedAttachmentById = new Map<string, EmailLogAttachment>();
    await Promise.all(attachmentIds.map(async (attachmentId) => {
      const fileRow = fileRowsById.get(attachmentId);
      if (!fileRow) return;

      const fileType = String(fileRow.file_type || "");
      const bucket = fileType.startsWith("image/") ? "service-photos" : "service-documents";
      const storagePath = String(fileRow.storage_path || "");
      const thumbnailStoragePath = String(fileRow.thumbnail_storage_path || "");
      const [{ data: signedUrlData }, { data: thumbnailUrlData }] = await Promise.all([
        storagePath ? supabaseAdmin.storage.from(bucket).createSignedUrl(storagePath, 3600) : Promise.resolve({ data: null }),
        fileType.startsWith("image/") && thumbnailStoragePath
          ? supabaseAdmin.storage.from("service-photos").createSignedUrl(thumbnailStoragePath, 3600)
          : Promise.resolve({ data: null }),
      ]);

      signedAttachmentById.set(attachmentId, {
        photo_id: attachmentId,
        file_name: String(fileRow.file_name || "Attachment"),
        file_type: fileType || null,
        signed_url: signedUrlData?.signedUrl || null,
        thumbnail_signed_url: thumbnailUrlData?.signedUrl || null,
      });
    }));

    const attachmentsByLogId = new Map<string, EmailLogAttachment[] | null>();
    for (const log of emailLogs) {
      const rawAttachments = Array.isArray(log.photos_included) ? log.photos_included as Array<Record<string, unknown>> : [];
      if (rawAttachments.length === 0) {
        attachmentsByLogId.set(String(log.id), null);
        continue;
      }

      attachmentsByLogId.set(String(log.id), rawAttachments.map((attachment) => {
        const attachmentId = String(attachment.photo_id || attachment.id || "").trim();
        return signedAttachmentById.get(attachmentId) || {
          photo_id: attachmentId || undefined,
          file_name: String(attachment.file_name || attachment.name || "Attachment"),
          file_type: null,
          signed_url: null,
          thumbnail_signed_url: null,
        };
      }));
    }

    return attachmentsByLogId;
  };

  // Step 2: email logs for those jobs
  const { data: logs, error } = jobIds.length > 0
    ? await supabaseAdmin
        .from("job_email_logs")
        .select("id, job_id, sent_to, subject, forms_included, photos_included, body_text, created_at, profiles!sent_by(full_name)")
        .in("job_id", jobIds)
        .eq("tenant_id", req.tenantId!)
        .order("created_at", { ascending: false })
        .limit(200)
    : { data: [], error: null };

  if (error) { res.status(500).json({ error: error.message }); return; }

  let mappedJobEmails: CustomerEmailLogResponseEntry[] = [];

  // Step 2b: invoice/quote emails can exist with no job_id; include them by matching
  // the logged form_id against invoices/quotes owned by this customer.
  const { data: docLogs, error: docLogsError } = await supabaseAdmin
    .from("job_email_logs")
    .select("id, job_id, sent_to, subject, forms_included, photos_included, body_text, created_at, profiles!sent_by(full_name)")
    .eq("tenant_id", req.tenantId!)
    .order("created_at", { ascending: false })
    .limit(500);

  if (docLogsError) { res.status(500).json({ error: docLogsError.message }); return; }

  let attachmentsByLogId: Map<string, EmailLogAttachment[] | null>;
  try {
    attachmentsByLogId = await buildLoggedAttachmentsById([...(logs || []) as Array<Record<string, unknown>>, ...(docLogs || []) as Array<Record<string, unknown>>]);
  } catch (attachmentError) {
    res.status(500).json({ error: attachmentError instanceof Error ? attachmentError.message : "Failed to load email attachments" }); return;
  }

  mappedJobEmails = (logs || []).map((log: Record<string, unknown>) => ({
    id: log.id,
    job_id: log.job_id,
    job_ref: jobRefMap[log.job_id as string] ?? null,
    sent_to: log.sent_to,
    subject: log.subject,
    forms_included: log.forms_included,
    photos_included: attachmentsByLogId.get(String(log.id)) ?? null,
    body_text: log.body_text,
    sent_by_name: (log.profiles as Record<string, unknown> | null)?.full_name ?? null,
    created_at: log.created_at,
  }));

  const mappedDocEmails = (docLogs || [])
    .filter((log: Record<string, unknown>) => {
      const formsIncluded = Array.isArray(log.forms_included) ? log.forms_included as Array<Record<string, unknown>> : [];
      return formsIncluded.some((f) => {
        const formType = String(f.form_type || "").toLowerCase();
        const formId = String(f.form_id || "");
        return (formType === "invoice" || formType === "quote") && docIdSet.has(formId);
      });
    })
    .map((log: Record<string, unknown>) => ({
      id: log.id,
      job_id: log.job_id,
      job_ref: log.job_id ? (jobRefMap[String(log.job_id)] ?? null) : null,
      sent_to: log.sent_to,
      subject: log.subject,
      forms_included: log.forms_included,
      photos_included: attachmentsByLogId.get(String(log.id)) ?? null,
      body_text: log.body_text,
      sent_by_name: (log.profiles as Record<string, unknown> | null)?.full_name ?? null,
      created_at: log.created_at,
    }));

  // Step 2c: fallback entries for sent docs that never got a log row
  // (e.g. quote/invoice not linked to a job where job_email_logs insert failed).
  const docIdsWithLogs = new Set<string>();
  for (const log of mappedDocEmails) {
    const formsIncluded = Array.isArray(log.forms_included) ? log.forms_included as Array<Record<string, unknown>> : [];
    for (const f of formsIncluded) {
      const formType = String(f.form_type || "").toLowerCase();
      const formId = String(f.form_id || "");
      if ((formType === "invoice" || formType === "quote") && formId) {
        docIdsWithLogs.add(formId);
      }
    }
  }

  const mappedDocFallbackEmails = docRows
    .filter((doc) => !!doc.sent_at && (doc.status === "sent" || doc.status === "paid" || doc.status === "accepted" || doc.status === "converted") && !docIdsWithLogs.has(String(doc.id)))
    .map((doc) => {
      const docType = String(doc.type || "invoice").toLowerCase() === "quote" ? "Quote" : "Invoice";
      const docNumber = String(doc.invoice_number || doc.id);
      return {
        id: `doc-fallback-${doc.id}`,
        job_id: null,
        job_ref: null,
        sent_to: customerEmail || "",
        subject: `${docType} ${docNumber}`,
        forms_included: [{ form_type: String(doc.type || "invoice"), form_label: `${docType} ${docNumber}`, form_id: String(doc.id) }],
        photos_included: null,
        body_text: null,
        sent_by_name: null,
        created_at: String(doc.sent_at),
      };
    });

  const emailById = new Map<string, CustomerEmailLogResponseEntry>();
  for (const entry of [...mappedJobEmails, ...mappedDocEmails, ...mappedDocFallbackEmails]) {
    emailById.set(String(entry.id), entry);
  }
  const mappedCustomerEmails = Array.from(emailById.values());

  const reviewRequestsById = new Map<string, Record<string, unknown>>();

  if (jobIds.length > 0) {
    const { data: jobLinkedRequests, error: jobLinkedRequestsError } = await supabaseAdmin
      .from("review_requests")
      .select("id, job_id, customer_email, sent_at, created_at, status, channel")
      .eq("tenant_id", req.tenantId!)
      .eq("channel", "email")
      .in("status", ["sent", "opened", "clicked"])
      .in("job_id", jobIds)
      .order("sent_at", { ascending: false })
      .limit(200);

    if (jobLinkedRequestsError) { res.status(500).json({ error: jobLinkedRequestsError.message }); return; }
    for (const request of jobLinkedRequests || []) {
      reviewRequestsById.set(String((request as Record<string, unknown>).id), request as Record<string, unknown>);
    }
  }

  if (customerEmail) {
    const { data: emailLinkedRequests, error: emailLinkedRequestsError } = await supabaseAdmin
      .from("review_requests")
      .select("id, job_id, customer_email, sent_at, created_at, status, channel")
      .eq("tenant_id", req.tenantId!)
      .eq("channel", "email")
      .in("status", ["sent", "opened", "clicked"])
      .eq("customer_email", customerEmail)
      .order("sent_at", { ascending: false })
      .limit(200);

    if (emailLinkedRequestsError) { res.status(500).json({ error: emailLinkedRequestsError.message }); return; }
    for (const request of emailLinkedRequests || []) {
      reviewRequestsById.set(String((request as Record<string, unknown>).id), request as Record<string, unknown>);
    }
  }

  const mappedReviewEmails = Array.from(reviewRequestsById.values()).map((request) => ({
    id: `review-${request.id}`,
    job_id: request.job_id,
    job_ref: request.job_id ? (jobRefMap[String(request.job_id)] ?? null) : null,
    sent_to: request.customer_email,
    subject: "Review request email",
    forms_included: [],
    photos_included: null,
    body_text: null,
    sent_by_name: null,
    created_at: request.sent_at || request.created_at,
  }));

  let mappedAuditedCustomerEmails: Array<{
    id: string;
    job_id: null;
    job_ref: null;
    sent_to: string;
    subject: string;
    forms_included: Array<{ form_type: string; form_label: string; form_id: string }>;
    photos_included: null;
    body_text: string | null;
    sent_by_name: null;
    created_at: string;
  }> = [];

  if (customerEmail) {
    const { data: auditedEmailRows, error: auditedEmailError } = await supabaseAdmin
      .from("tenant_email_audit_log")
      .select("id, to_email, subject, metadata, created_at, status, email_type")
      .eq("tenant_id", req.tenantId!)
      .in("email_type", ["enquiry_acknowledgement", "enquiry_not_proceeding", "invoice_receipt", "portal_access_guide"])
      .eq("to_email", customerEmail)
      .in("status", ["accepted", "delivered", "sent"])
      .order("created_at", { ascending: false })
      .limit(200);

    if (auditedEmailError) { res.status(500).json({ error: auditedEmailError.message }); return; }

    mappedAuditedCustomerEmails = (auditedEmailRows || []).map((row: Record<string, unknown>) => {
      const metadata = (row.metadata as Record<string, unknown> | null) || null;
      const isInvoiceReceipt = row.email_type === "invoice_receipt";
      const isNotProceeding = row.email_type === "enquiry_not_proceeding";
      const isPortalGuide = row.email_type === "portal_access_guide";
      const emailId = isInvoiceReceipt
        ? (metadata?.invoiceNumber ? String(metadata.invoiceNumber) : String(row.id))
        : (metadata?.enquiryId ? String(metadata.enquiryId) : String(row.id));
      return {
        id: `${isPortalGuide ? "portal-access-guide" : isInvoiceReceipt ? "invoice-receipt" : isNotProceeding ? "enquiry-not-proceeding" : "enquiry-ack"}-${String(row.id)}`,
        job_id: null,
        job_ref: null,
        sent_to: String(row.to_email || customerEmail),
        subject: String(row.subject || (isPortalGuide ? "Customer portal access guide" : isInvoiceReceipt ? "Payment receipt" : isNotProceeding ? "Enquiry not proceeding" : "Enquiry acknowledgement")),
        forms_included: [{
          form_type: isPortalGuide ? "portal_access_guide" : isInvoiceReceipt ? "invoice_receipt" : isNotProceeding ? "enquiry_not_proceeding" : "enquiry_acknowledgement",
          form_label: isPortalGuide ? "Portal Access Guide" : isInvoiceReceipt ? "Payment Receipt" : isNotProceeding ? "Enquiry Not Proceeding" : "Enquiry Acknowledgement",
          form_id: emailId,
        }],
        photos_included: null,
        body_text: null,
        sent_by_name: null,
        created_at: String(row.created_at),
      };
    });
  }

  const combined = [...mappedCustomerEmails, ...mappedReviewEmails, ...mappedAuditedCustomerEmails]
    .sort((a, b) => new Date(String(b.created_at)).getTime() - new Date(String(a.created_at)).getTime())
    .slice(0, 200);

  res.json(combined);
});

export default router;
