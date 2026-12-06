import { beforeEach, describe, expect, mock, test } from "bun:test";
import { matches, sortRows, type Row, type Seed } from "../helpers/fake-prisma-db";

const queried: Array<{ table: string; where: Row }> = [];

function query(table: string, rows: Row[], q: { where?: Row; orderBy?: unknown; take?: number } | undefined): Row[] {
  const where = (q?.where ?? {}) as Row;
  queried.push({ table, where });
  let out = rows.filter((r) => matches(r, where));
  if (q?.orderBy != null) out = sortRows(out, q.orderBy);
  if (typeof q?.take === "number" && q.take >= 0) out = out.slice(0, q.take);
  return out;
}

const MODEL_TABLES = [
  "company", "liveStock", "researchResult", "stockPricePoint", "quarterlyResult",
  "analystEstimateSnapshot", "financialYear", "orderWin", "scoreSnapshotRow", "sastTrade",
  "corporateActionRow", "bulkBlockDeal", "ratingActionRow", "marketIndicatorPoint",
  "regulatorDataPoint", "segmentResult", "bhavcopyArchiveRow", "conc allTranscript".replace(" ", ""),
  "fpiSectorFlowDay", "googleTrendRow", "shortInterestRow", "slbBhavcopyRow",
  "subsidiaryFinancial", "announcement", "marketFlowDay", "appSetting", "sentimentSnapshot",
  "surveillanceFlag", "shareholdingSnapshot", "creditRatingSnapshot", "earningsDate",
  "predictionSnapshot", "deliveryStatRow", "legalProceedingRow",
] as const;

let seed: Seed = {};

function fakeDbOf(): Record<string, unknown> {
  const db: Record<string, Record<string, unknown>> = {};
  for (const t of MODEL_TABLES) {
    db[t] = {
      findMany: async (q?: { where?: Row; orderBy?: unknown; take?: number }) => query(t, seed[t] ?? [], q),
      findFirst: async (q?: { where?: Row; orderBy?: unknown; take?: number }) => query(t, seed[t] ?? [], q)[0] ?? null,
      findUnique: async (q?: { where?: Row }) => {
        const w = (q?.where ?? {}) as Row;
        const [k, v] = Object.entries(w)[0] ?? [null, null];
        if (k == null) return null;
        return (seed[t] ?? []).find((r) => r[k] === v) ?? null;
      },
    };
  }
  return db as Record<string, unknown>;
}

mock.module("@/lib/db", () => ({ db: fakeDbOf() }));
mock.module(require.resolve("@/lib/db"), () => ({ db: fakeDbOf() }));

const realAnalytics = await import(require.resolve("@/lib/analytics-service") + "?iso=prediction-inputs-w4-test");
mock.module("@/lib/analytics-service", () => ({
  ...realAnalytics,
  getStockDetail: async () => null,
  getSectorCtxBySector: async () => ({ pe: null }),
}));

const SUT_PATH = require.resolve("../../src/lib/prediction-inputs");
const SUT_FRESH = SUT_PATH + "?iso=prediction-inputs-w4-test";

const BD_PATH = require.resolve("../../src/lib/market-data/bhavcopy-delivery");
const OO_PATH = require.resolve("../../src/lib/market-data/options-oi");
const BC_PATH = require.resolve("../../src/lib/market-data/breadth-compute");
const freshBD = (await import(BD_PATH + "?iso=prediction-inputs-w4-test-dep")) as typeof import("../../src/lib/market-data/bhavcopy-delivery");
const freshOO = (await import(OO_PATH + "?iso=prediction-inputs-w4-test-dep")) as typeof import("../../src/lib/market-data/options-oi");
const freshBC = (await import(BC_PATH + "?iso=prediction-inputs-w4-test-dep")) as typeof import("../../src/lib/market-data/breadth-compute");
for (const [alias, resolved, fresh] of [
  ["@/lib/market-data/bhavcopy-delivery", BD_PATH, freshBD],
  ["@/lib/market-data/options-oi", OO_PATH, freshOO],
  ["@/lib/market-data/breadth-compute", BC_PATH, freshBC],
] as const) {
  if (require.cache[resolved]) delete require.cache[resolved];
  mock.module(alias, () => ({ ...fresh }));
  mock.module(resolved, () => ({ ...fresh }));
}
if (require.cache[SUT_PATH]) delete require.cache[SUT_PATH];
const { buildStockInput, buildRegimeConditionalInput, matchNsdlSector, REGIME_PROMOTE_MIN_PROB, REGIME_PROMOTE_MIN_CLOSES } = (await import(
  SUT_FRESH
)) as typeof import("../../src/lib/prediction-inputs");

const DAY = 86_400_000;
const dayKeyAgo = (days: number): string => new Date(Date.now() - days * DAY).toISOString().slice(0, 10);

const TICKER = "W4CO";

function seedCompany(sector: string | null = "Banking"): void {
  seed.company = [
    {
      ticker: TICKER,
      name: "Wave Four Industries",
      price: 100,
      sector,
      marketCapCr: 150_000,
      id: "c-w4",
      financials: [{ year: 2025, pat: 1000, revenue: 5000 }],
    },
  ];
}

beforeEach(() => {
  seed = {};
  queried.length = 0;
  seedCompany();
});

describe("matchNsdlSector — the company-sector → NSDL-bucket matcher (pure)", () => {
  test("exact normalized match wins", () => {
    expect(matchNsdlSector("Financial Services", ["Financial Services", "Information Technology"])).toBe("Financial Services");
  });

  test("the documented synonym table: Banking → Financial Services; IT → Information Technology; Pharma → Pharmaceuticals", () => {
    const buckets = ["Financial Services", "Information Technology", "Pharmaceuticals", "Metals and Mining"];
    expect(matchNsdlSector("Banking", buckets)).toBe("Financial Services");
    expect(matchNsdlSector("IT", buckets)).toBe("Information Technology");
    expect(matchNsdlSector("Pharma", buckets)).toBe("Pharmaceuticals");
    expect(matchNsdlSector("Auto Ancillary", ["Automobile and Auto Components", "Fast Moving Consumer Goods"])).toBe(
      "Automobile and Auto Components",
    );
  });

  test("no honest match → null (never a guessed bucket)", () => {
    expect(matchNsdlSector("Potato Farming", ["Financial Services", "Information Technology"])).toBeNull();
    expect(matchNsdlSector("", ["Financial Services"])).toBeNull();
    expect(matchNsdlSector("Banking", [])).toBeNull();
  });

  test("a short word (< 5 chars) never fuzzy-matches on the substring path", () => {

    expect(matchNsdlSector("Oil", ["Soil Equipment Services"])).toBeNull();
  });
});

describe("buildStockInput — Wave 4 leg B: concall guidance (verified-only)", () => {
  test("a verified POSITIVE latest transcript threads guidanceTiltPct = +0.75", async () => {
    seed.concallTranscript = [
      {
        ticker: TICKER,
        quarterLabel: "Q4 FY26",
        heldOnKey: dayKeyAgo(30),
        summary: "We expect strong demand growth of 18% this fiscal.",
        toneNote: null,
        sourceName: "alphastreet",
        verified: true,
      },
    ];
    const input = await buildStockInput(TICKER);
    expect(input.guidanceTiltPct).toBe(0.75);
  });

  test("UNVERIFIED rows stay OUT (the fetcher's own law) — an unverified newer NEGATIVE cannot move the tilt", async () => {
    seed.concallTranscript = [
      {
        ticker: TICKER,
        quarterLabel: "Q4 FY26",
        heldOnKey: dayKeyAgo(30),
        summary: "We expect strong demand growth of 18% this fiscal.",
        toneNote: null,
        sourceName: "alphastreet",
        verified: true,
      },
      {
        ticker: TICKER,
        quarterLabel: "Q1 FY27",
        heldOnKey: dayKeyAgo(5),
        summary: "The company announced a guidance cut amid challenging macros.",
        toneNote: null,
        sourceName: "alphastreet",
        verified: false,
      },
    ];
    const input = await buildStockInput(TICKER);
    expect(input.guidanceTiltPct).toBe(0.75);
  });

  test("no concall rows → guidanceTiltPct null (honest abstain)", async () => {
    const input = await buildStockInput(TICKER);
    expect(input.guidanceTiltPct).toBeNull();
  });
});

describe("buildStockInput — Wave 4 leg C: FPI sector-flow persistence", () => {
  test("the company's Banking sector maps to NSDL's Financial Services bucket and 6-of-6 buying fortnights thread tilt +1", async () => {

    const fns = [10, 25, 40, 55, 70, 85].map(dayKeyAgo);
    seed.fpiSectorFlowDay = [
      ...fns.map((d) => ({ dateKey: d, sector: "Financial Services", equityNetCr: 100, aucEquityCr: 900_000 })),

      { dateKey: fns[0]!, sector: "Information Technology", equityNetCr: -5_000, aucEquityCr: null },
    ];
    const input = await buildStockInput(TICKER);
    expect(input.fpiSectorTiltPct).toBe(1);
  });

  test("an unmappable sector abstains honestly (null, never a guessed bucket)", async () => {
    seedCompany("Potato Farming");
    seed.fpiSectorFlowDay = [{ dateKey: dayKeyAgo(20), sector: "Financial Services", equityNetCr: 100 }];
    const input = await buildStockInput(TICKER);
    expect(input.fpiSectorTiltPct).toBeNull();
  });

  test("no stored FPI rows → null", async () => {
    const input = await buildStockInput(TICKER);
    expect(input.fpiSectorTiltPct).toBeNull();
  });
});

describe("buildStockInput — Wave 4 leg D: retail attention (Google Trends)", () => {
  test("3 recent hit days vs 1 prior threads retailInterestTiltPct = +0.5", async () => {
    seed.googleTrendRow = [
      ...[3, 8, 14].map((ago, i) => ({ dateKey: dayKeyAgo(ago), rank: i + 1, query: "wave four industries share price" })),
      { dateKey: dayKeyAgo(38), rank: 7, query: "wave four industries order win" },

      { dateKey: dayKeyAgo(4), rank: 2, query: "ipl 2026 final" },
    ];
    const input = await buildStockInput(TICKER);
    expect(input.retailInterestTiltPct).toBe(0.5);
  });

  test("absent from the trending lists → null (no attention story invented from silence)", async () => {
    seed.googleTrendRow = [{ dateKey: dayKeyAgo(4), rank: 1, query: "ipl 2026 final" }];
    const input = await buildStockInput(TICKER);
    expect(input.retailInterestTiltPct).toBeNull();
  });
});

describe("buildStockInput — Wave 4 leg E: the bear-evidence block (SHOWN, NOT SCORED)", () => {
  beforeEach(() => {
    seed.shortInterestRow = [
      { dateKey: dayKeyAgo(35), symbol: TICKER, shortQty: BigInt(100_000), shortValueCr: 12.5, pctOfEquity: 1.2 },
      { dateKey: dayKeyAgo(5), symbol: TICKER, shortQty: BigInt(130_000), shortValueCr: 16.25, pctOfEquity: 1.75 },
    ];
    seed.slbBhavcopyRow = [
      { dateKey: dayKeyAgo(5), symbol: TICKER, lendableQty: BigInt(1_000_000), borrowedQty: BigInt(600_000), lendingFeePct: 12.5 },
    ];
    seed.subsidiaryFinancial = [
      { parentTicker: TICKER, subsidiaryName: "Bleeding Retail Pvt Ltd", patCr: -500, revenueCr: 2_500, ownershipPct: 100 },
      { parentTicker: TICKER, subsidiaryName: "Healthy Logistics Pvt Ltd", patCr: 120, revenueCr: 800, ownershipPct: 100 },
    ];
  });

  test("all three legs thread: short +30% RISING · SLB 60% · subsidiary stress score 2", async () => {
    const input = await buildStockInput(TICKER);
    expect(input.bearEvidence).not.toBeNull();
    expect(input.bearEvidence!.shortInterestRisingPct).toBeCloseTo(30, 6);
    expect(input.bearEvidence!.shortPctOfEquity).toBe(1.75);
    expect(input.bearEvidence!.slbUtilizationPct).toBe(60);
    expect(input.bearEvidence!.subsidiaryStressScore).toBe(2);
    expect(input.bearEvidence!.note).toContain("BEAR EVIDENCE");

  });

  test("a different symbol's short rows never leak in", async () => {
    seed.shortInterestRow = [
      { dateKey: dayKeyAgo(35), symbol: "OTHER", shortQty: BigInt(999_999), shortValueCr: 99, pctOfEquity: 9 },
      { dateKey: dayKeyAgo(5), symbol: "OTHER", shortQty: BigInt(1_299_999), shortValueCr: 199, pctOfEquity: 19 },
    ];
    const input = await buildStockInput(TICKER);

    expect(input.bearEvidence).not.toBeNull();
    expect(input.bearEvidence!.shortInterestRisingPct).toBeNull();
    expect(input.bearEvidence!.shortPctOfEquity).toBeNull();
    expect(input.bearEvidence!.slbUtilizationPct).toBe(60);
  });

  test("no bear rows at all → the block still renders with honest abstaining legs", async () => {
    seed.shortInterestRow = [];
    seed.slbBhavcopyRow = [];
    seed.subsidiaryFinancial = [];
    const input = await buildStockInput(TICKER);
    expect(input.bearEvidence).not.toBeNull();
    expect(input.bearEvidence!.shortInterestRisingPct).toBeNull();
    expect(input.bearEvidence!.slbUtilizationPct).toBeNull();
    expect(input.bearEvidence!.subsidiaryStressScore).toBeNull();
  });
});

describe("buildStockInput — Wave 4 leg A: the stored-news note (Google-News-RSS read back)", () => {
  test("stored Announcement news rows thread the count-by-source note", async () => {
    seed.announcement = [
      { ticker: TICKER, category: "news", dateKey: dayKeyAgo(3), source: "google-news-rss", title: "Wave Four Industries wins ₹500 cr order", url: "https://example.com/1", snippet: "The company announced a large order win." },
      { ticker: TICKER, category: "news", dateKey: dayKeyAgo(6), source: "google-news-rss", title: "Wave Four Industries Q4 results preview", url: "https://example.com/2", snippet: "Street expects strong margins." },

      { ticker: TICKER, category: "board-meeting", dateKey: dayKeyAgo(2), source: "bse-corp-calendar", title: "Board meeting on Friday", url: "https://example.com/3", snippet: null },
    ];
    const input = await buildStockInput(TICKER);
    expect(input.storedNewsNote).toContain("2 stored news headline(s) in the last 30 days (2 google-news-rss)");
    expect(input.storedNewsNote).toContain("Wave Four Industries wins");
  });

  test("no stored news rows → null (never fabricated)", async () => {
    const input = await buildStockInput(TICKER);
    expect(input.storedNewsNote).toBeNull();
  });
});

describe("buildStockInput — Wave 4 item J: ALL SEVEN stored regulator series feed the Granger gate", () => {
  test("the assembly queries all 7 regulators with their documented metric keys (the 2-series era is over)", async () => {

    seed.marketIndicatorPoint = Array.from({ length: 30 }, (_, i) => ({
      name: "NIFTY_50",
      dateKey: dayKeyAgo(60 - i),
      value: 22_000 + i * 10,
    }));
    seed.regulatorDataPoint = [
      { regulator: "TRAI", metricKey: "WIRELESS_VLR_SUBSCRIBERS", periodLabel: "2026-01", value: 1_150_000_000 },
      { regulator: "TRAI", metricKey: "WIRELESS_VLR_SUBSCRIBERS", periodLabel: "2026-02", value: 1_151_000_000 },
    ];
    const input = await buildStockInput(TICKER);
    expect(input.regulatorDemandTiltPct).toBeNull();

    const regQueries = queried.filter((q) => q.table === "regulatorDataPoint");
    const byRegulator = new Map(regQueries.map((q) => [String((q.where as Row).regulator), String((q.where as Row).metricKey)]));

    expect([...byRegulator.keys()].sort()).toEqual([
      "AMFI", "CDSL", "CEA", "GSTN", "IMD", "IRDAI", "NPCI", "NSDL", "PPAC", "SIAM", "TRAI", "USFDA",
    ]);
    expect(byRegulator.get("TRAI")).toBe("WIRELESS_VLR_SUBSCRIBERS");
    expect(byRegulator.get("IRDAI")).toBe("PREMIUM_GROWTH_PCT");
    expect(byRegulator.get("CEA")).toBe("POWER_PLF_PCT");
    expect(byRegulator.get("PPAC")).toBe("PETROL_DELHI");
    expect(byRegulator.get("USFDA")).toBe("FDA_483_OBSERVATIONS_INDIA");
    expect(byRegulator.get("SIAM")).toBe("PASSENGER_VEHICLES_DISPATCHES");
    expect(byRegulator.get("NPCI")).toBe("UPI_VOLUME_CR");
  });

  test("a DAILY-labelled series reduces to month-end before alignment (the PPAC/CEA shapes)", async () => {
    seed.marketIndicatorPoint = Array.from({ length: 30 }, (_, i) => ({
      name: "NIFTY_50",
      dateKey: dayKeyAgo(60 - i),
      value: 22_000 + i * 10,
    }));
    seed.regulatorDataPoint = [
      { regulator: "PPAC", metricKey: "PETROL_DELHI", periodLabel: "2026-01-05", value: 94.5 },
      { regulator: "PPAC", metricKey: "PETROL_DELHI", periodLabel: "2026-01-20", value: 95.0 },
      { regulator: "PPAC", metricKey: "PETROL_DELHI", periodLabel: "2026-02-05", value: 95.5 },
      { regulator: "PPAC", metricKey: "PETROL_DELHI", periodLabel: "2026-02-20", value: 96.0 },
    ];
    const input = await buildStockInput(TICKER);

    expect(input.regulatorDemandTiltPct).toBeNull();
  });
});

describe("buildStockInput — Wave 4 item I: the regime-v2 market-context note", () => {
  test("empty market tables → null (no guessed weather report)", async () => {
    const input = await buildStockInput(TICKER);
    expect(input.marketContextNote).toBeNull();
  });

  test("a stored market → the note assembles the regime verdict + the VIX + the delivery legs, each labelled (hand-derived)", async () => {

    seed.marketFlowDay = Array.from({ length: 30 }, (_, i) => ({
      dateKey: dayKeyAgo(30 - i),
      fiiNetCr: 2000,
      diiNetCr: 0,
      niftyClose: 24000,
    }));

    seed.marketIndicatorPoint = [
      { name: "GSEC_10Y", dateKey: dayKeyAgo(29), value: 7.3 },
      { name: "GSEC_10Y", dateKey: dayKeyAgo(0), value: 7.0 },
      ...Array.from({ length: 25 }, (_, i) => ({ name: "INDIA_VIX", dateKey: dayKeyAgo(25 - i), value: i === 24 ? 12 : 20 })),
    ];

    seed.deliveryStatRow = Array.from({ length: 12 }, (_, i) => ({
      ticker: TICKER,
      dateKey: dayKeyAgo(12 - i),
      deliveryPct: 30 + 2 * i,
    }));
    seed.stockPricePoint = [
      { ticker: TICKER, dateKey: dayKeyAgo(1), close: 100, adjustedClose: null },
      { ticker: TICKER, dateKey: dayKeyAgo(0), close: 102, adjustedClose: null },
    ];

    const input = await buildStockInput(TICKER);
    expect(input.marketContextNote).not.toBeNull();

    expect(input.marketContextNote).toContain("Market context (regime v2 legs):");
    expect(input.marketContextNote).toContain("regime BULLISH (tilt +2.50%/yr");
    expect(input.marketContextNote).toContain("India VIX CALM");
    expect(input.marketContextNote).toContain("delivery ACCUMULATION-LEANING (percentile 92)");

    expect(input.regimeTiltPct).toBe(2.5);
  });
});

describe("buildRegimeConditionalInput — the OD1 regime-conditioning promotion", () => {

  function niftyBullCloses(): Row[] {
    const rets: number[] = [];
    for (let i = 0; i < 140; i++) rets.push(i % 2 === 0 ? -0.005 : -0.003);
    for (let i = 0; i < 320; i++) rets.push(i % 2 === 0 ? 0.0004 : -0.0004);
    for (let i = 0; i < 140; i++) rets.push(i % 5 === 0 ? 0.007 : 0.005);
    const rows: Row[] = [];
    const t0 = Date.now() - rets.length * DAY;
    let v = 100;
    rows.push({ name: "NIFTY_50", dateKey: new Date(t0).toISOString().slice(0, 10), value: v });
    for (let i = 0; i < rets.length; i++) {
      v = v * (1 + rets[i]!);
      rows.push({ name: "NIFTY_50", dateKey: new Date(t0 + (i + 1) * DAY).toISOString().slice(0, 10), value: Number(v.toFixed(6)) });
    }
    return rows;
  }

  test("thin NIFTY history (< 400 closes) → null (the fit refuses; the prediction stays byte-identical)", async () => {
    expect(REGIME_PROMOTE_MIN_CLOSES).toBe(400);
    expect(REGIME_PROMOTE_MIN_PROB).toBe(0.6);
    seed.marketIndicatorPoint = niftyBullCloses().slice(0, 399);
    const out = await buildRegimeConditionalInput();
    expect(out).toBeNull();
  });

  test("no NIFTY rows at all → null", async () => {
    const out = await buildRegimeConditionalInput();
    expect(out).toBeNull();
  });

  test("a confident BULL state with 40 matured windows: momentum IC +1 (railed ×1.5 — the OD4-widened [0.5,1.5] law), every family's n disclosed", async () => {
    seed.marketIndicatorPoint = niftyBullCloses();

    const now = Date.now();
    const priceRows: Row[] = [];
    const snapRows: Row[] = [];
    for (let i = 0; i < 40; i++) {
      const createdAt = new Date(now - (440 - i) * DAY);
      const dateKey = createdAt.toISOString().slice(0, 10);
      snapRows.push({
        ticker: TICKER,
        method: "forward-prediction",
        horizonMonths: 12,
        basePct: 10,
        priceAtPrediction: 100,
        dateKey,
        createdAt,
        driversJson: JSON.stringify({ momentumScore: i + 1, pe: 20, qualityScore: 68, technicalMomentumPct: 5 }),
      });
    }

    const earliest = now - 440 * DAY;
    for (let d = 0; d <= 440; d += 1) {
      const frac = d / 440;
      priceRows.push({
        ticker: TICKER,
        dateKey: new Date(earliest + d * DAY).toISOString().slice(0, 10),
        close: Number((100 * (1 + 0.9 * frac)).toFixed(6)),
        adjustedClose: null,
      });
    }
    seed.predictionSnapshot = snapRows;
    seed.stockPricePoint = priceRows;

    const out = await buildRegimeConditionalInput();
    expect(out).not.toBeNull();
    expect(out!.regimeState).toBe("BULL");
    expect(out!.currentStateProb).toBe(1);

    expect(out!.regimeMultipliers.momentum).toBe(1.5);

    expect(out!.regimeMultipliers.valuation).toBe(1);
    expect(out!.regimeMultipliers.quality).toBe(1);
    expect(out!.regimeMultipliers.technical).toBe(1);

    expect(out!.regimeMultiplierNs).toEqual({ momentum: 40, valuation: 40, technical: 40, quality: 40 });
    expect(out!.note).toContain("BULL");
    expect(out!.note).toContain("100%");
    expect(out!.note).toContain("30-row floor");
  });

  test("rows without a stored prediction price can never resolve a realized move — the multipliers stay ×1.000, named", async () => {
    seed.marketIndicatorPoint = niftyBullCloses();
    const now = Date.now();
    seed.predictionSnapshot = Array.from({ length: 40 }, (_, i) => ({
      ticker: TICKER,
      method: "forward-prediction",
      horizonMonths: 12,
      basePct: 10,
      priceAtPrediction: null,
      dateKey: new Date(now - (440 - i) * DAY).toISOString().slice(0, 10),
      createdAt: new Date(now - (440 - i) * DAY),
      driversJson: JSON.stringify({ momentumScore: i + 1, pe: 20, qualityScore: 68, technicalMomentumPct: 5 }),
    }));
    const out = await buildRegimeConditionalInput();
    expect(out).not.toBeNull();
    expect(out!.regimeMultipliers.momentum).toBe(1);
    expect(out!.regimeMultipliers.valuation).toBe(1);
    expect(out!.regimeMultipliers.technical).toBe(1);
    expect(out!.regimeMultipliers.quality).toBe(1);
    expect(out!.note).toContain("honestly withheld");
  });

  test("a confident state with NO matured rows → null (nothing to promote)", async () => {
    seed.marketIndicatorPoint = niftyBullCloses();
    const out = await buildRegimeConditionalInput();
    expect(out).toBeNull();
  });
});
