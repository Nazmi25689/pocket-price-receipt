# 🧾 Pocket Price Receipt

**"I have $100 — what would that actually look like in this Solana token?"**

Pocket Price Receipt is a consumer price translator for Solana tokens.
Paste a token mint, type a planned USD amount, and get a plain-language
"receipt":

- Current price and the estimated token amount at that price
- 24h price change and a ~7-day daily-close sparkline (when history exists)
- How large your amount is compared with the deepest pool's reserve,
  explained in everyday words (tiny / small / noticeable / large / very large)
- Deepest pool, DEX, pool reserve, pool 24h volume, holder count
- Simple mint-authority / freeze-authority / honeypot flags from CoinGecko
- **On-chain check**: read-only Solana mainnet-beta RPC verification of mint
  supply, decimals and mint/freeze authority, cross-checked against the
  CoinGecko fields (decimals/authority match, implied FDV = price × on-chain supply)
- Data source and timestamp on every receipt

You can save tokens to a **Pocket watchlist** (browser `localStorage` only),
set an above/below target price per token and see whether the last known
price has triggered it, and copy or download the receipt as text.

**No wallet connection. No trading. Not investment advice.**
Fields CoinGecko does not return are shown as "Not returned" — never faked
as zero. Without a configured API key the server returns an explicit
`503` instead of invented data.

## Live demo

<https://pocket-price-receipt-production.up.railway.app/> — try mint `EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v` (USDC) with a $100 amount. Health check: `/api/health`.

## Screenshots

![A generated Wrapped SOL receipt for a planned $100 spend](docs/screenshots/wrapped-sol-receipt.jpg)

*Example captured from the live demo; prices and estimated amounts change over time.*

![Desktop view of Pocket Price Receipt](docs/screenshots/home.png)

![Pocket Price Receipt on mobile](docs/screenshots/mobile.png)

## Setup

Requirements: Node.js 20+. Zero npm dependencies — nothing to install.

```bash
cp .env.example .env   # then put your CoinGecko Pro API key in .env
npm start              # http://localhost:3000
npm test               # unit tests for the receipt logic
```

`.env` variables (see `.env.example`):

| Variable | Required | Purpose |
| --- | --- | --- |
| `COINGECKO_API_KEY` | Yes, for live data | CoinGecko Pro API key. Read by the server only; never sent to the browser, logged, or returned in errors. |
| `PORT` | No (default `3000`) | Port to listen on. |
| `SOLANA_RPC_URL` | No | Solana RPC endpoint for the read-only on-chain check. Defaults to the public mainnet-beta endpoint. |

Without `COINGECKO_API_KEY`, the UI and `GET /api/health` still work and
`POST /api/receipt` returns `503 missing_api_key` with setup instructions.

## How CoinGecko API is used

All calls go to the CoinGecko Pro API's onchain (GeckoTerminal) endpoints
from the server, authenticated with the `x-cg-pro-api-key` header:

| Endpoint | Used for |
| --- | --- |
| `GET /api/v3/onchain/networks/solana/tokens/{mint}?include=top_pools&include_composition=true` | Token name/symbol/decimals/price, plus its top pools. The deepest pool is chosen by `reserve_in_usd`; its DEX, reserve and 24h volume go on the receipt. |
| `GET /api/v3/onchain/networks/solana/tokens/{mint}/info` | Holder count, `mint_authority`, `freeze_authority`, `is_honeypot`. |
| `GET /api/v3/onchain/networks/solana/tokens/{mint}/ohlcv/day?aggregate=1&limit=8` | Daily closes for the ~7-day sparkline, and a fallback 24h change. |

One correctness detail: a pool's `price_change_percentage` describes the
pool's **base** token. When the requested token is the pool's **quote**
token (e.g. Wrapped SOL in a `SOMETHING / SOL` pool), the receipt does
*not* reuse that number; it derives an approximate day change from OHLCV
daily closes instead, or shows "Not returned".

Info/OHLCV are enrichments: if either fails, its fields stay
"Not returned" rather than failing the whole receipt. The page credits
CoinGecko in the footer and on every receipt.

## How Solana is used

Solana is the network being read, not written to:

- Input is a Solana mint address, validated server-side as base58 that
  decodes to exactly 32 bytes.
- All market data is for Solana tokens/pools (`networks/solana`).
- **Read-only mainnet-beta JSON-RPC** (`getTokenSupply` + `getAccountInfo`,
  `src/solana.mjs`) verifies the mint on-chain: supply, decimals, and
  mint/freeze authority. The receipt cross-checks these against CoinGecko
  (decimals and authority match/mismatch) and shows implied FDV
  (CoinGecko price × on-chain ui supply; not applicable for zero-supply
  mints such as wrapped SOL). An RPC failure degrades gracefully: the
  on-chain panel shows "check unavailable" and the CoinGecko receipt is
  unchanged.
- There is deliberately **no** wallet connection, signing, transaction
  building, or trading. The watchlist and target prices live only in the
  visitor's browser.

## How this differs from the Long Tail AI Agents project

The sibling project is an AI-agent due-diligence tool for Solana tokens:
agent-style analysis, scoring and a research report aimed at evaluators.
Pocket Price Receipt is a different product for a different user:

| | Long Tail AI Agents | Pocket Price Receipt |
| --- | --- | --- |
| User | Analyst / agent user | Ordinary consumer |
| Question | "Is this token sound?" | "What would my $100 look like?" |
| Output | Due-diligence report & scores | One plain-language price receipt |
| Personal state | — | Local watchlist + target-price status |
| Framing | Research | Everyday money translation |

No report/scoring code or presentation is reused; the receipt math
(estimate, reserve share, liquidity band, target check) lives in
`src/receipt.mjs` as pure, unit-tested functions.

## Project structure

```
server.mjs          Zero-dependency HTTP server: static UI + /api/health + /api/receipt
src/receipt.mjs     Pure receipt logic (validation, estimates, bands, alerts)
src/solana.mjs      Read-only Solana RPC mint check + CoinGecko cross-check
public/index.html   Page structure
public/styles.css   Styling (receipt card, responsive, focus-visible)
public/app.js       UI logic, watchlist/targets in localStorage, copy/download
test/*.test.mjs     node:test unit tests (receipt + Solana RPC check)
```

API:

- `GET /api/health` → `{ ok, service, coingeckoConfigured, solanaRpc, time }`
- `POST /api/receipt` with `{ "address": "<solana mint>", "spendUsd": 100 }`
  → `{ ok: true, receipt: { … } }`, or a structured error
  (`invalid_address`, `invalid_spend`, `missing_api_key`,
  `token_not_found`, `rate_limited`, `upstream_*`).
  `spendUsd` must be > 0 and ≤ 1,000,000; request bodies are capped at 16 KB.

## Limitations & disclaimer

- The estimated token amount is `spend ÷ current price`. It ignores fees,
  slippage, routing, taxes and price movement, so it is **not a quote**
  and not a prediction of what a trade would return.
- "Amount vs pool reserve" compares your amount with the deepest pool's
  total reserve for scale only; it is not a slippage model.
- Safety flags are CoinGecko's fields relayed in plain language; the
  on-chain panel shows the RPC-verified supply/decimals/authorities and
  whether they match CoinGecko. Implied FDV is a cross-check, not a valuation. "None
  reported" / "not flagged" is not a safety guarantee; "unknown" means
  CoinGecko did not return a determination.
- Prices and pool data can lag or be wrong, especially for thin tokens.
  The receipt distinguishes rolling 24-hour pool change from an approximate
  daily-close change. The API identifies the method as `priceChange24hSource`.
- Target prices are checked against the last fetched price when the page
  loads or when you press "Refresh prices" — there are no push alerts.
- Nothing here is investment advice.

## Submission checklist

- [x] Runnable MVP (zero-dependency Node server + UI)
- [x] Unit and HTTP integration tests (`npm test`)
- [x] README with CoinGecko/Solana usage and differentiation
- [x] Live demo deployment
- [x] Public GitHub repository
- [ ] Demo video (not recorded yet)
- [x] Screenshots embedded in this README
- [x] Superteam Earn submission received
