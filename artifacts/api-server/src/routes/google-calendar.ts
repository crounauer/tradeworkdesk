import crypto from "node:crypto";
import { Router, type IRouter } from "express";
import { z } from "zod";
import { decryptToken, encryptToken } from "../lib/accounting/crypto";
import { supabaseAdmin } from "../lib/supabase";
import {
  disconnectGoogleCalendar,
  exchangeGoogleCalendarCode,
  googleCalendarAccountEmail,
  googleCalendarCredentials,
  googleCalendarScope,
  getGoogleCalendarImportEvent,
  isGoogleCalendarPlatformConfigured,
  loadGoogleCalendarConnection,
  previewGoogleCalendarImport,
  queueGoogleCalendarJobSync,
  syncAllGoogleCalendarJobs,
} from "../lib/google-calendar";
import { requireAuth, requireRole, requireTenant, type AuthenticatedRequest } from "../middlewares/auth";
import { invalidateCalendarCache } from "./calendar";
import { invalidateHomepageCache } from "./homepage";
import { invalidateJobsCache } from "./jobs";
import { getEffectiveLimits, getJobsThisMonth } from "../lib/tenant-limits";

const router: IRouter = Router();
const admin = [requireAuth, requireTenant, requireRole("admin")];

function hashState(state: string): string {
  return crypto.createHash("sha256").update(state).digest("hex");
}

router.get("/google/callback", async (req, res) => {
  let origin: string;
  try {
    origin = googleCalendarCredentialsOrigin();
  } catch {
    res.status(503).send("Google Calendar integration is not configured.");
    return;
  }
  const code = typeof req.query.code === "string" ? req.query.code : "";
  const state = typeof req.query.state === "string" ? req.query.state : "";
  const error = typeof req.query.error === "string" ? req.query.error : "";
  if (code.length > 4000 || state.length > 200 || error.length > 200) {
    res.status(400).send("Invalid Google response.");
    return;
  }
  let oauthError = error;
  if (!oauthError) {
    try {
      if (!code || !state) throw new Error("Google did not return a valid authorization response.");
      const { data: oauthState, error: stateError } = await supabaseAdmin.from("google_calendar_oauth_states")
        .select("tenant_id, user_id, verifier")
        .eq("state_hash", hashState(state))
        .gt("expires_at", new Date().toISOString())
        .maybeSingle();
      if (stateError) throw new Error(`Could not load OAuth state: ${stateError.message}`);
      if (!oauthState) throw new Error("Google connection expired or is invalid. Start again.");
      const exchanged = await exchangeGoogleCalendarCode(
        String(oauthState.tenant_id),
        code,
        decryptToken(String(oauthState.verifier)),
      );
      const email = await googleCalendarAccountEmail(exchanged.accessToken);
      const { data: saved, error: saveError } = await supabaseAdmin.rpc("complete_google_calendar_connection", {
        p_state_hash: hashState(state),
        p_tenant_id: oauthState.tenant_id,
        p_user_id: oauthState.user_id,
        p_refresh_token: exchanged.refreshToken,
        p_connected_email: email,
      });
      if (saveError) throw new Error(`Could not save Google connection: ${saveError.message}`);
      if (!saved) throw new Error("Google connection expired or was already completed. Start again.");
      void syncAllGoogleCalendarJobs(String(oauthState.tenant_id)).catch((syncError) => {
        console.error("[google-calendar] Initial reconciliation failed:", syncError);
      });
    } catch (completionError) {
      console.error("[google-calendar] Callback completion failed:", completionError);
      oauthError = completionError instanceof Error ? completionError.message : "Could not complete Google Calendar connection.";
    }
  }
  const message = JSON.stringify({
    type: "google-calendar-oauth",
    code: oauthError ? "" : code,
    state,
    error: oauthError,
    completed: !oauthError,
  }).replace(/</g, "\\u003c");
  res.set({
    "Cache-Control": "no-store",
    "Referrer-Policy": "no-referrer",
    "Cross-Origin-Opener-Policy": "unsafe-none",
  }).type("html").send(
    `<!doctype html><title>Google Calendar connection</title><p>${oauthError ? "Google Calendar was not connected. Return to TradeWorkDesk for details." : "Google Calendar connected successfully. You can return to TradeWorkDesk."}</p><script>(function(){var result=${message};try{localStorage.setItem("tradeworkdesk-google-calendar-oauth",JSON.stringify({...result,receivedAt:Date.now()}))}catch(e){}if(window.opener){try{window.opener.postMessage(result,${JSON.stringify(origin)})}catch(e){}}setTimeout(function(){window.close()},500)})()</script>`,
  );
});

function googleCalendarCredentialsOrigin(): string {
  const configured = process.env.APP_URL || "https://www.tradeworkdesk.co.uk";
  return new URL(configured).origin;
}

router.get("/admin/google-calendar/status", ...admin, async (req: AuthenticatedRequest, res) => {
  try {
    const { data: settings, error: settingsError } = await supabaseAdmin.from("company_settings")
      .select("google_calendar_enabled, google_calendar_auto_sync")
      .eq("tenant_id", req.tenantId!).eq("singleton_id", "default").maybeSingle();
    if (settingsError) throw new Error(`Could not load calendar settings: ${settingsError.message}`);
    const connection = await loadGoogleCalendarConnection(req.tenantId!);
    const { count, error: countError } = await supabaseAdmin.from("google_calendar_events")
      .select("id", { count: "exact", head: true }).eq("tenant_id", req.tenantId!);
    if (countError) throw new Error(`Could not count synchronized events: ${countError.message}`);
    res.set("Cache-Control", "private, no-store").json({
      enabled: Boolean(settings?.google_calendar_enabled),
      auto_sync_enabled: Boolean(settings?.google_calendar_auto_sync),
      credentials_configured: isGoogleCalendarPlatformConfigured(),
      connected: Boolean(connection),
      connected_email: connection?.connected_email || null,
      connected_at: connection?.connected_at || null,
      calendar_id: connection?.calendar_id || null,
      last_sync_at: connection?.last_sync_at || null,
      last_error: connection?.last_error || null,
      event_count: count || 0,
    });
  } catch (error) {
    console.error("[google-calendar] Status failed:", error);
    res.status(500).json({ error: "Could not load Google Calendar status." });
  }
});

router.post("/admin/google-calendar/connect", ...admin, async (req: AuthenticatedRequest, res) => {
  try {
    const credentials = await googleCalendarCredentials(req.tenantId!);
    const { error: cleanupError } = await supabaseAdmin.from("google_calendar_oauth_states")
      .delete().lt("expires_at", new Date().toISOString());
    if (cleanupError) throw new Error(`Could not remove expired OAuth states: ${cleanupError.message}`);
    const state = crypto.randomBytes(32).toString("base64url");
    const verifier = crypto.randomBytes(32).toString("base64url");
    const challenge = crypto.createHash("sha256").update(verifier).digest("base64url");
    const { error } = await supabaseAdmin.from("google_calendar_oauth_states").insert({
      state_hash: hashState(state),
      tenant_id: req.tenantId,
      user_id: req.userId,
      verifier: encryptToken(verifier),
      expires_at: new Date(Date.now() + 10 * 60_000).toISOString(),
    });
    if (error) throw new Error(`Could not create OAuth state: ${error.message}`);
    const url = new URL("https://accounts.google.com/o/oauth2/v2/auth");
    url.search = new URLSearchParams({
      client_id: credentials.clientId,
      redirect_uri: credentials.redirectUri,
      response_type: "code",
      scope: googleCalendarScope(),
      access_type: "offline",
      include_granted_scopes: "true",
      prompt: "consent",
      state,
      code_challenge: challenge,
      code_challenge_method: "S256",
    }).toString();
    res.set("Cache-Control", "no-store").json({ url: url.toString(), origin: credentials.origin });
  } catch (error) {
    console.error("[google-calendar] OAuth start failed:", error);
    res.status(400).json({ error: error instanceof Error ? error.message : "Could not start Google Calendar connection." });
  }
});

router.post("/admin/google-calendar/complete", ...admin, async (req: AuthenticatedRequest, res) => {
  const { state, code } = req.body as { state?: unknown; code?: unknown };
  if (
    typeof state !== "string" || !state || state.length > 200
    || typeof code !== "string" || !code || code.length > 4000
  ) {
    res.status(400).json({ error: "Invalid Google connection response." });
    return;
  }
  try {
    const { data, error } = await supabaseAdmin.from("google_calendar_oauth_states")
      .select("verifier")
      .eq("state_hash", hashState(state))
      .eq("tenant_id", req.tenantId!)
      .eq("user_id", req.userId!)
      .gt("expires_at", new Date().toISOString())
      .maybeSingle();
    if (error) throw new Error(`Could not load OAuth state: ${error.message}`);
    if (!data) {
      res.status(400).json({ error: "Google connection expired or is invalid. Start again." });
      return;
    }
    const exchanged = await exchangeGoogleCalendarCode(
      req.tenantId!,
      code,
      decryptToken(String(data.verifier)),
    );
    const email = await googleCalendarAccountEmail(exchanged.accessToken);
    const { data: saved, error: saveError } = await supabaseAdmin.rpc("complete_google_calendar_connection", {
      p_state_hash: hashState(state),
      p_tenant_id: req.tenantId,
      p_user_id: req.userId,
      p_refresh_token: exchanged.refreshToken,
      p_connected_email: email,
    });
    if (saveError) throw new Error(`Could not save Google connection: ${saveError.message}`);
    if (!saved) {
      res.status(400).json({ error: "Google connection expired or was cancelled. Start again." });
      return;
    }
    res.json({ connected: true, connected_email: email });
    void syncAllGoogleCalendarJobs(req.tenantId!).catch((syncError) => {
      console.error("[google-calendar] Initial reconciliation failed:", syncError);
    });
  } catch (error) {
    console.error("[google-calendar] OAuth completion failed:", error);
    res.status(500).json({ error: error instanceof Error ? error.message : "Could not complete Google Calendar connection." });
  }
});

router.post("/admin/google-calendar/sync", ...admin, async (req: AuthenticatedRequest, res) => {
  try {
    const connection = await loadGoogleCalendarConnection(req.tenantId!);
    if (!connection) {
      res.status(409).json({ error: "Connect Google Calendar before synchronizing." });
      return;
    }
    const synced = await syncAllGoogleCalendarJobs(req.tenantId!, true);
    res.json({ synced });
  } catch (error) {
    console.error("[google-calendar] Manual sync failed:", error);
    res.status(502).json({ error: error instanceof Error ? error.message : "Google Calendar synchronization failed." });
  }
});

const importPreviewQuery = z.object({
  from: z.string().date(),
  to: z.string().date(),
});

router.get("/admin/google-calendar/import-preview", ...admin, async (req: AuthenticatedRequest, res) => {
  const query = importPreviewQuery.safeParse(req.query);
  if (!query.success) {
    res.status(400).json({ error: "Provide valid from and to dates." });
    return;
  }
  if (query.data.from > query.data.to) {
    res.status(400).json({ error: "The import end date must not be before the start date." });
    return;
  }
  const days = Math.floor((Date.parse(query.data.to) - Date.parse(query.data.from)) / 86_400_000) + 1;
  if (days > 366) {
    res.status(400).json({ error: "Import preview is limited to one year at a time." });
    return;
  }
  try {
    const [events, mappings, customers, properties] = await Promise.all([
      previewGoogleCalendarImport(req.tenantId!, query.data.from, query.data.to),
      supabaseAdmin.from("google_calendar_events")
        .select("google_event_id, job_id, origin")
        .eq("tenant_id", req.tenantId!),
      supabaseAdmin.from("customers")
        .select("id, first_name, last_name, business_name, email")
        .eq("tenant_id", req.tenantId!).eq("is_active", true)
        .order("last_name"),
      supabaseAdmin.from("properties")
        .select("id, customer_id, address_line1, address_line2, city, postcode")
        .eq("tenant_id", req.tenantId!).eq("is_active", true)
        .order("address_line1"),
    ]);
    for (const result of [mappings, customers, properties]) {
      if (result.error) throw new Error(`Could not prepare import: ${result.error.message}`);
    }
    const mapped = new Map((mappings.data || []).map((item: Record<string, unknown>) => [
      String(item.google_event_id),
      item as { job_id: string; origin: string },
    ]));
    res.set("Cache-Control", "private, no-store").json({
      events: events.map((event) => ({
        ...event,
        imported_job_id: mapped.get(event.id)?.job_id || null,
        origin: mapped.get(event.id)?.origin || null,
      })),
      customers: customers.data || [],
      properties: properties.data || [],
    });
  } catch (error) {
    console.error("[google-calendar] Import preview failed:", error);
    res.status(502).json({ error: error instanceof Error ? error.message : "Could not preview Google Calendar events." });
  }
});

const importEventBody = z.object({
  event_id: z.string().min(1).max(500),
  customer_id: z.string().uuid(),
  property_id: z.string().uuid(),
  job_type: z.enum(["service", "breakdown", "installation", "inspection", "follow_up"]),
});

function londonParts(value: string): { date: string; time: string } {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Europe/London",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(new Date(value));
  const part = (type: string) => parts.find((entry) => entry.type === type)?.value || "";
  return { date: `${part("year")}-${part("month")}-${part("day")}`, time: `${part("hour")}:${part("minute")}` };
}

function dayBefore(date: string): string {
  const value = new Date(`${date}T12:00:00Z`);
  value.setUTCDate(value.getUTCDate() - 1);
  return value.toISOString().slice(0, 10);
}

router.post("/admin/google-calendar/import", ...admin, async (req: AuthenticatedRequest, res) => {
  const body = importEventBody.safeParse(req.body);
  if (!body.success) {
    res.status(400).json({ error: "Select a valid Google event, customer, property, and job type." });
    return;
  }
  try {
    const [limits, jobsThisMonth] = await Promise.all([
      getEffectiveLimits(req.tenantId!),
      getJobsThisMonth(req.tenantId!),
    ]);
    if (limits.maxJobsPerMonth !== 9999 && jobsThisMonth >= limits.maxJobsPerMonth) {
      res.status(400).json({ error: `This company has reached its monthly job limit of ${limits.maxJobsPerMonth}.` });
      return;
    }
    const { data: existing, error: existingError } = await supabaseAdmin.from("google_calendar_events")
      .select("job_id").eq("tenant_id", req.tenantId!).eq("google_event_id", body.data.event_id).maybeSingle();
    if (existingError) throw new Error(`Could not check import history: ${existingError.message}`);
    if (existing) {
      res.status(409).json({ error: "This Google Calendar event has already been linked to a TradeWorkDesk job.", job_id: existing.job_id });
      return;
    }
    const { data: property, error: propertyError } = await supabaseAdmin.from("properties")
      .select("id, customer_id").eq("tenant_id", req.tenantId!).eq("id", body.data.property_id)
      .eq("is_active", true).maybeSingle();
    if (propertyError) throw new Error(`Could not validate property: ${propertyError.message}`);
    if (!property || property.customer_id !== body.data.customer_id) {
      res.status(403).json({ error: "Select a property belonging to the selected customer." });
      return;
    }
    const event = await getGoogleCalendarImportEvent(req.tenantId!, body.data.event_id);
    const start = event.all_day ? { date: event.start, time: null } : londonParts(event.start);
    const end = event.all_day ? { date: event.end, time: null } : londonParts(event.end);
    const durationMinutes = event.all_day
      ? null
      : Math.max(15, Math.round((Date.parse(event.end) - Date.parse(event.start)) / 60_000));
    const scheduledEndDate = event.all_day
      ? (event.end !== event.start ? dayBefore(event.end) : event.start)
      : (end.date !== start.date ? end.date : null);
    const { data: settings, error: settingsError } = await supabaseAdmin.from("company_settings")
      .select("job_number_prefix, job_number_next")
      .eq("tenant_id", req.tenantId!).eq("singleton_id", "default").maybeSingle();
    if (settingsError) throw new Error(`Could not allocate job number: ${settingsError.message}`);
    const prefix = String(settings?.job_number_prefix || "").trim().toUpperCase();
    const nextNumber = Number(settings?.job_number_next || 1);
    const jobRef = prefix
      ? `${prefix}${String(nextNumber).padStart(4, "0")}`
      : `JOB-${String(nextNumber).padStart(4, "0")}`;
    const { error: numberError } = await supabaseAdmin.from("company_settings").update({ job_number_next: nextNumber + 1 })
      .eq("tenant_id", req.tenantId!).eq("singleton_id", "default");
    if (numberError) throw new Error(`Could not reserve job number: ${numberError.message}`);
    const { data: job, error: jobError } = await supabaseAdmin.from("jobs").insert({
      tenant_id: req.tenantId,
      customer_id: body.data.customer_id,
      property_id: body.data.property_id,
      job_type: body.data.job_type,
      status: "scheduled",
      priority: "medium",
      scheduled_date: start.date,
      scheduled_end_date: scheduledEndDate,
      scheduled_time: start.time,
      all_day: event.all_day,
      estimated_duration: durationMinutes,
      title: event.title,
      description: event.description || event.title,
      notes: [
        `Imported from Google Calendar${event.html_link ? `: ${event.html_link}` : "."}`,
        event.location ? `Google event location: ${event.location}` : null,
      ].filter(Boolean).join("\n"),
      job_ref: jobRef,
    }).select("id, job_ref").single();
    if (jobError || !job) throw new Error(`Could not create imported job: ${jobError?.message || "Unknown database error"}`);
    const connection = await loadGoogleCalendarConnection(req.tenantId!);
    const { error: mappingError } = await supabaseAdmin.from("google_calendar_events").insert({
      tenant_id: req.tenantId!,
      job_id: job.id,
      visit_id: null,
      google_event_id: event.id,
      origin: "import",
    });
    if (mappingError) {
      await supabaseAdmin.from("jobs").delete().eq("tenant_id", req.tenantId!).eq("id", job.id);
      if (mappingError.code === "23505") {
        res.status(409).json({ error: "This Google event was imported by another request. Refresh the preview." });
        return;
      }
      throw new Error(`Could not link imported event: ${mappingError.message}`);
    }
    invalidateJobsCache(req.tenantId);
    invalidateCalendarCache(req.tenantId);
    invalidateHomepageCache(req.tenantId);
    if (connection) queueGoogleCalendarJobSync(req.tenantId!, job.id);
    res.status(201).json({ job_id: job.id, job_ref: job.job_ref });
  } catch (error) {
    console.error("[google-calendar] Import failed:", error);
    res.status(502).json({ error: error instanceof Error ? error.message : "Could not import Google Calendar event." });
  }
});

router.delete("/admin/google-calendar", ...admin, async (req: AuthenticatedRequest, res) => {
  try {
    await disconnectGoogleCalendar(req.tenantId!);
    res.status(204).end();
  } catch (error) {
    console.error("[google-calendar] Disconnect failed:", error);
    res.status(502).json({ error: error instanceof Error ? error.message : "Could not disconnect Google Calendar." });
  }
});

export default router;
