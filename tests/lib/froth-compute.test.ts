import { beforeEach, describe, expect, mock, test } from "bun:test";

type PriceRow = { ticker: string; dateKey: string; close: number };
type CompanyRow = { ticker: string; sector: string | null; marketCapCr: number | null };

let priceRows: PriceRow[] = [];
let companyRows: CompanyRow[] = [];

const fakeDb = {
  stockPricePoint: {
    findFirst: async () =>
      priceRows.length
        ? priceRows.reduce((a, b) => (b.dateKey > a.dateKey ? b : a))
        : null,
    findMany: async (args: { where?: { dateKey?: { gte?: string } }; select?: unknown; orderBy?: unknown }) => {
      const gte = args.where?.dateKey?.gte;
      return gte ? priceRows.filter((r) => r.dateKey >= gte).map((r) => ({ ...r })) : priceRows.map((r) => ({ ...r }));
    },
  },
  company: {
    findMany: async () => companyRows.map((c) => ({ ...c })),
  },
};

mock.module("@/lib/db", () => ({ db: fakeDb }));
mock.module(require.resolve("@/lib/db"), () => ({ db: fakeDb }));

const SUT_PATH = require.resolve("../../src/lib/market-data/froth-compute");

beforeEach(() => {
  priceRows = [];
  companyRows = [];
  if (require.cache[SUT_PATH]) delete require.cache[SUT_PATH];
});

const SUT = (await import(SUT_PATH + "?iso=lint-clean-fresh")) as typeof import("../../src/lib/market-data/froth-compute");

function flatSeries(ticker: string, close: number, n: number, endKey = "2026-11-12"): void {
  const dates: string[] = [];
  for (let i = n - 1; i >= 0; i--) {
    dates.push(new Date(Date.parse(`${endKey}T00:00:00Z`) - i * 86_400_000).toISOString().slice(0, 10));
  }
  for (const d of dates) priceRows.push({ ticker, dateKey: d, close });
}

function rampSeries(ticker: string, from: number, to: number, n: number, endKey = "2026-11-12"): void {
  const dates: string[] = [];
  for (let i = n - 1; i >= 0; i--) {
    dates.push(new Date(Date.parse(`${endKey}T00:00:00Z`) - i * 86_400_000).toISOString().slice(0, 10));
  }
  dates.forEach((d, i) => {
    const daysFromEnd = dates.length - 1 - i;
    const close = daysFromEnd < 90 ? from + ((to - from) * (90 - daysFromEnd)) / 90 : from;
    priceRows.push({ ticker, dateKey: d, close });
  });
}

describe("froth-compute · the null-honest ladders", () => {
  test("an empty price store → every leg null, the gauge silent, the honest note", async () => {
    const r = await SUT.computeFrothGaugeSection();
    expect(r.inputs).toEqual({
      newHighs52w: null,
      newLows52w: null,
      universeCount: null,
      topSectorSharePct: null,
      smallcapMinusNifty90dPct: null,
    });
    expect(r.gauge).toBeNull();
    expect(r.notes.some((n) => n.includes("No stored price history yet"))).toBe(true);
  });

  test("sub-52-week series → the breadth leg honestly absent", async () => {
    flatSeries("YOUNG", 100, 252);
    const r = await SUT.computeFrothGaugeSection();
    expect(r.inputs.universeCount).toBeNull();
    expect(r.notes.some((n) => n.includes("No ticker has \u2265253"))).toBe(true);
  });
});

function midRangeSeries(ticker: string, endKey = "2026-11-12"): void {
  const n = 253;
  const dates: string[] = [];
  for (let i = n - 1; i >= 0; i--) {
    dates.push(new Date(Date.parse(`${endKey}T00:00:00Z`) - i * 86_400_000).toISOString().slice(0, 10));
  }
  dates.forEach((d, k) => {
    const close = k < 100 ? 108 : k < 200 ? 95 : 101;
    priceRows.push({ ticker, dateKey: d, close });
  });
}

describe("froth-compute · the breadth legs (5% proximity band, hand-checked)", () => {
  test("a name at its 52-week high counts; a mid-range name counts on neither leg", async () => {

    flatSeries("HIKER", 100, 252);
    priceRows.push({ ticker: "HIKER", dateKey: "2026-11-12", close: 110 });
    midRangeSeries("MID");
    const r = await SUT.computeFrothGaugeSection();
    expect(r.inputs.universeCount).toBe(2);
    expect(r.inputs.newHighs52w).toBe(1);
    expect(r.inputs.newLows52w).toBe(0);
    expect(r.notes.some((n) => n.includes("1 at highs vs 0 at lows"))).toBe(true);
  });

  test("a name at its 52-week low counts on the lows leg", async () => {

    flatSeries("DIVER", 100, 252);
    priceRows.push({ ticker: "DIVER", dateKey: "2026-11-12", close: 90 });
    midRangeSeries("MID");
    const r = await SUT.computeFrothGaugeSection();
    expect(r.inputs.newLows52w).toBe(1);
    expect(r.inputs.newHighs52w).toBe(0);
  });
});

describe("froth-compute · the divergence + concentration legs", () => {
  test("smallcap median 90d − NIFTYBEES 90d (hand-checked ramps); NIFTYBEES never counts in the universe", async () => {

    for (const sec of ["Consumer", "Energy", "IT"]) {
      for (let i = 1; i <= 3; i++) {
        rampSeries(`SC${sec}${i}`, 100, 110, 260);
        companyRows.push({ ticker: `SC${sec}${i}`, sector: sec, marketCapCr: 3_000 });
      }
    }

    rampSeries("NIFTYBEES", 500, 510, 260);
    const r = await SUT.computeFrothGaugeSection();

    expect(r.inputs.universeCount).toBe(9);

    expect(r.inputs.smallcapMinusNifty90dPct).not.toBeNull();
    expect(r.inputs.smallcapMinusNifty90dPct!).toBeGreaterThan(5);
    expect(r.inputs.smallcapMinusNifty90dPct!).toBeLessThan(12);

    expect(r.inputs.topSectorSharePct).toBe(100);
  });

  test("no positive sector return anywhere → the concentration leg is null (no gain to concentrate)", async () => {
    rampSeries("F1", 110, 100, 260);
    rampSeries("F2", 110, 100, 260);
    rampSeries("F3", 110, 100, 260);
    companyRows = [
      { ticker: "F1", sector: "Energy", marketCapCr: 3_000 },
      { ticker: "F2", sector: "Energy", marketCapCr: 3_000 },
      { ticker: "F3", sector: "Energy", marketCapCr: 3_000 },
    ];
    const r = await SUT.computeFrothGaugeSection();
    expect(r.inputs.topSectorSharePct).toBeNull();
  });

  test("no NIFTYBEES history → the divergence leg is honestly absent (the note says so)", async () => {
    flatSeries("A", 100, 260);
    flatSeries("B", 100, 260);
    flatSeries("C", 100, 260);
    companyRows = [
      { ticker: "A", sector: "Consumer", marketCapCr: 1_000 },
      { ticker: "B", sector: "Consumer", marketCapCr: 1_000 },
      { ticker: "C", sector: "Consumer", marketCapCr: 1_000 },
    ];
    const r = await SUT.computeFrothGaugeSection();
    expect(r.inputs.smallcapMinusNifty90dPct).toBeNull();
    expect(r.notes.some((n) => n.includes("NIFTYBEES benchmark history"))).toBe(true);
  });
});
