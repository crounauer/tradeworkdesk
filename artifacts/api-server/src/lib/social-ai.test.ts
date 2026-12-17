import test from "node:test";
import assert from "node:assert/strict";
import { normalizePostSuggestions, type SuggestionItem } from "./social-ai";

const items: SuggestionItem[] = [
  {
    entityType: "product",
    entityId: "page-invoicing",
    title: "Invoicing software",
  },
];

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
