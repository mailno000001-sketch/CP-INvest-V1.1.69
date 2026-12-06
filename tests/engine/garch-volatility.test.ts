import { describe, expect, test } from "bun:test";
import {
  fitGarch11,
  garchForecastVolPct,
  GARCH_MIN_OBS,
  GARCH_EWMA_FALLBACK_MIN_OBS,
  GARCH_ANNUALIZATION_DAYS,
} from "@/lib/engine/garch-volatility";

function alternating(n: number, amp: number): number[] {
  const out: number[] = [];
  for (let i = 0; i < n; i++) out.push(i % 2 === 0 ? amp : -amp);
  return out;
}

describe("garch-volatility — the exported constants", () => {
  test("the documented floors and annualization", () => {

    expect(GARCH_MIN_OBS).toBe(60);
    expect(GARCH_EWMA_FALLBACK_MIN_OBS).toBe(30);
    expect(GARCH_ANNUALIZATION_DAYS).toBe(252);
  });
});

describe("garch-volatility — the EWMA fallback (30 ≤ n < 60)", () => {
  test("[1,−1]×40: the EWMA fixed point — σ̂²=1, recursion frozen, nextVol = √252 = 15.8745%", () => {

    const fit = fitGarch11(alternating(40, 1))!;
    expect(fit.method).toBe("ewma-fallback");
    expect(fit.omega).toBe(0);
    expect(fit.alpha).toBeCloseTo(0.06, 12);
    expect(fit.beta).toBeCloseTo(0.94, 12);
    expect(fit.persistence).toBe(1);
    expect(fit.longRunVolPct).toBeCloseTo(Math.sqrt(252), 9);
    expect(fit.nextVolPct).toBeCloseTo(15.874507866387544, 9);
    expect(fit.converged).toBe(true);
    expect(fit.nObs).toBe(40);
  });

  test("a decaying-amplitude EWMA: the recursion tracks the vol level down", () => {

    const rets: number[] = [];
    for (let i = 0; i < 20; i++) rets.push(i % 2 === 0 ? 3 : -3);
    for (let i = 0; i < 20; i++) rets.push(i % 2 === 0 ? 1 : -1);
    const fit = fitGarch11(rets)!;
    expect(fit.method).toBe("ewma-fallback");

    expect(fit.longRunVolPct).toBeCloseTo(Math.sqrt(5) * Math.sqrt(252), 9);

    expect(fit.nextVolPct).toBeGreaterThan(15.87);
    expect(fit.nextVolPct).toBeLessThan(35.5);
    expect(fit.nextVolPct).toBeLessThan(fit.longRunVolPct);
  });
});

describe("garch-volatility — the GARCH(1,1) grid fit (n ≥ 60)", () => {
  test("[2,−2]×100: the degenerate tie — variance targeting pins σ²ₜ=4 at EVERY grid point, the FIRST wins", () => {

    const fit = fitGarch11(alternating(100, 2))!;
    expect(fit.method).toBe("garch11");
    expect(fit.alpha).toBe(0.05);
    expect(fit.beta).toBe(0.55);
    expect(fit.persistence).toBeCloseTo(0.6, 12);
    expect(fit.omega).toBeCloseTo(4 * (1 - 0.6), 12);
    expect(fit.longRunVolPct).toBeCloseTo(31.74901573277509, 9);
    expect(fit.nextVolPct).toBeCloseTo(31.74901573277509, 9);
  });

  test("clustered vol: quiet 50d (±0.5%) then loud 50d (±3%) — the grid picks HIGH persistence", () => {

    const rets: number[] = [];
    for (let i = 0; i < 50; i++) rets.push(i % 2 === 0 ? 0.5 : -0.5);
    for (let i = 0; i < 50; i++) rets.push(i % 2 === 0 ? 3 : -3);
    const fit = fitGarch11(rets)!;
    expect(fit.method).toBe("garch11");
    expect(fit.alpha).toBe(0.25);
    expect(fit.beta).toBe(0.7);
    expect(fit.persistence).toBeCloseTo(0.95, 12);
    expect(fit.omega).toBeCloseTo(0.23125, 12);
    expect(fit.longRunVolPct).toBeCloseTo(34.139420030223127, 8);
    expect(fit.nextVolPct).toBeCloseTo(37.96215220453129, 8);
    expect(fit.nextVolPct).toBeGreaterThan(fit.longRunVolPct);
  });

  test("the persistence guard: no grid point with α+β ≥ 0.995 is ever returned", () => {
    const rets = alternating(100, 2);
    const fit = fitGarch11(rets)!;
    expect(fit.persistence).toBeLessThan(0.995);

    const clustered: number[] = [];
    for (let i = 0; i < 50; i++) clustered.push(i % 2 === 0 ? 0.5 : -0.5);
    for (let i = 0; i < 50; i++) clustered.push(i % 2 === 0 ? 3 : -3);
    expect(fitGarch11(clustered)!.persistence).toBeLessThan(0.995);
  });
});

describe("garch-volatility — null-honesty (the house guards)", () => {
  test("n < 30 → null (not even the EWMA will speak)", () => {
    expect(fitGarch11(alternating(29, 1))).toBeNull();
    expect(fitGarch11([])).toBeNull();
    expect(fitGarch11([1, 2, 3])).toBeNull();
  });

  test("a zero-variance series → null (nothing to forecast)", () => {
    expect(fitGarch11(new Array(100).fill(0))).toBeNull();
  });

  test("junk is dropped, never propagated: nulls/NaN/±Infinity inside a valid series", () => {
    const rets = alternating(59, 1);
    rets.push(null as unknown as number, Number.NaN, Number.POSITIVE_INFINITY, undefined as unknown as number);

    const fit = fitGarch11(rets)!;
    expect(fit.method).toBe("ewma-fallback");
    expect(fit.nObs).toBe(59);
  });
});

describe("garchForecastVolPct — the one-call intent alias", () => {
  test("identical math, identical contract (Rule 25.2: one definition)", () => {
    const rets = alternating(40, 1);
    const a = fitGarch11(rets);
    const b = garchForecastVolPct(rets);
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
  });

  test("absent input → null (the caller falls back to realized vol)", () => {
    expect(garchForecastVolPct(null as unknown as number[])).toBeNull();
  });
});
