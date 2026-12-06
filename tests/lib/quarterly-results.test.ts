import { beforeEach, describe, expect, mock, test } from "bun:test";
import type { TableData } from "../../src/lib/market-data/screener";

interface FakeQrRow {
  id: string;
  ticker: string;
  fy: number;
  quarter: number;
  periodLabel: string;
  periodEndKey: string;
  revenueCr: number | null;
  patCr: number | null;
  opmPct: number | null;
  eps: number | null;
}

const state: {
  seq: number;
  rows: FakeQrRow[];
  upserts: Array<Record<string, unknown>>;
  updates: Array<{ id: string; data: Record<string, unknown> }>;
  failFindMany: boolean;
  failPrices: boolean;
  priceRows: Array<{ ticker: string; dateKey: string; close: number }>;
} = { seq: 0, rows: [], upserts: [], updates: [], failFindMany: false, failPrices: false, priceRows: [] };

const db = {
  quarterlyResult: {
    findMany: async ({ where }: { where?: { ticker?: string } }) => {
      if (state.failFindMany) throw new Error("simulated quarterly-table failure");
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
      state.upserts.push({ where, create });
      const row: FakeQrRow = {
        id: `qr-${++state.seq}`,
        ticker: where.ticker_periodEndKey.ticker,
        fy: create.fy as number,
        quarter: create.quarter as number,
        periodLabel: create.periodLabel as string,
        periodEndKey: where.ticker_periodEndKey.periodEndKey,
        revenueCr: (create.revenueCr as number | null) ?? null,
        patCr: (create.patCr as number | null) ?? null,
        opmPct: (create.opmPct as number | null) ?? null,
        eps: (create.eps as number | null) ?? null,
      };
      state.rows.push(row);
      return row;
    },
    update: async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
      state.updates.push({ id: where.id, data: { ...data } });
      const row = state.rows.find((r) => r.id === where.id);
      if (row) Object.assign(row, data);
      return row;
    },
  },
  stockPricePoint: {
    findMany: async ({ where }: { where?: { ticker?: string; dateKey?: { gte?: string; lte?: string } } }) => {
      if (state.failPrices) throw new Error("simulated price-table failure");
      return state.priceRows
        .filter((p) => !where?.ticker || p.ticker === where.ticker)
        .filter((p) => {
          const gte = where?.dateKey?.gte;
          const lte = where?.dateKey?.lte;
          if (gte && p.dateKey < gte) return false;
          if (lte && p.dateKey > lte) return false;
          return true;
        })
        .slice()
        .sort((a, b) => a.dateKey.localeCompare(b.dateKey));
    },
  },
};

mock.module("@/lib/db", () => ({ db }));

mock.module(require.resolve("@/lib/db"), () => ({ db }));

const QR_PATH = require.resolve("../../src/lib/market-data/quarterly-results");
const QR_FRESH = QR_PATH + "?iso=quarterly-results-test";
if (require.cache[QR_PATH]) delete require.cache[QR_PATH];
const {
  parseQuarterlyResults,
  persistQuarterlyResults,
  getQuarterlyPeadInputs,
  fyAndQuarterFor,
  periodEndKeyFor,
} = (await import(QR_FRESH)) as typeof import("../../src/lib/market-data/quarterly-results");

function quartersTable(): TableData {
  return {
    headers: ["Mar 2025", "Jun 2025", "Sep 2025", "Dec 2025", "TTM"],
    rows: [
      { label: "Sales", values: [1000, 1100, 1210, null, 4410] },
      { label: "Expenses", values: [800, 880, 950, 1010, 3840] },
      { label: "Operating Profit", values: [200, 220, 260, null, 570] },
      { label: "OPM %", values: [20, 20, 21.49, null, 12.93] },
      { label: "Net Profit", values: [100, 110, 132, 145, 487] },
      { label: "EPS in Rs", values: [5, 5.5, 6.6, 7.25, 24.35] },
    ],
  };
}

function bankQuartersTable(): TableData {
  return {
    headers: ["Jun 2025", "Sep 2025"],
    rows: [
      { label: "Revenue", values: [20000, 21000] },
      { label: "Interest", values: [12000, 12500] },
      { label: "Financing Profit", values: [8000, 8500] },
      { label: "Financing Margin %", values: [40, 40.48] },
      { label: "Net Profit", values: [3000, 3200] },
      { label: "EPS in Rs", values: [4, 4.2] },
    ],
  };
}

function q(endKey: string, over: Partial<FakeQrRow> = {}): FakeQrRow {
  return {
    id: `qr-${++state.seq}`,
    ticker: "TESTCO",
    fy: 2026,
    quarter: 1,
    periodLabel: "Jun 2025",
    periodEndKey: endKey,
    revenueCr: 100,
    patCr: 10,
    opmPct: 20,
    eps: 5,
    ...over,
  };
}

beforeEach(() => {
  state.rows = [];
  state.upserts = [];
  state.updates = [];
  state.failFindMany = false;
  state.failPrices = false;
  state.priceRows = [];
});

describe("quarterly-results — Indian FY mapping (pure)", () => {
  test("Jun/Sep/Dec belong to FY(year+1) Q1/Q2/Q3; Mar closes FY(year) Q4", () => {
    expect(fyAndQuarterFor(6, 2025)).toEqual({ fy: 2026, quarter: 1 });
    expect(fyAndQuarterFor(9, 2025)).toEqual({ fy: 2026, quarter: 2 });
    expect(fyAndQuarterFor(12, 2025)).toEqual({ fy: 2026, quarter: 3 });
    expect(fyAndQuarterFor(3, 2025)).toEqual({ fy: 2025, quarter: 4 });
    expect(fyAndQuarterFor(4, 2025)).toEqual({ fy: 2026, quarter: 1 });
    expect(fyAndQuarterFor(1, 2025)).toEqual({ fy: 2025, quarter: 4 });
  });

  test("periodEndKey = last calendar day of the label month (leap February honoured)", () => {
    expect(periodEndKeyFor(9, 2025)).toBe("2025-09-30");
    expect(periodEndKeyFor(2, 2024)).toBe("2024-02-29");
    expect(periodEndKeyFor(2, 2025)).toBe("2025-02-28");
    expect(periodEndKeyFor(4, 2025)).toBe("2025-04-30");
    expect(periodEndKeyFor(12, 2025)).toBe("2025-12-31");
  });
});

describe("quarterly-results — parseQuarterlyResults (pure)", () => {
  test("every quarter column parsed with Sales/Net Profit/OPM %/EPS in Rs; blanks → null; TTM excluded", () => {
    const rows = parseQuarterlyResults(quartersTable());
    expect(rows).toHaveLength(4);
    const [mar, jun, sep, dec] = rows;
    expect(mar).toMatchObject({
      fy: 2025, quarter: 4, periodLabel: "Mar 2025", periodEndKey: "2025-03-31",
      revenueCr: 1000, patCr: 100, opmPct: 20, eps: 5,
    });
    expect(jun).toMatchObject({
      fy: 2026, quarter: 1, periodLabel: "Jun 2025", periodEndKey: "2025-06-30",
      revenueCr: 1100, patCr: 110, opmPct: 20, eps: 5.5,
    });
    expect(sep).toMatchObject({ fy: 2026, quarter: 2, periodLabel: "Sep 2025", periodEndKey: "2025-09-30" });

    expect(dec).toMatchObject({ fy: 2026, quarter: 3, periodEndKey: "2025-12-31", revenueCr: null, opmPct: null });
    expect(dec.patCr).toBe(145);
    expect(dec.eps).toBe(7.25);
  });

  test("label aliases: bank 'Revenue' answers for Sales; 'OPM' without % and 'EPS' without 'in Rs' answered", () => {

    const aliased: TableData = {
      headers: ["Sep 2025"],
      rows: [
        { label: "Sales", values: [1] },
        { label: "Revenue", values: [2] },
        { label: "OPM", values: [18] },
        { label: "EPS", values: [3.2] },
        { label: "Net Profit", values: [50] },
      ],
    };
    const rows = parseQuarterlyResults(aliased);
    expect(rows[0]).toMatchObject({ revenueCr: 1, opmPct: 18, eps: 3.2, patCr: 50 });

    const bank = parseQuarterlyResults(bankQuartersTable());
    expect(bank).toHaveLength(2);
    expect(bank[0]).toMatchObject({ revenueCr: 20000, patCr: 3000, eps: 4 });
  });

  test("missing rows / empty table → empty or all-null results (never a throw)", () => {
    expect(parseQuarterlyResults({ headers: [], rows: [] })).toEqual([]);
    const noRows: TableData = { headers: ["Mar 2025"], rows: [{ label: "Expenses", values: [5] }] };
    const rows = parseQuarterlyResults(noRows);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ revenueCr: null, patCr: null, opmPct: null, eps: null });
  });
});

describe("quarterly-results — persistQuarterlyResults (merge conventions)", () => {
  const parsed = (over: Partial<ReturnType<typeof parseQuarterlyResults>[number]> = {}) =>
    ({
      fy: 2026, quarter: 1, periodLabel: "Jun 2025", periodEndKey: "2025-06-30",
      revenueCr: 100, patCr: 10, opmPct: 20, eps: 5, ...over,
    }) as ReturnType<typeof parseQuarterlyResults>[number];

  test("new rows are written once per (ticker, periodEndKey) with the full fresh values", async () => {
    const res = await persistQuarterlyResults("TESTCO", [parsed(), parsed({ periodLabel: "Sep 2025", periodEndKey: "2025-09-30", fy: 2026, quarter: 2 })]);
    expect(res).toEqual({ ok: true, written: 2, updated: 0, unchanged: 0 });
    expect(state.rows).toHaveLength(2);
    expect(state.upserts).toHaveLength(2);
    expect(state.upserts[0].create).toMatchObject({ ticker: "TESTCO", periodEndKey: "2025-06-30", revenueCr: 100, eps: 5 });
  });

  test("identical values → zero writes (idempotent replays churn nothing)", async () => {
    state.rows.push(q("2025-06-30"));
    const res = await persistQuarterlyResults("TESTCO", [parsed()]);
    expect(res).toEqual({ ok: true, written: 0, updated: 0, unchanged: 1 });
    expect(state.upserts).toHaveLength(0);
    expect(state.updates).toHaveLength(0);
  });

  test("a fresh NON-NULL value refreshes the stored one (update by id)", async () => {
    state.rows.push(q("2025-06-30", { revenueCr: 100, patCr: 10 }));
    const res = await persistQuarterlyResults("TESTCO", [parsed({ revenueCr: 120, patCr: 10 })]);
    expect(res).toEqual({ ok: true, written: 0, updated: 1, unchanged: 0 });
    expect(state.updates).toHaveLength(1);
    expect(state.updates[0].data).toEqual({ revenueCr: 120 });
  });

  test("a fresh NULL NEVER clears a stored value (house merge convention)", async () => {
    state.rows.push(q("2025-06-30", { revenueCr: 100, patCr: 10, opmPct: 20, eps: 5 }));
    const res = await persistQuarterlyResults("TESTCO", [parsed({ revenueCr: null, patCr: null, opmPct: null, eps: null })]);
    expect(res).toEqual({ ok: true, written: 0, updated: 0, unchanged: 1 });
    expect(state.updates).toHaveLength(0);
    expect(state.rows[0].revenueCr).toBe(100);
  });

  test("mixed batch: one identical, one refreshed, one new — counts honest", async () => {
    state.rows.push(q("2025-06-30", { revenueCr: 100 }));
    const res = await persistQuarterlyResults("TESTCO", [
      parsed(),
      parsed({ periodLabel: "Sep 2025", periodEndKey: "2025-09-30", quarter: 2, revenueCr: 200 }),
    ]);
    expect(res).toEqual({ ok: true, written: 1, updated: 0, unchanged: 1 });
  });

  test("a DB failure is swallowed (ok: false) — NEVER a throw", async () => {
    state.failFindMany = true;
    const res = await persistQuarterlyResults("TESTCO", [parsed()]);
    expect(res.ok).toBe(false);
    expect(res.written).toBe(0);
  });

  test("empty rows list → immediate ok no-op", async () => {
    const res = await persistQuarterlyResults("TESTCO", []);
    expect(res).toEqual({ ok: true, written: 0, updated: 0, unchanged: 0 });
    expect(state.upserts).toHaveLength(0);
  });
});

describe("quarterly-results — getQuarterlyPeadInputs (the engine-side assembler)", () => {
  test("returns rows + closes bounded to [earliest periodEndKey − 14d, latest periodEndKey]", async () => {
    state.rows.push(
      q("2025-06-30", { periodEndKey: "2025-06-30" }),
      q("2025-09-30", { periodEndKey: "2025-09-30", quarter: 2, periodLabel: "Sep 2025" }),
    );
    state.priceRows = [
      { ticker: "TESTCO", dateKey: "2025-06-16", close: 98 },
      { ticker: "TESTCO", dateKey: "2025-06-15", close: 95 },
      { ticker: "TESTCO", dateKey: "2025-06-30", close: 100 },
      { ticker: "TESTCO", dateKey: "2025-10-01", close: 111 },
      { ticker: "OTHERCO", dateKey: "2025-06-30", close: 500 },
    ];
    const inputs = await getQuarterlyPeadInputs("TESTCO");
    expect(inputs).not.toBeNull();
    expect(inputs!.quarters).toHaveLength(2);
    expect(inputs!.quarters[0]).toMatchObject({ fy: 2026, quarter: 1, periodEndKey: "2025-06-30", revenueCr: 100 });
    expect(inputs!.closes.map((c) => c.dateKey)).toEqual(["2025-06-16", "2025-06-30"]);
  });

  test("non-positive / invalid closes are dropped before the engine sees them", async () => {
    state.rows.push(q("2025-06-30"));
    state.priceRows = [
      { ticker: "TESTCO", dateKey: "2025-06-28", close: 0 },
      { ticker: "TESTCO", dateKey: "2025-06-29", close: -5 },
      { ticker: "TESTCO", dateKey: "2025-06-30", close: 100 },
    ];
    const inputs = await getQuarterlyPeadInputs("TESTCO");
    expect(inputs!.closes).toEqual([{ dateKey: "2025-06-30", close: 100 }]);
  });

  test("no quarterly rows → null (the engine's annual fallback path)", async () => {
    expect(await getQuarterlyPeadInputs("NOPE")).toBeNull();
  });

  test("a stock-price-table failure is swallowed → null (never a throw)", async () => {
    state.rows.push(q("2025-06-30"));
    state.failPrices = true;
    expect(await getQuarterlyPeadInputs("TESTCO")).toBeNull();
  });
});
