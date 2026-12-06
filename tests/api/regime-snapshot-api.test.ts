import { beforeEach, describe, expect, mock, test } from "bun:test";

interface IndicatorFixture {
  name: string;
  dateKey: string;
  value: number;
}

let indicatorRows: IndicatorFixture[] = [];

const db = {
  marketIndicatorPoint: {
    findMany: async (args?: {
      where?: { name?: string };
      orderBy?: { dateKey?: "asc" | "desc" };
      take?: number;
      select?: Record<string, boolean>;
    }) => {
      let rows = indicatorRows.filter((r) => !args?.where?.name || r.name === args.where.name);
      rows = [...rows].sort((a, b) => (args?.orderBy?.dateKey === "desc" ? (a.dateKey < b.dateKey ? 1 : -1) : a.dateKey < b.dateKey ? -1 : 1));
      if (typeof args?.take === "number") rows = rows.slice(0, args.take);
      return rows.map((r) => ({ dateKey: r.dateKey, value: r.value, name: r.name, source: null }));
    },
    findFirst: async () => null,
    count: async () => indicatorRows.length,
  },
  marketFlowDay: {
    findMany: async () => [],
  },
  stockPricePoint: {
    findMany: async () => [],
  },
  marketBreadthRow: {
    findFirst: async () => null,
    findUnique: async () => null,
    create: async () => ({}),
  },
  deliveryStatRow: {
    findFirst: async () => null,
    findMany: async () => [],
  },
  goalProfile: {
    findFirst: async () => ({
      id: "gp-test",
      label: "Sankalp",
      startCapital: 5_000_000,
      startYearKey: null,
      monthlySip: 10_000,
      stepUpPct: 10,
      horizonYears: 30,
      targetCorpus: 5e9,
      assumedCagrPct: 22,
      volPct: 20,
      sleeveCorePct: 50,
      sleeveSatellitePct: 50,
      constitutionJson: "{}",
      note: null,
      cashNow: 0,
      taxSlabPct: 30,
      isActive: true,
      createdAt: new Date("2026-01-01T00:00:00Z"),
      updatedAt: new Date("2026-01-01T00:00:00Z"),
    }),
    create: async () => ({}),
  },
  goalProfileLog: {
    create: async () => ({}),
  },
};

mock.module("@/lib/db", () => ({ db }));
mock.module(require.resolve("@/lib/db"), () => ({ db }));

import { GET } from "../../src/app/api/regime-snapshot/route";

interface IndexEarningsBody {
  eps: number | null;
  epsYoYPct: number | null;
  earningsYieldPct: number | null;
  gsec10yPct: number | null;
  excessYieldPct: number | null;
  verdict: string | null;
  epsTrend: string | null;
  alignedBars: number;
  droppedPairs: number;
  note: string;
}

const DAY_MS = 86_400_000;

function iso(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

beforeEach(() => {
  indicatorRows = [];
});

describe("GET /api/regime-snapshot — Wave 4 G: the index-earnings valuation-context leg", () => {
  test("the full fixture → hand-derived EPS 1200, E/Y 5%, excess −2pp vs G-sec 7%, YoY +20% RISING", async () => {

    const t0 = Date.parse("2024-01-01T00:00:00Z");
    for (let i = 0; i <= 550; i++) {
      const dk = iso(t0 + i * DAY_MS);
      const pe = dk < "2025-01-01" ? 24 : 20;
      indicatorRows.push({ name: "NIFTY_50", dateKey: dk, value: 24_000 });
      indicatorRows.push({ name: "NIFTY50_PE", dateKey: dk, value: pe });
    }

    indicatorRows.push({ name: "GSEC_10Y", dateKey: iso(t0 + 550 * DAY_MS), value: 7.0 });

    const res = await GET();
    expect(res.status).toBe(200);
    const body = (await res.json()) as { indexEarnings: IndexEarningsBody | null; asOfKey: string };
    const ie = body.indexEarnings;
    expect(ie).not.toBeNull();

    expect(ie!.eps).toBeCloseTo(1200, 6);
    expect(ie!.earningsYieldPct).toBeCloseTo(5.0, 6);
    expect(ie!.gsec10yPct).toBeCloseTo(7.0, 6);
    expect(ie!.excessYieldPct).toBeCloseTo(-2.0, 6);
    expect(ie!.verdict).toBe("EXCESS_NEGATIVE");

    expect(ie!.epsYoYPct).toBeCloseTo(20.0, 6);
    expect(ie!.epsTrend).toBe("RISING");

    expect(ie!.alignedBars).toBe(551);
    expect(ie!.droppedPairs).toBe(0);
    expect(ie!.note).toContain("OK — EPS derived over 551 aligned bars");

    expect(body.asOfKey).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  test("a thin store (30 aligned bars < the engine's 60-bar floor) → every read null + the INSUFFICIENT note", async () => {
    const t0 = Date.parse("2025-01-01T00:00:00Z");
    for (let i = 0; i < 30; i++) {
      const dk = iso(t0 + i * DAY_MS);
      indicatorRows.push({ name: "NIFTY_50", dateKey: dk, value: 24_000 });
      indicatorRows.push({ name: "NIFTY50_PE", dateKey: dk, value: 22 });
    }
    const res = await GET();
    expect(res.status).toBe(200);
    const body = (await res.json()) as { indexEarnings: IndexEarningsBody | null };
    const ie = body.indexEarnings;
    expect(ie).not.toBeNull();
    expect(ie!.eps).toBeNull();
    expect(ie!.epsYoYPct).toBeNull();
    expect(ie!.earningsYieldPct).toBeNull();
    expect(ie!.excessYieldPct).toBeNull();
    expect(ie!.verdict).toBeNull();
    expect(ie!.epsTrend).toBeNull();
    expect(ie!.alignedBars).toBe(30);
    expect(ie!.note).toContain("INSUFFICIENT ALIGNED BARS");
    expect(ie!.note).toContain("30");
  });

  test("an empty store → the honest abstain shape (alignedBars 0), never a fabricated EPS", async () => {
    const res = await GET();
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      indexEarnings: IndexEarningsBody | null;
      vix: { observations: number; note: string };
      breadth: unknown;
      regime: unknown;
    };
    const ie = body.indexEarnings;
    expect(ie).not.toBeNull();
    expect(ie!.eps).toBeNull();
    expect(ie!.alignedBars).toBe(0);
    expect(ie!.note).toContain("INSUFFICIENT ALIGNED BARS");

    expect(body.vix.observations).toBe(0);
    expect(body.breadth).toBeNull();
    expect(body.regime).toBeNull();
  });
});
