import { afterAll, beforeEach, describe, expect, mock, test } from "bun:test";
import type { ScreenerRow } from "../../src/lib/engine/types";

const realAnalytics = await import(
  require.resolve("../../src/lib/analytics-service") + "?iso=nl-screener-api-test"
);
const META_FIXTURE = {
  asOf: "2026-09-30",
  latestFy: "FY2026",
  liveImported: false,
  liveCompanies: 0,
  companyCount: 3,
  sectors: ["Consumer", "Information Technology"],
  industries: ["Diversified", "Software"],
  classifications: [],
  sectorsWithIndustries: [{ sector: "Consumer", industries: ["Diversified"] }],
  dataSource: { name: "Sandbox seed dataset", mode: "illustrative", note: "illustrative fixtures" },
};
mock.module("@/lib/analytics-service", () => ({
  ...realAnalytics,
  getMeta: async () => ({ ...META_FIXTURE }),
}));

const realUniverse = await import(
  require.resolve("../../src/lib/screener-universe") + "?iso=nl-screener-api-test"
);
const T = { rows: [] as ScreenerRow[] };
mock.module("@/lib/screener-universe", () => ({
  ...realUniverse,
  getWholeMarketRows: async () => [...T.rows],
}));

const realAi = await import(
  require.resolve("@/lib/ai/universal") + "?iso=nl-screener-api-test"
);
mock.module("@/lib/ai/universal", () => ({
  ...realAi,
  aiClient: async () => {
    throw new Error(realAi.AI_NOT_CONFIGURED_ERROR);
  },
}));

const { POST } = await import("../../src/app/api/nl-screener/route");

afterAll(() => {
  mock.module("@/lib/analytics-service", () => ({ ...realAnalytics }));
  mock.module("@/lib/screener-universe", () => ({ ...realUniverse }));
  mock.module("@/lib/ai/universal", () => ({ ...realAi }));
});

const screenerRow = (over: Partial<ScreenerRow> = {}): ScreenerRow => ({
  id: "eng:fixture",
  ticker: "FIXTURE",
  name: "Fixture Co",
  sector: "Consumer",
  industry: "Diversified",
  companyType: "industrial",
  marketCapCr: 50000,
  pe: 28,
  price: 552.25,
  revenueCagr3y: 12,
  revenueCagr5y: 11,
  revenueCagr10y: 10,
  epsCagr3y: 14,
  epsCagr5y: 13,
  epsCagr10y: 12,
  patCagr3y: 12,
  patCagr5y: 11,
  patCagr10y: 10,
  fcfCagr3y: 10,
  fcfCagr5y: 9,
  roe: 20,
  roce: 24,
  roic: 21,
  ebitdaMargin: 22,
  ebitMargin: 18,
  cfoToPat: 1.1,
  debtToEquity: 0.21,
  netDebtToEbitda: 0.5,
  interestCoverage: 12,
  promoterHolding: 55,
  promoterPledge: 0,
  evEbitda: 18,
  pFcf: 25,
  fcfYield: 3.2,
  iiScore: 62,
  iiScoreFloor: 58,
  bqScore: 71,
  coffeeCan: "SAURABH MUKHERJEA PASS",
  coffeeCanYearsPassed: 10,
  coffeeCanYearsTested: 10,
  redFlagHigh: 0,
  redFlagTotal: 1,
  compounderScore: 74,
  classification: null,
  marginOfSafetyPct: null,
  valuationVerdict: "Fair",
  peVs5yPct: -12,
  defensiveVerdict: "PASS",
  strictModesPassed: [],
  longTermScore: 55,
  ruleModeScorePct: null,
  hardGateCount: 0,
  valuationStage: null,
  sectorEngine: null,
  exchanges: "NSE",
  historyYears: 10,
  depth: "deep",
  snapshotVerdict: null,
  changePct: 1.2,
  w52PositionPct: 80,
  ...over,
});

beforeEach(() => {

  T.rows = [
    screenerRow({
      id: "eng:good",
      ticker: "GOODCO",
      name: "Good Compounder Co",
      roce: 24.8,
      debtToEquity: 0.21,
      coffeeCan: "SAURABH MUKHERJEA PASS",
      fcfYield: 3.5,
      roe: 22,
      bqScore: 71,
      marketCapCr: 85000,
    }),
    screenerRow({
      id: "eng:leveraged",
      ticker: "DEBTNO",
      name: "Leveraged Co",
      roce: 12,
      debtToEquity: 0.9,
      coffeeCan: "NEAR PASS",
      fcfYield: null,
      roe: 18,
      bqScore: 45,
      marketCapCr: 30000,
    }),
    screenerRow({
      id: "eng:stale",
      ticker: "STALECO",
      name: "Stale Verdict Co",
      roce: 25,
      debtToEquity: 0.1,
      coffeeCan: "FAIL",
      fcfYield: 1,
      roe: null,
      bqScore: 61,
      marketCapCr: 5000,
    }),
  ];
});

const req = (url: string, init?: RequestInit) => new Request(url, init);
const json = async (r: Response) => r.json();
const post = (query: string) =>
  POST(req("http://t/api/nl-screener", { method: "POST", body: JSON.stringify({ query }) }));

describe("POST /api/nl-screener — the desktop no-key AI degrade", () => {
  test("aiClient not-configured → the rule-based fallback answers 200 with interpretedBy \"fallback\" + the visible aiNote", async () => {
    const r = await post("coffee can stocks with roce above 20 and low debt");
    expect(r.status).toBe(200);
    const d = await json(r);
    expect(d.interpretedBy).toBe("fallback");
    expect(d.aiNote).toBe(
      "AI interpretation is not configured — used the built-in rule-based interpreter instead. To enable LLM screening, add zai-config.json to the app data folder (see README) and restart.",
    );

    expect(d.interpretation).toContain("Rule-based interpretation: Saurabh Mukherjea candidates");
    expect(d.interpretation).toContain(d.aiNote);
  });
});

describe("POST /api/nl-screener — fallbackParse's keyword map (branches verified in the route source)", () => {
  test("\"coffee can … roce above 20 … low debt\" → coffeeCanPassOnly + roce {min 20} + debtToEquity {max 0.5}; the REAL applyFilters then matches one honest row", async () => {
    const d = await json(await post("coffee can stocks with roce above 20 and low debt"));

    expect(d.filters).toEqual({
      coffeeCanPassOnly: true,
      roce: { min: 20 },
      debtToEquity: { max: 0.5 },
    });

    expect(d.appliedFilterSummary).toEqual([
      "roce ≥ 20",
      "debtToEquity ≤ 0.5",
      "Saurabh Mukherjea: PASS or NEAR PASS only",
    ]);
    expect(d.matched).toBe(1);
    expect(d.rows).toHaveLength(1);
    expect(d.rows[0].ticker).toBe("GOODCO");
    expect(d.totalUniverse).toBe(3);
    expect(d.sectorsUniverse).toEqual(["Consumer", "Information Technology"]);
  });

  test("gibberish → NO filters fabricated; the full-universe interpretation with every row matched", async () => {
    const d = await json(await post("xyzzy plugh frobnicate"));
    expect(d.filters).toEqual({});
    expect(d.appliedFilterSummary).toEqual([]);
    expect(d.matched).toBe(3);
    expect(d.interpretation).toContain(
      "No recognizable filters in this request — showing the full universe.",
    );
    expect(d.interpretation).toContain(
      "Try mentioning growth, ROCE, debt, valuation, Saurabh Mukherjea, cash flow or quality.",
    );
  });

  test("\"… pay a dividend\" → fcfYield {min 2} (capacity to pay); a null FCF yield never passes a numeric filter", async () => {
    const d = await json(await post("companies that pay a dividend"));
    expect(d.filters).toEqual({ fcfYield: { min: 2 } });
    expect(d.interpretation).toContain("FCF yield ≥ 2% (capacity to pay)");
    expect(d.matched).toBe(1);
    expect(d.rows[0].ticker).toBe("GOODCO");
  });

  test("\"quality companies with roe above 15\" → bqScore {min 60} + roe {min 15}", async () => {
    const d = await json(await post("quality companies with roe above 15"));
    expect(d.filters).toEqual({ roe: { min: 15 }, bqScore: { min: 60 } });
    expect(d.interpretation).toContain("Business Quality score ≥ 60");

    expect(d.matched).toBe(1);
    expect(d.rows[0].ticker).toBe("GOODCO");
  });
});

describe("POST /api/nl-screener — request validation", () => {
  test("empty or whitespace-only query → 400 \"query string required\"", async () => {
    for (const q of ["", "   "]) {
      const r = await post(q);
      expect(r.status).toBe(400);
      expect((await json(r)).error).toBe("query string required");
    }
  });

  test("a non-string query and a junk JSON body both degrade to the same 400 (never a 500)", async () => {
    const r = await POST(
      req("http://t/api/nl-screener", { method: "POST", body: JSON.stringify({ query: 12345 }) }),
    );
    expect(r.status).toBe(400);
    expect((await json(r)).error).toBe("query string required");
    const j = await POST(
      req("http://t/api/nl-screener", { method: "POST", body: "not json at all{" }),
    );
    expect(j.status).toBe(400);
    expect((await json(j)).error).toBe("query string required");
  });

  test("601 chars → 400 \"Query too long (600 char max)\"; the exact 600-char boundary still answers 200", async () => {
    const over = await post("x".repeat(601));
    expect(over.status).toBe(400);
    expect((await json(over)).error).toBe("Query too long (600 char max)");
    const edge = await post("x".repeat(600));
    expect(edge.status).toBe(200);
  });
});
