import { afterAll, beforeEach, describe, expect, mock, test } from "bun:test";
import type { ScreenerRow } from "../../src/lib/engine/types";

const realAnalytics = await import("../../src/lib/analytics-service");

let screenerRowsResult: ScreenerRow[] = [];

const DEEP_ROWS: ScreenerRow[] = [
  {
    id: "engine-row-1",
    ticker: "DEEP1",
    name: "Deep Engine One Ltd",
    sector: "Information Technology",
    industry: "Software",
    companyType: "industrial",
    marketCapCr: 42_000,
    pe: 25.5,
    price: 1500.75,
    roe: 22.5,
    revenueCagr3y: 18.2,
    iiScore: 72,
    iiScoreFloor: 68,
    bqScore: 61,
    coffeeCan: "SAURABH MUKHERJEA PASS",
    coffeeCanYearsPassed: 10,
    coffeeCanYearsTested: 10,
    redFlagHigh: 0,
    redFlagTotal: 2,
  },
  {
    id: "engine-row-2",
    ticker: "SNAP1",
    name: "Snap One Ltd (deep-in-research)",
    sector: "Textiles",
    industry: "Apparels",
    companyType: "industrial",
    marketCapCr: 5_000,
    pe: 22.5,
    price: 120.5,
    iiScore: 55,
    iiScoreFloor: 50,
    bqScore: 44,
    coffeeCan: "NEAR PASS",
    coffeeCanYearsPassed: 6,
    coffeeCanYearsTested: 10,
    redFlagHigh: 1,
    redFlagTotal: 3,
  },
];

interface ResearchRow {
  ticker: string;
  name: string;
  sector: string | null;
  price: number | null;
  marketCapCr: number | null;
  pe: number | null;
  divYieldPct: number | null;
  verdict: string | null;
  changePct: number | null;
  week52PosPct: number | null;
}

const researchRows: ResearchRow[] = [];

const RESEARCH_ROWS: ResearchRow[] = [

  { ticker: "SNAP1", name: "Snap One Ltd", sector: "Textiles", price: 120.5, marketCapCr: 5_000, pe: 22.5, divYieldPct: 1.2, verdict: "FAIR", changePct: 0.8, week52PosPct: 60 },

  { ticker: "SNAP2", name: "Snap Two Ltd", sector: null, price: null, marketCapCr: null, pe: null, divYieldPct: null, verdict: null, changePct: null, week52PosPct: null },

  { ticker: "SNAP3", name: "Snap Three Ltd", sector: "Banking", price: 999.25, marketCapCr: 7_500, pe: 18.5, divYieldPct: 0.5, verdict: "BULLISH", changePct: 1.2, week52PosPct: 55 },
];

const db = {
  researchResult: {

    findMany: async () => researchRows.map((r) => ({ ...r })),
  },
};

const analyticsMockFactory = () => ({
  ...realAnalytics,
  getScreenerRows: async (): Promise<ScreenerRow[]> => screenerRowsResult.map((r) => ({ ...r })),
});

mock.module("@/lib/analytics-service", analyticsMockFactory);
mock.module(require.resolve("@/lib/analytics-service"), analyticsMockFactory);

mock.module("@/lib/db", () => ({ db }));

mock.module(require.resolve("@/lib/db"), () => ({ db }));

const SUT_PATH = require.resolve("../../src/lib/screener-universe");
if (require.cache[SUT_PATH]) delete require.cache[SUT_PATH];
const { getWholeMarketRows, sanitizeScreenFilters } = (await import(
  SUT_PATH + "?iso=screener-universe-test"
)) as typeof import("../../src/lib/screener-universe");

beforeEach(() => {
  screenerRowsResult = DEEP_ROWS.map((r) => ({ ...r }));
  researchRows.length = 0;
  for (const r of RESEARCH_ROWS) researchRows.push({ ...r });
});

afterAll(() => {
  mock.restore();
});

describe("getWholeMarketRows — deep + snapshot tiers, deduped by ticker", () => {
  test("the whole market: 2 deep rows + 2 snapshot rows, deep first, snapshot after", async () => {
    const rows = await getWholeMarketRows();
    expect(rows.map((r) => r.ticker)).toEqual(["DEEP1", "SNAP1", "SNAP2", "SNAP3"]);

    expect(rows[0]?.id).toBe("engine-row-1");
    expect(rows[0]?.depth).toBe("deep");
    expect(rows[1]?.id).toBe("engine-row-2");
    expect(rows[1]?.depth).toBe("deep");
  });

  test("a deep-swept ticker WINS over its snapshot row (the snapshot copy is dropped, never duplicated)", async () => {
    const rows = await getWholeMarketRows();

    expect(rows.filter((r) => r.ticker === "SNAP1")).toHaveLength(1);
    const snap1 = rows.find((r) => r.ticker === "SNAP1");
    expect(snap1?.depth).toBe("deep");
    expect(snap1?.id).toBe("engine-row-2");

    expect(rows.map((r) => r.id)).not.toContain("snap:SNAP1");
  });

  test("a snapshot row: the snap: id prefix, NULL statement metrics, the honest INSUFFICIENT DATA coffee-can", async () => {
    const rows = await getWholeMarketRows();
    const snap2 = rows.find((r) => r.id === "snap:SNAP2");
    expect(snap2).toBeDefined();

    expect(snap2?.depth).toBe("snapshot");
    expect(snap2?.sector).toBe("Snapshot tier");
    expect(snap2?.industry).toBe("—");
    expect(snap2?.companyType).toBe("industrial");

    expect(snap2?.marketCapCr).toBeNull();
    expect(snap2?.pe).toBeNull();
    expect(snap2?.price).toBeNull();
    expect(snap2?.roe).toBeNull();
    expect(snap2?.revenueCagr3y).toBeNull();
    expect(snap2?.promoterHolding).toBeNull();
    expect(snap2?.iiScore).toBeNull();
    expect(snap2?.iiScoreFloor).toBeNull();
    expect(snap2?.bqScore).toBeNull();
    expect(snap2?.coffeeCanYearsPassed).toBeNull();

    expect(snap2?.redFlagHigh).toBe(0);
    expect(snap2?.redFlagTotal).toBe(0);

    expect(snap2?.coffeeCan).toBe("INSUFFICIENT DATA");

    expect(snap2?.defensiveVerdict).toBeNull();

    expect(snap2?.snapshotVerdict).toBeNull();
    expect(snap2?.changePct).toBeNull();
    expect(snap2?.w52PositionPct).toBeNull();
  });

  test("the live metrics the research base DOES hold ride along (price, mcap, pe, verdict, day change, 52w position)", async () => {
    const rows = await getWholeMarketRows();
    const snap3 = rows.find((r) => r.id === "snap:SNAP3");
    expect(snap3).toBeDefined();
    expect(snap3?.price).toBe(999.25);
    expect(snap3?.marketCapCr).toBe(7_500);
    expect(snap3?.pe).toBe(18.5);
    expect(snap3?.sector).toBe("Banking");
    expect(snap3?.industry).toBe("Banking");
    expect(snap3?.snapshotVerdict).toBe("BULLISH");
    expect(snap3?.changePct).toBe(1.2);
    expect(snap3?.w52PositionPct).toBe(55);

    const deep1 = rows.find((r) => r.ticker === "DEEP1");
    expect(deep1?.price).toBe(1500.75);
  });
});

describe("sanitizeScreenFilters — the whitelist + type-check contract", () => {
  test("junk min/max values are dropped, never coerced to NaN comparisons", () => {

    expect(sanitizeScreenFilters({ marketCapCr: { min: "x" } })).toBeNull();

    expect(sanitizeScreenFilters({ marketCapCr: { min: Number.NaN, max: Number.POSITIVE_INFINITY } })).toBeNull();

    const out = sanitizeScreenFilters({ marketCapCr: { min: "x" }, pe: { min: 10 } });
    expect(out).not.toBeNull();
    expect(out?.pe).toEqual({ min: 10 });
    expect(out?.marketCapCr).toBeUndefined();
  });

  test("valid numeric min/max bounds are kept verbatim", () => {
    const out = sanitizeScreenFilters({ marketCapCr: { min: 100, max: 500 }, pe: { min: 15 } });
    expect(out?.marketCapCr).toEqual({ min: 100, max: 500 });
    expect(out?.pe).toEqual({ min: 15 });
  });

  test("the search string limit is < 60 chars: 59 kept, 60 dropped, empty dropped", () => {

    const kept = "x".repeat(59);
    expect(sanitizeScreenFilters({ search: kept })?.search).toBe(kept);

    expect(sanitizeScreenFilters({ search: "x".repeat(60) })).toBeNull();

    expect(sanitizeScreenFilters({ search: "" })).toBeNull();
  });

  test("non-object input → null (null, a string, a number)", () => {
    expect(sanitizeScreenFilters(null)).toBeNull();
    expect(sanitizeScreenFilters("junk")).toBeNull();
    expect(sanitizeScreenFilters(42)).toBeNull();
  });

  test("maxRedFlagHigh is clamped into [0, 14] and rounded", () => {
    expect(sanitizeScreenFilters({ maxRedFlagHigh: 99 })?.maxRedFlagHigh).toBe(14);
    expect(sanitizeScreenFilters({ maxRedFlagHigh: -3 })?.maxRedFlagHigh).toBe(0);
    expect(sanitizeScreenFilters({ maxRedFlagHigh: 7.6 })?.maxRedFlagHigh).toBe(8);
  });

  test("the enumerated fields keep only their whitelisted values", () => {

    expect(sanitizeScreenFilters({ companyType: "financial" })?.companyType).toBe("financial");
    expect(sanitizeScreenFilters({ companyType: "junk" })).toBeNull();

    expect(sanitizeScreenFilters({ coffeeCanPassOnly: true })?.coffeeCanPassOnly).toBe(true);
    expect(sanitizeScreenFilters({ coffeeCanPassOnly: false })).toBeNull();

    expect(sanitizeScreenFilters({ sectors: ["Textiles", "Banking"] })?.sectors).toEqual(["Textiles", "Banking"]);
    expect(sanitizeScreenFilters({ sectors: ["Textiles", 5] })).toBeNull();
  });
});
