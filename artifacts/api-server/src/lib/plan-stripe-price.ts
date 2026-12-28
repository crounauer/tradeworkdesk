import type Stripe from "stripe";

type MonthlyPrice = Pick<Stripe.Price, "active" | "currency" | "type" | "recurring" | "billing_scheme" | "unit_amount" | "tax_behavior">;

export function matchesMonthlyGbpPrice(price: MonthlyPrice, pounds: number): boolean {
  return price.active
    && price.currency === "gbp"
    && price.type === "recurring"
    && price.recurring?.interval === "month"
    && price.recurring.interval_count === 1
    && price.recurring.usage_type === "licensed"
    && price.billing_scheme === "per_unit"
    && price.tax_behavior === "exclusive"
    && price.unit_amount === Math.round(pounds * 100);
}

export const defaultBundleId = "f7f16b0d-4c5f-45d7-bb8b-b0515c289f33";

export interface MonthlyPlan {
  stripe_price_id: string | null;
  stripe_per_seat_price_id: string | null;
  monthly_price: number;
  per_user_price: number | null;
  max_users: number;
}

export function checkoutIssue(plan: MonthlyPlan): string | null {
  if (!plan.stripe_price_id || !plan.stripe_per_seat_price_id)
    return "Monthly and additional-user Stripe prices are required.";
  if (plan.stripe_price_id === plan.stripe_per_seat_price_id)
    return "Use different Stripe prices for the subscription and additional users.";
  if (!(plan.monthly_price > 0) || !(Number(plan.per_user_price) > 0))
    return "Monthly and additional-user amounts must be positive.";
  // Checkout and subscription seat reconciliation both include two users.
  if (plan.max_users !== 2) return "Monthly checkout currently requires two included users.";
  return null;
}

export async function verifyMonthlyPlan(plan: MonthlyPlan, retrieve: (id: string) => Promise<MonthlyPrice>) {
  const issue = checkoutIssue(plan);
  if (issue) return issue;
  try {
    const [base, seat] = await Promise.all([
      retrieve(plan.stripe_price_id!), retrieve(plan.stripe_per_seat_price_id!),
    ]);
    if (!matchesMonthlyGbpPrice(base, Number(plan.monthly_price)) ||
        !matchesMonthlyGbpPrice(seat, Number(plan.per_user_price)))
      return "Stripe prices must match both monthly GBP amounts and exclude tax.";
    return null;
  } catch {
    return "Unable to verify both prices in the connected Stripe account.";
  }
}
