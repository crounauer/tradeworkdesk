import { supabaseAdmin } from "./supabase";
import { sendSimpleNotification } from "./email";
import {
  generatePlatformAnalyticsFacebookDraft,
  generatePlatformSocialImage,
  type PlatformFacebookDraftSlot,
  type PlatformMarketingInsights,
} from "./social-ai";

const DAY_MS = 24 * 60 * 60 * 1000;
const APP_URL = (process.env.APP_URL || "https://www.tradeworkdesk.co.uk").replace(/\/+$/, "");

type PlatformDraft = Record<string, unknown> & {
  id: string;
  content: string;
  image_url: string | null;
  approval_notified_at: string | null;
  ai_rationale: string | null;
  scheduled_for: string | null;
};

export function getLondonScheduledTime(
  dateKey: string,
  slot: PlatformFacebookDraftSlot,
  notBefore?: Date,
): string {
  const [year, month, day] = dateKey.split("-").map(Number);
  const hour = slot === "morning" ? 9 : 17;
  const targetWallTime = Date.UTC(year, month - 1, day, hour, 0, 0);
  let utc = targetWallTime;

  for (let i = 0; i < 2; i += 1) {
    const parts = new Intl.DateTimeFormat("en-GB", {
      timeZone: "Europe/London",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hourCycle: "h23",
    }).formatToParts(new Date(utc));
    const values = new Map(parts.map((part) => [part.type, part.value]));
    const represented = Date.UTC(
      Number(values.get("year")),
      Number(values.get("month")) - 1,
      Number(values.get("day")),
      Number(values.get("hour")),
      Number(values.get("minute")),
      Number(values.get("second")),
    );
    utc += targetWallTime - represented;
  }

  if (notBefore && utc <= notBefore.getTime()) {
    const nextDay = new Date(Date.UTC(year, month - 1, day + 1));
    return getLondonScheduledTime(nextDay.toISOString().slice(0, 10), slot, notBefore);
  }

  return new Date(utc).toISOString();
}

export function getLondonDateKey(now = new Date()): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/London",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now);
  const values = new Map(parts.map((part) => [part.type, part.value]));
  return `${values.get("year")}-${values.get("month")}-${values.get("day")}`;
}

export function isLondonDraftHour(now = new Date()): boolean {
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: "Europe/London",
    hour: "2-digit",
    hourCycle: "h23",
  }).format(now) === "08";
}

function classifyChannel(referrer: string | null): string {
  if (!referrer) return "direct";
  let host = "";
  try {
    host = new URL(referrer).hostname.toLowerCase();
  } catch {
    return "referral";
  }
  if (host.includes("google.")) return "google";
  if (host.includes("facebook.") || host === "l.facebook.com") return "facebook";
  if (host.includes("linkedin.")) return "linkedin";
  if (host.includes("instagram.")) return "instagram";
  if (host.includes("t.co") || host.includes("twitter.") || host === "x.com") return "x";
  return "referral";
}

export async function loadMarketingInsights(): Promise<PlatformMarketingInsights> {
  const since = new Date(Date.now() - 30 * DAY_MS).toISOString();
  const { data, error } = await supabaseAdmin
    .from("marketing_site_traffic_events")
    .select("path, referrer, visitor_id, created_at")
    .eq("event_type", "page_view")
    .gte("created_at", since)
    .order("created_at", { ascending: false })
    .limit(100000);

  if (error) throw new Error(`Failed to load marketing analytics: ${error.message}`);

  const events = (data || []) as Array<{
    path: string | null;
    referrer: string | null;
    visitor_id: string | null;
    created_at: string;
  }>;
  const visitors = new Set<string>();
  const channels = new Map<string, number>();
  const pages = new Map<string, number>();
  const now = Date.now();
  let trafficLast24h = 0;
  let trafficPrevious24h = 0;
  let trafficLast7d = 0;
  let trafficPrev7d = 0;

  for (const event of events) {
    if (event.visitor_id) visitors.add(event.visitor_id);
    const channel = classifyChannel(event.referrer);
    channels.set(channel, (channels.get(channel) || 0) + 1);
    const path = String(event.path || "/").trim() || "/";
    pages.set(path, (pages.get(path) || 0) + 1);

    const age = now - new Date(event.created_at).getTime();
    if (age >= 0 && age < DAY_MS) trafficLast24h += 1;
    else if (age >= DAY_MS && age < 2 * DAY_MS) trafficPrevious24h += 1;
    if (age >= 0 && age < 7 * DAY_MS) trafficLast7d += 1;
    else if (age >= 7 * DAY_MS && age < 14 * DAY_MS) trafficPrev7d += 1;
  }

  return {
    pageViews30d: events.length,
    uniqueVisitors30d: visitors.size,
    trafficLast24h,
    trafficPrevious24h,
    trafficLast7d,
    trafficPrev7d,
    growth7dPercent: trafficPrev7d > 0
      ? Math.round(((trafficLast7d - trafficPrev7d) / trafficPrev7d) * 100)
      : trafficLast7d > 0 ? 100 : 0,
    topChannels: Array.from(channels, ([channel, count]) => ({ channel, count }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 6),
    topPages: Array.from(pages, ([path, views]) => ({ path, views }))
      .sort((a, b) => b.views - a.views)
      .slice(0, 10),
  };
}

async function notifySuperAdmins(draft: PlatformDraft): Promise<void> {
  const { data: admins, error } = await supabaseAdmin
    .from("profiles")
    .select("email")
    .eq("role", "super_admin")
    .eq("is_active", true);
  if (error) throw new Error(`Failed to load superadmin recipients: ${error.message}`);

  const recipients = Array.from(new Set(
    (admins || [])
      .map((admin) => String(admin.email || "").trim().toLowerCase())
      .filter(Boolean),
  ));
  if (recipients.length === 0) throw new Error("No active superadmin email recipients found");

  const reviewUrl = `${APP_URL}/admin/social?tab=posts`;
  const imageLine = draft.image_url ? `\nImage: ${draft.image_url}` : "";
  const rationaleLine = draft.ai_rationale ? `\n\nWhy AI drafted this:\n${draft.ai_rationale}` : "";
  const scheduleLine = draft.scheduled_for
    ? `\n\nProposed publish time: ${new Intl.DateTimeFormat("en-GB", {
      timeZone: "Europe/London",
      dateStyle: "medium",
      timeStyle: "short",
    }).format(new Date(draft.scheduled_for))} Europe/London`
    : "";
  const body = `A Facebook draft is ready for review.\n\n${draft.content}${imageLine}${rationaleLine}${scheduleLine}\n\nReview, edit and approve it in TradeWorkDesk:\n${reviewUrl}\n\nThis link opens all platform posts so the post remains visible after you schedule or publish it. Nothing has been posted automatically.`;

  await Promise.all(recipients.map((email) =>
    sendSimpleNotification(
      email,
      "Facebook draft ready for approval",
      body,
      {
        emailType: "platform_social_draft_approval",
        idempotencyKey: `platform-social-draft:${draft.id}:${email}`,
      },
    ),
  ));

  const { error: updateError } = await supabaseAdmin
    .from("platform_social_posts")
    .update({ approval_notified_at: new Date().toISOString() })
    .eq("id", draft.id);
  if (updateError) throw new Error(`Failed to record approval notification: ${updateError.message}`);
}

async function clearReusedDraftImage(draft: PlatformDraft): Promise<PlatformDraft> {
  if (!draft.image_url || draft.entity_type !== "article" || !String(draft.entity_id || "").startsWith("ai-analytics:")) {
    return draft;
  }

  const { data, error } = await supabaseAdmin
    .from("platform_social_posts")
    .select("id")
    .eq("image_url", draft.image_url)
    .eq("status", "posted")
    .neq("id", draft.id)
    .limit(1);
  if (error) throw new Error(`Failed to validate AI draft image: ${error.message}`);
  if (!data?.length) return draft;

  const { error: updateError } = await supabaseAdmin
    .from("platform_social_posts")
    .update({ image_url: null })
    .eq("id", draft.id)
    .eq("status", "draft");
  if (updateError) throw new Error(`Failed to remove reused AI draft image: ${updateError.message}`);

  return { ...draft, image_url: null };
}

export async function generatePlatformFacebookDraft(
  userId?: string,
  dateKey = getLondonDateKey(),
  slot: PlatformFacebookDraftSlot = "morning",
): Promise<{ draft: PlatformDraft; created: boolean; notificationSent: boolean }> {
  const entityId = `ai-analytics:${dateKey}:${slot}`;
  const { data: existing, error: existingError } = await supabaseAdmin
    .from("platform_social_posts")
    .select("*")
    .eq("entity_id", entityId)
    .maybeSingle();
  if (existingError) throw new Error(`Failed to check for existing AI draft: ${existingError.message}`);

  let draft = existing as PlatformDraft | null;
  let created = false;
  if (!draft) {
    const { data: accounts, error: accountError } = await supabaseAdmin
      .from("platform_social_accounts")
      .select("id")
      .eq("platform", "facebook")
      .eq("is_active", true);
    if (accountError) throw new Error(`Failed to load Facebook connection: ${accountError.message}`);
    if (!accounts || accounts.length !== 1) {
      throw new Error(accounts?.length
        ? "Multiple active platform Facebook accounts found. Keep exactly one active."
        : "No active platform Facebook account is connected.");
    }

    const insights = await loadMarketingInsights();
    const aiDraft = await generatePlatformAnalyticsFacebookDraft(insights, [], slot);
    let imageUrl: string | null = null;
    if (aiDraft.imageAction === "generate") {
      imageUrl = await generatePlatformSocialImage(aiDraft.imagePrompt);
    }

    const { data: inserted, error: insertError } = await supabaseAdmin
      .from("platform_social_posts")
      .insert({
        created_by_user_id: userId || null,
        account_id: String(accounts[0].id),
        platform: "facebook",
        content: aiDraft.content,
        image_url: imageUrl,
        link_url: aiDraft.linkUrl,
        final_link_url: aiDraft.linkUrl,
        post_type: "business",
        status: "draft",
        scheduled_for: getLondonScheduledTime(dateKey, slot, new Date()),
        entity_type: "article",
        entity_id: entityId,
        ai_source: "marketing_site_analytics",
        ai_rationale: aiDraft.rationale,
        ai_generated_at: new Date().toISOString(),
      })
      .select("*")
      .single();

    if (insertError) {
      const { data: racedDraft } = await supabaseAdmin
        .from("platform_social_posts")
        .select("*")
        .eq("entity_id", entityId)
        .maybeSingle();
      if (!racedDraft) throw new Error(`Failed to create AI draft: ${insertError.message}`);
      draft = racedDraft as PlatformDraft;
    } else {
      draft = inserted as PlatformDraft;
      created = true;
    }
  }

  if (!draft) throw new Error("Failed to resolve AI draft");
  draft = await clearReusedDraftImage(draft);
  if (draft.status === "draft" && !draft.image_url) {
    const imageUrl = await generatePlatformSocialImage(`Illustrate this Facebook post: ${draft.content}`);
    const { data: updated, error: imageError } = await supabaseAdmin
      .from("platform_social_posts")
      .update({ image_url: imageUrl })
      .eq("id", draft.id)
      .eq("status", "draft")
      .is("image_url", null)
      .select("*")
      .maybeSingle();
    if (imageError) throw new Error(`Failed to save AI draft image: ${imageError.message}`);
    if (!updated) throw new Error("AI draft changed while generating its image. Please retry.");
    draft = updated as PlatformDraft;
  }
  const notificationSent = Boolean(draft.approval_notified_at);
  if (!notificationSent) await notifySuperAdmins(draft);

  return { draft, created, notificationSent: true };
}

export async function generatePlatformFacebookDrafts(
  userId?: string,
  dateKey = getLondonDateKey(),
): Promise<{
  drafts: PlatformDraft[];
  draft: PlatformDraft;
  created: boolean;
  notificationSent: boolean;
}> {
  const morning = await generatePlatformFacebookDraft(userId, dateKey, "morning");
  const evening = await generatePlatformFacebookDraft(userId, dateKey, "evening");
  return {
    drafts: [morning.draft, evening.draft],
    draft: morning.draft,
    created: morning.created || evening.created,
    notificationSent: morning.notificationSent && evening.notificationSent,
  };
}
