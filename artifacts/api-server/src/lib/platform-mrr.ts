type MrrTenant = {
  status: string;
  stripe_subscription_id: string | null;
  notes: string | null;
};

type MrrSubscription = {
  id: string;
  items: {
    data: Array<{
      quantity: number | null;
      price: {
        currency: string;
        unit_amount: number | null;
        recurring: { interval: string; interval_count: number | null } | null;
      };
    }>;
  };
};

export function billableSubscriptionIds(tenants: MrrTenant[]): Set<string> {
  return new Set(tenants
    .filter((tenant) =>
      tenant.status === "active" &&
      !!tenant.stripe_subscription_id &&
      !String(tenant.notes || "").includes("superadmin_access_override=true"))
    .map((tenant) => tenant.stripe_subscription_id!));
}

export function calculateStripeMrr(subscriptions: MrrSubscription[], billableIds: Set<string>): number {
  let pence = 0;
  for (const subscription of subscriptions) {
    if (!billableIds.has(subscription.id)) continue;
    for (const item of subscription.items.data) {
      const { price } = item;
      if (price.currency !== "gbp" || !price.unit_amount || !price.recurring) continue;
      const intervalCount = price.recurring.interval_count || 1;
      const amount = price.unit_amount * (item.quantity || 1);
      if (price.recurring.interval === "month") pence += amount / intervalCount;
      else if (price.recurring.interval === "year") pence += amount / (12 * intervalCount);
    }
  }
  return Math.round(pence) / 100;
}
