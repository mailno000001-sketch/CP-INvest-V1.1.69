import { describe, expect, test } from "bun:test";
import {
  pavaIsotonic,
  applyIsotonic,
  isotonicCalibrationSummary,
  ISOTONIC_MIN_SAMPLES,
  ISOTONIC_SHRINK_K,
  type IsotonicFit,
  type IsotonicPair,
} from "../../src/lib/engine/isotonic-calibration";

const P = (fs: number[], rs: number[]): IsotonicPair[] => fs.map((f, i) => ({ forecastPct: f, realizedPct: rs[i]! }));
const seq = (from: number, to: number): number[] => Array.from({ length: to - from + 1 }, (_, i) => from + i);

const desc25 = (): number[] => seq(1, 25).map((i) => 26 - i);

describe("isotonic-calibration — v1.9.4 (Round-4 R4-1b): constants + the null-honesty floor", () => {
  test("the evidence floor is 25 pairs and the prior's equivalent-sample strength K is 10", () => {
    expect(ISOTONIC_MIN_SAMPLES).toBe(25);
    expect(ISOTONIC_SHRINK_K).toBe(10);
  });

  test("n = 24 → null (below the floor a monotone map is two anecdotes and a straightedge)", () => {
    const pairs24 = P(seq(1, 24), seq(1, 24));
    expect(pavaIsotonic(pairs24)).toBeNull();
  });

  test("empty / non-array / a single pair → null, never a throw", () => {
    expect(pavaIsotonic([])).toBeNull();
    expect(pavaIsotonic(undefined as never)).toBeNull();
    expect(pavaIsotonic([{ forecastPct: 10, realizedPct: 12 }])).toBeNull();
  });
});

describe("isotonic-calibration — v1.9.4: the four docblock hand cases (n = 25, w = 25/35 = 5/7)", () => {
  test("25 on-diagonal pairs (i, i) → the IDENTITY fit, knot-for-knot, EXACTLY (prior = empirical → shrinkage is a no-op)", () => {
    const fit = pavaIsotonic(P(seq(1, 25), seq(1, 25)))!;
    expect(fit).not.toBeNull();
    expect(fit.n).toBe(25);
    expect(fit.knots).toEqual(seq(1, 25));

    expect(fit.shrinkWeight).toBe(25 / 35);

    expect(fit.values).toEqual(seq(1, 25));

    expect(fit.factors.join(" ")).toContain("n = 25 matured (forecast, realized) pairs");
    expect(fit.factors.join(" ")).toContain("25 distinct forecasts after deduplication");
    expect(fit.factors.join(" ")).toContain("no pooling needed");
    expect(fit.factors.join(" ")).toContain("knots span [1, 25]");
  });

  test("25 monotone off-diagonal pairs (i, i+10) → NO pooling; v(k) = (2/7)k + (5/7)(k+10) = k + 50/7", () => {
    const fit = pavaIsotonic(P(seq(1, 25), seq(11, 35)))!;
    expect(fit.knots).toEqual(seq(1, 25));

    expect(fit.values[0]).toBeCloseTo(1 + 50 / 7, 12);
    expect(fit.values[12]).toBeCloseTo(13 + 50 / 7, 12);
    expect(fit.values[24]).toBeCloseTo(25 + 50 / 7, 12);
    expect(fit.factors.join(" ")).toContain("no pooling needed");
  });

  test("25 strictly-decreasing pairs (i, 26−i) → ONE pooled block, mean 13 (the mean of 25..1 by hand); v(k) = (2k+65)/7", () => {
    const fit = pavaIsotonic(P(seq(1, 25), desc25()))!;

    expect(fit.factors.join(" ")).toContain("PAVA pooled 24 violator merges into 1 final block");

    expect(fit.values[0]).toBeCloseTo(67 / 7, 12);
    expect(fit.values[12]).toBeCloseTo(13, 12);
    expect(fit.values[24]).toBeCloseTo(115 / 7, 12);

    for (let i = 1; i < 25; i++) expect(fit.values[i]!).toBeGreaterThanOrEqual(fit.values[i - 1]!);
  });

  test("24 monotone pairs + the violator (25, 10) → the tail pools back to a weighted mean of exactly 20", () => {

    const fit = pavaIsotonic(P(seq(1, 24).concat([25]), seq(1, 24).concat([10])))!;

    expect(fit.factors.join(" ")).toContain("PAVA pooled 4 violator merges into 21 final blocks");

    expect(fit.values[18]).toBeCloseTo(19, 12);
    expect(fit.values[19]).toBeCloseTo(20, 12);
    expect(fit.values[20]).toBeCloseTo(142 / 7, 12);
    expect(fit.values[24]).toBeCloseTo(150 / 7, 12);

    const w = 25 / 35;
    expect((fit.values[24]! - (1 - w) * 25) / w).toBeCloseTo(20, 10);
  });
});

describe("isotonic-calibration — v1.9.4: the classic pool-adjacent-violators hand case (the plan's spec)", () => {
  test("forecasts (1,2,3,4), realized (10,8,6,12) ×7 → PAVA values (8,8,8,12) exactly; shrunk (117,122,127,188)/19", () => {

    const fs: number[] = [];
    const rs: number[] = [];
    for (let r = 0; r < 7; r++) {
      fs.push(1, 2, 3, 4);
      rs.push(10, 8, 6, 12);
    }
    const fit = pavaIsotonic(P(fs, rs))!;
    expect(fit.n).toBe(28);
    expect(fit.knots).toEqual([1, 2, 3, 4]);
    expect(fit.factors.join(" ")).toContain("4 distinct forecasts after deduplication");

    expect(fit.factors.join(" ")).toContain("PAVA pooled 2 violator merges into 2 final blocks");

    expect(fit.shrinkWeight).toBe(28 / 38);
    expect(fit.shrinkWeight).toBeCloseTo(14 / 19, 15);

    expect(fit.values[0]).toBeCloseTo(117 / 19, 12);
    expect(fit.values[1]).toBeCloseTo(122 / 19, 12);
    expect(fit.values[2]).toBeCloseTo(127 / 19, 12);
    expect(fit.values[3]).toBeCloseTo(188 / 19, 12);

    const w = 28 / 38;
    expect((fit.values[0]! - (1 - w) * 1) / w).toBeCloseTo(8, 10);
    expect((fit.values[1]! - (1 - w) * 2) / w).toBeCloseTo(8, 10);
    expect((fit.values[2]! - (1 - w) * 3) / w).toBeCloseTo(8, 10);
    expect((fit.values[3]! - (1 - w) * 4) / w).toBeCloseTo(12, 10);

    expect(fit.values[1]!).toBeGreaterThanOrEqual(fit.values[0]!);
    expect(fit.values[2]!).toBeGreaterThanOrEqual(fit.values[1]!);
    expect(fit.values[3]!).toBeGreaterThanOrEqual(fit.values[2]!);
  });
});

describe("isotonic-calibration — v1.9.4: duplicates, degenerate shapes, junk guards", () => {
  test("equal forecasts are averaged BEFORE pooling: knot 10 with realized (1,2,3,4) → mean 2.5 drives the merge", () => {

    const fs = [1, 2, 3, 4, 5, 6, 7, 8, 10, 10, 10, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23];
    const rs = [1, 2, 3, 4, 5, 6, 7, 8, 1, 2, 3, 4, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23];
    const fit = pavaIsotonic(P(fs, rs))!;
    expect(fit.n).toBe(25);
    expect(fit.knots.length).toBe(22);
    expect(fit.knots).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23]);
    expect(fit.factors.join(" ")).toContain("22 distinct forecasts after deduplication");
    expect(fit.factors.join(" ")).toContain("PAVA pooled 4 violator merges into 18 final blocks");

    expect(fit.values[0]).toBeCloseTo(1, 12);
    expect(fit.values[3]).toBeCloseTo(4, 12);
    expect(fit.values[10]).toBeCloseTo(12, 12);
    expect(fit.values[21]).toBeCloseTo(23, 12);

    expect(fit.values[4]).toBeCloseTo(32.5 / 7, 12);
    expect(fit.values[7]).toBeCloseTo(38.5 / 7, 12);
    expect(fit.values[8]).toBeCloseTo(42.5 / 7, 12);

    const w = 25 / 35;
    expect((fit.values[8]! - (1 - w) * 10) / w).toBeCloseTo(4.5, 10);
    expect((fit.values[3]! - (1 - w) * 4) / w).toBeCloseTo(4, 10);
  });

  test("ALL 25 pairs at one forecast → a single knot; applyIsotonic is the constant map everywhere", () => {

    const fit = pavaIsotonic(P(Array(25).fill(7), seq(1, 25)))!;
    expect(fit.knots).toEqual([7]);
    expect(fit.factors.join(" ")).toContain("1 distinct forecast after deduplication");

    expect(fit.values[0]).toBeCloseTo(79 / 7, 12);

    expect(applyIsotonic(fit, -100)).toBeCloseTo(79 / 7, 12);
    expect(applyIsotonic(fit, 7)).toBeCloseTo(79 / 7, 12);
    expect(applyIsotonic(fit, 100)).toBeCloseTo(79 / 7, 12);
  });

  test("constant realized (every pair (i, 5)) → NO pooling (equal means are non-decreasing); v(k) = (2k+25)/7", () => {
    const fit = pavaIsotonic(P(seq(1, 25), Array(25).fill(5)))!;
    expect(fit.factors.join(" ")).toContain("no pooling needed");

    expect(fit.values[0]).toBeCloseTo(27 / 7, 12);
    expect(fit.values[12]).toBeCloseTo(51 / 7, 12);
    expect(fit.values[24]).toBeCloseTo(75 / 7, 12);
  });

  test("NaN / ±Infinity / null / undefined pairs: excluded, counted, never propagated (the documented contract)", () => {

    const raw: IsotonicPair[] = seq(1, 31).map((f) => ({ forecastPct: f, realizedPct: f }));
    raw[2] = { forecastPct: Number.NaN, realizedPct: 1 };
    raw[5] = { forecastPct: 1, realizedPct: Number.POSITIVE_INFINITY };
    raw[7] = { forecastPct: Number.NEGATIVE_INFINITY, realizedPct: 1 };
    raw[9] = { forecastPct: 1, realizedPct: Number.NaN };
    raw[11] = null as never;
    raw[13] = undefined as never;
    const fit = pavaIsotonic(raw)!;
    expect(fit.n).toBe(25);

    expect(fit.knots).toEqual([1, 2, 4, 5, 7, 9, 11, 13, ...seq(15, 31)]);
    expect(fit.values).toEqual(fit.knots);
    expect(fit.factors[0]).toBe("6 non-finite pair(s) excluded — never propagated into the fit");

    const raw2 = [...raw];
    raw2[15] = { forecastPct: Number.NaN, realizedPct: 1 };
    expect(pavaIsotonic(raw2)).toBeNull();
  });
});

describe("isotonic-calibration — v1.9.4: the shrinkage weight w = n/(n+K) (hand values)", () => {
  test("n = 25 → 25/35 = 5/7; n = 28 → 28/38 = 14/19; the weight is named in factors", () => {
    const fit25 = pavaIsotonic(P(seq(1, 25), seq(1, 25)))!;
    expect(fit25.shrinkWeight).toBe(25 / 35);
    expect(fit25.shrinkWeight).toBeCloseTo(5 / 7, 15);
    expect(fit25.factors.join(" ")).toContain("shrink weight w = n/(n+10) = 0.7143 toward the identity map");

    const fs: number[] = [];
    const rs: number[] = [];
    for (let r = 0; r < 7; r++) {
      fs.push(1, 2, 3, 4);
      rs.push(10, 8, 6, 12);
    }
    const fit28 = pavaIsotonic(P(fs, rs))!;
    expect(fit28.shrinkWeight).toBe(28 / 38);
    expect(fit28.shrinkWeight).toBeCloseTo(14 / 19, 15);
    expect(fit28.factors.join(" ")).toContain("shrink weight w = n/(n+10) = 0.7368 toward the identity map");
  });

  test("a 200-pair ledger moves a knot 200/210 = 95% of the way (the evidence compounding)", () => {

    const fit = pavaIsotonic(P(seq(1, 200), seq(1, 200)))!;
    expect(fit.shrinkWeight).toBe(200 / 210);
    expect(fit.shrinkWeight).toBeCloseTo(20 / 21, 15);
    expect(fit.values[0]).toBeCloseTo(1, 12);
    expect(fit.values[199]).toBeCloseTo(200, 12);
  });
});

describe("isotonic-calibration — v1.9.4: applyIsotonic (interpolation + FLAT extrapolation)", () => {

  const fit: IsotonicFit = { n: 25, knots: [10, 20, 30], values: [10, 30, 20], shrinkWeight: 5 / 7, factors: [] };

  test("flat below the first knot / exactly on it: values[0] stands", () => {
    expect(applyIsotonic(fit, 5)).toBe(10);
    expect(applyIsotonic(fit, -1000)).toBe(10);
    expect(applyIsotonic(fit, 10)).toBe(10);
  });

  test("linear interpolation between adjacent knots", () => {
    expect(applyIsotonic(fit, 12)).toBe(14);
    expect(applyIsotonic(fit, 15)).toBe(20);
    expect(applyIsotonic(fit, 25)).toBe(25);
    expect(applyIsotonic(fit, 20)).toBe(30);
  });

  test("flat above the last knot: values[last] stands (never a slope projected into nowhere)", () => {
    expect(applyIsotonic(fit, 30)).toBe(20);
    expect(applyIsotonic(fit, 100)).toBe(20);
    expect(applyIsotonic(fit, Number.POSITIVE_INFINITY)).toBe(Number.POSITIVE_INFINITY);
    expect(applyIsotonic(fit, Number.NaN)).toBeNaN();
  });

  test("degenerate fits degrade to the IDENTITY — the raw forecast, never a fabricated number", () => {
    expect(applyIsotonic({ n: 0, knots: [], values: [], shrinkWeight: 0, factors: [] }, 42)).toBe(42);
    expect(applyIsotonic({ n: 1, knots: [1, 2], values: [5], shrinkWeight: 0, factors: [] }, 42)).toBe(42);
    expect(applyIsotonic({ n: 1, knots: [Number.NaN], values: [5], shrinkWeight: 0, factors: [] }, 42)).toBe(42);
    expect(applyIsotonic({ n: 1, knots: [1], values: [Number.NaN], shrinkWeight: 0, factors: [] }, 42)).toBe(42);
    expect(applyIsotonic(null as never, 42)).toBe(42);
    expect(applyIsotonic(undefined as never, 42)).toBe(42);
  });
});

describe("isotonic-calibration — v1.9.4: isotonicCalibrationSummary (the plain-English echo)", () => {
  test("raw / calibrated / adjustment + the note naming n, the shrinkage, the knot count and the flat policy", () => {
    const fs: number[] = [];
    const rs: number[] = [];
    for (let r = 0; r < 7; r++) {
      fs.push(1, 2, 3, 4);
      rs.push(10, 8, 6, 12);
    }
    const fit = pavaIsotonic(P(fs, rs))!;
    const s = isotonicCalibrationSummary(fit, 1);

    expect(s.rawPct).toBe(1);
    expect(s.calibratedPct).toBeCloseTo(117 / 19, 12);
    expect(s.adjustmentPct).toBeCloseTo(98 / 19, 12);
    expect(s.calibratedPct - s.rawPct).toBeCloseTo(s.adjustmentPct, 12);
    expect(s.note).toContain("n = 28 matured pairs");
    expect(s.note).toContain("shrink 0.74");
    expect(s.note).toContain("4 knots");
    expect(s.note).toContain("flat outside the fitted range");
    expect(s.note).toContain("the consumer applies its own defensibility clamp");
  });
});

describe("isotonic-calibration — v1.9.4: determinism (no clock, no randomness, a total sort order)", () => {
  test("the same input twice → deep-equal output", () => {
    const pairs = P(seq(1, 25), desc25());
    expect(pavaIsotonic(pairs)).toEqual(pavaIsotonic(pairs));
  });

  test("input ORDER is irrelevant: the reversed ledger produces the identical fit (ties broken by realized → a total order)", () => {
    const pairs = P(seq(1, 25), desc25());
    const a = pavaIsotonic(pairs)!;
    const b = pavaIsotonic([...pairs].reverse())!;
    expect(b).not.toBeNull();
    expect(b).toEqual(a);
  });
});
