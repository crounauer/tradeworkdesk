// Exact feature keys only. Extra storage remains separately purchasable.
export const planManagedKeys = ["additional_users", "shopping_lists", "community_mvp", "photo_storage", "photos"];
export const planManagedFilter = `{${planManagedKeys.join(",")}}`;

export function containsPlanFeature(keys: unknown): boolean {
  return Array.isArray(keys) && keys.some(key => planManagedKeys.includes(key));
}
