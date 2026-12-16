import { COMPANY_ACCOUNT_EMAIL_ERROR, isCompanyAccountEmail } from "../lib/customer-email-policy";
import { Router, type IRouter } from "express";
import { supabaseAdmin } from "../lib/supabase";
import { requireAuth, requireRole, requireTenant, requirePlanFeature, type AuthenticatedRequest } from "../middlewares/auth";
import { verifyMultipleTenantOwnership } from "../lib/tenant-validation";
import { getEffectiveLimits, getJobsThisMonth } from "../lib/tenant-limits";
import { notifyUsersForEvent } from "../lib/push-events";
import { isCcAdminRequested, sendEnquiryAcknowledgementEmail, sendEnquiryNotProceedingEmail, sendEnquiryCustomerEmail, type EmailCompanyDetails } from "../lib/email";
import { geocodeAddress, normalizeUKPostcode, calculateDistanceMiles } from "../lib/geocode";
import { findTechnicianJobClash, sendTechnicianJobClash } from "../lib/technician-job-clashes";
import { findMatchingCustomer } from "../lib/customer-duplicates";

const router: IRouter = Router();

function toSingleParam(value: string | string[] | undefined): string {
  if (Array.isArray(value)) return value[0] || "";
  return value || "";
}

const validJobTypes = ["service", "breakdown", "installation", "inspection", "follow_up"];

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

function splitContactName(fullName: string): { first_name: string; last_name: string } {
  const parts = fullName.trim().split(/\s+/).filter(Boolean);
  if (parts.length <= 1) {
    return { first_name: parts[0] || "Unknown", last_name: "Unknown" };
  }
  return { first_name: parts[0], last_name: parts.slice(1).join(" ") };
}

async function loadEnquiryEmailCompanyDetails(tenantId: string): Promise<{ companyName: string; details: EmailCompanyDetails }> {
  const [{ data: companySettings }, { data: tenant }] = await Promise.all([
    supabaseAdmin
      .from("company_settings")
      .select("name, trading_name, logo_url, address_line1, address_line2, city, county, postcode, phone, email, notification_emails, website, gas_safe_number, oftec_number, vat_number, rates_url, trading_terms_url, email_from_name, email_reply_to, email_templates")
      .eq("tenant_id", tenantId)
      .eq("singleton_id", "default")
      .maybeSingle(),
    supabaseAdmin
      .from("tenants")
      .select("company_name")
      .eq("id", tenantId)
      .maybeSingle(),
  ]);

  const cs = companySettings as Record<string, unknown> | null;
  const companyName = (cs?.name as string) || (cs?.trading_name as string) || (tenant?.company_name as string) || "Your Service Provider";

  return {
    companyName,
    details: {
      name: (cs?.name as string | null) || (tenant?.company_name as string | null) || null,
      trading_name: (cs?.trading_name as string | null) || null,
      logo_url: (cs?.logo_url as string | null) || null,
      address_line1: (cs?.address_line1 as string | null) || null,
      address_line2: (cs?.address_line2 as string | null) || null,
      city: (cs?.city as string | null) || null,
      county: (cs?.county as string | null) || null,
      postcode: (cs?.postcode as string | null) || null,
      phone: (cs?.phone as string | null) || null,
      email: (cs?.email as string | null) || null,
      notification_emails: (cs?.notification_emails as string[] | null) || null,
      website: (cs?.website as string | null) || null,
      gas_safe_number: (cs?.gas_safe_number as string | null) || null,
      oftec_number: (cs?.oftec_number as string | null) || null,
      vat_number: (cs?.vat_number as string | null) || null,
      rates_url: (cs?.rates_url as string | null) || null,
      trading_terms_url: (cs?.trading_terms_url as string | null) || null,
      email_from_name: (cs?.email_from_name as string | null) || null,
      email_reply_to: (cs?.email_reply_to as string | null) || null,
      email_templates: (cs?.email_templates as EmailCompanyDetails["email_templates"]) || null,
    },
  };
}

router.get("/enquiries", requireAuth, requireTenant, requirePlanFeature("job_management"), async (req: AuthenticatedRequest, res): Promise<void> => {
  const { status, source, search, customer_id } = req.query;

  let q = supabaseAdmin
    .from("enquiries")
    .select("*, created_by_profile:profiles!enquiries_created_by_fkey(full_name), customer:customers!enquiries_linked_customer_id_fkey(id, first_name, last_name), job:jobs!enquiries_linked_job_id_fkey(id, status, job_type)")
    .order("created_at", { ascending: true });

  if (req.tenantId) q = q.eq("tenant_id", req.tenantId);
  if (customer_id && typeof customer_id === "string") q = q.eq("linked_customer_id", customer_id);
  if (status && typeof status === "string") q = q.eq("status", status);
  if (source && typeof source === "string") q = q.eq("source", source);
  if (search && typeof search === "string") {
    const s = `%${search}%`;
    q = q.or(`contact_name.ilike.${s},contact_phone.ilike.${s},contact_email.ilike.${s},description.ilike.${s},notes.ilike.${s},address.ilike.${s},address_line1.ilike.${s},address_line2.ilike.${s},city.ilike.${s},postcode.ilike.${s}`);
  }

  const { data, error } = await q;
  if (error) { res.status(500).json({ error: error.message }); return; }
  res.json(data || []);
});

router.post("/enquiries", requireAuth, requireTenant, requirePlanFeature("job_management"), requireRole("admin", "office_staff"), async (req: AuthenticatedRequest, res): Promise<void> => {
  const { contact_name, contact_phone, contact_email, source, description, notes, address, priority,
    address_line1, address_line2, city, postcode, linked_customer_id } = req.body;
  const sendAcknowledgementEmail = req.body?.send_acknowledgement_email !== false;
  const ccAdminOnAcknowledgement = req.body?.cc_admin;
  const isLandlord = req.body?.new_is_landlord === true;
  const jobAddressLine1 = typeof req.body?.new_prop_address_line1 === "string" ? req.body.new_prop_address_line1.trim() : "";
  const jobAddressLine2 = typeof req.body?.new_prop_address_line2 === "string" ? req.body.new_prop_address_line2.trim() : "";
  const jobCity = typeof req.body?.new_prop_city === "string" ? req.body.new_prop_city.trim() : "";
  const jobCounty = typeof req.body?.new_prop_county === "string" ? req.body.new_prop_county.trim() : "";
  const jobPostcode = typeof req.body?.new_prop_postcode === "string" ? req.body.new_prop_postcode.trim() : "";
  const customerLatitude = typeof req.body?.latitude === "number" ? req.body.latitude : null;
  const customerLongitude = typeof req.body?.longitude === "number" ? req.body.longitude : null;
  const jobLatitude = typeof req.body?.new_prop_latitude === "number" ? req.body.new_prop_latitude : null;
  const jobLongitude = typeof req.body?.new_prop_longitude === "number" ? req.body.new_prop_longitude : null;

  if (!contact_name || typeof contact_name !== "string" || !contact_name.trim()) {
    res.status(400).json({ error: "contact_name is required" }); return;
  }

  if (isLandlord && (!jobAddressLine1 || !jobPostcode)) {
    res.status(400).json({ error: "Job location address_line1 and postcode are required for landlord enquiries" });
    return;
  }

  const validSources = ["phone", "email", "text", "facebook", "whatsapp", "messenger", "website", "website_contact_form", "website_free_survey", "referral", "other"];
  const validPriorities = ["low", "medium", "high", "urgent"];

  // Build combined legacy address from structured fields if provided
  const combinedAddress = address_line1
    ? [address_line1, address_line2, city, postcode].filter(Boolean).join(", ")
    : address?.trim() || null;

  let resolvedLinkedCustomerId: string | null = linked_customer_id || null;
  let createdCustomerIdForRollback: string | null = null;
  let createdPropertyIdForRollback: string | null = null;
  let resolvedCustomerSnapshot: {
    id: string;
    email?: string | null;
    phone?: string | null;
    address_line1?: string | null;
    address_line2?: string | null;
    city?: string | null;
    postcode?: string | null;
  } | null = null;

  if (resolvedLinkedCustomerId && req.tenantId) {
    const { data: linkedCustomer, error: linkedCustomerErr } = await supabaseAdmin
      .from("customers")
      .select("id, email, phone, address_line1, address_line2, city, postcode")
      .eq("id", resolvedLinkedCustomerId)
      .eq("tenant_id", req.tenantId)
      .maybeSingle();
    if (linkedCustomerErr) { res.status(500).json({ error: linkedCustomerErr.message }); return; }
    if (!linkedCustomer) { res.status(403).json({ error: "Invalid linked customer" }); return; }
    resolvedCustomerSnapshot = linkedCustomer;
  }

  if (!resolvedLinkedCustomerId && req.tenantId) {
    const { first_name: matchedFirstName, last_name: matchedLastName } = splitContactName(contact_name);
    const existingCustomer = await findMatchingCustomer(supabaseAdmin, req.tenantId, {
      first_name: matchedFirstName,
      last_name: matchedLastName,
      email: contact_email,
      phone: contact_phone,
      address_line1,
      postcode,
    });
    resolvedLinkedCustomerId = existingCustomer?.id || null;
    if (existingCustomer) {
      const { data: existingSnapshot, error: existingSnapshotError } = await supabaseAdmin
        .from("customers")
        .select("id, email, phone, address_line1, address_line2, city, postcode")
        .eq("id", existingCustomer.id)
        .eq("tenant_id", req.tenantId)
        .maybeSingle();
      if (existingSnapshotError) { res.status(500).json({ error: existingSnapshotError.message }); return; }
      resolvedCustomerSnapshot = existingSnapshot || null;
    }

    if (!resolvedLinkedCustomerId) {
      if (await isCompanyAccountEmail(req.tenantId, contact_email)) {
        res.status(409).json({ error: COMPANY_ACCOUNT_EMAIL_ERROR });
        return;
      }
      const { first_name, last_name } = splitContactName(contact_name);
      const { data: createdCustomer, error: createdCustomerErr } = await supabaseAdmin
        .from("customers")
        .insert({
          tenant_id: req.tenantId,
          first_name,
          last_name,
          email: contact_email?.trim() || null,
          phone: contact_phone?.trim() || null,
          address_line1: address_line1?.trim() || null,
          address_line2: address_line2?.trim() || null,
          city: city?.trim() || null,
          postcode: postcode?.trim() || null,
          latitude: customerLatitude,
          longitude: customerLongitude,
        })
        .select("id")
        .single();

      if (createdCustomerErr) { res.status(500).json({ error: createdCustomerErr.message }); return; }
      resolvedLinkedCustomerId = createdCustomer.id;
      createdCustomerIdForRollback = createdCustomer.id;
    }
  }

  if (resolvedLinkedCustomerId && req.tenantId) {
    const normalizedAddressLine1 = (isLandlord ? jobAddressLine1 : String(address_line1 || "").trim()) || "";
    const normalizedPostcode = (isLandlord ? jobPostcode : String(postcode || "").trim()).toUpperCase();
    const normalizedAddressLine2 = (isLandlord ? jobAddressLine2 : String(address_line2 || "").trim()) || null;
    const normalizedCity = (isLandlord ? jobCity : String(city || "").trim()) || null;
    const normalizedCounty = (isLandlord ? jobCounty : "") || null;
    const normalizedLatitude = isLandlord ? jobLatitude : customerLatitude;
    const normalizedLongitude = isLandlord ? jobLongitude : customerLongitude;

    if (!normalizedAddressLine1 || !normalizedPostcode) {
      // No usable property address in enquiry payload.
      // This is allowed for quick lead capture where only contact details are known.
    } else {

      const { data: existingProperty, error: existingPropertyErr } = await supabaseAdmin
        .from("properties")
        .select("id")
        .eq("tenant_id", req.tenantId)
        .eq("customer_id", resolvedLinkedCustomerId)
        .eq("address_line1", normalizedAddressLine1)
        .eq("postcode", normalizedPostcode)
        .limit(1)
        .maybeSingle();

      if (existingPropertyErr) { res.status(500).json({ error: existingPropertyErr.message }); return; }

      if (!existingProperty) {
        const { data: createdProperty, error: createdPropertyErr } = await supabaseAdmin
          .from("properties")
          .insert({
            tenant_id: req.tenantId,
            customer_id: resolvedLinkedCustomerId,
            address_line1: normalizedAddressLine1,
            address_line2: normalizedAddressLine2,
            city: normalizedCity,
            county: normalizedCounty,
            postcode: normalizedPostcode,
            latitude: normalizedLatitude,
            longitude: normalizedLongitude,
          })
          .select("id")
          .single();

        if (createdPropertyErr) { res.status(500).json({ error: createdPropertyErr.message }); return; }
        createdPropertyIdForRollback = createdProperty.id;
      } else if (normalizedLatitude != null && normalizedLongitude != null) {
        const { error: updatePropertyErr } = await supabaseAdmin
          .from("properties")
          .update({ latitude: normalizedLatitude, longitude: normalizedLongitude })
          .eq("id", existingProperty.id)
          .eq("tenant_id", req.tenantId);
        if (updatePropertyErr) { res.status(500).json({ error: updatePropertyErr.message }); return; }
      }
    }
  }

  if (resolvedLinkedCustomerId && req.tenantId) {
    // If a customer already exists, backfill missing contact/address from the enquiry.
    const customer = resolvedCustomerSnapshot || (await supabaseAdmin
      .from("customers")
      .select("id, email, phone, address_line1, address_line2, city, postcode")
      .eq("id", resolvedLinkedCustomerId)
      .eq("tenant_id", req.tenantId)
      .maybeSingle()).data;

    if (customer) {
      const updates: Record<string, string | number | null> = {};
      if (!customer.email && contact_email?.trim()) updates.email = contact_email.trim();
      if (!customer.phone && contact_phone?.trim()) updates.phone = contact_phone.trim();
      if (!customer.address_line1 && address_line1?.trim()) updates.address_line1 = address_line1.trim();
      if (!customer.address_line2 && address_line2?.trim()) updates.address_line2 = address_line2.trim();
      if (!customer.city && city?.trim()) updates.city = city.trim();
      if (!customer.postcode && postcode?.trim()) updates.postcode = postcode.trim();
      if (customerLatitude != null && customerLongitude != null) {
        updates.latitude = customerLatitude;
        updates.longitude = customerLongitude;
      }

      if (Object.keys(updates).length > 0) {
        const { error: updateCustomerErr } = await supabaseAdmin
          .from("customers")
          .update(updates)
          .eq("id", resolvedLinkedCustomerId)
          .eq("tenant_id", req.tenantId);
        if (updateCustomerErr) { res.status(500).json({ error: updateCustomerErr.message }); return; }
      }
    }
  }

  const { data, error } = await supabaseAdmin
    .from("enquiries")
    .insert({
      tenant_id: req.tenantId,
      contact_name: contact_name.trim(),
      contact_phone: contact_phone?.trim() || null,
      contact_email: contact_email?.trim() || null,
      source: validSources.includes(source) ? source : "phone",
      description: description?.trim() || null,
      notes: notes?.trim() || null,
      address: combinedAddress,
      address_line1: address_line1?.trim() || null,
      address_line2: address_line2?.trim() || null,
      city: city?.trim() || null,
      postcode: postcode?.trim() || null,
      linked_customer_id: resolvedLinkedCustomerId,
      priority: validPriorities.includes(priority) ? priority : "medium",
      status: "new",
      created_by: req.userId,
    })
    .select()
    .single();

  if (error) {
    // Best-effort rollback to avoid orphaned customers when enquiry creation fails.
    if (createdPropertyIdForRollback && req.tenantId) {
      await supabaseAdmin
        .from("properties")
        .delete()
        .eq("id", createdPropertyIdForRollback)
        .eq("tenant_id", req.tenantId);
    }
    if (createdCustomerIdForRollback && req.tenantId) {
      await supabaseAdmin
        .from("customers")
        .delete()
        .eq("id", createdCustomerIdForRollback)
        .eq("tenant_id", req.tenantId);
    }
    res.status(500).json({ error: error.message });
    return;
  }

  await insertTenantAuditLog({
    tenantId: req.tenantId,
    actorId: req.userId,
    actorEmail: req.userEmail,
    actorRole: req.userRole,
    eventType: "enquiry_created",
    entityType: "enquiry",
    entityId: String((data as { id?: string })?.id || ""),
    detail: {
      linked_customer_id: resolvedLinkedCustomerId,
      created_customer_id: createdCustomerIdForRollback,
      created_property_id: createdPropertyIdForRollback,
      source: validSources.includes(source) ? source : "phone",
      priority: validPriorities.includes(priority) ? priority : "medium",
    },
  });

  void notifyUsersForEvent({
    tenantId: req.tenantId!,
    eventType: "customer_communications",
    title: "New Enquiry",
    body: `${contact_name.trim()} created a new enquiry.`,
    url: `/enquiries/${(data as { id: string }).id}`,
    eventKey: `enquiry_created:${(data as { id: string }).id}`,
    targetRoles: ["admin", "office_staff"],
    data: {
      enquiryId: (data as { id: string }).id,
      source: validSources.includes(source) ? source : "phone",
    },
  }).catch((err) => console.error("[push-events] enquiry_created failed:", err));

  if (["high", "urgent"].includes(validPriorities.includes(priority) ? priority : "medium")) {
    void notifyUsersForEvent({
      tenantId: req.tenantId!,
      eventType: "sla_breach_risk",
      title: "Urgent Enquiry",
      body: `${contact_name.trim()} enquiry is high priority.`,
      url: `/enquiries/${(data as { id: string }).id}`,
      eventKey: `enquiry_priority:${(data as { id: string }).id}`,
      targetRoles: ["admin", "office_staff"],
      data: { enquiryId: (data as { id: string }).id },
    }).catch((err) => console.error("[push-events] enquiry_priority failed:", err));
  }

  let acknowledgementEmailSent = false;
    if (sendAcknowledgementEmail && typeof contact_email === "string" && contact_email.trim()) {
      try {
        const { companyName, details } = await loadEnquiryEmailCompanyDetails(req.tenantId!);
        await sendEnquiryAcknowledgementEmail(
          contact_email.trim(),
          contact_name.trim(),
          companyName,
          {
            enquiryId: String((data as { id: string }).id),
            source: validSources.includes(source) ? source : "phone",
            description: description?.trim() || notes?.trim() || null,
            priority: validPriorities.includes(priority) ? priority : "medium",
          },
          details,
          isCcAdminRequested(ccAdminOnAcknowledgement) && req.userEmail ? [req.userEmail] : undefined,
        );
        acknowledgementEmailSent = true;
      } catch (ackErr) {
        console.error("[enquiries] Failed to send acknowledgement email:", (ackErr as Error).message);
      }
    }

    res.status(201).json({
      ...data,
      acknowledgement_email_sent: acknowledgementEmailSent,
    });
});

router.get("/enquiries/:id", requireAuth, requireTenant, requirePlanFeature("job_management"), async (req: AuthenticatedRequest, res): Promise<void> => {
  const { id } = req.params;

  let q = supabaseAdmin
    .from("enquiries")
    .select("*, created_by_profile:profiles!enquiries_created_by_fkey(full_name), customer:customers!enquiries_linked_customer_id_fkey(id, first_name, last_name), job:jobs!enquiries_linked_job_id_fkey(id, status, job_type)")
    .eq("id", id);

  if (req.tenantId) q = q.eq("tenant_id", req.tenantId);
  const { data, error } = await q.single();
  if (error || !data) { res.status(404).json({ error: "Enquiry not found" }); return; }
  res.json(data);
});

router.patch("/enquiries/:id", requireAuth, requireTenant, requirePlanFeature("job_management"), requireRole("admin", "office_staff"), async (req: AuthenticatedRequest, res): Promise<void> => {
  const id = toSingleParam(req.params.id);
  const body = req.body || {};
  const contact_name = typeof body.contact_name === "string" ? body.contact_name : undefined;
  const contact_phone = typeof body.contact_phone === "string" ? body.contact_phone : undefined;
  const contact_email = typeof body.contact_email === "string" ? body.contact_email : undefined;
  const source = typeof body.source === "string" ? body.source : undefined;
  const description = typeof body.description === "string" ? body.description : undefined;
  const notes = typeof body.notes === "string" ? body.notes : undefined;
  const address = typeof body.address === "string" ? body.address : undefined;
  const address_line1 = typeof body.address_line1 === "string" ? body.address_line1 : undefined;
  const address_line2 = typeof body.address_line2 === "string" ? body.address_line2 : undefined;
  const city = typeof body.city === "string" ? body.city : undefined;
  const postcode = typeof body.postcode === "string" ? body.postcode : undefined;
  const linked_customer_id = body.linked_customer_id !== undefined ? body.linked_customer_id : undefined;
  const status = typeof body.status === "string" ? body.status : undefined;
  const priority = typeof body.priority === "string" ? body.priority : undefined;

  const validStatuses = ["new", "contacted", "quoted", "converted", "lost"];
  const validSources = ["phone", "email", "text", "facebook", "whatsapp", "messenger", "website", "website_contact_form", "website_free_survey", "referral", "other"];
  const validPriorities = ["low", "medium", "high", "urgent"];

  const updates: Record<string, unknown> = {};
  if (contact_name !== undefined) updates.contact_name = contact_name.trim();
  if (contact_phone !== undefined) updates.contact_phone = contact_phone.trim() || null;
  if (contact_email !== undefined) updates.contact_email = contact_email.trim() || null;
  if (source !== undefined && validSources.includes(source)) updates.source = source;
  if (description !== undefined) updates.description = description.trim() || null;
  if (notes !== undefined) updates.notes = notes.trim() || null;
  if (address_line1 !== undefined) {
    updates.address_line1 = address_line1.trim() || null;
    updates.address_line2 = address_line2?.trim() || null;
    updates.city = city?.trim() || null;
    updates.postcode = postcode?.trim() || null;
    updates.address = [address_line1, address_line2, city, postcode].filter(Boolean).join(", ") || null;
  } else if (address !== undefined) {
    updates.address = address.trim() || null;
  }
  if (linked_customer_id !== undefined) updates.linked_customer_id = linked_customer_id || null;
  if (status !== undefined && validStatuses.includes(status)) updates.status = status;
  if (priority !== undefined && validPriorities.includes(priority)) updates.priority = priority;

  if (Object.keys(updates).length === 0) {
    res.status(400).json({ error: "No valid fields to update" }); return;
  }

  let q = supabaseAdmin.from("enquiries").update(updates).eq("id", id);
  if (req.tenantId) q = q.eq("tenant_id", req.tenantId);
  const { data, error } = await q.select().single();
  if (error || !data) { res.status(404).json({ error: "Enquiry not found" }); return; }

  await insertTenantAuditLog({
    tenantId: req.tenantId,
    actorId: req.userId,
    actorEmail: req.userEmail,
    actorRole: req.userRole,
    eventType: "enquiry_updated",
    entityType: "enquiry",
    entityId: id,
    detail: {
      updated_fields: Object.keys(updates),
      status: (data as Record<string, unknown>).status,
    },
  });

  const updatedStatus = (data as { status?: string }).status;
  if (updatedStatus && ["lost", "quoted"].includes(updatedStatus)) {
    void notifyUsersForEvent({
      tenantId: req.tenantId!,
      eventType: "blocking_status_changes",
      title: "Enquiry Status Updated",
      body: `Enquiry ${id} moved to ${updatedStatus}.`,
      url: `/enquiries/${id}`,
      eventKey: `enquiry_status:${id}:${updatedStatus}`,
      targetRoles: ["admin", "office_staff"],
      data: { enquiryId: id, status: updatedStatus },
    }).catch((err) => console.error("[push-events] enquiry_status failed:", err));
  }

  const updatedPriority = (data as { priority?: string }).priority;
  if (updatedPriority && ["high", "urgent"].includes(updatedPriority) && updatedStatus === "new") {
    void notifyUsersForEvent({
      tenantId: req.tenantId!,
      eventType: "sla_breach_risk",
      title: "Urgent Enquiry SLA Risk",
      body: `Enquiry ${id} is ${updatedPriority} priority and still new.`,
      url: `/enquiries/${id}`,
      eventKey: `enquiry_sla:${id}:${updatedPriority}`,
      targetRoles: ["admin", "office_staff"],
      data: { enquiryId: id, priority: updatedPriority },
    }).catch((err) => console.error("[push-events] enquiry_sla failed:", err));
  }

  res.json(data);
});

router.post("/enquiries/:id/send-not-proceeding-email", requireAuth, requireTenant, requirePlanFeature("job_management"), requireRole("admin", "office_staff"), async (req: AuthenticatedRequest, res): Promise<void> => {
  const id = toSingleParam(req.params.id);

  let q = supabaseAdmin.from("enquiries").select("id, contact_name, contact_email, source, priority, description, status").eq("id", id);
  if (req.tenantId) q = q.eq("tenant_id", req.tenantId);
  const { data: enquiry, error } = await q.maybeSingle();
  if (error || !enquiry) { res.status(404).json({ error: "Enquiry not found" }); return; }
  if (!enquiry.contact_email) { res.status(400).json({ error: "This enquiry has no customer email address." }); return; }
  if (enquiry.status === "converted") { res.status(400).json({ error: "Converted enquiries should not receive this email." }); return; }

  const { companyName, details } = await loadEnquiryEmailCompanyDetails(req.tenantId!);

  await sendEnquiryNotProceedingEmail(
    enquiry.contact_email,
    enquiry.contact_name || "Customer",
    companyName,
    {
      enquiryId: enquiry.id,
      source: enquiry.source,
      priority: enquiry.priority,
      description: enquiry.description,
    },
    details,
    isCcAdminRequested(req.body?.cc_admin) && req.userEmail ? [req.userEmail] : undefined,
  );

  await insertTenantAuditLog({
    tenantId: req.tenantId,
    actorId: req.userId,
    actorEmail: req.userEmail,
    actorRole: req.userRole,
    eventType: "enquiry_not_proceeding_email_sent",
    entityType: "enquiry",
    entityId: id,
    detail: { to: enquiry.contact_email },
  });

  res.json({ ok: true });
});

router.post("/enquiries/:id/send-email", requireAuth, requireTenant, requirePlanFeature("job_management"), requireRole("admin", "office_staff"), async (req: AuthenticatedRequest, res): Promise<void> => {
  const id = toSingleParam(req.params.id);
  const subject = typeof req.body?.subject === "string" ? req.body.subject.trim() : "";
  const body = typeof req.body?.body === "string" ? req.body.body.trim() : "";

  if (!subject) { res.status(400).json({ error: "A subject is required." }); return; }
  if (!body) { res.status(400).json({ error: "A message body is required." }); return; }

  const attachmentFileIds: string[] = Array.isArray(req.body?.attachment_file_ids)
    ? req.body.attachment_file_ids.filter((v: unknown) => typeof v === "string")
    : [];

  let q = supabaseAdmin.from("enquiries").select("id, contact_name, contact_email, linked_job_id").eq("id", id);
  if (req.tenantId) q = q.eq("tenant_id", req.tenantId);
  const { data: enquiry, error } = await q.maybeSingle();
  if (error || !enquiry) { res.status(404).json({ error: "Enquiry not found" }); return; }
  if (!enquiry.contact_email) { res.status(400).json({ error: "This enquiry has no customer email address." }); return; }

  const attachments: Array<{ filename: string; path: string }> = [];
  if (attachmentFileIds.length > 0) {
    let filesQ = supabaseAdmin
      .from("files")
      .select("id, file_name, file_type, storage_path")
      .in("id", attachmentFileIds)
      .eq("entity_type", "enquiry")
      .eq("entity_id", id);
    if (req.tenantId) filesQ = filesQ.eq("tenant_id", req.tenantId);
    const { data: files } = await filesQ as { data: Array<{ id: string; file_name: string | null; file_type: string | null; storage_path: string }> | null };
    for (const file of files || []) {
      const bucket = file.storage_path?.startsWith("form-submissions/")
        ? "public-uploads"
        : (file.file_type?.startsWith("image/") ? "service-photos" : "service-documents");
      const { data: urlData } = await supabaseAdmin.storage.from(bucket).createSignedUrl(file.storage_path, 3600);
      if (urlData?.signedUrl) {
        attachments.push({ filename: file.file_name || `attachment-${file.id.slice(0, 8)}`, path: urlData.signedUrl });
      }
    }
  }

  const { companyName, details } = await loadEnquiryEmailCompanyDetails(req.tenantId!);

  try {
    await sendEnquiryCustomerEmail(
      enquiry.contact_email,
      enquiry.contact_name || "Customer",
      companyName,
      { subject, body, enquiryId: enquiry.id, jobId: enquiry.linked_job_id || null },
      details,
      isCcAdminRequested(req.body?.cc_admin) && req.userEmail ? [req.userEmail] : undefined,
      attachments.length > 0 ? attachments : undefined,
    );
  } catch (sendErr) {
    res.status(502).json({ error: sendErr instanceof Error ? sendErr.message : "Failed to send email" });
    return;
  }

  await insertTenantAuditLog({
    tenantId: req.tenantId,
    actorId: req.userId,
    actorEmail: req.userEmail,
    actorRole: req.userRole,
    eventType: "enquiry_customer_email_sent",
    entityType: "enquiry",
    entityId: id,
    detail: { to: enquiry.contact_email, subject },
  });

  res.json({ ok: true });
});

router.get("/enquiries/:id/emails", requireAuth, requireTenant, requirePlanFeature("job_management"), async (req: AuthenticatedRequest, res): Promise<void> => {
  const id = toSingleParam(req.params.id);

  let enqQ = supabaseAdmin.from("enquiries").select("id").eq("id", id);
  if (req.tenantId) enqQ = enqQ.eq("tenant_id", req.tenantId);
  const { data: enquiry } = await enqQ.maybeSingle();
  if (!enquiry) { res.status(404).json({ error: "Enquiry not found" }); return; }

  let q = supabaseAdmin
    .from("tenant_email_audit_log")
    .select("id, status, email_type, to_email, subject, error_message, created_at")
    .eq("metadata->>enquiryId", id)
    .order("created_at", { ascending: false })
    .limit(100);
  if (req.tenantId) q = q.eq("tenant_id", req.tenantId);
  const { data, error } = await q;
  if (error) { res.status(500).json({ error: error.message }); return; }
  res.json(data || []);
});

router.get("/enquiries/:id/replies", requireAuth, requireTenant, requirePlanFeature("job_management"), async (req: AuthenticatedRequest, res): Promise<void> => {
  const id = toSingleParam(req.params.id);
  let q = supabaseAdmin
    .from("enquiry_email_replies")
    .select("id, from_email, subject, body_text, received_at, created_at")
    .eq("enquiry_id", id)
    .order("created_at", { ascending: false })
    .limit(100);
  if (req.tenantId) q = q.eq("tenant_id", req.tenantId);
  const { data, error } = await q;
  if (error) { res.status(500).json({ error: error.message }); return; }
  res.json(data || []);
});

router.get("/enquiries/:id/coverage", requireAuth, requireTenant, requirePlanFeature("job_management"), async (req: AuthenticatedRequest, res): Promise<void> => {
  const id = toSingleParam(req.params.id);

  let enqQ = supabaseAdmin.from("enquiries").select("id, postcode, address").eq("id", id);
  if (req.tenantId) enqQ = enqQ.eq("tenant_id", req.tenantId);
  const { data: enquiry } = await enqQ.maybeSingle();
  if (!enquiry) { res.status(404).json({ error: "Enquiry not found" }); return; }

  const { data: company } = await supabaseAdmin
    .from("company_settings")
    .select("postcode, coverage_radius_miles")
    .eq("tenant_id", req.tenantId!)
    .eq("singleton_id", "default")
    .maybeSingle() as { data: { postcode: string | null; coverage_radius_miles: number | null } | null };

  const radius = Number(company?.coverage_radius_miles ?? 0);
  if (!Number.isFinite(radius) || radius <= 0) { res.json({ configured: false }); return; }

  const originPostcode = normalizeUKPostcode(company?.postcode || "");
  const postcodeRe = /\b([A-Z]{1,2}\d[A-Z\d]?\s*\d[A-Z]{2})\b/i;
  const rawTarget = String(enquiry.postcode || "").trim() || (String(enquiry.address || "").match(postcodeRe)?.[1] || "");
  const targetPostcode = normalizeUKPostcode(rawTarget);

  if (!originPostcode || !targetPostcode) { res.json({ configured: true, known: false, radius_miles: radius }); return; }

  const [origin, target] = await Promise.all([geocodeAddress(originPostcode), geocodeAddress(targetPostcode)]);
  if (!origin || !target) { res.json({ configured: true, known: false, radius_miles: radius }); return; }

  const distanceMiles = calculateDistanceMiles(origin, target);
  res.json({
    configured: true,
    known: true,
    allowed: distanceMiles <= radius,
    distance_miles: Number(distanceMiles.toFixed(1)),
    radius_miles: radius,
  });
});

router.delete("/enquiries/:id", requireAuth, requireTenant, requirePlanFeature("job_management"), requireRole("admin"), async (req: AuthenticatedRequest, res): Promise<void> => {
  const id = toSingleParam(req.params.id);

  let q = supabaseAdmin.from("enquiries").delete().eq("id", id);
  if (req.tenantId) q = q.eq("tenant_id", req.tenantId);
  const { error } = await q;
  if (error) { res.status(500).json({ error: error.message }); return; }

  await insertTenantAuditLog({
    tenantId: req.tenantId,
    actorId: req.userId,
    actorEmail: req.userEmail,
    actorRole: req.userRole,
    eventType: "enquiry_deleted",
    entityType: "enquiry",
    entityId: id,
  });

  res.sendStatus(204);
});

router.get("/enquiries/:id/notes", requireAuth, requireTenant, requirePlanFeature("job_management"), async (req: AuthenticatedRequest, res): Promise<void> => {
  const { id } = req.params;

  let q = supabaseAdmin
    .from("enquiry_notes")
    .select("*, author:profiles!enquiry_notes_author_id_fkey(full_name)")
    .eq("enquiry_id", id)
    .order("created_at", { ascending: true });

  if (req.tenantId) q = q.eq("tenant_id", req.tenantId);
  const { data, error } = await q;
  if (error) { res.status(500).json({ error: error.message }); return; }
  res.json(data || []);
});

router.post("/enquiries/:id/notes", requireAuth, requireTenant, requirePlanFeature("job_management"), requireRole("admin", "office_staff"), async (req: AuthenticatedRequest, res): Promise<void> => {
  const { id } = req.params;
  const { content } = req.body;

  if (!content || typeof content !== "string" || !content.trim()) {
    res.status(400).json({ error: "content is required" }); return;
  }

  let enqCheck = supabaseAdmin.from("enquiries").select("id").eq("id", id);
  if (req.tenantId) enqCheck = enqCheck.eq("tenant_id", req.tenantId);
  const { data: enqExists } = await enqCheck.single();
  if (!enqExists) { res.status(404).json({ error: "Enquiry not found" }); return; }

  const { data, error } = await supabaseAdmin
    .from("enquiry_notes")
    .insert({
      enquiry_id: id,
      tenant_id: req.tenantId,
      author_id: req.userId,
      content: content.trim(),
    })
    .select("*, author:profiles!enquiry_notes_author_id_fkey(full_name)")
    .single();

  if (error) { res.status(500).json({ error: error.message }); return; }
  res.status(201).json(data);
});

router.delete("/enquiries/:id/notes/:noteId", requireAuth, requireTenant, requirePlanFeature("job_management"), requireRole("admin", "office_staff", "super_admin"), async (req: AuthenticatedRequest, res): Promise<void> => {
  const { id, noteId } = req.params;

  let noteQ = supabaseAdmin.from("enquiry_notes").select("id, enquiry_id, author_id").eq("id", noteId).eq("enquiry_id", id);
  if (req.tenantId) noteQ = noteQ.eq("tenant_id", req.tenantId);
  const { data: note, error: noteErr } = await noteQ.single();
  if (noteErr || !note) { res.status(404).json({ error: "Note not found" }); return; }

  const isAdminRole = req.userRole === "admin" || req.userRole === "super_admin";
  if (!isAdminRole && note.author_id !== req.userId) {
    res.status(403).json({ error: "You can only delete your own notes" }); return;
  }

  const { data: attachedFiles } = await supabaseAdmin
    .from("files")
    .select("id")
    .eq("note_id", noteId)
    .eq("entity_type", "enquiry")
    .eq("entity_id", id);

  if (attachedFiles && attachedFiles.length > 0) {
    for (const file of attachedFiles) {
      await supabaseAdmin.from("files").delete().eq("id", file.id);
    }
  }

  const { error } = await supabaseAdmin.from("enquiry_notes").delete().eq("id", noteId);
  if (error) { res.status(500).json({ error: error.message }); return; }
  res.sendStatus(204);
});

router.post("/enquiries/:id/convert", requireAuth, requireTenant, requirePlanFeature("job_management"), requireRole("admin", "office_staff"), async (req: AuthenticatedRequest, res): Promise<void> => {
  const { id } = req.params;
  const { customer_id, new_customer, property_id, new_property, job_type, service_catalogue_id, priority, scheduled_date, scheduled_time, assigned_technician_id, description, visit_intent } = req.body;

  let enqQ = supabaseAdmin.from("enquiries").select("*").eq("id", id);
  if (req.tenantId) enqQ = enqQ.eq("tenant_id", req.tenantId);
  const { data: enquiry, error: enqErr } = await enqQ.single();
  if (enqErr || !enquiry) { res.status(404).json({ error: "Enquiry not found" }); return; }
  if (enquiry.status === "converted") { res.status(400).json({ error: "Enquiry already converted" }); return; }

  const ownershipChecks: { table: string; id: string }[] = [];
  if (customer_id) ownershipChecks.push({ table: "customers", id: customer_id });
  if (property_id) ownershipChecks.push({ table: "properties", id: property_id });
  if (assigned_technician_id) ownershipChecks.push({ table: "profiles", id: assigned_technician_id });

  if (ownershipChecks.length > 0) {
    const ownershipCheck = await verifyMultipleTenantOwnership(ownershipChecks, req.tenantId);
    if (!ownershipCheck.valid) {
      res.status(403).json({ error: `Invalid reference: ${ownershipCheck.failedTable} does not belong to your organisation` }); return;
    }
  }

  let resolvedServiceCatalogueId: string | null = typeof service_catalogue_id === "string" && service_catalogue_id ? service_catalogue_id : null;

  let resolvedJobType = validJobTypes.includes(job_type) ? job_type : "service";
  let estimatedDuration: number | null = null;

  if (resolvedServiceCatalogueId && req.tenantId) {
    const { data: svcRows } = await supabaseAdmin
      .from("service_catalogue")
      .select("id, name, is_active, booking_duration_minutes")
      .eq("id", resolvedServiceCatalogueId)
      .eq("tenant_id", req.tenantId)
      .limit(1);
    const svc = svcRows?.[0];
    if (!svc || svc.is_active === false) {
      res.status(403).json({ error: "Invalid reference: service_catalogue does not belong to your organisation" }); return;
    }
    resolvedJobType = "service";
    const duration = Number(svc.booking_duration_minutes);
    if (Number.isFinite(duration) && duration > 0) estimatedDuration = duration;
  }

  if (!customer_id && !new_customer) {
    res.status(400).json({ error: "Customer is required (provide customer_id or new_customer)" }); return;
  }
  if (!property_id && !new_property) {
    res.status(400).json({ error: "Property is required (provide property_id or new_property)" }); return;
  }

  const createdIds: { customer?: string; property?: string; job?: string } = {};

  try {
    const clash = await findTechnicianJobClash({
      tenantId: req.tenantId!,
      technicianId: assigned_technician_id || null,
      scheduledDate: scheduled_date || new Date().toISOString().slice(0, 10),
      scheduledTime: scheduled_time || null,
      estimatedDuration,
    });
    if (clash && req.body.allow_job_clash !== true) {
      sendTechnicianJobClash(res, clash);
      return;
    }

    let finalCustomerId = customer_id;
    if (new_customer && !customer_id) {
      const { first_name, last_name, phone, email } = new_customer;
      if (!first_name || !last_name) {
        res.status(400).json({ error: "Customer first_name and last_name required" }); return;
      }
      const normalizedEmail = typeof email === "string" ? email.trim().toLowerCase() : null;
      const normalizedPhone = typeof phone === "string" ? phone.trim() : null;
      let existingCustomerQ = supabaseAdmin
        .from("customers")
        .select("id")
        .eq("tenant_id", req.tenantId)
        .eq("is_active", true)
        .limit(1);

      if (normalizedEmail && normalizedPhone) {
        existingCustomerQ = existingCustomerQ.or(`email.eq.${normalizedEmail},phone.eq.${normalizedPhone}`);
      } else if (normalizedEmail) {
        existingCustomerQ = existingCustomerQ.eq("email", normalizedEmail);
      } else if (normalizedPhone) {
        existingCustomerQ = existingCustomerQ.eq("phone", normalizedPhone);
      }

      const { data: existingCustomer, error: existingCustomerErr } = await existingCustomerQ.maybeSingle();
      if (existingCustomerErr) throw new Error(`Customer lookup failed: ${existingCustomerErr.message}`);

      if (existingCustomer) {
        finalCustomerId = existingCustomer.id;
      } else {
        const { data: cust, error: custErr } = await supabaseAdmin
          .from("customers")
          .insert({ first_name, last_name, phone: normalizedPhone, email: normalizedEmail, tenant_id: req.tenantId })
          .select()
          .single();
        if (custErr) throw new Error(`Customer creation failed: ${custErr.message}`);
        finalCustomerId = cust.id;
        createdIds.customer = cust.id;
      }
    }

    let finalPropertyId = property_id;
    if (new_property && !property_id) {
      const { address_line1, city, postcode } = new_property;
      if (!address_line1 || !postcode) {
        res.status(400).json({ error: "Property address_line1 and postcode required" }); return;
      }
      const { data: prop, error: propErr } = await supabaseAdmin
        .from("properties")
        .insert({ customer_id: finalCustomerId, address_line1, city: city || null, postcode, tenant_id: req.tenantId })
        .select()
        .single();
      if (propErr) throw new Error(`Property creation failed: ${propErr.message}`);
      finalPropertyId = prop.id;
      createdIds.property = prop.id;
    }

    if (!finalCustomerId || !finalPropertyId) {
      res.status(400).json({ error: "Customer and property are required" }); return;
    }

    const [limits, jobsThisMonth] = await Promise.all([
      getEffectiveLimits(req.tenantId!),
      getJobsThisMonth(req.tenantId!),
    ]);

    if (limits.maxJobsPerMonth !== 9999 && jobsThisMonth >= limits.maxJobsPerMonth) {
      res.status(400).json({
        error: `You've reached your monthly limit of ${limits.maxJobsPerMonth} jobs. Purchase additional job capacity to create more jobs this month.`,
        code: "MAX_JOBS_REACHED",
      });
      return;
    }

    const validJobTypes = ["service", "breakdown", "installation", "inspection", "follow_up"];
    const validPriorities = ["low", "medium", "high", "urgent"];

    const { data: job, error: jobErr } = await supabaseAdmin
      .from("jobs")
      .insert({
        customer_id: finalCustomerId,
        property_id: finalPropertyId,
        job_type: resolvedJobType,
        service_catalogue_id: resolvedServiceCatalogueId,
        priority: validPriorities.includes(priority) ? priority : enquiry.priority || "medium",
        scheduled_date: scheduled_date || new Date().toISOString().split("T")[0],
        scheduled_time: scheduled_time || null,
        assigned_technician_id: assigned_technician_id || null,
        estimated_duration: scheduled_time ? estimatedDuration : null,
        visit_intent: visit_intent === "estimate" ? "estimate" : "standard",
        description: description || enquiry.description || null,
        status: "scheduled",
        tenant_id: req.tenantId,
      })
      .select()
      .single();

    if (jobErr) throw new Error(`Job creation failed: ${jobErr.message}`);
    createdIds.job = job.id;

    const { error: updateErr, count: updateCount } = await supabaseAdmin
      .from("enquiries")
      .update({ status: "converted", linked_customer_id: finalCustomerId, linked_job_id: job.id })
      .eq("id", id)
      .eq("tenant_id", req.tenantId);

    if (updateErr || updateCount === 0) {
      throw new Error("Failed to mark enquiry as converted");
    }

    if (job.assigned_technician_id) {
      void notifyUsersForEvent({
        tenantId: req.tenantId!,
        eventType: "assignment_changes",
        title: "New Job Assignment",
        body: `You were assigned job ${job.job_ref || job.id}.`,
        url: `/jobs/${job.id}`,
        eventKey: `job_assigned:${job.id}:${job.assigned_technician_id}`,
        targetUserIds: [job.assigned_technician_id],
        data: { jobId: job.id },
      }).catch((err) => console.error("[push-events] enquiry conversion assignment failed:", err));
    }

    res.status(201).json({ enquiry_id: id, job_id: job.id, customer_id: finalCustomerId, property_id: finalPropertyId });
  } catch (err) {
    if (createdIds.job) await supabaseAdmin.from("jobs").delete().eq("id", createdIds.job);
    if (createdIds.property) await supabaseAdmin.from("properties").delete().eq("id", createdIds.property);
    if (createdIds.customer) await supabaseAdmin.from("customers").delete().eq("id", createdIds.customer);
    res.status(500).json({ error: err instanceof Error ? err.message : "Conversion failed" }); return;
  }
});

router.get("/enquiries-count", requireAuth, requireTenant, requirePlanFeature("job_management"), async (req: AuthenticatedRequest, res): Promise<void> => {
  let q = supabaseAdmin
    .from("enquiries")
    .select("id", { count: "exact", head: true })
    .in("status", ["new", "contacted", "quoted"]);

  if (req.tenantId) q = q.eq("tenant_id", req.tenantId);
  const { count, error } = await q;
  if (error) { res.status(500).json({ error: error.message }); return; }
  res.json({ count: count || 0 });
});

router.get("/enquiries-analytics", requireAuth, requireTenant, requirePlanFeature("job_management"), async (req: AuthenticatedRequest, res): Promise<void> => {
  const tenantId = req.tenantId!;

  let rowsQ = supabaseAdmin
    .from("enquiries")
    .select("status, source, created_at")
    .eq("tenant_id", tenantId)
    .order("created_at", { ascending: false })
    .limit(5000);
  const { data: rows, error } = await rowsQ as { data: Array<{ status: string | null; source: string | null; created_at: string }> | null; error: unknown };
  if (error) { res.status(500).json({ error: (error as { message?: string }).message || "Failed" }); return; }

  const byStatus: Record<string, number> = { new: 0, contacted: 0, quoted: 0, converted: 0, lost: 0 };
  const bySourceMap: Record<string, number> = {};
  const now = new Date();
  const monthStart = new Date(now.getFullYear(), now.getMonth(), 1).getTime();
  let thisMonth = 0;

  for (const r of rows || []) {
    const status = String(r.status || "new");
    if (byStatus[status] === undefined) byStatus[status] = 0;
    byStatus[status] += 1;
    const source = String(r.source || "other");
    bySourceMap[source] = (bySourceMap[source] || 0) + 1;
    if (new Date(r.created_at).getTime() >= monthStart) thisMonth += 1;
  }

  const total = (rows || []).length;
  const decided = byStatus.converted + byStatus.lost;
  const conversionRate = decided > 0 ? Math.round((byStatus.converted / decided) * 100) : 0;
  const bySource = Object.entries(bySourceMap)
    .map(([source, count]) => ({ source, count }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 8);

  const { count: spamCount } = await supabaseAdmin
    .from("website_form_submissions")
    .select("id", { count: "exact", head: true })
    .eq("tenant_id", tenantId)
    .eq("status", "spam");

  res.json({
    total,
    this_month: thisMonth,
    by_status: byStatus,
    by_source: bySource,
    conversion_rate: conversionRate,
    spam_caught: spamCount || 0,
  });
});

export default router;
