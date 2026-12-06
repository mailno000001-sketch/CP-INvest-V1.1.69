import { describe, expect, test } from "bun:test";
import {
  kalmanFilter1D,
  smoothConsensusTrajectory,
  CONSENSUS_MIN_SNAPSHOTS,
  KALMAN_FALLBACK_OBS_VARIANCE,
  KALMAN_PROCESS_VAR_RATIO,
} from "../../src/lib/engine/kalman-consensus";

describe("kalman-consensus — the documented constants", () => {
  test("Q = R/4 (revisions carry signal but scatter more), R fallback 1, trajectory floor 3 snapshots", () => {

    expect(KALMAN_PROCESS_VAR_RATIO).toBe(0.25);
    expect(KALMAN_FALLBACK_OBS_VARIANCE).toBe(1);
    expect(CONSENSUS_MIN_SNAPSHOTS).toBe(3);
  });
});

describe("kalmanFilter1D — the 4-observation worked example, derived BY HAND", () => {

  const kf = kalmanFilter1D([10, 12, 11, 13])!;

  test("the filtered x̂ series: [10, 100/9, 6471/585, 83/7]", () => {
    expect(kf.filtered).toHaveLength(4);
    expect(kf.filtered[0]).toBe(10);
    expect(kf.filtered[1]).toBeCloseTo(100 / 9, 10);
    expect(kf.filtered[2]).toBeCloseTo(6471 / 585, 10);
    expect(kf.filtered[3]).toBeCloseTo(83 / 7, 10);
  });

  test("the gain series (aligned 1:1, gains[0] = 1 by the documented init convention): [1, 5/9, 29/65, 181/441]", () => {
    expect(kf.gains).toHaveLength(4);
    expect(kf.gains[0]).toBe(1);
    expect(kf.gains[1]).toBeCloseTo(5 / 9, 12);
    expect(kf.gains[2]).toBeCloseTo(29 / 65, 12);
    expect(kf.gains[3]).toBeCloseTo(181 / 441, 12);

    for (let i = 2; i < kf.gains.length; i++) {
      expect(kf.gains[i]).toBeLessThan(kf.gains[i - 1]);
    }
  });

  test("forecast = 83/7 and forecastStdev = finalStdev = √(11765/17199) ≈ 0.827074 (the contract's two names, one number)", () => {
    expect(kf.forecast).toBeCloseTo(83 / 7, 10);
    expect(kf.forecastStdev).toBeCloseTo(Math.sqrt(11765 / 17199), 12);
    expect(kf.finalStdev).toBe(kf.forecastStdev);
  });
});

describe("kalmanFilter1D — explicit variances, steady state, guards", () => {
  test("the 2-observation hand example with explicit R = 1, Q = 0.25: [10, 12] → x̂ = 100/9, K = 5/9, P = 5/9", () => {

    const kf = kalmanFilter1D([10, 12], { obsVariance: 1, processVariance: 0.25 })!;
    expect(kf.filtered).toEqual([10, 100 / 9]);
    expect(kf.gains[1]).toBeCloseTo(5 / 9, 12);
    expect(kf.forecast).toBeCloseTo(100 / 9, 12);
    expect(kf.forecastStdev).toBeCloseTo(Math.sqrt(5 / 9), 12);
  });

  test("the steady-state gain: 60 observations at R = 5/3, Q = 5/12 → the last gain ≈ (√17 − 1)/8 ≈ 0.3903882", () => {

    const obs = Array.from({ length: 60 }, (_, i) => i);
    const kf = kalmanFilter1D(obs, { obsVariance: 5 / 3, processVariance: 5 / 12 })!;
    expect(kf.gains[59]).toBeCloseTo((Math.sqrt(17) - 1) / 8, 10);
    expect(kf.gains[59]).toBeCloseTo(0.3903882032, 10);
  });

  test("scale-invariance: identical snapshots (R fallback 1) produce the SAME gain sequence as dispersed snapshots (both Q/R = 1/4)", () => {

    const kf = kalmanFilter1D([7, 7, 7, 7])!;
    const ref = kalmanFilter1D([10, 12, 11, 13])!;
    expect(kf.gains).toEqual(ref.gains);
    expect(kf.filtered).toEqual([7, 7, 7, 7]);
    expect(kf.forecast).toBe(7);
  });

  test("an invalid variance override falls back to the default (never poisons the recursion)", () => {

    const ref = kalmanFilter1D([10, 12, 11, 13])!;
    for (const bad of [0, -1, Number.NaN, null]) {
      const kf = kalmanFilter1D([10, 12, 11, 13], { obsVariance: bad })!;
      expect(kf).toEqual(ref);
    }
    const kfQ = kalmanFilter1D([10, 12, 11, 13], { processVariance: Number.NaN })!;
    expect(kfQ).toEqual(ref);
  });

  test("null-honesty: < 2 finite observations → null; junk observations dropped", () => {
    expect(kalmanFilter1D([])).toBeNull();
    expect(kalmanFilter1D([10])).toBeNull();
    expect(kalmanFilter1D([null, Number.NaN, undefined])).toBeNull();

    expect(kalmanFilter1D([10, null])).toBeNull();

    const kf = kalmanFilter1D([10, null, Number.NaN, 12])!;
    expect(kf.filtered).toEqual([10, 100 / 9]);
    expect(kf.gains[1]).toBeCloseTo(5 / 9, 12);
  });
});

describe("smoothConsensusTrajectory — the production wrapper (hand-computed)", () => {
  test("the pinned example: values 10,12,11,13 (any dates) → smoothed 83/7, trend 0.552186, forecast 12.409328, σ 0.827074, n 4", () => {

    const sct = smoothConsensusTrajectory([
      { dateMs: 1000, value: 10 },
      { dateMs: 2000, value: 12 },
      { dateMs: 3000, value: 11 },
      { dateMs: 4000, value: 13 },
    ])!;
    expect(sct.smoothedLatest).toBeCloseTo(83 / 7, 10);
    expect(sct.trendPerPeriod).toBeCloseTo(0.5521855922, 9);
    expect(sct.forecastNext).toBeCloseTo(12.40932844932845, 9);
    expect(sct.uncertaintyStdev).toBeCloseTo(Math.sqrt(11765 / 17199), 12);
    expect(sct.n).toBe(4);
  });

  test("unsorted input is sorted ascending by dateMs before filtering (newest-first payloads just work)", () => {
    const asc = smoothConsensusTrajectory([
      { dateMs: 1000, value: 10 },
      { dateMs: 2000, value: 12 },
      { dateMs: 3000, value: 11 },
      { dateMs: 4000, value: 13 },
    ])!;
    const desc = smoothConsensusTrajectory([
      { dateMs: 4000, value: 13 },
      { dateMs: 3000, value: 11 },
      { dateMs: 2000, value: 12 },
      { dateMs: 1000, value: 10 },
    ])!;
    expect(desc).toEqual(asc);
  });

  test("junk snapshots (non-finite dateMs or value) are dropped, never abort the trajectory", () => {

    const withJunk = smoothConsensusTrajectory([
      { dateMs: 1000, value: 10 },
      { dateMs: null, value: 99 },
      { dateMs: 2000, value: 12 },
      { dateMs: 3000, value: Number.NaN },
      { dateMs: Number.POSITIVE_INFINITY, value: 999 },
      { dateMs: 3500, value: 11 },
      { dateMs: 4000, value: 13 },
      { dateMs: 5000, value: null },
    ])!;
    expect(withJunk.n).toBe(4);
    expect(withJunk.smoothedLatest).toBeCloseTo(83 / 7, 10);
  });

  test("null-honesty: < 3 usable snapshots → null (two points are a line, not a trajectory)", () => {
    expect(smoothConsensusTrajectory([])).toBeNull();
    expect(smoothConsensusTrajectory([{ dateMs: 1, value: 1 }])).toBeNull();
    expect(
      smoothConsensusTrajectory([
        { dateMs: 1, value: 1 },
        { dateMs: 2, value: 2 },
      ])
    ).toBeNull();

    expect(
      smoothConsensusTrajectory([
        { dateMs: 1, value: 1 },
        { dateMs: 2, value: 2 },
        { dateMs: null, value: 3 },
        { dateMs: 4, value: Number.NaN },
      ])
    ).toBeNull();
  });
});
