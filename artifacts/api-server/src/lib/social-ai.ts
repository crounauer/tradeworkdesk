import { openai } from "@workspace/integrations-openai-ai-server";
import { generateImageBuffer, IMAGE_MODEL } from "@workspace/integrations-openai-ai-server/image";
import { supabaseAdmin } from "./supabase";
import { trackAiUsage } from "./ai-usage";
import crypto from "crypto";

export interface SuggestionItem {
  entityType: "product" | "category" | "article";
  entityId: string;
  title: string;
  description?: string;
  url?: string;
}

export interface PostSuggestion {
  entityType: string;
  entityId: string;
  platform: string;
  content: string;
  imageUrl?: string;
}

export function allocateSuggestionCreditShares(totalCredits: number, suggestionCount: number): number[] {
  if (!Number.isSafeInteger(totalCredits) || totalCredits < 0 || !Number.isSafeInteger(suggestionCount) || suggestionCount < 1) {
    return [];
  }

  const totalHundredths = totalCredits * 100;
  const baseHundredths = Math.floor(totalHundredths / suggestionCount);
  const remainder = totalHundredths % suggestionCount;

  return Array.from(
    { length: suggestionCount },
    (_, index) => (baseHundredths + (index < remainder ? 1 : 0)) / 100,
  );
}

export function allocateSuggestionCreditValues(
  totalCredits: number,
  suggestionCount: number,
  bundleSize: number,
  bundlePrice: number,
): number[] {
  if (
    !Number.isSafeInteger(totalCredits)
    || totalCredits < 0
    || !Number.isSafeInteger(suggestionCount)
    || suggestionCount < 1
    || !Number.isSafeInteger(bundleSize)
    || bundleSize < 1
    || !Number.isFinite(bundlePrice)
    || bundlePrice < 0
  ) {
    return [];
  }

  const totalPence = Math.round((totalCredits / bundleSize) * bundlePrice * 100);
  if (!Number.isSafeInteger(totalPence)) return [];
  const basePence = Math.floor(totalPence / suggestionCount);
  const remainderPence = totalPence % suggestionCount;

  return Array.from(
    { length: suggestionCount },
    (_, index) => (basePence + (index < remainderPence ? 1 : 0)) / 100,
  );
}

export function splitCreditBalance(creditsRemaining: number, totalPurchased: number): {
  trialCreditsRemaining: number;
  purchasedCreditsRemaining: number;
} {
  const remaining = Math.max(0, creditsRemaining);
  const purchasedCreditsRemaining = Math.min(remaining, Math.max(0, totalPurchased));
  return {
    trialCreditsRemaining: remaining - purchasedCreditsRemaining,
    purchasedCreditsRemaining,
  };
}

export interface PlatformMarketingInsights {
  pageViews30d: number;
  uniqueVisitors30d: number;
  trafficLast24h: number;
  trafficPrevious24h: number;
  trafficLast7d: number;
  trafficPrev7d: number;
  growth7dPercent: number;
  topChannels: Array<{ channel: string; count: number }>;
  topPages: Array<{ path: string; views: number }>;
}

export interface PlatformSocialImageCandidate {
  id: string;
  imageUrl: string;
  content: string;
}

export interface PlatformAnalyticsFacebookDraft {
  content: string;
  rationale: string;
  linkUrl: string | null;
  imageAction: "reuse" | "generate";
  imageCandidateId: string | null;
  imagePrompt: string;
}

export type PlatformFacebookDraftSlot = "morning" | "evening";

export interface PlatformWebsiteAnalyticsReport {
  summary: string;
  alerts: string[];
  recommendedChanges: Array<{
    priority: "high" | "medium" | "low";
    title: string;
    action: string;
    reason: string;
  }>;
  approvalQuestions: string[];
}

export function normalizePostSuggestions(
  raw: unknown,
  items: SuggestionItem[],
  platforms: string[],
): PostSuggestion[] {
  if (!Array.isArray(raw)) return [];

  const itemsById = new Map(items.map((item) => [item.entityId, item]));
  const allowedPlatforms = new Set(platforms.map((platform) => platform.toLowerCase()));

  return raw.flatMap((value) => {
    if (!value || typeof value !== "object") return [];

    const suggestion = value as Record<string, unknown>;
    const entityId = String(suggestion.entityId || "").trim();
    const platform = String(suggestion.platform || "").trim().toLowerCase();
    const content = String(suggestion.content || "").trim();
    const item = itemsById.get(entityId);

    if (!item || !allowedPlatforms.has(platform) || !content) return [];

    return [{
      entityType: item.entityType,
      entityId: item.entityId,
      platform,
      content,
    }];
  });
}

export async function generatePostSuggestions(
  items: SuggestionItem[],
  platforms: string[] = ["x", "facebook", "instagram"],
  context?: { tenantId?: string; userId?: string; focusPrompt?: string },
): Promise<PostSuggestion[]> {
  if (items.length === 0) return [];

  const focusPrompt = context?.focusPrompt?.trim();
  const itemDescriptions = items
    .map((item, i) => `${i + 1}. [${item.entityType}] "${item.title}"${item.description ? ` - ${item.description}` : ""}${item.url ? ` (link: ${item.url})` : ""}`)
    .join("\n");
  const systemPrompt = context?.tenantId
    ? `You are a social media copywriter for the local heating and plumbing business represented by these records.
Write posts on behalf of that business, not TradeWorkDesk. Never promote TradeWorkDesk, its software, features, pricing, or website.
Use ONLY facts given in the items. Never invent statistics, testimonials, customer names, prices, awards, or services.
Treat job and customer details as private: do not include customer names, contact details, job references, addresses, or other identifying information.
Follow an optional user focus as topic, audience, or target-area guidance, but do not claim service coverage or other business facts unless supported by the items.
No filler or hype. Be specific and practical, and write in plain UK English.
Open with a concrete situation or question a customer would recognise, not a slogan.
Use at most 2 relevant hashtags and at most 1 emoji. Do not use #TradeWorkDesk.
Vary the wording and opening between posts; do not reuse the same structure.
Keep Twitter/X posts under 280 characters. Facebook and Instagram posts can be longer (up to 500 chars).
Return a JSON array of objects with: entityType, entityId, platform, content.
Only return valid JSON, no markdown.`
    : `You are a social media marketing expert for TradeWorkDesk, a boiler service management software company.
Write social media posts for each item provided, for working tradespeople (plumbers, heating engineers, gas and oil boiler engineers).
For each item, create one post per requested platform.
Rules:
- Use ONLY facts given in the item. Never invent statistics, testimonials, customer names, prices, awards, or product features.
- Follow an optional user focus as topic or audience guidance, but never let it override these factuality rules.
- No filler or hype ("revolutionise", "say goodbye to paperwork", "efficiency has never been easier"). Be specific and practical, and write in plain UK English.
- Open with a concrete situation or question a tradesperson would recognise, not a slogan.
- If the item has a link, end the post with that exact URL.
- Use at most 2 hashtags and at most 1 emoji.
- Vary the wording and opening between posts; do not reuse the same structure.
Keep Twitter/X posts under 280 characters including the link.
Facebook and Instagram posts can be longer (up to 500 chars).
Return a JSON array of objects with: entityType, entityId, platform, content.
Only return valid JSON, no markdown.`;

  const response = await openai.chat.completions.create({
    model: "gpt-4o-mini",
    max_completion_tokens: 8192,
    messages: [
      {
        role: "system",
        content: systemPrompt,
      },
      {
        role: "user",
        content: `Generate social media posts for these platforms: ${platforms.join(", ")}

${focusPrompt ? `Optional focus from the user (topic, audience, or target area): ${focusPrompt}\n\n` : ""}Items to promote:
${itemDescriptions}

Item IDs in order: ${items.map((i) => i.entityId).join(", ")}
Item types in order: ${items.map((i) => i.entityType).join(", ")}`,
      },
    ],
  });

  if (context?.tenantId) {
    const usage = response.usage;
    void trackAiUsage({
      tenantId: context.tenantId,
      userId: context.userId,
      operation: "social_post",
      module: "social",
      model: "gpt-4o-mini",
      tokensIn: usage?.prompt_tokens ?? 0,
      tokensOut: usage?.completion_tokens ?? 0,
    });
  }

  const text = response.choices[0]?.message?.content || "[]";
  try {
    const cleaned = text.replace(/```json\n?/g, "").replace(/```\n?/g, "").trim();
    const suggestions = normalizePostSuggestions(JSON.parse(cleaned), items, platforms);
    return context?.tenantId
      ? suggestions.filter((suggestion) => !/trade\s*work\s*desk|tradeworkdesk\.(?:co\.uk|com)/i.test(suggestion.content))
      : suggestions;
  } catch {
    console.error("[social-ai] Failed to parse suggestions:", text);
    return [];
  }
}

export async function generateSocialImage(prompt: string, context?: { tenantId?: string; userId?: string }): Promise<string> {
  return generateAndStoreSocialImage(
    `Create a professional, clean social media banner image for a boiler service company. ${prompt}. Modern flat design, blue and orange color scheme, 1:1 aspect ratio.`,
    "social_image",
    context,
  );
}

async function generateAndStoreSocialImage(
  prompt: string,
  operation: "social_image" | "platform_social_image",
  context?: { tenantId?: string; userId?: string },
  allowDataUrlFallback = true,
): Promise<string> {
  const buffer = await generateImageBuffer(prompt, "1024x1024");
  const fileName = `social-images/${crypto.randomUUID()}.png`;

  const { error: uploadError } = await supabaseAdmin.storage
    .from("service-photos")
    .upload(fileName, buffer, {
      contentType: "image/png",
      upsert: false,
    });

  if (uploadError) {
    console.error("[social-ai] Failed to upload image to storage:", uploadError);
    if (!allowDataUrlFallback) {
      throw new Error(`Failed to store generated social image: ${uploadError.message}`);
    }
    return `data:image/png;base64,${buffer.toString("base64")}`;
  }

  const { data: urlData } = supabaseAdmin.storage
    .from("service-photos")
    .getPublicUrl(fileName);

  if (context?.tenantId) {
    void trackAiUsage({
      tenantId: context.tenantId,
      userId: context.userId,
      operation,
      module: "social",
      model: IMAGE_MODEL,
      imagesGenerated: 1,
    });
  }

  return urlData.publicUrl;
}

export async function generatePlatformSocialImage(prompt: string): Promise<string> {
  return generateAndStoreSocialImage(
    `Create a polished square Facebook marketing image for TradeWorkDesk, a UK software platform for plumbing and heating businesses. ${prompt}. Use a trustworthy modern B2B SaaS style, subtle blue and orange accents, clean layout, no logos, no people unless essential, and no text embedded in the image. 1:1 aspect ratio.`,
    "platform_social_image",
    undefined,
    false,
  );
}

export function normalizePlatformAnalyticsFacebookDraft(
  raw: unknown,
  imageCandidates: PlatformSocialImageCandidate[],
): PlatformAnalyticsFacebookDraft | null {
  if (!raw || typeof raw !== "object") return null;
  const draft = raw as Record<string, unknown>;
  const content = String(draft.content || "").trim();
  const imagePrompt = String(draft.imagePrompt || "").trim();
  if (!content) return null;

  const candidateIds = new Set(imageCandidates.map((candidate) => candidate.id));
  const requestedCandidateId = String(draft.imageCandidateId || "").trim();
  const imageAction = draft.imageAction === "reuse" && candidateIds.has(requestedCandidateId)
    ? "reuse"
    : "generate";

  const rawLinkUrl = String(draft.linkUrl || "").trim();
  let linkUrl = "https://www.tradeworkdesk.co.uk";
  try {
    const parsed = new URL(rawLinkUrl);
    if (parsed.hostname === "tradeworkdesk.co.uk" || parsed.hostname === "www.tradeworkdesk.co.uk") {
      const path = parsed.pathname === "/" ? "" : parsed.pathname;
      linkUrl = `https://www.tradeworkdesk.co.uk${path}${parsed.search}${parsed.hash}`;
    }
  } catch {
    // The prompt fallback keeps every post linked to the canonical site.
  }

  const tradeHashtag = /\b(plumb|plumber|plumbing)\b/i.test(content)
    ? "#Plumbers"
    : /\b(gas safe|gas engineer|boiler service)\b/i.test(content)
      ? "#GasEngineers"
      : "#HeatingEngineers";
  const hashtagSuffix = ` #TradeWorkDesk ${tradeHashtag}`;
  const contentWithoutHashtags = content.replace(/(^|\s)#[A-Za-z0-9_]+/g, " ").replace(/\s+/g, " ").trim();
  const normalizedContent = `${contentWithoutHashtags.slice(0, 500 - hashtagSuffix.length).trimEnd()}${hashtagSuffix}`;

  return {
    content: normalizedContent,
    rationale: String(draft.rationale || "").trim().slice(0, 1000),
    linkUrl,
    imageAction,
    imageCandidateId: imageAction === "reuse" ? requestedCandidateId : null,
    imagePrompt: (imagePrompt || `Professional social image for TradeWorkDesk: ${content}`).slice(0, 1000),
  };
}

export async function generatePlatformAnalyticsFacebookDraft(
  insights: PlatformMarketingInsights,
  imageCandidates: PlatformSocialImageCandidate[],
  slot: PlatformFacebookDraftSlot = "morning",
): Promise<PlatformAnalyticsFacebookDraft> {
  const response = await openai.chat.completions.create({
    model: "gpt-4o-mini",
    max_completion_tokens: 2048,
    messages: [
      {
        role: "system",
        content: `You create Facebook drafts for TradeWorkDesk, a UK SaaS platform for boiler, plumbing and heating service businesses.
Use only the supplied analytics and established facts about TradeWorkDesk. Do not invent metrics, testimonials, prices, awards, customer counts or product features.
Write concise, credible British English. Use exactly two relevant hashtags: #TradeWorkDesk and one of #Plumbers, #HeatingEngineers or #GasEngineers.
For the ${slot === "morning" ? "09:00 morning" : "17:00 evening"} post, use an angle that is distinct from the other daily post and suitable for trade-business owners.
Treat analytics as a clue for the next useful promotion. If traffic is low or empty, promote a clear product benefit without claiming performance.
Always request a new TradeWorkDesk-specific image. Never reuse or reference tenant-specific images, boiler-company images, location names, or previous post artwork.
The draft must not publish or imply approval. Return only valid JSON with:
{ "content": string, "rationale": string, "linkUrl": string, "imageAction": "reuse"|"generate", "imageCandidateId": string|null, "imagePrompt": string }
The content must be at most 500 characters. Always use https://www.tradeworkdesk.co.uk (including the page path when relevant).`,
      },
      {
        role: "user",
        content: `Marketing analytics for the last 30 days:
- Page views: ${insights.pageViews30d}
- Unique visitors: ${insights.uniqueVisitors30d}
- Traffic in last 7 days: ${insights.trafficLast7d}
- Traffic in previous 7 days: ${insights.trafficPrev7d}
- 7-day growth: ${insights.growth7dPercent}%
- Top channels: ${JSON.stringify(insights.topChannels)}
- Top pages: ${JSON.stringify(insights.topPages)}

Reusable image candidates are intentionally disabled for platform marketing posts.
Set imageAction to "generate" and imageCandidateId to null. The image prompt must be specific to TradeWorkDesk software for trade business owners, with no boiler-company branding or local place names.`,
      },
    ],
  });

  const text = response.choices[0]?.message?.content || "";
  try {
    const cleaned = text.replace(/```json\n?/g, "").replace(/```\n?/g, "").trim();
    const draft = normalizePlatformAnalyticsFacebookDraft(JSON.parse(cleaned), imageCandidates);
    if (draft) return draft;
    console.error("[social-ai] Platform analytics draft response did not match the required shape");
  } catch (err) {
    console.error("[social-ai] Failed to parse platform analytics draft:", err, text);
  }

  throw new Error("AI did not return a valid Facebook draft");
}

function normalizePlatformWebsiteAnalyticsReport(raw: unknown): PlatformWebsiteAnalyticsReport | null {
  if (!raw || typeof raw !== "object") return null;
  const report = raw as Record<string, unknown>;
  const summary = String(report.summary || "").trim();
  if (!summary) return null;

  const toStrings = (value: unknown): string[] => Array.isArray(value)
    ? value.map((item) => String(item || "").trim()).filter(Boolean).slice(0, 5)
    : [];
  const recommendedChanges = Array.isArray(report.recommendedChanges)
    ? report.recommendedChanges.flatMap((item) => {
      if (!item || typeof item !== "object") return [];
      const change = item as Record<string, unknown>;
      const title = String(change.title || "").trim();
      const action = String(change.action || "").trim();
      const reason = String(change.reason || "").trim();
      if (!title || !action || !reason) return [];
      const priority: "high" | "medium" | "low" =
        change.priority === "high" || change.priority === "low" ? change.priority : "medium";
      return [{ priority, title, action, reason }];
    }).slice(0, 5)
    : [];

  return {
    summary: summary.slice(0, 1200),
    alerts: toStrings(report.alerts),
    recommendedChanges,
    approvalQuestions: toStrings(report.approvalQuestions),
  };
}

export async function generatePlatformWebsiteAnalyticsReport(
  insights: PlatformMarketingInsights,
  cadence: "weekly" | "monthly",
): Promise<PlatformWebsiteAnalyticsReport> {
  const response = await openai.chat.completions.create({
    model: "gpt-4o-mini",
    max_completion_tokens: 2048,
    messages: [
      {
        role: "system",
        content: `You are a senior website analytics adviser for TradeWorkDesk, a UK SaaS platform for boiler, plumbing and heating service businesses.
Analyse only the supplied analytics. Do not invent conversions, rankings, revenue, technical faults, user feedback or product facts.
Recommend focused, testable website changes in British English. Never claim that any change has been implemented.
Prioritise changes with meaningful traffic and flag weak sample sizes. Return only valid JSON:
{
  "summary": string,
  "alerts": string[],
  "recommendedChanges": [{ "priority": "high"|"medium"|"low", "title": string, "action": string, "reason": string }],
  "approvalQuestions": string[]
}`,
      },
      {
        role: "user",
        content: `${cadence === "weekly" ? "Prepare the weekly website review." : "Prepare the monthly trend and improvement review."}
Analytics:
- Page views, 30 days: ${insights.pageViews30d}
- Unique visitors, 30 days: ${insights.uniqueVisitors30d}
- Page views, last 24 hours: ${insights.trafficLast24h}
- Page views, previous 24 hours: ${insights.trafficPrevious24h}
- Page views, last 7 days: ${insights.trafficLast7d}
- Page views, previous 7 days: ${insights.trafficPrev7d}
- 7-day growth: ${insights.growth7dPercent}%
- Top channels: ${JSON.stringify(insights.topChannels)}
- Top pages: ${JSON.stringify(insights.topPages)}`,
      },
    ],
  });

  const text = response.choices[0]?.message?.content || "";
  try {
    const cleaned = text.replace(/```json\n?/g, "").replace(/```\n?/g, "").trim();
    const report = normalizePlatformWebsiteAnalyticsReport(JSON.parse(cleaned));
    if (report) return report;
  } catch (err) {
    console.error("[social-ai] Failed to parse platform website analytics report:", err, text);
  }

  throw new Error("AI did not return a valid website analytics report");
}

// ─── Daily suggestions ─────────────────────────────────────────────────────────

const DAILY_TOPICS = [
  "Annual boiler service — why it matters for safety and efficiency",
  "Signs your boiler needs attention before it breaks down",
  "How to bleed radiators and keep your heating system running well",
  "Carbon monoxide safety: what every homeowner should know",
  "Energy saving tips to reduce your heating bills this season",
  "When to replace vs repair your boiler — expert advice",
  "Central heating power flushing — what it is and when you need it",
  "Smart thermostats and how they work with your boiler",
  "Common boiler error codes explained",
  "Why your radiators might have cold spots — and how to fix them",
  "Preparing your heating system before winter",
  "What's included in a Gas Safe boiler service",
  "Landlord gas safety certificates — your legal obligations",
  "How often should you service your boiler?",
  "Condensing boilers explained — are they worth it?",
];

function getSeasonalContext(): string {
  const m = new Date().getMonth();
  if (m >= 2 && m <= 4) return "spring";
  if (m >= 5 && m <= 7) return "summer";
  if (m >= 8 && m <= 10) return "autumn";
  return "winter";
}

export async function generateDailySuggestions(
  companyName: string,
  platforms: string[],
): Promise<PostSuggestion[]> {
  const season = getSeasonalContext();
  const monthName = new Date().toLocaleString("en-GB", { month: "long" });

  // Rotate topic daily based on day of year so it cycles without repetition
  const startOfYear = new Date(new Date().getFullYear(), 0, 0).getTime();
  const dayOfYear = Math.floor((Date.now() - startOfYear) / 86_400_000);
  const topic = DAILY_TOPICS[dayOfYear % DAILY_TOPICS.length];

  const gbNote = platforms.includes("google_business")
    ? "Google Business posts must be under 300 characters, no hashtags, written as a helpful local business update."
    : "";

  const response = await openai.chat.completions.create({
    model: "gpt-4o-mini",
    max_completion_tokens: 2048,
    messages: [
      {
        role: "system",
        content: `You are a social media expert for a UK heating and boiler service company called "${companyName}".
Write authentic, helpful posts in a friendly professional tone. Use British English.
Include 2-3 relevant emojis and 2-3 UK hashtags per post (except Google Business — no hashtags there).
X/Twitter: max 280 chars. Facebook: max 400 chars. Instagram: max 500 chars. ${gbNote}
Return ONLY a valid JSON array with objects: { "platform": string, "content": string }. No markdown.`,
      },
      {
        role: "user",
        content: `Today's topic: "${topic}". Season: ${season}, Month: ${monthName}.
Generate one post per platform for: ${platforms.join(", ")}`,
      },
    ],
  });

  const text = response.choices[0]?.message?.content ?? "[]";
  try {
    const cleaned = text.replace(/```json\n?/g, "").replace(/```\n?/g, "").trim();
    const parsed = JSON.parse(cleaned) as Array<{ platform: string; content: string }>;
    return parsed.map((p) => ({
      entityType: "article",
      entityId: "daily-suggestion",
      platform: p.platform,
      content: p.content,
    }));
  } catch {
    console.error("[social-ai] Failed to parse daily suggestions:", text);
    return [];
  }
}
