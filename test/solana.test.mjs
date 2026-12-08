import { test } from "node:test";
import assert from "node:assert/strict";
import { buildOnchainCheck, fetchSolanaMint } from "../src/solana.mjs";
import { buildReceipt } from "../src/receipt.mjs";

const USDC = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";

function rpcFetch({ supply, info, fail = false }) {
  return async (_url, opts) => {
    if (fail) throw new Error("network down");
    const { method } = JSON.parse(opts.body);
    const result = method === "getTokenSupply"
      ? { context: { slot: 123 }, value: supply }
      : { context: { slot: 124 }, value: { owner: "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA",
          data: { program: "spl-token", parsed: { type: "mint", info } } } };
    return { ok: true, status: 200, text: async () => JSON.stringify({ jsonrpc: "2.0", id: method, result }) };
  };
}

test("fetchSolanaMint parses supply/decimals/authorities", async () => {
  const mint = await fetchSolanaMint(USDC, { fetchImpl: rpcFetch({
    supply: { amount: "1000000000000", decimals: 6, uiAmount: 1000000, uiAmountString: "1000000" },
    info: { decimals: 6, supply: "1000000000000", mintAuthority: "Auth111", freezeAuthority: null, isInitialized: true },
  }) });
  assert.equal(mint.status, "ok");
  assert.equal(mint.decimals, 6);
  assert.equal(mint.supplyUiAmount, 1000000);
  assert.equal(mint.supplyRaw, "1000000000000");
  assert.equal(mint.mintAuthority, "Auth111");
  assert.equal(mint.freezeAuthority, null);
  assert.equal(mint.slot, 124);
});

test("fetchSolanaMint degrades to error, never throws", async () => {
  const mint = await fetchSolanaMint(USDC, { fetchImpl: rpcFetch({ fail: true }) });
  assert.equal(mint.status, "error");
  assert.match(mint.error, /network down/);
});

test("buildOnchainCheck cross-checks CoinGecko fields and implied FDV", async () => {
  const mint = await fetchSolanaMint(USDC, { fetchImpl: rpcFetch({
    supply: { amount: "2000000000", decimals: 6, uiAmount: 2000, uiAmountString: "2000" },
    info: { decimals: 6, supply: "2000000000", mintAuthority: null, freezeAuthority: "Auth222", isInitialized: true },
  }) });
  const check = buildOnchainCheck(mint, {
    priceUsd: 2, decimals: 6, mintAuthority: "none", freezeAuthority: "none",
  });
  assert.equal(check.impliedFdvUsd, 4000);
  assert.equal(check.decimalsMatch, true);
  assert.equal(check.mintAuthorityMatch, true);
  assert.equal(check.freezeAuthorityMatch, false); // on-chain present vs CG none
});

test("zero supply makes implied FDV not applicable, missing sides stay null", () => {
  const check = buildOnchainCheck(
    { status: "ok", supplyUiAmount: 0, decimals: 9, mintAuthority: null, freezeAuthority: null },
    { priceUsd: 100, decimals: null, mintAuthority: "unknown", freezeAuthority: "unknown" },
  );
  assert.equal(check.zeroSupply, true);
  assert.equal(check.impliedFdvUsd, null);
  assert.equal(check.decimalsMatch, null);
  assert.equal(check.mintAuthorityMatch, null);
  assert.equal(buildOnchainCheck(null, {}), null);
  assert.equal(buildOnchainCheck({ status: "error", error: "x" }, {}).status, "error");
});

test("buildReceipt carries onchain check; RPC error leaves receipt intact", () => {
  const base = {
    address: USDC, spendUsd: 100,
    tokenPayload: { data: { attributes: { name: "USD Coin", symbol: "USDC", decimals: 6, price_usd: "1" } } },
    infoPayload: { data: { attributes: { mint_authority: "no", freeze_authority: "no", is_honeypot: "no" } } },
  };
  const ok = buildReceipt({ ...base, onchainMint: {
    status: "ok", supplyUiAmount: 5000, decimals: 6, mintAuthority: null, freezeAuthority: null,
  } });
  assert.equal(ok.onchain.status, "ok");
  assert.equal(ok.onchain.impliedFdvUsd, 5000);
  assert.equal(ok.onchain.mintAuthorityMatch, true);

  const degraded = buildReceipt({ ...base, onchainMint: { status: "error", error: "down" } });
  assert.equal(degraded.onchain.status, "error");
  assert.equal(degraded.priceUsd, 1);
  assert.equal(degraded.estimatedTokens, 100);
});
