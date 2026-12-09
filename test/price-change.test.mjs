import assert from "node:assert/strict";
import { test } from "node:test";
import { priceChangeLabel } from "../public/price-change.js";

test("price change label distinguishes rolling 24h data from daily closes", () => {
  assert.equal(priceChangeLabel("deepest-pool"), "Rolling 24h price change (pool)");
  assert.equal(priceChangeLabel("ohlcv-daily-close"), "Approx. daily change (daily closes)");
  assert.equal(priceChangeLabel(null), "Price change");
});
