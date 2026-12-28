import assert from "node:assert/strict";
import test from "node:test";
import express from "express";
import type Stripe from "stripe";

process.env.SUPABASE_URL = "https://billing-credits-test.invalid";
process.env.SUPABASE_SERVICE_ROLE_KEY = "test-database-key";
delete process.env.STRIPE_SECRET_KEY;
process.env.ADDON_SALES_ENABLED = "true";
process.env.TRADEWORKDESK_STRIPE_ACCOUNT_ID = "acct_test";

function mockMerchant(t: test.TestContext, client: Stripe, amount = 2500) {
  t.mock.method(client.accounts, "retrieve", async () => ({ id: "acct_test" }));
  t.mock.method(client.prices, "retrieve", async () => ({
    active: true, type: "one_time", currency: "gbp", unit_amount: amount, billing_scheme: "per_unit", tax_behavior: "exclusive",
  }));
}

const { default: router } = await import("./billing");
const { getStripe } = await import("../lib/stripe");

async function serve(t: test.TestContext, path = "/billing/credits/:addonId/buy") {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    Object.assign(req, { tenantId: "tenant-1", userId: "user-1", userRole: "admin" });
    next();
  });
  const route = router.stack.find((layer) => layer.route?.path === path)?.route;
  assert.ok(route);
  app.post(path, route.stack.at(-1)!.handle);
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server.once("listening", resolve));
  t.after(() => new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve())));
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  return `http://127.0.0.1:${address.port}${path.replace(":addonId", "addon-1")}`;
}

async function attemptPurchase(t: test.TestContext, stripeKey: string | null, stripePrice: string | null) {
  const originalFetch = globalThis.fetch;
  const writes: string[] = [];
  t.mock.method(globalThis, "fetch", async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (url.hostname === "127.0.0.1") return originalFetch(input, init);
    assert.equal(url.hostname, "billing-credits-test.invalid");
    if ((init?.method || "GET") !== "GET") writes.push(url.pathname);
    if (url.pathname.endsWith("/addons")) {
      return Response.json({
        id: "addon-1", name: "AI Helper", feature_keys: ["ai_blog_writing"], billing_model: "usage",
        usage_bundle_size: 2500, usage_bundle_price: 25,
        small_bundle_size: null, small_bundle_price: null, stripe_price_id: stripePrice,
      });
    }
    if (url.pathname.endsWith("/platform_settings")) {
      return Response.json(stripeKey ? [{ value: stripeKey }] : []);
    }
    assert.fail(`Unexpected request: ${url.pathname}`);
  });
  const url = await serve(t);
  const response = await fetch(url, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ bundles: 1 }),
  });
  assert.equal(response.status, 503);
  assert.match((await response.json() as { error: string }).error, /temporarily unavailable/);
  assert.deepEqual(writes, []);
}

test("credit purchases do not credit an account without Stripe", async (t) => {
  await attemptPurchase(t, null, "price_123");
});

test("credit purchases do not credit an account without a configured Stripe price", async (t) => {
  await attemptPurchase(t, "sk_test_not_a_real_key", null);
});

test("small bundle checkout uses its own price instead of the standard price", async (t) => {
  const originalFetch = globalThis.fetch;
  t.mock.method(globalThis, "fetch", async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (url.hostname === "127.0.0.1") return originalFetch(input, init);
    assert.equal(url.hostname, "billing-credits-test.invalid");
    if (url.pathname.endsWith("/addons")) {
      return Response.json({
        id: "addon-1", name: "AI Helper", feature_keys: ["ai_blog_writing"], billing_model: "usage", stripe_price_id: "price_standard",
        usage_bundle_size: 2500, usage_bundle_price: 25, small_bundle_size: 500, small_bundle_price: 5,
      });
    }
    if (url.pathname.endsWith("/platform_settings")) return Response.json([{ value: "sk_test_not_a_real_key" }]);
    if (url.pathname.endsWith("/tenants")) {
      return Response.json({ stripe_customer_id: "cus_1", stripe_subscription_id: null, contact_email: null, company_name: null });
    }
    assert.fail(`Unexpected request: ${url.pathname}`);
  });
  const client = await getStripe();
  mockMerchant(t, client);
  let lineItems: unknown;
  let metadata: unknown;
  t.mock.method(client.checkout.sessions, "create", async (params: Stripe.Checkout.SessionCreateParams) => {
    lineItems = params.line_items;
    metadata = params.metadata;
    return { id: "cs_1", url: "https://checkout.example" } as Stripe.Response<Stripe.Checkout.Session>;
  });
  const url = await serve(t);
  const response = await fetch(url, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ bundles: 1, bundle_type: "small" }),
  });
  assert.equal(response.status, 200);
  assert.equal((await response.json() as { pending_payment: boolean }).pending_payment, true);
  assert.deepEqual(lineItems, [{
    price_data: { currency: "gbp", tax_behavior: "exclusive", product_data: { name: "AI Helper credits" }, unit_amount: 500 },
    quantity: 1,
  }]);
  assert.deepEqual(metadata, {
    type: "credit_topup", tenant_id: "tenant-1", addon_id: "addon-1",
    bundles: "1", bundle_size: "500", bundle_type: "small", subtotal_pence: "500",
  });
});

test("a mismatched Stripe price cannot charge or credit an existing subscriber", async (t) => {
  const originalFetch = globalThis.fetch;
  const writes: string[] = [];
  t.mock.method(globalThis, "fetch", async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (url.hostname === "127.0.0.1") return originalFetch(input, init);
    assert.equal(url.hostname, "billing-credits-test.invalid");
    if ((init?.method || "GET") !== "GET") writes.push(url.pathname);
    if (url.pathname.endsWith("/addons")) {
      return Response.json({
        id: "addon-1", name: "AI Helper", feature_keys: ["ai_blog_writing"], billing_model: "usage", stripe_price_id: "price_standard",
        usage_bundle_size: 2500, usage_bundle_price: 25, small_bundle_size: null, small_bundle_price: null,
      });
    }
    if (url.pathname.endsWith("/platform_settings")) return Response.json([{ value: "sk_test_not_a_real_key" }]);
    if (url.pathname.endsWith("/tenants")) {
      return Response.json({ stripe_customer_id: "cus_1", stripe_subscription_id: "sub_1", contact_email: null, company_name: null });
    }
    assert.fail(`Unexpected request: ${url.pathname}`);
  });
  const client = await getStripe();
  mockMerchant(t, client, 100);
  const url = await serve(t);
  const response = await fetch(url, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ bundles: 1 }),
  });
  assert.equal(response.status, 503);
  assert.deepEqual(writes, []);
});

test("sales pause rejects purchases before reading prices or contacting Stripe", async t => {
  process.env.ADDON_SALES_ENABLED = "false";
  t.after(() => { process.env.ADDON_SALES_ENABLED = "true"; });
  const url = await serve(t);
  const result = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: '{"bundles":1}' });
  assert.equal(result.status, 503);
  assert.match(await result.text(), /Existing balances/);
});

test("receipts require a paid, matching GBP checkout and allocate the purchased quantity", async () => {
  const { paidReceipt } = await import("../lib/addon-payments");
  const session = { mode: "payment", payment_status: "paid", id: "cs_1", customer: "cus_1", payment_intent: "pi_1",
    currency: "gbp", amount_subtotal: 2000, amount_total: 2400,
    metadata: { type: "credit_topup", tenant_id: "t", addon_id: "a", subtotal_pence: "2000", bundles: "2", bundle_size: "1000" },
  } as unknown as Stripe.Checkout.Session;
  assert.equal(paidReceipt(session).p_credits, 2000);
  for (const change of [{ payment_status: "unpaid" }, { amount_total: 0 }, { currency: "usd" },
    { amount_subtotal: 999 }, { payment_intent: null }, { metadata: { ...session.metadata, bundles: "0.5" } }]) {
    assert.throws(() => paidReceipt({ ...session, ...change } as Stripe.Checkout.Session));
  }
});

test("storage, invalid quantities and unavailable starter packages cannot be purchased as credits", async () => {
  const { quotePack } = await import("../lib/addon-payments");
  const pack = { id: "addon", name: "SMS", feature_keys: ["sms_messaging"], stripe_price_id: "price",
    usage_bundle_size: 1000, usage_bundle_price: 10, small_bundle_size: null, small_bundle_price: null };
  for (const n of [0, -1, 1.1, "2", 101]) assert.equal(quotePack(pack, "standard", n), null);
  assert.equal(quotePack(pack, "small", 1), null);
  assert.equal(quotePack({ ...pack, feature_keys: ["extra_photo_storage"] }, "standard", 1), null);
  assert.equal(quotePack({ ...pack, usage_bundle_price: 74.99 }, "standard", 1), null);
  assert.ok(quotePack({ ...pack, usage_bundle_price: 75 }, "standard", 1));
});

test("storage must use the approved recurring 10 GB price", async (t) => {
  const { verifiedStoragePack } = await import("../lib/addon-payments");
  const client = await getStripe();
  const pack = { feature_keys: ["extra_photo_storage"], monthly_price: 2.99, stripe_price_id: "price_storage" };
  t.mock.method(client.prices, "retrieve", async () => ({
    active: true, type: "recurring", currency: "gbp", unit_amount: 299,
    billing_scheme: "per_unit", tax_behavior: "exclusive", recurring: { interval: "month" },
  }));
  assert.equal(await verifiedStoragePack(client, pack), true);
  assert.equal(await verifiedStoragePack(client, { ...pack, monthly_price: 4.99 }), false);
});

test("a feature switch cannot activate an unpaid monthly package or a zero balance", async t => {
  const original = globalThis.fetch;
  let monthly = true;
  const writes: string[] = [];
  t.mock.method(globalThis, "fetch", async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (url.hostname === "127.0.0.1") return original(input, init);
    if (init?.method !== "GET") writes.push(url.pathname);
    if (url.pathname.endsWith("/addons")) {
      assert.equal(url.searchParams.get("billing_model"), "eq.usage");
      return Response.json(monthly ? [] : [{ id: "addon-1" }]);
    }
    assert.equal(url.searchParams.get("credits_remaining"), "gt.0");
    return Response.json([]);
  });
  const url = await serve(t, "/billing/addons/:addonId/subscribe");
  for (monthly of [true, false]) {
    const result = await fetch(url, { method: "POST" });
    assert.equal(result.status, 409);
  }
  assert.deepEqual(writes, []);
});

test("a connected merchant other than the approved account cannot receive add-on sales", async t => {
  const client = await getStripe();
  t.mock.method(client.accounts, "retrieve", async () => ({ id: "acct_other" }));
  const { verifiedMerchant } = await import("../lib/addon-payments");
  assert.equal(await verifiedMerchant(), null);
});
