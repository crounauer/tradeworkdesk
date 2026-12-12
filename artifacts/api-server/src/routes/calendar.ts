import { Router, type IRouter } from "express";
import { randomUUID } from "crypto";
import { supabaseAdmin } from "../lib/supabase";
import { requireAuth, requireTenant, requireRole, getTenantFeatures, type AuthenticatedRequest } from "../middlewares/auth";

const CALENDAR_JOB_FIELDS =
  "id, customer_id, property_id, appliance_id, assigned_technician_id, job_type, job_type_id, service_catalogue_id, visit_intent, status, priority, description, scheduled_date, scheduled_end_date, scheduled_time, estimated_duration, all_day, arrival_time, departure_time, customer_confirmation_status, customer_confirmed_at, customer_change_requested_at, created_at, updated_at, customers(first_name, last_name), properties(address_line1, latitude, longitude, postcode), profiles(full_name)";

const PROFILE_FIELDS =
  "id, email, full_name, role, phone, tenant_id, is_active, can_be_assigned_jobs, created_at, updated_at";

const TECHNICIAN_LEAVE_TYPES = ["technician_leave", "technician_away", "technician_sick"] as const;

interface CalendarJobRow {
  id: string;
  job_id?: string;
  visit_id?: string;
  customer_id: string;
  property_id: string;
  appliance_id: string | null;
  assigned_technician_id: string | null;
  job_type: string;
  job_type_id: number | null;
  service_catalogue_id: string | null;
  visit_intent?: "standard" | "estimate" | null;
  status: string;
  priority: string;
  description: string | null;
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
  created_at: string;
  updated_at: string;
  customers?: { first_name: string; last_name: string } | null;
  properties?: { address_line1: string; latitude?: number | null; longitude?: number | null; postcode?: string | null } | null;
  profiles?: { full_name: string } | null;
}

interface CalendarHolidayRow {
  id: string;
  tenant_id: string;
  technician_id: string | null;
  name: string;
  start_date: string;
  end_date: string;
  start_time: string | null;
  end_time: string | null;
  allow_bookings: boolean;
  holiday_type: "technician_leave" | "technician_away" | "technician_sick" | "public_holiday" | "bank_holiday";
  notes: string | null;
  source: string;
  created_at: string;
  updated_at: string;
}

const router: IRouter = Router();

const calendarCache = new Map<string, { data: unknown; ts: number }>();
const CALENDAR_CACHE_TTL_MS = 2 * 60_000; // 2 min — calendar changes more often

function cleanExpiredCalendarCache() {
  const now = Date.now();
  for (const [k, v] of calendarCache) {
    if (now - v.ts > CALENDAR_CACHE_TTL_MS) calendarCache.delete(k);
  }
}

function toDateOnly(d: Date): string {
  return d.toISOString().slice(0, 10);
}

function normalize24HourTime(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  const match = trimmed.match(/^([01]\d|2[0-3]):([0-5]\d)(?::([0-5]\d))?$/);
  if (!match) return null;
  return `${match[1]}:${match[2]}`;
}

function addDays(d: Date, days: number): Date {
  const result = new Date(d);
  result.setDate(result.getDate() + days);
  return result;
}

type RecurringLeavePattern = "every_weekday" | "weekly" | "fortnightly" | "monthly_date" | "monthly_first_week" | "monthly_last_week";

function recurringLeaveDates(startDate: string, endDate: string, pattern: RecurringLeavePattern, weekdays: number[]): string[] {
  const start = new Date(`${startDate}T00:00:00.000Z`);
  const end = new Date(`${endDate}T00:00:00.000Z`);
  const dates: string[] = [];

  if (pattern === "every_weekday" || pattern === "weekly" || pattern === "fortnightly") {
    for (let current = start; current <= end; current = addDays(current, 1)) {
      const isSelectedDay = pattern === "every_weekday"
        ? current.getUTCDay() >= 1 && current.getUTCDay() <= 5
        : weekdays.includes(current.getUTCDay());
      const isMatchingFortnight = pattern !== "fortnightly"
        || Math.floor((current.getTime() - start.getTime()) / (7 * 24 * 60 * 60 * 1000)) % 2 === 0;
      if (isSelectedDay && isMatchingFortnight) dates.push(toDateOnly(current));
    }
    return dates;
  }

  for (let year = start.getUTCFullYear(), month = start.getUTCMonth(); year < end.getUTCFullYear() || (year === end.getUTCFullYear() && month <= end.getUTCMonth());) {
    const daysInMonth = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
    const firstDay = pattern === "monthly_last_week" ? Math.max(1, daysInMonth - 6) : 1;
    const lastDay = pattern === "monthly_date" ? Math.min(start.getUTCDate(), daysInMonth) : pattern === "monthly_last_week" ? daysInMonth : 7;
    for (let day = firstDay; day <= lastDay; day += 1) {
      const current = new Date(Date.UTC(year, month, day));
      const isSelectedDay = pattern === "monthly_date" || weekdays.includes(current.getUTCDay());
      if (current >= start && current <= end && isSelectedDay) dates.push(toDateOnly(current));
    }
    month += 1;
    if (month === 12) { month = 0; year += 1; }
  }
  return dates;
}

function nthWeekdayOfMonth(year: number, monthZeroBased: number, weekday: number, nth: number): Date {
  const first = new Date(Date.UTC(year, monthZeroBased, 1));
  const delta = (weekday - first.getUTCDay() + 7) % 7;
  const day = 1 + delta + (nth - 1) * 7;
  return new Date(Date.UTC(year, monthZeroBased, day));
}

function lastWeekdayOfMonth(year: number, monthZeroBased: number, weekday: number): Date {
  const lastDay = new Date(Date.UTC(year, monthZeroBased + 1, 0));
  const delta = (lastDay.getUTCDay() - weekday + 7) % 7;
  lastDay.setUTCDate(lastDay.getUTCDate() - delta);
  return lastDay;
}

function calculateEasterSunday(year: number): Date {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return new Date(Date.UTC(year, month - 1, day));
}

function ukBankHolidaysForYear(year: number): Array<{ name: string; date: string }> {
  const easterSunday = calculateEasterSunday(year);
  const goodFriday = addDays(easterSunday, -2);
  const easterMonday = addDays(easterSunday, 1);

  const jan1 = new Date(Date.UTC(year, 0, 1));
  const christmas = new Date(Date.UTC(year, 11, 25));
  const boxing = new Date(Date.UTC(year, 11, 26));

  const observed = (d: Date): Date => {
    if (d.getUTCDay() === 6) return addDays(d, 2);
    if (d.getUTCDay() === 0) return addDays(d, 1);
    return d;
  };

  // UK substitute handling for Christmas / Boxing when weekends collide
  const christmasObserved = observed(christmas);
  let boxingObserved = observed(boxing);
  if (boxingObserved.getTime() === christmasObserved.getTime()) {
    boxingObserved = addDays(boxingObserved, 1);
  }

  return [
    { name: "New Year's Day", date: toDateOnly(observed(jan1)) },
    { name: "Good Friday", date: toDateOnly(goodFriday) },
    { name: "Easter Monday", date: toDateOnly(easterMonday) },
    { name: "Early May Bank Holiday", date: toDateOnly(nthWeekdayOfMonth(year, 4, 1, 1)) },
    { name: "Spring Bank Holiday", date: toDateOnly(lastWeekdayOfMonth(year, 4, 1)) },
    { name: "Summer Bank Holiday", date: toDateOnly(lastWeekdayOfMonth(year, 7, 1)) },
    { name: "Christmas Day", date: toDateOnly(christmasObserved) },
    { name: "Boxing Day", date: toDateOnly(boxingObserved) },
  ];
}

async function maybeAutoPublishWebsiteClosureNotice(args: {
  tenantId: string;
  holidayType: "public_holiday" | "bank_holiday";
  holidays: Array<{ name: string; start_date: string; end_date: string }>;
}) {
  const { tenantId, holidayType, holidays } = args;
  if (holidays.length === 0) return;

  const { data: settings, error: settingsError } = await supabaseAdmin
    .from("company_settings")
    .select("tenant_id, website_closure_notice_auto_from_holidays")
    .eq("tenant_id", tenantId)
    .maybeSingle();

  if (settingsError) {
    console.error("Failed to load company settings for auto holiday notice", settingsError);
    return;
  }

  if (!settings?.website_closure_notice_auto_from_holidays) return;

  const startDate = holidays.reduce((min, h) => (h.start_date < min ? h.start_date : min), holidays[0].start_date);
  const endDate = holidays.reduce((max, h) => (h.end_date > max ? h.end_date : max), holidays[0].end_date);

  let message = "We are currently closed and will reopen as soon as possible.";
  if (holidayType === "public_holiday") {
    const holidayName = holidays[0]?.name?.trim();
    if (holidayName) {
      message = `We are closed for ${holidayName} and will reopen shortly.`;
    }
  }
  if (holidayType === "bank_holiday") {
    message = "We are closed for the bank holiday period and will reopen shortly.";
  }

  const { error: upsertError } = await supabaseAdmin
    .from("company_settings")
    .upsert(
      {
        tenant_id: tenantId,
        website_closure_notice_enabled: true,
        website_closure_notice_message: message,
        website_closure_notice_start_date: startDate,
        website_closure_notice_end_date: endDate,
      },
      { onConflict: "tenant_id" },
    );

  if (upsertError) {
    console.error("Failed to auto-publish website closure notice", upsertError);
  }
}

export function invalidateCalendarCache(tenantId?: string | null) {
  if (!tenantId) { calendarCache.clear(); return; }
  for (const key of calendarCache.keys()) {
    if (key.startsWith(`${tenantId}:`)) calendarCache.delete(key);
  }
}

/**
 * GET /api/calendar
 * Returns jobs for the calendar view covering current month ± buffer.
 * Accepts optional ?date_from=YYYY-MM-DD&date_to=YYYY-MM-DD to override range.
 * Also returns active profiles and a date-independent planning queue, capped at
 * 100 jobs and 100 additional visits. Counts and is_partial flag truncated data.
 */
router.get("/calendar", requireAuth, requireTenant, async (req: AuthenticatedRequest, res): Promise<void> => {
  const techFilter = req.userRole === "technician" ? req.userId : undefined;

  // Compute default date range (same logic as homepage)
  const now = new Date();
  const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);
  const monthEnd = new Date(now.getFullYear(), now.getMonth() + 1, 0);
  const calendarStart = new Date(monthStart);
  const msDayOfWeek = calendarStart.getDay();
  const msMondayOffset = msDayOfWeek === 0 ? -6 : 1 - msDayOfWeek;
  calendarStart.setDate(calendarStart.getDate() + msMondayOffset);
  const calendarEnd = new Date(monthEnd);
  calendarEnd.setDate(calendarEnd.getDate() + 7);

  const defaultFrom = calendarStart.toISOString().slice(0, 10);
  const defaultTo = calendarEnd.toISOString().slice(0, 10);

  const dateFrom = typeof req.query.date_from === "string" ? req.query.date_from : defaultFrom;
  const dateTo = typeof req.query.date_to === "string" ? req.query.date_to : defaultTo;

  const cacheKey = `${req.tenantId || "none"}:${techFilter || "all"}:${dateFrom}:${dateTo}`;
  const cached = calendarCache.get(cacheKey);
  if (cached && Date.now() - cached.ts < CALENDAR_CACHE_TTL_MS) {
    // Keep server-side cache, but never let browsers reuse stale schedule data after a mutation.
    res.set("Cache-Control", "private, no-store");
    res.set("X-Cache", "HIT");
    res.json(cached.data);
    return;
  }

  let jobsQ = supabaseAdmin
    .from("jobs")
    .select(CALENDAR_JOB_FIELDS, { count: "exact" })
    .eq("is_active", true)
    .or(`scheduled_date.gte.${dateFrom},scheduled_end_date.gte.${dateFrom}`)
    .lte("scheduled_date", dateTo)
    .order("scheduled_date", { ascending: false })
    .order("created_at", { ascending: false })
    .limit(500);
  if (req.tenantId) jobsQ = jobsQ.eq("tenant_id", req.tenantId);
  if (techFilter) jobsQ = jobsQ.eq("assigned_technician_id", techFilter);

  let queueQ = supabaseAdmin.from("jobs").select(CALENDAR_JOB_FIELDS, { count: "exact" })
    .eq("is_active", true)
    .not("status", "in", "(completed,cancelled,invoiced,follow_up_scheduled)")
    .or("scheduled_date.is.null,assigned_technician_id.is.null")
    .order("scheduled_date", { ascending: true, nullsFirst: true })
    .order("created_at", { ascending: true })
    .limit(100);
  if (req.tenantId) queueQ = queueQ.eq("tenant_id", req.tenantId);
  if (techFilter) queueQ = queueQ.eq("assigned_technician_id", techFilter);

  const buildVisitsQuery = (count = false) => supabaseAdmin.from("job_visits")
    .select(`id, job_id, scheduled_date, scheduled_time, estimated_duration, all_day, assigned_technician_id, profiles(full_name), jobs!inner(${CALENDAR_JOB_FIELDS})`, count ? { count: "exact" } : {})
    .eq("tenant_id", req.tenantId!)
    .eq("jobs.tenant_id", req.tenantId!)
    .eq("jobs.is_active", true);
  let visitsQ = buildVisitsQuery(true)
    .gte("scheduled_date", dateFrom).lte("scheduled_date", dateTo)
    .order("scheduled_date");
  if (techFilter) visitsQ = visitsQ.eq("assigned_technician_id", techFilter);
  const queueVisitsQ = techFilter ? Promise.resolve({ data: [], error: null, count: 0 }) : buildVisitsQuery(true)
    .is("assigned_technician_id", null)
    .not("jobs.status", "in", "(completed,cancelled,invoiced,follow_up_scheduled)")
    .order("scheduled_date")
    .limit(100);

  let profilesQ = supabaseAdmin
    .from("profiles")
    .select(PROFILE_FIELDS)
    .eq("is_active", true)
    .order("full_name");
  if (req.tenantId) profilesQ = profilesQ.eq("tenant_id", req.tenantId);

  const serviceCatalogueQ = req.tenantId
    ? supabaseAdmin.from("service_catalogue").select("id, name, booking_duration_minutes").eq("tenant_id", req.tenantId).eq("is_active", true)
    : supabaseAdmin.from("service_catalogue").select("id, name, booking_duration_minutes").eq("is_active", true);

  let holidaysQ = supabaseAdmin
    .from("calendar_holidays")
    .select("id, tenant_id, technician_id, name, start_date, end_date, start_time, end_time, allow_bookings, holiday_type, notes, source, created_at, updated_at", { count: "exact" })
    .eq("tenant_id", req.tenantId)
    .lte("start_date", dateTo)
    .gte("end_date", dateFrom)
    .order("start_date", { ascending: true })
    .order("created_at", { ascending: true })
    .limit(300);

  if (techFilter) {
    holidaysQ = holidaysQ.or(`technician_id.is.null,technician_id.eq.${techFilter}`);
  }

  const [jobsRes, visitsRes, profilesRes, serviceCatalogueRes, holidaysRes, tenantFeatures, queueRes, queueVisitsRes] = await Promise.all([
    jobsQ,
    visitsQ,
    profilesQ,
    serviceCatalogueQ,
    holidaysQ,
    req.tenantId ? getTenantFeatures(req.tenantId) : Promise.resolve(null),
    queueQ,
    queueVisitsQ,
  ]);
  for (const result of [jobsRes, visitsRes, profilesRes, serviceCatalogueRes, holidaysRes, queueRes, queueVisitsRes]) {
    if (result.error) throw new Error(`Unable to load schedule: ${result.error.message}`);
  }

  const hasGeoMapping = !!(tenantFeatures as Record<string, unknown> | null)?.geo_mapping;
  const serviceRows = ((serviceCatalogueRes as { data?: Array<{ id: string; name: string; booking_duration_minutes?: number | null }> }).data || []);
  const serviceMap = new Map(serviceRows.map((s) => [s.id, s.name]));
  const serviceDurationMap = new Map(serviceRows.map((s) => [s.id, s.booking_duration_minutes ?? null]));

  const visitRows = visitsRes.data as unknown as Array<{
    id: string; job_id: string; scheduled_date: string; scheduled_time: string | null;
    estimated_duration: number | null; all_day: boolean; assigned_technician_id: string | null;
    profiles: { full_name: string } | null; jobs: CalendarJobRow;
  }> | null;
  type VisitRow = NonNullable<typeof visitRows>[number];
  const mapVisit = (v: VisitRow): CalendarJobRow => ({
      ...v.jobs, id: v.id, visit_id: v.id, job_id: v.job_id,
      scheduled_date: v.scheduled_date, scheduled_end_date: null,
      scheduled_time: v.scheduled_time, estimated_duration: v.estimated_duration,
      all_day: v.all_day, assigned_technician_id: v.assigned_technician_id, profiles: v.profiles,
      customer_confirmation_status: null, customer_confirmed_at: null, customer_change_requested_at: null,
      arrival_time: null, departure_time: null,
    });
  const entries: CalendarJobRow[] = [
    ...(jobsRes.data as unknown as CalendarJobRow[] || []),
    ...(visitRows || []).map(mapVisit),
  ];
  const mapCalendarJob = (j: Omit<CalendarJobRow, "scheduled_date"> & { scheduled_date: string | null }) => {
    const isAllDayJob = j.all_day === true || j.estimated_duration == null;
    const mappedDuration = j.service_catalogue_id ? (serviceDurationMap.get(j.service_catalogue_id) ?? null) : null;
    const estimatedDuration = isAllDayJob
      ? null
      : (
        Number.isFinite(Number(j.estimated_duration)) && Number(j.estimated_duration) > 0
          ? Number(j.estimated_duration)
          : (Number.isFinite(Number(mappedDuration)) && Number(mappedDuration) > 0 ? Number(mappedDuration) : null)
      );

    return {
      ...j,
      all_day: j.all_day === true || j.estimated_duration == null,
      estimated_duration: estimatedDuration,
      customer_name: j.customers ? `${j.customers.first_name} ${j.customers.last_name}` : null,
      property_address: j.properties?.address_line1 || null,
      technician_name: j.profiles?.full_name || null,
      job_type_name:
        (j.service_catalogue_id ? (serviceMap.get(j.service_catalogue_id) ?? null) : null)
        ?? (j.job_type?.replace(/_/g, " ") ?? null),
      property_latitude: hasGeoMapping ? (j.properties?.latitude ?? null) : null,
      property_longitude: hasGeoMapping ? (j.properties?.longitude ?? null) : null,
      property_postcode: hasGeoMapping ? (j.properties?.postcode ?? null) : null,
      customers: undefined,
      profiles: undefined,
      properties: undefined,
    };
  };
  const jobs = entries.map(mapCalendarJob);
  const planningQueue = (queueRes.data as unknown as Array<Omit<CalendarJobRow, "scheduled_date"> & { scheduled_date: string | null }> || [])
    .map(mapCalendarJob);
  const unassignedVisits = (queueVisitsRes.data as unknown as VisitRow[] || []).map(mapVisit).map(mapCalendarJob);

  const profileNameById = new Map(((profilesRes.data as Array<{ id: string; full_name: string }> | null) || []).map((p) => [p.id, p.full_name]));
  const holidays = ((holidaysRes.data as CalendarHolidayRow[] || [])).map((h) => ({
    ...h,
    technician_name: h.technician_id ? (profileNameById.get(h.technician_id) ?? null) : null,
  }));

  const responseBody = {
    jobs,
    holidays,
    profiles: profilesRes.data || [],
    planning_queue: [...planningQueue, ...unassignedVisits],
    planning_queue_count: (queueRes.count ?? planningQueue.length) + (queueVisitsRes.count ?? unassignedVisits.length),
    is_partial: [jobsRes, visitsRes, holidaysRes].some(result => result.count !== null && result.count > (result.data?.length || 0)),
    date_range: { date_from: dateFrom, date_to: dateTo },
  };

  calendarCache.set(cacheKey, { data: responseBody, ts: Date.now() });
  if (calendarCache.size > 50) cleanExpiredCalendarCache();

  res.set("Cache-Control", "private, no-store");
  res.set("X-Cache", "MISS");
  res.json(responseBody);
});

router.get("/calendar/holidays", requireAuth, requireTenant, async (req: AuthenticatedRequest, res): Promise<void> => {
  const techFilter = req.userRole === "technician" ? req.userId : undefined;
  const now = new Date();
  const defaultFrom = toDateOnly(new Date(Date.UTC(now.getFullYear(), 0, 1)));
  const defaultTo = toDateOnly(new Date(Date.UTC(now.getFullYear(), 11, 31)));

  const dateFrom = typeof req.query.date_from === "string" ? req.query.date_from : defaultFrom;
  const dateTo = typeof req.query.date_to === "string" ? req.query.date_to : defaultTo;

  let q = supabaseAdmin
    .from("calendar_holidays")
    .select("id, tenant_id, technician_id, name, start_date, end_date, start_time, end_time, allow_bookings, holiday_type, notes, source, recurrence_group_id, created_at, updated_at")
    .eq("tenant_id", req.tenantId)
    .lte("start_date", dateTo)
    .gte("end_date", dateFrom)
    .order("start_date", { ascending: true });

  if (techFilter) {
    q = q.or(`technician_id.is.null,technician_id.eq.${techFilter}`);
  }

  const { data, error } = await q;
  if (error) {
    res.status(500).json({ error: "Failed to load holidays" });
    return;
  }
  res.set("Cache-Control", "private, no-store");
  res.json(data || []);
});

router.post(
  "/calendar/holidays",
  requireAuth,
  requireTenant,
  requireRole("admin", "office_staff", "super_admin"),
  async (req: AuthenticatedRequest, res): Promise<void> => {
    const {
      name,
      start_date,
      end_date,
      start_time,
      end_time,
      allow_bookings,
      technician_id,
      holiday_type,
      notes,
    } = req.body as {
      name?: string;
      start_date?: string;
      end_date?: string;
      start_time?: string;
      end_time?: string;
      allow_bookings?: boolean;
      technician_id?: string | null;
      holiday_type?: "technician_leave" | "technician_away" | "technician_sick" | "public_holiday" | "bank_holiday";
      notes?: string;
    };

    if (!name?.trim() || !start_date) {
      res.status(400).json({ error: "name and start_date are required" });
      return;
    }

    const type = holiday_type ?? (technician_id ? "technician_leave" : "public_holiday");
    const effectiveEnd = end_date || start_date;
    const normalizedStartTime = normalize24HourTime(start_time);
    const normalizedEndTime = normalize24HourTime(end_time);
    const allowBookings = allow_bookings === true;

    if (effectiveEnd < start_date) {
      res.status(400).json({ error: "end_date cannot be before start_date" });
      return;
    }

    const hasAnyTime = Boolean(start_time || end_time);
    if (hasAnyTime && (!normalizedStartTime || !normalizedEndTime)) {
      res.status(400).json({ error: "start_time and end_time must both be valid HH:MM values" });
      return;
    }

    if (normalizedStartTime && normalizedEndTime) {
      if (!technician_id) {
        res.status(400).json({ error: "Partial-day time blocks require a technician_id" });
        return;
      }
      if (!["technician_leave", "technician_away", "technician_sick"].includes(type)) {
        res.status(400).json({ error: "Partial-day time blocks are only supported for technician leave types" });
        return;
      }
      if (start_date !== effectiveEnd) {
        res.status(400).json({ error: "Partial-day time blocks currently require start_date and end_date to be the same day" });
        return;
      }
      if (normalizedEndTime <= normalizedStartTime) {
        res.status(400).json({ error: "end_time must be after start_time" });
        return;
      }
    }

    const { data, error } = await supabaseAdmin
      .from("calendar_holidays")
      .insert({
        tenant_id: req.tenantId,
        technician_id: technician_id || null,
        name: name.trim(),
        start_date,
        end_date: effectiveEnd,
        start_time: normalizedStartTime,
        end_time: normalizedEndTime,
        allow_bookings: allowBookings,
        holiday_type: type,
        notes: notes?.trim() || null,
        source: "manual",
        created_by: req.userId || null,
      })
      .select("id, tenant_id, technician_id, name, start_date, end_date, start_time, end_time, allow_bookings, holiday_type, notes, source, created_at, updated_at")
      .single();

    if (error || !data) {
      const isConstraintError = error?.code === "23514";
      if (isConstraintError) {
        if (error?.message?.includes("calendar_holidays_dates_valid")) {
          res.status(400).json({ error: "end_date cannot be before start_date" });
          return;
        }
        if (error?.message?.includes("calendar_holidays_time_order_valid")) {
          res.status(400).json({ error: "end_time must be after start_time when booking a single-day time block" });
          return;
        }
      }
      res.status(500).json({ error: error?.message || "Failed to create holiday" });
      return;
    }

    if (type === "public_holiday" || type === "bank_holiday") {
      await maybeAutoPublishWebsiteClosureNotice({
        tenantId: req.tenantId!,
        holidayType: type,
        holidays: [{ name: data.name, start_date: data.start_date, end_date: data.end_date }],
      });
    }

    invalidateCalendarCache(req.tenantId);
    res.status(201).json(data);
  },
);

router.post(
  "/calendar/holidays/recurring",
  requireAuth,
  requireTenant,
  requireRole("admin", "office_staff", "super_admin"),
  async (req: AuthenticatedRequest, res): Promise<void> => {
    const { name, start_date, repeat_until, start_time, end_time, allow_bookings, technician_id, holiday_type, weekdays, pattern } = req.body as {
      name?: string;
      start_date?: string;
      repeat_until?: string;
      start_time?: string;
      end_time?: string;
      allow_bookings?: boolean;
      technician_id?: string;
      holiday_type?: "technician_leave" | "technician_away" | "technician_sick";
      weekdays?: unknown;
      pattern?: RecurringLeavePattern;
    };
    const validWeekdays = Array.isArray(weekdays)
      ? [...new Set(weekdays.map(Number).filter((day) => Number.isInteger(day) && day >= 0 && day <= 6))]
      : [];
    const normalizedStartTime = normalize24HourTime(start_time);
    const normalizedEndTime = normalize24HourTime(end_time);
    const allowBookings = allow_bookings === true;

    const validPatterns: RecurringLeavePattern[] = ["every_weekday", "weekly", "fortnightly", "monthly_date", "monthly_first_week", "monthly_last_week"];
    const needsWeekdaySelection = pattern === "weekly" || pattern === "fortnightly" || pattern === "monthly_first_week" || pattern === "monthly_last_week";
    if (!name?.trim() || !technician_id || !start_date || !repeat_until || !pattern || !validPatterns.includes(pattern) || (needsWeekdaySelection && validWeekdays.length === 0)) {
      res.status(400).json({ error: "name, technician_id, start_date, repeat_until, pattern, and any required weekdays are needed" });
      return;
    }
    if (repeat_until < start_date) {
      res.status(400).json({ error: "repeat_until cannot be before start_date" });
      return;
    }
    if (Boolean(start_time || end_time) && (!normalizedStartTime || !normalizedEndTime || normalizedEndTime <= normalizedStartTime)) {
      res.status(400).json({ error: "start_time and end_time must be valid HH:MM values with end_time after start_time" });
      return;
    }

    const dates = recurringLeaveDates(start_date, repeat_until, pattern, validWeekdays);
    if (dates.length === 0) {
      res.status(400).json({ error: "This recurrence produces no dates in the selected range" });
      return;
    }
    if (dates.length > 500) {
      res.status(400).json({ error: "Choose a shorter repeat period or fewer days (maximum 500 occurrences)." });
      return;
    }

    const recurrenceGroupId = randomUUID();
    const { data, error } = await supabaseAdmin
      .from("calendar_holidays")
      .insert(dates.map((date) => ({
        tenant_id: req.tenantId,
        technician_id,
        name: name.trim(),
        start_date: date,
        end_date: date,
        start_time: normalizedStartTime,
        end_time: normalizedEndTime,
        allow_bookings: allowBookings,
        holiday_type: holiday_type || "technician_leave",
        source: "recurring",
        recurrence_group_id: recurrenceGroupId,
        created_by: req.userId || null,
      })))
      .select("id, start_date");

    if (error) {
      res.status(500).json({ error: error.message || "Failed to create recurring leave" });
      return;
    }
    invalidateCalendarCache(req.tenantId);
    res.status(201).json({ recurrence_group_id: recurrenceGroupId, created: data?.length ?? 0, holidays: data || [] });
  },
);

router.post(
  "/calendar/holidays/import-bank",
  requireAuth,
  requireTenant,
  requireRole("admin", "office_staff", "super_admin"),
  async (req: AuthenticatedRequest, res): Promise<void> => {
    const year = Number((req.body as { year?: number }).year || new Date().getFullYear());
    if (!Number.isInteger(year) || year < 2020 || year > 2100) {
      res.status(400).json({ error: "year must be between 2020 and 2100" });
      return;
    }

    const holidays = ukBankHolidaysForYear(year);
    const rows = holidays.map((h) => ({
      tenant_id: req.tenantId,
      technician_id: null,
      name: h.name,
      start_date: h.date,
      end_date: h.date,
      holiday_type: "bank_holiday",
      notes: null,
      source: "uk_bank_holiday_import",
      created_by: req.userId || null,
    }));

    const { data, error } = await supabaseAdmin
      .from("calendar_holidays")
      .upsert(rows, { onConflict: "tenant_id,name,start_date,holiday_type" })
      .select("id, tenant_id, technician_id, name, start_date, end_date, holiday_type, notes, source, created_at, updated_at");

    if (error) {
      res.status(500).json({ error: "Failed to import bank holidays" });
      return;
    }

    const importedHolidays = (data || []).map((h) => ({
      name: h.name,
      start_date: h.start_date,
      end_date: h.end_date,
    }));
    await maybeAutoPublishWebsiteClosureNotice({
      tenantId: req.tenantId!,
      holidayType: "bank_holiday",
      holidays: importedHolidays,
    });

    invalidateCalendarCache(req.tenantId);
    res.json({ imported: data?.length ?? 0, holidays: data || [] });
  },
);

router.patch(
  "/calendar/holidays/:id",
  requireAuth,
  requireTenant,
  async (req: AuthenticatedRequest, res): Promise<void> => {
    const { name, start_date, end_date, start_time, end_time, allow_bookings, holiday_type, notes, edit_scope = "single" } = (req.body ?? {}) as {
      name?: string;
      start_date?: string;
      end_date?: string;
      start_time?: string | null;
      end_time?: string | null;
      allow_bookings?: boolean;
      holiday_type?: "technician_leave" | "technician_away" | "technician_sick";
      notes?: string | null;
      edit_scope?: unknown;
    };
    if (edit_scope !== "single" && edit_scope !== "following" && edit_scope !== "all") {
      res.status(400).json({ error: "Invalid edit scope" }); return;
    }

    const { data: existing, error: fetchError } = await supabaseAdmin
      .from("calendar_holidays")
      .select("id, technician_id, holiday_type, start_date, recurrence_group_id")
      .eq("id", req.params.id)
      .eq("tenant_id", req.tenantId)
      .maybeSingle();

    if (fetchError) { res.status(500).json({ error: "Failed to load holiday" }); return; }
    if (!existing) { res.status(404).json({ error: "Holiday not found" }); return; }

    const canManageAll = ["admin", "office_staff", "super_admin"].includes(req.userRole || "");
    const isTechnicianLeave = TECHNICIAN_LEAVE_TYPES.some(type => type === existing.holiday_type);
    const isOwnLeave = existing.technician_id === req.userId && isTechnicianLeave;
    if (!canManageAll && !isOwnLeave) { res.status(403).json({ error: "Not authorized" }); return; }
    if (edit_scope !== "single") {
      if (!existing.recurrence_group_id || !existing.technician_id || !isTechnicianLeave) {
        res.status(400).json({ error: "Only recurring technician leave can be edited in bulk" }); return;
      }
      if (start_date !== undefined || end_date !== undefined) {
        res.status(400).json({ error: "Booked dates cannot be changed in a bulk edit" }); return;
      }
      if (holiday_type !== undefined && !TECHNICIAN_LEAVE_TYPES.includes(holiday_type)) {
        res.status(400).json({ error: "Invalid technician leave type" }); return;
      }
    }

    const updates: Record<string, unknown> = {};
    if (name !== undefined) updates.name = name.trim();
    if (start_date !== undefined) updates.start_date = start_date;
    if (end_date !== undefined) updates.end_date = end_date || start_date;
    if (holiday_type !== undefined) updates.holiday_type = holiday_type;
    if (notes !== undefined) updates.notes = notes?.trim() || null;

    const normalizedStartTime = normalize24HourTime(start_time ?? undefined);
    const normalizedEndTime = normalize24HourTime(end_time ?? undefined);
    if (start_time !== undefined || end_time !== undefined) {
      updates.start_time = normalizedStartTime;
      updates.end_time = normalizedEndTime;
    }
    if (allow_bookings !== undefined) updates.allow_bookings = allow_bookings === true;

    const nextStart = String(updates.start_date ?? req.body.start_date ?? "");
    const nextEnd = String(updates.end_date ?? req.body.end_date ?? nextStart);
    if (nextStart && nextEnd && nextEnd < nextStart) { res.status(400).json({ error: "end_date cannot be before start_date" }); return; }
    if ((start_time || end_time) && (!normalizedStartTime || !normalizedEndTime)) { res.status(400).json({ error: "start_time and end_time must both be valid HH:MM values" }); return; }
    if (normalizedStartTime && normalizedEndTime && normalizedEndTime <= normalizedStartTime) { res.status(400).json({ error: "end_time must be after start_time" }); return; }

    if (edit_scope !== "single") {
      if (Object.keys(updates).length === 0) {
        res.status(400).json({ error: "No changes to save" }); return;
      }
      let series = supabaseAdmin
        .from("calendar_holidays")
        .update(updates, { count: "exact" })
        .eq("tenant_id", req.tenantId)
        .eq("technician_id", existing.technician_id)
        .eq("recurrence_group_id", existing.recurrence_group_id)
        .in("holiday_type", [...TECHNICIAN_LEAVE_TYPES]);
      if (edit_scope === "following") series = series.gte("start_date", existing.start_date);
      const { count, error } = await series;
      if (error) { res.status(500).json({ error: error.message || "Failed to update recurring leave" }); return; }
      if (!count) { res.status(404).json({ error: "No matching occurrences were updated" }); return; }
      invalidateCalendarCache(req.tenantId);
      res.json({ updated: count });
      return;
    }

    const { data, error } = await supabaseAdmin
      .from("calendar_holidays")
      .update(updates)
      .eq("id", req.params.id)
      .eq("tenant_id", req.tenantId)
      .select("id, tenant_id, technician_id, name, start_date, end_date, start_time, end_time, allow_bookings, holiday_type, notes, source, created_at, updated_at")
      .single();

    if (error) { res.status(500).json({ error: error.message || "Failed to update holiday" }); return; }
    invalidateCalendarCache(req.tenantId);
    res.json(data);
  },
);

router.delete(
  "/calendar/holidays/:id",
  requireAuth,
  requireTenant,
  async (req: AuthenticatedRequest, res): Promise<void> => {
    const { data: existing, error: fetchError } = await supabaseAdmin
      .from("calendar_holidays")
      .select("id, technician_id, holiday_type")
      .eq("id", req.params.id)
      .eq("tenant_id", req.tenantId)
      .maybeSingle();

    if (fetchError) { res.status(500).json({ error: "Failed to load holiday" }); return; }
    if (!existing) { res.status(404).json({ error: "Holiday not found" }); return; }

    const canManageAll = ["admin", "office_staff", "super_admin"].includes(req.userRole || "");
    const isOwnLeave = existing.technician_id === req.userId && ["technician_leave", "technician_away", "technician_sick"].includes(String(existing.holiday_type));
    if (!canManageAll && !isOwnLeave) { res.status(403).json({ error: "Not authorized" }); return; }

    const { error } = await supabaseAdmin
      .from("calendar_holidays")
      .delete()
      .eq("id", req.params.id)
      .eq("tenant_id", req.tenantId);

    if (error) {
      res.status(500).json({ error: "Failed to delete holiday" });
      return;
    }

    invalidateCalendarCache(req.tenantId);
    res.sendStatus(204);
  },
);

export default router;
