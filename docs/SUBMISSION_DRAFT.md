# Pocket Price Receipt — Superteam Earn Consumer Apps submission draft

**Title:** Pocket Price Receipt — what would $100 of this Solana token look like?

**One-liner:** Paste a Solana mint and a planned USD amount, get a plain-language price receipt. No wallet, no trading.

**Description:**
Pocket Price Receipt is a consumer price translator for Solana tokens. Most token pages speak in market cap, liquidity and percentages; ordinary users think in dollars. Pocket Price Receipt answers the question they actually ask — "I have $100, what would that look like in this token?" — as a receipt: current price, estimated token amount, 24h change, a ~7-day daily-close sparkline, how large the amount is compared with the deepest pool's reserve in everyday words (tiny / small / noticeable / large / very large), pool/DEX/reserve/volume/holder details, and simple mint-authority / freeze-authority / honeypot flags. Tokens can be saved to a Pocket watchlist (browser localStorage only) with above/below target prices, and the receipt can be copied or downloaded as text. There is deliberately no wallet connection, signing or trading, and fields CoinGecko does not return are shown as "Not returned", never faked as zero.

**How CoinGecko API is used:** Server-side calls to CoinGecko Pro onchain (GeckoTerminal) endpoints with the `x-cg-pro-api-key` header: token + top pools (`include=top_pools&include_composition=true`, deepest pool chosen by reserve), token info (holders, mint/freeze authority, honeypot), and daily OHLCV for the sparkline and fallback 24h change. A pool's price-change figure is only reused when the requested token is the pool's base token; for quote-side tokens the change is derived from daily closes instead.

**How Solana is used:** Input is a Solana mint address validated server-side as base58 decoding to exactly 32 bytes; all market data is for Solana tokens/pools (`networks/solana`). Solana is read, never written to — no wallet, no transactions.

**Differentiation from our AI Agents entry:** Long Tail is an agent-style due-diligence report for evaluators; Pocket Price Receipt is a different product for ordinary consumers — everyday money translation, local watchlist and target prices, no scoring/report code reused.

**Links:** Live demo / GitHub / video — filled at submission time.
