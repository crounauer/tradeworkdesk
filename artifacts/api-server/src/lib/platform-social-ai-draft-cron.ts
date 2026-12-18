import { generatePlatformFacebookDraft, getLondonDateKey } from "./platform-social-ai-drafts";

const CHECK_INTERVAL_MS = 15 * 60 * 1000;
let lastAttemptedDate: string | null = null;

export function isLondonDraftDue(now = new Date()): boolean {
  return Number(new Intl.DateTimeFormat("en-GB", {
    timeZone: "Europe/London",
    hour: "2-digit",
    hourCycle: "h23",
  }).format(now)) >= 8;
}

export function startPlatformSocialAiDraftCron(): void {
  console.log("[platform-social-ai-draft-cron] Starting (daily after 08:00 Europe/London)");

  const checkAndRun = async () => {
    const now = new Date();
    if (!isLondonDraftDue(now)) return;
    const dateKey = getLondonDateKey(now);
    if (lastAttemptedDate === dateKey) return;
    lastAttemptedDate = dateKey;

    try {
      const result = await generatePlatformFacebookDraft(undefined, dateKey);
      console.log(
        `[platform-social-ai-draft-cron] ${result.created ? "Created" : "Resolved"} draft ${String(result.draft.id)}`,
      );
    } catch (err) {
      console.error("[platform-social-ai-draft-cron] Draft generation failed:", err);
      lastAttemptedDate = null;
    }
  };

  void checkAndRun();
  setInterval(() => { void checkAndRun(); }, CHECK_INTERVAL_MS);
}
