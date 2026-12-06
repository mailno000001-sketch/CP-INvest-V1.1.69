import { describe, expect, test } from "bun:test";
import {
  computeDrawdownExpectation,
  DRAWDOWN_MIN_COHORT,
} from "../../src/lib/engine/drawdown-expectation";

describe("computeDrawdownExpectation — the honesty floors", () => {
  test("DRAWDOWN_MIN_COHORT is 3 (two drawdowns are anecdotes)", () => {
    expect(DRAWDOWN_MIN_COHORT).toBe(3);
  });

  test("fewer than 3 usable drawdowns → null", () => {
    expect(computeDrawdownExpectation({ cohortDrawdownsPct: [20, 30], currentPrice: 1000, bearBandPct: 35 })).toBeNull();
    expect(computeDrawdownExpectation({ cohortDrawdownsPct: [], currentPrice: 1000, bearBandPct: 35 })).toBeNull();
  });

  test("no price → null (a thesis-break price needs a price)", () => {
    expect(computeDrawdownExpectation({ cohortDrawdownsPct: [20, 30, 40], currentPrice: null, bearBandPct: 35 })).toBeNull();
  });
});

describe("computeDrawdownExpectation — the statistics (hand-computed)", () => {
  test("[20,30,40]: n 3 · median 30 · p90 38 (linear interpolation: rank 1.8 → 30 + 0.8×10)", () => {
    const r = computeDrawdownExpectation({ cohortDrawdownsPct: [20, 30, 40], currentPrice: 1000, bearBandPct: 35 });
    expect(r!.n).toBe(3);
    expect(r!.medianMaxDrawdownPct).toBe(30);
    expect(r!.p90MaxDrawdownPct).toBe(38);
  });

  test("thesis-break = 1000 × (1 − 35/100) = 650.00 (2dp), labelled a MODEL floor", () => {
    const r = computeDrawdownExpectation({ cohortDrawdownsPct: [20, 30, 40], currentPrice: 1000, bearBandPct: 35 });
    expect(r!.thesisBreakPrice).toBe(650);
    expect(r!.note).toContain("is a MODEL floor — where the engine's own bear case");
    expect(r!.note).toContain("not a promise of a bottom");
  });

  test("no bear band → null thesis-break price, the expectation itself stays", () => {
    const r = computeDrawdownExpectation({ cohortDrawdownsPct: [20, 30, 40], currentPrice: 1000, bearBandPct: null });
    expect(r).not.toBeNull();
    expect(r!.thesisBreakPrice).toBeNull();
    expect(r!.note).toContain("No stored bear band yet");
  });

  test("negative magnitudes are dropped as bad data: [−50,25,35,45] → [25,35,45], median 35", () => {
    const r = computeDrawdownExpectation({ cohortDrawdownsPct: [-50, 25, 35, 45], currentPrice: 500, bearBandPct: 20 });
    expect(r!.n).toBe(3);
    expect(r!.medianMaxDrawdownPct).toBe(35);
    expect(r!.thesisBreakPrice).toBe(400);
  });

  test("NaN drawdowns are dropped too — never a corrupted statistic", () => {
    const r = computeDrawdownExpectation({ cohortDrawdownsPct: [Number.NaN, 10, 20, 30], currentPrice: 1000, bearBandPct: null });
    expect(r!.n).toBe(3);
    expect(r!.medianMaxDrawdownPct).toBe(20);
  });
});

describe("computeDrawdownExpectation — the EVT/GPD p90 upgrade (math-plan item 23)", () => {

  function gpdCohort(): number[] {
    const dd: number[] = [];
    for (let i = 0; i < 60; i++) dd.push(10);
    for (let i = 0; i < 10; i++) dd.push(25);
    for (let i = 0; i < 10; i++) dd.push(35);
    return dd;
  }

  test("BYTE-COMPAT: small cohorts keep the empirical p90, p90Method 'empirical', and no GPD sentence in the note", () => {
    const r = computeDrawdownExpectation({ cohortDrawdownsPct: [20, 30, 40], currentPrice: 1000, bearBandPct: 35 });
    expect(r!.p90MaxDrawdownPct).toBe(38);
    expect(r!.p90Method).toBe("empirical");
    expect(r!.note).not.toContain("GPD");
  });

  test("BYTE-COMPAT: 39 drawdowns (< fitGpdTail's 40-total floor) stay empirical even with a rich tail", () => {
    const dd: number[] = [];
    for (let i = 0; i < 9; i++) dd.push(10);
    for (let i = 0; i < 30; i++) dd.push(30 + (i % 3));
    const r = computeDrawdownExpectation({ cohortDrawdownsPct: dd, currentPrice: 1000, bearBandPct: null });
    expect(r!.p90Method).toBe("empirical");
  });

  test("the GPD upgrade fires on the worked cohort: p90 30.1 (the fit, 20 exceedances above 13.75%), method 'gpd-tail', the note names the empirical too", () => {
    const r = computeDrawdownExpectation({ cohortDrawdownsPct: gpdCohort(), currentPrice: 1000, bearBandPct: 35 });
    expect(r!.n).toBe(80);
    expect(r!.p90Method).toBe("gpd-tail");
    expect(r!.p90MaxDrawdownPct).toBeCloseTo(30.1, 6);
    expect(r!.medianMaxDrawdownPct).toBe(10);
    expect(r!.note).toContain("GPD tail fit over the 20 drawdowns above the cohort's own 75th-percentile threshold (13.8%)");
    expect(r!.note).toContain("order statistic would read 35");

    expect(r!.p90MaxDrawdownPct).toBeGreaterThan(13.75);
  });

  test("the GPD p90 never dips below its own tail threshold (a broken fit is discarded, empirical stands)", () => {

    const dd: number[] = [];
    for (let i = 0; i < 60; i++) dd.push(5);
    for (let i = 0; i < 20; i++) dd.push(50);
    const r = computeDrawdownExpectation({ cohortDrawdownsPct: dd, currentPrice: 1000, bearBandPct: null });
    expect(r!.p90Method).toBe("empirical");
    expect(r!.p90MaxDrawdownPct).toBe(50);
  });

  test("a cohort whose 75th percentile exceeds the 50% threshold ceiling → fit refused (threshold bound), empirical stands", () => {

    const dd: number[] = [];
    for (let i = 0; i < 20; i++) dd.push(55);
    for (let i = 0; i < 20; i++) dd.push(90);
    const r = computeDrawdownExpectation({ cohortDrawdownsPct: dd, currentPrice: 1000, bearBandPct: null });
    expect(r!.p90Method).toBe("empirical");
    expect(r!.p90MaxDrawdownPct).toBe(90);
  });
});
