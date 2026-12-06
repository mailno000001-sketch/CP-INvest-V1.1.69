import { describe, expect, test } from "bun:test";
import { mincerZarnowitz, MZ_MIN_SAMPLES } from "../../src/lib/engine/mincer-zarnowitz";

const F20 = Array.from({ length: 20 }, (_, k) => -9.5 + k);

describe("mincer-zarnowitz — the exact-fit fixtures (hand-derived)", () => {
  test("MZ_MIN_SAMPLES is 20 (the HAC sample floor)", () => {
    expect(MZ_MIN_SAMPLES).toBe(20);
  });

  test("a PERFECT forecast (realized ≡ forecast) → β = 1, α = 0, r² = 1, W ≡ 0, p = 1, UNBIASED", () => {
    const r = mincerZarnowitz(F20.map((f) => ({ forecastPct: f, realizedPct: f })))!;
    expect(r.n).toBe(20);
    expect(r.alpha).toBe(0);
    expect(r.beta).toBe(1);
    expect(r.r2).toBe(1);
    expect(r.meanError).toBe(0);

    expect(r.alphaSe).toBe(0);
    expect(r.betaSe).toBe(0);
    expect(r.alphaT).toBe(0);
    expect(r.waldStat).toBe(0);
    expect(r.jointP).toBe(1);
    expect(r.verdict).toBe("UNBIASED");

    expect(r.factors.join(" ")).toContain("EXACT");
    expect(r.factors.join(" ")).toContain("UNBIASED");
  });

  test("a constant +5 bias → α = 5 EXACTLY, β = 1, BIASED with a divergent Wald (p = 0)", () => {
    const r = mincerZarnowitz(F20.map((f) => ({ forecastPct: f, realizedPct: f + 5 })))!;
    expect(r.alpha).toBe(5);
    expect(r.beta).toBe(1);
    expect(r.r2).toBe(1);
    expect(r.meanError).toBe(5);
    expect(r.alphaSe).toBe(0);
    expect(r.betaSe).toBe(0);
    expect(r.alphaT).toBe(Number.POSITIVE_INFINITY);
    expect(r.waldStat).toBe(Number.POSITIVE_INFINITY);
    expect(r.jointP).toBe(0);
    expect(r.verdict).toBe("BIASED");
    expect(r.factors.join(" ")).toContain("BIASED");
    expect(r.factors.join(" ")).toContain("DIVERGES");
  });

  test("realized = 0.5·forecast (the machine overstates 2×) → β = 0.5, α = 0, BIASED", () => {
    const r = mincerZarnowitz(F20.map((f) => ({ forecastPct: f, realizedPct: 0.5 * f })))!;
    expect(r.alpha).toBe(0);
    expect(r.beta).toBe(0.5);
    expect(r.meanError).toBe(0);
    expect(r.waldStat).toBe(Number.POSITIVE_INFINITY);
    expect(r.jointP).toBe(0);
    expect(r.verdict).toBe("BIASED");
  });

  test("realized = 2·forecast (the literal reading) → β = 2, BIASED (understatement)", () => {
    const r = mincerZarnowitz(F20.map((f) => ({ forecastPct: f, realizedPct: 2 * f })))!;
    expect(r.beta).toBe(2);
    expect(r.alpha).toBe(0);
    expect(r.verdict).toBe("BIASED");
    expect(r.jointP).toBe(0);
  });
});

const F30 = Array.from({ length: 30 }, (_, k) => -14.5 + k);
const EPS30 = Array.from({ length: 30 }, (_, t) => 0.3 * (Math.floor(t / 5) % 2 === 0 ? 1 : -1));

describe("mincer-zarnowitz — the noisy fixtures (OLS hand-computed inline)", () => {
  test("unbiased noisy fixture → the hand-computed β̂, α ≈ 0, W well inside the 5% critical value → UNBIASED", () => {
    const r = mincerZarnowitz(F30.map((f, i) => ({ forecastPct: f, realizedPct: f + EPS30[i] })))!;

    const sxx = F30.reduce((s, v) => s + v * v, 0);
    const sfe = F30.reduce((s, v, i) => s + v * EPS30[i], 0);
    const expectedBeta = 1 + sfe / sxx;
    expect(sxx).toBeCloseTo(2247.5, 9);
    expect(sfe).toBeCloseTo(-22.5, 9);
    expect(r.n).toBe(30);
    expect(r.beta).toBeCloseTo(expectedBeta, 12);
    expect(r.beta).toBeCloseTo(0.9899888765294772, 12);
    expect(r.alpha).toBeCloseTo(0, 12);
    expect(r.meanError).toBeCloseTo(0, 12);

    expect(r.alphaSe).toBeGreaterThan(0);
    expect(r.betaSe).toBeGreaterThan(0);
    expect(r.waldStat).toBeLessThan(1);
    expect(r.jointP).toBeGreaterThan(0.05);
    expect(r.verdict).toBe("UNBIASED");

    expect(r.jointP).toBeCloseTo(Math.exp(-r.waldStat / 2), 15);
  });

  test("the same fixture shifted +5 → α = 5, the Wald explodes past the critical value, p underflows to 0, BIASED", () => {
    const r = mincerZarnowitz(F30.map((f, i) => ({ forecastPct: f, realizedPct: f + 5 + EPS30[i] })))!;
    expect(r.alpha).toBeCloseTo(5, 10);
    expect(r.beta).toBeCloseTo(0.9899888765294772, 10);
    expect(r.meanError).toBeCloseTo(5, 10);
    expect(r.waldStat).toBeGreaterThan(100);
    expect(r.jointP).toBeLessThan(1e-20);
    expect(r.verdict).toBe("BIASED");
    expect(r.alphaT).toBeGreaterThan(10);
  });
});

describe("mincer-zarnowitz — sample floors, pairwise leg dropping, junk guards", () => {
  test("n = 19 → null (the HAC sample floor)", () => {
    const rows19 = F20.slice(1).map((f) => ({ forecastPct: f, realizedPct: f }));
    expect(mincerZarnowitz(rows19)).toBeNull();
  });

  test("null/NaN legs are dropped PAIRWISE: 26 rows with 7 junk legs → 19 → null; with 6 → n = 20 fits", () => {
    const base = Array.from({ length: 26 }, (_, k) => -12.5 + k);
    const junk7 = base.map((f, i) =>
      i < 7 ? { forecastPct: Number.NaN, realizedPct: f } : { forecastPct: f, realizedPct: f + 2 },
    );
    expect(mincerZarnowitz(junk7)).toBeNull();
    const junk6 = base.map((f, i) =>
      i < 6 ? { forecastPct: f, realizedPct: null } : { forecastPct: f, realizedPct: f + 2 },
    );
    const r = mincerZarnowitz(junk6)!;
    expect(r.n).toBe(20);
  });

  test("zero forecast variance (all forecasts identical) → null (the collinearity degenerate)", () => {
    const rows = Array.from({ length: 25 }, () => ({ forecastPct: 10, realizedPct: 12 }));
    expect(mincerZarnowitz(rows)).toBeNull();
  });

  test("a junk explicit maxLag → null, never silently repaired into the default", () => {
    const rows = F20.map((f) => ({ forecastPct: f, realizedPct: f + 1 }));
    expect(mincerZarnowitz(rows, 0)).toBeNull();
    expect(mincerZarnowitz(rows, Number.NaN)).toBeNull();
    expect(mincerZarnowitz(rows, Number.POSITIVE_INFINITY)).toBeNull();
  });

  test("empty / non-array input → null, never a throw", () => {
    expect(mincerZarnowitz([])).toBeNull();
    expect(mincerZarnowitz(undefined as never)).toBeNull();
  });
});

describe("mincer-zarnowitz — the lag parameter (the HAC kernel depth)", () => {

  const F24 = Array.from({ length: 24 }, (_, k) => k + 1);
  const ROWS24 = F24.map((f, t) => ({ forecastPct: f, realizedPct: f + 0.2 * (Math.floor(t / 6) % 2 === 0 ? 1 : -1) }));

  test("maxLag is respected: the HAC SEs GROW with the kernel depth on positively autocorrelated residuals", () => {
    const lag1 = mincerZarnowitz(ROWS24, 1)!;
    const lag2 = mincerZarnowitz(ROWS24, 2)!;
    const lag5 = mincerZarnowitz(ROWS24, 5)!;
    expect(lag1.alphaSe).toBeGreaterThan(0);
    expect(lag5.alphaSe).toBeGreaterThan(lag2.alphaSe);
    expect(lag2.alphaSe).toBeGreaterThan(lag1.alphaSe);
    expect(lag5.betaSe).toBeGreaterThan(lag1.betaSe);

    expect(lag5.waldStat).not.toBe(lag1.waldStat);
  });

  test("the DEFAULT lag is the shared Newey–West rule: n = 24 → L = floor(4·(24/100)^(2/9)) = 2 (≡ maxLag 2)", () => {

    const auto = mincerZarnowitz(ROWS24)!;
    const explicit = mincerZarnowitz(ROWS24, 2)!;
    expect(auto.n).toBe(explicit.n);
    expect(auto.alpha).toBe(explicit.alpha);
    expect(auto.beta).toBe(explicit.beta);
    expect(auto.alphaSe).toBe(explicit.alphaSe);
    expect(auto.betaSe).toBe(explicit.betaSe);
    expect(auto.waldStat).toBe(explicit.waldStat);
    expect(auto.jointP).toBe(explicit.jointP);
    expect(auto.verdict).toBe(explicit.verdict);
  });
});

describe("mincer-zarnowitz — never silent (the factors contract)", () => {
  test("every result carries plain-English factors naming the regression, the legs and the verdict", () => {
    const r = mincerZarnowitz(F30.map((f, i) => ({ forecastPct: f, realizedPct: f + EPS30[i] })))!;
    expect(r.factors.length).toBeGreaterThanOrEqual(4);
    expect(r.factors[0]).toContain("n = 30");
    expect(r.factors.join(" ")).toContain("Wald");
    expect(r.factors.join(" ")).toContain("mean error");
  });

  test("dropped legs are NAMED in the factors, never hidden", () => {
    const base = Array.from({ length: 21 }, (_, k) => -10 + k);
    const rows = base.map((f, i) => (i < 1 ? { forecastPct: f, realizedPct: null } : { forecastPct: f, realizedPct: f }));
    const r = mincerZarnowitz(rows)!;
    expect(r.n).toBe(20);
    expect(r.factors[0]).toContain("1 row dropped for a missing forecast or realized leg");
  });
});
