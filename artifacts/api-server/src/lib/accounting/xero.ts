import type {
  AccountingContact,
  AccountingIntegrationRow,
  AccountingInvoiceInput,
  AccountingInvoiceResult,
  AccountingProvider,
  AccountingTokens,
} from "./types";

export class XeroProvider implements AccountingProvider {
  readonly name = "xero";
  readonly displayName = "Xero";

  constructor(private clientId = "", private clientSecret = "") {}

  hasCredentials(): boolean {
    return Boolean(this.clientId && this.clientSecret);
  }

  getAuthUrl(redirectUri: string, state: string): string {
    const url = new URL("https://login.xero.com/identity/connect/authorize");
    url.search = new URLSearchParams({
      response_type: "code",
      client_id: this.clientId,
      redirect_uri: redirectUri,
      scope: "openid profile email accounting.invoices accounting.contacts accounting.settings.read offline_access",
      state,
    }).toString();
    return url.toString();
  }

  async exchangeCode(code: string, redirectUri: string): Promise<AccountingTokens> {
    const result = await this.tokenRequest({
      grant_type: "authorization_code",
      code,
      redirect_uri: redirectUri,
    });
    const connections = await this.request("https://api.xero.com/connections", result.access_token) as Array<{
      tenantId?: string;
      tenantName?: string;
    }>;
    const tenantId = String(connections[0]?.tenantId || "").trim();
    if (!tenantId) throw new Error("Xero did not return an accessible organisation. Connect an Xero organisation and try again.");
    return { ...result, organisation_id: tenantId };
  }

  async refreshTokenIfNeeded(integration: AccountingIntegrationRow): Promise<AccountingTokens | null> {
    if (!integration.refresh_token || !integration.token_expires_at) return null;
    if (Date.now() < new Date(integration.token_expires_at).getTime() - 5 * 60_000) return null;
    const result = await this.tokenRequest({
      grant_type: "refresh_token",
      refresh_token: integration.refresh_token,
    });
    return {
      ...result,
      organisation_id: integration.organisation_id || undefined,
      refresh_token: result.refresh_token || integration.refresh_token,
    };
  }

  async findOrCreateContact(accessToken: string, organisationId: string, contact: Parameters<AccountingProvider["findOrCreateContact"]>[2]): Promise<AccountingContact> {
    const escaped = contact.name.replace(/"/g, '\\"');
    const query = new URLSearchParams({ where: `Name=="${escaped}"` });
    const existing = await this.apiRequest(`/Contacts?${query}`, accessToken, organisationId) as {
      Contacts?: Array<{ ContactID: string; Name: string; EmailAddress?: string }>;
    };
    if (existing.Contacts?.[0]) {
      return {
        id: existing.Contacts[0].ContactID,
        name: existing.Contacts[0].Name,
        email: existing.Contacts[0].EmailAddress,
      };
    }
    const created = await this.apiRequest("/Contacts", accessToken, organisationId, {
      method: "POST",
      body: JSON.stringify({
        Contacts: [{
          Name: contact.name,
          FirstName: contact.first_name || undefined,
          LastName: contact.last_name || undefined,
          EmailAddress: contact.email || undefined,
          Phones: contact.mobile || contact.phone ? [{
            PhoneType: "DEFAULT",
            PhoneNumber: contact.mobile || contact.phone,
          }] : undefined,
          Addresses: contact.address_line1 ? [{
            AddressType: "STREET",
            AddressLine1: contact.address_line1,
            AddressLine2: contact.address_line2 || undefined,
            City: contact.city || undefined,
            Region: contact.county || undefined,
            PostalCode: contact.postcode || undefined,
            Country: "United Kingdom",
          }] : undefined,
        }],
      }),
    }) as { Contacts?: Array<{ ContactID: string; Name: string; EmailAddress?: string }> };
    const row = created.Contacts?.[0];
    if (!row) throw new Error("Xero did not return the created contact.");
    return { id: row.ContactID, name: row.Name, email: row.EmailAddress };
  }

  async createInvoice(accessToken: string, organisationId: string, invoice: AccountingInvoiceInput, idempotencyKey?: string): Promise<AccountingInvoiceResult> {
    const [accounts, taxRates] = await Promise.all([
      this.apiRequest("/Accounts", accessToken, organisationId) as Promise<{
      Accounts?: Array<{ Code: string; Class?: string; Type?: string; Status?: string }>;
      }>,
      this.apiRequest("/TaxRates", accessToken, organisationId) as Promise<{
        TaxRates?: Array<{ Name: string; TaxType: string; Status: string; CanApplyToRevenue: boolean; EffectiveRate: number }>;
      }>,
    ]);
    const revenue = (accounts.Accounts || []).find((account) =>
      account.Status === "ACTIVE" && (account.Class === "REVENUE" || account.Type === "REVENUE")
    ) || (accounts.Accounts || []).find((account) => account.Class === "REVENUE");
    if (!revenue?.Code) throw new Error("No active revenue account was found in Xero. Add a sales/revenue account and try again.");
    const taxTypeFor = (percentage: number | undefined): string => {
      const requested = Number(percentage || 0);
      const exact = (taxRates.TaxRates || []).find((rate) =>
        rate.Status === "ACTIVE" && rate.CanApplyToRevenue && Math.abs(Number(rate.EffectiveRate) - requested) < 0.001
      );
      if (exact) return exact.TaxType;
      throw new Error(`No active Xero sales tax rate matches ${requested}%. Configure the rate in Xero and reconnect if scope was changed.`);
    };
    const body = {
      Invoices: [{
        Type: "ACCREC",
        Contact: { ContactID: invoice.contact_id },
        Date: invoice.date,
        DueDate: invoice.due_date,
        InvoiceNumber: invoice.invoice_number,
        Reference: invoice.reference,
        LineAmountTypes: "Exclusive",
        CurrencyCode: invoice.currency,
        LineItems: invoice.line_items.map((line) => ({
          Description: line.description,
          Quantity: line.quantity,
          UnitAmount: line.unit_price,
          AccountCode: revenue.Code,
          TaxType: taxTypeFor(line.tax_percentage),
        })),
      }],
    };
    const result = await this.apiRequest("/Invoices", accessToken, organisationId, {
      method: "POST",
      headers: idempotencyKey ? { "Idempotency-Key": idempotencyKey } : undefined,
      body: JSON.stringify(body),
    }) as { Invoices?: Array<{ InvoiceID: string; InvoiceNumber: string; Status: string; Url?: string }> };
    const created = result.Invoices?.[0];
    if (!created) throw new Error("Xero did not return the created invoice.");
    return {
      external_id: created.InvoiceID,
      invoice_number: created.InvoiceNumber,
      status: created.Status,
      url: created.Url,
    };
  }

  async findInvoiceByNumber(accessToken: string, organisationId: string, invoiceNumber: string): Promise<AccountingInvoiceResult | null> {
    const where = `InvoiceNumber=="${invoiceNumber.replace(/"/g, '\\"')}"`;
    const result = await this.apiRequest(`/Invoices?${new URLSearchParams({ where })}`, accessToken, organisationId) as {
      Invoices?: Array<{ InvoiceID: string; InvoiceNumber: string; Status: string; Url?: string }>;
    };
    const row = result.Invoices?.[0];
    return row ? {
      external_id: row.InvoiceID,
      invoice_number: row.InvoiceNumber,
      status: row.Status,
      url: row.Url,
    } : null;
  }

  async revokeToken(token: string): Promise<void> {
    const response = await fetch("https://identity.xero.com/connect/revocation", {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        Authorization: `Basic ${Buffer.from(`${this.clientId}:${this.clientSecret}`).toString("base64")}`,
      },
      body: new URLSearchParams({ token }),
    });
    if (!response.ok && response.status !== 400) {
      throw new Error(`Xero token revocation failed (${response.status}).`);
    }
  }

  private async tokenRequest(body: Record<string, string>): Promise<AccountingTokens> {
    const response = await fetch("https://identity.xero.com/connect/token", {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        Authorization: `Basic ${Buffer.from(`${this.clientId}:${this.clientSecret}`).toString("base64")}`,
      },
      body: new URLSearchParams(body),
    });
    const data = await response.json() as Record<string, unknown>;
    if (!response.ok || !data.access_token) {
      throw new Error(`Xero OAuth error: ${String(data.error_description || data.error || response.status)}`);
    }
    return {
      access_token: String(data.access_token),
      refresh_token: String(data.refresh_token || body.refresh_token || ""),
      token_expires_at: new Date(Date.now() + Number(data.expires_in || 1800) * 1000),
    };
  }

  private async request(url: string, accessToken: string): Promise<unknown> {
    const response = await fetch(url, { headers: { Authorization: `Bearer ${accessToken}` } });
    const data = await response.json();
    if (!response.ok) throw new Error(`Xero request failed (${response.status}): ${JSON.stringify(data)}`);
    return data;
  }

  private async apiRequest(path: string, accessToken: string, tenantId: string, init?: RequestInit): Promise<unknown> {
    const response = await fetch(`https://api.xero.com/api.xro/2.0${path}`, {
      ...init,
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Xero-Tenant-Id": tenantId,
        "Content-Type": "application/json",
        Accept: "application/json",
        ...(init?.headers || {}),
      },
    });
    const data = await response.json();
    if (!response.ok) throw new Error(`Xero API error (${response.status}): ${JSON.stringify(data)}`);
    return data;
  }
}
