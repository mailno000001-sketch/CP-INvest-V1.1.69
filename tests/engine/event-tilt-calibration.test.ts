import { describe, expect, test } from "bun:test";
import {
  calibrateEventTilt,
  EVENT_TILT_EMPIRICAL_CAP_MULT,
  EVENT_TILT_SHRINKAGE_PRIOR_SAMPLES,
  EVENT_TILT_SIGN_FLIP_MIN_N,
} from "../../src/lib/engine/event-tilt-calibration";

describe("calibrateEventTilt — the shrinkage math (hand-computed)", () => {
  test("the constants are the documented ones (20 prior-samples · flip gate at 40 · 1.5× cap)", () => {
    expect(EVENT_TILT_SHRINKAGE_PRIOR_SAMPLES).toBe(20);
    expect(EVENT_TILT_SIGN_FLIP_MIN_N).toBe(40);
    expect(EVENT_TILT_EMPIRICAL_CAP_MULT).toBe(1.5);
  });

  test("one event moves the constant by ~1/21: prior +4, emp +1.2, n=1 → w = 1/21, tilt ≈ 3.82", () => {
    const r = calibrateEventTilt({ kind: "insider-buy", priorPct: 4, medianExcess90dPct: 1.2, n: 1 })!;
    expect(r).not.toBeNull();
    expect(r.weight).toBe(0.05);
    expect(r.tiltPct).toBeCloseTo(4 * (20 / 21) + 1.2 * (1 / 21), 1);
  });

  test("the worked example: prior +4, emp +1.2, n=18 → w = 0.47, tilt = 4×0.5263 + 1.2×0.4737 = 2.67", () => {
    const r = calibrateEventTilt({ kind: "insider-buy", priorPct: 4, medianExcess90dPct: 1.2, n: 18 })!;
    expect(r.weight).toBe(0.47);
    expect(r.tiltPct).toBe(2.67);
    expect(r.n).toBe(18);
  });

  test("n=20 is the halfway point: w = 0.5 exactly; a big empirical halves the constant toward it", () => {
    const r = calibrateEventTilt({ kind: "insider-buy", priorPct: 4, medianExcess90dPct: 10, n: 20 })!;
    expect(r.weight).toBe(0.5);
    expect(r.tiltPct).toBe(5);
  });

  test("hundreds of events let the data speak almost fully: n=1000 → w = 0.98, tilt within 2% of the clamped empirical", () => {
    const r = calibrateEventTilt({ kind: "order-win", priorPct: 0.5, medianExcess90dPct: 0.4, n: 1000 })!;
    expect(r.weight).toBe(0.98);
    expect(r.tiltPct).toBeCloseTo(0.4, 2);
  });

  test("a matching empirical leaves the constant alone: prior +4, emp +4 → exactly 4 at any n", () => {
    for (const n of [1, 18, 100]) {
      expect(calibrateEventTilt({ kind: "insider-buy", priorPct: 4, medianExcess90dPct: 4, n })!.tiltPct).toBe(4);
    }
  });
});

describe("calibrateEventTilt — the magnitude clamp (never beyond 1.5× the prior)", () => {
  test("a wild empirical is clamped to 1.5×|prior| before shrinking: prior +4, emp 100, n=1000 → 5.96", () => {
    const r = calibrateEventTilt({ kind: "insider-buy", priorPct: 4, medianExcess90dPct: 100, n: 1000 })!;
    expect(r.tiltPct).toBe(5.96);
    expect(r.tiltPct).toBeLessThanOrEqual(4 * EVENT_TILT_EMPIRICAL_CAP_MULT);
  });

  test("the sell side clamps to −6: prior −4, emp −100, n=1000 → −5.96", () => {
    const r = calibrateEventTilt({ kind: "insider-sell", priorPct: -4, medianExcess90dPct: -100, n: 1000 })!;
    expect(r.tiltPct).toBe(-5.96);
  });

  test("the order coefficient's clamp is ±0.75 (1.5× the 0.5 prior)", () => {
    const r = calibrateEventTilt({ kind: "order-win", priorPct: 0.5, medianExcess90dPct: 50, n: 200 })!;
    expect(r.tiltPct).toBeLessThanOrEqual(0.75);
  });
});

describe("calibrateEventTilt — the sign-flip gate (small samples NEVER rewrite the rule)", () => {
  test("below 40 events a crossed tilt is clamped to ZERO, never the other side: prior +4, emp −6, n=30 → 0", () => {
    const r = calibrateEventTilt({ kind: "insider-buy", priorPct: 4, medianExcess90dPct: -6, n: 30 })!;
    expect(r.tiltPct).toBe(0);
  });

  test("the sell side mirrors the gate: prior −4, emp +6, n=39 → 0 (not +2)", () => {
    const r = calibrateEventTilt({ kind: "insider-sell", priorPct: -4, medianExcess90dPct: 6, n: 39 })!;
    expect(r.tiltPct).toBe(0);
  });

  test("at exactly n=40 the flip is ALLOWED: prior +4, emp −6 → w = 2/3, tilt = 1.333 − 4 = −2.67", () => {
    const r = calibrateEventTilt({ kind: "insider-buy", priorPct: 4, medianExcess90dPct: -6, n: 40 })!;
    expect(r.tiltPct).toBe(-2.67);
  });

  test("a mild opposite empirical that does not cross the tilt keeps its value: prior +4, emp −1, n=30 → +1.0", () => {
    const r = calibrateEventTilt({ kind: "insider-buy", priorPct: 4, medianExcess90dPct: -1, n: 30 })!;
    expect(r.tiltPct).toBe(1);
  });

  test("the sell side keeps its sign when the empirical agrees: prior −4, emp −0.5, n=18 → −2.34", () => {
    const r = calibrateEventTilt({ kind: "insider-sell", priorPct: -4, medianExcess90dPct: -0.5, n: 18 })!;
    expect(r.tiltPct).toBe(-2.34);
  });
});

describe("calibrateEventTilt — null-honesty (absent = no opinion)", () => {
  test("no median, no n, n = 0, negative n, NaN median — all null", () => {
    expect(calibrateEventTilt({ kind: "insider-buy", priorPct: 4, medianExcess90dPct: null, n: 18 })).toBeNull();
    expect(calibrateEventTilt({ kind: "insider-buy", priorPct: 4, medianExcess90dPct: 1.2, n: null })).toBeNull();
    expect(calibrateEventTilt({ kind: "insider-buy", priorPct: 4, medianExcess90dPct: 1.2, n: 0 })).toBeNull();
    expect(calibrateEventTilt({ kind: "insider-buy", priorPct: 4, medianExcess90dPct: 1.2, n: -5 })).toBeNull();
    expect(calibrateEventTilt({ kind: "insider-buy", priorPct: 4, medianExcess90dPct: Number.NaN, n: 18 })).toBeNull();
  });

  test("a non-finite prior is null too (defensive — the engine always passes a constant)", () => {
    expect(calibrateEventTilt({ kind: "insider-buy", priorPct: Number.NaN, medianExcess90dPct: 1.2, n: 18 })).toBeNull();
    expect(calibrateEventTilt({ kind: "insider-buy", priorPct: null as unknown as number, medianExcess90dPct: 1.2, n: 18 })).toBeNull();
  });
});

describe("calibrateEventTilt — the note (never silent)", () => {
  test("the note names the kind, the move and the evidence: 'insider-buy tilt +4.0 → +2.7 (18 events, weight 0.47)'", () => {
    const r = calibrateEventTilt({ kind: "insider-buy", priorPct: 4, medianExcess90dPct: 1.2, n: 18 })!;
    expect(r.note).toBe("insider-buy tilt +4.0 → +2.7 (18 events, weight 0.47)");
  });

  test("the sell-side note carries the negative signs: 'insider-sell tilt −4.0 → −2.3 (18 events, weight 0.47)'", () => {
    const r = calibrateEventTilt({ kind: "insider-sell", priorPct: -4, medianExcess90dPct: -0.5, n: 18 })!;
    expect(r.note).toBe("insider-sell tilt −4.0 → −2.3 (18 events, weight 0.47)");
  });

  test("an absent kind degrades to the generic 'event' label, never a crash", () => {
    const r = calibrateEventTilt({ priorPct: 2, medianExcess90dPct: 1, n: 20 })!;
    expect(r.note).toBe("event tilt +2.0 → +1.5 (20 events, weight 0.50)");
  });
});
