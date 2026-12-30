import { Router, type IRouter, type RequestHandler } from "express";
import { supabaseAdmin } from "../lib/supabase";
import { requireAuth, requireRole, requireTenant, requirePlanFeature, getTenantFeatures, type AuthenticatedRequest } from "../middlewares/auth";
import { verifyMultipleTenantOwnership } from "../lib/tenant-validation";
import { jobBillingLock } from "../middlewares/job-billing-lock";
import { getEffectiveLimits, getJobsThisMonth } from "../lib/tenant-limits";
import crypto from "crypto";

const SINGLETON_ID = "default";
const BUSINESS_TIMEZONE = "Europe/London";
import {
  ListJobsQueryParams,
  ListJobsResponse,
  CreateJobBody,
  GetJobParams,
  GetJobResponse,
  UpdateJobParams,
  UpdateJobBody,
  UpdateJobResponse,
  DeleteJobParams,
} from "@workspace/api-zod";
import {
  generateUniversalCSV,
  generateQuickBooksIIF,
  generateXeroCSV,
  generateSageCSV,
  generateInvoiceNumber,
  type InvoiceData,
  type InvoiceLineItem,
} from "../lib/invoice-export";
import { isCcAdminRequested, sendJobFormsEmail, sendJobConfirmationEmail, sendSimpleNotification, type EmailAttachment, type EmailCompanyDetails, type JobConfirmationDetails } from "../lib/email";
import { parseEmailAttachments } from "../lib/email-attachments";
import { generateFormPdf, type PdfCompanySettings } from "../lib/pdf-forms";
import { invalidateCalendarCache } from "./calendar";
import { isAssignedToJob } from "../lib/job-assignment";
import { invalidateHomepageCache } from "./homepage";
import { finishFollowUpsForJob } from "../lib/follow-up-completion";
import { notifyUsersForEvent } from "../lib/push-events";
import { findTechnicianLeaveConflict, sendTechnicianLeaveConflict } from "../lib/technician-leave-conflicts";
import { findTechnicianJobClash, sendTechnicianJobClash } from "../lib/technician-job-clashes";
import { requireTenantInvoicing } from "../middlewares/require-tenant-invoicing";
import { generateInvoicePdf } from "../lib/invoice-pdf";
import { buildPdfData } from "../lib/invoice-pdf-data";
import { getPropertyTenantContacts } from "../lib/property-tenants";
import { getFormFuelType } from "../lib/service-record-pdf-fuel";
import { resolveJobTechnician } from "../lib/assignable-technician";
import { queueGoogleCalendarJobSync } from "../lib/google-calendar";

const router: IRouter = Router();
const requireEditableBilling = jobBillingLock(supabaseAdmin);

export function buildJobConfirmationRecipients(options: {
  customerName: string;
  customerEmail?: string | null;
  overrideEmail?: string | null;
  tenantName?: string | null;
  tenantEmail?: string | null;
  tenantContacts?: Array<{ name?: string; email?: string; phone?: string }>;
}): Array<{ email: string; name: string; role: "landlord" | "tenant" }> {
  const recipients = new Map<string, { email: string; name: string; role: "landlord" | "tenant" }>();
  const primaryEmail = String(options.overrideEmail || options.customerEmail || "").trim();
  if (primaryEmail) {
    recipients.set(primaryEmail.toLowerCase(), {
      email: primaryEmail,
      name: options.customerName || "Customer",
      role: "landlord",
    });
  }
  const tenantEmail = String(options.tenantEmail || "").trim();
  if (tenantEmail && !recipients.has(tenantEmail.toLowerCase())) {
    recipients.set(tenantEmail.toLowerCase(), {
      email: tenantEmail,
      name: String(options.tenantName || "").trim() || "Tenant",
      role: "tenant",
    });
  }
  for (const contact of options.tenantContacts || []) {
    const email = String(contact.email || "").trim();
    if (!email || recipients.has(email.toLowerCase())) continue;
    recipients.set(email.toLowerCase(), {
      email,
      name: String(contact.name || "").trim() || "Tenant",
      role: "tenant",
    });
  }
  return Array.from(recipients.values());
}

interface SupabaseJobRow {
  id: string;
  customer_id: string;
  property_id: string;
  appliance_id: string | null;
  assigned_technician_id: string | null;
  job_type: string;
  job_type_id: number | null;
  service_catalogue_id: string | null;
  visit_intent?: "standard" | "estimate" | null;
  fuel_category: string | null;
  status: string;
  priority: string;
  description: string | null;
  notes?: string | null;
  scheduled_date: string;
  scheduled_end_date: string | null;
  scheduled_time: string | null;
  estimated_duration: number | null;
  all_day?: boolean | null;
  arrival_time: string | null;
  departure_time: string | null;
  customer_confirmation_status?: "pending" | "confirmed" | "change_requested" | null;
  customer_confirmed_at?: string | null;
  customer_change_requested_at?: string | null;
  is_active: boolean;
  created_at: string;
  updated_at: string;
  customers?: { first_name: string; last_name: string; business_name?: string | null; is_active?: boolean | null } | null;
  properties?: { address_line1: string; latitude?: number | null; longitude?: number | null; postcode?: string | null } | null;
  profiles?: { full_name: string } | null;
}


router.get("/jobs/:id/appliances", requireAuth, requireTenant, requirePlanFeature("job_management"), async (req: AuthenticatedRequest, res): Promise<void> => {
  const params = GetJobParams.safeParse(req.params);
  if (!params.success) { res.status(400).json({ error: params.error.message }); return; }

  let jobQ = supabaseAdmin.from("jobs").select("id, property_id, appliance_id").eq("id", params.data.id);
  if (req.tenantId) jobQ = jobQ.eq("tenant_id", req.tenantId);
  const { data: job } = await jobQ.single();
  if (!job) { res.status(404).json({ error: "Job not found" }); return; }

  let appliancesQ = supabaseAdmin.from("appliances").select("*").eq("property_id", job.property_id).eq("is_active", true).order("created_at", { ascending: true });
  if (req.tenantId) appliancesQ = appliancesQ.eq("tenant_id", req.tenantId);
  const { data: appliances, error: appliancesError } = await appliancesQ;
  if (appliancesError) { res.status(500).json({ error: appliancesError.message }); return; }

  let assignmentsQ = supabaseAdmin.from("job_appliances").select("appliance_id").eq("job_id", params.data.id);
  if (req.tenantId) assignmentsQ = assignmentsQ.eq("tenant_id", req.tenantId);
  const { data: assignments, error: assignmentsError } = await assignmentsQ;
  if (assignmentsError) { res.status(500).json({ error: assignmentsError.message }); return; }
  let recordsQ = supabaseAdmin.from("service_records").select("appliance_id").eq("job_id", params.data.id);
  if (req.tenantId) recordsQ = recordsQ.eq("tenant_id", req.tenantId);
  const { data: records, error: recordsError } = await recordsQ;
  if (recordsError) { res.status(500).json({ error: recordsError.message }); return; }

  const historicalIds = new Set<string>([
    ...((assignments || []).map((row) => row.appliance_id as string)),
    ...((records || []).map((row) => row.appliance_id).filter((id): id is string => typeof id === "string")),
    ...(job.appliance_id ? [job.appliance_id as string] : []),
  ]);
  const missingIds = [...historicalIds].filter((id) => !(appliances || []).some((appliance) => appliance.id === id));
  let historicalAppliances: typeof appliances = [];
  if (missingIds.length > 0) {
    let historicalQ = supabaseAdmin.from("appliances").select("*").in("id", missingIds);
    if (req.tenantId) historicalQ = historicalQ.eq("tenant_id", req.tenantId);
    const { data, error } = await historicalQ;
    if (error) { res.status(500).json({ error: error.message }); return; }
    historicalAppliances = data;
  }
  const allAppliances = [...(appliances || []), ...(historicalAppliances || [])];
  const assignedIds = assignments && assignments.length > 0
    ? new Set(assignments.map((row) => row.appliance_id))
    : new Set(allAppliances.map((appliance) => appliance.id));

  res.json(allAppliances.map((appliance) => ({
    ...appliance,
    assigned: assignedIds.has(appliance.id),
    linked: appliance.id === job.appliance_id,
  })));
});

router.put("/jobs/:id/appliances", requireAuth, requireTenant, requireRole("admin", "office_staff"), requirePlanFeature("job_management"), async (req: AuthenticatedRequest, res): Promise<void> => {
  const params = GetJobParams.safeParse(req.params);
  if (!params.success) { res.status(400).json({ error: params.error.message }); return; }
  const applianceIds = Array.isArray(req.body?.appliance_ids) ? req.body.appliance_ids : null;
  if (!applianceIds || applianceIds.some((value: unknown) => typeof value !== "string" || !/^[0-9a-f-]{36}$/i.test(value))) {
    res.status(400).json({ error: "appliance_ids must be an array of UUIDs" }); return;
  }

  let jobQ = supabaseAdmin.from("jobs").select("id, property_id, appliance_id").eq("id", params.data.id);
  if (req.tenantId) jobQ = jobQ.eq("tenant_id", req.tenantId);
  const { data: job } = await jobQ.single();
  if (!job) { res.status(404).json({ error: "Job not found" }); return; }

  let previousQ = supabaseAdmin.from("job_appliances").select("appliance_id").eq("job_id", params.data.id);
  if (req.tenantId) previousQ = previousQ.eq("tenant_id", req.tenantId);
  const { data: previous, error: previousError } = await previousQ;
  if (previousError) { res.status(500).json({ error: previousError.message }); return; }
  let recordsQ = supabaseAdmin.from("service_records").select("appliance_id").eq("job_id", params.data.id);
  if (req.tenantId) recordsQ = recordsQ.eq("tenant_id", req.tenantId);
  const { data: records, error: recordsError } = await recordsQ;
  if (recordsError) { res.status(500).json({ error: recordsError.message }); return; }
  const historicalIds = new Set([
    ...(previous || []).map((row) => row.appliance_id),
    ...(records || []).map((row) => row.appliance_id),
    job.appliance_id,
  ]);
  const newIds = [...new Set(applianceIds.filter((id: string) => !historicalIds.has(id)))];
  let appliancesQ = supabaseAdmin.from("appliances").select("id").eq("property_id", job.property_id).in("id", newIds);
  if (req.tenantId) appliancesQ = appliancesQ.eq("tenant_id", req.tenantId);
  const { data: validAppliances, error: appliancesError } = newIds.length ? await appliancesQ : { data: [], error: null };
  if (appliancesError) { res.status(500).json({ error: appliancesError.message }); return; }
  if ((validAppliances || []).length !== newIds.length) {
    res.status(400).json({ error: "Every appliance must belong to this job's property" }); return;
  }

  let deleteQ = supabaseAdmin.from("job_appliances").delete().eq("job_id", params.data.id);
  if (req.tenantId) deleteQ = deleteQ.eq("tenant_id", req.tenantId);
  const { error: deleteError } = await deleteQ;
  if (deleteError) { res.status(500).json({ error: deleteError.message }); return; }
  if (applianceIds.length > 0) {
    const { error: insertError } = await supabaseAdmin.from("job_appliances").insert(applianceIds.map((appliance_id: string) => ({ tenant_id: req.tenantId, job_id: params.data.id, appliance_id })));
    if (insertError) { res.status(500).json({ error: insertError.message }); return; }
  }
  res.json({ success: true, appliance_ids: applianceIds });
});
type ServiceCatalogueRow = {
  id: string;
  name: string;
  is_active: boolean;
  booking_duration_minutes?: number | null;
};

type ServiceJobForApplianceSync = {
  appliance_id: string | null;
  property_id: string;
  job_type: string;
  status: string;
  scheduled_date: string;
};

async function syncApplianceServiceDates(tenantId: string, job: ServiceJobForApplianceSync): Promise<void> {
  if (!job.appliance_id || job.job_type !== "service") return;
  // next_service_due is only set from a completed service record (see service-records.ts)
  // or a manual edit — a merely scheduled visit must not overwrite it.
  if (job.status !== "completed") return;

  await supabaseAdmin
    .from("appliances")
    .update({ last_service_date: job.scheduled_date })
    .eq("id", job.appliance_id)
    .eq("property_id", job.property_id)
    .eq("tenant_id", tenantId);
}

async function getActiveServiceCatalogueById(tenantId: string, serviceCatalogueId: string): Promise<ServiceCatalogueRow | null> {
  const { data } = await supabaseAdmin
    .from("service_catalogue")
    .select("id, name, is_active, booking_duration_minutes")
    .eq("id", serviceCatalogueId)
    .eq("tenant_id", tenantId)
    .single();

  if (!data || data.is_active === false) return null;
  return data as ServiceCatalogueRow;
}

async function verifyTechnicianOwnership(
  jobId: string,
  userId: string | undefined,
  tenantId: string | undefined | null,
): Promise<boolean> {
  return isAssignedToJob(jobId, userId, tenantId);
}

async function enrichJobsWithTypeNames(
  jobs: SupabaseJobRow[]
): Promise<(SupabaseJobRow & { job_type_name: string | null })[]> {
  if (!jobs.length) return jobs.map((j) => ({ ...j, job_type_name: null }));

  const serviceIds = [...new Set(jobs.map((j) => j.service_catalogue_id).filter((id): id is string => !!id))];
  if (!serviceIds.length) return jobs.map((j) => ({ ...j, job_type_name: j.job_type?.replace(/_/g, " ") ?? null }));

  const { data: services } = await supabaseAdmin
    .from("service_catalogue")
    .select("id, name")
    .in("id", serviceIds);

  const serviceMap = new Map((services || []).map((s: { id: string; name: string }) => [s.id, s.name]));

  return jobs.map((j) => ({
    ...j,
    job_type_name: (j.service_catalogue_id ? (serviceMap.get(j.service_catalogue_id) ?? null) : null) ?? (j.job_type?.replace(/_/g, " ") ?? null),
  }));
}

const VALID_JOB_TYPE_ENUMS = new Set(["service", "breakdown", "installation", "inspection", "follow_up"]);

function parseVisitIntent(value: unknown): "standard" | "estimate" | null {
  if (value === undefined || value === null || value === "") return null;
  if (value === "standard" || value === "estimate") return value;
  return null;
}

function toSingleParam(value: string | string[] | undefined): string {
  if (Array.isArray(value)) return value[0] || "";
  return value || "";
}

function deriveJobTypeEnum(
  category: string,
  slug: string
): "service" | "breakdown" | "installation" | "inspection" | "follow_up" {
  if (VALID_JOB_TYPE_ENUMS.has(category)) {
    return category as "service" | "breakdown" | "installation" | "inspection" | "follow_up";
  }
  const s = slug.toLowerCase();
  if (s.includes("follow")) return "follow_up";
  if (s.includes("install")) return "installation";
  if (s.includes("inspect")) return "inspection";
  if (s.includes("breakdown") || s.includes("repair") || s.includes("emergency")) return "breakdown";
  return "service";
}

type CustomerConfirmationAction = "confirm" | "request_change";

function escHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function hashConfirmationToken(token: string): string {
  return crypto.createHash("sha256").update(token).digest("hex");
}

function buildConfirmationActionUrl(token: string, action: CustomerConfirmationAction): string {
  const appUrl = (process.env.APP_URL || "https://www.tradeworkdesk.co.uk").replace(/\/+$/, "");
  return `${appUrl}/api/jobs/confirmation/respond?token=${encodeURIComponent(token)}&action=${encodeURIComponent(action)}`;
}

function renderConfirmationResponsePage(opts: {
  title: string;
  message: string;
  status: "success" | "warning" | "error";
  companyName?: string | null;
}): string {
  const colors = opts.status === "success"
    ? { bg: "#ecfdf5", border: "#34d399", text: "#065f46" }
    : opts.status === "warning"
      ? { bg: "#fffbeb", border: "#f59e0b", text: "#92400e" }
      : { bg: "#fef2f2", border: "#f87171", text: "#991b1b" };
  const companyLabel = opts.companyName ? ` for ${escHtml(opts.companyName)}` : "";
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>${escHtml(opts.title)}</title>
    <style>
      body { margin: 0; background: #f8fafc; color: #0f172a; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; }
      .wrap { max-width: 680px; margin: 32px auto; padding: 0 16px; }
      .card { background: white; border: 1px solid #e2e8f0; border-radius: 12px; padding: 24px; box-shadow: 0 8px 22px rgba(15, 23, 42, 0.08); }
      .status { border-left: 4px solid ${colors.border}; background: ${colors.bg}; color: ${colors.text}; border-radius: 8px; padding: 14px 16px; margin-bottom: 16px; }
      h1 { margin: 0 0 10px; font-size: 22px; }
      p { margin: 0 0 12px; line-height: 1.55; }
      .muted { color: #64748b; font-size: 13px; margin-top: 18px; }
    </style>
  </head>
  <body>
    <main class="wrap">
      <section class="card">
        <h1>${escHtml(opts.title)}</h1>
        <div class="status">${escHtml(opts.message)}</div>
        <p>Your response has been recorded${companyLabel}. If you need anything else, please reply to the original email.</p>
        <p class="muted">Customer portal access is invite-only and managed by your service provider.</p>
      </section>
    </main>
  </body>
</html>`;
}

function buildJobConfirmationEmailBodyText(opts: {
  customerName: string;
  companyName: string;
  jobRef: string;
  jobTypeName: string;
  scheduledDate: string;
  scheduledTime?: string | null;
  jobDurationMinutes?: number | null;
  propertyAddress?: string | null;
  description?: string | null;
  personalMessage?: string | null;
  confirmUrl?: string;
  requestChangeUrl?: string;
}): string {
  const isAllDay = opts.jobDurationMinutes == null;
  const durationMinutes = Number(opts.jobDurationMinutes ?? 0);
  const durationLabel = isAllDay
    ? "All day"
    : Number.isFinite(durationMinutes) && durationMinutes > 0
    ? (durationMinutes % 60 === 0
      ? `${durationMinutes / 60} hour${durationMinutes / 60 === 1 ? "" : "s"}`
      : `${Math.floor(durationMinutes / 60)}h ${durationMinutes % 60}m`)
    : null;
  const scheduledLabel = isAllDay
    ? `${opts.scheduledDate} (All day)`
    : `${opts.scheduledDate}${opts.scheduledTime ? ` at ${opts.scheduledTime}` : ""}`;

  const lines = [
    `Dear ${opts.customerName},`,
    "",
    `Your appointment with ${opts.companyName} has been confirmed.`,
    ...(opts.personalMessage?.trim() ? ["", opts.personalMessage.trim()] : []),
    "",
    `Reference: ${opts.jobRef}`,
    `Job type: ${opts.jobTypeName}`,
    `Scheduled date: ${scheduledLabel}`,
    ...(durationLabel ? [`Job duration: ${durationLabel}`] : []),
  ];

  if (opts.propertyAddress) {
    lines.push(`Address: ${opts.propertyAddress}`);
  }

  if (opts.description) {
    lines.push("");
    lines.push("Job details:");
    lines.push(opts.description);
  }

  if (opts.confirmUrl || opts.requestChangeUrl) {
    lines.push("");
    lines.push("Please let us know if this appointment still works for you:");
    if (opts.confirmUrl) lines.push(`Confirm appointment: ${opts.confirmUrl}`);
    if (opts.requestChangeUrl) lines.push(`Request a date change: ${opts.requestChangeUrl}`);
  }

  lines.push("", `Kind regards,`, opts.companyName);
  return lines.join("\n");
}

router.get("/jobs/confirmation/respond", async (req, res): Promise<void> => {
  const token = typeof req.query.token === "string" ? req.query.token.trim() : "";
  const action = typeof req.query.action === "string" ? req.query.action.trim() : "";

  if (!token || (action !== "confirm" && action !== "request_change")) {
    res.status(400).send(renderConfirmationResponsePage({
      title: "Invalid confirmation link",
      message: "This link is missing required information.",
      status: "error",
    }));
    return;
  }

  const tokenHash = hashConfirmationToken(token);
  const { data: responseRow, error: responseErr } = await supabaseAdmin
    .from("job_confirmation_responses")
    .select("id, tenant_id, job_id, sent_to_email, status, token_expires_at, responded_at, jobs(job_ref, scheduled_date, scheduled_time, estimated_duration, customers(first_name, last_name), properties(address_line1, address_line2, city, county, postcode)), tenants(company_name)")
    .eq("token_hash", tokenHash)
    .maybeSingle();

  if (responseErr || !responseRow) {
    res.status(404).send(renderConfirmationResponsePage({
      title: "Confirmation link not found",
      message: "This confirmation link is invalid or has already been replaced.",
      status: "error",
    }));
    return;
  }

  const tenantName = (responseRow as { tenants?: { company_name?: string | null } | null }).tenants?.company_name ?? null;
  const expiresAt = new Date((responseRow as { token_expires_at: string }).token_expires_at).getTime();
  if (Number.isNaN(expiresAt) || expiresAt < Date.now()) {
    res.status(410).send(renderConfirmationResponsePage({
      title: "Confirmation link expired",
      message: "This link has expired. Please contact your service provider if you still need to respond.",
      status: "warning",
      companyName: tenantName,
    }));
    return;
  }

  const nextStatus = action === "confirm" ? "confirmed" : "change_requested";
  const currentStatus = (responseRow as { status: string }).status;

  if (currentStatus === nextStatus) {
    res.status(200).send(renderConfirmationResponsePage({
      title: action === "confirm" ? "Appointment already confirmed" : "Change request already received",
      message: action === "confirm" ? "You have already confirmed this appointment." : "Your request to change this appointment was already submitted.",
      status: "success",
      companyName: tenantName,
    }));
    return;
  }

  const nowIso = new Date().toISOString();
  const { error: updateErr } = await supabaseAdmin
    .from("job_confirmation_responses")
    .update({ status: nextStatus, responded_at: nowIso, responded_via: "email_link", updated_at: nowIso })
    .eq("id", (responseRow as { id: string }).id);

  if (updateErr) {
    res.status(500).send(renderConfirmationResponsePage({
      title: "Unable to record response",
      message: "We could not save your response right now. Please try again later.",
      status: "error",
      companyName: tenantName,
    }));
    return;
  }

  const jobId = (responseRow as { job_id: string }).job_id;
  if (nextStatus === "confirmed") {
    await supabaseAdmin
      .from("jobs")
      .update({
        customer_confirmation_status: "confirmed",
        customer_confirmed_at: nowIso,
        customer_change_requested_at: null,
        updated_at: nowIso,
      })
      .eq("id", jobId);
  } else {
    await supabaseAdmin
      .from("jobs")
      .update({
        customer_confirmation_status: "change_requested",
        customer_change_requested_at: nowIso,
        customer_confirmed_at: null,
        updated_at: nowIso,
      })
      .eq("id", jobId);
  }

  const confirmedJob = (responseRow as {
    jobs?: {
      job_ref?: string | null;
      scheduled_date?: string | null;
      scheduled_time?: string | null;
      estimated_duration?: number | null;
      customers?: { first_name?: string | null; last_name?: string | null } | null;
      properties?: { address_line1?: string | null; address_line2?: string | null; city?: string | null; county?: string | null; postcode?: string | null } | null;
    } | null;
  }).jobs;
  const jobRef = confirmedJob?.job_ref || jobId.slice(0, 8).toUpperCase();
  const respondingEmail = String((responseRow as { sent_to_email?: string }).sent_to_email || "").trim();
  const tenantId = (responseRow as { tenant_id: string }).tenant_id;
  if (nextStatus === "confirmed") {
    const [{ data: companySettings }, { data: adminProfiles }] = await Promise.all([
      supabaseAdmin
        .from("company_settings")
        .select("name, trading_name, email, email_reply_to, email_from_name, notification_emails")
        .eq("tenant_id", tenantId)
        .eq("singleton_id", "default")
        .maybeSingle(),
      supabaseAdmin
        .from("profiles")
        .select("email, role, is_active")
        .eq("tenant_id", tenantId)
        .in("role", ["admin", "office_staff"]),
    ]);
    const settings = companySettings as Record<string, unknown> | null;
    const configuredRecipients = Array.isArray(settings?.notification_emails)
      ? settings.notification_emails.filter((email): email is string => typeof email === "string")
      : [];
    const profileRecipients = (adminProfiles ?? [])
      .filter((profile) => profile.is_active !== false && typeof profile.email === "string")
      .map((profile) => profile.email as string);
    const adminRecipients = Array.from(new Set([...configuredRecipients, ...profileRecipients].map((email) => email.trim().toLowerCase()).filter(Boolean)));
    const companyName = String(settings?.name || settings?.trading_name || tenantName || "Your Service Provider");
    const customerName = [confirmedJob?.customers?.first_name, confirmedJob?.customers?.last_name].filter(Boolean).join(" ") || "Customer";
    const address = [
      confirmedJob?.properties?.address_line1,
      confirmedJob?.properties?.address_line2,
      confirmedJob?.properties?.city,
      confirmedJob?.properties?.county,
      confirmedJob?.properties?.postcode,
    ].filter(Boolean).join(", ") || "Address not available";
    const scheduledDate = confirmedJob?.scheduled_date
      ? new Date(`${confirmedJob.scheduled_date}T00:00:00`).toLocaleDateString("en-GB", { dateStyle: "full" })
      : "Date not available";
    const scheduledTime = confirmedJob?.scheduled_time
      ? confirmedJob.scheduled_time.slice(0, 5)
      : (confirmedJob?.estimated_duration == null ? "All day" : "Time not set");
    const notificationBody = [
      `Appointment ${jobRef} confirmed by ${respondingEmail || customerName}.`,
      "",
      `Customer: ${customerName}`,
      ...(respondingEmail ? [`Responding recipient: ${respondingEmail}`] : []),
      `Address: ${address}`,
      `Appointment: ${scheduledDate} at ${scheduledTime}`,
      "",
      `Confirmed at: ${new Date(nowIso).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" })}`,
      "",
      `View appointment: ${(process.env.APP_URL || "https://www.tradeworkdesk.co.uk").replace(/\/+$/, "")}/jobs/${jobId}`,
    ].join("\n");
    await Promise.allSettled(adminRecipients.map((recipient) => sendSimpleNotification(
      recipient,
      `${companyName} — Appointment confirmed (${jobRef})`,
      notificationBody,
      {
        tenantId,
        emailType: "job_confirmation_response",
        companyDetails: {
          name: (settings?.name as string | null) || null,
          trading_name: (settings?.trading_name as string | null) || null,
          email: (settings?.email as string | null) || null,
          email_reply_to: (settings?.email_reply_to as string | null) || null,
          email_from_name: (settings?.email_from_name as string | null) || null,
        },
      },
    ).catch((err) => console.error(`[jobs] confirmation email notification failed for ${recipient}:`, err))));
  }
  void notifyUsersForEvent({
    tenantId,
    eventType: "customer_communications",
    title: nextStatus === "confirmed" ? "Appointment confirmed" : "Appointment change requested",
    body: nextStatus === "confirmed"
      ? `${respondingEmail || "A recipient"} confirmed appointment ${jobRef}.`
      : `${respondingEmail || "A recipient"} requested a date change for ${jobRef}.`,
    url: `/jobs/${jobId}`,
    eventKey: `job_confirmation_response:${(responseRow as { id: string }).id}:${nextStatus}`,
    targetRoles: ["admin", "office_staff"],
    data: { jobId, customerConfirmationStatus: nextStatus },
  }).catch((err) => console.error("[jobs] confirmation response notification failed:", err));

  res.status(200).send(renderConfirmationResponsePage({
    title: nextStatus === "confirmed" ? "Appointment confirmed" : "Change request received",
    message: nextStatus === "confirmed"
      ? "Thanks - your appointment has been confirmed."
      : "Thanks - your request to change this appointment has been sent.",
    status: "success",
    companyName: tenantName,
  }));
});

export function buildJobFormsEmailBodyText(opts: {
  customerName: string;
  companyName: string;
  jobRef: string;
  formsIncluded: string[];
  photosAttached: number;
  invoiceNumber?: string;
  uploadedFileNames?: string[];
  customerMessage?: string | null;
}): string {
  const lines = [
    `Dear ${opts.customerName},`,
    "",
    opts.formsIncluded.length > 0 || opts.photosAttached > 0 || opts.invoiceNumber || opts.uploadedFileNames?.length
      ? `Please find attached documentation for job ${opts.jobRef}.`
      : `Please see the message below for job ${opts.jobRef}.`,
  ];

  if (opts.formsIncluded.length > 0) {
    lines.push("", "Forms attached:", ...opts.formsIncluded.map((label) => `- ${label}`));
  }

  if (opts.photosAttached > 0) {
    lines.push("", `Photos attached: ${opts.photosAttached}`);
  }
  if (opts.invoiceNumber) {
    lines.push("", `Invoice attached: ${opts.invoiceNumber}`);
  }
  if (opts.uploadedFileNames?.length) {
    lines.push("", "Files attached:", ...opts.uploadedFileNames.map(name => `- ${name}`));
  }

  if (opts.customerMessage && opts.customerMessage.trim().length > 0) {
    lines.push("", "Message from your engineer:", opts.customerMessage.trim());
  }

  lines.push("", `Kind regards,`, opts.companyName);
  return lines.join("\n");
}

export function validateJobEmailSendRequest(params: {
  to?: string;
  cc?: string;
  forms?: Array<{ form_type: string; form_id: string }>;
  photo_ids?: string[];
  invoice_id?: string;
  customer_message?: string;
  hasUploadedFiles?: boolean;
}): { ok: true } | { ok: false; error: string } {
  const hasForms = params.forms && Array.isArray(params.forms) && params.forms.length > 0;
  const hasPhotos = params.photo_ids && Array.isArray(params.photo_ids) && params.photo_ids.length > 0;
  const trimmedCustomerMessage = params.customer_message?.trim() || "";

  if (params.invoice_id !== undefined && (typeof params.invoice_id !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(params.invoice_id))) {
    return { ok: false, error: "invoice_id must be a valid UUID" };
  }
  if (!params.to) {
    return { ok: false, error: "to (email) is required" };
  }
  if (!hasForms && !hasPhotos && !params.invoice_id && !params.hasUploadedFiles && !trimmedCustomerMessage) {
    return { ok: false, error: "to (email) and at least one attachment or a message are required" };
  }

  const emailRe = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  if (!emailRe.test(params.to)) {
    return { ok: false, error: "Invalid recipient email address" };
  }
  if (params.cc && !emailRe.test(params.cc)) {
    return { ok: false, error: "Invalid CC email address" };
  }
  if (trimmedCustomerMessage.length > 2000) {
    return { ok: false, error: "customer_message must be 2000 characters or fewer" };
  }

  if (hasForms) {
    for (const f of params.forms!) {
      if (!f.form_type || !f.form_id) {
        return { ok: false, error: "Each form entry must have form_type and form_id" };
      }
    }
  }

  return { ok: true };
}

const jobsListCache = new Map<string, { data: unknown; ts: number }>();
const JOBS_CACHE_TTL_MS = 30_000;

export function invalidateJobsCache(tenantId?: string | null) {
  if (!tenantId) { jobsListCache.clear(); return; }
  for (const key of jobsListCache.keys()) {
    if (key.startsWith(`${tenantId}:`)) jobsListCache.delete(key);
  }
}

router.get("/jobs", requireAuth, requireTenant, requirePlanFeature("job_management"), async (req: AuthenticatedRequest, res): Promise<void> => {
  const query = ListJobsQueryParams.safeParse(req.query);

  const limit = Math.min(query.success && query.data.limit ? query.data.limit : 50, 500);
  const page = query.success && query.data.page ? query.data.page : 1;
  const offset = (page - 1) * limit;
  const searchTerm = query.success ? query.data.search : undefined;
  const customerScoped = query.success && !!query.data.customer_id;

  let countQ = supabaseAdmin
    .from("jobs")
    .select("id", { count: "exact", head: true })
    .eq("is_active", true);

  let q = supabaseAdmin
    .from("jobs")
    .select("id, job_ref, customer_id, property_id, appliance_id, assigned_technician_id, job_type, job_type_id, service_catalogue_id, visit_intent, fuel_category, status, priority, description, scheduled_date, scheduled_end_date, scheduled_time, estimated_duration, arrival_time, departure_time, customer_confirmation_status, customer_confirmed_at, customer_change_requested_at, is_active, created_at, updated_at, tenant_id, customers(first_name, last_name, business_name, is_active), properties(address_line1, address_line2, city, county, postcode, latitude, longitude), profiles(full_name)")
    .eq("is_active", true)
    .range(offset, offset + limit - 1);

  if (req.tenantId) {
    q = q.eq("tenant_id", req.tenantId);
    countQ = countQ.eq("tenant_id", req.tenantId);
  }

  if (query.success) {
    if (query.data.status) { q = q.eq("status", query.data.status); countQ = countQ.eq("status", query.data.status); }
    if (query.data.job_type) { q = q.eq("job_type", query.data.job_type); countQ = countQ.eq("job_type", query.data.job_type); }
    if (query.data.customer_id) { q = q.eq("customer_id", query.data.customer_id); countQ = countQ.eq("customer_id", query.data.customer_id); }
    if (query.data.property_id) { q = q.eq("property_id", query.data.property_id); countQ = countQ.eq("property_id", query.data.property_id); }
  }

  const engineerFilter = req.userRole === "technician" ? req.userId : query.success ? query.data.technician_id : undefined;
  const from = query.success ? query.data.date_from : undefined;
  const to = query.success ? query.data.date_to : undefined;
  if (engineerFilter || from || to) {
    let scheduleQ = supabaseAdmin.from("job_schedule_entries").select("job_id").eq("tenant_id", req.tenantId!);
    if (engineerFilter) scheduleQ = scheduleQ.eq("assigned_technician_id", engineerFilter);
    if (from) {
      const date = new Date(from).toISOString().slice(0, 10);
      scheduleQ = scheduleQ.or(`scheduled_date.gte.${date},scheduled_end_date.gte.${date}`);
    }
    if (to) scheduleQ = scheduleQ.lte("scheduled_date", new Date(to).toISOString().slice(0, 10));
    const { data: entries, error } = await scheduleQ;
    if (error) throw new Error(`Unable to load scheduled jobs: ${error.message}`);
    const ids = [...new Set((entries || []).map(v => v.job_id))];
    q = q.in("id", ids);
    countQ = countQ.in("id", ids);
  }

  if (searchTerm && searchTerm.trim()) {
    const s = searchTerm.trim();
    q = q.or(`description.ilike.%${s}%,notes.ilike.%${s}%,customers.first_name.ilike.%${s}%,customers.last_name.ilike.%${s}%`);
  }

  if (customerScoped) {
    q = q
      .order("scheduled_date", { ascending: false, nullsFirst: false })
      .order("scheduled_time", { ascending: false, nullsFirst: false })
      .order("created_at", { ascending: false })
      .order("id", { ascending: false });
  } else {
    q = q
      .order("scheduled_date", { ascending: true, nullsFirst: false })
      .order("scheduled_time", { ascending: true, nullsFirst: true })
      .order("created_at", { ascending: true });
  }

  const cacheKey = `${req.tenantId || "none"}:${req.userRole}:${req.userId}:${JSON.stringify(req.query)}`;
  const cached = jobsListCache.get(cacheKey);
  if (cached && Date.now() - cached.ts < JOBS_CACHE_TTL_MS) {
    res.set("Cache-Control", "private, max-age=30");
    res.set("X-Cache", "HIT");
    res.json(cached.data);
    return;
  }

  const [{ data, error }, { count: totalCount }, tenantFeatures] = await Promise.all([
    q,
    countQ,
    req.tenantId ? getTenantFeatures(req.tenantId) : Promise.resolve(null),
  ]);
  if (error) { res.status(500).json({ error: error.message }); return; }

  const hasGeoMapping = !!(tenantFeatures?.geo_mapping);

  const withTypeNames = await enrichJobsWithTypeNames((data as unknown as SupabaseJobRow[] || []));
  const rawMapped = withTypeNames.map((j) => ({
    ...j,
    customer_name: j.customers ? `${j.customers.first_name} ${j.customers.last_name}` : null,
    customer_business_name: j.customers?.business_name?.trim() || null,
    customer_is_active: j.customers?.is_active ?? true,
    property_address: j.properties?.address_line1 || null,
    technician_name: j.profiles?.full_name || null,
    property_latitude: hasGeoMapping ? (j.properties?.latitude ?? null) : null,
    property_longitude: hasGeoMapping ? (j.properties?.longitude ?? null) : null,
    property_postcode: hasGeoMapping ? (j.properties?.postcode ?? null) : null,
    customers: undefined,
    profiles: undefined,
    properties: undefined,
  }));

  const responseBody = {
    jobs: rawMapped,
    pagination: {
      page,
      limit,
      total: totalCount ?? 0,
      totalPages: Math.ceil((totalCount ?? 0) / limit),
    },
  };
  jobsListCache.set(cacheKey, { data: responseBody, ts: Date.now() });
  if (jobsListCache.size > 100) {
    const now = Date.now();
    for (const [k, v] of jobsListCache) {
      if (now - v.ts > JOBS_CACHE_TTL_MS) jobsListCache.delete(k);
    }
  }
  res.set("Cache-Control", "private, max-age=30");
  res.set("X-Cache", "MISS");
  res.json(responseBody);
});

router.post("/jobs", requireAuth, requireTenant, requireRole("admin", "office_staff"), requirePlanFeature("job_management"), async (req: AuthenticatedRequest, res): Promise<void> => {
  const parsed = CreateJobBody.safeParse(req.body);
  if (!parsed.success) { res.status(400).json({ error: parsed.error.message }); return; }

  const rawAllDay = req.body.all_day as boolean | undefined;
  if (rawAllDay !== undefined && typeof rawAllDay !== "boolean") {
    res.status(400).json({ error: "all_day must be a boolean" });
    return;
  }
  const isAllDay = rawAllDay === true;

  const [limits, jobsThisMonth] = await Promise.all([
    getEffectiveLimits(req.tenantId!),
    getJobsThisMonth(req.tenantId!),
  ]);

  if (limits.maxJobsPerMonth !== 9999 && jobsThisMonth >= limits.maxJobsPerMonth) {
    res.status(400).json({
      error: `You've reached your monthly limit of ${limits.maxJobsPerMonth} jobs (${limits.baseMaxJobsPerMonth} from plan + ${limits.addonExtraJobs} from add-ons). Purchase additional job capacity to create more jobs this month.`,
      code: "MAX_JOBS_REACHED",
    });
    return;
  }

  const fkChecks: Array<{ table: string; id: string | undefined | null }> = [
    { table: "customers", id: parsed.data.customer_id },
    { table: "properties", id: parsed.data.property_id },
    { table: "appliances", id: parsed.data.appliance_id },
    { table: "profiles", id: parsed.data.assigned_technician_id },
  ];
  const { valid, failedTable } = await verifyMultipleTenantOwnership(fkChecks, req.tenantId);
  if (!valid) { res.status(403).json({ error: `Referenced ${failedTable} does not belong to your company.` }); return; }

  const { fuel_category: parsedFuelCategory, ...jobCoreData } = parsed.data as typeof parsed.data & { fuel_category?: string | null };
  const rawServiceCatalogueId = req.body.service_catalogue_id as string | undefined;
  const rawVisitIntent = req.body.visit_intent as string | undefined;
  const visitIntent = parseVisitIntent(rawVisitIntent);
  if (rawVisitIntent !== undefined && !visitIntent) {
    res.status(400).json({ error: "visit_intent must be one of: standard, estimate" }); return;
  }

  const validFuelCategories = ["gas", "oil", "heat_pump", "general"];
  const fuelCategory = parsedFuelCategory && validFuelCategories.includes(parsedFuelCategory) ? parsedFuelCategory : null;

  const postStartIso = new Date(jobCoreData.scheduled_date as unknown as string).toISOString().slice(0, 10);
  if (jobCoreData.scheduled_end_date && jobCoreData.scheduled_end_date < postStartIso) {
    res.status(400).json({ error: "End date cannot be before start date" }); return;
  }

  let verifiedServiceCatalogueId: string | undefined;
  let defaultEstimatedDuration: number | null = null;
  let resolvedJobType: "service" | "breakdown" | "installation" | "inspection" | "follow_up" =
    jobCoreData.job_type ?? "service";

  if (rawServiceCatalogueId && req.tenantId) {
    const svc = await getActiveServiceCatalogueById(req.tenantId, rawServiceCatalogueId);
    if (!svc) {
      res.status(400).json({ error: "Invalid or inactive service catalogue selection for this company" }); return;
    }
    verifiedServiceCatalogueId = svc.id;
    const parsedDuration = Number(svc.booking_duration_minutes ?? 0);
    if (Number.isFinite(parsedDuration) && parsedDuration > 0) {
      defaultEstimatedDuration = parsedDuration;
    }
  }

  const parsedEstimatedDuration = Number((jobCoreData as { estimated_duration?: unknown }).estimated_duration ?? 0);
  const hasEstimatedDuration = Number.isFinite(parsedEstimatedDuration) && parsedEstimatedDuration > 0;

  const { technicianId: autoAssignedTechnicianId, error: technicianError } = await resolveJobTechnician(req.tenantId!, jobCoreData.assigned_technician_id);
  if (technicianError) { res.status(500).json({ error: technicianError.message }); return; }

  let generatedJobRef: string | undefined;
  if (req.tenantId) {
    const { data: cs } = await supabaseAdmin
      .from("company_settings")
      .select("job_number_prefix, job_number_next")
      .eq("tenant_id", req.tenantId)
      .eq("singleton_id", SINGLETON_ID)
      .maybeSingle();
    const prefix = (cs?.job_number_prefix ?? "").trim().toUpperCase();
    const nextNum = cs?.job_number_next ?? 1;
    generatedJobRef = prefix
      ? `${prefix}${String(nextNum).padStart(4, "0")}`
      : `JOB-${String(nextNum).padStart(4, "0")}`;
    const { error: updErr } = await supabaseAdmin
      .from("company_settings")
      .update({ job_number_next: nextNum + 1 })
      .eq("tenant_id", req.tenantId)
      .eq("singleton_id", SINGLETON_ID)
      .eq("job_number_next", nextNum);
    if (updErr || !cs) {
      const retryResult = await supabaseAdmin
        .from("company_settings")
        .select("job_number_next")
        .eq("tenant_id", req.tenantId)
        .eq("singleton_id", SINGLETON_ID)
        .maybeSingle();
      const retryNum = retryResult.data?.job_number_next ?? nextNum + 1;
      generatedJobRef = prefix
        ? `${prefix}${String(retryNum).padStart(4, "0")}`
        : `JOB-${String(retryNum).padStart(4, "0")}`;
      await supabaseAdmin
        .from("company_settings")
        .update({ job_number_next: retryNum + 1 })
        .eq("tenant_id", req.tenantId)
        .eq("singleton_id", SINGLETON_ID);
    }
  }

  const insertPayload = {
    ...jobCoreData,
    all_day: isAllDay,
    estimated_duration: isAllDay ? null : (hasEstimatedDuration ? parsedEstimatedDuration : defaultEstimatedDuration),
    assigned_technician_id: autoAssignedTechnicianId || null,
    job_type: resolvedJobType,
    visit_intent: visitIntent ?? "standard",
    tenant_id: req.tenantId,
    ...(verifiedServiceCatalogueId ? { service_catalogue_id: verifiedServiceCatalogueId } : {}),
    ...(generatedJobRef ? { job_ref: generatedJobRef } : {}),
    ...(fuelCategory ? { fuel_category: fuelCategory } : {}),
  };

  const leaveClashChoice = req.body.allow_leave_clash;
  const createConflict = await findTechnicianLeaveConflict({
    tenantId: req.tenantId!,
    technicianId: insertPayload.assigned_technician_id,
    scheduledDate: postStartIso,
    scheduledEndDate: insertPayload.scheduled_end_date ?? null,
    scheduledTime: isAllDay ? null : insertPayload.scheduled_time ?? null,
    durationMinutes: insertPayload.estimated_duration ?? null,
    includeBookableLeave: leaveClashChoice === false || leaveClashChoice === true,
  });
  const canBookDuringLeave = createConflict?.allow_bookings === true && leaveClashChoice === false;
  if (createConflict && !(createConflict.allow_bookings && leaveClashChoice === true)) {
    sendTechnicianLeaveConflict(res, createConflict, canBookDuringLeave ? { can_book_anyway: true } : undefined);
    return;
  }

  const createJobClash = await findTechnicianJobClash({
    tenantId: req.tenantId!,
    technicianId: insertPayload.assigned_technician_id,
    scheduledDate: postStartIso,
    scheduledEndDate: insertPayload.scheduled_end_date,
    allDay: isAllDay,
    scheduledTime: insertPayload.scheduled_time ?? null,
    estimatedDuration: insertPayload.estimated_duration ?? null,
  });
  if (createJobClash && req.body.allow_job_clash !== true) {
    sendTechnicianJobClash(res, createJobClash);
    return;
  }

  const { data, error } = await supabaseAdmin.from("jobs").insert(insertPayload).select().single();
  if (error) {
    if (error.code === "23514") {
      res.status(400).json({ error: "End date cannot be before start date" }); return;
    }
    res.status(500).json({ error: error.message }); return;
  }

  await syncApplianceServiceDates(req.tenantId!, data as ServiceJobForApplianceSync);

  invalidateJobsCache(req.tenantId);
  invalidateCalendarCache(req.tenantId);
  invalidateHomepageCache(req.tenantId);
  queueGoogleCalendarJobSync(req.tenantId!, String(data.id));

  const createdJob = data as { id: string; job_ref?: string | null; assigned_technician_id?: string | null; priority?: string | null };
  if (createdJob.assigned_technician_id) {
    void notifyUsersForEvent({
      tenantId: req.tenantId!,
      eventType: "assignment_changes",
      title: "New Job Assignment",
      body: `You were assigned job ${createdJob.job_ref || createdJob.id}.`,
      url: `/jobs/${createdJob.id}`,
      eventKey: `job_assigned:${createdJob.id}:${createdJob.assigned_technician_id}`,
      targetUserIds: [createdJob.assigned_technician_id],
      data: { jobId: createdJob.id },
    }).catch((err) => console.error("[push-events] job assignment failed:", err));
  }

  if (["high", "urgent"].includes(String(createdJob.priority || "")) && !createdJob.assigned_technician_id) {
    void notifyUsersForEvent({
      tenantId: req.tenantId!,
      eventType: "sla_breach_risk",
      title: "Unassigned High Priority Job",
      body: `Job ${createdJob.job_ref || createdJob.id} is high priority and unassigned.`,
      url: `/jobs/${createdJob.id}`,
      eventKey: `job_sla_unassigned:${createdJob.id}`,
      targetRoles: ["admin", "office_staff"],
      data: { jobId: createdJob.id },
    }).catch((err) => console.error("[push-events] job sla failed:", err));
  }

  res.status(201).json(data);
});

router.post("/jobs/:jobId/send-confirmation", requireAuth, requireTenant, requireRole("admin", "office_staff"), async (req: AuthenticatedRequest, res): Promise<void> => {
  const { jobId } = req.params;
  const { override_email, personal_message, cc_admin } = (req.body ?? {}) as {
    override_email?: unknown;
    personal_message?: unknown;
    cc_admin?: unknown;
  };

  let recipientOverride: string | null = null;
  if (typeof override_email === "string" && override_email.trim()) {
    const candidate = override_email.trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(candidate)) {
      res.status(400).json({ error: "Enter a valid email address" }); return;
    }
    recipientOverride = candidate;
  }

  const personalMessage = typeof personal_message === "string" && personal_message.trim()
    ? personal_message.trim()
    : null;

  const { data: job, error: jobErr } = await supabaseAdmin
    .from("jobs")
    .select("*")
    .eq("id", jobId)
    .eq("tenant_id", req.tenantId)
    .single();
  if (jobErr || !job) { res.status(404).json({ error: "Job not found" }); return; }

  const { data: customer } = await supabaseAdmin
    .from("customers")
    .select("first_name, last_name, email")
    .eq("id", job.customer_id)
    .eq("tenant_id", req.tenantId)
    .single();
  if (!customer) {
    res.status(400).json({ error: "Customer record not found" }); return;
  }

  const { data: property } = await supabaseAdmin
    .from("properties")
    .select("address_line1, address_line2, city, county, postcode, tenant_name, tenant_email, tenant_phone, tenant_contacts")
    .eq("id", job.property_id)
    .eq("tenant_id", req.tenantId)
    .single();

  const recipientList = buildJobConfirmationRecipients({
    customerName: `${customer.first_name} ${customer.last_name}`.trim(),
    customerEmail: customer.email,
    overrideEmail: recipientOverride,
    tenantName: property?.tenant_name,
    tenantEmail: property?.tenant_email,
    tenantContacts: getPropertyTenantContacts(property || {}),
  });
  if (recipientList.length === 0) {
    res.status(400).json({ error: "The customer and property do not have an email address" });
    return;
  }

  const addressParts = property
    ? [property.address_line1, property.address_line2, property.city, property.county, property.postcode].filter(Boolean)
    : [];
  const propertyAddress = addressParts.join(", ") || "See job details";

  let technicianName: string | null = null;
  if (job.assigned_technician_id) {
    const { data: tech } = await supabaseAdmin
      .from("profiles")
      .select("full_name")
      .eq("id", job.assigned_technician_id)
      .single();
    technicianName = tech?.full_name ?? null;
  }

  let jobTypeName = job.job_type || "Service";
  if (job.service_catalogue_id) {
    const { data: svcArr } = await supabaseAdmin
      .from("service_catalogue")
      .select("name")
      .eq("id", job.service_catalogue_id)
      .limit(1);
    if (svcArr?.[0]) jobTypeName = svcArr[0].name;
  }

  const [{ data: companySettings }, { data: tenant }] = await Promise.all([
    supabaseAdmin
      .from("company_settings")
      .select("*")
      .eq("tenant_id", req.tenantId)
      .eq("singleton_id", "default")
      .single(),
    supabaseAdmin
      .from("tenants")
      .select("company_name")
      .eq("id", req.tenantId)
      .single(),
  ]);

  const cs = companySettings as Record<string, unknown> | null;
  const companyName = (cs?.name as string) || (cs?.trading_name as string) || (tenant?.company_name as string) || "Your Service Provider";

  const emailCompany: EmailCompanyDetails = {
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
  };

  const jobRef = job.job_ref || `JOB-${job.id.slice(0, 8).toUpperCase()}`;

  const confirmationDetails: JobConfirmationDetails = {
    jobRef,
    jobType: jobTypeName,
    scheduledDate: job.scheduled_date,
    scheduledTime: job.scheduled_time || null,
    jobDurationMinutes: job.estimated_duration ?? null,
    propertyAddress,
    technicianName,
    description: job.description || null,
    personalMessage,
  };

  const tokenExpiresAt = new Date(Date.now() + 14 * 24 * 60 * 60 * 1000).toISOString();

  const { error: cleanupResponseErr } = await supabaseAdmin
    .from("job_confirmation_responses")
    .delete()
    .eq("tenant_id", req.tenantId)
    .eq("job_id", jobId)
    .eq("customer_id", job.customer_id)
    .eq("status", "pending");

  if (cleanupResponseErr) {
    res.status(500).json({ error: cleanupResponseErr.message });
    return;
  }

  await supabaseAdmin
    .from("jobs")
    .update({ customer_confirmation_status: "pending", updated_at: new Date().toISOString() })
    .eq("id", jobId)
    .eq("tenant_id", req.tenantId);

  const sentTo: string[] = [];
  for (const recipient of recipientList) {
    const rawToken = crypto.randomBytes(24).toString("hex");
    const tokenHash = hashConfirmationToken(rawToken);
    const confirmUrl = buildConfirmationActionUrl(rawToken, "confirm");
    const requestChangeUrl = buildConfirmationActionUrl(rawToken, "request_change");

    const { error: responseInsertErr } = await supabaseAdmin
      .from("job_confirmation_responses")
      .insert({
        tenant_id: req.tenantId,
        job_id: jobId,
        customer_id: job.customer_id,
        sent_to_email: recipient.email,
        token_hash: tokenHash,
        token_expires_at: tokenExpiresAt,
        status: "pending",
        sent_by: req.userId,
        sent_at: new Date().toISOString(),
      });
    if (responseInsertErr) {
      res.status(500).json({ error: responseInsertErr.message });
      return;
    }

    const confirmationBodyText = buildJobConfirmationEmailBodyText({
      customerName: recipient.name,
      companyName,
      jobRef,
      jobTypeName,
      scheduledDate: job.scheduled_date,
      scheduledTime: job.scheduled_time || null,
      jobDurationMinutes: job.estimated_duration ?? null,
      propertyAddress,
      description: job.description || null,
      personalMessage,
      confirmUrl,
      requestChangeUrl,
    });

    try {
      await sendJobConfirmationEmail(
        recipient.email,
        recipient.name,
        companyName,
        confirmationDetails,
        emailCompany,
        { confirmUrl, requestChangeUrl },
        recipient.role === "landlord" && isCcAdminRequested(cc_admin) && req.userEmail
          ? [req.userEmail]
          : undefined,
      );
    } catch (e) {
      await supabaseAdmin
        .from("job_confirmation_responses")
        .delete()
        .eq("token_hash", tokenHash)
        .eq("tenant_id", req.tenantId);
      const msg = e instanceof Error ? e.message : "Failed to send confirmation email";
      res.status(500).json({ error: msg });
      return;
    }

    const { error: logErr } = await supabaseAdmin.from("job_email_logs").insert({
      job_id: jobId,
      tenant_id: req.tenantId,
      sent_by: req.userId,
      sent_to: recipient.email,
      cc: recipient.role === "landlord" && isCcAdminRequested(cc_admin) && req.userEmail
        ? [req.userEmail]
        : null,
      subject: `Job Confirmation — ${jobRef}`,
      forms_included: [{ form_type: "confirmation", form_label: "Appointment Confirmation", form_id: jobId }],
      body_text: confirmationBodyText,
    });
    if (logErr) console.error("[email] Failed to log confirmation email:", logErr);
    sentTo.push(recipient.email);
  }

  res.json({ success: true, sent_to: sentTo.join(", "), recipients: sentTo });
});

router.post("/jobs/:id/duplicate", requireAuth, requireTenant, requireRole("admin", "office_staff"), requirePlanFeature("job_management"), async (req: AuthenticatedRequest, res): Promise<void> => {
  const { id } = req.params;

  const { data: original, error: fetchErr } = await supabaseAdmin
    .from("jobs")
    .select("*")
    .eq("id", id)
    .eq("tenant_id", req.tenantId)
    .single();
  if (fetchErr || !original) { res.status(404).json({ error: "Job not found" }); return; }

  const [limits, jobsThisMonth] = await Promise.all([
    getEffectiveLimits(req.tenantId!),
    getJobsThisMonth(req.tenantId!),
  ]);
  if (limits.maxJobsPerMonth !== 9999 && jobsThisMonth >= limits.maxJobsPerMonth) {
    res.status(400).json({
      error: `You've reached your monthly limit of ${limits.maxJobsPerMonth} jobs. Purchase additional job capacity to create more.`,
      code: "MAX_JOBS_REACHED",
    });
    return;
  }

  const addOneYear = (dateStr: string): string => {
    const d = new Date(dateStr);
    d.setFullYear(d.getFullYear() + 1);
    return d.toISOString().slice(0, 10);
  };

  // Allow caller to supply a custom date; otherwise default to +1 year
  const overrideDate = typeof req.body?.scheduled_date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(req.body.scheduled_date)
    ? req.body.scheduled_date
    : null;
  const overrideTime = typeof req.body?.scheduled_time === "string" && /^\d{2}:\d{2}(:\d{2})?$/.test(req.body.scheduled_time)
    ? req.body.scheduled_time
    : null;

  const newScheduledDate = overrideDate ?? addOneYear(original.scheduled_date);
  // If a custom date was provided shift the end date by the same delta; otherwise +1yr
  const newScheduledEndDate = (() => {
    if (!original.scheduled_end_date) return null;
    if (overrideDate) {
      const origStart = new Date(original.scheduled_date).getTime();
      const origEnd = new Date(original.scheduled_end_date).getTime();
      const delta = origEnd - origStart;
      const newEnd = new Date(new Date(overrideDate).getTime() + delta);
      return newEnd.toISOString().slice(0, 10);
    }
    return addOneYear(original.scheduled_end_date);
  })();

  const duplicateConflict = await findTechnicianLeaveConflict({
    tenantId: req.tenantId!,
    technicianId: original.assigned_technician_id ?? null,
    scheduledDate: newScheduledDate,
    scheduledEndDate: newScheduledEndDate,
    scheduledTime: overrideTime ?? original.scheduled_time ?? null,
    durationMinutes: original.estimated_duration ?? null,
  });
  if (duplicateConflict) {
    sendTechnicianLeaveConflict(res, duplicateConflict);
    return;
  }

  const duplicateJobClash = await findTechnicianJobClash({
    tenantId: req.tenantId!,
    technicianId: original.assigned_technician_id ?? null,
    scheduledDate: newScheduledDate,
    scheduledEndDate: newScheduledEndDate,
    allDay: original.all_day,
    scheduledTime: overrideTime ?? original.scheduled_time ?? null,
    estimatedDuration: original.estimated_duration ?? null,
  });
  if (duplicateJobClash && req.body?.allow_job_clash !== true) {
    sendTechnicianJobClash(res, duplicateJobClash);
    return;
  }

  // Generate new job_ref using same counter logic as create
  let newJobRef: string | undefined;
  if (req.tenantId) {
    const { data: cs } = await supabaseAdmin
      .from("company_settings")
      .select("job_number_prefix, job_number_next")
      .eq("tenant_id", req.tenantId)
      .eq("singleton_id", SINGLETON_ID)
      .maybeSingle();
    const prefix = (cs?.job_number_prefix ?? "").trim().toUpperCase();
    const nextNum = cs?.job_number_next ?? 1;
    newJobRef = prefix
      ? `${prefix}${String(nextNum).padStart(4, "0")}`
      : `JOB-${String(nextNum).padStart(4, "0")}`;
    const { error: updErr } = await supabaseAdmin
      .from("company_settings")
      .update({ job_number_next: nextNum + 1 })
      .eq("tenant_id", req.tenantId)
      .eq("singleton_id", SINGLETON_ID)
      .eq("job_number_next", nextNum);
    if (updErr || !cs) {
      const retryResult = await supabaseAdmin
        .from("company_settings")
        .select("job_number_next")
        .eq("tenant_id", req.tenantId)
        .eq("singleton_id", SINGLETON_ID)
        .maybeSingle();
      const retryNum = retryResult.data?.job_number_next ?? nextNum + 1;
      newJobRef = prefix
        ? `${prefix}${String(retryNum).padStart(4, "0")}`
        : `JOB-${String(retryNum).padStart(4, "0")}`;
      await supabaseAdmin
        .from("company_settings")
        .update({ job_number_next: retryNum + 1 })
        .eq("tenant_id", req.tenantId)
        .eq("singleton_id", SINGLETON_ID);
    }
  }

  const { data: newJob, error: insertErr } = await supabaseAdmin
    .from("jobs")
    .insert({
      tenant_id: req.tenantId,
      customer_id: original.customer_id,
      property_id: original.property_id,
      appliance_id: original.appliance_id ?? null,
      assigned_technician_id: original.assigned_technician_id ?? null,
      job_type: original.job_type,
      job_type_id: original.job_type_id ?? null,
      service_catalogue_id: original.service_catalogue_id ?? null,
      fuel_category: original.fuel_category ?? null,
      priority: original.priority,
      status: "scheduled",
      scheduled_date: newScheduledDate,
      scheduled_end_date: newScheduledEndDate,
      scheduled_time: overrideTime ?? original.scheduled_time ?? null,
      all_day: original.all_day === true,
      estimated_duration: original.estimated_duration ?? null,
      description: original.description ?? null,
      job_ref: newJobRef ?? null,
      is_active: true,
    })
    .select()
    .single();

  if (insertErr) { res.status(500).json({ error: insertErr.message }); return; }

  invalidateJobsCache(req.tenantId);
  invalidateCalendarCache(req.tenantId);
  invalidateHomepageCache(req.tenantId);
  queueGoogleCalendarJobSync(req.tenantId!, newJob.id);
  res.status(201).json(newJob);
});

router.get("/jobs/:id", requireAuth, requireTenant, async (req: AuthenticatedRequest, res): Promise<void> => {
  const params = GetJobParams.safeParse(req.params);
  if (!params.success) { res.status(400).json({ error: params.error.message }); return; }

  let jobQ = supabaseAdmin.from("jobs").select("*").eq("id", params.data.id).eq("is_active", true);
  if (req.tenantId) jobQ = jobQ.eq("tenant_id", req.tenantId);
  const { data: job, error } = await jobQ.single();
  if (error || !job) { res.status(404).json({ error: "Job not found" }); return; }

  if (req.userRole === "technician" && !await isAssignedToJob(job.id, req.userId, req.tenantId)) {
    res.status(403).json({ error: "You can only view jobs assigned to you" });
    return;
  }

  interface NoteRow {
    id: string;
    job_id: string;
    author_id: string;
    content: string;
    created_at: string;
    profiles?: { full_name: string } | null;
  }

  interface FileRow {
    id: string;
    file_name: string;
    file_type: string;
    file_size: number;
    storage_path: string;
    entity_type: string;
    entity_id: string;
    uploaded_by: string;
    description: string | null;
    created_at: string;
  }

  interface SignatureRow {
    id: string;
    job_id: string;
    signer_type: string;
    signer_name: string;
    storage_path: string;
    created_at: string;
  }

  const [customerRes, propertyRes, applianceRes, techRes, srRes, brRes, notesRes, filesRes, sigsRes] = await Promise.all([
    supabaseAdmin.from("customers").select("*").eq("id", job.customer_id).single(),
    supabaseAdmin.from("properties").select("*").eq("id", job.property_id).single(),
    job.appliance_id ? supabaseAdmin.from("appliances").select("*").eq("id", job.appliance_id).single() : { data: null },
    job.assigned_technician_id ? supabaseAdmin.from("profiles").select("*").eq("id", job.assigned_technician_id).single() : { data: null },
    supabaseAdmin.from("service_records").select("*").eq("job_id", params.data.id).maybeSingle(),
    supabaseAdmin.from("breakdown_reports").select("*").eq("job_id", params.data.id).maybeSingle(),
    supabaseAdmin.from("job_notes").select("*, profiles(full_name)").eq("job_id", params.data.id).order("created_at", { ascending: false }),
    supabaseAdmin.from("file_attachments").select("*").eq("entity_type", "job").eq("entity_id", params.data.id),
    supabaseAdmin.from("signatures").select("*").eq("job_id", params.data.id),
  ]);

  const mappedNotes = (notesRes.data as NoteRow[] || []).map((n) => ({
    ...n,
    author_name: n.profiles?.full_name || null,
    profiles: undefined,
  }));

  const filesWithUrls = await Promise.all(
    (filesRes.data as FileRow[] || []).map(async (f) => {
      const bucket = f.file_type?.startsWith("image/") ? "service-photos" : "service-documents";
      const { data: urlData } = await supabaseAdmin.storage.from(bucket).createSignedUrl(f.storage_path, 3600);
      return { ...f, signed_url: urlData?.signedUrl || null };
    })
  );

  const sigsWithUrls = await Promise.all(
    (sigsRes.data as SignatureRow[] || []).map(async (s) => {
      const { data: urlData } = await supabaseAdmin.storage.from("signatures").createSignedUrl(s.storage_path, 3600);
      return { ...s, signed_url: urlData?.signedUrl || null };
    })
  );

  const parsedJob = GetJobResponse.parse({
    ...job,
    customer: customerRes.data || undefined,
    property: propertyRes.data || undefined,
    appliance: applianceRes.data || undefined,
    technician: techRes.data || undefined,
    service_record: srRes.data || undefined,
    breakdown_report: brRes.data || undefined,
    notes: mappedNotes,
    files: filesWithUrls,
    signatures: sigsWithUrls,
  });

  res.json({
    ...parsedJob,
    all_day: job.all_day === true,
    service_catalogue_id: (job as Record<string, unknown>).service_catalogue_id ?? null,
    visit_intent: (job as Record<string, unknown>).visit_intent ?? "standard",
  });
});

router.get("/jobs/:id/follow-ups/count", requireAuth, requireTenant, requirePlanFeature("job_management"), async (req: AuthenticatedRequest, res): Promise<void> => {
  const params = GetJobParams.safeParse(req.params);
  if (!params.success) { res.status(400).json({ error: params.error.message }); return; }

  if (req.userRole === "technician") {
    const isOwner = await verifyTechnicianOwnership(params.data.id, req.userId, req.tenantId);
    if (!isOwner) {
      res.status(403).json({ error: "You can only view jobs assigned to you" });
      return;
    }
  }

  let q = supabaseAdmin
    .from("follow_ups")
    .select("id, status, parts_description, new_job_id, created_at", { count: "exact" })
    .eq("original_job_id", params.data.id)
    .in("status", ["awaiting_parts", "parts_arrived", "booked"])
    .order("created_at", { ascending: false });
  if (req.tenantId) q = q.eq("tenant_id", req.tenantId);

  const { data: followUps, count, error } = await q;
  if (error) { res.status(500).json({ error: error.message }); return; }

  const latestFollowUp = (followUps?.[0] as { id?: string; status?: string | null; parts_description?: string | null; new_job_id?: string | null } | undefined) ?? null;
  const billingFollowUp = followUps?.find(followUp => followUp.status === "booked" && followUp.new_job_id);
  let completedBillingJobId: string | null = null;
  if (!billingFollowUp) {
    const { data: completedFollowUp, error: completedError } = await supabaseAdmin.from("follow_ups")
      .select("new_job_id")
      .eq("tenant_id", req.tenantId!)
      .eq("original_job_id", params.data.id)
      .eq("status", "completed")
      .not("new_job_id", "is", null)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (completedError) { res.status(500).json({ error: completedError.message }); return; }
    completedBillingJobId = completedFollowUp?.new_job_id ?? null;
  }
  res.json({
    count: count ?? 0,
    has_follow_up: (count ?? 0) > 0,
    id: latestFollowUp?.id ?? null,
    status: latestFollowUp?.status ?? null,
    new_job_id: latestFollowUp?.new_job_id ?? null,
    billing_follow_up_job_id: billingFollowUp?.new_job_id ?? completedBillingJobId,
    parts_required: Boolean(latestFollowUp?.parts_description?.trim()),
  });
});

router.patch("/jobs/:id", requireAuth, requireTenant, requirePlanFeature("job_management"), async (req: AuthenticatedRequest, res, next): Promise<void> => {
  if (["arrival_time", "departure_time", "callout_rate_id", "service_catalogue_id"].some(field => req.body[field] !== undefined)) {
    await requireEditableBilling(req, res, next);
    return;
  }
  next();
}, async (req: AuthenticatedRequest, res): Promise<void> => {
  const params = UpdateJobParams.safeParse(req.params);
  if (!params.success) { res.status(400).json({ error: params.error.message }); return; }
  const body = UpdateJobBody.safeParse(req.body);
  if (!body.success) { res.status(400).json({ error: body.error.message }); return; }

  const TECH_ALLOWED_FIELDS = new Set(["arrival_time", "departure_time", "status"]);
  if (req.userRole === "technician") {
    const bodyKeys = Object.keys(req.body).filter((k) => req.body[k] !== undefined);
    const forbidden = bodyKeys.filter((k) => !TECH_ALLOWED_FIELDS.has(k));
    if (forbidden.length > 0) {
      res.status(403).json({ error: "Technicians can only update arrival/departure time and status" });
      return;
    }
    const isOwner = await verifyTechnicianOwnership(params.data.id, req.userId, req.tenantId);
    if (!isOwner) {
      res.status(403).json({ error: "You can only update jobs assigned to you" });
      return;
    }
  }

  if (body.data.status === "invoiced") {
    const isAdmin = req.userRole === "admin" || req.userRole === "super_admin";
    if (!isAdmin) {
      res.status(403).json({ error: "Only admins can mark a job as invoiced" });
      return;
    }
  }

  const fkChecks: Array<{ table: string; id: string | undefined | null }> = [
    { table: "customers", id: body.data.customer_id },
    { table: "properties", id: body.data.property_id },
    { table: "appliances", id: body.data.appliance_id },
    { table: "profiles", id: body.data.assigned_technician_id },
  ];
  const { valid, failedTable } = await verifyMultipleTenantOwnership(fkChecks, req.tenantId);
  if (!valid) { res.status(403).json({ error: `Referenced ${failedTable} does not belong to your company.` }); return; }

  const rawUpdateServiceCatalogueId = req.body.service_catalogue_id as string | null | undefined;
  const rawVisitIntent = req.body.visit_intent as string | null | undefined;
  const updateCoreData = body.data;
  const rawAllDay = req.body.all_day as boolean | undefined;

  const rawCalloutRateId = req.body.callout_rate_id as string | null | undefined;

  if (rawAllDay !== undefined && typeof rawAllDay !== "boolean") {
    res.status(400).json({ error: "all_day must be a boolean" });
    return;
  }
  if (rawAllDay !== undefined) {
    (updateCoreData as Record<string, unknown>).all_day = rawAllDay;
    if (rawAllDay === true) {
      updateCoreData.estimated_duration = null;
    }
  }

  let previousJobMeta: { status: string | null; customer_id: string | null; assigned_technician_id: string | null; job_ref: string | null } | null = null;

  if (body.data.status !== undefined || updateCoreData.assigned_technician_id !== undefined) {
    let prevQ = supabaseAdmin.from("jobs").select("status, customer_id, assigned_technician_id, job_ref").eq("id", params.data.id);
    if (req.tenantId) prevQ = prevQ.eq("tenant_id", req.tenantId);
    const { data: prevJob } = await prevQ.maybeSingle();
    previousJobMeta = (prevJob as { status: string | null; customer_id: string | null; assigned_technician_id: string | null; job_ref: string | null } | null) ?? null;
  }

  if (body.data.status === "completed" && previousJobMeta?.status === "invoiced") {
    const isAdmin = req.userRole === "admin" || req.userRole === "super_admin";
    if (!isAdmin) {
      res.status(403).json({ error: "Only admins can undo invoiced status" });
      return;
    }
  }

  if (body.data.status === "invoiced") {
    let followUpQ = supabaseAdmin
      .from("follow_ups")
      .select("id")
      .eq("original_job_id", params.data.id)
      .in("status", ["awaiting_parts", "parts_arrived", "booked"])
      .limit(1);
    if (req.tenantId) followUpQ = followUpQ.eq("tenant_id", req.tenantId);
    const { data: bookedFollowUp, error: bookedFollowUpErr } = await followUpQ.maybeSingle();
    if (bookedFollowUpErr) {
      res.status(500).json({ error: bookedFollowUpErr.message });
      return;
    }
    if (bookedFollowUp) {
      res.status(409).json({ error: "This job has a booked follow-up. Invoice the follow-up job instead." });
      return;
    }
  }

  if (updateCoreData.scheduled_end_date != null) {
    let effectiveStartDate: string;
    if (updateCoreData.scheduled_date) {
      effectiveStartDate = new Date(updateCoreData.scheduled_date as unknown as string).toISOString().slice(0, 10);
    } else {
      let existingQ = supabaseAdmin.from("jobs").select("scheduled_date").eq("id", params.data.id);
      if (req.tenantId) existingQ = existingQ.eq("tenant_id", req.tenantId);
      const { data: existing, error: existingErr } = await existingQ.single();
      if (existingErr || !existing) { res.status(404).json({ error: "Job not found" }); return; }
      effectiveStartDate = String(existing.scheduled_date).slice(0, 10);
    }
    if (updateCoreData.scheduled_end_date < effectiveStartDate) {
      res.status(400).json({ error: "End date cannot be before start date" }); return;
    }
  }

  const assignmentOrScheduleChanging =
    updateCoreData.assigned_technician_id !== undefined
    || updateCoreData.scheduled_date !== undefined
    || updateCoreData.scheduled_end_date !== undefined
    || updateCoreData.scheduled_time !== undefined
    || updateCoreData.estimated_duration !== undefined
    || rawAllDay !== undefined;

  if (assignmentOrScheduleChanging) {
    let currentJobQ = supabaseAdmin
      .from("jobs")
      .select("assigned_technician_id, scheduled_date, scheduled_end_date, scheduled_time, estimated_duration, all_day")
      .eq("id", params.data.id);
    if (req.tenantId) currentJobQ = currentJobQ.eq("tenant_id", req.tenantId);
    const { data: currentJob, error: currentJobErr } = await currentJobQ.maybeSingle();
    if (currentJobErr || !currentJob) {
      res.status(404).json({ error: "Job not found" });
      return;
    }

    const effectiveTechnicianId = updateCoreData.assigned_technician_id !== undefined
      ? updateCoreData.assigned_technician_id
      : currentJob.assigned_technician_id;
    const effectiveScheduledDate = updateCoreData.scheduled_date !== undefined
      ? new Date(updateCoreData.scheduled_date).toISOString().slice(0, 10)
      : currentJob.scheduled_date;
    const effectiveScheduledEndDate = updateCoreData.scheduled_end_date !== undefined
      ? updateCoreData.scheduled_end_date
      : currentJob.scheduled_end_date;
    const effectiveScheduledTime = updateCoreData.scheduled_time !== undefined
      ? updateCoreData.scheduled_time
      : currentJob.scheduled_time;
    const effectiveEstimatedDuration = updateCoreData.estimated_duration !== undefined
      ? updateCoreData.estimated_duration
      : currentJob.estimated_duration;

    const updateConflict = await findTechnicianLeaveConflict({
      tenantId: req.tenantId!,
      technicianId: effectiveTechnicianId,
      scheduledDate: effectiveScheduledDate,
      scheduledEndDate: effectiveScheduledEndDate,
      scheduledTime: effectiveScheduledTime,
      durationMinutes: effectiveEstimatedDuration,
    });
    if (updateConflict) {
      sendTechnicianLeaveConflict(res, updateConflict);
      return;
    }

    const updateJobClash = await findTechnicianJobClash({
      tenantId: req.tenantId!,
      technicianId: effectiveTechnicianId,
      scheduledDate: effectiveScheduledDate,
      scheduledEndDate: effectiveScheduledEndDate,
      allDay: rawAllDay ?? currentJob.all_day,
      scheduledTime: effectiveScheduledTime,
      estimatedDuration: effectiveEstimatedDuration,
      excludeJobId: params.data.id,
    });
    if (updateJobClash && req.body?.allow_job_clash !== true) {
      sendTechnicianJobClash(res, updateJobClash);
      return;
    }
  }

  const updatePayload: Record<string, unknown> = { ...updateCoreData };

  if (rawCalloutRateId !== undefined) {
    if (rawCalloutRateId === null || rawCalloutRateId === "") {
      updatePayload.callout_rate_id = null;
    } else {
      if (req.tenantId) {
        const { data: rateCheck } = await supabaseAdmin.from("callout_rates").select("id").eq("id", rawCalloutRateId).eq("tenant_id", req.tenantId).single();
        if (!rateCheck) { res.status(400).json({ error: "Invalid callout rate for this company" }); return; }
      }
      updatePayload.callout_rate_id = rawCalloutRateId;
    }
  }

  if (rawUpdateServiceCatalogueId !== undefined && req.tenantId) {
    if (rawUpdateServiceCatalogueId === null || rawUpdateServiceCatalogueId === "") {
      updatePayload.service_catalogue_id = null;
    } else {
      const svc = await getActiveServiceCatalogueById(req.tenantId, rawUpdateServiceCatalogueId);
      if (!svc) {
        res.status(400).json({ error: "Invalid or inactive service catalogue selection for this company" }); return;
      }
      updatePayload.service_catalogue_id = svc.id;
    }
  }

  if (rawVisitIntent !== undefined) {
    const parsedVisitIntent = parseVisitIntent(rawVisitIntent);
    if (!parsedVisitIntent) {
      res.status(400).json({ error: "visit_intent must be one of: standard, estimate" });
      return;
    }
    updatePayload.visit_intent = parsedVisitIntent;
  }

  const dateOrTimeChanging = updatePayload.scheduled_date !== undefined || updatePayload.scheduled_time !== undefined;
  let oldSchedule: { scheduled_date: string | null; scheduled_time: string | null } | null = null;
  if (dateOrTimeChanging) {
    let oldQ = supabaseAdmin.from("jobs").select("scheduled_date, scheduled_time").eq("id", params.data.id);
    if (req.tenantId) oldQ = oldQ.eq("tenant_id", req.tenantId);
    const { data: oldJob } = await oldQ.single();
    if (oldJob) oldSchedule = oldJob as { scheduled_date: string | null; scheduled_time: string | null };
  }

  let q = supabaseAdmin.from("jobs").update(updatePayload).eq("id", params.data.id);
  if (req.tenantId) q = q.eq("tenant_id", req.tenantId);
  const { data, error } = await q.select().single();
  if (error) {
    if (error.code === "23514") {
      res.status(400).json({ error: "End date cannot be before start date" }); return;
    }
    res.status(!data ? 404 : 500).json({ error: error.message }); return;
  }
  if (!data) { res.status(404).json({ error: "Job not found" }); return; }

  let followUpWarning: string | undefined;
  if (body.data.status === "completed" || body.data.status === "invoiced") {
    try {
      await finishFollowUpsForJob(req.tenantId!, params.data.id);
    } catch (error) {
      console.error("[jobs] Could not close linked follow-up:", params.data.id, error);
      followUpWarning = "The job status was saved, but its linked follow-up could not be closed. Review it in Follow-Ups.";
    }
  }

  await syncApplianceServiceDates(req.tenantId!, data as ServiceJobForApplianceSync);

  if (dateOrTimeChanging && oldSchedule) {
    const newDate = (data as Record<string, unknown>).scheduled_date as string | null;
    const newTime = (data as Record<string, unknown>).scheduled_time as string | null;
    const dateChanged = oldSchedule.scheduled_date !== newDate;
    const timeChanged = oldSchedule.scheduled_time !== newTime;
    if (dateChanged || timeChanged) {
      await supabaseAdmin.from("job_schedule_history").insert({
        job_id: params.data.id,
        tenant_id: req.tenantId,
        changed_by: req.userId,
        previous_date: oldSchedule.scheduled_date,
        previous_time: oldSchedule.scheduled_time,
        new_date: newDate,
        new_time: newTime,
      });
    }
  }

  invalidateJobsCache(req.tenantId);
  invalidateCalendarCache(req.tenantId);
  invalidateHomepageCache(req.tenantId);
  queueGoogleCalendarJobSync(req.tenantId!, params.data.id);

  const updatedJob = data as {
    id: string;
    status?: string | null;
    assigned_technician_id?: string | null;
    job_ref?: string | null;
    priority?: string | null;
  };

  if (
    previousJobMeta
    && updatedJob.assigned_technician_id
    && previousJobMeta.assigned_technician_id !== updatedJob.assigned_technician_id
  ) {
    void notifyUsersForEvent({
      tenantId: req.tenantId!,
      eventType: "assignment_changes",
      title: "Job Reassigned",
      body: `You were assigned job ${updatedJob.job_ref || updatedJob.id}.`,
      url: `/jobs/${updatedJob.id}`,
      eventKey: `job_reassigned:${updatedJob.id}:${updatedJob.assigned_technician_id}`,
      targetUserIds: [updatedJob.assigned_technician_id],
      data: { jobId: updatedJob.id },
    }).catch((err) => console.error("[push-events] job_reassigned failed:", err));
  }

  if (
    previousJobMeta
    && updatedJob.status
    && previousJobMeta.status !== updatedJob.status
    && ["awaiting_parts", "requires_follow_up", "cancelled"].includes(updatedJob.status)
  ) {
    void notifyUsersForEvent({
      tenantId: req.tenantId!,
      eventType: "blocking_status_changes",
      title: "Job Status Needs Attention",
      body: `Job ${updatedJob.job_ref || updatedJob.id} moved to ${updatedJob.status}.`,
      url: `/jobs/${updatedJob.id}`,
      eventKey: `job_blocking_status:${updatedJob.id}:${updatedJob.status}`,
      targetRoles: ["admin", "office_staff"],
      data: { jobId: updatedJob.id, status: updatedJob.status },
    }).catch((err) => console.error("[push-events] job_blocking_status failed:", err));
  }

  if (
    previousJobMeta
    && updatedJob.status
    && previousJobMeta.status !== updatedJob.status
    && updatedJob.status === "requires_follow_up"
  ) {
    void notifyUsersForEvent({
      tenantId: req.tenantId!,
      eventType: "operational_exceptions",
      title: "Operational Exception",
      body: `Job ${updatedJob.job_ref || updatedJob.id} now requires follow-up.`,
      url: `/jobs/${updatedJob.id}`,
      eventKey: `job_operational_exception:${updatedJob.id}:requires_follow_up`,
      targetRoles: ["admin", "office_staff"],
      data: { jobId: updatedJob.id },
    }).catch((err) => console.error("[push-events] job_operational_exception failed:", err));
  }

  if (
    ["high", "urgent"].includes(String(updatedJob.priority || ""))
    && !updatedJob.assigned_technician_id
    && updatedJob.status === "scheduled"
  ) {
    void notifyUsersForEvent({
      tenantId: req.tenantId!,
      eventType: "sla_breach_risk",
      title: "SLA Risk",
      body: `High priority job ${updatedJob.job_ref || updatedJob.id} is unassigned.`,
      url: `/jobs/${updatedJob.id}`,
      eventKey: `job_sla_risk:${updatedJob.id}`,
      targetRoles: ["admin", "office_staff"],
      data: { jobId: updatedJob.id },
    }).catch((err) => console.error("[push-events] job_sla_risk failed:", err));
  }

  const parsedUpdatedJob = UpdateJobResponse.parse(data);
  res.json({
    ...parsedUpdatedJob,
    ...(followUpWarning ? { follow_up_warning: followUpWarning } : {}),
    service_catalogue_id: (data as Record<string, unknown>).service_catalogue_id ?? null,
    visit_intent: (data as Record<string, unknown>).visit_intent ?? "standard",
  });
});

router.get("/products/search", requireAuth, requireTenant, async (req: AuthenticatedRequest, res): Promise<void> => {
  const q = (req.query.q as string || "").trim();
  let query = supabaseAdmin
    .from("product_catalogue")
    .select("id, name, default_price")
    .eq("tenant_id", req.tenantId!)
    .eq("is_active", true)
    .order("name")
    .limit(20);
  if (q) {
    query = query.ilike("name", `%${q}%`);
  }
  const { data, error } = await query;
  if (error) { res.status(500).json({ error: error.message }); return; }
  res.json(data || []);
});

router.get("/jobs/:id/parts", requireAuth, requireTenant, requirePlanFeature("job_management"), async (req: AuthenticatedRequest, res): Promise<void> => {
  const jobId = toSingleParam(req.params.id);
  if (!jobId) { res.status(400).json({ error: "Missing job id" }); return; }

  if (req.userRole === "technician") {
    const isOwner = await verifyTechnicianOwnership(jobId, req.userId, req.tenantId);
    if (!isOwner) { res.status(403).json({ error: "Not authorized" }); return; }
  }

  let q = supabaseAdmin.from("job_parts").select("*").eq("job_id", jobId).order("created_at", { ascending: true });
  if (req.tenantId) q = q.eq("tenant_id", req.tenantId);
  const { data, error } = await q;
  if (error) { res.status(500).json({ error: error.message }); return; }
  res.json(data || []);
});

router.post("/jobs/:id/parts", requireAuth, requireTenant, requirePlanFeature("job_management"), requireEditableBilling, async (req: AuthenticatedRequest, res): Promise<void> => {
  const jobId = toSingleParam(req.params.id);
  if (!jobId) { res.status(400).json({ error: "Missing job id" }); return; }

  const { part_name, quantity, serial_number, unit_price, catalogue_item_id, status } = req.body;
  if (!part_name || typeof part_name !== "string") {
    res.status(400).json({ error: "part_name is required" }); return;
  }
  const validStatuses = ["fitted", "to_order"];
  const partStatus = validStatuses.includes(status) ? status : "fitted";

  if (req.userRole === "technician") {
    const isOwner = await verifyTechnicianOwnership(jobId, req.userId, req.tenantId);
    if (!isOwner) { res.status(403).json({ error: "Not authorized" }); return; }
  }

  let jobCheck = supabaseAdmin.from("jobs").select("id").eq("id", jobId);
  if (req.tenantId) jobCheck = jobCheck.eq("tenant_id", req.tenantId);
  const { data: jobExists } = await jobCheck.single();
  if (!jobExists) { res.status(404).json({ error: "Job not found" }); return; }

  const { data, error } = await supabaseAdmin.from("job_parts").insert({
    job_id: jobId,
    part_name: part_name.trim(),
    quantity: typeof quantity === "number" && quantity > 0 ? quantity : 1,
    serial_number: serial_number || null,
    unit_price: typeof unit_price === "number" && unit_price >= 0 ? unit_price : null,
    catalogue_item_id: typeof catalogue_item_id === "string" ? catalogue_item_id : null,
    status: partStatus,
    tenant_id: req.tenantId,
  }).select().single();

  if (error) { res.status(500).json({ error: error.message }); return; }

  // Auto-sync price back to catalogue when a linked part is added with a price
  if (data.catalogue_item_id && data.unit_price != null && ["admin", "office_staff", "super_admin"].includes(req.userRole || "")) {
    await supabaseAdmin.from("product_catalogue").update({ default_price: data.unit_price }).eq("id", data.catalogue_item_id).eq("tenant_id", req.tenantId!);
  }

  res.status(201).json(data);
});

router.delete("/jobs/:id/parts/:partId", requireAuth, requireTenant, requirePlanFeature("job_management"), requireEditableBilling, async (req: AuthenticatedRequest, res): Promise<void> => {
  const jobId = toSingleParam(req.params.id);
  const partId = toSingleParam(req.params.partId);
  if (!jobId || !partId) { res.status(400).json({ error: "Missing ids" }); return; }

  if (req.userRole === "technician") {
    const isOwner = await verifyTechnicianOwnership(jobId, req.userId, req.tenantId);
    if (!isOwner) { res.status(403).json({ error: "Not authorized" }); return; }
  }

  let q = supabaseAdmin.from("job_parts").delete().eq("id", partId).eq("job_id", jobId);
  if (req.tenantId) q = q.eq("tenant_id", req.tenantId);
  await q;
  res.sendStatus(204);
});

router.get("/jobs/:id/schedule-history", requireAuth, requireTenant, requirePlanFeature("job_management"), async (req: AuthenticatedRequest, res): Promise<void> => {
  const jobId = toSingleParam(req.params.id);
  if (req.userRole === "technician") {
    const isOwner = await verifyTechnicianOwnership(jobId, req.userId, req.tenantId);
    if (!isOwner) { res.status(403).json({ error: "You can only view jobs assigned to you" }); return; }
  }
  let q = supabaseAdmin
    .from("job_schedule_history")
    .select("id, job_id, previous_date, previous_time, new_date, new_time, reason, created_at, changed_by")
    .eq("job_id", jobId);
  if (req.tenantId) q = q.eq("tenant_id", req.tenantId);
  q = q.order("created_at", { ascending: false });
  const { data, error } = await q;
  if (error) { res.status(500).json({ error: error.message }); return; }
  const entries = (data || []).map((e: Record<string, unknown>) => ({
    id: e.id,
    job_id: e.job_id,
    previous_date: e.previous_date,
    previous_time: e.previous_time,
    new_date: e.new_date,
    new_time: e.new_time,
    reason: e.reason,
    created_at: e.created_at,
    changed_by_name: "Unknown",
  }));
  res.json(entries);
});

router.get("/jobs/:id/time-entries", requireAuth, requireTenant, requirePlanFeature("job_management"), async (req: AuthenticatedRequest, res): Promise<void> => {
  const jobId = toSingleParam(req.params.id);
  if (!jobId) { res.status(400).json({ error: "Missing job id" }); return; }

  if (req.userRole === "technician") {
    const isOwner = await verifyTechnicianOwnership(jobId, req.userId, req.tenantId);
    if (!isOwner) { res.status(403).json({ error: "Not authorized" }); return; }
  }

  let q = supabaseAdmin.from("job_time_entries").select("*").eq("job_id", jobId).order("arrival_time", { ascending: true });
  if (req.tenantId) q = q.eq("tenant_id", req.tenantId);
  const { data, error } = await q;
  if (error) { res.status(500).json({ error: error.message }); return; }

  const rawEntries = data || [];
  const creatorIds = [...new Set(rawEntries.map((e: Record<string, unknown>) => e.created_by).filter(Boolean))] as string[];
  let profileMap: Record<string, string> = {};
  if (creatorIds.length > 0) {
    const { data: profiles } = await supabaseAdmin.from("profiles").select("id, full_name").in("id", creatorIds);
    if (profiles) {
      profileMap = Object.fromEntries(profiles.map((p: Record<string, unknown>) => [p.id as string, p.full_name as string]));
    }
  }
  const entries = rawEntries.map((e: Record<string, unknown>) => ({
    ...e,
    created_by_name: (e.created_by ? profileMap[e.created_by as string] : null) || null,
  }));
  res.json(entries);
});

router.post("/jobs/:id/time-entries", requireAuth, requireTenant, requirePlanFeature("job_management"), requireEditableBilling, async (req: AuthenticatedRequest, res): Promise<void> => {
  const jobId = toSingleParam(req.params.id);
  if (!jobId) { res.status(400).json({ error: "Missing job id" }); return; }

  const { arrival_time, departure_time, notes, hourly_rate, callout_fee } = req.body;
  if (!arrival_time) {
    res.status(400).json({ error: "arrival_time is required" }); return;
  }

  if (req.userRole === "technician") {
    const isOwner = await verifyTechnicianOwnership(jobId, req.userId, req.tenantId);
    if (!isOwner) { res.status(403).json({ error: "Not authorized" }); return; }
  }

  let jobCheck = supabaseAdmin.from("jobs").select("id").eq("id", jobId);
  if (req.tenantId) jobCheck = jobCheck.eq("tenant_id", req.tenantId);
  const { data: jobExists } = await jobCheck.single();
  if (!jobExists) { res.status(404).json({ error: "Job not found" }); return; }

  const { data, error } = await supabaseAdmin.from("job_time_entries").insert({
    job_id: jobId,
    arrival_time,
    departure_time: departure_time || null,
    notes: notes || null,
    hourly_rate: hourly_rate != null ? parseFloat(hourly_rate) : null,
    callout_fee: callout_fee != null ? parseFloat(callout_fee) : null,
    created_by: req.userId,
    tenant_id: req.tenantId,
  }).select().single();

  if (error) { res.status(500).json({ error: error.message }); return; }
  res.status(201).json(data);
});

router.patch("/jobs/:id/time-entries/:entryId", requireAuth, requireTenant, requirePlanFeature("job_management"), requireEditableBilling, async (req: AuthenticatedRequest, res): Promise<void> => {
  const jobId = toSingleParam(req.params.id);
  const entryId = toSingleParam(req.params.entryId);
  if (!jobId || !entryId) { res.status(400).json({ error: "Missing ids" }); return; }

  if (req.userRole === "technician") {
    const isOwner = await verifyTechnicianOwnership(jobId, req.userId, req.tenantId);
    if (!isOwner) { res.status(403).json({ error: "Not authorized" }); return; }
  }

  let entryQ = supabaseAdmin.from("job_time_entries").select("created_by").eq("id", entryId).eq("job_id", jobId);
  if (req.tenantId) entryQ = entryQ.eq("tenant_id", req.tenantId);
  const { data: existing } = await entryQ.single();
  if (!existing) { res.status(404).json({ error: "Time entry not found" }); return; }

  const isAdmin = req.userRole === "admin" || req.userRole === "super_admin";
  const isAuthor = (existing as Record<string, unknown>).created_by === req.userId;
  if (!isAdmin && !isAuthor) {
    res.status(403).json({ error: "You can only edit your own time entries" }); return;
  }

  const { arrival_time, departure_time, notes, hourly_rate, callout_fee } = req.body;
  const updates: Record<string, unknown> = {};
  if (arrival_time !== undefined) updates.arrival_time = arrival_time;
  if (departure_time !== undefined) updates.departure_time = departure_time || null;
  if (notes !== undefined) updates.notes = notes || null;
  if (hourly_rate !== undefined) updates.hourly_rate = hourly_rate != null ? parseFloat(hourly_rate) : null;
  if (callout_fee !== undefined) updates.callout_fee = callout_fee != null ? parseFloat(callout_fee) : null;

  if (Object.keys(updates).length === 0) { res.status(400).json({ error: "No fields to update" }); return; }

  let upQ = supabaseAdmin.from("job_time_entries").update(updates).eq("id", entryId).eq("job_id", jobId);
  if (req.tenantId) upQ = upQ.eq("tenant_id", req.tenantId);
  const { data, error } = await upQ.select().single();
  if (error) { res.status(500).json({ error: error.message }); return; }
  res.json(data);
});

router.delete("/jobs/:id/time-entries/:entryId", requireAuth, requireTenant, requirePlanFeature("job_management"), requireEditableBilling, async (req: AuthenticatedRequest, res): Promise<void> => {
  const jobId = toSingleParam(req.params.id);
  const entryId = toSingleParam(req.params.entryId);
  if (!jobId || !entryId) { res.status(400).json({ error: "Missing ids" }); return; }

  if (req.userRole === "technician") {
    const isOwner = await verifyTechnicianOwnership(jobId, req.userId, req.tenantId);
    if (!isOwner) { res.status(403).json({ error: "Not authorized" }); return; }
  }

  let entryQ = supabaseAdmin.from("job_time_entries").select("created_by").eq("id", entryId).eq("job_id", jobId);
  if (req.tenantId) entryQ = entryQ.eq("tenant_id", req.tenantId);
  const { data: entry } = await entryQ.single();
  if (!entry) { res.status(404).json({ error: "Time entry not found" }); return; }

  const isAdmin = req.userRole === "admin" || req.userRole === "super_admin";
  const isAuthor = (entry as Record<string, unknown>).created_by === req.userId;
  if (!isAdmin && !isAuthor) {
    res.status(403).json({ error: "You can only delete your own time entries" }); return;
  }

  let delQ = supabaseAdmin.from("job_time_entries").delete().eq("id", entryId).eq("job_id", jobId);
  if (req.tenantId) delQ = delQ.eq("tenant_id", req.tenantId);
  await delQ;
  res.sendStatus(204);
});

router.patch("/jobs/:id/parts/:partId", requireAuth, requireTenant, requireEditableBilling, async (req: AuthenticatedRequest, res): Promise<void> => {
  const jobId = toSingleParam(req.params.id);
  const partId = toSingleParam(req.params.partId);
  if (!jobId || !partId) { res.status(400).json({ error: "Missing ids" }); return; }

  if (req.userRole === "technician") {
    const isOwner = await verifyTechnicianOwnership(jobId, req.userId, req.tenantId);
    if (!isOwner) { res.status(403).json({ error: "Not authorized" }); return; }
  }

  const { part_name, quantity, serial_number, unit_price, update_catalogue_price, status } = req.body;
  const updates: Record<string, unknown> = {};
  if (part_name !== undefined) updates.part_name = String(part_name).trim();
  if (quantity !== undefined) updates.quantity = typeof quantity === "number" && quantity > 0 ? Math.round(quantity * 1000) / 1000 : 1;
  if (serial_number !== undefined) updates.serial_number = serial_number || null;
  if (unit_price !== undefined) updates.unit_price = typeof unit_price === "number" && unit_price >= 0 ? unit_price : null;
  if (status !== undefined && ["fitted", "to_order"].includes(status)) updates.status = status;

  if (Object.keys(updates).length === 0) { res.status(400).json({ error: "No fields to update" }); return; }

  let q = supabaseAdmin.from("job_parts").update(updates).eq("id", partId).eq("job_id", jobId);
  if (req.tenantId) q = q.eq("tenant_id", req.tenantId);
  const { data, error } = await q.select().single();
  if (error) { res.status(500).json({ error: error.message }); return; }
  if (!data) { res.status(404).json({ error: "Part not found" }); return; }

  if (update_catalogue_price && unit_price !== undefined && data.catalogue_item_id && ["admin", "office_staff", "super_admin"].includes(req.userRole || "")) {
    await supabaseAdmin.from("product_catalogue").update({ default_price: data.unit_price }).eq("id", data.catalogue_item_id).eq("tenant_id", req.tenantId!);
  }

  res.json(data);
});

// ─── Service Catalogue Search ───────────────────────────────────────────────

router.get("/job-type-options", requireAuth, requireTenant, async (req: AuthenticatedRequest, res): Promise<void> => {
  const { data, error } = await supabaseAdmin
    .from("service_catalogue")
    .select("id, name, booking_duration_minutes")
    .eq("tenant_id", req.tenantId!)
    .eq("is_active", true)
    .eq("show_in_job_type_dropdown", true)
    .order("name", { ascending: true });

  if (error) { res.status(500).json({ error: error.message }); return; }

  const options = (data || [])
    .map((row: { id: string; name: string; booking_duration_minutes?: number | null }) => ({
      id: row.id,
      name: row.name,
      booking_duration_minutes: row.booking_duration_minutes ?? null,
      category: "service",
      is_active: true,
    }))
    .filter((row: { id: string | null }) => typeof row.id === "string");

  res.json(options);
});

router.get("/services/search", requireAuth, requireTenant, async (req: AuthenticatedRequest, res): Promise<void> => {
  const q = (req.query.q as string || "").trim();
  let query = supabaseAdmin
    .from("service_catalogue")
    .select("id, name, default_price")
    .eq("tenant_id", req.tenantId!)
    .eq("is_active", true)
    .order("name")
    .limit(20);
  if (q) {
    query = query.ilike("name", `%${q}%`);
  }
  const { data, error } = await query;
  if (error) { res.status(500).json({ error: error.message }); return; }
  res.json(data || []);
});

// ─── Job Services CRUD ───────────────────────────────────────────────────────

router.get("/jobs/:id/services", requireAuth, requireTenant, requirePlanFeature("job_management"), async (req: AuthenticatedRequest, res): Promise<void> => {
  const jobId = toSingleParam(req.params.id);
  if (!jobId) { res.status(400).json({ error: "Missing job id" }); return; }

  if (req.userRole === "technician") {
    const isOwner = await verifyTechnicianOwnership(jobId, req.userId, req.tenantId);
    if (!isOwner) { res.status(403).json({ error: "Not authorized" }); return; }
  }

  let q = supabaseAdmin.from("job_services").select("*").eq("job_id", jobId).order("created_at", { ascending: true });
  if (req.tenantId) q = q.eq("tenant_id", req.tenantId);
  const { data, error } = await q;
  if (error) { res.status(500).json({ error: error.message }); return; }
  res.json(data || []);
});

router.post("/jobs/:id/services", requireAuth, requireTenant, requirePlanFeature("job_management"), requireEditableBilling, async (req: AuthenticatedRequest, res): Promise<void> => {
  const jobId = toSingleParam(req.params.id);
  if (!jobId) { res.status(400).json({ error: "Missing job id" }); return; }

  const { service_name, quantity, unit_price, catalogue_item_id } = req.body;
  if (!service_name || typeof service_name !== "string") {
    res.status(400).json({ error: "service_name is required" }); return;
  }

  if (req.userRole === "technician") {
    const isOwner = await verifyTechnicianOwnership(jobId, req.userId, req.tenantId);
    if (!isOwner) { res.status(403).json({ error: "Not authorized" }); return; }
  }

  let jobCheck = supabaseAdmin.from("jobs").select("id").eq("id", jobId);
  if (req.tenantId) jobCheck = jobCheck.eq("tenant_id", req.tenantId);
  const { data: jobExists } = await jobCheck.single();
  if (!jobExists) { res.status(404).json({ error: "Job not found" }); return; }

  const { data, error } = await supabaseAdmin.from("job_services").insert({
    job_id: jobId,
    service_name: service_name.trim(),
    quantity: typeof quantity === "number" && quantity > 0 ? Math.round(quantity * 1000) / 1000 : 1,
    unit_price: typeof unit_price === "number" && unit_price >= 0 ? unit_price : null,
    catalogue_item_id: typeof catalogue_item_id === "string" ? catalogue_item_id : null,
    tenant_id: req.tenantId,
  }).select().single();

  if (error) { res.status(500).json({ error: error.message }); return; }

  // Auto-sync price back to catalogue when a linked service is added with a price
  if (data.catalogue_item_id && data.unit_price != null && ["admin", "office_staff", "super_admin"].includes(req.userRole || "")) {
    await supabaseAdmin.from("service_catalogue").update({ default_price: data.unit_price }).eq("id", data.catalogue_item_id).eq("tenant_id", req.tenantId!);
  }

  res.status(201).json(data);
});

router.delete("/jobs/:id/services/:serviceId", requireAuth, requireTenant, requirePlanFeature("job_management"), requireEditableBilling, async (req: AuthenticatedRequest, res): Promise<void> => {
  const jobId = toSingleParam(req.params.id);
  const serviceId = toSingleParam(req.params.serviceId);
  if (!jobId || !serviceId) { res.status(400).json({ error: "Missing ids" }); return; }

  if (req.userRole === "technician") {
    const isOwner = await verifyTechnicianOwnership(jobId, req.userId, req.tenantId);
    if (!isOwner) { res.status(403).json({ error: "Not authorized" }); return; }
  }

  let q = supabaseAdmin.from("job_services").delete().eq("id", serviceId).eq("job_id", jobId);
  if (req.tenantId) q = q.eq("tenant_id", req.tenantId);
  await q;
  res.sendStatus(204);
});

router.patch("/jobs/:id/services/:serviceId", requireAuth, requireTenant, requireEditableBilling, async (req: AuthenticatedRequest, res): Promise<void> => {
  const jobId = toSingleParam(req.params.id);
  const serviceId = toSingleParam(req.params.serviceId);
  if (!jobId || !serviceId) { res.status(400).json({ error: "Missing ids" }); return; }

  if (req.userRole === "technician") {
    const isOwner = await verifyTechnicianOwnership(jobId, req.userId, req.tenantId);
    if (!isOwner) { res.status(403).json({ error: "Not authorized" }); return; }
  }

  const { service_name, quantity, unit_price, update_catalogue_price } = req.body;
  const updates: Record<string, unknown> = {};
  if (service_name !== undefined) updates.service_name = String(service_name).trim();
  if (quantity !== undefined) updates.quantity = typeof quantity === "number" && quantity > 0 ? Math.round(quantity * 1000) / 1000 : 1;
  if (unit_price !== undefined) updates.unit_price = typeof unit_price === "number" && unit_price >= 0 ? unit_price : null;

  if (Object.keys(updates).length === 0) { res.status(400).json({ error: "No fields to update" }); return; }

  let q = supabaseAdmin.from("job_services").update(updates).eq("id", serviceId).eq("job_id", jobId);
  if (req.tenantId) q = q.eq("tenant_id", req.tenantId);
  const { data, error } = await q.select().single();
  if (error) { res.status(500).json({ error: error.message }); return; }
  if (!data) { res.status(404).json({ error: "Service not found" }); return; }

  if (update_catalogue_price && unit_price !== undefined && data.catalogue_item_id && ["admin", "office_staff", "super_admin"].includes(req.userRole || "")) {
    await supabaseAdmin.from("service_catalogue").update({ default_price: data.unit_price }).eq("id", data.catalogue_item_id).eq("tenant_id", req.tenantId!);
  }

  res.json(data);
});

export async function buildInvoiceData(
  jobId: string,
  tenantId: string | null | undefined
): Promise<InvoiceData | null> {
  let jobQ = supabaseAdmin.from("jobs").select("*, customers(first_name, last_name, email, phone, mobile, address_line1, address_line2, city, county, postcode)").eq("id", jobId);
  if (tenantId) jobQ = jobQ.eq("tenant_id", tenantId);
  const { data: job } = await jobQ.single();
  if (!job) return null;

  let settingsQ = supabaseAdmin.from("company_settings").select("*").eq("singleton_id", "default");
  if (tenantId) settingsQ = settingsQ.eq("tenant_id", tenantId);
  const { data: settings } = await settingsQ.maybeSingle();

  let partsQ = supabaseAdmin.from("job_parts").select("*").eq("job_id", jobId);
  if (tenantId) partsQ = partsQ.eq("tenant_id", tenantId);
  const { data: parts } = await partsQ;

  let servicesQ = supabaseAdmin.from("job_services").select("*").eq("job_id", jobId).order("created_at", { ascending: true });
  if (tenantId) servicesQ = servicesQ.eq("tenant_id", tenantId);
  const { data: jobServices } = await servicesQ;

  let timeQ = supabaseAdmin.from("job_time_entries").select("*").eq("job_id", jobId).order("arrival_time", { ascending: true });
  if (tenantId) timeQ = timeQ.eq("tenant_id", tenantId);
  const { data: timeEntries } = await timeQ;

  const defaultHourlyRate = Number(settings?.default_hourly_rate) || 0;
  const callOutFee = Number(settings?.call_out_fee) || 0;
  const rawVat = Number(settings?.default_vat_rate);
  const vatRate = (Number.isFinite(rawVat) && settings?.default_vat_rate != null) ? rawVat : 0;
  const paymentTermsDays = settings?.default_payment_terms_days != null ? Number(settings.default_payment_terms_days) : 30;
  const currency = settings?.currency || "GBP";

  const customer = job.customers as { first_name: string; last_name: string; email?: string; phone?: string; mobile?: string; address_line1?: string; address_line2?: string; city?: string; county?: string; postcode?: string } | null;
  const customerName = customer ? `${customer.first_name} ${customer.last_name}` : "Unknown";
  const customerAddressParts = [customer?.address_line1, customer?.address_line2, customer?.city, customer?.county, customer?.postcode].filter(Boolean);

  const companyAddressParts = [settings?.address_line1, settings?.address_line2, settings?.city, settings?.county, settings?.postcode].filter(Boolean);

  const hasTimeEntries = !!(timeEntries && timeEntries.length > 0);

  let calloutRatesList: { id: string; name: string; amount: number; hourly_rate: number | null }[] = [];
  if (hasTimeEntries && tenantId) {
    const { data: rates } = await supabaseAdmin.from("callout_rates").select("*").eq("tenant_id", tenantId).eq("is_active", true).order("sort_order");
    if (rates) calloutRatesList = rates as typeof calloutRatesList;
  }

  const lines: InvoiceLineItem[] = [];
  let totalLabourCost = 0;
  let totalCallOutCost = 0;

  const attendanceSummaryLines: string[] = [];

  const techNameMap = new Map<string, string>();
  if (timeEntries && timeEntries.length > 0) {
    const techIds = [...new Set((timeEntries as { created_by?: string }[]).map(e => e.created_by).filter(Boolean))] as string[];
    if (techIds.length > 0) {
      const { data: profiles } = await supabaseAdmin.from("profiles").select("id, first_name, last_name").in("id", techIds);
      if (profiles) {
        for (const p of profiles as { id: string; first_name: string; last_name: string }[]) {
          techNameMap.set(p.id, `${p.first_name} ${p.last_name}`.trim());
        }
      }
    }
  }

  if (timeEntries) {
    for (const e of timeEntries as { arrival_time: string; departure_time: string | null; hourly_rate: number | null; created_by?: string; notes?: string | null }[]) {
      if (!e.arrival_time || !e.departure_time) continue;
      const diffMs = new Date(e.departure_time).getTime() - new Date(e.arrival_time).getTime();
      if (diffMs <= 0) continue;

      const hours = diffMs / (1000 * 60 * 60);
      const totalMins = Math.round(diffMs / 60000);
      const durationH = Math.floor(totalMins / 60);
      const durationM = totalMins % 60;
      const durationStr = durationH > 0 ? `${durationH}h ${durationM}m` : `${durationM}m`;
      const arrDate = new Date(e.arrival_time);
      const depDate = new Date(e.departure_time);
      const dateStr = arrDate.toLocaleDateString("en-GB", {
        weekday: "short",
        day: "2-digit",
        month: "short",
        year: "numeric",
        timeZone: BUSINESS_TIMEZONE,
      });
      const arrTime = arrDate.toLocaleTimeString("en-GB", {
        hour: "2-digit",
        minute: "2-digit",
        hour12: false,
        timeZone: BUSINESS_TIMEZONE,
      });
      const depTime = depDate.toLocaleTimeString("en-GB", {
        hour: "2-digit",
        minute: "2-digit",
        hour12: false,
        timeZone: BUSINESS_TIMEZONE,
      });
      const techName = e.created_by ? techNameMap.get(e.created_by) : null;
      const entryNotes = typeof e.notes === "string" ? e.notes.trim() : "";
      attendanceSummaryLines.push(`${dateStr}: ${arrTime} - ${depTime} (${durationStr})${techName ? ` — ${techName}` : ""}${entryNotes ? `\n  Note: ${entryNotes}` : ""}`);

      const rate = e.hourly_rate != null ? Number(e.hourly_rate) : defaultHourlyRate;

      // Prefer callout_fee stored on the entry; fall back to matching by hourly_rate for legacy entries
      const storedCalloutFee = (e as Record<string, unknown>).callout_fee != null
        ? Number((e as Record<string, unknown>).callout_fee)
        : null;
      let entryCalloutFee: number;
      let rateName: string;
      if (storedCalloutFee != null) {
        entryCalloutFee = storedCalloutFee;
        const matchedCallout = calloutRatesList.find(r => Number(r.amount) === storedCalloutFee);
        rateName = matchedCallout?.name || "Standard";
      } else {
        const matchedCallout = calloutRatesList.find(r => r.hourly_rate != null && Number(r.hourly_rate) === rate);
        entryCalloutFee = matchedCallout ? Number(matchedCallout.amount) : callOutFee;
        rateName = matchedCallout?.name || "Standard";
      }

      const hasCallout = entryCalloutFee > 0;
      const calloutCost = hasCallout ? entryCalloutFee : 0;
      const billableHrs = hasCallout ? Math.max(0, hours - 1) : hours;
      const billableCost = Math.round(billableHrs * rate * 100) / 100;

      if (hasCallout) {
        lines.push({
          description: `${rateName} - Call-out (first hour)`,
          quantity: 1,
          unit_price: entryCalloutFee,
          total: entryCalloutFee,
          item_name: "callout",
          arrival_time: e.arrival_time,
          departure_time: e.departure_time,
          hourly_rate: rate,
          callout_fee: entryCalloutFee,
          notes: entryNotes || null,
        });
        totalCallOutCost += entryCalloutFee;
      }

      if (billableHrs > 0 && rate > 0) {
        const roundedHrs = Math.round(billableHrs * 10000) / 10000;
        lines.push({
          description: `${rateName} - Labour (after first hour)`,
          quantity: roundedHrs,
          unit_price: rate,
          total: billableCost,
          item_name: "labour",
          arrival_time: hasCallout ? null : e.arrival_time,
          departure_time: hasCallout ? null : e.departure_time,
          hourly_rate: rate,
          callout_fee: hasCallout ? null : 0,
          notes: hasCallout ? null : (entryNotes || null),
        });
        totalLabourCost += billableCost;
      }
    }
  }

  if (parts) {
    for (const p of parts as { part_name: string; quantity: number; unit_price: number | null; serial_number: string | null; status: string | null; catalogue_item_id: string | null }[]) {
      const up = Number(p.unit_price) || 0;
      const toOrder = p.status === "to_order";
      lines.push({
        description: p.part_name,
        quantity: p.quantity,
        unit_price: up,
        total: toOrder ? 0 : up * p.quantity,
        item_name: "product",
        serial_number: p.serial_number ?? null,
        status: p.status || "fitted",
        catalogue_item_id: p.catalogue_item_id ?? null,
      });
    }
  }

  if (jobServices) {
    for (const s of jobServices as { service_name: string; quantity: number; unit_price: number | null; catalogue_item_id: string | null }[]) {
      const up = Number(s.unit_price) || 0;
      lines.push({
        description: s.service_name,
        quantity: s.quantity,
        unit_price: up,
        total: up * s.quantity,
        item_name: "service",
        catalogue_item_id: s.catalogue_item_id ?? null,
      });
    }
  }

  if (lines.length === 0) {
    const desc = job.description || `${job.job_type || "Service"} job`;
    lines.push({ description: desc, quantity: 1, unit_price: 0, total: 0 });
  }

  const partsTotal = lines.filter(l => l.item_name === "product").reduce((sum, l) => sum + l.total, 0);
  const servicesTotal = lines.filter(l => l.item_name === "service").reduce((sum, l) => sum + l.total, 0);
  const labourTotal = totalLabourCost;
  const callOutTotal = totalCallOutCost;

  const subtotal = lines.reduce((sum, l) => sum + l.total, 0);
  const vatAmount = Math.round(subtotal * vatRate / 100 * 100) / 100;
  const total = subtotal + vatAmount;

  const invoiceDate = new Date().toISOString().slice(0, 10);
  const dueDate = new Date(Date.now() + paymentTermsDays * 86400000).toISOString().slice(0, 10);
  const invoiceNumber = generateInvoiceNumber(job.created_at, job.id.substring(0, 6));

  return {
    invoice_number: invoiceNumber,
    invoice_date: invoiceDate,
    due_date: dueDate,
    currency,
    company_name: settings?.name || settings?.trading_name || "",
    company_address: companyAddressParts.join(", "),
    company_email: settings?.email || "",
    company_phone: settings?.phone || "",
    company_vat_number: settings?.vat_number || "",
    customer_name: customerName,
    customer_first_name: customer?.first_name || "",
    customer_last_name: customer?.last_name || "",
    customer_email: customer?.email || "",
    customer_address: customerAddressParts.join(", "),
    customer_phone: customer?.phone || "",
    customer_mobile: customer?.mobile || "",
    customer_address_line1: customer?.address_line1 || "",
    customer_address_line2: customer?.address_line2 || "",
    customer_city: customer?.city || "",
    customer_county: customer?.county || "",
    customer_postcode: customer?.postcode || "",
    job_id: job.id,
    job_ref: job.job_ref || `JOB-${job.id.slice(0, 8).toUpperCase()}`,
    job_type: job.job_type,
    job_description: job.description || `${job.job_type} job`,
    lines,
    parts_total: partsTotal,
    services_total: servicesTotal,
    labour_total: labourTotal,
    call_out_fee: callOutTotal,
    subtotal,
    vat_rate: vatRate,
    vat_amount: vatAmount,
    total,
    attendance_summary: attendanceSummaryLines.length > 0
      ? `Attendance:\n${attendanceSummaryLines.join("\n")}`
      : undefined,
    payment_terms_days: paymentTermsDays,
  };
}

router.get("/jobs/:id/invoice-summary", requireAuth, requireTenant, requireRole("admin", "office_staff", "bookkeeper", "accountant"), requirePlanFeature("invoicing"), async (req: AuthenticatedRequest, res): Promise<void> => {
  const jobId = toSingleParam(req.params.id);
  const invoiceData = await buildInvoiceData(jobId, req.tenantId);
  if (!invoiceData) { res.status(404).json({ error: "Job not found" }); return; }
  res.json(invoiceData);
});

router.get("/jobs/:id/invoice-export", requireAuth, requireTenant, requireRole("admin", "office_staff", "bookkeeper", "accountant"), requirePlanFeature("invoicing"), async (req: AuthenticatedRequest, res): Promise<void> => {
  const jobId = toSingleParam(req.params.id);
  const format = (req.query.format as string) || "csv";

  let statusQ = supabaseAdmin.from("jobs").select("status").eq("id", jobId);
  if (req.tenantId) statusQ = statusQ.eq("tenant_id", req.tenantId);
  const { data: jobRow } = await statusQ.single();
  if (!jobRow) { res.status(404).json({ error: "Job not found" }); return; }
  if (jobRow.status !== "completed" && jobRow.status !== "invoiced") {
    res.status(400).json({ error: "Only completed or invoiced jobs can be exported" }); return;
  }

  const invoiceData = await buildInvoiceData(jobId, req.tenantId);
  if (!invoiceData) { res.status(404).json({ error: "Job not found" }); return; }

  const safeName = invoiceData.customer_name.replace(/[^a-zA-Z0-9]/g, "-");
  let content: string;
  let contentType: string;
  let ext: string;

  switch (format) {
    case "quickbooks":
      content = generateQuickBooksIIF([invoiceData]);
      contentType = "text/plain";
      ext = "iif";
      break;
    case "xero":
      content = generateXeroCSV([invoiceData]);
      contentType = "text/csv";
      ext = "csv";
      break;
    case "sage":
      content = generateSageCSV([invoiceData]);
      contentType = "text/csv";
      ext = "csv";
      break;
    default:
      content = generateUniversalCSV([invoiceData]);
      contentType = "text/csv";
      ext = "csv";
  }

  const filename = `${invoiceData.invoice_number}-${safeName}.${ext}`;
  res.setHeader("Content-Type", contentType);
  res.setHeader("Content-Disposition", `attachment; filename="${filename}"`);
  res.send(content);
});

router.post("/jobs/bulk-invoice-export", requireAuth, requireTenant, requireRole("admin", "office_staff", "bookkeeper", "accountant"), requirePlanFeature("invoicing"), async (req: AuthenticatedRequest, res): Promise<void> => {
  const { job_ids, format } = req.body as { job_ids?: string[]; format?: string };
  if (!job_ids || !Array.isArray(job_ids) || job_ids.length === 0) {
    res.status(400).json({ error: "job_ids array is required" }); return;
  }
  if (job_ids.length > 100) {
    res.status(400).json({ error: "Maximum 100 jobs per export" }); return;
  }

  let statusQ = supabaseAdmin.from("jobs").select("id, status").in("id", job_ids);
  if (req.tenantId) statusQ = statusQ.eq("tenant_id", req.tenantId);
  const { data: jobRows } = await statusQ;
  const exportableIds = (jobRows || [])
    .filter((j: { status: string }) => j.status === "completed" || j.status === "invoiced")
    .map((j: { id: string }) => j.id);

  if (exportableIds.length === 0) {
    res.status(400).json({ error: "No completed or invoiced jobs found in the selection" }); return;
  }

  const invoices: InvoiceData[] = [];
  for (const jid of exportableIds) {
    const data = await buildInvoiceData(jid, req.tenantId);
    if (data) invoices.push(data);
  }

  if (invoices.length === 0) { res.status(404).json({ error: "No valid jobs found" }); return; }

  let content: string;
  let contentType: string;
  let ext: string;
  const fmt = format || "csv";

  switch (fmt) {
    case "quickbooks":
      content = generateQuickBooksIIF(invoices);
      contentType = "text/plain";
      ext = "iif";
      break;
    case "xero":
      content = generateXeroCSV(invoices);
      contentType = "text/csv";
      ext = "csv";
      break;
    case "sage":
      content = generateSageCSV(invoices);
      contentType = "text/csv";
      ext = "csv";
      break;
    default:
      content = generateUniversalCSV(invoices);
      contentType = "text/csv";
      ext = "csv";
  }

  const date = new Date().toISOString().slice(0, 10);
  const filename = `bulk-invoices-${date}.${ext}`;
  res.setHeader("Content-Type", contentType);
  res.setHeader("Content-Disposition", `attachment; filename="${filename}"`);
  res.send(content);
});

router.post("/quick-record", requireAuth, requireTenant, requireRole("admin", "office_staff", "technician"), async (req: AuthenticatedRequest, res): Promise<void> => {
  const { customer_id, property_id, appliance_id, form_type, description } = req.body;

  if (!customer_id || !property_id || !form_type) {
    res.status(400).json({ error: "customer_id, property_id, and form_type are required" });
    return;
  }

  const validFormTypes: Record<string, { jobType: string; feature: string | null }> = {
    "service-record": { jobType: "service", feature: null },
    "breakdown-report": { jobType: "breakdown", feature: null },
    "commissioning": { jobType: "installation", feature: "commissioning_forms" },
    "oil-tank-inspection": { jobType: "inspection", feature: "oil_tank_forms" },
    "oil-tank-risk-assessment": { jobType: "inspection", feature: "oil_tank_forms" },
    "combustion-analysis": { jobType: "service", feature: "combustion_analysis" },
    "burner-setup": { jobType: "service", feature: "oil_tank_forms" },
    "fire-valve-test": { jobType: "inspection", feature: "oil_tank_forms" },
    "oil-line-vacuum-test": { jobType: "inspection", feature: "oil_tank_forms" },
    "job-completion": { jobType: "service", feature: null },
    "heat-pump-service": { jobType: "service", feature: "heat_pump_forms" },
    "heat-pump-commissioning": { jobType: "installation", feature: "heat_pump_forms" },
  };

  const formConfig = validFormTypes[form_type];
  if (!formConfig) {
    res.status(400).json({ error: `Invalid form_type: ${form_type}` });
    return;
  }

  if (formConfig.feature) {
    // All plans are flat-rate and include all form types — no gate needed.
  }

  const fkChecks: Array<{ table: string; id: string }> = [
    { table: "customers", id: customer_id },
    { table: "properties", id: property_id },
  ];
  if (appliance_id) fkChecks.push({ table: "appliances", id: appliance_id });

  const ownershipResult = await verifyMultipleTenantOwnership(
    fkChecks,
    req.tenantId,
  );
  if (!ownershipResult.valid) {
    res.status(400).json({ error: ownershipResult.failedTable ? `Invalid ${ownershipResult.failedTable} reference` : "Invalid references" });
    return;
  }

  const { data: prop } = await supabaseAdmin
    .from("properties")
    .select("customer_id")
    .eq("id", property_id)
    .single();
  if (prop && prop.customer_id !== customer_id) {
    res.status(400).json({ error: "Property does not belong to selected customer" });
    return;
  }

  if (appliance_id) {
    const { data: appliance } = await supabaseAdmin
      .from("appliances")
      .select("property_id")
      .eq("id", appliance_id)
      .single();
    if (appliance && appliance.property_id !== property_id) {
      res.status(400).json({ error: "Appliance does not belong to selected property" });
      return;
    }
  }

  const today = new Date().toISOString().slice(0, 10);

  const jobPayload: Record<string, unknown> = {
    customer_id,
    property_id,
    job_type: formConfig.jobType,
    priority: "medium",
    status: "in_progress",
    scheduled_date: today,
    description: description || `Quick record - ${form_type.replace(/-/g, " ")}`,
    tenant_id: req.tenantId,
    assigned_technician_id: req.userId,
  };

  if (appliance_id) {
    jobPayload.appliance_id = appliance_id;
  }

  const { data: job, error } = await supabaseAdmin
    .from("jobs")
    .insert(jobPayload)
    .select("id")
    .single();

  if (error) {
    res.status(500).json({ error: error.message });
    return;
  }

  res.status(201).json({
    job_id: job.id,
    form_url: `/jobs/${job.id}/${form_type}`,
  });
});

const FORM_TABLE_MAP: Record<string, { table: string; label: string; fieldMap: Record<string, string> }> = {
  service_record: {
    table: "service_records",
    label: "Service Record",
    fieldMap: {
      arrival_time: "Arrival Time", departure_time: "Departure Time",
      visual_inspection: "Visual Inspection", appliance_condition: "Appliance Condition",
      flue_inspection: "Flue Inspection",
      appliance_make: "Appliance Make", appliance_manufacturer_date: "Appliance Manufacturer Date",
      appliance_model: "Appliance Model", appliance_serial: "Appliance Serial",
      appliance_type: "Appliance Type", appliance_output: "Appliance Output",
      appliance_location_within_property: "Appliance Location Within Property",
      fuel_supply_type_details: "Fuel Supply Type Details", nozzle_size_fitted: "Nozzle Size",
      oil_pressure: "Pump Pressure", burner_make_model: "Burner Make / Model",
      combustion_co2: "Combustion CO2", combustion_co: "Combustion CO",
      combustion_o2: "Combustion O2", combustion_temp: "Combustion Temp",
      combustion_efficiency: "Combustion Efficiency",
      modulation_readings: "Sapphire Modulation Readings",
      stage_two_combustion_co2: "Stage 2 CO2", stage_two_combustion_co: "Stage 2 CO",
      stage_two_combustion_o2: "Stage 2 O2", stage_two_combustion_temp: "Stage 2 Flue Temp",
      stage_two_combustion_efficiency: "Stage 2 Efficiency", stage_two_smoke_test: "Stage 2 Smoke Test",
      stage_two_smoke_number: "Stage 2 Smoke Number",
      smoke_test: "Smoke Test", smoke_number: "Smoke Number",
      burner_cleaned: "Burner Cleaned", heat_exchanger_cleaned: "Heat Exchanger Cleaned",
      defects_details: "Defects",
      advisories: "Advisories", parts_required: "Parts Required",
      work_completed: "Work Completed", appliance_safe: "Appliance Safe",
      additional_notes: "Additional Notes",
      gas_tightness_pass: "Gas Tightness Pass",
      gas_standing_pressure: "Gas Standing Pressure", gas_working_pressure: "Gas Working Pressure",
      gas_operating_pressure: "Gas Operating Pressure", gas_burner_pressure: "Gas Burner Pressure",
      gas_heat_input: "Gas Heat Input", co_co2_ratio: "CO/CO2 Ratio",
      flue_spillage_test: "Flue Spillage Test", ventilation_adequate: "Ventilation Adequate",
      gas_meter_type: "Gas Meter Type", gas_safe_engineer_id: "Gas Safe Engineer ID",
      cp12_certificate_number: "CP12 Certificate Number", landlord_certificate: "Landlord Certificate",
      appliance_classification: "Appliance Classification",
      warning_notice_issued: "Warning Notice Issued", warning_notice_type: "Warning Notice Type",
      warning_notice_details: "Warning Notice Details", customer_warned: "Customer Warned",
      gas_valve_checked: "Gas Valve Checked", injectors_checked: "Injectors Checked",
      pilot_checked: "Pilot Checked", ignition_checked: "Ignition Checked",
      gas_pressure_checked: "Gas Pressure Checked",
      oil_check_heat_exchanger: "Heat Exchanger",
      oil_check_combustion_chamber: "Combustion Chamber",
      oil_check_electrodes: "Electrodes",
      oil_check_oring: "O-Ring",
      oil_check_condensate: "Condensate",
      oil_check_oil_pump: "Oil Pump",
      oil_check_air_setting: "Air Setting",
      oil_check_solednoid: "Solednoid",
      oil_check_control_box: "Control Box",
      oil_check_control_panel: "Control Panel",
      oil_check_motor: "Motor",
      oil_check_prv: "PRV",
      oil_check_oil_hoses: "Oil Hose/s",
    },
  },
  breakdown_report: {
    table: "breakdown_reports",
    label: "Breakdown Report",
    fieldMap: {
      reported_fault: "Reported Fault", symptoms: "Symptoms",
      diagnostics_performed: "Diagnostics Performed", findings: "Findings",
      parts_required: "Parts Required",
      temporary_fix: "Temporary Fix", permanent_fix: "Permanent Fix",
      appliance_safe: "Appliance Safe",
      return_visit_required: "Return Visit Required", return_visit_notes: "Return Visit Notes",
      additional_notes: "Additional Notes",
    },
  },
  commissioning_record: {
    table: "commissioning_records",
    label: "Commissioning Record",
    fieldMap: {
      gas_safe_engineer_id: "Gas Safe Engineer ID",
      standing_pressure: "Standing Pressure", working_pressure: "Working Pressure",
      operating_pressure: "Operating Pressure", gas_rate_measured: "Gas Rate Measured",
      combustion_co: "Combustion CO", combustion_co2: "Combustion CO2",
      flue_temp: "Flue Temperature",
      ignition_tested: "Ignition Tested", controls_tested: "Controls Tested",
      thermostats_tested: "Thermostats Tested", pressure_relief_tested: "Pressure Relief Tested",
      expansion_vessel_checked: "Expansion Vessel Checked",
      system_flushed: "System Flushed", inhibitor_added: "Inhibitor Added",
      customer_instructions_given: "Customer Instructions Given",
      notes: "Notes",
    },
  },
  job_completion_report: {
    table: "job_completion_reports",
    label: "Job Completion Report",
    fieldMap: {
      work_completed: "Work Completed", outstanding_items: "Outstanding Items",
      defects_found: "Defects Found", advisories: "Advisories",
      customer_advised: "Customer Advised", customer_sign_off: "Customer Sign Off",
      next_service_date: "Next Service Date",
      follow_up_required: "Follow-up Required", follow_up_notes: "Follow-up Notes",
      additional_notes: "Additional Notes",
    },
  },
  burner_setup_record: {
    table: "burner_setup_records",
    label: "Burner Setup Record",
    fieldMap: {
      appliance_make: "Appliance Make", appliance_model: "Appliance Model",
      appliance_serial: "Appliance Serial", appliance_type: "Appliance Type",
      appliance_location: "Appliance Location", fuel_supply_type: "Fuel Supply Type",
      appliance_installation_date: "Appliance Installation Date",
      appliance_warranty_expiry: "Appliance Warranty Expiry",
      nozzle_size: "Nozzle Size", pump_pressure: "Pump Pressure",
      appliance_notes: "Appliance Notes",
      burner_stage: "Burner Configuration",
      modulation_readings: "Sapphire Modulation Readings",
      burner_manufacturer: "Burner Manufacturer", burner_model: "Burner Model",
      burner_serial_number: "Burner Serial Number",
      nozzle_type: "Nozzle Type", nozzle_angle: "Nozzle Angle",
      pump_vacuum: "Pump Vacuum",
      electrode_gap: "Electrode Gap", electrode_position: "Electrode Position",
      air_damper_setting: "Air Damper Setting", head_setting: "Head Setting",
      combustion_co2: "Combustion CO2", combustion_co: "Combustion CO",
      combustion_smoke: "Combustion Smoke", combustion_efficiency: "Combustion Efficiency",
      stage_two_nozzle_size: "Stage 2 Nozzle Size", stage_two_pump_pressure: "Stage 2 Pump Pressure",
      stage_two_air_damper_setting: "Stage 2 Air Damper Setting", stage_two_head_setting: "Stage 2 Head Setting",
      stage_two_combustion_co2: "Stage 2 Combustion CO2", stage_two_combustion_co: "Stage 2 Combustion CO",
      stage_two_combustion_smoke: "Stage 2 Combustion Smoke", stage_two_combustion_efficiency: "Stage 2 Combustion Efficiency",
      additional_notes: "Additional Notes",
    },
  },
  combustion_analysis_record: {
    table: "combustion_analysis_records",
    label: "Combustion Analysis",
    fieldMap: {
      co2_reading: "CO2 Reading", co_reading: "CO Reading", o2_reading: "O2 Reading",
      flue_temperature: "Flue Temperature", ambient_temperature: "Ambient Temperature",
      efficiency: "Efficiency", excess_air: "Excess Air", smoke_number: "Smoke Number",
      ambient_co: "Ambient CO", draft_reading: "Draft Reading",
      instrument_make: "Instrument Make", instrument_model: "Instrument Model",
      instrument_serial: "Instrument Serial", calibration_date: "Calibration Date",
      pass_fail: "Pass/Fail", additional_notes: "Additional Notes",
    },
  },
  fire_valve_test_record: {
    table: "fire_valve_test_records",
    label: "Fire Valve Test",
    fieldMap: {
      valve_location: "Valve Location", valve_type: "Valve Type",
      valve_manufacturer: "Valve Manufacturer", test_date: "Test Date",
      test_method: "Test Method", test_result: "Test Result",
      response_time: "Response Time", reset_successful: "Reset Successful",
      remedial_action: "Remedial Action", additional_notes: "Additional Notes",
    },
  },
  oil_line_vacuum_test: {
    table: "oil_line_vacuum_tests",
    label: "Oil Line Vacuum Test",
    fieldMap: {
      pipe_size: "Pipe Size", pipe_material: "Pipe Material", pipe_length: "Pipe Length",
      number_of_joints: "Number of Joints", initial_vacuum: "Initial Vacuum",
      vacuum_after_5_min: "Vacuum After 5 Min", vacuum_after_10_min: "Vacuum After 10 Min",
      allowable_drop: "Allowable Drop", actual_drop: "Actual Drop",
      pass_fail: "Pass/Fail", remedial_action: "Remedial Action",
      additional_notes: "Additional Notes",
    },
  },
  oil_tank_inspection: {
    table: "oil_tank_inspections",
    label: "Oil Tank Inspection",
    fieldMap: {
      tank_type: "Tank Type", tank_size: "Tank Size", tank_material: "Tank Material",
      tank_location: "Tank Location", tank_age: "Tank Age",
      bunding_type: "Bunding Type", bunding_condition: "Bunding Condition",
      sight_gauge_condition: "Sight Gauge Condition", fill_point_condition: "Fill Point Condition",
      vent_condition: "Vent Condition", filter_condition: "Filter Condition",
      pipework_condition: "Pipework Condition", supports_condition: "Supports Condition",
      overall_condition: "Overall Condition", leaks_found: "Leaks Found",
      leaks_details: "Leaks Details", remedial_actions: "Remedial Actions",
      additional_notes: "Additional Notes",
    },
  },
  oil_tank_risk_assessment: {
    table: "oil_tank_risk_assessments",
    label: "Oil Tank Risk Assessment",
    fieldMap: {
      site_hazards: "Site Hazards", environmental_risks: "Environmental Risks",
      fire_risk: "Fire Risk", access_risk: "Access Risk",
      likelihood_rating: "Likelihood Rating", severity_rating: "Severity Rating",
      overall_risk_rating: "Overall Risk Rating", control_measures: "Control Measures",
      further_actions_required: "Further Actions Required",
      assessor_name: "Assessor Name", assessor_qualification: "Assessor Qualification",
      assessment_date: "Assessment Date", additional_notes: "Additional Notes",
    },
  },
  heat_pump_service_record: {
    table: "heat_pump_service_records",
    label: "Heat Pump Service",
    fieldMap: {
      refrigerant_type: "Refrigerant Type",
      refrigerant_pressure_high: "Refrigerant Pressure (High)",
      refrigerant_pressure_low: "Refrigerant Pressure (Low)",
      flow_temp: "Flow Temperature", return_temp: "Return Temperature",
      delta_t: "Delta T", cop_reading: "COP Reading",
      compressor_amps: "Compressor Amps",
      outdoor_unit_condition: "Outdoor Unit Condition",
      indoor_unit_condition: "Indoor Unit Condition",
      controls_checked: "Controls Checked", filter_condition: "Filter Condition",
      dhw_cylinder_checked: "DHW Cylinder Checked", dhw_cylinder_temp: "DHW Cylinder Temp",
      defects_found: "Defects Found", defects_details: "Defects Details",
      advisories: "Advisories", appliance_safe: "Appliance Safe",
      follow_up_required: "Follow-up Required", follow_up_notes: "Follow-up Notes",
      additional_notes: "Additional Notes",
    },
  },
  heat_pump_commissioning_record: {
    table: "heat_pump_commissioning_records",
    label: "Heat Pump Commissioning",
    fieldMap: {
      heat_loss_kwh: "Heat Loss (kWh)", design_flow_temp: "Design Flow Temp",
      refrigerant_type: "Refrigerant Type", refrigerant_charge_weight: "Refrigerant Charge Weight",
      commissioning_pressure_high: "Commissioning Pressure (High)",
      commissioning_pressure_low: "Commissioning Pressure (Low)",
      measured_cop: "Measured COP",
      expansion_vessel_checked: "Expansion Vessel Checked",
      safety_devices_checked: "Safety Devices Checked",
      controls_commissioned: "Controls Commissioned",
      buffer_tank_checked: "Buffer Tank Checked", cylinder_checked: "Cylinder Checked",
      system_flushed: "System Flushed", inhibitor_added: "Inhibitor Added",
      customer_instructions_given: "Customer Instructions Given",
      notes: "Notes",
    },
  },
  dhw_cylinder_commissioning_record: {
    table: "dhw_cylinder_commissioning_records",
    label: "DHW Cylinder Commissioning Record",
    fieldMap: {
      jurisdiction: "Jurisdiction",
      cylinder_type: "Cylinder Type",
      install_work_type: "Work Type",
      install_compliance_route: "Compliance Route",
      install_notification_reference: "Notification/Certificate Ref",

      cylinder_manufacturer: "Manufacturer",
      cylinder_model: "Model",
      cylinder_serial_number: "Serial Number",
      cylinder_capacity_litres: "Capacity (L)",
      cylinder_heat_source: "Heat Source",
      cylinder_max_working_pressure_bar: "Max Working Pressure (bar)",
      cylinder_operating_pressure_bar: "Operating Pressure (bar)",
      cylinder_manufacturer_instructions_available: "Manufacturer Instructions Available",

      safety_cylinder_thermostat: "Cylinder Thermostat",
      safety_thermal_cut_out: "Thermal Cut-out",
      safety_immersion_thermostat_overheat: "Immersion Thermostat/Overheat",
      safety_motorised_valve_operation: "Motorised Valve",
      safety_tp_relief_valve: "T/P Relief Valve",
      safety_expansion_relief_valve: "Expansion Relief Valve",
      safety_no_isolation_valve_before_relief: "No Isolating Valve Before Relief",
      safety_safety_valves_manually_tested: "Safety Valves Tested",
      safety_discharge_visible_at_tundish: "Discharge Visible At Tundish",

      expansion_incoming_static_pressure_bar: "Incoming Static Pressure (bar)",
      expansion_prv_fitted: "PRV Fitted",
      expansion_prv_setting_bar: "PRV Setting (bar)",
      expansion_method: "Expansion Method",
      expansion_vessel_size_litres: "Expansion Vessel Size (L)",
      expansion_vessel_precharge_checked: "Pre-charge Checked",
      expansion_vessel_precharge_pressure_bar: "Pre-charge Pressure (bar)",
      expansion_cold_control_group: "Cold Control Group",
      expansion_strainer_check_valve: "Strainer/Check Valve",
      expansion_no_leaks: "No Leaks",

      discharge_tundish_fitted: "Tundish Fitted",
      discharge_tundish_visible_positioned: "Tundish Visible/Positioned",
      discharge_valve_to_tundish_length_ok: "Valve to Tundish Length Acceptable",
      discharge_d1_pipe_size: "D1 Pipe Size",
      discharge_d2_pipe_size: "D2 Pipe Size",
      discharge_d2_continuous_fall: "D2 Continuous Fall",
      discharge_d2_terminates_safely: "D2 Terminates Safely",
      discharge_termination_location: "Discharge Termination Location",

      temp_cylinder_thermostat_setting_c: "Cylinder Thermostat Setting (C)",
      temp_stored_hot_water_temp_c: "Stored Hot Water Temp (C)",
      temp_nearest_hot_outlet_temp_c: "Nearest Hot Outlet Temp (C)",
      temp_bath_present: "Bath Present",
      temp_bath_hot_water_temperature_c: "Bath Hot Water Temp (C)",
      temp_tmv_fitted: "Bath TMV Fitted",
      temp_tmv_absence_note: "TMV Absence Note",

      functional_filled_and_purged: "Filled and Air Purged",
      functional_heated_to_operating_temp: "Heated to Operating Temp",
      functional_controls_cycled: "Controls Cycled",
      functional_safety_valves_tested: "Safety Valves Tested",
      functional_no_leaks_after_heat_up: "No Leaks After Heat-up",
      functional_no_unwanted_discharge: "No Unwanted Discharge",
      functional_warning_label_visible: "Warning Label Visible",
      functional_user_instructions_explained: "User Instructions Explained",

      defects_found: "Defects Found",
      defects_severity: "Defect Severity",
      defects_notes: "Defect Notes",
      defects_remedial_action: "Remedial Action",
      defects_further_work_required: "Further Work Required",
      final_status: "Final Status",
      form_status: "Form Status",
      completed_at: "Completed At",
      photo_data_plate: "Data Plate Photo",
      photo_tundish: "Tundish Photo",
      photo_discharge: "Discharge Termination Photo",
      photo_defects_count: "Defect Photo Count",
    },
  },
};

function normalizeRecordForPdf(formType: string, rawRecord: Record<string, unknown>): Record<string, unknown> {
  if (formType !== "dhw_cylinder_commissioning_record") {
    return rawRecord;
  }

  const getObj = (key: string): Record<string, unknown> => {
    const val = rawRecord[key];
    return val && typeof val === "object" ? (val as Record<string, unknown>) : {};
  };

  const installation = getObj("installation_type");
  const cylinder = getObj("cylinder_details");
  const safety = getObj("safety_controls");
  const expansion = getObj("expansion_cold_inlet");
  const discharge = getObj("discharge_pipework");
  const temp = getObj("temperature_readings");
  const functional = getObj("functional_tests");
  const defects = getObj("defects");
  const photos = getObj("photo_uploads");

  const asText = (v: unknown): string => {
    if (v == null) return "";
    if (Array.isArray(v)) return v.join(", ");
    if (typeof v === "object") {
      const rec = v as Record<string, unknown>;
      return String(rec.file_name || rec.id || rec.url || rec.signed_url || "");
    }
    return String(v);
  };

  const defectsList = Array.isArray(photos.defect_photos) ? (photos.defect_photos as unknown[]) : [];

  return {
    ...rawRecord,
    jurisdiction: rawRecord.jurisdiction,
    cylinder_type: rawRecord.cylinder_type,
    install_work_type: installation.work_type,
    install_compliance_route: installation.compliance_route,
    install_notification_reference: installation.notification_reference,

    cylinder_manufacturer: cylinder.manufacturer,
    cylinder_model: cylinder.model,
    cylinder_serial_number: cylinder.serial_number,
    cylinder_capacity_litres: cylinder.capacity_litres,
    cylinder_heat_source: Array.isArray(cylinder.heat_source) ? (cylinder.heat_source as unknown[]).join(", ") : cylinder.heat_source,
    cylinder_max_working_pressure_bar: cylinder.max_working_pressure_bar,
    cylinder_operating_pressure_bar: cylinder.operating_pressure_bar,
    cylinder_manufacturer_instructions_available: cylinder.manufacturer_instructions_available,

    safety_cylinder_thermostat: safety.cylinder_thermostat,
    safety_thermal_cut_out: safety.thermal_cut_out,
    safety_immersion_thermostat_overheat: safety.immersion_thermostat_overheat,
    safety_motorised_valve_operation: safety.motorised_valve_operation,
    safety_tp_relief_valve: safety.tp_relief_valve,
    safety_expansion_relief_valve: safety.expansion_relief_valve,
    safety_no_isolation_valve_before_relief: safety.no_isolation_valve_before_relief,
    safety_safety_valves_manually_tested: safety.safety_valves_manually_tested,
    safety_discharge_visible_at_tundish: safety.discharge_visible_at_tundish,

    expansion_incoming_static_pressure_bar: expansion.incoming_static_pressure_bar,
    expansion_prv_fitted: expansion.prv_fitted,
    expansion_prv_setting_bar: expansion.prv_setting_bar,
    expansion_method: expansion.expansion_method,
    expansion_vessel_size_litres: expansion.expansion_vessel_size_litres,
    expansion_vessel_precharge_checked: expansion.vessel_precharge_checked,
    expansion_vessel_precharge_pressure_bar: expansion.vessel_precharge_pressure_bar,
    expansion_cold_control_group: expansion.cold_control_group,
    expansion_strainer_check_valve: expansion.strainer_check_valve,
    expansion_no_leaks: expansion.no_leaks,

    discharge_tundish_fitted: discharge.tundish_fitted,
    discharge_tundish_visible_positioned: discharge.tundish_visible_positioned,
    discharge_valve_to_tundish_length_ok: discharge.valve_to_tundish_length_ok,
    discharge_d1_pipe_size: discharge.d1_pipe_size,
    discharge_d2_pipe_size: discharge.d2_pipe_size,
    discharge_d2_continuous_fall: discharge.d2_continuous_fall,
    discharge_d2_terminates_safely: discharge.d2_terminates_safely,
    discharge_termination_location: discharge.termination_location,

    temp_cylinder_thermostat_setting_c: temp.cylinder_thermostat_setting_c,
    temp_stored_hot_water_temp_c: temp.stored_hot_water_temp_c,
    temp_nearest_hot_outlet_temp_c: temp.nearest_hot_outlet_temp_c,
    temp_bath_present: temp.bath_present,
    temp_bath_hot_water_temperature_c: temp.bath_hot_water_temperature_c,
    temp_tmv_fitted: temp.tmv_fitted,
    temp_tmv_absence_note: temp.tmv_absence_note,

    functional_filled_and_purged: functional.filled_and_purged,
    functional_heated_to_operating_temp: functional.heated_to_operating_temp,
    functional_controls_cycled: functional.controls_cycled,
    functional_safety_valves_tested: functional.safety_valves_tested,
    functional_no_leaks_after_heat_up: functional.no_leaks_after_heat_up,
    functional_no_unwanted_discharge: functional.no_unwanted_discharge,
    functional_warning_label_visible: functional.warning_label_visible,
    functional_user_instructions_explained: functional.user_instructions_explained,

    defects_found: defects.defects_found,
    defects_severity: defects.defect_severity,
    defects_notes: defects.defect_notes,
    defects_remedial_action: defects.remedial_action,
    defects_further_work_required: defects.further_work_required,

    final_status: rawRecord.final_status,
    form_status: rawRecord.form_status,
    completed_at: rawRecord.completed_at,
    photo_data_plate: asText(photos.cylinder_data_plate),
    photo_tundish: asText(photos.tundish_photo),
    photo_discharge: asText(photos.discharge_termination_photo),
    photo_defects_count: defectsList.length,
  };
}

router.get("/jobs/:jobId/completed-forms", requireAuth, requireTenant, requirePlanFeature("job_management"), async (req: AuthenticatedRequest, res): Promise<void> => {
  const jobId = toSingleParam(req.params.jobId);
  if (!jobId) { res.status(400).json({ error: "Missing job id" }); return; }

  if (req.userRole === "technician") {
    const isOwner = await verifyTechnicianOwnership(jobId, req.userId, req.tenantId);
    if (!isOwner) { res.status(403).json({ error: "Not authorized" }); return; }
  }

  const completed: Array<{ form_type: string; form_label: string; form_id: string; appliance_id?: string | null }> = [];

  for (const [formType, config] of Object.entries(FORM_TABLE_MAP)) {
    let q = supabaseAdmin.from(config.table).select("*").eq("job_id", jobId);
    if (req.tenantId) q = q.eq("tenant_id", req.tenantId);
    const { data: records } = await q;
    if (records && records.length > 0) {
      for (const rec of records) {
        const record = rec as unknown as Record<string, unknown>;
        completed.push({ form_type: formType, form_label: config.label, form_id: record.id as string, appliance_id: record.appliance_id as string | null | undefined });
      }
    }
  }

  res.json(completed);
});

router.get("/jobs/:jobId/forms/:formType/:formId/pdf", requireAuth, requireTenant, requirePlanFeature("job_management"), async (req: AuthenticatedRequest, res): Promise<void> => {
  const jobId = toSingleParam(req.params.jobId);
  const formType = toSingleParam(req.params.formType);
  const formId = toSingleParam(req.params.formId);
  if (!jobId || !formType || !formId) { res.status(400).json({ error: "Missing parameters" }); return; }

  const config = FORM_TABLE_MAP[formType];
  if (!config) { res.status(400).json({ error: `Unknown form type: ${formType}` }); return; }

  if (req.userRole === "technician") {
    const isOwner = await verifyTechnicianOwnership(jobId, req.userId, req.tenantId);
    if (!isOwner) { res.status(403).json({ error: "Not authorized" }); return; }
  }

  let jobQ = supabaseAdmin.from("jobs").select("*, customers(first_name, last_name, phone, mobile, address_line1, address_line2, city, county, postcode), profiles(full_name), appliances(fuel_type), properties(address_line1, city, postcode)").eq("id", jobId);
  if (req.tenantId) jobQ = jobQ.eq("tenant_id", req.tenantId);
  const { data: job, error: jobErr } = await jobQ.single();
  if (jobErr || !job) { res.status(404).json({ error: "Job not found" }); return; }

  let recQ = supabaseAdmin.from(config.table).select("*").eq("id", formId).eq("job_id", jobId);
  if (req.tenantId) recQ = recQ.eq("tenant_id", req.tenantId);
  const { data: record, error: recErr } = await recQ.maybeSingle();
  if (recErr || !record) { res.status(404).json({ error: "Form record not found" }); return; }

  const customer = job.customers as Record<string, unknown> | null;
  const customerName = customer ? `${customer.first_name || ""} ${customer.last_name || ""}`.trim() : "N/A";
  const customerPhone = customer ? ((customer.phone as string) || (customer.mobile as string) || "N/A") : "N/A";
  const customerAddress = customer
    ? [customer.address_line1, customer.address_line2, customer.city, customer.county, customer.postcode].filter(Boolean).join(", ") || "N/A"
    : "N/A";
  const technicianName = (job.profiles as Record<string, unknown>)?.full_name as string || "N/A";
  const prop = job.properties as Record<string, unknown> | null;
  let propertyAddress = "N/A";
  if (prop) {
    const parts = [prop.address_line1, prop.city, prop.postcode].filter(Boolean);
    propertyAddress = parts.join(", ");
  }

  const { data: companySettings } = await supabaseAdmin
    .from("company_settings")
    .select("*")
    .eq("tenant_id", req.tenantId!)
    .eq("singleton_id", "default")
    .maybeSingle();
  const pdfCompany: PdfCompanySettings | undefined = companySettings ? {
    name: (companySettings as Record<string, unknown>).name as string | null,
    trading_name: (companySettings as Record<string, unknown>).trading_name as string | null,
    company_number: (companySettings as Record<string, unknown>).company_number as string | null,
    address_line1: (companySettings as Record<string, unknown>).address_line1 as string | null,
    address_line2: (companySettings as Record<string, unknown>).address_line2 as string | null,
    city: (companySettings as Record<string, unknown>).city as string | null,
    county: (companySettings as Record<string, unknown>).county as string | null,
    postcode: (companySettings as Record<string, unknown>).postcode as string | null,
    phone: (companySettings as Record<string, unknown>).phone as string | null,
    email: (companySettings as Record<string, unknown>).email as string | null,
    website: (companySettings as Record<string, unknown>).website as string | null,
    gas_safe_number: (companySettings as Record<string, unknown>).gas_safe_number as string | null,
    oftec_number: (companySettings as Record<string, unknown>).oftec_number as string | null,
    vat_number: (companySettings as Record<string, unknown>).vat_number as string | null,
  } : undefined;

  const appliance = job.appliances as { fuel_type: string } | null;
  const fuelType = await getFormFuelType(formType, record as Record<string, unknown>, req.tenantId!, appliance?.fuel_type || "oil");
  const scheduledDate = job.scheduled_date || "";

  const normalizedRecord = normalizeRecordForPdf(formType, record as Record<string, unknown>);

  const pdfBuffer = generateFormPdf(
    formType,
    config.label,
    normalizedRecord,
    config.fieldMap,
    {
      jobRef: job.job_ref || job.id.slice(0, 8).toUpperCase(),
      customerName,
      customerAddress,
      customerPhone,
      propertyAddress,
      technicianName,
      scheduledDate,
    },
    pdfCompany,
    fuelType,
  );

  const safeLabel = config.label.replace(/[^a-zA-Z0-9]/g, "_");
  const filename = `${safeLabel}_${job.job_ref || job.id.slice(0, 8).toUpperCase()}.pdf`;

  res.setHeader("Content-Type", "application/pdf");
  res.setHeader("Content-Disposition", `attachment; filename="${filename}"`);
  res.send(pdfBuffer);
});

const invoiceAttachmentProtection = [
  requireRole("admin", "office_staff", "bookkeeper", "accountant"),
  requirePlanFeature("invoicing"),
  requireTenantInvoicing,
].map((middleware): RequestHandler => (req, res, next) => {
  if (req.body?.invoice_id !== undefined) {
    return middleware(req, res, next);
  }
  next();
});

router.post("/jobs/:jobId/email-forms", requireAuth, requireTenant, requirePlanFeature("job_management"), ...invoiceAttachmentProtection, async (req: AuthenticatedRequest, res): Promise<void> => {
  const jobId = req.params.jobId;
  if (!jobId) { res.status(400).json({ error: "Missing job id" }); return; }

  const { to, cc, forms, photo_ids, invoice_id, customer_message, attachments: uploadedFiles } = (req.body ?? {}) as {
    to?: string;
    cc?: string;
    forms?: Array<{ form_type: string; form_id: string }>;
    photo_ids?: string[];
    invoice_id?: string;
    customer_message?: string;
    attachments?: unknown;
  };
  const hasForms = forms && Array.isArray(forms) && forms.length > 0;
  const hasPhotos = photo_ids && Array.isArray(photo_ids) && photo_ids.length > 0;
  if (customer_message !== undefined && typeof customer_message !== "string") {
    res.status(400).json({ error: "customer_message must be a string" }); return;
  }
  const trimmedCustomerMessage = customer_message?.trim() || "";

  const parsedAttachments = parseEmailAttachments(uploadedFiles);
  if ("error" in parsedAttachments) {
    res.status(400).json({ error: parsedAttachments.error }); return;
  }
  const uploadedFileNames = parsedAttachments.attachments.map(({ filename }) => filename);
  const validation = validateJobEmailSendRequest({
    to, cc, forms, photo_ids, invoice_id, customer_message: trimmedCustomerMessage, hasUploadedFiles: uploadedFileNames.length > 0,
  });
  if (!validation.ok) {
    res.status(400).json({ error: validation.error }); return;
  }

  if (hasForms) {
    for (const f of forms!) {
      if (!FORM_TABLE_MAP[f.form_type]) { res.status(400).json({ error: `Unknown form type: ${f.form_type}` }); return; }
    }
  }

  let jobQ = supabaseAdmin.from("jobs").select("*, customers(first_name, last_name, email, phone, mobile, address_line1, address_line2, city, county, postcode), profiles(full_name), appliances(fuel_type)").eq("id", jobId);
  if (req.tenantId) jobQ = jobQ.eq("tenant_id", req.tenantId);
  const { data: job, error: jobErr } = await jobQ.single();
  if (jobErr || !job) { res.status(404).json({ error: "Job not found" }); return; }

  if (req.userRole === "technician" && !await isAssignedToJob(job.id, req.userId, req.tenantId)) {
    res.status(403).json({ error: "You can only email forms for jobs assigned to you" }); return;
  }

  let tenantQ = supabaseAdmin.from("tenants").select("company_name").eq("id", req.tenantId!);
  const { data: tenant } = await tenantQ.single();
  const companyName = (tenant as Record<string, unknown>)?.company_name as string || "Your Service Provider";

  const { data: companySettings } = await supabaseAdmin
    .from("company_settings")
    .select("*")
    .eq("tenant_id", req.tenantId!)
    .eq("singleton_id", "default")
    .maybeSingle();

  const pdfCompany: PdfCompanySettings | undefined = companySettings ? {
    name: (companySettings as Record<string, unknown>).name as string | null,
    trading_name: (companySettings as Record<string, unknown>).trading_name as string | null,
    company_number: (companySettings as Record<string, unknown>).company_number as string | null,
    address_line1: (companySettings as Record<string, unknown>).address_line1 as string | null,
    address_line2: (companySettings as Record<string, unknown>).address_line2 as string | null,
    city: (companySettings as Record<string, unknown>).city as string | null,
    county: (companySettings as Record<string, unknown>).county as string | null,
    postcode: (companySettings as Record<string, unknown>).postcode as string | null,
    phone: (companySettings as Record<string, unknown>).phone as string | null,
    email: (companySettings as Record<string, unknown>).email as string | null,
    website: (companySettings as Record<string, unknown>).website as string | null,
    gas_safe_number: (companySettings as Record<string, unknown>).gas_safe_number as string | null,
    oftec_number: (companySettings as Record<string, unknown>).oftec_number as string | null,
    vat_number: (companySettings as Record<string, unknown>).vat_number as string | null,
  } : undefined;

  const customer = job.customers as {
    first_name: string;
    last_name: string;
    phone?: string;
    mobile?: string;
    address_line1?: string;
    address_line2?: string;
    city?: string;
    county?: string;
    postcode?: string;
  } | null;
  const customerName = customer ? `${customer.first_name} ${customer.last_name}` : "Customer";
  const customerPhone = customer?.phone || customer?.mobile || "N/A";
  const customerAddress = customer
    ? [customer.address_line1, customer.address_line2, customer.city, customer.county, customer.postcode].filter(Boolean).join(", ") || "N/A"
    : "N/A";
  const techProfile = job.profiles as { full_name: string } | null;
  const technicianName = techProfile?.full_name || "Technician";
  const jobRef = job.job_ref || `#${job.id.slice(0, 8)}`;

  let propertyAddress = "";
  if (job.property_id) {
    const { data: prop } = await supabaseAdmin
      .from("properties")
      .select("address_line1, city, postcode")
      .eq("id", job.property_id)
      .maybeSingle();
    if (prop) {
      const parts = [
        (prop as Record<string, unknown>).address_line1,
        (prop as Record<string, unknown>).city,
        (prop as Record<string, unknown>).postcode,
      ].filter(Boolean);
      propertyAddress = parts.join(", ");
    }
  }

  const scheduledDate = job.scheduled_date || "";
  const appliance = job.appliances as { fuel_type: string } | null;
  const fuelType = appliance?.fuel_type || "oil";
  const formCtx = {
    jobRef: job.job_ref || job.id.slice(0, 8).toUpperCase(),
    customerName,
    customerAddress,
    customerPhone,
    propertyAddress,
    technicianName,
    scheduledDate,
  };

  const formsIncluded: Array<{ form_type: string; form_label: string; form_id: string }> = [];
  const attachments: EmailAttachment[] = parsedAttachments.attachments;
  let photosAttached = 0;
  const photosIncluded: Array<{ photo_id: string; file_name: string }> = [];
  const photosFailed: string[] = [];
  let invoiceNumber: string | undefined;

  if (invoice_id) {
    const { data: invoice, error: invoiceError } = await supabaseAdmin
      .from("invoices")
      .select("*")
      .eq("id", invoice_id)
      .eq("tenant_id", req.tenantId!)
      .eq("job_id", jobId)
      .eq("type", "invoice")
      .in("status", ["draft", "sent", "overdue", "paid"])
      .maybeSingle();
    if (invoiceError) {
      console.error("[email] Failed to load invoice attachment:", invoiceError);
      res.status(500).json({ error: "Failed to load the selected invoice" }); return;
    }
    if (!invoice) {
      res.status(404).json({ error: "Selected invoice not found for this job" }); return;
    }
    try {
      const { data: lineItems, error: lineItemsError } = await supabaseAdmin
        .from("invoice_line_items")
        .select("*")
        .eq("invoice_id", invoice_id)
        .eq("tenant_id", req.tenantId!)
        .order("sort_order");
      if (lineItemsError) throw new Error(`Failed to load invoice items: ${lineItemsError.message}`);
      const pdfData = await buildPdfData(invoice, lineItems || [], req.tenantId!, true);
      invoiceNumber = pdfData.invoice_number;
      attachments.push({
        filename: `invoice-${invoiceNumber}.pdf`,
        content: generateInvoicePdf(pdfData),
      });
    } catch (error) {
      console.error("[email] Failed to generate invoice attachment:", error);
      res.status(500).json({ error: "Failed to generate the selected invoice PDF. Email was not sent." }); return;
    }
  }

  if (hasPhotos) {
    for (const photoId of photo_ids!) {
      let pq = supabaseAdmin.from("file_attachments").select("*").eq("id", photoId).eq("entity_id", jobId).eq("entity_type", "job");
      if (req.tenantId) pq = pq.eq("tenant_id", req.tenantId);
      const { data: fileRow } = await pq.maybeSingle();
      if (!fileRow) { photosFailed.push(photoId); continue; }
      const fr = fileRow as Record<string, unknown>;
      const storagePath = fr.storage_path as string;
      const fileName = fr.file_name as string;
      const fileType = fr.file_type as string;
      const bucket = (fileType || "").startsWith("image/") ? "service-photos" : "service-documents";
      const { data: fileData, error: dlErr } = await supabaseAdmin.storage.from(bucket).download(storagePath);
      if (dlErr || !fileData) { console.error(`[email] Failed to download photo ${photoId}:`, dlErr); photosFailed.push(photoId); continue; }
      const buf = Buffer.from(await fileData.arrayBuffer());
      const name = fileName || `photo_${photoId}.jpg`;
      attachments.push({ filename: name, content: buf });
      photosIncluded.push({ photo_id: photoId, file_name: name });
      photosAttached++;
    }
  }

  for (const { form_type: formType, form_id: formId } of (forms || [])) {
    const config = FORM_TABLE_MAP[formType];
    if (!config) continue;

    let q = supabaseAdmin.from(config.table).select("*").eq("id", formId).eq("job_id", jobId);
    if (req.tenantId) q = q.eq("tenant_id", req.tenantId);
    const { data: record, error: recErr } = await q.maybeSingle();
    if (recErr) { console.error(`[email] Error fetching ${formType} record ${formId}:`, recErr); continue; }
    if (!record) continue;

    const rec = record as Record<string, unknown>;
    const normalizedRecord = normalizeRecordForPdf(formType, rec);
    const matchedFields = Object.keys(config.fieldMap).filter(k => rec[k] != null && rec[k] !== "" && rec[k] !== "null");
    const unmatchedDbKeys = Object.keys(rec).filter(k => !["id","job_id","technician_id","tenant_id","created_at","updated_at"].includes(k) && !(k in config.fieldMap));
    console.log(`[email-pdf] ${formType}: DB columns=${Object.keys(rec).length}, fieldMap keys=${Object.keys(config.fieldMap).length}, matched=${matchedFields.length}, unmatched DB cols=[${unmatchedDbKeys.join(",")}]`);

    const pdfBuffer = generateFormPdf(
      formType,
      config.label,
      normalizedRecord,
      config.fieldMap,
      formCtx,
      pdfCompany,
      await getFormFuelType(formType, rec, req.tenantId!, fuelType),
    );

    const safeLabel = config.label.replace(/[^a-zA-Z0-9]/g, "_");
    attachments.push({
      filename: `${safeLabel}_${formCtx.jobRef}.pdf`,
      content: pdfBuffer,
    });
    formsIncluded.push({ form_type: formType, form_label: config.label, form_id: formId });
  }

  if (attachments.length === 0 && !trimmedCustomerMessage) {
    res.status(400).json({ error: "No completed forms, photos, or message content found for the selected entries" }); return;
  }

  const subjectParts: string[] = [];
  if (formsIncluded.length > 0) subjectParts.push("Service Forms");
  if (photosAttached > 0) subjectParts.push("Photos");
  if (invoiceNumber) subjectParts.push("Invoice");
  if (uploadedFileNames.length > 0) subjectParts.push("Files");
  const subject = subjectParts.length > 0
    ? `Job ${jobRef} — ${subjectParts.join(" & ")} from ${companyName}`
    : `Message for ${customerName} — Job ${jobRef} from ${companyName}`;
  const formsEmailBodyText = buildJobFormsEmailBodyText({
    customerName,
    companyName,
    jobRef,
    formsIncluded: formsIncluded.map((f) => f.form_label),
    photosAttached,
    invoiceNumber,
    uploadedFileNames,
    customerMessage: trimmedCustomerMessage || null,
  });

  try {
    const emailCompany: EmailCompanyDetails | undefined = pdfCompany ? {
      name: pdfCompany.name,
      trading_name: pdfCompany.trading_name,
      logo_url: (companySettings as Record<string, unknown>)?.logo_url as string | null || null,
      address_line1: pdfCompany.address_line1,
      address_line2: pdfCompany.address_line2,
      city: pdfCompany.city,
      county: pdfCompany.county,
      postcode: pdfCompany.postcode,
      phone: pdfCompany.phone,
      email: pdfCompany.email,
      website: pdfCompany.website,
      gas_safe_number: pdfCompany.gas_safe_number,
      oftec_number: pdfCompany.oftec_number,
      vat_number: pdfCompany.vat_number,
      rates_url: (companySettings as Record<string, unknown>)?.rates_url as string | null || null,
      trading_terms_url: (companySettings as Record<string, unknown>)?.trading_terms_url as string | null || null,
    } : undefined;

    await sendJobFormsEmail(
      to!,
      cc || null,
      subject,
      jobRef,
      customerName,
      companyName,
      formsIncluded.map(f => f.form_label),
      attachments,
      emailCompany,
      photosAttached,
      trimmedCustomerMessage || null,
      invoiceNumber,
      uploadedFileNames,
    );
  } catch (e) {
    const msg = e instanceof Error ? e.message : "Failed to send email";
    res.status(500).json({ error: msg }); return;
  }

  const { data: senderProfile } = await supabaseAdmin.from("profiles").select("full_name").eq("id", req.userId!).single();

  const { error: logErr } = await supabaseAdmin.from("job_email_logs").insert({
    job_id: jobId,
    tenant_id: req.tenantId,
    sent_by: req.userId,
    sent_to: to,
    cc: cc || null,
    subject,
    forms_included: formsIncluded,
    photos_included: photosIncluded.length > 0 ? photosIncluded : null,
    body_text: formsEmailBodyText,
  });
  if (logErr) {
    console.error("[email] Failed to log email send:", logErr);
  }

  const response: Record<string, unknown> = {
    success: true,
    message: `Email sent to ${to}`,
    forms_sent: formsIncluded.map(f => f.form_label),
    photos_sent: photosAttached,
    sender_name: (senderProfile as Record<string, unknown>)?.full_name || null,
    log_saved: !logErr,
  };
  if (photosFailed.length > 0) {
    response.photos_failed = photosFailed.length;
    response.warning = `${photosFailed.length} photo(s) could not be attached`;
  }
  res.json(response);
});

router.get("/jobs/:jobId/email-log", requireAuth, requireTenant, requirePlanFeature("job_management"), async (req: AuthenticatedRequest, res): Promise<void> => {
  const jobId = toSingleParam(req.params.jobId);
  if (!jobId) { res.status(400).json({ error: "Missing job id" }); return; }

  if (req.userRole === "technician") {
    const isOwner = await verifyTechnicianOwnership(jobId, req.userId, req.tenantId);
    if (!isOwner) { res.status(403).json({ error: "Not authorized" }); return; }
  }

  let q = supabaseAdmin.from("job_email_logs").select("*, profiles(full_name)").eq("job_id", jobId).order("created_at", { ascending: false });
  if (req.tenantId) q = q.eq("tenant_id", req.tenantId);
  const { data, error } = await q;
  if (error) { res.status(500).json({ error: error.message }); return; }

  const mapped = (data || []).map((entry: Record<string, unknown>) => ({
    id: entry.id,
    job_id: entry.job_id,
    sent_by: entry.sent_by,
    sent_by_name: (entry.profiles as Record<string, unknown>)?.full_name || null,
    sent_to: entry.sent_to,
    cc: entry.cc,
    subject: entry.subject,
    forms_included: entry.forms_included,
    photos_included: entry.photos_included ?? null,
    body_text: entry.body_text ?? null,
    created_at: entry.created_at,
  }));

  // Include customer-facing emails that are tracked in the tenant audit log but
  // do not have a job_email_logs row: unlinked invoices and service reminders
  // (matched by the customer's email), plus enquiry emails sent before/after
  // conversion (matched by the job id or its linked enquiry ids in metadata).
  const { data: jobCustomer } = await supabaseAdmin
    .from("jobs")
    .select("customer_id, customers(email)")
    .eq("id", jobId)
    .eq("tenant_id", req.tenantId!)
    .maybeSingle();
  const customerEmail = String((jobCustomer?.customers as { email?: string | null } | null)?.email || "").trim().toLowerCase();

  const { data: linkedEnquiries } = await supabaseAdmin
    .from("enquiries")
    .select("id")
    .eq("linked_job_id", jobId)
    .eq("tenant_id", req.tenantId!);
  const enquiryIds = (linkedEnquiries || []).map((e: { id: string }) => e.id);

  const auditSelect = "id, actor_id, status, email_type, to_email, subject, metadata, created_at, profiles!tenant_email_audit_log_actor_id_fkey(full_name)";
  const includedStatuses = ["queued", "accepted", "delivered", "sent"];
  const auditById = new Map<string, Record<string, unknown>>();

  if (customerEmail) {
    const { data: byEmail, error: byEmailErr } = await supabaseAdmin
      .from("tenant_email_audit_log")
      .select(auditSelect)
      .eq("tenant_id", req.tenantId!)
      .eq("to_email", customerEmail)
      .in("status", includedStatuses)
      .order("created_at", { ascending: false })
      .limit(200);
    if (byEmailErr) { res.status(500).json({ error: byEmailErr.message }); return; }
    for (const row of byEmail || []) auditById.set(String(row.id), row);
  }

  const orParts = [`metadata->>jobId.eq.${jobId}`, ...enquiryIds.map((eid) => `metadata->>enquiryId.eq.${eid}`)];
  if (orParts.length > 0) {
    const { data: byMeta, error: byMetaErr } = await supabaseAdmin
      .from("tenant_email_audit_log")
      .select(auditSelect)
      .eq("tenant_id", req.tenantId!)
      .in("status", includedStatuses)
      .or(orParts.join(","))
      .order("created_at", { ascending: false })
      .limit(200);
    if (byMetaErr) { res.status(500).json({ error: byMetaErr.message }); return; }
    for (const row of byMeta || []) auditById.set(String(row.id), row);
  }

  if (auditById.size > 0) {
    const auditEntries = Array.from(auditById.values()).filter((entry: Record<string, unknown>) => {
      const sentAt = new Date(String(entry.created_at)).getTime();
      const toEmail = String(entry.to_email || "").toLowerCase();
      const subject = String(entry.subject || "").trim().toLowerCase();
      return !mapped.some((jobEntry) =>
        String(jobEntry.sent_to || "").toLowerCase() === toEmail
        && String(jobEntry.subject || "").trim().toLowerCase() === subject
        && Math.abs(new Date(String(jobEntry.created_at)).getTime() - sentAt) < 5 * 60 * 1000,
      );
    }).map((entry: Record<string, unknown>) => {
      const emailType = String(entry.email_type || "general");
      const metadata = (entry.metadata as Record<string, unknown> | null) || {};
      const emailTypeLabels: Record<string, string> = {
        enquiry_customer_message: "Message to customer",
        enquiry_acknowledgement: "Enquiry acknowledgement",
        enquiry_not_proceeding: "Not proceeding notice",
      };
      return {
        id: `audit-${String(entry.id)}`,
        job_id: null,
        sent_by: entry.actor_id,
        sent_by_name: (entry.profiles as { full_name?: string | null } | null)?.full_name || "System",
        sent_to: entry.to_email,
        cc: null,
        subject: entry.subject,
        forms_included: [{
          form_type: emailType,
          form_label: emailTypeLabels[emailType] || emailType.replace(/_/g, " "),
          form_id: String(metadata.invoiceId || metadata.invoice_id || entry.id),
        }],
        photos_included: null,
        body_text: null,
        created_at: entry.created_at,
      };
    });

    mapped.push(...auditEntries);
    mapped.sort((left, right) => new Date(String(right.created_at)).getTime() - new Date(String(left.created_at)).getTime());
  }

  res.json(mapped);
});

router.delete("/jobs/:id", requireAuth, requireTenant, requireRole("admin"), requirePlanFeature("job_management"), async (req: AuthenticatedRequest, res): Promise<void> => {
  const params = DeleteJobParams.safeParse(req.params);
  if (!params.success) { res.status(400).json({ error: params.error.message }); return; }

  let activeFollowUpQ = supabaseAdmin
    .from("follow_ups")
    .select("id, status, new_job_id")
    .eq("original_job_id", params.data.id)
    .in("status", ["awaiting_parts", "parts_arrived", "booked"])
    .limit(1);
  if (req.tenantId) activeFollowUpQ = activeFollowUpQ.eq("tenant_id", req.tenantId);
  const { data: activeFollowUp, error: activeFollowUpErr } = await activeFollowUpQ.maybeSingle();
  if (activeFollowUpErr) { res.status(500).json({ error: activeFollowUpErr.message }); return; }
  if (activeFollowUp) {
    res.status(409).json({
      error: activeFollowUp.new_job_id
        ? "Delete the follow-up job before deleting the original job."
        : "Delete or cancel the active follow-up before deleting the original job.",
      follow_up_id: activeFollowUp.id,
      new_job_id: activeFollowUp.new_job_id || null,
    });
    return;
  }

  let q = supabaseAdmin.from("jobs").update({ is_active: false }).eq("id", params.data.id);
  if (req.tenantId) q = q.eq("tenant_id", req.tenantId);

  const { error: deleteErr } = await q;
  if (deleteErr) { res.status(500).json({ error: deleteErr.message }); return; }

  invalidateJobsCache(req.tenantId);
  invalidateCalendarCache(req.tenantId);
  invalidateHomepageCache(req.tenantId);
  queueGoogleCalendarJobSync(req.tenantId!, params.data.id);

  // If this job was created from a follow-up, reset the follow-up back to pre-booked state.
  let linkedFollowUpQ = supabaseAdmin
    .from("follow_ups")
    .select("id, original_job_id")
    .eq("new_job_id", params.data.id)
    .eq("status", "booked")
    .limit(1);
  if (req.tenantId) linkedFollowUpQ = linkedFollowUpQ.eq("tenant_id", req.tenantId);

  const { data: linkedFollowUps, error: linkedFollowUpErr } = await linkedFollowUpQ;
  if (linkedFollowUpErr) { res.status(500).json({ error: linkedFollowUpErr.message }); return; }

  if (linkedFollowUps && linkedFollowUps.length > 0) {
    const linkedFollowUp = linkedFollowUps[0] as { id: string; original_job_id: string };
    let resetQ = supabaseAdmin
      .from("follow_ups")
      .update({
        status: "cancelled",
        new_job_id: null,
        updated_at: new Date().toISOString(),
      })
      .eq("id", linkedFollowUp.id);
    if (req.tenantId) resetQ = resetQ.eq("tenant_id", req.tenantId);

    const { error: resetErr } = await resetQ;
    if (resetErr) { res.status(500).json({ error: resetErr.message }); return; }
  }

  // Make a deleted converted job available for conversion from its enquiry again.
  let resetEnquiryQ = supabaseAdmin
    .from("enquiries")
    .update({
      status: "new",
      linked_job_id: null,
      updated_at: new Date().toISOString(),
    })
    .eq("linked_job_id", params.data.id)
    .eq("status", "converted");
  if (req.tenantId) resetEnquiryQ = resetEnquiryQ.eq("tenant_id", req.tenantId);

  const { error: resetEnquiryErr } = await resetEnquiryQ;
  if (resetEnquiryErr) { res.status(500).json({ error: resetEnquiryErr.message }); return; }

  invalidateJobsCache(req.tenantId);
  invalidateHomepageCache(req.tenantId);
  res.json({ success: true, original_job_id: linkedFollowUps?.[0]?.original_job_id ?? null });
});

/**
 * POST /jobs/:jobId/email-certificate
 * One-tap: collects all completed forms for the job and emails them to the customer.
 */
router.post("/jobs/:jobId/email-certificate", requireAuth, requireTenant, requirePlanFeature("job_management"), async (req: AuthenticatedRequest, res): Promise<void> => {
  const jobId = toSingleParam(req.params.jobId);
  if (!jobId) { res.status(400).json({ error: "Missing job id" }); return; }

  if (req.userRole === "technician") {
    const isOwner = await verifyTechnicianOwnership(jobId, req.userId, req.tenantId);
    if (!isOwner) { res.status(403).json({ error: "Not authorized" }); return; }
  }

  // Fetch job + customer email
  let jobQ = supabaseAdmin
    .from("jobs")
    .select("*, customers(first_name, last_name, email, phone, mobile, address_line1, address_line2, city, county, postcode), profiles(full_name), appliances(fuel_type)")
    .eq("id", jobId);
  if (req.tenantId) jobQ = jobQ.eq("tenant_id", req.tenantId);
  const { data: job, error: jobErr } = await jobQ.single();
  if (jobErr || !job) { res.status(404).json({ error: "Job not found" }); return; }

  const customer = job.customers as {
    first_name: string;
    last_name: string;
    email: string | null;
    phone?: string;
    mobile?: string;
    address_line1?: string;
    address_line2?: string;
    city?: string;
    county?: string;
    postcode?: string;
  } | null;
  if (!customer?.email) {
    res.status(400).json({ error: "Customer has no email address on record" }); return;
  }

  const customerName = `${customer.first_name} ${customer.last_name}`;
  const customerPhone = customer.phone || customer.mobile || "N/A";
  const customerAddress = [customer.address_line1, customer.address_line2, customer.city, customer.county, customer.postcode].filter(Boolean).join(", ") || "N/A";
  const techProfile = job.profiles as { full_name: string } | null;
  const technicianName = techProfile?.full_name || "Technician";
  const jobRef = job.job_ref || `#${job.id.slice(0, 8)}`;

  const [tenantRes, settingsRes] = await Promise.all([
    supabaseAdmin.from("tenants").select("company_name").eq("id", req.tenantId!).single(),
    supabaseAdmin.from("company_settings").select("*").eq("tenant_id", req.tenantId!).eq("singleton_id", "default").maybeSingle(),
  ]);

  const companyName = (tenantRes.data as Record<string, unknown>)?.company_name as string || "Your Service Provider";
  const companySettings = settingsRes.data as Record<string, unknown> | null;

  const pdfCompany: PdfCompanySettings | undefined = companySettings ? {
    name: companySettings.name as string | null,
    trading_name: companySettings.trading_name as string | null,
    company_number: companySettings.company_number as string | null,
    address_line1: companySettings.address_line1 as string | null,
    address_line2: companySettings.address_line2 as string | null,
    city: companySettings.city as string | null,
    county: companySettings.county as string | null,
    postcode: companySettings.postcode as string | null,
    phone: companySettings.phone as string | null,
    email: companySettings.email as string | null,
    website: companySettings.website as string | null,
    gas_safe_number: companySettings.gas_safe_number as string | null,
    oftec_number: companySettings.oftec_number as string | null,
    vat_number: companySettings.vat_number as string | null,
  } : undefined;

  let propertyAddress = "";
  if (job.property_id) {
    const { data: prop } = await supabaseAdmin.from("properties").select("address_line1, city, postcode").eq("id", job.property_id).maybeSingle();
    if (prop) {
      const r = prop as Record<string, unknown>;
      propertyAddress = [r.address_line1, r.city, r.postcode].filter(Boolean).join(", ");
    }
  }

  const scheduledDate = job.scheduled_date || "";
  const appliance = job.appliances as { fuel_type: string } | null;
  const fuelType = appliance?.fuel_type || "oil";
  const formCtx = {
    jobRef: job.job_ref || job.id.slice(0, 8).toUpperCase(),
    customerName,
    customerAddress,
    customerPhone,
    propertyAddress,
    technicianName,
    scheduledDate,
  };

  // Gather all completed forms for this job
  const formsIncluded: Array<{ form_type: string; form_label: string; form_id: string }> = [];
  const attachments: EmailAttachment[] = [];

  for (const [formType, config] of Object.entries(FORM_TABLE_MAP)) {
    let q = supabaseAdmin.from(config.table).select("*").eq("job_id", jobId);
    if (req.tenantId) q = q.eq("tenant_id", req.tenantId);
    const { data: records } = await q;
    if (!records || records.length === 0) continue;

    for (const record of records) {
      const rec = record as Record<string, unknown>;
      const normalizedRecord = normalizeRecordForPdf(formType, rec);
      const pdfBuffer = generateFormPdf(formType, config.label, normalizedRecord, config.fieldMap, formCtx, pdfCompany, await getFormFuelType(formType, rec, req.tenantId!, fuelType));
      const safeLabel = config.label.replace(/[^a-zA-Z0-9]/g, "_");
      attachments.push({ filename: `${safeLabel}_${formCtx.jobRef}.pdf`, content: pdfBuffer });
      formsIncluded.push({ form_type: formType, form_label: config.label, form_id: rec.id as string });
    }
  }

  if (formsIncluded.length === 0) {
    res.status(400).json({ error: "No completed service forms found for this job" }); return;
  }

  const subject = `Job ${jobRef} — Service Certificate from ${companyName}`;
  const certificateBodyText = buildJobFormsEmailBodyText({
    customerName,
    companyName,
    jobRef,
    formsIncluded: formsIncluded.map((f) => f.form_label),
    photosAttached: 0,
  });

  const emailCompany: EmailCompanyDetails | undefined = pdfCompany ? {
    ...pdfCompany,
    logo_url: companySettings?.logo_url as string | null || null,
    rates_url: companySettings?.rates_url as string | null || null,
    trading_terms_url: companySettings?.trading_terms_url as string | null || null,
  } : undefined;

  try {
    await sendJobFormsEmail(
      customer.email,
      null,
      subject,
      jobRef,
      customerName,
      companyName,
      formsIncluded.map(f => f.form_label),
      attachments,
      emailCompany,
      0,
    );
  } catch (e) {
    const msg = e instanceof Error ? e.message : "Failed to send email";
    res.status(500).json({ error: msg }); return;
  }

  await supabaseAdmin.from("job_email_logs").insert({
    job_id: jobId,
    tenant_id: req.tenantId,
    sent_by: req.userId,
    sent_to: customer.email,
    cc: null,
    subject,
    forms_included: formsIncluded,
    photos_included: null,
    body_text: certificateBodyText,
  });

  res.json({ success: true, message: `Certificate emailed to ${customer.email}`, forms_sent: formsIncluded.map(f => f.form_label) });
});

export default router;
