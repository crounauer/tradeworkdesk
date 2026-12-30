import { createHash } from "node:crypto";
import {
  RequestCustomerApprovalBody, RequestEnquiryApprovalBody, RequestJobApprovalBody, RequestJobInvoiceApprovalBody,
  RequestMessageApprovalBody, RequestMoveJobApprovalBody, RequestQuoteApprovalBody,
} from "@workspace/api-zod";
import { calculateInvoiceTotals } from "@workspace/api-zod/invoice-totals";
import type { z } from "zod";
import { loadInvoiceableJob, prepareJobInvoice, saveJobInvoice, type JobInvoicePlan } from "../routes/invoices";
import { resolveJobTechnician } from "./assignable-technician";
import { businessToday } from "./business-date";
import { findMatchingCustomer } from "./customer-duplicates";
import { getCompanySettings, getCustomerDisplayName } from "./invoice-pdf-data";
import { supabaseAdmin } from "./supabase";
import { findTechnicianJobClash } from "./technician-job-clashes";
import { findTechnicianLeaveConflict } from "./technician-leave-conflicts";

type Row = Record<string, unknown>;

/** Nothing was done, and the message says why. */
export class ApprovalRefused extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

export interface ApprovalContext {
  tenantId: string;
  userId: string | undefined;
  /** Calls one of our own routes as the signed-in user, so its usual checks and notifications apply. */
  call: (method: "POST" | "PATCH", path: string, body: Row) => Promise<Row>;
}

export interface ApprovalResult {
  invoice_id?: string;
  invoice_number?: string;
  job_id?: string;
  customer_id?: string;
  enquiry_id?: string;
}

export interface MessageEdits {
  subject?: string;
  body?: string;
}

interface Prepared {
  /** Only one request per action can wait for each of these. */
  entityId: string;
  /** Stored, then prepared again on approval. */
  input: Row;
  preview: Row;
  fingerprint: string;
  /** Does exactly what the preview shows. */
  execute: (edits: MessageEdits) => Promise<{ result: ApprovalResult; preview?: Row }>;
}

export interface ApprovalAction {
  roles: readonly string[];
  needsInvoicing: boolean;
  acceptsEdits: boolean;
  prepare: (input: unknown, context: ApprovalContext) => Promise<Prepared>;
  /** A short record for the audit log. */
  describe: (preview: Row) => Row;
}

const OFFICE_ROLES = ["admin", "office_staff"] as const;
const FINANCE_ROLES = [...OFFICE_ROLES, "bookkeeper", "accountant"] as const;
const PLACEHOLDER = /\[[^\]\n]{2,60}\]|\{\{[^}]*\}\}|<[a-z][\w -]{1,40}>/i;
const LINK = /https?:\/\/|www\.|\b[a-z0-9-]+\.(?:com|net|org|co\.uk|uk|io|info|ly)\b/i;

const sha256 = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const fail = (status: number, message: string): never => { throw new ApprovalRefused(status, message); };
const text = (value: string | undefined) => value?.trim() || null;
const count = (n: number, noun: string) => `${n} ${noun}${n === 1 ? "" : "s"}`;

/** For requests that are not about one existing record: identical ones match, different ones can wait side by side. */
function idFrom(fingerprint: string): string {
  return `${fingerprint.slice(0, 8)}-${fingerprint.slice(8, 12)}-4${fingerprint.slice(13, 16)}-8${fingerprint.slice(17, 20)}-${fingerprint.slice(20, 32)}`;
}

/** Parsing also puts fields in a fixed order, which the database does not preserve. */
function parse<Schema extends z.ZodTypeAny>(schema: Schema, input: unknown): z.output<Schema> {
  const parsed = schema.safeParse(input);
  if (parsed.success) return parsed.data;
  const issue = parsed.error.issues[0];
  return fail(400, `${issue?.path.join(".") || "Request"}: ${issue?.message ?? "invalid"}`);
}

async function findOne(table: string, columns: string, match: Row): Promise<Row | null> {
  const { data, error } = await supabaseAdmin.from(table).select(columns).match(match).maybeSingle();
  if (error) throw new Error(`Could not load ${table}: ${error.message}`);
  return data as Row | null;
}

async function loadCustomer(id: string, tenantId: string): Promise<Row> {
  const customer = await findOne("customers", "id, first_name, last_name, business_name, email, is_active", { id, tenant_id: tenantId });
  if (!customer) return fail(404, "Customer not found");
  if (customer.is_active === false) fail(409, "This customer is no longer active");
  return customer;
}

async function loadOpenEnquiry(id: string, tenantId: string): Promise<Row> {
  const enquiry = await findOne(
    "enquiries",
    "id, status, contact_name, contact_email, contact_phone, address, address_line1, address_line2, city, postcode, linked_customer_id",
    { id, tenant_id: tenantId },
  );
  if (!enquiry) return fail(404, "Enquiry not found");
  return enquiry;
}

const addressOf = (row: Row) => [row.address_line1, row.address_line2, row.city, row.postcode].filter(Boolean).join(", ");

async function loadAddress(id: string, customerId: string, tenantId: string): Promise<string> {
  const property = await findOne(
    "properties", "id, address_line1, address_line2, city, postcode",
    { id, customer_id: customerId, tenant_id: tenantId, is_active: true },
  );
  if (!property) return fail(404, "Property not found for this customer");
  return addressOf(property);
}

// ─── Draft invoice for a completed job ──────────────────────────────────────

/** Covers every saved field, not just the displayed ones. Dates are left out because they follow the day of approval. */
function invoiceFingerprint(plan: JobInvoicePlan, customerName: string): string {
  const { issueDate: _issueDate, dueDate: _dueDate, mergedLineItems, ...rest } = plan;
  // The database does not guarantee the order of parts, so order must not count as a change.
  const lines = mergedLineItems.map(({ sort_order: _order, ...line }) => JSON.stringify(line)).sort();
  return sha256({ ...rest, lines, customer_name: customerName });
}

const createJobInvoice: ApprovalAction = {
  roles: FINANCE_ROLES,
  needsInvoicing: true,
  acceptsEdits: false,
  describe: ({ job_ref, total, currency }) => ({ job_ref, total, currency }),
  async prepare(raw, { tenantId, userId }) {
    const input = parse(RequestJobInvoiceApprovalBody, raw);
    const jobId = input.job_id;
    const loaded = await loadInvoiceableJob(jobId, tenantId);
    if (!loaded.ok) return fail(loaded.status, loaded.error);
    if (loaded.job.status !== "completed") fail(409, "This job has already been invoiced");
    if (!await findOne("jobs", "id", { id: jobId, tenant_id: tenantId, is_active: true })) fail(404, "Job not found");

    const { data: invoices, error } = await supabaseAdmin.from("invoices").select("invoice_number, status")
      .eq("tenant_id", tenantId).eq("job_id", jobId).eq("type", "invoice").neq("status", "cancelled").limit(1);
    if (error) throw new Error(error.message);
    if (invoices?.[0]) fail(409, `This job already has invoice ${invoices[0].invoice_number} (${invoices[0].status})`);

    const customer = await findOne("customers", "first_name, last_name, business_name", { id: loaded.job.customer_id, tenant_id: tenantId });
    const prepared = await prepareJobInvoice(loaded.job, tenantId);
    if (!prepared.ok) {
      if (prepared.status >= 500) throw new Error(prepared.error);
      return fail(prepared.status, prepared.error);
    }
    const { plan } = prepared;
    if (plan.existingDraftInvoice) fail(409, `This job already has invoice ${plan.existingDraftInvoice.invoice_number} (draft)`);
    if (plan.totals.total <= 0) fail(400, "This job has nothing to charge. Add its time, parts or services first.");

    const customerName = getCustomerDisplayName(customer, "Unknown customer");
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
    const unpriced = lines.filter((line) => !line.to_order && line.total === 0).length;
    const toOrder = lines.filter((line) => line.to_order).length;
    return {
      entityId: jobId,
      input,
      preview: {
        job_id: jobId,
        job_ref: plan.jobRef ?? `JOB-${jobId.slice(0, 8).toUpperCase()}`,
        customer_id: plan.customerId,
        customer_name: customerName,
        currency: plan.sourceCurrency ?? "GBP",
        lines,
        subtotal: plan.totals.subtotal,
        vat_rate: Number(plan.sourceVatRate),
        vat_amount: plan.totals.vat_amount,
        total: plan.totals.total,
        works_order: plan.sourceWorksOrder,
        customer_notes: plan.sourceCustomerNotes,
        internal_notes: plan.sourceNotes,
        warnings: [
          ...(unpriced ? [`${count(unpriced, "line")} with no charge`] : []),
          ...(toOrder ? [`${count(toOrder, "line")} still to order, so not charged`] : []),
        ],
      },
      fingerprint: invoiceFingerprint(plan, customerName),
      async execute() {
        const saved = await saveJobInvoice(plan, tenantId, userId);
        if (!saved.ok) throw new Error(saved.error);
        return { result: { invoice_id: saved.invoice.id, invoice_number: saved.invoice.invoice_number } };
      },
    };
  },
};

// ─── Draft quote ────────────────────────────────────────────────────────────

async function loadPriceList(ids: string[], tenantId: string): Promise<Map<string, number | null>> {
  if (ids.length === 0) return new Map();
  const found = await Promise.all(["product_catalogue", "service_catalogue"].map(async (table) => {
    const { data, error } = await supabaseAdmin.from(table).select("id, default_price").eq("tenant_id", tenantId).in("id", ids);
    if (error) throw new Error(`Could not load price list: ${error.message}`);
    return data ?? [];
  }));
  return new Map(found.flat().map((item) => [item.id as string, item.default_price == null ? null : Number(item.default_price)]));
}

const createQuote: ApprovalAction = {
  roles: OFFICE_ROLES,
  needsInvoicing: true,
  acceptsEdits: false,
  describe: ({ customer_name, total, currency }) => ({ customer_name, total, currency }),
  async prepare(raw, { tenantId, call }) {
    const { replaces: _replaces, ...input } = parse(RequestQuoteApprovalBody, raw);
    if (!input.enquiry_id === !input.customer_id) fail(400, "Give either an enquiry_id or a customer_id");

    let customer: Row | null = null;
    let newCustomer: Row | null = null;
    let customerName: string;
    if (input.enquiry_id) {
      const enquiry = await loadOpenEnquiry(input.enquiry_id, tenantId);
      if (["converted", "lost"].includes(String(enquiry.status))) fail(409, `This enquiry is already marked as ${enquiry.status}`);
      const [firstName, ...rest] = String(enquiry.contact_name || "").trim().split(/\s+/);
      const details = {
        first_name: firstName || "Unknown",
        last_name: rest.join(" ") || "-",
        ...(enquiry.contact_phone ? { phone: String(enquiry.contact_phone) } : {}),
        ...(enquiry.contact_email ? { email: String(enquiry.contact_email) } : {}),
        ...(enquiry.address_line1 || enquiry.address ? { address_line1: String(enquiry.address_line1 || enquiry.address) } : {}),
        ...(enquiry.address_line2 ? { address_line2: String(enquiry.address_line2) } : {}),
        ...(enquiry.city ? { city: String(enquiry.city) } : {}),
        ...(enquiry.postcode ? { postcode: String(enquiry.postcode) } : {}),
      };
      // Creating a customer reuses a matching one, so show that one here too.
      const customerId = enquiry.linked_customer_id as string | null
        ?? (await findMatchingCustomer(supabaseAdmin, tenantId, details))?.id;
      if (customerId) customer = await loadCustomer(customerId, tenantId);
      else newCustomer = details;
      customerName = customer ? getCustomerDisplayName(customer) : String(enquiry.contact_name || "Unknown");
    } else {
      customer = await loadCustomer(input.customer_id!, tenantId);
      customerName = getCustomerDisplayName(customer);
    }
    if (input.property_id && !customer) fail(400, "A new customer has no saved properties yet, so leave out property_id");
    const address = input.property_id ? await loadAddress(input.property_id, String(customer!.id), tenantId) : null;

    const settings = await getCompanySettings(tenantId);
    const vatRate = Number(settings?.default_vat_rate ?? 20);
    const prices = await loadPriceList(input.lines.flatMap((line) => line.price_list_id ?? []), tenantId);
    const lines = input.lines.map((line) => ({
      description: line.description.trim(),
      quantity: line.quantity,
      unit_price: line.unit_price,
      total: Math.round(line.quantity * line.unit_price * 100) / 100,
      from_price_list: !!line.price_list_id && prices.get(line.price_list_id) === line.unit_price,
    }));
    const calculation = calculateInvoiceTotals(input.lines, vatRate);
    if (calculation.error !== undefined) return fail(400, calculation.error);
    const { subtotal, vat_amount, total } = calculation.totals;
    if (total <= 0) fail(400, "The quote has nothing to charge");

    const estimated = lines.filter((line) => !line.from_price_list).length;
    const texts = [input.works_order, input.customer_notes, ...input.lines.map((line) => line.description)].join("\n");
    const preview = {
      enquiry_id: input.enquiry_id ?? null,
      customer_id: (customer?.id as string | undefined) ?? null,
      customer_name: customerName,
      new_customer: newCustomer && {
        email: newCustomer.email ?? null, phone: newCustomer.phone ?? null, address: addressOf(newCustomer) || null,
      },
      property_address: address,
      currency: settings?.currency || "GBP",
      lines,
      subtotal,
      vat_rate: vatRate,
      vat_amount,
      total,
      works_order: text(input.works_order),
      customer_notes: text(input.customer_notes),
      warnings: [
        ...(estimated ? [`${count(estimated, "price")} not from your price list`] : []),
        ...(PLACEHOLDER.test(texts) ? ["some wording looks unfinished"] : []),
      ],
    };
    const fingerprint = sha256({ input, preview });
    return {
      entityId: input.enquiry_id ?? idFrom(fingerprint),
      input,
      preview,
      fingerprint,
      async execute() {
        const customerId = customer?.id ?? (await call("POST", "/customers", newCustomer!)).id;
        const quote = await call("POST", "/invoices", {
          type: "quote",
          customer_id: customerId,
          ...(input.property_id ? { property_id: input.property_id } : {}),
          vat_rate: vatRate,
          line_items: input.lines.map((line, index) => ({
            description: line.description.trim(), quantity: line.quantity, unit_price: line.unit_price, item_type: line.item_type, sort_order: index,
            ...(line.price_list_id && prices.has(line.price_list_id) ? { catalogue_item_id: line.price_list_id } : {}),
          })),
          ...(preview.works_order ? { works_order: preview.works_order } : {}),
          ...(preview.customer_notes ? { customer_notes: preview.customer_notes } : {}),
        });
        if (input.enquiry_id) {
          // The quote exists, so failing to link it must not be reported as "not created".
          await call("PATCH", `/enquiries/${input.enquiry_id}`, { linked_customer_id: customerId })
            .catch((error: Error) => console.error("[approvals] could not link enquiry:", error.message));
        }
        return { result: { invoice_id: String(quote.id), invoice_number: String(quote.invoice_number) } };
      },
    };
  },
};

// ─── Customers and enquiries ───────────────────────────────────────────────

const createCustomer: ApprovalAction = {
  roles: OFFICE_ROLES,
  needsInvoicing: false,
  acceptsEdits: false,
  describe: ({ customer_name }) => ({ customer_name }),
  async prepare(raw, { tenantId, call }) {
    const { replaces: _replaces, ...parsed } = parse(RequestCustomerApprovalBody, raw);
    const input = Object.fromEntries(Object.entries(parsed).map(([key, value]) => [
      key, typeof value === "string" ? value.trim() || undefined : value,
    ])) as z.output<typeof RequestCustomerApprovalBody>;
    if (!input.first_name || !input.last_name) fail(400, "First name and last name are required");

    const duplicate = await findMatchingCustomer(supabaseAdmin, tenantId, input);
    if (duplicate) fail(409, `A matching customer already exists (${duplicate.first_name} ${duplicate.last_name}). Use that customer instead.`);

    const customerName = [input.title, input.first_name, input.last_name].filter(Boolean).join(" ")
      || String(input.business_name || "New customer");
    const preview = {
      customer_id: null,
      customer_name: customerName,
      title: input.title ?? null,
      business_name: input.business_name ?? null,
      first_name: input.first_name,
      last_name: input.last_name,
      email: input.email ?? null,
      phone: input.phone ?? null,
      mobile: input.mobile ?? null,
      address: addressOf(input) || null,
      notes: input.notes ?? null,
      warnings: input.email || input.phone || input.mobile ? [] : ["no phone or email address"],
    };
    return {
      entityId: idFrom(sha256(input)),
      input,
      preview,
      fingerprint: sha256({ input, preview }),
      async execute() {
        const customer = await call("POST", "/customers", input);
        return {
          result: { customer_id: String(customer.id) },
          preview: { ...preview, customer_id: String(customer.id) },
        };
      },
    };
  },
};

const createEnquiry: ApprovalAction = {
  roles: OFFICE_ROLES,
  needsInvoicing: false,
  acceptsEdits: false,
  describe: ({ customer_name, source }) => ({ customer_name, source }),
  async prepare(raw, { tenantId, call }) {
    const { replaces: _replaces, ...parsed } = parse(RequestEnquiryApprovalBody, raw);
    const input = Object.fromEntries(Object.entries(parsed).map(([key, value]) => [
      key, typeof value === "string" ? value.trim() || undefined : value,
    ])) as z.output<typeof RequestEnquiryApprovalBody>;
    if (!input.contact_name) fail(400, "Contact name is required");

    const source = input.source ?? "other";
    const priority = input.priority ?? "medium";
    const normalizedInput = parse(RequestEnquiryApprovalBody, { ...input, source, priority });
    let customer: Row | null = null;
    let createsCustomer = false;
    if (input.linked_customer_id) {
      customer = await loadCustomer(input.linked_customer_id, tenantId);
    } else {
      const [firstName, ...rest] = input.contact_name.split(/\s+/);
      const duplicate = await findMatchingCustomer(supabaseAdmin, tenantId, {
        first_name: firstName,
        last_name: rest.join(" ") || "-",
        email: input.contact_email,
        phone: input.contact_phone,
        address_line1: input.address_line1,
        postcode: input.postcode,
      });
      if (duplicate) customer = await loadCustomer(duplicate.id, tenantId);
      else createsCustomer = true;
    }

    const preview = {
      enquiry_id: null,
      customer_id: customer?.id ?? null,
      customer_name: customer ? getCustomerDisplayName(customer) : input.contact_name,
      contact_name: input.contact_name,
      contact_email: input.contact_email ?? null,
      contact_phone: input.contact_phone ?? null,
      source,
      priority,
      description: input.description ?? null,
      notes: input.notes ?? null,
      address: addressOf(input) || null,
      creates_customer: createsCustomer,
      warnings: [
        ...(createsCustomer ? ["a customer will also be created"] : []),
        ...(!input.contact_email && !input.contact_phone ? ["no phone or email address"] : []),
        ...(!input.description ? ["no work description"] : []),
      ],
    };
    return {
      entityId: idFrom(sha256(input)),
      input: normalizedInput,
      preview,
      fingerprint: sha256({ input: normalizedInput, preview }),
      async execute() {
        const enquiry = await call("POST", "/enquiries", {
          ...normalizedInput,
          send_acknowledgement_email: false,
        });
        const enquiryId = String(enquiry.id);
        const customerId = String(enquiry.linked_customer_id || customer?.id || "");
        return {
          result: { enquiry_id: enquiryId, ...(customerId ? { customer_id: customerId } : {}) },
          preview: {
            ...preview,
            enquiry_id: enquiryId,
            customer_id: customerId || null,
          },
        };
      },
    };
  },
};

// ─── Bookings ───────────────────────────────────────────────────────────────

function checkDate(date: string): void {
  const parsed = new Date(`${date}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime()) || !parsed.toISOString().startsWith(date)) fail(400, "That is not a real date");
  if (date < businessToday()) fail(400, "That date has already passed");
}

async function engineerName(id: string | null, tenantId: string): Promise<string | null> {
  if (!id) return null;
  const profile = await findOne("profiles", "full_name", { id, tenant_id: tenantId });
  return (profile?.full_name as string | null) ?? null;
}

async function checkAssignable(id: string, tenantId: string): Promise<void> {
  if (!await findOne("profiles", "id", { id, tenant_id: tenantId, is_active: true, can_be_assigned_jobs: true })) {
    fail(404, "That person is not set up to be assigned jobs");
  }
}

interface Slot {
  technicianId: string | null;
  date: string;
  endDate: string | null;
  time: string | null;
  allDay: boolean;
  duration: number | null;
  excludeJobId?: string;
}

/** The booking route checks this again on approval. Checking now lets the assistant pick another time. */
async function checkFree(slot: Slot, name: string | null, tenantId: string): Promise<void> {
  const leave = await findTechnicianLeaveConflict({
    tenantId, technicianId: slot.technicianId, scheduledDate: slot.date, scheduledEndDate: slot.endDate,
    scheduledTime: slot.allDay ? null : slot.time, durationMinutes: slot.duration,
  });
  if (leave) fail(409, `${name || "The engineer"} is on leave then (${leave.start_date} to ${leave.end_date})`);
  const clash = await findTechnicianJobClash({
    tenantId, technicianId: slot.technicianId, scheduledDate: slot.date, scheduledEndDate: slot.endDate,
    scheduledTime: slot.time, allDay: slot.allDay, estimatedDuration: slot.duration, excludeJobId: slot.excludeJobId,
  });
  if (clash) fail(409, `${name || "The engineer"} already has ${clash.existing_job_ref || "a job"} then`);
}

const createJob: ApprovalAction = {
  roles: OFFICE_ROLES,
  needsInvoicing: false,
  acceptsEdits: false,
  describe: ({ customer_name, schedule }) => ({ customer_name, date: (schedule as Row).date, time: (schedule as Row).time }),
  async prepare(raw, { tenantId, call }) {
    const { replaces: _replaces, ...input } = parse(RequestJobApprovalBody, raw);
    checkDate(input.date);
    const customer = await loadCustomer(input.customer_id, tenantId);
    const address = await loadAddress(input.property_id, input.customer_id, tenantId);
    const service = input.service_id
      ? await findOne("service_catalogue", "id, name, booking_duration_minutes", { id: input.service_id, tenant_id: tenantId, is_active: true })
      : null;
    if (input.service_id && !service) fail(404, "Service not found in your price list");

    if (input.engineer_id) await checkAssignable(input.engineer_id, tenantId);
    // A company with one engineer always gets that engineer, so show who it will really be.
    const { technicianId, error } = await resolveJobTechnician(tenantId, input.engineer_id);
    if (error) throw new Error(error.message);
    const engineer = await engineerName(technicianId, tenantId);

    const allDay = !input.time;
    const duration = allDay ? null : Math.round(input.duration_minutes ?? (Number(service?.booking_duration_minutes) || 60));
    await checkFree({ technicianId, date: input.date, endDate: null, time: input.time ?? null, allDay, duration }, engineer, tenantId);

    const preview = {
      customer_id: input.customer_id,
      customer_name: getCustomerDisplayName(customer),
      property_address: address,
      job_type: input.job_type,
      service_name: (service?.name as string | undefined) ?? null,
      priority: input.priority ?? "medium",
      description: text(input.description),
      schedule: { date: input.date, time: input.time ?? null, end_date: null, duration_minutes: duration, engineer_name: engineer },
      warnings: technicianId ? [] : ["no engineer assigned"],
    };
    const fingerprint = sha256({ input, preview, technicianId });
    return {
      entityId: idFrom(fingerprint),
      input,
      preview,
      fingerprint,
      async execute() {
        const job = await call("POST", "/jobs", {
          customer_id: input.customer_id,
          property_id: input.property_id,
          job_type: input.job_type,
          priority: preview.priority,
          scheduled_date: input.date,
          all_day: allDay,
          ...(input.time ? { scheduled_time: input.time, estimated_duration: duration } : {}),
          ...(technicianId ? { assigned_technician_id: technicianId } : {}),
          ...(service ? { service_catalogue_id: service.id } : {}),
          ...(preview.description ? { description: preview.description } : {}),
        });
        return { result: { job_id: String(job.id) } };
      },
    };
  },
};

const MOVABLE = ["scheduled", "awaiting_parts", "requires_follow_up"];
const day = (value: unknown) => (value ? String(value).slice(0, 10) : null);
const clock = (value: unknown) => (value ? String(value).slice(0, 5) : null);

const moveJob: ApprovalAction = {
  roles: OFFICE_ROLES,
  needsInvoicing: false,
  acceptsEdits: false,
  describe: ({ job_ref, from, to }) => ({ job_ref, from: (from as Row).date, to: (to as Row).date }),
  async prepare(raw, { tenantId, call }) {
    const { replaces: _replaces, ...input } = parse(RequestMoveJobApprovalBody, raw);
    checkDate(input.date);
    const job = await findOne(
      "jobs",
      "id, job_ref, status, customer_id, property_id, assigned_technician_id, scheduled_date, scheduled_end_date, scheduled_time, all_day, estimated_duration, customer_confirmation_status",
      { id: input.job_id, tenant_id: tenantId, is_active: true },
    );
    if (!job) return fail(404, "Job not found");
    if (!MOVABLE.includes(String(job.status))) fail(409, `This job can't be moved because it is ${String(job.status).replace(/_/g, " ")}`);
    if (input.engineer_id) await checkAssignable(input.engineer_id, tenantId);

    const customer = await findOne("customers", "first_name, last_name, business_name", { id: job.customer_id, tenant_id: tenantId });
    const property = await findOne("properties", "address_line1, address_line2, city, postcode", { id: job.property_id, tenant_id: tenantId });
    const wasOn = day(job.scheduled_date)!;
    const wasUntil = day(job.scheduled_end_date);
    // Keep a job that runs over several days the same length.
    const endDate = wasUntil
      ? new Date(Date.parse(input.date) + Date.parse(wasUntil) - Date.parse(wasOn)).toISOString().slice(0, 10)
      : null;
    const oldEngineerId = (job.assigned_technician_id as string | null) ?? null;
    const engineerId = input.engineer_id ?? oldEngineerId;
    const time = input.time ?? clock(job.scheduled_time);
    const allDay = input.time ? false : job.all_day === true;
    const oldDuration = job.estimated_duration == null ? null : Number(job.estimated_duration);
    const duration = allDay ? null : Math.round(input.duration_minutes ?? oldDuration ?? 60);
    const [oldEngineer, engineer] = await Promise.all([engineerName(oldEngineerId, tenantId), engineerName(engineerId, tenantId)]);
    const from = {
      date: wasOn, time: job.all_day === true ? null : clock(job.scheduled_time), end_date: wasUntil, duration_minutes: oldDuration, engineer_name: oldEngineer,
    };
    const to = { date: input.date, time: allDay ? null : time, end_date: endDate, duration_minutes: duration, engineer_name: engineer };
    if (from.date === to.date && from.time === to.time && (oldDuration ?? 60) === (duration ?? 60) && oldEngineerId === engineerId) {
      fail(400, "The job is already booked for then");
    }
    await checkFree({ technicianId: engineerId, date: input.date, endDate, time, allDay, duration, excludeJobId: input.job_id }, engineer, tenantId);

    const preview = {
      job_id: input.job_id,
      job_ref: String(job.job_ref || `JOB-${input.job_id.slice(0, 8).toUpperCase()}`),
      customer_name: getCustomerDisplayName(customer),
      property_address: property ? addressOf(property) : "",
      from,
      to,
      warnings: [
        ...(job.customer_confirmation_status === "confirmed" ? ["the customer confirmed the old time, so let them know"] : []),
        ...(engineerId ? [] : ["no engineer assigned"]),
      ],
    };
    return {
      entityId: input.job_id,
      input,
      preview,
      fingerprint: sha256({ input, preview, oldEngineerId, engineerId }),
      async execute() {
        await call("PATCH", `/jobs/${input.job_id}`, {
          scheduled_date: input.date,
          ...(endDate ? { scheduled_end_date: endDate } : {}),
          ...(input.time ? { scheduled_time: input.time, all_day: false } : {}),
          ...(!allDay && (input.time || input.duration_minutes) ? { estimated_duration: duration } : {}),
          ...(input.engineer_id ? { assigned_technician_id: input.engineer_id } : {}),
        });
        return { result: { job_id: input.job_id } };
      },
    };
  },
};

// ─── Customer emails ────────────────────────────────────────────────────────

const sendMessage: ApprovalAction = {
  roles: OFFICE_ROLES,
  needsInvoicing: false,
  acceptsEdits: true,
  describe: ({ customer_name, subject, edited }) => ({ customer_name, subject, edited }),
  async prepare(raw, { tenantId, call }) {
    const { replaces: _replaces, ...input } = parse(RequestMessageApprovalBody, raw);
    if (!input.enquiry_id === !input.customer_id) fail(400, "Give either an enquiry_id or a customer_id");
    const subject = input.subject.trim();
    const body = input.body.trim();
    if (!subject || !body) fail(400, "The email needs a subject and a message");

    let name: string;
    let email: string;
    if (input.enquiry_id) {
      const enquiry = await loadOpenEnquiry(input.enquiry_id, tenantId);
      name = String(enquiry.contact_name || "Customer");
      email = String(enquiry.contact_email || "");
    } else {
      const customer = await loadCustomer(input.customer_id!, tenantId);
      name = getCustomerDisplayName(customer);
      email = String(customer.email || "");
    }
    if (!email) fail(400, `${name} has no email address on file`);

    const written = `${subject}\n${body}`;
    const preview = {
      customer_id: input.customer_id ?? null,
      enquiry_id: input.enquiry_id ?? null,
      customer_name: name,
      to_email: email,
      subject,
      body,
      edited: false,
      warnings: [
        ...(LINK.test(written) ? ["contains a web address, so check it's yours"] : []),
        ...(PLACEHOLDER.test(written) ? ["some wording looks unfinished"] : []),
      ],
    };
    const fingerprint = sha256({ input, preview });
    return {
      entityId: idFrom(fingerprint),
      input,
      preview,
      fingerprint,
      async execute(edits) {
        const final = { subject: edits.subject?.trim() || subject, body: edits.body?.trim() || body };
        await call("POST", input.enquiry_id ? `/enquiries/${input.enquiry_id}/send-email` : `/customers/${input.customer_id}/send-email`, final);
        return { result: {}, preview: { ...preview, ...final, edited: final.subject !== subject || final.body !== body } };
      },
    };
  },
};

export const APPROVAL_ACTIONS: Readonly<Record<string, ApprovalAction>> = {
  create_job_invoice: createJobInvoice,
  create_quote: createQuote,
  create_customer: createCustomer,
  create_enquiry: createEnquiry,
  create_job: createJob,
  move_job: moveJob,
  send_message: sendMessage,
};
