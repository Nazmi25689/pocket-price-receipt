// Pure receipt-building logic for Pocket Price Receipt.
// No network, no filesystem, no secrets: everything here is unit-testable.
//
// Missing-data rule: a field CoinGecko did not return stays `null`
// (rendered as "Not returned" in the UI). It is never coerced to 0,
// because 0 is a real measurement (e.g. a pool with $0 24h volume).

import { buildOnchainCheck } from "./solana.mjs";

export const MAX_SPEND_USD = 1_000_000;

const BASE58_ALPHABET =
  "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
const BASE58_INDEX = new Map([...BASE58_ALPHABET].map((c, i) => [c, i]));

/**
 * Validate a Solana address: base58 charset, 32-44 chars, and it must
 * decode to exactly 32 bytes (a Solana public key).
 */
export function isValidSolanaAddress(address) {
  if (typeof address !== "string") return false;
  const value = address.trim();
  if (value.length < 32 || value.length > 44) return false;
  if (value !== address) return false; // no surrounding whitespace games

  // Leading "1"s are leading zero bytes in base58.
  let leadingZeros = 0;
  while (leadingZeros < value.length && value[leadingZeros] === "1") {
    leadingZeros += 1;
  }

  // Decode base58 into a big-endian byte array.
  const bytes = [0];
  for (const char of value) {
    const digit = BASE58_INDEX.get(char);
    if (digit === undefined) return false;
    let carry = digit;
    for (let i = 0; i < bytes.length; i += 1) {
      carry += bytes[i] * 58;
      bytes[i] = carry & 0xff;
      carry >>= 8;
    }
    while (carry > 0) {
      bytes.push(carry & 0xff);
      carry >>= 8;
    }
  }
  // `bytes` is little-endian; a value of exactly 0 decodes to one zero byte
  // which is already accounted for by the leading-"1" count.
  const decodedLength =
    leadingZeros + (bytes.length === 1 && bytes[0] === 0 ? 0 : bytes.length);
  return decodedLength === 32;
}

/**
 * Validate the planned spend. Returns { ok, value } or { ok: false, error }.
 */
export function validateSpendUsd(spendUsd) {
  if (typeof spendUsd !== "number" || !Number.isFinite(spendUsd)) {
    return { ok: false, error: "spendUsd must be a number." };
  }
  if (spendUsd <= 0) {
    return { ok: false, error: "spendUsd must be greater than 0." };
  }
  if (spendUsd > MAX_SPEND_USD) {
    return {
      ok: false,
      error: `spendUsd must be at most ${MAX_SPEND_USD} for this receipt.`,
    };
  }
  return { ok: true, value: spendUsd };
}

/** Parse a CoinGecko numeric field (usually a string). Missing -> null. */
export function toNumberOrNull(value) {
  if (value === null || value === undefined || value === "") return null;
  const num = typeof value === "number" ? value : Number(value);
  return Number.isFinite(num) ? num : null;
}

function toStringOrNull(value) {
  return typeof value === "string" && value.length > 0 ? value : null;
}

/** Estimated tokens at the current price. Null when price is missing/zero. */
export function estimateTokens(spendUsd, priceUsd) {
  if (!Number.isFinite(spendUsd) || priceUsd === null || priceUsd <= 0) {
    return null;
  }
  return spendUsd / priceUsd;
}

/** Order size as a percentage of the deepest pool's reserve. */
export function reserveSharePct(spendUsd, reserveUsd) {
  if (!Number.isFinite(spendUsd) || reserveUsd === null || reserveUsd <= 0) {
    return null;
  }
  return (spendUsd / reserveUsd) * 100;
}

/**
 * Plain-language liquidity band based on how large the planned order is
 * relative to the deepest pool's total reserve. This is context, not a
 * slippage prediction: actual execution depends on the pool curve, fees,
 * routing and timing.
 */
export function liquidityBand(sharePct) {
  if (sharePct === null || !Number.isFinite(sharePct)) {
    return {
      band: "unknown",
      label: "Liquidity unknown",
      message:
        "CoinGecko did not return a pool reserve, so we cannot compare your amount with the deepest pool.",
    };
  }
  if (sharePct < 0.1) {
    return {
      band: "tiny",
      label: "Tiny compared with the pool",
      message:
        "Your amount is a tiny slice of the deepest pool's reserve. Price impact from size alone would usually be small, but this is not a quote.",
    };
  }
  if (sharePct < 1) {
    return {
      band: "small",
      label: "Small compared with the pool",
      message:
        "Your amount is a small slice of the deepest pool's reserve. Still check the actual quote before any trade elsewhere.",
    };
  }
  if (sharePct < 5) {
    return {
      band: "noticeable",
      label: "Noticeable compared with the pool",
      message:
        "Your amount is a noticeable slice of the deepest pool's reserve. The price you actually get could differ from this receipt.",
    };
  }
  if (sharePct < 20) {
    return {
      band: "large",
      label: "Large compared with the pool",
      message:
        "Your amount is a large slice of the deepest pool's reserve. Expect the executed price to potentially differ a lot from the current price.",
    };
  }
  return {
    band: "extreme",
    label: "Very large compared with the pool",
    message:
      "Your amount is very large next to the deepest pool's reserve. This receipt's estimate is unlikely to match any real execution.",
  };
}

/**
 * Target-price alert check.
 * direction: "above" | "below". Returns triggered=null when it cannot be
 * evaluated (missing price/target or unknown direction) instead of guessing.
 */
export function evaluateTargetAlert({ priceUsd, direction, targetPriceUsd }) {
  if (
    priceUsd === null ||
    priceUsd === undefined ||
    !Number.isFinite(priceUsd) ||
    targetPriceUsd === null ||
    targetPriceUsd === undefined ||
    !Number.isFinite(targetPriceUsd) ||
    targetPriceUsd <= 0 ||
    (direction !== "above" && direction !== "below")
  ) {
    return { triggered: null, direction: direction ?? null, targetPriceUsd: targetPriceUsd ?? null };
  }
  const triggered =
    direction === "above" ? priceUsd >= targetPriceUsd : priceUsd <= targetPriceUsd;
  return { triggered, direction, targetPriceUsd };
}

/** Normalize mint/freeze authority fields: "no" -> none, address/"yes" -> present. */
export function authorityStatus(value) {
  if (value === null || value === undefined || value === "") return "unknown";
  if (value === false) return "none";
  if (value === true) return "present";
  if (typeof value === "string") {
    const v = value.trim().toLowerCase();
    if (v === "no" || v === "none" || v === "false") return "none";
    if (v === "unknown") return "unknown";
    return "present"; // "yes" or an authority address
  }
  return "unknown";
}

/** Normalize is_honeypot: "yes" -> flagged, "no" -> not-flagged, else unknown. */
export function honeypotStatus(value) {
  if (value === true) return "flagged";
  if (value === false) return "not-flagged";
  if (typeof value === "string") {
    const v = value.trim().toLowerCase();
    if (v === "yes" || v === "true") return "flagged";
    if (v === "no" || v === "false") return "not-flagged";
  }
  return "unknown";
}

function poolTokenSide(pool, address) {
  const rel = pool?.relationships ?? {};
  const baseId = rel.base_token?.data?.id ?? "";
  const quoteId = rel.quote_token?.data?.id ?? "";
  if (baseId === `solana_${address}` || baseId.endsWith(`_${address}`)) return "base";
  if (quoteId === `solana_${address}` || quoteId.endsWith(`_${address}`)) return "quote";
  return null;
}

/** Pick the included pool with the largest reserve_in_usd (nulls last). */
export function pickDeepestPool(included, address) {
  if (!Array.isArray(included)) return null;
  const pools = included.filter((item) => item?.type === "pool");
  if (pools.length === 0) return null;
  let best = null;
  let bestReserve = null;
  for (const pool of pools) {
    const reserve = toNumberOrNull(pool.attributes?.reserve_in_usd);
    if (best === null || (reserve !== null && (bestReserve === null || reserve > bestReserve))) {
      best = pool;
      bestReserve = reserve;
    }
  }
  const attrs = best.attributes ?? {};
  return {
    address: toStringOrNull(attrs.address),
    name: toStringOrNull(attrs.name),
    dex: toStringOrNull(best.relationships?.dex?.data?.id),
    reserveUsd: bestReserve,
    volume24hUsd: toNumberOrNull(attrs.volume_usd?.h24),
    tokenSide: poolTokenSide(best, address),
    // Raw pool h24 change. Only meaningful for our token when it is the
    // pool's base token; buildReceipt decides whether to surface it.
    poolPriceChange24hPct: toNumberOrNull(attrs.price_change_percentage?.h24),
  };
}

/** Extract chronological daily closes from an OHLCV payload. */
export function extractSparkline(ohlcvPayload) {
  const list = ohlcvPayload?.data?.attributes?.ohlcv_list;
  if (!Array.isArray(list)) return [];
  const points = [];
  for (const row of list) {
    if (!Array.isArray(row) || row.length < 5) continue;
    const timestamp = toNumberOrNull(row[0]);
    const close = toNumberOrNull(row[4]);
    if (timestamp === null || close === null) continue;
    points.push({ timestamp, close });
  }
  points.sort((a, b) => a.timestamp - b.timestamp);
  return points.slice(-8); // ~7 days of daily closes
}

function changeFromSparkline(points) {
  if (points.length < 2) return null;
  const latest = points[points.length - 1].close;
  const previous = points[points.length - 2].close;
  if (previous <= 0) return null;
  return ((latest - previous) / previous) * 100;
}

/**
 * Build the consumer receipt from raw CoinGecko payloads.
 * tokenPayload is required; infoPayload / ohlcvPayload may be null when
 * those optional calls failed, in which case their fields stay null.
 */
export function buildReceipt({
  address,
  spendUsd,
  tokenPayload,
  infoPayload = null,
  ohlcvPayload = null,
  onchainMint = null,
  generatedAt = new Date().toISOString(),
}) {
  const tokenAttrs = tokenPayload?.data?.attributes ?? {};
  const infoAttrs = infoPayload?.data?.attributes ?? {};

  const priceUsd = toNumberOrNull(tokenAttrs.price_usd);
  const deepestPool = pickDeepestPool(tokenPayload?.included, address);
  const sparkline7d = extractSparkline(ohlcvPayload);

  // 24h change: the pool's price_change_percentage describes the pool's
  // BASE token. Use it only when our token is the base; otherwise derive
  // an approximate day change from OHLCV daily closes, or leave null.
  let priceChange24hPct = null;
  let priceChange24hSource = null;
  if (deepestPool?.tokenSide === "base" && deepestPool.poolPriceChange24hPct !== null) {
    priceChange24hPct = deepestPool.poolPriceChange24hPct;
    priceChange24hSource = "deepest-pool";
  } else {
    const derived = changeFromSparkline(sparkline7d);
    if (derived !== null) {
      priceChange24hPct = derived;
      priceChange24hSource = "ohlcv-daily-close";
    }
  }

  const sharePct = reserveSharePct(spendUsd, deepestPool?.reserveUsd ?? null);

  const holdersCount = toNumberOrNull(infoAttrs.holders?.count);

  return {
    generatedAt,
    source: "CoinGecko Pro API (GeckoTerminal onchain data)",
    network: "solana",
    token: {
      address,
      name: toStringOrNull(tokenAttrs.name) ?? toStringOrNull(infoAttrs.name),
      symbol: toStringOrNull(tokenAttrs.symbol) ?? toStringOrNull(infoAttrs.symbol),
      decimals: toNumberOrNull(tokenAttrs.decimals),
      imageUrl: toStringOrNull(tokenAttrs.image_url),
      coingeckoCoinId: toStringOrNull(tokenAttrs.coingecko_coin_id),
    },
    spendUsd,
    priceUsd,
    estimatedTokens: estimateTokens(spendUsd, priceUsd),
    priceChange24hPct,
    priceChange24hSource,
    deepestPool: deepestPool
      ? {
          address: deepestPool.address,
          name: deepestPool.name,
          dex: deepestPool.dex,
          reserveUsd: deepestPool.reserveUsd,
          volume24hUsd: deepestPool.volume24hUsd,
          tokenSide: deepestPool.tokenSide,
        }
      : null,
    reserveSharePct: sharePct,
    liquidity: liquidityBand(sharePct),
    holders: {
      count: holdersCount,
      lastUpdated: toStringOrNull(infoAttrs.holders?.last_updated),
    },
    safety: {
      mintAuthority: authorityStatus(infoAttrs.mint_authority),
      freezeAuthority: authorityStatus(infoAttrs.freeze_authority),
      honeypot: honeypotStatus(infoAttrs.is_honeypot),
    },
    sparkline7d,
    // Read-only Solana mainnet RPC verification, cross-checked against the
    // CoinGecko fields above. Null when not attempted; {status:"error"}
    // when RPC failed, leaving the rest of the receipt unchanged.
    onchain: buildOnchainCheck(onchainMint, {
      priceUsd,
      decimals: toNumberOrNull(tokenAttrs.decimals),
      mintAuthority: authorityStatus(infoAttrs.mint_authority),
      freezeAuthority: authorityStatus(infoAttrs.freeze_authority),
    }),
    disclaimer:
      "Estimate at the current price only. No wallet connection, no trading, not investment advice.",
  };
}
