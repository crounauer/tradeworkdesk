import test from "node:test";
import assert from "node:assert/strict";
import {
  allocateSuggestionCreditValues,
  allocateSuggestionCreditShares,
  normalizePlatformAnalyticsFacebookDraft,
  normalizePostSuggestions,
  splitCreditBalance,
  type SuggestionItem,
} from "./social-ai";

const items: SuggestionItem[] = [
  {
    entityType: "product",
    entityId: "page-invoicing",
    title: "Invoicing software",
  },
];

test("splits remaining AI credits between free trial and purchased balances", () => {
  assert.deepEqual(splitCreditBalance(85, 20), {
    trialCreditsRemaining: 65,
    purchasedCreditsRemaining: 20,
  });
  assert.deepEqual(splitCreditBalance(8, 20), {
    trialCreditsRemaining: 0,
    purchasedCreditsRemaining: 8,
  });
});

test("allocates a generation charge across its suggestions without losing credit fractions", () => {
  const shares = allocateSuggestionCreditShares(10, 3);
  assert.deepEqual(shares, [3.34, 3.33, 3.33]);
  assert.equal(shares.reduce((sum, share) => sum + share, 0), 10);
  assert.deepEqual(allocateSuggestionCreditShares(10, 0), []);
});

test("allocates the monetary equivalent across suggestions without losing pennies", () => {
  const values = allocateSuggestionCreditValues(10, 3, 2500, 25);
  assert.deepEqual(values, [0.04, 0.03, 0.03]);
  assert.equal(values.reduce((sum, value) => sum + value, 0), 0.1);
  assert.deepEqual(allocateSuggestionCreditValues(10, 3, 0, 25), []);
});

test("normalizes suggestion metadata from the known source item", () => {
  assert.deepEqual(
    normalizePostSuggestions(
      [{
        entityType: "page-invoicing",
        entityId: "page-invoicing",
        platform: "facebook",
        content: "Send invoices from one place.",
      }],
      items,
      ["facebook"],
    ),
    [{
      entityType: "product",
      entityId: "page-invoicing",
      platform: "facebook",
      content: "Send invoices from one place.",
    }],
  );
});

test("drops suggestions with unknown metadata", () => {
  assert.deepEqual(
    normalizePostSuggestions(
      [
        { entityType: "article", entityId: "missing", platform: "facebook", content: "Post" },
        { entityType: "product", entityId: "page-invoicing", platform: "x", content: "Post" },
        { entityType: "product", entityId: "page-invoicing", platform: "facebook", content: "" },
      ],
      items,
      ["facebook"],
    ),
    [],
  );
});

test("normalizes a platform analytics draft to trusted links and known image candidates", () => {
  assert.deepEqual(
    normalizePlatformAnalyticsFacebookDraft({
      content: "A practical Facebook update",
      rationale: "The pricing page is attracting visitors.",
      linkUrl: "https://www.tradeworkdesk.co.uk/pricing",
      imageAction: "reuse",
      imageCandidateId: "candidate-1",
      imagePrompt: "A clean software workflow",
    }, [{
      id: "candidate-1",
      imageUrl: "https://example.com/image.png",
      content: "Previous update",
    }]),
    {
      content: "A practical Facebook update #TradeWorkDesk #HeatingEngineers",
      rationale: "The pricing page is attracting visitors.",
      linkUrl: "https://www.tradeworkdesk.co.uk/pricing",
      imageAction: "reuse",
      imageCandidateId: "candidate-1",
      imagePrompt: "A clean software workflow",
    },
  );
});

test("falls back to image generation and canonicalises untrusted links", () => {
  const draft = normalizePlatformAnalyticsFacebookDraft({
    content: "A safe draft",
    rationale: "Useful product update.",
    linkUrl: "https://example.com/phishing",
    imageAction: "reuse",
    imageCandidateId: "missing",
    imagePrompt: "A software dashboard",
  }, []);

  assert.equal(draft?.linkUrl, "https://www.tradeworkdesk.co.uk");
  assert.equal(draft?.imageAction, "generate");
  assert.equal(draft?.imageCandidateId, null);
});

test("allows a reusable image without an image generation prompt", () => {
  const draft = normalizePlatformAnalyticsFacebookDraft({
    content: "A safe draft using a previous image",
    rationale: "The existing image still matches the topic.",
    linkUrl: "https://tradeworkdesk.co.uk",
    imageAction: "reuse",
    imageCandidateId: "candidate-1",
    imagePrompt: null,
  }, [{
    id: "candidate-1",
    imageUrl: "https://example.com/image.png",
    content: "Previous update",
  }]);

  assert.equal(draft?.imageAction, "reuse");
  assert.equal(draft?.imageCandidateId, "candidate-1");
  assert.ok(draft?.imagePrompt);
});

test("normalises hashtags to TradeWorkDesk and its target trades", () => {
  const draft = normalizePlatformAnalyticsFacebookDraft({
    content: "Practical job scheduling for #Plumbing, #Efficiency",
    rationale: "Relevant to plumbing businesses.",
    linkUrl: "https://tradeworkdesk.co.uk",
    imageAction: "generate",
    imagePrompt: "A plumbing workflow",
  }, []);

  assert.match(draft?.content || "", /#TradeWorkDesk/);
  assert.match(draft?.content || "", /#Plumbers/);
  assert.doesNotMatch(draft?.content || "", /#Efficiency/);
  assert.equal(draft?.linkUrl, "https://www.tradeworkdesk.co.uk");
});
