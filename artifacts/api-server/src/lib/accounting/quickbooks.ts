import type {
  AccountingContact,
  AccountingIntegrationRow,
  AccountingInvoiceInput,
  AccountingInvoiceResult,
  AccountingProvider,
  AccountingTokens,
} from "./types";

export class QuickBooksProvider implements AccountingProvider {
  readonly name = "quickbooks";
  readonly displayName = "QuickBooks";

  constructor(private clientId = "", private clientSecret = "") {}

  hasCredentials(): boolean {
    return Boolean(this.clientId && this.clientSecret);
  }

  getAuthUrl(redirectUri: string, state: string): string {
    const url = new URL("https://appcenter.intuit.com/connect/oauth2");
    url.search = new URLSearchParams({
      client_id: this.clientId,
      response_type: "code",
      scope: "com.intuit.quickbooks.accounting",
      redirect_uri: redirectUri,
      state,
    }).toString();
    return url.toString();
  }

  async exchangeCode(code: string, redirectUri: string, organisationIdHint?: string): Promise<AccountingTokens> {
    if (!organisationIdHint) throw new Error("QuickBooks did not return a company (realm) ID. Please reconnect.");
    return {
      ...await this.tokenRequest({
        grant_type: "authorization_code",
        code,
        redirect_uri: redirectUri,
      }),
      organisation_id: organisationIdHint,
    };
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
    const escaped = contact.name.replace(/'/g, "\\'");
    const query = `select * from Customer where DisplayName = '${escaped}' maxresults 10`;
    const existing = await this.request(organisationId, accessToken, `/query?query=${encodeURIComponent(query)}`) as {
      QueryResponse?: { Customer?: Array<{ Id: string; DisplayName: string; PrimaryEmailAddr?: { Address?: string } }> };
    };
    if (existing.QueryResponse?.Customer?.[0]) {
      const row = existing.QueryResponse.Customer[0];
      return { id: row.Id, name: row.DisplayName, email: row.PrimaryEmailAddr?.Address };
    }
    const created = await this.request(organisationId, accessToken, "/customer", {
      method: "POST",
      body: JSON.stringify({
        DisplayName: contact.name,
        GivenName: contact.first_name || undefined,
        FamilyName: contact.last_name || undefined,
        PrimaryEmailAddr: contact.email ? { Address: contact.email } : undefined,
        PrimaryPhone: contact.phone || contact.mobile ? { FreeFormNumber: contact.mobile || contact.phone } : undefined,
        Mobile: contact.mobile ? { FreeFormNumber: contact.mobile } : undefined,
        BillAddr: contact.address_line1 ? {
          Line1: contact.address_line1,
          Line2: contact.address_line2 || undefined,
          City: contact.city || undefined,
          CountrySubDivisionCode: contact.county || undefined,
          PostalCode: contact.postcode || undefined,
          Country: "United Kingdom",
        } : undefined,
      }),
    }) as { Customer?: { Id: string; DisplayName: string; PrimaryEmailAddr?: { Address?: string } } };
    if (!created.Customer) throw new Error("QuickBooks did not return the created customer.");
    return {
      id: created.Customer.Id,
      name: created.Customer.DisplayName,
      email: created.Customer.PrimaryEmailAddr?.Address,
    };
  }

  async createInvoice(accessToken: string, organisationId: string, invoice: AccountingInvoiceInput, idempotencyKey?: string): Promise<AccountingInvoiceResult> {
    const [item, taxCodes] = await Promise.all([
      this.ensureServiceItem(accessToken, organisationId),
      this.taxCodes(accessToken, organisationId),
    ]);
    // Companies with VAT switched off have no tax codes and must send NotApplicable.
    const taxDisabled = taxCodes.length === 0 && invoice.line_items.every((line) => !line.tax_percentage);
    const taxCodeFor = (percentage: number | undefined): string => {
      const requested = Number(percentage || 0);
      const exact = taxCodes.find((code) => Math.abs(code.rate - requested) < 0.001);
      if (exact) return exact.id;
      throw new Error(`No active QuickBooks sales tax code matches ${requested}%. Configure the tax rate in QuickBooks.`);
    };
    const endpoint = idempotencyKey ? `/invoice?requestid=${encodeURIComponent(idempotencyKey)}` : "/invoice";
    const result = await this.request(organisationId, accessToken, endpoint, {
      method: "POST",
      body: JSON.stringify({
        CustomerRef: { value: invoice.contact_id },
        DocNumber: invoice.invoice_number,
        TxnDate: invoice.date,
        DueDate: invoice.due_date,
        PrivateNote: [invoice.reference ? `Reference: ${invoice.reference}` : "", invoice.notes || ""].filter(Boolean).join("\n\n"),
        CurrencyRef: { value: invoice.currency },
        GlobalTaxCalculation: taxDisabled ? "NotApplicable" : "TaxExcluded",
        Line: invoice.line_items.map((line) => ({
          Amount: Math.round(line.quantity * line.unit_price * 100) / 100,
          Description: line.description,
          DetailType: "SalesItemLineDetail",
          SalesItemLineDetail: {
            ItemRef: { value: item.Id, name: item.Name },
            Qty: line.quantity,
            UnitPrice: line.unit_price,
            TaxCodeRef: taxDisabled ? undefined : { value: taxCodeFor(line.tax_percentage) },
          },
        })),
      }),
    }) as { Invoice?: { Id: string; DocNumber: string; Balance?: number; TxnStatus?: string } };
    if (!result.Invoice) throw new Error("QuickBooks did not return the created invoice.");
    return {
      external_id: result.Invoice.Id,
      invoice_number: result.Invoice.DocNumber,
      status: result.Invoice.TxnStatus || (result.Invoice.Balance === 0 ? "Paid" : "Open"),
    };
  }

  async findInvoiceByNumber(accessToken: string, organisationId: string, invoiceNumber: string): Promise<AccountingInvoiceResult | null> {
    const query = `select * from Invoice where DocNumber = '${invoiceNumber.replace(/'/g, "\\'")}' maxresults 2`;
    const result = await this.request(
      organisationId,
      accessToken,
      `/query?query=${encodeURIComponent(query)}`,
    ) as { QueryResponse?: { Invoice?: Array<{ Id: string; DocNumber: string; Balance?: number; TxnStatus?: string }> } };
    const row = result.QueryResponse?.Invoice?.[0];
    return row ? {
      external_id: row.Id,
      invoice_number: row.DocNumber,
      status: row.TxnStatus || (row.Balance === 0 ? "Paid" : "Open"),
    } : null;
  }

  private async taxCodes(accessToken: string, organisationId: string): Promise<Array<{ id: string; rate: number }>> {
    const codes = await this.request(
      organisationId,
      accessToken,
      `/query?query=${encodeURIComponent("select * from TaxCode where Active = true maxresults 100")}`,
    ) as { QueryResponse?: { TaxCode?: Array<{
      Id: string;
      SalesTaxRateList?: { TaxRateDetail?: Array<{ TaxRateRef?: { value?: string } }> };
    }> } };
    // Purchase-only codes have no sales rates and must not be mistaken for 0%.
    const salesCodes = (codes.QueryResponse?.TaxCode || [])
      .filter((code) => code.SalesTaxRateList?.TaxRateDetail?.length);
    if (salesCodes.length === 0) return [];
    const rates = await this.request(
      organisationId,
      accessToken,
      `/query?query=${encodeURIComponent("select * from TaxRate maxresults 1000")}`,
    ) as { QueryResponse?: { TaxRate?: Array<{ Id: string; RateValue: number }> } };
    const rateMap = new Map((rates.QueryResponse?.TaxRate || []).map((rate) => [rate.Id, Number(rate.RateValue)]));
    return salesCodes.flatMap((code) => {
      const values = code.SalesTaxRateList!.TaxRateDetail!.map((detail) => rateMap.get(String(detail.TaxRateRef?.value)));
      if (values.some((value) => value === undefined)) return [];
      return [{ id: code.Id, rate: values.reduce<number>((sum, value) => sum + value!, 0) }];
    });
  }

  async revokeToken(token: string): Promise<void> {
    const response = await fetch("https://developer.api.intuit.com/v2/oauth2/tokens/revoke", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Basic ${Buffer.from(`${this.clientId}:${this.clientSecret}`).toString("base64")}`,
      },
      body: JSON.stringify({ token }),
    });
    if (!response.ok && response.status !== 400) {
      throw new Error(`QuickBooks token revocation failed (${response.status}).`);
    }
  }

  private async ensureServiceItem(accessToken: string, organisationId: string): Promise<{ Id: string; Name: string }> {
    const existing = await this.request(
      organisationId,
      accessToken,
      `/query?query=${encodeURIComponent("select * from Item where Type = 'Service' and Name = 'TradeWorkDesk Service' maxresults 1")}`,
    ) as { QueryResponse?: { Item?: Array<{ Id: string; Name: string }> } };
    if (existing.QueryResponse?.Item?.[0]) return existing.QueryResponse.Item[0];
    const accounts = await this.request(
      organisationId,
      accessToken,
      `/query?query=${encodeURIComponent("select * from Account where AccountType = 'Income' maxresults 20")}`,
    ) as { QueryResponse?: { Account?: Array<{ Id: string; Name: string; Active?: boolean }> } };
    const incomeAccount = accounts.QueryResponse?.Account?.find((account) => account.Active !== false);
    if (!incomeAccount) throw new Error("No active income account was found in QuickBooks. Add a sales/income account and try again.");
    const created = await this.request(organisationId, accessToken, "/item", {
      method: "POST",
      body: JSON.stringify({
        Name: "TradeWorkDesk Service",
        Type: "Service",
        IncomeAccountRef: { value: incomeAccount.Id, name: incomeAccount.Name },
      }),
    }) as { Item?: { Id: string; Name: string } };
    if (!created.Item) throw new Error("QuickBooks could not create the TradeWorkDesk Service item.");
    return created.Item;
  }

  private async tokenRequest(body: Record<string, string>): Promise<AccountingTokens> {
    const response = await fetch("https://oauth.platform.intuit.com/oauth2/v1/tokens/bearer", {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        Accept: "application/json",
        Authorization: `Basic ${Buffer.from(`${this.clientId}:${this.clientSecret}`).toString("base64")}`,
      },
      body: new URLSearchParams(body),
    });
    const data = await response.json() as Record<string, unknown>;
    if (!response.ok || !data.access_token) {
      throw new Error(`QuickBooks OAuth error: ${String(data.error_description || data.error || response.status)}`);
    }
    return {
      access_token: String(data.access_token),
      refresh_token: String(data.refresh_token || body.refresh_token || ""),
      token_expires_at: new Date(Date.now() + Number(data.expires_in || 3600) * 1000),
    };
  }

  private async request(organisationId: string, accessToken: string, path: string, init?: RequestInit): Promise<unknown> {
    const response = await fetch(`https://quickbooks.api.intuit.com/v3/company/${organisationId}${path}`, {
      ...init,
      headers: {
        Authorization: `Bearer ${accessToken}`,
        Accept: "application/json",
        "Content-Type": "application/json",
        ...init?.headers,
      },
    });
    const data = await response.json();
    if (!response.ok) {
      const fault = (data as { Fault?: { Error?: Array<{ Message?: string; Detail?: string }> } }).Fault?.Error?.[0];
      throw new Error(`QuickBooks API error (${response.status}): ${fault?.Detail || fault?.Message || JSON.stringify(data)}`);
    }
    return data;
  }
}
