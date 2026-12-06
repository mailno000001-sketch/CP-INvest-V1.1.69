import { beforeEach, describe, expect, mock, test } from "bun:test";
import type { StockDetail, CompanyProfile } from "../../src/lib/engine/types";
import { fy, profile } from "../engine/fixtures";

const T = { all: [] as { profile: CompanyProfile; detail: StockDetail }[], fail: false };

const realAnalytics = await import("../../src/lib/analytics-service");
mock.module("@/lib/analytics-service", () => ({
  ...realAnalytics,
  getAllAnalytics: async () => {
    if (T.fail) throw new Error("cache unavailable");
    return T.all;
  },
}));

let appSettingRows: Array<{ key: string; value: string }> = [];
let journalRows: Array<{ id: string; createdAt: Date; ticker: string; action: string; dateKey: string; conviction: number; outcomeGrade: string }> = [];
const db = {
  appSetting: {
    findUnique: async ({ where }: { where: { key: string } }) =>
      appSettingRows.find((r) => r.key === where.key) ?? null,
    upsert: async ({ where, create }: { where: { key: string }; create: { key: string; value: string } }) => {
      const existing = appSettingRows.find((r) => r.key === where.key);
      if (existing) existing.value = create.value;
      else appSettingRows.push({ key: create.key, value: create.value });
      return create;
    },
  },

  decisionJournalEntry: {
    findMany: async () =>
      [...journalRows].sort((a, b) => {
        if (a.dateKey !== b.dateKey) return a.dateKey < b.dateKey ? -1 : 1;
        const byCreated = a.createdAt.getTime() - b.createdAt.getTime();
        if (byCreated !== 0) return byCreated;
        return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
      }),
  },
};
mock.module("@/lib/db", () => ({ db }));
mock.module(require.resolve("@/lib/db"), () => ({ db }));

const ROUTE_PATH = require.resolve("../../src/app/api/backtest/route");
const { GET } = await import(ROUTE_PATH + "?iso=backtest-round5-api-test") as {
  GET: (request: Request) => Promise<Response>;
};

const req = (url: string) => new Request(url);
const json = async (r: Response) => r.json();

function taperCompany(ticker: string, exit: number): { profile: CompanyProfile; detail: StockDetail } {
  const closes = Array.from({ length: 11 }, (_, i) => 100 + ((exit - 100) * i) / 10);
  return {
    profile: profile({ id: `id-${ticker}`, ticker, name: `Taper ${ticker}` }),
    detail: {
      financials: closes.map((c, k) =>
        fy({ fiscalYear: `FY${2015 + k}`, year: 2015 + k, histPe: c / 10, eps: 10, revenue: 200 + k }),
      ),
      coffeeCan: { status: "SAURABH MUKHERJEA PASS" },
      businessQuality: { total: 80 },
      factorScores: [],
    } as unknown as StockDetail,
  };
}

function fiveTapers() {
  return [taperCompany("TPA", 400), taperCompany("TPB", 200), taperCompany("TPC", 100), taperCompany("TPD", 50), taperCompany("TPE", 25)];
}

function trial(
  label: string,
  sharpe: number,
  atMs: number,
  series?: number[],
): Record<string, unknown> {
  return {
    strategyLabel: label,
    atMs,
    entries: 9,
    medianSpreadPct: 1,
    sharpe,
    ...(series != null ? { returnSeries: series } : {}),
  };
}

function seedLedger(records: Record<string, unknown>[]) {
  appSettingRows.push({ key: "backtest-trials", value: JSON.stringify(records) });
}

beforeEach(() => {
  T.fail = false;
  T.all = fiveTapers();
  appSettingRows = [];
  journalRows = [];
});

describe("GET /api/backtest — v1.9.5 (R5-2d) the named ratios + the persisted trial record", () => {
  test("5 tapers (universe median = the flat company's 0%) → Sortino 0.482/6.5166 = 0.0739644, Omega 22.05/19.64 = 1.1227088; the run's record persists both; pbo null-honest with the note naming the need", async () => {
    const res = await GET(req("http://localhost/api/backtest?strategy=saurabh-mukherjea&years=10"));
    expect(res.status).toBe(200);
    const body = await json(res);
    expect(body.summary.entryCount).toBe(5);
    expect(body.risk).not.toBeNull();
    expect(body.risk.n).toBe(5);

    expect(body.risk.sharpe).toBeCloseTo(0.0438253683, 9);
    expect(body.risk.sortinoRatio).toBeCloseTo(0.0739643898, 9);
    expect(body.risk.omegaRatio).toBeCloseTo(1.1227087576, 9);
    expect(body.risk.downsideDevPp).toBeCloseTo(6.5166494458, 9);

    expect(body.risk.calmarRatio).toBeUndefined();

    const stored = JSON.parse(appSettingRows.find((r) => r.key === "backtest-trials")!.value) as Array<Record<string, unknown>>;
    expect(stored).toHaveLength(1);
    expect(stored[0].sharpe).toBeCloseTo(0.0438253683, 9);
    expect(stored[0].sortinoRatio).toBeCloseTo(0.0739643898, 9);
    expect(stored[0].omegaRatio).toBeCloseTo(1.1227087576, 9);
    expect(stored[0]).not.toHaveProperty("calmarRatio");

    expect(body.pbo).not.toBeNull();
    expect(body.pbo.result).toBeNull();
    expect(body.pbo.ledgerTrials).toBe(0);
    expect(body.trialsLedgerCount).toBe(0);

    expect(body.pbo.note).toContain("carries no returnSeries");
    expect(body.pbo.note).toContain("per-FY return series");
    expect(body.pbo.note).toContain("nothing is synthesized");
  });
});

describe("GET /api/backtest — v1.9.5 (R5-2d) the PBO annotation (the data-path decision, pinned)", () => {
  test("a scalar-only 2-trial REGIME-FLIP ledger (A won the early era, B the late one) → pbo.result null: the pre-run records carry no series, and none is synthesized", async () => {
    seedLedger([trial("saurabh-mukherjea 10Y", 1.5, 1_000), trial("quality 5Y", 0.5, 2_000)]);
    const res = await GET(req("http://localhost/api/backtest?strategy=saurabh-mukherjea&years=10"));
    expect(res.status).toBe(200);
    const body = await json(res);
    expect(body.pbo).not.toBeNull();
    expect(body.pbo.result).toBeNull();
    expect(body.pbo.ledgerTrials).toBe(2);
    expect(body.trialsLedgerCount).toBe(2);
    expect(body.pbo.note).toContain("carries no returnSeries");

    expect(body.risk).not.toBeNull();
    expect(body.summary.entryCount).toBe(5);

    const stored = JSON.parse(appSettingRows.find((r) => r.key === "backtest-trials")!.value) as unknown[];
    expect(stored).toHaveLength(3);
  });

  test("2 trials DO carry a returnSeries (the regime-flip mirror pair) → below PBO_MIN_TRIALS = 4 → null, the note names the count and the floor", async () => {
    const T2 = 32;
    const a = Array.from({ length: T2 }, (_, t) => (t < 16 ? 1 : -1));
    const b = a.map((x) => -x);
    seedLedger([trial("flip A", 1.5, 1_000, a), trial("flip B", 0.5, 2_000, b)]);
    const res = await GET(req("http://localhost/api/backtest?strategy=saurabh-mukherjea&years=10"));
    const body = await json(res);
    expect(body.pbo.result).toBeNull();
    expect(body.pbo.ledgerTrials).toBe(2);
    expect(body.pbo.note).toContain("2 ledgered trials");
    expect(body.pbo.note).toContain("PBO_MIN_TRIALS = 4");
  });

  test("4 trials × 32 periods, the MIRROR DESIGN → PBO = 32/68 = 0.4705882353 SUSPECT, 70 splits, 8 partitions — the raw-ledger → series → engine assembly end-to-end", async () => {

    const T2 = 32;
    const a = Array.from({ length: T2 }, (_, t) => (t < 16 ? 1 : -1));
    const b = a.map((x) => -x);
    const alt = Array.from({ length: T2 }, (_, t) => (t % 2 === 0 ? 1 : -1));
    seedLedger([
      trial("mirror A", 1.5, 1_000, a),
      trial("mirror B", 0.5, 2_000, b),
      trial("coin C", 0.1, 3_000, alt),
      trial("coin D", 0.1, 4_000, alt),
    ]);
    const res = await GET(req("http://localhost/api/backtest?strategy=saurabh-mukherjea&years=10"));
    expect(res.status).toBe(200);
    const body = await json(res);
    expect(body.pbo).not.toBeNull();
    expect(body.pbo.result).not.toBeNull();
    expect(body.pbo.result.pbo).toBeCloseTo(0.47058823529411764, 12);
    expect(body.pbo.result.verdict).toBe("SUSPECT");
    expect(body.pbo.result.nTrials).toBe(4);
    expect(body.pbo.result.nCombinations).toBe(70);
    expect(body.pbo.result.nPartitions).toBe(8);
    expect(body.pbo.result.note).toContain("32 of 68 usable splits");
    expect(body.pbo.result.note).toContain("2 splits skipped");
    expect(body.pbo.ledgerTrials).toBe(4);

    expect(body.pbo.note).toContain("CSCV");
  });

  test("junk series never reach the engine: a mixed ledger (2 clean series + 1 junk + 1 absent) → only the 2 clean ones count, below the floor → null", async () => {
    const T2 = 32;
    const a = Array.from({ length: T2 }, (_, t) => (t < 16 ? 1 : -1));
    seedLedger([
      trial("clean A", 1.5, 1_000, a),
      trial("clean B", 0.5, 2_000, a.map((x) => -x)),
      { ...trial("junk C", 0.2, 3_000), returnSeries: [1, Number.NaN, 3] },
      trial("absent D", 0.1, 4_000),
    ]);
    const res = await GET(req("http://localhost/api/backtest?strategy=saurabh-mukherjea&years=10"));
    const body = await json(res);
    expect(body.pbo.result).toBeNull();
    expect(body.pbo.ledgerTrials).toBe(4);
    expect(body.pbo.note).toContain("2 ledgered trials");
  });
});

describe("GET /api/backtest — Task 11 · the returnSeries writer (the PBO data path)", () => {
  test("the persisted record carries the per-FY series: 10 FYs FY2016→FY2025, FY2016 = +5.5% and FY2025 = −3.7593132% (hand-derived over the 5 tapers)", async () => {
    const res = await GET(req("http://localhost/api/backtest?strategy=saurabh-mukherjea&years=10"));
    expect(res.status).toBe(200);
    const body = await json(res);

    expect(body.summary.entryCount).toBe(5);
    const stored = JSON.parse(appSettingRows.find((r) => r.key === "backtest-trials")!.value) as Array<Record<string, unknown>>;
    expect(stored).toHaveLength(1);
    const series = stored[0].returnSeries as number[];
    expect(Array.isArray(series)).toBe(true);
    expect(series).toHaveLength(10);

    expect(series[0]).toBeCloseTo(5.5, 9);

    expect(series[9]).toBeCloseTo(-3.7593132330, 6);

    expect(series.every((x: number) => typeof x === "number" && Number.isFinite(x))).toBe(true);
  });

  test("a fiscal-gap pick set (every company missing the same FY row) → the window has an FY nobody can price → the record OMITS returnSeries (honest abstain)", async () => {

    const gapCompany = (ticker: string, exit: number): { profile: CompanyProfile; detail: StockDetail } => {
      const years = [2015, 2016, 2017, 2018, 2020, 2021, 2022, 2023, 2024, 2025];
      const step = (exit - 100) / 9;
      return {
        profile: profile({ id: `id-${ticker}`, ticker, name: `Gap ${ticker}` }),
        detail: {
          financials: years.map((y, k) => fy({ fiscalYear: `FY${y}`, year: y, histPe: (100 + step * k) / 10, eps: 10, revenue: 200 + k })),
          coffeeCan: { status: "SAURABH MUKHERJEA PASS" },
          businessQuality: { total: 80 },
          factorScores: [],
        } as unknown as StockDetail,
      };
    };
    T.all = [gapCompany("GA", 190), gapCompany("GB", 145), gapCompany("GC", 100), gapCompany("GD", 160)];
    const res = await GET(req("http://localhost/api/backtest?strategy=saurabh-mukherjea&years=7"));
    expect(res.status).toBe(200);
    const body = await json(res);
    expect(body.summary.entryCount).toBe(4);
    const stored = JSON.parse(appSettingRows.find((r) => r.key === "backtest-trials")!.value) as Array<Record<string, unknown>>;
    expect(stored).toHaveLength(1);
    expect(stored[0]).not.toHaveProperty("returnSeries");
  });

  test("three prior-day trials + one first view today + repeat views → the ledger holds exactly 4 (a repeat view is NOT a new trial); the note names the REAL blocker: the 10-period panel is below the CSCV split floor 2 × 8 = 16", async () => {
    const day = 24 * 3600_000;
    const now = Date.now();
    const series = Array.from({ length: 10 }, (_, i) => 1 + i * 0.01);
    seedLedger([
      trial("saurabh-mukherjea 10Y", 0.5, now - 3 * day, series),
      trial("saurabh-mukherjea 10Y", 0.6, now - 2 * day, series),
      trial("saurabh-mukherjea 10Y", 0.7, now - 1 * day, series),
    ]);

    for (let i = 0; i < 3; i++) {
      const res = await GET(req("http://localhost/api/backtest?strategy=saurabh-mukherjea&years=10"));
      expect(res.status).toBe(200);
    }

    const mid = await json(await GET(req("http://localhost/api/backtest?strategy=saurabh-mukherjea&years=10")));
    expect(mid.pbo.ledgerTrials).toBe(4);
    expect(mid.pbo.result).toBeNull();
    expect(mid.pbo.note).toContain("4 ledgered trials carry a returnSeries, but the CSCV panel did not form");
    expect(mid.pbo.note).toContain("10..10 periods");
    expect(mid.pbo.note).toContain("2 × 8 = 16 periods");

    const stored = JSON.parse(appSettingRows.find((r) => r.key === "backtest-trials")!.value) as Array<{ returnSeries?: number[] }>;
    expect(stored).toHaveLength(4);
    expect(stored.every((r) => Array.isArray(r.returnSeries) && r.returnSeries.length === 10)).toBe(true);
  });
});

describe("GET /api/backtest — Task 11 · the thesis-survival panel (Kaplan–Meier over the decision journal)", () => {

  const jr = (seq: number, ticker: string, action: string, dateKey: string, conviction: number, outcomeGrade = "PENDING") => ({
    id: `j${String(seq).padStart(3, "0")}`,
    createdAt: new Date(2026, 0, 1, 0, 0, 0, seq),
    ticker,
    action,
    dateKey,
    conviction,
    outcomeGrade,
  });

  const twelveEpisodeJournal = () => [

    jr(1, "BBB", "ADD", "2020-01-01", 1),
    jr(2, "DDD", "REDUCE", "2020-02-02", 1),
    jr(3, "AAA", "SELL", "2020-06-01", 5),
    jr(4, "FFF", "BUY", "2023-13-01", 4),
    jr(5, "FFF", "SELL", "2023-12-01", 4),

    jr(10, "AAA", "BUY", "2021-01-10", 5),
    jr(11, "AAA", "ADD", "2021-06-01", 5),
    jr(12, "AAA", "SELL", "2022-01-05", 5, "WRONG"),
    jr(13, "AAA", "BUY", "2022-02-01", 5),
    jr(14, "AAA", "REDUCE", "2023-08-10", 5, "WRONG"),
    jr(15, "AAA", "BUY", "2023-09-01", 4),
    jr(16, "AAA", "SELL", "2023-09-20", 4, "PENDING"),
    jr(17, "AAA", "BUY", "2024-01-15", 4),
    jr(18, "AAA", "BUY", "2025-01-10", 5),

    jr(20, "CCC", "BUY", "2021-03-15", 4),
    jr(21, "CCC", "SELL", "2021-09-20", 4, "RIGHT"),
    jr(22, "CCC", "BUY", "2022-05-02", 5),
    jr(23, "CCC", "SELL", "2024-05-07", 5, "MIXED"),

    jr(30, "BBB", "BUY", "2021-02-08", 2),
    jr(31, "BBB", "SELL", "2022-02-08", 2, "WRONG"),
    jr(32, "BBB", "BUY", "2022-03-15", 3),
    jr(33, "BBB", "ADD", "2023-01-01", 3),
    jr(34, "BBB", "SELL", "2023-03-11", 3, "RIGHT"),

    jr(40, "DDD", "BUY", "2022-03-01", 1),
    jr(41, "DDD", "REDUCE", "2022-04-01", 1, "WRONG"),
    jr(42, "DDD", "BUY", "2022-05-10", 3),

    jr(50, "EEE", "BUY", "2023-02-02", 2),
    jr(51, "EEE", "SELL", "2023-02-03", 2, "WRONG"),
    jr(52, "EEE", "BUY", "2023-06-15", 1),
    jr(53, "EEE", "SELL", "2024-06-20", 1, "RIGHT"),
  ];

  test("the full panel: 12 episodes, 5 deaths, the pooled KM table hand-derived; both cohorts REPORTED below the per-cohort floor (n=6, curve null)", async () => {
    journalRows = twelveEpisodeJournal();
    const res = await GET(req("http://localhost/api/backtest?strategy=saurabh-mukherjea&years=10"));
    expect(res.status).toBe(200);
    const body = await json(res);

    expect(body.summary.entryCount).toBe(5);
    expect(body.risk).not.toBeNull();

    expect(body.thesisSurvival).not.toBeNull();
    expect(body.thesisSurvival.episodes).toBe(12);

    expect(body.thesisSurvival.cohorts).toEqual([
      { cohort: "4-5 stars", n: 6, curve: null },
      { cohort: "1-3 stars", n: 6, curve: null },
    ]);

    const pooled = body.thesisSurvival.pooled;
    expect(pooled).not.toBeNull();
    expect(pooled.n).toBe(12);
    expect(pooled.events).toBe(5);
    expect(pooled.censored).toBe(7);
    const at = (m: number) => pooled.points.find((p: { months: number }) => p.months === m);
    expect(at(0).survival).toBeCloseTo(11 / 12, 10);
    expect(at(1).survival).toBeCloseTo(0.825, 10);
    expect(at(11).survival).toBeCloseTo(0.721875, 10);
    expect(at(12).survival).toBeCloseTo(0.6015625, 10);
    expect(at(18).survival).toBeCloseTo(0.451171875, 10);
    expect(pooled.medianSurvivalMonths).toBe(18);

    expect(body.thesisSurvival.note).toContain("thesis death = the closing action graded WRONG (5 of 12 observations)");
    expect(body.thesisSurvival.note).toContain("the 2 still-open episodes are censorings, not deaths");
    expect(body.thesisSurvival.note).toContain("30 journal rows read → 12 BUY episodes (10 closed, 2 still open)");
    expect(body.thesisSurvival.note).toContain("4 unpairable rows ignored");
    expect(body.thesisSurvival.note).toContain("1 unusable row skipped");
    expect(body.thesisSurvival.note).toContain("4-5 stars (n=6, curve null below the 10-observation / 1-event floor)");
    expect(body.thesisSurvival.note).toContain("Pooled: 5 deaths of 12, median 18 months");
  });

  test("a 3-episode journal → the honest envelope below the engine floor: cohorts listed with n, pooled null, the floor named", async () => {
    journalRows = [
      jr(1, "AAA", "BUY", "2022-01-10", 5),
      jr(2, "AAA", "SELL", "2023-01-15", 5, "WRONG"),
      jr(3, "BBB", "BUY", "2022-06-01", 2),
      jr(4, "CCC", "BUY", "2023-01-05", 3),
      jr(5, "CCC", "SELL", "2023-03-10", 3, "RIGHT"),
    ];
    const res = await GET(req("http://localhost/api/backtest?strategy=saurabh-mukherjea&years=10"));
    expect(res.status).toBe(200);
    const body = await json(res);
    expect(body.thesisSurvival.episodes).toBe(3);
    expect(body.thesisSurvival.cohorts).toEqual([
      { cohort: "4-5 stars", n: 1, curve: null },
      { cohort: "1-3 stars", n: 2, curve: null },
    ]);
    expect(body.thesisSurvival.pooled).toBeNull();
    expect(body.thesisSurvival.note).toContain("The pooled curve is null — below the 10-observation / 1-event floor pooled");
  });

  test("the honest-null paths: an EMPTY journal and a journal with NO BUY both abstain (null cohorts/pooled, never a fabricated curve)", async () => {

    let res = await GET(req("http://localhost/api/backtest?strategy=saurabh-mukherjea&years=10"));
    let body = await json(res);
    expect(res.status).toBe(200);
    expect(body.thesisSurvival).not.toBeNull();
    expect(body.thesisSurvival.episodes).toBe(0);
    expect(body.thesisSurvival.cohorts).toBeNull();
    expect(body.thesisSurvival.pooled).toBeNull();
    expect(body.thesisSurvival.note).toContain("The decision journal is empty");
    expect(body.thesisSurvival.note).toContain("never a fabricated curve");

    journalRows = [
      jr(1, "AAA", "SELL", "2023-01-01", 5, "RIGHT"),
      jr(2, "BBB", "ADD", "2023-02-01", 3),
    ];
    res = await GET(req("http://localhost/api/backtest?strategy=saurabh-mukherjea&years=10"));
    body = await json(res);
    expect(body.thesisSurvival.episodes).toBe(0);
    expect(body.thesisSurvival.cohorts).toBeNull();
    expect(body.thesisSurvival.pooled).toBeNull();
    expect(body.thesisSurvival.note).toContain("no BUY episode exists to open one");
    expect(body.thesisSurvival.note).toContain("2 unpairable rows ignored");
  });
});
