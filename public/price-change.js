export function priceChangeLabel(source) {
  if (source === "deepest-pool") return "Rolling 24h price change (pool)";
  if (source === "ohlcv-daily-close") return "Approx. daily change (daily closes)";
  return "Price change";
}
