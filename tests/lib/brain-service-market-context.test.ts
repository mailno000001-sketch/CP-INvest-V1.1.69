import { describe, expect, test, mock } from "bun:test";

const itcCloses: Array<{ ticker: string; dateKey: string; close: number }> = [];
{
  let d = new Date("2025-11-10T00:00:00Z");
  for (let i = 0; i < 260; i++) {
    const key = d.toISOString().slice(0, 10);
    itcCloses.push({ ticker: "ITC", dateKey: key, close: 400 + (32 * i) / 259 });
    d = new Date(d.getTime() + 86400000);
  }
}

const niftyPoints: Array<{ name: string; dateKey: string; value: number }> = [];
{
  let d = new Date("2025-11-10T00:00:00Z");
  for (let i = 0; i < 260; i++) {
    niftyPoints.push({ name: "NIFTY_50", dateKey: d.toISOString().slice(0, 10), value: 24000 + (800 * i) / 259 });
    d = new Date(d.getTime() + 86400000);
  }
}

const models: Record<string, Array<Record<string, unknown>>> = {
  company: [{ ticker: "ITC", name: "ITC Limited", sector: "Fast Moving Consumer Goods" }],
  monteCarloOutcome: [{ asOfKey: "2026-11-10", ticker: "ITC" }],
  stockPricePoint: itcCloses as unknown as Array<Record<string, unknown>>,
  analystEstimateSnapshot: [{ ticker: "ITC", dateKey: "2026-11-09", targetMeanPrice: 500 }],
  marketIndicatorPoint: niftyPoints as unknown as Array<Record<string, unknown>>,

  sentimentSnapshot: [
    { ticker: "ITC", dateKey: "2026-11-10", scorePct: 41.2, label: "BULLISH" },
    { ticker: "ITC", dateKey: "2026-11-01", scorePct: -5, label: "NEUTRAL" },
  ],
  creditRatingSnapshot: [{ ticker: "ITC", agency: "CRISIL", rating: "AAA", action: "reaffirmed", ratingDate: "2026-09-30" }],
  sebiOrderRow: [{ ticker: "ITC", orderNo: "WTM/2026/123", dateKey: "2026-08-02", category: "Enforcement" }],
  predictionSnapshot: [{ ticker: "ITC", dateKey: "2026-11-09", bearPct: -8, basePct: 14, bullPct: 31, confidence: "MEDIUM" }],
  fpiSectorFlowDay: [
    { dateKey: "2026-11-07", sector: "Fast Moving Consumer Goods", equityNetCr: 4120.5 },
    { dateKey: "2026-11-07", sector: "Information Technology", equityNetCr: -980.4 },
    { dateKey: "2026-10-24", sector: "Fast Moving Consumer Goods", equityNetCr: 99 },
  ],
  googleTrendRow: [
    { dateKey: "2026-11-10", rank: 1, query: "stock market", score: 100 },
    { dateKey: "2026-11-10", rank: 2, query: "nifty today", score: 90 },
    { dateKey: "2026-11-10", rank: 3, query: "mutual funds", score: 80 },
  ],
};

const fakeDb = new Proxy(
  {},
  {
    get: (_t, prop: string) => {
      const rows = models[prop] ?? [];
      return {
        findMany: async () => rows,
        findFirst: async () => (rows.length > 0 ? rows[rows.length - 1]! : null),
        findUnique: async () => null,
        create: async (d: { data?: unknown }) => d,
        createMany: async () => ({ count: rows.length }),
        count: async () => rows.length,
      };
    },
  },
);
mock.module("@/lib/db", () => ({ db: fakeDb }));
mock.module(require.resolve("@/lib/db"), () => ({ db: fakeDb }));

const SUT_PATH = require.resolve("../../src/lib/brain-service");
const SUT_FRESH = SUT_PATH + "?iso=market-context-test";
if (require.cache[SUT_PATH]) delete require.cache[SUT_PATH];
const { buildBrainCard } = (await import(SUT_FRESH)) as typeof import("../../src/lib/brain-service");

describe("Sankalp Wave 9 — the brain card consumes the six fetched context assets", () => {
  test("the ITC line carries every per-name note: sentiment, rating, SEBI order, prediction band, sector FPI flow", async () => {
    const card = await buildBrainCard(new Date("2026-11-12T04:00:00Z"));
    const itc = card.lines.find((l) => l.symbol === "ITC");
    expect(itc).toBeDefined();
    const notes = itc!.optimizerNotes.join(" | ");
    expect(notes).toContain("news sentiment +41 (BULLISH) as of 2026-11-10");
    expect(notes).toContain("credit rating CRISIL AAA (reaffirmed) dated 2026-09-30");
    expect(notes).toContain("SEBI order WTM/2026/123 (Enforcement) dated 2026-08-02");
    expect(notes).toContain("the prediction ledger's latest 12m band (as of 2026-11-09): bear -8% · base +14% · bull +31%, confidence MEDIUM");
    expect(notes).toContain("the sector's FPI fortnight flow +₹4,121cr (Fast Moving Consumer Goods)");
  });

  test("the card-level marketContext carries the FPI fortnight summary and the Google-Trends attention note", async () => {
    const card = await buildBrainCard(new Date("2026-11-12T04:00:00Z"));
    const ctx = card.marketContext.join(" || ");
    expect(ctx).toContain("FPI sector flows (fortnight ended 2026-11-07)");
    expect(ctx).toContain("Fast Moving Consumer Goods +₹4,121cr");
    expect(ctx).toContain("Information Technology −₹980cr");
    expect(ctx).toContain("India Google Trends (as of 2026-11-10)");
    expect(ctx).toContain('"stock market"');
  });

  test("an empty store is honest silence: no notes, no marketContext, never a crash (Rule 9.3 — unfetched is status, not a gap)", async () => {
    for (const k of Object.keys(models)) models[k] = [];
    const card = await buildBrainCard(new Date("2026-11-12T04:00:00Z"));
    expect(card.marketContext).toEqual([]);
    expect(card.lines).toEqual([]);
    expect(card.gaps.length).toBeGreaterThan(0);
  });
});
