import { decryptToken, encryptToken, isEncryptionConfigured } from "./accounting/crypto";
import { supabaseAdmin } from "./supabase";

const CALENDAR_SCOPE = "https://www.googleapis.com/auth/calendar.events";
const BUSINESS_TIMEZONE = "Europe/London";
const DEFAULT_APP_ORIGIN = "https://www.tradeworkdesk.co.uk";

export type GoogleCalendarConnection = {
  tenant_id: string;
  refresh_token: string;
  calendar_id: string;
  connected_email: string | null;
  connected_at: string;
  updated_at: string;
  last_sync_at: string | null;
  last_error: string | null;
};

type CalendarCredentials = { clientId: string; clientSecret: string; redirectUri: string; origin: string };

export type GoogleCalendarImportEvent = {
  id: string;
  recurring_event_id: string | null;
  title: string;
  description: string;
  location: string;
  start: string;
  end: string;
  all_day: boolean;
  html_link: string | null;
};

type JobRow = {
  id: string;
  job_ref: string | null;
  job_type: string | null;
  description: string | null;
  notes: string | null;
  status: string | null;
  is_active: boolean;
  scheduled_date: string;
  scheduled_end_date: string | null;
  scheduled_time: string | null;
  all_day: boolean | null;
  estimated_duration: number | null;
  customers: { first_name: string | null; last_name: string | null; business_name: string | null } | null;
  properties: { address_line1: string | null; address_line2: string | null; city: string | null; county: string | null; postcode: string | null } | null;
  profiles: { full_name: string | null } | null;
};

type VisitRow = {
  id: string;
  scheduled_date: string;
  scheduled_time: string | null;
  all_day: boolean;
  estimated_duration: number | null;
  notes: string | null;
  profiles: { full_name: string | null } | null;
};

type RawJobRow = Omit<JobRow, "customers" | "properties" | "profiles"> & {
  customers: JobRow["customers"] | JobRow["customers"][] | null;
  properties: JobRow["properties"] | JobRow["properties"][] | null;
  profiles: JobRow["profiles"] | JobRow["profiles"][] | null;
};

type RawVisitRow = Omit<VisitRow, "profiles"> & {
  profiles: VisitRow["profiles"] | VisitRow["profiles"][] | null;
};

function singleRelation<T>(value: T | T[] | null): T | null {
  return Array.isArray(value) ? value[0] || null : value;
}

function normalizeJob(row: RawJobRow): JobRow {
  return {
    ...row,
    customers: singleRelation(row.customers),
    properties: singleRelation(row.properties),
    profiles: singleRelation(row.profiles),
  };
}

function normalizeVisit(row: RawVisitRow): VisitRow {
  return {
    ...row,
    profiles: singleRelation(row.profiles),
  };
}

type EventEntity = {
  jobId: string;
  visitId: string | null;
  source: "job" | "visit";
  scheduledDate: string;
  scheduledEndDate: string | null;
  scheduledTime: string | null;
  allDay: boolean;
  estimatedDuration: number | null;
  notes: string | null;
  technician: string | null;
};

export function googleCalendarScope(): string {
  return `${CALENDAR_SCOPE} openid email`;
}

export function googleCalendarOrigin(): string {
  const configured = process.env.APP_URL || DEFAULT_APP_ORIGIN;
  return new URL(configured).origin;
}

export function isGoogleCalendarPlatformConfigured(): boolean {
  return Boolean(
    process.env.GOOGLE_CALENDAR_CLIENT_ID
    && process.env.GOOGLE_CALENDAR_CLIENT_SECRET
    && isEncryptionConfigured(),
  );
}

export async function googleCalendarCredentials(tenantId: string, requireEnabled = true): Promise<CalendarCredentials> {
  const { data, error } = await supabaseAdmin.from("company_settings")
    .select("google_calendar_enabled")
    .eq("tenant_id", tenantId).eq("singleton_id", "default").maybeSingle();
  if (error) throw new Error(`Could not load Google Calendar settings: ${error.message}`);
  if (!data) throw new Error("Company settings are not configured.");
  if (requireEnabled && !data?.google_calendar_enabled) throw new Error("Google Calendar sync is not enabled.");
  const clientId = String(process.env.GOOGLE_CALENDAR_CLIENT_ID || "").trim();
  const clientSecret = String(process.env.GOOGLE_CALENDAR_CLIENT_SECRET || "").trim();
  if (!clientId || !clientSecret || !isEncryptionConfigured()) {
    throw new Error("Google Calendar is not configured by the platform administrator.");
  }
  const origin = googleCalendarOrigin();
  return {
    clientId,
    clientSecret,
    origin,
    redirectUri: `${origin}/api/google/callback`,
  };
}

export async function loadGoogleCalendarConnection(tenantId: string): Promise<GoogleCalendarConnection | null> {
  const { data, error } = await supabaseAdmin.from("google_calendar_connections")
    .select("tenant_id, refresh_token, calendar_id, connected_email, connected_at, updated_at, last_sync_at, last_error")
    .eq("tenant_id", tenantId).maybeSingle();
  if (error) throw new Error(`Could not load Google Calendar connection: ${error.message}`);
  return data as GoogleCalendarConnection | null;
}

export async function googleCalendarAccessToken(tenantId: string, connection?: GoogleCalendarConnection | null): Promise<{ token: string; connection: GoogleCalendarConnection }> {
  const current = connection || await loadGoogleCalendarConnection(tenantId);
  if (!current) throw new Error("Google Calendar is not connected.");
  const credentials = await googleCalendarCredentials(tenantId, false);
  const response = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: credentials.clientId,
      client_secret: credentials.clientSecret,
      refresh_token: decryptToken(current.refresh_token),
      grant_type: "refresh_token",
    }),
  });
  const result = await response.json() as { access_token?: string; error_description?: string; error?: string };
  if (!response.ok || !result.access_token) {
    throw new Error(result.error_description || result.error || `Google token refresh failed (${response.status}).`);
  }
  return { token: result.access_token, connection: current };
}

export async function exchangeGoogleCalendarCode(
  tenantId: string,
  code: string,
  verifier: string,
): Promise<{ refreshToken: string; accessToken: string }> {
  const credentials = await googleCalendarCredentials(tenantId);
  const response = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: credentials.clientId,
      client_secret: credentials.clientSecret,
      redirect_uri: credentials.redirectUri,
      code,
      code_verifier: verifier,
      grant_type: "authorization_code",
    }),
  });
  const result = await response.json() as {
    refresh_token?: string;
    access_token?: string;
    scope?: string;
    error_description?: string;
    error?: string;
  };
  if (!response.ok || !result.refresh_token || !result.access_token || !result.scope?.split(" ").includes(CALENDAR_SCOPE)) {
    throw new Error(result.error_description || result.error || "Google did not grant offline Calendar access.");
  }
  return { refreshToken: encryptToken(result.refresh_token), accessToken: result.access_token };
}

async function googleCalendarRequest(
  token: string,
  path: string,
  init?: RequestInit,
): Promise<Response> {
  const response = await fetch(`https://www.googleapis.com/calendar/v3/${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
      ...(init?.headers || {}),
    },
  });
  return response;
}

function addDays(date: string, days: number): string {
  const parsed = new Date(`${date}T12:00:00Z`);
  parsed.setUTCDate(parsed.getUTCDate() + days);
  return parsed.toISOString().slice(0, 10);
}

function timeStringAfter(start: string, duration: number): string {
  const [hours, minutes] = start.split(":").map(Number);
  const total = hours * 60 + minutes + duration;
  return `${String(Math.floor(total / 60)).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}`;
}

export function buildGoogleCalendarEvent(job: JobRow, entity: EventEntity): Record<string, unknown> {
  const customerName = [job.customers?.first_name, job.customers?.last_name].filter(Boolean).join(" ")
    || job.customers?.business_name
    || "Customer";
  const address = [
    job.properties?.address_line1,
    job.properties?.address_line2,
    job.properties?.city,
    job.properties?.county,
    job.properties?.postcode,
  ].filter(Boolean).join(", ");
  const reference = job.job_ref || job.id.slice(0, 8);
  const description = [
    `${job.job_type || "Job"} for ${customerName}`,
    job.description,
    entity.source === "visit" ? "Additional visit" : null,
    entity.technician ? `Technician: ${entity.technician}` : null,
    entity.notes || job.notes,
  ].filter(Boolean).join("\n\n");
  const event: Record<string, unknown> = {
    summary: `[${reference}] ${job.job_type || "Service job"} — ${customerName}`,
    description,
    location: address || undefined,
    extendedProperties: {
      private: {
        tradeWorkDeskJobId: job.id,
        tradeWorkDeskVisitId: entity.visitId || "",
      },
    },
  };
  if (entity.allDay || !entity.scheduledTime) {
    event.start = { date: entity.scheduledDate };
    event.end = {
      date: addDays(entity.scheduledEndDate || entity.scheduledDate, 1),
    };
  } else {
    const endDate = entity.scheduledEndDate || entity.scheduledDate;
    const endTime = timeStringAfter(entity.scheduledTime, entity.estimatedDuration || 60);
    event.start = {
      dateTime: `${entity.scheduledDate}T${entity.scheduledTime.slice(0, 5)}:00`,
      timeZone: BUSINESS_TIMEZONE,
    };
    event.end = {
      dateTime: `${endDate}T${endTime.slice(0, 5)}:00`,
      timeZone: BUSINESS_TIMEZONE,
    };
  }
  return event;
}

async function setConnectionError(tenantId: string, error: unknown): Promise<void> {
  const message = error instanceof Error ? error.message : "Unknown Google Calendar synchronization error.";
  const { error: updateError } = await supabaseAdmin.from("google_calendar_connections")
    .update({ last_error: message.slice(0, 4000), updated_at: new Date().toISOString() })
    .eq("tenant_id", tenantId);
  if (updateError) console.error("[google-calendar] Could not persist sync error:", updateError);
}

async function upsertEvent(
  token: string,
  calendarId: string,
  googleEventId: string | null,
  payload: Record<string, unknown>,
): Promise<string> {
  const encodedCalendar = encodeURIComponent(calendarId);
  let response = googleEventId
    ? await googleCalendarRequest(token, `calendars/${encodedCalendar}/events/${encodeURIComponent(googleEventId)}`, {
      method: "PUT",
      body: JSON.stringify(payload),
    })
    : new Response(null, { status: 404 });
  if (googleEventId && response.status === 404) {
    googleEventId = null;
  }
  if (!googleEventId) {
    response = await googleCalendarRequest(token, `calendars/${encodedCalendar}/events`, {
      method: "POST",
      body: JSON.stringify(payload),
    });
  }
  const result = await response.json().catch(() => ({})) as { id?: string; error?: { message?: string } };
  if (!response.ok || !result.id) {
    throw new Error(result.error?.message || `Google Calendar event save failed (${response.status}).`);
  }
  return result.id;
}

async function deleteGoogleEvent(token: string, calendarId: string, eventId: string): Promise<void> {
  const response = await googleCalendarRequest(
    token,
    `calendars/${encodeURIComponent(calendarId)}/events/${encodeURIComponent(eventId)}`,
    { method: "DELETE" },
  );
  if (!response.ok && response.status !== 404) {
    const body = await response.json().catch(() => ({})) as { error?: { message?: string } };
    throw new Error(body.error?.message || `Google Calendar event deletion failed (${response.status}).`);
  }
}

export async function syncGoogleCalendarJob(
  tenantId: string,
  jobId: string,
  force = false,
): Promise<void> {
  const { data: settings, error: settingsError } = await supabaseAdmin.from("company_settings")
    .select("google_calendar_enabled, google_calendar_auto_sync").eq("tenant_id", tenantId).eq("singleton_id", "default").maybeSingle();
  if (settingsError) throw new Error(`Could not check Google Calendar settings: ${settingsError.message}`);
  if (!settings?.google_calendar_enabled || (!force && !settings.google_calendar_auto_sync)) return;
  const connection = await loadGoogleCalendarConnection(tenantId);
  if (!connection) return;

  try {
    const { token } = await googleCalendarAccessToken(tenantId, connection);
    const { data: job, error: jobError } = await supabaseAdmin.from("jobs").select(
      "id, job_ref, job_type, description, notes, status, is_active, scheduled_date, scheduled_end_date, scheduled_time, all_day, estimated_duration, customers(first_name, last_name, business_name), properties(address_line1, address_line2, city, county, postcode), profiles(full_name)",
    ).eq("tenant_id", tenantId).eq("id", jobId).maybeSingle();
    if (jobError) throw new Error(`Could not load job for Google Calendar: ${jobError.message}`);
    const { data: visits, error: visitsError } = await supabaseAdmin.from("job_visits")
      .select("id, scheduled_date, scheduled_time, all_day, estimated_duration, notes, profiles(full_name)")
      .eq("tenant_id", tenantId).eq("job_id", jobId);
    if (visitsError) throw new Error(`Could not load visits for Google Calendar: ${visitsError.message}`);
    const { data: mappings, error: mappingsError } = await supabaseAdmin.from("google_calendar_events")
      .select("id, visit_id, google_event_id").eq("tenant_id", tenantId).eq("job_id", jobId);
    if (mappingsError) throw new Error(`Could not load Google Calendar event mappings: ${mappingsError.message}`);

    const active = job && job.is_active && job.status !== "cancelled";
    const entities: EventEntity[] = [];
    if (job && active) {
      const typedJob = normalizeJob(job as unknown as RawJobRow);
      entities.push({
        jobId, visitId: null, source: "job",
        scheduledDate: typedJob.scheduled_date,
        scheduledEndDate: typedJob.scheduled_end_date,
        scheduledTime: typedJob.scheduled_time,
        allDay: typedJob.all_day === true,
        estimatedDuration: typedJob.estimated_duration,
        notes: typedJob.notes,
        technician: typedJob.profiles?.full_name || null,
      });
      for (const row of visits || []) {
        const visit = normalizeVisit(row as unknown as RawVisitRow);
        entities.push({
          jobId, visitId: visit.id, source: "visit",
          scheduledDate: visit.scheduled_date,
          scheduledEndDate: null,
          scheduledTime: visit.scheduled_time,
          allDay: visit.all_day,
          estimatedDuration: visit.estimated_duration,
          notes: visit.notes,
          technician: visit.profiles?.full_name || null,
        });
      }
    }

    const activeKeys = new Set(entities.map((entity) => entity.visitId || ""));
    for (const mapping of mappings || []) {
      if (activeKeys.has(String(mapping.visit_id || ""))) continue;
      await deleteGoogleEvent(token, connection.calendar_id, String(mapping.google_event_id));
      const { error } = await supabaseAdmin.from("google_calendar_events").delete()
        .eq("tenant_id", tenantId).eq("id", mapping.id);
      if (error) throw new Error(`Could not remove Google Calendar event mapping: ${error.message}`);
    }

    if (job && active) {
      const typedJob = normalizeJob(job as unknown as RawJobRow);
      for (const entity of entities) {
        const existing = (mappings || []).find((mapping) => String(mapping.visit_id || "") === (entity.visitId || ""));
        const googleEventId = await upsertEvent(
          token,
          connection.calendar_id,
          existing ? String(existing.google_event_id) : null,
          buildGoogleCalendarEvent(typedJob, entity),
        );
        if (existing) {
          const { error } = await supabaseAdmin.from("google_calendar_events").update({
            google_event_id: googleEventId,
            last_synced_at: new Date().toISOString(),
            updated_at: new Date().toISOString(),
          }).eq("tenant_id", tenantId).eq("id", existing.id);
          if (error) throw new Error(`Could not update Google Calendar event mapping: ${error.message}`);
        } else {
          const { error } = await supabaseAdmin.from("google_calendar_events").insert({
            tenant_id: tenantId,
            job_id: jobId,
            visit_id: entity.visitId,
            google_event_id: googleEventId,
          });
          if (error) throw new Error(`Could not save Google Calendar event mapping: ${error.message}`);
        }
      }
    }

    const { error: statusError } = await supabaseAdmin.from("google_calendar_connections").update({
      last_sync_at: new Date().toISOString(),
      last_error: null,
      updated_at: new Date().toISOString(),
    }).eq("tenant_id", tenantId);
    if (statusError) throw new Error(`Could not save Google Calendar sync status: ${statusError.message}`);
  } catch (error) {
    await setConnectionError(tenantId, error);
    throw error;
  }
}

export function queueGoogleCalendarJobSync(tenantId: string, jobId: string): void {
  const isTestProcess = process.env.NODE_ENV === "test"
    || process.execArgv.includes("--test")
    || process.argv.some((argument) => /\.(test|spec)\.[cm]?[jt]sx?$/.test(argument));
  if (isTestProcess) return;
  const timer = setTimeout(() => {
    const key = `${tenantId}:${jobId}`;
    const previous = activeSyncs.get(key) || Promise.resolve();
    const current = previous.catch(() => undefined).then(() => syncGoogleCalendarJob(tenantId, jobId));
    activeSyncs.set(key, current);
    void current.catch((error) => {
      console.error("[google-calendar] Job sync failed:", { tenantId, jobId, error });
    }).finally(() => {
      if (activeSyncs.get(key) === current) activeSyncs.delete(key);
    });
  }, 0);
  timer.unref();
}

const activeSyncs = new Map<string, Promise<void>>();

export async function syncAllGoogleCalendarJobs(tenantId: string, force = false): Promise<number> {
  let from = 0;
  let synced = 0;
  while (true) {
    const { data, error } = await supabaseAdmin.from("jobs").select("id")
      .eq("tenant_id", tenantId).eq("is_active", true).neq("status", "cancelled")
      .order("id").range(from, from + 99);
    if (error) throw new Error(`Could not list jobs for Google Calendar sync: ${error.message}`);
    for (const row of data || []) {
      await syncGoogleCalendarJob(tenantId, String(row.id), force);
      synced++;
    }

    if (!data || data.length < 100) return synced;
    from += data.length;
  }
}

export async function previewGoogleCalendarImport(
  tenantId: string,
  from: string,
  to: string,
): Promise<GoogleCalendarImportEvent[]> {
  const connection = await loadGoogleCalendarConnection(tenantId);
  if (!connection) throw new Error("Connect Google Calendar before importing events.");
  const { token } = await googleCalendarAccessToken(tenantId, connection);
  const encodedCalendar = encodeURIComponent(connection.calendar_id);
  const timeMin = new Date(`${from}T00:00:00Z`).toISOString();
  const timeMax = new Date(`${addDays(to, 1)}T00:00:00Z`).toISOString();
  const events: GoogleCalendarImportEvent[] = [];
  let pageToken = "";
  do {
    const params = new URLSearchParams({
      timeMin, timeMax, singleEvents: "true", showDeleted: "false",
      orderBy: "startTime", maxResults: "250",
    });
    if (pageToken) params.set("pageToken", pageToken);
    const response = await googleCalendarRequest(
      token,
      `calendars/${encodedCalendar}/events?${params.toString()}`,
    );
    const body = await response.json().catch(() => ({})) as {
      items?: Array<Record<string, unknown>>;
      nextPageToken?: string;
      error?: { message?: string };
    };
    if (!response.ok) throw new Error(body.error?.message || `Could not list Google Calendar events (${response.status}).`);
    for (const item of body.items || []) {
      const start = item.start as { date?: string; dateTime?: string } | undefined;
      const end = item.end as { date?: string; dateTime?: string } | undefined;
      if (!item.id || (!start?.date && !start?.dateTime) || (!end?.date && !end?.dateTime)) continue;
      events.push({
        id: String(item.id),
        recurring_event_id: item.recurringEventId ? String(item.recurringEventId) : null,
        title: String(item.summary || "(Untitled event)"),
        description: String(item.description || ""),
        location: String(item.location || ""),
        start: String(start.date || start.dateTime),
        end: String(end.date || end.dateTime),
        all_day: Boolean(start.date),
        html_link: item.htmlLink ? String(item.htmlLink) : null,
      });
    }
    pageToken = String(body.nextPageToken || "");
  } while (pageToken);
  return events;
}

export async function getGoogleCalendarImportEvent(
  tenantId: string,
  eventId: string,
): Promise<GoogleCalendarImportEvent> {
  const connection = await loadGoogleCalendarConnection(tenantId);
  if (!connection) throw new Error("Connect Google Calendar before importing events.");
  const { token } = await googleCalendarAccessToken(tenantId, connection);
  const response = await googleCalendarRequest(
    token,
    `calendars/${encodeURIComponent(connection.calendar_id)}/events/${encodeURIComponent(eventId)}`,
  );
  const item = await response.json().catch(() => ({})) as Record<string, unknown> & { error?: { message?: string } };
  if (!response.ok) throw new Error(item.error?.message || `Could not load Google Calendar event (${response.status}).`);
  const start = item.start as { date?: string; dateTime?: string } | undefined;
  const end = item.end as { date?: string; dateTime?: string } | undefined;
  if (!item.id || (!start?.date && !start?.dateTime) || (!end?.date && !end?.dateTime)) {
    throw new Error("The selected Google event does not have a valid start and end.");
  }
  return {
    id: String(item.id),
    recurring_event_id: item.recurringEventId ? String(item.recurringEventId) : null,
    title: String(item.summary || "(Untitled event)"),
    description: String(item.description || ""),
    location: String(item.location || ""),
    start: String(start.date || start.dateTime),
    end: String(end.date || end.dateTime),
    all_day: Boolean(start.date),
    html_link: item.htmlLink ? String(item.htmlLink) : null,
  };
}

export async function disconnectGoogleCalendar(tenantId: string): Promise<void> {
  const connection = await loadGoogleCalendarConnection(tenantId);
  if (!connection) return;
  const { token } = await googleCalendarAccessToken(tenantId, connection);
  const { data: mappings, error } = await supabaseAdmin.from("google_calendar_events")
    .select("google_event_id, origin").eq("tenant_id", tenantId);
  if (error) throw new Error(`Could not load Google Calendar events for disconnect: ${error.message}`);
  for (const mapping of mappings || []) {
    if (mapping.origin === "import") continue;
    await deleteGoogleEvent(token, connection.calendar_id, String(mapping.google_event_id));
  }
  const { error: mappingDeleteError } = await supabaseAdmin.from("google_calendar_events")
    .delete().eq("tenant_id", tenantId);
  if (mappingDeleteError) throw new Error(`Could not clear synchronized event mappings: ${mappingDeleteError.message}`);
  const revokeResponse = await fetch("https://oauth2.googleapis.com/revoke", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ token }),
  });
  if (!revokeResponse.ok && revokeResponse.status !== 400) {
    throw new Error("Google token revocation failed.");
  }
  const { error: deleteError } = await supabaseAdmin.from("google_calendar_connections")
    .delete().eq("tenant_id", tenantId);
  if (deleteError) throw new Error(`Could not disconnect Google Calendar: ${deleteError.message}`);
}

export async function googleCalendarAccountEmail(token: string): Promise<string | null> {
  const response = await fetch("https://www.googleapis.com/oauth2/v3/userinfo", {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!response.ok) return null;
  const body = await response.json() as { email?: string };
  return body.email || null;
}
