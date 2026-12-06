import { describe, expect, test } from "bun:test";
import { measuredMove } from "../../src/lib/engine/measured-move";
import type { MeasuredMoveBar } from "../../src/lib/engine/measured-move";

function bar(date: string, close: number, halfRange = 1): MeasuredMoveBar {
  return { date, high: close + halfRange, low: close - halfRange, close };
}

function series(closes: number[]): MeasuredMoveBar[] {
  return closes.map((c, i) => bar(`d${i}`, c));
}

function approx(actual: number | null, expected: number, tol: number): boolean {
  return actual !== null && Number.isFinite(actual) && Math.abs(actual - expected) <= tol;
}

describe("MEASURED-MOVE · current-leg targets (hand-derived UP leg)", () => {

  const closes = [100, 90, 80, 90, 100, 95, 110, 123, 115, 100, 95, 105, 112, 108, 105, 100];

  test("active UP leg: legPct, targets and fib levels to 6 decimals", () => {
    const r = measuredMove(series(closes));
    expect(r.legDirection).toBe("UP");
    expect(r.legLow).toBe(94);
    expect(r.legHigh).toBe(113);
    expect(approx(r.legPct, 20.212766, 1e-6)).toBe(true);
    expect(r.target1).toBe(132);
    expect(r.target2).toBe(151);
    expect(approx(r.fib382, 105.742, 1e-6)).toBe(true);
    expect(approx(r.fib50, 103.5, 1e-6)).toBe(true);
    expect(approx(r.fib618, 101.258, 1e-6)).toBe(true);
    expect(r.nearestConfluence).toBe("NO_CONFLUENCE");
    expect(r.samples).toBe(1);
  });

  test("default sampleFloor 10 withholds the base rates (SAMPLE<10 note, counts kept)", () => {
    const r = measuredMove(series(closes));
    expect(r.hitRateT1).toBeNull();
    expect(r.hitRateT2).toBeNull();
    expect(r.medianBarsToT1).toBeNull();
    expect(r.note).toContain("SAMPLE<10");
    expect(r.note).toContain("1 confirmed leg");
  });

  test("sampleFloor 1: the historical leg hit T1 exactly one bar after its breakout", () => {
    const r = measuredMove(series(closes), { sampleFloor: 1 });
    expect(r.hitRateT1).toBe(1);
    expect(r.hitRateT2).toBe(0);
    expect(r.medianBarsToT1).toBe(1);
    expect(r.samples).toBe(1);
  });
});

describe("MEASURED-MOVE · Fibonacci / pivot confluence", () => {
  test("target1 within 1% of a prior pivot high → CONFLUENCE_NEAR_TARGET", () => {

    const closes = [100, 90, 80, 90, 100, 95, 110, 130, 115, 100, 95, 105, 112, 108, 105, 100];
    const r = measuredMove(series(closes));
    expect(r.legDirection).toBe("UP");
    expect(r.target1).toBe(132);
    expect(r.nearestConfluence).toBe("CONFLUENCE_NEAR_TARGET");
  });
});

describe("MEASURED-MOVE · base rates over 12 hand-counted confirmed legs", () => {

  const closes: number[] = [106, 103];
  for (let k = 1; k <= 12; k++) {
    const l = 100 + 2 * (k - 1);
    closes.push(l, l + 5, l + 42, l + 22);
  }
  closes.push(124, 129, 160, 200);

  test("hitRateT1 = 7/12, hitRateT2 = 0, median bars-to-T1 = 33 (hand-counted)", () => {
    const r = measuredMove(series(closes));
    expect(r.samples).toBe(12);
    expect(approx(r.hitRateT1, 7 / 12, 1e-6)).toBe(true);
    expect(r.hitRateT2).toBe(0);
    expect(r.medianBarsToT1).toBe(33);
    expect(r.note).toContain("12 confirmed legs");
    expect(r.note).toContain("truncated");
  });

  test("the current leg is the unbroken DOWN H_12→L_13 (hand-derived)", () => {
    const r = measuredMove(series(closes));
    expect(r.legDirection).toBe("DOWN");
    expect(r.legLow).toBe(123);
    expect(r.legHigh).toBe(165);
    expect(approx(r.legPct, 25.454545, 1e-6)).toBe(true);
    expect(r.target1).toBe(81);
    expect(r.target2).toBe(39);
    expect(approx(r.fib382, 139.044, 1e-6)).toBe(true);
    expect(r.fib50).toBe(144);
    expect(approx(r.fib618, 148.956, 1e-6)).toBe(true);
    expect(r.nearestConfluence).toBe("NO_CONFLUENCE");
  });

  test("horizonBars 20: every T1 was reached too late (or never) → hitRateT1 = 0", () => {

    const r = measuredMove(series(closes), { horizonBars: 20 });
    expect(r.samples).toBe(12);
    expect(r.hitRateT1).toBe(0);
    expect(r.hitRateT2).toBe(0);
    expect(r.medianBarsToT1).toBeNull();
  });
});

describe("MEASURED-MOVE · honesty paths", () => {
  test("monotonic smooth series → no pivots, all nulls, NO_PIVOTS note", () => {

    const r = measuredMove(series(Array.from({ length: 30 }, (_, i) => 100 + i)));
    expect(r.legDirection).toBeNull();
    expect(r.legLow).toBeNull();
    expect(r.legHigh).toBeNull();
    expect(r.legPct).toBeNull();
    expect(r.target1).toBeNull();
    expect(r.target2).toBeNull();
    expect(r.fib382).toBeNull();
    expect(r.fib50).toBeNull();
    expect(r.fib618).toBeNull();
    expect(r.nearestConfluence).toBeNull();
    expect(r.samples).toBe(0);
    expect(r.hitRateT1).toBeNull();
    expect(r.hitRateT2).toBeNull();
    expect(r.medianBarsToT1).toBeNull();
    expect(r.note).toContain("NO_PIVOTS");
  });

  test("empty and 2-bar inputs → the same honest abstention", () => {
    for (const bars of [[], series([100, 110])]) {
      const r = measuredMove(bars);
      expect(r.legDirection).toBeNull();
      expect(r.samples).toBe(0);
      expect(r.note).toContain("NO_PIVOTS");
    }
  });

  test("insufficient samples → null rates, SAMPLE<10 note with the count, current leg still read", () => {

    const closes = [104, 102, 100, 105, 130, 116, 102, 107, 132, 118, 104, 109, 134, 128, 138, 140];
    const r = measuredMove(series(closes));
    expect(r.samples).toBe(3);
    expect(r.hitRateT1).toBeNull();
    expect(r.hitRateT2).toBeNull();
    expect(r.medianBarsToT1).toBeNull();
    expect(r.note).toContain("SAMPLE<10");
    expect(r.note).toContain("3 confirmed legs");
    expect(r.legDirection).toBe("DOWN");
    expect(r.legLow).toBe(127);
    expect(r.legHigh).toBe(135);
    expect(approx(r.legPct, 5.925926, 1e-6)).toBe(true);
    expect(r.target1).toBe(119);
    expect(r.target2).toBe(111);
    expect(approx(r.fib382, 130.056, 1e-6)).toBe(true);
    expect(r.fib50).toBe(131);
    expect(approx(r.fib618, 131.944, 1e-6)).toBe(true);
    expect(r.nearestConfluence).toBe("NO_CONFLUENCE");
  });

  test("sampleFloor 3 on the same history → rates computed; all three legs missed T1", () => {

    const closes = [104, 102, 100, 105, 130, 116, 102, 107, 132, 118, 104, 109, 134, 128, 138, 140];
    const r = measuredMove(series(closes), { sampleFloor: 3 });
    expect(r.samples).toBe(3);
    expect(r.hitRateT1).toBe(0);
    expect(r.hitRateT2).toBe(0);
    expect(r.medianBarsToT1).toBeNull();
  });
});

describe("MEASURED-MOVE · breakout-bar semantics and input hygiene", () => {
  test("the hit window starts strictly AFTER the breakout bar", () => {

    const closes = [100, 90, 80, 90, 100, 95, 130];
    const r = measuredMove(series(closes), { sampleFloor: 1 });
    expect(r.samples).toBe(1);
    expect(r.hitRateT1).toBe(0);
    expect(r.hitRateT2).toBe(0);
    expect(r.medianBarsToT1).toBeNull();
    expect(r.legDirection).toBe("DOWN");
    expect(r.legLow).toBe(94);
    expect(r.legHigh).toBe(101);
    expect(approx(r.legPct, 6.930693, 1e-6)).toBe(true);
    expect(r.target1).toBe(87);
    expect(r.target2).toBe(80);
    expect(approx(r.fib382, 96.674, 1e-6)).toBe(true);
    expect(r.fib50).toBe(97.5);
    expect(approx(r.fib618, 98.326, 1e-6)).toBe(true);
  });

  test("corrupt bars are dropped, never repaired — identical output, dropped count in the note", () => {
    const closes = [100, 90, 80, 90, 100, 95, 110, 123, 115, 100, 95, 105, 112, 108, 105, 100];
    const clean = measuredMove(series(closes));
    const dirty = measuredMove([
      ...series(closes),
      { date: "d16", high: 90, low: 100, close: 95 },
    ]);

    expect({ ...dirty, note: null }).toEqual({ ...clean, note: null });
    expect(dirty.note).toContain("1 unusable bar dropped");
  });
});
