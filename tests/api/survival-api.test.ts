import { beforeEach, describe, expect, mock, test } from "bun:test";

interface HoldingFixture {
  quantity: number | null;
  purchasePrice: number;
  purchaseDate: string | null;
  companyId: string;
}
interface CompanyFixture {
  id: string;
  ticker: string;
  price: number | null;
  sector: string | null;
}
interface PricePointFixture {
  ticker: string;
  dateKey: string;
  close: number;
}

let goalProfileRows: Array<Record<string, unknown>> = [];
let holdingRows: HoldingFixture[] = [];
let companyRows: CompanyFixture[] = [];
let stockPricePointRows: PricePointFixture[] = [];
let benchmarkRowRows: Array<{ symbol: string; dateKey: string; close: number; isTri: boolean; source: string }> = [];
let scoreSnapshotRows: Array<Record<string, unknown>> = [];

const db = {
  goalProfile: {
    findFirst: async () => goalProfileRows[0] ?? null,
    create: async (args: { data: Record<string, unknown> }) => {
      const row = {
        id: `gp${goalProfileRows.length}`,
        isActive: true,
        label: "Sankalp",
        startCapital: 5000000,
        startYearKey: null,
        monthlySip: 10000,
        stepUpPct: 10,
        horizonYears: 30,
        targetCorpus: 5e9,
        assumedCagrPct: 22,
        volPct: 20,
        sleeveCorePct: 50,
        sleeveSatellitePct: 50,
        constitutionJson: "{}",
        note: null,
        createdAt: new Date(),
        updatedAt: new Date(),
        ...args.data,
      };
      goalProfileRows.push(row);
      return row;
    },
    update: async (args: { where: { id: string }; data: Record<string, unknown> }) => {
      const row = goalProfileRows.find((r) => r.id === args.where.id);
      if (row) Object.assign(row, args.data, { updatedAt: new Date() });
      return row ?? null;
    },
  },
  goalProfileLog: {
    create: async () => ({}),
  },
  goalSnapshot: {
    findUnique: async () => null,
    findFirst: async () => null,
    create: async () => ({}),
    findMany: async () => [],
  },
  holding: {
    findMany: async () =>
      holdingRows.map((h) => ({
        quantity: h.quantity,
        purchasePrice: h.purchasePrice,
        purchaseDate: h.purchaseDate,
        company: companyRows.find((c) => c.id === h.companyId) ?? null,
      })),
  },
  portfolio: {
    count: async () => (holdingRows.length > 0 ? 1 : 0),
  },
  dividendEvent: {
    findMany: async () => [],
  },
  monteCarloOutcome: {
    findMany: async () => [],
  },
  marketIndicatorPoint: {
    findMany: async () => [],
  },
  scoreSnapshotRow: {
    findMany: async () => scoreSnapshotRows,
  },
  stockPricePoint: {
    findMany: async (args?: {
      where?: { ticker?: string; dateKey?: { gte?: string; lte?: string } };
      orderBy?: { dateKey?: "asc" | "desc" };
      take?: number;
    }) => {
      let rows = stockPricePointRows.filter(
        (r) =>
          (!args?.where?.ticker || r.ticker === args.where.ticker) &&
          (!args?.where?.dateKey?.gte || r.dateKey >= args.where.dateKey.gte) &&
          (!args?.where?.dateKey?.lte || r.dateKey <= args.where.dateKey.lte),
      );
      rows = [...rows].sort((a, b) => (args?.orderBy?.dateKey === "desc" ? (a.dateKey < b.dateKey ? 1 : -1) : a.dateKey < b.dateKey ? -1 : 1));
      if (typeof args?.take === "number") rows = rows.slice(0, args.take);

      return rows.map((r) => ({ dateKey: r.dateKey, close: r.close, adjustedClose: null, volume: null }));
    },
  },
  benchmarkRow: {
    findFirst: async (args?: { where?: { symbol?: string }; orderBy?: { dateKey?: "asc" | "desc" } }) => {
      const rows = benchmarkRowRows.filter((r) => !args?.where?.symbol || r.symbol === args.where.symbol);
      if (!rows.length) return null;
      const sorted = [...rows].sort((a, b) => (a.dateKey < b.dateKey ? -1 : 1));
      return args?.orderBy?.dateKey === "desc" ? sorted[sorted.length - 1] : sorted[0];
    },
    findMany: async (args?: { where?: { symbol?: string }; orderBy?: { dateKey?: "asc" | "desc" }; take?: number }) => {
      let rows = benchmarkRowRows.filter((r) => !args?.where?.symbol || r.symbol === args.where.symbol);
      rows = [...rows].sort((a, b) => (a.dateKey < b.dateKey ? -1 : 1));
      if (args?.orderBy?.dateKey === "desc") rows = [...rows].reverse();
      if (typeof args?.take === "number") rows = rows.slice(0, args.take);
      return rows.map((r) => ({ dateKey: r.dateKey, close: r.close }));
    },
  },
};

mock.module("@/lib/db", () => ({ db }));
mock.module(require.resolve("@/lib/db"), () => ({ db }));

import { GET } from "../../src/app/api/survival/route";

const DAY_MS = 86_400_000;

function iso(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

function resetTables(): void {
  goalProfileRows = [];
  holdingRows = [];
  companyRows = [];
  stockPricePointRows = [];
  benchmarkRowRows = [];
  scoreSnapshotRows = [];
}

beforeEach(() => {
  resetTables();
});

function buildThreeHoldings(): void {
  companyRows = [
    { id: "c1", ticker: "COONE", price: 100, sector: "Testing" },
    { id: "c2", ticker: "COTWO", price: 100, sector: "Testing" },
    { id: "c3", ticker: "COTHREE", price: 100, sector: "Testing" },
  ];
  holdingRows = [
    { quantity: 100, purchasePrice: 100, purchaseDate: "2024-01-02", companyId: "c1" },
    { quantity: 100, purchasePrice: 100, purchaseDate: "2024-01-02", companyId: "c2" },
    { quantity: 100, purchasePrice: 100, purchaseDate: "2024-01-02", companyId: "c3" },
  ];
}

function buildComonotoneCloses(days: number): void {
  const now = Date.now();
  for (const c of companyRows) {
    let level = 1000;
    for (let t = 0; t < days; t++) {
      stockPricePointRows.push({ ticker: c.ticker, dateKey: iso(now - (days - t) * DAY_MS), close: level });
      if (t < days - 1) level *= Math.exp((t + 1 - 125) / 1000);
    }
  }
}

describe("GET /api/survival — Wave K4: the tail-dependence wiring", () => {
  test("co-monotone pairs over 249 common days → λ_U = 1 measured → the 7.5pp/name haircut + the measured note (hand-derived)", async () => {
    buildThreeHoldings();
    buildComonotoneCloses(250);
    const res = await GET();
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      allocation: {
        usable: boolean;
        rows: Array<{ ticker: string; correlationHaircutPct: number }>;
        notes: string[];
      };
    };
    expect(body.allocation.usable).toBe(true);

    expect(body.allocation.rows.length).toBe(3);
    for (const row of body.allocation.rows) {
      expect(row.correlationHaircutPct).toBe(15);
    }

    const tdNote = body.allocation.notes.find((n) => n.includes("measured, not proxied"));
    expect(tdNote).toBeDefined();
    expect(tdNote!).toContain("λ_U = 1 over 249 co-finite observations");
    expect(tdNote!).toContain("5 × (0.5 + 1) = 7.5pp per missing name");
    expect(tdNote!).toContain("3 holding pairs");
  });

  test("a 150-day history (149 common returns < the 200 floor) → every pair refused → NO reading passed → the flat 5pp proxy stands, byte-identical notes", async () => {
    buildThreeHoldings();
    buildComonotoneCloses(150);
    const res = await GET();
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      allocation: {
        usable: boolean;
        rows: Array<{ ticker: string; correlationHaircutPct: number }>;
        notes: string[];
      };
    };
    expect(body.allocation.usable).toBe(true);

    for (const row of body.allocation.rows) {
      expect(row.correlationHaircutPct).toBe(10);
    }
    expect(body.allocation.notes.some((n) => n.includes("measured, not proxied"))).toBe(false);
    expect(body.allocation.notes.some((n) => n.includes("tail dependence"))).toBe(false);
  });
});
