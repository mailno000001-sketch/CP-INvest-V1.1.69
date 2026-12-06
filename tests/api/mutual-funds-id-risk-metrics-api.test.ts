import { afterAll, beforeEach, describe, expect, mock, test } from "bun:test";
import { fakeTable, type Row } from "../helpers/fake-prisma-table";

const MF_MARKET_SERIES = "NIFTY_500_TRI";
const MF_MARKET_LABEL = "NIFTY 500 TRI";

const funds: Row[] = [
  { id: "fund-1", amfiCode: "123456", schemeName: "Scheme One", benchmarkLabel: "NIFTY 50 TRI", category: "Large Cap" },
];

const navPoints: Row[] = Array.from({ length: 300 }, (_, i) => ({ fundId: "fund-1", dateKey: `2025-${String(Math.floor(i / 25) + 1).padStart(2, "0")}-${String((i % 25) + 1).padStart(2, "0")}`, nav: 50 + i * 0.05 }));
const benchRows: Row[] = navPoints.map((p) => ({ symbol: "NIFTY_50_TRI", dateKey: p.dateKey, close: 25000 + Math.random() }));
const marketRows: Row[] = navPoints.map((p) => ({ symbol: MF_MARKET_SERIES, dateKey: p.dateKey, close: 20000 }));
const gsec: Row[] = [{ name: "GSEC_10Y", dateKey: "2026-12-03", value: 6.85 }];

let riskFixture: Record<string, unknown> = {};
let payoutRows: Row[] = [];
let totalReturnFixture: { series: Array<Record<string, unknown>>; reinvestedPayouts: number; skippedPayouts: number } = { series: [], reinvestedPayouts: 0, skippedPayouts: 0 };
let riskCalls: Array<Record<string, unknown>> = [];
let riskThrows = false;

const db = {
  mutualFund: {
    ...fakeTable(funds),
    findFirst: async () => null,
    update: async (q: { where: Row; data: Record<string, unknown> }) => ({ id: String(q.where.id) }),
  },
  fundNavPoint: fakeTable(navPoints),
  benchmarkRow: fakeTable([...benchRows, ...marketRows]),
  marketIndicatorPoint: fakeTable(gsec),
  fundHolding: fakeTable([]),
};

const realRiskEngine = await import("../../src/lib/engine/fund-risk-metrics");
const realRiskEngineSnapshot = { ...realRiskEngine };
const riskEngine = () => ({
  ...realRiskEngine,
  computeFundRiskMetrics: (input: Record<string, unknown>) => {
    riskCalls.push(input);
    if (riskThrows) throw new Error("metrics kernel refused");
    return { ...riskFixture, coverage: { commonPoints: 300, ...((input.bench as Array<unknown>).length ? {} : {}) } };
  },
});

const realRollingEngine = await import("../../src/lib/engine/fund-rolling");
const realRollingEngineSnapshot = { ...realRollingEngine };
const rollingEngine = () => ({
  ...realRollingEngine,
  totalReturnSeries: (nav: Array<Record<string, unknown>>, _payouts: Array<Record<string, unknown>>) => {
    totalReturnFixture.series = nav;
    return { series: totalReturnFixture.series, reinvestedPayouts: totalReturnFixture.reinvestedPayouts, skippedPayouts: totalReturnFixture.skippedPayouts };
  },
});

const realDividendModule = await import("../../src/lib/market-data/mf-dividend-history");
const realDividendModuleSnapshot = { ...realDividendModule };
const dividendModule = () => ({
  ...realDividendModule,
  loadIdcwPayoutsForAmfiCode: async (amfiCode: string) => {
    payoutRows.filter(() => amfiCode != null);
    return [];
  },
});

const realBenchmarkBroader = await import("../../src/lib/market-data/benchmark-broader");
const realBenchmarkBroaderSnapshot = { ...realBenchmarkBroader };
const benchmarkBroader = () => ({
  ...realBenchmarkBroader,
  MF_MARKET_SERIES,
  MF_MARKET_LABEL,
  mapFundBenchmark: (label: string | null, _category: string | null) => ({ matched: true, symbol: label ?? "NIFTY_50_TRI", label: label ?? "NIFTY 50 TRI" }),
});

const realMfEngine = await import("../../src/lib/engine/mutual-fund");
const realMfEngineSnapshot = { ...realMfEngine };
const mfEngine = () => ({
  ...realMfEngine,
  riskDisciplinePillar: () => ({ label: "RISK DISCIPLINE", score: 60 }),
  fundScoreOfPillars: () => ({ score: 62, scoreCoverage: 0.8 }),
});

const realInvestorScores = await import("../../src/lib/engine/mf-investor-scores");
const realInvestorScoresSnapshot = { ...realInvestorScores };
const investorScores = () => ({
  ...realInvestorScores,
  buildMfInvestorScores: () => ({ risk: { volPct: 12 } }),
});

const realTrackerModule = await import("../../src/lib/market-data/mutual-fund-tracker");
const realTrackerModuleSnapshot = { ...realTrackerModule };
const trackerModule = () => ({
  ...realTrackerModule,
  categoryMediansFromDb: async () => new Map([["Large Cap", { return3y: 11, return5y: 9 }]]),
  loadRiskPeerMediansFromDb: async () => null,
});

const realDbModule = await import("../../src/lib/db");
const realDbModuleSnapshot = { ...realDbModule };
mock.module("@/lib/db", () => ({ db }));
mock.module(require.resolve("@/lib/db"), () => ({ db }));
mock.module("@/lib/engine/fund-risk-metrics", riskEngine);
mock.module(require.resolve("@/lib/engine/fund-risk-metrics"), riskEngine);
mock.module("@/lib/engine/fund-rolling", rollingEngine);
mock.module(require.resolve("@/lib/engine/fund-rolling"), rollingEngine);
mock.module("@/lib/market-data/mf-dividend-history", dividendModule);
mock.module(require.resolve("@/lib/market-data/mf-dividend-history"), dividendModule);
mock.module("@/lib/market-data/benchmark-broader", benchmarkBroader);
mock.module(require.resolve("@/lib/market-data/benchmark-broader"), benchmarkBroader);
mock.module("@/lib/engine/mutual-fund", mfEngine);
mock.module(require.resolve("@/lib/engine/mutual-fund"), mfEngine);
mock.module("@/lib/engine/mf-investor-scores", investorScores);
mock.module(require.resolve("@/lib/engine/mf-investor-scores"), investorScores);
mock.module("@/lib/market-data/mutual-fund-tracker", trackerModule);
mock.module(require.resolve("@/lib/market-data/mutual-fund-tracker"), trackerModule);

const { GET } = await import("../../src/app/api/mutual-funds/[id]/risk-metrics/route");
afterAll(() => {
  mock.module("@/lib/engine/fund-risk-metrics", () => ({ ...realRiskEngineSnapshot }));
  mock.module(require.resolve("@/lib/engine/fund-risk-metrics"), () => ({ ...realRiskEngineSnapshot }));
  mock.module("@/lib/engine/fund-rolling", () => ({ ...realRollingEngineSnapshot }));
  mock.module(require.resolve("@/lib/engine/fund-rolling"), () => ({ ...realRollingEngineSnapshot }));
  mock.module("@/lib/market-data/mf-dividend-history", () => ({ ...realDividendModuleSnapshot }));
  mock.module(require.resolve("@/lib/market-data/mf-dividend-history"), () => ({ ...realDividendModuleSnapshot }));
  mock.module("@/lib/market-data/benchmark-broader", () => ({ ...realBenchmarkBroaderSnapshot }));
  mock.module(require.resolve("@/lib/market-data/benchmark-broader"), () => ({ ...realBenchmarkBroaderSnapshot }));
  mock.module("@/lib/engine/mutual-fund", () => ({ ...realMfEngineSnapshot }));
  mock.module(require.resolve("@/lib/engine/mutual-fund"), () => ({ ...realMfEngineSnapshot }));
  mock.module("@/lib/engine/mf-investor-scores", () => ({ ...realInvestorScoresSnapshot }));
  mock.module(require.resolve("@/lib/engine/mf-investor-scores"), () => ({ ...realInvestorScoresSnapshot }));
  mock.module("@/lib/market-data/mutual-fund-tracker", () => ({ ...realTrackerModuleSnapshot }));
  mock.module(require.resolve("@/lib/market-data/mutual-fund-tracker"), () => ({ ...realTrackerModuleSnapshot }));
  mock.module("@/lib/db", () => ({ ...realDbModuleSnapshot }));
  mock.module(require.resolve("@/lib/db"), () => ({ ...realDbModuleSnapshot }));
});


const ctx = (id: string): { params: Promise<{ id: string }> } => ({ params: Promise.resolve({ id }) });
const req = (): Request => new Request("http://localhost/api/mutual-funds/fund-1/risk-metrics");

beforeEach(() => {
  riskFixture = { volPct: 14.2, sharpe: 0.9, sortino: 1.1, alphaPct: 2.1, betaPct: 96, trackingErrorPct: 1.8 };
  payoutRows = [];
  totalReturnFixture = { series: [], reinvestedPayouts: 0, skippedPayouts: 0 };
  riskCalls = [];
  riskThrows = false;
});

describe("GET /api/mutual-funds/[id]/risk-metrics", () => {
  test("unknown fund → honest 404", async () => {
    const res = await GET(req(), ctx("ghost"));
    expect(res.status).toBe(404);
    expect((await res.json() as { ok: boolean; error: string }).error).toBe("Fund not found");
    expect(riskCalls).toHaveLength(0);
  });

  test("fund resolves by AMFI code → metrics + coverage + benchmark label + risk-free leg", async () => {
    const res = await GET(req(), ctx("123456"));
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      ok: boolean;
      metrics: Record<string, unknown>;
      coverage: Record<string, unknown>;
      benchmarkLabel: string;
      riskFreePct: number | null;
      returnBasis: { basis: string; reinvestedPayouts: number; note: string };
    };
    expect(body.ok).toBe(true);
    expect(body.metrics).toMatchObject({ volPct: 14.2, sharpe: 0.9 });
    expect(body.benchmarkLabel).toBe("NIFTY 50 TRI");
    expect(body.riskFreePct).toBe(6.85);
    expect(body.returnBasis.basis).toBe("raw-nav");
    expect(body.returnBasis.reinvestedPayouts).toBe(0);
    expect(riskCalls).toHaveLength(1);
    expect((riskCalls[0].fundNav as Array<unknown>).length).toBe(300);
  });

  test("kernel refusal → honest 500", async () => {
    riskThrows = true;
    const fresh = await import(`../../src/app/api/mutual-funds/[id]/risk-metrics/route?iso=${("refused" as string)}`);
    const res = await fresh.GET(req(), ctx("fund-1"));
    expect(res.status).toBe(500);
    expect((await res.json() as { ok: boolean; error: string }).error).toBe("Risk metrics read failed");
  });
});

