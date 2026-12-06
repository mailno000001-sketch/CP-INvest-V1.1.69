import { describe, expect, test } from "bun:test";
import { BENFORD_EXPECTED_SHARES, benfordAnalysis } from "../../src/lib/engine/benford";

describe("BENFORD_EXPECTED_SHARES — the law itself, pinned", () => {
  test("nine strictly decreasing shares log10(1 + 1/d) that sum to 1", () => {
    expect(BENFORD_EXPECTED_SHARES.length).toBe(9);

    expect(BENFORD_EXPECTED_SHARES[0]).toBeCloseTo(0.3010299956639812, 15);
    expect(BENFORD_EXPECTED_SHARES[1]).toBeCloseTo(0.17609125905568124, 15);
    expect(BENFORD_EXPECTED_SHARES[8]).toBeCloseTo(0.04575749056067514, 15);

    const sum = BENFORD_EXPECTED_SHARES.reduce((a, b) => a + b, 0);
    expect(sum).toBeCloseTo(1, 12);
    for (let d = 1; d < 9; d++) {
      expect(BENFORD_EXPECTED_SHARES[d]).toBeLessThan(BENFORD_EXPECTED_SHARES[d - 1]);
    }
  });
});

describe("benfordAnalysis — the log10-uniform synthetic (Benford's own distribution)", () => {
  test("300 points 10^(3i/N): hand-derived counts, shares ≈ the law, χ² < 1 → consistent", () => {

    const values = Array.from({ length: 300 }, (_, i) => Math.pow(10, (3 * i) / 300));
    const r = benfordAnalysis(values);
    expect(r.n).toBe(300);
    expect(r.skipped).toBe(0);
    expect(r.digitCounts).toEqual([93, 51, 39, 27, 24, 21, 18, 15, 12]);
    expect(r.digitShares).toEqual([0.31, 0.17, 0.13, 0.09, 0.08, 0.07, 0.06, 0.05, 0.04]);
    expect(r.expectedShares).toEqual([...BENFORD_EXPECTED_SHARES]);
    for (let d = 0; d < 9; d++) {
      expect(Math.abs(r.digitShares[d] - BENFORD_EXPECTED_SHARES[d])).toBeLessThan(1e-2);
    }

    const counts = [93, 51, 39, 27, 24, 21, 18, 15, 12];
    let chiSq = 0;
    for (let d = 0; d < 9; d++) {
      const expected = 300 * BENFORD_EXPECTED_SHARES[d];
      chiSq += ((counts[d] - expected) * (counts[d] - expected)) / expected;
    }
    expect(r.chiSq).not.toBeNull();
    expect(r.chiSq!).toBeCloseTo(chiSq, 9);
    expect(r.chiSq!).toBeCloseTo(0.6430155207490136, 9);
    expect(r.chiSq!).toBeLessThan(1);
    expect(r.chiSqCrit5).toBe(15.507);
    expect(r.madAbs).not.toBeNull();
    expect(r.madAbs!).toBeLessThan(0.005);
    expect(r.maxAbsDevShare).not.toBeNull();
    expect(r.maxAbsDevShare!).toBeCloseTo(0.0089700043360188, 12);
    expect(r.verdict).toBe("benford-consistent");
    expect(r.note).toContain("300");
  });
});

describe("benfordAnalysis — the uniform synthetic (uniform DEVIATES from Benford)", () => {
  test("integers 10..99: 10 per digit, χ² re-derived from 90·P(d) arithmetic → suspect", () => {

    const values = Array.from({ length: 90 }, (_, i) => i + 10);
    const r = benfordAnalysis(values);
    expect(r.n).toBe(90);
    expect(r.skipped).toBe(0);
    expect(r.digitCounts).toEqual([10, 10, 10, 10, 10, 10, 10, 10, 10]);
    expect(r.digitShares).toEqual(Array.from({ length: 9 }, () => round6(10 / 90)));

    let chiSq = 0;
    for (let d = 0; d < 9; d++) {
      const expected = 90 * BENFORD_EXPECTED_SHARES[d];
      chiSq += ((10 - expected) * (10 - expected)) / expected;
    }
    expect(chiSq).toBeCloseTo(36.152846362096206, 9);
    expect(r.chiSq).not.toBeNull();
    expect(r.chiSq!).toBeCloseTo(chiSq, 6);
    expect(r.chiSq!).toBeGreaterThan(15.507);
    expect(r.chiSqCrit5).toBe(15.507);
    expect(r.madAbs).not.toBeNull();
    expect(r.madAbs!).toBeGreaterThan(0.05);
    expect(r.verdict).toBe("benford-suspect");
  });
});

describe("benfordAnalysis — the honest abstention", () => {
  test("[1, 2, 3, 4]: 4 figures < minN 30 → insufficient-data, every statistic null", () => {
    const r = benfordAnalysis([1, 2, 3, 4]);
    expect(r.n).toBe(4);
    expect(r.skipped).toBe(0);
    expect(r.digitCounts).toEqual([1, 1, 1, 1, 0, 0, 0, 0, 0]);
    expect(r.digitShares).toEqual([0.25, 0.25, 0.25, 0.25, 0, 0, 0, 0, 0]);
    expect(r.verdict).toBe("insufficient-data");
    expect(r.chiSq).toBeNull();
    expect(r.chiSqCrit5).toBeNull();
    expect(r.madAbs).toBeNull();
    expect(r.maxAbsDevShare).toBeNull();
    expect(r.note).toContain("abstains");
  });

  test("minN override: the same 4 figures at minN 4 become testable (χ² re-derived)", () => {

    const r = benfordAnalysis([1, 2, 3, 4], { minN: 4 });
    const counts = [1, 1, 1, 1, 0, 0, 0, 0, 0];
    let chiSq = 0;
    for (let d = 0; d < 9; d++) {
      const expected = 4 * BENFORD_EXPECTED_SHARES[d];
      chiSq += ((counts[d] - expected) * (counts[d] - expected)) / expected;
    }
    expect(chiSq).toBeCloseTo(2.83089390508055, 9);
    expect(r.chiSq).not.toBeNull();
    expect(r.chiSq!).toBeCloseTo(chiSq, 9);
    expect(r.verdict).toBe("benford-consistent");
  });

  test("an empty array is the purest abstention", () => {
    const r = benfordAnalysis([]);
    expect(r.n).toBe(0);
    expect(r.skipped).toBe(0);
    expect(r.digitCounts).toEqual([0, 0, 0, 0, 0, 0, 0, 0, 0]);
    expect(r.digitShares).toEqual([0, 0, 0, 0, 0, 0, 0, 0, 0]);
    expect(r.verdict).toBe("insufficient-data");
    expect(r.chiSq).toBeNull();
  });
});

describe("benfordAnalysis — the skip filter and the sign", () => {
  test("zeros and sub-cent dust are skipped: [0, −0.005, 123, 456] → n 2, skipped 2", () => {

    const r = benfordAnalysis([0, -0.005, 123, 456]);
    expect(r.n).toBe(2);
    expect(r.skipped).toBe(2);
    expect(r.digitCounts).toEqual([1, 0, 0, 1, 0, 0, 0, 0, 0]);
    expect(r.verdict).toBe("insufficient-data");
  });

  test("the boundary: |v| = 0.01 exactly is USABLE (digit 1); 0.009999 is dust", () => {
    const r = benfordAnalysis([0.01, 0.009999, -0.01, 0.02]);
    expect(r.n).toBe(3);
    expect(r.skipped).toBe(1);
    expect(r.digitCounts).toEqual([2, 1, 0, 0, 0, 0, 0, 0, 0]);
  });

  test("non-finite junk (NaN, ±Infinity) is skipped, never propagated", () => {
    const r = benfordAnalysis([
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
      0.009,
      -0.0099,
      12,
      345,
    ]);
    expect(r.n).toBe(2);
    expect(r.skipped).toBe(5);
    expect(r.digitCounts).toEqual([1, 0, 1, 0, 0, 0, 0, 0, 0]);
  });

  test("negative-heavy set: the leading digit of |v| (sign is not a skip reason)", () => {

    const r = benfordAnalysis([-123, -456, 789]);
    expect(r.n).toBe(3);
    expect(r.skipped).toBe(0);
    expect(r.digitCounts).toEqual([1, 0, 0, 1, 0, 0, 1, 0, 0]);
  });

  test("full sign-blindness: the negated synthetic reproduces the positive result exactly", () => {
    const pos = Array.from({ length: 300 }, (_, i) => Math.pow(10, (3 * i) / 300));
    const neg = pos.map((v) => -v);
    expect(benfordAnalysis(neg)).toEqual(benfordAnalysis(pos));
    expect(benfordAnalysis(neg).verdict).toBe("benford-consistent");
  });
});

describe("benfordAnalysis — never throws (the defensive contract)", () => {
  test("hostile inputs abstain instead of throwing", () => {
    const none = benfordAnalysis(null as unknown as number[]);
    expect(none.verdict).toBe("insufficient-data");
    expect(none.n).toBe(0);

    expect(benfordAnalysis([1, 2, 3], { minN: Number.NaN }).verdict).toBe("insufficient-data");

    const frac = benfordAnalysis([1, 2, 3], { minN: 2.5 });
    expect(frac.n).toBe(3);
    expect(frac.chiSq).not.toBeNull();
  });
});

describe("benfordAnalysis — determinism (same input, same output)", () => {
  test("a mixed array run twice deep-equals, statistics and note included", () => {

    const mixed: number[] = [
      123, -456.789, 0, 0.005, Number.NaN, 1e6, -2.5e-3, 78901234, 0.01, -99,
      5, 5000, 0.5, 7e7, -3, Number.POSITIVE_INFINITY,
      ...Array.from({ length: 30 }, (_, i) => Math.pow(10, (3 * i) / 30)),
    ];
    const a = benfordAnalysis(mixed);
    const b = benfordAnalysis(mixed);
    expect(a).toEqual(b);
    expect(a.n).toBe(41);
    expect(a.skipped).toBe(5);
    expect(a.chiSq).not.toBeNull();
    expect(a.note.length).toBeGreaterThan(0);
  });
});

function round6(x: number): number {
  return Math.round(x * 1e6) / 1e6;
}

describe("benfordAnalysis — the two-basis verdict (χ² at n ≥ 110, null-calibrated MAD below)", () => {
  const logUniform = (N: number) => Array.from({ length: N }, (_, i) => Math.pow(10, (3 * i) / N));

  test("the basis flips exactly at Cochran's n = 110 line — both sides consistent on log-uniform data", () => {
    const below = benfordAnalysis(logUniform(109));
    expect(below.n).toBe(109);
    expect(below.verdictBasis).toBe("mad-null-95");
    expect(below.verdict).toBe("benford-consistent");
    expect(below.chiSq).not.toBeNull();

    const at = benfordAnalysis(logUniform(110));
    expect(at.n).toBe(110);
    expect(at.verdictBasis).toBe("chi-square");
    expect(at.verdict).toBe("benford-consistent");
  });

  test("the null-calibrated rail protects honest small-n books: the bank-shape case (χ² 5.65, MAD 0.029, n = 44) stays consistent", () => {

    const r = benfordAnalysis(logUniform(44));
    expect(r.n).toBe(44);
    expect(r.verdictBasis).toBe("mad-null-95");
    expect(r.verdict).toBe("benford-consistent");
    expect(r.madAbs!).toBeLessThanOrEqual(0.3355 / Math.sqrt(44));
  });

  test("the all-digit-1 narrow band at n = 45 trips the MAD rail (0.1553 > 0.0500) — suspect, χ² reported", () => {
    const r = benfordAnalysis(Array.from({ length: 45 }, (_, i) => 101 + i));
    expect(r.n).toBe(45);
    expect(r.verdict).toBe("benford-suspect");
    expect(r.verdictBasis).toBe("mad-null-95");
    expect(r.madAbs!).toBeCloseTo(0.1553, 4);
    expect(r.madAbs!).toBeGreaterThan(0.3355 / Math.sqrt(45));
    expect(r.chiSq).not.toBeNull();
    expect(r.note).toContain("0.3355/√n");
  });

  test("the rail's derivation is pinned: μ = 0.2348/√n and the 95% rail 0.3355/√n from the Benford shares themselves", () => {

    const S1 = BENFORD_EXPECTED_SHARES.reduce((s, p) => s + Math.sqrt(p * (1 - p)), 0);
    const S2 = Math.sqrt(1 - BENFORD_EXPECTED_SHARES.reduce((s, p) => s + p * p, 0));
    const rail = Math.sqrt(2 / Math.PI) * S1 / 9 + 1.645 * (Math.sqrt(1 - 2 / Math.PI) * S2 / 9);
    expect(S1).toBeCloseTo(2.649035, 5);
    expect(S2).toBeCloseTo(0.913535, 5);
    expect(rail).toBeCloseTo(0.3355, 3);

    expect((0.3355 / Math.sqrt(498))).toBeCloseTo(0.015, 3);
  });
});
