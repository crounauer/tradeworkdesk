import assert from "node:assert/strict";
import crypto from "node:crypto";
import test from "node:test";
import express from "express";

process.env.SUPABASE_URL = "https://calendar-route-test.invalid";
process.env.SUPABASE_SERVICE_ROLE_KEY = "test-database-key";
process.env.ACCOUNTING_ENCRYPTION_KEY = "01".repeat(32);
process.env.APP_URL = "https://app.example";
process.env.GOOGLE_CALENDAR_CLIENT_ID = "client-id.apps.googleusercontent.com";
process.env.GOOGLE_CALENDAR_CLIENT_SECRET = "client-secret";

const { encryptToken, decryptToken } = await import("../lib/accounting/crypto");
const {
  buildGoogleCalendarEvent,
  googleCalendarScope,
  previewGoogleCalendarImport,
  syncGoogleCalendarJob,
} = await import("../lib/google-calendar");
const { default: router } = await import("./google-calendar");

const job = {
  id: "12345678-1234-1234-1234-123456789012",
  job_ref: "JOB-0042",
  job_type: "Boiler service",
  description: "Annual service",
  notes: "Use side entrance",
  status: "scheduled",
  is_active: true,
  scheduled_date: "2026-12-31",
  scheduled_end_date: null,
  scheduled_time: "09:30",
  all_day: false,
  estimated_duration: 90,
  customers: { first_name: "Alex", last_name: "Smith", business_name: null },
  properties: {
    address_line1: "12 High Street",
    address_line2: null,
    city: "Leeds",
    county: null,
    postcode: "LS1 1AA",
  },
  profiles: { full_name: "Sam Jones" },
};

test("builds a timed Google Calendar event with business schedule details", () => {
  const event = buildGoogleCalendarEvent(job, {
    jobId: job.id,
    visitId: null,
    source: "job",
    scheduledDate: job.scheduled_date,
    scheduledEndDate: null,
    scheduledTime: job.scheduled_time,
    allDay: false,
    estimatedDuration: job.estimated_duration,
    notes: job.notes,
    technician: "Sam Jones",
  });
  assert.equal(event.summary, "[JOB-0042] Boiler service — Alex Smith");
  assert.equal(event.location, "12 High Street, Leeds, LS1 1AA");
  assert.deepEqual(event.start, {
    dateTime: "2026-12-31T09:30:00",
    timeZone: "Europe/London",
  });
  assert.deepEqual(event.end, {
    dateTime: "2026-12-31T11:00:00",
    timeZone: "Europe/London",
  });
  assert.match(String(event.description), /Use side entrance/);
  assert.match(String(event.description), /Technician: Sam Jones/);
});

test("uses an exclusive end date for all-day multi-day events", () => {
  const event = buildGoogleCalendarEvent(job, {
    jobId: job.id,
    visitId: null,
    source: "job",
    scheduledDate: "2026-12-30",
    scheduledEndDate: "2026-12-31",
    scheduledTime: null,
    allDay: true,
    estimatedDuration: null,
    notes: null,
    technician: null,
  });
  assert.deepEqual(event.start, { date: "2026-12-30" });
  assert.deepEqual(event.end, { date: "2027-01-01" });
});

async function serveConnectRoute(t: test.TestContext): Promise<string> {
  const route = router.stack.find((layer) => layer.route?.path === "/admin/google-calendar/connect")?.route;
  assert.ok(route);
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    Object.assign(req, { tenantId: "tenant-1", userId: "user-1", userRole: "admin" });
    next();
  });
  app.post("/admin/google-calendar/connect", route.stack.at(-1)!.handle);
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server.once("listening", resolve));
  t.after(() => new Promise<void>((resolve, reject) => server.close((err) => err ? reject(err) : resolve())));
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  return `http://127.0.0.1:${address.port}`;
}

test("OAuth start is tenant-bound, uses PKCE, and requests event access", async (t) => {
  const originalFetch = globalThis.fetch;
  let stateRow: Record<string, unknown> | undefined;
  t.mock.method(globalThis, "fetch", async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (url.hostname === "127.0.0.1") return originalFetch(input, init);
    assert.equal(url.hostname, "calendar-route-test.invalid");
    if (url.pathname.endsWith("/company_settings")) {
      return Response.json([{
        google_calendar_enabled: true,
        google_calendar_auto_sync: true,
        google_client_id: "client-id",
        google_client_secret: encryptToken("client-secret"),
      }]);
    }
    assert.ok(url.pathname.endsWith("/google_calendar_oauth_states"));
    if (init?.method === "POST") stateRow = JSON.parse(String(init.body)) as Record<string, unknown>;
    return new Response(null, { status: 204 });
  });

  const base = await serveConnectRoute(t);
  const response = await fetch(`${base}/admin/google-calendar/connect`, { method: "POST" });
  assert.equal(response.status, 200);
  const result = await response.json() as { url: string; origin: string };
  const url = new URL(result.url);
  assert.equal(result.origin, "https://app.example");
  assert.equal(url.origin, "https://accounts.google.com");
  assert.equal(url.searchParams.get("scope"), googleCalendarScope());
  assert.equal(url.searchParams.get("redirect_uri"), "https://app.example/api/google/callback");
  assert.equal(url.searchParams.get("code_challenge_method"), "S256");
  assert.equal(stateRow?.tenant_id, "tenant-1");
  assert.equal(stateRow?.user_id, "user-1");
  assert.equal(stateRow?.state_hash, crypto.createHash("sha256").update(url.searchParams.get("state")!).digest("hex"));
  assert.equal(
    url.searchParams.get("code_challenge"),
    crypto.createHash("sha256").update(decryptToken(String(stateRow?.verifier))).digest("base64url"),
  );
});

test("OAuth callback completes and saves the tenant connection without popup handoff", async (t) => {
  const originalFetch = globalThis.fetch;
  let completed = false;
  t.mock.method(globalThis, "fetch", async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (url.hostname === "127.0.0.1") return originalFetch(input, init);
    if (url.hostname === "oauth2.googleapis.com") {
      return Response.json({
        access_token: "calendar-access",
        refresh_token: "calendar-refresh",
        scope: googleCalendarScope(),
      });
    }
    if (url.hostname === "www.googleapis.com") return Response.json({ email: "admin@example.com" });
    assert.equal(url.hostname, "calendar-route-test.invalid");
    if (url.pathname.endsWith("/google_calendar_oauth_states")) {
      return Response.json([{
        tenant_id: "tenant-1",
        user_id: "user-1",
        verifier: encryptToken("callback-verifier"),
      }]);
    }
    if (url.pathname.endsWith("/company_settings")) {
      return Response.json([{ google_calendar_enabled: true, google_calendar_auto_sync: true }]);
    }
    if (url.pathname.endsWith("/rpc/complete_google_calendar_connection")) {
      const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
      assert.equal(body.p_tenant_id, "tenant-1");
      assert.equal(body.p_user_id, "user-1");
      assert.equal(decryptToken(String(body.p_refresh_token)), "calendar-refresh");
      completed = true;
      return Response.json(true);
    }
    if (url.pathname.endsWith("/jobs")) return Response.json([]);
    throw new Error(`Unexpected request: ${url.toString()}`);
  });
  const route = router.stack.find((layer) => layer.route?.path === "/google/callback")?.route;
  assert.ok(route);
  const app = express();
  app.get("/google/callback", route.stack.at(-1)!.handle);
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server.once("listening", resolve));
  t.after(() => new Promise<void>((resolve, reject) => server.close((err) => err ? reject(err) : resolve())));
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const response = await fetch(`http://127.0.0.1:${address.port}/google/callback?code=callback-code&state=callback-state`);
  const html = await response.text();
  assert.equal(response.status, 200);
  assert.equal(completed, true);
  assert.match(html, /"completed":true/);
  assert.match(html, /connected successfully/);
});

test("Google Calendar preview expands recurring instances and paginates", async (t) => {
  let listed = 0;
  t.mock.method(globalThis, "fetch", async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (url.hostname === "oauth2.googleapis.com") return Response.json({ access_token: "calendar-access" });
    if (url.hostname === "www.googleapis.com") {
      listed++;
      const firstPage = !url.searchParams.get("pageToken");
      assert.equal(url.searchParams.get("singleEvents"), "true");
      return Response.json(firstPage ? {
        items: [{
          id: "instance-1",
          recurringEventId: "series-1",
          summary: "Boiler service",
          location: "12 High Street",
          start: { dateTime: "2026-12-31T09:00:00Z" },
          end: { dateTime: "2026-12-31T10:00:00Z" },
        }],
        nextPageToken: "next",
      } : {
        items: [{
          id: "all-day-1",
          summary: "Installation",
          start: { date: "2027-01-01" },
          end: { date: "2027-01-03" },
        }],
      });
    }
    assert.equal(url.hostname, "calendar-route-test.invalid");
    if (url.pathname.endsWith("/google_calendar_connections")) {
      return Response.json([{
        tenant_id: "tenant-1",
        refresh_token: encryptToken("refresh-token"),
        calendar_id: "primary",
        connected_email: "admin@example.com",
        connected_at: "2026-12-01T00:00:00Z",
        updated_at: "2026-12-01T00:00:00Z",
        last_sync_at: null,
        last_error: null,
      }]);
    }
    if (url.pathname.endsWith("/company_settings")) {
      return Response.json([{ google_calendar_enabled: true, google_calendar_auto_sync: true }]);
    }
    throw new Error(`Unexpected request: ${url.toString()}`);
  });

  const events = await previewGoogleCalendarImport("tenant-1", "2026-12-01", "2027-01-31");
  assert.equal(listed, 2);
  assert.equal(events.length, 2);
  assert.equal(events[0].recurring_event_id, "series-1");
  assert.equal(events[1].all_day, true);
});

test("automatic sync remains disabled until the tenant opts in", async (t) => {
  let googleRequests = 0;
  t.mock.method(globalThis, "fetch", async (input: Parameters<typeof fetch>[0]) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (url.pathname.endsWith("/company_settings")) {
      return Response.json([{ google_calendar_enabled: true, google_calendar_auto_sync: false }]);
    }
    googleRequests++;
    throw new Error(`Unexpected request: ${url.toString()}`);
  });
  await syncGoogleCalendarJob("tenant-1", job.id);
  assert.equal(googleRequests, 0);
});

test("synchronizes an enabled job and stores the Google event mapping", async (t) => {
  let eventPayload: Record<string, unknown> | undefined;
  let savedMapping: Record<string, unknown> | undefined;
  let statusUpdate: Record<string, unknown> | undefined;
  t.mock.method(globalThis, "fetch", async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (url.hostname === "oauth2.googleapis.com") {
      return Response.json({ access_token: "calendar-access-token" });
    }
    if (url.hostname === "www.googleapis.com") {
      eventPayload = JSON.parse(String(init?.body)) as Record<string, unknown>;
      assert.equal(init?.method, "POST");
      assert.equal(url.pathname, "/calendar/v3/calendars/primary/events");
      assert.equal(new Headers(init?.headers).get("Authorization"), "Bearer calendar-access-token");
      return Response.json({ id: "google-event-1" });
    }
    assert.equal(url.hostname, "calendar-route-test.invalid");
    if (url.pathname.endsWith("/company_settings")) {
      return Response.json([{
        google_calendar_enabled: true,
        google_calendar_auto_sync: true,
        google_client_id: "client-id",
        google_client_secret: encryptToken("client-secret"),
      }]);
    }
    if (url.pathname.endsWith("/google_calendar_connections")) {
      if (init?.method === "PATCH") {
        statusUpdate = JSON.parse(String(init.body)) as Record<string, unknown>;
        return Response.json([]);
      }
      return Response.json([{
        tenant_id: "tenant-1",
        refresh_token: encryptToken("refresh-token"),
        calendar_id: "primary",
        connected_email: "admin@example.com",
        connected_at: "2026-12-01T00:00:00Z",
        updated_at: "2026-12-01T00:00:00Z",
        last_sync_at: null,
        last_error: null,
      }]);
    }
    if (url.pathname.endsWith("/jobs")) return Response.json([{
      ...job,
      customers: [job.customers],
      properties: [job.properties],
      profiles: [job.profiles],
    }]);
    if (url.pathname.endsWith("/job_visits")) return Response.json([]);
    if (url.pathname.endsWith("/google_calendar_events")) {
      if (init?.method === "POST") savedMapping = JSON.parse(String(init.body)) as Record<string, unknown>;
      return Response.json([]);
    }
    throw new Error(`Unexpected request: ${url.toString()}`);
  });

  await syncGoogleCalendarJob("tenant-1", job.id);
  assert.equal(savedMapping?.tenant_id, "tenant-1");
  assert.equal(savedMapping?.job_id, job.id);
  assert.equal(savedMapping?.google_event_id, "google-event-1");
  assert.equal(eventPayload?.summary, "[JOB-0042] Boiler service — Alex Smith");
  assert.equal(statusUpdate?.last_error, null);
  assert.ok(statusUpdate?.last_sync_at);
});
