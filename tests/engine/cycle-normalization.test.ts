import { describe, expect, test } from "bun:test";
import {
  computeCyclePosition,
  CYCLE_DEFAULT_THROUGH_CYCLE_GROWTH_PCT,
  CYCLE_MIN_MARGIN_YEARS,
  CYCLE_PEAK_PERCENTILE,
  CYCLE_PULL_WEIGHT,
} from "../../src/lib/engine/cycle-normalization";

describe("computeCyclePosition — null-honesty", () => {
  test("fewer than 4 margins → null (three years is not a cycle position)", () => {
    expect(computeCyclePosition({ marginHistoryPct: [8, 9, 10], growthBasePct: 20 })).toBeNull();
    expect(computeCyclePosition({ marginHistoryPct: [], growthBasePct: 20 })).toBeNull();
  });

  test("no growth base → null (no growth view, no cycle comparison)", () => {
    expect(computeCyclePosition({ marginHistoryPct: [8, 9, 10, 14], growthBasePct: null })).toBeNull();
    expect(computeCyclePosition({ marginHistoryPct: [8, 9, 10, 14], growthBasePct: Number.NaN })).toBeNull();
  });

  test("non-finite margins are DROPPED, never guessed: [8, 9, 10, NaN, 14] behaves as 4 clean margins", () => {
    const r = computeCyclePosition({ marginHistoryPct: [8, 9, 10, Number.NaN, 14], growthBasePct: 20 });
    expect(r).not.toBeNull();
    expect(r!.marginPercentile).toBeCloseTo(87.5, 9);
  });

  test("the published constants are the documented ones", () => {
    expect(CYCLE_MIN_MARGIN_YEARS).toBe(4);
    expect(CYCLE_PEAK_PERCENTILE).toBe(75);
    expect(CYCLE_PULL_WEIGHT).toBe(0.5);
    expect(CYCLE_DEFAULT_THROUGH_CYCLE_GROWTH_PCT).toBe(12);
  });
});

describe("computeCyclePosition — the margin percentile (midrank)", () => {
  test("a strictly-rising 4-year series: latest at the top → (3 + 0.5)/4 = 87.5", () => {
    const r = computeCyclePosition({ marginHistoryPct: [8, 9, 10, 14], growthBasePct: 20 })!;
    expect(r.marginPercentile).toBeCloseTo(87.5, 9);
  });

  test("a FLAT series reads the 50th percentile — never a fake peak (ties count half)", () => {
    const r = computeCyclePosition({ marginHistoryPct: [12, 12, 12, 12], growthBasePct: 20 })!;
    expect(r.marginPercentile).toBeCloseTo(50, 9);
    expect(r.peakAssumption).toBe(false);
    expect(r.warning).toBeNull();
  });

  test("the latest NOT the max: [8, 14, 9, 10] → below 2, tie 1 → (2 + 0.5)/4 = 62.5", () => {
    const r = computeCyclePosition({ marginHistoryPct: [8, 14, 9, 10], growthBasePct: 20 })!;
    expect(r.marginPercentile).toBeCloseTo(62.5, 9);
    expect(r.peakAssumption).toBe(false);
  });

  test("ties count half: [10, 12, 14, 12] → below 1, ties 2 → (1 + 1)/4 = 50", () => {
    const r = computeCyclePosition({ marginHistoryPct: [10, 12, 14, 12], growthBasePct: 20 })!;
    expect(r.marginPercentile).toBeCloseTo(50, 9);
  });

  test("the midrank boundary lands exactly ON the peak line: [8, 9, 12, 12] → 75.0 ≥ 75", () => {
    const r = computeCyclePosition({ marginHistoryPct: [8, 9, 12, 12], growthBasePct: 13 })!;
    expect(r.marginPercentile).toBeCloseTo(75, 9);
    expect(r.peakAssumption).toBe(true);
  });
});

describe("computeCyclePosition — peak detection + the 50/50 pull", () => {
  test("peak: margins at 87.5th + growth 20 > 12 → adjusted 16.0, warning with the 87.5th ordinal", () => {
    const r = computeCyclePosition({ marginHistoryPct: [8, 9, 10, 14], growthBasePct: 20 })!;
    expect(r.peakAssumption).toBe(true);
    expect(r.adjustedGrowthBasePct).toBeCloseTo(16, 9);
    expect(r.warning).not.toBeNull();
    expect(r.warning).toContain("Peak-margins assumption detected");
    expect(r.warning).toContain("87.5th percentile of their own history");
    expect(r.warning).toContain("growth base pulled 50% toward the through-cycle rate");
  });

  test("the default through-cycle line is NAMED in the warning (never passed off as measured)", () => {
    const r = computeCyclePosition({ marginHistoryPct: [8, 9, 10, 14], growthBasePct: 20 })!;
    expect(r.warning).toContain("(12%/yr default line — no through-cycle series stored)");
  });

  test("a PROVIDED through-cycle rate is used for BOTH the comparison and the pull: 20 vs 9 → 14.5, no default note", () => {
    const r = computeCyclePosition({
      marginHistoryPct: [8, 9, 10, 14],
      growthBasePct: 20,
      throughCycleGrowthPct: 9,
    })!;
    expect(r.peakAssumption).toBe(true);
    expect(r.adjustedGrowthBasePct).toBeCloseTo(14.5, 9);
    expect(r.warning).not.toContain("default line");
  });

  test("high percentile but growth ≤ through-cycle → NOT a peak assumption (margins high, base already sober)", () => {
    const r = computeCyclePosition({ marginHistoryPct: [8, 9, 10, 14], growthBasePct: 10 })!;
    expect(r.marginPercentile).toBeCloseTo(87.5, 9);
    expect(r.peakAssumption).toBe(false);
    expect(r.adjustedGrowthBasePct).toBe(10);
    expect(r.warning).toBeNull();
  });

  test("non-peak echoes the base unchanged (2dp); a 2dp pull rounds honestly", () => {
    const sober = computeCyclePosition({ marginHistoryPct: [8, 9, 10, 14], growthBasePct: 8.37 })!;
    expect(sober.adjustedGrowthBasePct).toBeCloseTo(8.37, 9);
    const pulled = computeCyclePosition({ marginHistoryPct: [8, 9, 10, 14], growthBasePct: 20.3 })!;
    expect(pulled.adjustedGrowthBasePct).toBeCloseTo(16.15, 9);
  });

  test("a NEGATIVE growth base above through-cycle is still pulled (a deeply negative base > 12 is rare but honest)", () => {

    const r = computeCyclePosition({ marginHistoryPct: [8, 9, 10, 14], growthBasePct: -20 })!;
    expect(r.peakAssumption).toBe(false);
    expect(r.adjustedGrowthBasePct).toBe(-20);
    expect(r.warning).toBeNull();
  });

  test("a provided through-cycle rate of 0/nonsense is treated as absent → the default line stands", () => {
    const r = computeCyclePosition({
      marginHistoryPct: [8, 9, 10, 14],
      growthBasePct: 20,
      throughCycleGrowthPct: Number.NaN,
    })!;
    expect(r.adjustedGrowthBasePct).toBeCloseTo(16, 9);
  });
});
