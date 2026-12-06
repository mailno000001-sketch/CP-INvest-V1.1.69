import { describe, expect, test } from "bun:test";
import {
  estimateTwoStateTransition,
  expectedRegimeTilt,
  MARKOV_MIN_TRANSITIONS,
  MARKOV_SUFFICIENT_PER_STATE,
  regimeSeriesFromCloses,
} from "../../src/lib/engine/markov-regime";

const handSeries: Array<0 | 1> = [1, 1, 1, 0, 0, 1, 1, 1, 0, 0, 0, 1, 1, 0, 1, 1, 0, 0, 1, 1];

describe("estimateTwoStateTransition — the hand-counted table", () => {
  test("the pinned constants", () => {
    expect(MARKOV_MIN_TRANSITIONS).toBe(5);
    expect(MARKOV_SUFFICIENT_PER_STATE).toBe(10);
  });

  test("p00 = 4/8, p11 = 7/11, stationary0 = 8/19, thin data flagged", () => {
    const fit = estimateTwoStateTransition(handSeries)!;
    expect(fit).not.toBeNull();
    expect(fit.p00).toBe(0.5);
    expect(fit.p11).toBeCloseTo(7 / 11, 12);
    expect(fit.transitionsFrom0).toBe(8);
    expect(fit.transitionsFrom1).toBe(11);
    expect(fit.stationary0).toBeCloseTo(8 / 19, 10);

    expect(fit.expectedOccupancy0).toBeCloseTo(8 / 19, 10);

    expect(fit.sufficientData).toBe(false);
  });

  test("a symmetric history: p00 = p11 = 10/11 → stationary 0.5, sufficientData TRUE", () => {

    const sym: Array<0 | 1> = [];
    for (let i = 0; i < 11; i++) sym.push(1);
    for (let i = 0; i < 11; i++) sym.push(0);
    sym.push(1);
    const fit = estimateTwoStateTransition(sym)!;
    expect(fit.p00).toBeCloseTo(10 / 11, 12);
    expect(fit.p11).toBeCloseTo(10 / 11, 12);
    expect(fit.stationary0).toBeCloseTo(0.5, 10);
    expect(fit.expectedOccupancy0).toBeCloseTo(0.5, 10);
    expect(fit.transitionsFrom0).toBe(11);
    expect(fit.transitionsFrom1).toBe(11);
    expect(fit.sufficientData).toBe(true);
  });

  test("a null breaks the pairs around it — never bridged", () => {

    const broken: Array<0 | 1 | null> = [1, null, 1, 1, 0, 0, 1, 1, 1, 0, 0, 0, 1, 1, 0, 1, 1, 0, 0, 1, 1];
    const fit = estimateTwoStateTransition(broken)!;
    expect(fit.p00).toBe(0.5);
    expect(fit.p11).toBe(0.6);
    expect(fit.transitionsFrom0).toBe(8);
    expect(fit.transitionsFrom1).toBe(10);

    expect(fit.stationary0).toBeCloseTo(4 / 9, 10);
  });

  test("the degenerate absorbing chain: p00 = p11 = 1 → stationary0 = 0.5 (documented degenerate)", () => {

    const degenerate: Array<0 | 1 | null> = [1, 1, 1, 1, null, 0, 0, 0, 0];
    const fit = estimateTwoStateTransition(degenerate)!;
    expect(fit.p00).toBe(1);
    expect(fit.p11).toBe(1);
    expect(fit.stationary0).toBe(0.5);
    expect(fit.expectedOccupancy0).toBe(0.5);
    expect(fit.sufficientData).toBe(false);
  });
});

describe("estimateTwoStateTransition — the honest refusals", () => {
  test("fewer than MARKOV_MIN_TRANSITIONS total → null", () => {

    expect(estimateTwoStateTransition([1, 0, 1, 0, 1])).toBeNull();
    expect(estimateTwoStateTransition([1, 1, 1, 1])).toBeNull();
    expect(estimateTwoStateTransition([])).toBeNull();
  });

  test("a state with ZERO outgoing transitions → null (its p is undefined)", () => {

    expect(estimateTwoStateTransition([1, 1, 1, 1, 1, 1])).toBeNull();

    expect(estimateTwoStateTransition([0, 0, 0, 0, 0, 1])).toBeNull();
  });
});

describe("expectedRegimeTilt — the hand-iterated propagation", () => {
  test("state 1, p11 = 0.7, p00 = 0.6, H = 2 — the full matrix written out", () => {

    const r = expectedRegimeTilt({
      tiltCurrentPct: 10,
      currentState: 1,
      p00: 0.6,
      p11: 0.7,
      horizonPeriods: 2,
    })!;
    expect(r).not.toBeNull();
    expect(r.occupancyCurrent).toBeCloseTo(0.655, 12);
    expect(r.expectedTiltPct).toBeCloseTo(6.55, 10);
    expect(r.flipProbability).toBeCloseTo(0.39, 12);
  });

  test("state 0, H = 1: one step stays home with probability p00", () => {

    const r = expectedRegimeTilt({
      tiltCurrentPct: 5,
      currentState: 0,
      p00: 0.6,
      p11: 0.7,
      horizonPeriods: 1,
    })!;
    expect(r.occupancyCurrent).toBe(0.6);
    expect(r.expectedTiltPct).toBe(3);
    expect(r.flipProbability).toBe(0.4);
  });

  test("H = 12 against the closed form (eigen decomposition)", () => {

    const r = expectedRegimeTilt({
      tiltCurrentPct: 10,
      currentState: 1,
      p00: 0.6,
      p11: 0.7,
      horizonPeriods: 12,
    })!;
    expect(r.occupancyCurrent).toBeCloseTo(0.58673468574325, 10);
    expect(r.expectedTiltPct).toBeCloseTo(5.8673468574325, 9);
    expect(r.flipProbability).toBeCloseTo(0.428571200811, 9);
  });

  test("a flippy regime fades its tilt to the coin flip; an entrenched one keeps ~2/3 (the WHY of the engine)", () => {

    const flippy = expectedRegimeTilt({ tiltCurrentPct: 10, currentState: 1, p00: 0.55, p11: 0.55, horizonPeriods: 12 })!;
    const entrenched = expectedRegimeTilt({ tiltCurrentPct: 10, currentState: 1, p00: 0.9, p11: 0.9, horizonPeriods: 12 })!;
    const homeBody = expectedRegimeTilt({ tiltCurrentPct: 10, currentState: 1, p00: 0.6, p11: 0.9, horizonPeriods: 12 })!;
    expect(flippy.occupancyCurrent).toBeCloseTo(0.5046296, 6);
    expect(entrenched.occupancyCurrent).toBeCloseTo(0.6552134, 6);
    expect(homeBody.occupancyCurrent).toBeCloseTo(0.8166626, 6);
    expect(flippy.expectedTiltPct).toBeLessThan(entrenched.expectedTiltPct);
    expect(entrenched.expectedTiltPct).toBeLessThan(homeBody.expectedTiltPct);
  });

  test("a zero tilt prices as zero (an opinion of nothing, honestly)", () => {
    const r = expectedRegimeTilt({ tiltCurrentPct: 0, currentState: 1, p00: 0.6, p11: 0.7, horizonPeriods: 2 })!;
    expect(r.expectedTiltPct).toBe(0);
    expect(r.occupancyCurrent).toBeCloseTo(0.655, 12);
  });

  test("guards: non-probabilities, horizons outside [1,60], non-finite tilt, junk state — null", () => {
    expect(expectedRegimeTilt({ tiltCurrentPct: 5, currentState: 0, p00: 1.2, p11: 0.5, horizonPeriods: 5 })).toBeNull();
    expect(expectedRegimeTilt({ tiltCurrentPct: 5, currentState: 0, p00: 0.6, p11: -0.1, horizonPeriods: 5 })).toBeNull();
    expect(expectedRegimeTilt({ tiltCurrentPct: 5, currentState: 0, p00: Number.NaN, p11: 0.5, horizonPeriods: 5 })).toBeNull();
    expect(expectedRegimeTilt({ tiltCurrentPct: 5, currentState: 0, p00: 0.6, p11: Number.POSITIVE_INFINITY, horizonPeriods: 5 })).toBeNull();
    expect(expectedRegimeTilt({ tiltCurrentPct: 5, currentState: 0, p00: 0.6, p11: 0.7, horizonPeriods: 0 })).toBeNull();
    expect(expectedRegimeTilt({ tiltCurrentPct: 5, currentState: 0, p00: 0.6, p11: 0.7, horizonPeriods: -3 })).toBeNull();
    expect(expectedRegimeTilt({ tiltCurrentPct: 5, currentState: 0, p00: 0.6, p11: 0.7, horizonPeriods: 61 })).toBeNull();
    expect(expectedRegimeTilt({ tiltCurrentPct: Number.NaN, currentState: 0, p00: 0.6, p11: 0.7, horizonPeriods: 5 })).toBeNull();
    expect(
      expectedRegimeTilt({ tiltCurrentPct: 5, currentState: 2 as unknown as 0 | 1, p00: 0.6, p11: 0.7, horizonPeriods: 5 }),
    ).toBeNull();
  });

  test("a fractional horizon floors to whole steps (H = 2.5 behaves as H = 2)", () => {
    const frac = expectedRegimeTilt({ tiltCurrentPct: 10, currentState: 1, p00: 0.6, p11: 0.7, horizonPeriods: 2.5 })!;
    expect(frac.occupancyCurrent).toBeCloseTo(0.655, 12);
  });
});

describe("regimeSeriesFromCloses — the SMA rule (hand-checkable)", () => {

  const closes: Array<number | null> = [
    10, 11, 12, 13, 12, 11, 10, 9, 8, 7, 6, 5, 4, 3, 2, 1,
    2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21,
  ];

  test("strictly above the SMA = 1, at-or-below = 0 — the turn hand-checked", () => {

    const rs = regimeSeriesFromCloses(closes, 4)!;
    expect(rs).not.toBeNull();
    expect(rs.length).toBe(33);
    expect(rs[0]).toBe(1);
    expect(rs.slice(1, 14).every((v) => v === 0)).toBe(true);
    expect(rs.slice(14).every((v) => v === 1)).toBe(true);
  });

  test("the usable-length boundary: 33 closes → exactly 30 entries (OK); 31 closes → 28 (null)", () => {
    expect(regimeSeriesFromCloses(closes.slice(0, 33), 4)!.length).toBe(30);
    expect(regimeSeriesFromCloses(closes.slice(0, 31), 4)).toBeNull();
  });

  test("a null close drops its entry AND the SMA-contaminated next 3 — one hole costs 4", () => {

    const holed: Array<number | null> = [...closes];
    holed[20] = null;
    expect(regimeSeriesFromCloses(holed, 4)).toBeNull();
  });

  test("guards: default 200-window on a short series, junk windows → null", () => {
    expect(regimeSeriesFromCloses(closes, 200)).toBeNull();
    expect(regimeSeriesFromCloses(closes, 0)).toBeNull();
    expect(regimeSeriesFromCloses(closes, -4)).toBeNull();
    expect(regimeSeriesFromCloses(closes, Number.NaN)).toBeNull();
    expect(regimeSeriesFromCloses([], 4)).toBeNull();
  });
});
