import { describe, expect, test } from "bun:test";
import {
  effectiveNFromHhi,
  hhiFromShares,
  industryHhiTrend,
} from "../../src/lib/engine/industry-hhi";

describe("hhiFromShares / effectiveNFromHhi — the 0..10000 point scale (hand-computed)", () => {
  test("[0.5, 0.3, 0.2] → 50² + 30² + 20² = 3800 exactly; effective N = 10000/3800 ≈ 2.632", () => {

    expect(hhiFromShares([0.5, 0.3, 0.2])).toBe(3800);

    expect(effectiveNFromHhi(3800)).toBeCloseTo(2.632, 2);
  });

  test("four equal quarters → 2500; effective N = 4 (the equal-sized-player baseline)", () => {

    expect(hhiFromShares([0.25, 0.25, 0.25, 0.25])).toBe(2500);
    expect(effectiveNFromHhi(2500)).toBe(4);
  });

  test("monopoly [1, 0] → 10000; effective N = 1 (the zero-share player keeps the vector honest)", () => {

    expect(hhiFromShares([1, 0])).toBe(10000);
    expect(effectiveNFromHhi(10000)).toBe(1);
  });

  test("honest refusals — the band is checked, never repaired", () => {
    expect(hhiFromShares([0.5, 0.4])).toBeNull();
    expect(hhiFromShares([0.9, 0.2])).toBeNull();
    expect(hhiFromShares([])).toBeNull();
    expect(hhiFromShares([1])).toBeNull();
    expect(hhiFromShares([0.5, 0.3, Number.NaN])).toBeNull();
    expect(hhiFromShares([0.5, 0.3, Number.POSITIVE_INFINITY])).toBeNull();
    expect(hhiFromShares([1.2, -0.2])).toBeNull();
    expect(effectiveNFromHhi(null)).toBeNull();
    expect(effectiveNFromHhi(0)).toBeNull();
  });
});

describe("industryHhiTrend — CONSOLIDATING (the pinned three-year vector)", () => {

  const result = industryHhiTrend([
    { year: 2024, shares: [0.40, 0.35, 0.25] },
    { year: 2025, shares: [0.45, 0.33, 0.22] },
    { year: 2026, shares: [0.50, 0.30, 0.20] },
  ]);

  test("the three per-year HHIs, hand-computed", () => {
    expect(result.perYear.map((y) => y.hhi)).toEqual([3450, 3598, 3800]);
    expect(result.perYear.map((y) => y.year)).toEqual([2024, 2025, 2026]);
  });

  test("verdict consolidating; delta +350; first 3450 / last 3800; 3 used, 0 skipped", () => {
    expect(result.verdict).toBe("consolidating");
    expect(result.nYearsUsed).toBe(3);
    expect(result.nYearsSkipped).toBe(0);
    expect(result.hhiFirst).toBe(3450);
    expect(result.hhiLast).toBe(3800);
    expect(result.deltaPoints).toBe(350);
  });

  test("OLS slope of HHI on year = 350/2 = 175 pts/yr", () => {

    expect(result.slopePerYear).toBe(175);
  });

  test("effective N falls as concentration rises (3450 → 3800 points)", () => {
    expect(result.perYear[0]!.effectiveN).toBeCloseTo(10000 / 3450, 2);
    expect(result.perYear[2]!.effectiveN).toBeCloseTo(10000 / 3800, 2);
  });

  test("the note reads as consolidation, deterministically", () => {
    expect(result.note).toContain("CONSOLIDATING");
    expect(result.note).toContain("3800");
  });
});

describe("industryHhiTrend — FRAGMENTING (the time-reversal, handed over NEWEST-FIRST)", () => {

  const result = industryHhiTrend([
    { year: 2026, shares: [0.40, 0.35, 0.25] },
    { year: 2025, shares: [0.45, 0.33, 0.22] },
    { year: 2024, shares: [0.50, 0.30, 0.20] },
  ]);

  test("perYear sorted ASC even though the input was newest-first", () => {
    expect(result.perYear.map((y) => y.year)).toEqual([2024, 2025, 2026]);
    expect(result.perYear.map((y) => y.hhi)).toEqual([3800, 3598, 3450]);
  });

  test("verdict fragmenting; delta −350; slope −175", () => {
    expect(result.verdict).toBe("fragmenting");
    expect(result.hhiFirst).toBe(3800);
    expect(result.hhiLast).toBe(3450);
    expect(result.deltaPoints).toBe(-350);
    expect(result.slopePerYear).toBe(-175);
    expect(result.nYearsUsed).toBe(3);
    expect(result.nYearsSkipped).toBe(0);
  });

  test("the note reads as fragmentation", () => {
    expect(result.note).toContain("FRAGMENTING");
  });
});

describe("industryHhiTrend — STABLE (inside the dead-band)", () => {
  const result = industryHhiTrend([
    { year: 2024, shares: [0.4, 0.35, 0.25] },
    { year: 2025, shares: [0.4, 0.35, 0.25] },
    { year: 2026, shares: [0.4, 0.35, 0.25] },
  ]);

  test("identical shares all three years → flat 3450, delta 0, slope 0, STABLE", () => {
    expect(result.verdict).toBe("stable");
    expect(result.deltaPoints).toBe(0);
    expect(result.slopePerYear).toBe(0);
    expect(result.hhiFirst).toBe(3450);
    expect(result.hhiLast).toBe(3450);
    expect(result.nYearsUsed).toBe(3);
    expect(result.nYearsSkipped).toBe(0);
    expect(result.note).toContain("STABLE");
  });
});

describe("industryHhiTrend — revenues → shares (the [400, 350, 250] year)", () => {
  test("revenues [400, 350, 250] → shares [0.40, 0.35, 0.25] → HHI 3450, the same as the direct-shares case", () => {
    const result = industryHhiTrend([{ year: 2024, revenues: [400, 350, 250] }]);
    expect(result.perYear).toHaveLength(1);
    expect(result.perYear[0]!.year).toBe(2024);
    expect(result.perYear[0]!.hhi).toBe(3450);
    expect(result.perYear[0]!.effectiveN).toBeCloseTo(10000 / 3450, 2);
    expect(result.hhiFirst).toBe(3450);
    expect(result.hhiLast).toBe(3450);

    expect(result.verdict).toBe("insufficient-data");
    expect(result.nYearsUsed).toBe(1);
    expect(result.nYearsSkipped).toBe(0);
  });

  test("shares take precedence when both are supplied (the revenue vector is not a fallback)", () => {

    const result = industryHhiTrend([{ year: 2024, revenues: [999, 999], shares: [0.5, 0.3, 0.2] }]);
    expect(result.perYear[0]!.hhi).toBe(3800);
  });

  test("revenue garbage is skipped and counted: a zero entry, a single player, non-finite", () => {
    const result = industryHhiTrend([
      { year: 2024, revenues: [400, 0, 250] },
      { year: 2025, revenues: [1000] },
      { year: 2026, revenues: [400, Number.NaN, 250] },
    ]);
    expect(result.nYearsUsed).toBe(0);
    expect(result.nYearsSkipped).toBe(3);
    expect(result.verdict).toBe("insufficient-data");
    expect(result.perYear.map((y) => y.hhi)).toEqual([null, null, null]);
  });
});

describe("industryHhiTrend — skips, abstentions, and the sort", () => {
  test("one garbage year (shares [0.9, 0.2] — Σ 1.1, outside the band) among two good years", () => {
    const result = industryHhiTrend([
      { year: 2024, shares: [0.40, 0.35, 0.25] },
      { year: 2025, shares: [0.9, 0.2] },
      { year: 2026, shares: [0.50, 0.30, 0.20] },
    ]);
    expect(result.nYearsUsed).toBe(2);
    expect(result.nYearsSkipped).toBe(1);
    expect(result.verdict).toBe("insufficient-data");

    expect(result.perYear).toHaveLength(3);
    expect(result.perYear[1]!.year).toBe(2025);
    expect(result.perYear[1]!.hhi).toBeNull();
    expect(result.perYear[1]!.effectiveN).toBeNull();

    expect(result.hhiFirst).toBe(3450);
    expect(result.hhiLast).toBe(3800);
    expect(result.deltaPoints).toBe(350);
    expect(result.slopePerYear).toBeNull();
  });

  test("empty input → abstain with nothing claimed", () => {
    const result = industryHhiTrend([]);
    expect(result.verdict).toBe("insufficient-data");
    expect(result.perYear).toEqual([]);
    expect(result.nYearsUsed).toBe(0);
    expect(result.nYearsSkipped).toBe(0);
    expect(result.hhiFirst).toBeNull();
    expect(result.hhiLast).toBeNull();
    expect(result.deltaPoints).toBeNull();
    expect(result.slopePerYear).toBeNull();
    expect(result.note).toContain("insufficient data");
  });

  test("years given unsorted → perYear comes back sorted ASC (same data as the consolidating case)", () => {
    const result = industryHhiTrend([
      { year: 2026, shares: [0.50, 0.30, 0.20] },
      { year: 2024, shares: [0.40, 0.35, 0.25] },
      { year: 2025, shares: [0.45, 0.33, 0.22] },
    ]);
    expect(result.perYear.map((y) => y.year)).toEqual([2024, 2025, 2026]);
    expect(result.perYear.map((y) => y.hhi)).toEqual([3450, 3598, 3800]);
    expect(result.verdict).toBe("consolidating");
    expect(result.deltaPoints).toBe(350);
    expect(result.slopePerYear).toBe(175);
  });
});
