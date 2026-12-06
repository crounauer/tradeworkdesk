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
