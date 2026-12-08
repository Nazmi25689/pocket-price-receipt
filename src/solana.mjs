// Read-only Solana mainnet-beta JSON-RPC mint verification.
// Only getTokenSupply and getAccountInfo are called: no wallet, no signing,
// no transactions. Every failure resolves to { status: "error" } so the
// CoinGecko receipt can render unchanged (graceful degradation).

export const DEFAULT_SOLANA_RPC_URL = "https://api.mainnet-beta.solana.com";

const num = (v) => {
  if (v == null || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

async function rpcCall(fetchImpl, rpcUrl, method, params, timeoutMs) {
  const response = await fetchImpl(rpcUrl, {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: method, method, params }),
    signal: AbortSignal.timeout(timeoutMs),
    redirect: "error",
  });
  const text = await response.text();
  let json;
  try { json = JSON.parse(text); } catch { throw new Error(`Solana RPC returned non-JSON (HTTP ${response.status})`); }
  if (!response.ok) throw new Error(json?.error?.message || `Solana RPC HTTP ${response.status}`);
  if (json?.error) throw new Error(json.error.message || `Solana RPC error ${json.error.code ?? ""}`.trim());
  if (!("result" in json)) throw new Error("Solana RPC response had no result");
  return json.result;
}

/**
 * Fetch mint supply / decimals / authorities for one mint address.
 * Never throws: resolves to { status: "ok", ... } or { status: "error", error }.
 */
export async function fetchSolanaMint(address, {
  fetchImpl = fetch,
  rpcUrl = process.env.SOLANA_RPC_URL || DEFAULT_SOLANA_RPC_URL,
  timeoutMs = 10000,
} = {}) {
  const endpoint = rpcUrl === DEFAULT_SOLANA_RPC_URL
    ? "Solana mainnet-beta public RPC"
    : "Solana RPC (SOLANA_RPC_URL)";
  const source = "Solana JSON-RPC getTokenSupply + getAccountInfo (read-only)";
  try {
    const [supplyResult, accountResult] = await Promise.all([
      rpcCall(fetchImpl, rpcUrl, "getTokenSupply", [address], timeoutMs),
      rpcCall(fetchImpl, rpcUrl, "getAccountInfo", [address, { encoding: "jsonParsed" }], timeoutMs),
    ]);
    const account = accountResult?.value ?? null;
    if (!account) throw new Error("Mint account not found on Solana mainnet-beta");
    const parsed = account.data?.parsed ?? null;
    if (parsed?.type !== "mint" || !parsed.info) {
      throw new Error(`Account is not a parsed SPL mint (type: ${parsed?.type ?? "unparsed"})`);
    }
    const info = parsed.info;
    const supply = supplyResult?.value ?? {};
    return {
      status: "ok",
      network: "solana-mainnet-beta",
      endpoint,
      slot: num(accountResult?.context?.slot) ?? num(supplyResult?.context?.slot),
      program: account.data?.program ?? null,
      programId: account.owner ?? null,
      isInitialized: info.isInitialized ?? null,
      decimals: num(info.decimals) ?? num(supply.decimals),
      // Raw integer supply stays a string: it can exceed Number.MAX_SAFE_INTEGER.
      supplyRaw: supply.amount != null ? String(supply.amount)
        : (info.supply != null ? String(info.supply) : null),
      supplyUiAmount: num(supply.uiAmount),
      supplyUiAmountString: supply.uiAmountString ?? null,
      // null authority = disabled (renounced / never set); an address = enabled.
      mintAuthority: info.mintAuthority ?? null,
      freezeAuthority: info.freezeAuthority ?? null,
      source,
    };
  } catch (err) {
    return {
      status: "error",
      network: "solana-mainnet-beta",
      endpoint,
      error: String(err?.message || err),
      source,
    };
  }
}

const authorityState = (address) => (address ? "present" : "none");
const matchOrNull = (a, b) => (a == null || b == null || b === "unknown" ? null : a === b);

/**
 * Cross-check on-chain mint data against the CoinGecko receipt fields.
 * Pure function; nulls (not zeroes/guesses) wherever a side is missing.
 * summary: { priceUsd, decimals, mintAuthority, freezeAuthority }
 * where authorities use receipt vocabulary: "none" | "present" | "unknown".
 */
export function buildOnchainCheck(onchain, summary = {}) {
  if (!onchain) return null;
  if (onchain.status !== "ok") {
    return {
      status: "error",
      network: onchain.network ?? "solana-mainnet-beta",
      endpoint: onchain.endpoint ?? null,
      error: onchain.error ?? "Solana RPC check unavailable",
      source: onchain.source ?? null,
    };
  }
  const supply = onchain.supplyUiAmount;
  const zeroSupply = supply === 0;
  // Zero on-chain supply (e.g. wrapped-SOL mint) makes price x supply
  // meaningless as an FDV: report not-applicable instead of $0.
  const impliedFdvUsd = !zeroSupply && supply != null && summary.priceUsd != null
    ? supply * summary.priceUsd
    : null;
  const cgDecimals = num(summary.decimals);
  const mintOnchain = authorityState(onchain.mintAuthority);
  const freezeOnchain = authorityState(onchain.freezeAuthority);
  return {
    status: "ok",
    network: onchain.network,
    endpoint: onchain.endpoint,
    slot: onchain.slot,
    program: onchain.program,
    programId: onchain.programId,
    supplyRaw: onchain.supplyRaw,
    supplyUiAmount: supply,
    supplyUiAmountString: onchain.supplyUiAmountString,
    decimals: onchain.decimals,
    decimalsCoingecko: cgDecimals,
    decimalsMatch: matchOrNull(onchain.decimals, cgDecimals),
    mintAuthority: onchain.mintAuthority,
    mintAuthorityStatus: mintOnchain,
    mintAuthorityCoingecko: summary.mintAuthority ?? null,
    mintAuthorityMatch: matchOrNull(mintOnchain, summary.mintAuthority ?? null),
    freezeAuthority: onchain.freezeAuthority,
    freezeAuthorityStatus: freezeOnchain,
    freezeAuthorityCoingecko: summary.freezeAuthority ?? null,
    freezeAuthorityMatch: matchOrNull(freezeOnchain, summary.freezeAuthority ?? null),
    impliedFdvUsd,
    zeroSupply,
    note: zeroSupply
      ? "On-chain supply is 0 (as with the wrapped-SOL mint), so implied FDV is not applicable."
      : "Implied FDV = CoinGecko price x on-chain ui supply; a cross-check, not an exact valuation.",
    source: onchain.source,
  };
}
