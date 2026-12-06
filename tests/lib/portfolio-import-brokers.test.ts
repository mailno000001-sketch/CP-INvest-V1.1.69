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
  companies: Array<{ id: string; ticker: string; name: string; marketCapCr: number | null }>;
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

    findMany: async (_args?: { select?: Record<string, boolean> }) => state.companies,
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
  require.resolve("../../src/lib/analytics-service") + "?iso=portfolio-import-brokers-test"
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
  importHoldingsCsv,
  importZerodhaCsv,
  detectBrokerFromCsv,
  ZerodhaCsvParseError,
  ZERODHA_IMPORT_PORTFOLIO_NAME,
  DHAN_IMPORT_PORTFOLIO_NAME,
  GROWW_IMPORT_PORTFOLIO_NAME,
} = (await import(
  require.resolve("../../src/lib/portfolio-service") + "?iso=portfolio-import-brokers-test"
)) as typeof import("../../src/lib/portfolio-service");
import type { ImportBrokerOrAuto } from "../../src/lib/portfolio-service";

beforeEach(() => {
  state.seq = 0;
  state.portfolios = [];
  state.holdings = [];
  state.companies = [
    { id: "c-1", ticker: "RELIANCE", name: "Reliance Industries Limited", marketCapCr: 1772077 },
    { id: "c-2", ticker: "TCS", name: "Tata Consultancy Services Limited", marketCapCr: 821305 },
    { id: "c-3", ticker: "ITC", name: "ITC Limited", marketCapCr: 330159 },
    { id: "c-4", ticker: "INFY", name: "Infosys Limited", marketCapCr: 440470 },
    { id: "c-5", ticker: "TATAMOTORS", name: "Tata Motors", marketCapCr: 200000 },
    { id: "c-6", ticker: "WIPRO", name: "Wipro", marketCapCr: 300000 },
  ];
});

const ZERODHA_CSV = `Symbol,ISIN,Quantity,Avg. cost,LTP,Current value,P&L,P&L %
RELIANCE,INE002A01018,10,1298.60,1410.20,14102.00,1116.00,8.59
TCS,INE467A01024,5,3900.10,4050.00,20250.00,749.50,3.84`;

const DHAN_CSV = `Holdings as on 26-Sep-2026 10:30:00,,,,,,,,,
Trading Symbol,Stock,ISIN,Qty,Avg. Cost,Current Value,Net P&L
RELIANCE,Reliance Industries Limited,INE002A01018,10,1298.60,14102.00,1116.00
TCS,Tata Consultancy Services Limited,INE467A01024,5,"₹3,900.10",20250.00,749.50
GHOSTTICKER,Ghost Industries,INE123A01099,5,9.50,49.00,1.00`;

const DHAN_CSV_NO_TRADING_SYMBOL = `Stock,ISIN,Qty,Avg. Cost
RELIANCE,INE002A01018,10,1298.60
INFY,INE009A01021,20,1500.00`;

const GROWW_CSV = `Stock,Quantity,Average Price,Invested Amount,Current Value,P&L,P&L %,ISIN
Reliance Industries,10,1298.60,12986.00,14102.00,1116.00,8.59,INE002A01018
Tata Consultancy Services Ltd.,5,3900.10,19500.50,20250.00,749.50,3.84,INE467A01024
Infosys Limited,20,1500.00,30000.00,30400.00,400.00,1.33,INE009A01021
Unknown Company XYZ,5,100.00,500.00,505.00,5.00,1.00,INE999A99999
For any discrepancies please email support@groww.com,,`;

describe("detectBrokerFromCsv — header scoring and tie-breaks", () => {
  test("a Zerodha Console header is detected (3-way alias tie → Zerodha, the legacy default)", () => {
    expect(detectBrokerFromCsv(ZERODHA_CSV)).toBe("zerodha");
    expect(detectBrokerFromCsv(`Symbol,ISIN,Quantity,Avg. cost,LTP,Current value,P&L,P&L %`)).toBe("zerodha");
  });

  test("'Equity Symbol' (the Zerodha equity-only variant) is detected", () => {
    expect(detectBrokerFromCsv(`Equity Symbol,ISIN,Quantity,Average cost,LTP\nRELIANCE,INE002A01018,10,1298.60,1410.20`)).toBe("zerodha");
  });

  test("a Dhan header is detected — including after a 'Holdings as on …' preamble row", () => {
    expect(detectBrokerFromCsv(DHAN_CSV)).toBe("dhan");
    expect(detectBrokerFromCsv(`Trading Symbol,Stock,ISIN,Qty,Avg. Cost\nRELIANCE,INE002A01018,10,1298.60`)).toBe("dhan");
  });

  test("a Groww header is detected (Invested Amount is the Dhan/Groww discriminator)", () => {
    expect(detectBrokerFromCsv(GROWW_CSV)).toBe("groww");
    expect(
      detectBrokerFromCsv(`Stock,Quantity,Average Price,Invested Amount,Current Value,P&L\nReliance Industries,10,1298.60,12986.00,14102.00,1116.00`),
    ).toBe("groww");
  });

  test("ambiguous Stock/Qty/Avg Cost (Dhan ≡ Groww, no Zerodha symbol column) ties → Dhan before Groww", () => {
    expect(detectBrokerFromCsv(`Stock,Qty,Avg Cost\nRELIANCE,10,1298.60`)).toBe("dhan");
  });

  test("unknown formats return null (honest — never a guess)", () => {
    expect(detectBrokerFromCsv("hello world\nthis is not a csv")).toBeNull();
    expect(detectBrokerFromCsv("")).toBeNull();
    expect(detectBrokerFromCsv("ISIN,Quantity\nINE002A01018,10")).toBeNull();
    expect(detectBrokerFromCsv("a,b,c\n1,2,3")).toBeNull();
  });
});

describe("importHoldingsCsv — Dhan", () => {
  test("preamble row skipped, Trading Symbol preferred, ₹/commas parsed, per-broker portfolio created", async () => {
    const res = await importHoldingsCsv(DHAN_CSV);
    expect(res.detectedBroker).toBe("dhan");
    expect(res.added).toBe(2);
    expect(res.updated).toBe(0);
    expect(res.skipped).toBe(1);
    expect(res.rowsRead).toBe(3);
    expect(res.tickers).toEqual(["RELIANCE", "TCS"]);
    expect(state.portfolios).toHaveLength(1);
    const pf = state.portfolios[0]!;
    expect(pf.name).toBe(DHAN_IMPORT_PORTFOLIO_NAME);
    expect(pf.name).toBe("Imported (Dhan)");
    expect(pf.type).toBe("imported");
    const tcs = state.holdings.find((h) => h.companyId === "c-2")!;
    expect(tcs.quantity).toBe(5);
    expect(tcs.purchasePrice).toBeCloseTo(3900.1, 6);
    expect(tcs.purchaseDate).toBeNull();
    expect(tcs.thesis).toContain("Dhan");
    expect(tcs.thesis).toContain("not a research thesis");
    expect(res.skippedRows[0]!.symbol).toBe("GHOSTTICKER");
    expect(res.skippedRows[0]!.reason).toContain("not in the research universe");
  });

  test("value-weighted allocation across the Dhan import", async () => {
    await importHoldingsCsv(DHAN_CSV);

    const ril = state.holdings.find((h) => h.companyId === "c-1")!;
    const tcs = state.holdings.find((h) => h.companyId === "c-2")!;
    expect(ril.allocationPct).toBeCloseTo(40, 6);
    expect(tcs.allocationPct).toBeCloseTo(60, 6);
    expect(ril.allocationPct + tcs.allocationPct).toBeCloseTo(100, 6);
  });

  test("without a Trading Symbol column the first scrip column (Stock) resolves tickers", async () => {
    const res = await importHoldingsCsv(DHAN_CSV_NO_TRADING_SYMBOL);
    expect(res.detectedBroker).toBe("dhan");
    expect(res.added).toBe(2);
    expect(res.tickers).toEqual(["RELIANCE", "INFY"]);
  });

  test("Dhan Stock display-name cells resolve through the company-name index", async () => {
    const res = await importHoldingsCsv(`Stock,ISIN,Qty,Avg. Cost
Reliance Industries Limited,INE002A01018,10,1298.60
Wipro Enterprises,INE669A01021,5,300.00`);
    expect(res.detectedBroker).toBe("dhan");
    expect(res.added).toBe(2);
    expect(res.tickers).toEqual(["RELIANCE", "WIPRO"]);
    expect(state.holdings.find((h) => h.companyId === "c-1")).toBeTruthy();
    expect(state.holdings.find((h) => h.companyId === "c-6")).toBeTruthy();
  });

  test("re-import upserts into the SAME 'Imported (Dhan)' portfolio (never duplicates)", async () => {
    const res1 = await importHoldingsCsv(DHAN_CSV);
    const res2 = await importHoldingsCsv(DHAN_CSV);
    expect(res2.added).toBe(0);
    expect(res2.updated).toBe(2);
    expect(state.holdings).toHaveLength(2);
    expect(state.portfolios).toHaveLength(1);
    expect(res2.portfolioId).toBe(res1.portfolioId);
  });

  test("explicit broker='dhan' works without relying on detection", async () => {
    const res = await importHoldingsCsv(DHAN_CSV, "dhan");
    expect(res.detectedBroker).toBe("dhan");
    expect(res.added).toBe(2);
  });
});

describe("importHoldingsCsv — Groww", () => {
  test("company-NAME cells resolve (exact normalized name, 'Ltd.' stripped); unresolvable skipped WITH reason; prose ignored", async () => {
    const res = await importHoldingsCsv(GROWW_CSV);
    expect(res.detectedBroker).toBe("groww");
    expect(res.added).toBe(3);
    expect(res.updated).toBe(0);
    expect(res.skipped).toBe(1);
    expect(res.rowsRead).toBe(4);
    expect(res.tickers).toEqual(["RELIANCE", "TCS", "INFY"]);
    expect(state.portfolios).toHaveLength(1);
    expect(state.portfolios[0]!.name).toBe(GROWW_IMPORT_PORTFOLIO_NAME);
    expect(state.portfolios[0]!.name).toBe("Imported (Groww)");
    const infy = state.holdings.find((h) => h.companyId === "c-4")!;
    expect(infy.quantity).toBe(20);
    expect(infy.purchasePrice).toBe(1500);
    expect(infy.purchaseDate).toBeNull();
    expect(infy.thesis).toContain("Groww");
    expect(res.skippedRows).toHaveLength(1);
    expect(res.skippedRows[0]!.symbol).toBe("Unknown Company XYZ");
    expect(res.skippedRows[0]!.reason).toContain("not found in the research universe");
  });

  test("a real Symbol column beats the display-name column (alias priority)", async () => {
    const res = await importHoldingsCsv(`Stock,Symbol,Quantity,Average Price,Invested Amount
Reliance Industries,ITC,100,412.00,41200.00`);
    expect(res.detectedBroker).toBe("groww");
    expect(res.tickers).toEqual(["ITC"]);
    expect(state.holdings.find((h) => h.companyId === "c-3")).toBeTruthy();
    expect(state.holdings).toHaveLength(1);
  });

  test("first-word fallback picks the most prominent (highest market cap) match", async () => {

    const res = await importHoldingsCsv(`Stock,Quantity,Average Price,Invested Amount
Tata Chemicals,10,500.00,5000.00`);
    expect(res.tickers).toEqual(["TCS"]);
    expect(state.holdings.find((h) => h.companyId === "c-2")).toBeTruthy();
  });

  test("a single-word display name that is not a ticker is skipped WITH its reason (never guessed)", async () => {
    const res = await importHoldingsCsv(`Stock,Quantity,Average Price,Invested Amount
Ultratech,10,1000.00,10000.00`);
    expect(res.added).toBe(0);
    expect(res.skipped).toBe(1);
    expect(res.skippedRows[0]!.symbol).toBe("ULTRATECH");
    expect(res.skippedRows[0]!.reason).toContain("not in the research universe");
    expect(state.portfolios).toHaveLength(0);
  });

  test("explicit broker='groww' parses without detection", async () => {
    const res = await importHoldingsCsv(GROWW_CSV, "groww");
    expect(res.detectedBroker).toBe("groww");
    expect(res.added).toBe(3);
  });
});

describe("importHoldingsCsv — auto mode, honest errors, wrapper compat", () => {
  test("auto-detect picks each broker from the header row alone", async () => {
    expect((await importHoldingsCsv(ZERODHA_CSV)).detectedBroker).toBe("zerodha");
    expect((await importHoldingsCsv(DHAN_CSV)).detectedBroker).toBe("dhan");
    expect((await importHoldingsCsv(GROWW_CSV)).detectedBroker).toBe("groww");
  });

  test("each broker gets its OWN portfolio (never merged)", async () => {
    await importHoldingsCsv(ZERODHA_CSV);
    await importHoldingsCsv(DHAN_CSV_NO_TRADING_SYMBOL);
    await importHoldingsCsv(GROWW_CSV);
    expect(state.portfolios.map((p) => p.name).sort()).toEqual([
      "Imported (Dhan)",
      "Imported (Groww)",
      "Imported (Zerodha)",
    ]);
  });

  test("unknown format in auto mode throws the honest parse error", async () => {
    await expect(importHoldingsCsv("hello world\nthis is not a csv", "auto")).rejects.toThrow(ZerodhaCsvParseError);
    await expect(importHoldingsCsv("", "auto")).rejects.toThrow(/unrecognized holdings CSV/i);
    await expect(importHoldingsCsv("ISIN,Quantity\nINE002A01018,10", "auto")).rejects.toThrow(/unrecognized/i);
  });

  test("forcing the WRONG broker fails honestly with that broker's message", async () => {

    await expect(importHoldingsCsv(GROWW_CSV, "zerodha")).rejects.toThrow("no rows with a Symbol column found");

    await expect(importHoldingsCsv(`Equity Symbol,Quantity,Avg. cost\nRELIANCE,10,1298.60`, "groww")).rejects.toThrow(
      /Groww holdings columns/i,
    );
    await expect(importHoldingsCsv(`Name,Quantity,Average Price\nSome Co,10,100`, "dhan")).rejects.toThrow(
      /Dhan holdings columns/i,
    );
  });

  test("an unknown broker id is rejected (defensive runtime guard)", async () => {
    await expect(importHoldingsCsv(ZERODHA_CSV, "upstox" as ImportBrokerOrAuto)).rejects.toThrow(
      /unknown broker "upstox"/i,
    );
  });

  test("importZerodhaCsv stays the broker='zerodha' wrapper (legacy name, message, defaults)", async () => {
    const res = await importZerodhaCsv(ZERODHA_CSV);
    expect(res.detectedBroker).toBe("zerodha");
    expect(res.rowsRead).toBe(2);
    expect(res.added).toBe(2);
    expect(state.portfolios[0]!.name).toBe(ZERODHA_IMPORT_PORTFOLIO_NAME);
    expect(state.portfolios[0]!.name).toBe("Imported (Zerodha)");

    await expect(importZerodhaCsv("")).rejects.toThrow("no rows with a Symbol column found");
    await expect(importZerodhaCsv("ISIN,Quantity\nINE002A01018,10")).rejects.toThrow(ZerodhaCsvParseError);
  });
});

void mock;
