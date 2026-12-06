import { afterAll, beforeEach, describe, expect, mock, test } from "bun:test";
import type { ScreenerRow } from "../../src/lib/engine/types";

type Row = Record<string, unknown>;

const T = {
  screenerRows: [] as ScreenerRow[],
  pricePoints: [] as Row[],
  benchRows: [] as Row[],
  snapshotRows: [] as Row[],
};

let screenerThrows = false;

const db = {
  stockPricePoint: {

    findMany: async (args?: {
      where?: Row;
      orderBy?: Row;
      take?: number;
      select?: unknown;
    }) => {
      const w = (args?.where ?? {}) as {
        ticker?: string | { in?: string[] };
        dateKey?: { gte?: string; lte?: string };
      };
      let rows = [...T.pricePoints];
      if (typeof w.ticker === "string") {
        rows = rows.filter((r) => r.ticker === w.ticker);
      } else if (w.ticker && typeof w.ticker === "object" && Array.isArray((w.ticker as { in?: string[] }).in)) {
        const allowed = (w.ticker as { in: string[] }).in;
        rows = rows.filter((r) => allowed.includes(r.ticker as string));
      }

      const range = w.dateKey && typeof w.dateKey === "object" ? w.dateKey : null;
      if (range != null) {
        if (range.gte != null) rows = rows.filter((r) => String(r.dateKey ?? "") >= range.gte!);
        if (range.lte != null) rows = rows.filter((r) => String(r.dateKey ?? "") <= range.lte!);
      }

      const dir = (args?.orderBy as { dateKey?: string } | undefined)?.dateKey ?? "desc";
      rows.sort((a, b) =>
        dir === "asc"
          ? String(a.dateKey).localeCompare(String(b.dateKey))
          : String(b.dateKey).localeCompare(String(a.dateKey)),
      );
      if (typeof args?.take === "number") rows = rows.slice(0, args.take);
      if (args?.select) {
        const keys = Object.keys(args.select as object);
        rows = rows.map((r) => Object.fromEntries(keys.map((k) => [k, r[k]])));
      }
      return rows;
    },
  },
  scoreSnapshotRow: {

    findMany: async (args?: { where?: Row; orderBy?: Row; take?: number }) => {
      const w = (args?.where ?? {}) as { dateKey?: { lte?: string } };
      let rows = [...T.snapshotRows];
      const cutoff = w.dateKey && typeof w.dateKey === "object" && w.dateKey.lte != null ? w.dateKey.lte : null;
      if (cutoff != null) {
        rows = rows.filter((r) => String(r.dateKey ?? "") <= cutoff);
      }
      rows.sort((a, b) => {
        const d = String(b.dateKey).localeCompare(String(a.dateKey));
        if (d !== 0) return d;
        return String(a.ticker).localeCompare(String(b.ticker));
      });
      if (typeof args?.take === "number") rows = rows.slice(0, args.take);
      return rows;
    },
  },
  benchmarkRow: {

    findMany: async (args?: {
      where?: Row;
      orderBy?: Row;
      take?: number;
      select?: unknown;
    }) => {
      const w = (args?.where ?? {}) as { symbol?: string };
      let rows = [...T.benchRows].filter((r) => r.symbol === w.symbol);
      const dir = (args?.orderBy as { dateKey?: string } | undefined)?.dateKey ?? "desc";
      rows.sort((a, b) =>
        dir === "asc"
          ? String(a.dateKey).localeCompare(String(b.dateKey))
          : String(b.dateKey).localeCompare(String(a.dateKey)),
      );
      if (typeof args?.take === "number") rows = rows.slice(0, args.take);
      if (args?.select) {
        const keys = Object.keys(args.select as object);
        rows = rows.map((r) => Object.fromEntries(keys.map((k) => [k, r[k]])));
      }
      return rows;
    },
  },
};

mock.module("@/lib/db", () => ({ db }));

mock.module(require.resolve("@/lib/db"), () => ({ db }));

const realAnalytics = await import(
  require.resolve("../../src/lib/analytics-service") + "?iso=scoring-v2-api-test"
);
mock.module("@/lib/analytics-service", () => ({
  ...realAnalytics,
  getScreenerRows: async () => {
    if (screenerThrows) throw new Error("analytics cache exploded");
    return [...T.screenerRows];
  },
}));
mock.module(require.resolve("@/lib/analytics-service"), () => ({
  ...realAnalytics,
  getScreenerRows: async () => {
    if (screenerThrows) throw new Error("analytics cache exploded");
    return [...T.screenerRows];
  },
}));

delete require.cache[require.resolve("../../src/lib/market-data/scoring-outcome-rows")];

const { GET } = await import("../../src/app/api/scoring-v2/route");

afterAll(() => {
  mock.restore();
});

const DAY_MS = 86_400_000;
const BASE_MS = Date.UTC(2025, 0, 1);
const dk = (offset: number): string => new Date(BASE_MS + offset * DAY_MS).toISOString().slice(0, 10);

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

const mkPoints = (ticker: string, from: number, to: number, step: number): Row[] => {
  const rows: Row[] = [];
  for (let i = from; i <= to; i++) {
    const close = 100 + step * i;
    rows.push({ ticker, dateKey: dk(i), close, adjustedClose: ticker === "CCCC" ? null : close });
  }
  return rows;
};

const OUTCOME_TICKERS = ["BBBB", "OUT01", "OUT02", "OUT03", "OUT04", "OUT05", "OUT06", "OUT07", "OUT08", "OUT09", "AAAA"];
const OUTCOME_STEPS = [0.1, 0.12, 0.14, 0.16, 0.18, 0.2, 0.22, 0.24, 0.26, 0.28, 0.3];
T.pricePoints = [
  ...mkPoints("CCCC", 220, 259, 0.05),
  ...OUTCOME_TICKERS.flatMap((t, i) => mkPoints(t, -150, 259, OUTCOME_STEPS[i]!)),
];

T.benchRows = [];
for (let j = 0; j < 520; j++) {
  T.benchRows.push({ symbol: "NIFTY_50_TRI", dateKey: dk(j - 260), close: 1000 + 1.5 * j });
}

T.snapshotRows = OUTCOME_TICKERS.map((ticker, i) => ({
  ticker,
  dateKey: dk(-150),
  iiScore: 30 + 5 * i,
  qualityScore: 90 - 5 * i,
  compounderScore: 20 + 6 * i,
  ltis: 41 + i,
  mastersConsensus: null,
}));

beforeEach(() => {
  screenerThrows = false;

  T.screenerRows = [
    screenerRow({
      id: "eng:aaaa",
      ticker: "AAAA",
      name: "Alpha Compounder Co",
      sector: "Consumer",
      compounderScore: 78,
      iiScore: 62,
      bqScore: 71,
      longTermScore: 55,
      roce: 24,
      epsCagr3y: 14,
      ebitdaMargin: 22,
      debtToEquity: 0.2,
      pe: 25,
      marketCapCr: 85000,
    }),
    screenerRow({
      id: "eng:bbbb",
      ticker: "BBBB",
      name: "Beta Compounder Co",
      sector: "Consumer",
      compounderScore: 66,
      iiScore: 55,
      bqScore: 64,
      longTermScore: 48,
      roce: 18,
      epsCagr3y: 9,
      ebitdaMargin: 15,
      debtToEquity: 0.6,
      pe: 40,
      marketCapCr: 15000,
    }),
    screenerRow({
      id: "eng:cccc",
      ticker: "CCCC",
      name: "Thin History Co",
      sector: "Information Technology",
      compounderScore: 40,
      iiScore: 40,
      bqScore: 50,
      longTermScore: 30,
      roce: 10,
      epsCagr3y: 4,
      ebitdaMargin: 9,
      debtToEquity: 1.2,
      pe: 12,
      marketCapCr: 2000,
    }),
    ...OUTCOME_TICKERS.filter((t) => t !== "AAAA" && t !== "BBBB").map((t, i) =>
      screenerRow({
        id: `eng:${t.toLowerCase()}`,
        ticker: t,
        name: `Outcome Co ${t}`,
        sector: i % 2 === 0 ? "Consumer" : "Information Technology",
        compounderScore: 30 + 4 * i,
        iiScore: 35 + 3 * i,
        bqScore: 60 - 2 * i,
        longTermScore: 30 + 2 * i,
        roce: 12 + i,
        epsCagr3y: 5 + i,
        ebitdaMargin: 10 + i,
        debtToEquity: 1,
        pe: 20 + i,
        marketCapCr: 5000 + 1000 * i,
      }),
    ),
  ];
});

const req = (url: string) => new Request(url);
const json = async (r: Response) => r.json();

describe("GET /api/scoring-v2 — scoreKey whitelist + limit clamp", () => {
  test("a junk scoreKey degrades to \"compounder\" and the response ECHOES the sanitized key (never the raw junk)", async () => {
    const d = await json(await GET(req("http://t/api/scoring-v2?scoreKey=bogus")));
    expect(d.scoreKey).toBe("compounder");

    const d2 = await json(await GET(req("http://t/api/scoring-v2?scoreKey=II")));
    expect(d2.scoreKey).toBe("ii");
  });

  test("limit clamps to [10, 200]: below-floor clamps up, above-ceiling clamps down", async () => {
    const d = await json(await GET(req("http://t/api/scoring-v2?limit=5")));
    expect(d.limit).toBe(10);
    const d2 = await json(await GET(req("http://t/api/scoring-v2?limit=9999")));
    expect(d2.limit).toBe(200);
  });
});

describe("GET /api/scoring-v2 — the full lens set built from the route's own blocks", () => {
  test("carries every documented key; each thin-ledger lens abstains with its honest note", async () => {
    const d = await json(await GET(req("http://t/api/scoring-v2")));
    for (const k of [
      "scoreKey",
      "limit",
      "universeRows",
      "sectorRelative",
      "ensemble",
      "risk",
      "regimeConditional",
      "crossSectional",
      "pooledCalibration",
      "evidence",
      "outcomeRead",
      "note",
    ]) {
      expect(d[k]).toBeDefined();
    }
    expect(d.scoreKey).toBe("compounder");
    expect(d.limit).toBe(50);
    expect(d.universeRows).toBe(12);

    expect(d.sectorRelative.usable).toBe(true);
    expect(d.sectorRelative.rowsRead).toBe(12);
    expect(d.sectorRelative.rowsRanked).toBe(12);
    expect(d.sectorRelative.note).toContain("12/12 row(s) ranked across 2 sector(s)");

    expect(d.crossSectional.usable).toBe(false);

    expect(d.pooledCalibration.ii.usable).toBe(false);
    expect(d.pooledCalibration.ii.note).toContain("< 100");
    expect(d.pooledCalibration.bq.usable).toBe(false);
    expect(d.pooledCalibration.compounder.usable).toBe(false);

    expect(d.evidence.map((e: { member: string }) => e.member)).toEqual([
      "ii",
      "bq",
      "compounder",
      "ltis",
      "masters",
      "sectorRel",
      "momentum",
    ]);
    const mastersEv = d.evidence.find((e: { member: string }) => e.member === "masters");
    expect(mastersEv.ic).toBeNull();
    expect(mastersEv.n).toBe(0);

    expect(d.outcomeRead.rowsRead).toBe(11);
    expect(d.outcomeRead.rowsRealized).toBe(11);
    expect(d.outcomeRead.note).toContain("newest matured score snapshot");
    expect(d.outcomeRead.note).toContain("11 distinct tickers");
    expect(d.outcomeRead.note).toContain("11 of 11 rows carry a resolvable 12-month realized return");

    expect(d.note).toContain("the C8 rule: these are lenses beside the headline scores");
  });
});

describe("GET /api/scoring-v2 — momentum abstains honestly on thin history", () => {
  test("a ticker with < 60 stored carries NO momentum member (null, never a guessed 0); a 260-close ticker carries the renormalized 12−1 score", async () => {
    const d = await json(await GET(req("http://t/api/scoring-v2")));
    const ensembleRow = (t: string) => d.ensemble.rows.find((r: { ticker: string }) => r.ticker === t);

    const aCarried = ensembleRow("AAAA").carried as Array<{ member: string; score: number }>;
    expect(aCarried.map((c) => c.member)).toContain("momentum");

    expect(aCarried.find((c) => c.member === "momentum")?.score).toBe(100);

    const cCarried = ensembleRow("CCCC").carried as Array<{ member: string; score: number }>;
    expect(cCarried.map((c) => c.member)).toContain("ii");
    expect(cCarried.map((c) => c.member)).toContain("compounder");
    expect(cCarried.map((c) => c.member)).toContain("ltis");
    expect(cCarried.map((c) => c.member)).not.toContain("momentum");

    const mom = d.evidence.find((e: { member: string }) => e.member === "momentum");
    expect(mom.n).toBe(11);
    expect(mom.ic).not.toBeNull();
    expect(mom.ic).toBeGreaterThan(0.5);
  });
});

describe("GET /api/scoring-v2 — the ensemble's evidence discipline", () => {
  test("positive-IC members earn weight; the anti-monotonic member is weighted out and named; 66 evidence rows keep the equal floor OFF", async () => {
    const d = await json(await GET(req("http://t/api/scoring-v2")));
    const w = (m: string) => d.ensemble.weights.find((x: { member: string }) => x.member === m);

    expect(w("ii").ic).toBeGreaterThan(0.9);
    expect(w("ii").n).toBe(11);
    expect(w("ii").status).toBe("earned");

    expect(w("bq").ic).toBeLessThan(-0.9);
    expect(w("bq").weight).toBe(0);
    expect(w("bq").status).toBe("zero-negative-ic");

    expect(w("sectorRel").n).toBe(11);
    expect(w("sectorRel").ic).not.toBeNull();

    expect(d.ensemble.totalEvidenceN).toBe(66);
    expect(d.ensemble.equalWeightFloor).toBe(false);
  });
});

describe("GET /api/scoring-v2 — the F4 risk legs and the G1 regime multipliers", () => {
  test("vol and beta compute from the stored closes; every (family, regime) multiplier stands at exactly 1 on a sub-30-row ledger", async () => {
    const d = await json(await GET(req("http://t/api/scoring-v2")));
    expect(d.risk.rows).toHaveLength(12);
    expect(d.risk.rows[0].ticker).toBe("AAAA");
    expect(d.risk.rows[0].volPct).not.toBeNull();
    expect(d.risk.rows[0].beta).not.toBeNull();

    expect(d.regimeConditional.multipliers).toHaveLength(12);
    for (const m of d.regimeConditional.multipliers) {
      expect(m.multiplier).toBe(1);
    }
    expect(d.regimeConditional.usable).toBe(false);
  });
});

describe("GET /api/scoring-v2 — the honest 500", () => {
  test("a getScreenerRows failure → 500 \"The scoring-v2 read failed\" (generic copy, no internals leaked)", async () => {
    screenerThrows = true;
    try {
      const r = await GET(req("http://t/api/scoring-v2"));
      expect(r.status).toBe(500);
      const d = await json(r);
      expect(d.error).toBe("The scoring-v2 read failed");
      expect(JSON.stringify(d)).not.toContain("analytics cache exploded");
    } finally {
      screenerThrows = false;
    }
  });
});
