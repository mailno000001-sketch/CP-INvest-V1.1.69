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

  marketIndicatorPoint: { findMany: async () => [] },
  benchmarkRow: { findMany: async () => [] },
  dividendEvent: { findMany: async () => [] },
  pITUniverseRow: { groupBy: async () => [], findMany: async () => [] },
  bhavcopyArchiveRow: { count: async () => 0, groupBy: async () => [], findMany: async () => [] },
};
mock.module("@/lib/db", () => ({ db }));
mock.module(require.resolve("@/lib/db"), () => ({ db }));

const ROUTE_PATH = require.resolve("../../src/app/api/backtest/route");
const { GET } = await import(ROUTE_PATH + "?iso=backtest-dsr-api-test") as {
  GET: (request: Request) => Promise<Response>;
};

const req = (url: string) => new Request(url);
const json = async (r: Response) => r.json();

function ladderCompany(i: number, ticker: string): { profile: CompanyProfile; detail: StockDetail } {
  const closes = [100, 105, 110, 115, 120, 125, 130, 135, 140, 145, 150 + 10 * i];
  return {
    profile: profile({ id: `id-${ticker}`, ticker, name: `Ladder Co ${i}` }),
    detail: {
      financials: closes.map((c, k) =>
        fy({ fiscalYear: `FY${2015 + k}`, year: 2015 + k, histPe: c / 10, eps: 10, revenue: 100 + k }),
      ),
      coffeeCan: { status: "SAURABH MUKHERJEA PASS" },
      businessQuality: { total: 80 },
      factorScores: [],
    } as unknown as StockDetail,
  };
}

function twelveLadder() {
  return Array.from({ length: 12 }, (_, i) => ladderCompany(i, `C${String(i).padStart(2, "0")}`));
}

interface LedgerRecord {
  strategyLabel: string;
  atMs: number;
  entries: number;
  medianSpreadPct: number;
  sharpe: number;
}

function seedLedger(records: LedgerRecord[]) {
  appSettingRows.push({ key: "backtest-trials", value: JSON.stringify(records) });
}

beforeEach(() => {
  T.fail = false;
  T.all = twelveLadder();
  appSettingRows = [];
});

describe("GET /api/backtest — v1.9.4 (R4-2d) the Deflated Sharpe annotation", () => {
  test("no trials ledger → dsr null (deflation needs a choice — the base response intact)", async () => {
    const res = await GET(req("http://localhost/api/backtest?strategy=saurabh-mukherjea&years=10"));
    expect(res.status).toBe(200);
    const body = await json(res);
    expect(body.dsr).toBeNull();

    expect(body.trialsLedgerCount).toBe(0);
    expect(body.risk).not.toBeNull();
    expect(body.summary.entryCount).toBe(12);

    const stored = appSettingRows.find((r) => r.key === "backtest-trials");
    expect(stored).toBeDefined();
    expect(JSON.parse(stored!.value)).toHaveLength(1);

    expect(body.tri).not.toBeNull();
    expect(body.tri.windowFromKey).toBe("2015-03-31");
    expect(body.tri.windowToKey).toBe("2025-03-31");
    expect(body.tri.benchmark).not.toBeNull();
    expect(body.tri.benchmark.priceCagrPct).toBeNull();
    expect(body.tri.benchmark.triCagrPct).toBeNull();
    expect(body.tri.benchmark.dividendGapPp).toBeNull();
    expect(body.tri.benchmark.note).toContain("NIFTY_50_TRI");
    expect(body.tri.dividends.entriesWithDividends).toBe(0);
    expect(body.entries.every((e: { trCagrPct: number | null }) => e.trCagrPct == null)).toBe(true);

    expect(body.survivorship).not.toBeNull();
    expect(body.survivorship.pitFreezeCount).toBe(0);
    expect(body.survivorship.archiveDayCount).toBe(0);
    expect(body.survivorship.note).toContain("today's listed companies only");
    expect(body.survivorship.preArchiveNote).toContain("survivorship");
  });

  test("a single ledgered trial → dsr null (the best of ONE trial is not a selection)", async () => {
    seedLedger([{ strategyLabel: "quality 5Y", atMs: 1_000, entries: 9, medianSpreadPct: 1, sharpe: 0.8 }]);
    const res = await GET(req("http://localhost/api/backtest?strategy=saurabh-mukherjea&years=10"));
    expect(res.status).toBe(200);
    const body = await json(res);
    expect(body.dsr).toBeNull();
    expect(body.trialsLedgerCount).toBe(1);
    expect(body.risk).not.toBeNull();
  });

  test("two ledgered trials [0.5, 1.5] → the annotation computes: nTrials = the ledger count, stdev = 0.5, E[max SR] = 0.5 × bracket(2) = 0.2599, NOT_SIGNIFICANT", async () => {
    seedLedger([
      { strategyLabel: "quality 5Y", atMs: 1_000, entries: 9, medianSpreadPct: 1, sharpe: 0.5 },
      { strategyLabel: "magic 10Y", atMs: 2_000, entries: 3, medianSpreadPct: 2, sharpe: 1.5 },
    ]);
    const res = await GET(req("http://localhost/api/backtest?strategy=saurabh-mukherjea&years=10"));
    expect(res.status).toBe(200);
    const body = await json(res);
    expect(body.dsr).not.toBeNull();

    expect(body.dsr.nTrials).toBe(26);
    expect(body.dsr.ledgerCount).toBe(2);
    expect(body.dsr.handsetConstantTrials).toBe(24);
    expect(body.trialsLedgerCount).toBe(2);

    expect(body.dsr.trialSharpeStdev).toBeCloseTo(0.5, 12);

    expect(body.dsr.expectedMaxSharpe).toBeCloseTo(1.0068686339, 9);

    expect(body.risk.n).toBe(12);
    expect(body.risk.sharpe).toBeCloseTo(-0.0714815948, 9);
    expect(body.dsr.srThreshold).toBeCloseTo(1.4993901989, 9);
    expect(body.dsr.dsrPValue).toBeCloseTo(0.9998416608, 9);
    expect(body.dsr.verdict).toBe("NOT_SIGNIFICANT");

    expect(body.dsr.note).toContain("nTrials = 26");
    expect(body.dsr.note).toContain("cross-trial stdev 0.5000");
    expect(body.dsr.note).toContain("SURVIVAL convention");

    const stored = JSON.parse(appSettingRows.find((r) => r.key === "backtest-trials")!.value) as LedgerRecord[];
    expect(stored).toHaveLength(3);
    expect(stored[2].sharpe).toBeCloseTo(-0.0714815948, 9);
    expect(stored[2].strategyLabel).toBe("saurabh-mukherjea 10Y");
  });

  test("a thin 4-entry run (nObs < DSR_MIN_OBS) → the engine's INSUFFICIENT verdict, NaN numerics serialize as null — never a fabricated hurdle", async () => {
    T.all = Array.from({ length: 4 }, (_, i) => ladderCompany(i, `THIN${i}`));
    seedLedger([
      { strategyLabel: "quality 5Y", atMs: 1_000, entries: 4, medianSpreadPct: 1, sharpe: 0.5 },
      { strategyLabel: "magic 10Y", atMs: 2_000, entries: 4, medianSpreadPct: 2, sharpe: 1.5 },
    ]);
    const res = await GET(req("http://localhost/api/backtest?strategy=saurabh-mukherjea&years=10"));
    expect(res.status).toBe(200);
    const body = await json(res);
    expect(body.dsr).not.toBeNull();
    expect(body.dsr.verdict).toBe("INSUFFICIENT");
    expect(body.dsr.nTrials).toBe(26);

    expect(body.dsr.expectedMaxSharpe).toBeNull();
    expect(body.dsr.srThreshold).toBeNull();
    expect(body.dsr.dsrPValue).toBeNull();
    expect(body.dsr.note).toContain("INSUFFICIENT");
    expect(body.dsr.note).toContain("nObs=4");

    expect(body.summary.entryCount).toBe(4);
  });
});
