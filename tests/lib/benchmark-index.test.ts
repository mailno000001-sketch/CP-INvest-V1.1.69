import { beforeEach, describe, expect, mock, test } from "bun:test";
import { decodePrismaJoinRows } from "./test-helpers";

await import("../../src/lib/db");
const realYahoo = await import("../../src/lib/market-data/yahoo");

const PARAMS_PER_ROW = 5;

const executeRawCalls: Array<{ sql: string; rows: Array<{ name: string; dateKey: string; value: number; source: string }> }> = [];

const stored = new Map<string, number>();

let chartPoints: Array<{ date: string; close: number; volume?: number | null }> = [];

let chartThrows = false;

let indicatorModelThrows = false;

function sortedKeys(): string[] {
  return [...stored.keys()].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
}

const fakeDb = {
  marketIndicatorPoint: {
    count: async (args?: { where?: { name?: string } }) => {
      if (indicatorModelThrows) throw new Error("simulated db failure");
      return args?.where?.name === "NIFTY_50" ? stored.size : 0;
    },
    findFirst: async (args?: {
      where?: { name?: string; dateKey?: { gte?: string; lte?: string } };
      orderBy?: { dateKey?: "asc" | "desc" };
    }) => {
      if (indicatorModelThrows) throw new Error("simulated db failure");
      if (args?.where?.name !== "NIFTY_50") return null;
      let keys = sortedKeys();
      if (args.where?.dateKey?.gte) keys = keys.filter((k) => k >= (args.where!.dateKey!.gte as string));
      if (args.where?.dateKey?.lte) keys = keys.filter((k) => k <= (args.where!.dateKey!.lte as string));
      if (!keys.length) return null;
      const key = args.orderBy?.dateKey === "desc" ? keys[keys.length - 1]! : keys[0]!;
      return { dateKey: key, value: stored.get(key)!, source: "yahoo-chart" };
    },
  },
  $executeRaw: (strings: TemplateStringsArray, ...args: unknown[]) => {
    const sql = strings.join("?");

    let values: unknown[] = [];
    for (const a of args) {
      if (a && typeof a === "object" && Array.isArray((a as { values?: unknown[] }).values)) {
        values = (a as { values: unknown[] }).values;
      }
    }
    const rows = decodePrismaJoinRows(values, PARAMS_PER_ROW);
    executeRawCalls.push({ sql, rows });

    let changed = 0;
    for (const r of rows) {
      const existing = stored.get(r.dateKey);
      if (existing === undefined || existing !== r.value) {
        stored.set(r.dateKey, r.value);
        changed++;
      }
    }
    return Promise.resolve(changed);
  },
};

mock.module("@/lib/db", () => ({ db: fakeDb }));
mock.module(require.resolve("@/lib/db"), () => ({ db: fakeDb }));
mock.module("@/lib/market-data/yahoo", () => ({
  ...realYahoo,
  getChart: async () => {
    if (chartThrows) throw new Error("simulated Yahoo outage");
    return chartPoints.map((p) => ({ ...p }));
  },
}));

const BI_PATH = require.resolve("../../src/lib/market-data/benchmark-index");
const BI_FRESH = BI_PATH + "?iso=benchmark-index-test";
if (require.cache[BI_PATH]) delete require.cache[BI_PATH];
const {
  fetchBenchmarkIndex,
  getBenchmarkStatus,
  istDateKeyFromChartIso,
  BENCHMARK_INDEX_NAME,
  BENCHMARK_SYMBOL,
  BENCHMARK_RANGE,
  BENCHMARK_SOURCE,
} = (await import(BI_FRESH)) as typeof import("../../src/lib/market-data/benchmark-index");

const LIVE_SHAPE_BARS = [
  { date: "2021-10-04T00:00:00.000Z", close: 17760.5 },
  { date: "2021-10-05T00:00:00.000Z", close: 17900.2 },
  { date: "2021-10-06T00:00:00.000Z", close: 17850.75 },
  { date: "2026-09-30T00:00:00.000Z", close: 25890.4 },
  { date: "2026-10-02T00:00:00.000Z", close: 26010.9 },
];

beforeEach(() => {
  executeRawCalls.length = 0;
  stored.clear();
  chartPoints = [];
  chartThrows = false;
  indicatorModelThrows = false;
});

describe("the manual-fetch contract constants", () => {
  test("NIFTY_50 / ^NSEI / 5y / yahoo-chart — the exact fetch contract", () => {
    expect(BENCHMARK_INDEX_NAME).toBe("NIFTY_50");
    expect(BENCHMARK_SYMBOL).toBe("^NSEI");
    expect(BENCHMARK_RANGE).toBe("5y");
    expect(BENCHMARK_SOURCE).toBe("yahoo-chart");
  });
});

describe("istDateKeyFromChartIso — IST calendar conversion (+5:30, no DST)", () => {
  test("UTC-midnight Yahoo stamps stay in the same IST day (00:00Z + 5:30 = 05:30 IST)", () => {
    expect(istDateKeyFromChartIso("2026-10-02T00:00:00.000Z")).toBe("2026-10-02");
    expect(istDateKeyFromChartIso("2021-10-04T00:00:00.000Z")).toBe("2021-10-04");
  });

  test("the 18:30Z IST-midnight boundary rolls into the NEXT IST day", () => {

    expect(istDateKeyFromChartIso("2021-10-03T18:30:00.000Z")).toBe("2021-10-04");

    expect(istDateKeyFromChartIso("2021-10-03T18:29:59.000Z")).toBe("2021-10-03");
  });

  test("junk and out-of-band years → null (never a guessed key)", () => {
    for (const junk of ["", "not-a-date", "2026-13-45T99:99:99.000Z"]) {
      expect(istDateKeyFromChartIso(junk)).toBeNull();
    }
    expect(istDateKeyFromChartIso("1899-12-31T00:00:00.000Z")).toBeNull();
    expect(istDateKeyFromChartIso("2101-01-01T00:00:00.000Z")).toBeNull();
  });
});

describe("fetchBenchmarkIndex — the happy path (upsert-the-value)", () => {
  test("valid daily bars stored as MarketIndicatorPoint NIFTY_50 rows with the honest span", async () => {
    chartPoints = LIVE_SHAPE_BARS.map((b) => ({ ...b }));
    const res = await fetchBenchmarkIndex();
    expect(res.ok).toBe(true);
    expect(res.pointsWritten).toBe(5);
    expect(res.pointsStored).toBe(5);
    expect(res.firstDate).toBe("2021-10-04");
    expect(res.lastDate).toBe("2026-10-02");

    expect(executeRawCalls.length).toBe(1);
    expect(executeRawCalls[0]!.sql).toContain("INSERT INTO MarketIndicatorPoint");
    expect(executeRawCalls[0]!.sql).toContain("ON CONFLICT(name, dateKey) DO UPDATE");
    expect(executeRawCalls[0]!.sql).toContain("WHERE MarketIndicatorPoint.value != excluded.value");

    for (const r of executeRawCalls[0]!.rows) {
      expect(r.name).toBe("NIFTY_50");
      expect(r.source).toBe("yahoo-chart");
    }

    expect(executeRawCalls[0]!.rows.map((r) => r.dateKey)).toEqual([
      "2021-10-04", "2021-10-05", "2021-10-06", "2026-09-30", "2026-10-02",
    ]);
    expect(executeRawCalls[0]!.rows[0]!.value).toBe(17760.5);
  });

  test("chunking: more than 60 bars split across INSERT statements (SQLite parameter bound)", async () => {
    chartPoints = Array.from({ length: 125 }, (_, i) => ({
      date: new Date(Date.UTC(2024, 0, 1 + i)).toISOString(),
      close: 20000 + i,
    }));
    const res = await fetchBenchmarkIndex();
    expect(res.ok).toBe(true);
    expect(res.pointsWritten).toBe(125);
    expect(res.pointsStored).toBe(125);
    expect(executeRawCalls.length).toBe(3);
    expect(executeRawCalls.map((c) => c.rows.length)).toEqual([60, 60, 5]);
  });

  test("junk bars are skipped honestly — invalid closes, unparseable dates, out-of-band years", async () => {
    chartPoints = [
      { date: "2024-01-02T00:00:00.000Z", close: 21001.1 },
      { date: "2024-01-03T00:00:00.000Z", close: Number.NaN },
      { date: "2024-01-04T00:00:00.000Z", close: 0 },
      { date: "2024-01-05T00:00:00.000Z", close: -5 },
      { date: "not-a-date", close: 21002.2 },
      { date: "1899-06-01T00:00:00.000Z", close: 21003.3 },
    ];
    const res = await fetchBenchmarkIndex();
    expect(res.ok).toBe(true);
    expect(res.pointsWritten).toBe(1);
    expect(res.pointsStored).toBe(1);
    expect(stored.get("2024-01-02")).toBe(21001.1);
  });

  test("a same-date duplicate inside one response is last-wins (defensive dedupe)", async () => {

    chartPoints = [
      { date: "2024-01-02T00:00:00.000Z", close: 21001.1 },
      { date: "2024-01-01T18:30:00.000Z", close: 21009.9 },
      { date: "2024-01-03T00:00:00.000Z", close: 21005.5 },
    ];
    const res = await fetchBenchmarkIndex();
    expect(res.ok).toBe(true);
    expect(executeRawCalls[0]!.rows.length).toBe(2);
    expect(res.pointsStored).toBe(2);
    expect(stored.get("2024-01-02")).toBe(21009.9);
    expect(res.firstDate).toBe("2024-01-02");
    expect(res.lastDate).toBe("2024-01-03");
  });
});

describe("fetchBenchmarkIndex — idempotence + revision (upsert-the-value)", () => {
  test("an unchanged re-fetch writes 0 and keeps the series size", async () => {
    chartPoints = LIVE_SHAPE_BARS.map((b) => ({ ...b }));
    await fetchBenchmarkIndex();
    const second = await fetchBenchmarkIndex();
    expect(second.ok).toBe(true);
    expect(second.pointsWritten).toBe(0);
    expect(second.pointsStored).toBe(5);
    expect(second.firstDate).toBe("2021-10-04");
    expect(second.lastDate).toBe("2026-10-02");
  });

  test("a revised level updates exactly that row (source corrections flow through)", async () => {
    chartPoints = LIVE_SHAPE_BARS.map((b) => ({ ...b }));
    await fetchBenchmarkIndex();

    chartPoints = LIVE_SHAPE_BARS.map((b) => (b.date === "2021-10-05T00:00:00.000Z" ? { ...b, close: 17955.55 } : { ...b }));
    const second = await fetchBenchmarkIndex();
    expect(second.ok).toBe(true);
    expect(second.pointsWritten).toBe(1);
    expect(second.pointsStored).toBe(5);
    expect(stored.get("2021-10-05")).toBe(17955.55);
  });

  test("new days land + old days unchanged → only the new days count", async () => {
    chartPoints = LIVE_SHAPE_BARS.slice(0, 3).map((b) => ({ ...b }));
    await fetchBenchmarkIndex();
    chartPoints = LIVE_SHAPE_BARS.map((b) => ({ ...b }));
    const second = await fetchBenchmarkIndex();
    expect(second.pointsWritten).toBe(2);
    expect(second.pointsStored).toBe(5);
  });
});

describe("fetchBenchmarkIndex — honest failures (never throws)", () => {
  test("an empty chart → ok:false with the honest note", async () => {
    chartPoints = [];
    const res = await fetchBenchmarkIndex();
    expect(res.ok).toBe(false);
    expect(res.pointsWritten).toBe(0);
    expect(res.pointsStored).toBe(0);
    expect(res.note).toContain("no NIFTY 50 bars");
  });

  test("bars whose closes are ALL invalid → ok:false (nothing to write)", async () => {
    chartPoints = [
      { date: "2024-01-02T00:00:00.000Z", close: Number.NaN },
      { date: "2024-01-03T00:00:00.000Z", close: 0 },
    ];
    const res = await fetchBenchmarkIndex();
    expect(res.ok).toBe(false);
    expect(res.note).toContain("no valid NIFTY 50 levels");
  });

  test("a throwing getChart → ok:false with the error note, never a throw", async () => {
    chartThrows = true;
    const res = await fetchBenchmarkIndex();
    expect(res.ok).toBe(false);
    expect(res.pointsWritten).toBe(0);
    expect(res.note).toContain("simulated Yahoo outage");
  });
});

describe("getBenchmarkStatus — the cheap readout", () => {
  test("an empty table → honest zeros/nulls", async () => {
    const s = await getBenchmarkStatus();
    expect(s).toEqual({ points: 0, firstDate: null, lastDate: null, source: null });
  });

  test("a stored series → points, span, source", async () => {
    chartPoints = LIVE_SHAPE_BARS.map((b) => ({ ...b }));
    await fetchBenchmarkIndex();
    const s = await getBenchmarkStatus();
    expect(s.points).toBe(5);
    expect(s.firstDate).toBe("2021-10-04");
    expect(s.lastDate).toBe("2026-10-02");
    expect(s.source).toBe("yahoo-chart");
  });

  test("a db failure → honest zeros, never a throw", async () => {
    chartPoints = LIVE_SHAPE_BARS.map((b) => ({ ...b }));
    await fetchBenchmarkIndex();
    indicatorModelThrows = true;
    const s = await getBenchmarkStatus();
    expect(s).toEqual({ points: 0, firstDate: null, lastDate: null, source: null });
  });
});
