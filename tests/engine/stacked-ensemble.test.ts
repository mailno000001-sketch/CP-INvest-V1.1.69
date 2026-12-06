import { describe, expect, test } from "bun:test";
import {
  nnls,
  NNLS_MAX_PASSES_PER_COLUMN,
  NNLS_PIVOT_FLOOR,
  stackMethodWeights,
  STACK_MIN_METHODS,
  STACK_MIN_OBS_PER_METHOD,
  type StackedMethodForecast,
} from "../../src/lib/engine/stacked-ensemble";

describe("STACKED ENSEMBLE — constants (pinned)", () => {
  test("the floors and the numerical guards", () => {
    expect(STACK_MIN_OBS_PER_METHOD).toBe(4);
    expect(STACK_MIN_METHODS).toBe(2);
    expect(NNLS_PIVOT_FLOOR).toBe(1e-12);
    expect(NNLS_MAX_PASSES_PER_COLUMN).toBe(100);
  });
});

describe("NNLS — hand-derived full traces (Lawson–Hanson)", () => {
  test("the symmetric pair: X₁=[1,2,3], X₂=[3,2,1], y=[2,2,2] → [0.5, 0.5] exact", () => {

    const w = nnls([[1, 3], [2, 2], [3, 1]], [2, 2, 2])!;
    expect(w).not.toBeNull();

    expect(w[0]).toBeCloseTo(0.5, 12);
    expect(w[1]).toBeCloseTo(0.5, 12);
    expect(Math.abs(w[0] - 0.5)).toBeLessThanOrEqual(Number.EPSILON);

    expect(0.5 * 1 + 0.5 * 3).toBe(2);
    expect(0.5 * 2 + 0.5 * 2).toBe(2);
    expect(0.5 * 3 + 0.5 * 1).toBe(2);
  });

  test("a perfect method plus a constant: y = X₁ → [1, 0] EXACT (the constant never enters)", () => {

    const y = [3, 1, 4, 1, 5, 9, 2, 6];
    const a = y.map((v, _i) => [v, 1]);
    const w = nnls(a, y)!;
    expect(w[0]).toBe(1);
    expect(w[1]).toBe(0);
  });

  test("a negative weight is CLIPPED, the survivor takes the projection: [11/17, 0]", () => {

    const a = [[1, 8], [2, 7], [3, 6], [4, 5], [5, 4], [6, 3], [7, 2], [8, 1]];
    const b = [-1, 0, 1, 2, 3, 4, 5, 6];
    const w = nnls(a, b)!;
    expect(w[0]).toBeCloseTo(11 / 17, 12);
    expect(w[1]).toBe(0);

    expect(-2 / 9).toBeLessThan(0);
  });

  test("three methods, exact positive fit (n = 12): y = X₁ + 0.25·X₂ + 0.125·X₃ → [1, 0.25, 0.125]", () => {

    const x1 = Array.from({ length: 12 }, (_, i) => i + 1);
    const x2 = Array.from({ length: 12 }, (_, i) => 12 - i);
    const x3 = Array.from({ length: 12 }, (_, i) => (i % 2 === 0 ? 1 : -1));
    const y = x1.map((v, i) => v + 0.25 * x2[i] + 0.125 * x3[i]);
    const a = x1.map((v, i) => [v, x2[i], x3[i]]);
    const w = nnls(a, y)!;
    expect(w[0]).toBeCloseTo(1, 12);
    expect(w[1]).toBeCloseTo(0.25, 12);
    expect(w[2]).toBeCloseTo(0.125, 12);

    for (let i = 0; i < 12; i++) {
      expect(w[0] * x1[i] + w[1] * x2[i] + w[2] * x3[i]).toBeCloseTo(y[i], 10);
    }
  });

  test("underdetermined but consistent (1 row, 2 columns): any w₁+2w₂ = 3 fits → the deterministic vertex [0, 1.5]", () => {

    const w = nnls([[1, 2]], [3])!;
    expect(w[0]).toBe(0);
    expect(w[1]).toBe(1.5);
  });

  test("every column anti-correlated with y → the all-zero solution is the true optimum (returned, not nulled)", () => {

    const a = [[1, 8], [2, 7], [3, 6], [4, 5], [5, 4], [6, 3], [7, 2], [8, 1]];
    const b = Array.from({ length: 8 }, () => -1);
    const w = nnls(a, b)!;
    expect(w).toEqual([0, 0]);
  });
});

describe("NNLS — the collinearity tie-break (deterministic, documented)", () => {
  test("EXACT duplicate columns: first-come keeps the weight, the duplicate reports 0", () => {

    const w = nnls([[1, 1], [2, 2], [3, 3]], [1, 2, 3])!;
    expect(w[0]).toBe(1);
    expect(w[1]).toBe(0);
  });

  test("a zero column never enters (its gradient is identically 0)", () => {

    const w = nnls([[1, 0], [2, 0], [3, 0]], [1, 2, 3])!;
    expect(w[0]).toBe(1);
    expect(w[1]).toBe(0);
  });

  test("a crafted near-duplicate (pivot 1e−14 < floor 1e−12·2): expelled, first-come keeps the weight", () => {

    const w = nnls([[1, 1], [1, 1], [0, 1e-7]], [1, 1, 1e-8])!;
    expect(w[0]).toBe(0);
    expect(w[1]).toBeCloseTo(1, 10);
  });
});

describe("NNLS — null-honesty (degenerate input)", () => {
  test("empty, ragged, mismatched, non-finite", () => {
    expect(nnls([], [])).toBeNull();
    expect(nnls([[1, 2], [3]], [1, 2])).toBeNull();
    expect(nnls([[1, 2]], [1, 2])).toBeNull();
    expect(nnls([[]], [1])).toBeNull();
    expect(nnls([[1, Number.NaN]], [1])).toBeNull();
    expect(nnls([[1, 2], [3, Number.POSITIVE_INFINITY]], [1, 2])).toBeNull();
    expect(nnls([[1, 2]], [Number.NaN])).toBeNull();
    expect(nnls("x" as unknown as number[][], [1])).toBeNull();
    expect(nnls([[1, 2]], "x" as unknown as number[])).toBeNull();
  });

  test("determinism: same inputs → identical outputs (deep, JSON round-trip)", () => {
    const a = [[1.5, 2.25], [3.75, 0.5], [2.5, 2.5], [4, 1], [1, 3], [0.5, 2], [3, 1.5], [2, 2]];
    const b = [2, 1.5, 3, 2.5, 1.75, 1.25, 2.875, 2.125];
    const w1 = nnls(a, b)!;
    const w2 = nnls(a, b)!;
    expect(w1).not.toBeNull();
    expect(w1).toEqual(w2);
    expect(w1).toEqual(JSON.parse(JSON.stringify(w2)));
  });
});

describe("STACK — hand-derived full math", () => {
  test("the symmetric pair over n = 8 (the floor exactly met): [0.5, 0.5]", () => {

    const r = stackMethodWeights(
      [
        { name: "trend", forecasts: [1, 2, 3, 4, 1, 2, 3, 4] },
        { name: "antitrend", forecasts: [4, 3, 2, 1, 4, 3, 2, 1] },
      ],
      [2.5, 2.5, 2.5, 2.5, 2.5, 2.5, 2.5, 2.5],
    )!;
    expect(r).not.toBeNull();
    expect(r.nObservations).toBe(8);
    expect(r.weights).toHaveLength(2);

    expect(r.weights[0].method).toBe("trend");
    expect(r.weights[0].weight).toBeCloseTo(0.5, 12);
    expect(r.weights[1].method).toBe("antitrend");
    expect(r.weights[1].weight).toBeCloseTo(0.5, 12);
    expect(Math.abs(r.weights[0].weight - 0.5)).toBeLessThanOrEqual(Number.EPSILON);
    expect(r.weights.reduce((s, w) => s + w.weight, 0)).toBeCloseTo(1, 12);
  });

  test("a perfect method + a constant: [1, 0] with the zero REPORTED and named", () => {

    const y = [3, 1, 4, 1, 5, 9, 2, 6];
    const r = stackMethodWeights(
      [
        { name: "pi-method", forecasts: [...y] },
        { name: "always-three", forecasts: Array.from({ length: 8 }, () => 1) },
      ],
      y,
    )!;
    expect(r.nObservations).toBe(8);
    expect(r.weights[0]).toEqual({ method: "pi-method", weight: 1 });
    expect(r.weights[1]).toEqual({ method: "always-three", weight: 0 });
    expect(r.notes.join(" ")).toContain("the stack allocated nothing to always-three");
    expect(r.notes.join(" ")).toContain("aligned 8 of 8");
  });

  test("negative weight needed → clipped at the stack too: normalized [1, 0]", () => {

    const r = stackMethodWeights(
      [
        { name: "trend", forecasts: [1, 2, 3, 4, 5, 6, 7, 8] },
        { name: "antitrend", forecasts: [8, 7, 6, 5, 4, 3, 2, 1] },
      ],
      [-1, 0, 1, 2, 3, 4, 5, 6],
    )!;
    expect(r.weights[0].weight).toBeCloseTo(1, 12);
    expect(r.weights[1].weight).toBe(0);
    expect(r.notes.join(" ")).toContain("raw sum 0.6470588");
  });

  test("three methods over n = 12 (the floor exactly met): [8/11, 2/11, 1/11]", () => {

    const x1 = Array.from({ length: 12 }, (_, i) => i + 1);
    const x2 = Array.from({ length: 12 }, (_, i) => 12 - i);
    const x3 = Array.from({ length: 12 }, (_, i) => (i % 2 === 0 ? 1 : -1));
    const y = x1.map((v, i) => v + 0.25 * x2[i] + 0.125 * x3[i]);
    const r = stackMethodWeights(
      [
        { name: "A", forecasts: x1 },
        { name: "B", forecasts: x2 },
        { name: "C", forecasts: x3 },
      ],
      y,
    )!;
    expect(r.nObservations).toBe(12);
    expect(r.weights[0].weight).toBeCloseTo(8 / 11, 12);
    expect(r.weights[1].weight).toBeCloseTo(2 / 11, 12);
    expect(r.weights[2].weight).toBeCloseTo(1 / 11, 12);
    expect(r.weights.map((w) => w.method)).toEqual(["A", "B", "C"]);
    expect(r.notes.join(" ")).toContain("raw sum 1.375");
  });
});

describe("STACK — alignment (nulls and non-finite are not measurements)", () => {
  test("rows with ANY missing input drop out; nObservations reports the survivors", () => {

    const A: Array<number | null> = [null, null, 1, 2, 3, 4, 1, 2, 3, 4, 2, 2];
    const B: Array<number | null> = [4, 3, 4, 3, 2, 1, 4, 3, 2, 1, Number.NaN, 2];
    const realized: Array<number | null> = [2.5, 2.5, 2.5, 2.5, 2.5, 2.5, 2.5, 2.5, 2.5, 2.5, 2.5, null];
    const r = stackMethodWeights(
      [
        { name: "A", forecasts: A },
        { name: "B", forecasts: B },
      ],
      realized,
    )!;
    expect(r.nObservations).toBe(8);
    expect(r.weights[0].weight).toBeCloseTo(0.5, 12);
    expect(r.weights[1].weight).toBeCloseTo(0.5, 12);
    expect(r.notes.join(" ")).toContain("aligned 8 of 12");

  });

  test("series shorter than realized simply end: the common length is the shortest", () => {

    const r = stackMethodWeights(
      [
        { name: "A", forecasts: [1, 2, 3, 4, 5, 6, 7, 8] },
        { name: "B", forecasts: [8, 7, 6] },
      ],
      [1, 2, 3, 4, 5, 6, 7, 8],
    );
    expect(r).toBeNull();
  });
});

describe("STACK — floors and null-honesty", () => {
  test("n = 4·m − 1 (one short) → null; the floor is not advisory", () => {

    const r = stackMethodWeights(
      [
        { name: "A", forecasts: [1, 2, 3, 4, 1, 2, 3] },
        { name: "B", forecasts: [4, 3, 2, 1, 4, 3, 2] },
      ],
      [2.5, 2.5, 2.5, 2.5, 2.5, 2.5, 2.5],
    );
    expect(r).toBeNull();
  });

  test("one method is not a stack; empty inputs are not inputs", () => {
    const forty = Array.from({ length: 40 }, (_, i) => i + 1);
    expect(stackMethodWeights([{ name: "solo", forecasts: forty }], forty)).toBeNull();
    expect(stackMethodWeights([], forty)).toBeNull();
    expect(stackMethodWeights([{ name: "A", forecasts: forty }], [])).toBeNull();
    expect(
      stackMethodWeights(
        [
          { name: "A", forecasts: Array.from({ length: 40 }, () => null) },
          { name: "B", forecasts: forty },
        ],
        forty,
      ),
    ).toBeNull();
  });

  test("the all-zero solution (no method contributes) → null, never a fake uniform", () => {

    const r = stackMethodWeights(
      [
        { name: "A", forecasts: [1, 2, 3, 4, 5, 6, 7, 8] },
        { name: "B", forecasts: [8, 7, 6, 5, 4, 3, 2, 1] },
      ],
      Array.from({ length: 8 }, () => -1),
    );
    expect(r).toBeNull();
  });

  test("structurally unusable inputs → null", () => {
    expect(stackMethodWeights(null as unknown as StackedMethodForecast[], [1])).toBeNull();
    expect(stackMethodWeights([{ name: "A", forecasts: [1] }], null as unknown as number[])).toBeNull();
    expect(
      stackMethodWeights([{ name: "A", forecasts: 3 as unknown as number[] }], [1]),
    ).toBeNull();
  });

  test("determinism: same inputs → identical outputs (deep, JSON round-trip)", () => {
    const methods: StackedMethodForecast[] = [
      { name: "m1", forecasts: [1.5, 2.25, 3.75, 0.5, 2.5, 2.5, 4, 1, 1, 3, 0.5, 2] },
      { name: "m2", forecasts: [3, 1.5, 0.25, 2.5, 1.75, 1.25, 2.875, 2.125, 2, 1, 3.5, 0.75] },
    ];
    const realized = [2, 1.75, 2.2, 1.6, 2.1, 1.9, 3.4, 1.55, 1.5, 2.05, 3.2, 1.4];
    const r1 = stackMethodWeights(methods, realized)!;
    const r2 = stackMethodWeights(methods, realized)!;
    expect(r1).not.toBeNull();
    expect(r1).toEqual(r2);
    expect(r1).toEqual(JSON.parse(JSON.stringify(r2)));
  });
});
