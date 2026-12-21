import { sendSimpleNotification } from "./email";
import { loadMarketingInsights } from "./platform-social-ai-drafts";
import {
  generatePlatformWebsiteAnalyticsReport,
  type PlatformMarketingInsights,
  type PlatformWebsiteAnalyticsReport,
} from "./social-ai";
import { supabaseAdmin } from "./supabase";
import { z } from "zod";

const CHECK_INTERVAL_MS = 15 * 60 * 1000;
const APP_URL = (process.env.APP_URL || "https://tradeworkdesk.co.uk").replace(/\/+$/, "");
const sentKeys = new Set<string>();
const runningKeys = new Set<string>();
const deliverySchema = z.object({
  subject: z.string(),
  body: z.string(),
  sent: z.boolean(),
});

export function getLondonSchedule(now = new Date()): { dateKey: string; weekday: string; day: string; hour: string } {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Europe/London",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    weekday: "short",
    hour: "2-digit",
    hourCycle: "h23",
  }).formatToParts(now);
  const values = new Map(parts.map((part) => [part.type, part.value]));
  return {
    dateKey: `${values.get("year")}-${values.get("month")}-${values.get("day")}`,
    weekday: values.get("weekday") || "",
    day: values.get("day") || "",
    hour: values.get("hour") || "",
  };
}

export function findTrafficAlerts(insights: PlatformMarketingInsights): string[] {
  const alerts: string[] = [];
  if (insights.pageViews30d === 0) {
    alerts.push("No page views were recorded in the last 30 days. Check analytics tracking and website availability.");
  }
  if (insights.trafficLast7d >= 20 && insights.trafficLast7d < Math.round(insights.trafficPrev7d * 0.6)) {
    alerts.push(`Traffic is down sharply: ${insights.trafficLast7d} views in 7 days versus ${insights.trafficPrev7d} in the previous 7 days.`);
  }
  if (insights.trafficPrevious24h >= 20 && insights.trafficLast24h < Math.round(insights.trafficPrevious24h * 0.5)) {
    alerts.push(`Yesterday's traffic fell sharply: ${insights.trafficPrevious24h} to ${insights.trafficLast24h} recorded views.`);
  }
  return alerts;
}

function formatReport(
  cadence: "weekly" | "monthly",
  insights: PlatformMarketingInsights,
  report: PlatformWebsiteAnalyticsReport,
): string {
  const metrics = [
    `30-day page views: ${insights.pageViews30d}`,
    `30-day unique visitors: ${insights.uniqueVisitors30d}`,
    `Last 7 days: ${insights.trafficLast7d}`,
    `Previous 7 days: ${insights.trafficPrev7d}`,
    `7-day change: ${insights.growth7dPercent}%`,
  ];
  const alerts = [...new Set([...report.alerts, ...findTrafficAlerts(insights)])];
  const recommendations = report.recommendedChanges.map((change, index) =>
    `${index + 1}. [${change.priority.toUpperCase()}] ${change.title}\nAction: ${change.action}\nWhy: ${change.reason}`,
  );
  const questions = report.approvalQuestions.map((question) => `- ${question}`);

  return `${cadence === "weekly" ? "Weekly" : "Monthly"} website analytics report

${report.summary}

Metrics
${metrics.join("\n")}

Top pages
${insights.topPages.map((page) => `- ${page.path}: ${page.views}`).join("\n") || "- No recorded page views"}

Top channels
${insights.topChannels.map((channel) => `- ${channel.channel}: ${channel.count}`).join("\n") || "- No recorded referrals"}

Alerts
${alerts.map((alert) => `- ${alert}`).join("\n") || "- No material anomalies detected"}

Recommended changes
${recommendations.join("\n\n") || "No changes recommended from the current data."}

Approval questions
${questions.join("\n") || "- No approval needed yet."}

No website changes have been made automatically. Review approved recommendations here:
${APP_URL}/platform/analytics?tab=marketing-site

Next reviews: daily anomaly monitoring, Monday weekly analysis, and a monthly trend review.`;
}

async function loadSuperAdminRecipients(): Promise<string[]> {
  const { data, error } = await supabaseAdmin
    .from("profiles")
    .select("email")
    .eq("role", "super_admin")
    .eq("is_active", true);
  if (error) throw new Error(`Failed to load website report recipients: ${error.message}`);

  return Array.from(new Set(
    (data || []).map((profile) => String(profile.email || "").trim().toLowerCase()).filter(Boolean),
  ));
}

async function sendToSuperAdmins(
  dateKey: string,
  cadence: "daily" | "weekly" | "monthly",
  buildMessage: () => Promise<{ subject: string; body: string }>,
): Promise<void> {
  const recipients = await loadSuperAdminRecipients();
  if (recipients.length === 0) throw new Error("No active superadmin email recipients found for website reports");

  // Legacy keys may already refer to a different, non-persisted AI report.
  const recipientKeys = recipients.map((email) => ({
    email,
    key: `platform-website-${cadence}:v2:${dateKey}:${email}`,
  }));
  const keys = recipientKeys.map(({ key }) => key);
  const loadDeliveries = async () => {
    const { data, error } = await supabaseAdmin.from("platform_settings").select("key, value").in("key", keys);
    if (error) throw new Error(`Failed to load website report deliveries: ${error.message}`);
    return new Map<string, z.infer<typeof deliverySchema>>((data || []).map((row) => [
      row.key,
      deliverySchema.parse(JSON.parse(row.value)),
    ]));
  };
  let deliveries = await loadDeliveries();
  const missing = recipientKeys.filter(({ key }) => !deliveries.has(key));
  if (missing.length > 0) {
    const message = await buildMessage();
    const { error } = await supabaseAdmin.from("platform_settings").upsert(missing.map(({ key }) => ({
      key,
      value: JSON.stringify({ ...message, sent: false }),
      updated_at: new Date().toISOString(),
    })), { onConflict: "key", ignoreDuplicates: true });
    if (error) throw new Error(`Failed to save website report deliveries: ${error.message}`);
    // Another machine may have saved the report first. Always send the persisted payload.
    deliveries = await loadDeliveries();
  }

  for (const { email, key } of recipientKeys) {
    const delivery = deliveries.get(key);
    if (!delivery) throw new Error("Saved website report delivery could not be loaded");
    if (delivery.sent) continue;
    await sendSimpleNotification(email, delivery.subject, delivery.body, {
      emailType: "platform_website_analytics_report",
      idempotencyKey: key,
    });
    const { error } = await supabaseAdmin.from("platform_settings")
      .update({ value: JSON.stringify({ ...delivery, sent: true }), updated_at: new Date().toISOString() })
      .eq("key", key);
    if (error) throw new Error(`Failed to record website report delivery: ${error.message}`);
  }
}

export async function runPlatformWebsiteAnalyticsCron(now = new Date()): Promise<void> {
  const schedule = getLondonSchedule(now);
  if (Number(schedule.hour) < 9) return;

  const isWeekly = schedule.weekday === "Mon";
  const isMonthly = schedule.day === "01";
  const cadence = isMonthly ? "monthly" : isWeekly ? "weekly" : "daily";
  const key = `${cadence}:${schedule.dateKey}`;
  if (sentKeys.has(key) || runningKeys.has(key)) return;
  runningKeys.add(key);
  try {
    const insights = await loadMarketingInsights();
    const alerts = findTrafficAlerts(insights);

    if (cadence === "daily") {
      if (alerts.length === 0) {
        sentKeys.add(key);
        return;
      }
      await sendToSuperAdmins(
        schedule.dateKey,
        cadence,
        async () => ({
          subject: "TradeWorkDesk website analytics alert",
          body: `A website traffic anomaly needs review.

${alerts.map((alert) => `- ${alert}`).join("\n")}

Metrics
- 30-day page views: ${insights.pageViews30d}
- Last 24 hours: ${insights.trafficLast24h}
- Previous 24 hours: ${insights.trafficPrevious24h}
- Last 7 days: ${insights.trafficLast7d}
- Previous 7 days: ${insights.trafficPrev7d}

No website changes were made automatically.`,
        }),
      );
    } else {
      await sendToSuperAdmins(
        schedule.dateKey,
        cadence,
        async () => {
          const report = await generatePlatformWebsiteAnalyticsReport(insights, cadence);
          return {
            subject: `TradeWorkDesk ${cadence} website analytics report`,
            body: formatReport(cadence, insights, report),
          };
        },
      );
    }
    sentKeys.add(key);
  } finally {
    runningKeys.delete(key);
  }
}

export function startPlatformWebsiteAnalyticsCron(): void {
  console.log("[platform-website-analytics-cron] Starting (daily alerts, Monday and monthly reports)");
  const run = () => {
    void runPlatformWebsiteAnalyticsCron().catch((err) => {
      console.error("[platform-website-analytics-cron] Report failed:", err);
    });
  };
  run();
  setInterval(run, CHECK_INTERVAL_MS);
}
