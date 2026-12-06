import { describe, expect, test } from "bun:test";
import { spearmanRank, factorCorrelation, FACTOR_CORR_MIN_OVERLAP } from "../../src/lib/engine/factor-correlation";

describe("factor-correlation — v1.9.4 (Round-4 R4-1b): spearmanRank (THE one definition)", () => {
  test("identical series → +1; reversed → −1 (Σd² = 0 and the maximum Σd²)", () => {

    expect(spearmanRank([1, 2, 3], [1, 2, 3])).toBeCloseTo(1, 12);

    expect(spearmanRank([1, 2, 3], [3, 2, 1])).toBeCloseTo(-1, 12);
  });

  test("the single transposition (2,1,3) → +0.5; the 3-cycle (3,1,2) → −0.5 (both by Σd²)", () => {

    expect(spearmanRank([1, 2, 3], [2, 1, 3])).toBeCloseTo(0.5, 12);

    expect(spearmanRank([1, 2, 3], [3, 1, 2])).toBeCloseTo(-0.5, 12);
  });

  test("ties → AVERAGE ranks: (1,1,2) vs (1,2,2) → +0.5 (hand-derived from Pearson-over-ranks)", () => {

    expect(spearmanRank([1, 1, 2], [1, 2, 2])).toBeCloseTo(0.5, 12);
  });

  test("< 3 aligned pairs → null (a two-point Spearman is always ±1 — no information); exactly 3 computes", () => {
    expect(spearmanRank([1, 2], [1, 2])).toBeNull();
    expect(spearmanRank([1, 2], [2, 1])).toBeNull();
    expect(spearmanRank([1], [1])).toBeNull();
    expect(spearmanRank([], [])).toBeNull();
    expect(spearmanRank([1, 2, 3], [1, 2, 3])).not.toBeNull();
  });

  test("a constant column → null on either side (rank correlation is undefined on a flat series — never a fabricated 0)", () => {
    expect(spearmanRank([5, 5, 5], [1, 2, 3])).toBeNull();
    expect(spearmanRank([1, 2, 3], [7, 7, 7])).toBeNull();
  });

  test("length mismatch: the pairwise contract aligns the COMMON PREFIX; below 3 common → null", () => {

    expect(spearmanRank([1, 2], [1, 2, 3])).toBeNull();
    expect(spearmanRank([1, 2, 3, 4], [1, 2, 3])).toBeCloseTo(1, 12);
    expect(spearmanRank([1, 2, 3, 4], [3, 2, 1])).toBeCloseTo(-1, 12);
  });

  test("all-null / non-array alignment → null", () => {
    expect(spearmanRank([null, null, null], [1, 2, 3])).toBeNull();
    expect(spearmanRank([1, 2, 3], [null, null, null])).toBeNull();
    expect(spearmanRank(undefined as never, [1, 2, 3])).toBeNull();
  });

  test("NaN / ±Infinity drop the PAIR (never bridged) and the ranks are recomputed on the SURVIVORS", () => {

    expect(spearmanRank([1, Number.NaN, 3, 4], [1, 2, 3, 4])).toBeCloseTo(1, 12);
    expect(spearmanRank([1, Number.POSITIVE_INFINITY, 3, 4], [1, 2, 3, 4])).toBeCloseTo(1, 12);
    expect(spearmanRank([1, null, 3, 4], [1, 2, 3, 4])).toBeCloseTo(1, 12);

    expect(spearmanRank([1, Number.NaN, 3, Number.NaN], [1, 2, 3, 4])).toBeNull();
  });
});

describe("factor-correlation — v1.9.4: the effective rank (participation ratio, hand-derived eigenvalues)", () => {
  test("two IDENTICAL factor columns → effectiveRank exactly 1 (twenty correlated columns are ONE bet)", () => {

    const r = factorCorrelation([...Array(10)].map((_, i) => ({ A: i + 1, B: i + 1 })))!;
    expect(r.factors).toEqual(["A", "B"]);
    expect(r.spearmanMatrix[0]![1]).toBeCloseTo(1, 12);
    expect(r.spearmanMatrix).toEqual([
      [1, 1],
      [1, 1],
    ]);
    expect(r.effectiveRank).toBeCloseTo(1, 12);
    expect(r.effectiveBreadthN).toBeCloseTo(1, 12);
    expect(r.minOverlap).toBe(FACTOR_CORR_MIN_OVERLAP);
    expect(r.factorsDropped).toEqual([]);
  });

  test("three ORTHOGONAL factors (alternating independent patterns) → matrix exactly I₃, effectiveRank exactly 3", () => {

    const val = (pattern: number[], i: number) => pattern[i % 4]!;
    const recs = [...Array(12)].map((_, i) => ({
      X: val([2, 1, 2, 1], i),
      Y: val([2, 2, 1, 1], i),
      Z: val([2, 1, 1, 2], i),
    }));
    const r = factorCorrelation(recs)!;
    expect(r.spearmanMatrix).toEqual([
      [1, 0, 0],
      [0, 1, 0],
      [0, 0, 1],
    ]);
    expect(r.effectiveRank).toBeCloseTo(3, 12);
    expect(r.effectiveRank).toBe(r.factors.length);
  });

  test("a moderately correlated pair (ρ = 1/3 by hand) → effectiveRank = 9/5 = 1.8, strictly between 1 and k", () => {

    const recs = [...Array(12)].map((_, i) => ({
      X: i < 6 ? 1 : 2,
      Y: [0, 1, 2, 3, 6, 7].includes(i) ? 1 : 2,
    }));
    const r = factorCorrelation(recs)!;
    expect(r.spearmanMatrix[0]![1]).toBeCloseTo(1 / 3, 12);
    expect(r.effectiveRank).toBeCloseTo(9 / 5, 12);
    expect(r.effectiveRank).toBeGreaterThan(1);
    expect(r.effectiveRank).toBeLessThan(2);
  });

  test("a rank-1 triple (two anti-correlated columns + a third aligned) → eigenvalues (3,0,0) → effectiveRank exactly 1", () => {

    const recs = [...Array(12)].map((_, i) => ({
      A: i < 10 ? i + 1 : null,
      B: i < 2 ? null : 10 - (i - 2),
      C: i + 1,
    }));
    const r = factorCorrelation(recs)!;
    expect(r.spearmanMatrix).toEqual([
      [1, -1, 1],
      [-1, 1, -1],
      [1, -1, 1],
    ]);
    expect(r.effectiveRank).toBeCloseTo(1, 12);
  });

  test("a 0-filled degenerate pair + two thin pairs: eigenvalues 1, 1±√2 → PR = 9/7 (hand-derived)", () => {

    const recs = [...Array(14)].map((_, i) => {
      const rec: Record<string, number | null> = {};
      rec.P = i < 9 ? i + 1 : null;
      rec.Q = i < 3 ? 7 : i >= 9 ? i - 8 : null;
      rec.R = i >= 3 ? i - 2 : null;
      return rec;
    });
    const r = factorCorrelation(recs)!;
    expect(r.factors).toEqual(["P", "Q", "R"]);
    expect(r.factorsDropped).toEqual([]);
    expect(r.spearmanMatrix).toEqual([
      [1, 0, 1],
      [0, 1, 1],
      [1, 1, 1],
    ]);
    expect(r.effectiveRank).toBeCloseTo(9 / 7, 12);

    expect(r.pairwiseOverlap).toEqual([
      [9, 3, 6],
      [3, 8, 5],
      [6, 5, 11],
    ]);

    expect(r.notes.join(" ")).toContain("pair (P, Q): rank correlation undefined on their 3 common snapshots — read as 0, named (never guessed)");
    expect(r.notes.join(" ")).toContain("pair (P, R): only 6 common snapshots (below the 8 floor) — the correlation is quoted but thin");
    expect(r.notes.join(" ")).toContain("pair (Q, R): only 5 common snapshots (below the 8 floor) — the correlation is quoted but thin");
  });
});

describe("factor-correlation — v1.9.4: the drop rules (never silent) + the overlap audit", () => {
  test("a factor below the 8-sample floor is DROPPED and NAMED; a CONSTANT factor is dropped with its own note", () => {

    const recs = [...Array(12)].map((_, i) => ({
      Sparse: i < 7 ? i + 1 : null,
      Flat: 5,
      Good: i + 1,
      Better: 12 - i,
    }));
    const r = factorCorrelation(recs)!;
    expect(r.factorsDropped).toEqual(["Sparse", "Flat"]);
    expect(r.factors).toEqual(["Good", "Better"]);
    expect(r.notes[0]).toBe("Sparse: dropped — only 7 non-null snapshots (below the 8-sample overlap floor; rank correlation there is a coin read)");
    expect(r.notes[1]).toBe("Flat: dropped — CONSTANT across all 12 measured snapshots (zero variance: rank correlation is undefined, never a fabricated 0)");

    expect(r.spearmanMatrix).toEqual([
      [1, -1],
      [-1, 1],
    ]);
    expect(r.pairwiseOverlap).toEqual([
      [12, 12],
      [12, 12],
    ]);
    expect(r.effectiveRank).toBeCloseTo(1, 12);
  });

  test("the pairwiseOverlap matrix counts record by record (diagonal = the factor's own finite count)", () => {

    const recs = [...Array(12)].map((_, i) => ({
      A: i < 10 ? i + 1 : null,
      B: i < 2 ? null : 10 - (i - 2),
      C: i + 1,
    }));
    const r = factorCorrelation(recs)!;
    expect(r.pairwiseOverlap).toEqual([
      [10, 8, 10],
      [8, 10, 10],
      [10, 10, 12],
    ]);
    expect(r.spearmanMatrix[0]![1]).toBeCloseTo(-1, 12);
  });

  test("a NaN record value is not a measurement — counted out exactly like null", () => {

    const recs = [...Array(12)].map((_, i) => ({
      "Technicals — price vs 50-day SMA": i + 1,
      "Momentum — 12m excess return": i === 0 ? Number.NaN : 12 - i,
    }));
    const r = factorCorrelation(recs)!;
    expect(r.pairwiseOverlap).toEqual([
      [12, 11],
      [11, 11],
    ]);
    expect(r.spearmanMatrix[0]![1]).toBeCloseTo(-1, 12);
  });

  test("realistic factor-contribution names survive VERBATIM, in first-seen order", () => {
    const recs = [...Array(12)].map((_, i) => ({
      "Technicals — price vs 50-day SMA": i + 1,
      "Momentum — 12m excess return": 12 - i,
      "Score trend — 6-snapshot slope": (i % 3) + 1,
    }));
    const r = factorCorrelation(recs)!;
    expect(r.factors).toEqual(["Technicals — price vs 50-day SMA", "Momentum — 12m excess return", "Score trend — 6-snapshot slope"]);
  });
});

describe("factor-correlation — v1.9.4: null-honesty (no independence question to ask)", () => {
  test("a single surviving factor → null", () => {
    expect(factorCorrelation([...Array(10)].map((_, i) => ({ Only: i + 1 })))).toBeNull();
  });

  test("every factor below the overlap floor → null", () => {
    expect(factorCorrelation([...Array(5)].map(() => ({ A: 1, B: 2 })))).toBeNull();
  });

  test("every factor constant → null (all dropped as zero-variance)", () => {
    expect(factorCorrelation([...Array(12)].map(() => ({ A: 3, B: 9 })))).toBeNull();
  });

  test("empty / non-array input → null, never a throw", () => {
    expect(factorCorrelation([])).toBeNull();
    expect(factorCorrelation(undefined as never)).toBeNull();
  });
});

describe("factor-correlation — v1.9.4: the effective-rank reading + determinism", () => {
  test("the notes carry the participation-ratio reading in plain English (the audit can quote it)", () => {
    const r = factorCorrelation([...Array(10)].map((_, i) => ({ A: i + 1, B: i + 1 })))!;
    expect(r.notes.join(" ")).toContain("effective rank 1 of 2 factors");
    expect(r.notes.join(" ")).toContain("participation ratio (Σλ)²/Σλ²");
    expect(r.notes.join(" ")).toContain("effectiveBreadthN mirrors effectiveRank");
  });

  test("same records twice → deep-equal output (no clock, no randomness, first-seen order)", () => {
    const recs = [...Array(12)].map((_, i) => ({
      X: (i % 4) + 1,
      Y: ((i + 2) % 5) + 1,
      Z: ((2 * i) % 7) + 1,
    }));
    const a = factorCorrelation(recs);
    const b = factorCorrelation(recs);
    expect(b).not.toBeNull();
    expect(a).toEqual(b);
  });
});
