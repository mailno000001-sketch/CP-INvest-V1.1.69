import { beforeEach, describe, expect, mock, test } from "bun:test";

await import("../../src/lib/db");

const PARAMS_PER_ROW = 6;

const executeRawCalls: Array<{ sql: string; rows: Array<{ symbol: string; dateKey: string; close: number; isTri: boolean; source: string }> }> = [];

const stored = new Map<string, number>();

let proxyPoints: Array<{ dateKey: string; adjustedClose: number | null }> = [];

let proxyReadThrows = false;

let benchmarkRowThrows = false;

function sortedKeys(): string[] {
  return [...stored.keys()].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
}

function decodeRows(values: unknown[]): Array<{ symbol: string; dateKey: string; close: number; isTri: boolean; source: string }> {
  const rows: Array<{ symbol: string; dateKey: string; close: number; isTri: boolean; source: string }> = [];
  for (let i = 0; i + PARAMS_PER_ROW <= values.length; i += PARAMS_PER_ROW) {
    rows.push({
      symbol: String(values[i]),
      dateKey: String(values[i + 1]),
      close: Number(values[i + 2]),
      isTri: Boolean(values[i + 3]),
      source: String(values[i + 4]),
    });
  }
  return rows;
}

const fakeDb = {
  stockPricePoint: {
    findMany: async (args?: { where?: { ticker?: string; adjustedClose?: { not: null } } }) => {
      if (proxyReadThrows) throw new Error("simulated db failure");
      if (args?.where?.ticker !== "NIFTYBEES") return [];

      return proxyPoints
        .filter((p) => p.adjustedClose !== null)
        .map((p) => ({ dateKey: p.dateKey, adjustedClose: p.adjustedClose }));
    },
    count: async (args?: { where?: { ticker?: string; adjustedClose?: { not: null } } }) => {
      if (args?.where?.ticker === "NIFTYBEES") {
        return proxyPoints.filter((p) => p.adjustedClose !== null).length;
      }
      return 0;
    },
  },
  benchmarkRow: {
    count: async (args?: { where?: { symbol?: string } }) => {
      if (benchmarkRowThrows) throw new Error("simulated db failure");
      return args?.where?.symbol === "NIFTY_50_TRI" ? stored.size : 0;
    },
    findFirst: async (args?: {
      where?: { symbol?: string; dateKey?: { lte?: string } };
      orderBy?: { dateKey?: "asc" | "desc" };
      select?: Record<string, boolean>;
    }) => {
      if (benchmarkRowThrows) throw new Error("simulated db failure");
      if (args?.where?.symbol !== "NIFTY_50_TRI") return null;
      let keys = sortedKeys();
      if (args.where?.dateKey?.lte) keys = keys.filter((k) => k <= (args.where!.dateKey!.lte as string));
      if (!keys.length) return null;
      const key = args.orderBy?.dateKey === "desc" ? keys[keys.length - 1]! : keys[0]!;
      const wantsSource = Boolean(args.select?.source);
      return { dateKey: key, close: stored.get(key)!, ...(wantsSource ? { source: "niftybees-adjclose-proxy" } : {}) };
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
    const rows = decodeRows(values);
    executeRawCalls.push({ sql, rows });

    let changed = 0;
    for (const r of rows) {
      const existing = stored.get(r.dateKey);
      if (existing === undefined || existing !== r.close) {
        stored.set(r.dateKey, r.close);
        changed++;
      }
    }
    return Promise.resolve(changed);
  },
};

mock.module("@/lib/db", () => ({ db: fakeDb }));
mock.module(require.resolve("@/lib/db"), () => ({ db: fakeDb }));

const TRI_PATH = require.resolve("../../src/lib/market-data/benchmark-tri");
const TRI_FRESH = TRI_PATH + "?iso=benchmark-tri-test";
if (require.cache[TRI_PATH]) delete require.cache[TRI_PATH];
const triConstants = await import(TRI_FRESH);
const { materializeBenchmarkTri, getBenchmarkTriStatus, triNearestLevelOnOrBefore } = triConstants;

beforeEach(() => {
  executeRawCalls.length = 0;
  stored.clear();
  proxyPoints = [];
  proxyReadThrows = false;
  benchmarkRowThrows = false;
});

describe("benchmark-tri contract constants (W1.1)", () => {
  test("the ONE series definition: NIFTY_50_TRI from NIFTYBEES adjusted closes, proxy-labelled", () => {
    expect(triConstants.BENCHMARK_TRI_SYMBOL).toBe("NIFTY_50_TRI");
    expect(triConstants.BENCHMARK_TRI_PROXY_TICKER).toBe("NIFTYBEES");
    expect(triConstants.BENCHMARK_TRI_SOURCE).toBe("niftybees-adjclose-proxy");
    expect(triConstants.BENCHMARK_TRI_DISPLAY).toContain("NIFTY 50 TRI");
    expect(triConstants.BENCHMARK_TRI_DISPLAY).toContain("NIFTYBEES");

    expect(triConstants.BENCHMARK_TRI_CAVEAT).toContain("NIFTYBEES");
    expect(triConstants.BENCHMARK_TRI_CAVEAT).toContain("understates");
  });
});

describe("materializeBenchmarkTri", () => {
  test("happy path: stored adjusted closes become NIFTY_50_TRI BenchmarkRows (upsert-the-value SQL)", async () => {
    proxyPoints = [
      { dateKey: "2024-01-02", adjustedClose: 250.0 },
      { dateKey: "2024-01-03", adjustedClose: 251.5 },
      { dateKey: "2024-01-04", adjustedClose: 253.25 },
    ];
    const res = await materializeBenchmarkTri();
    expect(res.ok).toBe(true);
    expect(res.rowsWritten).toBe(3);
    expect(res.rowsStored).toBe(3);
    expect(res.firstDate).toBe("2024-01-02");
    expect(res.lastDate).toBe("2024-01-04");
    expect(res.skippedNoAdjClose).toBe(0);

    expect(executeRawCalls.length).toBeGreaterThanOrEqual(1);
    const sql = executeRawCalls[0]!.sql;
    expect(sql).toContain("INSERT INTO BenchmarkRow");
    expect(sql).toContain("ON CONFLICT(symbol, dateKey) DO UPDATE");
    expect(sql).toContain("WHERE BenchmarkRow.close != excluded.close");

    for (const call of executeRawCalls) {
      for (const r of call.rows) {
        expect(r.symbol).toBe("NIFTY_50_TRI");
        expect(r.isTri).toBe(true);
        expect(r.source).toBe("niftybees-adjclose-proxy");
      }
    }

    expect(stored.get("2024-01-03")).toBe(251.5);
  });

  test("IDEMPOTENCE: an unchanged re-materialization writes 0 and keeps the series size", async () => {
    proxyPoints = [
      { dateKey: "2024-01-02", adjustedClose: 250.0 },
      { dateKey: "2024-01-03", adjustedClose: 251.5 },
    ];
    await materializeBenchmarkTri();
    const res = await materializeBenchmarkTri();
    expect(res.ok).toBe(true);
    expect(res.rowsWritten).toBe(0);
    expect(res.rowsStored).toBe(2);
    expect(stored.size).toBe(2);
  });

  test("a REVISED adjusted close updates exactly that one row", async () => {
    proxyPoints = [
      { dateKey: "2024-01-02", adjustedClose: 250.0 },
      { dateKey: "2024-01-03", adjustedClose: 251.5 },
    ];
    await materializeBenchmarkTri();

    proxyPoints = [
      { dateKey: "2024-01-02", adjustedClose: 250.0 },
      { dateKey: "2024-01-03", adjustedClose: 252.0 },
    ];
    const res = await materializeBenchmarkTri();
    expect(res.ok).toBe(true);
    expect(res.rowsWritten).toBe(1);
    expect(stored.get("2024-01-03")).toBe(252.0);
    expect(stored.get("2024-01-02")).toBe(250.0);
  });

  test("junk honesty: non-finite/≤0 levels and malformed dateKeys are skipped and counted", async () => {
    proxyPoints = [
      { dateKey: "2024-01-02", adjustedClose: 250.0 },
      { dateKey: "2024-01-03", adjustedClose: Number.NaN },
      { dateKey: "2024-01-05", adjustedClose: -3 },
      { dateKey: "not-a-date", adjustedClose: 253.0 },
    ];
    const res = await materializeBenchmarkTri();
    expect(res.ok).toBe(true);
    expect(res.rowsWritten).toBe(1);
    expect(res.skippedNoAdjClose).toBe(3);
    expect(stored.size).toBe(1);
    expect(stored.has("2024-01-02")).toBe(true);
  });

  test("empty adjusted-close store → honest ok:false with the FETCH ALL note, never a throw", async () => {
    proxyPoints = [];
    const res = await materializeBenchmarkTri();
    expect(res.ok).toBe(false);
    expect(res.rowsStored).toBe(0);
    expect(res.note).toContain("FETCH ALL DATA");
    expect(executeRawCalls.length).toBe(0);
  });

  test("a throwing db read → honest ok:false, never a throw", async () => {
    proxyReadThrows = true;
    const res = await materializeBenchmarkTri();
    expect(res.ok).toBe(false);
    expect(res.note).toBeTruthy();
  });
});

describe("getBenchmarkTriStatus", () => {
  test("empty table → honest zeros/nulls", async () => {
    const s = await getBenchmarkTriStatus();
    expect(s.points).toBe(0);
    expect(s.firstDate).toBeNull();
    expect(s.lastDate).toBeNull();
    expect(s.source).toBeNull();
    expect(s.proxyAdjClosePoints).toBe(0);
  });

  test("stored series → points, span, source, the proxy adjusted-close count", async () => {
    proxyPoints = [
      { dateKey: "2024-01-02", adjustedClose: 250.0 },
      { dateKey: "2024-01-03", adjustedClose: 251.5 },
      { dateKey: "2024-01-04", adjustedClose: null },
    ];
    await materializeBenchmarkTri();
    const s = await getBenchmarkTriStatus();
    expect(s.points).toBe(2);
    expect(s.firstDate).toBe("2024-01-02");
    expect(s.lastDate).toBe("2024-01-03");
    expect(s.source).toBe("niftybees-adjclose-proxy");
    expect(s.proxyAdjClosePoints).toBe(2);
  });

  test("a db throw → honest zeros (never throws)", async () => {
    benchmarkRowThrows = true;
    const s = await getBenchmarkTriStatus();
    expect(s.points).toBe(0);
    expect(s.firstDate).toBeNull();
    expect(s.source).toBeNull();
  });
});

describe("triNearestLevelOnOrBefore (the goal service's TRI reader)", () => {
  test("the latest row at/before the date wins (nearest-close discipline)", async () => {
    proxyPoints = [
      { dateKey: "2024-01-02", adjustedClose: 250.0 },
      { dateKey: "2024-01-05", adjustedClose: 255.0 },
      { dateKey: "2024-01-08", adjustedClose: 257.5 },
    ];
    await materializeBenchmarkTri();

    const r = await triNearestLevelOnOrBefore("2024-01-07");
    expect(r).toEqual({ dateKey: "2024-01-05", close: 255.0 });

    expect(await triNearestLevelOnOrBefore("2024-01-08")).toEqual({ dateKey: "2024-01-08", close: 257.5 });
  });

  test("nothing at/before the date → honest null", async () => {
    proxyPoints = [{ dateKey: "2024-06-01", adjustedClose: 260.0 }];
    await materializeBenchmarkTri();
    expect(await triNearestLevelOnOrBefore("2024-01-01")).toBeNull();
  });

  test("empty series → null; a db throw → null (never throws)", async () => {
    expect(await triNearestLevelOnOrBefore("2024-01-01")).toBeNull();
    proxyPoints = [{ dateKey: "2024-01-02", adjustedClose: 250.0 }];
    await materializeBenchmarkTri();
    benchmarkRowThrows = true;
    expect(await triNearestLevelOnOrBefore("2024-06-01")).toBeNull();
  });
});
