export function getAddonDisplayName(name: string | null | undefined, featureKeys?: string[] | null): string {
  const raw = String(name || "").trim();
  const keys = featureKeys || [];

  if (keys.includes("ai_blog_writing")) return "AI Helper";
  if (raw.toLowerCase() === "ai blog writing") return "AI Helper";
  return raw;
}

export const futureStorageOffer = "Planned for new accounts: 10 GB included, then £2.99 per month for each extra 10 GB. Existing allowances stay unchanged.";
export const salesPause = "Add-on sales are paused. You can still use existing credits and storage.";
