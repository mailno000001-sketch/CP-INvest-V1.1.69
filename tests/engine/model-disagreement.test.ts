import { describe, expect, test } from "bun:test";
import {
  DISAGREEMENT_MAX_WIDENING,
  DISAGREEMENT_MIN_METHODS,
  forecastDisagreement,
  type MethodForecast,
} from "../../src/lib/engine/model-disagreement";

describe("MODEL DISAGREEMENT — constants (pinned)", () => {
  test("the crowd floor and the widening cap", () => {
    expect(DISAGREEMENT_MIN_METHODS).toBe(3);
    expect(DISAGREEMENT_MAX_WIDENING).toBe(0.5);
    expect(1 + DISAGREEMENT_MAX_WIDENING).toBe(1.5);
  });
});

describe("MODEL DISAGREEMENT — hand-derived full math", () => {
  test("unanimity: {10,10,10}, σ {2,2,2} → spread 0, D 0, multiplier 1.0", () => {

    const r = forecastDisagreement([
      { method: "A", point: 10, historicalSigma: 2 },
      { method: "B", point: 10, historicalSigma: 2 },
      { method: "C", point: 10, historicalSigma: 2 },
    ])!;
    expect(r).not.toBeNull();
    expect(r.methodCount).toBe(3);
    expect(r.spread).toBe(0);
    expect(r.crossSigma).toBe(0);
    expect(r.meanPoint).toBe(10);
    expect(r.disagreementIndex).toBe(0);
    expect(r.uncertaintyMultiplier).toBe(1);
  });

  test("the calibration vector: {10,12,14}, σ {4,4,4} → crossSigma 2, D 0.5, multiplier 1.25", () => {

    const r = forecastDisagreement([
      { method: "A", point: 10, historicalSigma: 4 },
      { method: "B", point: 12, historicalSigma: 4 },
      { method: "C", point: 14, historicalSigma: 4 },
    ])!;
    expect(r.spread).toBe(4);
    expect(r.meanPoint).toBe(12);
    expect(r.crossSigma).toBeCloseTo(2, 12);
    expect(r.disagreementIndex).toBeCloseTo(0.5, 12);
    expect(r.uncertaintyMultiplier).toBeCloseTo(1.25, 12);
    expect(r.methodCount).toBe(3);

    expect(r.note).toContain("3 methods");
    expect(r.note).toContain("spread 4.0000");
    expect(r.note).toContain("cross-σ 2.0000");
    expect(r.note).toContain("D = cross-σ 2.0000 ÷ mean historical σ 4.0000 = 0.5000");
    expect(r.note).toContain("multiplier 1.2500");
    expect(r.note).toContain("3 of 3 methods");
  });

  test("a pathological brawl: {10,10,10,20}, σ {1,1,1,1} → D 5 raw, multiplier CAPPED at 1.5", () => {

    const r = forecastDisagreement([
      { method: "A", point: 10, historicalSigma: 1 },
      { method: "B", point: 10, historicalSigma: 1 },
      { method: "C", point: 10, historicalSigma: 1 },
      { method: "D", point: 20, historicalSigma: 1 },
    ])!;
    expect(r.meanPoint).toBe(12.5);
    expect(r.crossSigma).toBeCloseTo(5, 12);
    expect(r.disagreementIndex).toBeCloseTo(5, 12);
    expect(r.uncertaintyMultiplier).toBeCloseTo(1.5, 12);
    expect(r.note).toContain("CAPPED at 1.50");
    expect(r.spread).toBe(10);
  });

  test("the D = 1 calibration point exactly: cross-σ equal to the σ scale → ×1.5", () => {

    const r = forecastDisagreement([
      { method: "A", point: 8, historicalSigma: 2 },
      { method: "B", point: 10, historicalSigma: 2 },
      { method: "C", point: 12, historicalSigma: 2 },
    ])!;
    expect(r.disagreementIndex).toBeCloseTo(1, 12);
    expect(r.uncertaintyMultiplier).toBeCloseTo(1.5, 12);
    expect(r.note).not.toContain("CAPPED");
  });

  test("the multiplier is linear in D below the cap: {10,11,12} σ {2,2,2} → D 0.5, ×1.25", () => {

    const r = forecastDisagreement([
      { method: "A", point: 10, historicalSigma: 2 },
      { method: "B", point: 11, historicalSigma: 2 },
      { method: "C", point: 12, historicalSigma: 2 },
    ])!;
    expect(r.spread).toBe(2);
    expect(r.crossSigma).toBeCloseTo(1, 12);
    expect(r.disagreementIndex).toBeCloseTo(0.5, 12);
    expect(r.uncertaintyMultiplier).toBeCloseTo(1.25, 12);
  });
});

describe("MODEL DISAGREEMENT — the σ supply (the honest scale)", () => {
  test("no sigmas at all: the geometry stands, D and the multiplier go null", () => {

    const r = forecastDisagreement([
      { method: "A", point: 10 },
      { method: "B", point: 12 },
      { method: "C", point: 14 },
    ])!;
    expect(r.spread).toBe(4);
    expect(r.crossSigma).toBeCloseTo(2, 12);
    expect(r.meanPoint).toBe(12);
    expect(r.disagreementIndex).toBeNull();
    expect(r.uncertaintyMultiplier).toBeNull();
    expect(r.note).toContain("no method supplied a usable historical σ");
    expect(r.note).toContain("no multiplier computed");
  });

  test("explicit null/undefined sigmas are 'not tracked' — the same null D", () => {
    const r = forecastDisagreement([
      { method: "A", point: 10, historicalSigma: null },
      { method: "B", point: 12, historicalSigma: undefined },
      { method: "C", point: 14 },
    ])!;
    expect(r.disagreementIndex).toBeNull();
    expect(r.uncertaintyMultiplier).toBeNull();
  });

  test("PARTIAL σ supply: D uses the mean of the provided ones and the note discloses k of m", () => {

    const r = forecastDisagreement([
      { method: "A", point: 10, historicalSigma: 4 },
      { method: "B", point: 12, historicalSigma: 4 },
      { method: "C", point: 14 },
    ])!;
    expect(r.disagreementIndex).toBeCloseTo(0.5, 12);
    expect(r.uncertaintyMultiplier).toBeCloseTo(1.25, 12);
    expect(r.note).toContain("2 of 3 methods");
  });

  test("uneven sigmas: {10,12,14} with σ {1,1,7} → mean σ 3 → D = 2/3", () => {

    const r = forecastDisagreement([
      { method: "A", point: 10, historicalSigma: 1 },
      { method: "B", point: 12, historicalSigma: 1 },
      { method: "C", point: 14, historicalSigma: 7 },
    ])!;
    expect(r.disagreementIndex).toBeCloseTo(2 / 3, 12);
    expect(r.uncertaintyMultiplier).toBeCloseTo(1 + (2 / 3) * 0.5, 12);
    expect(r.note).toContain("mean historical σ 3.0000");
  });

  test("provided-but-junk σ (non-finite or ≤ 0) fails the WHOLE call — never silently repaired", () => {
    for (const bad of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, 0, -2]) {
      expect(
        forecastDisagreement([
          { method: "A", point: 10, historicalSigma: 4 },
          { method: "B", point: 12, historicalSigma: bad },
          { method: "C", point: 14, historicalSigma: 4 },
        ]),
      ).toBeNull();
    }
  });
});

describe("MODEL DISAGREEMENT — floors and null-honesty", () => {
  test("fewer than 3 finite points → null (two opinions are one contrast)", () => {
    expect(forecastDisagreement([])).toBeNull();
    expect(
      forecastDisagreement([{ method: "A", point: 10, historicalSigma: 2 }]),
    ).toBeNull();
    expect(
      forecastDisagreement([
        { method: "A", point: 10, historicalSigma: 2 },
        { method: "B", point: 12, historicalSigma: 2 },
      ]),
    ).toBeNull();
  });

  test("non-finite points are not opinions: dropped, and methodCount reports who stayed", () => {

    const r = forecastDisagreement([
      { method: "A", point: 10, historicalSigma: 4 },
      { method: "B", point: 12, historicalSigma: 4 },
      { method: "C", point: 14, historicalSigma: 4 },
      { method: "D", point: Number.NaN },
    ])!;
    expect(r.methodCount).toBe(3);
    expect(r.crossSigma).toBeCloseTo(2, 12);
    expect(r.disagreementIndex).toBeCloseTo(0.5, 12);
    expect(r.note).toContain("3 methods");
  });

  test("dropping the non-finite points can breach the floor → null", () => {
    expect(
      forecastDisagreement([
        { method: "A", point: 10 },
        { method: "B", point: Number.NaN },
        { method: "C", point: 14 },
      ]),
    ).toBeNull();
  });

  test("structurally unusable input → null", () => {
    expect(forecastDisagreement(null as unknown as MethodForecast[])).toBeNull();
    expect(forecastDisagreement(undefined as unknown as MethodForecast[])).toBeNull();
    expect(forecastDisagreement("no" as unknown as MethodForecast[])).toBeNull();
  });
});

describe("MODEL DISAGREEMENT — determinism", () => {
  test("same inputs → identical outputs (deep, JSON round-trip)", () => {
    const input: MethodForecast[] = [
      { method: "A", point: 9.5, historicalSigma: 2.2 },
      { method: "B", point: 11.25, historicalSigma: 1.8 },
      { method: "C", point: 12.75 },
      { method: "D", point: 10.1, historicalSigma: 2.9 },
    ];
    const a = forecastDisagreement(input)!;
    const b = forecastDisagreement(input)!;
    expect(a).not.toBeNull();
    expect(a).toEqual(b);
    expect(a).toEqual(JSON.parse(JSON.stringify(b)));
  });
});
