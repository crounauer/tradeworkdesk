/**
 * Online Booking API routes
 *
 * Authenticated (tenant staff):
 *   Most management endpoints require admin/office_staff/super_admin.
 *   Slot lookup remains authenticated + tenant + feature gated.
 *   GET    /api/booking/settings             — get booking settings
 *   PUT    /api/booking/settings             — upsert booking settings
 *   GET    /api/booking/services             — list booking services
 *   POST   /api/booking/services             — create service
 *   PATCH  /api/booking/services/:id         — update service
 *   DELETE /api/booking/services/:id         — delete service
 *   GET    /api/booking/bookings             — list bookings (with filters)
 *   GET    /api/booking/bookings/:id         — get single booking
 *   POST   /api/booking/bookings             — create booking (manual / staff)
 *   PATCH  /api/booking/bookings/:id         — update booking
 *   POST   /api/booking/bookings/:id/confirm — confirm a pending booking
 *   POST   /api/booking/bookings/:id/cancel  — cancel a booking
 *   GET    /api/booking/slots                — available slots for a date range
 *   POST   /api/booking/slot-overrides       — block/unblock a date/time
 *   DELETE /api/booking/slot-overrides/:id   — remove override
 *
 * Public (no auth — called from website booking widget):
 *   GET    /api/public/booking/:tenantId/services   — list services
 *   GET    /api/public/booking/:tenantId/slots      — available slots
 *   POST   /api/public/booking/:tenantId            — submit a booking
 */

import { Router, type IRouter, type Request, type Response } from "express";
import rateLimit, { ipKeyGenerator } from "express-rate-limit";
import { createHash } from "crypto";
import { supabaseAdmin } from "../lib/supabase";
import { queueGoogleCalendarJobSync } from "../lib/google-calendar";
import { sendBookingPendingApprovalEmail, sendJobConfirmationEmail, sendEnquiryAcknowledgementEmail, type EmailCompanyDetails, type JobConfirmationDetails } from "../lib/email";
import { COMPANY_ACCOUNT_EMAIL_ERROR, isCompanyAccountEmail } from "../lib/customer-email-policy";
import { notifyUsersForEvent } from "../lib/push-events";
import { geocodeAddress, getIdealPostcodesKey, idealPostcodesLookup, normalizeUKPostcode, calculateDistanceMiles } from "../lib/geocode";
import { hasActiveAddon, getAddonCredits, deductAddonCredit } from "../lib/tenant-limits";
import {
  requireAuth,
  requireRole,
  requireTenant,
  requirePlanFeature,
  type AuthenticatedRequest,
} from "../middlewares/auth";

const router: IRouter = Router();
const publicRouter: IRouter = Router();
const db = supabaseAdmin as any;

const bookingSubmitLimiter = rateLimit({
  windowMs: 10 * 60 * 1000,
  max: 12,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: "Too many booking attempts. Please wait a few minutes and try again." },
  keyGenerator: (req) => `booking-submit:${req.params.tenantId || "unknown"}:${ipKeyGenerator(req.ip || "unknown")}`,
});

const bookingSlotsLimiter = rateLimit({
  windowMs: 2 * 60 * 1000,
  max: 180,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: "Too many slot requests. Please slow down and try again." },
  keyGenerator: (req) => `booking-slots:${req.params.tenantId || "unknown"}:${ipKeyGenerator(req.ip || "unknown")}`,
});

const postcodeLookupLimiter = rateLimit({
  windowMs: 10 * 60 * 1000,
  max: 40,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: "Too many postcode lookups. Please wait a few minutes and try again." },
  keyGenerator: (req) => `booking-postcode:${req.params.tenantId || "unknown"}:${ipKeyGenerator(req.ip || "unknown")}`,
});

const idempotencyCache = new Map<string, { payloadHash: string; response: { id: string; status: string; scheduled_start: string }; createdAt: number }>();
const inFlightSlotLocks = new Set<string>();
const IDEMPOTENCY_TTL_MS = 24 * 60 * 60 * 1000;
const BUSINESS_TIMEZONE = "Europe/London";

function cleanupPublicBookingCaches(): void {
  const cutoff = Date.now() - IDEMPOTENCY_TTL_MS;
  for (const [k, v] of idempotencyCache) {
    if (v.createdAt < cutoff) idempotencyCache.delete(k);
  }
}

function extractUtcDateAndTime(isoDateTime: string): { date: string; time: string } {
  const d = new Date(isoDateTime);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, "0");
  const day = String(d.getUTCDate()).padStart(2, "0");
  const hh = String(d.getUTCHours()).padStart(2, "0");
  const mm = String(d.getUTCMinutes()).padStart(2, "0");
  return { date: `${y}-${m}-${day}`, time: `${hh}:${mm}` };
}

function parseWeekdayIndex(value: string): number {
  const normalized = value.toLowerCase();
  if (normalized.startsWith("sun")) return 0;
  if (normalized.startsWith("mon")) return 1;
  if (normalized.startsWith("tue")) return 2;
  if (normalized.startsWith("wed")) return 3;
  if (normalized.startsWith("thu")) return 4;
  if (normalized.startsWith("fri")) return 5;
  return 6;
}

function getLocalDateString(date: Date, timeZone = BUSINESS_TIMEZONE): string {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);
  const year = parts.find((p) => p.type === "year")?.value;
  const month = parts.find((p) => p.type === "month")?.value;
  const day = parts.find((p) => p.type === "day")?.value;
  if (!year || !month || !day) {
    throw new Error("Unable to format local date string");
  }
  return `${year}-${month}-${day}`;
}

function getLocalWeekdayIndex(date: Date, timeZone = BUSINESS_TIMEZONE): number {
  const weekday = new Intl.DateTimeFormat("en-GB", {
    timeZone,
    weekday: "short",
  }).format(date);
  return parseWeekdayIndex(weekday);
}

function getLocalTimeString(date: Date, timeZone = BUSINESS_TIMEZONE): string {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone,
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date);
  const hour = parts.find((p) => p.type === "hour")?.value;
  const minute = parts.find((p) => p.type === "minute")?.value;
  if (!hour || !minute) {
    throw new Error("Unable to format local time string");
  }
  return `${hour}:${minute}`;
}

function parseTimezoneOffsetMinutes(offsetLabel: string): number {
  if (offsetLabel === "GMT" || offsetLabel === "UTC") return 0;
  const match = offsetLabel.match(/^(?:GMT|UTC)([+-])(\d{1,2})(?::?(\d{2}))?$/i);
  if (!match) return 0;
  const sign = match[1] === "-" ? -1 : 1;
  const hours = Number(match[2] || 0);
  const minutes = Number(match[3] || 0);
  return sign * ((hours * 60) + minutes);
}

function getTimezoneOffsetMinutes(date: Date, timeZone = BUSINESS_TIMEZONE): number {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone,
    timeZoneName: "shortOffset",
  }).formatToParts(date);
  const label = parts.find((p) => p.type === "timeZoneName")?.value || "GMT";
  return parseTimezoneOffsetMinutes(label);
}

function parseHourMinute(value: string): { hour: number; minute: number } {
  const [hourRaw = "0", minuteRaw = "0"] = value.split(":");
  const hour = Number(hourRaw);
  const minute = Number(minuteRaw);
  return {
    hour: Number.isFinite(hour) ? hour : 0,
    minute: Number.isFinite(minute) ? minute : 0,
  };
}

function localDateTimeToUtc(dateStr: string, timeStr: string, timeZone = BUSINESS_TIMEZONE): Date {
  const { hour, minute } = parseHourMinute(timeStr);
  const baselineUtc = new Date(`${dateStr}T${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}:00.000Z`);
  const offset = getTimezoneOffsetMinutes(baselineUtc, timeZone);
  return new Date(baselineUtc.getTime() - (offset * 60000));
}

function normalizeTimeForDateBoundary(value: string | null | undefined, fallback: string): string {
  if (!value || typeof value !== "string") return fallback;
  const match = value.match(/^(\d{2}:\d{2})/);
  return match ? match[1] : fallback;
}

function holidayBlocksSlotOnDate(args: {
  holiday: { start_date: string; end_date: string; start_time?: string | null; end_time?: string | null; allow_bookings?: boolean | null };
  dateStr: string;
  slotStart: Date;
  slotEnd: Date;
}): boolean {
  const { holiday, dateStr, slotStart, slotEnd } = args;
  if (holiday.start_date > dateStr || holiday.end_date < dateStr) return false;
  if (!holiday.start_time || !holiday.end_time) return holiday.allow_bookings !== true;
  if (holiday.allow_bookings !== true) return true;

  const effectiveStartTime = dateStr === holiday.start_date
    ? normalizeTimeForDateBoundary(holiday.start_time, "00:00")
    : "00:00";
  const effectiveEndTime = dateStr === holiday.end_date
    ? normalizeTimeForDateBoundary(holiday.end_time, "23:59")
    : "23:59";

  const blockStart = localDateTimeToUtc(dateStr, effectiveStartTime);
  const blockEnd = localDateTimeToUtc(dateStr, effectiveEndTime);
  return slotStart < blockEnd && slotEnd > blockStart;
}

function buildBookingPayloadHash(payload: {
  customer_name: string;
  customer_email: string;
  customer_phone?: string;
  scheduled_start: string;
  selected_service_id: string;
  customer_address?: string;
  customer_postcode?: string;
}): string {
  return createHash("sha256").update(JSON.stringify(payload)).digest("hex");
}

function splitContactName(fullName: string): { firstName: string; lastName: string } {
  const parts = fullName.trim().split(/\s+/).filter(Boolean);
  if (parts.length <= 1) {
    return { firstName: parts[0] || "Customer", lastName: "Online" };
  }
  return {
    firstName: parts[0],
    lastName: parts.slice(1).join(" "),
  };
}

function parseCustomerAddressParts(addressRaw: string | null | undefined): { addressLine1: string; addressLine2: string | null; city: string | null } {
  const raw = String(addressRaw || "").trim();
  if (!raw) return { addressLine1: "", addressLine2: null, city: null };

  const parts = raw.split(",").map((part) => part.trim()).filter(Boolean);
  if (parts.length === 0) return { addressLine1: raw, addressLine2: null, city: null };
  if (parts.length === 1) return { addressLine1: parts[0], addressLine2: null, city: null };
  if (parts.length === 2) return { addressLine1: parts[0], addressLine2: null, city: parts[1] };

  return {
    addressLine1: parts[0],
    addressLine2: parts.slice(1, -1).join(", ") || null,
    city: parts[parts.length - 1] || null,
  };
}

async function ensureBookingCustomerAndProperty(args: {
  tenantId: string;
  customerName: string;
  customerEmail?: string;
  customerPhone?: string;
  customerAddress?: string;
  customerPostcode?: string;
  propertyLatitude?: number | null;
  propertyLongitude?: number | null;
}): Promise<{ customerId: string; propertyId: string }> {
  const {
    tenantId,
    customerName,
    customerEmail,
    customerPhone,
    customerAddress,
    customerPostcode,
    propertyLatitude,
    propertyLongitude,
  } = args;

  const email = (customerEmail || "").trim().toLowerCase() || null;
  const phone = (customerPhone || "").trim() || null;
  const parsedAddress = parseCustomerAddressParts(customerAddress);
  const addressLine1 = parsedAddress.addressLine1 || "Online Booking Address";
  const addressLine2 = parsedAddress.addressLine2;
  const city = parsedAddress.city;
  const postcode = (customerPostcode || "").trim() || null;

  let customerId: string | null = null;
  if (email) {
    const { data: existingByEmail } = await db.from("customers")
      .select("id")
      .eq("tenant_id", tenantId)
      .eq("email", email)
      .eq("is_active", true)
      .limit(1);
    customerId = (existingByEmail?.[0] as { id: string } | undefined)?.id || null;
  }

  if (!customerId && phone) {
    const { data: existingByPhone } = await db.from("customers")
      .select("id")
      .eq("tenant_id", tenantId)
      .eq("phone", phone)
      .eq("is_active", true)
      .limit(1);
    customerId = (existingByPhone?.[0] as { id: string } | undefined)?.id || null;
  }

  if (!customerId && customerName.trim() && postcode) {
    const { firstName, lastName } = splitContactName(customerName);
    const { data: existingByNameAndPostcode } = await db.from("customers")
      .select("id")
      .eq("tenant_id", tenantId)
      .eq("first_name", firstName)
      .eq("last_name", lastName)
      .eq("postcode", postcode)
      .eq("is_active", true)
      .limit(1);
    customerId = (existingByNameAndPostcode?.[0] as { id: string } | undefined)?.id || null;
  }

  if (!customerId) {
    if (await isCompanyAccountEmail(tenantId, email)) {
      throw new Error(COMPANY_ACCOUNT_EMAIL_ERROR);
    }
    const { firstName, lastName } = splitContactName(customerName);
    const { data: createdCustomer, error: customerErr } = await db.from("customers").insert({
      tenant_id: tenantId,
      first_name: firstName,
      last_name: lastName,
      email,
      phone,
      address_line1: addressLine1,
      address_line2: addressLine2,
      city,
      postcode,
      is_active: true,
    }).select("id").single();
    if (customerErr || !createdCustomer?.id) {
      throw new Error(customerErr?.message || "Failed to create customer for booking");
    }
    customerId = createdCustomer.id as string;
  }

  const { data: existingProperty } = await db.from("properties")
    .select("id, latitude, longitude")
    .eq("tenant_id", tenantId)
    .eq("customer_id", customerId)
    .eq("address_line1", addressLine1)
    .eq("is_active", true)
    .limit(1);

  const existing = (existingProperty?.[0] as { id: string; latitude?: number | null; longitude?: number | null } | undefined) || null;
  let propertyId = existing?.id || null;
  if (propertyId && Number.isFinite(propertyLatitude ?? NaN) && Number.isFinite(propertyLongitude ?? NaN) && (!existing?.latitude || !existing?.longitude)) {
    await db.from("properties")
      .update({ latitude: propertyLatitude, longitude: propertyLongitude })
      .eq("id", propertyId)
      .eq("tenant_id", tenantId);
  }

  if (!propertyId) {
    const { data: createdProperty, error: propertyErr } = await db.from("properties").insert({
      tenant_id: tenantId,
      customer_id: customerId,
      address_line1: addressLine1,
      address_line2: addressLine2,
      city,
      postcode,
      latitude: Number.isFinite(propertyLatitude ?? NaN) ? propertyLatitude : null,
      longitude: Number.isFinite(propertyLongitude ?? NaN) ? propertyLongitude : null,
      is_active: true,
    }).select("id").single();
    if (propertyErr || !createdProperty?.id) {
      throw new Error(propertyErr?.message || "Failed to create property for booking");
    }
    propertyId = createdProperty.id as string;
  }

  return { customerId, propertyId };
}

async function isRequestedSlotStillAvailable(args: {
  tenantId: string;
  scheduledStartIso: string;
  durationMinutes: number;
}): Promise<boolean> {
  const { tenantId, scheduledStartIso, durationMinutes } = args;
  const date = scheduledStartIso.slice(0, 10);
  const slots = await getAvailableSlots(tenantId, date, date, durationMinutes);
  return slots.some((slot) => slot.start === scheduledStartIso);
}

function normalizePostcode(value: string | null | undefined): string {
  return (value || "").trim().toUpperCase().replace(/\s+/g, "");
}

function toSingleParam(value: string | string[] | undefined): string {
  if (Array.isArray(value)) return value[0] || "";
  return value || "";
}

async function vetBookingCoverage(args: {
  tenantId: string;
  customerPostcode?: string;
}): Promise<{ allowed: boolean; reason?: string }> {
  const { tenantId, customerPostcode } = args;

  const { data: company } = await db.from("company_settings")
    .select("postcode, coverage_radius_miles, service_area")
    .eq("tenant_id", tenantId)
    .eq("singleton_id", "default")
    .maybeSingle() as { data: { postcode: string | null; coverage_radius_miles: number | null; service_area: string | null } | null };

  const radius = Number(company?.coverage_radius_miles ?? 0);
  if (!Number.isFinite(radius) || radius <= 0) {
    // Coverage radius not configured: allow booking flow unchanged.
    return { allowed: true };
  }

  const originPostcode = normalizePostcode(company?.postcode || "");
  if (!originPostcode) {
    return { allowed: false, reason: "Online booking radius check is enabled but business postcode is missing in Company Settings." };
  }

  const targetPostcode = normalizePostcode(customerPostcode);
  if (!targetPostcode) {
    return { allowed: false, reason: "Please enter a valid postcode so we can confirm your address is within our service area." };
  }

  const [origin, target] = await Promise.all([
    geocodeAddress(originPostcode),
    geocodeAddress(targetPostcode),
  ]);

  if (!origin || !target) {
    return { allowed: false, reason: "We could not verify this postcode right now. Please try again shortly." };
  }

  const distanceMiles = calculateDistanceMiles(origin, target);
  if (distanceMiles > radius) {
    return {
      allowed: false,
      reason: `This address is outside our service area (${distanceMiles.toFixed(1)} miles away, limit ${radius} miles).`,
    };
  }

  return { allowed: true };
}

type BookableService = {
  id: string;
  name: string;
  description?: string | null;
  duration_minutes: number;
  price: number | null;
  price_type: "fixed" | "from" | "free" | "tbc";
  source: "catalogue" | "legacy";
};

type PublicAddressResult = {
  line_1: string;
  line_2: string;
  line_3: string;
  post_town: string;
  county: string;
  postcode: string;
  latitude: number;
  longitude: number;
  display: string;
};

function requireBooking() {
  return requirePlanFeature("job_management");  // booking is part of job management module
}

function requireBookingAdminAccess() {
  return requireRole("admin", "office_staff", "super_admin");
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

/**
 * Calculate available slots for a date range given booking settings,
 * existing bookings, and slot overrides.
 */
async function getAvailableSlots(
  tenantId: string,
  fromDate: string,
  toDate: string,
  serviceDurationMinutes = 60
): Promise<{ start: string; end: string }[]> {
  const [settingsResult, bookingsResult, overridesResult, jobsResult, assignableEngineersResult, holidaysResult] = await Promise.all([
    db.from("booking_settings").select("*").eq("tenant_id", tenantId).maybeSingle(),
    db.from("bookings")
      .select("scheduled_start, scheduled_end")
      .eq("tenant_id", tenantId)
      .in("status", ["pending", "confirmed"])
      .gte("scheduled_start", new Date(fromDate).toISOString())
      .lte("scheduled_start", new Date(toDate + "T23:59:59Z").toISOString()),
    db.from("booking_slot_overrides")
      .select("*")
      .eq("tenant_id", tenantId)
      .gte("date", fromDate)
      .lte("date", toDate),
    db.from("job_schedule_entries")
      .select("scheduled_date, scheduled_end_date, scheduled_time, all_day, estimated_duration, status, assigned_technician_id")
      .eq("tenant_id", tenantId)
      .eq("is_active", true)
      .lte("scheduled_date", toDate)
      .or(`scheduled_date.gte.${fromDate},scheduled_end_date.gte.${fromDate}`),
    db.from("profiles")
      .select("id")
      .eq("tenant_id", tenantId)
      .eq("is_active", true)
      .eq("can_be_assigned_jobs", true),
    db.from("calendar_holidays")
      .select("technician_id, holiday_type, start_date, end_date, start_time, end_time, allow_bookings")
      .eq("tenant_id", tenantId)
      .lte("start_date", toDate)
      .gte("end_date", fromDate),
  ]);

  if (jobsResult.error) throw new Error(`Unable to check scheduled visits: ${jobsResult.error.message}`);
  const settings = settingsResult.data;
  if (!settings || !settings.is_enabled) return [];

  const workingHours: { day: number; start: string; end: string }[] = Array.isArray(settings.working_hours) ? settings.working_hours : [];
  const parsedSlotDuration = Number(settings.slot_duration_minutes);
  const parsedBuffer = Number(settings.buffer_between_minutes);
  const parsedMinAdvanceHours = Number(settings.min_advance_hours);
  const parsedMaxAdvanceDays = Number(settings.max_advance_days);
  const slotDuration: number = Number.isFinite(parsedSlotDuration) && parsedSlotDuration > 0 ? parsedSlotDuration : 60;
  const buffer: number = Number.isFinite(parsedBuffer) && parsedBuffer >= 0 ? parsedBuffer : 15;
  const minAdvanceHours: number = Number.isFinite(parsedMinAdvanceHours) && parsedMinAdvanceHours >= 0 ? parsedMinAdvanceHours : 2;
  const maxAdvanceDays: number = Number.isFinite(parsedMaxAdvanceDays) && parsedMaxAdvanceDays > 0 ? parsedMaxAdvanceDays : 60;
  const minAdvanceMs: number = minAdvanceHours * 60 * 60 * 1000;

  const existingBookings: { scheduled_start: string; scheduled_end: string }[] = bookingsResult.data || [];
  const existingJobs: { scheduled_date: string; scheduled_end_date: string | null; scheduled_time: string | null; all_day?: boolean | null; estimated_duration: number | null; status: string | null; assigned_technician_id: string | null }[] = jobsResult.data || [];
  const overrides: { date: string; start_time: string | null; end_time: string | null; type: string }[] = overridesResult.data || [];
  const assignableEngineers: { id: string }[] = assignableEngineersResult.data || [];
  const holidays: { technician_id: string | null; holiday_type?: string | null; start_date: string; end_date: string; start_time?: string | null; end_time?: string | null }[] = holidaysResult.data || [];

  const slots: { start: string; end: string }[] = [];
  const now = new Date();
  const maxDate = new Date();
  maxDate.setDate(maxDate.getDate() + maxAdvanceDays);

  // No assignable engineers means no bookable capacity.
  if (assignableEngineers.length === 0) return [];
  const engineerIds = new Set(assignableEngineers.map((engineer) => engineer.id));

  function overlapsWithBuffer(startIso: string, endIso: string, slotStartMs: number, slotEndMs: number): boolean {
    const startMs = new Date(startIso).getTime() - buffer * 60000;
    const endMs = new Date(endIso).getTime() + buffer * 60000;
    return slotStartMs < endMs && slotEndMs > startMs;
  }

  function jobSpansDate(job: { scheduled_date: string; scheduled_end_date: string | null }, dateStr: string): boolean {
    const jobStartDate = String(job.scheduled_date || "").slice(0, 10);
    const jobEndDate = String(job.scheduled_end_date || job.scheduled_date || "").slice(0, 10);
    if (!jobStartDate || !jobEndDate) return false;
    return jobStartDate <= dateStr && jobEndDate >= dateStr;
  }

  function isBlockingHolidayType(type: string | null | undefined): boolean {
    if (!type) return true;
    return ["technician_leave", "technician_away", "technician_sick", "public_holiday", "bank_holiday"].includes(type);
  }

  const start = new Date(fromDate);
  const end = new Date(toDate);

  for (let d = new Date(start); d <= end; d.setDate(d.getDate() + 1)) {
    if (d > maxDate) break;
    const dateStr = d.toISOString().split("T")[0];
    const dayOfWeek = getLocalWeekdayIndex(new Date(`${dateStr}T12:00:00.000Z`));

    const dayHolidays = holidays.filter(
      (holiday) => isBlockingHolidayType(holiday.holiday_type) && holiday.start_date <= dateStr && holiday.end_date >= dateStr,
    );

    // Check whole-day block override
    const wholeDayBlock = overrides.find(
      (o) => o.date === dateStr && !o.start_time && o.type === "blocked"
    );
    if (wholeDayBlock) continue;

    // Get working hours for this day
    const wh = workingHours.find((w) => w.day === dayOfWeek);
    if (!wh) continue;

    let slotStart = localDateTimeToUtc(dateStr, wh.start);
    const dayEnd = localDateTimeToUtc(dateStr, wh.end);

    while (slotStart < dayEnd) {
      const slotEnd = new Date(slotStart.getTime() + serviceDurationMinutes * 60000);
      if (slotEnd > dayEnd) break;
      const slotStartMs = slotStart.getTime();
      const slotEndMs = slotEnd.getTime();

      // Check min advance
      if (slotStart.getTime() - now.getTime() < minAdvanceMs) {
        slotStart = new Date(slotStart.getTime() + slotDuration * 60000);
        continue;
      }

      // Check time-based block overrides
      const timeBlocked = overrides.some((o) => {
        if (o.date !== dateStr || o.type !== "blocked" || !o.start_time) return false;
        const oStart = localDateTimeToUtc(dateStr, o.start_time);
        const oEnd = localDateTimeToUtc(dateStr, o.end_time || o.start_time);
        return slotStart < oEnd && slotEnd > oStart;
      });
      if (timeBlocked) {
        slotStart = new Date(slotStart.getTime() + slotDuration * 60000);
        continue;
      }

      const slotBlockingHolidays = dayHolidays.filter((holiday) => holidayBlocksSlotOnDate({
        holiday,
        dateStr,
        slotStart,
        slotEnd,
      }));
      const isGlobalHoliday = slotBlockingHolidays.some((holiday) => !holiday.technician_id);
      if (isGlobalHoliday) {
        slotStart = new Date(slotStart.getTime() + slotDuration * 60000);
        continue;
      }

      const holidayEngineerIds = new Set(
        slotBlockingHolidays
          .map((holiday) => holiday.technician_id)
          .filter((technicianId): technicianId is string => Boolean(technicianId && engineerIds.has(technicianId))),
      );

      const overlappingBookingsCount = existingBookings.filter((booking) =>
        overlapsWithBuffer(booking.scheduled_start, booking.scheduled_end, slotStartMs, slotEndMs),
      ).length;

      const overlappingJobs = existingJobs.filter((j) => {
        const status = (j.status || "").toLowerCase();
        if (status === "cancelled" || status === "completed" || status === "invoiced") return false;

        if (!jobSpansDate(j, dateStr)) return false;

        if (j.all_day || !j.scheduled_time) {
          const start = localDateTimeToUtc(dateStr, "08:00").getTime() - buffer * 60000;
          const end = localDateTimeToUtc(dateStr, "17:00").getTime() + buffer * 60000;
          return slotStartMs < end && slotEndMs > start;
        }

        const spansMultipleDays = Boolean(j.scheduled_end_date && String(j.scheduled_end_date).slice(0, 10) > String(j.scheduled_date).slice(0, 10));
        if (spansMultipleDays) {
          const dayStartMs = localDateTimeToUtc(dateStr, "00:00").getTime() - buffer * 60000;
          const dayEndMs = localDateTimeToUtc(dateStr, "23:59").getTime() + buffer * 60000 + 60000;
          return slotStartMs < dayEndMs && slotEndMs > dayStartMs;
        }

        const parsedDuration = Number(j.estimated_duration);
        const hasExplicitDuration = Number.isFinite(parsedDuration) && parsedDuration > 0;
        const jStart = localDateTimeToUtc(j.scheduled_date, j.scheduled_time).getTime() - buffer * 60000;
        const jEnd = hasExplicitDuration
          ? jStart + (parsedDuration + (buffer * 2)) * 60000
          : localDateTimeToUtc(j.scheduled_date, "23:59").getTime() + buffer * 60000 + 60000;
        return slotStartMs < jEnd && slotEndMs > jStart;
      });

      const busyAssignedEngineerIds = new Set(
        overlappingJobs
          .map((job) => job.assigned_technician_id)
          .filter((technicianId): technicianId is string => Boolean(technicianId && engineerIds.has(technicianId))),
      );

      const overlappingUnassignedJobsCount = overlappingJobs.filter((job) => !job.assigned_technician_id).length;

      const availableEngineerCapacity = assignableEngineers.filter((engineer) => (
        !holidayEngineerIds.has(engineer.id) && !busyAssignedEngineerIds.has(engineer.id)
      )).length;

      const remainingCapacity = availableEngineerCapacity - overlappingBookingsCount - overlappingUnassignedJobsCount;

      if (remainingCapacity > 0) {
        slots.push({
          start: slotStart.toISOString(),
          end: slotEnd.toISOString(),
        });
      }

      slotStart = new Date(slotStart.getTime() + slotDuration * 60000);
    }
  }

  return slots;
}

async function selectAvailableEngineerForSlot(args: {
  tenantId: string;
  scheduledStartIso: string;
  durationMinutes: number;
}): Promise<string | null> {
  const { tenantId, scheduledStartIso, durationMinutes } = args;
  const slotStart = new Date(scheduledStartIso);
  if (Number.isNaN(slotStart.getTime())) return null;
  const dateStr = getLocalDateString(slotStart);
  const slotEnd = new Date(slotStart.getTime() + (Math.max(1, durationMinutes) * 60000));

  const [engineersResult, holidaysResult, jobsResult] = await Promise.all([
    db.from("profiles")
      .select("id")
      .eq("tenant_id", tenantId)
      .eq("is_active", true)
      .eq("can_be_assigned_jobs", true),
    db.from("calendar_holidays")
      .select("technician_id, holiday_type, start_date, end_date, start_time, end_time, allow_bookings")
      .eq("tenant_id", tenantId)
      .lte("start_date", dateStr)
      .gte("end_date", dateStr),
    db.from("job_schedule_entries")
      .select("assigned_technician_id, scheduled_date, scheduled_end_date, scheduled_time, all_day, estimated_duration, status")
      .eq("tenant_id", tenantId)
      .eq("is_active", true)
      .lte("scheduled_date", dateStr)
      .or(`scheduled_date.eq.${dateStr},scheduled_end_date.gte.${dateStr}`),
  ]);

  if (jobsResult.error) throw new Error(`Unable to check scheduled visits: ${jobsResult.error.message}`);
  const engineers: Array<{ id: string }> = engineersResult.data || [];
  if (engineers.length === 0) return null;

  const isBlockingHoliday = (type: string | null | undefined): boolean => {
    if (!type) return true;
    return ["technician_leave", "technician_away", "technician_sick", "public_holiday", "bank_holiday"].includes(type);
  };

  const holidays: Array<{ technician_id: string | null; holiday_type?: string | null; start_date: string; end_date: string; start_time?: string | null; end_time?: string | null; allow_bookings?: boolean | null }> = holidaysResult.data || [];
  const blockingHolidays = holidays.filter((holiday) => isBlockingHoliday(holiday.holiday_type) && holidayBlocksSlotOnDate({
    holiday,
    dateStr,
    slotStart,
    slotEnd,
  }));
  if (blockingHolidays.some((holiday) => !holiday.technician_id)) {
    return null;
  }

  const engineerHolidayIds = new Set(
    blockingHolidays
      .map((holiday) => holiday.technician_id)
      .filter((id): id is string => Boolean(id)),
  );

  const jobs: Array<{ assigned_technician_id: string | null; scheduled_date: string; scheduled_end_date: string | null; scheduled_time: string | null; all_day?: boolean | null; estimated_duration: number | null; status: string | null }> = jobsResult.data || [];
  const slotStartMs = slotStart.getTime();
  const slotEndMs = slotEnd.getTime();

  function jobSpansDate(job: { scheduled_date: string; scheduled_end_date: string | null }, localDate: string): boolean {
    const jobStartDate = String(job.scheduled_date || "").slice(0, 10);
    const jobEndDate = String(job.scheduled_end_date || job.scheduled_date || "").slice(0, 10);
    if (!jobStartDate || !jobEndDate) return false;
    return jobStartDate <= localDate && jobEndDate >= localDate;
  }

  const availableEngineerIds = engineers
    .map((engineer) => engineer.id)
    .filter((id) => !engineerHolidayIds.has(id))
    .filter((id) => {
      const hasConflict = jobs.some((job) => {
        if (job.assigned_technician_id !== id) return false;
        const status = (job.status || "").toLowerCase();
        if (status === "cancelled" || status === "completed" || status === "invoiced") return false;

        if (!jobSpansDate(job, dateStr)) return false;

        if (job.all_day || !job.scheduled_time) {
          const start = localDateTimeToUtc(dateStr, "08:00").getTime();
          const end = localDateTimeToUtc(dateStr, "17:00").getTime();
          return slotStartMs < end && slotEndMs > start;
        }

        const spansMultipleDays = Boolean(job.scheduled_end_date && String(job.scheduled_end_date).slice(0, 10) > String(job.scheduled_date).slice(0, 10));
        if (spansMultipleDays) return true;

        const parsedDuration = Number(job.estimated_duration);
        const hasExplicitDuration = Number.isFinite(parsedDuration) && parsedDuration > 0;
        const jobStart = localDateTimeToUtc(job.scheduled_date, job.scheduled_time).getTime();
        const jobEnd = hasExplicitDuration
          ? jobStart + (Math.max(1, parsedDuration) * 60000)
          : localDateTimeToUtc(job.scheduled_date, "23:59").getTime() + 60000;
        return slotStartMs < jobEnd && slotEndMs > jobStart;
      });
      return !hasConflict;
    });

  if (availableEngineerIds.length === 0) return null;

  // Choose least-loaded engineer for the day for deterministic spread.
  const loadByEngineer = new Map<string, number>();
  for (const id of availableEngineerIds) loadByEngineer.set(id, 0);
  for (const job of jobs) {
    if (!job.assigned_technician_id || !loadByEngineer.has(job.assigned_technician_id)) continue;
    const status = (job.status || "").toLowerCase();
    if (status === "cancelled") continue;
    loadByEngineer.set(job.assigned_technician_id, (loadByEngineer.get(job.assigned_technician_id) || 0) + 1);
  }

  return availableEngineerIds.sort((a, b) => (loadByEngineer.get(a) || 0) - (loadByEngineer.get(b) || 0))[0] || null;
}

function mapCatalogueService(row: {
  id: string;
  name: string;
  default_price: number | null;
  booking_duration_minutes: number | null;
}): BookableService {
  const price = row.default_price == null ? null : Number(row.default_price);
  return {
    id: row.id,
    name: row.name,
    duration_minutes: Number(row.booking_duration_minutes || 60),
    price,
    price_type: price == null ? "tbc" : (price === 0 ? "free" : "fixed"),
    source: "catalogue",
  };
}

async function resolveServiceForBooking(tenantId: string, serviceId: string): Promise<BookableService | null> {
  try {
    const { data: catalogue } = await db.from("service_catalogue")
      .select("id, name, default_price, booking_duration_minutes")
      .eq("tenant_id", tenantId)
      .eq("id", serviceId)
      .eq("is_active", true)
      .maybeSingle();
    if (catalogue) return mapCatalogueService(catalogue as { id: string; name: string; default_price: number | null; booking_duration_minutes: number | null; });
  } catch {
    // Fall back to legacy booking services if the catalogue booking fields are not yet available.
  }

  const { data: legacy } = await db.from("booking_services")
    .select("id, name, description, duration_minutes, price, price_type")
    .eq("tenant_id", tenantId)
    .eq("id", serviceId)
    .eq("is_active", true)
    .maybeSingle();
  if (!legacy) return null;
  return {
    ...(legacy as { id: string; name: string; description: string | null; duration_minutes: number; price: number | null; price_type: "fixed" | "from" | "free" | "tbc"; }),
    source: "legacy",
  };
}

async function getPublicBookableServices(tenantId: string): Promise<BookableService[]> {
  try {
    const { data: catalogue, error: catalogueError } = await db.from("service_catalogue")
      .select("id, name, default_price, booking_duration_minutes")
      .eq("tenant_id", tenantId)
      .eq("is_active", true)
      .eq("online_booking_enabled", true)
      .order("name");

    if (catalogueError) throw catalogueError;
    if ((catalogue || []).length > 0) return (catalogue || []).map((row: any) => mapCatalogueService(row));
  } catch {
    // If the catalogue booking fields haven't been applied yet, fall through to legacy booking services.
  }

  const { data: legacy, error: legacyError } = await db.from("booking_services")
    .select("id, name, description, duration_minutes, price, price_type")
    .eq("tenant_id", tenantId)
    .eq("is_active", true)
    .order("sort_order").order("created_at");

  if (legacyError) throw new Error(legacyError.message);
  return ((legacy || []) as Array<{ id: string; name: string; description: string | null; duration_minutes: number; price: number | null; price_type: "fixed" | "from" | "free" | "tbc"; }>).map((row) => ({
    ...row,
    source: "legacy",
  }));
}

function buildOnlineBookingDescription(notes: string | null | undefined): string | null {
  const lines = ["Subject to confirmation"];
  if (notes && notes.trim()) lines.push(notes.trim());
  return lines.join("\n");
}

function stripOnlineBookingDescriptionPrefix(description: string | null | undefined): string | null {
  if (!description) return null;
  return description.replace(/^Subject to confirmation\n?/i, "").trim() || null;
}

const BOOKING_GEO_TOKEN = "[BOOKING_GEO]";

function appendBookingGeoMetadata(
  notes: string | null | undefined,
  latitude?: number | null,
  longitude?: number | null,
): string | null {
  const base = (notes || "").trim();
  if (!Number.isFinite(latitude ?? NaN) || !Number.isFinite(longitude ?? NaN)) {
    return base || null;
  }
  const marker = `${BOOKING_GEO_TOKEN}${Number(latitude).toFixed(6)},${Number(longitude).toFixed(6)}`;
  return [base, marker].filter(Boolean).join("\n");
}

function extractBookingGeoMetadata(notes: string | null | undefined): { latitude: number | null; longitude: number | null } {
  const raw = (notes || "").trim();
  const match = raw.match(/\[BOOKING_GEO\]([+-]?\d+(?:\.\d+)?),([+-]?\d+(?:\.\d+)?)/);
  if (!match) return { latitude: null, longitude: null };
  const latitude = Number(match[1]);
  const longitude = Number(match[2]);
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) {
    return { latitude: null, longitude: null };
  }
  return { latitude, longitude };
}

function stripBookingGeoMetadata(notes: string | null | undefined): string | null {
  const raw = (notes || "").trim();
  const cleaned = raw.replace(/\n?\[BOOKING_GEO\][^\n]+/g, "").trim();
  return cleaned || null;
}

async function loadBookingEmailCompanyDetails(tenantId: string): Promise<{ companyName: string; details: EmailCompanyDetails }> {
  const [{ data: companySettings }, { data: tenant }] = await Promise.all([
    db.from("company_settings")
      .select("name, trading_name, logo_url, address_line1, address_line2, city, county, postcode, phone, email, notification_emails, website, gas_safe_number, oftec_number, vat_number, rates_url, trading_terms_url, email_from_name, email_reply_to, email_templates")
      .eq("tenant_id", tenantId)
      .eq("singleton_id", "default")
      .maybeSingle(),
    db.from("tenants")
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

// ─── Settings ─────────────────────────────────────────────────────────────────

router.get("/booking/settings", requireAuth, requireTenant, requireBooking(), requireBookingAdminAccess(), async (req: AuthenticatedRequest, res: Response): Promise<Response | void> => {
  const { data, error } = await db.from("booking_settings").select("*").eq("tenant_id", req.tenantId).maybeSingle();
  if (error) return res.status(500).json({ error: error.message });
  res.json(data ?? {});
});

router.put("/booking/settings", requireAuth, requireTenant, requireBooking(), requireBookingAdminAccess(), async (req: AuthenticatedRequest, res: Response): Promise<Response | void> => {
  const { id: _id, tenant_id: _tid, created_at: _ca, updated_at: _ua, ...fields } = req.body;
  const { data, error } = await db.from("booking_settings").upsert(
    { ...fields, tenant_id: req.tenantId },
    { onConflict: "tenant_id" }
  ).select().single();
  if (error) return res.status(500).json({ error: error.message });
  res.json(data);
});

// ─── Services ─────────────────────────────────────────────────────────────────

router.get("/booking/services", requireAuth, requireTenant, requireBooking(), requireBookingAdminAccess(), async (req: AuthenticatedRequest, res: Response): Promise<Response | void> => {
  const { data, error } = await db.from("booking_services").select("*")
    .eq("tenant_id", req.tenantId).order("sort_order").order("created_at");
  if (error) return res.status(500).json({ error: error.message });
  res.json(data);
});

router.post("/booking/services", requireAuth, requireTenant, requireBooking(), requireBookingAdminAccess(), async (req: AuthenticatedRequest, res: Response): Promise<Response | void> => {
  const { data, error } = await db.from("booking_services").insert(
    { ...req.body, tenant_id: req.tenantId }
  ).select().single();
  if (error) return res.status(500).json({ error: error.message });
  res.status(201).json(data);
});

router.patch("/booking/services/:id", requireAuth, requireTenant, requireBooking(), requireBookingAdminAccess(), async (req: AuthenticatedRequest, res: Response): Promise<Response | void> => {
  const { id: _id, tenant_id: _tid, ...fields } = req.body;
  const { data, error } = await db.from("booking_services")
    .update(fields).eq("id", req.params.id).eq("tenant_id", req.tenantId)
    .select().single();
  if (error) return res.status(500).json({ error: error.message });
  if (!data) return res.status(404).json({ error: "Not found" });
  res.json(data);
});

router.delete("/booking/services/:id", requireAuth, requireTenant, requireBooking(), requireBookingAdminAccess(), async (req: AuthenticatedRequest, res: Response): Promise<Response | void> => {
  const { error } = await db.from("booking_services")
    .delete().eq("id", req.params.id).eq("tenant_id", req.tenantId);
  if (error) return res.status(500).json({ error: error.message });
  res.status(204).end();
});

// ─── Bookings ─────────────────────────────────────────────────────────────────

router.get("/booking/bookings", requireAuth, requireTenant, requireBooking(), requireBookingAdminAccess(), async (req: AuthenticatedRequest, res: Response): Promise<Response | void> => {
  const { status, from, to, source, limit = "50" } = req.query as Record<string, string>;
  let q = db.from("bookings").select("*, booking_services(name, duration_minutes), service_catalogue(name, booking_duration_minutes)")
    .eq("tenant_id", req.tenantId)
    .order("scheduled_start", { ascending: false })
    .limit(parseInt(limit));
  if (status) q = q.eq("status", status);
  if (source) q = q.eq("source", source);
  if (from) q = q.gte("scheduled_start", new Date(from).toISOString());
  if (to) q = q.lte("scheduled_start", new Date(to + "T23:59:59Z").toISOString());
  const { data, error } = await q;
  if (error) return res.status(500).json({ error: error.message });
  res.json(data);
});

router.get("/booking/bookings/:id", requireAuth, requireTenant, requireBooking(), requireBookingAdminAccess(), async (req: AuthenticatedRequest, res: Response): Promise<Response | void> => {
  const { data, error } = await db.from("bookings")
    .select("*, booking_services(name, duration_minutes, price), service_catalogue(name, booking_duration_minutes, default_price)")
    .eq("id", req.params.id).eq("tenant_id", req.tenantId).maybeSingle();
  if (error) return res.status(500).json({ error: error.message });
  if (!data) return res.status(404).json({ error: "Not found" });
  res.json(data);
});

router.post("/booking/bookings", requireAuth, requireTenant, requireBooking(), requireBookingAdminAccess(), async (req: AuthenticatedRequest, res: Response): Promise<Response | void> => {
  const { data, error } = await db.from("bookings").insert(
    { ...req.body, tenant_id: req.tenantId, source: "manual" }
  ).select().single();
  if (error) return res.status(500).json({ error: error.message });
  res.status(201).json(data);
});

router.patch("/booking/bookings/:id", requireAuth, requireTenant, requireBooking(), requireBookingAdminAccess(), async (req: AuthenticatedRequest, res: Response): Promise<Response | void> => {
  const { id: _id, tenant_id: _tid, ...fields } = req.body;
  const { data, error } = await db.from("bookings")
    .update(fields).eq("id", req.params.id).eq("tenant_id", req.tenantId)
    .select().single();
  if (error) return res.status(500).json({ error: error.message });
  if (!data) return res.status(404).json({ error: "Not found" });
  res.json(data);
});

const convertBookingToJobHandler = (options?: { requireJobId?: boolean }) => async (req: AuthenticatedRequest, res: Response): Promise<Response | void> => {
  const nowIso = new Date().toISOString();
  const requestedJobIdRaw = (req.body as { job_id?: unknown } | undefined)?.job_id;
  const requestedJobId = typeof requestedJobIdRaw === "string" && requestedJobIdRaw.trim()
    ? requestedJobIdRaw.trim()
    : null;

  if (options?.requireJobId && !requestedJobId) {
    return res.status(400).json({ error: "job_id is required to convert a booking" });
  }

  const bookingUpdatePayload: Record<string, unknown> = {
    status: "confirmed",
    confirmed_at: nowIso,
    confirmed_by: req.userId,
  };
  if (requestedJobId) bookingUpdatePayload.job_id = requestedJobId;

  const { data: booking, error } = await db.from("bookings")
    .update(bookingUpdatePayload)
    .eq("id", req.params.id).eq("tenant_id", req.tenantId)
    .select().single();
  if (error) return res.status(500).json({ error: error.message });
  if (!booking) return res.status(404).json({ error: "Not found" });

  const bookingRecord = booking as {
    id: string;
    job_id?: string | null;
    service_catalogue_id?: string | null;
    customer_name: string | null;
    customer_email: string | null;
    customer_phone: string | null;
    customer_address: string | null;
    customer_postcode: string | null;
    notes: string | null;
    scheduled_start: string;
  };

  try {
    const bookingId = toSingleParam(req.params.id);
    const [{ data: settings }, serviceRes] = await Promise.all([
      db.from("booking_settings")
        .select("auto_create_job, default_job_type_id, confirmation_email_enabled")
        .eq("tenant_id", req.tenantId)
        .maybeSingle(),
      db.from("bookings")
        .select("booking_services(name, duration_minutes), service_catalogue(name, booking_duration_minutes)")
        .eq("id", bookingId)
        .eq("tenant_id", req.tenantId)
        .maybeSingle(),
    ]);

    const serviceData = serviceRes.data as {
      booking_services?: { name?: string | null; duration_minutes?: number | null } | null;
      service_catalogue?: { name?: string | null; booking_duration_minutes?: number | null } | null;
    } | null;

    const serviceLabel = serviceData?.service_catalogue?.name
      || serviceData?.booking_services?.name
      || "Online Booking";
    const serviceDurationMinutes = Number(
      serviceData?.service_catalogue?.booking_duration_minutes
      || serviceData?.booking_services?.duration_minutes
      || 60,
    );

    const selectedTechnicianId = bookingRecord.scheduled_start
      ? await selectAvailableEngineerForSlot({
          tenantId: req.tenantId!,
          scheduledStartIso: bookingRecord.scheduled_start,
          durationMinutes: Number.isFinite(serviceDurationMinutes) ? serviceDurationMinutes : 60,
        })
      : null;

    const safeDurationMinutes = Number.isFinite(serviceDurationMinutes) ? Math.max(1, Math.round(serviceDurationMinutes)) : 60;

    let jobId = bookingRecord.job_id || null;
    let jobRef: string | null = null;
    const scheduledStartDate = bookingRecord.scheduled_start ? new Date(bookingRecord.scheduled_start) : new Date();
    const scheduledDate = getLocalDateString(scheduledStartDate);
    const scheduledTime = bookingRecord.scheduled_start ? getLocalTimeString(scheduledStartDate) : null;
    const selectedServiceCatalogueId = bookingRecord.service_catalogue_id || null;
    const pendingNotes = stripBookingGeoMetadata(bookingRecord.notes);
    const pendingDescription = buildOnlineBookingDescription(pendingNotes);
    let confirmationDescription = stripOnlineBookingDescriptionPrefix(pendingDescription);
    const geo = extractBookingGeoMetadata(bookingRecord.notes);

    if (!jobId) {
      let generatedJobRef: string | null = null;
      const { data: cs } = await db.from("company_settings")
        .select("job_number_prefix, job_number_next")
        .eq("tenant_id", req.tenantId)
        .eq("singleton_id", "default")
        .maybeSingle();

      if (cs) {
        const prefix = String(cs.job_number_prefix || "").trim().toUpperCase();
        const nextNum = Number(cs.job_number_next || 1);
        generatedJobRef = prefix
          ? `${prefix}${String(nextNum).padStart(4, "0")}`
          : `JOB-${String(nextNum).padStart(4, "0")}`;

        const { error: updErr } = await db.from("company_settings")
          .update({ job_number_next: nextNum + 1 })
          .eq("tenant_id", req.tenantId)
          .eq("singleton_id", "default")
          .eq("job_number_next", nextNum);

        if (updErr) {
          const retry = await db.from("company_settings")
            .select("job_number_next")
            .eq("tenant_id", req.tenantId)
            .eq("singleton_id", "default")
            .maybeSingle();
          const retryNum = Number(retry.data?.job_number_next || (nextNum + 1));
          generatedJobRef = prefix
            ? `${prefix}${String(retryNum).padStart(4, "0")}`
            : `JOB-${String(retryNum).padStart(4, "0")}`;
          await db.from("company_settings")
            .update({ job_number_next: retryNum + 1 })
            .eq("tenant_id", req.tenantId)
            .eq("singleton_id", "default");
        }
      }

      const { data: job } = await db.from("jobs").insert({
        tenant_id: req.tenantId,
        title: `${serviceLabel} — ${bookingRecord.customer_name || "Customer"}`,
        description: pendingDescription,
        notes: pendingDescription,
        status: "scheduled",
        job_type_id: settings.default_job_type_id || null,
        scheduled_date: scheduledDate,
        scheduled_time: scheduledTime,
        estimated_duration: safeDurationMinutes,
        assigned_technician_id: selectedTechnicianId,
        job_ref: generatedJobRef,
        created_by: req.userId,
      }).select("id, job_ref").single();

      jobId = (job as { id?: string | null; job_ref?: string | null } | null)?.id || null;
      jobRef = (job as { id?: string | null; job_ref?: string | null } | null)?.job_ref || null;

      if (jobId) {
        queueGoogleCalendarJobSync(req.tenantId!, jobId);
        await db.from("bookings").update({ job_id: jobId }).eq("id", bookingId).eq("tenant_id", req.tenantId);

        const { data: enquiry } = await db.from("enquiries").insert({
          tenant_id: req.tenantId,
          contact_name: bookingRecord.customer_name,
          contact_email: bookingRecord.customer_email || null,
          contact_phone: bookingRecord.customer_phone || null,
          address: [bookingRecord.customer_address, bookingRecord.customer_postcode].filter(Boolean).join(", ") || null,
          source: "website",
          description: [serviceLabel, pendingNotes].filter(Boolean).join("\n") || null,
          status: "converted",
          notes: `Auto-created from confirmed online booking (ID: ${bookingId})`,
          linked_job_id: jobId,
        }).select("id").single();

        if (enquiry?.id) {
          await db.from("bookings").update({ enquiry_id: enquiry.id }).eq("id", bookingId);

          if (bookingRecord.customer_email) {
            try {
              const { companyName, details } = await loadBookingEmailCompanyDetails(req.tenantId!);
              await sendEnquiryAcknowledgementEmail(
                bookingRecord.customer_email,
                bookingRecord.customer_name || "Customer",
                companyName,
                {
                  enquiryId: String(enquiry.id),
                  source: "website",
                  description: [serviceLabel, pendingNotes].filter(Boolean).join("\n") || null,
                },
                details,
              );
            } catch (ackErr) {
              console.error("[booking] Failed to send enquiry acknowledgement:", (ackErr as Error).message);
            }
          }
        }
      }
    } else if (jobId) {
      const { data: existingJob } = await db.from("jobs")
        .select("job_ref, scheduled_date, scheduled_time, description, assigned_technician_id, service_catalogue_id")
        .eq("id", jobId)
        .eq("tenant_id", req.tenantId)
        .maybeSingle();

      jobRef = (existingJob as { job_ref?: string | null } | null)?.job_ref || null;
      confirmationDescription = stripOnlineBookingDescriptionPrefix((existingJob as { description?: string | null } | null)?.description || pendingDescription);

      const linkedJobUpdate: Record<string, unknown> = {
        scheduled_date: scheduledDate,
        scheduled_time: scheduledTime,
        estimated_duration: safeDurationMinutes,
      };

      if (!(existingJob as { assigned_technician_id?: string | null } | null)?.assigned_technician_id && selectedTechnicianId) {
        linkedJobUpdate.assigned_technician_id = selectedTechnicianId;
      }

      if (selectedServiceCatalogueId) {
        linkedJobUpdate.service_catalogue_id = selectedServiceCatalogueId;
      }

      await db.from("jobs")
        .update(linkedJobUpdate)
        .eq("id", jobId)
        .eq("tenant_id", req.tenantId);
    }

    if (settings?.confirmation_email_enabled !== false && bookingRecord.customer_email) {
      const { companyName, details } = await loadBookingEmailCompanyDetails(req.tenantId!);
      const confirmationDetails: JobConfirmationDetails = {
        jobRef: jobRef || `BOOK-${bookingId.slice(0, 8).toUpperCase()}`,
        jobType: serviceLabel,
        scheduledDate,
        scheduledTime,
        jobDurationMinutes: safeDurationMinutes,
        propertyAddress: [bookingRecord.customer_address, bookingRecord.customer_postcode].filter(Boolean).join(", ") || "Customer address",
        description: confirmationDescription,
      };

      try {
        await sendJobConfirmationEmail(
          bookingRecord.customer_email,
          bookingRecord.customer_name || "Customer",
          companyName,
          confirmationDetails,
          details,
        );

        await db.from("bookings")
          .update({ confirmation_sent_at: nowIso })
          .eq("id", bookingId)
          .eq("tenant_id", req.tenantId);
      } catch (mailErr) {
        console.error("[booking] confirmation email failed:", mailErr);
      }
    }

    if (jobId) {
      try {
        const { customerId, propertyId } = await ensureBookingCustomerAndProperty({
          tenantId: req.tenantId!,
          customerName: bookingRecord.customer_name || "Customer",
          customerEmail: bookingRecord.customer_email || undefined,
          customerPhone: bookingRecord.customer_phone || undefined,
          customerAddress: bookingRecord.customer_address || undefined,
          customerPostcode: bookingRecord.customer_postcode || undefined,
          propertyLatitude: geo.latitude,
          propertyLongitude: geo.longitude,
        });

        await db.from("jobs").update({
          customer_id: customerId,
          property_id: propertyId,
        }).eq("id", jobId).eq("tenant_id", req.tenantId);
        queueGoogleCalendarJobSync(req.tenantId!, jobId);
      } catch (linkErr) {
        console.error("[booking] confirm customer/property link failed:", linkErr);
      }
    }
  } catch (autoErr) {
    console.error("[booking] booking confirm processing failed:", autoErr);
  }

  res.json(booking);
};

router.post("/booking/bookings/:id/confirm", requireAuth, requireTenant, requireBooking(), requireBookingAdminAccess(), convertBookingToJobHandler());
router.post("/booking/bookings/:id/convert-to-job", requireAuth, requireTenant, requireBooking(), requireBookingAdminAccess(), convertBookingToJobHandler({ requireJobId: true }));

router.post("/booking/bookings/:id/cancel", requireAuth, requireTenant, requireBooking(), requireBookingAdminAccess(), async (req: AuthenticatedRequest, res: Response): Promise<Response | void> => {
  const { reason } = (req.body ?? {}) as { reason?: string };
  const { data, error } = await db.from("bookings")
    .update({ status: "cancelled", cancelled_at: new Date().toISOString(), cancellation_reason: reason ?? null })
    .eq("id", req.params.id).eq("tenant_id", req.tenantId)
    .select().single();
  if (error) return res.status(500).json({ error: error.message });
  if (!data) return res.status(404).json({ error: "Not found" });
  res.json(data);
});

router.post("/booking/bookings/:id/reopen", requireAuth, requireTenant, requireBooking(), requireBookingAdminAccess(), async (req: AuthenticatedRequest, res: Response): Promise<Response | void> => {
  const { data, error } = await db.from("bookings")
    .update({
      status: "pending",
      cancelled_at: null,
      cancellation_reason: null,
    })
    .eq("id", req.params.id)
    .eq("tenant_id", req.tenantId)
    .select()
    .single();
  if (error) return res.status(500).json({ error: error.message });
  if (!data) return res.status(404).json({ error: "Not found" });
  res.json(data);
});

router.delete("/booking/bookings/:id", requireAuth, requireTenant, requireBooking(), requireBookingAdminAccess(), async (req: AuthenticatedRequest, res: Response): Promise<Response | void> => {
  const { data, error } = await db.from("bookings")
    .delete()
    .eq("id", req.params.id)
    .eq("tenant_id", req.tenantId)
    .select("id")
    .single();
  if (error) return res.status(500).json({ error: error.message });
  if (!data) return res.status(404).json({ error: "Not found" });
  res.status(204).end();
});

// ─── Slots ────────────────────────────────────────────────────────────────────

router.get("/booking/slots", requireAuth, requireTenant, requireBooking(), async (req: AuthenticatedRequest, res: Response): Promise<Response | void> => {
  const { from, to, service_id, service_catalogue_id, duration_minutes } = req.query as Record<string, string>;
  if (!from || !to) return res.status(400).json({ error: "from and to are required" });

  let duration = 60;
  const selectedServiceId = service_catalogue_id || service_id;
  if (selectedServiceId) {
    const svc = await resolveServiceForBooking(req.tenantId!, selectedServiceId);
    if (svc) duration = svc.duration_minutes;
    else if (duration_minutes) {
      const parsedDuration = Number(duration_minutes);
      if (Number.isFinite(parsedDuration) && parsedDuration > 0) {
        duration = Math.round(parsedDuration);
      }
    }
  } else if (duration_minutes) {
    const parsedDuration = Number(duration_minutes);
    if (Number.isFinite(parsedDuration) && parsedDuration > 0) {
      duration = Math.round(parsedDuration);
    }
  }

  const slots = await getAvailableSlots(req.tenantId!, from, to, duration);
  res.json(slots);
});

router.post("/booking/slot-overrides", requireAuth, requireTenant, requireBooking(), requireBookingAdminAccess(), async (req: AuthenticatedRequest, res: Response): Promise<Response | void> => {
  const { data, error } = await db.from("booking_slot_overrides").insert(
    { ...req.body, tenant_id: req.tenantId }
  ).select().single();
  if (error) return res.status(500).json({ error: error.message });
  res.status(201).json(data);
});

router.delete("/booking/slot-overrides/:id", requireAuth, requireTenant, requireBooking(), requireBookingAdminAccess(), async (req: AuthenticatedRequest, res: Response): Promise<Response | void> => {
  const { error } = await db.from("booking_slot_overrides")
    .delete().eq("id", req.params.id).eq("tenant_id", req.tenantId);
  if (error) return res.status(500).json({ error: error.message });
  res.status(204).end();
});

// ─── Public booking routes (no auth) ─────────────────────────────────────────

publicRouter.get("/public/booking/:tenantId/services", async (req: Request, res: Response): Promise<Response | void> => {
  const tenantId = toSingleParam(req.params.tenantId);
  if (!tenantId) return res.status(400).json({ error: "tenantId is required" });
  try {
    res.json(await getPublicBookableServices(tenantId));
  } catch (err) {
    res.status(500).json({ error: (err as Error).message });
  }
});

publicRouter.post("/public/booking/:tenantId/postcode-lookup", postcodeLookupLimiter, async (req: Request, res: Response): Promise<Response | void> => {
  const tenantId = toSingleParam(req.params.tenantId);
  if (!tenantId) return res.status(400).json({ error: "tenantId is required" });
  const { postcode } = req.body as { postcode?: string };
  if (!postcode || typeof postcode !== "string") {
    res.status(400).json({ error: "Postcode is required" });
    return;
  }
  const normalizedPostcode = normalizeUKPostcode(postcode);

  // Gated feature: mirror the canonical staff-side gating — require an active
  // uk_address_lookup addon, then (for usage-based addons) credits remaining.
  // The booking UI already treats 402 as "fall back to manual entry".
  const addonActive = await hasActiveAddon(tenantId, "uk_address_lookup");
  if (!addonActive) {
    res.status(402).json({ error: "Address lookup not available", available: false });
    return;
  }
  const creditInfo = await getAddonCredits(tenantId, "uk_address_lookup");
  if (creditInfo !== null && creditInfo.credits_remaining <= 0) {
    res.status(402).json({ error: "Address lookup not available", available: false });
    return;
  }

  try {
    const apiKey = await getIdealPostcodesKey();
    if (!apiKey) {
      res.status(404).json({ error: "Address lookup not configured" });
      return;
    }

    const addresses = await idealPostcodesLookup(normalizedPostcode, apiKey);
    if (addresses.length === 0) {
      res.status(404).json({ error: "No addresses found for this postcode" });
      return;
    }

    const results = addresses.map((a) => ({
      line_1: a.line_1,
      line_2: a.line_2,
      line_3: a.line_3,
      post_town: a.post_town,
      county: a.county,
      postcode: a.postcode,
      latitude: a.latitude,
      longitude: a.longitude,
      display: [a.line_1, a.line_2, a.line_3, a.county, a.post_town].filter(Boolean).join(", "),
    }));

    res.json({
      addresses: results,
      credits_remaining: creditInfo ? Math.max(0, creditInfo.credits_remaining - 1) : null,
      bundle_size: creditInfo?.bundle_size ?? null,
    });

    if (creditInfo && creditInfo.credits_remaining > 0) {
      await deductAddonCredit(tenantId, "uk_address_lookup");
    }
  } catch (err) {
    console.error("[booking] postcode lookup failed:", err);
    res.status(500).json({ error: "Postcode lookup failed" });
  }
});

publicRouter.post("/public/booking/:tenantId/coverage-check", bookingSlotsLimiter, async (req: Request, res: Response): Promise<Response | void> => {
  const tenantId = toSingleParam(req.params.tenantId);
  if (!tenantId) return res.status(400).json({ allowed: false, error: "tenantId is required" });
  const { customer_postcode } = req.body as { customer_postcode?: string };

  try {
    const coverageCheck = await vetBookingCoverage({
      tenantId,
      customerPostcode: customer_postcode ? normalizeUKPostcode(customer_postcode) : customer_postcode,
    });

    if (!coverageCheck.allowed) {
      return res.status(422).json({
        allowed: false,
        error: coverageCheck.reason || "This address is outside our service area.",
      });
    }

    return res.json({ allowed: true });
  } catch (err) {
    console.error("[booking] coverage-check failed:", err);
    return res.status(500).json({
      allowed: false,
      error: "Unable to verify service coverage right now. Please try again.",
    });
  }
});

publicRouter.get("/public/booking/:tenantId/slots", bookingSlotsLimiter, async (req: Request, res: Response): Promise<Response | void> => {
  const tenantId = toSingleParam(req.params.tenantId);
  if (!tenantId) { return res.status(400).json({ error: "tenantId is required" }); }

  const { from, to, service_id, service_catalogue_id, duration_minutes } = req.query as Record<string, string>;
  if (!from || !to) return res.status(400).json({ error: "from and to are required" });

  let duration = 60;
  const selectedServiceId = service_catalogue_id || service_id;
  if (selectedServiceId) {
    const svc = await resolveServiceForBooking(tenantId, selectedServiceId);
    if (svc) duration = svc.duration_minutes;
    else if (duration_minutes) {
      const parsedDuration = Number(duration_minutes);
      if (Number.isFinite(parsedDuration) && parsedDuration > 0) {
        duration = Math.round(parsedDuration);
      }
    }
  } else if (duration_minutes) {
    const parsedDuration = Number(duration_minutes);
    if (Number.isFinite(parsedDuration) && parsedDuration > 0) {
      duration = Math.round(parsedDuration);
    }
  }

  const slots = await getAvailableSlots(tenantId, from, to, duration);
  res.json(slots);
});

publicRouter.post("/public/booking/:tenantId", bookingSubmitLimiter, async (req: Request, res: Response): Promise<Response | void> => {
  cleanupPublicBookingCaches();
  const tenantId = toSingleParam(req.params.tenantId);
  if (!tenantId) return res.status(400).json({ error: "tenantId is required" });

  // Validate settings exist and booking is enabled
  const { data: settings } = await db.from("booking_settings")
    .select("is_enabled, auto_confirm, auto_create_job, default_job_type_id, working_hours, confirmation_email_enabled").eq("tenant_id", tenantId).maybeSingle();
  if (!settings?.is_enabled) {
    return res.status(403).json({ error: "Online booking is not enabled" });
  }

  const {
    customer_name,
    customer_email,
    customer_phone,
    scheduled_start,
    booking_service_id,
    service_catalogue_id,
    notes,
    customer_address,
    customer_postcode,
  } = req.body as Record<string, string>;
  const customerLatitudeRaw = Number((req.body as Record<string, unknown>).customer_latitude);
  const customerLongitudeRaw = Number((req.body as Record<string, unknown>).customer_longitude);
  const customerLatitude = Number.isFinite(customerLatitudeRaw) ? customerLatitudeRaw : null;
  const customerLongitude = Number.isFinite(customerLongitudeRaw) ? customerLongitudeRaw : null;
  if (!customer_name || !customer_email || !scheduled_start) {
    return res.status(400).json({ error: "customer_name, customer_email and scheduled_start are required" });
  }

  // Simple honeypot field for bots. Real clients should never send this.
  if (typeof (req.body as Record<string, unknown>)?.website_url === "string" && ((req.body as Record<string, unknown>).website_url as string).trim()) {
    return res.status(400).json({ error: "Invalid booking payload" });
  }

  const scheduledStart = new Date(scheduled_start);
  if (Number.isNaN(scheduledStart.getTime())) {
    return res.status(400).json({ error: "scheduled_start must be a valid ISO datetime" });
  }

  const selectedServiceId = service_catalogue_id || booking_service_id;
  if (!selectedServiceId) {
    return res.status(400).json({ error: "A valid service must be selected" });
  }

  const coverageCheck = await vetBookingCoverage({
    tenantId,
    customerPostcode: customer_postcode,
  });
  if (!coverageCheck.allowed) {
    return res.status(422).json({ error: coverageCheck.reason || "This address is outside our service area." });
  }

  // Calculate end time from service duration
  let duration = 60;
  const selectedService = selectedServiceId ? await resolveServiceForBooking(tenantId, selectedServiceId) : null;
  if (selectedService) {
    duration = selectedService.duration_minutes;
  } else if (selectedServiceId) {
    return res.status(400).json({ error: "Selected service is not available for online booking" });
  }

  const normalizedScheduledStart = scheduledStart.toISOString();
  const slotStillAvailable = await isRequestedSlotStillAvailable({
    tenantId,
    scheduledStartIso: normalizedScheduledStart,
    durationMinutes: duration,
  });
  if (!slotStillAvailable) {
    return res.status(409).json({ error: "That slot is no longer available. Please choose another time." });
  }

  const lockKey = `${tenantId}:${selectedServiceId}:${normalizedScheduledStart}`;
  if (inFlightSlotLocks.has(lockKey)) {
    return res.status(409).json({ error: "This slot is currently being booked. Please retry in a moment." });
  }
  inFlightSlotLocks.add(lockKey);

  try {
    const idempotencyKeyHeader = (req.header("x-idempotency-key") || req.header("X-Idempotency-Key") || "").trim();
    const idemKey = idempotencyKeyHeader ? `${tenantId}:${idempotencyKeyHeader}` : null;
    const payloadHash = buildBookingPayloadHash({
      customer_name,
      customer_email,
      customer_phone,
      scheduled_start: normalizedScheduledStart,
      selected_service_id: selectedServiceId,
      customer_address,
      customer_postcode,
    });

    if (idempotencyKeyHeader) {
      const existing = idempotencyCache.get(idemKey!);
      if (existing) {
        if (existing.payloadHash !== payloadHash) {
          return res.status(409).json({ error: "Idempotency key was already used with a different booking payload" });
        }
        return res.status(201).json(existing.response);
      }
    }

    const scheduledEnd = new Date(normalizedScheduledStart);
    scheduledEnd.setUTCMinutes(scheduledEnd.getUTCMinutes() + duration);

    // Hard guard: ensure selected slot stays inside configured working hours for that day.
    const normalizedStartDate = new Date(normalizedScheduledStart);
    const bookingDate = getLocalDateString(normalizedStartDate);
    const dayOfWeek = getLocalWeekdayIndex(normalizedStartDate);
    const workingHours = Array.isArray((settings as { working_hours?: unknown[] }).working_hours)
      ? (settings as { working_hours: Array<{ day: number; start: string; end: string }> }).working_hours
      : [];
    const dayHours = workingHours.find((w) => Number(w.day) === dayOfWeek);
    if (!dayHours) {
      return res.status(409).json({ error: "Selected time is outside working hours. Please choose another slot." });
    }
    const workDayStart = localDateTimeToUtc(bookingDate, dayHours.start);
    const workDayEnd = localDateTimeToUtc(bookingDate, dayHours.end);
    if (Number.isNaN(workDayStart.getTime()) || Number.isNaN(workDayEnd.getTime())) {
      return res.status(500).json({ error: "Working hours configuration is invalid" });
    }
    if (normalizedStartDate < workDayStart || scheduledEnd > workDayEnd) {
      return res.status(409).json({ error: "Selected time exceeds working hours for this service duration. Please choose another slot." });
    }

    const bookingStatus = "pending";
    const storedNotes = appendBookingGeoMetadata(notes, customerLatitude, customerLongitude);
    const { data, error } = await db.from("bookings").insert({
      tenant_id: tenantId,
      booking_service_id: selectedService?.source === "legacy" ? selectedService.id : null,
      service_catalogue_id: selectedService?.source === "catalogue" ? selectedService.id : null,
      scheduled_start: normalizedScheduledStart,
      scheduled_end: scheduledEnd.toISOString(),
      customer_name,
      customer_email,
      customer_phone: customer_phone || null,
      customer_address: customer_address || null,
      customer_postcode: customer_postcode || null,
      notes: storedNotes,
      status: bookingStatus,
      source: "website",
    }).select().single();

    if (error) return res.status(500).json({ error: error.message });

    const createdJobRef: string | null = null;

    if ((settings as { confirmation_email_enabled?: boolean }).confirmation_email_enabled !== false && customer_email) {
      try {
        const { companyName, details } = await loadBookingEmailCompanyDetails(tenantId);
        const utcSchedule = extractUtcDateAndTime(normalizedScheduledStart);
        const confirmationDetails: JobConfirmationDetails = {
          jobRef: createdJobRef || `BOOK-${String(data.id).slice(0, 8).toUpperCase()}`,
          jobType: selectedService?.name || "Online Booking",
          scheduledDate: utcSchedule.date,
          scheduledTime: utcSchedule.time,
          jobDurationMinutes: duration,
          propertyAddress: [customer_address, customer_postcode].filter(Boolean).join(", ") || "Customer address",
          description: buildOnlineBookingDescription(stripBookingGeoMetadata(storedNotes)) || "Subject to confirmation",
        };
        await sendBookingPendingApprovalEmail(
          customer_email,
          customer_name || "Customer",
          companyName,
          confirmationDetails,
          details,
        );

        await db.from("bookings")
          .update({ confirmation_sent_at: new Date().toISOString() })
          .eq("id", data.id)
          .eq("tenant_id", tenantId);
      } catch (mailErr) {
        console.error("[booking] submit confirmation email failed:", mailErr);
      }
    }

    void notifyUsersForEvent({
      tenantId,
      eventType: "customer_communications",
      title: "New Online Booking",
      body: `${customer_name} submitted an online booking for ${selectedService?.name || "a service"}. Review and confirm before conversion to job.`,
      url: "/booking/review",
      eventKey: `online_booking:${data.id}`,
      targetRoles: ["admin", "office_staff", "super_admin"],
      data: { bookingId: data.id },
    }).catch((err) => console.error("[push-events] online_booking failed:", err));

    void notifyUsersForEvent({
      tenantId,
      eventType: "operational_exceptions",
      title: "Online Booking Received - TBC",
      body: `A new online booking from ${customer_name} requires tenant admin confirmation (TBC).`,
      url: "/booking/review",
      eventKey: `online_booking_tbc:${data.id}`,
      targetRoles: ["admin", "super_admin"],
      data: { bookingId: data.id },
    }).catch((err) => console.error("[push-events] online_booking_tbc failed:", err));

    const responseBody = { id: data.id, status: data.status, scheduled_start: data.scheduled_start };
    if (idemKey) {
      idempotencyCache.set(idemKey, { payloadHash, response: responseBody, createdAt: Date.now() });
    }

    res.status(201).json(responseBody);
  } finally {
    inFlightSlotLocks.delete(lockKey);
  }
});

export { router as bookingRouter, publicRouter as bookingPublicRouter };
