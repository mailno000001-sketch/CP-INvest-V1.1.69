import { describe, expect, test } from "bun:test";
import { sprtBernoulli, SPRT_ALPHA_DEFAULT, SPRT_BETA_DEFAULT, SPRT_MIN_N } from "../../src/lib/engine/sprt-monitor";

const LN18 = Math.log(18);
const LN_2_19 = Math.log(2 / 19);
const LN_3_4 = Math.log(0.75);
const LN_11_8 = Math.log(1.375);

describe("SPRT — the pinned constants", () => {
  test("α = 0.05 (the 5% discipline), β = 0.10 (the QC asymmetry), floor 5", () => {
    expect(SPRT_ALPHA_DEFAULT).toBe(0.05);
    expect(SPRT_BETA_DEFAULT).toBe(0.10);
    expect(SPRT_MIN_N).toBe(5);
  });
});

describe("SPRT — hand-derived full math (p0=0.6, p1=0.45, α=0.05, β=0.10)", () => {
  test("boundaries: upper = ln(0.90/0.05) = ln 18 = 2.8903717578961645; lower = ln(0.10/0.95) = −2.2512917986064953", () => {

    const r = sprtBernoulli([1], 0.6, 0.45)!;
    expect(r.upperBoundary).toBeCloseTo(LN18, 15);
    expect(r.upperBoundary).toBeCloseTo(2.8903717578961645, 15);
    expect(r.lowerBoundary).toBeCloseTo(LN_2_19, 15);
    expect(r.lowerBoundary).toBeCloseTo(-2.2512917986064953, 15);
  });

  test("ten straight hits: LLR = 10·ln(0.45/0.6) = 10·ln(3/4) = −2.8768207245 ≤ lower → ACCEPT_H0", () => {

    const r = sprtBernoulli([1, 1, 1, 1, 1, 1, 1, 1, 1, 1], 0.6, 0.45)!;
    expect(r.state).toBe("ACCEPT_H0");
    expect(r.n).toBe(10);
    expect(r.hits).toBe(10);
    expect(r.logLikelihoodRatio).toBeCloseTo(10 * LN_3_4, 12);
    expect(r.logLikelihoodRatio).toBeCloseTo(-2.876820724517809, 12);
    expect(r.logLikelihoodRatio).toBeLessThanOrEqual(r.lowerBoundary);
    expect(r.note).toContain("stands down");
  });

  test("ten straight misses: LLR = 10·ln(0.55/0.40) = 10·ln(11/8) = 3.1845373112 ≥ upper → REJECT_H0", () => {

    const r = sprtBernoulli([0, 0, 0, 0, 0, 0, 0, 0, 0, 0], 0.6, 0.45)!;
    expect(r.state).toBe("REJECT_H0");
    expect(r.n).toBe(10);
    expect(r.hits).toBe(0);
    expect(r.logLikelihoodRatio).toBeCloseTo(10 * LN_11_8, 12);
    expect(r.logLikelihoodRatio).toBeCloseTo(3.184537311185346, 12);
    expect(r.logLikelihoodRatio).toBeGreaterThanOrEqual(r.upperBoundary);
    expect(r.note).toContain("Sound the alarm");
  });

  test("the mixed sequence [1,0,1,1,0,1,0,1,1,1]: 7 hits + 3 misses → LLR = −1.0584133138 → CONTINUE", () => {

    const r = sprtBernoulli([1, 0, 1, 1, 0, 1, 0, 1, 1, 1], 0.6, 0.45)!;
    expect(r.state).toBe("CONTINUE");
    expect(r.n).toBe(10);
    expect(r.hits).toBe(7);
    expect(r.logLikelihoodRatio).toBeCloseTo(7 * LN_3_4 + 3 * LN_11_8, 12);
    expect(r.logLikelihoodRatio).toBeCloseTo(-1.0584133138068625, 12);
    expect(r.note).toContain("keep collecting");
  });

  test("nulls are SKIPPED (never misses): 7 hits + 3 nulls → LLR = 7·ln(3/4) = −2.0137745072 → CONTINUE, n = 7", () => {

    const r = sprtBernoulli([1, null, 1, null, null, 1, 1, 1, 1, 1], 0.6, 0.45)!;
    expect(r.n).toBe(7);
    expect(r.hits).toBe(7);
    expect(r.logLikelihoodRatio).toBeCloseTo(7 * LN_3_4, 12);
    expect(r.logLikelihoodRatio).toBeCloseTo(-2.0137745071624663, 12);
    expect(r.state).toBe("CONTINUE");
    expect(r.note).toContain("3 null observations skipped");
  });

  test("the near-boundary crossings pin the ≥/≤ convention from both sides", () => {

    const seven = sprtBernoulli([1, 1, 1, 1, 1, 1, 1], 0.6, 0.45)!;
    expect(seven.state).toBe("CONTINUE");
    expect(seven.logLikelihoodRatio).toBeCloseTo(-2.0137745071624663, 12);
    const eight = sprtBernoulli([1, 1, 1, 1, 1, 1, 1, 1], 0.6, 0.45)!;
    expect(eight.state).toBe("ACCEPT_H0");
    expect(eight.logLikelihoodRatio).toBeCloseTo(8 * LN_3_4, 12);
    expect(eight.logLikelihoodRatio).toBeCloseTo(-2.3014565796142472, 12);

    const nineMiss = sprtBernoulli([0, 0, 0, 0, 0, 0, 0, 0, 0], 0.6, 0.45)!;
    expect(nineMiss.state).toBe("CONTINUE");
    expect(nineMiss.logLikelihoodRatio).toBeCloseTo(9 * LN_11_8, 12);
    expect(nineMiss.logLikelihoodRatio).toBeCloseTo(2.8660835800668112, 12);
    const tenMiss = sprtBernoulli([0, 0, 0, 0, 0, 0, 0, 0, 0, 0], 0.6, 0.45)!;
    expect(tenMiss.state).toBe("REJECT_H0");
  });
});

describe("SPRT — the ≥ 5 non-null floor (never a verdict below it)", () => {
  test("n = 4 all misses → CONTINUE with n disclosed (the raw LLR 1.2738 is nowhere near a boundary here)", () => {

    const r = sprtBernoulli([0, 0, 0, 0], 0.6, 0.45)!;
    expect(r.state).toBe("CONTINUE");
    expect(r.n).toBe(4);
    expect(r.logLikelihoodRatio).toBeCloseTo(4 * LN_11_8, 12);
    expect(r.note).toContain("SPRT_MIN_N=5");
    expect(r.note).toContain("n=4");
  });

  test("a boundary CROSSED below the floor is SUPPRESSED and disclosed (never silent)", () => {

    const r = sprtBernoulli([0, 0, 0], 0.8, 0.2)!;
    expect(r.state).toBe("CONTINUE");
    expect(r.n).toBe(3);
    expect(r.logLikelihoodRatio).toBeCloseTo(3 * Math.log(4), 12);
    expect(r.logLikelihoodRatio).toBeCloseTo(4.1588830833596715, 12);
    expect(r.note).toContain("SUPPRESSED");
    expect(r.note).toContain("CONTINUE");

    const five = sprtBernoulli([0, 0, 0, 0, 0], 0.8, 0.2)!;
    expect(five.state).toBe("REJECT_H0");
    expect(five.n).toBe(5);
  });
});

describe("SPRT — custom error budgets", () => {
  test("α = 0.01, β = 0.05: upper = ln(0.95/0.01) = ln 95 = 4.5538768916, lower = ln(0.05/0.99) = ln(5/99) = −2.9856819377", () => {

    const r = sprtBernoulli([0, 0, 0, 0, 0, 0, 0, 0, 0, 0], 0.6, 0.45, 0.01, 0.05)!;
    expect(r.upperBoundary).toBeCloseTo(Math.log(95), 15);
    expect(r.upperBoundary).toBeCloseTo(4.5538768916005408, 12);
    expect(r.lowerBoundary).toBeCloseTo(Math.log(5 / 99), 15);
    expect(r.lowerBoundary).toBeCloseTo(-2.9856819377004897, 12);
    expect(r.state).toBe("CONTINUE");
    expect(r.note).toContain("α=0.01");
    expect(r.note).toContain("β=0.05");
  });
});

describe("SPRT — the degradation direction and null-honesty", () => {
  test("p1 ≥ p0 → null (the spec's own hand vectors pin p0 = 0.6 > p1 = 0.45; the monitor watches for DEGRADATION)", () => {
    expect(sprtBernoulli([1, 0, 1, 0, 1], 0.6, 0.6)).toBeNull();
    expect(sprtBernoulli([1, 0, 1, 0, 1], 0.45, 0.6)).toBeNull();
  });

  test("junk rates and budgets → null (never silently repaired)", () => {
    expect(sprtBernoulli([1, 0, 1, 0, 1], 0, 0.45)).toBeNull();
    expect(sprtBernoulli([1, 0, 1, 0, 1], 1, 0.45)).toBeNull();
    expect(sprtBernoulli([1, 0, 1, 0, 1], 0.6, 0)).toBeNull();
    expect(sprtBernoulli([1, 0, 1, 0, 1], 0.6, 1)).toBeNull();
    expect(sprtBernoulli([1, 0, 1, 0, 1], -0.6, 0.45)).toBeNull();
    expect(sprtBernoulli([1, 0, 1, 0, 1], Number.NaN, 0.45)).toBeNull();
    expect(sprtBernoulli([1, 0, 1, 0, 1], 0.6, Number.POSITIVE_INFINITY)).toBeNull();
    expect(sprtBernoulli([1, 0, 1, 0, 1], 0.6, 0.45, 0)).toBeNull();
    expect(sprtBernoulli([1, 0, 1, 0, 1], 0.6, 0.45, 1)).toBeNull();
    expect(sprtBernoulli([1, 0, 1, 0, 1], 0.6, 0.45, Number.NaN)).toBeNull();
    expect(sprtBernoulli([1, 0, 1, 0, 1], 0.6, 0.45, 0.05, 0)).toBeNull();
    expect(sprtBernoulli([1, 0, 1, 0, 1], 0.6, 0.45, 0.05, 1.5)).toBeNull();
    expect(sprtBernoulli([1, 0, 1, 0, 1], 0.6, 0.45, 0.05, Number.NaN)).toBeNull();
  });

  test("junk hit elements → null; non-array input → null", () => {
    expect(sprtBernoulli([2, 0, 1, 0, 1] as unknown as Array<0 | 1 | null>, 0.6, 0.45)).toBeNull();
    expect(sprtBernoulli([-1, 0, 1, 0, 1] as unknown as Array<0 | 1 | null>, 0.6, 0.45)).toBeNull();
    expect(sprtBernoulli([0.5, 0, 1, 0, 1] as unknown as Array<0 | 1 | null>, 0.6, 0.45)).toBeNull();
    expect(sprtBernoulli(["1", 0, 1, 0, 1] as unknown as Array<0 | 1 | null>, 0.6, 0.45)).toBeNull();
    expect(sprtBernoulli([true, 0, 1, 0, 1] as unknown as Array<0 | 1 | null>, 0.6, 0.45)).toBeNull();
    expect(sprtBernoulli(null as unknown as Array<0 | 1 | null>, 0.6, 0.45)).toBeNull();
    expect(sprtBernoulli(undefined as unknown as Array<0 | 1 | null>, 0.6, 0.45)).toBeNull();
    expect(sprtBernoulli("10101" as unknown as Array<0 | 1 | null>, 0.6, 0.45)).toBeNull();
  });

  test("empty and all-null sequences → the honest CONTINUE at n = 0, LLR = 0", () => {

    const empty = sprtBernoulli([], 0.6, 0.45)!;
    expect(empty.state).toBe("CONTINUE");
    expect(empty.n).toBe(0);
    expect(empty.hits).toBe(0);
    expect(empty.logLikelihoodRatio).toBe(0);
    const allNull = sprtBernoulli([null, null, null], 0.6, 0.45)!;
    expect(allNull.state).toBe("CONTINUE");
    expect(allNull.n).toBe(0);
    expect(allNull.logLikelihoodRatio).toBe(0);
    expect(allNull.note).toContain("3 null observations skipped");
  });
});

describe("SPRT — determinism", () => {
  test("identical calls → identical results, byte-for-byte (no randomness anywhere)", () => {
    const seq: Array<0 | 1 | null> = [1, 0, 1, 1, 0, null, 1, 0, 0, 1, 1, 1];
    const a = sprtBernoulli(seq, 0.6, 0.45)!;
    const b = sprtBernoulli(seq, 0.6, 0.45)!;
    expect(a).toEqual(b);
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
  });
});
