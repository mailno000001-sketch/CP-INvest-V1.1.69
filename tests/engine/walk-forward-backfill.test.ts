import { describe, expect, test } from "bun:test";
import {
  buildReconstructionInput,
  FY_PUBLICATION_LAG_DAYS,
  fyEndDateKey,
  fyPublicationDateKey,
  planWalkForwardMonths,
  purgedTrainTestSplit,
  PURGED_SPLIT_DEFAULT_EMBARGO_MONTHS,
  PURGED_SPLIT_DEFAULT_HOLDOUT,
  RECONSTRUCTION_DRIVER_KEYS,
} from "../../src/lib/engine/walk-forward-backfill";

describe("planWalkForwardMonths — the month-end ladder", () => {
  test("the current (incomplete) month is excluded; each date is the LAST calendar day; oldest → newest", () => {
    const out = planWalkForwardMonths({ today: new Date("2026-10-12T10:30:00Z"), months: 4 });
    expect(out).toEqual(["2026-06-30", "2026-07-31", "2026-08-31", "2026-09-30"]);
  });

  test("leap February carries 29 days (2024-02-29), and the ladder works across the year boundary", () => {
    expect(planWalkForwardMonths({ today: new Date("2024-03-15T00:00:00Z"), months: 3 })).toEqual([
      "2023-12-31",
      "2024-01-31",
      "2024-02-29",
    ]);
    expect(planWalkForwardMonths({ today: new Date("2025-01-05T00:00:00Z"), months: 2 })).toEqual([
      "2024-11-30",
      "2024-12-31",
    ]);
  });

  test("a string `today` works identically to a Date (the route passes either)", () => {
    expect(planWalkForwardMonths({ today: "2026-10-12", months: 1 })).toEqual(["2026-09-30"]);
  });

  test("bounds are clamped: months ≤ 0 → 1, months > 120 → 120, NaN → the 24 default", () => {
    expect(planWalkForwardMonths({ today: "2026-10-12", months: 0 })).toHaveLength(1);
    expect(planWalkForwardMonths({ today: "2026-10-12", months: -5 })).toHaveLength(1);
    expect(planWalkForwardMonths({ today: "2026-10-12", months: 500 })).toHaveLength(120);
    expect(planWalkForwardMonths({ today: "2026-10-12", months: Number.NaN })).toHaveLength(24);
  });

  test("the 24-month default from the spec: 2026-10-12 → 2024-10-31 .. 2026-09-30", () => {
    const out = planWalkForwardMonths({ today: "2026-10-12", months: 24 });
    expect(out).toHaveLength(24);
    expect(out[0]).toBe("2024-10-31");
    expect(out[out.length - 1]).toBe("2026-09-30");
  });
});

describe("fyEndDateKey / fyPublicationDateKey — the Indian fiscal-year conventions", () => {
  test("FY2024 ends 2024-03-31 (year = the year in which the FY ends)", () => {
    expect(fyEndDateKey(2024)).toBe("2024-03-31");
    expect(fyEndDateKey(1998)).toBe("1998-03-31");
  });

  test("publication gate (review F2): FY end + exactly 45 days — 2024-03-31 → 2024-05-15", () => {
    expect(FY_PUBLICATION_LAG_DAYS).toBe(45);
    expect(fyPublicationDateKey(2024)).toBe("2024-05-15");
    expect(fyPublicationDateKey(1998)).toBe("1998-05-15");
  });
});

const FY_ROWS = [
  { year: 2020, fiscalYear: "FY2020", revenue: 100, pat: 8, eps: 10, ebit: 14, equity: 60, totalDebt: 22, cash: 5 },
  { year: 2021, fiscalYear: "FY2021", revenue: 110, pat: 8.8, eps: 11, ebit: 15, equity: 64, totalDebt: 20, cash: 5 },
  { year: 2022, fiscalYear: "FY2022", revenue: 121, pat: 9.68, eps: 12, ebit: 16, equity: 70, totalDebt: 18, cash: 6 },
  { year: 2023, fiscalYear: "FY2023", revenue: 133.1, pat: 10.648, eps: 13, ebit: 18, equity: 76, totalDebt: 16, cash: 6 },
  { year: 2024, fiscalYear: "FY2024", revenue: 146.41, pat: 11.7128, eps: 14, ebit: 20, equity: 80, totalDebt: 20, cash: 7 },
  { year: 2025, fiscalYear: "FY2025", revenue: 999, pat: 99.9, eps: 99, ebit: 99, equity: 99, totalDebt: 99, cash: 9 },
];

function asOfCloses(): Array<{ dateKey: string; close: number }> {
  const out: Array<{ dateKey: string; close: number }> = [];
  const start = Date.parse("2024-01-02T00:00:00Z");
  for (let i = 0; i < 120; i++) {
    out.push({ dateKey: new Date(start + i * 86_400_000).toISOString().slice(0, 10), close: i < 70 ? 100 : 140 });
  }

  out.push({ dateKey: "2024-07-15", close: 999 });
  return out;
}

const ARGS = {
  asOfDate: "2024-06-30",
  ticker: "TESTCO",
  name: "Test Company",
  fyRows: FY_ROWS,
  priceCloses: asOfCloses(),
  sectorMedianPe: 20,
} as const;

describe("buildReconstructionInput — the as-of honesty rules", () => {
  test("the future FY2025 row is dropped (its figures are not public at a 2024-06-30 as-of)", () => {
    const plan = buildReconstructionInput({ ...ARGS });
    expect(plan.fyRowsUsed).toBe(5);
    expect(plan.input.earningsCagrPct).not.toBeNull();
  });

  test("publication-lag gate (review F2): at asOf 2024-04-30 the FY2024 row is NOT yet public — the SEBI window closes 2024-05-15", () => {
    const plan = buildReconstructionInput({ ...ARGS, asOfDate: "2024-04-30" });
    expect(plan.fyRowsUsed).toBe(4);
    expect(plan.input.pe).toBeCloseTo(140 / 13, 9);

    expect(plan.input.earningsCagrPct).toBeCloseTo(10, 6);

    expect(plan.closesUsed).toBe(120);
    expect(plan.input.price).toBe(140);

    expect(buildReconstructionInput({ ...ARGS, asOfDate: "2024-05-14" }).fyRowsUsed).toBe(4);
    expect(buildReconstructionInput({ ...ARGS, asOfDate: "2024-05-15" }).fyRowsUsed).toBe(5);

    expect(buildReconstructionInput({ ...ARGS, asOfDate: "2024-06-30" }).fyRowsUsed).toBe(5);
  });

  test("closes after the as-of date are dropped — the last close ≤ asOf is the price (140, never the 999 leak)", () => {
    const plan = buildReconstructionInput({ ...ARGS });
    expect(plan.closesUsed).toBe(120);
    expect(plan.input.price).toBe(140);
  });

  test("the CAGRs reuse the live builder's fieldCagr math: the 10%/yr fixture reads exactly 10", () => {
    const plan = buildReconstructionInput({ ...ARGS });

    expect(plan.input.earningsCagrPct).toBeCloseTo(10, 6);
    expect(plan.input.revenueCagrPct).toBeCloseTo(10, 6);
  });

  test("pe = price / the latest as-of EPS (140 / 14 = 10)", () => {
    const plan = buildReconstructionInput({ ...ARGS });
    expect(plan.input.pe).toBeCloseTo(10, 9);
  });

  test("pe walks back to the most recent FY that DISCLOSED an EPS; a non-positive EPS → null, never a negative multiple", () => {
    const plan = buildReconstructionInput({
      ...ARGS,
      fyRows: FY_ROWS.map((r) => (r.year === 2024 ? { ...r, eps: null } : r)),
    });
    expect(plan.input.pe).toBeCloseTo(140 / 13, 9);
    const negative = buildReconstructionInput({
      ...ARGS,
      fyRows: FY_ROWS.map((r) => ({ ...r, eps: r.year >= 2023 ? -5 : 10 })),
    });
    expect(negative.input.pe).toBeNull();
  });

  test("rocePct = the metrics kernel's own formula: EBIT 20 / avg capital employed ((92+100)/2) = 20.8333%", () => {
    const plan = buildReconstructionInput({ ...ARGS });
    expect(plan.input.rocePct).toBeCloseTo((20 / 96) * 100, 6);
  });

  test("technicalMomentumPct = the simplified 50-day-SMA term (price 140 vs SMA50 140 → 0; a second fixture 24.3781%)", () => {
    const plan = buildReconstructionInput({ ...ARGS });
    expect(plan.input.technicalMomentumPct).toBeCloseTo(0, 9);

    const closes: Array<{ dateKey: string; close: number }> = [];
    const start2 = Date.parse("2024-01-01T00:00:00Z");
    for (let i = 0; i < 55; i++) {
      closes.push({ dateKey: new Date(start2 + i * 86_400_000).toISOString().slice(0, 10), close: i < 5 ? 100 : i < 54 ? 200 : 250 });
    }
    const plan2 = buildReconstructionInput({ ...ARGS, priceCloses: closes });
    expect(plan2.input.technicalMomentumPct).toBeCloseTo(((250 - 201) / 201) * 100, 6);
  });

  test("below 55 closes there is honestly no technical term; below 253 no momentum score", () => {
    const plan = buildReconstructionInput({ ...ARGS, priceCloses: asOfCloses().slice(-40) });
    expect(plan.input.technicalMomentumPct).toBeNull();
    expect(plan.input.momentumScore).toBeNull();
  });

  test("at ≥ 253 as-of closes the momentum engine itself runs over the as-of window", () => {
    const closes: Array<{ dateKey: string; close: number }> = [];
    const start = Date.parse("2023-01-02T00:00:00Z");
    for (let i = 0; i < 260; i++) {
      closes.push({ dateKey: new Date(start + i * 86_400_000).toISOString().slice(0, 10), close: 100 + i });
    }
    const plan = buildReconstructionInput({ ...ARGS, priceCloses: closes });
    expect(plan.input.momentumScore).not.toBeNull();
    expect(plan.input.momentumScore as number).toBeGreaterThanOrEqual(0);
    expect(plan.input.momentumScore as number).toBeLessThanOrEqual(100);
  });

  test("review F4 — the stored NIFTY_50 benchmark (≤ asOf) makes the relative-strength leg score like the live path", () => {

    const closes: Array<{ dateKey: string; close: number }> = [];
    const start = Date.parse("2023-01-02T00:00:00Z");
    for (let i = 0; i < 260; i++) {
      closes.push({ dateKey: new Date(start + i * 86_400_000).toISOString().slice(0, 10), close: 100 + i });
    }
    const noBench = buildReconstructionInput({ ...ARGS, priceCloses: closes });
    expect(noBench.input.momentumScore).toBe(70);

    const benchFlat: Array<{ dateKey: string; close: number }> = [];
    for (let i = 0; i < 260; i++) {
      benchFlat.push({ dateKey: new Date(start + i * 86_400_000).toISOString().slice(0, 10), close: 100 });
    }
    const withBench = buildReconstructionInput({ ...ARGS, priceCloses: closes, benchmarkCloses: benchFlat });
    expect(withBench.input.momentumScore).toBe(90);

    const withLeak = buildReconstructionInput({
      ...ARGS,
      priceCloses: closes,
      benchmarkCloses: [...benchFlat, { dateKey: "2024-07-15", close: 999 }],
    });
    expect(withLeak.input.momentumScore).toBe(90);

    const shortBench = buildReconstructionInput({ ...ARGS, priceCloses: closes, benchmarkCloses: benchFlat.slice(0, 200) });
    expect(shortBench.input.momentumScore).toBe(70);
  });

  test("review F4 — the stored volumes make the volume-confirmation leg score like the live path", () => {
    const closes: Array<{ dateKey: string; close: number; volume: number | null }> = [];
    const start = Date.parse("2023-01-02T00:00:00Z");
    for (let i = 0; i < 260; i++) {
      closes.push({
        dateKey: new Date(start + i * 86_400_000).toISOString().slice(0, 10),
        close: 100 + i,

        volume: i < 240 ? 1_000_000 : 400_000,
      });
    }
    const plan = buildReconstructionInput({ ...ARGS, priceCloses: closes });

    expect(plan.input.momentumScore).toBe(60);

    const nullVols = closes.map((c) => ({ ...c, volume: null }));
    const planNull = buildReconstructionInput({ ...ARGS, priceCloses: nullVols });
    expect(planNull.input.momentumScore).toBe(70);
  });

  test("everything not knowable as-of is null — the 17-driver list's unknowable legs never fabricate", () => {
    const plan = buildReconstructionInput({ ...ARGS });
    const i = plan.input;
    expect(i.iiScore).toBeNull();
    expect(i.qualityScore).toBeNull();
    expect(i.orderMomentumPct).toBeNull();
    expect(i.orderWins12m).toBeNull();
    expect(i.scoreTrendPct).toBeNull();
    expect(i.insiderNetPct).toBeNull();
    expect(i.corporateActionTiltPct).toBeNull();
    expect(i.investorConsensusScore).toBeNull();
    expect(i.revisionTiltPct).toBeNull();
    expect(i.regimeTiltPct).toBeNull();
    expect(i.consensusForwardGrowthPct).toBeNull();
    expect(i.sentimentScorePct).toBeNull();
    expect(i.surveillanceTiltPct).toBeNull();
  });

  test("exitPeContext (finite > 0) becomes the input's driverOverrides.exitPe; nonsense is ignored", () => {
    const withCtx = buildReconstructionInput({ ...ARGS, exitPeContext: 22 });
    expect(withCtx.input.driverOverrides).toEqual({ exitPe: 22 });
    for (const bad of [null, 0, -5, Number.NaN]) {
      const p = buildReconstructionInput({ ...ARGS, exitPeContext: bad });
      expect(p.input.driverOverrides).toBeUndefined();
    }
  });
});

describe("buildReconstructionInput — the honest as-of note", () => {
  test("the note counts the drivers available out of the 17 and names the absent legs", () => {
    const plan = buildReconstructionInput({ ...ARGS });
    expect(RECONSTRUCTION_DRIVER_KEYS).toHaveLength(17);

    expect(plan.driversAvailable).toBe(7);
    expect(plan.driversTotal).toBe(17);
    expect(plan.absentLegs).toEqual([
      "master scores",
      "order wins",
      "score trend",
      "insider trades",
      "corporate actions",
      "master consensus",
      "analyst consensus",
      "market regime",
    ]);
    expect(plan.note).toBe(
      "reconstructed: 7 of 17 drivers available as of 2024-06-30 — master scores, order wins, score trend, insider trades, corporate actions, master consensus, analyst consensus, market regime legs absent (not knowable then)",
    );
  });

  test("without a sector median the count drops to 6 of 17 (the honest no-valuation case)", () => {
    const plan = buildReconstructionInput({ ...ARGS, sectorMedianPe: null });
    expect(plan.driversAvailable).toBe(6);
    expect(plan.input.sectorMedianPe).toBeNull();
    expect(plan.note).toContain("reconstructed: 6 of 17 drivers available as of 2024-06-30");
  });

  test("a thin record (one FY) still builds — the plan carries honest nulls, the ROUTE decides eligibility", () => {
    const plan = buildReconstructionInput({ ...ARGS, fyRows: [FY_ROWS[4]] });
    expect(plan.fyRowsUsed).toBe(1);
    expect(plan.input.earningsCagrPct).toBeNull();
    expect(plan.input.revenueCagrPct).toBeNull();
    expect(plan.input.rocePct).toBeCloseTo((20 / 100) * 100, 6);
    expect(plan.note).toContain("reconstructed: 5 of 17");
  });
});

describe("walk-forward-backfill · purgedTrainTestSplit (D15)", () => {
  const DAY = 86_400_000;
  const NOW = 1_900_000_000_000;

  test("hand-derived pin: train rows inside 12m of the hold-out are ALL purged (the old leak)", () => {

    const samples = Array.from({ length: 10 }, (_, i) => ({
      atMs: NOW - (10 + i * 10) * DAY,
      horizonMonths: 12,
    }));
    const res = purgedTrainTestSplit(samples)!;
    expect(res.testIdx).toHaveLength(3);
    expect(res.trainIdx).toHaveLength(0);
    expect(res.purgedFromTrain).toBe(7);
    expect(res.embargoedFromTrain).toBe(0);
  });

  test("hand-derived pin: old train rows (740+ days) all survive; 14/6-style splits stay intact", () => {

    const train = [800, 790, 780, 770, 760, 750, 740].map((d) => ({ atMs: NOW - d * DAY, horizonMonths: 12 }));
    const test = [30, 20, 10].map((d) => ({ atMs: NOW - d * DAY, horizonMonths: 12 }));
    const res = purgedTrainTestSplit([...train, ...test])!;
    expect(res.trainIdx).toHaveLength(7);
    expect(res.testIdx).toHaveLength(3);
    expect(res.purgedFromTrain).toBe(0);
    expect(res.embargoedFromTrain).toBe(0);

    expect(res.trainIdx).toEqual([0, 1, 2, 3, 4, 5, 6]);
    expect(res.testIdx.sort((a, b) => a - b)).toEqual([7, 8, 9]);
  });

  test("hand-derived pin: the purge and the embargo are counted separately at the boundary", () => {

    const trainDays = [500, 480, 460, 440, 420, 400, 395];
    const samples = [
      ...trainDays.map((d) => ({ atMs: NOW - d * DAY, horizonMonths: 12 })),
      { atMs: NOW - 30 * DAY, horizonMonths: 12 },
      { atMs: NOW - 20 * DAY, horizonMonths: 12 },
      { atMs: NOW - 10 * DAY, horizonMonths: 12 },
    ];
    const res = purgedTrainTestSplit(samples)!;
    expect(res.trainIdx).toHaveLength(4);
    expect(res.trainIdx).toEqual([0, 1, 2, 3]);
    expect(res.embargoedFromTrain).toBe(2);
    expect(res.purgedFromTrain).toBe(1);
  });

  test("embargoMonths: 0 disables the gap (only the hard overlap purges)", () => {
    const samples = [
      { atMs: NOW - 420 * DAY, horizonMonths: 12 },
      { atMs: NOW - 30 * DAY, horizonMonths: 12 },
      { atMs: NOW - 20 * DAY, horizonMonths: 12 },
    ];
    const res = purgedTrainTestSplit(samples, { embargoMonths: 0 })!;
    expect(res.embargoedFromTrain).toBe(0);
    expect(res.trainIdx).toHaveLength(1);
  });

  test("indices reference the INPUT order (unsorted input, junk dropped, indices preserved)", () => {

    const samples = [
      { atMs: NOW - 800 * DAY, horizonMonths: 12 },
      { atMs: Number.NaN, horizonMonths: 12 },
      { atMs: NOW - 20 * DAY, horizonMonths: 12 },
      { atMs: NOW - 10 * DAY, horizonMonths: 12 },
    ];
    const res = purgedTrainTestSplit(samples)!;
    expect(res.trainIdx).toEqual([0]);

    expect(res.testIdx).toEqual([3]);
    expect(res.purgedFromTrain).toBe(1);
  });

  test("guards and constants", () => {
    expect(PURGED_SPLIT_DEFAULT_HOLDOUT).toBe(0.3);
    expect(PURGED_SPLIT_DEFAULT_EMBARGO_MONTHS).toBe(1);
    expect(purgedTrainTestSplit([])).toBeNull();
    expect(purgedTrainTestSplit([{ atMs: 1, horizonMonths: 12 }])).toBeNull();

    const two = [
      { atMs: NOW - 800 * DAY, horizonMonths: 12 },
      { atMs: NOW - 10 * DAY, horizonMonths: 12 },
    ];
    const res = purgedTrainTestSplit(two, { holdoutFraction: 0 })!;
    expect(res.testIdx).toHaveLength(1);
    expect(res.testIdx[0]).toBe(1);
  });
});
