import { describe, expect, test } from "bun:test";
import {
  BOOTSTRAP_DEFAULT_CONFIDENCE,
  BOOTSTRAP_DEFAULT_ITERATIONS,
  BOOTSTRAP_DEFAULT_SEED,
  BOOTSTRAP_MAX_ITERATIONS,
  BOOTSTRAP_MIN_N,
  BOOTSTRAP_MASTER_VOTES_MIN_N,
  bootstrapCi,
  bootstrapMasterConsensusCi,
  bootstrapStat,
  mulberry32,
  type BootstrapCi,
} from "../../src/lib/engine/bootstrap-confidence";
import { mulberry32 as monteCarloMulberry32 } from "../../src/lib/engine/monte-carlo-bands";
import { mean, median } from "../../src/lib/engine/math";

describe("bootstrap-confidence — the documented constants", () => {
  test("2000 draws, 8-point floor, 42 seed, 0.95 confidence, 100k ceiling", () => {

    expect(BOOTSTRAP_DEFAULT_ITERATIONS).toBe(2000);
    expect(BOOTSTRAP_MIN_N).toBe(8);
    expect(BOOTSTRAP_DEFAULT_SEED).toBe(42);
    expect(BOOTSTRAP_DEFAULT_CONFIDENCE).toBe(0.95);
    expect(BOOTSTRAP_MAX_ITERATIONS).toBe(100000);
  });
});

describe("mulberry32 — the ONE PRNG, re-exported (Rule 25.2)", () => {
  test("is the same function object as monte-carlo-bands' (never a copy)", () => {
    expect(mulberry32).toBe(monteCarloMulberry32);
  });

  test("the reference stream from monte-carlo-bands, byte-identical", () => {

    const rng = mulberry32(42);
    expect(rng()).toBe(0.6011037519201636);
    expect(rng()).toBe(0.44829055899754167);
    expect(rng()).toBe(0.8524657934904099);
    expect(rng()).toBe(0.6697340414393693);
    expect(rng()).toBe(0.17481389874592423);
  });

  test("two instances from the same seed produce the same stream (the determinism primitive)", () => {
    const a = mulberry32(7);
    const b = mulberry32(7);
    for (let i = 0; i < 100; i++) expect(a()).toBe(b());
  });
});

describe("bootstrapCi — the seeded pins (computed once, hard-pinned)", () => {

  const A = [10, 12, 14, 16, 18, 20, 22, 24];

  test("seed 42 defaults: point 17, percentile interval [14, 20.25]", () => {
    const r = bootstrapCi(A)!;
    expect(r).not.toBeNull();
    expect(r.point).toBe(17);
    expect(r.low).toBe(14);
    expect(r.high).toBe(20.25);
    expect(r.iterations).toBe(2000);
    expect(r.seed).toBe(42);
    expect(r.confidenceLevel).toBe(0.95);
    expect(r.method).toBe("percentile");
    expect(r.usableDraws).toBe(2000);
  });

  test("same seed → bit-identical interval (the reproducibility pin)", () => {
    const first = bootstrapCi(A)!;
    const second = bootstrapCi(A)!;
    expect(second.low).toBe(first.low);
    expect(second.high).toBe(first.high);
    expect(second).toEqual(first as BootstrapCi);

    expect(bootstrapCi(A, { seed: 42 })!.low).toBe(14);
    expect(bootstrapCi(A, { seed: 42 })!.high).toBe(20.25);
  });

  test("seed 43: the same interval on this sample (the 2.5/97.5 quantiles are stream-stable here) — still deterministic", () => {

    const r = bootstrapCi(A, { seed: 43 })!;
    expect(r.low).toBe(14);
    expect(r.high).toBe(20.25);
    expect(r.seed).toBe(43);
  });

  test("the combinatorial cross-check: [0,0,0,0,1,1,1,1] → [1/8, 7/8] (the exact binomial quantiles)", () => {

    const r = bootstrapCi([0, 0, 0, 0, 1, 1, 1, 1])!;
    expect(r.point).toBe(0.5);
    expect(r.low).toBe(0.125);
    expect(r.high).toBe(0.875);

    const r7 = bootstrapCi([0, 0, 0, 0, 1, 1, 1, 1], { seed: 7 })!;
    expect(r7.low).toBe(0.125);
    expect(r7.high).toBe(0.875);
  });

  test("confidence 0.9 is strictly narrower than 0.99 on the same stream", () => {

    const r90 = bootstrapCi(A, { seed: 42, confidence: 0.9 })!;
    const r99 = bootstrapCi(A, { seed: 42, confidence: 0.99 })!;
    expect(r90.low).toBe(14.25);
    expect(r90.high).toBe(19.75);
    expect(r99.low).toBe(12.75);
    expect(r99.high).toBe(21.5);
    expect(r90.high - r90.low).toBe(5.5);
    expect(r99.high - r99.low).toBe(8.75);
    expect(r90.high - r90.low).toBeLessThan(r99.high - r99.low);
    expect(r90.low).toBeGreaterThanOrEqual(r99.low);
    expect(r90.high).toBeLessThanOrEqual(r99.high);
  });

  test("a constant array → low == high == point (no dispersion, no interval width)", () => {
    const r = bootstrapCi([5, 5, 5, 5, 5, 5, 5, 5])!;
    expect(r.point).toBe(5);
    expect(r.low).toBe(5);
    expect(r.high).toBe(5);
  });

  test("junk values are dropped by the finite-strict filter — the resampler sees the finite subset", () => {

    const r = bootstrapCi([10, 12, 14, 16, null, 18, Number.NaN, 20, 22, 24, Number.POSITIVE_INFINITY])!;
    expect(r.point).toBe(17);
    expect(r.low).toBe(14);
    expect(r.high).toBe(20.25);
  });

  test("n = 7 is theatre → null; empty/junk-only input → null", () => {
    expect(bootstrapCi([1, 2, 3, 4, 5, 6, 7])).toBeNull();
    expect(bootstrapCi([])).toBeNull();
    expect(bootstrapCi([null, Number.NaN, Number.POSITIVE_INFINITY])).toBeNull();
  });
});

describe("bootstrapCi — present-but-junk options are never silently repaired", () => {
  const A = [10, 12, 14, 16, 18, 20, 22, 24];

  test("iterations: 1 (a single draw is a point), 0, non-integer, above the ceiling → null", () => {
    expect(bootstrapCi(A, { iterations: 1 })).toBeNull();
    expect(bootstrapCi(A, { iterations: 0 })).toBeNull();
    expect(bootstrapCi(A, { iterations: 2000.5 })).toBeNull();
    expect(bootstrapCi(A, { iterations: BOOTSTRAP_MAX_ITERATIONS + 1 })).toBeNull();
    expect(bootstrapCi(A, { iterations: Number.NaN })).toBeNull();
  });

  test("confidence outside (0, 1) or junk → null; seed junk → null", () => {
    expect(bootstrapCi(A, { confidence: 0 })).toBeNull();
    expect(bootstrapCi(A, { confidence: 1 })).toBeNull();
    expect(bootstrapCi(A, { confidence: 1.5 })).toBeNull();
    expect(bootstrapCi(A, { confidence: Number.NaN })).toBeNull();
    expect(bootstrapCi(A, { seed: Number.NaN })).toBeNull();
    expect(bootstrapCi(A, { seed: Number.POSITIVE_INFINITY })).toBeNull();
  });

  test("negative seeds are legal (the PRNG wraps via >>> 0) and deterministic", () => {
    const r = bootstrapCi(A, { seed: -42 })!;
    const again = bootstrapCi(A, { seed: -42 })!;
    expect(r.seed).toBe(-42);
    expect(again.low).toBe(r.low);
    expect(again.high).toBe(r.high);
  });
});

describe("bootstrapStat — the callback form (engine re-runs)", () => {
  const values = [1, 2, 3, 4, 5, 6, 7, 8];

  test("a custom statistic (the kernel median) with seed 42: point 4.5, [2, 7]", () => {

    const stat = (idx: number[]) => median(idx.map((i) => values[i]));
    const r = bootstrapStat(stat, 8, { seed: 42 })!;
    expect(r.point).toBe(4.5);
    expect(r.low).toBe(2);
    expect(r.high).toBe(7);
    expect(r.usableDraws).toBe(2000);
    expect(r.method).toBe("percentile");
  });

  test("the identity call comes FIRST (a stateful callback can rely on the order)", () => {
    let calls = 0;
    const r = bootstrapStat(
      () => {
        calls++;
        return calls === 1 ? 4.5 : null;
      },
      8,
      { iterations: 10 }
    );
    expect(r).toBeNull();
    expect(calls).toBe(11);
  });

  test("null draws are SKIPPED and the usable count reported honestly", () => {

    let abstentions = 0;
    const stat = (idx: number[]) => {
      const has0 = idx.includes(0);
      if (!has0) {
        abstentions++;
        return null;
      }
      return idx.reduce((s, i) => s + values[i], 0) / idx.length;
    };
    const r = bootstrapStat(stat, 8, { seed: 42, iterations: 500 })!;
    expect(r.usableDraws).toBe(316);
    expect(abstentions).toBe(500 - 316);
    expect(r.iterations).toBe(500);
    expect(r.point).toBe(4.5);
    expect(r.low).toBeCloseTo(2.734375, 12);
    expect(r.high).toBe(5.5);
  });

  test("a single usable draw is a point wearing an interval's clothes → null", () => {
    let calls = 0;
    const r = bootstrapStat(
      () => {
        calls++;
        return calls <= 2 ? 3.14 : null;
      },
      8,
      { iterations: 3 }
    );
    expect(r).toBeNull();
    expect(calls).toBe(4);
  });

  test("a missing (null) point estimate → null", () => {
    expect(bootstrapStat(() => null, 8, { iterations: 100 })).toBeNull();
    expect(
      bootstrapStat(() => Number.NaN, 8, { iterations: 100 })
    ).toBeNull();
  });

  test("guards: non-function stat, bad n (7, non-integer, over the ceiling) → null", () => {
    expect(bootstrapStat(null as unknown as (i: number[]) => number, 8)).toBeNull();
    expect(bootstrapStat((i) => median(i.map((x) => values[x])), 7)).toBeNull();
    expect(bootstrapStat((i) => median(i.map((x) => values[x])), 8.5)).toBeNull();
    expect(bootstrapStat((i) => median(i.map((x) => values[x])), 100001)).toBeNull();
  });

  test("bootstrapCi IS bootstrapStat with the kernel's mean — the same stream, the same numbers", () => {

    const A = [10, 12, 14, 16, 18, 20, 22, 24];
    const viaCallback = bootstrapStat((idx) => mean(idx.map((i) => A[i])), 8, { seed: 42 })!;
    expect(viaCallback.point).toBe(17);
    expect(viaCallback.low).toBe(14);
    expect(viaCallback.high).toBe(20.25);
  });
});

describe("T5.8 — bootstrapMasterConsensusCi (the consensus interval over master votes)", () => {
  test("identical votes → every draw is the same crowd → the interval collapses onto the consensus exactly", () => {

    const ci = bootstrapMasterConsensusCi(
      [
        { score: 70, weight: 1 },
        { score: 70, weight: 2 },
        { score: 70, weight: 1.5 },
      ],
      0.8,
      50,
    );
    expect(ci).not.toBeNull();
    expect(ci!.point).toBe(66);
    expect(ci!.low).toBe(66);
    expect(ci!.high).toBe(66);
    expect(ci!.votes).toBe(3);
  });

  test("thin crowd honesty: fewer than 2 usable votes → null (BOOTSTRAP_MASTER_VOTES_MIN_N)", () => {
    expect(BOOTSTRAP_MASTER_VOTES_MIN_N).toBe(2);
    expect(
      bootstrapMasterConsensusCi([{ score: 70, weight: 1 }], 0.8, 50),
    ).toBeNull();
    expect(bootstrapMasterConsensusCi([], 0.8, 50)).toBeNull();
  });

  test("junk inputs are rejected honestly (bad shrinkWeight, non-finite prior, non-positive weights)", () => {
    const votes = [
      { score: 70, weight: 1 },
      { score: 50, weight: 1 },
    ];
    expect(bootstrapMasterConsensusCi(votes, 1.5, 50)).toBeNull();
    expect(bootstrapMasterConsensusCi(votes, 0.8, NaN)).toBeNull();
    expect(
      bootstrapMasterConsensusCi(
        [
          { score: 70, weight: 0 },
          { score: 50, weight: 0 },
        ],
        0.8,
        50,
      ),
    ).toBeNull();
  });

  test("a real spread → low ≤ point ≤ high, the interval is non-degenerate, and the seeded draw is exactly reproducible", () => {
    const votes = [
      { score: 82, weight: 1.2 },
      { score: 64, weight: 0.8 },
      { score: 55, weight: 1 },
      { score: 71, weight: 1.5 },
      { score: 48, weight: 0.9 },
    ];
    const a = bootstrapMasterConsensusCi(votes, 0.75, 50);
    expect(a).not.toBeNull();
    expect(a!.low).toBeLessThanOrEqual(a!.point);
    expect(a!.point).toBeLessThanOrEqual(a!.high);
    expect(a!.low).toBeLessThan(a!.high);
    expect(a!.votes).toBe(5);

    const b = bootstrapMasterConsensusCi(votes, 0.75, 50);
    expect(b).toEqual(a);
  });

  test("the point estimate equals the caller's own consensus arithmetic (evidence-weighted mean, then shrinkage)", () => {

    const votes = [
      { score: 82, weight: 1.2 },
      { score: 64, weight: 0.8 },
      { score: 55, weight: 1 },
      { score: 71, weight: 1.5 },
      { score: 48, weight: 0.9 },
    ];
    const ci = bootstrapMasterConsensusCi(votes, 0.75, 50);
    expect(ci).not.toBeNull();
    const raw = 354.3 / 5.4;
    expect(ci!.point).toBeCloseTo(0.75 * raw + 0.25 * 50, 9);
  });
});
