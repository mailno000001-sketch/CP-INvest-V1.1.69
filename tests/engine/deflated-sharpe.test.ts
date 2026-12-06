import { describe, expect, test } from "bun:test";
import {
  deflatedSharpe,
  DSR_MIN_OBS,
  DSR_MIN_TRIALS,
  DSR_SIGNIFICANCE,
  EULER_MASCHERONI,
} from "../../src/lib/engine/deflated-sharpe";
import { crossSectionalSharpeStats } from "../../src/lib/engine/backtest";

describe("DEFLATED SHARPE — constants (pinned)", () => {
  test("Euler–Mascheroni, floors and the 95% discipline", () => {
    expect(EULER_MASCHERONI).toBe(0.5772156649015329);
    expect(DSR_MIN_TRIALS).toBe(2);
    expect(DSR_MIN_OBS).toBe(12);
    expect(DSR_SIGNIFICANCE).toBe(0.95);
  });
});

describe("DEFLATED SHARPE — hand-derived full math", () => {
  test("normal case SR=1, nObs=101, N=2: σ=√(1.5/100)=0.1224745 (Mertens), E[max]=0.0636568, bar=0.2651094", () => {

    const r = deflatedSharpe({ sharpe: 1, nObs: 101, nTrials: 2 })!;
    expect(r).not.toBeNull();
    expect(r.nTrials).toBe(2);
    expect(r.expectedMaxSharpe).toBeCloseTo(0.0636568, 6);
    expect(r.srThreshold).toBeCloseTo(0.2651094, 6);

    expect(r.srThreshold - r.expectedMaxSharpe).toBeCloseTo(0.2014526, 6);
    expect(r.dsrPValue).toBeLessThan(1e-6);
    expect(r.verdict).toBe("SIGNIFICANT");
  });

  test("the σ(SR) hand-pin through the exposed fields: skew −1, xkurt 3 → √(3.25/59)", () => {

    const r = deflatedSharpe({ sharpe: 1, nObs: 60, nTrials: 5, trialSharpeStdev: 0.2, skew: -1, excessKurtosis: 3 })!;
    expect(r.expectedMaxSharpe).toBeCloseTo(0.2385188, 6);
    expect(r.srThreshold - r.expectedMaxSharpe).toBeCloseTo(1.6448536 * Math.sqrt(3.25 / 59), 6);
    expect(r.srThreshold - r.expectedMaxSharpe).toBeCloseTo(0.3860494, 6);
  });

  test("supplied cross-trial stdev drives E[max] directly: 0.2·bracket(5) = 0.2385188", () => {
    const r = deflatedSharpe({ sharpe: 1, nObs: 60, nTrials: 5, trialSharpeStdev: 0.2 })!;
    expect(r.expectedMaxSharpe).toBeCloseTo(0.2385188, 6);

    expect(r.srThreshold).toBeCloseTo(0.2385188 + 1.6448536 * Math.sqrt(1.5 / 59), 6);
  });

  test("fallback V: E[max] = σ·bracket(5) = √(1.5/59)·1.1925940 = 0.1901570", () => {
    const r = deflatedSharpe({ sharpe: 1, nObs: 60, nTrials: 5 })!;
    expect(r.expectedMaxSharpe).toBeCloseTo(0.1901570, 6);
    expect(r.note).toContain("stated conservative fallback");
    expect(r.note).toContain("cross-trial dispersion not supplied");
  });

  test("sharpe = 0 with the fallback: DSR = Φ(−bracket(N)) exactly → 0.0577 at N=10 (survival < 0.5)", () => {

    const r = deflatedSharpe({ sharpe: 0, nObs: 60, nTrials: 10 })!;
    expect(r.expectedMaxSharpe).toBeCloseTo(0.2049952, 6);
    expect(r.dsrPValue).toBeCloseTo(0.9423254, 5);
    expect(1 - r.dsrPValue).toBeLessThan(0.5);
    expect(r.verdict).toBe("NOT_SIGNIFICANT");
  });

  test("the exact 12-observation floor computes: sharpe 0.5, N=2 → E[max]=0.1662183, P(luck)=0.1483083", () => {

    const r = deflatedSharpe({ sharpe: 0.5, nObs: 12, nTrials: 2 })!;
    expect(r.expectedMaxSharpe).toBeCloseTo(0.1662183, 6);
    expect(r.dsrPValue).toBeCloseTo(0.1483083, 5);
    expect(r.srThreshold).toBeCloseTo(0.1662183 + 1.6448536 * 0.3198011, 5);
    expect(r.verdict).toBe("NOT_SIGNIFICANT");
  });
});

describe("DEFLATED SHARPE — the deflation bites (THE core assertion)", () => {
  const base = { sharpe: 0.8, nObs: 36 };

  test("same Sharpe 0.8: SIGNIFICANT against 3 trials, NOT_SIGNIFICANT against 1000", () => {

    const few = deflatedSharpe({ ...base, nTrials: 3 })!;
    const many = deflatedSharpe({ ...base, nTrials: 1000 })!;
    expect(few.verdict).toBe("SIGNIFICANT");
    expect(few.dsrPValue).toBeCloseTo(0.0005442, 6);
    expect(few.expectedMaxSharpe).toBeCloseTo(0.1656161, 6);
    expect(few.srThreshold).toBeCloseTo(0.4850494, 5);
    expect(many.verdict).toBe("NOT_SIGNIFICANT");
    expect(many.dsrPValue).toBeCloseTo(0.1937094, 5);
    expect(many.expectedMaxSharpe).toBeCloseTo(0.6321500, 6);

    expect(many.srThreshold).toBeCloseTo(0.9515833, 5);
    expect(base.sharpe).toBeLessThan(many.srThreshold);

    expect(many.dsrPValue).toBeGreaterThan(few.dsrPValue);
  });

  test("monotone sweep: E[max] strictly increases and P(luck) never decreases with N", () => {
    let prevEmax = -Infinity;
    let prevP = -Infinity;
    for (const n of [2, 3, 5, 10, 50, 100, 1000]) {
      const r = deflatedSharpe({ ...base, nTrials: n })!;
      expect(r.expectedMaxSharpe).toBeGreaterThan(prevEmax);
      expect(r.dsrPValue).toBeGreaterThanOrEqual(prevP);

      expect(r.verdict).toBe(base.sharpe >= r.srThreshold ? "SIGNIFICANT" : "NOT_SIGNIFICANT");
      prevEmax = r.expectedMaxSharpe;
      prevP = r.dsrPValue;
    }
  });
});

describe("DEFLATED SHARPE — skew/kurtosis penalty", () => {
  test("γ₃=−1, κ=3 inflates σ(SR) → lower DSR than the normal case, all else equal", () => {

    const normal = deflatedSharpe({ sharpe: 1, nObs: 60, nTrials: 10 })!;
    const penalized = deflatedSharpe({ sharpe: 1, nObs: 60, nTrials: 10, skew: -1, excessKurtosis: 3 })!;
    expect(penalized.dsrPValue).toBeCloseTo(0.0036142, 6);
    expect(penalized.expectedMaxSharpe).toBeCloseTo(0.3695604, 6);
    expect(penalized.srThreshold).toBeCloseTo(0.7556099, 5);

    expect(penalized.dsrPValue).toBeGreaterThan(normal.dsrPValue);
    expect(1 - penalized.dsrPValue).toBeLessThan(1 - normal.dsrPValue);
    expect(penalized.srThreshold).toBeGreaterThan(normal.srThreshold);

    expect(normal.note).toContain("skew 0.0000 (default)");
    expect(penalized.note).toContain("skew -1.0000");
    expect(penalized.note).toContain("excess kurtosis 3.0000");
  });
});

describe("DEFLATED SHARPE — the verdict boundary (95% discipline)", () => {
  test("at the fixed point sharpe = srThreshold: DSR = 0.95 exactly → SIGNIFICANT; one tick below → NOT_SIGNIFICANT", () => {

    let sr = 1;
    for (let i = 0; i < 100; i++) {
      const it = deflatedSharpe({ sharpe: sr, nObs: 101, nTrials: 2 })!;
      if (Math.abs(sr - it.srThreshold) < 1e-13) break;
      sr = it.srThreshold;
    }
    expect(sr).toBeCloseTo(0.2190419, 6);
    const at = deflatedSharpe({ sharpe: sr, nObs: 101, nTrials: 2 })!;
    expect(at.dsrPValue).toBeCloseTo(0.05, 6);
    expect(at.verdict).toBe("SIGNIFICANT");
    const below = deflatedSharpe({ sharpe: sr - 0.001, nObs: 101, nTrials: 2 })!;

    expect(below.dsrPValue).toBeCloseTo(0.0510034, 4);
    expect(below.verdict).toBe("NOT_SIGNIFICANT");

    expect(at.verdict).toBe(at.dsrPValue <= 0.05 ? "SIGNIFICANT" : "NOT_SIGNIFICANT");
    expect(below.verdict).toBe(below.dsrPValue <= 0.05 ? "SIGNIFICANT" : "NOT_SIGNIFICANT");
  });
});

describe("DEFLATED SHARPE — floors (INSUFFICIENT, never a fake hurdle)", () => {
  test("nTrials = 1 → INSUFFICIENT with the Φ⁻¹(0) divergence named", () => {
    const r = deflatedSharpe({ sharpe: 1, nObs: 101, nTrials: 1 })!;
    expect(r.verdict).toBe("INSUFFICIENT");
    expect(r.nTrials).toBe(1);
    expect(Number.isNaN(r.expectedMaxSharpe)).toBe(true);
    expect(Number.isNaN(r.srThreshold)).toBe(true);
    expect(Number.isNaN(r.dsrPValue)).toBe(true);
    expect(r.note).toContain("nTrials=1 is below DSR_MIN_TRIALS=2");
    expect(r.note).toContain("Φ⁻¹(0) diverges");
  });

  test("nObs = 11 (one month short of the floor) → INSUFFICIENT; nObs = 12 computes", () => {
    const r = deflatedSharpe({ sharpe: 1, nObs: 11, nTrials: 5 })!;
    expect(r.verdict).toBe("INSUFFICIENT");
    expect(r.note).toContain("nObs=11 is below DSR_MIN_OBS=12");
    expect(Number.isNaN(r.dsrPValue)).toBe(true);
    expect(deflatedSharpe({ sharpe: 1, nObs: 12, nTrials: 5 })!.verdict).not.toBe("INSUFFICIENT");
  });

  test("both floors failing → the note names both", () => {
    const r = deflatedSharpe({ sharpe: 1, nObs: 3, nTrials: 1 })!;
    expect(r.verdict).toBe("INSUFFICIENT");
    expect(r.note).toContain("nTrials=1 is below DSR_MIN_TRIALS=2");
    expect(r.note).toContain("nObs=3 is below DSR_MIN_OBS=12");
  });
});

describe("DEFLATED SHARPE — null-honesty (structurally unusable → null)", () => {
  test("junk core inputs", () => {
    expect(deflatedSharpe(null as unknown as never)).toBeNull();
    expect(deflatedSharpe(undefined as unknown as never)).toBeNull();
    expect(deflatedSharpe({ sharpe: Number.NaN, nObs: 101, nTrials: 5 })).toBeNull();
    expect(deflatedSharpe({ sharpe: Number.POSITIVE_INFINITY, nObs: 101, nTrials: 5 })).toBeNull();
    expect(deflatedSharpe({ sharpe: 1, nObs: 0, nTrials: 5 })).toBeNull();
    expect(deflatedSharpe({ sharpe: 1, nObs: -5, nTrials: 5 })).toBeNull();
    expect(deflatedSharpe({ sharpe: 1, nObs: Number.NaN, nTrials: 5 })).toBeNull();
    expect(deflatedSharpe({ sharpe: 1, nObs: 11.5, nTrials: 5 })).toBeNull();
    expect(deflatedSharpe({ sharpe: 1, nObs: 101, nTrials: 0 })).toBeNull();
    expect(deflatedSharpe({ sharpe: 1, nObs: 101, nTrials: -2 })).toBeNull();
    expect(deflatedSharpe({ sharpe: 1, nObs: 101, nTrials: 2.5 })).toBeNull();
    expect(deflatedSharpe({ sharpe: 1, nObs: 101, nTrials: Number.NaN })).toBeNull();
  });

  test("explicitly-bad optional values are never silently repaired into the default", () => {
    expect(deflatedSharpe({ sharpe: 1, nObs: 101, nTrials: 5, skew: Number.NaN })).toBeNull();
    expect(deflatedSharpe({ sharpe: 1, nObs: 101, nTrials: 5, skew: Number.POSITIVE_INFINITY })).toBeNull();
    expect(deflatedSharpe({ sharpe: 1, nObs: 101, nTrials: 5, excessKurtosis: Number.NaN })).toBeNull();
    expect(deflatedSharpe({ sharpe: 1, nObs: 101, nTrials: 5, excessKurtosis: Number.NEGATIVE_INFINITY })).toBeNull();
    expect(deflatedSharpe({ sharpe: 1, nObs: 101, nTrials: 5, trialSharpeStdev: -0.1 })).toBeNull();
    expect(deflatedSharpe({ sharpe: 1, nObs: 101, nTrials: 5, trialSharpeStdev: Number.NaN })).toBeNull();
  });

  test("collapsed σ(SR) denominator (positive skew × large SR) → null", () => {

    expect(deflatedSharpe({ sharpe: 1, nObs: 60, nTrials: 5, skew: 2 })).toBeNull();
  });

  test("null/undefined optionals mean the documented default 0 — identical numbers", () => {
    const a = deflatedSharpe({ sharpe: 1, nObs: 60, nTrials: 5, skew: null, excessKurtosis: null })!;
    const b = deflatedSharpe({ sharpe: 1, nObs: 60, nTrials: 5, skew: 0, excessKurtosis: 0 })!;
    const c = deflatedSharpe({ sharpe: 1, nObs: 60, nTrials: 5 })!;
    for (const r of [b, c]) {
      expect(r.nTrials).toBe(a.nTrials);
      expect(r.expectedMaxSharpe).toBe(a.expectedMaxSharpe);
      expect(r.srThreshold).toBe(a.srThreshold);
      expect(r.dsrPValue).toBe(a.dsrPValue);
      expect(r.verdict).toBe(a.verdict);
    }

    expect(a.note).toContain("skew 0.0000 (default)");
    expect(b.note).not.toContain("(default)");
  });

  test("trialSharpeStdev = 0 (no cross-trial dispersion) → E[max] = 0, the plain PSR(0)", () => {

    const r = deflatedSharpe({ sharpe: 1, nObs: 101, nTrials: 5, trialSharpeStdev: 0 })!;
    expect(r.expectedMaxSharpe).toBe(0);
    expect(r.srThreshold).toBeCloseTo(1.6448536 * Math.sqrt(1.5 / 100), 6);
    expect(r.verdict).toBe("SIGNIFICANT");
    expect(r.note).toContain("supplied cross-trial stdev 0.0000");
  });
});

describe("DEFLATED SHARPE — the note names every input actually used", () => {
  test("full result: SR, obs, moments, trials, V source, E[max], bar, both probability readings", () => {
    const r = deflatedSharpe({ sharpe: 0.8, nObs: 36, nTrials: 1000 })!;
    expect(r.note).toContain("SR 0.8000 over 36 obs");
    expect(r.note).toContain("nTrials = 1000");
    expect(r.note).toContain("skew 0.0000 (default)");
    expect(r.note).toContain("excess kurtosis 0.0000 (default)");
    expect(r.note).toContain("σ(SR) = 0.1942");
    expect(r.note).toContain("Mertens 2002");
    expect(r.note).toContain("E[max SR] = 0.6322");
    expect(r.note).toContain("0.9516");
    expect(r.note).toContain("P(observed SR is luck) = 1 − DSR = 0.1937");
    expect(r.note).toContain("NOT_SIGNIFICANT");
  });

  test("supplied moments and stdev are named as supplied", () => {
    const r = deflatedSharpe({ sharpe: 1, nObs: 60, nTrials: 5, trialSharpeStdev: 0.2, skew: -1, excessKurtosis: 3 })!;
    expect(r.note).toContain("supplied cross-trial stdev 0.2000");
    expect(r.note).not.toContain("(default)");
  });
});

describe("DEFLATED SHARPE — determinism", () => {
  test("same inputs → identical outputs (deep)", () => {
    const input = { sharpe: 0.8, nObs: 36, nTrials: 1000, skew: -0.3, excessKurtosis: 1.2, trialSharpeStdev: 0.25 };
    expect(deflatedSharpe(input)).toEqual(deflatedSharpe(input));
    expect(deflatedSharpe(input)).toEqual(JSON.parse(JSON.stringify(deflatedSharpe(input)!)));
  });
});

describe("DEFLATED SHARPE — composition with the Backtest Lab risk block", () => {

  const spreads = [8, 3, -2, 3, 8, 3, -2, 3, 8, 3, -2, 3];
  const trials = [0.5, 0.5, 0.5, 0.5, 2];
  const tMean = trials.reduce((s, x) => s + x, 0) / trials.length;
  const tSd = Math.sqrt(trials.reduce((s, x) => s + (x - tMean) ** 2, 0) / (trials.length - 1));

  test("the risk block feeds the engine: an 0.81 cross-sectional Sharpe is a coin flip against 5 dispersed trials", () => {
    const risk = crossSectionalSharpeStats(spreads)!;
    expect(risk).not.toBeNull();
    expect(risk.n).toBe(12);
    expect(risk.sharpe).toBeCloseTo(0.8124038, 6);
    expect(risk.skewness).toBeCloseTo(0, 10);
    expect(risk.excessKurtosis).toBeCloseTo(-0.8555556, 6);

    const r = deflatedSharpe({
      sharpe: risk.sharpe,
      nObs: risk.n,
      skew: risk.skewness,
      excessKurtosis: risk.excessKurtosis,
      nTrials: trials.length,
      trialSharpeStdev: tSd,
    })!;

    expect(r.expectedMaxSharpe).toBeCloseTo(0.8000164, 5);

    expect(r.dsrPValue).toBeCloseTo(0.4849711, 5);
    expect(r.srThreshold).toBeCloseTo(1.3407600, 5);
    expect(r.verdict).toBe("NOT_SIGNIFICANT");
    expect(r.note).toContain("over 12 obs");
    expect(r.note).toContain("supplied cross-trial stdev 0.6708");
  });

  test("same risk, fallback V instead: the narrower assumed dispersion lifts the DSR — and the note says so", () => {

    const risk = crossSectionalSharpeStats(spreads)!;
    const r = deflatedSharpe({
      sharpe: risk.sharpe,
      nObs: risk.n,
      skew: risk.skewness,
      excessKurtosis: risk.excessKurtosis,
      nTrials: trials.length,
    })!;
    expect(r.expectedMaxSharpe).toBeCloseTo(0.3920638, 5);
    expect(r.dsrPValue).toBeCloseTo(0.1005181, 5);
    expect(r.verdict).toBe("NOT_SIGNIFICANT");
    expect(r.note).toContain("stated conservative fallback");
  });
});
