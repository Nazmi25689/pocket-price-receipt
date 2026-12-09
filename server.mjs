// Pocket Price Receipt server: zero-dependency Node.js 20+.
// Serves the static UI and a small JSON API. The CoinGecko API key is
// read from the environment / .env on the server only and is never sent
// to the browser, logged, or included in error responses.
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { existsSync, readFileSync } from "node:fs";
import { dirname, extname, join, normalize } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  buildReceipt,
  isValidSolanaAddress,
  validateSpendUsd,
} from "./src/receipt.mjs";
import { fetchSolanaMint } from "./src/solana.mjs";

const ROOT = dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = join(ROOT, "public");
const MAX_BODY_BYTES = 16 * 1024;
const COINGECKO_BASE =
  "https://pro-api.coingecko.com/api/v3/onchain/networks/solana/tokens";

// Minimal .env loader (KEY=VALUE per line). Existing environment wins.
function loadDotEnv() {
  const envPath = join(ROOT, ".env");
  if (!existsSync(envPath)) return;
  for (const line of readFileSync(envPath, "utf8").split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eq = trimmed.indexOf("=");
    if (eq === -1) continue;
    const key = trimmed.slice(0, eq).trim();
    let value = trimmed.slice(eq + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (key && process.env[key] === undefined) process.env[key] = value;
  }
}
loadDotEnv();

const PORT = Number(process.env.PORT) || 3000;

function apiKey() {
  const key = process.env.COINGECKO_API_KEY;
  return typeof key === "string" && key.trim() ? key.trim() : null;
}

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".txt": "text/plain; charset=utf-8",
};

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
    "x-content-type-options": "nosniff",
  });
  res.end(body);
}

function sendError(res, status, code, message) {
  sendJson(res, status, { ok: false, error: { code, message } });
}

async function serveStatic(req, res, pathname) {
  const relative = pathname === "/" ? "index.html" : pathname.slice(1);
  const filePath = normalize(join(PUBLIC_DIR, relative));
  if (!filePath.startsWith(PUBLIC_DIR)) {
    sendError(res, 404, "not_found", "Not found.");
    return;
  }
  try {
    const content = await readFile(filePath);
    res.writeHead(200, {
      "content-type": MIME[extname(filePath)] ?? "application/octet-stream",
      "x-content-type-options": "nosniff",
      "referrer-policy": "no-referrer",
      "content-security-policy":
        "default-src 'self'; img-src 'self' https: data:; style-src 'self'; script-src 'self'; connect-src 'self'",
    });
    res.end(req.method === "HEAD" ? undefined : content);
  } catch {
    sendError(res, 404, "not_found", "Not found.");
  }
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on("data", (chunk) => {
      total += chunk.length;
      if (total > MAX_BODY_BYTES) {
        reject(Object.assign(new Error("Request body too large."), { status: 413, code: "body_too_large" }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}"));
      } catch {
        reject(Object.assign(new Error("Request body must be valid JSON."), { status: 400, code: "invalid_json" }));
      }
    });
    req.on("error", reject);
  });
}

async function fetchCoinGecko(path, key) {
  const response = await fetch(`${COINGECKO_BASE}${path}`, {
    headers: { accept: "application/json", "x-cg-pro-api-key": key },
    signal: AbortSignal.timeout(12_000),
    redirect: "error",
  });
  if (!response.ok) {
    // Drain without surfacing the upstream body (it adds nothing for users
    // and must never risk echoing credential-related detail).
    await response.text().catch(() => "");
    return { ok: false, status: response.status, data: null };
  }
  return { ok: true, status: response.status, data: await response.json() };
}

async function fetchOptionalCoinGecko(path, key) {
  try {
    return await fetchCoinGecko(path, key);
  } catch {
    // An optional timeout, network failure or invalid JSON must not hide
    // an otherwise valid receipt. Keep those fields unavailable.
    return { ok: false, data: null };
  }
}

async function handleReceipt(req, res) {
  let body;
  try {
    body = await readJsonBody(req);
  } catch (err) {
    sendError(res, err.status ?? 400, err.code ?? "bad_request", err.message);
    return;
  }

  const address = typeof body?.address === "string" ? body.address.trim() : "";
  if (!isValidSolanaAddress(address)) {
    sendError(res, 400, "invalid_address", "Enter a valid Solana mint address (base58, 32 bytes).");
    return;
  }
  const spend = validateSpendUsd(body?.spendUsd);
  if (!spend.ok) {
    sendError(res, 400, "invalid_spend", spend.error);
    return;
  }

  const key = apiKey();
  if (!key) {
    sendError(
      res,
      503,
      "missing_api_key",
      "Server is not configured: COINGECKO_API_KEY is missing. Copy .env.example to .env and add your CoinGecko Pro API key.",
    );
    return;
  }

  const encoded = encodeURIComponent(address);
  let tokenResult;
  let infoResult;
  let ohlcvResult;
  let onchainMint;
  try {
    // Solana RPC is read-only enrichment and never throws: an RPC failure
    // yields {status:"error"} and the CoinGecko receipt renders unchanged.
    [tokenResult, infoResult, ohlcvResult, onchainMint] = await Promise.all([
      fetchCoinGecko(`/${encoded}?include=top_pools&include_composition=true`, key),
      fetchOptionalCoinGecko(`/${encoded}/info`, key),
      fetchOptionalCoinGecko(`/${encoded}/ohlcv/day?aggregate=1&limit=8`, key),
      fetchSolanaMint(address),
    ]);
  } catch {
    sendError(res, 502, "upstream_unreachable", "Could not reach CoinGecko. Please try again shortly.");
    return;
  }

  if (!tokenResult.ok) {
    if (tokenResult.status === 404) {
      sendError(res, 404, "token_not_found", "CoinGecko has no Solana token data for that mint address.");
    } else if (tokenResult.status === 429) {
      sendError(res, 429, "rate_limited", "CoinGecko rate limit reached. Please wait and try again.");
    } else if (tokenResult.status === 401 || tokenResult.status === 403) {
      sendError(res, 502, "upstream_auth", "CoinGecko rejected the server's API key. Check the server configuration.");
    } else {
      sendError(res, 502, "upstream_error", `CoinGecko returned HTTP ${tokenResult.status}. Please try again shortly.`);
    }
    return;
  }

  // Info and OHLCV are enrichments: if they fail, their fields stay null
  // ("Not returned") instead of failing the whole receipt or faking zeros.
  const receipt = buildReceipt({
    address,
    spendUsd: spend.value,
    tokenPayload: tokenResult.data,
    infoPayload: infoResult.ok ? infoResult.data : null,
    ohlcvPayload: ohlcvResult.ok ? ohlcvResult.data : null,
    onchainMint,
  });
  sendJson(res, 200, { ok: true, receipt });
}

export const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url ?? "/", "http://localhost");
    if (url.pathname === "/api/health") {
      if (req.method !== "GET") return sendError(res, 405, "method_not_allowed", "Use GET.");
      return sendJson(res, 200, {
        ok: true,
        service: "pocket-price-receipt",
        coingeckoConfigured: Boolean(apiKey()),
        solanaRpc: "mainnet-beta (read-only)",
        time: new Date().toISOString(),
      });
    }
    if (url.pathname === "/api/receipt") {
      if (req.method !== "POST") return sendError(res, 405, "method_not_allowed", "Use POST.");
      return await handleReceipt(req, res);
    }
    if (url.pathname.startsWith("/api/")) {
      return sendError(res, 404, "not_found", "Unknown API route.");
    }
    if (req.method !== "GET" && req.method !== "HEAD") {
      return sendError(res, 405, "method_not_allowed", "Use GET.");
    }
    return await serveStatic(req, res, url.pathname);
  } catch {
    if (!res.headersSent) sendError(res, 500, "internal_error", "Unexpected server error.");
    return undefined;
  }
});

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  server.listen(PORT, () => {
    console.log(`Pocket Price Receipt listening on http://localhost:${PORT}`);
    console.log(`CoinGecko API key configured: ${Boolean(apiKey())}`);
  });
}
