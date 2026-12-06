import { describe, expect, test } from "bun:test";
import { computeSkillScore, grinoldFundamentalLaw, GRINOLD_MIN_BREADTH, normalCdf, SKILL_MIN_MATURED } from "../../src/lib/engine/skill-score";
import { CRPS_MIN_ROWS } from "../../src/lib/engine/prediction-accuracy";

describe("normalCdf — the Abramowitz–Stegun Φ (A&S 26.2.17, error < 7.5e-8)", () => {
  test("hand-checked against the exact standard-normal values", () => {
    expect(normalCdf(0)).toBeCloseTo(0.5, 8);
    expect(normalCdf(1)).toBeCloseTo(0.8413447460685429, 6);
    expect(normalCdf(-1)).toBeCloseTo(0.15865525393145707, 6);
    expect(normalCdf(1.25)).toBeCloseTo(0.8943502263331444, 6);
    expect(normalCdf(1.96)).toBeCloseTo(0.9750021048517795, 6);
    expect(normalCdf(-1.96)).toBeCloseTo(0.024997895148220435, 6);
  });

  test("symmetry Φ(−x) = 1 − Φ(x) holds exactly on the mirrored branch", () => {
    for (const x of [0.3, 1.25, 2.5]) {
      expect(normalCdf(-x) + normalCdf(x)).toBeCloseTo(1, 12);
    }
  });

  test("extreme/non-finite inputs are honest: Φ(+∞)→1, Φ(−∞)→0, never NaN leakage", () => {
    expect(normalCdf(Number.POSITIVE_INFINITY)).toBe(1);
    expect(normalCdf(Number.NEGATIVE_INFINITY)).toBe(0);
  });
});

describe("computeSkillScore — the honesty floor", () => {
  test("SKILL_MIN_MATURED is 5 (the floor the summary + audit pin)", () => {
    expect(SKILL_MIN_MATURED).toBe(5);
  });

  test("fewer than 5 banded matured rows → null (4 is a story, not evidence)", () => {
    const rows = Array.from({ length: 4 }, () => ({
      basePct: 10,
      bearPct: 2,
      bullPct: 18,
      realizedPct: 12,
      matured: true,
    }));
    expect(computeSkillScore(rows)).toBeNull();
  });

  test("empty / non-array input → null, never a throw", () => {
    expect(computeSkillScore([])).toBeNull();
    expect(computeSkillScore(undefined as never)).toBeNull();
  });

  test("immature rows are ignored (they carry no outcome to grade)", () => {
    const rows = [
      ...Array.from({ length: 5 }, () => ({ basePct: 10, bearPct: 2, bullPct: 18, realizedPct: 12, matured: true })),
      ...Array.from({ length: 7 }, () => ({ basePct: 10, bearPct: 2, bullPct: 18, realizedPct: 40, matured: false })),
    ];
    const r = computeSkillScore(rows)!;
    expect(r.n).toBe(5);
  });

  test("degenerate bands (bull ≤ bear) and missing legs are excluded, honestly", () => {
    const rows = [
      ...Array.from({ length: 4 }, () => ({ basePct: 10, bearPct: 2, bullPct: 18, realizedPct: 12, matured: true })),
      { basePct: 10, bearPct: 12, bullPct: 12, realizedPct: 12, matured: true },
      { basePct: 10, bearPct: 14, bullPct: 12, realizedPct: 12, matured: true },
      { basePct: null, bearPct: 2, bullPct: 18, realizedPct: 12, matured: true },
      { basePct: 10, bearPct: null, bullPct: 18, realizedPct: 12, matured: true },
      { basePct: 10, bearPct: 2, bullPct: 18, realizedPct: null, matured: true },
    ];
    expect(computeSkillScore(rows)).toBeNull();
  });
});

describe("computeSkillScore — hand-computed components", () => {
  test("the worked fixture: base 10 in a ±8 band, all up, all covered → Brier (Φ(1.25)−1)², coverage 1, sharpness 8, composite 94", () => {
    const rows = Array.from({ length: 5 }, () => ({
      basePct: 10,
      bearPct: 2,
      bullPct: 18,
      realizedPct: 12,
      matured: true,
    }));
    const r = computeSkillScore(rows)!;
    expect(r.n).toBe(5);
    const pUp = normalCdf(10 / 8);
    const expectedBrier = (pUp - 1) ** 2;
    expect(r.brierScore).toBeCloseTo(expectedBrier, 9);
    expect(r.brierScore).toBeCloseTo(0.0111619, 6);
    expect(r.bandCoverage).toBe(1);
    expect(r.sharpnessPct).toBe(8);

    expect(r.compositeSkill).toBe(94);
    expect(r.note).toContain("skill 94/100");
    expect(r.note).toContain("coin-flip scores 0.25");
  });

  test("the coin-flip fixture: base 0 in ±18 bands, 3 up 2 down, all covered → Brier exactly 0.25, composite 41", () => {
    const realized = [5, 6, 7, -5, -6];
    const rows = realized.map((realizedPct) => ({
      basePct: 0,
      bearPct: -18,
      bullPct: 18,
      realizedPct,
      matured: true,
    }));
    const r = computeSkillScore(rows)!;
    expect(r.brierScore).toBeCloseTo(0.25, 9);
    expect(r.bandCoverage).toBe(1);
    expect(r.sharpnessPct).toBe(18);

    expect(r.compositeSkill).toBe(41);
  });

  test("a mixed five-row fixture: hand-computed Brier 0.2453 · coverage 0.8 · sharpness 10 → composite 40", () => {
    const rows = [
      { basePct: 8, bearPct: -2, bullPct: 18, realizedPct: 9, matured: true },
      { basePct: -4, bearPct: -12, bullPct: 4, realizedPct: -9, matured: true },
      { basePct: 0, bearPct: -10, bullPct: 10, realizedPct: 6, matured: true },
      { basePct: 5, bearPct: -5, bullPct: 15, realizedPct: -7, matured: true },
      { basePct: 3, bearPct: -9, bullPct: 15, realizedPct: -9, matured: true },
    ];
    const r = computeSkillScore(rows)!;

    const expected =
      ((normalCdf(0.8) - 1) ** 2 + normalCdf(-0.5) ** 2 + 0.25 + normalCdf(0.5) ** 2 + normalCdf(0.25) ** 2) / 5;
    expect(r.brierScore).toBeCloseTo(expected, 9);
    expect(r.brierScore).toBeCloseTo(0.2453295, 6);
    expect(r.bandCoverage).toBeCloseTo(0.8, 12);
    expect(r.sharpnessPct).toBeCloseTo(10, 12);

    expect(r.compositeSkill).toBe(40);
  });

  test("an overconfident crowd that missed: Brier > 0.25 drives the composite to the 0 clamp", () => {
    const rows = Array.from({ length: 5 }, () => ({
      basePct: 40,
      bearPct: -8,
      bullPct: 24,
      realizedPct: -5,
      matured: true,
    }));
    const r = computeSkillScore(rows)!;
    expect(r.brierScore).toBeCloseTo(normalCdf(2.5) ** 2, 9);
    expect(r.compositeSkill).toBe(0);
  });

  test("the note names every component and the sample size (rendered verbatim by the UI)", () => {
    const r = computeSkillScore(Array.from({ length: 6 }, () => ({
      basePct: 10, bearPct: 2, bullPct: 18, realizedPct: 12, matured: true,
    })))!;
    expect(r.note).toContain("Brier");
    expect(r.note).toContain("band coverage");
    expect(r.note).toContain("band half-width");
    expect(r.note).toContain("over 6 matured calls");
  });
});

describe("computeSkillScore — v1.9.4 the CRPS 4th component (both paths pinned)", () => {
  const mkSym = (k: number) =>
    Array.from({ length: k }, (_, i) => ({
      basePct: 10,
      bearPct: 0,
      bullPct: 20,
      realizedPct: 6 + i,
      matured: true,
    }));

  test("CRPS PRESENT (n = 10 ≥ CRPS_MIN_ROWS): the renormalized composite 0.40/0.24/0.16/0.20, hand-computed → 72", () => {
    expect(CRPS_MIN_ROWS).toBe(10);
    const rows = mkSym(10);
    const r = computeSkillScore(rows)!;
    expect(r.n).toBe(10);

    const expectedBrier = (normalCdf(1) - 1) ** 2;
    expect(r.brierScore).toBeCloseTo(expectedBrier, 12);
    expect(r.brierScore).toBeCloseTo(0.0251714914, 9);
    expect(r.bandCoverage).toBe(1);
    expect(r.sharpnessPct).toBe(10);

    expect(r.crps).not.toBeNull();
    expect(r.crps!.n).toBe(10);
    expect(r.crps!.meanCrps).toBe(2.5);
    expect(r.crps!.skillScore).toBe(0);

    const expectedRaw = (1 - expectedBrier / 0.25) * 0.4 + 1 * 0.24 + (1 - 10 / 40) * 0.16 + 0 * 0.2;
    expect(r.compositeSkill).toBe(Math.round(100 * expectedRaw));
    expect(r.compositeSkill).toBe(72);
    expect(r.note).toContain("with CRPS");
    expect(r.note).toContain("CRPS skill 0.00");
    expect(r.note).toContain("0.40/0.24/0.16/0.20");
  });

  test("CRPS ABSENT (n = 6 < the 10-row floor): the EXACT legacy composite — 90, and the crps field is ABSENT", () => {
    const rows = mkSym(6);
    const r = computeSkillScore(rows)!;
    expect(r.n).toBe(6);

    const expectedBrier = (normalCdf(1) - 1) ** 2;
    const expectedRaw = (1 - expectedBrier / 0.25) * 0.5 + 1 * 0.3 + (1 - 10 / 40) * 0.2;
    expect(r.compositeSkill).toBe(Math.round(100 * expectedRaw));
    expect(r.compositeSkill).toBe(90);

    expect(r.crps).toBeUndefined();
    expect(Object.prototype.hasOwnProperty.call(r, "crps")).toBe(false);

    expect(r.note).toContain("skill 90/100 — Brier");
    expect(r.note).not.toContain("CRPS");
  });

  test("the two paths on the SAME evidence: 6 rows → 90 (legacy), the same calls grown to 10 → 72 (renormalized)", () => {

    expect(computeSkillScore(mkSym(6))!.compositeSkill).toBe(90);
    expect(computeSkillScore(mkSym(10))!.compositeSkill).toBe(72);
  });
});

describe("grinoldFundamentalLaw — Grinold's Fundamental Law (hand-derived)", () => {
  test("GRINOLD_MIN_BREADTH is 5 (fewer than 5 independent calls is an anecdote)", () => {
    expect(GRINOLD_MIN_BREADTH).toBe(5);
  });

  test("the classic worked example: IC 0.05 × √200 ≈ 0.71 expected IR — breadth is the lever", () => {
    const g = grinoldFundamentalLaw(0.05, 200)!;
    expect(g.ic).toBe(0.05);
    expect(g.breadth).toBe(200);
    expect(g.expectedIr).toBeCloseTo(0.05 * Math.sqrt(200), 15);
    expect(g.expectedIr).toBeCloseTo(0.7071067811865476, 15);
    expect(g.realizedIr).toBeNull();
    expect(g.interpretation).toContain("IC 0.05 × √200");
    expect(g.interpretation).toContain("0.71 expected IR");
    expect(g.interpretation).toContain("breadth is the lever an IC this size actually has");

    expect(g.interpretation).toContain("INDEPENDENT scored calls");
    expect(g.interpretation).toContain("spearmanICConfidenceInterval");
  });

  test("the exact hand arithmetic: 0.10 × √25 = 0.50; 0.03 × √16 = 0.12; −0.05 × √100 = −0.50", () => {
    expect(grinoldFundamentalLaw(0.1, 25)!.expectedIr).toBe(0.5);
    expect(grinoldFundamentalLaw(0.03, 16)!.expectedIr).toBeCloseTo(0.12, 15);
    const neg = grinoldFundamentalLaw(-0.05, 100)!;
    expect(neg.expectedIr).toBeCloseTo(-0.5, 15);
    expect(neg.interpretation).toContain("NEGATIVE");
    expect(neg.interpretation).toContain("|IC| = 0.05");
  });

  test("an IC of exactly 0 has no lever at any breadth — the law says so in plain English", () => {
    const g = grinoldFundamentalLaw(0, 1000)!;
    expect(g.expectedIr).toBe(0);
    expect(g.interpretation).toContain("an IC of exactly 0 has no lever");
  });

  test("the realized-IR echo: finite passes through, junk and absent → null", () => {
    expect(grinoldFundamentalLaw(0.05, 200, 0.6)!.realizedIr).toBe(0.6);
    expect(grinoldFundamentalLaw(0.05, 200, 0.6)!.interpretation).toContain("Realized IR 0.60 vs expected 0.71");
    expect(grinoldFundamentalLaw(0.05, 200, Number.NaN)!.realizedIr).toBeNull();
    expect(grinoldFundamentalLaw(0.05, 200, Number.POSITIVE_INFINITY)!.realizedIr).toBeNull();
    expect(grinoldFundamentalLaw(0.05, 200, null)!.realizedIr).toBeNull();
  });

  test("null honesty: absent/junk IC or breadth, |IC| > 1, breadth below the floor → null, never clamped", () => {
    expect(grinoldFundamentalLaw(null, 100)).toBeNull();
    expect(grinoldFundamentalLaw(Number.NaN, 100)).toBeNull();
    expect(grinoldFundamentalLaw(0.05, null)).toBeNull();
    expect(grinoldFundamentalLaw(0.05, Number.NaN)).toBeNull();
    expect(grinoldFundamentalLaw(0.05, 4)).toBeNull();
    expect(grinoldFundamentalLaw(1.5, 100)).toBeNull();
    expect(grinoldFundamentalLaw(-1.2, 100)).toBeNull();
    expect(grinoldFundamentalLaw(0.05, 5)).not.toBeNull();
  });
});
