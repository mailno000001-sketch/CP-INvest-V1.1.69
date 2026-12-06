import { afterAll, beforeEach, describe, expect, mock, test } from "bun:test";
import { fakeTable, type Row } from "../helpers/fake-prisma-table";

const GSEC_10Y_NAME = "GSEC_10Y";
const BENCHMARK_INDEX_NAME = "NIFTY_50";

const MACRO_NAMES: Record<string, string> = {
  GSEC_2Y: "India 2Y G-sec yield",
  REPO_RATE: "India repo rate",
};

const months: string[] = [];
for (let i = 0; i < 40; i++) {
  const d = new Date(Date.UTC(2023, 8 + i, 1));
  months.push(d.toISOString().slice(0, 7));
}

const points: Row[] = [];
for (const m of months) {
  points.push({ name: BENCHMARK_INDEX_NAME, dateKey: `${m}-28`, value: 20000 + Math.random() * 100 });
  points.push({ name: GSEC_10Y_NAME, dateKey: `${m}-28`, value: 6 + Math.random() * 0.5 });
}
points.push({ name: "THIN_SERIES", dateKey: "2026-11-28", value: 1 });

let grangerFixture: Record<string, unknown> = {};
let grangerCalls: Array<Array<number>> = [];
let grangerThrows = false;

const db = {
  marketIndicatorPoint: fakeTable(points),
};

const realGrangerEngine = await import("../../src/lib/engine/granger");
const realGrangerEngineSnapshot = { ...realGrangerEngine };
const grangerEngine = () => ({
  ...realGrangerEngine,
  grangerCausality: (cause: number[], effect: number[], lag: number) => {
    grangerCalls.push([cause.length, effect.length]);
    if (grangerThrows) throw new Error("granger kernel exploded");
    return { ...grangerFixture, lag };
  },
});

const realIndicatorsModule = await import("../../src/lib/market-data/market-indicators");
const realIndicatorsModuleSnapshot = { ...realIndicatorsModule };
const indicatorsModule = () => ({
  ...realIndicatorsModule,
  GSEC_10Y_NAME,
  ...Object.fromEntries(Object.entries(MACRO_NAMES).map(([k]) => [`${k}_NAME`, k])),
  GSEC_2Y_NAME: "GSEC_2Y",
  REPO_RATE_NAME: "REPO_RATE",
  CPI_YOY_NAME: "CPI_YOY",
  IIP_YOY_NAME: "IIP_YOY",
  GDP_GROWTH_NAME: "GDP_GROWTH",
  INDIA_VIX_NAME: "INDIA_VIX",
  USDINR_NAME: "USDINR",
  BRENT_CRUDE_NAME: "BRENT_CRUDE",
  WTI_CRUDE_NAME: "WTI_CRUDE",
  GOLD_NAME: "GOLD",
  SPX_NAME: "SPX",
  US_10Y_NAME: "US_10Y",
  DXY_NAME: "DXY",
  HANG_SENG_NAME: "HANG_SENG",
  NIKKEI_225_NAME: "NIKKEI_225",
  EM_PROXY_NAME: "EM_PROXY",
});

const realBenchmarkModule = await import("../../src/lib/market-data/benchmark-index");
const realBenchmarkModuleSnapshot = { ...realBenchmarkModule };
const benchmarkModule = () => ({ ...realBenchmarkModule, BENCHMARK_INDEX_NAME });

const realDbModule = await import("../../src/lib/db");
const realDbModuleSnapshot = { ...realDbModule };
mock.module("@/lib/db", () => ({ db }));
mock.module(require.resolve("@/lib/db"), () => ({ db }));
mock.module("@/lib/engine/granger", grangerEngine);
mock.module(require.resolve("@/lib/engine/granger"), grangerEngine);
mock.module("@/lib/market-data/market-indicators", indicatorsModule);
mock.module(require.resolve("@/lib/market-data/market-indicators"), indicatorsModule);
mock.module("@/lib/market-data/benchmark-index", benchmarkModule);
mock.module(require.resolve("@/lib/market-data/benchmark-index"), benchmarkModule);

const G = globalThis as typeof globalThis & { __factorMathMemo?: { at: number; payload: unknown } };

afterAll(() => {
  mock.module("@/lib/engine/granger", () => ({ ...realGrangerEngineSnapshot }));
  mock.module(require.resolve("@/lib/engine/granger"), () => ({ ...realGrangerEngineSnapshot }));
  mock.module("@/lib/market-data/market-indicators", () => ({ ...realIndicatorsModuleSnapshot }));
  mock.module(require.resolve("@/lib/market-data/market-indicators"), () => ({ ...realIndicatorsModuleSnapshot }));
  mock.module("@/lib/market-data/benchmark-index", () => ({ ...realBenchmarkModuleSnapshot }));
  mock.module(require.resolve("@/lib/market-data/benchmark-index"), () => ({ ...realBenchmarkModuleSnapshot }));
  mock.module("@/lib/db", () => ({ ...realDbModuleSnapshot }));
  mock.module(require.resolve("@/lib/db"), () => ({ ...realDbModuleSnapshot }));
});

const freshRoute = async (): Promise<typeof import("../../src/app/api/factor-math/route")> => {
  return await import(`../../src/app/api/factor-math/route?iso=${Math.random()}`);
};

beforeEach(() => {
  grangerFixture = { verdict: "no-evidence", pValue: 0.42, fStat: 0.9, n: 36, significant: false, note: "no lead" };
  grangerCalls = [];
  grangerThrows = false;
  delete G.__factorMathMemo;
});

describe("GET /api/factor-math — the macro Granger screen", () => {
  test("series with >= 30 aligned contiguous months screened; thin ones skipped", async () => {
    const fresh = await freshRoute();
    const res = await fresh.GET();
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      ok: boolean;
      granger: Array<{ seriesKey: string; verdict: string; pValue: number | null; n: number }>;
      premia: Array<unknown>;
      fm: { r2Mean: null; nPeriodsUsed: number; note: string };
      meta: { monthsTested: number; seriesTested: number; note: string };
    };
    expect(body.ok).toBe(true);
    expect(body.granger).toHaveLength(1);
    expect(body.granger[0].seriesKey).toBe(GSEC_10Y_NAME);
    expect(body.granger[0].verdict).toBe("no-evidence");
    expect(body.premia).toEqual([]);
    expect(body.fm.r2Mean).toBeNull();
    expect(body.fm.note).toContain("every premium stays null by design");
    expect(body.meta.seriesTested).toBe(1);
    expect(body.meta.monthsTested).toBe(36);
    expect(body.meta.note).toContain("1 of 17 candidate series screened");
    expect(body.meta.note).toContain("16 skipped for thin history");
    expect(grangerCalls).toEqual([[36, 36]]);
  });

  test("a passing series earns the causes verdict and the memo warms", async () => {
    grangerFixture = { verdict: "causes", pValue: 0.01, fStat: 5.2, n: 36, significant: true, note: "strong lead" };
    const fresh = await freshRoute();
    const res = await fresh.GET();
    const body = (await res.json()) as { granger: Array<{ verdict: string }> };
    expect(body.granger[0].verdict).toBe("causes");
    expect(G.__factorMathMemo).not.toBeUndefined();
  });

  test("no series qualifies → the refusal note names the state honestly", async () => {
    const emptyDb = { marketIndicatorPoint: fakeTable([]) };
    mock.module("@/lib/db", () => ({ db: emptyDb }));
    mock.module(require.resolve("@/lib/db"), () => ({ db: emptyDb }));
    const fresh = await import(`../../src/app/api/factor-math/route?iso=${("nodata" as string)}`);
    const res = await fresh.GET();
    expect(res.status).toBe(200);
    const body = (await res.json()) as { ok: boolean; granger: Array<unknown>; meta: { note: string } };
    expect(body.ok).toBe(true);
    expect(body.granger).toEqual([]);
    expect(body.meta.note).toContain("Nothing is fabricated");
    expect(body.meta.note).toContain("empty by refusal");
    expect(G.__factorMathMemo).toBeUndefined();
    mock.module("@/lib/db", () => ({ db }));
    mock.module(require.resolve("@/lib/db"), () => ({ db }));
  });

  test("engine crash → the ok:false refusal envelope, never a fabricated panel", async () => {
    grangerThrows = true;
    const fresh = await freshRoute();
    const res = await fresh.GET();
    expect(res.status).toBe(200);
    const body = (await res.json()) as { ok: boolean; granger: Array<unknown>; meta: { note: string } };
    expect(body.ok).toBe(false);
    expect(body.granger).toEqual([]);
    expect(body.meta.note).toContain("nothing is fabricated");
  });
});

