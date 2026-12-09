import { priceChangeLabel } from "./price-change.js";

// Pocket Price Receipt frontend. All API-provided strings are inserted
// with textContent (never innerHTML). Watchlist + targets live only in
// this browser's localStorage.

const EXAMPLE_MINT = "So11111111111111111111111111111111111111112"; // Wrapped SOL
const STORAGE_KEY = "pocket-price-receipt:watchlist:v1";
const NOT_RETURNED = "Not returned";

const $ = (id) => document.getElementById(id);
const form = $("receipt-form");
const mintInput = $("mint-input");
const spendInput = $("spend-input");
const submitBtn = $("submit-btn");
const statusEl = $("status");
const errorEl = $("error");

let currentReceipt = null;

// ---------- formatting ----------
function fmtUsd(value) {
  if (value === null || value === undefined) return NOT_RETURNED;
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: value >= 1 ? 2 : 6,
  }).format(value);
}

function fmtPrice(value) {
  if (value === null || value === undefined) return NOT_RETURNED;
  if (value === 0) return "$0";
  const digits = value >= 1 ? 4 : value >= 0.01 ? 6 : 10;
  return `$${Number(value.toPrecision(digits)).toLocaleString("en-US", {
    maximumFractionDigits: 10,
  })}`;
}

function fmtAmount(value) {
  if (value === null || value === undefined) return NOT_RETURNED;
  return Number(value.toPrecision(8)).toLocaleString("en-US", {
    maximumFractionDigits: 8,
  });
}

function fmtPct(value, { signed = false } = {}) {
  if (value === null || value === undefined) return NOT_RETURNED;
  const sign = signed && value > 0 ? "+" : "";
  const abs = Math.abs(value);
  const text = abs !== 0 && abs < 0.01 ? value.toPrecision(2) : value.toFixed(2);
  return `${sign}${text}%`;
}

function fmtCount(value) {
  if (value === null || value === undefined) return NOT_RETURNED;
  return Math.round(value).toLocaleString("en-US");
}

function shortAddress(address) {
  return address && address.length > 14
    ? `${address.slice(0, 6)}…${address.slice(-6)}`
    : address ?? NOT_RETURNED;
}

// ---------- watchlist storage ----------
function loadWatchlist() {
  try {
    const parsed = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "[]");
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveWatchlist(items) {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(items));
}

function targetState(item) {
  if (!item.target) return null;
  const { direction, targetPriceUsd } = item.target;
  if (item.lastPriceUsd === null || item.lastPriceUsd === undefined) {
    return { triggered: null, text: "Target set — no price checked yet." };
  }
  const triggered =
    direction === "above"
      ? item.lastPriceUsd >= targetPriceUsd
      : item.lastPriceUsd <= targetPriceUsd;
  const arrow = direction === "above" ? "≥" : "≤";
  return {
    triggered,
    text: triggered
      ? `🎯 Target triggered: last price ${fmtPrice(item.lastPriceUsd)} is ${arrow} ${fmtPrice(targetPriceUsd)}.`
      : `Target not triggered: waiting for price ${arrow} ${fmtPrice(targetPriceUsd)} (last ${fmtPrice(item.lastPriceUsd)}).`,
  };
}

// ---------- receipt rendering ----------
function flagLine(el, status, texts) {
  const [cls, text] = texts[status] ?? texts.unknown;
  el.className = cls;
  el.textContent = text;
}

function renderSparkline(points) {
  const wrap = $("sparkline-wrap");
  const empty = $("sparkline-empty");
  const svg = $("sparkline");
  svg.replaceChildren();
  if (!Array.isArray(points) || points.length < 2) {
    wrap.hidden = true;
    empty.hidden = false;
    return;
  }
  empty.hidden = true;
  wrap.hidden = false;
  const closes = points.map((p) => p.close);
  const min = Math.min(...closes);
  const max = Math.max(...closes);
  const span = max - min || 1;
  const coords = points
    .map((p, i) => {
      const x = (i / (points.length - 1)) * 296 + 2;
      const y = 58 - ((p.close - min) / span) * 52;
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(" ");
  const line = document.createElementNS("http://www.w3.org/2000/svg", "polyline");
  line.setAttribute("points", coords);
  svg.append(line);
}

function renderReceipt(receipt) {
  currentReceipt = receipt;
  $("empty-state").hidden = true;
  $("receipt").hidden = false;

  const { token } = receipt;
  const img = $("r-image");
  if (token.imageUrl && token.imageUrl.startsWith("https://")) {
    img.src = token.imageUrl;
    img.alt = token.symbol ? `${token.symbol} logo` : "";
    img.hidden = false;
  } else {
    img.hidden = true;
    img.removeAttribute("src");
  }
  $("r-title").textContent =
    token.name && token.symbol
      ? `${token.name} (${token.symbol})`
      : token.name ?? token.symbol ?? "Unknown token";
  $("r-address").textContent = token.address;

  $("r-spend").textContent = fmtUsd(receipt.spendUsd);
  $("r-price").textContent = fmtPrice(receipt.priceUsd);
  $("r-estimate").textContent =
    receipt.estimatedTokens === null
      ? NOT_RETURNED
      : `≈ ${fmtAmount(receipt.estimatedTokens)} ${token.symbol ?? "tokens"}`;

  $("r-change-label").textContent = priceChangeLabel(receipt.priceChange24hSource);
  const changeEl = $("r-change");
  changeEl.textContent = fmtPct(receipt.priceChange24hPct, { signed: true });
  changeEl.className =
    receipt.priceChange24hPct === null
      ? ""
      : receipt.priceChange24hPct >= 0
        ? "up"
        : "down";

  renderSparkline(receipt.sparkline7d);

  $("r-liquidity-label").textContent = receipt.liquidity.label;
  $("r-liquidity-message").textContent = receipt.liquidity.message;
  $("r-share").textContent = fmtPct(receipt.reserveSharePct);
  $("r-pool").textContent = receipt.deepestPool
    ? `${receipt.deepestPool.name ?? "Unnamed pool"} (${shortAddress(receipt.deepestPool.address)})`
    : NOT_RETURNED;
  $("r-dex").textContent = receipt.deepestPool?.dex ?? NOT_RETURNED;
  $("r-reserve").textContent = fmtUsd(receipt.deepestPool?.reserveUsd ?? null);
  $("r-volume").textContent = fmtUsd(receipt.deepestPool?.volume24hUsd ?? null);
  $("r-holders").textContent = fmtCount(receipt.holders.count);

  flagLine($("r-mint-flag"), receipt.safety.mintAuthority, {
    none: ["ok", "✓ Mint authority: none reported — supply cannot be minted by an authority, per CoinGecko."],
    present: ["warn", "⚠ Mint authority: present — more supply could be minted."],
    unknown: ["unknown", "? Mint authority: not returned by CoinGecko."],
  });
  flagLine($("r-freeze-flag"), receipt.safety.freezeAuthority, {
    none: ["ok", "✓ Freeze authority: none reported — accounts cannot be frozen by an authority, per CoinGecko."],
    present: ["warn", "⚠ Freeze authority: present — token accounts could be frozen."],
    unknown: ["unknown", "? Freeze authority: not returned by CoinGecko."],
  });
  flagLine($("r-honeypot-flag"), receipt.safety.honeypot, {
    "not-flagged": ["ok", "✓ Honeypot: not flagged by CoinGecko."],
    flagged: ["bad", "⛔ Honeypot: flagged by CoinGecko — selling may be blocked."],
    unknown: ["unknown", "? Honeypot: unknown / not returned by CoinGecko."],
  });

  const oc = receipt.onchain;
  if (!oc || oc.status !== "ok") {
    $("r-onchain-supply").textContent = NOT_RETURNED;
    $("r-onchain-decimals").textContent = NOT_RETURNED;
    $("r-onchain-fdv").textContent = NOT_RETURNED;
    flagLine($("r-onchain-mint-flag"), "unknown", { unknown: ["unknown", "? On-chain mint authority: Solana RPC check unavailable."] });
    flagLine($("r-onchain-freeze-flag"), "unknown", { unknown: ["unknown", "? On-chain freeze authority: Solana RPC check unavailable."] });
    $("r-onchain-note").textContent = "Solana RPC check unavailable — the CoinGecko receipt above is unchanged.";
  } else {
    $("r-onchain-supply").textContent = oc.supplyUiAmount === null ? NOT_RETURNED : fmtAmount(oc.supplyUiAmount);
    $("r-onchain-decimals").textContent =
      `${oc.decimals ?? NOT_RETURNED} vs ${oc.decimalsCoingecko ?? NOT_RETURNED}` +
      (oc.decimalsMatch === null ? "" : oc.decimalsMatch ? " ✓ match" : " ⚠ mismatch");
    $("r-onchain-fdv").textContent = oc.zeroSupply ? "Not applicable (0 supply)" : fmtUsd(oc.impliedFdvUsd);
    const authText = (label, status, match) => [
      status === "none" ? "ok" : "warn",
      `${status === "none" ? "✓" : "⚠"} On-chain ${label} authority: ${status}` +
        (match === null ? " (CoinGecko: not returned)." : match ? " — matches CoinGecko." : " — ⚠ differs from CoinGecko."),
    ];
    const [mc, mt] = authText("mint", oc.mintAuthorityStatus, oc.mintAuthorityMatch);
    $("r-onchain-mint-flag").className = mc; $("r-onchain-mint-flag").textContent = mt;
    const [fc, ft] = authText("freeze", oc.freezeAuthorityStatus, oc.freezeAuthorityMatch);
    $("r-onchain-freeze-flag").className = fc; $("r-onchain-freeze-flag").textContent = ft;
    $("r-onchain-note").textContent = `${oc.note} Slot ${oc.slot ?? NOT_RETURNED}.`;
  }

  $("r-source").textContent = `Source: ${receipt.source}`;
  $("r-time").textContent = `Printed: ${new Date(receipt.generatedAt).toLocaleString()}`;

  syncTargetForm();
}

function receiptText(receipt) {
  const { token } = receipt;
  const lines = [
    "🧾 Pocket Price Receipt",
    `${token.name ?? "Unknown token"}${token.symbol ? ` (${token.symbol})` : ""}`,
    `Mint: ${token.address}`,
    "--------------------------------",
    `Planned spend: ${fmtUsd(receipt.spendUsd)}`,
    `Current price: ${fmtPrice(receipt.priceUsd)}`,
    `Estimated tokens: ${receipt.estimatedTokens === null ? NOT_RETURNED : `≈ ${fmtAmount(receipt.estimatedTokens)} ${token.symbol ?? ""}`}`,
    `${priceChangeLabel(receipt.priceChange24hSource)}: ${fmtPct(receipt.priceChange24hPct, { signed: true })}`,
    `Amount vs deepest pool reserve: ${fmtPct(receipt.reserveSharePct)} (${receipt.liquidity.label})`,
    `Deepest pool: ${receipt.deepestPool?.name ?? NOT_RETURNED} on ${receipt.deepestPool?.dex ?? NOT_RETURNED}`,
    `Pool reserve: ${fmtUsd(receipt.deepestPool?.reserveUsd ?? null)} · 24h volume: ${fmtUsd(receipt.deepestPool?.volume24hUsd ?? null)}`,
    `Holders: ${fmtCount(receipt.holders.count)}`,
    `Mint authority: ${receipt.safety.mintAuthority} · Freeze authority: ${receipt.safety.freezeAuthority} · Honeypot: ${receipt.safety.honeypot}`,
    receipt.onchain?.status === "ok"
      ? `On-chain (Solana RPC): supply ${receipt.onchain.supplyUiAmount ?? NOT_RETURNED} · decimals ${receipt.onchain.decimals ?? NOT_RETURNED} (CoinGecko ${receipt.onchain.decimalsCoingecko ?? NOT_RETURNED}) · mint authority ${receipt.onchain.mintAuthorityStatus} · freeze authority ${receipt.onchain.freezeAuthorityStatus} · implied FDV ${receipt.onchain.zeroSupply ? "n/a (0 supply)" : fmtUsd(receipt.onchain.impliedFdvUsd)}`
      : "On-chain (Solana RPC): check unavailable",
    "--------------------------------",
    `Source: ${receipt.source}`,
    `Printed: ${receipt.generatedAt}`,
    "Estimate at current price only. No wallet, no trading, not investment advice.",
  ];
  return lines.join("\n");
}

// ---------- API ----------
async function fetchReceipt(address, spendUsd) {
  const response = await fetch("/api/receipt", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ address, spendUsd }),
  });
  const payload = await response.json().catch(() => null);
  if (!response.ok || !payload?.ok) {
    throw new Error(payload?.error?.message ?? `Request failed (HTTP ${response.status}).`);
  }
  return payload.receipt;
}

function setBusy(busy) {
  submitBtn.disabled = busy;
  submitBtn.textContent = busy ? "Printing…" : "Print my receipt";
}

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  errorEl.hidden = true;
  const address = mintInput.value.trim();
  const spendUsd = Number(spendInput.value);
  if (!address) {
    errorEl.textContent = "Paste a Solana mint address first.";
    errorEl.hidden = false;
    mintInput.focus();
    return;
  }
  if (!Number.isFinite(spendUsd) || spendUsd <= 0) {
    errorEl.textContent = "Enter a planned spend greater than $0.";
    errorEl.hidden = false;
    spendInput.focus();
    return;
  }
  setBusy(true);
  statusEl.textContent = "Asking CoinGecko for the latest pool data…";
  try {
    const receipt = await fetchReceipt(address, spendUsd);
    renderReceipt(receipt);
    statusEl.textContent = "Receipt printed. You can save it to your Pocket watchlist below.";
    // If this token is already watched, refresh its last known price.
    const items = loadWatchlist();
    const existing = items.find((i) => i.address === receipt.token.address);
    if (existing) {
      existing.lastPriceUsd = receipt.priceUsd;
      existing.lastCheckedAt = receipt.generatedAt;
      existing.name = receipt.token.name;
      existing.symbol = receipt.token.symbol;
      saveWatchlist(items);
      renderWatchlist();
    }
  } catch (err) {
    errorEl.textContent = err.message;
    errorEl.hidden = false;
    statusEl.textContent = "";
  } finally {
    setBusy(false);
  }
});

$("example-btn").addEventListener("click", () => {
  mintInput.value = EXAMPLE_MINT;
  spendInput.value = "100";
  form.requestSubmit();
});

// ---------- save / copy / download ----------
$("save-btn").addEventListener("click", () => {
  if (!currentReceipt) return;
  const items = loadWatchlist();
  const { token } = currentReceipt;
  const existing = items.find((i) => i.address === token.address);
  if (existing) {
    existing.name = token.name;
    existing.symbol = token.symbol;
    existing.lastPriceUsd = currentReceipt.priceUsd;
    existing.lastCheckedAt = currentReceipt.generatedAt;
    existing.spendUsd = currentReceipt.spendUsd;
    statusEl.textContent = "Already in your Pocket watchlist — price updated.";
  } else {
    items.unshift({
      address: token.address,
      name: token.name,
      symbol: token.symbol,
      spendUsd: currentReceipt.spendUsd,
      lastPriceUsd: currentReceipt.priceUsd,
      lastCheckedAt: currentReceipt.generatedAt,
      target: null,
    });
    statusEl.textContent = "Saved to your Pocket watchlist.";
  }
  saveWatchlist(items);
  renderWatchlist();
});

$("copy-btn").addEventListener("click", async () => {
  if (!currentReceipt) return;
  try {
    await navigator.clipboard.writeText(receiptText(currentReceipt));
    statusEl.textContent = "Receipt text copied.";
  } catch {
    statusEl.textContent = "Copy was blocked by the browser — use Download .txt instead.";
  }
});

$("download-btn").addEventListener("click", () => {
  if (!currentReceipt) return;
  const blob = new Blob([receiptText(currentReceipt)], { type: "text/plain;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `pocket-receipt-${currentReceipt.token.symbol ?? "token"}.txt`;
  a.click();
  URL.revokeObjectURL(url);
});

// ---------- target price (current receipt) ----------
function syncTargetForm() {
  const status = $("target-status");
  if (!currentReceipt) {
    status.textContent = "";
    return;
  }
  const item = loadWatchlist().find((i) => i.address === currentReceipt.token.address);
  if (item?.target) {
    $("target-direction").value = item.target.direction;
    $("target-price").value = String(item.target.targetPriceUsd);
    status.textContent = targetState(item)?.text ?? "";
  } else {
    status.textContent = item
      ? "No target set for this token yet."
      : "Setting a target also saves this token to your Pocket watchlist.";
  }
}

$("target-form").addEventListener("submit", (event) => {
  event.preventDefault();
  if (!currentReceipt) return;
  const direction = $("target-direction").value;
  const targetPriceUsd = Number($("target-price").value);
  if (!Number.isFinite(targetPriceUsd) || targetPriceUsd <= 0) {
    $("target-status").textContent = "Enter a target price greater than $0.";
    return;
  }
  const items = loadWatchlist();
  const { token } = currentReceipt;
  let item = items.find((i) => i.address === token.address);
  if (!item) {
    item = {
      address: token.address,
      name: token.name,
      symbol: token.symbol,
      spendUsd: currentReceipt.spendUsd,
      lastPriceUsd: currentReceipt.priceUsd,
      lastCheckedAt: currentReceipt.generatedAt,
      target: null,
    };
    items.unshift(item);
  }
  item.target = { direction, targetPriceUsd };
  item.lastPriceUsd = currentReceipt.priceUsd;
  item.lastCheckedAt = currentReceipt.generatedAt;
  saveWatchlist(items);
  renderWatchlist();
  syncTargetForm();
});

$("target-clear").addEventListener("click", () => {
  if (!currentReceipt) return;
  const items = loadWatchlist();
  const item = items.find((i) => i.address === currentReceipt.token.address);
  if (item) {
    item.target = null;
    saveWatchlist(items);
    renderWatchlist();
  }
  $("target-price").value = "";
  syncTargetForm();
});

// ---------- watchlist rendering ----------
function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function renderWatchlist() {
  const items = loadWatchlist();
  const list = $("watchlist");
  list.replaceChildren();
  $("watchlist-empty").hidden = items.length > 0;

  for (const item of items) {
    const li = el("li", "watch-item");

    const top = el("div", "row");
    top.append(
      el("span", "name", item.name && item.symbol ? `${item.name} (${item.symbol})` : item.name ?? item.symbol ?? "Unknown token"),
      el("span", "price", fmtPrice(item.lastPriceUsd)),
    );
    li.append(top);
    li.append(el("span", "mono small", item.address));
    li.append(
      el(
        "span",
        "help",
        item.lastCheckedAt
          ? `Last checked ${new Date(item.lastCheckedAt).toLocaleString()} · planned spend ${fmtUsd(item.spendUsd ?? null)}`
          : "Not checked yet.",
      ),
    );

    const state = targetState(item);
    if (state) {
      li.append(
        el("span", state.triggered ? "triggered" : "not-triggered", state.text),
      );
    }

    const actions = el("div", "actions");
    const checkBtn = el("button", "ghost", "Re-print receipt");
    checkBtn.type = "button";
    checkBtn.addEventListener("click", () => {
      mintInput.value = item.address;
      spendInput.value = String(item.spendUsd ?? 100);
      form.requestSubmit();
      window.scrollTo({ top: 0, behavior: "smooth" });
    });
    const removeBtn = el("button", "ghost", "Remove");
    removeBtn.type = "button";
    removeBtn.addEventListener("click", () => {
      saveWatchlist(loadWatchlist().filter((i) => i.address !== item.address));
      renderWatchlist();
      syncTargetForm();
    });
    actions.append(checkBtn, removeBtn);
    li.append(actions);
    list.append(li);
  }
}

$("refresh-all-btn").addEventListener("click", async (event) => {
  const items = loadWatchlist();
  if (items.length === 0) {
    statusEl.textContent = "Your Pocket watchlist is empty.";
    return;
  }
  const btn = event.currentTarget;
  btn.disabled = true;
  btn.textContent = "Refreshing…";
  let failures = 0;
  for (const item of items) {
    try {
      const receipt = await fetchReceipt(item.address, item.spendUsd ?? 100);
      item.lastPriceUsd = receipt.priceUsd;
      item.lastCheckedAt = receipt.generatedAt;
      item.name = receipt.token.name;
      item.symbol = receipt.token.symbol;
    } catch {
      failures += 1;
    }
  }
  saveWatchlist(items);
  renderWatchlist();
  btn.disabled = false;
  btn.textContent = "Refresh prices";
  statusEl.textContent = failures
    ? `Refreshed with ${failures} failure(s) — those prices may be stale.`
    : "Watchlist prices refreshed. Check target status above.";
});

// On load: show saved items and their target status from last known prices.
renderWatchlist();
