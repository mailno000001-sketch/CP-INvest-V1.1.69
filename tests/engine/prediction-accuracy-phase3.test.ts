import { describe, expect, test } from "bun:test";
import {
  assessPredictionAccuracy,
  brierSkillScore,
  buildCalibrationCurve,
  buildMethodLeague,
  coinFlipBandPct,
  distinguishableFromCoinFlip,
  type AccuracyRow,
} from "../../src/lib/engine/prediction-accuracy";
import { mkRow } from "./prediction-accuracy.test";

const NOW = Date.UTC(2026, 9, 4);
const _DAY = 86_400_000;

describe("prediction-accuracy — v1.9.3 item 14: the coin-flip noise band", () => {
  test("coinFlipBandPct = 98/√n pp: n = 100 → ±9.8pp; n = 20 → ±21.9pp; n = 13 → ±27.2pp; n = 1 → ±98.0pp", () => {
    expect(coinFlipBandPct(100)).toBeCloseTo(9.8, 6);
    expect(coinFlipBandPct(20)).toBeCloseTo(21.9, 6);
    expect(coinFlipBandPct(13)).toBeCloseTo(27.2, 6);
    expect(coinFlipBandPct(1)).toBeCloseTo(98, 6);

    expect(coinFlipBandPct(50)).toBeCloseTo((1.96 * Math.sqrt(0.25 / 50) * 100), 1);
  });

  test("an unevaluated checkpoint keeps the band honestly null (n < 1 → null, never a zero-width band)", () => {
    expect(coinFlipBandPct(0)).toBeNull();
    expect(coinFlipBandPct(-5)).toBeNull();
    expect(coinFlipBandPct(Number.NaN)).toBeNull();

    const led = assessPredictionAccuracy([mkRow({ createdDaysAgo: 10 })], NOW);
    expect(led.checkpoints.every((c) => c.evaluated === 0)).toBe(true);
    expect(led.overallVerdict).not.toContain("coin-flip band");
    expect(led.brierSkillScore).toBeNull();
  });

  test("distinguishableFromCoinFlip: 60% over n=20 is NOT skill; 75% over n=20 IS; 60% over n=100 IS (10 > 9.8)", () => {
    expect(distinguishableFromCoinFlip(60, 20)).toBe(false);
    expect(distinguishableFromCoinFlip(75, 20)).toBe(true);
    expect(distinguishableFromCoinFlip(60, 100)).toBe(true);
    expect(distinguishableFromCoinFlip(50, 20)).toBe(false);
  });

  test("the verdict names the band at the LEAD number's own n (±56.6pp at n=3)", () => {
    const rows = Array.from({ length: 3 }, (_, i) =>
      mkRow({ ticker: `T${i}`, basePct: 5, bearPct: -3, bullPct: 13, realizedPct12m: i % 2 === 0 ? 6 : -6 }),
    );
    const led = assessPredictionAccuracy(rows, NOW);
    expect(led.overallVerdict).toContain("±56.6pp of 50%");
    expect(led.overallVerdict).toContain("not yet distinguishable from a coin");
  });
});

describe("prediction-accuracy — v1.9.3 item 14: the Brier skill score vs the always-0.5 coin", () => {
  test("perfect one-sided forecasts → the humility-clamp maximum: a band 95% above zero scores skill 0.99; a whole-band-above-zero call scores 0.96", () => {

    const perfect = brierSkillScore([{ bearPct: -1, bullPct: 19, realizedPct: 10 }]);
    expect(perfect).not.toBeNull();
    expect(perfect!.n).toBe(1);
    expect(perfect!.brier).toBeCloseTo(0.0025, 9);
    expect(perfect!.skillScore).toBeCloseTo(0.99, 9);

    const oneSided = brierSkillScore([{ bearPct: 2, bullPct: 18, realizedPct: 8 }]);
    expect(oneSided!.brier).toBeCloseTo(0.01, 9);
    expect(oneSided!.skillScore).toBeCloseTo(0.96, 9);
  });

  test("climatology-copy forecasts → skill EXACTLY 0 (a band centred on zero implies p = 0.5, the coin itself)", () => {

    const up = brierSkillScore([{ bearPct: -10, bullPct: 10, realizedPct: 5 }]);
    expect(up!.skillScore).toBe(0);
    expect(up!.brier).toBeCloseTo(0.25, 9);
    const down = brierSkillScore([{ bearPct: -10, bullPct: 10, realizedPct: -5 }]);
    expect(down!.skillScore).toBe(0);
  });

  test("a confidently wrong band is worse than the coin: skill −2.24 (p = 0.9 up, realized down)", () => {
    const wrong = brierSkillScore([{ bearPct: 2, bullPct: 18, realizedPct: -8 }]);
    expect(wrong!.brier).toBeCloseTo(0.81, 9);
    expect(wrong!.skillScore).toBeCloseTo(-2.24, 9);
  });

  test("unusable rows are excluded and n names what counted; nothing usable → null (never a division by zero)", () => {
    const mixed = brierSkillScore([
      { bearPct: 2, bullPct: 18, realizedPct: 8 },
      { bearPct: null, bullPct: 18, realizedPct: 8 },
      { bearPct: 18, bullPct: 2, realizedPct: 8 },
      { bearPct: 2, bullPct: 18, realizedPct: null },
    ]);
    expect(mixed!.n).toBe(1);
    expect(mixed!.skillScore).toBeCloseTo(0.96, 9);
    expect(mixed!.note).toContain("3 rows without both bands or a realized move excluded");

    expect(brierSkillScore([])).toBeNull();
    expect(brierSkillScore([{ bearPct: 10, bullPct: 2, realizedPct: 5 }])).toBeNull();
  });

  test("the LEDGER pools the matured banded (prediction, checkpoint) pairs — one row can contribute three", () => {

    const rows: AccuracyRow[] = [
      mkRow({ ticker: "YOUNG", createdDaysAgo: 100, realizedPct3m: 8 }),
      mkRow({ ticker: "OLD", realizedPct3m: 8, realizedPct6m: 9, realizedPct12m: 11 }),
    ];
    const led = assessPredictionAccuracy(rows, NOW);
    expect(led.brierSkillScore).not.toBeNull();
    expect(led.brierSkillScore!.n).toBe(4);
    expect(led.brierSkillScore!.skillScore).toBeCloseTo(0.96, 9);
    expect(led.overallVerdict).toContain("Brier skill score +0.960 over 4 matured banded calls");
  });
});

describe("prediction-accuracy — v1.9.3 item 13: the excess-return grading (beat the market)", () => {
  test("a +10% call in a +20% market is a MISS; a −5% call in a −20% market is a WIN — pinned with the beat-market semantics", () => {

    const rows: AccuracyRow[] = [

      mkRow({ ticker: "E1", basePct: 10, realizedPct12m: 12, benchmarkPct12m: 20 }),

      mkRow({ ticker: "E2", basePct: -5, bearPct: -14, bullPct: 2, realizedPct12m: -5, benchmarkPct12m: -20 }),

      mkRow({ ticker: "E3", basePct: 10, realizedPct12m: 12, benchmarkPct12m: 5 }),
    ];
    const led = assessPredictionAccuracy(rows, NOW, { benchmarkTicker: "NIFTYBEES" });
    const st = led.checkpoints.find((c) => c.checkpointMonths === 12)!;
    expect(st.evaluated).toBe(3);
    expect(st.hitCount).toBe(3);
    expect(st.excessEvaluated).toBe(3);
    expect(st.excessHitCount).toBe(2);
    expect(st.excessHitRatePct).toBeCloseTo(66.6666667, 6);

    expect(led.overallVerdict).toContain("beat the market in 2 of 3 matured cases");
    expect(led.overallVerdict).toContain("graded against NIFTYBEES");
    expect(led.overallVerdict).toContain("a +10% call in a +20% market is a miss on the beat-market test");

    const league = buildMethodLeague(rows, NOW, { benchmarkTicker: "NIFTYBEES" });
    expect(league[0].verdictLine).toContain("beat the market (NIFTYBEES) in 2 of 3 matured 12-month calls");
    expect(league[0].overallExcessHitRatePct).toBeCloseTo(66.6666667, 6);
    const cal = buildCalibrationCurve(rows, NOW, { benchmarkTicker: "NIFTYBEES" })!;
    expect(cal.tierTable[0].excessEvaluated).toBe(3);
    expect(cal.tierTable[0].excessHitRatePct).toBeCloseTo(66.6666667, 6);
  });

  test("the calibration curve runs in EXCESS space when benchmark legs resolve — the space is NAMED, never silently mixed", () => {
    const rows: AccuracyRow[] = [
      mkRow({ ticker: "E1", basePct: 10, realizedPct12m: 12, benchmarkPct12m: 20 }),
      mkRow({ ticker: "E2", basePct: -5, bearPct: -14, bullPct: 2, realizedPct12m: -5, benchmarkPct12m: -20 }),
      mkRow({ ticker: "E3", basePct: 10, realizedPct12m: 12, benchmarkPct12m: 5 }),
    ];
    const cal = buildCalibrationCurve(rows, NOW, { benchmarkTicker: "NIFTYBEES" })!;
    expect(cal.space).toBe("excess");
    expect(cal.spaceNote).toContain("EXCESS space vs NIFTYBEES");
    expect(cal.spaceNote).toContain("net of the benchmark's own move");

    expect(cal.deciles.reduce((s, d) => s + d.n, 0)).toBe(3);
    const populated = cal.deciles.filter((d) => d.n > 0);
    const preds = populated.map((d) => d.predictedMeanPct).sort((a, b) => a! - b!);
    expect(preds[0]).toBeCloseTo(-10, 6);
    expect(preds[2]).toBeCloseTo(15, 6);
  });

  test("a flat 0 benchmark leg is VALID data (a flat market is a real market) — the excess verdict counts it", () => {
    const led = assessPredictionAccuracy([mkRow({ ticker: "Z", basePct: 10, realizedPct12m: 5, benchmarkPct12m: 0 })], NOW);
    const st = led.checkpoints.find((c) => c.checkpointMonths === 12)!;
    expect(st.excessEvaluated).toBe(1);
    expect(st.excessHitCount).toBe(1);
    expect(st.excessHitRatePct).toBeCloseTo(100, 6);
  });

  test("no benchmark leg anywhere → the excess stats stay null with the honest note; the curve stays in absolute space", () => {
    const led = assessPredictionAccuracy([mkRow({ ticker: "N1", basePct: 10, realizedPct12m: 12 })], NOW);
    const st = led.checkpoints.find((c) => c.checkpointMonths === 12)!;
    expect(st.excessEvaluated).toBe(0);
    expect(st.excessHitCount).toBe(0);
    expect(st.excessHitRatePct).toBeNull();
    expect(led.overallVerdict).toContain("No benchmark legs resolved");
    expect(led.overallVerdict).not.toContain("beat the market in");

    expect(led.notes.some((n) => n.includes("No benchmark legs resolved across 1 scored case"))).toBe(true);
    expect(led.calibration!.space).toBe("absolute");
    expect(led.calibration!.spaceNote).toContain("ABSOLUTE space");
  });

  test("byte-compat: a null benchmark leg rides identically to an absent one — the legacy stats never change", () => {
    const rows: AccuracyRow[] = [
      mkRow({ ticker: "B1", basePct: 10, realizedPct12m: 12 }),
      mkRow({ ticker: "B2", basePct: -4, bearPct: -14, bullPct: 2, realizedPct12m: -6 }),
    ];
    const withoutMarket = assessPredictionAccuracy(rows, NOW);
    const withMarketNull = assessPredictionAccuracy(
      rows.map((r) => ({ ...r, benchmarkPct12m: null })),
      NOW,
    );
    expect(JSON.stringify(withoutMarket.checkpoints)).toBe(JSON.stringify(withMarketNull.checkpoints));
    expect(withoutMarket.checkpoints.find((c) => c.checkpointMonths === 12)!.hitCount).toBe(2);
  });
});
