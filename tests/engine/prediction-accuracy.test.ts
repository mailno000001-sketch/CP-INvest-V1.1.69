import { describe, expect, test } from "bun:test";
import {
  assessPredictionAccuracy,
  brierSkillScore,
  buildCalibrationCurve,
  buildMethodLeague,
  checkpointDate,
  CHECKPOINT_MONTH_MS,
  coinFlipBandPct,
  crpsBandPct,
  crpsSummary,
  CRPS_MIN_ROWS,
  CRPS_SCENARIO_WEIGHTS,
  distinguishableFromCoinFlip,
  LEAGUE_CHECKPOINT_MONTHS,
  spearmanICConfidenceInterval,
  type AccuracyRow,
} from "../../src/lib/engine/prediction-accuracy";

const NOW = Date.UTC(2026, 9, 4);
const DAY = 86_400_000;

type RowOverrides = Partial<Omit<AccuracyRow, "createdAt">> & { createdDaysAgo?: number };

export function mkRow(o: RowOverrides = {}): AccuracyRow {
  const { createdDaysAgo = 400, ...rest } = o;
  return {
    ticker: "TESTCO",
    createdAt: new Date(NOW - createdDaysAgo * DAY),
    dateKey: new Date(NOW - createdDaysAgo * DAY).toISOString().slice(0, 10),
    priceAtPrediction: 100,
    horizonMonths: 12,
    basePct: 10,
    bearPct: 2,
    bullPct: 18,
    confidence: "MEDIUM",
    method: "forward-prediction",
    ...rest,
  };
}

const statsFor = (ledger: ReturnType<typeof assessPredictionAccuracy>, months: 3 | 6 | 12 | 24) =>
  ledger.checkpoints.find((c) => c.checkpointMonths === months)!;

describe("prediction-accuracy — checkpoint math", () => {
  test("checkpointDate = createdAt + months × 30.44 days exactly", () => {
    expect(CHECKPOINT_MONTH_MS).toBeCloseTo(30.44 * DAY, 6);
    const t0 = Date.UTC(2026, 0, 1);
    expect(checkpointDate(new Date(t0), 3).getTime()).toBe(t0 + 3 * CHECKPOINT_MONTH_MS);
    expect(checkpointDate("2026-01-01T00:00:00.000Z", 12).getTime()).toBe(t0 + 12 * CHECKPOINT_MONTH_MS);

    expect(checkpointDate(new Date(t0), 3).toISOString().slice(0, 10)).toBe("2026-04-02");
  });
});

describe("prediction-accuracy — empty & honest-zero states", () => {
  test("no rows → empty ledger, honest verdict, zeroed checkpoints", () => {
    const l = assessPredictionAccuracy([], NOW);
    expect(l.empty).toBe(true);
    expect(l.totalSnapshots).toBe(0);

    expect(l.checkpoints).toHaveLength(4);
    expect(l.checkpoints.map((c) => c.checkpointMonths)).toEqual([3, 6, 12, 24]);
    for (const c of l.checkpoints) {
      expect(c.evaluated).toBe(0);
      expect(c.directionHitRatePct).toBeNull();
      expect(c.meanAbsErrorPct).toBeNull();
      expect(c.bandCoveragePct).toBeNull();
    }
    expect(l.byConfidence).toEqual([]);
    expect(l.overallVerdict).toContain("ledger is empty");
    expect(l.overallVerdict).toContain("3 months after the first stored prediction");
    expect(l.nextCheckpointAt).toBeNull();
  });

  test("all checkpoints still pending → nothing scored, next checkpoint dated", () => {
    const l = assessPredictionAccuracy([mkRow({ createdDaysAgo: 30 })], NOW);
    expect(l.totalSnapshots).toBe(1);
    for (const c of l.checkpoints) {
      expect(c.pending).toBe(1);
      expect(c.evaluated).toBe(0);
      expect(c.directionHitRatePct).toBeNull();
    }
    expect(l.overallVerdict).toContain("still maturing");
    expect(l.nextCheckpointAt).not.toBeNull();

    const daysAway = (new Date(l.nextCheckpointAt!).getTime() - NOW) / DAY;
    expect(daysAway).toBeGreaterThan(60);
    expect(daysAway).toBeLessThan(63);
  });

  test("matured but unresolvable (no stored price) → counted, never guessed", () => {

    const l = assessPredictionAccuracy([mkRow({ createdDaysAgo: 800 })], NOW);
    for (const c of l.checkpoints) {
      expect(c.unresolvable).toBe(1);
      expect(c.evaluated).toBe(0);
    }
    expect(l.overallVerdict).toContain("too thin to resolve");
  });
});

describe("prediction-accuracy — scoring math (fixtures with known values)", () => {
  test("12m: 2 hits of 3, mean abs error, band coverage — exact numbers", () => {
    const rows: AccuracyRow[] = [

      mkRow({ ticker: "A", confidence: "HIGH", realizedPct12m: 8 }),

      mkRow({ ticker: "B", confidence: "HIGH", realizedPct12m: -5 }),

      mkRow({ ticker: "C", confidence: "MEDIUM", basePct: -6, bearPct: -14, bullPct: 2, realizedPct12m: -3 }),
    ];
    const l = assessPredictionAccuracy(rows, NOW);
    const c12 = statsFor(l, 12);
    expect(c12.evaluated).toBe(3);
    expect(c12.hitCount).toBe(2);
    expect(c12.directionHitRatePct).toBeCloseTo((2 / 3) * 100, 6);
    expect(c12.meanAbsErrorPct).toBeCloseTo((2 + 15 + 3) / 3, 6);
    expect(c12.bandEvaluated).toBe(3);
    expect(c12.bandCoveredCount).toBe(2);
    expect(c12.bandCoveragePct).toBeCloseTo((2 / 3) * 100, 6);
    expect(c12.pending).toBe(0);
    expect(c12.unresolvable).toBe(0);

    expect(l.overallVerdict).toContain("12-month checks");

    expect(l.nextCheckpointAt).not.toBeNull();
    expect(l.nextCheckpointAt!.startsWith("2027")).toBe(true);
  });

  test("per-checkpoint independence: 3m scored while 6m/12m pending", () => {
    const rows: AccuracyRow[] = [

      mkRow({ ticker: "D", createdDaysAgo: 100, confidence: "LOW", realizedPct3m: 12 }),
    ];
    const l = assessPredictionAccuracy(rows, NOW);
    const c3 = statsFor(l, 3);
    expect(c3.evaluated).toBe(1);
    expect(c3.hitCount).toBe(1);
    expect(c3.meanAbsErrorPct).toBeCloseTo(2, 6);
    expect(c3.pending).toBe(0);
    expect(statsFor(l, 6).pending).toBe(1);
    expect(statsFor(l, 12).pending).toBe(1);

    expect(l.overallVerdict).toContain("3-month checks");
    expect(l.nextCheckpointAt).not.toBeNull();
  });

  test("W1.3: the 24-month checkpoint scores when matured, pending when young", () => {
    const rows: AccuracyRow[] = [
      mkRow({ ticker: "X", createdDaysAgo: 800, realizedPct24m: 25 }),
      mkRow({ ticker: "Y", createdDaysAgo: 800, realizedPct24m: -4 }),
      mkRow({ ticker: "Z", createdDaysAgo: 800 }),
      mkRow({ ticker: "W", createdDaysAgo: 100, realizedPct24m: 30 }),
    ];
    const l = assessPredictionAccuracy(rows, NOW);
    const c24 = statsFor(l, 24);
    expect(c24.evaluated).toBe(2);
    expect(c24.hitCount).toBe(1);
    expect(c24.directionHitRatePct).toBeCloseTo(50, 6);
    expect(c24.meanAbsErrorPct).toBeCloseTo((15 + 14) / 2, 6);
    expect(c24.pending).toBe(1);
    expect(c24.unresolvable).toBe(1);

    const c12 = statsFor(l, 12);
    expect(c12.unresolvable).toBe(3);
    expect(c12.pending).toBe(1);
  });

  test("mixed maturity on ONE ticker: 3m hit + 6m miss + 12m unresolvable", () => {
    const row = mkRow({
      ticker: "E",
      createdDaysAgo: 400,
      realizedPct3m: 11,
      realizedPct6m: -4,
      realizedPct12m: undefined,
    });
    const l = assessPredictionAccuracy([row], NOW);
    const c3 = statsFor(l, 3);
    expect(c3.evaluated).toBe(1);
    expect(c3.hitCount).toBe(1);
    expect(c3.meanAbsErrorPct).toBeCloseTo(1, 6);
    const c6 = statsFor(l, 6);
    expect(c6.evaluated).toBe(1);
    expect(c6.hitCount).toBe(0);
    expect(c6.meanAbsErrorPct).toBeCloseTo(14, 6);
    const c12 = statsFor(l, 12);
    expect(c12.evaluated).toBe(0);
    expect(c12.unresolvable).toBe(1);
  });

  test("direction = SIGN agreement: a +1% call met by +0.2% reality is a hit", () => {
    const l = assessPredictionAccuracy([mkRow({ ticker: "F", basePct: 1, bearPct: -3, bullPct: 5, realizedPct12m: 0.2 })], NOW);
    const c12 = statsFor(l, 12);
    expect(c12.hitCount).toBe(1);
    expect(c12.meanAbsErrorPct).toBeCloseTo(0.8, 6);
    expect(c12.bandCoveredCount).toBe(1);
  });
});

describe("prediction-accuracy — confidence calibration", () => {
  test("per-tier breakdown with the all-checkpoint hit rate, HIGH→MEDIUM→LOW order", () => {
    const rows: AccuracyRow[] = [
      mkRow({ ticker: "A", confidence: "LOW", realizedPct3m: 5, realizedPct12m: -8 }),
      mkRow({ ticker: "B", confidence: "HIGH", realizedPct3m: 5, realizedPct12m: 7 }),
      mkRow({ ticker: "C", confidence: "MEDIUM", realizedPct3m: -2 }),
      mkRow({ ticker: "D", confidence: "HIGH", createdDaysAgo: 20 }),
    ];
    const l = assessPredictionAccuracy(rows, NOW);
    expect(l.byConfidence.map((t) => t.confidence)).toEqual(["HIGH", "MEDIUM", "LOW"]);
    const high = l.byConfidence[0];
    expect(high.totalSnapshots).toBe(2);
    expect(high.directionHitRatePctAll).toBe(100);

    for (const c of high.checkpoints) {
      if (c.checkpointMonths === 24) expect(c.pending).toBe(2);
      else expect(c.pending === 1 || c.evaluated === 1).toBe(true);
    }
    const low = l.byConfidence[2];
    expect(low.directionHitRatePctAll).toBe(50);
    expect(l.overallVerdict).toContain("Confidence calibration");
  });

  test("every snapshot accounted for: evaluated + pending + unresolvable = the tier's rows (per checkpoint)", () => {
    const rows: AccuracyRow[] = [
      mkRow({ ticker: "A", confidence: "HIGH", realizedPct3m: 4 }),
      mkRow({ ticker: "B", confidence: "HIGH", createdDaysAgo: 50 }),
      mkRow({ ticker: "C", confidence: "HIGH", createdDaysAgo: 400 }),
    ];
    const l = assessPredictionAccuracy(rows, NOW);
    const high = l.byConfidence[0];
    for (const c of high.checkpoints) {
      expect(c.evaluated + c.pending + c.unresolvable).toBe(3);
    }
    expect(l.totalSnapshots).toBe(3);
  });

  test("notes state the scoring rules in plain English (rendered verbatim by the UI)", () => {
    const l = assessPredictionAccuracy([mkRow({ realizedPct12m: 4 })], NOW);
    expect(l.notes.some((n) => n.includes("SIGN agreement"))).toBe(true);
    expect(l.notes.some((n) => n.includes("bear–bull band"))).toBe(true);
    expect(l.notes.some((n) => n.includes("unresolvable"))).toBe(true);
  });
});

const refusedRow = (o: RowOverrides = {}): AccuracyRow =>
  mkRow({
    method: "forward-prediction-refused",
    refused: true,
    basePct: null,
    bearPct: null,
    bullPct: null,
    confidence: "REFUSED",
    ...o,
  });

describe("prediction-accuracy — refusals (B6/D): counted, never scored", () => {
  test("refused rows are excluded from checkpoints + tiers but counted in the share", () => {
    const rows: AccuracyRow[] = [
      mkRow({ ticker: "A", realizedPct12m: 8 }),
      mkRow({ ticker: "B", realizedPct12m: -5 }),
      refusedRow({ ticker: "R1" }),
      refusedRow({ ticker: "R2" }),
    ];
    const l = assessPredictionAccuracy(rows, NOW);
    expect(l.totalSnapshots).toBe(4);
    expect(l.refusals.count).toBe(2);
    expect(l.refusals.ratePct).toBeCloseTo(50, 6);

    const c12 = statsFor(l, 12);
    expect(c12.evaluated).toBe(2);
    expect(c12.pending).toBe(0);
    expect(c12.unresolvable).toBe(0);

    expect(l.byConfidence.map((t) => t.confidence)).toEqual(["MEDIUM"]);
    expect(l.byConfidence[0].totalSnapshots).toBe(2);
  });

  test("a refusal flagged ONLY by the method string is still detected (defense-in-depth)", () => {
    const rows = [refusedRow({ ticker: "R", refused: undefined })];
    const l = assessPredictionAccuracy(rows, NOW);
    expect(l.refusals.count).toBe(1);
    expect(l.checkpoints.every((c) => c.evaluated === 0 && c.pending === 0 && c.unresolvable === 0)).toBe(true);
  });

  test("latestReasons: up to 3 distinct, in arrival (newest-first) order; empty ledger → ratePct null", () => {
    const l = assessPredictionAccuracy([mkRow({ ticker: "A", realizedPct12m: 4 })], NOW, {
      refusalReasons: ["reason one", "reason one", "reason two", "reason three", "reason four"],
    });
    expect(l.refusals.latestReasons).toEqual(["reason one", "reason two", "reason three"]);
    expect(l.refusals.count).toBe(0);
    expect(l.refusals.ratePct).toBeCloseTo(0, 6);
    const empty = assessPredictionAccuracy([], NOW);
    expect(empty.refusals).toEqual({ count: 0, ratePct: null, latestReasons: [] });
  });

  test("backward compatibility: the two-arg call keeps the full ledger shape (league + calibration always assembled)", () => {
    const l = assessPredictionAccuracy([mkRow({ ticker: "A", realizedPct12m: 8 })], NOW);

    expect(l.totalSnapshots).toBe(1);
    expect(l.checkpoints).toHaveLength(4);
    expect(typeof l.overallVerdict).toBe("string");
    expect(l.nextCheckpointAt).not.toBeNull();

    expect(Array.isArray(l.league)).toBe(true);
    expect(l.league.length).toBe(1);
    expect(l.league[0].method).toBe("forward-prediction");
    expect(l.calibration).not.toBeNull();
  });
});

describe("prediction-accuracy — the method league (D1)", () => {
  test("per-method hit rates at 12m; refusals excluded from the league entirely", () => {
    const rows: AccuracyRow[] = [
      mkRow({ ticker: "A", realizedPct12m: 8 }),
      mkRow({ ticker: "B", realizedPct12m: -5 }),
      mkRow({ ticker: "W", method: "what-if-saved", basePct: 20, realizedPct12m: 25 }),
      refusedRow({ ticker: "R" }),
    ];
    const league = buildMethodLeague(rows, NOW);
    expect(league.map((m) => m.method)).toEqual(["forward-prediction", "what-if-saved"]);
    expect(league.map((m) => m.label)).toEqual(["12-month engine call", "owner's saved what-if scenarios"]);
    const engine = league[0];
    expect(engine.snapshots).toBe(2);
    const c12 = engine.checkpoints.find((c) => c.months === 12)!;
    expect(c12.evaluated).toBe(2);
    expect(c12.hitCount).toBe(1);
    expect(c12.directionHitRatePct).toBeCloseTo(50, 6);
    expect(c12.meanAbsErrorPct).toBeCloseTo((2 + 15) / 2, 6);

    expect(engine.checkpoints.find((c) => c.months === 36)!.pending).toBe(2);
    expect(engine.checkpoints.find((c) => c.months === 60)!.pending).toBe(2);
    expect(engine.overallHitRatePct).toBeCloseTo(50, 6);
    expect(engine.verdictLine).toContain("1 of 2 matured 12-month calls called direction correctly");
    expect(engine.verdictLine).toContain("36/60-month checkpoints start maturing in 20");
    const whatIf = league[1];
    expect(whatIf.checkpoints.find((c) => c.months === 12)!.hitCount).toBe(1);
  });

  test("the 36-month leg scores when matured (a long-horizon row ~4y old)", () => {

    const rows: AccuracyRow[] = [
      mkRow({
        ticker: "L",
        createdDaysAgo: 1500,
        method: "long-horizon",
        horizonMonths: 60,
        basePct: 6,
        realizedPct36m: 9,
        realizedPct60m: null,
      }),
    ];
    const league = buildMethodLeague(rows, NOW);
    const long = league[0];
    expect(long.label).toBe("3–20 year business-first");
    const c36 = long.checkpoints.find((c) => c.months === 36)!;
    expect(c36.evaluated).toBe(1);
    expect(c36.hitCount).toBe(1);
    const c60 = long.checkpoints.find((c) => c.months === 60)!;
    expect(c60.pending).toBe(1);
    expect(c60.evaluated).toBe(0);

    expect(long.checkpoints.find((c) => c.months === 12)!.unresolvable).toBe(1);
  });

  test("nothing matured anywhere → the honest nothing-to-rank verdict", () => {
    const league = buildMethodLeague([mkRow({ createdDaysAgo: 30 })], NOW);
    expect(league.length).toBe(1);
    expect(league[0].verdictLine).toContain("no matured checkpoints yet — nothing to rank, honestly");
    expect(league[0].verdictLine).toContain("first 12-month checkpoint matures in 20");
    expect(league[0].overallHitRatePct).toBeNull();
  });

  test("unknown methods pass through with the raw method string as the label", () => {
    const league = buildMethodLeague([mkRow({ method: "custom-experiment", realizedPct12m: 4 })], NOW);
    expect(league[0].label).toBe("custom-experiment");
  });

  test("LEAGUE_CHECKPOINT_MONTHS is exactly [12, 36, 60]", () => {
    expect([...LEAGUE_CHECKPOINT_MONTHS]).toEqual([12, 36, 60]);
  });
});

describe("prediction-accuracy — the calibration curve (D3)", () => {

  const calibRows: AccuracyRow[] = Array.from({ length: 10 }, (_, i) =>
    mkRow({
      ticker: `K${i}`,
      createdDaysAgo: 100,
      basePct: i + 1,
      bearPct: i + 1 - 4,
      bullPct: i + 1 + 4,
      realizedPct3m: i + 1 - 5,
    }),
  );

  test("null on zero evaluated pairs (never a fabricated curve)", () => {
    expect(buildCalibrationCurve([], NOW)).toBeNull();
    expect(buildCalibrationCurve([mkRow({ createdDaysAgo: 30 })], NOW)).toBeNull();
  });

  test("10 known pairs → 10 deciles, hand-computed means, hit rates and errors", () => {
    const curve = buildCalibrationCurve(calibRows, NOW)!;
    expect(curve.deciles).toHaveLength(10);
    for (let d = 1; d <= 10; d++) {
      const dec = curve.deciles[d - 1];
      expect(dec.n).toBe(1);
      expect(dec.predictedMeanPct).toBeCloseTo(d, 9);
      expect(dec.realizedMeanPct).toBeCloseTo(d - 5, 9);
      expect(dec.meanErrorPct).toBeCloseTo(-5, 9);
      expect(dec.hitRatePct).toBe(d <= 5 ? 0 : 100);
    }
  });

  test("fewer pairs than deciles → honest n=0 buckets (4 pairs → deciles 5–10 empty)", () => {
    const four = calibRows.slice(0, 4);
    const curve = buildCalibrationCurve(four, NOW)!;
    expect(curve.deciles).toHaveLength(10);
    expect(curve.deciles.filter((d) => d.n === 1).length).toBe(4);
    expect(curve.deciles.filter((d) => d.n === 0).length).toBe(6);
    for (const empty of curve.deciles.filter((d) => d.n === 0)) {
      expect(empty.predictedMeanPct).toBeNull();
      expect(empty.realizedMeanPct).toBeNull();
      expect(empty.hitRatePct).toBeNull();
      expect(empty.meanErrorPct).toBeNull();
    }
  });

  test("the bias verdict: −5pp mean error → systematic over-optimism, exactly worded", () => {
    const curve = buildCalibrationCurve(calibRows, NOW)!;
    expect(curve.verdict).toContain("systematic over-optimism");
    expect(curve.verdict).toContain("5.0pp below predicted");
    expect(curve.verdict).toContain("10 scored calls");
  });

  test("the bias verdict at the ±2pp boundary: a −2pp bias is still over-optimism, −1.9pp is not", () => {

    const atBoundary = buildCalibrationCurve([mkRow({ createdDaysAgo: 100, basePct: 10, realizedPct3m: 8 })], NOW)!;
    expect(atBoundary.verdict).toContain("over-optimism");

    const inside = buildCalibrationCurve([mkRow({ createdDaysAgo: 100, basePct: 10, realizedPct3m: 8.1 })], NOW)!;
    expect(inside.verdict).toContain("no systematic bias detected");
    expect(inside.verdict).toContain("inside the ±2pp honesty band");
  });

  test("the tier table reuses the byConfidence math (HIGH/MEDIUM/LOW order, evaluated across checkpoints)", () => {
    const curve = buildCalibrationCurve(calibRows, NOW)!;

    expect(curve.tierTable.map((t) => t.confidence)).toEqual(["MEDIUM"]);
    expect(curve.tierTable[0].evaluated).toBe(10);

    expect(curve.tierTable[0].hitRatePct).toBeCloseTo(50, 6);
  });

  test("the slope note is the fixed honesty line about the 45° reference", () => {
    const curve = buildCalibrationCurve(calibRows, NOW)!;
    expect(curve.slopeNote).toBe("the steepness of predicted-vs-realized is the honesty of the machine — a 45° line is a calibrated system");
  });

  test("refused rows never contribute pairs (a refusal is not a call to calibrate)", () => {
    const withRefusal = [...calibRows, refusedRow({ ticker: "R" })];
    const curve = buildCalibrationCurve(withRefusal, NOW)!;
    expect(curve.deciles.reduce((s, d) => s + d.n, 0)).toBe(10);
  });
});

describe("prediction-accuracy — v1.9.3 statistical honesty (the pure helpers)", () => {
  test("coinFlipBandPct = 1.96·√(0.25/n)·100 (98/√n pp), 1dp, null below n = 1", () => {
    expect(coinFlipBandPct(100)).toBeCloseTo(9.8, 6);
    expect(coinFlipBandPct(20)).toBeCloseTo(21.9, 6);
    expect(coinFlipBandPct(13)).toBeCloseTo(27.2, 6);
    expect(coinFlipBandPct(1)).toBe(98);
    expect(coinFlipBandPct(0)).toBeNull();
    expect(coinFlipBandPct(-3)).toBeNull();
    expect(coinFlipBandPct(Number.NaN)).toBeNull();
  });

  test("distinguishableFromCoinFlip: |rate − 50| vs the UNROUNDED band — 60@20 false, 75@20 true, 60@100 true, 50 false", () => {
    expect(distinguishableFromCoinFlip(60, 20)).toBe(false);
    expect(distinguishableFromCoinFlip(75, 20)).toBe(true);
    expect(distinguishableFromCoinFlip(60, 100)).toBe(true);
    expect(distinguishableFromCoinFlip(50, 100)).toBe(false);
    expect(distinguishableFromCoinFlip(Number.NaN, 20)).toBe(false);
    expect(distinguishableFromCoinFlip(60, 0)).toBe(false);
  });

  test("brierSkillScore: the band-position poles, hand-derived (p clamped [0.05, 0.95])", () => {

    const oneSided = brierSkillScore([{ bearPct: 2, bullPct: 18, realizedPct: 8 }])!;
    expect(oneSided.n).toBe(1);
    expect(oneSided.brier).toBeCloseTo(0.01, 9);
    expect(oneSided.skillScore).toBeCloseTo(0.96, 9);

    const edge = brierSkillScore([{ bearPct: -1, bullPct: 19, realizedPct: 10 }])!;
    expect(edge.skillScore).toBeCloseTo(0.99, 9);

    const coin = brierSkillScore([{ bearPct: -10, bullPct: 10, realizedPct: 5 }])!;
    expect(coin.brier).toBeCloseTo(0.25, 9);
    expect(coin.skillScore).toBe(0);

    expect(brierSkillScore([{ bearPct: -10, bullPct: 10, realizedPct: -5 }])!.skillScore).toBe(0);

    const wrong = brierSkillScore([{ bearPct: 2, bullPct: 18, realizedPct: -8 }])!;
    expect(wrong.skillScore).toBeCloseTo(-2.24, 9);
  });

  test("brierSkillScore: exclusions are named in the note; nothing usable → null", () => {
    const mixed = brierSkillScore([
      { bearPct: 2, bullPct: 18, realizedPct: 8 },
      { bearPct: null, bullPct: 18, realizedPct: 8 },
      { bearPct: 18, bullPct: 2, realizedPct: 8 },
    ])!;
    expect(mixed.n).toBe(1);
    expect(mixed.note).toContain("2 rows without both bands or a realized move excluded");
    expect(brierSkillScore([])).toBeNull();
    expect(brierSkillScore([{ bearPct: 5, bullPct: 5, realizedPct: 5 }])).toBeNull();
  });

  test("spearmanICConfidenceInterval: Fisher-z 95% CI, hand-pinned both ways", () => {

    const weak = spearmanICConfidenceInterval(0.18, 40)!;
    expect(weak.lo).toBeCloseTo(-0.1393, 3);
    expect(weak.hi).toBeCloseTo(0.4654, 3);
    expect(weak.n).toBe(40);
    expect(weak.note).toContain("includes 0");
    expect(weak.note).toContain("not distinguishable from zero");

    const strong = spearmanICConfidenceInterval(0.6, 100)!;
    expect(strong.lo).toBeCloseTo(0.4575, 3);
    expect(strong.hi).toBeCloseTo(0.7125, 3);
    expect(strong.note).toContain("excludes 0");

    const zero = spearmanICConfidenceInterval(0, 100)!;
    expect(zero.lo).toBeCloseTo(-0.1964, 3);
    expect(zero.hi).toBeCloseTo(0.1964, 3);

    expect(spearmanICConfidenceInterval(0.5, 3)).toBeNull();
    expect(spearmanICConfidenceInterval(1, 100)).toBeNull();
    expect(spearmanICConfidenceInterval(-1, 100)).toBeNull();
    expect(spearmanICConfidenceInterval(Number.NaN, 40)).toBeNull();
  });
});

describe("prediction-accuracy — v1.9.4 CRPS (crpsBandPct, the exact closed form)", () => {
  test("CRPS_SCENARIO_WEIGHTS is the band's designed split [0.25, 0.5, 0.25] and CRPS_MIN_ROWS is 10", () => {
    expect([...CRPS_SCENARIO_WEIGHTS]).toEqual([0.25, 0.5, 0.25]);
    expect(CRPS_MIN_ROWS).toBe(10);
  });

  test("the DEGENERATE band (all three scenarios equal) → CRPS = |x − y| — MAE exactly (pinned)", () => {

    expect(crpsBandPct(10, 10, 10, 3)).toBe(7);
    expect(crpsBandPct(10, 10, 10, 10)).toBe(0);
    expect(crpsBandPct(-5, -5, -5, 2)).toBe(7);
    expect(crpsBandPct(0, 0, 0, -4)).toBe(4);
  });

  test("the 2-scenario closed form: bear = base = 0, bull = 20 (P(0)=0.75, P(20)=0.25), hand-computed at four y values", () => {

    expect(crpsBandPct(0, 0, 20, 0)).toBe(1.25);
    expect(crpsBandPct(0, 0, 20, 10)).toBe(6.25);
    expect(crpsBandPct(0, 0, 20, 20)).toBe(11.25);
    expect(crpsBandPct(0, 0, 20, 30)).toBe(21.25);

    const c10 = crpsBandPct(0, 0, 20, 10);
    const c0 = crpsBandPct(0, 0, 20, 0);
    expect(c10).not.toBeNull();
    expect(c0).not.toBeNull();
    expect((c10 as number) - (c0 as number)).toBeCloseTo(0.5 * 10, 12);
  });

  test("the full 3-scenario symmetric case: (−10, 10, 30) at y = 10 → 2.5 (hand-derived)", () => {

    expect(crpsBandPct(-10, 10, 30, 10)).toBe(2.5);
  });

  test("null-honesty: any non-finite leg → null (never a guessed CRPS)", () => {
    expect(crpsBandPct(null, 10, 20, 15)).toBeNull();
    expect(crpsBandPct(0, null, 20, 15)).toBeNull();
    expect(crpsBandPct(0, 10, null, 15)).toBeNull();
    expect(crpsBandPct(0, 10, 20, null)).toBeNull();
    expect(crpsBandPct(Number.NaN, 10, 20, 15)).toBeNull();
    expect(crpsBandPct(0, 10, 20, Number.POSITIVE_INFINITY)).toBeNull();
  });
});

describe("prediction-accuracy — v1.9.4 crpsSummary (the floor + the skill honesty)", () => {

  const symRows = Array.from({ length: 10 }, (_, i) => ({
    bearPct: 0,
    basePct: 10,
    bullPct: 20,
    realizedPct: 6 + i,
  }));

  test("the symmetric fixture: n = 10, meanCrps = 2.5, skillScore = 0 EXACTLY (hand-computed)", () => {
    const s = crpsSummary(symRows)!;
    expect(s.n).toBe(10);
    expect(s.meanCrps).toBe(2.5);
    expect(s.skillScore).toBe(0);
  });

  test("the floor: 9 usable rows → null (the double-digit discipline), never a thin average", () => {
    expect(crpsSummary(symRows.slice(0, 9))).toBeNull();
    expect(crpsSummary([])).toBeNull();
    expect(crpsSummary(symRows.map((r) => ({ ...r, basePct: null })))).toBeNull();
  });

  test("rows with missing legs are EXCLUDED pairwise — n names what counted", () => {
    const withJunk = [...symRows, { bearPct: 0, basePct: 10, bullPct: 20, realizedPct: null }, { bearPct: null, basePct: 10, bullPct: 20, realizedPct: 12 }];
    const s = crpsSummary(withJunk)!;
    expect(s.n).toBe(10);
  });

  test("skill null honesty: the degenerate always-base benchmark (base ≡ realized) → skillScore null, meanCrps still reported", () => {

    const rows = Array.from({ length: 10 }, () => ({ bearPct: -10, basePct: 0, bullPct: 10, realizedPct: 0 }));
    const s = crpsSummary(rows)!;
    expect(s.n).toBe(10);
    expect(s.meanCrps).toBe(1.25);
    expect(s.skillScore).toBeNull();
  });
});

describe("prediction-accuracy — v1.9.4 the ledger's OPTIONAL crps field (additive wiring)", () => {
  test("the pooled matured pairs feed the ledger's crps (n = 10, meanCrps = 2.5, skill 0)", () => {

    const rows: AccuracyRow[] = Array.from({ length: 10 }, (_, i) =>
      mkRow({
        ticker: `C${i}`,
        bearPct: 0,
        basePct: 10,
        bullPct: 20,
        realizedPct12m: 6 + i,
      }),
    );
    const l = assessPredictionAccuracy(rows, NOW);
    expect(l.crps).not.toBeNull();
    expect(l.crps!.n).toBe(10);
    expect(l.crps!.meanCrps).toBe(2.5);
    expect(l.crps!.skillScore).toBe(0);
  });

  test("below the CRPS floor the ledger field is null — and every pre-existing ledger field is untouched", () => {
    const rows: AccuracyRow[] = [mkRow({ ticker: "A", bearPct: 0, basePct: 10, bullPct: 20, realizedPct12m: 8 })];
    const l = assessPredictionAccuracy(rows, NOW);
    expect(l.crps).toBeNull();
    expect(l.totalSnapshots).toBe(1);
    expect(l.checkpoints).toHaveLength(4);
    expect(l.brierSkillScore).not.toBeNull();
    const empty = assessPredictionAccuracy([], NOW);
    expect(empty.crps).toBeNull();
  });
});
