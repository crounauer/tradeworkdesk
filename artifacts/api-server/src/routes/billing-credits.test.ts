import assert from "node:assert/strict";
import test from "node:test";
import express from "express";
import type Stripe from "stripe";

process.env.SUPABASE_URL = "https://billing-credits-test.invalid";
process.env.SUPABASE_SERVICE_ROLE_KEY = "test-database-key";
delete process.env.STRIPE_SECRET_KEY;

const { default: router } = await import("./billing");
const { getStripe } = await import("../lib/stripe");

async function serve(t: test.TestContext) {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    Object.assign(req, { tenantId: "tenant-1", userId: "user-1", userRole: "admin" });
    next();
  });
  const route = router.stack.find((layer) => layer.route?.path === "/billing/credits/:addonId/buy")?.route;
  assert.ok(route);
  app.post("/billing/credits/:addonId/buy", route.stack.at(-1)!.handle);
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server.once("listening", resolve));
  t.after(() => new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve())));
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  return `http://127.0.0.1:${address.port}/billing/credits/addon-1/buy`;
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
        id: "addon-1", name: "AI Helper", billing_model: "usage",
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
        id: "addon-1", name: "AI Helper", billing_model: "usage", stripe_price_id: "price_standard",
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
    price_data: { currency: "gbp", product_data: { name: "AI Helper credits" }, unit_amount: 500 },
    quantity: 1,
  }]);
  assert.deepEqual(metadata, {
    type: "credit_topup", tenant_id: "tenant-1", addon_id: "addon-1",
    bundles: "1", bundle_size: "500", bundle_type: "small",
  });
});

test("an unpaid Stripe invoice does not credit the account", async (t) => {
  const originalFetch = globalThis.fetch;
  const writes: string[] = [];
  t.mock.method(globalThis, "fetch", async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (url.hostname === "127.0.0.1") return originalFetch(input, init);
    assert.equal(url.hostname, "billing-credits-test.invalid");
    if ((init?.method || "GET") !== "GET") writes.push(url.pathname);
    if (url.pathname.endsWith("/addons")) {
      return Response.json({
        id: "addon-1", name: "AI Helper", billing_model: "usage", stripe_price_id: "price_standard",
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
  t.mock.method(client.invoiceItems, "create", async () => ({} as Stripe.Response<Stripe.InvoiceItem>));
  t.mock.method(client.invoices, "create", async () => ({ id: "in_1" } as Stripe.Response<Stripe.Invoice>));
  t.mock.method(client.invoices, "finalizeInvoice", async () => ({ id: "in_1" } as Stripe.Response<Stripe.Invoice>));
  t.mock.method(client.invoices, "pay", async () => ({ id: "in_1", status: "open" } as Stripe.Response<Stripe.Invoice>));
  const url = await serve(t);
  const response = await fetch(url, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ bundles: 1 }),
  });
  assert.equal(response.status, 402);
  assert.deepEqual(writes, []);
});
