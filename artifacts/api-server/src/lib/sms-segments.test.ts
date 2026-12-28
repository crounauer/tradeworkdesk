import assert from "node:assert/strict";
import test from "node:test";
import { countSmsSegments, isUkMobileNumber } from "./sms-segments";

test("SMS segments follow GSM and Unicode boundaries", () => {
  assert.equal(countSmsSegments("A".repeat(160)), 1);
  assert.equal(countSmsSegments("A".repeat(161)), 2);
  assert.equal(countSmsSegments("A".repeat(306)), 2);
  assert.equal(countSmsSegments("A".repeat(307)), 3);
  assert.equal(countSmsSegments("🙂".repeat(70)), 1);
  assert.equal(countSmsSegments("🙂".repeat(71)), 2);
});

test("GSM extension characters consume two code units", () => {
  assert.equal(countSmsSegments("^".repeat(80)), 1);
  assert.equal(countSmsSegments("^".repeat(81)), 2);
  assert.equal(countSmsSegments("€".repeat(77)), 1);
  assert.equal(countSmsSegments("€".repeat(81)), 2);
});

test("SMS accepts only UK mobile numbers", () => {
  assert.equal(isUkMobileNumber("07700 900 000"), true);
  assert.equal(isUkMobileNumber("+447700900000"), true);
  assert.equal(isUkMobileNumber("+15551234567"), false);
});

