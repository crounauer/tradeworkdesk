import assert from "node:assert/strict";
import test from "node:test";
import { XeroProvider } from "./xero";
import { QuickBooksProvider } from "./quickbooks";
import { ZohoInvoiceProvider } from "./zoho";
import { getProvider, getAllProviderInfo } from "./registry";
import type { AccountingInvoiceInput } from "./types";
import { isEncryptionConfigured } from "./crypto";
import { accountingLineItems } from "./invoice-lines";

const invoice: AccountingInvoiceInput = {
  contact_id: "contact-1",
  invoice_number: "INV-100",
  date: "2026-12-30",
  due_date: "2027-01-29",
  currency: "GBP",
  reference: "JOB-100",
  line_items: [{ description: "Boiler service", quantity: 1, unit_price: 120, tax_percentage: 20 }],
};

test("Zoho, Xero and QuickBooks are available from the provider registry", () => {
  for (const name of ["zoho_invoice", "xero", "quickbooks"]) {
    assert.ok(getProvider(name), name);
    assert.equal(getAllProviderInfo().find((provider) => provider.key === name)?.status, "available");
  }
});

test("encryption configuration requires a real 64-character hexadecimal key", () => {
  const previousAccounting = process.env.ACCOUNTING_ENCRYPTION_KEY;
  const previousSocial = process.env.SOCIAL_ENCRYPTION_KEY;
  delete process.env.SOCIAL_ENCRYPTION_KEY;
  process.env.ACCOUNTING_ENCRYPTION_KEY = "z".repeat(64);
  assert.equal(isEncryptionConfigured(), false);
  process.env.ACCOUNTING_ENCRYPTION_KEY = "ab".repeat(32);
  assert.equal(isEncryptionConfigured(), true);
  if (previousAccounting == null) delete process.env.ACCOUNTING_ENCRYPTION_KEY;
  else process.env.ACCOUNTING_ENCRYPTION_KEY = previousAccounting;
  if (previousSocial == null) delete process.env.SOCIAL_ENCRYPTION_KEY;
  else process.env.SOCIAL_ENCRYPTION_KEY = previousSocial;
});

test("to-order parts are excluded from accounting invoices", () => {
  const lines = accountingLineItems({
    vat_rate: 20,
    lines: [
      { description: "Pending part", quantity: 1, unit_price: 50, status: "to_order", item_name: "product" },
      { description: "Fitted part", quantity: 2, unit_price: 15, status: "fitted", item_name: "product" },
    ],
  });
  assert.deepEqual(lines, [{
    description: "Fitted part",
    quantity: 2,
    unit_price: 15,
    tax_percentage: 20,
    item_name: "Product",
  }]);
});

test("Xero OAuth exchange discovers the first connected organisation", async (t) => {
  const provider = new XeroProvider("xero-client", "xero-secret");
  const url = new URL(provider.getAuthUrl("https://app.example/callback", "state-1"));
  assert.equal(url.origin, "https://login.xero.com");
  const scopes = (url.searchParams.get("scope") || "").split(" ");
  assert.ok(scopes.includes("accounting.invoices"));
  assert.ok(!scopes.includes("accounting.transactions"), "unavailable to Xero apps created after 2 March 2026");
  t.mock.method(globalThis, "fetch", async (input: Parameters<typeof fetch>[0]) => {
    const requestUrl = new URL(String(input));
    if (requestUrl.hostname === "identity.xero.com") {
      return Response.json({
        access_token: "xero-access",
        refresh_token: "xero-refresh",
        expires_in: 1800,
      });
    }
    if (requestUrl.hostname === "api.xero.com") {
      return Response.json([{ tenantId: "xero-org", tenantName: "Example Ltd" }]);
    }
    throw new Error(`Unexpected URL ${requestUrl}`);
  });
  const tokens = await provider.exchangeCode("code", "https://app.example/callback");
  assert.equal(tokens.organisation_id, "xero-org");
  assert.equal(tokens.refresh_token, "xero-refresh");
});

test("Xero invoice uses an active revenue account and tenant header", async (t) => {
  const provider = new XeroProvider();
  let invoiceBody: Record<string, unknown> | undefined;
  t.mock.method(globalThis, "fetch", async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const url = new URL(String(input));
    assert.equal(new Headers(init?.headers).get("Xero-Tenant-Id"), "xero-org");
    if (url.pathname.endsWith("/Accounts")) return Response.json({
      Accounts: [{ Code: "200", Class: "REVENUE", Status: "ACTIVE" }],
    });
    if (url.pathname.endsWith("/TaxRates")) return Response.json({
      TaxRates: [{ Name: "VAT 20%", TaxType: "OUTPUT2", Status: "ACTIVE", CanApplyToRevenue: true, EffectiveRate: 20 }],
    });
    assert.ok(url.pathname.endsWith("/Invoices"));
    assert.equal(new Headers(init?.headers).get("Idempotency-Key"), "twd-job-100");
    invoiceBody = JSON.parse(String(init?.body)) as Record<string, unknown>;
    return Response.json({ Invoices: [{
      InvoiceID: "xero-invoice", InvoiceNumber: "INV-100", Status: "DRAFT",
    }] });
  });
  const result = await provider.createInvoice("token", "xero-org", invoice, "twd-job-100");
  assert.equal(result.external_id, "xero-invoice");
  const lines = (invoiceBody?.Invoices as Array<Record<string, unknown>>)[0]
    .LineItems as Array<Record<string, unknown>>;
  assert.equal(lines[0].AccountCode, "200");
});

test("QuickBooks preserves realm ID and creates an invoice with its service item", async (t) => {
  const provider = new QuickBooksProvider("qb-client", "qb-secret");
  const auth = new URL(provider.getAuthUrl("https://app.example/callback", "state-2"));
  assert.equal(auth.searchParams.get("scope"), "com.intuit.quickbooks.accounting");
  let invoiceBody: Record<string, unknown> | undefined;
  t.mock.method(globalThis, "fetch", async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const url = new URL(String(input));
    if (url.hostname === "oauth.platform.intuit.com") {
      return Response.json({ access_token: "qb-access", refresh_token: "qb-refresh", expires_in: 3600 });
    }
    assert.equal(url.hostname, "quickbooks.api.intuit.com");
    if (url.pathname.endsWith("/item") && init?.method === "POST") {
      return Response.json({ Item: { Id: "service-item", Name: "TradeWorkDesk Service" } });
    }
    if (url.pathname.endsWith("/invoice")) {
      assert.equal(url.searchParams.get("requestid"), "twd-job-100");
      invoiceBody = JSON.parse(String(init?.body)) as Record<string, unknown>;
      return Response.json({ Invoice: { Id: "qb-invoice", DocNumber: "INV-100", Balance: 144 } });
    }
    const query = url.searchParams.get("query") || "";
    if (query.includes("from Item")) return Response.json({ QueryResponse: { Item: [] } });
    if (query.includes("from Account")) return Response.json({
      QueryResponse: { Account: [{ Id: "income-1", Name: "Sales", Active: true }] },
    });
    if (query.includes("from TaxCode")) return Response.json({
      QueryResponse: { TaxCode: [{
        Id: "tax-code-20",
        SalesTaxRateList: { TaxRateDetail: [{ TaxRateRef: { value: "tax-rate-20" } }] },
      }] },
    });
    if (query.includes("from TaxRate")) return Response.json({
      QueryResponse: { TaxRate: [{ Id: "tax-rate-20", RateValue: 20 }] },
    });
    throw new Error(`Unexpected QuickBooks request ${url}`);
  });
  const tokens = await provider.exchangeCode("code", "https://app.example/callback", "realm-1");
  assert.equal(tokens.organisation_id, "realm-1");
  const result = await provider.createInvoice("qb-access", "realm-1", invoice, "twd-job-100");
  assert.equal(result.external_id, "qb-invoice");
  const line = (invoiceBody?.Line as Array<{ Amount: number; SalesItemLineDetail: { TaxCodeRef: unknown } }>)[0];
  assert.equal(line.Amount, 120);
  assert.deepEqual(line.SalesItemLineDetail.TaxCodeRef, { value: "tax-code-20" });
  assert.equal(invoiceBody?.GlobalTaxCalculation, "TaxExcluded");
});

test("QuickBooks sends no tax code when the company has VAT switched off", async (t) => {
  let invoiceBody: Record<string, unknown> | undefined;
  t.mock.method(globalThis, "fetch", async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const url = new URL(String(input));
    if (url.pathname.endsWith("/invoice")) {
      invoiceBody = JSON.parse(String(init?.body)) as Record<string, unknown>;
      return Response.json({ Invoice: { Id: "qb-invoice", DocNumber: "INV-100" } });
    }
    const query = url.searchParams.get("query") || "";
    if (query.includes("from Item")) return Response.json({ QueryResponse: { Item: [{ Id: "1", Name: "TradeWorkDesk Service" }] } });
    if (query.includes("from TaxCode")) return Response.json({ QueryResponse: { TaxCode: [{ Id: "purchase-only" }] } });
    throw new Error(`Unexpected QuickBooks request ${url}`);
  });
  const noVat = { ...invoice, line_items: [{ ...invoice.line_items[0], tax_percentage: 0 }] };
  await new QuickBooksProvider().createInvoice("token", "realm-1", noVat);
  assert.equal(invoiceBody?.GlobalTaxCalculation, "NotApplicable");
  assert.doesNotMatch(JSON.stringify(invoiceBody), /TaxCodeRef/);
  await assert.rejects(new QuickBooksProvider().createInvoice("token", "realm-1", invoice), /matches 20%/);
});

test("Zoho can look up invoices and keeps the TradeWorkDesk invoice number", async (t) => {
  const provider = new ZohoInvoiceProvider("zoho-client", "zoho-secret");
  const scope = new URL(provider.getAuthUrl("https://app.example/callback", "state")).searchParams.get("scope") || "";
  assert.ok(scope.split(",").includes("ZohoInvoice.invoices.READ"));
  t.mock.method(globalThis, "fetch", async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const url = new URL(String(input));
    if (init?.method !== "POST") {
      return Response.json({ invoices: [{ invoice_id: "other", invoice_number: "INV-1001", status: "sent" }] });
    }
    assert.equal(url.searchParams.get("ignore_auto_number_generation"), "true");
    assert.equal(JSON.parse(String(init.body)).invoice_number, "INV-100");
    return Response.json({ invoice: { invoice_id: "zoho-1", invoice_number: "INV-100", status: "draft" } });
  });
  assert.equal(await provider.findInvoiceByNumber("token", "org", "INV-100"), null);
  assert.equal((await provider.createInvoice("token", "org", invoice)).external_id, "zoho-1");
});
