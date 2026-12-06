import { describe, expect, test } from "bun:test";

import {
  REGIME_SKILL_MIN_SAMPLES,
  REGIME_SKILL_SPREAD_THRESHOLD_PP,
  RELIABILITY_MIN_ROWS,
  TERM_STRUCTURE_DEAD_BAND,
  TERM_STRUCTURE_MIN_ROWS,
  attributeSkillByRegime,
  auditTermStructureConsistency,
  buildProbabilityReliability,
  calibrationByRegime,
  checkpointDate,
  REGIME_CALIBRATION_GAP_PP,
  REGIME_CALIBRATION_MIN_SAMPLES,
  type AccuracyRow,
} from "@/lib/engine/prediction-accuracy";
import { REGIME_LABEL_TILT_THRESHOLD, regimeLabelOf } from "@/lib/engine/market-regime";

const nowMs = Date.UTC(2026, 9, 17);
const maturedAt = (over: Partial<AccuracyRow>): AccuracyRow => ({
  ticker: "T",
  createdAt: new Date(nowMs - 400 * 86_400_000),
  dateKey: "2025-09-12",
  priceAtPrediction: 100,
  horizonMonths: 12,
  basePct: 0,
  bearPct: null,
  bullPct: null,
  confidence: "MEDIUM",
  method: "forward-prediction",
  realizedPct3m: null,
  realizedPct6m: null,
  realizedPct12m: null,
  ...over,
});

describe("C8 · buildProbabilityReliability (the probability-space diagram)", () => {
  test("hand-derived pin: 6×Φ(0)=0.5 rows (4 up) + 4×Φ(1)=0.8413 rows (2 up) → ECE 0.2365", () => {
    const rows: AccuracyRow[] = [

      ...[1, 2, 3, 4, 5, 6].map((i) =>
        maturedAt({
          ticker: `A${i}`,
          basePct: 0,
          bearPct: -10,
          bullPct: 10,
          realizedPct12m: i <= 4 ? 5 : -5,
        }),
      ),

      ...[1, 2, 3, 4].map((i) =>
        maturedAt({
          ticker: `B${i}`,
          basePct: 10,
          bearPct: 0,
          bullPct: 20,
          realizedPct12m: i <= 2 ? 5 : -5,
        }),
      ),
    ];
    const res = buildProbabilityReliability(rows, nowMs);
    expect(res).not.toBeNull();
    expect(res!.n).toBe(10);

    expect(res!.ece).toBeCloseTo(0.236538, 5);

    expect(res!.overallBiasPp).toBeCloseTo(-3.6538, 3);
    const mid = res!.buckets.find((b) => b.band === "40–60%")!;
    expect(mid.n).toBe(6);

    expect(mid.meanPredictedPUp).toBeCloseTo(0.5, 8);
    expect(mid.observedUpRate).toBeCloseTo(4 / 6, 10);
    expect(mid.gapPp).toBeCloseTo((4 / 6 - 0.5) * 100, 5);
    const high = res!.buckets.find((b) => b.band === "80–100%")!;
    expect(high.n).toBe(4);
    expect(high.meanPredictedPUp).toBeCloseTo(0.841345, 5);
    expect(high.gapPp).toBeCloseTo((0.5 - 0.841345) * 100, 4);

    expect(res!.recalibrationNote).toContain("80–100%");

    expect(res!.verdict).toContain("miscalibrated");
  });

  test("a perfectly calibrated set → ECE 0 and the well-calibrated verdict", () => {

    const rows = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((i) =>
      maturedAt({ ticker: `C${i}`, basePct: 0, bearPct: -10, bullPct: 10, realizedPct12m: i <= 5 ? 5 : -5 }),
    );
    const res = buildProbabilityReliability(rows, nowMs);
    expect(res!.ece).toBeCloseTo(0, 8);
    expect(res!.verdict).toContain("well-calibrated");
    expect(res!.recalibrationNote).toContain("0.0pp gap");
  });

  test("the confidence-tier fallback: no stored band → MEDIUM half-width 18", () => {

    const rows = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((i) =>
      maturedAt({ ticker: `D${i}`, basePct: 9, realizedPct12m: 5 }),
    );
    const res = buildProbabilityReliability(rows, nowMs);
    const b = res!.buckets.find((x) => x.band === "60–80%")!;
    expect(b.n).toBe(10);
    expect(b.meanPredictedPUp).toBeCloseTo(0.691463, 5);
  });

  test("guards: pending rows never score; below the floor → null", () => {
    const pending = maturedAt({ ticker: "P", basePct: 0, bearPct: -10, bullPct: 10 });
    pending.createdAt = new Date(nowMs - 10 * 86_400_000);
    expect(buildProbabilityReliability([pending], nowMs)).toBeNull();
    const thin = [1, 2, 3].map((i) => maturedAt({ ticker: `E${i}`, realizedPct12m: 5 }));
    expect(buildProbabilityReliability(thin, nowMs)).toBeNull();
    expect(RELIABILITY_MIN_ROWS).toBe(10);

    const refused = maturedAt({ ticker: "R", method: "forward-prediction-refused", realizedPct12m: 5 });
    expect(buildProbabilityReliability([...thin, refused], nowMs)).toBeNull();
  });

  test("every matured checkpoint pools: one row matured at 3/6/12 contributes THREE pairs", () => {
    const rows = [1, 2, 3, 4].map((i) =>
      maturedAt({
        ticker: `F${i}`,
        basePct: 0,
        bearPct: -10,
        bullPct: 10,
        realizedPct3m: 5,
        realizedPct6m: 5,
        realizedPct12m: -5,
      }),
    );
    const res = buildProbabilityReliability(rows, nowMs);
    expect(res!.n).toBe(12);
  });
});

describe("C9 · auditTermStructureConsistency (the √time audit)", () => {

  const root2 = Math.SQRT2;
  const consistentRows: AccuracyRow[] = [1, -1, 1, -1, 1, -1].map((sign, i) =>
    maturedAt({
      ticker: `S${i}`,
      basePct: 1,
      realizedPct3m: 8 * sign,
      realizedPct6m: 8 * root2 * sign,
      realizedPct12m: 16 * sign,
    }),
  );

  test("√time-consistent dispersion → equal ratios, the consistent verdict, no departure", () => {
    const res = auditTermStructureConsistency(consistentRows, nowMs);
    expect(res).not.toBeNull();
    const h3 = res!.horizons.find((h) => h.checkpointMonths === 3)!;
    const h6 = res!.horizons.find((h) => h.checkpointMonths === 6)!;
    const h12 = res!.horizons.find((h) => h.checkpointMonths === 12)!;

    expect(h3.dispersionRatio).toBeCloseTo(0.973729, 5);
    expect(h6.dispersionRatio).toBeCloseTo(0.973729, 5);
    expect(h12.dispersionRatio).toBeCloseTo(0.973729, 5);
    expect(res!.scalingDeparture).toBe(false);
    expect(res!.verdict).toContain("√time consistent");

    expect(h3.bandCoveragePct).toBe(100);
    expect(h6.bandCoveragePct).toBe(100);
    expect(h12.bandCoveragePct).toBe(100);

    expect(h12.directionHitRatePct).toBe(50);
  });

  test("fat-tailed 12m dispersion (±24 vs the ±18 implied band) → FASTER than √time, flagged", () => {
    const rows = consistentRows.map((r, i) => ({
      ...r,
      ticker: `X${i}`,
      realizedPct12m: (r.realizedPct12m as number) * 1.5,
    }));
    const res = auditTermStructureConsistency(rows, nowMs);
    expect(res!.scalingDeparture).toBe(true);
    expect(res!.verdict).toContain("FASTER than √time");
    const h12 = res!.horizons.find((h) => h.checkpointMonths === 12)!;
    expect(h12.dispersionRatio).toBeCloseTo(1.4606, 3);
    expect(h12.bandCoveragePct).toBe(0);
  });

  test("guards: below the sample floor the horizon's ratio is null; nothing measurable → null", () => {
    const thin = consistentRows.slice(0, 4);

    expect(auditTermStructureConsistency(thin, nowMs)).toBeNull();

    const only12m = consistentRows.map((r, i) => ({
      ...r,
      ticker: `Z${i}`,
      realizedPct3m: null,
      realizedPct6m: null,
    }));
    const partial = auditTermStructureConsistency(only12m, nowMs)!;
    expect(partial.horizons.find((h) => h.checkpointMonths === 3)!.dispersionRatio).toBeNull();
    expect(partial.horizons.find((h) => h.checkpointMonths === 12)!.dispersionRatio).not.toBeNull();
    expect(partial.verdict).toContain("honest pending");
    expect(auditTermStructureConsistency([], nowMs)).toBeNull();
    expect(TERM_STRUCTURE_MIN_ROWS).toBe(5);
    expect(TERM_STRUCTURE_DEAD_BAND).toBe(0.25);
  });

  test("pending horizons are excluded (nothing matured → null overall)", () => {
    const pending = consistentRows.map((r, i) => ({
      ...r,
      ticker: `Y${i}`,
      createdAt: new Date(nowMs - 10 * 86_400_000),
    }));
    expect(auditTermStructureConsistency(pending, nowMs)).toBeNull();
  });
});

describe("C10 · attributeSkillByRegime (regime-conditional skill)", () => {
  const bull = (hit: boolean) => ({ regime: "BULLISH", directionHit: hit, excessHit: null });
  const bear = (hit: boolean) => ({ regime: "BEARISH", directionHit: hit, excessHit: null });

  test("hand-derived pin: BULLISH 7/10 vs BEARISH 3/10 → 40pp spread, REGIME-DEPENDENT", () => {
    const samples = [
      ...[1, 1, 1, 1, 1, 1, 1, 0, 0, 0].map((h) => bull(h === 1)),
      ...[1, 1, 1, 0, 0, 0, 0, 0, 0, 0].map((h) => bear(h === 1)),
    ];
    const res = attributeSkillByRegime(samples);
    expect(res).not.toBeNull();
    expect(res!.rows).toHaveLength(2);
    const b = res!.rows.find((r) => r.regime === "BULLISH")!;
    expect(b.n).toBe(10);
    expect(b.directionHitRatePct).toBe(70);
    const w = res!.rows.find((r) => r.regime === "BEARISH")!;
    expect(w.directionHitRatePct).toBe(30);
    expect(res!.regimeDependent).toBe(true);
    expect(res!.verdict).toContain("REGIME-DEPENDENT");
    expect(res!.verdict).toContain("70%");
    expect(res!.verdict).toContain("30%");
  });

  test("excess legs report per regime (BULLISH 4/5 = 80%, BEARISH 1/5 = 20%)", () => {
    const samples = [

      ...[1, 1, 1, 1, 0].map((h) => ({ regime: "BULLISH", directionHit: true, excessHit: h === 1 })),
      ...[0, 0, 0, 0, 0].map(() => ({ regime: "BULLISH", directionHit: true, excessHit: null })),
      ...[1, 0, 0, 0, 0].map((h) => ({ regime: "BEARISH", directionHit: false, excessHit: h === 1 })),
      ...[0, 0, 0, 0, 0].map(() => ({ regime: "BEARISH", directionHit: false, excessHit: null })),
    ];
    const res = attributeSkillByRegime(samples)!;
    expect(res.rows.find((r) => r.regime === "BULLISH")!.excessN).toBe(5);
    expect(res.rows.find((r) => r.regime === "BULLISH")!.excessHitRatePct).toBe(80);
    expect(res.rows.find((r) => r.regime === "BEARISH")!.excessHitRatePct).toBe(20);
  });

  test("regime-STABLE case: 60% vs 55% (5pp ≤ 25pp threshold) → not regime-dependent", () => {
    const samples = [
      ...[1, 1, 1, 0, 0, 0, 0, 0, 0, 0].map((h) => bull(h === 1)),
      ...[1, 1, 0, 0, 0, 0, 0, 0, 0, 0].map((h) => bear(h === 1)),
    ];
    const res = attributeSkillByRegime(samples)!;
    expect(res.regimeDependent).toBe(false);
    expect(res.verdict).toContain("regime-stable");
  });

  test("unclassified samples are counted, never guessed; thin cells stay pending", () => {
    const samples = [
      { regime: null, directionHit: true, excessHit: null },
      { regime: null, directionHit: false, excessHit: null },
      { regime: "NEUTRAL", directionHit: null, excessHit: null },
      ...[1, 1, 1, 1, 1, 1, 1, 1, 1, 1].map(() => bull(true)),
      ...[1, 1, 1].map(() => bear(true)),
    ];
    const res = attributeSkillByRegime(samples)!;
    expect(res.unclassified).toBe(3);
    expect(res.regimeDependent).toBe(false);
    expect(res.verdict).toContain("honest pending");
  });

  test("guards and constants", () => {
    expect(attributeSkillByRegime([])).toBeNull();
    expect(attributeSkillByRegime([{ regime: null, directionHit: true, excessHit: null }])).toBeNull();
    expect(REGIME_SKILL_MIN_SAMPLES).toBe(5);
    expect(REGIME_SKILL_SPREAD_THRESHOLD_PP).toBe(25);
  });
});

describe("W1.4 · calibrationByRegime (regime-conditional calibration)", () => {

  const pairs = (n: number, pUp: number, ups: number, regime: string | null = "BULLISH") =>
    Array.from({ length: n }, (_, i) => ({ regime, pUp, outcome: (i < ups ? 1 : 0) as 0 | 1 }));

  test("hand-derived pin: implied 0.70 vs observed 0.40 (10 pairs) → +30pp, OPTIMISTIC, Brier 0.25", () => {
    const res = calibrationByRegime(pairs(10, 0.7, 4));
    expect(res).not.toBeNull();
    expect(res!.rows).toHaveLength(1);
    const b = res!.rows[0]!;
    expect(b.regime).toBe("BULLISH");
    expect(b.n).toBe(10);
    expect(b.meanImpliedPUp).toBeCloseTo(0.7, 9);
    expect(b.observedUpRate).toBeCloseTo(0.4, 9);
    expect(b.gapPp).toBeCloseTo(30, 9);

    expect(b.brierScore).toBeCloseTo(0.33, 9);
    expect(b.verdict).toBe("OPTIMISTIC");
    expect(res!.verdict).toContain("OPTIMISTIC");
    expect(res!.verdict).toContain("BULLISH");
  });

  test("hand-derived pin: implied 0.60 vs observed 0.60 (10 pairs) → gap 0, CALIBRATED, Brier 0.16", () => {
    const res = calibrationByRegime(pairs(10, 0.6, 6, "NEUTRAL"));
    const b = res!.rows[0]!;
    expect(b.gapPp).toBeCloseTo(0, 9);

    expect(b.brierScore).toBeCloseTo(0.24, 9);
    expect(b.verdict).toBe("CALIBRATED");
    expect(res!.verdict).toContain("honest PER REGIME");
  });

  test("hand-derived pin: implied 0.30 vs observed 0.80 (10 pairs) → −50pp, PESSIMISTIC", () => {
    const res = calibrationByRegime(pairs(10, 0.3, 8, "BEARISH"));
    expect(res!.rows[0]!.gapPp).toBeCloseTo(-50, 9);
    expect(res!.rows[0]!.verdict).toBe("PESSIMISTIC");
  });

  test("the IMMATURE gate: 9 pairs with a +30pp gap is NEVER graded", () => {
    const res = calibrationByRegime(pairs(9, 0.7, 4));
    expect(res!.rows[0]!.verdict).toBe("IMMATURE");
    expect(res!.verdict).toContain("IMMATURE");

    expect(res!.rows[0]!.gapPp).toBeCloseTo(230 / 9, 9);
  });

  test("unclassified pairs are counted, never binned; buckets sort by n", () => {
    const res = calibrationByRegime([...pairs(12, 0.6, 6, "BULLISH"), ...pairs(10, 0.6, 6, "BEARISH"), ...pairs(2, 0.9, 1, null)]);
    expect(res!.rows.map((r) => r.regime)).toEqual(["BULLISH", "BEARISH"]);
    expect(res!.unclassified).toBe(2);
  });

  test("guards and constants", () => {
    expect(calibrationByRegime([])).toBeNull();
    expect(calibrationByRegime([{ regime: null, pUp: 0.7, outcome: 1 }])).toBeNull();
    expect(REGIME_CALIBRATION_MIN_SAMPLES).toBe(10);
    expect(REGIME_CALIBRATION_GAP_PP).toBe(8);
  });
});

describe("C10 · market-regime.regimeLabelOf (the ONE regime label)", () => {
  test("±0.75 threshold pins", () => {
    expect(REGIME_LABEL_TILT_THRESHOLD).toBe(0.75);
    expect(regimeLabelOf({ regimeTiltPct: 0.75 })).toBe("BULLISH");
    expect(regimeLabelOf({ regimeTiltPct: 1.5 })).toBe("BULLISH");
    expect(regimeLabelOf({ regimeTiltPct: -0.75 })).toBe("BEARISH");
    expect(regimeLabelOf({ regimeTiltPct: -2 })).toBe("BEARISH");
    expect(regimeLabelOf({ regimeTiltPct: 0.5 })).toBe("NEUTRAL");
    expect(regimeLabelOf({ regimeTiltPct: -0.7 })).toBe("NEUTRAL");
    expect(regimeLabelOf({ regimeTiltPct: 0 })).toBe("NEUTRAL");
    expect(regimeLabelOf(null)).toBeNull();
    expect(regimeLabelOf({ regimeTiltPct: Number.NaN })).toBeNull();
  });
});

test("C8/C9/C10 · checkpointDate convention is shared (30.44-day execution months)", () => {
  const t = nowMs;
  const later = checkpointDate(new Date(t), 12).getTime();

  expect(later - t).toBeCloseTo(12 * 30.44 * 86_400_000, 5);
});
