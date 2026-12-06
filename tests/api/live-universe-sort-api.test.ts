import { beforeEach, describe, expect, mock, test } from "bun:test";

interface UniRow {
  ticker: string;
  sid?: string | null;
  name: string;
  type: string;
  sector?: string | null;
  yahooSymbol?: string | null;
  exchange?: string | null;
  price?: number | null;
  marketCapCr?: number | null;
  pe?: number | null;
  changePct?: number | null;
  volume?: number | null;
  week52High?: number | null;
  week52Low?: number | null;
}

const rows: UniRow[] = [
  { ticker: "AAA", name: "Alpha Industries", type: "stock", sector: "Cement", exchange: "NSE", price: 100, marketCapCr: 1_000, pe: 10, changePct: 1.5, volume: 5_000, week52High: 120, week52Low: 80 },
  { ticker: "BBB", name: "Beta Chemicals", type: "stock", sector: "Aerospace", exchange: "NSE", price: 200, marketCapCr: 5_000, pe: 50, changePct: -2.5, volume: 50_000, week52High: 250, week52Low: 150 },
  { ticker: "CCC", name: "Null Metrics", type: "stock", sector: null, exchange: null, price: null, marketCapCr: null, pe: null, changePct: null, volume: null, week52High: null, week52Low: null },
  { ticker: "DDD", name: "Dormant Scrip", type: "stock", sector: "  ", exchange: "BSE", price: 75, marketCapCr: 100, pe: 5, changePct: 0, volume: 0, week52High: 75, week52Low: 75 },
];

const realUniverse = await import("../../src/lib/market-data/universe");
const universeMock = () => ({
  ...realUniverse,
  getLiveUniverse: async () => ({ rows, fetchedAt: "2026-10-10T00:00:00.000Z", withQuotes: true, total: rows.length, sync: null }),
  getUniverseSectors: () => ["Cement", "Aerospace"],
});
mock.module("@/lib/market-data/universe", universeMock);
mock.module(require.resolve("../../src/lib/market-data/universe"), universeMock);

const ROUTE = require.resolve("../../src/app/api/live/universe/route") + "?iso=live-universe-sort-api-test";
if (require.cache[ROUTE]) delete require.cache[ROUTE];
const { GET } = (await import(ROUTE)) as typeof import("../../src/app/api/live/universe/route");

const req = (url: string) => new Request(url);

const tickers = async (url: string): Promise<string[]> => {
  const res = await GET(req(url));
  expect(res.status).toBe(200);
  const body = (await res.json()) as { rows: UniRow[] };
  return body.rows.map((r) => r.ticker);
};

beforeEach(() => {

});

describe("GET /api/live/universe — v1.7.10 sort contract", () => {
  test("pe desc → REAL PEs first, undisclosed-PE rows LAST (the live-caught flip bug)", async () => {
    expect(await tickers("http://t/api/live/universe?sort=pe&dir=desc&type=stock")).toEqual(["BBB", "AAA", "DDD", "CCC"]);
  });

  test("pe asc → cheapest first, undisclosed STILL LAST", async () => {
    expect(await tickers("http://t/api/live/universe?sort=pe&dir=asc&type=stock")).toEqual(["DDD", "AAA", "BBB", "CCC"]);
  });

  test("mcap desc/asc → nulls last both directions (AAA 1,000 · BBB 5,000 · DDD 100)", async () => {
    expect(await tickers("http://t/api/live/universe?sort=mcap&dir=desc&type=stock")).toEqual(["BBB", "AAA", "DDD", "CCC"]);
    expect(await tickers("http://t/api/live/universe?sort=mcap&dir=asc&type=stock")).toEqual(["DDD", "AAA", "BBB", "CCC"]);
  });

  test("w52pos: only computable rows rank (DDD's high==low → null → nullish tail with CCC, tie on ticker)", async () => {

    expect(await tickers("http://t/api/live/universe?sort=w52pos&dir=desc&type=stock")).toEqual(["AAA", "BBB", "CCC", "DDD"]);
  });

  test("sector: A→Z with empty/unknown sectors LAST in BOTH directions", async () => {

    expect(await tickers("http://t/api/live/universe?sort=sector&dir=asc&type=stock")).toEqual(["BBB", "AAA", "CCC", "DDD"]);
    expect(await tickers("http://t/api/live/universe?sort=sector&dir=desc&type=stock")).toEqual(["AAA", "BBB", "CCC", "DDD"]);
  });

  test("name desc flips the value order but never the null placement", async () => {
    expect(await tickers("http://t/api/live/universe?sort=name&dir=desc&type=stock")).toEqual(["CCC", "DDD", "BBB", "AAA"]);
  });

  test("default (no sort param) → mcap desc", async () => {
    expect(await tickers("http://t/api/live/universe?type=stock")).toEqual(["BBB", "AAA", "DDD", "CCC"]);
  });
});
