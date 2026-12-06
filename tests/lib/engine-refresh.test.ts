import { afterAll, beforeEach, describe, expect, mock, test } from "bun:test";

interface CompanyRow {
  id: string;
  ticker: string;
  name: string;
  sector: string | null;
  price: number | null;
  marketCapCr: number | null;
  financials: Array<{ revenue: number | null; pat: number | null }>;
}
interface WatchRow { ticker: string; name: string; kind: string; addedAt: Date }
interface HoldingRow {
  id: string;
  portfolioId: string;
  purchaseDate: string | null;
  company: { ticker: string } | null;
  reviews: Array<{ date: string; status: string }>;
}
interface PointRow { ticker: string; dateKey: string; close: number }
interface AlertRow { ticker: string; severity: string; dateKey: string }

const companies: CompanyRow[] = [];
const watchRows: WatchRow[] = [];
const holdingRows: HoldingRow[] = [];
const pointRows: PointRow[] = [];
const alertRows: AlertRow[] = [];
const appSettingRows: Array<{ key: string; value: string }> = [];
const fundProjectionRows: Array<{ fundId: string; schemeName: string; json: string; computedAt: Date }> = [];

const throwingTickers = new Set<string>();

const fakeDb = {
  watchlistItem: {
    findMany: async (args?: { where?: { kind?: string }; select?: unknown; orderBy?: unknown }) =>
      watchRows
        .filter((w) => (args?.where?.kind ? w.kind === args.where.kind : true))
        .slice()
        .sort((a, b) => a.addedAt.getTime() - b.addedAt.getTime())
        .map((w) => ({ ...w })),
  },
  holding: {
    findMany: async () =>
      holdingRows.map((h) => ({
        ...h,
        company: h.company ? { ...h.company } : null,
        reviews: h.reviews.map((r) => ({ ...r })),
      })),
  },
  company: {
    findMany: async (args?: { where?: { marketCapCr?: { not: null } }; orderBy?: { marketCapCr?: string }; take?: number; select?: unknown }) =>
      companies
        .filter((c) => c.marketCapCr != null)
        .slice()
        .sort((a, b) => (b.marketCapCr ?? 0) - (a.marketCapCr ?? 0))
        .slice(0, args?.take ?? 200)
        .map((c) => ({ ticker: c.ticker })),
    findUnique: async (args: { where: { ticker: string }; select?: unknown }) => {
      if (throwingTickers.has(args.where.ticker)) throw new Error("simulated assembly failure");
      const c = companies.find((x) => x.ticker === args.where.ticker);
      return c ? { ...c, financials: c.financials.map((f) => ({ ...f })) } : null;
    },
  },
  stockPricePoint: {
    findMany: async (args?: { where?: { ticker?: string }; orderBy?: unknown; take?: number; select?: unknown }) =>
      pointRows
        .filter((p) => (args?.where?.ticker ? p.ticker === args.where.ticker : true))
        .slice()
        .sort((a, b) => a.dateKey.localeCompare(b.dateKey))
        .slice(0, args?.take ?? 600)
        .map((p) => ({ ...p })),
  },
  alertEvent: {
    findMany: async (args?: { where?: { ticker?: string; dateKey?: { gte?: string } }; select?: unknown }) =>
      alertRows
        .filter((a) => (args?.where?.ticker ? a.ticker === args.where.ticker : true))
        .filter((a) => (args?.where?.dateKey?.gte ? a.dateKey >= args.where.dateKey.gte : true))
        .map((a) => ({ ...a })),
  },
  researchResult: {
    findUnique: async (args: { where: { ticker: string } }) =>
      companies.some((c) => c.ticker === args.where.ticker) ? { ticker: args.where.ticker } : null,
  },
  appSetting: {
    findUnique: async (args: { where: { key: string } }) =>
      appSettingRows.find((r) => r.key === args.where.key) ?? null,
    upsert: async (args: { where: { key: string }; create: { key: string; value: string } }) => {
      const idx = appSettingRows.findIndex((r) => r.key === args.where.key);
      if (idx >= 0) appSettingRows[idx] = { key: args.where.key, value: args.create.value };
      else appSettingRows.push({ key: args.where.key, value: args.create.value });
      return args.create;
    },
  },
  fundProjection: {
    upsert: async (args: { where: { fundId: string }; create: { fundId: string; schemeName: string; json: string; computedAt: Date } }) => {
      const idx = fundProjectionRows.findIndex((r) => r.fundId === args.where.fundId);
      if (idx >= 0) fundProjectionRows[idx] = { ...args.create };
      else fundProjectionRows.push({ ...args.create });
      return args.create;
    },
  },
};

mock.module("@/lib/db", () => ({ db: fakeDb }));

mock.module(require.resolve("@/lib/db"), () => ({ db: fakeDb }));

let autoFetchOn = true;
const realAutoFetch = await import("../../src/lib/auto-fetch-control");
mock.module("@/lib/auto-fetch-control", () => ({
  ...realAutoFetch,
  autoFetchEnabled: async () => autoFetchOn,
}));

const realAnalytics = await import(
  require.resolve("../../src/lib/analytics-service") + "?iso=engine-refresh-test"
);
mock.module("@/lib/analytics-service", () => ({
  ...realAnalytics,
  getStockDetail: async (idOrTicker: string) => {
    const c = companies.find((x) => x.ticker === idOrTicker || x.id === idOrTicker);
    if (!c) return null;
    return {
      growth: { patCagr5y: 14, patCagr3y: null, revenueCagr5y: 11, revenueCagr3y: null, latestRevenue: 50_000 },
      computed: [{ rocePct: 21 }],
      intelligentInvestor: { total: 64 },
      businessQuality: { total: 61 },
      investorRules: { combinedScore: 57 },
      finalReport: { valuationVerdict: "Cheap", classification: "QUALITY COMPOUNDER" },
      coffeeCan: { status: "SAURABH MUKHERJEA PASS" },
    };
  },
  getSectorCtxBySector: async () => ({ pe: 18 }),
  getAllAnalytics: async () => [],
  loadCache: async () => ({}),
}));

mock.module("@/lib/prediction-inputs", () => ({
  buildStockInput: async (ticker: string) => {
    if (throwingTickers.has(ticker)) throw new Error("simulated assembly failure");
    const known = companies.some((c) => c.ticker === ticker);
    return {
      ticker,
      name: ticker,
      price: known ? 500 : null,
      earningsCagrPct: known ? 15 : null,
      revenueCagrPct: known ? 12 : null,
      rocePct: known ? 21 : null,
      pe: known ? 16 : null,
      sectorMedianPe: known ? 19 : null,
      iiScore: known ? 64 : null,
      qualityScore: known ? 61 : null,
      orderMomentumPct: null,
      orderWins12m: 0,
      scoreTrendPct: null,
      technicalMomentumPct: null,
      insiderNetPct: null,
      corporateActionTiltPct: null,
      investorConsensusScore: known ? 57 : null,
    };
  },
}));

const realExitSignalContext = await import(
  require.resolve("@/lib/exit-signal-context") + "?iso=engine-refresh-test"
);
mock.module(require.resolve("@/lib/exit-signal-context"), () => ({
  ...realExitSignalContext,
}));

const backfillCalls: string[] = [];
const realPriceBackfill = await import("../../src/lib/market-data/price-backfill");
mock.module("@/lib/market-data/price-backfill", () => ({
  ...realPriceBackfill,
  backfillTickerPriceHistory: async (ticker: string) => {
    backfillCalls.push(ticker);
    return { ticker, ok: true, pointsWritten: 0 };
  },
  backfillBenchmark: async () => {
    backfillCalls.push("NIFTYBEES");
    return { ticker: "NIFTYBEES", ok: true, pointsWritten: 0 };
  },
}));

const sweepCalls: string[] = [];
const realMarketFlow = await import("../../src/lib/market-data/market-flow");
const realMarketIndicators = await import("../../src/lib/market-data/market-indicators");
const realSurveillance = await import("../../src/lib/market-data/surveillance");
const realAnalystEstimates = await import("../../src/lib/market-data/analyst-estimates");

const realRbiOfficial = await import("../../src/lib/market-data/rbi-official");
mock.module("@/lib/market-data/market-flow", () => ({
  ...realMarketFlow,
  sweepMarketFlows: async () => {
    sweepCalls.push("flows");
    return { ok: true, rowsSeen: 30, rowsWritten: 30, skipped: 0, note: "" };
  },
}));
mock.module("@/lib/market-data/market-indicators", () => ({
  ...realMarketIndicators,
  sweepGsecYield: async () => {
    sweepCalls.push("gsec");
    return { ok: true, dateKey: "2026-09-20", yieldPct: 7.06, written: 1, note: "" };
  },

  sweepMacroSeries: async () => [
    { name: "REPO_RATE", ok: true, value: 5.25 },
    { name: "US_10Y", ok: true, value: 5.08 },
  ],
  sweepIndiaVix: async () => ({
    ok: true, dateKey: "2026-10-22", value: 13.2, pointsStored: 10, pointsWritten: 0,
    firstDate: "2026-10-01", lastDate: "2026-10-22", latestValue: 13.2, note: "",
  }),
}));

const realBenchmarkIndex = await import(require.resolve("@/lib/market-data/benchmark-index") + "?iso=engine-refresh-test-bench");

const realBenchmarkBroader = await import(require.resolve("@/lib/market-data/benchmark-broader") + "?iso=engine-refresh-test-broader");
mock.module("@/lib/market-data/benchmark-index", () => ({
  ...realBenchmarkIndex,
  fetchBenchmarkIndex: async () => ({ ok: true, pointsWritten: 0, pointsStored: 10, firstDate: "2026-10-01", lastDate: "2026-10-22" }),
}));
mock.module("@/lib/market-data/benchmark-broader", () => ({
  ...realBenchmarkBroader,
  fetchBroaderBenchmarks: async () => [
    { ok: true, symbol: "NIFTY_NEXT_50_TRI", rowsWritten: 0, rowsStored: 10, firstDate: "2026-10-01", lastDate: "2026-10-22" },
    { ok: true, symbol: "NIFTY_MIDCAP_150_TRI", rowsWritten: 0, rowsStored: 10, firstDate: "2026-10-01", lastDate: "2026-10-22" },
    { ok: true, symbol: "NIFTY_SMALLCAP_250", rowsWritten: 0, rowsStored: 10, firstDate: "2026-10-01", lastDate: "2026-10-22" },
  ],
}));

const realIndexValuation = await import(require.resolve("@/lib/market-data/index-valuation") + "?iso=engine-refresh-test-ival");
mock.module("@/lib/market-data/index-valuation", () => ({
  ...realIndexValuation,
  sweepIndexValuation: async () => ({
    ok: true, status: "stored", pe: 22.4, pb: 3.9, dy: 1.12, asOf: "2026-10-22",
    sourceUrl: null, stored: ["NIFTY50_PE", "NIFTY50_PB", "NIFTY50_DY"],
  }),
}));

mock.module("@/lib/market-data/fpi-sector-flows", () => ({
  sweepFpiSectorFlows: async () => ({
    ok: true, filesSeen: 8, rowsWritten: 24, skipped: 0,
    crosscheck: { windowDaysCompared: 0, mcSumCr: null, fpiSumCr: null, note: "not run" },
    note: "mocked for the pass tests",
  }),
}));
mock.module("@/lib/market-data/rbi-official", () => ({
  ...realRbiOfficial,
  sweepRbiOfficialRates: async () => ({
    ok: true, repoStored: true, gsecStored: true, repoOfficialPct: 5.5, gsec10yOfficialPct: 6.94,
    crosschecks: { repo: { verdict: "agree", gapPp: 0, storedPct: 5.5 }, gsec: { verdict: "agree", gapPp: 0.1, storedPct: 6.9 } },
    note: "mocked for the pass tests",
  }),
}));
mock.module("@/lib/market-data/board-meetings", () => ({
  sweepBoardMeetings: async () => ({
    ok: true, rowsSeen: 10, rowsWritten: 8, unresolved: 2, note: "mocked for the pass tests",
  }),
}));

mock.module("@/lib/market-data/index-valuation-history", () => ({
  sweepIndexValuationHistory: async () => ({
    ok: true, chunksTried: 1, rowsWritten: 250, rowsSkippedOutOfBand: 0,
    firstDateKey: "2026-01-01", lastDateKey: "2026-12-31", note: "mocked for the pass tests",
  }),
  computeMarketMedianPe: async () => ({
    ok: true, companiesPriced: 1200, medianPe: 28.5, stored: true, note: "mocked for the pass tests",
  }),

  sweepAllIndicesValuationHistory: async () => ({
    ok: true, chunksTried: 1, rowsWritten: 12, rowsSkippedOutOfBand: 0,
    firstDateKey: "2026-01-02", lastDateKey: "2026-01-30", note: "mocked for the pass tests",
  }),
}));

const realDepositoryStats = await import("../../src/lib/market-data/depository-stats");
const realGstEwayStats = await import("../../src/lib/market-data/gst-eway-stats");
const realBseXbrlResults = await import("../../src/lib/market-data/bse-xbrl-results");
mock.module("@/lib/market-data/depository-stats", () => ({
  ...realDepositoryStats,
  syncDepositoryStats: async () => [
    { depository: "NSDL", ok: true, note: "mocked for the pass tests", rowsWritten: 2 },
    { depository: "CDSL", ok: true, note: "mocked for the pass tests", rowsWritten: 2 },
  ],
}));
mock.module("@/lib/market-data/gst-eway-stats", () => ({
  ...realGstEwayStats,
  syncGstEwayStats: async () => ({ ok: true, note: "mocked for the pass tests", rowsWritten: 2 }),
}));
mock.module("@/lib/market-data/bse-xbrl-results", () => ({
  ...realBseXbrlResults,
  sweepBseResultsFilings: async () => ({ ok: true, pagesFetched: 1, rowsSeen: 20, persisted: 3, unresolvedScrips: 1, note: "mocked for the pass tests" }),
}));
mock.module("@/lib/market-data/surveillance", () => ({
  ...realSurveillance,
  sweepSurveillance: async () => {
    sweepCalls.push("surveillance");
    return { ok: true, written: 296, deleted: 296, frameworks: ["ASM", "GSM"], note: "" };
  },
}));
mock.module("@/lib/market-data/analyst-estimates", () => ({
  ...realAnalystEstimates,
  sweepAnalystEstimates: async (tickers: string[]) => {
    sweepCalls.push(`estimates:${tickers.length}`);
    return { processed: tickers.length, written: 0, results: [], note: "" };
  },
}));

const realMfTracker = await import(
  require.resolve("@/lib/market-data/mutual-fund-tracker") + "?iso=engine-refresh-test"
);
mock.module("@/lib/market-data/mutual-fund-tracker", () => ({
  ...realMfTracker,

  getFundDetail: async (idOrName: string) => {
    const row = watchRows.find((w) => w.kind === "FUND" && w.ticker === idOrName);
    if (!row) return null;
    return {
      fund: { id: row.ticker, schemeName: row.name, amfiCode: "123456", category: "Large Cap", expenseRatioPct: 0.5, tier: "deep" },
      holdings: [
        { stockName: "Holding Co", ticker: "HOLDCO", weightPct: 40, asOfKey: "2026-08-31" },
        { stockName: "Unlisted Co", ticker: null, weightPct: 20, asOfKey: "2026-08-31" },
      ],
      navHistory: [],
      navStats: { cagrPct: 13.5 },
      categoryMedian: null,
      sourceFlags: [],
    };
  },
}));

const ER_PATH = "../../src/lib/market-data/engine-refresh-service";
const ER_FRESH = ER_PATH + "?iso=engine-refresh-test";

for (const poisoned of [
  require.resolve("@/lib/auto-fetch-control"),
  require.resolve("@/lib/analytics-service"),
  require.resolve("@/lib/prediction-inputs"),
  require.resolve("@/lib/market-data/price-backfill"),
  require.resolve("@/lib/market-data/mutual-fund-tracker"),
  require.resolve("@/lib/market-data/engine-refresh-service"),

  require.resolve("@/lib/fund-projection-compute"),
]) {
  if (require.cache[poisoned]) delete require.cache[poisoned];
}

const FPC_PATH = require.resolve("@/lib/fund-projection-compute");
const FRESH_FPC = await import(FPC_PATH + "?iso=engine-refresh-test-fpc");
mock.module(FPC_PATH, () => FRESH_FPC);
mock.module("@/lib/fund-projection-compute", () => FRESH_FPC);
if (require.cache[FPC_PATH]) delete require.cache[FPC_PATH];
const {
  runEngineRefreshPass,
  collectEngineRefreshScope,
  engineRefreshAutoTick,
  ensureEngineRefreshScheduler,
  getEngineRefreshStatus,
  __resetEngineRefreshStateForTests,
  __setEngineRefreshClockForTests,
} = (await import(ER_FRESH)) as typeof import("../../src/lib/market-data/engine-refresh-service");

function seedCloses(ticker: string, start = 100, step = 0.5, days = 60): void {
  for (let i = 0; i < days; i++) {
    const d = new Date(Date.now() - (days - i) * 86_400_000).toISOString().slice(0, 10);
    pointRows.push({ ticker, dateKey: d, close: +(start + i * step).toFixed(2) });
  }
}

beforeEach(() => {
  companies.length = 0;
  watchRows.length = 0;
  holdingRows.length = 0;
  pointRows.length = 0;
  alertRows.length = 0;
  appSettingRows.length = 0;
  fundProjectionRows.length = 0;
  throwingTickers.clear();
  backfillCalls.length = 0;
  autoFetchOn = true;
  __resetEngineRefreshStateForTests();
  __setEngineRefreshClockForTests(null);
});

afterAll(() => {
  mock.restore();
});

import { ENGINES, getEngine, ENGINE_REGISTRY_VERSION } from "../../src/lib/engine/registry";
import { autoEngineCensus } from "../../src/lib/engine/app-improvement";

const AUTO_CLAIM_MARKERS = [
  "recomputed automatically",
  "runs automatically",
  "run automatically",
  "daily master pass",
  "18:45 IST",
  "engine-refresh pass",
  "21:00 IST",
  "sweeps run automatically",
];

describe("autoEngineCensus — the honest auto/user-input/manual split (task 6-ENGINE-AUTO)", () => {
  test("partitions the registry exactly: auto + user-input + manual = total", () => {
    const c = autoEngineCensus();
    expect(c.total).toBe(ENGINES.length);
    expect(c.auto + c.userInput + c.manual).toBe(c.total);
    expect(c.auto + c.onDemand).toBe(c.total);
  });

  test("the note reads like the owner asked: X/total auto · Y user input (by design) · Z destructive/manual", () => {
    const c = autoEngineCensus();
    expect(c.note).toMatch(
      /^\d+\/\d+ registry engines run automatically · \d+ run on user input \(by design\) · \d+ destructive\/manual/,
    );

    expect(c.note.startsWith(`${c.auto}/${c.total}`)).toBe(true);
  });

  test("census counts the CURRENT registry truth: 101 auto · 124 user-input · 10 manual (incl. the two type-contract data modules (masters-canon + lt-books-canon); the 2026-12-05 two-book Minervini pass added swing-minervini-rules [auto] and swing-ai-engine [on-demand manual]; the same-day three-book Greenblatt pass added shortterm-greenblatt-rules [auto] and shortterm-ai-engine [on-demand manual]; the same-day two-book Halan pass added mutual-fund-halan-rules [auto] and mutual-fund-ai-engine [on-demand manual]; the 2026-12-06 two-book Lynch/Mukherjea pass added lt-books-canon [data module, type-contract] and longterm-ai-engine [on-demand manual])", () => {
    const c = autoEngineCensus();
    expect(c.total).toBe(235);
    expect(c.auto).toBe(101);
    expect(c.userInput).toBe(124);
    expect(c.manual).toBe(10);
    expect(c.typeContract).toBe(2);
  });

  test("a custom engine list is counted honestly (the counting logic, not the data)", () => {
    const c = autoEngineCensus([
      { ...getEngine("math")!, auto: true },
      { ...getEngine("planner")!, auto: false },
      { ...getEngine("data-rebuild")!, auto: false },
    ]);
    expect(c).toMatchObject({ auto: 1, userInput: 1, manual: 1, typeContract: 0, total: 3 });
    expect(c.note).toBe("1/3 registry engines run automatically · 1 run on user input (by design) · 1 destructive/manual");
  });
});

describe("registry flag consistency — the note may never contradict the flag", () => {
  test("EVERY auto:true engine has a non-empty truthful autoNote (no silent schedules)", () => {
    for (const e of ENGINES) {
      if (e.auto) {
        expect(e.autoNote, `${e.id} is auto but has no autoNote`).toBeTruthy();
        expect((e.autoNote as string).trim().length).toBeGreaterThan(15);
      }
    }
  });

  test("every engine whose autoNote CLAIMS automatic recomputation has auto:true", () => {
    const offenders: string[] = [];
    for (const e of ENGINES) {
      if (e.auto) continue;
      const note = (e.autoNote ?? "").toLowerCase();
      for (const marker of AUTO_CLAIM_MARKERS) {
        if (note.includes(marker.toLowerCase())) {
          offenders.push(`${e.id}: autoNote claims "${marker}" but auto=false`);
          break;
        }
      }
    }
    expect(offenders).toEqual([]);
  });

  test("the pure user-input engines stay auto:false and SAY so plainly (by design)", () => {
    const expected: string[] = [
      "planner",
      "backtest",
      "comparison",
      "custom-filter",
      "thesis-review",
      "scenarios",
      "orders",
      "order-impact",
    ];
    for (const id of expected) {
      const e = getEngine(id)!;
      expect(e.auto, `${id} must stay auto:false (user input by design)`).toBe(false);
      expect(e.autoNote, `${id} must explain the user-input design`).toContain("runs on user input");
      expect(e.autoNote!).toContain("cannot run unattended by design");
    }
  });

  test("data-rebuild stays the destructive owner-confirmed exception (never automatic)", () => {
    const e = getEngine("data-rebuild")!;
    expect(e.auto).toBe(false);
    expect(e.autoNote).toContain("explicit confirm");
    expect(e.autoNote).toContain("never automatically");
  });

  test("the 5 former on-demand analysis engines are now auto via the engine-refresh pass (21:00 IST)", () => {
    for (const id of ["forward-prediction", "risk-analytics", "technical-analysis", "fund-projection", "exit-signals"]) {
      const e = getEngine(id)!;
      expect(e.auto, `${id} must be auto (the engine-refresh pass)`).toBe(true);
      expect(e.autoNote).toContain("engine-refresh pass");
      expect(e.autoNote).toContain("21:00 IST");
    }
  });

  test("the analytics-rebuild family is honestly auto (computed inside every analytics rebuild)", () => {
    for (const id of [
      "metrics",
      "industry",
      "saurabh-mukherjea", // the merged twin-filter kernel runs inside the same rebuild (the separate coffee-can entry was merged in, owner 2026-12-03)
      "ii-score",
      "quality-score",
      "compounder-score",
      "growth-potential",
      "valuation",
      "relative-valuation",
      "dcf",
      "rule-engine",
      "red-flags",
      "compounder-lab",
      "final-report",
      "final-card",
      "orchestrator",
    ]) {
      const e = getEngine(id)!;
      expect(e.auto, `${id} must be auto (runs inside every analytics rebuild)`).toBe(true);
      expect(e.autoNote, `${id} must say WHEN it recomputes`).toContain("18:45 IST");
    }
  });

  test("registry version is the current refinement pass (the shared boot-grace gate)", () => {
    expect(ENGINE_REGISTRY_VERSION).toBe("1.0.139");

  });
});

describe("collectEngineRefreshScope — watchlist + holdings + top-200, funds separate", () => {
  test("scope collection de-duplicates and separates funds", async () => {
    companies.push(
      { id: "c1", ticker: "TOPCO", name: "Top Co", sector: "IT", price: 900, marketCapCr: 500_000, financials: [{ revenue: 100, pat: 10 }] },
      { id: "c2", ticker: "HOLDCO", name: "Holding Co", sector: "FMCG", price: 250, marketCapCr: 40_000, financials: [{ revenue: 60, pat: 8 }] },
    );
    watchRows.push(
      { ticker: "HOLDCO", name: "Holding Co", kind: "STOCK", addedAt: new Date(Date.now() - 9_000) },
      { ticker: "WATCHCO", name: "Watch Co", kind: "STOCK", addedAt: new Date(Date.now() - 5_000) },
      { ticker: "fund-1", name: "Some Large Cap Fund", kind: "FUND", addedAt: new Date(Date.now() - 3_000) },
    );
    holdingRows.push({
      id: "h1",
      portfolioId: "p1",
      purchaseDate: new Date(Date.now() - 300 * 86_400_000).toISOString().slice(0, 10),
      company: { ticker: "HOLDCO" },
      reviews: [{ date: "2026-08-01", status: "THESIS BROKEN" }],
    });

    const scope = await collectEngineRefreshScope();
    expect(scope.watchTickers).toEqual(["HOLDCO", "WATCHCO"]);
    expect(scope.holdingTickers).toEqual(["HOLDCO"]);
    expect(scope.topMcapTickers).toEqual(["TOPCO", "HOLDCO"]);
    expect(scope.fundIds).toEqual(["fund-1"]);
  });
});

describe("runEngineRefreshPass — predictions, risk/technicals, exit signals, fund projections", () => {
  function seedStandardFixture(): void {
    companies.push(
      { id: "c1", ticker: "TOPCO", name: "Top Co", sector: "IT", price: 900, marketCapCr: 500_000, financials: [{ revenue: 100, pat: 10 }] },
      { id: "c2", ticker: "HOLDCO", name: "Holding Co", sector: "FMCG", price: 250, marketCapCr: 40_000, financials: [{ revenue: 60, pat: 8 }] },
    );
    watchRows.push(
      { ticker: "HOLDCO", name: "Holding Co", kind: "STOCK", addedAt: new Date(Date.now() - 9_000) },
      { ticker: "NODATA", name: "No Data Co", kind: "STOCK", addedAt: new Date(Date.now() - 5_000) },
      { ticker: "fund-1", name: "Some Large Cap Fund", kind: "FUND", addedAt: new Date(Date.now() - 3_000) },
    );
    holdingRows.push({
      id: "h1",
      portfolioId: "p1",
      purchaseDate: new Date(Date.now() - 300 * 86_400_000).toISOString().slice(0, 10),
      company: { ticker: "HOLDCO" },
      reviews: [{ date: "2026-08-01", status: "THESIS BROKEN" }],
    });
    seedCloses("HOLDCO");

  }

  test.skipIf(process.env.SANDBOX_NO_NET === "1")("computes predictions for every scoped stock — usable + insufficient counted honestly", async () => {
    seedStandardFixture();
    const pass = await runEngineRefreshPass({ reason: "manual" });

    expect(pass.scope.tickers).toBe(3);
    expect(pass.predictions.computed).toBe(3);
    expect(pass.predictions.usable).toBe(2);
    expect(pass.predictions.insufficient).toBe(1);
    expect(pass.predictions.errors).toBe(0);
  }, 60_000);

  test.skipIf(process.env.SANDBOX_NO_NET === "1")("risk + technicals compute over stored closes; the lazy backfill fires ONLY for thin histories", async () => {
    seedStandardFixture();
    const pass = await runEngineRefreshPass({ reason: "manual" });

    expect(backfillCalls).toContain("TOPCO");
    expect(backfillCalls).toContain("NODATA");
    expect(backfillCalls).not.toContain("HOLDCO");
    expect(pass.riskAndTechnicals.computed).toBe(1);
    expect(pass.riskAndTechnicals.insufficient).toBe(2);
    expect(pass.riskAndTechnicals.errors).toBe(0);
  }, 60_000);

  test.skipIf(process.env.SANDBOX_NO_NET === "1")("exit signals: THESIS BROKEN holding → EXIT REVIEW; watchlist stock counted; by-signal recorded", async () => {
    seedStandardFixture();
    const pass = await runEngineRefreshPass({ reason: "manual" });
    expect(pass.exitSignals.items).toBe(3);
    expect(pass.exitSignals.holdings).toBe(1);
    expect(pass.exitSignals.watchlist).toBe(2);
    expect(pass.exitSignals.bySignal["EXIT REVIEW"]).toBeGreaterThanOrEqual(1);
    expect(pass.exitSignals.degraded).toBe(0);
  }, 60_000);

  test.skipIf(process.env.SANDBOX_NO_NET === "1")("an assembly that THROWS → honest degraded item + error counts (never a guessed signal)", async () => {
    seedStandardFixture();
    throwingTickers.add("NODATA");
    const pass = await runEngineRefreshPass({ reason: "manual" });
    expect(pass.predictions.errors).toBe(1);
    expect(pass.exitSignals.degraded).toBe(1);

    expect(pass.predictions.usable).toBe(2);
    expect(pass.riskAndTechnicals.computed).toBe(1);
  }, 60_000);

  test.skipIf(process.env.SANDBOX_NO_NET === "1")("watched fund long projections are PERSISTED to FundProjection (the model-backed part)", async () => {
    seedStandardFixture();
    const pass = await runEngineRefreshPass({ reason: "manual" });
    expect(pass.fundProjections.funds).toBe(1);
    expect(pass.fundProjections.persisted).toBe(1);
    expect(fundProjectionRows).toHaveLength(1);
    const row = fundProjectionRows[0];
    expect(row.fundId).toBe("fund-1");
    expect(row.schemeName).toBe("Some Large Cap Fund");
    const stored = JSON.parse(row.json) as { usable: boolean; coverage: { totalHoldings: number } };
    expect(stored.coverage.totalHoldings).toBe(2);
  }, 60_000);

  test.skipIf(process.env.SANDBOX_NO_NET === "1")("the pass snapshot is persisted to AppSetting (engine-refresh.status)", async () => {
    seedStandardFixture();
    await runEngineRefreshPass({ reason: "manual" });
    const row = appSettingRows.find((r) => r.key === "engine-refresh.status");
    expect(row).toBeDefined();
    const parsed = JSON.parse(row!.value) as { lastPass: { scope: { tickers: number }; dateKey: string } };
    expect(parsed.lastPass.scope.tickers).toBe(3);
    expect(parsed.lastPass.dateKey).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  }, 60_000);

  test.skipIf(process.env.SANDBOX_NO_NET === "1")("single-flight: a pass already running is reported, not double-run", async () => {
    seedStandardFixture();

    const first = runEngineRefreshPass({ reason: "manual" });
    const second = await runEngineRefreshPass({ reason: "manual" });
    const firstPass = await first;
    expect(second.ranAt).toBeTruthy();
    expect(firstPass.scope.tickers).toBe(3);
  }, 60_000);
});

describe("engineRefreshAutoTick — the gated, idempotent daily heartbeat", () => {
  test("auto-fetch OFF → the tick is skipped (gate at the top)", async () => {
    ensureEngineRefreshScheduler();
    autoFetchOn = false;
    const res = await engineRefreshAutoTick();
    expect(res.ran).toBe(false);
    expect(res.skipped).toBe("auto-fetch-off");
  });

  test("not armed → skipped honestly", async () => {
    const res = await engineRefreshAutoTick();
    expect(res.ran).toBe(false);
    expect(res.skipped).toBe("not-armed");
  });

  test.skipIf(process.env.SANDBOX_NO_NET === "1")("runs when the 21:00 IST slot is due, then NEVER re-runs the same IST day (idempotent)", async () => {
    companies.push({
      id: "c1", ticker: "HOLDCO", name: "Holding Co", sector: "FMCG", price: 250, marketCapCr: 40_000,
      financials: [{ revenue: 60, pat: 8 }],
    });
    watchRows.push({ ticker: "HOLDCO", name: "Holding Co", kind: "STOCK", addedAt: new Date() });
    seedCloses("HOLDCO");

    const now = new Date();
    __setEngineRefreshClockForTests(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), 16, 0, 0));

    ensureEngineRefreshScheduler();
    const first = await engineRefreshAutoTick();
    expect(first.ran).toBe(true);

    const fundBefore = fundProjectionRows.length;
    const second = await engineRefreshAutoTick();
    expect(second.ran).toBe(false);
    expect(second.skipped).toBe("already-ran-today");
    expect(fundProjectionRows.length).toBe(fundBefore);
  }, 60_000);

  test("before the 21:00 IST slot → not due yet (no eager run)", async () => {
    companies.push({
      id: "c1", ticker: "HOLDCO", name: "Holding Co", sector: "FMCG", price: 250, marketCapCr: 40_000,
      financials: [{ revenue: 60, pat: 8 }],
    });
    watchRows.push({ ticker: "HOLDCO", name: "Holding Co", kind: "STOCK", addedAt: new Date() });
    const now = new Date();

    __setEngineRefreshClockForTests(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), 10, 0, 0));
    ensureEngineRefreshScheduler();
    const res = await engineRefreshAutoTick();
    expect(res.ran).toBe(false);
    expect(res.skipped).toBe("not-due-yet");
  });
});

describe("getEngineRefreshStatus — the honest scheduler picture", () => {

  test.skipIf(process.env.SANDBOX_NO_NET === "1")("armed state, the 21:00 IST slot, and the last pass from the persisted snapshot", async () => {
    companies.push({
      id: "c1", ticker: "HOLDCO", name: "Holding Co", sector: "FMCG", price: 250, marketCapCr: 40_000,
      financials: [{ revenue: 60, pat: 8 }],
    });
    watchRows.push({ ticker: "HOLDCO", name: "Holding Co", kind: "STOCK", addedAt: new Date() });
    await runEngineRefreshPass({ reason: "manual" });
    __resetEngineRefreshStateForTests();
    const status = await getEngineRefreshStatus();
    expect(status.scheduled.slotLocalTime).toContain("21:00 IST");
    expect(status.lastPass).not.toBeNull();
    expect(status.lastPass!.scope.tickers).toBe(1);
    expect(status.scopeNotes.join(" ")).toContain("PERSISTED");
  }, 60_000);
});
