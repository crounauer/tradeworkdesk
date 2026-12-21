import test, { after, mock } from "node:test";
import assert from "node:assert/strict";

process.env.SUPABASE_URL = "https://website-analytics-test.invalid";
process.env.SUPABASE_SERVICE_ROLE_KEY = "test-key";
process.env.RESEND_API_KEY = "test-key";
process.env.AI_INTEGRATIONS_OPENAI_BASE_URL = "https://website-analytics-ai-test.invalid/v1";
process.env.AI_INTEGRATIONS_OPENAI_API_KEY = "test-key";
process.env.EMAIL_SEND_TIMEOUT_MS = "1000";

const { findTrafficAlerts, getLondonSchedule, runPlatformWebsiteAnalyticsCron } = await import("./platform-website-analytics-cron");
let handleFetch: typeof fetch;
const fetchMock = mock.method(globalThis, "fetch", (...args: Parameters<typeof fetch>) => handleFetch(...args));
after(() => fetchMock.mock.restore());
const baseInsights = {
  pageViews30d: 100,
  uniqueVisitors30d: 50,
  trafficLast24h: 10,
  trafficPrevious24h: 10,
  trafficLast7d: 70,
  trafficPrev7d: 70,
  growth7dPercent: 0,
  topChannels: [],
  topPages: [],
};

test("detects material traffic losses without alerting on normal variation", () => {
  assert.deepEqual(findTrafficAlerts(baseInsights), []);
  const alerts = findTrafficAlerts({
    ...baseInsights,
    trafficLast24h: 4,
    trafficPrevious24h: 20,
    trafficLast7d: 20,
    trafficPrev7d: 80,
  });
  assert.equal(alerts.length, 2);
  assert.match(alerts.join(" "), /down sharply/);
});

test("builds the report schedule in Europe/London", () => {
  assert.deepEqual(getLondonSchedule(new Date("2026-06-01T08:00:00Z")), {
    dateKey: "2026-06-01",
    weekday: "Mon",
    day: "01",
    hour: "09",
  });
});

function reportServices(recipients: string[]) {
  const deliveries = new Map<string, { key: string; value: string }>();
  const sends: Array<{ key: string | null; recipient: string; body: Record<string, unknown> }> = [];
  let aiRequests = 0;
  let rejectRecipient: string | undefined;
  let failSentUpdate = false;
  handleFetch = async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (url.hostname === "website-analytics-ai-test.invalid") {
      aiRequests++;
      return Response.json({ choices: [{ message: { content: JSON.stringify({
        summary: `Report generation ${aiRequests}`,
        alerts: [],
        recommendedChanges: [],
        approvalQuestions: [],
      }) } }] });
    }
    if (url.hostname === "api.resend.com") {
      const body = JSON.parse(String(init?.body));
      if (body.subject === "[TradeWorkDesk] Tenant email delivery failure") return Response.json({ id: "alert-1" });
      const recipient = Array.isArray(body.to) ? body.to[0] : body.to;
      sends.push({ key: new Headers(init?.headers).get("idempotency-key"), recipient, body });
      if (recipient === rejectRecipient) {
        rejectRecipient = undefined;
        return Response.json({ name: "validation_error", message: "Test email send failed" }, { status: 422 });
      }
      return Response.json({ id: `message-${recipient}` });
    }
    assert.equal(url.hostname, "website-analytics-test.invalid");
    const table = url.pathname.split("/").pop();
    if (table === "marketing_site_traffic_events") return Response.json([]);
    if (table === "profiles") return Response.json(recipients.map(email => ({ email })));
    assert.equal(table, "platform_settings");
    if (init?.method === "POST") {
      assert.match(new Headers(init.headers).get("prefer") || "", /resolution=ignore-duplicates/);
      const rows = JSON.parse(String(init.body)) as Array<{ key: string; value: string }>;
      for (const row of rows) {
        if (!deliveries.has(row.key)) deliveries.set(row.key, row);
      }
      return new Response(null, { status: 201 });
    }
    if (init?.method === "PATCH") {
      if (failSentUpdate) {
        failSentUpdate = false;
        return Response.json({ message: "Delivery marker write failed" }, { status: 500 });
      }
      const key = (url.searchParams.get("key") || "").replace(/^eq\./, "");
      assert.ok(deliveries.has(key));
      const body = JSON.parse(String(init.body));
      deliveries.set(key, { key, value: body.value });
      return new Response(null, { status: 204 });
    }
    return Response.json([...deliveries.values()]);
  };
  return {
    sends,
    deliveries,
    get aiRequests() { return aiRequests; },
    rejectNextSendTo(email: string) { rejectRecipient = email; },
    failNextDeliveryMarker() { failSentUpdate = true; },
  };
}

test("partial report retries retain the original content and skip successful recipients", async () => {
  const services = reportServices(["admin-one@example.com", "admin-two@example.com"]);
  services.rejectNextSendTo("admin-two@example.com");
  const now = new Date("2026-12-21T10:00:00Z");
  await assert.rejects(runPlatformWebsiteAnalyticsCron(now));
  await runPlatformWebsiteAnalyticsCron(now);
  assert.equal(services.aiRequests, 1, "do not regenerate AI content for the same report");
  assert.deepEqual(services.sends.map(send => send.recipient), [
    "admin-one@example.com", "admin-two@example.com", "admin-two@example.com",
  ]);
  assert.equal(services.sends[1].key, services.sends[2].key);
  assert.deepEqual(services.sends[1].body, services.sends[2].body);
  assert.match(String(services.sends[0].body.html), /\/platform\/analytics\?tab=marketing-site/);
  assert.doesNotMatch(String(services.sends[0].body.html), /\/admin\/platform/);
  assert.ok([...services.deliveries.values()].every(row => JSON.parse(row.value).sent));
});

test("reports remain sent after a process restart and overlapping cron runs do not duplicate sends", async () => {
  const services = reportServices(["admin@example.com"]);
  const now = new Date("2026-12-28T10:00:00Z");
  await Promise.all([runPlatformWebsiteAnalyticsCron(now), runPlatformWebsiteAnalyticsCron(now)]);
  const moduleUrl = new URL("./platform-website-analytics-cron.ts?restart=sent-report", import.meta.url);
  const restarted: typeof import("./platform-website-analytics-cron") = await import(moduleUrl.href);
  await restarted.runPlatformWebsiteAnalyticsCron(now);
  assert.equal(services.aiRequests, 1);
  assert.equal(services.sends.length, 1);
});

test("a lost delivery marker retries the persisted payload with the exact same provider key", async () => {
  const services = reportServices(["admin@example.com"]);
  services.failNextDeliveryMarker();
  const now = new Date("2027-01-04T10:00:00Z");
  await assert.rejects(runPlatformWebsiteAnalyticsCron(now), /Delivery marker write failed/);
  const moduleUrl = new URL("./platform-website-analytics-cron.ts?restart=pending-report", import.meta.url);
  const restarted: typeof import("./platform-website-analytics-cron") = await import(moduleUrl.href);
  await restarted.runPlatformWebsiteAnalyticsCron(now);
  assert.equal(services.aiRequests, 1);
  assert.equal(services.sends.length, 2);
  assert.deepEqual(services.sends[0], services.sends[1]);
});
