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
