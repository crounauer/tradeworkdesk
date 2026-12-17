import { generatePlatformFacebookDraft, getLondonDateKey, isLondonDraftHour } from "./platform-social-ai-drafts";

const CHECK_INTERVAL_MS = 15 * 60 * 1000;
let lastAttemptedDate: string | null = null;

export function startPlatformSocialAiDraftCron(): void {
  console.log("[platform-social-ai-draft-cron] Starting (daily at 08:00 Europe/London)");

  const checkAndRun = async () => {
    const now = new Date();
    if (!isLondonDraftHour(now)) return;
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
