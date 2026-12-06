import { afterAll, beforeEach, describe, expect, mock, test } from "bun:test";
import { fakeTable, type Row } from "../helpers/fake-prisma-table";

const dayKey = (i: number): string => new Date(Date.parse("2026-01-01T00:00:00Z") + i * 86_400_000).toISOString().slice(0, 10);

function alignedRows(count: number): { stock: Row[]; bench: Row[] } {
  const stock: Row[] = [];
  const bench: Row[] = [];
  for (let i = 0; i < count + 1; i++) {
    stock.push({ ticker: "RELIANCE", dateKey: dayKey(i), close: 100 * Math.pow(1.001, i), adjustedClose: 100 * Math.pow(1.001, i) });
    bench.push({ name: "NIFTY_50", dateKey: dayKey(i), value: 20000 * Math.pow(1.0005, i) });
  }
  return { stock, bench };
}

const aligned = alignedRows(70);
const thin: Row[] = Array.from({ length: 30 }, (_, i) => ({ ticker: "THIN", dateKey: dayKey(i), close: 50 + i, adjustedClose: 50 + i }));

let betaFixture: { betaFinal: number | null; betaMean: number | null; alphaFinal: number | null; innovationVar: number | null; betaSeries: number[]; nUsed: number; note: string } = {
  betaFinal: null,
  betaMean: null,
  alphaFinal: null,
  innovationVar: null,
  betaSeries: [],
  nUsed: 0,
  note: "",
};
let betaCalls: Array<Array<number>> = [];

const db = {
  stockPricePoint: fakeTable([...aligned.stock, ...thin]),
  marketIndicatorPoint: fakeTable(aligned.bench),
};

const cacheStore = new Map<string, { at: number; value: unknown }>();
const realCacheModule = await import("../../src/lib/market-data/cache");
const realCacheModuleSnapshot = { ...realCacheModule };
const cacheModule = () => ({
  ...realCacheModule,
  cached: async (key: string, ttlMs: number, fn: () => Promise<unknown>) => {
    const hit = cacheStore.get(key);
    if (hit && Date.now() - hit.at < ttlMs) return { key, value: hit.value };
    const value = await fn();
    cacheStore.set(key, { at: Date.now(), value });
    return { key, value };
  },
  cacheDelete: (key: string) => {
    cacheStore.delete(key);
  },
});

const realKalmanEngine = await import("../../src/lib/engine/kalman-beta");
const realKalmanEngineSnapshot = { ...realKalmanEngine };
const kalmanEngine = () => ({
  ...realKalmanEngine,
  kalmanBeta: (marketReturns: number[], stockReturns: number[]) => {
    betaCalls.push([marketReturns.length, stockReturns.length]);
    return { ...betaFixture };
  },
});

const realDbModule = await import("../../src/lib/db");
const realDbModuleSnapshot = { ...realDbModule };
mock.module("@/lib/db", () => ({ db }));
mock.module(require.resolve("@/lib/db"), () => ({ db }));
mock.module("@/lib/market-data/cache", cacheModule);
mock.module(require.resolve("@/lib/market-data/cache"), cacheModule);
mock.module("@/lib/engine/kalman-beta", kalmanEngine);
mock.module(require.resolve("@/lib/engine/kalman-beta"), kalmanEngine);

const { GET } = await import("../../src/app/api/kalman-beta/route");
afterAll(() => {
  mock.module("@/lib/market-data/cache", () => ({ ...realCacheModuleSnapshot }));
  mock.module(require.resolve("@/lib/market-data/cache"), () => ({ ...realCacheModuleSnapshot }));
  mock.module("@/lib/engine/kalman-beta", () => ({ ...realKalmanEngineSnapshot }));
  mock.module(require.resolve("@/lib/engine/kalman-beta"), () => ({ ...realKalmanEngineSnapshot }));
  mock.module("@/lib/db", () => ({ ...realDbModuleSnapshot }));
  mock.module(require.resolve("@/lib/db"), () => ({ ...realDbModuleSnapshot }));
});


const req = (url: string): Request => new Request(url);

beforeEach(() => {
  betaFixture = {
    betaFinal: 1.18,
    betaMean: 1.12,
    alphaFinal: 0.0004,
    innovationVar: 0.00009,
    betaSeries: [1.0, 1.1, 1.2, 1.3, 1.2, 1.1, 1.05, 1.18],
    nUsed: 70,
    note: "the filter's final reading",
  };
  betaCalls = [];
  cacheStore.clear();
});

describe("GET /api/kalman-beta", () => {
  test("missing ?ticker → honest 400", async () => {
    const res = await GET(req("http://localhost/api/kalman-beta"));
    expect(res.status).toBe(400);
    expect((await res.json() as { ok: boolean; error: string }).error).toBe("Missing ?ticker");
  });

  test("enough aligned pairs → the full payload with early/late quartile means", async () => {
    const res = await GET(req("http://localhost/api/kalman-beta?ticker=reliance"));
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      ok: boolean;
      ticker: string;
      nPairs: number;
      firstDateKey: string | null;
      lastDateKey: string | null;
      betaFinal: number | null;
      betaMean: number | null;
      alphaFinal: number | null;
      innovationVar: number | null;
      earlyMean: number | null;
      lateMean: number | null;
      note: string;
    };
    expect(body.ok).toBe(true);
    expect(body.ticker).toBe("RELIANCE");
    expect(body.nPairs).toBe(70);
    expect(body.betaFinal).toBe(1.18);
    expect(body.betaMean).toBe(1.12);
    expect(body.earlyMean).toBeCloseTo(1.05, 5);
    expect(body.lateMean).toBeCloseTo(1.115, 5);
    expect(body.note).toBe("the filter's final reading");
    expect(betaCalls).toEqual([[70, 70]]);
  });

  test("thin history → the abstention envelope (ok:false, nulls, honest note)", async () => {
    const res = await GET(req("http://localhost/api/kalman-beta?ticker=THIN"));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { ok: boolean; nPairs: number; betaFinal: null; note: string };
    expect(body.ok).toBe(false);
    expect(body.nPairs).toBe(29);
    expect(body.betaFinal).toBeNull();
    expect(body.note).toContain("abstained — only 29 aligned daily-return pair(s)");
    expect(body.note).toContain("the prior wearing a filter's clothes");
    expect(betaCalls).toHaveLength(0);
  });

  test("engine abstains (null beta) → payload stays ok:false and the cache entry is dropped", async () => {
    betaFixture = { ...betaFixture, betaFinal: null, betaMean: null, note: "divergent innovations" };
    const res = await GET(req("http://localhost/api/kalman-beta?ticker=RELIANCE"));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { ok: boolean; note: string };
    expect(body.ok).toBe(false);
    expect(body.note).toBe("divergent innovations");
    expect(cacheStore.has("kalman-beta:RELIANCE")).toBe(false);
  });
});

