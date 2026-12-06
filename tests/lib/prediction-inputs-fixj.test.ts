import { beforeEach, describe, expect, mock, test } from "bun:test";

let companyRows: Array<{
  ticker: string;
  name: string | null;
  price: number | null;
  sector: string | null;
  marketCapCr: number | null;
  id: string;
  financials: Array<{ year: number }>;
}> = [];
let appSettingRows: Array<{ key: string; value: string }> = [];
let predictionSnapshotRows: Array<{ ticker: string; method: string; createdAt: Date; confidence: string }> = [];

const emptyFindMany = async () => [];
const nullFindUnique = async () => null;
const nullFindFirst = async () => null;

const fakeDb = {
  company: {
    findUnique: async ({ where }: { where: { ticker: string } }) =>
      companyRows.find((c) => c.ticker === where.ticker) ?? null,

    findMany: async () => companyRows.map((c) => ({ id: c.id, sector: c.sector })),
  },
  liveStock: { findUnique: nullFindUnique, findMany: emptyFindMany },
  researchResult: { findUnique: nullFindUnique },
  financialYear: { findMany: emptyFindMany },
  orderWin: { findMany: emptyFindMany },
  scoreSnapshotRow: { findFirst: nullFindFirst },
  stockPricePoint: { findMany: emptyFindMany },
  sastTrade: { findMany: emptyFindMany },
  corporateActionRow: { findMany: emptyFindMany },
  analystEstimateSnapshot: { findMany: emptyFindMany },
  marketFlowDay: { findMany: emptyFindMany },
  marketIndicatorPoint: { findMany: emptyFindMany, findFirst: nullFindFirst },
  sentimentSnapshot: { findFirst: nullFindFirst },
  surveillanceFlag: { findMany: emptyFindMany },
  shareholdingSnapshot: { findMany: emptyFindMany },
  creditRatingSnapshot: { findFirst: nullFindFirst },
  earningsDate: { findFirst: nullFindFirst },
  appSetting: {
    findUnique: async ({ where }: { where: { key: string } }) =>
      appSettingRows.find((r) => r.key === where.key) ?? null,
  },
  predictionSnapshot: {
    findFirst: async ({ where }: { where: { ticker: string; method: string } }) =>
      [...predictionSnapshotRows]
        .filter((r) => r.ticker === where.ticker && r.method === where.method)
        .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())[0] ?? null,
  },
};

mock.module("@/lib/db", () => ({ db: fakeDb }));
mock.module(require.resolve("@/lib/db"), () => ({ db: fakeDb }));

const realAnalytics = await import(require.resolve("@/lib/analytics-service") + "?iso=prediction-inputs-fixj-test");
mock.module("@/lib/analytics-service", () => ({
  ...realAnalytics,
  getStockDetail: async () => null,
  getSectorCtxBySector: async () => ({ pe: null }),
}));

const SUT_PATH = require.resolve("../../src/lib/prediction-inputs");
const SUT_FRESH = SUT_PATH + "?iso=prediction-inputs-fixj-test";
if (require.cache[SUT_PATH]) delete require.cache[SUT_PATH];
const { buildStockInput } = (await import(SUT_FRESH)) as typeof import("../../src/lib/prediction-inputs");

const TICKER = "BLEND1";

function seedCompany(sector: string | null = "Consumer", marketCapCr: number | null = 150_000): void {
  companyRows = [
    {
      ticker: TICKER,
      name: "Blend Co",
      price: 100,
      sector,
      marketCapCr,
      id: "c-blend",
      financials: [],
    },
  ];
}

beforeEach(() => {
  companyRows = [];
  appSettingRows = [];
  predictionSnapshotRows = [];
});

describe("buildStockInput — the confidence-blend read (FIX-J, item 15)", () => {
  test("no store → confidenceBlend null (the driver-count tier stands, byte-identical engine output)", async () => {
    seedCompany();
    const input = await buildStockInput(TICKER, null);
    expect(input.confidenceBlend).toBeNull();
    expect(input.bandEmpiricalMultiplier).toBeNull();
  });

  test("a matching Consumer × large bucket with n ≥ 10 → the resolved blend object with the ONE bucket label", async () => {
    seedCompany();
    appSettingRows.push({
      key: "prediction-confidence-blend",
      value: JSON.stringify({
        version: 3,
        buckets: [
          { sector: "Consumer", sizeBucket: "large", hitRatePct: 68.75, n: 12 },
          { sector: "IT", sizeBucket: "mid", hitRatePct: 40, n: 30 },
        ],
        updatedAt: "2026-10-11T00:00:00.000Z",
        stats: { evaluatedSnapshots: 42, bucketsWritten: 2, signal: "excess" },
      }),
    });
    const input = await buildStockInput(TICKER, null);
    expect(input.confidenceBlend).toEqual({ bucket: "Consumer × large", hitRatePct: 68.75, n: 12 });

    expect(input.confidenceBlend?.bucket).not.toContain("IT");
  });

  test("a below-floor bucket (n < 10) → null (the read enforces the same floor the engine re-checks)", async () => {
    seedCompany();
    appSettingRows.push({
      key: "prediction-confidence-blend",
      value: JSON.stringify({ version: 1, buckets: [{ sector: "Consumer", sizeBucket: "large", hitRatePct: 90, n: 9 }], stats: { evaluatedSnapshots: 9, bucketsWritten: 0, signal: "excess" } }),
    });
    const input = await buildStockInput(TICKER, null);
    expect(input.confidenceBlend).toBeNull();
  });

  test("a store with NO matching bucket / a null sector leg / a damaged store → null, never garbage", async () => {

    seedCompany();
    appSettingRows.push({
      key: "prediction-confidence-blend",
      value: JSON.stringify({ version: 1, buckets: [{ sector: "IT", sizeBucket: "mid", hitRatePct: 60, n: 20 }], stats: { evaluatedSnapshots: 20, bucketsWritten: 1, signal: "absolute" } }),
    });
    expect((await buildStockInput(TICKER, null)).confidenceBlend).toBeNull();

    appSettingRows = [];
    seedCompany(null);
    appSettingRows.push({
      key: "prediction-confidence-blend",
      value: JSON.stringify({ version: 1, buckets: [{ sector: null, sizeBucket: "large", hitRatePct: 60, n: 20 }], stats: { evaluatedSnapshots: 20, bucketsWritten: 1, signal: "absolute" } }),
    });
    expect((await buildStockInput(TICKER, null)).confidenceBlend).toBeNull();

    appSettingRows = [{ key: "prediction-confidence-blend", value: "{damaged" }];
    expect((await buildStockInput(TICKER, null)).confidenceBlend).toBeNull();
  });
});

describe("buildStockInput — the empirical band-multiplier read (FIX-J, item 16)", () => {
  test("the tier of the stock's LATEST stored engine call resolves the multiplier (ONE bounded read)", async () => {
    seedCompany();
    appSettingRows.push({
      key: "prediction-band-calibration",
      value: JSON.stringify({
        version: 2,
        tiers: [
          { tier: "HIGH", coveragePct: 88, n: 30, multiplier: 0.87 },
          { tier: "MEDIUM", coveragePct: 55.6, n: 18, multiplier: 1.1 },
          { tier: "LOW", coveragePct: 40, n: 14, multiplier: 1.29 },
        ],
        updatedAt: "2026-10-11T00:00:00.000Z",
        stats: { evaluatedSnapshots: 62, tiersLearned: 3 },
      }),
    });
    predictionSnapshotRows = [
      { ticker: TICKER, method: "forward-prediction", createdAt: new Date("2026-09-01T00:00:00Z"), confidence: "MEDIUM" },
    ];
    const input = await buildStockInput(TICKER, null);
    expect(input.bandEmpiricalMultiplier).toBeCloseTo(1.1, 9);

    predictionSnapshotRows = [
      { ticker: TICKER, method: "forward-prediction", createdAt: new Date("2026-09-01T00:00:00Z"), confidence: "LOW" },
    ];
    expect((await buildStockInput(TICKER, null)).bandEmpiricalMultiplier).toBeCloseTo(1.29, 9);

    predictionSnapshotRows = [
      { ticker: TICKER, method: "forward-prediction", createdAt: new Date("2026-08-01T00:00:00Z"), confidence: "LOW" },
      { ticker: TICKER, method: "forward-prediction", createdAt: new Date("2026-09-01T00:00:00Z"), confidence: "HIGH" },
    ];
    expect((await buildStockInput(TICKER, null)).bandEmpiricalMultiplier).toBeCloseTo(0.87, 9);
  });

  test("an unlearned tier (×1.00 or below the 10-band floor) → null (decoration is not honesty)", async () => {
    seedCompany();
    predictionSnapshotRows = [
      { ticker: TICKER, method: "forward-prediction", createdAt: new Date("2026-09-01T00:00:00Z"), confidence: "HIGH" },
    ];

    appSettingRows.push({
      key: "prediction-band-calibration",
      value: JSON.stringify({ version: 1, tiers: [{ tier: "HIGH", coveragePct: 66.7, n: 40, multiplier: 1 }], stats: { evaluatedSnapshots: 40, tiersLearned: 1 } }),
    });
    expect((await buildStockInput(TICKER, null)).bandEmpiricalMultiplier).toBeNull();

    appSettingRows = [{
      key: "prediction-band-calibration",
      value: JSON.stringify({ version: 1, tiers: [{ tier: "HIGH", coveragePct: 20, n: 9, multiplier: 1 }], stats: { evaluatedSnapshots: 9, tiersLearned: 0 } }),
    }];
    expect((await buildStockInput(TICKER, null)).bandEmpiricalMultiplier).toBeNull();
  });

  test("no stored engine call / no store / a damaged store / an unknown stored tier → null, never garbage", async () => {
    seedCompany();
    appSettingRows.push({
      key: "prediction-band-calibration",
      value: JSON.stringify({ version: 1, tiers: [{ tier: "MEDIUM", coveragePct: 55.6, n: 18, multiplier: 1.1 }], stats: { evaluatedSnapshots: 18, tiersLearned: 1 } }),
    });

    expect((await buildStockInput(TICKER, null)).bandEmpiricalMultiplier).toBeNull();

    predictionSnapshotRows = [
      { ticker: TICKER, method: "forward-prediction", createdAt: new Date("2026-09-01T00:00:00Z"), confidence: "EXTREME" },
    ];
    expect((await buildStockInput(TICKER, null)).bandEmpiricalMultiplier).toBeNull();

    appSettingRows = [{ key: "prediction-band-calibration", value: "{damaged" }];
    predictionSnapshotRows = [
      { ticker: TICKER, method: "forward-prediction", createdAt: new Date("2026-09-01T00:00:00Z"), confidence: "MEDIUM" },
    ];
    expect((await buildStockInput(TICKER, null)).bandEmpiricalMultiplier).toBeNull();
  });
});

describe("buildStockInput — the two reads ride the same input object as the bias read (the threading contract)", () => {
  test("both resolved values ride the returned ForwardPredictionInput next to biasOffsetPct (ONE builder, one vocabulary)", async () => {
    seedCompany();
    appSettingRows.push(
      {
        key: "prediction-confidence-blend",
        value: JSON.stringify({ version: 1, buckets: [{ sector: "Consumer", sizeBucket: "large", hitRatePct: 68.75, n: 12 }], stats: { evaluatedSnapshots: 12, bucketsWritten: 1, signal: "excess" } }),
      },
      {
        key: "prediction-band-calibration",
        value: JSON.stringify({ version: 1, tiers: [{ tier: "MEDIUM", coveragePct: 55.6, n: 18, multiplier: 1.1 }], stats: { evaluatedSnapshots: 18, tiersLearned: 1 } }),
      },
    );
    predictionSnapshotRows = [
      { ticker: TICKER, method: "forward-prediction", createdAt: new Date("2026-09-01T00:00:00Z"), confidence: "MEDIUM" },
    ];
    const input = await buildStockInput(TICKER, null);

    expect(input.confidenceBlend).toEqual({ bucket: "Consumer × large", hitRatePct: 68.75, n: 12 });
    expect(input.bandEmpiricalMultiplier).toBeCloseTo(1.1, 9);
    expect(input.biasOffsetPct).toBeNull();
    expect(input.ticker).toBe(TICKER);
  });
});
