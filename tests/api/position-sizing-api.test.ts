import { afterAll, beforeEach, describe, expect, mock, test } from "bun:test";
import { fakeTable, type Row } from "../helpers/fake-prisma-table";

const companies: Row[] = [
  { ticker: "AAA", name: "A Ltd", price: 150 },
  { ticker: "BBB", name: "B Ltd", price: 200 },
];

const dayKey = (i: number): string => new Date(Date.parse("2026-01-01T00:00:00Z") + i * 86_400_000).toISOString().slice(0, 10);

const benchRows: Row[] = Array.from({ length: 200 }, (_, i) => ({ ticker: "NIFTYBEES", dateKey: dayKey(i), close: 5000 + i, adjustedClose: 5000 + i }));
const stockRows: Row[] = [];
for (const t of ["AAA", "BBB"]) {
  for (let i = 0; i < 200; i++) {
    stockRows.push({ ticker: t, dateKey: dayKey(i), close: 100 + i * 0.5, adjustedClose: 100 + i * 0.5 });
  }
}

let sizingFixture: Record<string, unknown> = {};
let bandFixture: Record<string, unknown> = {};
let overlapFixture: Record<string, unknown> = {};
let volFixture: { annualVolPct: number | null } = { annualVolPct: 20 };
let betaFixture: { betaFinal: number | null; nUsed: number } = { betaFinal: 1.1, nUsed: 199 };
let goalStateFixture: { sipNow: number | null } = { sipNow: 3000 };
let inputFixture: Record<string, unknown> = {};
let predictFixture: Record<string, unknown> = {};
let portfolioFixture: Record<string, unknown> | null = null;
let backfillCalls: string[] = [];

const db = {
  company: fakeTable(companies),
  stockPricePoint: fakeTable([...benchRows, ...stockRows]),
};

const realRiskEngine = await import("../../src/lib/engine/risk-analytics");
const realRiskEngineSnapshot = { ...realRiskEngine };
const riskEngine = () => ({
  ...realRiskEngine,
  computeRiskAnalytics: () => ({ ...volFixture }),
});

const realSizingEngine = await import("../../src/lib/engine/position-sizing");
const realSizingEngineSnapshot = { ...realSizingEngine };
const sizingEngine = () => ({
  ...realSizingEngine,
  sizePositionsByInverseVol: (input: Array<Record<string, unknown>>) => {
    sizingFixture = { ...sizingFixture, candidates: input.length };
    return { ...sizingFixture };
  },
  suggestedPositionBandPct: (input: Record<string, unknown>) => ({ ...bandFixture, conviction: input.convictionScore }),
  portfolioOverlapWarning: (sectors: Array<Record<string, unknown>>) => ({ ...overlapFixture, rows: sectors.length }),
});

const realKalmanEngine = await import("../../src/lib/engine/kalman-beta");
const realKalmanEngineSnapshot = { ...realKalmanEngine };
const kalmanEngine = () => ({
  ...realKalmanEngine,
  kalmanBeta: () => ({ ...betaFixture }),
});

const realPortfolioService = await import("../../src/lib/portfolio-service");
const realPortfolioServiceSnapshot = { ...realPortfolioService };
const portfolioService = () => ({
  ...realPortfolioService,
  getPortfolio: async () => portfolioFixture,
});

const realGoalService = await import("../../src/lib/goal-service");
const realGoalServiceSnapshot = { ...realGoalService };
const goalService = () => ({
  ...realGoalService,
  computeGoalState: async () => ({ ...goalStateFixture }),
});

const realPredictionInputs = await import("../../src/lib/prediction-inputs");
const realPredictionInputsSnapshot = { ...realPredictionInputs };
const predictionInputs = () => ({
  ...realPredictionInputs,
  buildStockInput: async (ticker: string) => ({ ticker, ...inputFixture }),
});

const realForwardPrediction = await import("../../src/lib/engine/forward-prediction");
const realForwardPredictionSnapshot = { ...realForwardPrediction };
const forwardPrediction = () => ({
  ...realForwardPrediction,
  predictForward: (input: Record<string, unknown>) => ({ ...predictFixture, echo: input }),
});

const realBackfillModule = await import("../../src/lib/market-data/price-backfill");
const realBackfillModuleSnapshot = { ...realBackfillModule };
const backfillModule = () => ({
  ...realBackfillModule,
  backfillTickerPriceHistory: async (ticker: string) => {
    backfillCalls.push(ticker);
    return { ok: true, pointsWritten: 0 };
  },
});

const realDbModule = await import("../../src/lib/db");
const realDbModuleSnapshot = { ...realDbModule };
mock.module("@/lib/db", () => ({ db }));
mock.module(require.resolve("@/lib/db"), () => ({ db }));
mock.module("@/lib/engine/risk-analytics", riskEngine);
mock.module(require.resolve("@/lib/engine/risk-analytics"), riskEngine);
mock.module("@/lib/engine/position-sizing", sizingEngine);
mock.module(require.resolve("@/lib/engine/position-sizing"), sizingEngine);
mock.module("@/lib/engine/kalman-beta", kalmanEngine);
mock.module(require.resolve("@/lib/engine/kalman-beta"), kalmanEngine);
mock.module("@/lib/portfolio-service", portfolioService);
mock.module(require.resolve("@/lib/portfolio-service"), portfolioService);
mock.module("@/lib/goal-service", goalService);
mock.module(require.resolve("@/lib/goal-service"), goalService);
mock.module("@/lib/prediction-inputs", predictionInputs);
mock.module(require.resolve("@/lib/prediction-inputs"), predictionInputs);
mock.module("@/lib/engine/forward-prediction", forwardPrediction);
mock.module(require.resolve("@/lib/engine/forward-prediction"), forwardPrediction);
mock.module("@/lib/market-data/price-backfill", backfillModule);
mock.module(require.resolve("@/lib/market-data/price-backfill"), backfillModule);

const { GET } = await import("../../src/app/api/position-sizing/route");
afterAll(() => {
  mock.module("@/lib/engine/risk-analytics", () => ({ ...realRiskEngineSnapshot }));
  mock.module(require.resolve("@/lib/engine/risk-analytics"), () => ({ ...realRiskEngineSnapshot }));
  mock.module("@/lib/engine/position-sizing", () => ({ ...realSizingEngineSnapshot }));
  mock.module(require.resolve("@/lib/engine/position-sizing"), () => ({ ...realSizingEngineSnapshot }));
  mock.module("@/lib/engine/kalman-beta", () => ({ ...realKalmanEngineSnapshot }));
  mock.module(require.resolve("@/lib/engine/kalman-beta"), () => ({ ...realKalmanEngineSnapshot }));
  mock.module("@/lib/portfolio-service", () => ({ ...realPortfolioServiceSnapshot }));
  mock.module(require.resolve("@/lib/portfolio-service"), () => ({ ...realPortfolioServiceSnapshot }));
  mock.module("@/lib/goal-service", () => ({ ...realGoalServiceSnapshot }));
  mock.module(require.resolve("@/lib/goal-service"), () => ({ ...realGoalServiceSnapshot }));
  mock.module("@/lib/prediction-inputs", () => ({ ...realPredictionInputsSnapshot }));
  mock.module(require.resolve("@/lib/prediction-inputs"), () => ({ ...realPredictionInputsSnapshot }));
  mock.module("@/lib/engine/forward-prediction", () => ({ ...realForwardPredictionSnapshot }));
  mock.module(require.resolve("@/lib/engine/forward-prediction"), () => ({ ...realForwardPredictionSnapshot }));
  mock.module("@/lib/market-data/price-backfill", () => ({ ...realBackfillModuleSnapshot }));
  mock.module(require.resolve("@/lib/market-data/price-backfill"), () => ({ ...realBackfillModuleSnapshot }));
  mock.module("@/lib/db", () => ({ ...realDbModuleSnapshot }));
  mock.module(require.resolve("@/lib/db"), () => ({ ...realDbModuleSnapshot }));
});


const req = (url: string): Request => new Request(url);

beforeEach(() => {
  sizingFixture = { usable: true, rows: [{ ticker: "AAA", weightPct: 55 }, { ticker: "BBB", weightPct: 45 }] };
  bandFixture = { bandPct: 8, lowPct: 5.6, highPct: 10.4 };
  overlapFixture = { warning: null };
  volFixture = { annualVolPct: 20 };
  betaFixture = { betaFinal: 1.1, nUsed: 199 };
  goalStateFixture = { sipNow: 3000 };
  inputFixture = { investorConsensusScore: 75, liquidityTier: "large" };
  predictFixture = { usable: true, confidence: "HIGH", bandComposition: { finalHalfWidthPct: 15 } };
  portfolioFixture = null;
  backfillCalls = [];
});

describe("GET /api/position-sizing — the inverse-vol + conviction band read", () => {
  test("missing both scope params → honest 400", async () => {
    const res = await GET(req("http://localhost/api/position-sizing"));
    expect(res.status).toBe(400);
    expect((await res.json() as { ok: boolean; error: string }).error).toBe("Missing ?portfolio or ?tickers");
  });

  test("ad-hoc ?tickers scope → candidates sized, ticket split, v2 bands sorted", async () => {
    const res = await GET(req("http://localhost/api/position-sizing?tickers=aaa,bbb"));
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      portfolioName: string | null;
      candidates: Array<{ ticker: string; name: string; annualVolPct: number | null; beta: number | null; betaPairs: number | null }>;
      ticketRupees: number | null;
      ticketNote: string;
      sizing: Record<string, unknown>;
      sizingV2: { rows: Array<{ ticker: string; suggestedBand: Record<string, unknown> | null; convictionScore: number | null; confidence: string | null; beta: number | null }>; portfolioOverlap: Record<string, unknown> | null; note: string };
      note: string;
      computedAt: string;
    };
    expect(body.portfolioName).toBeNull();
    expect(body.candidates).toHaveLength(2);
    expect(body.candidates[0]).toMatchObject({ ticker: "AAA", name: "A Ltd", annualVolPct: 20, beta: 1.1, betaPairs: 199 });
    expect(body.ticketRupees).toBe(1500);
    expect(body.ticketNote).toContain("₹1,500 ticket");
    expect(body.sizing).toMatchObject({ usable: true, candidates: 2 });
    expect(body.sizingV2.rows.map((r) => r.ticker)).toEqual(["AAA", "BBB"]);
    expect(body.sizingV2.rows[0].suggestedBand).toMatchObject({ conviction: 75 });
    expect(body.sizingV2.portfolioOverlap).toBeNull();
    expect(body.sizingV2.note).toContain("Conviction × uncertainty sizing");
    expect(body.note).toContain("Inverse-volatility sizing");
    expect(Date.parse(body.computedAt)).not.toBeNaN();
    expect(backfillCalls).toEqual([]);
  });

  test("unknown portfolio id → honest 404", async () => {
    portfolioFixture = null;
    const res = await GET(req("http://localhost/api/position-sizing?portfolio=ghost"));
    expect(res.status).toBe(404);
    expect((await res.json() as { ok: boolean; error: string }).error).toBe("Portfolio not found: ghost");
  });

  test("portfolio scope → holdings become candidates + the overlap warning wired", async () => {
    portfolioFixture = {
      name: "Core",
      holdings: [
        { ticker: "AAA", name: "A Ltd", allocationPct: 60, currentPrice: 150, sector: "IT" },
        { ticker: "BBB", name: "B Ltd", allocationPct: 40, currentPrice: 200, sector: "Energy" },
      ],
    };
    const res = await GET(req("http://localhost/api/position-sizing?portfolio=p1"));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { portfolioName: string | null; sizingV2: { portfolioOverlap: Record<string, unknown> | null } };
    expect(body.portfolioName).toBe("Core");
    expect(body.sizingV2.portfolioOverlap).toMatchObject({ rows: 2 });
  });

  test("unusable prediction legs → v2 rows degrade to null bands (never guessed)", async () => {
    predictFixture = { usable: false, confidence: null };
    inputFixture = { investorConsensusScore: null, liquidityTier: null };
    const res = await GET(req("http://localhost/api/position-sizing?tickers=AAA"));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { sizingV2: { rows: Array<{ suggestedBand: null; convictionScore: null; confidence: null }> } };
    expect(body.sizingV2.rows[0].suggestedBand).toBeNull();
    expect(body.sizingV2.rows[0].convictionScore).toBeNull();
    expect(body.sizingV2.rows[0].confidence).toBeNull();
  });

  test("no readable SIP → the ticket note abstains honestly", async () => {
    goalStateFixture = { sipNow: null };
    const res = await GET(req("http://localhost/api/position-sizing?tickers=AAA"));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { ticketRupees: number | null; ticketNote: string };
    expect(body.ticketRupees).toBeNull();
    expect(body.ticketNote).toContain("no readable Sankalp SIP yet");
  });
});

