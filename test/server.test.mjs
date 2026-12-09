import assert from "node:assert/strict";
import { once } from "node:events";
import { test } from "node:test";
import { server } from "../server.mjs";

const USDC = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const token = () => Response.json({ data: { attributes: { price_usd: "2", symbol: "USDC" } } });
const info = () => Response.json({ data: { attributes: { holders: { count: 42 } } } });
const history = () => Response.json({ data: { attributes: { ohlcv_list: [
  [86400, 2, 2, 2, 2], [172800, 3, 3, 3, 3],
] } } });
const reject = async () => { throw new TypeError("mock upstream network failure"); };
const malformed = () => new Response("not JSON", { status: 200 });

test("POST /api/receipt tolerates optional upstream failures but preserves core errors", async (t) => {
  const originalKey = process.env.COINGECKO_API_KEY;
  process.env.COINGECKO_API_KEY = "fake-test-key";
  t.after(() => {
    if (originalKey === undefined) delete process.env.COINGECKO_API_KEY;
    else process.env.COINGECKO_API_KEY = originalKey;
  });

  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => new Promise((resolve, reject) => {
    server.close((err) => err ? reject(err) : resolve());
    server.closeIdleConnections();
  }));
  const localFetch = globalThis.fetch;
  const endpoint = `http://127.0.0.1:${server.address().port}/api/receipt`;

  const cases = [
    {
      name: "info transport failure leaves history and the estimate available",
      optionalInfo: reject, optionalHistory: history,
      expected: { status: 200, holders: null, points: 2 },
    },
    {
      name: "invalid history JSON leaves holder count and estimate available",
      optionalInfo: info, optionalHistory: malformed,
      expected: { status: 200, holders: 42, points: 0 },
    },
    {
      name: "optional non-2xx response does not hide the receipt",
      optionalInfo: () => new Response("", { status: 429 }), optionalHistory: history,
      expected: { status: 200, holders: null, points: 2 },
    },
    {
      name: "core transport failure remains a 502",
      core: reject,
      expected: { status: 502, code: "upstream_unreachable" },
    },
    {
      name: "core not-found response remains a 404",
      core: () => new Response("", { status: 404 }),
      expected: { status: 404, code: "token_not_found" },
    },
  ];

  for (const entry of cases) {
    await t.test(entry.name, async (subtest) => {
      subtest.mock.method(globalThis, "fetch", async (url, options) => {
        const { hostname, pathname } = new URL(url);
        if (options?.method === "POST") return Response.json({ error: { message: "stub unavailable" } });
        if (hostname !== "pro-api.coingecko.com") throw new Error("Unexpected upstream host: " + hostname);
        if (pathname.endsWith("/info")) return (entry.optionalInfo ?? info)();
        if (pathname.endsWith("/ohlcv/day")) return (entry.optionalHistory ?? history)();
        return (entry.core ?? token)();
      });
      const response = await localFetch(endpoint, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ address: USDC, spendUsd: 100 }),
      });
      const result = await response.json();
      assert.equal(response.status, entry.expected.status);
      if (entry.expected.status !== 200) {
        assert.equal(result.error.code, entry.expected.code);
        return;
      }
      assert.equal(result.ok, true);
      assert.equal(result.receipt.estimatedTokens, 50);
      assert.equal(result.receipt.holders.count, entry.expected.holders);
      assert.equal(result.receipt.sparkline7d.length, entry.expected.points);
    });
  }
});
