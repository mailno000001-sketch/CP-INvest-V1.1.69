import { beforeEach, describe, expect, mock, test } from "bun:test";

interface FundDetailFixture {
  fund: {
    id: string;
    schemeName: string;
    amfiCode: string | null;
    category: string | null;
    expenseRatioPct: number | null;
    tier: string;
  };
  holdings: Array<{ stockName: string; ticker: string | null; weightPct: number; asOfKey: string }>;
  navStats: { cagrPct: number | null } | null;
}

const inputsByTicker: Record<string, Record<string, unknown>> = {};
const buildStockInputCalls: string[] = [];

const finsByTicker: Record<string, Array<{ revenue: number | null; pat: number | null }>> = {};

const researchByTicker: Record<string, { ticker: string } | null> = {};

let fundDetails: Record<string, FundDetailFixture> = {};

const throwingFunds = new Set<string>();

const navRowsByFund: Record<string, Array<{ dateKey: string; nav: number }>> = {};

const benchmarkRowsBySymbol: Record<string, Array<{ dateKey: string; close: number }>> = {};

const mutualFundRows: Record<string, { benchmarkLabel: string | null; category: string | null; amfiCode: string | null }> = {};

const mfDividendRows: Array<{ amfiCode: string; exDateKey: string; dividendPerUnit: number }> = [];

let navReadThrows = false;

let styleSnapshotsByFund: Record<string, Array<{ asOfKey: string; managerName: string | null; category: string | null; styleJson: string }>> = {};

let liveStockPeByTicker: Record<string, number | null> = {};

let companySectorByTicker: Record<string, string | null> = {};

let companySectorReadThrows = false;

const stockPriceRowsByTicker: Record<string, Array<{ dateKey: string; close: number; adjustedClose: number | null }>> = {};

let stockPriceReadThrows = false;

function firstByDate<T extends { dateKey: string }>(
  rows: T[],
  range: { gte?: string; lte?: string },
  order: "asc" | "desc",
): T | null {
  let out = rows;
  if (range.gte) out = out.filter((r) => r.dateKey >= range.gte!);
  if (range.lte) out = out.filter((r) => r.dateKey <= range.lte!);
  if (!out.length) return null;
  const sorted = [...out].sort((a, b) => (a.dateKey < b.dateKey ? -1 : a.dateKey > b.dateKey ? 1 : 0));
  return order === "desc" ? sorted[sorted.length - 1]! : sorted[0]!;
}

const fundProjectionRows: Array<{ fundId: string; schemeName: string; json: string; computedAt: Date }> = [];
const upserts: Array<{ where: { fundId: string }; create: Record<string, unknown> }> = [];

const fakeDb = {

  fundStyleSnapshot: {
    findMany: async (args: { where: { fundId: string }; orderBy?: { asOfKey?: "asc" | "desc" }; select?: unknown }) => {
      const rows = styleSnapshotsByFund[args.where.fundId] ?? [];
      const sorted = [...rows].sort((a, b) => (a.asOfKey < b.asOfKey ? -1 : a.asOfKey > b.asOfKey ? 1 : 0));
      return (args.orderBy?.asOfKey === "desc" ? sorted.reverse() : sorted).map((r) => ({ ...r }));
    },
  },

  liveStock: {
    findMany: async (args: { where?: { ticker?: { in?: string[] }; pe?: { gt?: number; lt?: number } }; select?: unknown }) => {
      const tickers = args.where?.ticker?.in;
      if (tickers != null) {
        return tickers
          .filter((t) => liveStockPeByTicker[t] !== undefined)
          .map((t) => ({ ticker: t, pe: liveStockPeByTicker[t]! }));
      }
      const gt = args.where?.pe?.gt ?? 0;
      const lt = args.where?.pe?.lt ?? Number.POSITIVE_INFINITY;
      return Object.entries(liveStockPeByTicker)
        .filter(([, pe]) => pe != null && pe > gt && pe < lt)
        .map(([ticker, pe]) => ({ ticker, pe: pe as number }));
    },
  },
  company: {
    findUnique: async (args: { where: { ticker: string }; select?: unknown }) => {
      const fins = finsByTicker[args.where.ticker];
      if (!fins) return null;
      return { financials: fins.map((f) => ({ ...f })) };
    },

    findMany: async (args: { where?: { ticker?: { in?: string[] } }; select?: unknown }) => {
      if (companySectorReadThrows) throw new Error("simulated Company sector read failure");
      const tickers = args.where?.ticker?.in ?? [];
      return tickers
        .filter((t) => companySectorByTicker[t] !== undefined)
        .map((t) => ({ ticker: t, sector: companySectorByTicker[t]! }));
    },
  },
  researchResult: {
    findUnique: async (args: { where: { ticker: string }; select?: unknown }) => {
      const row = researchByTicker[args.where.ticker];
      return row === undefined || row === null ? null : { ...row };
    },
  },
  fundProjection: {
    upsert: async (args: {
      where: { fundId: string };
      create: { fundId: string; schemeName: string; json: string; computedAt: Date };
      update: Record<string, unknown>;
    }) => {
      upserts.push({ where: args.where, create: { ...args.create } });
      const existing = fundProjectionRows.findIndex((r) => r.fundId === args.where.fundId);
      if (existing >= 0) fundProjectionRows[existing] = { ...args.create };
      else fundProjectionRows.push({ ...args.create });
      return args.create;
    },
  },

  fundNavPoint: {
    findFirst: async (args: {
      where: { fundId: string; dateKey?: { gte?: string; lte?: string } };
      orderBy?: { dateKey?: "asc" | "desc" };
    }) => {
      if (navReadThrows) throw new Error("simulated fund-nav read failure");
      return firstByDate(
        navRowsByFund[args.where.fundId] ?? [],
        args.where.dateKey ?? {},
        args.orderBy?.dateKey === "desc" ? "desc" : "asc",
      );
    },
    findMany: async (args: {
      where: { fundId: string };
      orderBy?: { dateKey?: "asc" | "desc" };
      select?: unknown;
    }) => {
      if (navReadThrows) throw new Error("simulated fund-nav read failure");
      const rows = navRowsByFund[args.where.fundId] ?? [];
      const sorted = [...rows].sort((a, b) => (a.dateKey < b.dateKey ? -1 : a.dateKey > b.dateKey ? 1 : 0));
      return (args.orderBy?.dateKey === "desc" ? sorted.reverse() : sorted).map((r) => ({ ...r }));
    },
  },
  marketIndicatorPoint: {
    findFirst: async (args: {
      where: { name: string; dateKey?: { gte?: string; lte?: string } };
      orderBy?: { dateKey?: "asc" | "desc" };
    }) => firstByDate(
      [],

      args.where.dateKey ?? {},
      args.orderBy?.dateKey === "desc" ? "desc" : "asc",
    ),
  },

  benchmarkRow: {
    findFirst: async (args: {
      where: { symbol: string; dateKey?: { gte?: string; lte?: string } };
      orderBy?: { dateKey?: "asc" | "desc" };
    }) => firstByDate(
      benchmarkRowsBySymbol[args.where.symbol] ?? [],
      args.where.dateKey ?? {},
      args.orderBy?.dateKey === "desc" ? "desc" : "asc",
    ),
  },

  mutualFund: {
    findUnique: async (args: { where: { id: string }; select?: unknown }) => {
      const row = mutualFundRows[args.where.id];
      return row === undefined ? null : { ...row };
    },
  },

  mfDividendEvent: {
    findMany: async (args: { where: { amfiCode: string }; orderBy?: unknown; select?: unknown }) =>
      mfDividendRows
        .filter((r) => r.amfiCode === args.where.amfiCode)
        .map((r) => ({ exDateKey: r.exDateKey, dividendPerUnit: r.dividendPerUnit })),
  },

  stockPricePoint: {
    findMany: async (args: {
      where: { ticker: string };
      orderBy?: { dateKey?: "asc" | "desc" };
      take?: number;
      select?: unknown;
    }) => {
      if (stockPriceReadThrows) throw new Error("simulated stock-price read failure");
      const rows = stockPriceRowsByTicker[args.where.ticker] ?? [];
      const sorted = [...rows].sort((a, b) => (a.dateKey < b.dateKey ? -1 : a.dateKey > b.dateKey ? 1 : 0));
      const ordered = args.orderBy?.dateKey === "desc" ? sorted.reverse() : sorted;
      return ordered.slice(0, args.take ?? ordered.length).map((r) => ({ ...r }));
    },
  },
};

mock.module("@/lib/db", () => ({ db: fakeDb }));
mock.module(require.resolve("@/lib/db"), () => ({ db: fakeDb }));

const realPredictionInputs = await import(require.resolve("../../src/lib/prediction-inputs") + "?iso=fund-projection-compute-test");
mock.module("@/lib/prediction-inputs", () => ({
  ...realPredictionInputs,
  buildStockInput: async (ticker: string) => {
    buildStockInputCalls.push(ticker);
    const known = inputsByTicker[ticker];
    if (known) return { ticker, ...known };

    return {
      ticker,
      name: ticker,
      price: null,
      earningsCagrPct: null,
      revenueCagrPct: null,
      rocePct: null,
      pe: null,
      sectorMedianPe: null,
      iiScore: null,
      qualityScore: null,
      orderMomentumPct: null,
      orderWins12m: 0,
      scoreTrendPct: null,
      technicalMomentumPct: null,
      insiderNetPct: null,
      corporateActionTiltPct: null,
      investorConsensusScore: null,
    };
  },
}));

const realMfTracker = await import(require.resolve("@/lib/market-data/mutual-fund-tracker") + "?iso=fund-projection-compute-test");
mock.module("@/lib/market-data/mutual-fund-tracker", () => ({
  ...realMfTracker,
  getFundDetail: async (idOrName: string) => {
    if (throwingFunds.has(idOrName)) throw new Error("simulated fund-detail failure");
    const detail = fundDetails[idOrName];
    if (!detail) return null;
    return {
      fund: { ...detail.fund },
      holdings: detail.holdings.map((h) => ({ ...h })),
      navHistory: [],
      navStats: detail.navStats,
      categoryMedian: null,
      sourceFlags: [],
    };
  },
}));

for (const poisoned of [require.resolve("@/lib/market-data/mf-dividend-history")]) {
  if (require.cache[poisoned]) delete require.cache[poisoned];
}
const MF_DIVIDEND_PATH = require.resolve("@/lib/market-data/mf-dividend-history");
const mfDividendHistoryFresh = (await import(
  MF_DIVIDEND_PATH + "?iso=fund-projection-compute-mfdividend-rebind"
)) as typeof import("@/lib/market-data/mf-dividend-history");
mock.module("@/lib/market-data/mf-dividend-history", () => mfDividendHistoryFresh);
mock.module(MF_DIVIDEND_PATH, () => mfDividendHistoryFresh);

const SUT_PATH = require.resolve("../../src/lib/fund-projection-compute");
const SUT_FRESH = SUT_PATH + "?iso=fund-projection-compute-test";
for (const poisoned of [
  SUT_PATH,
  require.resolve("@/lib/prediction-inputs"),
  require.resolve("@/lib/market-data/mutual-fund-tracker"),
]) {
  if (require.cache[poisoned]) delete require.cache[poisoned];
}
const { holdingReadiness, computeFundLongProjection, persistFundLongProjection, fundBenchmarkComparison, buildStartingValuationContext, fundConcentrationForProjection, fundRealizedVolForProjection, fundCopulaBandForProjection } = (await import(
  SUT_FRESH
)) as typeof import("../../src/lib/fund-projection-compute");

const { predictForward } = await import("../../src/lib/engine/forward-prediction");
const { FUND_PROJECTION_DISCLAIMER, PROJECTION_HORIZON_YEARS } = await import("../../src/lib/engine/fund-projection");

const {
  MF_MARKET_LABEL,
  MF_MARKET_SERIES,
  MF_SERIES_LABELS,
  mfSeriesCaveat,
  mapFundBenchmark,
} = await import("../../src/lib/market-data/benchmark-broader");

const UNMAPPED_LABEL = mapFundBenchmark(null, null).label;

const READY1_INPUT = { earningsCagrPct: 15, revenueCagrPct: 12, pe: 16, sectorMedianPe: 19, iiScore: 64, qualityScore: 61, investorConsensusScore: 57 };

function loadCanonicalFixtures(): void {
  inputsByTicker["READY1"] = { ...READY1_INPUT };
  finsByTicker["READY1"] = [
    { revenue: 100, pat: 50 },
    { revenue: 200, pat: 80 },
  ];
  researchByTicker["READY1"] = { ticker: "READY1" };
  fundDetails = {
    "fund-1": {
      fund: { id: "fund-1", schemeName: "Test Flexi Cap Fund", amfiCode: "12345678", category: "Flexi Cap Fund", expenseRatioPct: 0.5, tier: "deep" },
      holdings: [
        { stockName: "Holding Co", ticker: "READY1", weightPct: 60, asOfKey: "2026-08-31" },
        { stockName: "Unlisted Co", ticker: null, weightPct: 40, asOfKey: "2026-08-31" },
      ],
      navStats: { cagrPct: 13.5 },
    },
  };
}

beforeEach(() => {
  for (const k of Object.keys(inputsByTicker)) delete inputsByTicker[k];
  for (const k of Object.keys(finsByTicker)) delete finsByTicker[k];
  for (const k of Object.keys(researchByTicker)) delete researchByTicker[k];
  fundDetails = {};
  throwingFunds.clear();
  fundProjectionRows.length = 0;
  upserts.length = 0;
  buildStockInputCalls.length = 0;
  for (const k of Object.keys(navRowsByFund)) delete navRowsByFund[k];
  for (const k of Object.keys(benchmarkRowsBySymbol)) delete benchmarkRowsBySymbol[k];
  for (const k of Object.keys(mutualFundRows)) delete mutualFundRows[k];
  mfDividendRows.length = 0;
  navReadThrows = false;
  styleSnapshotsByFund = {};
  liveStockPeByTicker = {};
  companySectorByTicker = {};
  companySectorReadThrows = false;
  for (const k of Object.keys(stockPriceRowsByTicker)) delete stockPriceRowsByTicker[k];
  stockPriceReadThrows = false;
});

describe("holdingReadiness — the per-holding readiness assembly", () => {
  test("a READY holding: dossier + statements + its OWN earnings CAGR as the long-run anchor", async () => {
    loadCanonicalFixtures();
    const r = await holdingReadiness({ stockName: "Holding Co", ticker: "READY1", weightPct: 60 });
    expect(r).toMatchObject({
      name: "Holding Co",
      ticker: "READY1",
      weightPct: 60,
      hasDeepResearch: true,
      hasPrediction: true,
      expectedReturnPct: 15,
      dataYears: 2,
      flagReason: null,
    });
  });

  test("the earnings-CAGR anchor beats the 12-month engine path when both exist", async () => {
    loadCanonicalFixtures();

    const enginePath = predictForward({ ticker: "READY1", name: "READY1", price: 500, ...READY1_INPUT } as Parameters<typeof predictForward>[0]);
    const r = await holdingReadiness({ stockName: "Holding Co", ticker: "READY1", weightPct: 60 });
    expect(enginePath.usable).toBe(true);
    expect(enginePath.months[11]!.basePct).not.toBe(15);
    expect(r.expectedReturnPct).toBe(15);
  });

  test("no earnings CAGR → the 12-month engine path annualised (exact engine delegation)", async () => {
    inputsByTicker["PATH12"] = { earningsCagrPct: null, revenueCagrPct: 12 };
    finsByTicker["PATH12"] = [{ revenue: 100, pat: 20 }];
    researchByTicker["PATH12"] = { ticker: "PATH12" };
    const enginePath = predictForward({ ticker: "PATH12", name: "PATH12", price: 500, earningsCagrPct: null, revenueCagrPct: 12 } as Parameters<typeof predictForward>[0]);
    expect(enginePath.usable).toBe(true);
    const r = await holdingReadiness({ stockName: "Path Co", ticker: "PATH12", weightPct: 50 });
    expect(r.expectedReturnPct).toBe(enginePath.months[11]!.basePct);
    expect(r.hasPrediction).toBe(true);
  });

  test("an UNRESOLVED holding (no ticker) is flagged with the reason and never resolves", async () => {
    const r = await holdingReadiness({ stockName: "Unlisted Co", ticker: null, weightPct: 40 });
    expect(r).toMatchObject({
      ticker: null,
      hasDeepResearch: false,
      hasPrediction: false,
      expectedReturnPct: null,
      dataYears: null,
    });
    expect(r.flagReason).toContain("not in the terminal's NSE+BSE listed universe");
    expect(buildStockInputCalls).toEqual([]);
  });

  test("a holding with a prediction but NO dossier → honest no-deep-research flag", async () => {
    inputsByTicker["NORES"] = { earningsCagrPct: 10 };
    finsByTicker["NORES"] = [{ revenue: 100, pat: 20 }];
    researchByTicker["NORES"] = null;
    const r = await holdingReadiness({ stockName: "No Res Co", ticker: "NORES", weightPct: 30 });
    expect(r.expectedReturnPct).toBe(10);
    expect(r.hasDeepResearch).toBe(false);
    expect(r.flagReason).toContain("no deep-research dossier / stored statements");
  });

  test("thin data WITH a dossier → the statements-count flag reason", async () => {

    finsByTicker["THIN"] = [
      { revenue: 100, pat: 20 },
      { revenue: 120, pat: 24 },
    ];
    researchByTicker["THIN"] = { ticker: "THIN" };
    const r = await holdingReadiness({ stockName: "Thin Co", ticker: "THIN", weightPct: 90 });
    expect(r.hasDeepResearch).toBe(true);
    expect(r.hasPrediction).toBe(false);
    expect(r.expectedReturnPct).toBeNull();
    expect(r.flagReason).toContain("2 year(s) of statements stored — not enough for a holding-level prediction");
  });

  test("a dossier row with ZERO statement years → dataYears null, no deep research", async () => {
    finsByTicker["EMPTYFY"] = [];
    researchByTicker["EMPTYFY"] = { ticker: "EMPTYFY" };
    const r = await holdingReadiness({ stockName: "Empty FY Co", ticker: "EMPTYFY", weightPct: 10 });
    expect(r.hasDeepResearch).toBe(false);
    expect(r.dataYears).toBeNull();
  });
});

describe("computeFundLongProjection — the holdings-blended projection (hand-computed)", () => {
  test("60% ready @15% + 40% unresolved anchored on the 13.5% realized CAGR − 0.5% expense = 13.9% base", async () => {
    loadCanonicalFixtures();
    const result = await computeFundLongProjection("fund-1");
    if (!result) throw new Error("expected a projection");

    expect(result.fundId).toBe("fund-1");
    expect(result.schemeName).toBe("Test Flexi Cap Fund");
    expect(result.amfiCode).toBe("12345678");
    expect(result.tier).toBe("deep");

    const p = result.projection;
    expect(p.usable).toBe(true);

    expect(p.basePct).toBeCloseTo(13.9, 10);

    expect(p.bearPct).toBeCloseTo(4.9, 10);
    expect(p.bullPct).toBeCloseTo(22.9, 10);

    expect(p.coverage).toEqual({
      totalHoldings: 2,
      readyCount: 1,
      flaggedCount: 0,
      unresolvedCount: 1,
      readyWeightPct: 60,
      estimatedWeightPct: 40,
    });
    expect(p.holdings.map((h) => h.status)).toEqual(["READY", "UNRESOLVED"]);

    expect(p.horizons.map((h) => h.years)).toEqual([...PROJECTION_HORIZON_YEARS]);

    const five = p.horizons[0]!;
    expect(five.lumpsum1L).toEqual({ bear: 127022, base: 191698, bull: 280388 });
    expect(five.sip10kMonthly.base).toBe(850061);
    expect(five.sipInvestedTotal).toBe(600000);
    expect(five.multipleBase).toBeCloseTo(1.92, 2);

    const fifty = p.horizons[9]!;
    expect(fifty.years).toBe(50);
    expect(fifty.lumpsum1L.base).toBe(67017188);

    expect(p.assumptions[0]).toContain("Ready holdings (60% of weight)");
    expect(p.assumptions[0]).toContain("realized NAV CAGR (13.5%)");
    expect(p.notes.some((n) => n.includes("could not be resolved to a listed company"))).toBe(true);
    expect(p.notes.some((n) => n.includes("2 holdings analysed in total: 1 ready · 0 flagged · 1 unresolved"))).toBe(true);
    expect(p.disclaimer).toBe(FUND_PROJECTION_DISCLAIMER);

    expect(p.notes.some((n) => n.includes("Top-5 holdings are 100% of the portfolio"))).toBe(true);
    expect(p.notes.some((n) => n.includes("concentration risk widens both band edges +5pp"))).toBe(true);
    expect(p.assumptions.some((a) => a.includes("5 concentration widening: top-5 holdings 100%"))).toBe(true);
  });

  test("all-flagged + no realized CAGR → honest unusable (nothing zero-filled)", async () => {
    finsByTicker["THIN"] = [{ revenue: 100, pat: 20 }];
    researchByTicker["THIN"] = { ticker: "THIN" };
    fundDetails["fund-thin"] = {
      fund: { id: "fund-thin", schemeName: "Thin Fund", amfiCode: null, category: null, expenseRatioPct: null, tier: "shallow" },
      holdings: [{ stockName: "Thin Co", ticker: "THIN", weightPct: 100, asOfKey: "2026-08-31" }],
      navStats: null,
    };
    const result = await computeFundLongProjection("fund-thin");
    if (!result) throw new Error("expected a projection");
    expect(result.projection.usable).toBe(false);
    expect(result.projection.insufficientReason).toContain("insufficient data: no holding-level prediction and no realized fund CAGR");
    expect(result.projection.basePct).toBeNull();
    expect(result.projection.horizons).toEqual([]);

    expect(result.projection.coverage.totalHoldings).toBe(1);
    expect(result.projection.holdings[0]!.status).toBe("FLAGGED_INCOMPLETE");
  });

  test("< 20% ready weight WITHOUT a CAGR anchor → unusable (the honest coverage floor)", async () => {
    loadCanonicalFixtures();
    fundDetails["fund-lowcov"] = {
      fund: { id: "fund-lowcov", schemeName: "Low Coverage Fund", amfiCode: null, category: null, expenseRatioPct: null, tier: "deep" },
      holdings: [
        { stockName: "Holding Co", ticker: "READY1", weightPct: 10, asOfKey: "2026-08-31" },
        { stockName: "Unlisted Co", ticker: null, weightPct: 90, asOfKey: "2026-08-31" },
      ],
      navStats: null,
    };
    const result = await computeFundLongProjection("fund-lowcov");
    if (!result) throw new Error("expected a projection");
    expect(result.projection.usable).toBe(false);
    expect(result.projection.insufficientReason).toContain("insufficient coverage: only 10% of the portfolio has holding-level predictions (needs 20%)");
  });

  test("< 20% ready weight WITH a CAGR anchor → usable, blended mostly-CAGR", async () => {
    inputsByTicker["READY20"] = { earningsCagrPct: 20 };
    finsByTicker["READY20"] = [{ revenue: 100, pat: 20 }];
    researchByTicker["READY20"] = { ticker: "READY20" };
    fundDetails["fund-lowcov-cagr"] = {
      fund: { id: "fund-lowcov-cagr", schemeName: "Low Coverage Anchored Fund", amfiCode: null, category: null, expenseRatioPct: null, tier: "deep" },
      holdings: [
        { stockName: "Ready Co", ticker: "READY20", weightPct: 10, asOfKey: "2026-08-31" },
        { stockName: "Unlisted Co", ticker: null, weightPct: 90, asOfKey: "2026-08-31" },
      ],
      navStats: { cagrPct: 10 },
    };
    const result = await computeFundLongProjection("fund-lowcov-cagr");
    if (!result) throw new Error("expected a projection");

    expect(result.projection.usable).toBe(true);
    expect(result.projection.basePct).toBeCloseTo(11, 10);
    expect(result.projection.coverage.readyWeightPct).toBeCloseTo(10, 10);
  });

  test("negative returns compound DOWN honestly (₹1L @ −10% → ₹59,049 after 5 years)", async () => {
    inputsByTicker["NEG1"] = { earningsCagrPct: -10 };
    finsByTicker["NEG1"] = [{ revenue: 100, pat: 10 }];
    researchByTicker["NEG1"] = { ticker: "NEG1" };
    fundDetails["fund-neg"] = {
      fund: { id: "fund-neg", schemeName: "Declining Fund", amfiCode: null, category: null, expenseRatioPct: null, tier: "deep" },
      holdings: [{ stockName: "Declining Co", ticker: "NEG1", weightPct: 100, asOfKey: "2026-08-31" }],
      navStats: null,
    };
    const result = await computeFundLongProjection("fund-neg");
    if (!result) throw new Error("expected a projection");
    expect(result.projection.basePct).toBeCloseTo(-10, 10);

    expect(result.projection.bearPct).toBeCloseTo(-19, 10);
    expect(result.projection.bullPct).toBeCloseTo(-1, 10);
    expect(result.projection.horizons[0]!.lumpsum1L.base).toBe(59049);
  });

  test("a −99% realized CAGR floors the bear band at −99.9% (never below −100%)", async () => {
    fundDetails["fund-floor"] = {
      fund: { id: "fund-floor", schemeName: "Wiped Out Fund", amfiCode: null, category: null, expenseRatioPct: null, tier: "deep" },
      holdings: [{ stockName: "Unlisted Co", ticker: null, weightPct: 100, asOfKey: "2026-08-31" }],
      navStats: { cagrPct: -99 },
    };
    const result = await computeFundLongProjection("fund-floor");
    if (!result) throw new Error("expected a projection");
    expect(result.projection.usable).toBe(true);
    expect(result.projection.basePct).toBeCloseTo(-99, 10);
    expect(result.projection.bearPct).toBe(-99.9);

    expect(result.projection.horizons[0]!.lumpsum1L.bear).toBe(0);
  });

  test("an unknown fund → null (never a fabricated projection)", async () => {
    expect(await computeFundLongProjection("nope")).toBeNull();
  });
});

describe("persistFundLongProjection — the FundProjection table contract", () => {
  test("computes + upserts ONE row per fund: where fundId, create carries the full projection json", async () => {
    loadCanonicalFixtures();
    const res = await persistFundLongProjection("fund-1");
    if (!res.ok) throw new Error(`expected ok, got ${res.error}`);
    expect(res.fundId).toBe("fund-1");
    expect(res.schemeName).toBe("Test Flexi Cap Fund");
    expect(res.basePct).toBeCloseTo(13.9, 10);
    expect(res.coverage).toEqual({ totalHoldings: 2, readyCount: 1, flaggedCount: 0, unresolvedCount: 1, readyWeightPct: 60, estimatedWeightPct: 40 });
    expect(typeof res.computedAt).toBe("string");

    expect(upserts.length).toBe(1);
    expect(upserts[0]!.where).toEqual({ fundId: "fund-1" });
    expect(upserts[0]!.create.schemeName).toBe("Test Flexi Cap Fund");
    expect((upserts[0]!.create.computedAt as Date) instanceof Date).toBe(true);

    const stored = JSON.parse((upserts[0]!.create.json as string));
    expect(stored.basePct).toBeCloseTo(13.9, 10);
    expect(stored.coverage.totalHoldings).toBe(2);
    expect(stored.horizons[0]!.lumpsum1L.base).toBe(191698);
    expect(fundProjectionRows.length).toBe(1);
  });

  test("a re-persist UPDATES the same fund's row (unique fundId) instead of duplicating", async () => {
    loadCanonicalFixtures();
    await persistFundLongProjection("fund-1");

    fundDetails["fund-1"]!.navStats = { cagrPct: 15 };
    const second = await persistFundLongProjection("fund-1");
    expect(second.ok).toBe(true);
    expect(upserts.length).toBe(2);
    expect(fundProjectionRows.length).toBe(1);

    expect(second.ok && second.basePct).toBeCloseTo(14.5, 10);
    expect(JSON.parse(fundProjectionRows[0]!.json).basePct).toBeCloseTo(14.5, 10);
  });

  test("an unknown fund → the honest not-found error", async () => {
    const res = await persistFundLongProjection("nope");
    expect(res).toEqual({ ok: false, error: "Mutual fund not found: nope" });
    expect(upserts.length).toBe(0);
  });

  test("a compute failure → ok:false with the sliced message, never a crash", async () => {
    throwingFunds.add("fund-boom");
    const res = await persistFundLongProjection("fund-boom");
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error).toContain("simulated fund-detail failure");
    expect(upserts.length).toBe(0);
  });

  test("a very long error message is capped at 160 chars (the db column guard)", async () => {
    fundDetails["fund-longerr"] = {
      fund: { id: "fund-longerr", schemeName: "X", amfiCode: null, category: null, expenseRatioPct: null, tier: "deep" },
      holdings: [],
      navStats: null,
    };

    throwingFunds.add("fund-longerr");
    const realDetail = fundDetails["fund-longerr"];
    fundDetails["fund-longerr"] = realDetail;

    const longMsg = "x".repeat(500);
    const longThrowFactory = () => ({
      ...realMfTracker,
      getFundDetail: async () => {
        throw new Error(longMsg);
      },
    });
    mock.module(require.resolve("@/lib/market-data/mutual-fund-tracker"), longThrowFactory);
    const fresh = (await import(SUT_PATH + "?iso=fund-projection-longerr-test")) as typeof import("../../src/lib/fund-projection-compute");
    const res = await fresh.persistFundLongProjection("fund-longerr");
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error.length).toBeLessThanOrEqual(160);

    mock.module(require.resolve("@/lib/market-data/mutual-fund-tracker"), () => ({
      ...realMfTracker,
      getFundDetail: async (idOrName: string) => {
        if (throwingFunds.has(idOrName)) throw new Error("simulated fund-detail failure");
        const detail = fundDetails[idOrName];
        if (!detail) return null;
        return {
          fund: { ...detail.fund },
          holdings: detail.holdings.map((h) => ({ ...h })),
          navHistory: [],
          navStats: detail.navStats,
          categoryMedian: null,
          sourceFlags: [],
        };
      },
    }));
  });
});

describe("fundBenchmarkComparison — the fund's-own mapped benchmark assembly (Wave 4.3)", () => {

  const YEAR_SERIES = (first = 100, last = 110): Array<{ dateKey: string; close: number }> => [
    { dateKey: "2022-01-01", close: first },
    { dateKey: "2023-01-01", close: last },
  ];

  const MIDCAP_FUND = { benchmarkLabel: "NIFTY Midcap 150 TRI", category: "Equity: Mid Cap Fund", amfiCode: null };

  test("≥ 365 common days → both CAGRs over the same window (hand-computed 10% vs 21%) — the market TRI yardstick for an unmapped fund", async () => {
    navRowsByFund["fund-bench"] = [
      { dateKey: "2022-01-01", nav: 100 },
      { dateKey: "2023-01-01", nav: 121 },
    ];
    benchmarkRowsBySymbol[MF_MARKET_SERIES] = YEAR_SERIES();
    const b = await fundBenchmarkComparison("fund-bench");

    expect(b).toEqual({
      name: UNMAPPED_LABEL,
      cagrPct: (Math.pow(110 / 100, 365.25 / 365) - 1) * 100,
      overlapYears: 365 / 365.25,
      fundCagrPct: (Math.pow(121 / 100, 365.25 / 365) - 1) * 100,
      caveat: mfSeriesCaveat(MF_MARKET_SERIES),
      fallbackNote: null,
    });

    expect(b!.caveat).toContain("NIFTYBEES dividend-adjusted closes");
    expect(b!.caveat).not.toContain("PRICE index (not the total-return");
  });

  test("a midcap fund's stated benchmark maps to the MID150BEES TRI series — the fund's OWN, never the market's", async () => {
    mutualFundRows["fund-mid"] = { ...MIDCAP_FUND };
    navRowsByFund["fund-mid"] = [
      { dateKey: "2022-01-01", nav: 100 },
      { dateKey: "2023-01-01", nav: 130 },
    ];
    benchmarkRowsBySymbol["NIFTY_MIDCAP_150_TRI"] = YEAR_SERIES(200, 240);

    benchmarkRowsBySymbol[MF_MARKET_SERIES] = YEAR_SERIES();
    const b = await fundBenchmarkComparison("fund-mid");
    expect(b!.name).toBe(MF_SERIES_LABELS.NIFTY_MIDCAP_150_TRI);
    expect(b!.cagrPct).toBeCloseTo((Math.pow(240 / 200, 365.25 / 365) - 1) * 100, 9);
    expect(b!.fundCagrPct).toBeCloseTo((Math.pow(130 / 100, 365.25 / 365) - 1) * 100, 9);
    expect(b!.overlapYears).toBeCloseTo(365 / 365.25, 9);
    expect(b!.caveat).toContain("MID150BEES");
    expect(b!.fallbackNote).toBeNull();
  });

  test("the fund's own mapped series is too thin (< 365 common days) → the market TRI stands in, NAMED (never silent)", async () => {
    mutualFundRows["fund-mid"] = { ...MIDCAP_FUND };
    navRowsByFund["fund-mid"] = [
      { dateKey: "2022-01-01", nav: 100 },
      { dateKey: "2023-01-01", nav: 130 },
    ];

    benchmarkRowsBySymbol["NIFTY_MIDCAP_150_TRI"] = [
      { dateKey: "2022-01-01", close: 200 },
      { dateKey: "2022-06-01", close: 216 },
    ];
    benchmarkRowsBySymbol[MF_MARKET_SERIES] = YEAR_SERIES();
    const b = await fundBenchmarkComparison("fund-mid");
    expect(b!.name).toBe(MF_MARKET_LABEL);
    expect(b!.cagrPct).toBeCloseTo((Math.pow(110 / 100, 365.25 / 365) - 1) * 100, 9);
    expect(b!.overlapYears).toBeCloseTo(365 / 365.25, 9);
    expect(b!.fallbackNote).toContain("shares only 151 common day(s)");
    expect(b!.fallbackNote).toContain("stands in for this read (named, never silent)");
    expect(b!.caveat).toContain("NIFTYBEES");
  });

  test("the fund's own mapped series was never fetched → the market TRI stands in, the absence NAMED", async () => {
    mutualFundRows["fund-mid"] = { ...MIDCAP_FUND };
    navRowsByFund["fund-mid"] = [
      { dateKey: "2022-01-01", nav: 100 },
      { dateKey: "2023-01-01", nav: 130 },
    ];

    benchmarkRowsBySymbol[MF_MARKET_SERIES] = YEAR_SERIES();
    const b = await fundBenchmarkComparison("fund-mid");
    expect(b!.name).toBe(MF_MARKET_LABEL);
    expect(b!.cagrPct).toBeCloseTo((Math.pow(110 / 100, 365.25 / 365) - 1) * 100, 9);
    expect(b!.fallbackNote).toContain("has no stored rows yet");
    expect(b!.fallbackNote).toContain("stands in for this read (named, never silent)");
  });

  test("the market yardstick sees even LESS of the window → the fund's own mapped span stands (no stand-in)", async () => {
    mutualFundRows["fund-mid"] = { ...MIDCAP_FUND };
    navRowsByFund["fund-mid"] = [
      { dateKey: "2022-01-01", nav: 100 },
      { dateKey: "2023-01-01", nav: 130 },
    ];
    benchmarkRowsBySymbol["NIFTY_MIDCAP_150_TRI"] = [
      { dateKey: "2022-01-01", close: 200 },
      { dateKey: "2022-06-01", close: 216 },
    ];

    benchmarkRowsBySymbol[MF_MARKET_SERIES] = [
      { dateKey: "2022-01-01", close: 100 },
      { dateKey: "2022-04-11", close: 102 },
    ];
    const b = await fundBenchmarkComparison("fund-mid");
    expect(b!.name).toBe(MF_SERIES_LABELS.NIFTY_MIDCAP_150_TRI);
    expect(b!.overlapYears).toBeCloseTo(151 / 365.25, 9);
    expect(b!.cagrPct).toBeNull();
    expect(b!.fallbackNote).toBeNull();
  });

  test("a stored IDCW payout rides the fund side at the ex-date NAV — the TOTAL-RETURN basis, named", async () => {
    mutualFundRows["fund-idcw"] = { benchmarkLabel: null, category: null, amfiCode: "111222" };
    navRowsByFund["fund-idcw"] = [
      { dateKey: "2022-01-01", nav: 100 },
      { dateKey: "2022-07-01", nav: 105 },
      { dateKey: "2023-01-01", nav: 110 },
    ];
    benchmarkRowsBySymbol[MF_MARKET_SERIES] = YEAR_SERIES();
    mfDividendRows.push({ amfiCode: "111222", exDateKey: "2022-07-01", dividendPerUnit: 5 });
    const b = await fundBenchmarkComparison("fund-idcw");

    const finalLevel = 110 * (1 + 5 / 105);
    expect(finalLevel).toBeCloseTo(115.23809523809524, 9);
    expect(b!.fundCagrPct).toBeCloseTo((Math.pow(finalLevel / 100, 365.25 / 365) - 1) * 100, 9);
    expect(b!.returnBasis).toBe("total-return");
    expect(b!.reinvestedPayouts).toBe(1);

    expect(b!.fundCagrPct!).toBeGreaterThan((Math.pow(110 / 100, 365.25 / 365) - 1) * 100);
    expect(b!.cagrPct).toBeCloseTo((Math.pow(110 / 100, 365.25 / 365) - 1) * 100, 9);
  });

  test("the fund's window is wider than the series' → the overlap clips to the series window", async () => {

    navRowsByFund["fund-wide"] = [
      { dateKey: "2019-06-01", nav: 40 },
      { dateKey: "2022-01-01", nav: 100 },
      { dateKey: "2023-01-01", nav: 121 },
      { dateKey: "2026-06-01", nav: 200 },
    ];
    benchmarkRowsBySymbol[MF_MARKET_SERIES] = YEAR_SERIES();
    const b = await fundBenchmarkComparison("fund-wide");

    expect(b!.cagrPct).toBeCloseTo((Math.pow(110 / 100, 365.25 / 365) - 1) * 100, 9);

    expect(b!.fundCagrPct).toBeCloseTo((Math.pow(121 / 100, 365.25 / 365) - 1) * 100, 9);
    expect(b!.overlapYears).toBeCloseTo(365 / 365.25, 9);
  });

  test("each series uses its OWN first/last observation inside the window (trading-day edges tolerated)", async () => {

    navRowsByFund["fund-edge"] = [
      { dateKey: "2022-01-01", nav: 98 },
      { dateKey: "2022-01-04", nav: 100 },
      { dateKey: "2023-01-03", nav: 121 },
    ];
    benchmarkRowsBySymbol[MF_MARKET_SERIES] = [
      { dateKey: "2022-01-03", close: 100 },
      { dateKey: "2023-01-03", close: 110 },
    ];
    const b = await fundBenchmarkComparison("fund-edge");

    const benchDays = (Date.parse("2023-01-03") - Date.parse("2022-01-03")) / 86_400_000;
    expect(benchDays).toBe(365);
    expect(b!.cagrPct).toBeCloseTo((Math.pow(110 / 100, 365.25 / benchDays) - 1) * 100, 9);

    const fundDays = (Date.parse("2023-01-03") - Date.parse("2022-01-04")) / 86_400_000;
    expect(fundDays).toBe(364);
    expect(b!.fundCagrPct).toBeCloseTo((Math.pow(121 / 100, 365.25 / fundDays) - 1) * 100, 9);
    expect(b!.overlapYears).toBeCloseTo(benchDays / 365.25, 9);
  });

  test("< 365 common days on the market series → honest null CAGRs with the real span (nothing annualized from under a year)", async () => {
    navRowsByFund["fund-short"] = [
      { dateKey: "2022-01-01", nav: 100 },
      { dateKey: "2022-06-01", nav: 105 },
    ];
    benchmarkRowsBySymbol[MF_MARKET_SERIES] = [
      { dateKey: "2022-01-01", close: 100 },
      { dateKey: "2022-06-01", close: 108 },
    ];
    const b = await fundBenchmarkComparison("fund-short");

    expect(b!.cagrPct).toBeNull();
    expect(b!.overlapYears).toBeCloseTo(151 / 365.25, 9);
    expect(b!.fundCagrPct).toBeNull();
  });

  test("series exists but ZERO common window → overlapYears 0 with null CAGRs", async () => {
    navRowsByFund["fund-old"] = [
      { dateKey: "2015-01-01", nav: 50 },
      { dateKey: "2018-01-01", nav: 80 },
    ];
    benchmarkRowsBySymbol[MF_MARKET_SERIES] = YEAR_SERIES();
    const b = await fundBenchmarkComparison("fund-old");
    expect(b!.overlapYears).toBe(0);
    expect(b!.cagrPct).toBeNull();
    expect(b!.fundCagrPct).toBeNull();
  });

  test("no stored series anywhere (mapped + market both empty) → the actionable not-fetched shape", async () => {
    navRowsByFund["fund-nobench"] = [
      { dateKey: "2022-01-01", nav: 100 },
      { dateKey: "2023-01-01", nav: 121 },
    ];
    const b = await fundBenchmarkComparison("fund-nobench");
    expect(b).toEqual({
      name: UNMAPPED_LABEL,
      cagrPct: null,
      overlapYears: null,
      fundCagrPct: null,
      caveat: mfSeriesCaveat(MF_MARKET_SERIES),
      fallbackNote: null,
    });
  });

  test("no stored fund NAV window → null (nothing to compare; the projection hides the section)", async () => {
    benchmarkRowsBySymbol[MF_MARKET_SERIES] = YEAR_SERIES();
    const b = await fundBenchmarkComparison("fund-no-nav");
    expect(b).toBeNull();
  });

  test("a read failure → null and NEVER a throw (the projection still computes)", async () => {
    navReadThrows = true;
    benchmarkRowsBySymbol[MF_MARKET_SERIES] = YEAR_SERIES();
    await expect(fundBenchmarkComparison("fund-1")).resolves.toBeNull();
  });
});

describe("computeFundLongProjection — the benchmark wiring into the engine input", () => {
  test("the computed projection carries the benchmark section WITHOUT touching the projection math", async () => {
    loadCanonicalFixtures();
    navRowsByFund["fund-1"] = [
      { dateKey: "2022-01-01", nav: 100 },
      { dateKey: "2023-01-01", nav: 121 },
    ];
    benchmarkRowsBySymbol[MF_MARKET_SERIES] = [
      { dateKey: "2022-01-01", close: 100 },
      { dateKey: "2023-01-01", close: 110 },
    ];
    const result = await computeFundLongProjection("fund-1");
    if (!result) throw new Error("expected a projection");

    expect(result.projection.basePct).toBeCloseTo(13.9, 10);
    expect(result.projection.horizons[0]!.lumpsum1L.base).toBe(191698);

    expect(result.projection.benchmark).not.toBeNull();
    expect(result.projection.benchmark!.name).toBe(UNMAPPED_LABEL);
    expect(result.projection.benchmark!.cagrPct).toBeCloseTo((Math.pow(110 / 100, 365.25 / 365) - 1) * 100, 9);
    expect(result.projection.benchmark!.fundCagrPct).toBeCloseTo((Math.pow(121 / 100, 365.25 / 365) - 1) * 100, 9);
    expect(result.projection.benchmark!.note).toContain("10.0%/yr");
    expect(result.projection.benchmark!.note).toContain("21.0%/yr");
    expect(result.projection.benchmark!.note).toContain("NIFTY 50 TRI (NIFTYBEES adj-close proxy");

    expect(result.projection.benchmark!.note).toContain("NIFTYBEES dividend-adjusted closes");
    expect(result.projection.benchmark!.note).not.toContain("the PRICE index (not the total-return TRI");
  });

  test("no fund NAV rows → benchmark null and the projection computes unchanged (old shape)", async () => {
    loadCanonicalFixtures();
    benchmarkRowsBySymbol[MF_MARKET_SERIES] = [
      { dateKey: "2022-01-01", close: 100 },
      { dateKey: "2023-01-01", close: 110 },
    ];
    const result = await computeFundLongProjection("fund-1");
    if (!result) throw new Error("expected a projection");
    expect(result.projection.benchmark).toBeNull();
    expect(result.projection.basePct).toBeCloseTo(13.9, 10);
  });

  test("benchmark never fetched → the not-fetched note renders through the engine", async () => {
    loadCanonicalFixtures();
    navRowsByFund["fund-1"] = [
      { dateKey: "2022-01-01", nav: 100 },
      { dateKey: "2023-01-01", nav: 121 },
    ];
    const result = await computeFundLongProjection("fund-1");
    if (!result) throw new Error("expected a projection");
    expect(result.projection.benchmark).not.toBeNull();
    expect(result.projection.benchmark!.note).toContain("not fetched yet");
    expect(result.projection.benchmark!.note).toContain("FETCH ALL DATA");
  });

  test("a benchmark read failure → the projection still computes (null section, never a crash)", async () => {
    loadCanonicalFixtures();
    navReadThrows = true;
    const result = await computeFundLongProjection("fund-1");
    if (!result) throw new Error("expected a projection");
    expect(result.projection.usable).toBe(true);
    expect(result.projection.basePct).toBeCloseTo(13.9, 10);
    expect(result.projection.benchmark).toBeNull();
  });

  test("persistFundLongProjection stores the benchmark section inside the FundProjection JSON", async () => {
    loadCanonicalFixtures();
    navRowsByFund["fund-1"] = [
      { dateKey: "2022-01-01", nav: 100 },
      { dateKey: "2023-01-01", nav: 121 },
    ];
    benchmarkRowsBySymbol[MF_MARKET_SERIES] = [
      { dateKey: "2022-01-01", close: 100 },
      { dateKey: "2023-01-01", close: 110 },
    ];
    await persistFundLongProjection("fund-1");
    const stored = JSON.parse(fundProjectionRows[0]!.json);
    expect(stored.benchmark.name).toBe(UNMAPPED_LABEL);
    expect(stored.benchmark.cagrPct).toBeCloseTo((Math.pow(110 / 100, 365.25 / 365) - 1) * 100, 9);
    expect(stored.benchmark.fundCagrPct).toBeCloseTo((Math.pow(121 / 100, 365.25 / 365) - 1) * 100, 9);
    expect(stored.benchmark.note).toContain("21.0%/yr");
    expect(stored.benchmark.note).toContain("10.0%/yr");

    expect(stored.benchmark.caveat).toContain("NIFTYBEES dividend-adjusted closes");
    expect(stored.benchmark.returnBasis).toBeUndefined();
  });
});

describe("computeFundLongProjection — the manager & style watch wiring (C1)", () => {
  const SNAPS = [
    {
      asOfKey: "2026-01-01",
      managerName: "Old Manager",
      category: "Flexi Cap",
      styleJson: JSON.stringify({ medianHoldingMcapCr: 80_000, top10WeightPct: 40, resolvedWeightPct: 60, topSectors: [] }),
    },
    {
      asOfKey: "2026-03-01",
      managerName: "New Manager",
      category: "Flexi Cap",
      styleJson: JSON.stringify({ medianHoldingMcapCr: 80_000, top10WeightPct: 40, resolvedWeightPct: 60, topSectors: [] }),
    },
  ];

  test("snapshots with a recent manager change → styleWatch carried + BOTH bands widened (13.9 → 1.9/25.9)", async () => {
    loadCanonicalFixtures();
    styleSnapshotsByFund["fund-1"] = SNAPS;
    const result = await computeFundLongProjection("fund-1");
    if (!result) throw new Error("expected a projection");
    expect(result.projection.styleWatch).not.toBeNull();
    expect(result.projection.styleWatch!.status).toBe("MANAGER UNPROVEN");
    expect(result.projection.styleWatch!.bandWideningPp).toBe(3);
    expect(result.projection.styleWatch!.managerSinceKey).toBe("2026-03-01");
    expect(result.projection.basePct).toBeCloseTo(13.9, 10);

    expect(result.projection.bearPct).toBeCloseTo(1.9, 10);
    expect(result.projection.bullPct).toBeCloseTo(25.9, 10);
    expect(result.projection.notes.some((n) => n.includes("Bands widened +3pp: manager unproven"))).toBe(true);

    expect(result.projection.assumptions.some((a) => a.includes("3 style-risk widening") && a.includes("5 concentration widening"))).toBe(true);
  });

  test("a corrupt styleJson degrades to empty facts honestly (never a crash, watch still assessed)", async () => {
    loadCanonicalFixtures();
    styleSnapshotsByFund["fund-1"] = [
      { asOfKey: "2026-01-01", managerName: "A", category: null, styleJson: "{corrupt" },
      { asOfKey: "2026-03-01", managerName: "A", category: null, styleJson: "{corrupt" },
    ];
    const result = await computeFundLongProjection("fund-1");
    if (!result) throw new Error("expected a projection");
    expect(result.projection.styleWatch!.status).toBe("STABLE");
    expect(result.projection.bearPct).toBeCloseTo(4.9, 10);
  });

  test("no snapshots → styleWatch null and the bands carry only the concentration widening (the style optional-input identity)", async () => {
    loadCanonicalFixtures();
    const result = await computeFundLongProjection("fund-1");
    if (!result) throw new Error("expected a projection");
    expect(result.projection.styleWatch).toBeNull();
    expect(result.projection.bearPct).toBeCloseTo(4.9, 10);
    expect(result.projection.bullPct).toBeCloseTo(22.9, 10);
  });
});

describe("fundConcentrationForProjection + computeFundLongProjection — the concentration wiring (item 24)", () => {
  test("top-5 = the 5 LARGEST disclosed weights; sector buckets group by the Company sector and name the top", async () => {
    companySectorByTicker = { T1: "Banks", T2: "Banks", T3: "IT", T4: "IT", T5: "IT", T6: "IT", T7: "IT" };

    const c = await fundConcentrationForProjection([
      { ticker: "T5", weightPct: 8 },
      { ticker: "T1", weightPct: 30 },
      { ticker: "T6", weightPct: 7 },
      { ticker: "T2", weightPct: 25 },
      { ticker: null, weightPct: 5 },
      { ticker: "T3", weightPct: 15 },
      { ticker: "T4", weightPct: 10 },
    ]);

    expect(c).toEqual({ top5WeightPct: 88, topSectorWeightPct: 55, topSectorName: "Banks" });
  });

  test("fewer than 5 holdings → top-5 is the sum of all of them (the disclosed portfolio IS the top-5)", async () => {
    const c = await fundConcentrationForProjection([
      { ticker: "A", weightPct: 60 },
      { ticker: null, weightPct: 40 },
    ]);
    expect(c).toEqual({ top5WeightPct: 100, topSectorWeightPct: null, topSectorName: null });
  });

  test("holdings carry no sector of their own — no resolvable tickers → the sector leg is null (never guessed)", async () => {
    const c = await fundConcentrationForProjection([{ ticker: null, weightPct: 100 }]);
    expect(c).toEqual({ top5WeightPct: 100, topSectorWeightPct: null, topSectorName: null });
  });

  test("tickers that resolve to NO Company row → the sector leg is still null (nothing renormalised)", async () => {
    const c = await fundConcentrationForProjection([
      { ticker: "UNKNOWN1", weightPct: 50 },
      { ticker: "UNKNOWN2", weightPct: 50 },
    ]);
    expect(c).toEqual({ top5WeightPct: 100, topSectorWeightPct: null, topSectorName: null });
  });

  test("unresolved weight never renormalises the sector share — a 30%-resolved fund reports the true 30%, not 100%", async () => {
    companySectorByTicker = { T1: "Banks" };
    const c = await fundConcentrationForProjection([
      { ticker: "T1", weightPct: 30 },
      { ticker: null, weightPct: 70 },
    ]);
    expect(c).toEqual({ top5WeightPct: 100, topSectorWeightPct: 30, topSectorName: "Banks" });
  });

  test("zero holdings → the whole block null (nothing to measure — the legacy band)", async () => {
    expect(await fundConcentrationForProjection([])).toBeNull();
  });

  test("a Company sector read failure → null block, the projection keeps computing with the LEGACY band (never-blocks)", async () => {
    loadCanonicalFixtures();
    companySectorReadThrows = true;
    const result = await computeFundLongProjection("fund-1");
    if (!result) throw new Error("expected a projection");
    expect(result.projection.usable).toBe(true);
    expect(result.projection.basePct).toBeCloseTo(13.9, 10);
    expect(result.projection.bearPct).toBeCloseTo(9.9, 10);
    expect(result.projection.notes.some((n) => n.includes("Top-5 holdings"))).toBe(false);
  });

  test("the end-to-end cap: top-5 100% (+5) and one 60% sector (+4) → the raw 9pp caps at +8 → base ∓ 12", async () => {
    loadCanonicalFixtures();
    companySectorByTicker = { READY1: "Financials" };
    const result = await computeFundLongProjection("fund-1");
    if (!result) throw new Error("expected a projection");
    expect(result.projection.basePct).toBeCloseTo(13.9, 10);
    expect(result.projection.bearPct).toBeCloseTo(1.9, 10);
    expect(result.projection.bullPct).toBeCloseTo(25.9, 10);

    expect(result.projection.notes.some((n) => n.includes("Top-5 holdings are 100% of the portfolio"))).toBe(true);
    expect(result.projection.notes.some((n) => n.includes("Financials is 60% of the portfolio"))).toBe(true);
    expect(result.projection.notes.some((n) => n.includes("sector concentration widens both band edges +4pp"))).toBe(true);
    expect(result.projection.assumptions.some((a) => a.includes("the raw 9pp is capped at +8pp"))).toBe(true);
  });

  test("a genuinely diversified fund (top-5 25%, top sector 25%) → NO widening — the legacy band, byte-identical", async () => {

    const holdings = Array.from({ length: 20 }, (_, i) => ({
      stockName: `Holding ${i + 1}`,
      ticker: `H${i + 1}`,
      weightPct: 5,
      asOfKey: "2026-08-31",
    }));
    companySectorByTicker = Object.fromEntries(
      holdings.map((h, i) => [h.ticker, ["FMCG", "IT", "Banks", "Pharma"][i % 4]!]),
    );
    fundDetails["fund-div"] = {
      fund: { id: "fund-div", schemeName: "Diversified Fund", amfiCode: null, category: null, expenseRatioPct: null, tier: "deep" },
      holdings,
      navStats: { cagrPct: 12 },
    };
    const result = await computeFundLongProjection("fund-div");
    if (!result) throw new Error("expected a projection");
    expect(result.projection.usable).toBe(true);
    expect(result.projection.basePct).toBeCloseTo(12, 10);
    expect(result.projection.bearPct).toBeCloseTo(8, 10);
    expect(result.projection.bullPct).toBeCloseTo(16, 10);
    expect(result.projection.horizons[0]!.lumpsum1L).toEqual({ bear: 146933, base: 176234, bull: 210034 });
    expect(result.projection.notes.some((n) => n.includes("Top-5 holdings"))).toBe(false);
    expect(result.projection.notes.some((n) => n.includes("sector concentration"))).toBe(false);
    expect(result.projection.assumptions.some((a) => a.includes("concentration widening"))).toBe(false);
  });
});

describe("buildStartingValuationContext + computeFundLongProjection — the valuation wiring (C2)", () => {

  function seedUniverse(n: number, extras: Record<string, number | null> = {}): void {
    liveStockPeByTicker = {};
    for (let i = 0; i < n; i++) liveStockPeByTicker[`U${i}`] = 5 + i;
    Object.assign(liveStockPeByTicker, extras);
  }

  test("weighted portfolio P/E + universe median + percentile, all hand-computed", async () => {

    loadCanonicalFixtures();
    seedUniverse(55, { READY1: 20 });
    const ctx = await buildStartingValuationContext(
      (fundDetails["fund-1"]!.holdings).map((h) => ({ ticker: h.ticker, weightPct: h.weightPct })),
    );
    expect(ctx).not.toBeNull();
    expect(ctx!.portfolioWeightedPe).toBe(20);
    expect(ctx!.universePeMedian).toBe(31.5);
    expect(ctx!.universePePercentile).toBeCloseTo(26.8, 6);
    expect(ctx!.coverageNote).toContain("P/E coverage 60% of weight");
  });

  test("the context flows into the projection (CHEAP start attached, horizons stay unconditioned)", async () => {
    loadCanonicalFixtures();
    seedUniverse(55, { READY1: 20 });
    const result = await computeFundLongProjection("fund-1");
    if (!result) throw new Error("expected a projection");
    expect(result.projection.startingValuation).not.toBeNull();
    expect(result.projection.startingValuation!.table.currentRegime).toBe("CHEAP");
    expect(result.projection.startingValuation!.context.portfolioWeightedPe).toBe(20);

    expect(result.projection.basePct).toBeCloseTo(13.9, 10);
    expect(result.projection.horizons[0]!.lumpsum1L.base).toBe(191698);

    const cheap = result.projection.startingValuation!.table.rows.find((r) => r.regime === "CHEAP")!;
    expect(cheap.lumpsum10y.base).toBe(Math.round(100_000 * Math.pow(1.159, 3) * Math.pow(1.139, 7)));
  });

  test("honest null: no resolved holding has a live P/E → context null → section absent", async () => {
    loadCanonicalFixtures();
    seedUniverse(55, { READY1: null });
    const ctx = await buildStartingValuationContext(
      fundDetails["fund-1"]!.holdings.map((h) => ({ ticker: h.ticker, weightPct: h.weightPct })),
    );
    expect(ctx).toBeNull();
    const result = await computeFundLongProjection("fund-1");
    if (!result) throw new Error("expected a projection");
    expect(result.projection.startingValuation).toBeNull();
  });

  test("honest null: a thin universe cross-section (< 50 quoted P/Es) → null, never a noisy percentile", async () => {
    loadCanonicalFixtures();
    seedUniverse(49, { READY1: 20 });
    const ctxAtBar = await buildStartingValuationContext(
      fundDetails["fund-1"]!.holdings.map((h) => ({ ticker: h.ticker, weightPct: h.weightPct })),
    );
    expect(ctxAtBar).not.toBeNull();
    seedUniverse(48, { READY1: 20 });
    const ctx = await buildStartingValuationContext(
      fundDetails["fund-1"]!.holdings.map((h) => ({ ticker: h.ticker, weightPct: h.weightPct })),
    );
    expect(ctx).toBeNull();
  });

  test("honest null: junk P/Es (≤ 0 or ≥ 200) are excluded from the cross-section (0 < pe < 200)", async () => {
    loadCanonicalFixtures();
    seedUniverse(10, { READY1: 20, NEG: -5, HUGE: 500, NULLPE: null });
    const ctx = await buildStartingValuationContext(
      fundDetails["fund-1"]!.holdings.map((h) => ({ ticker: h.ticker, weightPct: h.weightPct })),
    );
    expect(ctx).toBeNull();
  });

  test("persistFundLongProjection stores the style watch + valuation section inside the FundProjection JSON", async () => {
    loadCanonicalFixtures();
    styleSnapshotsByFund["fund-1"] = [
      { asOfKey: "2026-01-01", managerName: "Old Manager", category: "Flexi Cap", styleJson: "{}" },
      { asOfKey: "2026-03-01", managerName: "New Manager", category: "Flexi Cap", styleJson: "{}" },
    ];
    seedUniverse(55, { READY1: 20 });
    await persistFundLongProjection("fund-1");
    const stored = JSON.parse(fundProjectionRows[0]!.json);
    expect(stored.styleWatch.status).toBe("MANAGER UNPROVEN");
    expect(stored.styleWatch.bandWideningPp).toBe(3);
    expect(stored.startingValuation.table.currentRegime).toBe("CHEAP");
    expect(stored.startingValuation.context.portfolioWeightedPe).toBe(20);
  });
});

describe("fundRealizedVolForProjection + computeFundLongProjection — the NAV-vol wiring (FIX-J)", () => {

  function zigzagNavPoints(fundId: string, n: number): Array<{ dateKey: string; nav: number }> {
    const out: Array<{ dateKey: string; nav: number }> = [];
    let nav = 100;
    for (let i = 0; i < n; i++) {
      const dateKey = new Date(Date.UTC(2024, 0, 1) + i * 86_400_000).toISOString().slice(0, 10);
      out.push({ dateKey, nav: Number(nav.toFixed(6)) });
      nav = i % 2 === 0 ? nav * 1.02 : nav * 0.98;
    }
    return (navRowsByFund[fundId] = out);
  }

  test("730 daily points alternating ±2% → σ 0.02 × √365.25 × 100 = 38.22%/yr annualized", async () => {
    zigzagNavPoints("fund-vol", 730);
    const vol = await fundRealizedVolForProjection("fund-vol");

    expect(vol).toBeCloseTo(0.02 * Math.sqrt(365.25) * 100, 1);
    expect(vol).toBe(38.22);
  });

  test("under 60 stored points → null; under a full year of span → null (annualizing noise is not σ)", async () => {
    zigzagNavPoints("fund-short", 59);
    expect(await fundRealizedVolForProjection("fund-short")).toBeNull();

    zigzagNavPoints("fund-young", 60);
    expect(await fundRealizedVolForProjection("fund-young")).toBeNull();

    expect(await fundRealizedVolForProjection("fund-never")).toBeNull();
  });

  test("a flat NAV history (σ = 0) → null (zero vol is no opinion, never a zero-width band)", async () => {
    navRowsByFund["fund-flat"] = Array.from({ length: 400 }, (_, i) => ({
      dateKey: new Date(Date.UTC(2024, 0, 1) + i * 86_400_000).toISOString().slice(0, 10),
      nav: 100,
    }));
    expect(await fundRealizedVolForProjection("fund-flat")).toBeNull();
  });

  test("duplicate dateKeys are not periods; zero/non-positive NAVs are skipped (never a −100% return)", async () => {

    const base = zigzagNavPoints("fund-dup", 730);
    const withDups: Array<{ dateKey: string; nav: number }> = [];
    for (const p of base) {
      withDups.push(p, { ...p });
    }
    navRowsByFund["fund-dup"] = withDups;
    expect(await fundRealizedVolForProjection("fund-dup")).toBe(38.22);

    const corrupt = base.map((p, i) => (i === 365 ? { ...p, nav: 0 } : p));
    navRowsByFund["fund-corrupt"] = corrupt;
    const volCorrupt = await fundRealizedVolForProjection("fund-corrupt");
    expect(volCorrupt).not.toBeNull();
    expect(volCorrupt!).toBeGreaterThan(30);
  });

  test("the vol flows into the projection: the ±4pp heuristic's base scales ×1.8 (a 38% vol fund is NOT a ±4pp fund)", async () => {
    loadCanonicalFixtures();
    zigzagNavPoints("fund-1", 730);
    const result = await computeFundLongProjection("fund-1");
    if (!result) throw new Error("expected a projection");
    const p = result.projection;

    expect(p.basePct).toBeCloseTo(13.9, 10);
    expect(p.bearPct).toBeCloseTo(13.9 - (4 * 1.8 + 5), 6);
    expect(p.bullPct).toBeCloseTo(13.9 + 4 * 1.8 + 5, 6);
    expect(p.assumptions.some((a) => a.includes("vol-scaled base: 38.2%/yr realized NAV volatility × 1.80"))).toBe(true);
    expect(p.notes.some((n) => n.startsWith("The fund's own realized NAV volatility is 38.2%/yr"))).toBe(true);
  });

  test("a read failure NEVER blocks the projection (the never-blocks rule → the legacy ±4pp base)", async () => {
    loadCanonicalFixtures();
    zigzagNavPoints("fund-1", 730);
    navReadThrows = true;
    try {
      const result = await computeFundLongProjection("fund-1");
      if (!result) throw new Error("expected a projection");

      expect(result.projection.usable).toBe(true);
      expect(result.projection.bearPct).toBeCloseTo(4.9, 10);
      expect(result.projection.bullPct).toBeCloseTo(22.9, 10);
      expect(result.projection.assumptions.some((a) => a.includes("vol-scaled base"))).toBe(false);
    } finally {
      navReadThrows = false;
    }
  });
});

describe("fundCopulaBandForProjection + computeFundLongProjection — the copula band wiring (math-plan item 24)", () => {

  function zigzagCloses(
    ticker: string,
    n: number,
    opts: { invert?: boolean; offsetDays?: number; flatClose?: boolean } = {},
  ): void {
    const rows: Array<{ dateKey: string; close: number; adjustedClose: number | null }> = [];
    let px = 100;
    const sign = opts.invert === true ? -1 : 1;
    for (let i = 0; i < n; i++) {
      const dateKey = new Date(Date.UTC(2024, 0, 1) + (i + (opts.offsetDays ?? 0)) * 86_400_000).toISOString().slice(0, 10);
      rows.push({
        dateKey,
        close: opts.flatClose === true ? 100 : Number(px.toFixed(6)),
        adjustedClose: Number(px.toFixed(6)),
      });
      px *= Math.exp(sign * (i % 2 === 0 ? 0.01 : -0.01));
    }
    stockPriceRowsByTicker[ticker] = rows;
  }

  test("the assembly: measured vols (2dp), the disclosed weights, and the average pairwise correlation (4dp)", async () => {

    zigzagCloses("COPA", 129);
    zigzagCloses("COPB", 129);
    zigzagCloses("COPC", 129, { invert: true });
    const r = await fundCopulaBandForProjection([
      { ticker: "COPA", weightPct: 50 },
      { ticker: "COPB", weightPct: 30 },
      { ticker: "COPC", weightPct: 20 },
    ]);
    expect(r).not.toBeNull();
    const expectedVol = 0.01 * Math.sqrt(128 / 127) * Math.sqrt(252) * 100;
    expect(r!.assets).toEqual([
      { weightPct: 50, volPct: 15.94 },
      { weightPct: 30, volPct: 15.94 },
      { weightPct: 20, volPct: 15.94 },
    ]);
    expect(expectedVol).toBeGreaterThan(15.93);
    expect(expectedVol).toBeLessThan(15.95);
    expect(r!.avgCorrelation).toBe(-0.3333);
  });

  test("T2.1 rules: the vol comes from adjustedClose ?? close — a flat RAW close with a zig-zag ADJUSTED series still measures", async () => {
    zigzagCloses("ADJ1", 129, { flatClose: true });
    zigzagCloses("ADJ2", 129, { flatClose: true });
    const r = await fundCopulaBandForProjection([
      { ticker: "ADJ1", weightPct: 60 },
      { ticker: "ADJ2", weightPct: 40 },
    ]);
    expect(r).not.toBeNull();
    expect(r!.assets.every((a) => a.volPct === 15.94)).toBe(true);

    const rawRows = zigzagCloses("RAW1", 129), _unused = rawRows;
    for (const row of stockPriceRowsByTicker["RAW1"]!) row.adjustedClose = null;
    const withRaw = await fundCopulaBandForProjection([
      { ticker: "RAW1", weightPct: 100 },
      { ticker: "ADJ1", weightPct: 0.0001 },
    ]);
    expect(withRaw).not.toBeNull();
    expect(withRaw!.assets.some((a) => a.volPct === 15.94)).toBe(true);
  });

  test("guards: < 120 stored closes → the holding is dropped; < 2 measurable vols → null (the legacy table stands)", async () => {
    zigzagCloses("SHORT1", 119);
    zigzagCloses("OK1", 129);

    expect(await fundCopulaBandForProjection([
      { ticker: "SHORT1", weightPct: 50 },
      { ticker: "OK1", weightPct: 50 },
    ])).toBeNull();

    expect(await fundCopulaBandForProjection([{ ticker: null, weightPct: 100 }])).toBeNull();

    expect(await fundCopulaBandForProjection([
      { ticker: "OK1", weightPct: 0 },
      { ticker: "OK1", weightPct: -5 },
    ])).toBeNull();
    expect(await fundCopulaBandForProjection([])).toBeNull();
  });

  test("disjoint return histories → no measurable pair → avgCorrelation null (the engine's documented 0.30 default then applies)", async () => {
    zigzagCloses("DIS1", 129);
    zigzagCloses("DIS2", 129, { offsetDays: 800 });
    const r = await fundCopulaBandForProjection([
      { ticker: "DIS1", weightPct: 50 },
      { ticker: "DIS2", weightPct: 50 },
    ]);
    expect(r).not.toBeNull();
    expect(r!.assets.length).toBe(2);
    expect(r!.avgCorrelation).toBeNull();
  });

  test("the wiring: seeded holdings → the projection's concentration widening is the MEASURED form (replaces the top-5 table)", async () => {

    zigzagCloses("COP1", 129);
    zigzagCloses("COP2", 129, { invert: true });
    fundDetails["fund-cop"] = {
      fund: { id: "fund-cop", schemeName: "Copula Band Test Fund", amfiCode: null, category: null, expenseRatioPct: null, tier: "deep" },
      holdings: [
        { stockName: "Holding One", ticker: "COP1", weightPct: 50, asOfKey: "2026-08-31" },
        { stockName: "Holding Two", ticker: "COP2", weightPct: 50, asOfKey: "2026-08-31" },
      ],
      navStats: { cagrPct: 12 },
    };
    const result = await computeFundLongProjection("fund-cop");
    if (!result) throw new Error("expected a projection");
    const p = result.projection;

    const fundDr = 1 / Math.sqrt(2 * 0.25 * 0.55 + 0.45);
    const refDr = 1 / Math.sqrt((1 / 30) * 0.55 + 0.45);
    const pp = 8 * ((refDr - fundDr) / (refDr - 1));
    expect(pp).toBeGreaterThan(4.9);
    expect(pp).toBeLessThan(5);
    expect(p.basePct).toBeCloseTo(12, 10);
    expect(p.bearPct).toBeCloseTo(12 - (4 + pp), 6);
    expect(p.bullPct).toBeCloseTo(12 + 4 + pp, 6);
    expect(p.assumptions.some((a) => a.includes("diversification ratio") && a.includes("replaces the top-5/sector table"))).toBe(true);
    expect(p.notes.some((n) => n.includes("Concentration is measured, not guessed"))).toBe(true);
    expect(p.notes.some((n) => n.includes("documented 0.30 default"))).toBe(true);
    expect(p.notes.some((n) => n.includes("Top-5 holdings are"))).toBe(false);
  });

  test("a stock-price read failure NEVER blocks the projection (never-blocks → the legacy top-5 table)", async () => {
    loadCanonicalFixtures();
    zigzagCloses("READY1", 129);
    stockPriceReadThrows = true;
    try {
      const result = await computeFundLongProjection("fund-1");
      if (!result) throw new Error("expected a projection");

      expect(result.projection.usable).toBe(true);
      expect(result.projection.bearPct).toBeCloseTo(4.9, 10);
      expect(result.projection.bullPct).toBeCloseTo(22.9, 10);
      expect(result.projection.notes.some((n) => n.includes("Top-5 holdings are 100%"))).toBe(true);
    } finally {
      stockPriceReadThrows = false;
    }
  });
});
