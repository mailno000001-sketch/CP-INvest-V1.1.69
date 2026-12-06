import { describe, expect, test } from "bun:test";
import { dieboldMariano, DM_MIN_SAMPLES } from "../../src/lib/engine/diebold-mariano";

describe("diebold-mariano — the degenerate and floor cases", () => {
  test("DM_MIN_SAMPLES is 10 (the HAC double-digit floor)", () => {
    expect(DM_MIN_SAMPLES).toBe(10);
  });

  test("identical losses → d ≡ 0: dmStat 0, p 1, NO_SIGNIFICANT_DIFFERENCE, the degeneracy named", () => {
    const rows = Array.from({ length: 25 }, (_, i) => ({ lossA: 3 + (i % 5), lossB: 3 + (i % 5) }));
    const r = dieboldMariano(rows)!;
    expect(r.n).toBe(25);
    expect(r.meanDiff).toBe(0);
    expect(r.dmStat).toBe(0);
    expect(r.pValue).toBe(1);
    expect(r.verdict).toBe("NO_SIGNIFICANT_DIFFERENCE");
    expect(r.note).toContain("identical losses");
    expect(r.note).toContain("never a guessed significance");
  });

  test("n = 9 → null; a junk explicit maxLag → null", () => {
    expect(dieboldMariano(Array.from({ length: 9 }, (_, i) => ({ lossA: i, lossB: i + 1 })))).toBeNull();
    const rows = Array.from({ length: 20 }, (_, i) => ({ lossA: i, lossB: i + 2 }));
    expect(dieboldMariano(rows, 0)).toBeNull();
    expect(dieboldMariano(rows, Number.NaN)).toBeNull();
  });

  test("missing legs are dropped PAIRWISE and named: 14 rows with 4 null legs → n = 10 fits; 13 → null", () => {
    const mk = (junk: number) =>
      Array.from({ length: 14 }, (_, i) =>
        i < junk ? { lossA: 5 + i, lossB: null } : { lossA: 5 + i, lossB: 4 + i },
      );
    const with10 = dieboldMariano(mk(4))!;
    expect(with10.n).toBe(10);
    expect(with10.note).toContain("4 pairs dropped for a missing loss leg");
    expect(dieboldMariano(mk(4).slice(0, 13))).toBeNull();
  });

  test("empty / non-array input → null, never a throw", () => {
    expect(dieboldMariano([])).toBeNull();
    expect(dieboldMariano(undefined as never)).toBeNull();
  });
});

describe("diebold-mariano — the verdict math (sign convention d = A − B)", () => {
  test("A strictly half of B's losses at large n → A_BETTER, p ≈ 0, the hand-computed mean difference", () => {

    const rows = Array.from({ length: 100 }, (_, i) => {
      const b = 10 + (i % 7) * 0.9;
      return { lossA: b / 2, lossB: b };
    });
    const r = dieboldMariano(rows)!;
    expect(r.n).toBe(100);
    expect(r.meanDiff).toBeLessThan(0);

    const expectedMean = -rows.reduce((s, x) => s + x.lossB, 0) / 100 / 2;
    expect(r.meanDiff).toBeCloseTo(expectedMean, 12);
    expect(r.dmStat).toBeLessThan(-20);

    expect(r.pValue).toBeGreaterThan(0);
    expect(r.pValue).toBeLessThan(1e-90);
    expect(r.verdict).toBe("A_BETTER");
    expect(r.note).toContain("A is the better forecaster");
    expect(r.note).toContain("Student-t(n−1) HLN convention");
    expect(r.note).toContain("Harvey–Leybourne–Newbold small-sample correction");
  });

  test("reversed (B half of A) → B_BETTER — the sign convention is symmetric", () => {
    const rows = Array.from({ length: 100 }, (_, i) => {
      const b = 10 + (i % 7) * 0.9;
      return { lossA: b, lossB: b / 2 };
    });
    const r = dieboldMariano(rows)!;
    expect(r.meanDiff).toBeGreaterThan(0);
    expect(r.verdict).toBe("B_BETTER");
    expect(r.note).toContain("B is the better forecaster");
  });

  test("a small gap at a small sample → NO_SIGNIFICANT_DIFFERENCE (noise, not verdict)", () => {

    const rows = Array.from({ length: 40 }, (_, i) => ({
      lossA: 5.02 + 0.5 * (Math.floor(i / 5) % 2 === 0 ? 1 : -1),
      lossB: 5,
    }));
    const r = dieboldMariano(rows)!;
    expect(r.meanDiff).toBeCloseTo(0.02, 10);
    expect(r.verdict).toBe("NO_SIGNIFICANT_DIFFERENCE");
    expect(r.pValue).toBeGreaterThan(0.05);
    expect(r.dmStat).toBeLessThan(1);
    expect(r.note).toContain("not distinguishable from zero");
  });

  test("the anti-persistent rail: a strictly alternating differential collapses the Bartlett long-run variance → honest NO_SIG with the rail NAMED", () => {

    const rows = Array.from({ length: 40 }, (_, i) => ({
      lossA: 5.02 + (i % 2 === 0 ? 0.02 : -0.02),
      lossB: 5,
    }));
    const r = dieboldMariano(rows)!;
    expect(r.n).toBe(40);
    expect(r.meanDiff).toBeCloseTo(0.02, 12);
    expect(r.dmStat).toBe(0);
    expect(r.pValue).toBe(1);
    expect(r.verdict).toBe("NO_SIGNIFICANT_DIFFERENCE");
    expect(r.note).toContain("long-run variance");
    expect(r.note).toContain("collapsed");
    expect(r.note).toContain("never a guessed significance");
  });
});

describe("diebold-mariano — the zero-variance degenerate (spec-pinned)", () => {
  test("constant d = −1 (zero variance, nonzero mean) → NO_SIGNIFICANT_DIFFERENCE, dmStat 0, p 1, named", () => {
    const rows = Array.from({ length: 20 }, () => ({ lossA: 3, lossB: 4 }));
    const r = dieboldMariano(rows)!;
    expect(r.n).toBe(20);
    expect(r.meanDiff).toBe(-1);
    expect(r.dmStat).toBe(0);
    expect(r.pValue).toBe(1);
    expect(r.verdict).toBe("NO_SIGNIFICANT_DIFFERENCE");
    expect(r.note).toContain("zero variance");
    expect(r.note).toContain("degenerate");
  });
});

describe("diebold-mariano — the lag parameter (the HAC kernel depth)", () => {

  const rows = Array.from({ length: 100 }, (_, i) => ({
    lossA: 5.12 + 0.3 * (Math.floor(i / 10) % 2 === 0 ? 1 : -1),
    lossB: 5,
  }));

  test("maxLag is respected: |DM(8)| < |DM(1)| and p(8) > p(1) on the positively autocorrelated differential", () => {
    const lag1 = dieboldMariano(rows, 1)!;
    const lag8 = dieboldMariano(rows, 8)!;
    expect(lag1.meanDiff).toBeCloseTo(0.12, 10);
    expect(lag8.meanDiff).toBeCloseTo(0.12, 10);
    expect(lag1.verdict).toBe("B_BETTER");
    expect(lag8.verdict).toBe("B_BETTER");
    expect(Math.abs(lag8.dmStat)).toBeLessThan(Math.abs(lag1.dmStat));

    expect(lag8.dmStat).toBeCloseTo(2.007113169677771, 6);
    expect(lag1.dmStat).toBeCloseTo(2.9664793948382697, 6);
    expect(lag8.pValue).toBeGreaterThan(lag1.pValue);
    expect(lag1.pValue).toBeGreaterThan(0.001);
    expect(lag8.pValue).toBeGreaterThan(0.01);
  });

  test("the Harvey–Leybourne–Newbold horizon: h=12 shrinks |DM*| by exactly √(78.32/99) and widens p — strictly conservative; junk horizon → null", () => {
    const h1 = dieboldMariano(rows, 1, 1)!;
    const h12 = dieboldMariano(rows, 1, 12)!;

    expect(h1.dmStat).toBeCloseTo(2.9664793948382697, 6);
    expect(h12.dmStat).toBeCloseTo(2.9664793948382697 * Math.sqrt(78.32 / 99), 6);
    expect(h12.dmStat).toBeCloseTo(2.6385181, 6);
    expect(Math.abs(h12.dmStat)).toBeLessThan(Math.abs(h1.dmStat));
    expect(h12.pValue).toBeGreaterThan(h1.pValue);
    expect(h12.meanDiff).toBeCloseTo(0.12, 10);
    expect(h12.note).toContain("horizon h = 12");

    expect(dieboldMariano(rows, 1, 0)).toBeNull();
    expect(dieboldMariano(rows, 1, 0.5)).toBeNull();
    expect(dieboldMariano(rows, 1, Number.NaN)).toBeNull();
  });
});
