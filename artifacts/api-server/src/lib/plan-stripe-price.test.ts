import assert from "node:assert/strict";
import test from "node:test";
import type Stripe from "stripe";
import { matchesMonthlyGbpPrice } from "./plan-stripe-price";

const monthly: Pick<Stripe.Price, "active" | "currency" | "type" | "recurring" | "billing_scheme" | "unit_amount" | "tax_behavior"> = {
  active: true,
  currency: "gbp",
  type: "recurring",
  recurring: { interval: "month", interval_count: 1, usage_type: "licensed", meter: null, trial_period_days: null },
  billing_scheme: "per_unit",
  tax_behavior: "exclusive",
  unit_amount: 1750,
};

test("accepts the configured monthly GBP price including pence", () => {
  assert.equal(matchesMonthlyGbpPrice(monthly, 17.50), true);
  assert.equal(matchesMonthlyGbpPrice({ ...monthly, unit_amount: 200 }, 2), true);
});

test("rejects incorrect Stripe amounts, currencies, frequencies and inactive prices", () => {
  assert.equal(matchesMonthlyGbpPrice(monthly, 18), false);
  assert.equal(matchesMonthlyGbpPrice({ ...monthly, currency: "usd" }, 17.50), false);
  assert.equal(matchesMonthlyGbpPrice({ ...monthly, active: false }, 17.50), false);
  assert.equal(matchesMonthlyGbpPrice({ ...monthly, recurring: { ...monthly.recurring!, interval: "year" } }, 17.50), false);
  assert.equal(matchesMonthlyGbpPrice({ ...monthly, tax_behavior: "inclusive" }, 17.50), false);
  assert.equal(matchesMonthlyGbpPrice({ ...monthly, recurring: { ...monthly.recurring!, usage_type: "metered" } }, 17.50), false);
});

import { checkoutIssue, verifyMonthlyPlan } from "./plan-stripe-price";

test("checkout requires distinct matching prices and two included users", async () => {
  const plan = { monthly_price: 17.5, per_user_price: 2, max_users: 2,
    stripe_price_id: "base", stripe_per_seat_price_id: "seat" };
  const retrieve = async (id: string) => id === "base" ? monthly : { ...monthly, unit_amount: 200 };
  assert.equal(await verifyMonthlyPlan(plan, retrieve), null);
  assert.ok(checkoutIssue({ ...plan, stripe_price_id: null }));
  assert.ok(checkoutIssue({ ...plan, stripe_per_seat_price_id: "base" }));
  assert.ok(checkoutIssue({ ...plan, max_users: 3 }));
  assert.ok(await verifyMonthlyPlan({ ...plan, per_user_price: 5 }, retrieve));
  assert.ok(await verifyMonthlyPlan(plan, async () => { throw new Error(); }));
});
