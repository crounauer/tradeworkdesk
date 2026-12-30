import assert from "node:assert/strict";
import test from "node:test";
import express from "express";

process.env.SUPABASE_URL = "https://card-payments-test.invalid";
process.env.SUPABASE_SERVICE_ROLE_KEY = "card-payments-test-secret";
process.env.QUOTE_ACTION_TOKEN_SECRET = "card-payments-test-secret";
process.env.APP_URL = "https://example.test";
process.env.STRIPE_SECRET_KEY = "sk_test_env";
delete process.env.RESEND_API_KEY;

const { default: webhookRouter } = await import("./webhooks");
const { default: invoiceRouter } = await import("./invoices");
const { captureWebhookRawBody } = await import("../lib/webhook-raw-body");
const { invoicePayUrl } = await import("../lib/invoice-checkout");
const { createInvoicePayToken, verifyInvoicePayToken } = await import("../lib/invoice-pay-token");
const { createQuoteAcceptToken } = await import("../lib/quote-action-token");
const { getStripe } = await import("../lib/stripe");

const tenantId = "11111111-1111-4111-8111-111111111111";
const invoiceId = "33333333-3333-4333-8333-333333333333";
const webhookSecret = "whsec_connect_test";

type Row = Record<string, any>;

async function setup(t: test.TestContext) {
  const invoice: Row = {
    id: invoiceId, tenant_id: tenantId, type: "invoice", status: "sent", invoice_number: "INV-1",
    total: 120, paid_amount: 50, currency: "GBP", stripe_checkout_session_id: null,
  };
  const tenant: Row = { stripe_connect_account_id: "acct_tenant", stripe_connect_charges_enabled: true };
  const payments: Row[] = [];
  const platform = { connectWebhookSecret: webhookSecret as string | null };
  const originalFetch = globalThis.fetch;
  t.mock.method(globalThis, "fetch", async (...[input, init]: Parameters<typeof fetch>) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (url.hostname === "127.0.0.1") return originalFetch(input, init);
    assert.equal(url.hostname, "card-payments-test.invalid");
    const table = url.pathname.split("/").pop();
    const body = typeof init?.body === "string" ? JSON.parse(init.body) : null;
    const matches = (key: string, value: string) =>
      !url.searchParams.has(key) || url.searchParams.get(key) === `eq.${value}`;
    switch (table) {
      case "platform_settings": {
        const key = url.searchParams.get("key");
        return Response.json(key === "eq.stripe_connect_webhook_secret" ? [{ value: platform.connectWebhookSecret }]
          : key === "eq.stripe_secret_key" ? [{ value: "sk_test_platform_settings" }] : []);
      }
      case "tenants": return Response.json(matches("id", tenantId) ? [tenant] : []);
      case "company_settings": return Response.json([{ name: "Test Company", stripe_payments_enabled: true }]);
      case "invoices": {
        if (!matches("id", invoiceId) || !matches("tenant_id", tenantId)) return Response.json([]);
        if (init?.method === "PATCH") Object.assign(invoice, body);
        const single = new Headers(init?.headers).get("accept")?.includes("pgrst.object");
        return Response.json(single ? invoice : [invoice]);
      }
      case "invoice_payments": {
        if (init?.method === "POST") {
          const row = { id: `payment-${payments.length + 1}`, ...body };
          payments.push(row);
          return Response.json(row);
        }
        const reference = url.searchParams.get("payment_reference");
        return Response.json(payments.filter(row => !reference || reference === `eq.${row.payment_reference}`));
      }
      default: return Response.json([]);
    }
  });

  const stripe = await getStripe();
  const sessions = new Map<string, Row>();
  const created: Array<{ params: Row; options: Row }> = [];
  t.mock.method(stripe.checkout.sessions, "create", (async (params: Row, options: Row) => {
    created.push({ params, options });
    const id = `cs_${created.length}`;
    const session = {
      id, url: `https://checkout.stripe.com/${id}`, status: "open", payment_status: "unpaid",
      amount_total: params.line_items[0].price_data.unit_amount, currency: params.line_items[0].price_data.currency,
      success_url: params.success_url, created: Math.floor(Date.now() / 1000),
    };
    sessions.set(id, session);
    return session;
  }) as any);
  t.mock.method(stripe.checkout.sessions, "retrieve", (async (id: string) => {
    const session = sessions.get(id);
    if (!session) throw Object.assign(new Error("No such session"), { code: "resource_missing" });
    return session;
  }) as any);
  t.mock.method(stripe.checkout.sessions, "expire", (async (id: string) => {
    sessions.get(id)!.status = "expired";
  }) as any);

  const app = express();
  app.use(express.json({ verify: captureWebhookRawBody }));
  app.use("/api", webhookRouter, invoiceRouter);
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>(resolve => server.once("listening", resolve));
  t.after(() => new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve())));
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const base = `http://127.0.0.1:${address.port}`;

  const deliver = (session: Row, account: string | undefined = "acct_tenant", secret = webhookSecret) => {
    // Stripe pretty-prints event bodies, so re-serialised JSON fails verification.
    const payload = JSON.stringify({
      id: "evt_1", object: "event", type: "checkout.session.completed", account,
      data: { object: {
        id: "cs_paid", payment_status: "paid", amount_total: 7000, currency: "gbp", payment_intent: "pi_1",
        metadata: { invoice_id: invoiceId, tenant_id: tenantId }, ...session,
      } },
    }, null, 2);
    return fetch(`${base}/api/webhooks/stripe-connect`, {
      method: "POST", body: payload,
      headers: {
        "content-type": "application/json",
        "stripe-signature": stripe.webhooks.generateTestHeaderString({ payload, secret }),
      },
    });
  };
  const pay = (url = invoicePayUrl(tenantId, invoiceId)) =>
    fetch(url.replace("https://example.test", base), { redirect: "manual" });

  return { invoice, tenant, payments, platform, sessions, created, stripe, deliver, pay };
}

test("a signed Connect event records the payment once", async t => {
  const { invoice, payments, deliver } = await setup(t);
  payments.push({ id: "deposit", amount: 50, payment_reference: "deposit" });

  assert.equal((await deliver({}, "acct_tenant", "whsec_wrong")).status, 400);
  assert.equal(payments.length, 1);

  assert.equal((await deliver({})).status, 200);
  assert.equal(invoice.status, "paid");
  assert.equal(invoice.paid_amount, 120);
  assert.equal(payments.at(-1)!.amount, 70);

  invoice.status = "sent";
  invoice.total = 500;
  assert.equal((await deliver({})).status, 200);
  assert.equal(payments.length, 2, "a redelivered event must not be recorded twice");
});

test("another connected account cannot mark a tenant's invoice as paid", async t => {
  const { invoice, payments, deliver } = await setup(t);
  assert.equal((await deliver({}, "acct_attacker")).status, 200);
  assert.equal(payments.length, 0);
  assert.equal(invoice.status, "sent");
});

test("only the outstanding balance is applied when a customer pays too much", async t => {
  const { invoice, payments, deliver } = await setup(t);
  payments.push({ id: "deposit", amount: 50, payment_reference: "deposit" });
  assert.equal((await deliver({ amount_total: 12000 })).status, 200);
  assert.equal(payments.at(-1)!.amount, 70);
  assert.equal(invoice.status, "paid");
});

test("the email link charges the balance on the tenant's account without a login", async t => {
  const { invoice, created, sessions, pay } = await setup(t);
  const url = invoicePayUrl(tenantId, invoiceId);

  const first = await pay(url);
  assert.equal(first.status, 303);
  assert.equal(first.headers.get("location"), "https://checkout.stripe.com/cs_1");
  assert.equal(created[0]!.params.line_items[0].price_data.unit_amount, 7000);
  assert.deepEqual(created[0]!.options, { stripeAccount: "acct_tenant" });

  assert.equal((await pay(url)).headers.get("location"), "https://checkout.stripe.com/cs_1");
  assert.equal(created.length, 1, "an open session for the same balance is reused");

  invoice.paid_amount = 100;
  assert.equal((await pay(url)).headers.get("location"), "https://checkout.stripe.com/cs_2");
  assert.equal(sessions.get("cs_1")!.status, "expired");
  assert.equal(created[1]!.params.line_items[0].price_data.unit_amount, 2000);

  Object.assign(sessions.get("cs_2")!, { status: "complete", payment_status: "paid" });
  const pending = await pay(url);
  assert.equal(pending.status, 200);
  assert.match(await pending.text(), /do not need to pay again/);
  assert.equal(created.length, 2);

  invoice.stripe_checkout_session_id = "cs_from_disconnected_account";
  assert.equal((await pay(url)).status, 303);
});

test("the email link is refused when forged, expired, or no longer payable", async t => {
  const { invoice, tenant, platform, created, pay } = await setup(t);
  const url = "https://example.test/api/public/invoices/pay?token=";
  const [payload, signature] = createInvoicePayToken(tenantId, invoiceId).split(".");
  const forged = Buffer.from(JSON.stringify({ tenantId: "other", invoiceId, exp: 9999999999 })).toString("base64url");
  assert.equal((await pay(`${url}${forged}.${signature}`)).status, 400);
  assert.equal((await pay(`${url}${payload}`)).status, 400);
  assert.equal((await pay(`${url}${createQuoteAcceptToken(tenantId, invoiceId)}`)).status, 400);
  const expiring = createInvoicePayToken(tenantId, invoiceId);
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() + 91 * 24 * 60 * 60 * 1000 });
  assert.equal(verifyInvoicePayToken(expiring), null);
  t.mock.timers.reset();

  invoice.status = "cancelled";
  assert.equal((await pay()).status, 409);
  invoice.status = "paid";
  assert.match(await (await pay()).text(), /already paid/);
  invoice.status = "sent";
  tenant.stripe_connect_charges_enabled = false;
  assert.equal((await pay()).status, 503);
  tenant.stripe_connect_charges_enabled = true;
  platform.connectWebhookSecret = null;
  assert.equal((await pay()).status, 503, "payments stay off until they can be recorded");
  assert.equal(created.length, 0);
});
