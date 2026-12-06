import { describe, expect, test } from "bun:test";
import {
  cscvTestBlockCombinations,
  probabilityOfBacktestOverfitting,
  PBO_DEFAULT_PARTITIONS,
  PBO_LIKELY_LUCK,
  PBO_MIN_PARTITIONS,
  PBO_MIN_TRIALS,
  PBO_SUSPECT,
} from "../../src/lib/engine/backtest-overfitting";
import { mulberry32 } from "../../src/lib/engine/monte-carlo-bands";

describe("BACKTEST OVERFITTING — the pinned constants", () => {
  test("floors, default partitions, and the verdict bands", () => {
    expect(PBO_MIN_TRIALS).toBe(4);
    expect(PBO_MIN_PARTITIONS).toBe(4);
    expect(PBO_DEFAULT_PARTITIONS).toBe(8);
    expect(PBO_SUSPECT).toBe(0.25);
    expect(PBO_LIKELY_LUCK).toBe(0.5);
  });
});

describe("BACKTEST OVERFITTING — the CSCV split enumeration", () => {
  test("C(4,2) = 6, lexicographic: [[0,1],[0,2],[0,3],[1,2],[1,3],[2,3]]", () => {

    expect(cscvTestBlockCombinations(4)).toEqual([
      [0, 1],
      [0, 2],
      [0, 3],
      [1, 2],
      [1, 3],
      [2, 3],
    ]);
  });

  test("C(6,3) = 20: first [0,1,2], last [3,4,5], ALL DISTINCT, every element ascending", () => {
    const c6 = cscvTestBlockCombinations(6)!;
    expect(c6).toHaveLength(20);
    expect(c6[0]).toEqual([0, 1, 2]);
    expect(c6[19]).toEqual([3, 4, 5]);

    expect(new Set(c6.map((c) => c.join(","))).size).toBe(20);
    for (const c of c6) {
      expect(c).toHaveLength(3);
      expect(c[0] < c[1]).toBe(true);
      expect(c[1] < c[2]).toBe(true);
      for (const b of c) expect(b).toBeGreaterThanOrEqual(0);
      for (const b of c) expect(b).toBeLessThan(6);
    }
  });

  test("C(8,4) = 70 distinct (the default design's split count)", () => {
    const c8 = cscvTestBlockCombinations(8)!;
    expect(c8).toHaveLength(70);
    expect(new Set(c8.map((c) => c.join(","))).size).toBe(70);
    expect(c8[0]).toEqual([0, 1, 2, 3]);
    expect(c8[69]).toEqual([4, 5, 6, 7]);
  });

  test("guards: odd, small, fractional, non-finite S → null", () => {
    expect(cscvTestBlockCombinations(3)).toBeNull();
    expect(cscvTestBlockCombinations(5)).toBeNull();
    expect(cscvTestBlockCombinations(7)).toBeNull();
    expect(cscvTestBlockCombinations(2)).toBeNull();
    expect(cscvTestBlockCombinations(2.5)).toBeNull();
    expect(cscvTestBlockCombinations(Number.NaN)).toBeNull();
    expect(cscvTestBlockCombinations(Number.POSITIVE_INFINITY)).toBeNull();
  });
});

describe("BACKTEST OVERFITTING — the hand-designed exact PBO (no seed, every Sharpe by hand)", () => {

  const A = [1.1, 0.9, 1.1, 0.9, -0.9, -1.1, -0.9, -1.1];
  const B = A.map((v) => -v);
  const M = [0.5, 0.4, 0.5, 0.4, 0.5, 0.4, 0.5, 0.4];

  test("N=4, T=8, partitions=4 → PBO = 2/6 = 0.3333333333333333 exactly → SUSPECT", () => {
    const r = probabilityOfBacktestOverfitting([A, B, M, [...M]], 4)!;
    expect(r).not.toBeNull();
    expect(r.nTrials).toBe(4);
    expect(r.nCombinations).toBe(6);
    expect(r.nPartitions).toBe(4);
    expect(r.pbo).toBeCloseTo(2 / 6, 15);
    expect(r.pbo).toBe(0.3333333333333333);
    expect(r.verdict).toBe("SUSPECT");
    expect(r.note).toContain("2 of 6 usable splits");
    expect(r.note).toContain("0.3333");
  });

  test("the same design at partitions=6 is REFUSED (T = 8 < 2·6 = 12 — below the floors)", () => {

    expect(probabilityOfBacktestOverfitting([A, B, M, [...M]], 6)).toBeNull();
  });

  test("the skip path: Z constant on each pure half → 2 of 6 combinations skipped, PBO over the 4 USABLE", () => {

    const Z = [0.1, 0.1, 0.1, 0.1, -0.1, -0.1, -0.1, -0.1];
    const r = probabilityOfBacktestOverfitting([A, M, Z, B], 4)!;
    expect(r.pbo).toBe(0);
    expect(r.nCombinations).toBe(6);
    expect(r.note).toContain("2 splits skipped");
    expect(r.note).toContain("0 of 4 usable splits");
  });

  test("an all-constant trial degenerates EVERY combination → null (no honest PBO)", () => {

    const C = [0.3, 0.3, 0.3, 0.3, 0.3, 0.3, 0.3, 0.3];
    expect(probabilityOfBacktestOverfitting([C, A, B, M], 4)).toBeNull();
  });
});

describe("BACKTEST OVERFITTING — the seeded designs (mulberry32, seeds pinned)", () => {

  const seededTrials = (alphaTrial: number, seed: number): number[][] => {
    const rng = mulberry32(seed);
    const N = 6;
    const T = 32;
    const trials: number[][] = Array.from({ length: N }, () => []);
    for (let t = 0; t < T; t++) {
      for (let j = 0; j < N; j++) {
        const noise = rng() * 2 - 1;
        let v = noise;
        if (j === 0) v = (t < 16 ? 1.5 : -1.5) + noise;
        if (j === 1) v = (t < 16 ? -1.5 : 1.5) + noise;
        if (alphaTrial === j) v = 1.5 + noise;
        trials[j].push(v);
      }
    }
    return trials;
  };

  test("consistent alpha (trial 0 always +1.5 over noise) → PBO = 0 exactly, 70 splits → LOW_OVERFITTING", () => {

    const trials = seededTrials(0, 20251017);
    const r = probabilityOfBacktestOverfitting(trials)!;
    expect(r.nTrials).toBe(6);
    expect(r.nPartitions).toBe(8);
    expect(r.nCombinations).toBe(70);
    expect(r.pbo).toBe(0);
    expect(r.verdict).toBe("LOW_OVERFITTING");
    expect(r.note).toContain("70 = C(8,4)");
    expect(r.note).toContain("Ladder: none");
  });

  test("the regime flip (alpha on A's first half + B's second half) → PBO = 45/70 = 0.6428571429 → LIKELY_SELECTION_LUCK", () => {

    const trials = seededTrials(-1, 20251018);
    const r = probabilityOfBacktestOverfitting(trials)!;
    expect(r.nCombinations).toBe(70);
    expect(r.nPartitions).toBe(8);
    expect(r.pbo).toBeCloseTo(45 / 70, 15);
    expect(r.pbo).toBe(0.6428571428571429);
    expect(r.verdict).toBe("LIKELY_SELECTION_LUCK");
    expect(r.note).toContain("45 of 70 usable splits");
  });

  test("the ladder: T = 20 with partitions = 8 → S = 6 (20 < 32, and 20 ≥ 2·6 = 12 ✓), C(6,3) = 20", () => {

    const trials = seededTrials(0, 20251017).map((row) => row.slice(0, 20));
    const r = probabilityOfBacktestOverfitting(trials, 8)!;
    expect(r.nPartitions).toBe(6);
    expect(r.nCombinations).toBe(20);
    expect(r.pbo).toBe(0);
    expect(r.verdict).toBe("LOW_OVERFITTING");
    expect(r.note).toContain("stepped down to S = 6");
    expect(r.note).toContain("T = 20 < 4·8");

    const viaSix = probabilityOfBacktestOverfitting(trials, 6)!;
    expect(viaSix.nPartitions).toBe(4);
    expect(viaSix.nCombinations).toBe(6);
    expect(viaSix.note).toContain("stepped down to S = 4");
  });

  test("partitions=4 on T=32 → S=4 (C(4,2)=6); partitions=6 on T=32 → S=6 (C(6,3)=20)", () => {

    const trials = seededTrials(0, 20251017);
    expect(probabilityOfBacktestOverfitting(trials, 4)!.nCombinations).toBe(6);
    expect(probabilityOfBacktestOverfitting(trials, 4)!.nPartitions).toBe(4);
    expect(probabilityOfBacktestOverfitting(trials, 6)!.nCombinations).toBe(20);
    expect(probabilityOfBacktestOverfitting(trials, 6)!.nPartitions).toBe(6);
  });
});

describe("BACKTEST OVERFITTING — null-honesty (every documented guard)", () => {
  const A = [1.1, 0.9, 1.1, 0.9, -0.9, -1.1, -0.9, -1.1];
  const B = A.map((v) => -v);
  const M = [0.5, 0.4, 0.5, 0.4, 0.5, 0.4, 0.5, 0.4];

  test("N < 4, short panels, junk partitions, junk cells, ragged rows, non-array → null", () => {
    expect(probabilityOfBacktestOverfitting([A, B, M])).toBeNull();
    expect(probabilityOfBacktestOverfitting([A, B, M, [...M]], 8)).toBeNull();
    expect(probabilityOfBacktestOverfitting([A, B, M, [...M]], 5)).toBeNull();
    expect(probabilityOfBacktestOverfitting([A, B, M, [...M]], 3)).toBeNull();
    expect(probabilityOfBacktestOverfitting([A, B, M, [...M]], 4.5)).toBeNull();
    expect(probabilityOfBacktestOverfitting([A, B, M, [...M]], Number.NaN)).toBeNull();

    const withNan = [A, B, M, [...M]];
    withNan[2] = [...M];
    withNan[2][3] = Number.NaN;
    expect(probabilityOfBacktestOverfitting(withNan, 4)).toBeNull();
    const withInf = [A, B, M, [...M]];
    withInf[1][0] = Number.POSITIVE_INFINITY;
    expect(probabilityOfBacktestOverfitting(withInf, 4)).toBeNull();

    const withNull = [A, B, M, [...M]] as unknown as number[][];
    (withNull[0] as unknown as (number | null)[])[2] = null;
    expect(probabilityOfBacktestOverfitting(withNull, 4)).toBeNull();

    const ragged = [A, B, M, [...M].slice(0, 7)];
    expect(probabilityOfBacktestOverfitting(ragged, 4)).toBeNull();

    expect(probabilityOfBacktestOverfitting([A, B, M, "x" as unknown as number[]], 4)).toBeNull();

    expect(probabilityOfBacktestOverfitting(null as unknown as number[][], 4)).toBeNull();
    expect(probabilityOfBacktestOverfitting(undefined as unknown as number[][], 4)).toBeNull();

    expect(probabilityOfBacktestOverfitting([[], [], [], []], 4)).toBeNull();
  });

  test("the front trim: T = 18, S = 4 → the 2 OLDEST periods drop (documented, disclosed in the note)", () => {

    const rng = mulberry32(20251017);
    const trials: number[][] = Array.from({ length: 6 }, () => []);
    for (let t = 0; t < 18; t++) {
      for (let j = 0; j < 6; j++) {
        const noise = rng() * 2 - 1;
        trials[j].push(j === 0 ? 1.5 + noise : noise);
      }
    }
    const r = probabilityOfBacktestOverfitting(trials, 4)!;
    expect(r.nPartitions).toBe(4);
    expect(r.nCombinations).toBe(6);
    expect(r.pbo).toBe(0);
    expect(r.note).toContain("front-trimmed to T′ = 16");
    expect(r.note).toContain("2 oldest periods dropped");
  });

  test("determinism: identical calls → identical results, byte-for-byte", () => {
    const rng = mulberry32(20251018);
    const trials: number[][] = Array.from({ length: 6 }, () => []);
    for (let t = 0; t < 32; t++) {
      for (let j = 0; j < 6; j++) {
        const noise = rng() * 2 - 1;
        trials[j].push(j === 0 ? (t < 16 ? 1.5 : -1.5) + noise : j === 1 ? (t < 16 ? -1.5 : 1.5) + noise : noise);
      }
    }
    const a = probabilityOfBacktestOverfitting(trials)!;
    const b = probabilityOfBacktestOverfitting(trials)!;
    expect(a).toEqual(b);
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
  });
});
