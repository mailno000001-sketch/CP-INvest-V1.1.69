import { afterAll, beforeEach, describe, expect, mock, test } from "bun:test";
import { fakeTable, type Row } from "../helpers/fake-prisma-table";

const staleStocks: Row[] = [
  { ticker: "RELIANCE", name: "Reliance Industries", yahooSymbol: "RELIANCE.NS", sector: "Energy", exchange: "NSE", price: 1280, marketCapCr: 1740000, week52High: 1600, week52Low: 1100, pe: 24, updatedAt: new Date("2026-11-20T10:00:00Z"), lastYahooAt: new Date("2026-11-20T10:00:00Z") },
];
const stalePoints: Row[] = Array.from({ length: 5 }, (_, i) => ({ ticker: "RELIANCE", dateKey: `2026-11-${String(15 + i).padStart(2, "0")}`, close: 1250 + i * 5 }));

let dossierFixture: Record<string, unknown> = {};
let dossierThrows = false;
let dossierCalls: Array<{ ticker: string; opts: Record<string, unknown> }> = [];

const db = {
  liveStock: fakeTable(staleStocks),
  stockPricePoint: fakeTable(stalePoints),
};

const realLiveStockModule = await import("../../src/lib/market-data/live-stock");
const realLiveStockModuleSnapshot = { ...realLiveStockModule };
const liveStockModule = () => ({
  ...realLiveStockModule,
  buildLiveDossier: async (ticker: string, opts: Record<string, unknown>) => {
    dossierCalls.push({ ticker, opts });
    if (dossierThrows) throw new Error("yahoo timeout");
    return JSON.parse(JSON.stringify(dossierFixture));
  },
});

const realDbModule = await import("../../src/lib/db");
const realDbModuleSnapshot = { ...realDbModule };
mock.module("@/lib/db", () => ({ db }));
mock.module(require.resolve("@/lib/db"), () => ({ db }));
mock.module("@/lib/market-data/live-stock", liveStockModule);
mock.module(require.resolve("@/lib/market-data/live-stock"), liveStockModule);

const { GET } = await import("../../src/app/api/live/stock/route");
afterAll(() => {
  mock.module("@/lib/market-data/live-stock", () => ({ ...realLiveStockModuleSnapshot }));
  mock.module(require.resolve("@/lib/market-data/live-stock"), () => ({ ...realLiveStockModuleSnapshot }));
  mock.module("@/lib/db", () => ({ ...realDbModuleSnapshot }));
  mock.module(require.resolve("@/lib/db"), () => ({ ...realDbModuleSnapshot }));
});


const req = (url: string): Request => new Request(url);

beforeEach(() => {
  dossierFixture = {
    ticker: "RELIANCE",
    quote: { price: 1290, priceSource: "yahoo-chart-live" },
    sources: [{ name: "Yahoo", status: "ok" }],
  };
  dossierThrows = false;
  dossierCalls = [];
});

describe("GET /api/live/stock — the live dossier", () => {
  test("missing ticker → 400", async () => {
    const res = await GET(req("http://localhost/api/live/stock"));
    expect(res.status).toBe(400);
    expect((await res.json() as { ok: boolean; error: string }).error).toBe("ticker is required");
  });

  test("invalid ticker characters → 400", async () => {
    const res = await GET(req("http://localhost/api/live/stock?ticker=BAD%24TICKER"));
    expect(res.status).toBe(400);
    expect((await res.json() as { error: string }).error).toBe("invalid ticker");
    expect(dossierCalls).toHaveLength(0);
  });

  test("happy path → { ok: true, dossier } with exchange/range/intel opts forwarded", async () => {
    const res = await GET(req("http://localhost/api/live/stock?ticker=reliance&exchange=BSE&range=5y&intel=0"));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { ok: boolean; dossier: Record<string, unknown> };
    expect(body.ok).toBe(true);
    expect(body.dossier).toEqual(dossierFixture);
    expect(dossierCalls).toEqual([{ ticker: "RELIANCE", opts: { exchange: "BSE", withIntel: false, range: "5y" } }]);
  });

  test("unknown range and exchange fall back to 1y / undefined", async () => {
    await GET(req("http://localhost/api/live/stock?ticker=RELIANCE&range=17y&exchange=LSE"));
    expect(dossierCalls[0].opts).toEqual({ exchange: undefined, withIntel: true, range: "1y" });
  });

  test("live fetch fails → the honest db-stale fallback dossier", async () => {
    dossierThrows = true;
    const res = await GET(req("http://localhost/api/live/stock?ticker=RELIANCE"));
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      ok: boolean;
      dossier: {
        ticker: string;
        name: string;
        quote: { price: number | null; priceSource: string; lastKnownAt: string | null };
        chart: { points: Array<Record<string, unknown>> };
        screener: { available: boolean; note: string };
        intelligence: null;
        sources: Array<{ name: string; status: string; note: string }>;
      };
    };
    expect(body.ok).toBe(true);
    expect(body.dossier.quote.price).toBe(1280);
    expect(body.dossier.quote.priceSource).toBe("db-stale");
    expect(body.dossier.chart.points).toHaveLength(5);
    expect(body.dossier.screener.available).toBe(false);
    expect(body.dossier.sources[0]).toMatchObject({ name: "Local database (offline fallback)", status: "partial" });
    expect(body.dossier.sources[0].note).toContain("honestly stale");
  });

  test("live fails and no stored row either → honest 502", async () => {
    dossierThrows = true;
    const emptyDb = { liveStock: fakeTable([]), stockPricePoint: fakeTable([]) };
    mock.module("@/lib/db", () => ({ db: emptyDb }));
    mock.module(require.resolve("@/lib/db"), () => ({ db: emptyDb }));
    const fresh = await import(`../../src/app/api/live/stock/route?iso=${("empty" as string)}`);
    const res = await fresh.GET(req("http://localhost/api/live/stock?ticker=UNKNOWNCO"));
    expect(res.status).toBe(502);
    const body = (await res.json()) as { ok: boolean; error: string };
    expect(body.ok).toBe(false);
    expect(body.error).toContain("Live dossier fetch failed for UNKNOWNCO");
    mock.module("@/lib/db", () => ({ db }));
    mock.module(require.resolve("@/lib/db"), () => ({ db }));
  });
});

