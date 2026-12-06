import { beforeEach, describe, expect, mock, test } from "bun:test";

let priceRows: Array<{ ticker: string; dateKey: string; close: number; adjustedClose: number | null }> = [];
let breadthRows: Array<Record<string, unknown> & { asOfKey: string }> = [];
let priceReadThrows = false;
let breadthWriteThrows = false;

const fakeDb = {
  stockPricePoint: {
    findMany: async (args?: { where?: { dateKey?: { gte?: string } }; orderBy?: unknown; select?: unknown }) => {
      if (priceReadThrows) throw new Error("db blip: stockPricePoint unavailable");
      const gte = args?.where?.dateKey?.gte;
      const rows = priceRows.filter((r) => (gte ? r.dateKey >= gte : true));

      rows.sort((a, b) => (a.dateKey < b.dateKey ? -1 : a.dateKey > b.dateKey ? 1 : a.ticker < b.ticker ? -1 : 1));
      return rows.map((r) => ({ ...r }));
    },
  },
  marketBreadthRow: {
    findUnique: async (args: { where: { asOfKey: string } }) =>
      breadthRows.find((r) => r.asOfKey === args.where.asOfKey) ?? null,
    findFirst: async () => (breadthRows.length ? { ...breadthRows[breadthRows.length - 1]! } : null),
    findMany: async () => breadthRows.map((r) => ({ ...r })),
    create: async (args: { data: Record<string, unknown> }) => {
      if (breadthWriteThrows) throw new Error("db blip: marketBreadthRow unavailable");
      const row = { id: `mb${breadthRows.length}`, ...args.data, asOfKey: String(args.data.asOfKey ?? "") };
      breadthRows.push(row);
      return { ...row };
    },
  },
};

mock.module("@/lib/db", () => ({ db: fakeDb }));
mock.module(require.resolve("@/lib/db"), () => ({ db: fakeDb }));

const SUT_PATH = require.resolve("../../src/lib/market-data/breadth-compute");
const SUT_FRESH = SUT_PATH + "?iso=breadth-compute-test";
if (require.cache[SUT_PATH]) delete require.cache[SUT_PATH];
const svc = (await import(SUT_FRESH)) as typeof import("../../src/lib/market-data/breadth-compute");

function seedTicker(ticker: string, nObs: number, opts: { drift?: number; junkTail?: number } = {}) {
  const drift = opts.drift ?? 0.1;
  const rows: Array<{ ticker: string; dateKey: string; close: number; adjustedClose: number | null }> = [];
  const start = new Date(Date.now() - (nObs + 40) * 86_400_000);
  let price = 100;
  for (let i = 0; i < nObs; i++) {
    price = price * (1 + drift / 100);
    const d = new Date(start.getTime() + i * 86_400_000);
    rows.push({ ticker, dateKey: d.toISOString().slice(0, 10), close: price, adjustedClose: null });
  }
  for (let j = 0; j < (opts.junkTail ?? 0); j++) {
    const d = new Date(start.getTime() + (nObs + j) * 86_400_000);
    rows.push({ ticker, dateKey: d.toISOString().slice(0, 10), close: Number.NaN, adjustedClose: null });
  }
  priceRows.push(...rows);
}

beforeEach(() => {
  priceRows = [];
  breadthRows = [];
  priceReadThrows = false;
  breadthWriteThrows = false;
});

describe("computeMarketBreadth — the daily atlas over stored prices", () => {
  test("a full-history universe: the facts derive honestly and the row persists", async () => {
    seedTicker("RISER", 300, { drift: 0.2 });
    seedTicker("FALLER", 300, { drift: -0.1 });
    seedTicker("THIN", 30);
    seedTicker("NIFTYBEES", 300);

    const res = await svc.computeMarketBreadth();
    expect(res.ok).toBe(true);
    expect(res.atlas).not.toBeNull();
    const a = res.atlas!;
    expect(a.universeCount).toBe(3);
    expect(a.advancing).toBe(2);
    expect(a.declining).toBe(1);

    expect(a.pctAbove50Dma).toBe(50);

    expect(a.pctAbove200Dma).toBe(50);
    expect(a.newHighs52w).toBe(1);
    expect(a.newLows52w).toBe(1);
    expect(res.persisted).toBe(true);
    expect(breadthRows).toHaveLength(1);
    const row = breadthRows[0]!;
    expect(row.zone).toBe(a.zone);
    expect(row.universeCount).toBe(3);
    expect(row.source).toBe("stored-prices");
  });

  test("first-observation-of-day-wins: the same-day re-run keeps the first row", async () => {
    seedTicker("RISER", 300);
    const first = await svc.computeMarketBreadth();
    expect(first.persisted).toBe(true);

    seedTicker("EXTRA", 300);
    const second = await svc.computeMarketBreadth();
    expect(second.ok).toBe(true);
    expect(second.persisted).toBe(false);
    expect(breadthRows).toHaveLength(1);
    expect(second.atlas!.universeCount).toBe(2);
  });

  test("junk closes are skipped per-row; a db write failure → ok:false with the note", async () => {
    seedTicker("JUNKY", 300, { junkTail: 5 });
    const res = await svc.computeMarketBreadth();
    expect(res.ok).toBe(true);
    expect(res.atlas!.universeCount).toBe(1);

    breadthRows = [];
    breadthWriteThrows = true;
    const failed = await svc.computeMarketBreadth();
    expect(failed.ok).toBe(false);
    expect(failed.note).toContain("failed");
  });

  test("the honest empties: no stored history → not computable; readers never fabricate", async () => {
    const empty = await svc.computeMarketBreadth();
    expect(empty.ok).toBe(false);
    expect(empty.note).toContain("no tickers");
    expect(await svc.getLatestBreadth()).toBeNull();
    expect(await svc.breadthHistory()).toEqual([]);
    priceReadThrows = true;
    seedTicker("RISER", 300);
    const readFail = await svc.computeMarketBreadth();
    expect(readFail.ok).toBe(false);
    expect(await svc.getLatestBreadth()).toBeNull();
  });

  test("getLatestBreadth returns the newest ledger row", async () => {
    seedTicker("RISER", 300);
    await svc.computeMarketBreadth();
    const latest = await svc.getLatestBreadth();
    expect(latest).not.toBeNull();
    expect(latest!.source).toBe("stored-prices");
    expect(typeof latest!.zone).toBe("string");
    const hist = await svc.breadthHistory();
    expect(hist).toHaveLength(1);
  });
});
