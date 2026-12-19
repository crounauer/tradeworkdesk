import { databaseGuardedTask } from "./database-readiness";
import { supabaseAdmin as db } from "./supabase";

const POLL_MS = 60 * 60_000;
const STALE_MS = 15 * 60_000;
let timer: NodeJS.Timeout | undefined;

export async function maintainGoogleReports(now = new Date()): Promise<void> {
  const { error: staleError } = await db.from("website_google_ai_reports").update({
    status: "failed", error: "Report generation was interrupted. Please try again.",
    completed_at: now.toISOString(),
  }).eq("status", "running").lt("created_at", new Date(now.getTime() - STALE_MS).toISOString());
  if (staleError) throw new Error(`Could not recover interrupted Google reports: ${staleError.message}`);
  const { error: expiryError } = await db.from("website_google_ai_reports").delete().lte("expires_at", now.toISOString());
  if (expiryError) throw new Error(`Could not delete expired Google reports: ${expiryError.message}`);
}

export function startGoogleReportRetention(): void {
  if (timer) return;
  const tick = databaseGuardedTask("website-google-report-retention", () => maintainGoogleReports());
  timer = setInterval(() => { void tick(); }, POLL_MS);
  void tick();
}
