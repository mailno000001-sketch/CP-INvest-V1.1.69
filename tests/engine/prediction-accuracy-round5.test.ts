import { describe, expect, test } from "bun:test";
import {
  assessPredictionAccuracy,
  bandImpliedPUp,
  buildCalibrationCurve,
  buildMethodLeague,
  calibrationByHorizon,
  horizonBucketOf,
  LOG_PROBABILITY_FLOOR,
  LOG_SCORE_MIN_OUTCOMES,
  meanLogScoreBinary,
  PIT_MIN_OBSERVATIONS,
  PIT_SHAPE_EXCESS_PCT,
  PIT_SKEW_TOLERANCE,
  pitUniformity,
  type AccuracyRow,
} from "../../src/lib/engine/prediction-accuracy";
import { mkRow } from "./prediction-accuracy.test";

const NOW = Date.UTC(2026, 9, 4);

const obs = (z: number, bandHalfWidth = 8) => ({
  point: 10,
  realized: 10 + bandHalfWidth * z,
  bandHalfWidth,
});

const MID_DECILE_Z = [
  -1.6448536422,
  -1.0364333916,
  -0.6744897503,
  -0.3853204663,
  -0.1256613469,
  0.1256613469,
  0.3853204663,
  0.6744897503,
  1.0364333916,
  1.6448536422,
];

describe("prediction-accuracy — v1.9.5 PIT uniformity (pitUniformity)", () => {
  test("the constants: floor 50, shape excess 25%, skew tolerance 0.08, knife 1e-6", () => {
    expect(PIT_MIN_OBSERVATIONS).toBe(50);
    expect(PIT_SHAPE_EXCESS_PCT).toBe(25);
    expect(PIT_SKEW_TOLERANCE).toBe(0.08);
    expect(LOG_PROBABILITY_FLOOR).toBe(1e-6);
    expect(LOG_SCORE_MIN_OUTCOMES).toBe(10);
  });

  test("the perfect-uniform fixture: 5 per mid-decile → every count = expected, UNIFORM_OK, maxDeviation 0", () => {

    const observations = MID_DECILE_Z.flatMap((z) => [0, 1, 2, 3, 4].map(() => obs(z)));
    const r = pitUniformity(observations)!;
    expect(r.n).toBe(50);
    expect(r.deciles).toHaveLength(10);
    for (const d of r.deciles) {
      expect(d.count).toBe(5);
      expect(d.expected).toBe(5);
    }
    expect(r.deciles[0].lo).toBe(0);
    expect(r.deciles[0].hi).toBeCloseTo(0.1, 12);
    expect(r.deciles[9].hi).toBe(1);
    expect(r.maxDeviationPct).toBe(0);
    expect(r.meanU).toBeCloseTo(0.5, 6);
    expect(r.shape).toBe("UNIFORM_OK");
    expect(r.note).toContain("PIT uniform over 50 graded calls");
    expect(r.note).toContain("no location bias");
  });

  test("the U-shape fixture: 20 at z=−2 + 20 at z=+2 + 10 at z=0 → U_SHAPED_OVERCONFIDENT, hand-computed", () => {

    const observations = [
      ...Array.from({ length: 20 }, () => obs(-2)),
      ...Array.from({ length: 20 }, () => obs(2)),
      ...Array.from({ length: 10 }, () => obs(0)),
    ];
    const r = pitUniformity(observations)!;
    expect(r.n).toBe(50);
    expect(r.deciles[0].count).toBe(20);
    expect(r.deciles[5].count).toBe(10);
    expect(r.deciles[9].count).toBe(20);
    expect(r.deciles.filter((d) => d.count === 0)).toHaveLength(7);
    expect(r.shape).toBe("U_SHAPED_OVERCONFIDENT");
    expect(r.maxDeviationPct).toBe(300);
    expect(r.meanU).toBeCloseTo(0.5, 6);
    expect(r.note).toContain("realizations pile at the band EDGES");
    expect(r.note).toContain("the bands are TOO NARROW");
    expect(r.note).toContain("40 vs 20 expected");
  });

  test("the hump fixture: 20 at z=−0.5 + 20 at z=+0.5 + 5+5 at z=±2 → HUMPED_UNDERCONFIDENT", () => {

    const observations = [
      ...Array.from({ length: 20 }, () => obs(-0.5)),
      ...Array.from({ length: 20 }, () => obs(0.5)),
      ...Array.from({ length: 5 }, () => obs(-2)),
      ...Array.from({ length: 5 }, () => obs(2)),
    ];
    const r = pitUniformity(observations)!;
    expect(r.deciles[0].count).toBe(5);
    expect(r.deciles[3].count).toBe(20);
    expect(r.deciles[6].count).toBe(20);
    expect(r.deciles[9].count).toBe(5);
    expect(r.shape).toBe("HUMPED_UNDERCONFIDENT");
    expect(r.maxDeviationPct).toBe(300);
    expect(r.meanU).toBeCloseTo(0.5, 6);
    expect(r.note).toContain("realizations pile at the CENTER");
    expect(r.note).toContain("the bands are TOO WIDE");
  });

  test("SKEWED_HIGH: 50 at u = 0.75 (z = Φ⁻¹(0.75)) → realizations above the center, forecasts too low", () => {

    const observations = Array.from({ length: 50 }, () => obs(0.6744897503));
    const r = pitUniformity(observations)!;
    expect(r.deciles[7].count).toBe(50);
    expect(r.shape).toBe("SKEWED_HIGH");
    expect(r.meanU).toBeCloseTo(0.75, 6);
    expect(r.maxDeviationPct).toBe(900);
    expect(r.note).toContain("forecasts are TOO LOW");
  });

  test("SKEWED_LOW: 50 at u = 0.25 (z = Φ⁻¹(0.25)) → realizations below the center, forecasts too high", () => {

    const observations = Array.from({ length: 50 }, () => obs(-0.6744897503));
    const r = pitUniformity(observations)!;
    expect(r.deciles[2].count).toBe(50);
    expect(r.shape).toBe("SKEWED_LOW");
    expect(r.meanU).toBeCloseTo(0.25, 6);
    expect(r.note).toContain("forecasts are TOO HIGH");
  });

  test("the skew threshold is STRICT at 0.08: mean 0.57 → UNIFORM_OK, mean 0.59 → SKEWED_HIGH", () => {

    const justInside = pitUniformity([
      ...Array.from({ length: 25 }, () => obs(-0.2275449764)),
      ...Array.from({ length: 25 }, () => obs(0.6128129916)),
    ])!;
    expect(justInside.shape).toBe("UNIFORM_OK");
    expect(justInside.meanU).toBeCloseTo(0.57, 6);
    expect(justInside.deciles[4].count).toBe(25);
    expect(justInside.deciles[7].count).toBe(25);

    const justOutside = pitUniformity([
      ...Array.from({ length: 25 }, () => obs(-0.1763741647)),
      ...Array.from({ length: 25 }, () => obs(0.6744897503)),
    ])!;
    expect(justOutside.shape).toBe("SKEWED_HIGH");
    expect(justOutside.meanU).toBeCloseTo(0.59, 6);
  });

  test("the decile edges: u = 1.0 (z = 10 rounds Φ to 1 in double) belongs to the TOP decile, never dropped", () => {

    const observations = [
      ...MID_DECILE_Z.filter((_, i) => i < 9).flatMap((z) => [0, 1, 2, 3, 4].map(() => obs(z))),
      ...Array.from({ length: 4 }, () => obs(1.6448536422)),
      obs(10),
    ];
    const r = pitUniformity(observations)!;
    expect(r.n).toBe(50);
    expect(r.deciles[9].count).toBe(5);
    expect(r.deciles.slice(0, 9).every((d) => d.count === 5)).toBe(true);
  });

  test("null-honesty: below the 50 floor, no σ, non-finite legs — excluded pairwise and named", () => {

    expect(pitUniformity(Array.from({ length: 49 }, () => obs(0)))).toBeNull();
    expect(pitUniformity([])).toBeNull();
    expect(pitUniformity([{ point: 10, realized: 10, bandHalfWidth: null }])).toBeNull();

    const oneNoSigma = [...Array.from({ length: 49 }, () => obs(0)), { point: 10, realized: 10, bandHalfWidth: null }];
    expect(pitUniformity(oneNoSigma)).toBeNull();

    const oneZeroSigma = [...Array.from({ length: 49 }, () => obs(0)), obs(0, 0)];
    expect(pitUniformity(oneZeroSigma)).toBeNull();

    const oneJunk = [
      ...Array.from({ length: 49 }, () => obs(0)),
      { point: Number.NaN, realized: 10, bandHalfWidth: 8 },
    ];
    expect(pitUniformity(oneJunk)).toBeNull();
  });

  test("exclusions are NAMED in the note (never silent) — 51 observations, 1 junk, 50 graded", () => {
    const observations = [
      ...Array.from({ length: 50 }, () => obs(0)),
      { point: 10, realized: Number.POSITIVE_INFINITY, bandHalfWidth: 8 },
    ];
    const r = pitUniformity(observations)!;
    expect(r.n).toBe(50);
    expect(r.note).toContain("1 of 51 observations excluded");
    expect(r.note).toContain("never guessed");
  });
});

describe("prediction-accuracy — v1.9.5 the log score (meanLogScoreBinary)", () => {
  test("10 hits at p = 0.9 → −ln(0.9) = 0.1053605157 exactly (the hand pin)", () => {
    const r = meanLogScoreBinary(Array.from({ length: 10 }, () => ({ hit: true, probability: 0.9 })));
    expect(r).toBeCloseTo(0.10536051565782628, 12);
  });

  test("9 hits + 1 miss at p = 0.9 → (9×0.1053605157 + 2.3025850930)/10 = 0.3250829734", () => {

    const outcomes = [
      ...Array.from({ length: 9 }, () => ({ hit: true, probability: 0.9 })),
      { hit: false, probability: 0.9 },
    ];
    const r = meanLogScoreBinary(outcomes);
    expect(r).toBeCloseTo(0.32508297339144824, 12);
  });

  test("the knife cap: a stated 100% that misses bleeds −ln(1e−6) = 13.8155, capped", () => {

    const outcomes = [
      ...Array.from({ length: 9 }, () => ({ hit: true, probability: 0.9 })),
      { hit: false, probability: 1 },
    ];
    expect(meanLogScoreBinary(outcomes)).toBeCloseTo(1.476375519888471, 10);

    const allWrong = Array.from({ length: 10 }, () => ({ hit: true, probability: 0 }));
    expect(meanLogScoreBinary(allWrong)).toBeCloseTo(13.815510557964274, 12);
  });

  test("the coin: p = 0.5 costs ln 2 = 0.6931471806 whatever happens (the log-score 0.25)", () => {

    const mixed = [
      ...Array.from({ length: 6 }, () => ({ hit: true, probability: 0.5 })),
      ...Array.from({ length: 4 }, () => ({ hit: false, probability: 0.5 })),
    ];
    expect(meanLogScoreBinary(mixed)).toBeCloseTo(Math.LN2, 12);
    expect(meanLogScoreBinary(Array.from({ length: 10 }, () => ({ hit: false, probability: 0.5 })))).toBeCloseTo(Math.LN2, 12);
  });

  test("out-of-range probabilities clamp to the nearest certainty (documented, never excluded)", () => {

    const over = Array.from({ length: 10 }, () => ({ hit: true, probability: 1.5 }));
    expect(meanLogScoreBinary(over)!).toBeGreaterThanOrEqual(0);
    expect(meanLogScoreBinary(over)!).toBeLessThanOrEqual(1e-5);

    const under = Array.from({ length: 10 }, () => ({ hit: true, probability: -0.5 }));
    expect(meanLogScoreBinary(under)).toBeCloseTo(13.815510557964274, 12);
  });

  test("floor + junk: 9 usable → null; junk rows excluded pairwise (n names what counted)", () => {
    expect(meanLogScoreBinary(Array.from({ length: 9 }, () => ({ hit: true, probability: 0.9 })))).toBeNull();
    expect(meanLogScoreBinary([])).toBeNull();

    const withJunk: Array<{ hit: boolean; probability: number }> = [
      ...Array.from({ length: 10 }, () => ({ hit: true, probability: 0.9 })),
      { hit: "yes" as unknown as boolean, probability: 0.9 },
      { hit: true, probability: Number.NaN },
    ];
    expect(meanLogScoreBinary(withJunk)).toBeCloseTo(0.10536051565782628, 12);
  });

  test("bandImpliedPUp — the ONE implied-probability definition, pinned at the Brier's poles", () => {

    expect(bandImpliedPUp(-1, 19)).toBe(0.95);

    expect(bandImpliedPUp(2, 18)).toBe(0.9);

    expect(bandImpliedPUp(-18, -2)).toBe(0.1);

    expect(bandImpliedPUp(-10, 20)).toBeCloseTo(2 / 3, 12);

    expect(bandImpliedPUp(18, 2)).toBeNull();
    expect(bandImpliedPUp(null, 18)).toBeNull();
    expect(bandImpliedPUp(2, null)).toBeNull();
  });
});

describe("prediction-accuracy — v1.9.5 horizon-split calibration (horizonBucketOf + calibrationByHorizon)", () => {
  test("the bucket rule: 10–14 → 1Y, 22–26 → 2Y, ≥ 36 → 3Y+, everything else (incl. junk) → MIXED", () => {
    expect(horizonBucketOf(12)).toBe("1Y");
    expect(horizonBucketOf(10)).toBe("1Y");
    expect(horizonBucketOf(14)).toBe("1Y");
    expect(horizonBucketOf(15)).toBe("MIXED");
    expect(horizonBucketOf(21)).toBe("MIXED");
    expect(horizonBucketOf(22)).toBe("2Y");
    expect(horizonBucketOf(24)).toBe("2Y");
    expect(horizonBucketOf(26)).toBe("2Y");
    expect(horizonBucketOf(27)).toBe("MIXED");
    expect(horizonBucketOf(35)).toBe("MIXED");
    expect(horizonBucketOf(36)).toBe("3Y+");
    expect(horizonBucketOf(60)).toBe("3Y+");
    expect(horizonBucketOf(120)).toBe("3Y+");
    expect(horizonBucketOf(3)).toBe("MIXED");
    expect(horizonBucketOf(6)).toBe("MIXED");
    expect(horizonBucketOf(Number.NaN)).toBe("MIXED");
    expect(horizonBucketOf(Number.POSITIVE_INFINITY)).toBe("MIXED");
  });

  test("null on no non-refused rows; refused rows never bucket", () => {
    expect(calibrationByHorizon([], NOW)).toBeNull();
    const refused = mkRow({ method: "forward-prediction-refused", refused: true, basePct: null });
    expect(calibrationByHorizon([refused], NOW)).toBeNull();
  });

  const oneYRows: AccuracyRow[] = Array.from({ length: 10 }, (_, i) =>
    mkRow({
      ticker: `Y${i}`,
      createdDaysAgo: 100,
      horizonMonths: 12,
      basePct: i + 1,
      bearPct: i + 1 - 4,
      bullPct: i + 1 + 4,
      realizedPct3m: i + 1 - 5,
    }),
  );
  const twoYRows: AccuracyRow[] = [
    mkRow({ ticker: "P1", createdDaysAgo: 30, horizonMonths: 24, basePct: 12 }),
    mkRow({ ticker: "P2", createdDaysAgo: 30, horizonMonths: 24, basePct: 15 }),
  ];
  const threeYRows: AccuracyRow[] = [
    mkRow({ ticker: "L1", horizonMonths: 60, basePct: 10, realizedPct3m: 5 }),
  ];
  const mixedRows: AccuracyRow[] = [
    mkRow({ ticker: "M1", createdDaysAgo: 100, horizonMonths: 3, basePct: 8, realizedPct3m: 3 }),
  ];

  test("four buckets, fixed order 1Y/2Y/3Y+/MIXED; each curve is the SAME buildCalibrationCurve output", () => {
    const entries = calibrationByHorizon([...oneYRows, ...twoYRows, ...threeYRows, ...mixedRows], NOW)!;
    expect(entries.map((e) => e.horizonBucket)).toEqual(["1Y", "2Y", "3Y+", "MIXED"]);

    expect(entries[0].curve).toEqual(buildCalibrationCurve(oneYRows, NOW));
    expect(entries[0].rows).toBe(10);
    expect(entries[0].curve!.deciles.reduce((s, d) => s + d.n, 0)).toBe(10);
    expect(entries[0].curve!.verdict).toContain("systematic over-optimism");
    expect(entries[0].note).toContain("10 rows of stored horizon 10–14 months");

    expect(entries[2].rows).toBe(1);
    expect(entries[2].curve!.deciles.filter((d) => d.n === 1)).toHaveLength(1);
    expect(entries[3].rows).toBe(1);
    expect(entries[3].curve).not.toBeNull();
  });

  test("a bucket with rows but ZERO evaluated pairs → curve null, the bucket still REPORTED (never silent)", () => {
    const entries = calibrationByHorizon([...twoYRows, ...oneYRows.slice(0, 1)], NOW)!;
    const twoY = entries.find((e) => e.horizonBucket === "2Y")!;
    expect(twoY.rows).toBe(2);
    expect(twoY.curve).toBeNull();
    expect(twoY.note).toContain("ZERO evaluated (prediction, checkpoint) pairs");
    expect(twoY.note).toContain("honestly null");

    expect(entries.map((e) => e.horizonBucket)).toEqual(["1Y", "2Y"]);
  });
});

describe("prediction-accuracy — v1.9.5 the ledger's additive pit / logScore / calibrationByHorizon fields", () => {

  const uShapeRows: AccuracyRow[] = [
    ...Array.from({ length: 20 }, (_, i) => mkRow({ ticker: `U${i}`, realizedPct12m: -6 })),
    ...Array.from({ length: 20 }, (_, i) => mkRow({ ticker: `V${i}`, realizedPct12m: 26 })),
    ...Array.from({ length: 10 }, (_, i) => mkRow({ ticker: `W${i}`, realizedPct12m: 10 })),
  ];

  test("the ledger's pit: the pooled U-shape, same hand numbers as the pure pin", () => {
    const l = assessPredictionAccuracy(uShapeRows, NOW);
    expect(l.pit).not.toBeNull();
    expect(l.pit!.n).toBe(50);
    expect(l.pit!.shape).toBe("U_SHAPED_OVERCONFIDENT");
    expect(l.pit!.deciles[0].count).toBe(20);
    expect(l.pit!.maxDeviationPct).toBe(300);

    expect(l.league[0].pit).not.toBeNull();
    expect(l.league[0].pit!.shape).toBe("U_SHAPED_OVERCONFIDENT");
    expect(l.league[0].pit!.n).toBe(50);

    expect(l.totalSnapshots).toBe(50);
    expect(l.checkpoints).toHaveLength(4);
    expect(l.brierSkillScore).not.toBeNull();
    expect(l.crps).not.toBeNull();
  });

  test("below the PIT floor the ledger + league fields are null (never fabricated)", () => {
    const few = uShapeRows.slice(0, 49);
    const l = assessPredictionAccuracy(few, NOW);
    expect(l.pit).toBeNull();
    expect(l.league[0].pit).toBeNull();
    const empty = assessPredictionAccuracy([], NOW);
    expect(empty.pit).toBeNull();
    expect(empty.logScore).toBeNull();
    expect(empty.calibrationByHorizon).toBeNull();
  });

  test("rows without a stored band are excluded from BOTH new grades and NAMED in the log-score note", () => {

    const rows: AccuracyRow[] = [
      ...Array.from({ length: 10 }, (_, i) =>
        mkRow({ ticker: `B${i}`, bearPct: -1, bullPct: 19, basePct: 10, realizedPct12m: 8 }),
      ),
      mkRow({ ticker: "NB", bearPct: null, bullPct: null, realizedPct12m: 8 }),
    ];
    const l = assessPredictionAccuracy(rows, NOW);
    expect(l.pit).toBeNull();
    expect(l.logScore).not.toBeNull();
    expect(l.logScore!.n).toBe(10);
    expect(l.logScore!.note).toContain("1 matured pair without a usable band excluded");
  });

  test("the ledger's logScore: band [−1, 19] → p = 0.95; 9 hits + 1 miss → 0.3457371923 (hand-derived)", () => {

    const rows: AccuracyRow[] = [
      ...Array.from({ length: 9 }, (_, i) =>
        mkRow({ ticker: `H${i}`, bearPct: -1, bullPct: 19, basePct: 10, realizedPct12m: 8 }),
      ),
      mkRow({ ticker: "M1", bearPct: -1, bullPct: 19, basePct: 10, realizedPct12m: -8 }),
    ];
    const l = assessPredictionAccuracy(rows, NOW);
    expect(l.logScore).not.toBeNull();
    expect(l.logScore!.n).toBe(10);
    expect(l.logScore!.meanLogScore).toBeCloseTo(0.34573719230419462, 12);
    expect(l.logScore!.note).toContain("the same band-implied up-probability the Brier grades");

    expect(l.league[0].logScore).not.toBeNull();
    expect(l.league[0].logScore!.meanLogScore).toBeCloseTo(0.34573719230419462, 12);

    expect(l.brierSkillScore!.n).toBe(10);
    expect(l.brierSkillScore!.brier).toBeCloseTo(0.0925, 12);
  });

  test("below the log-score floor: 9 pairs → null on both the ledger and the league row", () => {
    const rows: AccuracyRow[] = Array.from({ length: 9 }, (_, i) =>
      mkRow({ ticker: `F${i}`, bearPct: -1, bullPct: 19, basePct: 10, realizedPct12m: 8 }),
    );
    const l = assessPredictionAccuracy(rows, NOW);
    expect(l.logScore).toBeNull();
    expect(l.league[0].logScore).toBeNull();
  });

  test("the ledger's calibrationByHorizon equals the direct call (one definition, additive wiring)", () => {
    const rows = [
      ...uShapeRows.slice(0, 3),
      ...twoYRowsFixture(),
      mkRow({ ticker: "L1", horizonMonths: 60, basePct: 10, realizedPct3m: 5 }),
    ];
    const l = assessPredictionAccuracy(rows, NOW);
    expect(l.calibrationByHorizon).toEqual(calibrationByHorizon(rows, NOW));
    expect(l.calibrationByHorizon!.map((e) => e.horizonBucket)).toEqual(["1Y", "2Y", "3Y+"]);

    expect(l.calibration).not.toBeNull();
  });

  test("buildMethodLeague directly: the pit/logScore fields are additive-optional (absent when below floors)", () => {
    const league = buildMethodLeague([mkRow({ ticker: "A", realizedPct12m: 8 })], NOW);
    expect(league[0].pit).toBeNull();
    expect(league[0].logScore).toBeNull();

    expect(league[0].method).toBe("forward-prediction");
    expect(league[0].snapshots).toBe(1);
    expect(league[0].checkpoints).toHaveLength(3);
  });
});

function twoYRowsFixture(): AccuracyRow[] {
  return [
    mkRow({ ticker: "P1", createdDaysAgo: 30, horizonMonths: 24, basePct: 12 }),
    mkRow({ ticker: "P2", createdDaysAgo: 30, horizonMonths: 24, basePct: 15 }),
  ];
}
