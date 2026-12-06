import { beforeEach, describe, expect, mock, test } from "bun:test";


interface FakePaperOrder {
  id: string;
  ticker: string;
  side: "BUY" | "SELL";
  qty: number;
  priceInr: number;
  feeInr: number;
  dateKey: string;
  note: string | null;
  createdAt: Date;
}

interface FakePaperAccount {
  id: string;
  startingCashInr: number;
  resetAt: Date;
  createdAt: Date;
}

let orders: FakePaperOrder[] = [];
let accounts: FakePaperAccount[] = [];
let liveStockRows: Array<{ ticker: string; name: string; price: number | null }> = [];
let pricePoints: Array<{ ticker: string; dateKey: string; close: number }> = [];
let seq = 0;

const db = {
  paperAccount: {
    findFirst: async (_args?: { orderBy?: { createdAt?: "asc" | "desc" } }) => {
      const rows = [...accounts].sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
      return rows[0] ?? null;
    },
    create: async ({ data }: { data: { startingCashInr: number } }) => {
      const row: FakePaperAccount = {
        id: `pa-${++seq}`,
        startingCashInr: data.startingCashInr,
        resetAt: new Date(),
        createdAt: new Date(),
      };
      accounts.push(row);
      return row;
    },
    update: async ({ where, data }: { where: { id: string }; data: Partial<FakePaperAccount> }) => {
      const row = accounts.find((a) => a.id === where.id);
      if (!row) throw new Error("paper account not found");
      Object.assign(row, data);
      return row;
    },
  },
  paperOrder: {
    findMany: async (args?: { orderBy?: Array<Record<string, "asc" | "desc">> }) => {
      const rows = [...orders];
      for (const ob of args?.orderBy ?? []) {
        const [[field, dir]] = Object.entries(ob) as [["dateKey" | "createdAt", "asc" | "desc"]];
        rows.sort((a, b) => {
          const av = field === "createdAt" ? a.createdAt.getTime() : a[field];
          const bv = field === "createdAt" ? b.createdAt.getTime() : b[field];
          const cmp = av < bv ? -1 : av > bv ? 1 : 0;
          return dir === "asc" ? cmp : -cmp;
        });
      }
      return rows;
    },
    create: async ({ data }: { data: Omit<FakePaperOrder, "id" | "createdAt"> }) => {
      const row: FakePaperOrder = { id: `po-${++seq}`, createdAt: new Date(), ...data };
      orders.push(row);
      return row;
    },
    deleteMany: async () => {
      const count = orders.length;
      orders = [];
      return { count };
    },
  },
  liveStock: {
    findUnique: async ({ where }: { where: { ticker: string } }) =>
      liveStockRows.find((l) => l.ticker === where.ticker) ?? null,
    findMany: async (args?: { where?: { ticker?: { in: string[] } } }) => {
      const inList = args?.where?.ticker?.in;
      if (!inList) return liveStockRows;
      return liveStockRows.filter((l) => inList.includes(l.ticker));
    },
  },
  stockPricePoint: {
    findMany: async (args?: { where?: { ticker?: string }; orderBy?: { dateKey?: "asc" | "desc" }; take?: number }) => {
      let rows = pricePoints.filter((p) => !args?.where?.ticker || p.ticker === args.where.ticker);
      if (args?.orderBy?.dateKey === "desc") rows = [...rows].sort((a, b) => (a.dateKey < b.dateKey ? 1 : -1));
      else rows = [...rows].sort((a, b) => (a.dateKey < b.dateKey ? -1 : 1));
      if (typeof args?.take === "number") rows = rows.slice(0, args.take);
      return rows;
    },
  },
};

;(db as Record<string, unknown>).$transaction = async (arg: unknown, _opts?: unknown) => {
  if (typeof arg === "function") return (arg as (tx: unknown) => Promise<unknown>)(db);
  if (Array.isArray(arg)) return Promise.all(arg);
  throw new Error("fake $transaction: unsupported shape");
};

mock.module("@/lib/db", () => ({ db }));
mock.module(require.resolve("@/lib/db"), () => ({ db }));

const { readPaperTrading, placePaperOrder, resetPaperAccount } = (await import(
  require.resolve("../../src/lib/paper-trading-service") + "?iso=paper-trading-service-test"
)) as typeof import("../../src/lib/paper-trading-service");

const dayKey = (i: number): string => new Date(Date.parse("2024-01-01T00:00:00Z") + i * 86_400_000).toISOString().slice(0, 10);

beforeEach(() => {
  orders = [];
  accounts = [];
  liveStockRows = [];
  pricePoints = [];
  seq = 0;
});

describe("readPaperTrading — the fallback price is the LATEST stored close (v1.1.51 regression)", () => {
  test(">800 stored points: the fallback marks at the NEWEST close, not the 800th-oldest", async () => {
    pricePoints = Array.from({ length: 900 }, (_, i) => ({
      ticker: "STALE",
      dateKey: dayKey(i),
      close: 100 + i,
    }));
    liveStockRows = [{ ticker: "STALE", name: "Stale Price Ltd", price: null }];
    await placePaperOrder({ ticker: "STALE", side: "BUY", qty: 1, priceInr: 500 });

    const read = await readPaperTrading();
    const meta = read.tickers.find((t) => t.ticker === "STALE");
    expect(meta?.lastPriceInr).toBe(999);
    const priced = read.equity.pricedPositions.find((p) => p.ticker === "STALE");
    expect(priced?.lastPriceInr).toBe(999);
    expect(priced?.currentInr).toBe(999);
    expect(read.equity.unpricedTickers).toEqual([]);
  });

  test("fewer than 800 points: still the newest close (unchanged behavior for thin histories)", async () => {
    pricePoints = [
      { ticker: "THIN", dateKey: "2024-01-01", close: 100 },
      { ticker: "THIN", dateKey: "2024-02-01", close: 120 },
      { ticker: "THIN", dateKey: "2024-03-01", close: 111 },
    ];
    liveStockRows = [{ ticker: "THIN", name: "Thin History Ltd", price: null }];
    await placePaperOrder({ ticker: "THIN", side: "BUY", qty: 2, priceInr: 100 });

    const read = await readPaperTrading();
    expect(read.tickers.find((t) => t.ticker === "THIN")?.lastPriceInr).toBe(111);
  });

  test("no price rows at all → null-honest unpriced ticker (never a guessed mark)", async () => {
    liveStockRows = [{ ticker: "GHOST", name: "Ghost Ltd", price: null }];
    await placePaperOrder({ ticker: "GHOST", side: "BUY", qty: 1, priceInr: 100 });

    const read = await readPaperTrading();
    expect(read.tickers.find((t) => t.ticker === "GHOST")?.lastPriceInr).toBeNull();
    expect(read.equity.unpricedTickers).toContain("GHOST");
  });
});

describe("placePaperOrder — validation through the transactional path", () => {
  test("a valid buy fills and is replayed; the account reads back with reduced cash", async () => {
    const res = await placePaperOrder({ ticker: "tcs", side: "BUY", qty: 10, priceInr: 1000, note: "first buy" });
    expect(res.ok).toBe(true);
    expect(res.placed?.ticker).toBe("TCS");
    expect(res.placed?.qty).toBe(10);
    expect(res.read?.replay.cashInr).toBe(990_000);
    expect(res.read?.replay.orderCount).toBe(1);
    expect(orders).toHaveLength(1);
  });

  test("a spend beyond virtual cash is rejected with no order written (the route maps this to a 400)", async () => {
    await expect(placePaperOrder({ ticker: "TCS", side: "BUY", qty: 10_000, priceInr: 1000 })).rejects.toThrow(/cash/i);
    expect(orders).toHaveLength(0);
  });

  test("a sell beyond the open position is rejected with no order written", async () => {
    await placePaperOrder({ ticker: "TCS", side: "BUY", qty: 5, priceInr: 1000 });
    await expect(placePaperOrder({ ticker: "TCS", side: "SELL", qty: 6, priceInr: 1000 })).rejects.toThrow(/only 5/i);
    expect(orders).toHaveLength(1);
  });

  test("sequential orders see each other's writes (the tx re-reads the ledger)", async () => {
    await placePaperOrder({ ticker: "TCS", side: "BUY", qty: 5, priceInr: 1000 });
    await placePaperOrder({ ticker: "TCS", side: "SELL", qty: 5, priceInr: 1100 });
    await expect(placePaperOrder({ ticker: "TCS", side: "SELL", qty: 1, priceInr: 1100 })).rejects.toThrow(/holds only 0/i);
    const read = await readPaperTrading();
    expect(read.replay.realizedPnlInr).toBe(500);
    expect(read.replay.openQtyByTicker["TCS"] ?? 0).toBe(0);
  });
});

describe("resetPaperAccount — the atomic wipe", () => {
  test("clears every order, rewrites starting cash and reset marker; bounds enforced", async () => {
    await placePaperOrder({ ticker: "TCS", side: "BUY", qty: 5, priceInr: 1000 });
    const res = await resetPaperAccount(500_000);
    expect(res.ok).toBe(true);
    expect(orders).toHaveLength(0);
    expect(res.read?.replay.cashInr).toBe(500_000);
    expect(res.read?.replay.orderCount).toBe(0);

    const tooLow = await resetPaperAccount(999);
    expect(tooLow.ok).toBe(false);
    expect(tooLow.error).toContain("₹1,000");
  });
});
