import { describe, expect, test } from "bun:test";
import {
  yearlyAnchorBands,
  YEARLY_ANCHOR_MIN_CROSS_SECTION,
  YEARLY_ANCHOR_LOWER_K_DEFAULT,
  YEARLY_ANCHOR_UPPER_K_DEFAULT,
} from "../../src/lib/engine/yearly-anchor";
import { median } from "../../src/lib/engine/math";
import { madScale } from "../../src/lib/engine/robust-statistics";

describe("yearly-anchor — yearlyAnchorBands (median ± K·MAD over the year's cross-section)", () => {

  const CROSS = [10, 12, 14, 16, 18, 20, 22, 24];

  test("the defaults are the documented ones (K 1.0 lower / 1.5 upper; crowd floor 8)", () => {
    expect(YEARLY_ANCHOR_LOWER_K_DEFAULT).toBe(1.0);
    expect(YEARLY_ANCHOR_UPPER_K_DEFAULT).toBe(1.5);
    expect(YEARLY_ANCHOR_MIN_CROSS_SECTION).toBe(8);
  });

  test("hand-derived band: median 17, MAD 4 → 11.07 → 25.9 (n=8), step by step", () => {

    expect(median(CROSS)).toBe(17);
    expect(madScale(CROSS)).toBeCloseTo(5.9304, 4);
    const bands = yearlyAnchorBands(CROSS);
    expect(bands).toEqual({ lower: 11.07, upper: 25.9, n: 8 });
  });

  test("a cross-section needs a crowd: 7 companies → null, exactly 8 → a band", () => {
    expect(yearlyAnchorBands([10, 12, 14, 16, 18, 20, 22])).toBeNull();
    expect(yearlyAnchorBands([])).toBeNull();
    expect(yearlyAnchorBands(CROSS.slice(0, 8))).not.toBeNull();
  });

  test("a point-mass cross-section (MAD = 0) has no honest spread → null (never a degenerate band)", () => {

    expect(yearlyAnchorBands([10, 10, 10, 10, 10, 10, 10, 10])).toBeNull();
  });

  test("custom K values ride the same MAD-scaled spread (0.5 / 2.0)", () => {

    const bands = yearlyAnchorBands(CROSS, { lowerK: 0.5, upperK: 2.0 });
    expect(bands).toEqual({ lower: 14.03, upper: 28.86, n: 8 });
  });

  test("broken K values (0, negative, NaN) degrade to the documented defaults, never to a NaN band", () => {
    const dflt = yearlyAnchorBands(CROSS);
    expect(yearlyAnchorBands(CROSS, { lowerK: 0 })).toEqual(dflt);
    expect(yearlyAnchorBands(CROSS, { lowerK: -1, upperK: Number.NaN })).toEqual(dflt);
  });

  test("absolute clamps: the foot never goes below the floor, the ceiling never above the cap", () => {

    expect(yearlyAnchorBands(CROSS, { clampMin: 15, clampMax: 20 })).toEqual({
      lower: 15,
      upper: 20,
      n: 8,
    });

    expect(yearlyAnchorBands(CROSS, { clampMax: 20 })).toEqual({ lower: 11.07, upper: 20, n: 8 });
  });

  test("clamps that collapse the band (upper ≤ lower) → null", () => {
    expect(yearlyAnchorBands(CROSS, { clampMin: 25, clampMax: 12 })).toBeNull();

    expect(yearlyAnchorBands(CROSS, { clampMin: 20, clampMax: 20 })).toBeNull();
  });

  test("non-finite entries are skipped, not counted (honest n)", () => {

    expect(yearlyAnchorBands([10, 12, 14, 16, 18, 20, 22, Number.NaN])).toBeNull();

    const bands = yearlyAnchorBands([10, 12, 14, 16, 18, 20, 22, 24, Number.NaN]);
    expect(bands).toEqual({ lower: 11.07, upper: 25.9, n: 8 });
  });

  test("outliers cannot drag the anchors (the 50% breakdown point, vs a mean ± stdev band)", () => {

    const contaminated = [-50, 10, 12, 14, 16, 18, 20, 22, 24, 400];
    expect(median(contaminated)).toBe(17);
    expect(madScale(contaminated)).toBeCloseTo(7.413, 3);
    expect(yearlyAnchorBands(contaminated)).toEqual({ lower: 9.59, upper: 28.12, n: 10 });
  });

  test("deterministic: same cross-section → the identical band object, twice", () => {
    expect(yearlyAnchorBands(CROSS)).toEqual(yearlyAnchorBands(CROSS));
  });
});
