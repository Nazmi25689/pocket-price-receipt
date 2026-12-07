import { test } from "node:test";
import assert from "node:assert/strict";
import {
  buildReceipt,
  estimateTokens,
  evaluateTargetAlert,
  isValidSolanaAddress,
  liquidityBand,
  reserveSharePct,
  validateSpendUsd,
} from "../src/receipt.mjs";

const WSOL = "So11111111111111111111111111111111111111112";

test("address validation accepts real Solana mints", () => {
  assert.equal(isValidSolanaAddress(WSOL), true);
  // System program id: 32 leading "1"s = 32 zero bytes.
  assert.equal(isValidSolanaAddress("11111111111111111111111111111111"), true);
});

test("address validation rejects bad charset, length and byte length", () => {
  assert.equal(isValidSolanaAddress(""), false);
  assert.equal(isValidSolanaAddress("not-an-address"), false);
  assert.equal(isValidSolanaAddress("0OIl" + "1".repeat(40)), false); // non-base58 chars
  assert.equal(isValidSolanaAddress("1111"), false); // too short
  assert.equal(isValidSolanaAddress("1".repeat(45)), false); // too long
  assert.equal(isValidSolanaAddress("z".repeat(44)), false); // decodes to >32 bytes
  assert.equal(isValidSolanaAddress(` ${WSOL}`), false); // whitespace
  assert.equal(isValidSolanaAddress(null), false);
  assert.equal(isValidSolanaAddress(42), false);
});

test("spend validation", () => {
  assert.deepEqual(validateSpendUsd(100), { ok: true, value: 100 });
  assert.equal(validateSpendUsd(0).ok, false);
  assert.equal(validateSpendUsd(-5).ok, false);
  assert.equal(validateSpendUsd(Number.NaN).ok, false);
  assert.equal(validateSpendUsd("100").ok, false);
  assert.equal(validateSpendUsd(1_000_001).ok, false);
  assert.equal(validateSpendUsd(1_000_000).ok, true);
});

test("estimated tokens conversion", () => {
  assert.equal(estimateTokens(100, 2), 50);
  assert.equal(estimateTokens(100, 0.5), 200);
  assert.equal(estimateTokens(100, null), null);
  assert.equal(estimateTokens(100, 0), null);
});

test("reserve share and liquidity bands", () => {
  assert.equal(reserveSharePct(100, 10_000), 1);
  assert.equal(reserveSharePct(100, null), null);
  assert.equal(reserveSharePct(100, 0), null);

  assert.equal(liquidityBand(null).band, "unknown");
  assert.equal(liquidityBand(0.05).band, "tiny");
  assert.equal(liquidityBand(0.5).band, "small");
  assert.equal(liquidityBand(2).band, "noticeable");
  assert.equal(liquidityBand(10).band, "large");
  assert.equal(liquidityBand(50).band, "extreme");
  // Boundaries belong to the next band up.
  assert.equal(liquidityBand(0.1).band, "small");
  assert.equal(liquidityBand(1).band, "noticeable");
  assert.equal(liquidityBand(5).band, "large");
  assert.equal(liquidityBand(20).band, "extreme");
});

test("target alert triggering", () => {
  assert.equal(
    evaluateTargetAlert({ priceUsd: 12, direction: "above", targetPriceUsd: 10 }).triggered,
    true,
  );
  assert.equal(
    evaluateTargetAlert({ priceUsd: 10, direction: "above", targetPriceUsd: 10 }).triggered,
    true,
  );
  assert.equal(
    evaluateTargetAlert({ priceUsd: 9, direction: "above", targetPriceUsd: 10 }).triggered,
    false,
  );
  assert.equal(
    evaluateTargetAlert({ priceUsd: 8, direction: "below", targetPriceUsd: 10 }).triggered,
    true,
  );
  assert.equal(
    evaluateTargetAlert({ priceUsd: 11, direction: "below", targetPriceUsd: 10 }).triggered,
    false,
  );
  // Cannot evaluate -> null, never a guessed boolean.
  assert.equal(
    evaluateTargetAlert({ priceUsd: null, direction: "above", targetPriceUsd: 10 }).triggered,
    null,
  );
  assert.equal(
    evaluateTargetAlert({ priceUsd: 12, direction: "sideways", targetPriceUsd: 10 }).triggered,
    null,
  );
  assert.equal(
    evaluateTargetAlert({ priceUsd: 12, direction: "above", targetPriceUsd: 0 }).triggered,
    null,
  );
});

function pool({ reserve, side, h24 = "3.5", volume = "12345" }) {
  const other = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
  return {
    type: "pool",
    attributes: {
      address: "PoolAddress1111111111111111111111111111111",
      name: "TEST / SOL",
      reserve_in_usd: reserve,
      volume_usd: { h24: volume },
      price_change_percentage: { h24 },
    },
    relationships: {
      base_token: { data: { id: `solana_${side === "base" ? WSOL : other}` } },
      quote_token: { data: { id: `solana_${side === "quote" ? WSOL : other}` } },
      dex: { data: { id: "raydium" } },
    },
  };
}

test("buildReceipt picks deepest pool and uses its h24 when token is base", () => {
  const receipt = buildReceipt({
    address: WSOL,
    spendUsd: 100,
    generatedAt: "2026-12-07T00:00:00.000Z",
    tokenPayload: {
      data: {
        attributes: {
          name: "Wrapped SOL",
          symbol: "SOL",
          decimals: 9,
          price_usd: "50",
        },
      },
      included: [
        pool({ reserve: "1000", side: "base", h24: "9.9" }),
        pool({ reserve: "100000", side: "base", h24: "3.5" }),
      ],
    },
    infoPayload: {
      data: {
        attributes: {
          holders: { count: 123456, last_updated: "2026-12-07T00:00:00Z" },
          mint_authority: "no",
          freeze_authority: "SomeAuthorityAddress111111111111111111111",
          is_honeypot: "no",
        },
      },
    },
  });

  assert.equal(receipt.priceUsd, 50);
  assert.equal(receipt.estimatedTokens, 2);
  assert.equal(receipt.deepestPool.reserveUsd, 100000);
  assert.equal(receipt.deepestPool.dex, "raydium");
  assert.equal(receipt.reserveSharePct, 0.1);
  assert.equal(receipt.liquidity.band, "small");
  assert.equal(receipt.priceChange24hPct, 3.5);
  assert.equal(receipt.priceChange24hSource, "deepest-pool");
  assert.equal(receipt.holders.count, 123456);
  assert.equal(receipt.safety.mintAuthority, "none");
  assert.equal(receipt.safety.freezeAuthority, "present");
  assert.equal(receipt.safety.honeypot, "not-flagged");
});

test("buildReceipt does not attribute pool h24 to a quote-side token", () => {
  const receipt = buildReceipt({
    address: WSOL,
    spendUsd: 100,
    tokenPayload: {
      data: { attributes: { name: "Wrapped SOL", symbol: "SOL", price_usd: "55" } },
      included: [pool({ reserve: "100000", side: "quote", h24: "42" })],
    },
    ohlcvPayload: {
      data: {
        attributes: {
          ohlcv_list: [
            [2000, 55, 56, 54, 55, 10],
            [1000, 50, 51, 49, 50, 10],
          ],
        },
      },
    },
  });
  // Derived from daily closes (50 -> 55), not the pool's base-token +42%.
  assert.equal(receipt.priceChange24hPct, 10);
  assert.equal(receipt.priceChange24hSource, "ohlcv-daily-close");
  assert.equal(receipt.sparkline7d.length, 2);
  assert.equal(receipt.sparkline7d[0].close, 50); // chronological
});

test("missing fields stay null / unknown, never zero", () => {
  const receipt = buildReceipt({
    address: WSOL,
    spendUsd: 100,
    tokenPayload: { data: { attributes: {} } },
    infoPayload: null,
    ohlcvPayload: null,
  });
  assert.equal(receipt.priceUsd, null);
  assert.equal(receipt.estimatedTokens, null);
  assert.equal(receipt.priceChange24hPct, null);
  assert.equal(receipt.deepestPool, null);
  assert.equal(receipt.reserveSharePct, null);
  assert.equal(receipt.liquidity.band, "unknown");
  assert.equal(receipt.holders.count, null);
  assert.equal(receipt.safety.mintAuthority, "unknown");
  assert.equal(receipt.safety.freezeAuthority, "unknown");
  assert.equal(receipt.safety.honeypot, "unknown");
  assert.deepEqual(receipt.sparkline7d, []);
  assert.equal(receipt.token.name, null);
});

test("a real zero volume is kept as zero", () => {
  const receipt = buildReceipt({
    address: WSOL,
    spendUsd: 10,
    tokenPayload: {
      data: { attributes: { price_usd: "1" } },
      included: [pool({ reserve: "5000", side: "base", volume: "0" })],
    },
  });
  assert.equal(receipt.deepestPool.volume24hUsd, 0);
});
