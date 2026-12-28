export function getAddonDisplayName(name: string | null | undefined, featureKeys?: string[] | null): string {
  const raw = String(name || "").trim();
  const keys = featureKeys || [];

  if (keys.includes("ai_blog_writing")) return "AI Helper";
  if (raw.toLowerCase() === "ai blog writing") return "AI Helper";
  return raw;
}

export const futureStorageOffer = "New accounts include 10 GB. Extra storage is £2.99/month for each additional 10 GB. Existing allowances stay unchanged.";
export const salesPause = "Add-on sales are paused. You can still use existing credits and storage.";
export const trialAllowanceSummary = "The 30-day trial includes 10 SMS segments, 10 successful UK address lookups and 100 AI credits. Once an allowance is used up, further use requires a paid credit package.";
