import { afterAll, beforeEach, describe, expect, mock, test } from "bun:test";

await import("../../src/lib/db");

interface FillRow {
  id: string;
  ticker: string;
  dateKey: string;
  epsNextYear: number | null;
  epsYear2: number | null;
  epsYear3: number | null;
  growthYear2Pct: number | null;
}
let fillRows: FillRow[] = [];
let fillCompanies: Array<{ ticker: string; name: string }> = [];
let fillUpdates: Array<{ id: string; data: Record<string, unknown> }> = [];
let fillVerification: Array<Record<string, unknown>> = [];

const fakeDb = {
  analystEstimateSnapshot: {
    findUnique: async () => null,
    upsert: async () => ({}),

    findFirst: async ({ where }: { where: { ticker: string } }) =>
      fillRows.find((r) => r.ticker === where.ticker) ?? null,

    update: async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
      const row = fillRows.find((r) => r.id === where.id);
      if (row) Object.assign(row, data);
      fillUpdates.push({ id: where.id, data });
      return row ?? {};
    },
  },
  company: {

    findUnique: async ({ where }: { where: { ticker: string } }) =>
      fillCompanies.find((c) => c.ticker === where.ticker) ?? null,
  },
  verificationLog: {

    createMany: async ({ data }: { data: Array<Record<string, unknown>> }) => {
      for (const d of data) fillVerification.push(d);
      return { count: data.length };
    },
  },
};

mock.module("@/lib/db", () => ({ db: fakeDb }));
mock.module(require.resolve("@/lib/db"), () => ({ db: fakeDb }));

const FRESH_VERIF = await import(
  require.resolve("@/lib/market-data/verification-service") + "?iso=analyst-estimates-verif-bind"
);
const verifMaskFactory = () => ({ ...FRESH_VERIF });
mock.module(require.resolve("@/lib/market-data/verification-service"), verifMaskFactory);
mock.module("@/lib/market-data/verification-service", verifMaskFactory);

const REAL_UNIVERSAL = (await import(
  require.resolve("../../src/lib/ai/universal")
)) as typeof import("../../src/lib/ai/universal");
mock.module("@/lib/ai/universal", () => ({ ...REAL_UNIVERSAL }));
mock.module(require.resolve("@/lib/ai/universal"), () => ({ ...REAL_UNIVERSAL }));
const AE_PATH = require.resolve("../../src/lib/market-data/analyst-estimates");
const AE_FRESH = AE_PATH + "?iso=analyst-estimates-test";
if (require.cache[AE_PATH]) delete require.cache[AE_PATH];
const {
  parseYahooEstimateModules,
  estimateFieldsCarryData,
  recommendationTrendNet,
  MAX_TICKERS_PER_SWEEP,
  sweepAllAnalystEstimates,
  fillForwardConsensusYears,
} = (await import(AE_FRESH)) as typeof import("../../src/lib/market-data/analyst-estimates");

beforeEach(() => {

  fillRows = [];
  fillCompanies = [];
  fillUpdates = [];
  fillVerification = [];
  REAL_UNIVERSAL.resetAiLayerDeadForTests();
});

afterAll(() => {
  REAL_UNIVERSAL.resetAiLayerDeadForTests();
});

const RELIANCE_SUMMARY = {
  quoteSummary: {
    result: [
      {
        financialData: {
          targetMeanPrice: { raw: 1676.8462, fmt: "1,676.85" },
          targetHighPrice: { raw: 1890, fmt: "1,890.00" },
          targetLowPrice: { raw: 1350, fmt: "1,350.00" },
          numberOfAnalystOpinions: { raw: 26, fmt: "26", longFmt: "26" },
          recommendationKey: "strong_buy",
          recommendationMean: { raw: 1.30769, fmt: "1.31" },
        },
        earningsTrend: {
          trend: [
            {
              period: "0q",
              endDate: "2026-12-31",
              earningsEstimate: { avg: { raw: 15.4 } },
            },

            {
              period: "+1q",
              endDate: "2027-03-31",
              earningsEstimate: { avg: { raw: 16.2 } },
            },
            {
              period: "0y",
              endDate: "2027-03-31",
              growth: { raw: 0.0717, fmt: "7.17%" },
              earningsEstimate: {
                avg: { raw: 63.96879, fmt: "63.97" },
                low: { raw: 53.53695 },
                high: { raw: 76.52 },
                yearAgoEps: { raw: 59.69 },
                numberOfAnalysts: { raw: 27 },
                growth: { raw: 0.0717 },
              },
              revenueEstimate: {
                avg: { raw: 11835899262950, fmt: "11.84T", longFmt: "11,835,899,262,950" },
                numberOfAnalysts: { raw: 24 },
              },
              epsTrend: {
                current: { raw: 33.26667 },
                "7daysAgo": { raw: 29.95 },
                "30daysAgo": { raw: 25.83333 },
              },

              epsRevisions: {
                upLast7days: { raw: 2, fmt: "2", longFmt: "2" },
                upLast30days: { raw: 3, fmt: "3", longFmt: "3" },
                downLast30days: { raw: 2, fmt: "2", longFmt: "2" },
                downLast7Days: { raw: 1, fmt: "1", longFmt: "1" },
                downLast90days: {},
              },
            },
            {
              period: "+1y",
              endDate: "2028-03-31",
              growth: { raw: 0.116000004, fmt: "11.60%" },
              earningsEstimate: {
                avg: { raw: 71.389, fmt: "71.39" },
                numberOfAnalysts: { raw: 27 },
              },
              revenueEstimate: {
                avg: { raw: 12399489791820, fmt: "12.4T" },
                numberOfAnalysts: { raw: 25 },
              },
            },

            {
              period: "+2y",
              endDate: "2029-03-31",
              growth: { raw: 0.0915, fmt: "9.15%" },
              earningsEstimate: {
                avg: { raw: 77.924, fmt: "77.92" },
                numberOfAnalysts: { raw: 18 },
              },
            },
            {
              period: "+3y",
              endDate: "2030-03-31",
              growth: { raw: 0.0531, fmt: "5.31%" },
              earningsEstimate: {
                avg: { raw: 82.06, fmt: "82.06" },
                numberOfAnalysts: { raw: 12 },
              },
            },
          ],
        },
      },
    ],
  },
};

describe("parseYahooEstimateModules — full live-probed mapping", () => {
  test("maps every AnalystEstimateSnapshot column from the RELIANCE fixture", () => {
    const f = parseYahooEstimateModules(RELIANCE_SUMMARY);
    expect(f.targetMeanPrice).toBe(1676.8462);
    expect(f.targetHighPrice).toBe(1890);
    expect(f.targetLowPrice).toBe(1350);
    expect(f.numAnalysts).toBe(26);
    expect(f.recommendationKey).toBe("strong_buy");
    expect(f.recommendationMean).toBe(1.30769);
    expect(f.epsCurrentYear).toBe(63.96879);
    expect(f.epsNextYear).toBe(71.389);
    expect(f.growthNextYearPct).toBeCloseTo(11.6000004, 9);

    expect(f.revenueCurrentYearCr).toBeCloseTo(1183589.926295, 6);

    expect(f.epsYear2).toBe(77.924);
    expect(f.epsYear3).toBe(82.06);
    expect(f.growthYear2Pct).toBeCloseTo(9.15, 9);

    expect(f.revenueNextYearCr).toBeCloseTo(1239948.979182, 6);

    expect(f.epsCurrentQuarter).toBe(15.4);
    expect(f.epsNextQuarter).toBe(16.2);
  });

  test("revision counts: Yahoo's upLast7days/downLast7Days casing quirk both read", () => {
    const f = parseYahooEstimateModules(RELIANCE_SUMMARY);
    expect(f.epsUp7d).toBe(2);
    expect(f.epsDown7d).toBe(1);
    expect(f.epsUp30d).toBe(3);
    expect(f.epsDown30d).toBe(2);
  });

  test("the quarterly periods feed the QUARTERLY fields, never the annual ones", () => {
    const f = parseYahooEstimateModules(RELIANCE_SUMMARY);

    expect(f.epsCurrentYear).not.toBe(15.4);
    expect(f.epsCurrentQuarter).toBe(15.4);

    expect(f.epsNextYear).toBe(71.389);
    expect(f.epsNextYear).not.toBe(16.2);
  });

  test("Wave K2 null-honesty: a 0q/+1q period with an empty avg cell → null, never 0", () => {
    const f = parseYahooEstimateModules({
      quoteSummary: {
        result: [
          {
            financialData: { targetMeanPrice: { raw: 100 } },
            earningsTrend: {
              trend: [
                { period: "0q", earningsEstimate: { avg: {} } },
                { period: "+1q", earningsEstimate: {} },
                { period: "0q2hy" },
              ],
            },
          },
        ],
      },
    });
    expect(f.epsCurrentQuarter).toBeNull();
    expect(f.epsNextQuarter).toBeNull();
    expect(estimateFieldsCarryData(f)).toBe(true);
  });
});

describe("parseYahooEstimateModules — null-honesty", () => {
  test("empty {} cells and absent keys → null, never 0", () => {
    const f = parseYahooEstimateModules({
      quoteSummary: {
        result: [
          {
            financialData: {
              targetMeanPrice: { raw: 100 },
              numberOfAnalystOpinions: {},
              recommendationKey: "",
              recommendationMean: { raw: Number.NaN },
            },
            earningsTrend: {
              trend: [
                {
                  period: "0y",
                  earningsEstimate: { avg: { raw: 50 } },
                  revenueEstimate: { avg: {} },
                  epsRevisions: {
                    upLast7days: {},
                    upLast30days: { raw: 0 },
                    downLast30days: { fmt: "2" },
                    downLast7Days: null,
                  },
                },
              ],
            },
          },
        ],
      },
    });
    expect(f.targetMeanPrice).toBe(100);
    expect(f.numAnalysts).toBeNull();
    expect(f.recommendationKey).toBeNull();
    expect(f.recommendationMean).toBeNull();
    expect(f.epsCurrentYear).toBe(50);
    expect(f.revenueCurrentYearCr).toBeNull();
    expect(f.epsUp7d).toBeNull();
    expect(f.epsUp30d).toBe(0);
    expect(f.epsDown30d).toBeNull();
    expect(f.epsDown7d).toBeNull();
    expect(f.epsNextYear).toBeNull();
    expect(f.growthNextYearPct).toBeNull();

    expect(f.epsCurrentQuarter).toBeNull();
    expect(f.epsNextQuarter).toBeNull();
  });

  test("missing financialData module → its fields null, earningsTrend still parsed", () => {
    const f = parseYahooEstimateModules({
      quoteSummary: { result: [{ earningsTrend: RELIANCE_SUMMARY.quoteSummary.result[0].earningsTrend }] },
    });
    expect(f.targetMeanPrice).toBeNull();
    expect(f.numAnalysts).toBeNull();
    expect(f.recommendationKey).toBeNull();
    expect(f.epsCurrentYear).toBe(63.96879);
    expect(f.epsUp7d).toBe(2);
    expect(estimateFieldsCarryData(f)).toBe(true);
  });

  test("missing earningsTrend module → its fields null, financialData still parsed", () => {
    const f = parseYahooEstimateModules({
      quoteSummary: { result: [{ financialData: RELIANCE_SUMMARY.quoteSummary.result[0].financialData }] },
    });
    expect(f.epsCurrentYear).toBeNull();
    expect(f.epsNextYear).toBeNull();
    expect(f.epsUp30d).toBeNull();

    expect(f.epsCurrentQuarter).toBeNull();
    expect(f.epsNextQuarter).toBeNull();
    expect(f.targetMeanPrice).toBe(1676.8462);
    expect(f.numAnalysts).toBe(26);
  });

  test("empty/absent quoteSummary result → every field null, carries no data", () => {
    for (const junk of [
      {},
      { quoteSummary: {} },
      { quoteSummary: { result: [] } },
      { quoteSummary: { result: [null] } },
      null,
    ]) {
      const f = parseYahooEstimateModules(junk);
      expect(Object.values(f).every((v) => v == null)).toBe(true);
      expect(estimateFieldsCarryData(f)).toBe(false);
    }
  });
});

describe("estimateFieldsCarryData — the all-null write gate", () => {
  test("a single real field is enough to carry data", () => {
    const f = parseYahooEstimateModules(RELIANCE_SUMMARY);
    const allNull = Object.fromEntries(Object.keys(f).map((k) => [k, null])) as unknown as typeof f;
    const withOne = { ...allNull, recommendationKey: "hold" };
    expect(estimateFieldsCarryData(allNull)).toBe(false);
    expect(estimateFieldsCarryData(withOne)).toBe(true);
  });
});

describe("sweep politeness cap", () => {
  test("MAX_TICKERS_PER_SWEEP is 50 (sequential politeness; the loop-all chunks)", () => {
    expect(MAX_TICKERS_PER_SWEEP).toBe(50);
  });
});

describe("sweepAllAnalystEstimates — the chunked loop-all (nothing dropped)", () => {

  function fakeSweep(
    script: {
      write?: string[];
      skip?: string[];
      fail?: string[];
      throwOnChunk?: number;
    },
  ) {
    const chunks: string[][] = [];
    const fn = async (chunk: string[]) => {
      chunks.push([...chunk]);
      if (script.throwOnChunk === chunks.length) {
        throw new Error("simulated primitive explosion");
      }
      const results = chunk.map((t) => {
        if (script.write?.includes(t)) return { ticker: t, ok: true, written: 1 };
        if (script.fail?.includes(t)) return { ticker: t, ok: false, written: 0, note: "Yahoo quoteSummary HTTP 999" };
        return { ticker: t, ok: true, written: 0, note: "today's snapshot already recorded (first observation of the day wins)" };
      });
      return { processed: chunk.length, written: results.filter((r) => r.written > 0).length, forwardFilled: 0, results, note: "" };
    };
    return { fn, chunks };
  }

  test("120 tickers → 3 chunks of 50/50/20 — EVERY ticker processed exactly once, none dropped", async () => {
    const tickers = Array.from({ length: 120 }, (_, i) => `T${i}`);
    const { fn, chunks } = fakeSweep({ write: tickers });
    const res = await sweepAllAnalystEstimates(tickers, { sweep: fn, chunkPauseMs: 0 });
    expect(chunks.length).toBe(3);
    expect(chunks.map((c) => c.length)).toEqual([50, 50, 20]);

    for (const c of chunks) expect(c.length).toBeLessThanOrEqual(MAX_TICKERS_PER_SWEEP);

    const flat = chunks.flat();
    expect(new Set(flat).size).toBe(120);
    for (const t of tickers) expect(flat).toContain(t);
    expect(res.processed).toBe(120);
    expect(res.chunks).toBe(3);
    expect(res.written).toBe(120);
    expect(res.note).toContain("120 ticker(s) swept across 3 chunk(s)");
    expect(res.note).toContain("120 snapshot(s) written");
  });

  test("aggregate counts honest: writes + already-today skips + failures reconcile", async () => {
    const tickers = Array.from({ length: 60 }, (_, i) => `T${i}`);
    const { fn } = fakeSweep({
      write: tickers.slice(0, 25),
      skip: tickers.slice(25, 50),
      fail: tickers.slice(50),
    });
    const res = await sweepAllAnalystEstimates(tickers, { sweep: fn, chunkPauseMs: 0 });
    expect(res.processed).toBe(60);
    expect(res.written).toBe(25);
    expect(res.results.filter((r) => r.ok && r.written === 0).length).toBe(25);
    expect(res.results.filter((r) => !r.ok).length).toBe(10);
    expect(res.note).toContain("25 snapshot(s) written, 25 already-today skip(s), 10 failure(s)");

    expect(new Set(res.results.map((r) => r.ticker)).size).toBe(60);
  });

  test("a chunk-level THROW is caught: per-ticker failures for that chunk, the loop continues (never throws)", async () => {
    const tickers = Array.from({ length: 120 }, (_, i) => `T${i}`);
    const { fn, chunks } = fakeSweep({ write: tickers, throwOnChunk: 2 });
    const res = await sweepAllAnalystEstimates(tickers, { sweep: fn, chunkPauseMs: 0 });
    expect(chunks.length).toBe(3);
    expect(res.chunks).toBe(3);
    expect(res.processed).toBe(120);

    const failed = res.results.filter((r) => !r.ok);
    expect(failed.length).toBe(50);
    expect(failed.every((r) => r.note === "simulated primitive explosion")).toBe(true);

    expect(res.written).toBe(70);
    expect(res.note).toContain("70 snapshot(s) written");
    expect(res.note).toContain("50 failure(s)");
  });

  test("input normalization: case-folding, trimming, empty strings and duplicates collapse", async () => {
    const { fn, chunks } = fakeSweep({ write: ["AAA"] });
    const res = await sweepAllAnalystEstimates([" aaa ", "AAA", "", "AaA", "bbb", "BBB", "   "], { sweep: fn, chunkPauseMs: 0 });
    expect(chunks).toEqual([["AAA", "BBB"]]);
    expect(res.processed).toBe(2);
    expect(res.written).toBe(1);
  });

  test("empty input → the honest no-op aggregate", async () => {
    const res = await sweepAllAnalystEstimates([], { sweep: async () => { throw new Error("must not be called"); }, chunkPauseMs: 0 });
    expect(res).toEqual({ processed: 0, written: 0, forwardFilled: 0, results: [], chunks: 0, remainingUnswept: 0, note: "no tickers to sweep" });
  });

  test("maxFresh caps the loop: new chunks stop at the cap, remainingUnswept names the rest, the note says re-run", async () => {
    const tickers = Array.from({ length: 120 }, (_, i) => `T${i}`);
    const { fn, chunks } = fakeSweep({ write: tickers });
    const res = await sweepAllAnalystEstimates(tickers, { sweep: fn, chunkPauseMs: 0, maxFresh: 60 });

    expect(chunks.length).toBe(2);
    expect(res.chunks).toBe(2);
    expect(res.processed).toBe(100);
    expect(res.written).toBe(100);
    expect(res.remainingUnswept).toBe(20);
    expect(res.note).toContain("per-run batch cap reached: 20 ticker(s) left unswept");
    expect(res.note).toContain("re-run FETCH ALL DATA to continue");
  });

  test("maxFresh counts only REAL work — already-today skips never burn the cap (resume stays cheap)", async () => {
    const tickers = Array.from({ length: 120 }, (_, i) => `T${i}`);

    const { fn, chunks } = fakeSweep({ write: tickers.slice(100), skip: tickers.slice(0, 100) });
    const res = await sweepAllAnalystEstimates(tickers, { sweep: fn, chunkPauseMs: 0, maxFresh: 40 });
    expect(chunks.length).toBe(3);
    expect(res.processed).toBe(120);
    expect(res.written).toBe(20);
    expect(res.remainingUnswept).toBe(0);
    expect(res.note).not.toContain("batch cap reached");
  });

  test("maxFresh absent → unlimited (the default, the owner's Windows machine)", async () => {
    const tickers = Array.from({ length: 170 }, (_, i) => `T${i}`);
    const { fn, chunks } = fakeSweep({ write: tickers });
    const res = await sweepAllAnalystEstimates(tickers, { sweep: fn, chunkPauseMs: 0 });
    expect(chunks.length).toBe(4);
    expect(res.remainingUnswept).toBe(0);
  });

  test("the inter-chunk pause is honored (politeness pacing between chunks)", async () => {
    const tickers = Array.from({ length: 125 }, (_, i) => `T${i}`);
    const { fn } = fakeSweep({ write: tickers });
    const started = Date.now();
    const res = await sweepAllAnalystEstimates(tickers, { sweep: fn, chunkPauseMs: 20 });
    const elapsed = Date.now() - started;
    expect(res.chunks).toBe(3);

    expect(elapsed).toBeGreaterThanOrEqual(38);
  });

  test("exactly 50 tickers → ONE chunk, zero inter-chunk pauses", async () => {
    const tickers = Array.from({ length: 50 }, (_, i) => `T${i}`);
    const { fn, chunks } = fakeSweep({ write: tickers });
    const res = await sweepAllAnalystEstimates(tickers, { sweep: fn, chunkPauseMs: 50 });
    expect(chunks.length).toBe(1);
    expect(res.chunks).toBe(1);
    expect(res.note).toContain("across 1 chunk(s)");
  });
});

const RELIANCE_WITH_REC_TREND = {
  quoteSummary: {
    result: [
      {
        ...RELIANCE_SUMMARY.quoteSummary.result[0],
        recommendationTrend: {
          trend: [
            { period: "0m", strongBuy: 3, buy: 10, hold: 4, sell: 1, strongSell: 1 },
            { period: "-1m", strongBuy: 99, buy: 99, hold: 99, sell: 99, strongSell: 99 },
          ],
        },
      },
    ],
  },
};

describe("parseYahooEstimateModules — recommendationTrend (Round-2 Wave 5, 2026-11-02)", () => {
  test("the CURRENT month (index 0) counts parse into the rec* snapshot fields", () => {
    const f = parseYahooEstimateModules(RELIANCE_WITH_REC_TREND);
    expect(f.recStrongBuy).toBe(3);
    expect(f.recBuy).toBe(10);
    expect(f.recHold).toBe(4);
    expect(f.recSell).toBe(1);
    expect(f.recStrongSell).toBe(1);

    expect(f.targetMeanPrice).toBe(1676.8462);
    expect(f.epsCurrentYear).toBe(63.96879);

    expect(recommendationTrendNet(f)).toBe(11);
  });

  test("a fixture WITHOUT the recommendationTrend module → all five rec* fields null (never 0)", () => {
    const f = parseYahooEstimateModules(RELIANCE_SUMMARY);
    expect(f.recStrongBuy).toBeNull();
    expect(f.recBuy).toBeNull();
    expect(f.recHold).toBeNull();
    expect(f.recSell).toBeNull();
    expect(f.recStrongSell).toBeNull();
    expect(recommendationTrendNet(f)).toBeNull();

    for (const junk of [
      { quoteSummary: { result: [{ recommendationTrend: {} }] } },
      { quoteSummary: { result: [{ recommendationTrend: { trend: [] } }] } },
      { quoteSummary: { result: [{ recommendationTrend: { trend: [null] } }] } },
      { quoteSummary: { result: [{ recommendationTrend: { trend: [{ strongBuy: {}, buy: { fmt: "10" } }] } }] } },
    ]) {
      const g = parseYahooEstimateModules(junk);
      expect(g.recStrongBuy).toBeNull();
      expect(g.recBuy).toBeNull();
      expect(g.recHold).toBeNull();
      expect(g.recSell).toBeNull();
      expect(g.recStrongSell).toBeNull();
    }
  });

  test("module independence: the rec counts parse even when earningsTrend is absent", () => {
    const f = parseYahooEstimateModules({
      quoteSummary: {
        result: [{ ...RELIANCE_WITH_REC_TREND.quoteSummary.result[0], earningsTrend: undefined }],
      },
    });
    expect(f.epsCurrentYear).toBeNull();
    expect(f.recStrongBuy).toBe(3);
    expect(f.recBuy).toBe(10);
    expect(estimateFieldsCarryData(f)).toBe(true);
  });
});

describe("recommendationTrendNet — net bullishness (the prediction-tilt input)", () => {
  test("null when ALL five counts are absent — an empty snapshot is no signal, never 0", () => {
    expect(recommendationTrendNet({})).toBeNull();
    expect(
      recommendationTrendNet({ recStrongBuy: null, recBuy: null, recHold: null, recSell: null, recStrongSell: null }),
    ).toBeNull();
  });

  test("arithmetic: (strongBuy + buy) − (sell + strongSell); hold never moves the needle", () => {

    expect(recommendationTrendNet({ recStrongBuy: 3, recBuy: 10, recHold: 4, recSell: 1, recStrongSell: 1 })).toBe(11);

    expect(recommendationTrendNet({ recStrongBuy: 0, recBuy: 0, recHold: 30, recSell: 0, recStrongSell: 0 })).toBe(0);

    expect(recommendationTrendNet({ recHold: 30 })).toBe(0);
  });

  test("negative net for a bearish breakdown; a single present leg still nets", () => {

    expect(recommendationTrendNet({ recStrongBuy: 0, recBuy: 2, recHold: 3, recSell: 8, recStrongSell: 5 })).toBe(-11);

    expect(recommendationTrendNet({ recStrongBuy: 7 })).toBe(7);
    expect(recommendationTrendNet({ recStrongSell: 4 })).toBe(-4);
  });
});

describe("fillForwardConsensusYears — the AI-layer-dead circuit breaker (2026-11-15 fetch-run order)", () => {
  test("memo OPEN → the fill skips BEFORE the search leg (zero search burn, honest note)", async () => {
    fillRows.push({
      id: "snap-1",
      ticker: "TESTCO",
      dateKey: "2026-11-15",
      epsNextYear: 71.4,
      epsYear2: null,
      epsYear3: null,
      growthYear2Pct: null,
    });
    fillCompanies.push({ ticker: "TESTCO", name: "Test Company Ltd" });
    REAL_UNIVERSAL.markAiLayerDead("web_search 429 after 3 attempt(s): Too many requests (unit arm)");
    let searchBurn = 0;
    let extractBurn = 0;
    const res = await fillForwardConsensusYears("TESTCO", {
      search: async () => {
        searchBurn++;
        return [];
      },
      extract: async () => {
        extractBurn++;
        return null;
      },
    });
    expect(res.ok).toBe(false);
    expect(res.filled).toBe(0);
    expect(res.note).toContain("circuit breaker OPEN");
    expect(res.note).toContain("hard rate-limited");

    expect(searchBurn).toBe(0);
    expect(extractBurn).toBe(0);

    expect(fillUpdates.length).toBe(0);
    expect(fillVerification.length).toBe(0);
  });

  test("memo OPEN → the skip note reports the remaining cooldown seconds", async () => {
    fillRows.push({
      id: "snap-2",
      ticker: "TESTCO",
      dateKey: "2026-11-15",
      epsNextYear: 71.4,
      epsYear2: null,
      epsYear3: null,
      growthYear2Pct: null,
    });
    fillCompanies.push({ ticker: "TESTCO", name: "Test Company Ltd" });
    REAL_UNIVERSAL.markAiLayerDead("unit arm");
    const res = await fillForwardConsensusYears("TESTCO");
    expect(res.filled).toBe(0);

    const m = res.note?.match(/\((\d+)s of cooldown left/);
    expect(m).not.toBeNull();
    const secs = Number(m?.[1]);
    expect(secs).toBeGreaterThan(0);
    expect(secs).toBeLessThanOrEqual(600);
    expect(res.note).toContain("one probe re-opens it after expiry");
  });

  test("memo NOT armed → the fill runs its search + extract legs unchanged (the pre-existing behavior)", async () => {
    fillRows.push({
      id: "snap-3",
      ticker: "TESTCO",
      dateKey: "2026-11-15",
      epsNextYear: 71.4,
      epsYear2: null,
      epsYear3: null,
      growthYear2Pct: null,
    });
    fillCompanies.push({ ticker: "TESTCO", name: "Test Company Ltd" });
    expect(REAL_UNIVERSAL.aiLayerDeadInfo().dead).toBe(false);
    let searches = 0;
    const res = await fillForwardConsensusYears("TESTCO", {
      search: async () => {
        searches++;
        return [
          {
            url: "https://trendlyne.com/TESTCO/forecast",
            name: "TESTCO consensus",
            snippet: "Consensus EPS FY29 82.5, FY30 91.0 (Trendlyne table)",
          } as unknown as import("../../src/lib/ai/universal").SearchHit,
        ];
      },
      extract: async () => ({ epsYear2: 82.5, epsYear3: 91.0, sourceUrl: "https://trendlyne.com/TESTCO/forecast" }),
    });
    expect(searches).toBe(1);
    expect(res.ok).toBe(true);
    expect(res.filled).toBe(1);
    expect(res.note).toContain("AI-filled");

    expect(fillUpdates.length).toBe(1);
    expect(fillUpdates[0]?.data).toEqual({ epsYear2: 82.5, epsYear3: 91.0, growthYear2Pct: expect.any(Number) });
    expect(fillVerification.length).toBe(1);
    expect(fillVerification[0]?.verdict).toBe("UNVERIFIED");
  });
});
