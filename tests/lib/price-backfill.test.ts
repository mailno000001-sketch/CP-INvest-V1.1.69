import { beforeEach, describe, expect, mock, test } from "bun:test";

await import("../../src/lib/db");
const realYahoo = await import("../../src/lib/market-data/yahoo");
const realUniverse = await import("../../src/lib/market-data/universe");
const realAutoFetch = await import("../../src/lib/auto-fetch-control");

const { cacheGet } = await import("../../src/lib/market-data/cache");

const executeRawCalls: Array<{ sql: string; values: unknown[] }> = [];

let executeRawResult: number | null = null;

let perTickerCounts: Array<{ ticker: string; n: number }> = [];
let sourceRows: Array<{ source: string; n: bigint }> = [];
const watchRows: Array<{ ticker: string }> = [];
let liveStockRows: Array<{ ticker: string; marketCapCr: number | null }> = [];

let chartPoints: Array<{ date: string; close: number; adjustedClose?: number; volume?: number | null; open?: number | null; high?: number | null; low?: number | null }> = [];

let divEvents: Array<{ dateKey: string; amount: number }> = [];

const chartCalls: Array<{ symbol: string; range: string; interval: string }> = [];
const yahooSymbols: Record<string, string | null> = {};

const PARAMS_PER_ROW = 6;
const ADJ_PARAMS_PER_ROW = 5;
const DIV_PARAMS_PER_ROW = 4;

const OHLC_PARAMS_PER_ROW = 7;

interface FakePriceRow {
  ticker: string;
  dateKey: string;
  close: number;
  adjustedClose: number | null;
  volume: number | null;
  source: string;

  open: number | null;
  high: number | null;
  low: number | null;
}
const priceRows = new Map<string, FakePriceRow>();

let bhavRows: Array<{ symbol: string; series: string; dateKey: string; close: number | null }> = [];

let verificationRows: Array<{ entityKind: string; entityKey: string; field: string; verdict: string }> = [];

const verificationCreates: Array<{ entityKind: string; entityKey: string; field: string; verdict: string; reason: string; valuesJson: string }> = [];

let dividendRows: Array<{ ticker: string; exDateKey: string; amount: number; source: string }> = [];

const dividendKeys = new Set<string>();

const companyRows: Array<{ id: string; ticker: string }> = [];

let fyRows: Array<{
  id: string;
  companyId: string;
  year: number;
  dividendPerShare: number | null;
  sourceRef: string | null;
}> = [];

const fyUpdates: Array<{ id: string; dividendPerShare: number; sourceRef?: string }> = [];

const fakeDb = {
  watchlistItem: {
    findMany: async () => watchRows.map((w) => ({ ...w })),
  },
  liveStock: {
    findMany: async () => liveStockRows.map((l) => ({ ...l })),
  },
  stockPricePoint: {
    groupBy: async () => perTickerCounts.map((p) => ({ ticker: p.ticker, _count: { _all: p.n } })),
  },

  bhavcopyArchiveRow: {
    findMany: async (args?: { where?: { symbol?: string; series?: string } }) =>
      bhavRows
        .filter(
          (b) =>
            (args?.where?.symbol == null || b.symbol === args.where?.symbol) &&
            (args?.where?.series == null || b.series === args.where?.series),
        )
        .map((b) => ({ ...b })),
  },

  verificationLog: {
    findFirst: async (args?: { where?: { entityKind?: string; entityKey?: string; field?: string; verdict?: string } }) =>
      verificationRows.find(
        (r) =>
          r.entityKind === args?.where?.entityKind &&
          r.entityKey === args?.where?.entityKey &&
          r.field === args?.where?.field &&
          r.verdict === args?.where?.verdict,
      ) ?? null,
    create: async (args?: { data?: { entityKind: string; entityKey: string; field: string; verdict: string; reason: string; valuesJson: string } }) => {
      const d = args?.data;
      if (d != null) {
        verificationCreates.push({ ...d });
        verificationRows.push({ entityKind: d.entityKind, entityKey: d.entityKey, field: d.field, verdict: d.verdict });
      }
      return d ?? null;
    },
  },
  company: {
    findFirst: async ({ where }: { where: { ticker: string } }) =>
      companyRows.find((c) => c.ticker === where.ticker) ?? null,
  },
  financialYear: {
    findMany: async ({ where }: { where: { companyId: string; dividendPerShare: null } }) =>
      fyRows
        .filter((f) => f.companyId === where.companyId && f.dividendPerShare === null)
        .map((f) => ({ ...f })),
    update: async ({ where, data }: { where: { id: string }; data: { dividendPerShare: number; sourceRef?: string } }) => {
      fyUpdates.push({ id: where.id, ...data });
      const row = fyRows.find((f) => f.id === where.id);
      if (row) {
        row.dividendPerShare = data.dividendPerShare;
        if (data.sourceRef !== undefined) row.sourceRef = data.sourceRef;
      }
      return { ...row };
    },
  },
  dividendEvent: {
    findMany: async ({ where }: { where: { ticker: string } }) =>
      dividendRows.filter((d) => d.ticker === where.ticker).map((d) => ({ ...d })),
  },
  $executeRaw: (strings: TemplateStringsArray, ...args: unknown[]) => {
    const sql = strings.join("?");

    let values: unknown[] = [];
    for (const a of args) {
      if (a && typeof a === "object" && Array.isArray((a as { values?: unknown[] }).values)) {
        values = (a as { values: unknown[] }).values;
      }
    }
    executeRawCalls.push({ sql, values });
    if (sql.includes("INSERT INTO DividendEvent")) {

      let inserted = 0;
      for (let i = 0; i + DIV_PARAMS_PER_ROW <= values.length; i += DIV_PARAMS_PER_ROW) {
        const [ticker, exDateKey, amount] = values.slice(i, i + DIV_PARAMS_PER_ROW) as [string, string, number];
        const key = `${ticker}|${exDateKey}|${amount}`;
        if (dividendKeys.has(key)) continue;
        dividendKeys.add(key);
        dividendRows.push({ ticker, exDateKey, amount, source: "yahoo-chart" });
        inserted++;
      }
      return Promise.resolve(executeRawResult ?? inserted);
    }
    if (sql.includes("DO UPDATE SET") && sql.includes("open = COALESCE(StockPricePoint.open, excluded.open)")) {

      let filled = 0;
      for (let i = 0; i + OHLC_PARAMS_PER_ROW <= values.length; i += OHLC_PARAMS_PER_ROW) {
        const [ticker, dateKey, close, o, h, l] = values.slice(i, i + OHLC_PARAMS_PER_ROW) as [string, string, number, number | null, number | null, number | null];
        const key = `${ticker}|${dateKey}`;
        const stored = priceRows.get(key);
        const anyFill =
          stored === undefined ||
          (stored.open === null && o != null) ||
          (stored.high === null && h != null) ||
          (stored.low === null && l != null);
        if (!anyFill) continue;
        if (stored === undefined) {
          priceRows.set(key, { ticker, dateKey, close, adjustedClose: null, volume: null, source: "backfill", open: o, high: h, low: l });
        } else {
          if (stored.open === null && o != null) stored.open = o;
          if (stored.high === null && h != null) stored.high = h;
          if (stored.low === null && l != null) stored.low = l;
        }
        filled++;
      }
      return Promise.resolve(executeRawResult ?? filled);
    }
    if (sql.includes("DO UPDATE SET adjustedClose = excluded.adjustedClose")) {

      let refreshed = 0;
      for (let i = 0; i + ADJ_PARAMS_PER_ROW <= values.length; i += ADJ_PARAMS_PER_ROW) {
        const [ticker, dateKey, , adjusted] = values.slice(i, i + ADJ_PARAMS_PER_ROW) as [string, string, number, number];
        const key = `${ticker}|${dateKey}`;
        const stored = priceRows.get(key);
        if (stored === undefined) {
          priceRows.set(key, { ticker, dateKey, close: 0, adjustedClose: adjusted, volume: null, source: "backfill", open: null, high: null, low: null });
          refreshed++;
        } else if (stored.adjustedClose === null || stored.adjustedClose !== adjusted) {
          stored.adjustedClose = adjusted;
          refreshed++;
        }
      }
      return Promise.resolve(executeRawResult ?? refreshed);
    }

    let written = 0;
    for (let i = 0; i + PARAMS_PER_ROW <= values.length; i += PARAMS_PER_ROW) {
      const [ticker, dateKey, close, adjusted, volume] = values.slice(i, i + PARAMS_PER_ROW) as [string, string, number, number, number | null];
      const key = `${ticker}|${dateKey}`;
      const stored = priceRows.get(key);
      if (stored === undefined) {
        priceRows.set(key, { ticker, dateKey, close, adjustedClose: adjusted, volume: volume == null ? null : Number(volume), source: "backfill", open: null, high: null, low: null });
        written++;
      } else if (stored.volume === null) {
        stored.volume = volume == null ? null : Number(volume);
        written++;
      }
    }
    return Promise.resolve(executeRawResult ?? written);
  },
  $queryRaw: async <T,>(strings: TemplateStringsArray, ...args: unknown[]) => {
    void strings;
    void args;
    return sourceRows as unknown as T;
  },
};

mock.module("@/lib/db", () => ({ db: fakeDb }));

mock.module(require.resolve("@/lib/db"), () => ({ db: fakeDb }));
mock.module("@/lib/market-data/universe", () => ({
  ...realUniverse,
  ensureUniverse: async () => {},
  resolveYahooSymbol: async (ticker: string): Promise<{ yahooSymbol: string; exchange: "NSE" | "BSE" }> => {
    const t = ticker.trim().toUpperCase().replace(/\.(NS|BO)$/i, "");
    const sym = yahooSymbols[t];
    if (sym === null || sym === undefined) throw new Error("no yahoo symbol for " + t);
    return { yahooSymbol: sym, exchange: "NSE" };
  },
}));
mock.module("@/lib/market-data/yahoo", () => ({
  ...realYahoo,
  getChartWithDividends: async (
    symbol: string,
    range: string,
    interval: string,
  ): Promise<{ points: Array<{ date: string; close: number; adjustedClose?: number; volume: number | null; open?: number | null; high?: number | null; low?: number | null }>; dividends: Array<{ dateKey: string; amount: number }> }> => {
    chartCalls.push({ symbol, range, interval });
    return {
      points: chartPoints.map((p) => ({ ...p, volume: p.volume ?? null })),
      dividends: divEvents.map((d) => ({ ...d })),
    };
  },
}));
mock.module("@/lib/auto-fetch-control", () => ({
  ...realAutoFetch,
  autoFetchEnabled: async () => true,
}));

const PB_PATH = require.resolve("../../src/lib/market-data/price-backfill");
const PB_FRESH = PB_PATH + "?iso=price-backfill-test";
if (require.cache[PB_PATH]) delete require.cache[PB_PATH];
const {
  backfillTickerPriceHistory,
  backfillBatch,
  backfillBenchmark,
  pickBackfillScope,
  getPriceBackfillStatus,
  MIN_POINTS_FOR_RISK,
  PRICE_BACKFILL_WINDOW_DAYS,
} = (await import(PB_FRESH)) as typeof import("../../src/lib/market-data/price-backfill");

function joinedRowsOf(call: { values: unknown[] }, paramsPerRow: number = PARAMS_PER_ROW): Array<Array<unknown>> {
  const rows: Array<Array<unknown>> = [];
  for (let i = 0; i + paramsPerRow <= call.values.length; i += paramsPerRow) {
    rows.push(call.values.slice(i, i + paramsPerRow));
  }
  return rows;
}

beforeEach(() => {
  executeRawCalls.length = 0;
  executeRawResult = null;
  perTickerCounts = [];
  sourceRows = [];
  watchRows.length = 0;
  liveStockRows = [];
  chartPoints = [];
  divEvents = [];
  chartCalls.length = 0;
  dividendRows = [];
  dividendKeys.clear();
  companyRows.length = 0;
  fyRows = [];
  fyUpdates.length = 0;
  bhavRows = [];
  verificationRows = [];
  verificationCreates.length = 0;
  for (const k of Object.keys(yahooSymbols)) delete yahooSymbols[k];
  const G = globalThis as typeof globalThis & {
    __ccPriceBackfill?: { lastAutoRunAt: number | null; inFlight: unknown; attempted: Set<string> };
  };
  if (G.__ccPriceBackfill) {
    G.__ccPriceBackfill.inFlight = null;
    G.__ccPriceBackfill.attempted = new Set();
  }
});

describe("backfillTickerPriceHistory — real closes, ON CONFLICT, provenance", () => {
  test("valid daily closes are upserted with row-level 'backfill' provenance", async () => {
    yahooSymbols.RELIANCE = "RELIANCE.NS";
    chartPoints = [
      { date: "2024-01-02T00:00:00.000Z", close: 100 },
      { date: "2024-01-03T00:00:00.000Z", close: 101.5 },
      { date: "2024-01-04T00:00:00.000Z", close: 99 },
    ];

    const r = await backfillTickerPriceHistory("reliance");
    expect(r.ticker).toBe("RELIANCE");
    expect(r.ok).toBe(true);
    expect(r.pointsWritten).toBe(3);

    expect(executeRawCalls.length).toBe(2);
    expect(executeRawCalls[0].sql).toContain("DO UPDATE SET volume = excluded.volume");
    expect(executeRawCalls[1].sql).toContain("DO UPDATE SET adjustedClose = excluded.adjustedClose");

    const rows = joinedRowsOf(executeRawCalls[0]);
    expect(rows.length).toBe(3);
    expect(rows[0][0]).toBe("RELIANCE");
    expect(rows[0][1]).toBe("2024-01-02");
    expect(rows[0][2]).toBe(100);
    expect(rows[0][3]).toBe(100);
    expect(rows[0][4]).toBeNull();
    expect(rows[0][5]).toBeInstanceOf(Date);

    const refreshRows = joinedRowsOf(executeRawCalls[1], ADJ_PARAMS_PER_ROW);
    expect(refreshRows.length).toBe(3);
    expect(refreshRows[0][3]).toBe(100);

    expect(r.adjustedRefreshed).toBe(0);
  });

  test("Task 12: chart volumes persist (BigInt); a volume-less point stays null", async () => {
    yahooSymbols.VOLCK = "VOLCK.NS";
    chartPoints = [
      { date: "2024-01-02T00:00:00.000Z", close: 100, volume: 1_234_567 },
      { date: "2024-01-03T00:00:00.000Z", close: 101, volume: null },
    ];
    const r = await backfillTickerPriceHistory("VOLCK");
    expect(r.ok).toBe(true);
    const rows = joinedRowsOf(executeRawCalls[0]);

    expect(rows[0][3]).toBe(100);
    expect(rows[0][4]).toBe(BigInt(1_234_567));
    expect(rows[1][3]).toBe(101);
    expect(rows[1][4]).toBeNull();
  });

  test("invalid points are skipped: non-positive close, non-finite close, undated", async () => {
    yahooSymbols.BADPTS = "BADPTS.NS";
    chartPoints = [
      { date: "2024-01-02T00:00:00.000Z", close: 100 },
      { date: "2024-01-03T00:00:00.000Z", close: 0 },
      { date: "2024-01-04T00:00:00.000Z", close: -5 },
      { date: "2024-01-05T00:00:00.000Z", close: Number.NaN },
      { date: "2024-01-06T00:00:00.000Z", close: 104 },
    ];
    const r = await backfillTickerPriceHistory("BADPTS");
    expect(r.ok).toBe(true);
    expect(r.pointsWritten).toBe(2);
    expect(joinedRowsOf(executeRawCalls[0]).length).toBe(2);
  });

  test("UTC-midnight Yahoo stamps map to the same IST calendar day", async () => {
    yahooSymbols.ISTCK = "ISTCK.NS";
    chartPoints = [{ date: "2024-06-15T00:00:00.000Z", close: 55 }];
    await backfillTickerPriceHistory("ISTCK");
    expect(joinedRowsOf(executeRawCalls[0])[0][1]).toBe("2024-06-15");
  });

  test("junk years (before 1990) are dropped, never stored", async () => {
    yahooSymbols.OLDCK = "OLDCK.NS";
    chartPoints = [
      { date: "1969-01-01T00:00:00.000Z", close: 10 },
      { date: "2024-01-02T00:00:00.000Z", close: 20 },
    ];
    const r = await backfillTickerPriceHistory("OLDCK");
    expect(r.pointsWritten).toBe(1);
    expect(joinedRowsOf(executeRawCalls[0])[0][1]).toBe("2024-01-02");
  });

  test("more than 60 points are written in chunks of 60 (SQLite parameter limit)", async () => {
    yahooSymbols.BIGCK = "BIGCK.NS";
    chartPoints = Array.from({ length: 125 }, (_, i) => ({
      date: new Date(Date.UTC(2024, 0, 1 + i)).toISOString(),
      close: 100 + i,
    }));
    const r = await backfillTickerPriceHistory("BIGCK");

    expect(executeRawCalls.length).toBe(6);
    expect(executeRawCalls[0].sql).toContain("DO UPDATE SET volume = excluded.volume");
    expect(executeRawCalls[1].sql).toContain("DO UPDATE SET adjustedClose = excluded.adjustedClose");
    expect(joinedRowsOf(executeRawCalls[0]).length).toBe(60);
    expect(joinedRowsOf(executeRawCalls[1], ADJ_PARAMS_PER_ROW).length).toBe(60);
    expect(joinedRowsOf(executeRawCalls[2]).length).toBe(60);
    expect(joinedRowsOf(executeRawCalls[3], ADJ_PARAMS_PER_ROW).length).toBe(60);
    expect(joinedRowsOf(executeRawCalls[4]).length).toBe(5);
    expect(joinedRowsOf(executeRawCalls[5], ADJ_PARAMS_PER_ROW).length).toBe(5);
    expect(r.pointsWritten).toBe(125);
    expect(r.adjustedRefreshed).toBe(0);
  });

  test("no Yahoo symbol → honest ok:false, nothing written", async () => {
    yahooSymbols.NOSYM = null;
    const r = await backfillTickerPriceHistory("NOSYM");
    expect(r.ok).toBe(false);
    expect((r.note ?? "").toLowerCase()).toContain("yahoo symbol");
    expect(executeRawCalls.length).toBe(0);
  });

  test("empty chart → honest ok:false, nothing written", async () => {
    yahooSymbols.EMPTYCK = "EMPTYCK.NS";
    chartPoints = [];
    const r = await backfillTickerPriceHistory("EMPTYCK");
    expect(r.ok).toBe(false);
    expect(r.note).toContain("no points");
    expect(executeRawCalls.length).toBe(0);
  });

  test("backfillBenchmark() targets NIFTYBEES", async () => {
    yahooSymbols.NIFTYBEES = "NIFTYBEES.NS";
    chartPoints = [{ date: "2024-01-02T00:00:00.000Z", close: 260 }];
    const r = await backfillBenchmark();
    expect(r.ok).toBe(true);
    expect(r.ticker).toBe("NIFTYBEES");
    expect(joinedRowsOf(executeRawCalls[0])[0][0]).toBe("NIFTYBEES");
  });
});

describe("T2.1 — adjustedClose on new rows + the re-backfill refresh of existing rows", () => {
  test("NEW rows store BOTH the raw close and the serve's adjustedClose (pre-split bars carry adjusted ≠ raw)", async () => {
    yahooSymbols.ADJCK = "ADJCK.NS";

    chartPoints = [
      { date: "2024-01-02T00:00:00.000Z", close: 200, adjustedClose: 100 },
      { date: "2024-01-03T00:00:00.000Z", close: 202, adjustedClose: 101 },
      { date: "2024-01-04T00:00:00.000Z", close: 101, adjustedClose: 101 },
    ];
    const r = await backfillTickerPriceHistory("ADJCK");
    expect(r.ok).toBe(true);
    expect(r.pointsWritten).toBe(3);
    const rows = joinedRowsOf(executeRawCalls[0]);
    expect(rows[0][2]).toBe(200);
    expect(rows[0][3]).toBe(100);
    expect(rows[2][2]).toBe(101);
    expect(rows[2][3]).toBe(101);
    const stored = priceRows.get("ADJCK|2024-01-02");
    expect(stored?.close).toBe(200);
    expect(stored?.adjustedClose).toBe(100);
    expect(r.adjustedRefreshed).toBe(0);
  });

  test("a serve WITHOUT an adjusted leg pins adjustedClose = raw close (the documented per-point fallback)", async () => {
    yahooSymbols.NOADJ = "NOADJ.NS";
    chartPoints = [
      { date: "2024-01-02T00:00:00.000Z", close: 300 },
      { date: "2024-01-03T00:00:00.000Z", close: 306 },
    ];
    const r = await backfillTickerPriceHistory("NOADJ");
    expect(r.ok).toBe(true);
    const rows = joinedRowsOf(executeRawCalls[0]);
    expect(rows[0][3]).toBe(300);
    expect(rows[1][3]).toBe(306);
    expect(priceRows.get("NOADJ|2024-01-02")?.adjustedClose).toBe(300);
  });

  test("PRE-T2.1 rows (adjustedClose NULL) are healed by the refresh — pointsWritten NOT inflated", async () => {
    yahooSymbols.HEALCK = "HEALCK.NS";

    priceRows.set("HEALCK|2024-01-02", {
      ticker: "HEALCK",
      dateKey: "2024-01-02",
      close: 500,
      adjustedClose: null,
      volume: 9_000,
      source: "backfill",
      open: null,
      high: null,
      low: null,
    });
    chartPoints = [{ date: "2024-01-02T00:00:00.000Z", close: 500, adjustedClose: 495 }];
    const r = await backfillTickerPriceHistory("HEALCK");
    expect(r.ok).toBe(true);
    expect(r.pointsWritten).toBe(0);
    expect(r.adjustedRefreshed).toBe(1);
    const stored = priceRows.get("HEALCK|2024-01-02");
    expect(stored?.adjustedClose).toBe(495);
    expect(stored?.close).toBe(500);
  });

  test("the refresh touches ONLY adjustedClose — a tracked observation's close/volume/source survive a differing serve", async () => {
    yahooSymbols.TRACKCK = "TRACKCK.NS";
    priceRows.set("TRACKCK|2024-01-02", {
      ticker: "TRACKCK",
      dateKey: "2024-01-02",
      close: 750,
      adjustedClose: null,
      volume: 12_345,
      source: "tracked",
      open: null,
      high: null,
      low: null,
    });

    chartPoints = [{ date: "2024-01-02T00:00:00.000Z", close: 999, adjustedClose: 742 }];
    const r = await backfillTickerPriceHistory("TRACKCK");
    expect(r.ok).toBe(true);
    expect(r.pointsWritten).toBe(0);
    expect(r.adjustedRefreshed).toBe(1);
    const stored = priceRows.get("TRACKCK|2024-01-02");
    expect(stored?.close).toBe(750);
    expect(stored?.volume).toBe(12_345);
    expect(stored?.source).toBe("tracked");
    expect(stored?.adjustedClose).toBe(742);
  });

  test("an idempotent replay counts 0 refreshes; a re-anchored serve (new corporate action) counts the changed rows", async () => {
    yahooSymbols.REANCH = "REANCH.NS";

    chartPoints = [
      { date: "2024-01-02T00:00:00.000Z", close: 400, adjustedClose: 400, volume: 1_000 },
      { date: "2024-01-03T00:00:00.000Z", close: 404, adjustedClose: 404, volume: 1_100 },
    ];
    const first = await backfillTickerPriceHistory("REANCH");
    expect(first.pointsWritten).toBe(2);
    expect(first.adjustedRefreshed).toBe(0);

    const replay = await backfillTickerPriceHistory("REANCH");
    expect(replay.pointsWritten).toBe(0);
    expect(replay.adjustedRefreshed).toBe(0);

    yahooSymbols.RESEA = "RESEA.NS";
    priceRows.set("RESEA|2024-01-02", { ticker: "RESEA", dateKey: "2024-01-02", close: 400, adjustedClose: 400, volume: 1_000, source: "backfill", open: null, high: null, low: null });
    priceRows.set("RESEA|2024-01-03", { ticker: "RESEA", dateKey: "2024-01-03", close: 404, adjustedClose: 404, volume: 1_100, source: "backfill", open: null, high: null, low: null });
    chartPoints = [
      { date: "2024-01-02T00:00:00.000Z", close: 400, adjustedClose: 200 },
      { date: "2024-01-03T00:00:00.000Z", close: 404, adjustedClose: 202 },
    ];
    const reanchored = await backfillTickerPriceHistory("RESEA");
    expect(reanchored.pointsWritten).toBe(0);
    expect(reanchored.adjustedRefreshed).toBe(2);
    expect(priceRows.get("RESEA|2024-01-02")?.close).toBe(400);
    expect(priceRows.get("RESEA|2024-01-02")?.adjustedClose).toBe(200);
  });
});

describe("D1 — the OHLC legs of the same serve: fill-only writes, the bhavcopy crosscheck, honest counts", () => {
  test("a serve WITH open/high/low stores the legs — the THIRD statement fires with COALESCE fill-only semantics", async () => {
    yahooSymbols.OHLCCO = "OHLCCO.NS";
    chartPoints = [
      { date: "2024-01-02T00:00:00.000Z", close: 100, open: 99, high: 101, low: 98.5 },
      { date: "2024-01-03T00:00:00.000Z", close: 101.5, open: 100.5, high: 102, low: 100 },
    ];
    const r = await backfillTickerPriceHistory("OHLCCO");
    expect(r.ok).toBe(true);
    expect(r.pointsWritten).toBe(2);

    expect(executeRawCalls.length).toBe(3);
    expect(executeRawCalls[2].sql).toContain("INSERT INTO StockPricePoint (id, ticker, dateKey, close, open, high, low, source, createdAt)");
    expect(executeRawCalls[2].sql).toContain("open = COALESCE(StockPricePoint.open, excluded.open)");
    expect(r.ohlcFilled).toBe(2);
    expect(r.ohlcCrossRejected).toBe(0);

    const rows = joinedRowsOf(executeRawCalls[2], OHLC_PARAMS_PER_ROW);
    expect(rows[0][0]).toBe("OHLCCO");
    expect(rows[0][1]).toBe("2024-01-02");
    expect(rows[0][2]).toBe(100);
    expect(rows[0][3]).toBe(99);
    expect(rows[0][4]).toBe(101);
    expect(rows[0][5]).toBe(98.5);

    expect(priceRows.get("OHLCCO|2024-01-02")?.high).toBe(101);
  });

  test("a serve WITHOUT any OHLC legs keeps the exact two-statement shape (the pre-D1 pins stay valid)", async () => {
    yahooSymbols.PLAINCO = "PLAINCO.NS";
    chartPoints = [
      { date: "2024-01-02T00:00:00.000Z", close: 100 },
    ];
    const r = await backfillTickerPriceHistory("PLAINCO");
    expect(r.ok).toBe(true);
    expect(executeRawCalls.length).toBe(2);
    expect(r.ohlcFilled).toBe(0);
    expect(r.ohlcCrossRejected).toBe(0);
    expect(priceRows.get("PLAINCO|2024-01-02")?.open).toBeNull();
  });

  test("fill-only: an existing stored leg is NEVER overwritten; a null leg gains the serve's value", async () => {
    yahooSymbols.FILLLY = "FILLLY.NS";

    priceRows.set("FILLLY|2024-01-02", { ticker: "FILLLY", dateKey: "2024-01-02", close: 100, adjustedClose: null, volume: null, source: "tracked", open: 98, high: 100.5, low: null });
    chartPoints = [
      { date: "2024-01-02T00:00:00.000Z", close: 100, open: 99.5, high: 101, low: 98.5 },
    ];
    const r = await backfillTickerPriceHistory("FILLLY");
    expect(r.ok).toBe(true);

    const row = priceRows.get("FILLLY|2024-01-02");
    expect(row?.open).toBe(98);
    expect(row?.high).toBe(100.5);
    expect(row?.low).toBe(98.5);
    expect(r.ohlcFilled).toBe(1);
  });

  test("the bhavcopy crosscheck: a >0.5% close disagreement REJECTS that day's legs (VerificationLog once, never the main table); an agreeing overlap writes", async () => {
    yahooSymbols.CROSCO = "CROSCO.NS";

    bhavRows = [
      { symbol: "CROSCO", series: "EQ", dateKey: "2024-01-02", close: 95 },
      { symbol: "CROSCO", series: "EQ", dateKey: "2024-01-03", close: 101.4 },
    ];
    chartPoints = [
      { date: "2024-01-02T00:00:00.000Z", close: 100, open: 99, high: 101, low: 98.5 },
      { date: "2024-01-03T00:00:00.000Z", close: 101.5, open: 100.5, high: 102, low: 100 },
    ];
    const r = await backfillTickerPriceHistory("CROSCO");
    expect(r.ok).toBe(true);
    expect(r.ohlcCrossRejected).toBe(1);
    expect(r.ohlcFilled).toBe(1);

    expect(priceRows.get("CROSCO|2024-01-02")?.high).toBeNull();

    expect(priceRows.get("CROSCO|2024-01-03")?.high).toBe(102);

    expect(verificationCreates.length).toBe(1);
    expect(verificationCreates[0]?.entityKind).toBe("stock-ohlc");
    expect(verificationCreates[0]?.entityKey).toBe("CROSCO");
    expect(verificationCreates[0]?.field).toBe("2024-01-02");
    expect(verificationCreates[0]?.verdict).toBe("REJECTED");
    expect(verificationCreates[0]?.reason).toContain("bhavcopy crosscheck");

    const r2 = await backfillTickerPriceHistory("CROSCO");
    expect(r2.ohlcCrossRejected).toBe(1);
    expect(verificationCreates.length).toBe(1);
  });

  test("no stored bhav row for the day (the datacenter state) → single-source legs, no rejection, no log", async () => {
    yahooSymbols.SOLOCO = "SOLOCO.NS";
    bhavRows = [];
    chartPoints = [
      { date: "2024-01-02T00:00:00.000Z", close: 100, open: 99, high: 101, low: 98.5 },
    ];
    const r = await backfillTickerPriceHistory("SOLOCO");
    expect(r.ok).toBe(true);
    expect(r.ohlcCrossRejected).toBe(0);
    expect(r.ohlcFilled).toBe(1);
    expect(verificationCreates.length).toBe(0);
  });
});

describe("pickBackfillScope — benchmark first, watchlist next, big caps fill", () => {
  test("benchmark always first; watchlist under the floor next; big caps fill; risk-ready skipped", async () => {
    watchRows.push({ ticker: "WATCHED" }, { ticker: "ALREADYREADY" });
    perTickerCounts = [
      { ticker: "WATCHED", n: 5 },
      { ticker: "ALREADYREADY", n: 40 },
      { ticker: "BIG1", n: 1 },
      { ticker: "BIG2", n: 0 },
      { ticker: "BIG3", n: 55 },
    ];
    liveStockRows = [
      { ticker: "BIG1", marketCapCr: 500_000 },
      { ticker: "BIG2", marketCapCr: 400_000 },
      { ticker: "BIG3", marketCapCr: 300_000 },
    ];
    const scope = await pickBackfillScope(4);
    expect(scope[0]).toBe("NIFTYBEES");
    expect(scope).toContain("WATCHED");
    expect(scope).toContain("BIG1");
    expect(scope).toContain("BIG2");
    expect(scope).not.toContain("ALREADYREADY");
    expect(scope).not.toContain("BIG3");
    expect(scope.length).toBeLessThanOrEqual(4);
  });

  test("empty db → just the benchmark", async () => {
    const scope = await pickBackfillScope(10);
    expect(scope).toEqual(["NIFTYBEES"]);
  });
});

describe("getPriceBackfillStatus — cheap honest readout", () => {
  test("tracked/backfilled split, risk-ready and benchmark counts", async () => {
    sourceRows = [
      { source: "backfill", n: BigInt(900) },
      { source: "tracked", n: BigInt(100) },
    ];
    perTickerCounts = [
      { ticker: "NIFTYBEES", n: 250 },
      { ticker: "AAA", n: 250 },
      { ticker: "BBB", n: 12 },
      { ticker: "CCC", n: 1 },
    ];
    const st = await getPriceBackfillStatus();
    expect(st.totalPoints).toBe(1000);
    expect(st.backfilledPoints).toBe(900);
    expect(st.trackedPoints).toBe(100);
    expect(st.tickersWithHistory).toBe(4);
    expect(st.tickersReadyForRisk).toBe(2);
    expect(st.benchmarkPoints).toBe(250);
  });

  test("no rows → all zeros, never throws", async () => {
    sourceRows = [];
    perTickerCounts = [];
    const st = await getPriceBackfillStatus();
    expect(st.totalPoints).toBe(0);
    expect(st.tickersWithHistory).toBe(0);
  });
});

describe("backfillBatch — sequential, one batch per process", () => {
  test("processes every ticker and sums the written points", async () => {
    yahooSymbols.T1 = "T1.NS";
    yahooSymbols.T2 = "T2.NS";
    chartPoints = [
      { date: "2024-01-02T00:00:00.000Z", close: 10 },
      { date: "2024-01-03T00:00:00.000Z", close: 11 },
    ];
    const res = await backfillBatch(["T1", "T2"]);
    expect(res.processed).toBe(2);
    expect(res.pointsWritten).toBe(4);
    expect(res.results.map((r) => r.ticker)).toEqual(["T1", "T2"]);
  });

  test("v4.16.1: a CONCURRENT caller with different tickers gets ITS OWN slice (never a foreign batch's result)", async () => {

    yahooSymbols.Q1 = "Q1.NS";
    yahooSymbols.Q2 = "Q2.NS";
    yahooSymbols.Q3 = "Q3.NS";
    chartPoints = [{ date: "2024-02-01T00:00:00.000Z", close: 42 }];

    const first = backfillBatch(["Q1", "Q2"]);
    const second = backfillBatch(["Q3"]);
    const [r1, r2] = await Promise.all([first, second]);
    expect(r1.results.map((r) => r.ticker)).toEqual(["Q1", "Q2"]);
    expect(r1.processed).toBe(2);
    expect(r2.results.map((r) => r.ticker)).toEqual(["Q3"]);
    expect(r2.processed).toBe(1);

    expect(r1.pointsWritten + r2.pointsWritten).toBe(3);
  });

  test("v4.16.1: an empty ticker list resolves instantly (no loop, no phantom waiter)", async () => {
    const res = await backfillBatch([]);
    expect(res.processed).toBe(0);
    expect(res.results).toEqual([]);
  });

  test("the MIN_POINTS_FOR_RISK floor is 30 (the owner's 30+ days ask)", () => {
    expect(MIN_POINTS_FOR_RISK).toBe(30);
  });
});

describe("B3-a — 5-year daily backfill (range, cache key, window constant)", () => {
  test("the chart ask is range 5y / interval 1d, cached 12h under bf:<sym>:5y", async () => {
    yahooSymbols.RANGE5Y = "RANGE5Y.NS";
    chartPoints = [
      { date: "2021-10-04T00:00:00.000Z", close: 100 },
      { date: "2026-10-02T00:00:00.000Z", close: 140 },
    ];
    const before = chartCalls.length;
    const r1 = await backfillTickerPriceHistory("RANGE5Y");
    expect(r1.ok).toBe(true);
    expect(chartCalls.length).toBe(before + 1);
    expect(chartCalls[chartCalls.length - 1]).toMatchObject({ symbol: "RANGE5Y.NS", range: "5y", interval: "1d" });

    const hit = cacheGet<{ points: unknown[]; dividends: unknown[] }>("bf:RANGE5Y.NS:5y");
    expect(hit).not.toBeNull();
    expect(hit!.value.points).toHaveLength(2);

    await backfillTickerPriceHistory("RANGE5Y");
    expect(chartCalls.length).toBe(before + 1);
  });

  test("the exported window constant is 1,825 days — the price-history retention card's twin", () => {
    expect(PRICE_BACKFILL_WINDOW_DAYS).toBe(1825);
  });
});

describe("B3-e — declared-dividend history (persist + per-FY DPS fill)", () => {
  test("dividend events from the SAME serve persist with ON CONFLICT DO NOTHING; a replay reports 0 new", async () => {
    yahooSymbols.DIVY1 = "DIVY1.NS";
    chartPoints = [{ date: "2026-10-02T00:00:00.000Z", close: 210 }];
    divEvents = [
      { dateKey: "2025-06-10", amount: 5 },
      { dateKey: "2026-03-31", amount: 6 },
    ];
    const r1 = await backfillTickerPriceHistory("DIVY1");
    expect(r1.ok).toBe(true);
    expect(r1.dividendsWritten).toBe(2);

    const divInsert = executeRawCalls.find((c) => c.sql.includes("INSERT INTO DividendEvent"));
    expect(divInsert).toBeDefined();
    expect(divInsert!.sql).toContain("ON CONFLICT(ticker, exDateKey, amount) DO NOTHING");
    const rows = joinedRowsOf(divInsert!, DIV_PARAMS_PER_ROW);
    expect(rows.map((r) => [r[0], r[1], r[2]])).toEqual([
      ["DIVY1", "2025-06-10", 5],
      ["DIVY1", "2026-03-31", 6],
    ]);
    expect(rows[0][3]).toBeInstanceOf(Date);

    expect(r1.dpsFilledYears).toBe(0);
    expect(dividendRows).toHaveLength(2);

    const r2 = await backfillTickerPriceHistory("DIVY1");
    expect(r2.ok).toBe(true);
    expect(r2.dividendsWritten).toBe(0);
    expect(dividendRows).toHaveLength(2);
  });

  test("per-FY DPS fill maps ex-dates to Indian FYs (Mar-31/Apr-1 boundary) and stamps sourceRef", async () => {
    yahooSymbols.FYMAP = "FYMAP.NS";
    chartPoints = [{ date: "2026-10-02T00:00:00.000Z", close: 300 }];
    companyRows.push({ id: "cmp-fymap", ticker: "FYMAP" });
    fyRows = [

      { id: "fy2025", companyId: "cmp-fymap", year: 2025, dividendPerShare: null, sourceRef: "Live import — screener.in consolidated, 2026-10-03" },

      { id: "fy2026", companyId: "cmp-fymap", year: 2026, dividendPerShare: null, sourceRef: null },
    ];
    divEvents = [
      { dateKey: "2025-03-31", amount: 4 },
      { dateKey: "2025-04-01", amount: 5 },
      { dateKey: "2025-08-15", amount: 2.25 },
      { dateKey: "2026-03-31", amount: 6 },
      { dateKey: "2026-04-02", amount: 7 },
    ];
    const r = await backfillTickerPriceHistory("FYMAP");
    expect(r.ok).toBe(true);
    expect(r.dpsFilledYears).toBe(2);
    expect(fyUpdates).toHaveLength(2);
    const byId = new Map(fyUpdates.map((u) => [u.id, u]));

    expect(byId.get("fy2025")!.dividendPerShare).toBe(4);
    expect(byId.get("fy2025")!.sourceRef).toBe("Live import — screener.in consolidated, 2026-10-03 + Yahoo dividend history");

    expect(byId.get("fy2026")!.dividendPerShare).toBe(13.25);
    expect(byId.get("fy2026")!.sourceRef).toBeUndefined();
    expect(fyRows.find((f) => f.id === "fy2026")!.sourceRef).toBeNull();

    expect(fyRows.find((f) => f.id === "fy2025")!.dividendPerShare).toBe(4);
    expect(fyRows.find((f) => f.id === "fy2026")!.dividendPerShare).toBe(13.25);
  });

  test("FILL-ONLY: a stored screener-derived DPS is NEVER overwritten (two-source rule)", async () => {
    yahooSymbols.FILLONLY = "FILLONLY.NS";
    chartPoints = [{ date: "2026-10-02T00:00:00.000Z", close: 400 }];
    companyRows.push({ id: "cmp-fo", ticker: "FILLONLY" });
    fyRows = [

      { id: "fy24", companyId: "cmp-fo", year: 2024, dividendPerShare: 3.5, sourceRef: "Live import — screener.in consolidated, 2026-10-03" },

      { id: "fy25", companyId: "cmp-fo", year: 2025, dividendPerShare: null, sourceRef: null },
    ];

    dividendRows = [
      { ticker: "FILLONLY", exDateKey: "2023-09-15", amount: 10, source: "yahoo-chart" },
      { ticker: "FILLONLY", exDateKey: "2024-10-01", amount: 2.5, source: "yahoo-chart" },
    ];
    divEvents = [];
    const r = await backfillTickerPriceHistory("FILLONLY");
    expect(r.dpsFilledYears).toBe(1);
    expect(fyUpdates.map((u) => u.id)).toEqual(["fy25"]);
    expect(fyUpdates[0].dividendPerShare).toBe(2.5);

    expect(fyRows.find((f) => f.id === "fy24")!.dividendPerShare).toBe(3.5);
  });

  test("ETF/benchmark with no Company row: dividends persist, the DPS leg skips gracefully", async () => {
    yahooSymbols.ETFCK = "ETFCK.NS";
    chartPoints = [{ date: "2026-10-02T00:00:00.000Z", close: 260 }];
    divEvents = [{ dateKey: "2025-12-05", amount: 1.25 }];
    const r = await backfillTickerPriceHistory("ETFCK");
    expect(r.ok).toBe(true);
    expect(r.pointsWritten).toBe(1);
    expect(r.dividendsWritten).toBe(1);
    expect(r.dpsFilledYears).toBe(0);
    expect(fyUpdates).toHaveLength(0);
    expect(companyRows).toHaveLength(0);
  });

  test("a dividend/DPS-leg failure NEVER breaks the price backfill", async () => {
    yahooSymbols.FAILDIV = "FAILDIV.NS";
    yahooSymbols.FAILDPS = "FAILDPS.NS";
    chartPoints = [{ date: "2026-10-02T00:00:00.000Z", close: 500 }];
    divEvents = [{ dateKey: "2025-06-10", amount: 4 }];

    const originalRaw = fakeDb.$executeRaw;
    (fakeDb as { $executeRaw: unknown }).$executeRaw = (strings: TemplateStringsArray, ...args: unknown[]) => {
      if (strings.join("?").includes("INSERT INTO DividendEvent")) {
        return Promise.reject(new Error("dividend table locked"));
      }
      return (originalRaw as (s: TemplateStringsArray, ...a: unknown[]) => Promise<number>)(strings, ...args);
    };
    try {
      const r = await backfillTickerPriceHistory("FAILDIV");
      expect(r.ok).toBe(true);
      expect(r.pointsWritten).toBe(1);
      expect(r.dividendsWritten).toBe(0);
    } finally {
      (fakeDb as { $executeRaw: unknown }).$executeRaw = originalRaw;
    }

    companyRows.push({ id: "cmp-fd", ticker: "FAILDPS" });
    fyRows = [{ id: "fy26", companyId: "cmp-fd", year: 2026, dividendPerShare: null, sourceRef: null }];
    const originalUpdate = fakeDb.financialYear.update;
    (fakeDb.financialYear as { update: unknown }).update = async () => {
      throw new Error("fy table locked");
    };
    try {
      const r = await backfillTickerPriceHistory("FAILDPS");
      expect(r.ok).toBe(true);
      expect(r.pointsWritten).toBe(1);
      expect(r.dividendsWritten).toBe(1);
      expect(r.dpsFilledYears).toBe(0);
    } finally {
      (fakeDb.financialYear as { update: unknown }).update = originalUpdate;
    }
  });
});
