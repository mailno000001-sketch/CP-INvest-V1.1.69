import { beforeEach, describe, expect, mock, test } from "bun:test";
import type { TableData } from "../../src/lib/market-data/screener";

interface FakeBsRow {
  id: string;
  ticker: string;
  fy: number;
  quarter: number;
  periodLabel: string;
  periodEndKey: string;
  shareCapitalCr: number | null;
  reservesCr: number | null;
  borrowingsCr: number | null;
  otherLiabilitiesCr: number | null;
  totalLiabilitiesCr: number | null;
  fixedAssetsCr: number | null;
  cwipCr: number | null;
  investmentsCr: number | null;
  otherAssetsCr: number | null;
  totalAssetsCr: number | null;
  cashFromOpsCr: number | null;
  cashFromInvestingCr: number | null;
  cashFromFinancingCr: number | null;
  netCashFlowCr: number | null;
  freeCashFlowCr: number | null;
  [key: string]: unknown;
}

const state: {
  seq: number;
  rows: FakeBsRow[];
  upserts: Array<Record<string, unknown>>;
  updates: Array<{ id: string; data: Record<string, unknown> }>;
  failFindMany: boolean;
  failWrite: boolean;
} = { seq: 0, rows: [], upserts: [], updates: [], failFindMany: false, failWrite: false };

const db = {
  quarterlyBalanceSheetRow: {
    findMany: async ({ where }: { where?: { ticker?: string } }) => {
      if (state.failFindMany) throw new Error("simulated balance-sheet-table failure");
      return state.rows
        .filter((r) => !where?.ticker || r.ticker === where.ticker)
        .map((r) => ({ ...r }));
    },
    upsert: async ({
      where,
      create,
    }: {
      where: { ticker_periodEndKey: { ticker: string; periodEndKey: string } };
      create: Record<string, unknown>;
    }) => {
      if (state.failWrite) throw new Error("simulated upsert failure");
      state.upserts.push({ where, create });
      const row = {
        id: `bs-${++state.seq}`,
        ticker: where.ticker_periodEndKey.ticker,
        periodEndKey: where.ticker_periodEndKey.periodEndKey,
        ...create,
      } as FakeBsRow;
      state.rows.push(row);
      return row;
    },
    update: async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
      if (state.failWrite) throw new Error("simulated update failure");
      state.updates.push({ id: where.id, data: { ...data } });
      const row = state.rows.find((r) => r.id === where.id);
      if (row) Object.assign(row, data);
      return row;
    },
  },
};

mock.module("@/lib/db", () => ({ db }));

mock.module(require.resolve("@/lib/db"), () => ({ db }));

let screenerPages: Record<string, { balanceSheet: TableData; cashFlow: TableData; variant?: "consolidated" | "standalone" }> = {};
let screenerCalls: string[] = [];

const screenerMock = {
  getScreenerData: async (ticker: string) => {
    const t = ticker.trim().toUpperCase();
    screenerCalls.push(t);
    const page = screenerPages[t];
    if (!page) throw new Error(`screener.in page unavailable for ${t}`);
    return {
      ticker: t,
      name: t,
      url: `https://www.screener.in/company/${t}/`,
      variant: page.variant ?? "consolidated",
      companyId: 2726,
      about: null,
      website: null,
      nseCode: t,
      bseCode: null,
      ratios: {},
      quarterly: { headers: [], rows: [] },
      profitLoss: { headers: [], rows: [] },
      balanceSheet: page.balanceSheet,
      cashFlow: page.cashFlow,
      ratiosTable: { headers: [], rows: [] },
      shareholding: null,
      peers: [],
      documents: [],
      fetchedAt: new Date().toISOString(),
    };
  },
};

const Q = "?iso=quarterly-balancesheet-test";
const realScreener = (await import(
  require.resolve("../../src/lib/market-data/screener") + Q
)) as typeof import("../../src/lib/market-data/screener");

mock.module("@/lib/market-data/screener", () => ({
  ...realScreener,
  getScreenerData: screenerMock.getScreenerData,
  __esModule: true,
}));
mock.module(require.resolve("../../src/lib/market-data/screener"), () => ({
  ...realScreener,
  getScreenerData: screenerMock.getScreenerData,
  __esModule: true,
}));

const SUT_PATH = require.resolve("../../src/lib/market-data/quarterly-balancesheet");
const SUT_FRESH = SUT_PATH + "?iso=quarterly-balancesheet-test";
if (require.cache[SUT_PATH]) delete require.cache[SUT_PATH];
const SUT = (await import(SUT_FRESH)) as typeof import("../../src/lib/market-data/quarterly-balancesheet");

beforeEach(() => {
  state.seq = 0;
  state.rows = [];
  state.upserts = [];
  state.updates = [];
  state.failFindMany = false;
  state.failWrite = false;
  screenerPages = {};
  screenerCalls = [];
});

function relianceTables(): { balanceSheet: TableData; cashFlow: TableData } {
  return {
    balanceSheet: {
      headers: ["Mar 2024", "Mar 2025", "Mar 2026", "Sep 2026"],
      rows: [
        { label: "Equity Capital", values: [13532, 13532, 13532, 13532] },
        { label: "Reserves", values: [690000, 740000, 800000, 825000] },
        { label: "Borrowings", values: [123400, 120000, 118000, 121500] },
        { label: "Other Liabilities", values: [310000, 330000, 345000, null] },
        { label: "Total Liabilities", values: [1036000, 1090000, 1140000, null] },
        { label: "Fixed Assets", values: [420000, 440000, 455000, 460000] },
        { label: "CWIP", values: [12000, 15000, 9000, 8000] },
        { label: "Investments", values: [230000, 250000, 265000, 270000] },
        { label: "Other Assets", values: [100000, 110000, 118000, 122000] },
        { label: "Total Assets", values: [1036000, 1090000, 1140000, 1155000] },
      ],
    },
    cashFlow: {
      headers: ["Mar 2024", "Mar 2025", "Mar 2026"],
      rows: [
        { label: "Cash from Operating Activity", values: [158000, 165000, 175000] },
        { label: "Cash from Investing Activity", values: [-89000, -95000, -102000] },
        { label: "Cash from Financing Activity", values: [-60000, -55000, -58000] },
        { label: "Net Cash Flow", values: [9000, 15000, 15000] },
        { label: "Free Cash Flow", values: [112000, 118000, 128000] },
      ],
    },
  };
}

function aliasTables(): { balanceSheet: TableData; cashFlow: TableData } {
  return {
    balanceSheet: {
      headers: ["Mar 2025", "Dec 2025", "TTM"],
      rows: [
        { label: "Share Capital", values: [10, 10, 0] },
        { label: "Reserves and Surplus", values: [500, 520, 0] },
        { label: "Total Borrowings", values: [80, 75, 0] },
        { label: "Total Equity and Liabilities", values: [590, 605, 0] },
        { label: "Net Fixed Assets", values: [200, 210, 0] },
        { label: "Capital Work in Progress", values: [20, 15, 0] },
        { label: "Other Assets", values: [null, null, null] },
        { label: "Total Assets", values: [590, 605, 0] },
      ],
    },

    cashFlow: { headers: [], rows: [] },
  };
}

describe("parseQuarterlyBalanceSheet — the live-probed tables (PURE)", () => {
  test("the annual ladder + the trailing Sep 2026 quarter snapshot parse with the P&L legs' FY mapping; the CF legs join BY LABEL", () => {
    const { balanceSheet, cashFlow } = relianceTables();
    const r = SUT.parseQuarterlyBalanceSheet(balanceSheet, cashFlow);
    expect(r.length).toBe(4);
    const byKey = new Map(r.map((x) => [x.periodEndKey, x]));
    const mar24 = byKey.get("2024-03-31")!;
    expect(mar24.fy).toBe(2024);
    expect(mar24.quarter).toBe(4);
    expect(mar24.periodLabel).toBe("Mar 2024");
    expect(mar24.shareCapitalCr).toBeCloseTo(13532, 6);
    expect(mar24.borrowingsCr).toBeCloseTo(123400, 6);
    expect(mar24.totalAssetsCr).toBeCloseTo(1036000, 6);
    expect(mar24.cashFromOpsCr).toBeCloseTo(158000, 6);
    expect(mar24.cashFromInvestingCr).toBeCloseTo(-89000, 6);
    expect(mar24.freeCashFlowCr).toBeCloseTo(112000, 6);
    const sep26 = byKey.get("2026-09-30")!;
    expect(sep26.fy).toBe(2027);
    expect(sep26.quarter).toBe(2);
    expect(sep26.totalAssetsCr).toBeCloseTo(1155000, 6);
    expect(sep26.cashFromOpsCr).toBeNull();
    expect(sep26.netCashFlowCr).toBeNull();
    expect(sep26.otherLiabilitiesCr).toBeNull();
  });

  test("the documented label aliases answer; a TTM column is excluded; an all-null column is skipped (never stored as noise)", () => {
    const { balanceSheet, cashFlow } = aliasTables();
    const r = SUT.parseQuarterlyBalanceSheet(balanceSheet, cashFlow);
    expect(r.length).toBe(2);
    const mar25 = r.find((x) => x.periodEndKey === "2025-03-31")!;
    expect(mar25.shareCapitalCr).toBe(10);
    expect(mar25.reservesCr).toBe(500);
    expect(mar25.borrowingsCr).toBe(80);
    expect(mar25.totalLiabilitiesCr).toBe(590);
    expect(mar25.fixedAssetsCr).toBe(200);
    expect(mar25.cwipCr).toBe(20);
    const dec25 = r.find((x) => x.periodEndKey === "2025-12-31")!;
    expect(dec25.fy).toBe(2026);
    expect(dec25.quarter).toBe(3);
    expect(dec25.otherAssetsCr).toBeNull();
  });

  test("empty tables and missing rows parse to [] — never a throw, never an invented row", () => {
    expect(SUT.parseQuarterlyBalanceSheet({ headers: [], rows: [] }, { headers: [], rows: [] })).toEqual([]);
    expect(SUT.parseQuarterlyBalanceSheet({ headers: ["Mar 2026"], rows: [] }, { headers: [], rows: [] })).toEqual([]);

    const r = SUT.parseQuarterlyBalanceSheet(
      { headers: ["Mar 2026"], rows: [{ label: "Total Assets", values: [null] }] },
      { headers: [], rows: [] },
    );
    expect(r).toEqual([]);
  });
});

describe("persistQuarterlyBalanceSheet — the house merge convention (offline db)", () => {
  test("fresh rows insert; a fresh NON-NULL value refreshes the stored one; identical values write nothing", async () => {
    const { balanceSheet, cashFlow } = relianceTables();
    const rows = SUT.parseQuarterlyBalanceSheet(balanceSheet, cashFlow);
    const first = await SUT.persistQuarterlyBalanceSheet("RELIANCE", rows);
    expect(first.ok).toBe(true);
    expect(first.written).toBe(4);
    expect(first.updated).toBe(0);

    const second = await SUT.persistQuarterlyBalanceSheet("RELIANCE", rows);
    expect(second.written).toBe(0);
    expect(second.updated).toBe(0);
    expect(second.unchanged).toBe(4);
    expect(state.upserts.length).toBe(4);

    const restated = rows.map((r) =>
      r.periodEndKey === "2026-09-30" ? { ...r, borrowingsCr: 126000 } : r,
    );
    const third = await SUT.persistQuarterlyBalanceSheet("RELIANCE", restated);
    expect(third.updated).toBe(1);
    expect(third.unchanged).toBe(3);
    expect(state.updates.length).toBe(1);
    expect(state.updates[0]!.data).toEqual({ borrowingsCr: 126000 });
    const sepRow = state.rows.find((r) => r.periodEndKey === "2026-09-30")!;
    expect(sepRow.borrowingsCr).toBe(126000);
  });

  test("a fresh NULL never clears a stored value (the null-honest merge law)", async () => {
    const { balanceSheet, cashFlow } = relianceTables();
    const rows = SUT.parseQuarterlyBalanceSheet(balanceSheet, cashFlow);
    await SUT.persistQuarterlyBalanceSheet("RELIANCE", rows);

    const blanked = rows.map((r) =>
      r.periodEndKey === "2026-03-31" ? { ...r, totalLiabilitiesCr: null } : r,
    );
    const res = await SUT.persistQuarterlyBalanceSheet("RELIANCE", blanked);
    expect(res.updated).toBe(0);
    const mar26 = state.rows.find((r) => r.periodEndKey === "2026-03-31")!;
    expect(mar26.totalLiabilitiesCr).toBeCloseTo(1140000, 6);
  });

  test("a DB failure is swallowed — {ok:false} with the note, never a throw", async () => {
    state.failFindMany = true;
    const res = await SUT.persistQuarterlyBalanceSheet("RELIANCE", SUT.parseQuarterlyBalanceSheet(relianceTables().balanceSheet, relianceTables().cashFlow));
    expect(res.ok).toBe(false);
    expect(res.note).toContain("simulated");
    state.failFindMany = false;
    state.failWrite = true;
    const res2 = await SUT.persistQuarterlyBalanceSheet("RELIANCE", SUT.parseQuarterlyBalanceSheet(relianceTables().balanceSheet, relianceTables().cashFlow));
    expect(res2.ok).toBe(false);
  });

  test("an empty rows list is an honest no-op", async () => {
    const res = await SUT.persistQuarterlyBalanceSheet("RELIANCE", []);
    expect(res).toEqual({ ok: true, written: 0, updated: 0, unchanged: 0 });
  });
});

describe("syncQuarterlyBalanceSheet + the polite batch (screener MOCKED)", () => {
  test("one ticker's page parses + persists; the variant + column count ride the note", async () => {
    screenerPages.RELIANCE = relianceTables();
    const r = await SUT.syncQuarterlyBalanceSheet("reliance");
    expect(r.ok).toBe(true);
    expect(r.ticker).toBe("RELIANCE");
    expect(r.written).toBe(4);
    expect(r.note).toContain("consolidated page");
    expect(r.note).toContain("4 period column(s)");
    expect(screenerCalls).toEqual(["RELIANCE"]);
    expect(state.rows.length).toBe(4);
  });

  test("a page with no BS/CF columns degrades honestly (nothing stored, nothing guessed)", async () => {
    screenerPages.XYZ = { balanceSheet: { headers: [], rows: [] }, cashFlow: { headers: [], rows: [] } };
    const r = await SUT.syncQuarterlyBalanceSheet("XYZ");
    expect(r.ok).toBe(false);
    expect(r.note).toContain("no balance-sheet/cash-flow period columns");
    expect(state.rows.length).toBe(0);
  });

  test("a screener failure (the rate-limit throw) degrades honestly — never a throw", async () => {
    const r = await SUT.syncQuarterlyBalanceSheet("NOTAPAGE");
    expect(r.ok).toBe(false);
    expect(r.note).toContain("balance-sheet sync failed");
  });

  test("the batch caps at BALANCE_SHEET_BATCH_MAX, de-dupes, gaps politely (0ms in test) and aggregates honestly", async () => {
    const calls: string[] = [];
    const res = await SUT.syncQuarterlyBalanceSheetBatch(["AAA", "aaa", "BBB", "CCC", "DDD", "EEE"], {
      pauseMs: 0,
      sync: async (t) => {
        calls.push(t);
        return { ok: t !== "CCC", ticker: t, written: t === "CCC" ? 0 : 1, updated: 0, unchanged: 0, note: "" };
      },
    });
    expect(calls).toEqual(["AAA", "BBB", "CCC", "DDD", "EEE"]);
    expect(res.processed).toBe(5);
    expect(res.ok).toBe(true);
    expect(res.written).toBe(4);
    expect(res.note).toContain("batch cap 5");
    expect(res.note).toContain("1 failure(s)");
    const empty = await SUT.syncQuarterlyBalanceSheetBatch([], { pauseMs: 0, sync: async (t) => ({ ok: true, ticker: t, written: 0, updated: 0, unchanged: 0, note: "" }) });
    expect(empty.note).toBe("no tickers to sync");
  });
});
