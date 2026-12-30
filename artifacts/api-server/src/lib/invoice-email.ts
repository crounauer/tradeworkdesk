/**
 * invoice-email.ts
 * Send invoice / quote PDFs to customers via email, following the same
 * pattern used by sendJobFormsEmail() in email.ts.
 */
import { applyTemplateVariables, getTemplateOverride, getTenantEmailFailureMessage, notifyEmailDeliveryFailure, renderEmailButton, renderTemplateBodyHtml, sendAdminCcCopy, sendResendEmailWithRetry, writeTenantEmailAudit, type EmailCompanyDetails } from "./email";
const DEFAULT_FROM_NAME = "TradeWorkDesk";
const PLATFORM_INVOICE_FROM_EMAIL = (process.env.INVOICE_FROM_EMAIL || "invoices@mail.tradeworkdesk.co.uk").trim().toLowerCase();
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function buildPlatformInvoiceFrom(company?: EmailCompanyDetails): string {
  const tenantName = String(company?.email_from_name || company?.name || company?.trading_name || "").trim();
  const displayName = tenantName ? `${tenantName} via ${DEFAULT_FROM_NAME}` : DEFAULT_FROM_NAME;
  return `${displayName} <${PLATFORM_INVOICE_FROM_EMAIL}>`;
}

function escHtml(v: string | null | undefined): string {
  return String(v ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function formatCurrency(currency: string, amount: number): string {
  return new Intl.NumberFormat("en-GB", {
    style: "currency",
    currency: currency.toUpperCase(),
  }).format(amount);
}

function normalizeAdditionalRecipients(
  extra: string[] | null | undefined,
  to: string,
  replyTo?: string,
): string[] {
  const blacklist = new Set([to.toLowerCase(), (replyTo || "").toLowerCase()]);
  return Array.from(
    new Set(
      (extra || [])
        .map((email) => String(email).trim().toLowerCase())
        .filter((email) => email && EMAIL_RE.test(email) && !blacklist.has(email)),
    ),
  );
}

export async function sendInvoiceDocumentEmail(opts: {
  tenantId?: string;
  to: string;
  type: "invoice" | "quote";
  invoiceNumber: string;
  customerName: string;
  total: number;
  amountPaid?: number | null;
  balanceDue?: number | null;
  currency: string;
  dueDate?: string | null;
  paymentTermsDays?: number | null;
  expiryDate?: string | null;
  worksOrder?: string | null;
  customerNotes?: string | null;
  additionalText?: string | null;
  bankDetails?: string | null;
  pdfBuffer: Buffer;
  company?: EmailCompanyDetails;
  acceptQuoteUrl?: string | null;
  portalUrl?: string | null;
  hasPaymentProvider?: boolean;
  payInvoiceUrl?: string | null;
  extraCc?: string[] | null;
}): Promise<void> {

  const toEmail = String(opts.to || "").trim().toLowerCase();
  if (!EMAIL_RE.test(toEmail)) {
    await notifyEmailDeliveryFailure({
      to: toEmail || String(opts.to || ""),
      subject: `${opts.type === "quote" ? "Quotation" : "Invoice"} ${opts.invoiceNumber}`,
      reason: "invalid recipient email format",
    });
    await writeTenantEmailAudit({
      tenantId: opts.tenantId,
      status: "failed",
      emailType: opts.type === "quote" ? "quote" : "invoice",
      to: toEmail || String(opts.to || ""),
      subject: `${opts.type === "quote" ? "Quotation" : "Invoice"} ${opts.invoiceNumber}`,
      errorMessage: "invalid recipient email format",
      failureCategory: "recipient",
    });
    throw new Error(getTenantEmailFailureMessage("invalid recipient email format"));
  }

  const { type, invoiceNumber, customerName, total, currency } = opts;
  const isQuote = type === "quote";
  const label = isQuote ? "Quotation" : "Invoice";
  const companyName = opts.company?.name || opts.company?.trading_name || "Your Service Provider";
  const FROM = buildPlatformInvoiceFrom(opts.company);
  const balanceDue = opts.balanceDue != null ? Math.max(0, Number(opts.balanceDue)) : total;
  const formattedTotal = formatCurrency(currency, balanceDue);
  const templateOverride = getTemplateOverride(opts.company, "invoice_document");
  const templateVariables = {
    customer_name: customerName,
    company_name: companyName,
    document_type: label,
    document_number: invoiceNumber,
    total: formattedTotal,
    balance_due: formattedTotal,
    due_date: opts.dueDate || "Due on receipt",
  };

  let dateInfo = "";
  if (!isQuote) {
    if (opts.dueDate) {
      const d = new Date(opts.dueDate);
      if (!isNaN(d.getTime())) {
        dateInfo = `<p><strong>Payment due:</strong> ${d.toLocaleDateString("en-GB", { day: "2-digit", month: "long", year: "numeric" })}</p>`;
      }
    } else if (opts.paymentTermsDays != null && opts.paymentTermsDays > 0) {
      dateInfo = `<p><strong>Payment terms:</strong> Net ${opts.paymentTermsDays} days</p>`;
    } else {
      dateInfo = `<p><strong>Payment terms:</strong> Due on Receipt</p>`;
    }
  } else if (opts.expiryDate) {
    const d = new Date(opts.expiryDate);
    if (!isNaN(d.getTime())) {
      dateInfo = `<p><strong>Valid until:</strong> ${d.toLocaleDateString("en-GB", { day: "2-digit", month: "long", year: "numeric" })}</p>`;
    }
  }

  if (isQuote && opts.paymentTermsDays != null && opts.paymentTermsDays > 0) {
    dateInfo += `<p><strong>Payment terms:</strong> Net ${opts.paymentTermsDays} days</p>`;
  }

  const customerNotesHtml = opts.customerNotes
    ? `<div style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:8px;padding:16px;margin:16px 0;">
        <p style="margin:0;font-size:14px;color:#334155;">${escHtml(opts.customerNotes).replace(/\n/g, "<br/>")}</p>
       </div>`
    : "";

  const additionalTextHtml = opts.additionalText
    ? `<div style="background:#fff7ed;border:1px solid #fed7aa;border-radius:8px;padding:16px;margin:16px 0;">
        <p style="margin:0 0 6px;font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:0.05em;color:#9a3412;">Additional Terms</p>
        <p style="margin:0;font-size:14px;color:#7c2d12;">${escHtml(opts.additionalText).replace(/\n/g, "<br/>")}</p>
       </div>`
    : "";

  const worksOrderHtml = opts.worksOrder
    ? `<div style="background:#f0fdf4;border-left:4px solid #4b9464;padding:12px 16px;margin:16px 0;border-radius:0 8px 8px 0;">
        <p style="margin:0 0 4px;font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:0.05em;color:#4b9464;">Works Order</p>
        <p style="margin:0;font-size:14px;color:#1e293b;">${escHtml(opts.worksOrder).replace(/\n/g, "<br/>")}</p>
       </div>`
    : "";

  const bankDetailsHtml = opts.bankDetails
    ? `<div style="background:#f0fdf4;border:1px solid #bbf7d0;border-radius:8px;padding:16px;margin:16px 0;">
        <p style="margin:0 0 8px;font-size:13px;font-weight:700;color:#166534;">${isQuote ? "Deposit Payment Details" : "Payment Details"}</p>
        <p style="margin:0;font-size:13px;color:#166534;white-space:pre-line;">${escHtml(opts.bankDetails)}</p>
       </div>`
    : "";

  const footerLinksHtml = (() => {
    const links: string[] = [];
    if (opts.company?.rates_url) {
      links.push(`<a href="${escHtml(opts.company.rates_url)}" style="color:#006b57;text-decoration:none;" target="_blank">Pricing &amp; Rates</a>`);
    }
    if (opts.company?.trading_terms_url) {
      links.push(`<a href="${escHtml(opts.company.trading_terms_url)}" style="color:#006b57;text-decoration:none;" target="_blank">Trading Terms</a>`);
    }
    return links.length ? `<p style="margin:0 0 8px;">${links.join('<span style="margin:0 8px;color:#cbd5e1;">|</span>')}</p>` : "";
  })();

  const defaultSubject = `${label} ${invoiceNumber} from ${companyName} — ${formattedTotal}`;
  const subject = templateOverride?.subject?.trim()
    ? applyTemplateVariables(templateOverride.subject, templateVariables).replace(/\s+/g, " ").trim()
    : defaultSubject;
  const defaultIntro = `Dear ${customerName},\n\nPlease find your ${isQuote ? "quotation" : "invoice"} attached. ${isQuote ? "We hope this quote meets your requirements." : opts.hasPaymentProvider ? "You can pay online or by bank transfer - whichever is easiest for you." : "Please review the attached invoice and use the bank transfer details below to make payment."}`;
  const templateIntroHtml = renderTemplateBodyHtml(applyTemplateVariables(templateOverride?.body?.trim() || defaultIntro, templateVariables));

  const logoHtml = opts.company?.logo_url
    ? `<div style="background:#fff;display:inline-block;padding:8px 14px;border-radius:6px;margin-bottom:12px;">
        <img src="${escHtml(opts.company.logo_url)}" alt="${escHtml(companyName)}" style="max-height:48px;max-width:160px;display:block;" />
       </div>`
    : "";

  const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escHtml(subject)}</title>
  <style>
    body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; background: #f8fafc; margin: 0; padding: 0; }
    .wrapper { max-width: 600px; margin: 40px auto; background: #fff; border-radius: 12px; overflow: hidden; box-shadow: 0 1px 4px rgba(0,0,0,.08); }
    .header { background: #102b2b; padding: 24px 32px; color: #fff; }
    .body { padding: 32px; color: #1e293b; line-height: 1.6; }
    .footer { padding: 20px 32px; background: #f1f5f9; font-size: 12px; color: #64748b; text-align: center; }
    .divider { border: none; border-top: 1px solid #e2e8f0; margin: 20px 0; }
    .info-box { background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 8px; padding: 16px; margin: 16px 0; }
  </style>
</head>
<body>
  <div class="wrapper">
    <div class="header">
      ${logoHtml}
      <div style="font-size:22px;font-weight:800;letter-spacing:-.4px;">${escHtml(companyName)}</div>
    </div>
    <div class="body">
      <h2 style="margin-top:0;">${escHtml(label)} ${escHtml(invoiceNumber)}</h2>
      ${templateIntroHtml}
      <div class="info-box">
        <p style="margin:0 0 4px;"><strong>${label} number:</strong> ${escHtml(invoiceNumber)}</p>
        <p style="margin:0 0 4px;"><strong>${isQuote ? "Amount" : "Balance due"}:</strong> ${escHtml(formattedTotal)}</p>
        ${!isQuote && opts.amountPaid != null && Number(opts.amountPaid) > 0 ? `<p style="margin:0 0 4px;"><strong>Paid to date:</strong> ${escHtml(formatCurrency(currency, Number(opts.amountPaid)))}</p>` : ""}
        ${dateInfo}
      </div>
      ${worksOrderHtml}
      ${additionalTextHtml}
      ${customerNotesHtml}
      ${isQuote && opts.acceptQuoteUrl ? `
      <div style="background:#ecfdf5;border:1px solid #a7f3d0;border-radius:10px;padding:20px 24px;margin:20px 0;">
        <p style="margin:0 0 6px;font-size:15px;font-weight:700;color:#065f46;">Accept this quote</p>
        <p style="margin:0 0 16px;font-size:13px;color:#334155;">Click below to accept the quotation and confirm the booking.</p>
        ${renderEmailButton(opts.acceptQuoteUrl, "Accept Quote", "success")}
      </div>` : ""}
      ${isQuote && opts.portalUrl ? `
      <div style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:10px;padding:16px 20px;margin:20px 0;">
        <p style="margin:0 0 10px;font-size:14px;font-weight:700;color:#334155;">Want to view your quotes, jobs and invoices?</p>
        <a href="${escHtml(opts.portalUrl)}" style="color:#006b57;font-weight:700;text-decoration:none;">Open Customer Portal</a>
      </div>` : ""}
      ${!isQuote && opts.payInvoiceUrl ? `
      <div style="background:#eef8f4;border:1px solid #b9ebd5;border-radius:10px;padding:20px 24px;margin:20px 0;">
        <p style="margin:0 0 6px;font-size:15px;font-weight:700;color:#1e40af;">Pay Online (quickest)</p>
        <p style="margin:0 0 16px;font-size:13px;color:#334155;">Pay ${escHtml(formattedTotal)} securely by card. No account or login needed.</p>
        ${renderEmailButton(opts.payInvoiceUrl, "Pay by Card")}
        ${opts.portalUrl ? `<p style="margin:12px 0 0;font-size:13px;"><a href="${escHtml(opts.portalUrl)}" style="color:#006b57;font-weight:700;text-decoration:none;">Open Customer Portal</a></p>` : ""}
      </div>` : !isQuote && opts.portalUrl ? opts.hasPaymentProvider ? `
      <div style="background:#eef8f4;border:1px solid #b9ebd5;border-radius:10px;padding:20px 24px;margin:20px 0;">
        <p style="margin:0 0 6px;font-size:15px;font-weight:700;color:#1e40af;">Pay Online (quickest)</p>
        <p style="margin:0 0 16px;font-size:13px;color:#334155;">Log in to your customer portal to pay by card or bank transfer.</p>
        ${renderEmailButton(opts.portalUrl, "Pay Online Now")}
      </div>` : `
      <div style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:10px;padding:20px 24px;margin:20px 0;">
        <p style="margin:0 0 6px;font-size:15px;font-weight:700;color:#334155;">View Invoice Online</p>
        <p style="margin:0 0 16px;font-size:13px;color:#64748b;">Log in to your customer portal to view your invoice and service history.</p>
        ${renderEmailButton(opts.portalUrl, "View Invoice", "neutral")}
      </div>` : ""}
      ${bankDetailsHtml ? `<p style="margin:16px 0 8px;font-size:14px;color:#475569;"><strong>${isQuote ? "Pay your deposit" : (opts.hasPaymentProvider ? "Or pay" : "Pay")} by bank transfer</strong> using the details below:</p>${bankDetailsHtml}` : ""}
      <p>If you have any questions, please don't hesitate to get in touch.</p>
      <hr class="divider"/>
      <p style="font-size:13px;color:#64748b;">Kind regards,<br/><strong>${escHtml(companyName)}</strong></p>
    </div>
    <div class="footer">
      ${footerLinksHtml}
      <p style="margin:8px 0 0;">If this message lands in your spam folder, move it to your inbox and add <strong>${escHtml(PLATFORM_INVOICE_FROM_EMAIL)}</strong> to your contacts.</p>
    </div>
  </div>
</body>
</html>`;

  const filename = `${label.toLowerCase()}-${invoiceNumber}.pdf`;
  const replyToCandidate = String(opts.company?.email_reply_to || opts.company?.email || "").trim().toLowerCase();
  const replyTo = EMAIL_RE.test(replyToCandidate) ? replyToCandidate : undefined;
  const cc = normalizeAdditionalRecipients(opts.company?.notification_emails, toEmail, replyTo);

  const sendOpts = {
    from: FROM,
    to: [toEmail],
    ...(cc.length > 0 ? { cc } : {}),
    subject,
    html,
    attachments: [{ filename, content: opts.pdfBuffer }],
  } as any;
  if (replyTo) sendOpts.replyTo = replyTo;

  try {
    const sendResult = await sendResendEmailWithRetry(sendOpts);
    await writeTenantEmailAudit({
      tenantId: opts.tenantId,
      status: "accepted",
      emailType: isQuote ? "quote" : "invoice",
      to: toEmail,
      subject,
      from: FROM,
      replyTo,
      providerMessageId: sendResult.messageId,
      retryCount: Math.max(0, sendResult.attempts - 1),
      metadata: { invoiceNumber },
    });
    await sendAdminCcCopy({
      extraCc: opts.extraCc,
      to: toEmail,
      subject,
      html,
      from: FROM,
      replyTo,
      tenantId: opts.tenantId,
      emailType: isQuote ? "quote" : "invoice",
      attachments: [{ filename, content: opts.pdfBuffer }],
    });
  } catch (sendErr) {
    const reason = sendErr instanceof Error ? sendErr.message : String(sendErr);
    console.error(`[invoice-email] Failed to send ${label.toLowerCase()} to ${toEmail}:`, reason);
    await notifyEmailDeliveryFailure({
      to: toEmail,
      subject,
      reason,
      from: FROM,
      replyTo,
    });
    await writeTenantEmailAudit({
      tenantId: opts.tenantId,
      status: "failed",
      emailType: isQuote ? "quote" : "invoice",
      to: toEmail,
      subject,
      from: FROM,
      replyTo,
      errorMessage: reason,
      metadata: { invoiceNumber },
    });
    throw new Error(getTenantEmailFailureMessage(reason));
  }
}

export async function sendPaymentReceiptEmail(opts: {
  tenantId?: string;
  to: string;
  invoiceNumber: string;
  customerName: string;
  paidAmount: number;
  currency: string;
  paymentMethod?: string | null;
  pdfBuffer: Buffer;
  company?: EmailCompanyDetails;
}): Promise<void> {

  const companyName = opts.company?.name || opts.company?.trading_name || "Your Service Provider";
  const FROM = buildPlatformInvoiceFrom(opts.company);
  const formattedAmount = formatCurrency(opts.currency, opts.paidAmount);
  const subject = `Payment received — Invoice ${opts.invoiceNumber} (${formattedAmount})`;

  const methodLabel = (() => {
    switch ((opts.paymentMethod || "").toLowerCase()) {
      case "paypal": return "PayPal";
      case "bank_transfer": return "Open Banking";
      case "card": return "card";
      case "gocardless": return "GoCardless";
      default: return opts.paymentMethod || "online";
    }
  })();

  const logoHtml = opts.company?.logo_url
    ? `<div style="background:#fff;display:inline-block;padding:8px 14px;border-radius:6px;margin-bottom:12px;">
        <img src="${escHtml(opts.company.logo_url)}" alt="${escHtml(companyName)}" style="max-height:48px;max-width:160px;display:block;" />
       </div>`
    : "";

  const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escHtml(subject)}</title>
  <style>
    body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; background: #f8fafc; margin: 0; padding: 0; }
    .wrapper { max-width: 600px; margin: 40px auto; background: #fff; border-radius: 12px; overflow: hidden; box-shadow: 0 1px 4px rgba(0,0,0,.08); }
    .header { background: #102b2b; padding: 24px 32px; color: #fff; }
    .body { padding: 32px; color: #1e293b; line-height: 1.6; }
    .footer { padding: 20px 32px; background: #f1f5f9; font-size: 12px; color: #64748b; text-align: center; }
    .divider { border: none; border-top: 1px solid #e2e8f0; margin: 20px 0; }
    .info-box { background: #f0fdf4; border: 1px solid #bbf7d0; border-radius: 8px; padding: 16px; margin: 16px 0; }
  </style>
</head>
<body>
  <div class="wrapper">
    <div class="header">
      ${logoHtml}
      <div style="font-size:22px;font-weight:800;letter-spacing:-.4px;">${escHtml(companyName)}</div>
    </div>
    <div class="body">
      <h2 style="margin-top:0;color:#166534;">&#10003; Payment Received</h2>
      <p>Dear ${escHtml(opts.customerName)},</p>
      <p>Thank you — we've received your payment. A copy of your invoice is attached for your records.</p>
      <div class="info-box">
        <p style="margin:0 0 4px;"><strong>Invoice number:</strong> ${escHtml(opts.invoiceNumber)}</p>
        <p style="margin:0 0 4px;"><strong>Amount paid:</strong> ${escHtml(formattedAmount)}</p>
        <p style="margin:0;"><strong>Payment method:</strong> ${escHtml(methodLabel)}</p>
      </div>
      <p>If you have any questions about this payment, please don't hesitate to get in touch.</p>
      <hr class="divider"/>
      <p style="font-size:13px;color:#64748b;">Kind regards,<br/><strong>${escHtml(companyName)}</strong></p>
    </div>
    <div class="footer">
      <p style="margin:0;">If this message lands in your spam folder, move it to your inbox and add <strong>${escHtml(PLATFORM_INVOICE_FROM_EMAIL)}</strong> to your contacts.</p>
    </div>
  </div>
</body>
</html>`;

  const sendOpts = {
    from: FROM,
    to: [opts.to],
    ...(normalizeAdditionalRecipients(opts.company?.notification_emails, opts.to, opts.company?.email_reply_to || opts.company?.email || undefined).length > 0
      ? { cc: normalizeAdditionalRecipients(opts.company?.notification_emails, opts.to, opts.company?.email_reply_to || opts.company?.email || undefined) }
      : {}),
    subject,
    html,
    attachments: [{ filename: `invoice-${opts.invoiceNumber}.pdf`, content: opts.pdfBuffer }],
  } as any;
  if (opts.company?.email_reply_to || opts.company?.email) sendOpts.replyTo = opts.company.email_reply_to || opts.company.email;

  try {
    const sendResult = await sendResendEmailWithRetry(sendOpts);
    await writeTenantEmailAudit({
      tenantId: opts.tenantId,
      status: "accepted",
      emailType: "invoice_receipt",
      to: opts.to,
      subject,
      from: FROM,
      replyTo: opts.company?.email_reply_to || opts.company?.email || undefined,
      providerMessageId: sendResult.messageId,
      retryCount: Math.max(0, sendResult.attempts - 1),
      metadata: { invoiceNumber: opts.invoiceNumber },
    });
  } catch (sendErr) {
    const reason = sendErr instanceof Error ? sendErr.message : String(sendErr);
    console.error(`[invoice-email] Failed to send receipt email to ${opts.to}:`, reason);
    await notifyEmailDeliveryFailure({
      to: opts.to,
      subject,
      reason,
      from: FROM,
      replyTo: opts.company?.email_reply_to || opts.company?.email || undefined,
    });
    await writeTenantEmailAudit({
      tenantId: opts.tenantId,
      status: "failed",
      emailType: "invoice_receipt",
      to: opts.to,
      subject,
      from: FROM,
      replyTo: opts.company?.email_reply_to || opts.company?.email || undefined,
      errorMessage: reason,
      metadata: { invoiceNumber: opts.invoiceNumber },
    });
    throw new Error(getTenantEmailFailureMessage(reason));
  }
}

export async function sendInvoiceReminderEmail(opts: {
  tenantId?: string;
  to: string;
  invoiceNumber: string;
  customerName: string;
  balanceDue: number;
  currency: string;
  dueDate?: string | null;
  pdfBuffer?: Buffer | null;
  company?: EmailCompanyDetails;
  portalUrl?: string | null;
  payInvoiceUrl?: string | null;
  extraCc?: string[] | null;
}): Promise<void> {
  const toEmail = String(opts.to || "").trim().toLowerCase();
  if (!EMAIL_RE.test(toEmail)) {
    await notifyEmailDeliveryFailure({
      to: toEmail || String(opts.to || ""),
      subject: `Payment reminder — Invoice ${opts.invoiceNumber}`,
      reason: "invalid recipient email format",
    });
    await writeTenantEmailAudit({
      tenantId: opts.tenantId,
      status: "failed",
      emailType: "invoice_reminder",
      to: toEmail || String(opts.to || ""),
      subject: `Payment reminder — Invoice ${opts.invoiceNumber}`,
      errorMessage: "invalid recipient email format",
      failureCategory: "recipient",
    });
    throw new Error(getTenantEmailFailureMessage("invalid recipient email format"));
  }

  const companyName = opts.company?.name || opts.company?.trading_name || "Your Service Provider";
  const FROM = buildPlatformInvoiceFrom(opts.company);
  const formattedBalance = formatCurrency(opts.currency, opts.balanceDue);
  const templateOverride = getTemplateOverride(opts.company, "invoice_reminder");
  const templateVariables = {
    customer_name: opts.customerName,
    company_name: companyName,
    document_number: opts.invoiceNumber,
    balance_due: formattedBalance,
    due_date: opts.dueDate || "Due on receipt",
  };

  const defaultSubject = `Payment reminder — Invoice ${opts.invoiceNumber} (${formattedBalance})`;
  const subject = templateOverride?.subject?.trim()
    ? applyTemplateVariables(templateOverride.subject, templateVariables).replace(/\s+/g, " ").trim()
    : defaultSubject;
  const defaultBody = `Dear ${opts.customerName},\n\nThis is a friendly reminder that Invoice ${opts.invoiceNumber} for ${formattedBalance} remains unpaid.\n\nPlease arrange payment at your earliest convenience.`;
  const bodyHtml = renderTemplateBodyHtml(applyTemplateVariables(templateOverride?.body?.trim() || defaultBody, templateVariables));

  const logoHtml = opts.company?.logo_url
    ? `<div style="background:#fff;display:inline-block;padding:8px 14px;border-radius:6px;margin-bottom:12px;">
        <img src="${escHtml(opts.company.logo_url)}" alt="${escHtml(companyName)}" style="max-height:48px;max-width:160px;display:block;" />
       </div>`
    : "";

  const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escHtml(subject)}</title>
  <style>
    body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; background: #f8fafc; margin: 0; padding: 0; }
    .wrapper { max-width: 600px; margin: 40px auto; background: #fff; border-radius: 12px; overflow: hidden; box-shadow: 0 1px 4px rgba(0,0,0,.08); }
    .header { background: #102b2b; padding: 24px 32px; color: #fff; }
    .body { padding: 32px; color: #1e293b; line-height: 1.6; }
    .footer { padding: 20px 32px; background: #f1f5f9; font-size: 12px; color: #64748b; text-align: center; }
    .divider { border: none; border-top: 1px solid #e2e8f0; margin: 20px 0; }
    .info-box { background: #fffbeb; border: 1px solid #fde68a; border-radius: 8px; padding: 16px; margin: 16px 0; }
  </style>
</head>
<body>
  <div class="wrapper">
    <div class="header">
      ${logoHtml}
      <div style="font-size:22px;font-weight:800;letter-spacing:-.4px;">${escHtml(companyName)}</div>
    </div>
    <div class="body">
      <h2 style="margin-top:0;">Payment Reminder</h2>
      ${bodyHtml}
      <div class="info-box">
        <p style="margin:0 0 4px;"><strong>Invoice number:</strong> ${escHtml(opts.invoiceNumber)}</p>
        <p style="margin:0 0 4px;"><strong>Balance due:</strong> ${escHtml(formattedBalance)}</p>
        <p style="margin:0;"><strong>Due date:</strong> ${escHtml(opts.dueDate || "Due on receipt")}</p>
      </div>
      ${opts.payInvoiceUrl || opts.portalUrl ? `
      <div style="background:#eef8f4;border:1px solid #b9ebd5;border-radius:10px;padding:20px 24px;margin:20px 0;">
        <p style="margin:0 0 6px;font-size:15px;font-weight:700;color:#1e40af;">Pay Online</p>
        ${opts.payInvoiceUrl
          ? `<p style="margin:0 0 16px;font-size:13px;color:#334155;">Pay securely by card. No account or login needed.</p>${renderEmailButton(opts.payInvoiceUrl, "Pay by Card")}`
          : renderEmailButton(opts.portalUrl!, "Pay Online Now")}
      </div>` : ""}
      <p>If you have already made this payment, please disregard this email.</p>
      <hr class="divider"/>
      <p style="font-size:13px;color:#64748b;">Kind regards,<br/><strong>${escHtml(companyName)}</strong></p>
    </div>
    <div class="footer">
      <p style="margin:0;">If this message lands in your spam folder, move it to your inbox and add <strong>${escHtml(PLATFORM_INVOICE_FROM_EMAIL)}</strong> to your contacts.</p>
    </div>
  </div>
</body>
</html>`;

  const replyToCandidate = String(opts.company?.email_reply_to || opts.company?.email || "").trim().toLowerCase();
  const replyTo = EMAIL_RE.test(replyToCandidate) ? replyToCandidate : undefined;
  const cc = normalizeAdditionalRecipients(opts.company?.notification_emails, toEmail, replyTo);

  const sendOpts = {
    from: FROM,
    to: [toEmail],
    ...(cc.length > 0 ? { cc } : {}),
    subject,
    html,
    ...(opts.pdfBuffer ? { attachments: [{ filename: `invoice-${opts.invoiceNumber}.pdf`, content: opts.pdfBuffer }] } : {}),
  } as any;
  if (replyTo) sendOpts.replyTo = replyTo;

  try {
    const sendResult = await sendResendEmailWithRetry(sendOpts);
    await writeTenantEmailAudit({
      tenantId: opts.tenantId,
      status: "accepted",
      emailType: "invoice_reminder",
      to: toEmail,
      subject,
      from: FROM,
      replyTo,
      providerMessageId: sendResult.messageId,
      retryCount: Math.max(0, sendResult.attempts - 1),
      metadata: { invoiceNumber: opts.invoiceNumber },
    });
    await sendAdminCcCopy({
      extraCc: opts.extraCc,
      to: toEmail,
      subject,
      html,
      from: FROM,
      replyTo,
      tenantId: opts.tenantId,
      emailType: "invoice_reminder",
      ...(opts.pdfBuffer ? { attachments: [{ filename: `invoice-${opts.invoiceNumber}.pdf`, content: opts.pdfBuffer }] } : {}),
    });
  } catch (sendErr) {
    const reason = sendErr instanceof Error ? sendErr.message : String(sendErr);
    console.error(`[invoice-email] Failed to send reminder email to ${toEmail}:`, reason);
    await notifyEmailDeliveryFailure({
      to: toEmail,
      subject,
      reason,
      from: FROM,
      replyTo,
    });
    await writeTenantEmailAudit({
      tenantId: opts.tenantId,
      status: "failed",
      emailType: "invoice_reminder",
      to: toEmail,
      subject,
      from: FROM,
      replyTo,
      errorMessage: reason,
      metadata: { invoiceNumber: opts.invoiceNumber },
    });
    throw new Error(getTenantEmailFailureMessage(reason));
  }
}
