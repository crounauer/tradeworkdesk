import test from "node:test";
import assert from "node:assert/strict";

import { baseHtml, getTransactionalSenderEmail, isCcAdminRequested, normalizeAdditionalRecipients, renderEmailButton } from "./email";
import { buildSummaryBody, jobMatchesTargetDate } from "./technician-daily-summary";
import { validateJobEmailSendRequest } from "../routes/jobs";

test("uses a dedicated transactional sender email by default", () => {
  process.env.TRANSACTIONAL_FROM_EMAIL = "notifications@mail.tradeworkdesk.co.uk";
  assert.equal(getTransactionalSenderEmail(), "notifications@mail.tradeworkdesk.co.uk");
});

test("email buttons include Gmail-safe inline text and link styling", () => {
  const html = renderEmailButton("https://example.com/confirm?a=1&b=2", "Confirm Email Address");
  assert.match(html, /color:#ffffff !important/);
  assert.match(html, /background-color:#006b57/);
  assert.match(html, /&amp;/);
  assert.match(html, />Confirm Email Address<\/a>/);
});

test("TradeWorkDesk email buttons open outside the legacy PWA scope", () => {
  const html = renderEmailButton("https://www.tradeworkdesk.co.uk/platform", "Open Platform Admin");
  assert.match(html, /href="https:\/\/tradeworkdesk\.co\.uk\/platform"/);
  assert.doesNotMatch(html, /href="https:\/\/www\.tradeworkdesk\.co\.uk\//);
});

test("shared platform email header uses the current desk brand instead of the legacy flame", () => {
  const html = baseHtml("Brand check", "<p>Hello</p>");
  assert.match(html, /tradeworkdesk-email-mark\.png/);
  assert.match(html, /background:#102b2b/);
  assert.match(html, /Websites and job management for UK trades/);
  assert.doesNotMatch(html, /🔥|Professional Boiler Service Management/);
});

test("allows a message-only customer email with no attachments", () => {
  const result = validateJobEmailSendRequest({
    to: "customer@example.com",
    customer_message: "Please call when you can.",
  });

  assert.deepEqual(result, { ok: true });
});

test("allows an invoice-only customer email and rejects malformed invoice selections", () => {
  assert.deepEqual(validateJobEmailSendRequest({
    to: "customer@example.com",
    invoice_id: "33333333-3333-4333-8333-333333333333",
  }), { ok: true });
  assert.equal(validateJobEmailSendRequest({
    to: "customer@example.com",
    invoice_id: "not-an-invoice-id",
    customer_message: "Invoice attached",
  }).ok, false);
  assert.equal(validateJobEmailSendRequest({
    to: "customer@example.com",
  }).ok, false);
});

test("keeps technician summaries operational and adds spam guidance", () => {
  const body = buildSummaryBody({
    technicianName: "Alex",
    companyName: "North East EcoHeat LTD",
    targetDate: "2026-08-26",
    jobs: [{
      job_ref: "NEE-204",
      scheduled_time: "09:00",
      all_day: false,
      status: "scheduled",
      description: "Annual service check",
      customers: { first_name: "Jamie", last_name: "Smith", business_name: null },
      properties: { address_line1: "14 Market Street", postcode: "NE1 2AB" },
    }],
  });

  assert.match(body, /Your job summary for/);
  assert.match(body, /spam folder/i);
  assert.match(body, /notifications@mail\.tradeworkdesk\.co\.uk/);
  assert.doesNotMatch(body, /notifications@tradeworkdesk\.co\.uk/);
  assert.doesNotMatch(body, /Powered by TradeWorkDesk/i);
});

test("includes all-day jobs scheduled across a date range in the daily summary", () => {
  const job = {
    scheduled_date: "2026-09-15",
    scheduled_end_date: "2026-09-16",
  };

  assert.equal(jobMatchesTargetDate(job, "2026-09-15"), true);
  assert.equal(jobMatchesTargetDate(job, "2026-09-16"), true);
  assert.equal(jobMatchesTargetDate(job, "2026-09-17"), false);
});

test("treats true-like cc_admin values as enabled for admin copy sends", () => {
  assert.equal(isCcAdminRequested(true), true);
  assert.equal(isCcAdminRequested("true"), true);
  assert.equal(isCcAdminRequested("1"), true);
  assert.equal(isCcAdminRequested(1), true);
  assert.equal(isCcAdminRequested(false), false);
  assert.equal(isCcAdminRequested("false"), false);
});

test("independent copies allow the sender's email while notification CC still excludes reply-to", () => {
  const emails = [" Owner@Example.com ", "owner@example.com", "customer@example.com", "invalid"];
  assert.deepEqual(normalizeAdditionalRecipients(emails, "customer@example.com"), ["owner@example.com"]);
  assert.deepEqual(normalizeAdditionalRecipients(emails, "customer@example.com", "owner@example.com"), []);
});
