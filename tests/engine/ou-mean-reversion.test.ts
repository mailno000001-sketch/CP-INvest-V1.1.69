import { describe, expect, test } from "bun:test";
import {
  fitOuFromSeries,
  halfLifeLabel,
  OU_MIN_OBS,
  ouReversionFraction,
} from "../../src/lib/engine/ou-mean-reversion";

const crafted: number[] = [10];
for (let i = 1; i < 12; i++) crafted.push(crafted[i - 1] / 2);

describe("fitOuFromSeries — the AR(1) fit (hand-computed)", () => {
  test("the pinned constants", () => {
    expect(OU_MIN_OBS).toBe(8);
  });

  test("the crafted b = 0.5 series: half-life 1 period → 0.25yr at ppy=4, θ = ln2·4", () => {

    const fit = fitOuFromSeries(crafted, 4)!;
    expect(fit).not.toBeNull();
    expect(fit.arCoef).toBe(0.5);
    expect(fit.arIntercept).toBe(0);
    expect(fit.r2).toBe(1);
    expect(fit.n).toBe(11);
    expect(fit.halfLifeYears).toBe(0.25);
    expect(fit.thetaPerYear).toBeCloseTo(Math.LN2 * 4, 12);
  });

  test("θ·half-life is ln2 for every fit (the two fields are one measurement in two units)", () => {
    const fit = fitOuFromSeries(crafted, 4)!;
    expect(fit.thetaPerYear * fit.halfLifeYears).toBeCloseTo(Math.LN2, 12);
  });

  test("monthly periods (ppy = 12): half-life 1/12 yr, θ = ln2·12", () => {
    const fit = fitOuFromSeries(crafted, 12)!;
    expect(fit.halfLifeYears).toBeCloseTo(1 / 12, 12);
    expect(fit.thetaPerYear).toBeCloseTo(Math.LN2 * 12, 12);
    expect(fit.n).toBe(11);
  });

  test("the OU_MIN_OBS boundary: 9 points → exactly 8 pairs → a valid fit", () => {
    const nine: number[] = [64];
    for (let i = 1; i < 9; i++) nine.push(nine[i - 1] / 2);
    const fit = fitOuFromSeries(nine, 4)!;
    expect(fit.n).toBe(8);
    expect(fit.arCoef).toBe(0.5);
    expect(fit.halfLifeYears).toBe(0.25);
  });

  test("a null breaks the pairs around it — never bridged (n drops, the fit survives)", () => {

    const withNull: Array<number | null> = [...crafted];
    withNull[4] = null;
    const fit = fitOuFromSeries(withNull, 4)!;
    expect(fit.n).toBe(9);
    expect(fit.arCoef).toBe(0.5);
    expect(fit.halfLifeYears).toBe(0.25);
    expect(fit.thetaPerYear).toBeCloseTo(Math.LN2 * 4, 12);
  });

  test("±Infinity is junk, not an observation — it breaks the pair exactly like a null", () => {
    const withJunk: Array<number | null> = [...crafted];
    withJunk[4] = Number.POSITIVE_INFINITY;
    expect(fitOuFromSeries(withJunk, 4)!.n).toBe(9);
    const withNaN: Array<number | null> = [...crafted];
    withNaN[4] = Number.NaN;
    expect(fitOuFromSeries(withNaN, 4)!.n).toBe(9);
  });
});

describe("fitOuFromSeries — the honest refusals", () => {
  test("a constant series has no reversion to measure → null (slope 0 / degenerate regression)", () => {

    expect(fitOuFromSeries([5, 5, 5, 5, 5, 5, 5, 5, 5], 4)).toBeNull();
  });

  test("an explosive series (b = 2) → null: the gap never decays", () => {

    expect(fitOuFromSeries([1, 2, 4, 8, 16, 32, 64, 128, 256], 4)).toBeNull();
  });

  test("an anti-persistent series (b = −1) → null: no stable reversion", () => {

    expect(fitOuFromSeries([10, -10, 10, -10, 10, -10, 10, -10, 10, -10], 4)).toBeNull();
  });

  test("fewer than OU_MIN_OBS pairs → null (noise, not a speed)", () => {

    expect(fitOuFromSeries([64, 32, 16, 8, 4, 2, 1, 0.5], 4)).toBeNull();

    const twoNulls: Array<number | null> = [...crafted];
    twoNulls[4] = null;
    twoNulls[7] = null;
    expect(fitOuFromSeries(twoNulls, 4)).toBeNull();
    expect(fitOuFromSeries([], 4)).toBeNull();
  });

  test("no time unit → null (ppy = 0 / NaN / ±Infinity / negative)", () => {
    expect(fitOuFromSeries(crafted, 0)).toBeNull();
    expect(fitOuFromSeries(crafted, -4)).toBeNull();
    expect(fitOuFromSeries(crafted, Number.NaN)).toBeNull();
    expect(fitOuFromSeries(crafted, Number.POSITIVE_INFINITY)).toBeNull();
  });
});

describe("ouReversionFraction — the closed form (the hidden constant revealed)", () => {
  test("THE KEY PIN: half-life 1yr, horizon 1yr → 0.5 EXACTLY (today's engine constant = the HL=1 special case)", () => {

    expect(ouReversionFraction(1, 1)).toBe(0.5);
  });

  test("half-life 0.5yr, horizon 1yr → 0.75 (1 − 2⁻²); half-life 2yr → 1 − 2^(−0.5)", () => {
    expect(ouReversionFraction(0.5, 1)).toBe(0.75);
    expect(ouReversionFraction(2, 1)).toBeCloseTo(1 - Math.pow(2, -0.5), 12);
  });

  test("the crafted series' own half-life (0.25yr) closes 93.75% of the gap in a year (1 − 2⁻⁴)", () => {
    const fit = fitOuFromSeries(crafted, 4)!;
    expect(ouReversionFraction(fit.halfLifeYears, 1)).toBe(0.9375);
  });

  test("monotone in the half-life: faster reversion closes more of the gap", () => {
    const fast = ouReversionFraction(0.5, 1)!;
    const base = ouReversionFraction(1, 1)!;
    const slow = ouReversionFraction(2, 1)!;
    expect(fast).toBeGreaterThan(base);
    expect(base).toBeGreaterThan(slow);
  });

  test("the fraction always lands inside (0, 1] — extreme ratios round to exactly 1.0 (the clamp's documented job)", () => {
    for (const hl of [0.1, 0.25, 0.5, 1, 2, 5, 10]) {
      for (const h of [0.25, 0.5, 1, 2, 5, 10]) {
        const f = ouReversionFraction(hl, h)!;
        expect(f).toBeGreaterThan(0);
        expect(f).toBeLessThanOrEqual(1);
      }
    }

    expect(ouReversionFraction(0.1, 10)).toBe(1);
  });

  test("guards: non-finite or non-positive half-life / horizon → null", () => {
    expect(ouReversionFraction(null, 1)).toBeNull();
    expect(ouReversionFraction(undefined, 1)).toBeNull();
    expect(ouReversionFraction(Number.NaN, 1)).toBeNull();
    expect(ouReversionFraction(Number.POSITIVE_INFINITY, 1)).toBeNull();
    expect(ouReversionFraction(0, 1)).toBeNull();
    expect(ouReversionFraction(-1, 1)).toBeNull();
    expect(ouReversionFraction(1, 0)).toBeNull();
    expect(ouReversionFraction(1, -1)).toBeNull();
    expect(ouReversionFraction(1, Number.NaN)).toBeNull();
    expect(ouReversionFraction(1, Number.POSITIVE_INFINITY)).toBeNull();
  });
});

describe("halfLifeLabel — the plain-language bands", () => {
  test("≥ 3 SLOW · [1,3) MODERATE · (0,1) FAST", () => {
    expect(halfLifeLabel(3)).toBe("SLOW");
    expect(halfLifeLabel(5)).toBe("SLOW");
    expect(halfLifeLabel(1)).toBe("MODERATE");
    expect(halfLifeLabel(2.99)).toBe("MODERATE");
    expect(halfLifeLabel(0.99)).toBe("FAST");
    expect(halfLifeLabel(0.25)).toBe("FAST");
  });

  test("the crafted fit labels FAST (0.25yr — cigar-butt speed)", () => {
    expect(halfLifeLabel(fitOuFromSeries(crafted, 4)!.halfLifeYears)).toBe("FAST");
  });

  test("non-finite AND non-positive half-lives → null (not a measurement)", () => {
    expect(halfLifeLabel(null)).toBeNull();
    expect(halfLifeLabel(undefined)).toBeNull();
    expect(halfLifeLabel(Number.NaN)).toBeNull();
    expect(halfLifeLabel(Number.POSITIVE_INFINITY)).toBeNull();
    expect(halfLifeLabel(0)).toBeNull();
    expect(halfLifeLabel(-2)).toBeNull();
  });
});
