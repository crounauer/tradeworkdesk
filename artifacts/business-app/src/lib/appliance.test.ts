import assert from "node:assert/strict";
import test from "node:test";
import { hasOilBurnerDetails } from "./appliance";

test("oil boilers and AGAs support burner details", () => {
  assert.equal(hasOilBurnerDetails("oil", "regular"), true);
  assert.equal(hasOilBurnerDetails("oil", "boiler"), true);
  assert.equal(hasOilBurnerDetails("oil", "aga"), true);
});

test("gas appliances and other types do not show oil burner details", () => {
  assert.equal(hasOilBurnerDetails("gas", "regular"), false);
  assert.equal(hasOilBurnerDetails("gas", "aga"), false);
  assert.equal(hasOilBurnerDetails("oil", "fire"), false);
});
