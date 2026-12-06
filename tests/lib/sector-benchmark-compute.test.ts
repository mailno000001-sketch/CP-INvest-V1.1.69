import { beforeEach, describe, expect, mock, test } from "bun:test";
import type { CompanyBundle } from "../../src/lib/engine";

import type { CompanyProfile, YearlyFinancials } from "../../src/lib/engine/types";

const CAGR_X2_5Y = (Math.pow(2000 / 1000, 1 / 5) - 1) * 100;
const CAGR_125_5Y = (Math.pow(2500 / 2000, 1 / 5) - 1) * 100;

function fin(year: number, f: Partial<YearlyFinancials>): YearlyFinancials {
  return { fiscalYear: `FY${year}`, year, ...f };
}

function profile(
  id: string,
  ticker: string,
  name: string,
  sector: string,
  marketCapCr: number | null,
  companyType: "industrial" | "financial" = "industrial",
): CompanyProfile {
  return {
    id,
    ticker,
    name,
    exchanges: "NSE,BSE",
    sector,
    industry: sector,
    companyType,
    description: "",
    businessOverview: "",
    moatNotes: "",
    managementNotes: "",
    riskNotes: "",
    moatScore: 0,
    marketCapCr,
    dataProvenance: { source: "", asOf: "", methodology: "", confidence: "illustrative" },
  };
}

function selfFinancials(): YearlyFinancials[] {
  return [
    fin(2019, { revenue: 1000 }),
    fin(2020, { revenue: 1150 }),
    fin(2021, { revenue: 1300 }),
    fin(2022, { revenue: 1450 }),
    fin(2023, { revenue: 1600, equity: 700, totalDebt: 300 }),
    fin(2024, { revenue: 2000, ebit: 400, pat: 240, equity: 800, totalDebt: 200, cash: 50 }),
  ];
}

function peerFinancials(
  latest: { revenue: number; ebit: number | null; pat: number; equity: number; totalDebt: number },
  revenue2019: number,
): YearlyFinancials[] {
  return [
    fin(2019, { revenue: revenue2019 }),
    fin(2020, { revenue: revenue2019 * 1.1 }),
    fin(2021, { revenue: revenue2019 * 1.2 }),
    fin(2022, { revenue: revenue2019 * 1.3 }),

    fin(2023, { revenue: revenue2019 * 1.4, equity: latest.equity, totalDebt: latest.totalDebt }),
    fin(2024, { ...latest, cash: 0 }),
  ];
}

const P1_FINS = peerFinancials({ revenue: 1000, ebit: 150, pat: 75, equity: 500, totalDebt: 500 }, 500);

const P2_FINS = peerFinancials({ revenue: 800, ebit: 200, pat: 120, equity: 600, totalDebt: 400 }, 400);

const P3_FINS = peerFinancials({ revenue: 2500, ebit: 250, pat: 100, equity: 1000, totalDebt: 0 }, 2000);

const P4_FINS = peerFinancials({ revenue: 1600, ebit: 320, pat: 160, equity: 800, totalDebt: 800 }, 800);

const P5_FINS = peerFinancials({ revenue: 1200, ebit: null, pat: 60, equity: 400, totalDebt: 200 }, 600);

const SELF_ID = "c-self";
const SELF_COMPANY = {
  id: SELF_ID,
  ticker: "SELF",
  name: "Self Capital Goods Co",
  sector: "IT",
  companyType: "industrial",
  marketCapCr: 4800,
};

let bundles: CompanyBundle[] = [];

let fyRows: Record<string, Array<Record<string, unknown>>> = {};
const fyLookups: string[] = [];

const fakeDb = {
  company: {
    findUnique: async (args: { where: { ticker: string } }) => {
      if (args.where.ticker === SELF_COMPANY.ticker) return { ...SELF_COMPANY };
      return null;
    },
  },
  financialYear: {
    findMany: async (args: { where: { companyId: string }; orderBy: { year: string } }) => {
      fyLookups.push(args.where.companyId);
      return (fyRows[args.where.companyId] ?? []).map((r) => ({ ...r }));
    },
  },
};

mock.module("@/lib/db", () => ({ db: fakeDb }));
mock.module(require.resolve("@/lib/db"), () => ({ db: fakeDb }));

const realAnalytics = await import(require.resolve("../../src/lib/analytics-service") + "?iso=sector-benchmark-compute-test");
mock.module("@/lib/analytics-service", () => ({
  ...realAnalytics,
  getAllBundles: async () => bundles.map((b) => ({ ...b, financials: b.financials.map((f) => ({ ...f })) })),
}));

const SUT_PATH = require.resolve("../../src/lib/market-data/sector-benchmark-compute");
const SUT_FRESH = SUT_PATH + "?iso=sector-benchmark-compute-test";
if (require.cache[SUT_PATH]) delete require.cache[SUT_PATH];
const {
  MIN_PEERS_FOR_BENCHMARK,
  computePeerMetrics,
  computeSectorBenchmarkForTicker,
  benchmarkWholeUniverse,
  compactMetricsJson,
} = (await import(SUT_FRESH)) as typeof import("../../src/lib/market-data/sector-benchmark-compute");

function metricRow(result: { metrics: Array<{ key: string }> }, key: string) {
  const row = result.metrics.find((m) => m.key === key);
  if (!row) throw new Error(`metric ${key} missing`);
  return row as {
    key: string;
    label: string;
    unit: string;
    companyValue: number | null;
    sectorMedian: number | null;
    percentile: number | null;
    verdict: string;
    peersWithData: number;
    peerMin: number | null;
    peerMax: number | null;
    lowerIsBetter: boolean;
  };
}

beforeEach(() => {
  bundles = [];
  fyRows = {};
  fyLookups.length = 0;
});

describe("computePeerMetrics — one company's benchmark metrics (hand-computed)", () => {
  test("average-capital returns, margins, CAGR, leverage and P/E from a 6-year record", () => {
    const m = computePeerMetrics(4800, "SELF", "Self Capital Goods Co", selfFinancials());

    expect(m.rocePct).toBeCloseTo(40, 10);

    expect(m.roePct).toBeCloseTo(32, 10);
    expect(m.ebitMarginPct).toBeCloseTo(20, 10);
    expect(m.netMarginPct).toBeCloseTo(12, 10);
    expect(m.revenueCagrPct).toBeCloseTo(CAGR_X2_5Y, 10);
    expect(m.debtToEquity).toBeCloseTo(0.25, 10);
    expect(m.pe).toBeCloseTo(20, 10);
    expect(m.ticker).toBe("SELF");
    expect(m.name).toBe("Self Capital Goods Co");
  });

  test("single-year record → CLOSING balances (no previous year to average)", () => {
    const m = computePeerMetrics(1000, "ONE", "One Year Co", [
      fin(2024, { revenue: 500, ebit: 100, pat: 50, equity: 400, totalDebt: 100 }),
    ]);

    expect(m.rocePct).toBeCloseTo(20, 10);
    expect(m.roePct).toBeCloseTo(12.5, 10);
    expect(m.revenueCagrPct).toBeNull();
  });

  test("empty financials → ALL metrics null (honest, never zero-filled)", () => {
    const m = computePeerMetrics(null, "EMPTY", "Empty Co", []);
    expect(m).toMatchObject({
      ticker: "EMPTY",
      rocePct: null,
      roePct: null,
      ebitMarginPct: null,
      netMarginPct: null,
      revenueCagrPct: null,
      debtToEquity: null,
      pe: null,
    });
  });

  test("equity ≤ 0 → debt/equity REFUSED (a negative book must never read as zero debt)", () => {
    const m = computePeerMetrics(100, "NEG", "Negative Equity Co", [
      fin(2023, { revenue: 100, equity: -50, totalDebt: 10 }),
      fin(2024, { revenue: 120, ebit: 10, pat: 5, equity: -60, totalDebt: 20 }),
    ]);
    expect(m.debtToEquity).toBeNull();
  });
});

describe("computeSectorBenchmarkForTicker — the dossier card", () => {
  test("unknown ticker → status not-found", async () => {
    expect(await computeSectorBenchmarkForTicker("NOPE")).toEqual({ status: "not-found" });
  });

  test("fewer than 4 same-sector peers → insufficient-peers with the honest count", async () => {
    bundles = [
      { profile: profile("p1", "P1", "Peer One", "Information Technology", 1500), financials: P1_FINS },
      { profile: profile("p2", "P2", "Peer Two", "Information Technology", 1200), financials: P2_FINS },
      { profile: profile("p3", "P3", "Peer Three", "Information Technology", 3000), financials: P3_FINS },

      { profile: profile("h1", "H1", "Health One", "Healthcare", 900), financials: P1_FINS },
    ];
    const res = await computeSectorBenchmarkForTicker("SELF");
    expect(res).toEqual({ status: "insufficient-peers", peerCount: 3, sector: "IT" });
  });

  test("the FULL known answer — 4 IT peers, every metric hand-computed", async () => {
    bundles = [

      { profile: profile(SELF_ID, "SELF", "Self Capital Goods Co", "IT", 4800), financials: selfFinancials() },

      { profile: profile("p1", "P1", "Peer One", "Information Technology", 1500), financials: P1_FINS },
      { profile: profile("p2", "P2", "Peer Two", "Information Technology", 1200), financials: P2_FINS },
      { profile: profile("p3", "P3", "Peer Three", "Information Technology", 3000), financials: P3_FINS },
      { profile: profile("p4", "P4", "Peer Four", "Information Technology", 3200), financials: P4_FINS },
    ];
    const res = await computeSectorBenchmarkForTicker("SELF");
    if (res.status !== "ok") throw new Error(`expected ok, got ${res.status}`);
    const { benchmark } = res;

    expect(benchmark.ticker).toBe("SELF");
    expect(benchmark.name).toBe("Self Capital Goods Co");
    expect(benchmark.sector).toBe("IT");
    expect(benchmark.sectorKey).toBe("Information Technology");
    expect(benchmark.peerCount).toBe(4);
    expect(benchmark.returnLens).toBe("ROCE");
    expect(benchmark.result.status).toBe("OK");
    expect(benchmark.result.peerCount).toBe(4);
    expect(benchmark.result.metricsAvailable).toBe(6);

    const roce = metricRow(benchmark.result, "returnOnCapital");
    expect(roce.label).toBe("ROCE");
    expect(roce.companyValue).toBeCloseTo(40, 10);
    expect(roce.sectorMedian).toBeCloseTo(20, 10);
    expect(roce.percentile).toBe(100);
    expect(roce.verdict).toBe("ABOVE");
    expect(roce.peersWithData).toBe(4);
    expect(roce.peerMin).toBeCloseTo(15, 10);
    expect(roce.peerMax).toBeCloseTo(25, 10);

    const ebitM = metricRow(benchmark.result, "operatingMargin");
    expect(ebitM.companyValue).toBeCloseTo(20, 10);
    expect(ebitM.sectorMedian).toBeCloseTo(17.5, 10);
    expect(ebitM.percentile).toBe(63);
    expect(ebitM.verdict).toBe("ABOVE");

    const netM = metricRow(benchmark.result, "netMargin");
    expect(netM.companyValue).toBeCloseTo(12, 10);
    expect(netM.sectorMedian).toBeCloseTo(8.75, 10);
    expect(netM.percentile).toBe(75);
    expect(netM.verdict).toBe("ABOVE");

    const cagr = metricRow(benchmark.result, "revenueGrowth");
    expect(cagr.companyValue).toBeCloseTo(CAGR_X2_5Y, 10);
    expect(cagr.sectorMedian).toBeCloseTo(CAGR_X2_5Y, 10);
    expect(cagr.percentile).toBe(63);
    expect(cagr.verdict).toBe("AT MEDIAN");
    expect(cagr.peerMin).toBeCloseTo(CAGR_125_5Y, 10);

    const de = metricRow(benchmark.result, "leverage");
    expect(de.unit).toBe("x");
    expect(de.lowerIsBetter).toBe(true);
    expect(de.companyValue).toBeCloseTo(0.25, 10);
    expect(de.sectorMedian).toBeCloseTo(0.8333333333, 10);
    expect(de.percentile).toBe(75);
    expect(de.verdict).toBe("BELOW");

    const pe = metricRow(benchmark.result, "valuation");
    expect(pe.companyValue).toBeCloseTo(20, 10);
    expect(pe.sectorMedian).toBeCloseTo(20, 10);
    expect(pe.percentile).toBe(50);
    expect(pe.verdict).toBe("AT MEDIAN");

    expect(benchmark.result.overallPercentile).toBe(71);
    expect(benchmark.result.beats).toEqual({ above: 3, below: 1, atMedian: 2, unavailable: 0 });
  });

  test("a peer missing a metric is EXCLUDED from that metric's crowd — never zero-filled", async () => {
    bundles = [
      { profile: profile(SELF_ID, "SELF", "Self Capital Goods Co", "IT", 4800), financials: selfFinancials() },
      { profile: profile("p1", "P1", "Peer One", "Information Technology", 1500), financials: P1_FINS },
      { profile: profile("p2", "P2", "Peer Two", "Information Technology", 1200), financials: P2_FINS },
      { profile: profile("p3", "P3", "Peer Three", "Information Technology", 3000), financials: P3_FINS },
      { profile: profile("p4", "P4", "Peer Four", "Information Technology", 3200), financials: P4_FINS },

      { profile: profile("p5", "P5", "Peer Five", "Information Technology", 1000), financials: P5_FINS },
    ];
    const res = await computeSectorBenchmarkForTicker("SELF");
    if (res.status !== "ok") throw new Error(`expected ok, got ${res.status}`);

    const roce = metricRow(res.benchmark.result, "returnOnCapital");
    expect(roce.peersWithData).toBe(4);
    expect(roce.sectorMedian).toBeCloseTo(20, 10);
    expect(roce.percentile).toBe(100);

    expect(metricRow(res.benchmark.result, "operatingMargin").peersWithData).toBe(4);

    const netM = metricRow(res.benchmark.result, "netMargin");
    expect(netM.peersWithData).toBe(5);
    expect(netM.sectorMedian).toBeCloseTo(7.5, 10);
  });

  test("a financial company benchmarks on the ROE lens (company AND peers alike)", async () => {
    const financialCompany = { ...SELF_COMPANY, companyType: "financial" };
    fakeDb.company.findUnique = async (args: { where: { ticker: string } }) =>
      args.where.ticker === financialCompany.ticker ? { ...financialCompany } : null;
    bundles = [
      { profile: profile(SELF_ID, "SELF", "Self Capital Goods Co", "IT", 4800, "financial"), financials: selfFinancials() },
      { profile: profile("p1", "P1", "Peer One", "Information Technology", 1500), financials: P1_FINS },
      { profile: profile("p2", "P2", "Peer Two", "Information Technology", 1200), financials: P2_FINS },
      { profile: profile("p3", "P3", "Peer Three", "Information Technology", 3000), financials: P3_FINS },
      { profile: profile("p4", "P4", "Peer Four", "Information Technology", 3200), financials: P4_FINS },
    ];
    try {
      const res = await computeSectorBenchmarkForTicker("SELF");
      if (res.status !== "ok") throw new Error(`expected ok, got ${res.status}`);
      expect(res.benchmark.returnLens).toBe("ROE");
      expect(res.benchmark.result.returnLens).toBe("ROE");
      const first = metricRow(res.benchmark.result, "returnOnCapital");
      expect(first.label).toBe("ROE");

      expect(first.companyValue).toBeCloseTo(32, 10);
      expect(first.sectorMedian).toBeCloseTo(17.5, 10);
    } finally {

      fakeDb.company.findUnique = async (args: { where: { ticker: string } }) =>
        args.where.ticker === SELF_COMPANY.ticker ? { ...SELF_COMPANY } : null;
    }
  });

  test("a company MISSING from the analytics universe falls back to its stored FinancialYear rows", async () => {
    bundles = [
      { profile: profile("p1", "P1", "Peer One", "Information Technology", 1500), financials: P1_FINS },
      { profile: profile("p2", "P2", "Peer Two", "Information Technology", 1200), financials: P2_FINS },
      { profile: profile("p3", "P3", "Peer Three", "Information Technology", 3000), financials: P3_FINS },
      { profile: profile("p4", "P4", "Peer Four", "Information Technology", 3200), financials: P4_FINS },
    ];

    fyRows[SELF_ID] = selfFinancials().map((f) => ({ ...f, companyId: SELF_ID }));
    const res = await computeSectorBenchmarkForTicker("SELF");
    if (res.status !== "ok") throw new Error(`expected ok, got ${res.status}`);
    expect(fyLookups).toEqual([SELF_ID]);

    const roce = metricRow(res.benchmark.result, "returnOnCapital");
    expect(roce.companyValue).toBeCloseTo(40, 10);
    expect(roce.percentile).toBe(100);
    expect(res.benchmark.result.overallPercentile).toBe(71);
  });

  test("4 listed-but-DATALESS peers → the honest degenerate NO_DATA result (nothing fabricated)", async () => {
    bundles = [
      { profile: profile(SELF_ID, "SELF", "Self Capital Goods Co", "IT", 4800), financials: selfFinancials() },
      { profile: profile("p1", "P1", "Peer One", "Information Technology", 1500), financials: [] },
      { profile: profile("p2", "P2", "Peer Two", "Information Technology", 1200), financials: [] },
      { profile: profile("p3", "P3", "Peer Three", "Information Technology", 3000), financials: [] },
      { profile: profile("p4", "P4", "Peer Four", "Information Technology", 3200), financials: [] },
    ];
    const res = await computeSectorBenchmarkForTicker("SELF");
    if (res.status !== "ok") throw new Error(`expected ok, got ${res.status}`);
    expect(res.benchmark.peerCount).toBe(4);
    expect(res.benchmark.result.status).toBe("NO_DATA");
    expect(res.benchmark.result.overallPercentile).toBeNull();
    expect(res.benchmark.result.metricsAvailable).toBe(0);

    const roce = metricRow(res.benchmark.result, "returnOnCapital");
    expect(roce.companyValue).toBeCloseTo(40, 10);
    expect(roce.sectorMedian).toBeNull();
    expect(roce.verdict).toBe("DATA UNAVAILABLE");
    expect(roce.peersWithData).toBe(0);
  });
});

describe("benchmarkWholeUniverse — the weekly snapshot pass", () => {
  test("sector crowd gate, self-exclusion, per-member lens, and the card-identical numbers", async () => {
    bundles = [
      { profile: profile(SELF_ID, "SELF", "Self Capital Goods Co", "IT", 4800), financials: selfFinancials() },
      { profile: profile("p1", "P1", "Peer One", "Information Technology", 1500), financials: P1_FINS },
      { profile: profile("p2", "P2", "Peer Two", "IT", 1200), financials: P2_FINS },
      { profile: profile("p3", "P3", "Peer Three", "Information Technology", 3000), financials: P3_FINS },

      { profile: profile("p4", "P4", "Peer Four Bank", "Information Technology", 3200, "financial"), financials: P4_FINS },

      { profile: profile("h1", "H1", "Health One", "Healthcare", 900), financials: P1_FINS },
      { profile: profile("h2", "H2", "Health Two", "Healthcare", 800), financials: P2_FINS },
      { profile: profile("h3", "H3", "Health Three", "Healthcare", 700), financials: P3_FINS },
    ];
    const { rows, sectorsBenchmarked, companiesConsidered } = await benchmarkWholeUniverse();

    expect(companiesConsidered).toBe(8);
    expect(sectorsBenchmarked).toBe(1);
    expect(rows.length).toBe(5);
    expect(rows.every((r) => !r.ticker.startsWith("H"))).toBe(true);

    expect(rows.every((r) => r.peerCount === 4)).toBe(true);

    const selfRow = rows.find((r) => r.ticker === "SELF")!;
    expect(selfRow.companyId).toBe(SELF_ID);
    expect(selfRow.sectorKey).toBe("Information Technology");
    expect(selfRow.returnLens).toBe("ROCE");
    expect(selfRow.result.overallPercentile).toBe(71);
    expect(metricRow(selfRow.result, "returnOnCapital").percentile).toBe(100);
    expect(metricRow(selfRow.result, "leverage").percentile).toBe(75);

    const p1Row = rows.find((r) => r.ticker === "P1")!;
    expect(metricRow(p1Row.result, "returnOnCapital").percentile).toBe(0);
    expect(metricRow(p1Row.result, "returnOnCapital").peersWithData).toBe(4);

    const p4Row = rows.find((r) => r.ticker === "P4")!;
    expect(p4Row.returnLens).toBe("ROE");
    expect(metricRow(p4Row.result, "returnOnCapital").label).toBe("ROE");
    expect(metricRow(p4Row.result, "returnOnCapital").companyValue).toBeCloseTo(20, 10);
  });

  test("compactMetricsJson — the storage shape keeps only the measurable percentiles", () => {
    const parsed = JSON.parse(
      compactMetricsJson({
        metrics: [
          { key: "returnOnCapital", percentile: 100 },
          { key: "operatingMargin", percentile: null },
          { key: "leverage", percentile: 75 },
        ],
      } as Parameters<typeof compactMetricsJson>[0]),
    );
    expect(parsed).toEqual([
      { k: "returnOnCapital", p: 100 },
      { k: "leverage", p: 75 },
    ]);
  });
});

describe("module contract", () => {
  test("the honest crowd gate is 4 peers (same constant the card shows)", () => {
    expect(MIN_PEERS_FOR_BENCHMARK).toBe(4);
  });
});
