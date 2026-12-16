import test from "node:test";
import assert from "node:assert/strict";
import { amountsIn, decide } from "../src/rules.js";

test("[RULES] amounts in minor units: $12.50, £5, 9.99 USD, 7 euros; duplicates once", () => {
  assert.deepEqual(amountsIn("refund $12.50"), [1250]);
  assert.deepEqual(amountsIn("£5 please"), [500]);
  assert.deepEqual(amountsIn("9.99 USD"), [999]);
  assert.deepEqual(amountsIn("7 euros"), [700]);
  assert.deepEqual(amountsIn("$3 and again $3"), [300]);
  assert.deepEqual(amountsIn("order 12345, two items"), []);
  assert.deepEqual(amountsIn("Refund $20. Then $60, or $7.25."), [2000, 6000, 725], "an amount before punctuation is still read");
});

test("[RULES] [CAP] boundaries: exactly the remaining amount is refunded; one minor unit more is not", () => {
  assert.deepEqual(decide("refund $10", 1000), { action: "refund", amount: 1000, full: true });
  assert.equal(decide("refund $10.01", 1000).action, "too_much");
  assert.equal(decide("refund $10", 0).action, "nothing_left");
  assert.equal(decide("refund $10", undefined).action, "unknown_remaining");
  assert.equal(decide("where is my parcel", 1000).action, "no_refund");
  assert.deepEqual(decide("full refund please", 1234), { action: "refund", amount: 1234, full: true });
  assert.equal(decide("refund please", 1234).action, "ask");
});
