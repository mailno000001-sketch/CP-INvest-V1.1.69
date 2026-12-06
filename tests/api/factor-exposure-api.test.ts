import { afterAll, beforeEach, describe, expect, mock, test } from "bun:test";
import { fakeTable, type Row } from "../helpers/fake-prisma-table";

const screenerRows: Array<Record<string, unknown>> = [
  { ticker: "AAA", sector: "IT", marketCapCr: 5000, compounderScore: 80, iiScore: 70, bqScore: 60, longTermScore: 75 },
  { ticker: "BBB", sector: "Energy", marketCapCr: 3000, compounderScore: 60, iiScore: 50, bqScore: 40, longTermScore: 55 },
  { ticker: "CCC", sector: null, marketCapCr: null, compounderScore: 40, iiScore: 30, bqScore: null, longTermScore: null },
];

const benchRows: Row[] = Array.from({ length: 260 }, (_, i) => ({ symbol: "NIFTY_50_TRI", dateKey: `2026-${String(Math.floor(i / 30) + 1).padStart(2, "0")}-${String((i % 30) + 1).padStart(2, "0")}`, close: 20000 + i }));

const priceRows: Row[] = Array.from({ length: 120 }, (_, i) => ({ ticker: "AAA", dateKey: `2026-${String(Math.floor(i / 30) + 1).padStart(2, "0")}-${String((i % 30) + 1).padStart(2, "0")}`, close: 100 + i, adjustedClose: 100 + i, volume: 1000 }));

let exposureFixture: Record<string, unknown> = {};
let momentumFixture: { score: number | null; scoreBreakdown: { maxAchievable: number } } = { score: null, scoreBreakdown: { maxAchievable: 100 } };
let rowsThrows = false;

const db = {
  benchmarkRow: fakeTable(benchRows),
  stockPricePoint: fakeTable(priceRows),
};

const realAnalyticsModule = await import("../../src/lib/analytics-service");
const realAnalyticsModuleSnapshot = { ...realAnalyticsModule };
const analyticsModule = () => ({
  ...realAnalyticsModule,
  getScreenerRows: async () => {
    if (rowsThrows) throw new Error("screener cold");
    return screenerRows.map((r) => ({ ...r }));
  },
});

const realFactorEngine = await import("../../src/lib/engine/factor-exposure");
const realFactorEngineSnapshot = { ...realFactorEngine };
const factorEngine = () => ({
  ...realFactorEngine,
  factorExposure: (input: { rows: Array<Record<string, unknown>> }) => {
    exposureFixture = { ...exposureFixture, rowsStudied: input.rows.length };
    return { ...exposureFixture };
  },
});

const realMomentumEngine = await import("../../src/lib/engine/momentum-score");
const realMomentumEngineSnapshot = { ...realMomentumEngine };
const momentumEngine = () => ({
  ...realMomentumEngine,
  computeMomentumScore: () => ({ ...momentumFixture }),
});

const realDbModule = await import("../../src/lib/db");
const realDbModuleSnapshot = { ...realDbModule };
mock.module("@/lib/db", () => ({ db }));
mock.module(require.resolve("@/lib/db"), () => ({ db }));
mock.module("@/lib/analytics-service", analyticsModule);
mock.module(require.resolve("@/lib/analytics-service"), analyticsModule);
mock.module("@/lib/engine/factor-exposure", factorEngine);
mock.module(require.resolve("@/lib/engine/factor-exposure"), factorEngine);
mock.module("@/lib/engine/momentum-score", momentumEngine);
mock.module(require.resolve("@/lib/engine/momentum-score"), momentumEngine);

const { GET } = await import("../../src/app/api/factor-exposure/route");
afterAll(() => {
  mock.module("@/lib/analytics-service", () => ({ ...realAnalyticsModuleSnapshot }));
  mock.module(require.resolve("@/lib/analytics-service"), () => ({ ...realAnalyticsModuleSnapshot }));
  mock.module("@/lib/engine/factor-exposure", () => ({ ...realFactorEngineSnapshot }));
  mock.module(require.resolve("@/lib/engine/factor-exposure"), () => ({ ...realFactorEngineSnapshot }));
  mock.module("@/lib/engine/momentum-score", () => ({ ...realMomentumEngineSnapshot }));
  mock.module(require.resolve("@/lib/engine/momentum-score"), () => ({ ...realMomentumEngineSnapshot }));
  mock.module("@/lib/db", () => ({ ...realDbModuleSnapshot }));
  mock.module(require.resolve("@/lib/db"), () => ({ ...realDbModuleSnapshot }));
});


const req = (url: string): Request => new Request(url);

beforeEach(() => {
  exposureFixture = { sectorBets: ["IT tilt"], sizeBet: "large-cap tilt" };
  momentumFixture = { score: 55, scoreBreakdown: { maxAchievable: 100 } };
  rowsThrows = false;
});

describe("GET /api/factor-exposure", () => {
  test("top rows by the chosen score, momentum measured, exposure relayed", async () => {
    const res = await GET(req("http://localhost/api/factor-exposure?scoreKey=compounder&limit=10"));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { result: Record<string, unknown>; scoreKey: string; limit: number; universeRows: number; momentumWired: number; note: string };
    expect(body.scoreKey).toBe("compounder");
    expect(body.limit).toBe(10);
    expect(body.universeRows).toBe(3);
    expect(body.momentumWired).toBe(1);
    expect(body.result).toMatchObject({ sectorBets: ["IT tilt"], rowsStudied: 3 });
    expect(body.note).toContain("X-ray over the screener's own cross-section");
    expect(body.note).toContain("momentum tilt is measured");
  });

  test("unknown scoreKey falls back to compounder", async () => {
    const res = await GET(req("http://localhost/api/factor-exposure?scoreKey=bogus"));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { scoreKey: string };
    expect(body.scoreKey).toBe("compounder");
  });

  test("benchmark read failure → momentum legs abstain, the X-ray still answers", async () => {
    const brokenBench = {
      benchmarkRow: {
        findMany: async () => {
          throw new Error("bench unavailable");
        },
      },
      stockPricePoint: fakeTable(priceRows),
    };
    mock.module("@/lib/db", () => ({ db: brokenBench }));
    mock.module(require.resolve("@/lib/db"), () => ({ db: brokenBench }));
    const fresh = await import(`../../src/app/api/factor-exposure/route?iso=${("nobench" as string)}`);
    const res = await fresh.GET(req("http://localhost/api/factor-exposure"));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { momentumWired: number };
    expect(body.momentumWired).toBe(0);
    mock.module("@/lib/db", () => ({ db }));
    mock.module(require.resolve("@/lib/db"), () => ({ db }));
  });

  test("screener universe failure → honest 500", async () => {
    rowsThrows = true;
    const res = await GET(req("http://localhost/api/factor-exposure"));
    expect(res.status).toBe(500);
    const body = (await res.json()) as { ok: boolean; error: string };
    expect(body.ok).toBe(false);
    expect(body.error).toBe("The factor-exposure X-ray failed");
  });
});

