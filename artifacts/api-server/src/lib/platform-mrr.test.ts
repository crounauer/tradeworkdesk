import assert from "node:assert/strict";
import test from "node:test";
import { billableSubscriptionIds, calculateStripeMrr } from "./platform-mrr";

test("MRR excludes free overrides, trials and unrelated Stripe subscriptions", () => {
  const ids = billableSubscriptionIds([
    { status: "active", stripe_subscription_id: "sub_free", notes: "superadmin_access_override=true" },
    { status: "trial", stripe_subscription_id: "sub_trial", notes: null },
    { status: "active", stripe_subscription_id: "sub_paid", notes: null },
  ]);
  const subscriptions = [
    {
      id: "sub_free",
      items: { data: [{ quantity: 1, price: { currency: "gbp", unit_amount: 1750, recurring: { interval: "month", interval_count: 1 } } }] },
    },
    {
      id: "sub_unrelated",
      items: { data: [{ quantity: 1, price: { currency: "gbp", unit_amount: 7500, recurring: { interval: "month", interval_count: 1 } } }] },
    },
    {
      id: "sub_paid",
      items: { data: [
        { quantity: 1, price: { currency: "gbp", unit_amount: 1750, recurring: { interval: "month", interval_count: 1 } } },
        { quantity: 2, price: { currency: "gbp", unit_amount: 200, recurring: { interval: "month", interval_count: 1 } } },
      ] },
    },
  ];
  assert.deepEqual([...ids], ["sub_paid"]);
  assert.equal(calculateStripeMrr(subscriptions, ids), 21.5);
});

test("MRR annual subscriptions are converted to monthly GBP", () => {
  const subscriptions = [{
    id: "sub_annual",
    items: { data: [{ quantity: 1, price: { currency: "gbp", unit_amount: 21000, recurring: { interval: "year", interval_count: 1 } } }] },
  }];
  assert.equal(calculateStripeMrr(subscriptions, new Set(["sub_annual"])), 17.5);
});
