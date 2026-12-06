import { beforeEach, describe, expect, mock, test } from "bun:test";

interface FakeHolding {
  id: string;
  portfolioId: string;
  companyId: string;
  allocationPct: number;
  purchasePrice: number;
  purchaseDate: string | null;
  quantity: number | null;
  thesis: string;
  createdAt: Date;
}
interface FakePortfolio {
  id: string;
  name: string;
  type: string;
  note: string | null;
  createdAt: Date;
}

const state: {
  seq: number;
  portfolios: FakePortfolio[];
  holdings: FakeHolding[];
  companies: Array<{ id: string; ticker: string; name: string }>;
} = { seq: 0, portfolios: [], holdings: [], companies: [] };

const db = {
  portfolio: {
    findFirst: async ({ where }: { where: { name: string } }) =>
      state.portfolios.find((p) => p.name === where.name) ?? null,
    create: async ({ data }: { data: Omit<FakePortfolio, "id" | "createdAt"> }) => {
      const p: FakePortfolio = { id: `pf-${++state.seq}`, createdAt: new Date(), ...data };
      state.portfolios.push(p);
      return p;
    },
  },
  holding: {
    findFirst: async ({ where }: { where: { portfolioId: string; companyId: string } }) =>
      state.holdings.find((h) => h.portfolioId === where.portfolioId && h.companyId === where.companyId) ?? null,
    create: async ({ data }: { data: Omit<FakeHolding, "id" | "createdAt"> }) => {
      const h: FakeHolding = { id: `hl-${++state.seq}`, createdAt: new Date(), ...data };
      state.holdings.push(h);
      return h;
    },
    update: async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
      const h = state.holdings.find((x) => x.id === where.id);
      if (!h) throw new Error("holding not found");
      Object.assign(h, data);
      return h;
    },
    findMany: async ({ where }: { where: { portfolioId: string } }) =>
      state.holdings.filter((h) => h.portfolioId === where.portfolioId),

    deleteMany: async ({ where }: { where: { portfolioId: string; company?: { ticker: { notIn: string[] } } } }) => {
      const before = state.holdings.length;
      const keepTickers = new Set(where.company?.ticker?.notIn ?? []);
      state.holdings = state.holdings.filter((h) => {
        if (h.portfolioId !== where.portfolioId) return true;
        const c = state.companies.find((x) => x.id === h.companyId);
        return keepTickers.has(c?.ticker ?? "");
      });
      return { count: before - state.holdings.length };
    },
  },
  company: {
    findUnique: async ({ where }: { where: { ticker: string } }) =>
      state.companies.find((c) => c.ticker === where.ticker) ?? null,
  },
};

;(db as Record<string, unknown>).$transaction = async (arg: unknown, _opts?: unknown) => {
  if (typeof arg === "function") return (arg as (tx: unknown) => Promise<unknown>)(db);
  if (Array.isArray(arg)) return Promise.all(arg);
  throw new Error("fake $transaction: unsupported shape");
};
mock.module("@/lib/db", () => ({ db }));
mock.module(require.resolve("@/lib/db"), () => ({ db }));

const realAnalytics = await import(
  require.resolve("../../src/lib/analytics-service") + "?iso=zerodha-import-test"
);
mock.module("@/lib/analytics-service", () => ({
  ...realAnalytics,
  getStockDetail: async () => null,
  getScreenerRows: async () => [],
  invalidateCache: () => undefined,
}));
mock.module(require.resolve("../../src/lib/analytics-service"), () => ({
  ...realAnalytics,
  getStockDetail: async () => null,
  getScreenerRows: async () => [],
  invalidateCache: () => undefined,
}));

for (const poisoned of [
  require.resolve("../../src/lib/analytics-service"),
  require.resolve("../../src/lib/portfolio-service"),
]) {
  if (require.cache[poisoned]) delete require.cache[poisoned];
}
const {
  importZerodhaCsv,
  ZerodhaCsvParseError,
  ZERODHA_IMPORT_PORTFOLIO_NAME,
  ZERODHA_IMPORT_PORTFOLIO_NOTE,
} = (await import(
  require.resolve("../../src/lib/portfolio-service") + "?iso=zerodha-import-test"
)) as typeof import("../../src/lib/portfolio-service");

beforeEach(() => {
  state.seq = 0;
  state.portfolios = [];
  state.holdings = [];
  state.companies = [
    { id: "c-1", ticker: "RELIANCE", name: "Reliance Industries" },
    { id: "c-2", ticker: "TCS", name: "Tata Consultancy Services" },
    { id: "c-3", ticker: "ITC", name: "ITC Limited" },
    { id: "c-4", ticker: "INFY", name: "Infosys" },
  ];
});

const ZERODHA_CSV = `Symbol,ISIN,Quantity,Avg. cost,LTP,Current value,P&L,P&L %
RELIANCE,INE002A01018,10,1298.60,1410.20,14102.00,1116.00,8.59
TCS,INE467A01024,5,3900.10,4050.00,20250.00,749.50,3.84
ITC,INE154A01025,100,412.00,415.90,41590.00,390.00,0.95`;

const ZERODHA_CSV_AVERAGE_COST = `Symbol,ISIN,Quantity,Average cost,LTP
RELIANCE,INE002A01018,10,1298.60,1410.20
INFY,INE009A01021,20,1500.00,1520.00`;

const CSV_WITH_EDGE_ROWS = `Symbol,ISIN,Quantity,Avg. cost,LTP
RELIANCE,INE002A01018,10,1298.60,1410.20
ITC-EQ-BE,INE154A01025,100,412.00,415.90
,,,,,
Note: This is a computer generated statement and does not require a signature.,,,,
For any discrepancies please email us at support@zerodha.com,,,,
Total,,,,
UNKNOWNPENNYSTOCK,INE123A01099,5,9.50,9.80
NOCOST,INE999A01099,10,,
ZEROQTY,INE999A01098,0,100.00,101.00
NEGGQTY,INE999A01097,-5,100.00,101.00`;

describe("importZerodhaCsv — basic import", () => {
  test("creates the Imported (Zerodha) portfolio lazily and maps every row", async () => {
    const res = await importZerodhaCsv(ZERODHA_CSV);
    expect(res.added).toBe(3);
    expect(res.updated).toBe(0);
    expect(res.skipped).toBe(0);
    expect(res.tickers).toEqual(["RELIANCE", "TCS", "ITC"]);
    expect(res.portfolioId).toBeTruthy();
    expect(state.portfolios).toHaveLength(1);
    const pf = state.portfolios[0]!;
    expect(pf.name).toBe(ZERODHA_IMPORT_PORTFOLIO_NAME);
    expect(pf.name).toBe("Imported (Zerodha)");
    expect(pf.type).toBe("imported");
    expect(pf.note).toBe(ZERODHA_IMPORT_PORTFOLIO_NOTE);
    expect(pf.note).toContain("not a research thesis");
  });

  test("holdings carry quantity + average cost, an honest import thesis, and NO purchase date", async () => {
    await importZerodhaCsv(ZERODHA_CSV);
    const ril = state.holdings.find((h) => h.companyId === "c-1")!;
    expect(ril.quantity).toBe(10);
    expect(ril.purchasePrice).toBeCloseTo(1298.6, 6);
    expect(ril.purchaseDate).toBeNull();
    expect(ril.thesis).toContain("Zerodha");
    expect(ril.thesis).toContain("not a research thesis");
    expect(ril.thesis.length).toBeGreaterThanOrEqual(20);
  });

  test("allocation is recomputed value-weighted across the whole import", async () => {
    await importZerodhaCsv(ZERODHA_CSV);

    const ril = state.holdings.find((h) => h.companyId === "c-1")!;
    const tcs = state.holdings.find((h) => h.companyId === "c-2")!;
    const itc = state.holdings.find((h) => h.companyId === "c-3")!;
    expect(ril.allocationPct).toBeCloseTo(17.6, 6);
    expect(tcs.allocationPct).toBeCloseTo(26.5, 6);
    expect(itc.allocationPct).toBeCloseTo(55.9, 6);
    const sum = ril.allocationPct + tcs.allocationPct + itc.allocationPct;
    expect(sum).toBeCloseTo(100, 6);
  });

  test("'Average cost' header variant parses identically", async () => {
    const res = await importZerodhaCsv(ZERODHA_CSV_AVERAGE_COST);
    expect(res.added).toBe(2);
    expect(res.tickers).toEqual(["RELIANCE", "INFY"]);
    const infy = state.holdings.find((h) => h.companyId === "c-4")!;
    expect(infy.quantity).toBe(20);
    expect(infy.purchasePrice).toBe(1500);
  });

  test("quoted CSV fields with ₹ and thousand separators parse", async () => {
    const csv = `"Symbol","ISIN","Quantity","Avg. cost","LTP"\n"RELIANCE","INE002A01018","10","₹1,298.60","1,410.20"`;
    const res = await importZerodhaCsv(csv);
    expect(res.added).toBe(1);
    expect(state.holdings[0]!.purchasePrice).toBeCloseTo(1298.6, 6);
  });

  test("a BOM-prefixed file parses (Excel exports)", async () => {
    const res = await importZerodhaCsv("\uFEFF" + ZERODHA_CSV);
    expect(res.added).toBe(3);
  });
});

describe("importZerodhaCsv — edge rows and honest skips", () => {
  test("segment suffixes stripped; footer rows ignored; data rows skipped WITH reasons", async () => {
    const res = await importZerodhaCsv(CSV_WITH_EDGE_ROWS);
    expect(res.tickers).toEqual(["RELIANCE", "ITC"]);
    expect(res.added).toBe(2);
    expect(res.skipped).toBe(5);
    const reasons = Object.fromEntries(res.skippedRows.map((s) => [s.symbol, s.reason]));
    expect(reasons["UNKNOWNPENNYSTOCK"]).toContain("not in the research universe");
    expect(reasons["NOCOST"]).toContain("average cost");
    expect(reasons["ZEROQTY"]).toContain("zero or negative quantity");
    expect(reasons["NEGGQTY"]).toContain("zero or negative quantity");
    expect(reasons["TOTAL"]).toContain("quantity");

    expect(res.skippedRows).toHaveLength(5);
    expect(res.skippedRows.map((s) => s.symbol)).not.toContain("Note: This is a computer generated statement and does not require a signature.");
  });

  test("missing quantity is skipped with its own reason", async () => {
    const csv = `Symbol,Quantity,Avg. cost
RELIANCE,,1298.60`;
    const res = await importZerodhaCsv(csv);
    expect(res.added).toBe(0);
    expect(res.skippedRows[0]!.reason).toContain("quantity");
  });

  test("an unparseable body (no Symbol column) throws the honest parse error", async () => {
    await expect(importZerodhaCsv("hello world\nthis is not a csv")).rejects.toThrow(ZerodhaCsvParseError);
    await expect(importZerodhaCsv("")).rejects.toThrow("no rows with a Symbol column found");
    await expect(importZerodhaCsv("ISIN,Quantity\nINE002A01018,10")).rejects.toThrow("no rows with a Symbol column");
  });

  test("an all-skipped import creates NO portfolio (nothing to hold)", async () => {
    const res = await importZerodhaCsv(`Symbol,Quantity,Avg. cost
GHOSTTICKER,10,100.00`);
    expect(res.portfolioId).toBeNull();
    expect(res.added).toBe(0);
    expect(res.skipped).toBe(1);
    expect(state.portfolios).toHaveLength(0);
    expect(state.holdings).toHaveLength(0);
  });
});

describe("importZerodhaCsv — upsert semantics", () => {
  test("re-importing the same file updates instead of duplicating", async () => {
    await importZerodhaCsv(ZERODHA_CSV);
    const res2 = await importZerodhaCsv(ZERODHA_CSV);
    expect(res2.added).toBe(0);
    expect(res2.updated).toBe(3);
    expect(res2.skipped).toBe(0);
    expect(res2.removed).toBe(0);
    expect(state.holdings).toHaveLength(3);
    expect(state.portfolios).toHaveLength(1);
    expect(res2.portfolioId).toBe(state.portfolios[0]!.id);
  });

  test("changed quantity/price are refreshed on re-import", async () => {
    await importZerodhaCsv(ZERODHA_CSV);
    const res2 = await importZerodhaCsv(`Symbol,Quantity,Avg. cost
RELIANCE,50,1100.00`);
    const ril = state.holdings.find((h) => h.companyId === "c-1")!;
    expect(ril.quantity).toBe(50);
    expect(ril.purchasePrice).toBe(1100);

    expect(res2.removed).toBe(2);
    expect(state.holdings).toHaveLength(1);
  });

  test("v4.16.2: two rows for the SAME company in one file MERGE (quantity summed, cost quantity-weighted)", async () => {
    const res = await importZerodhaCsv(`Symbol,Quantity,Avg. cost
RELIANCE,10,100.00
RELIANCE,20,200.00`);
    expect(res.added).toBe(1);
    expect(res.updated).toBe(0);
    expect(res.tickers).toEqual(["RELIANCE"]);
    const ril = state.holdings.find((h) => h.companyId === "c-1")!;
    expect(ril.quantity).toBe(30);
    expect(ril.purchasePrice).toBeCloseTo(166.6667, 3);
  });

  test("allocations are recomputed when the snapshot grows", async () => {
    await importZerodhaCsv(`Symbol,Quantity,Avg. cost
RELIANCE,10,100.00`);
    let ril = state.holdings.find((h) => h.companyId === "c-1")!;
    expect(ril.allocationPct).toBe(100);
    await importZerodhaCsv(`Symbol,Quantity,Avg. cost
RELIANCE,10,100.00
TCS,10,100.00`);
    ril = state.holdings.find((h) => h.companyId === "c-1")!;
    const tcs = state.holdings.find((h) => h.companyId === "c-2")!;
    expect(ril.allocationPct).toBe(50);
    expect(tcs.allocationPct).toBe(50);
  });

  test("v4.16.2: holdings ABSENT from a new file are removed (the file is the broker's current state)", async () => {
    await importZerodhaCsv(ZERODHA_CSV);
    const res2 = await importZerodhaCsv(`Symbol,Quantity,Avg. cost
TCS,5,3900.10`);
    expect(res2.removed).toBe(2);
    expect(state.holdings).toHaveLength(1);
    expect(state.holdings[0]!.companyId).toBe("c-2");
    const tcs = state.holdings.find((h) => h.companyId === "c-2")!;
    expect(tcs.quantity).toBe(5);
    expect(tcs.purchasePrice).toBeCloseTo(3900.1, 6);
  });

  test("v4.16.2: an ALL-SKIPPED file after a successful import never wipes the portfolio (failed read ≠ sold)", async () => {
    await importZerodhaCsv(ZERODHA_CSV);
    const res2 = await importZerodhaCsv(`Symbol,Quantity,Avg. cost
GHOSTTICKER,10,100.00`);
    expect(res2.skipped).toBe(1);
    expect(res2.removed).toBe(0);
    expect(state.holdings).toHaveLength(3);
  });
});

void mock;
