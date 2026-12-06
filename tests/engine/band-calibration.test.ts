import { describe, expect, test } from "bun:test";
import {
  BAND_HARD_CAP_PCT,
  BAND_COVERAGE_TARGET_PCT,
  EMPIRICAL_BAND_MIN_SAMPLES,
  EMPIRICAL_BAND_MULTIPLIER_MAX,
  EMPIRICAL_BAND_MULTIPLIER_MIN,
  PREDICTION_BAND_CALIBRATION_SETTING_KEY,
  computeBandHalfWidth,
  computeEmpiricalBandMultipliers,
  parseBandCalibrationStore,
  type BandCalibrationResult,
} from "../../src/lib/engine/band-calibration";

const run = (input: Parameters<typeof computeBandHalfWidth>[0]): BandCalibrationResult =>
  computeBandHalfWidth(input);

describe("computeEmpiricalBandMultipliers — the pure learned scale (FIX-J, item 16)", () => {
  test("the constants: the 66.7% target, the 10-band floor, the [0.75, 1.35] clamp and the AppSetting key", () => {
    expect(BAND_COVERAGE_TARGET_PCT).toBeCloseTo(66.7, 6);
    expect(EMPIRICAL_BAND_MIN_SAMPLES).toBe(10);
    expect(EMPIRICAL_BAND_MULTIPLIER_MIN).toBe(0.75);
    expect(EMPIRICAL_BAND_MULTIPLIER_MAX).toBe(1.35);
    expect(PREDICTION_BAND_CALIBRATION_SETTING_KEY).toBe("prediction-band-calibration");
  });

  test("coverage 88% over 30 bands → √(66.7/88) = 0.8706 → ×0.87 narrows (the tier was too wide)", () => {
    const cal = computeEmpiricalBandMultipliers([{ tier: "HIGH", coveragePct: 88, n: 30 }]);
    const high = cal.tiers.find((t) => t.tier === "HIGH")!;
    expect(high.multiplier).toBeCloseTo(0.87, 6);
    expect(high.learned).toBe(true);
    expect(high.coveragePct).toBe(88);
    expect(high.n).toBe(30);
    expect(high.note).toContain("covered 88% of 30 matured bands vs the 66.7% (2/3) target");
    expect(high.note).toContain("×0.87 narrows");
  });

  test("coverage 40% over 30 bands → √(66.7/40) = 1.2913 → ×1.29 widens (the tier was too narrow)", () => {
    const cal = computeEmpiricalBandMultipliers([{ tier: "LOW", coveragePct: 40, n: 30 }]);
    expect(cal.tiers.find((t) => t.tier === "LOW")!.multiplier).toBeCloseTo(1.29, 6);
    expect(cal.tiers.find((t) => t.tier === "LOW")!.note).toContain("×1.29 widens");
  });

  test("the clamp edges + the max(coverage, 5) guard: 25% → raw 1.633 clamped ×1.35; 0% → ×1.35; 100% → ×0.82", () => {
    const clamped = computeEmpiricalBandMultipliers([{ tier: "MEDIUM", coveragePct: 25, n: 30 }]);
    const med = clamped.tiers.find((t) => t.tier === "MEDIUM")!;
    expect(med.multiplier).toBeCloseTo(1.35, 6);
    expect(med.note).toContain("(raw ×1.633 clamped to [0.75, 1.35])");
    const zero = computeEmpiricalBandMultipliers([{ tier: "MEDIUM", coveragePct: 0, n: 30 }]);
    expect(zero.tiers.find((t) => t.tier === "MEDIUM")!.multiplier).toBeCloseTo(1.35, 6);

    const wide = computeEmpiricalBandMultipliers([{ tier: "HIGH", coveragePct: 100, n: 12 }]);
    expect(wide.tiers.find((t) => t.tier === "HIGH")!.multiplier).toBeCloseTo(0.82, 6);
  });

  test("below the 10-band floor / absent tiers → ×1.00 unlearned, NAMED (never a guessed multiplier)", () => {
    const thin = computeEmpiricalBandMultipliers([{ tier: "HIGH", coveragePct: 5, n: 9 }]);
    const high = thin.tiers.find((t) => t.tier === "HIGH")!;
    expect(high.multiplier).toBe(1);
    expect(high.learned).toBe(false);
    expect(high.note).toContain("below the 10-band floor, unlearned, the base half-width stands");
    const empty = computeEmpiricalBandMultipliers([]);
    expect(empty.tiers.map((t) => t.tier)).toEqual(["HIGH", "MEDIUM", "LOW"]);
    for (const t of empty.tiers) {
      expect(t.multiplier).toBe(1);
      expect(t.learned).toBe(false);
      expect(t.note).toContain("no matured bands of this tier in the ledger yet");
    }
  });

  test("coverage exactly at the 66.7% target → ×1.00 learned with the right-at-target note; junk rows are dropped", () => {
    const cal = computeEmpiricalBandMultipliers([
      { tier: "HIGH", coveragePct: 66.7, n: 40 },
      { tier: "MEDIUM", coveragePct: NaN, n: 30 },
      { tier: "LOW" as "HIGH", coveragePct: 50, n: "x" as unknown as number },
    ]);
    const high = cal.tiers.find((t) => t.tier === "HIGH")!;
    expect(high.multiplier).toBeCloseTo(1, 9);
    expect(high.learned).toBe(true);
    expect(high.note).toContain("right at the 66.7% target, the base half-width stands");
    for (const t of cal.tiers.filter((x) => x.tier !== "HIGH")) {
      expect(t.learned).toBe(false);
    }
  });
});

describe("parseBandCalibrationStore (strict store validation — FIX-J, item 16)", () => {
  const valid = JSON.stringify({
    version: 2,
    tiers: [
      { tier: "HIGH", coveragePct: 88, n: 30, multiplier: 0.87 },
      { tier: "MEDIUM", coveragePct: 55.6, n: 18, multiplier: 1.1 },
      { tier: "LOW", coveragePct: 40, n: 14, multiplier: 1.29 },
    ],
    updatedAt: "2026-10-11T00:00:00.000Z",
    stats: { evaluatedSnapshots: 62, tiersLearned: 3 },
  });

  test("a well-formed store round-trips with tiers + stats intact", () => {
    const p = parseBandCalibrationStore(valid)!;
    expect(p.version).toBe(2);
    expect(p.tiers).toHaveLength(3);
    expect(p.tiers[0]).toEqual({ tier: "HIGH", coveragePct: 88, n: 30, multiplier: 0.87 });
    expect(p.updatedAt).toBe("2026-10-11T00:00:00.000Z");
    expect(p.stats).toEqual({ evaluatedSnapshots: 62, tiersLearned: 3 });
  });

  test("damaged stores → null (the prediction-inputs builder then runs unlearned, never on garbage)", () => {
    expect(parseBandCalibrationStore("{not json")).toBeNull();
    expect(parseBandCalibrationStore("null")).toBeNull();
    expect(parseBandCalibrationStore("[]")).toBeNull();
    expect(parseBandCalibrationStore(JSON.stringify({ version: -1, tiers: [] }))).toBeNull();
    expect(parseBandCalibrationStore(JSON.stringify({ version: 1.5, tiers: [] }))).toBeNull();
    expect(parseBandCalibrationStore(JSON.stringify({ version: 1, tiers: {} }))).toBeNull();
    expect(parseBandCalibrationStore(JSON.stringify({ version: 1, tiers: [{ tier: "EPIC", coveragePct: 50, n: 10, multiplier: 1 }] }))).toBeNull();
    expect(parseBandCalibrationStore(JSON.stringify({ version: 1, tiers: [{ tier: "HIGH", coveragePct: 120, n: 10, multiplier: 1 }] }))).toBeNull();
    expect(parseBandCalibrationStore(JSON.stringify({ version: 1, tiers: [{ tier: "HIGH", coveragePct: -1, n: 10, multiplier: 1 }] }))).toBeNull();
    expect(parseBandCalibrationStore(JSON.stringify({ version: 1, tiers: [{ tier: "HIGH", coveragePct: 50, n: -2, multiplier: 1 }] }))).toBeNull();
    expect(parseBandCalibrationStore(JSON.stringify({ version: 1, tiers: [{ tier: "HIGH", coveragePct: 50, n: 10, multiplier: 0.5 }] }))).toBeNull();
    expect(parseBandCalibrationStore(JSON.stringify({ version: 1, tiers: [{ tier: "HIGH", coveragePct: 50, n: 10, multiplier: 1.9 }] }))).toBeNull();
    expect(parseBandCalibrationStore(JSON.stringify({ tiers: [] }))).toBeNull();
  });

  test("stats/updatedAt are coerced leniently (display-only — the multipliers are the load-bearing part)", () => {
    const p = parseBandCalibrationStore(JSON.stringify({ version: 1, tiers: [] }))!;
    expect(p.stats).toEqual({ evaluatedSnapshots: 0, tiersLearned: 0 });
    expect(p.updatedAt).toBe("");
  });
});

describe("computeBandHalfWidth — the empiricalMultiplier input (FIX-J, item 16: the LAST multiplier)", () => {
  test("byte-compat: absent / null / NaN / exactly ×1.00 → no row, no note, byte-identical result", () => {
    const base = run({ confidence: "HIGH" });
    expect(JSON.stringify(run({ confidence: "HIGH", empiricalMultiplier: null }))).toBe(JSON.stringify(base));
    expect(JSON.stringify(run({ confidence: "HIGH", empiricalMultiplier: 1 }))).toBe(JSON.stringify(base));
    expect(JSON.stringify(run({ confidence: "HIGH", empiricalMultiplier: Number.NaN }))).toBe(JSON.stringify(base));
    expect(base.multipliers).toHaveLength(0);
    expect(base.notes.some((n) => n.includes("Empirical band calibration"))).toBe(false);
  });

  test("a learned ×1.29 widens the base as the LAST multiplier with its own reason + note", () => {
    const r = run({ confidence: "MEDIUM", earningsVolatilityPct: 10, empiricalMultiplier: 1.29 });

    expect(r.halfWidthAnnualPct).toBeCloseTo(27.9, 6);
    expect(r.multipliers.map((m) => m.reason)).toEqual(["Earnings volatility 10%", "Empirical band calibration"]);
    expect(r.multipliers[1]!.factor).toBeCloseTo(1.29, 6);
    expect(r.notes.some((n) => n.startsWith("Empirical band calibration ×1.29"))).toBe(true);
    expect(r.notes.some((n) => n.includes("the ledger's own measured band coverage"))).toBe(true);
  });

  test("the learned multiplier still serves UNDER the 60%/yr hard cap", () => {
    const r = run({
      confidence: "LOW",
      honestyGrade: "C",
      liquidityTier: "illiquid",
      daysToNextResults: 0,
      empiricalMultiplier: 1.35,
    });

    expect(r.halfWidthAnnualPct).toBe(BAND_HARD_CAP_PCT);
    expect(r.notes.some((n) => n.includes("hard-capped at 60%/yr"))).toBe(true);
    expect(r.multipliers[r.multipliers.length - 1]!.reason).toBe("Empirical band calibration");
  });

  test("a multiplier below ×1.00 NARROWS (the too-wide case is honest too — the base re-learns down)", () => {
    const r = run({ confidence: "HIGH", empiricalMultiplier: 0.87 });

    expect(r.halfWidthAnnualPct).toBeCloseTo(13.1, 6);
    expect(r.multipliers[0]!.factor).toBeCloseTo(0.87, 6);
  });
});

describe("computeBandHalfWidth — the unified confidence (A6)", () => {
  test("grade C downgrades HIGH one notch → MEDIUM (base 15 → 18)", () => {
    const r = run({ confidence: "HIGH", honestyGrade: "C" });
    expect(r.effectiveConfidence).toBe("MEDIUM");
    expect(r.baseHalfWidthAnnualPct).toBe(18);
  });

  test("grade C downgrades MEDIUM one notch → LOW, and LOW stays LOW", () => {
    expect(run({ confidence: "MEDIUM", honestyGrade: "C" }).effectiveConfidence).toBe("LOW");
    const lowStays = run({ confidence: "LOW", honestyGrade: "C" });
    expect(lowStays.effectiveConfidence).toBe("LOW");
    expect(lowStays.halfWidthAnnualPct).toBeCloseTo(24 * 1.25, 9);
  });

  test("HARD TO JUDGE caps HIGH at MEDIUM; with grade C both apply sequentially (HIGH → LOW)", () => {
    const cap = run({ confidence: "HIGH", disagreementVerdict: "HARD TO JUDGE" });
    expect(cap.effectiveConfidence).toBe("MEDIUM");
    expect(cap.baseHalfWidthAnnualPct).toBe(18);
    const both = run({ confidence: "HIGH", disagreementVerdict: "HARD TO JUDGE", honestyGrade: "C" });
    expect(both.effectiveConfidence).toBe("LOW");
    expect(both.halfWidthAnnualPct).toBeCloseTo(24 * 1.15 * 1.25, 9);
  });

  test("other verdicts (MIXED / HIGH CONVICTION / UNKNOWN) never move the tier", () => {
    for (const verdict of ["MIXED", "HIGH CONVICTION", "UNKNOWN"]) {
      expect(run({ confidence: "HIGH", disagreementVerdict: verdict }).effectiveConfidence).toBe("HIGH");
    }
  });

  test("a downgrade note names the move (never silent)", () => {
    const r = run({ confidence: "HIGH", honestyGrade: "C" });
    expect(r.notes.some((n) => n.includes("downgraded the confidence one notch (HIGH → MEDIUM)"))).toBe(true);
  });
});

describe("computeBandHalfWidth — the multipliers (each ONLY when present)", () => {
  test("empty input → the assumed MEDIUM ±18 base, zero multipliers, honest fallback note", () => {
    const r = run({});
    expect(r.halfWidthAnnualPct).toBe(18);
    expect(r.baseHalfWidthAnnualPct).toBe(18);
    expect(r.effectiveConfidence).toBe("MEDIUM");
    expect(r.multipliers).toHaveLength(0);
    expect(r.notes.some((n) => n.includes("MEDIUM base band (±18%/yr) is assumed"))).toBe(true);
  });

  test("earnings volatility: ×(1+min(0.4, vol/50)) — 10% → ×1.2, 25% caps at ×1.4", () => {
    expect(run({ earningsVolatilityPct: 10 }).halfWidthAnnualPct).toBeCloseTo(18 * 1.2, 9);
    expect(run({ earningsVolatilityPct: 25 }).halfWidthAnnualPct).toBeCloseTo(18 * 1.4, 9);

    const r = run({ earningsVolatilityPct: 25 });
    expect(r.multipliers[0]?.reason).toBe("Earnings volatility 25%");
    expect(r.notes.some((n) => n.includes("lumpy earnings widen"))).toBe(true);
  });

  test("nifty realized vol: > 28 → ×1.4, > 20 → ×1.2, ≤ 20 → nothing", () => {
    expect(run({ niftyRealizedVolPct: 30 }).halfWidthAnnualPct).toBeCloseTo(18 * 1.4, 9);
    expect(run({ niftyRealizedVolPct: 25 }).halfWidthAnnualPct).toBeCloseTo(18 * 1.2, 9);
    expect(run({ niftyRealizedVolPct: 18 }).multipliers).toHaveLength(0);
  });

  test("liquidity tiers: micro ×1.3, illiquid ×1.5, small ×1.1; large/mid add nothing", () => {
    expect(run({ liquidityTier: "micro" }).halfWidthAnnualPct).toBeCloseTo(18 * 1.3, 9);
    expect(run({ liquidityTier: "illiquid" }).halfWidthAnnualPct).toBeCloseTo(18 * 1.5, 9);
    expect(run({ liquidityTier: "small" }).halfWidthAnnualPct).toBeCloseTo(18 * 1.1, 9);
    expect(run({ liquidityTier: "large" }).multipliers).toHaveLength(0);
    expect(run({ liquidityTier: "mid" }).multipliers).toHaveLength(0);

    expect(run({ liquidityTier: "illiquid" }).notes.some((n) => n.includes("ILLIQUID"))).toBe(true);
  });

  test("days to results: ≤ 42 (incl. 0 and 42) → ×1.3; 43 → nothing", () => {
    expect(run({ daysToNextResults: 21 }).halfWidthAnnualPct).toBeCloseTo(18 * 1.3, 9);
    expect(run({ daysToNextResults: 0 }).halfWidthAnnualPct).toBeCloseTo(18 * 1.3, 9);
    expect(run({ daysToNextResults: 42 }).halfWidthAnnualPct).toBeCloseTo(18 * 1.3, 9);
    expect(run({ daysToNextResults: 43 }).multipliers).toHaveLength(0);

    expect(run({ daysToNextResults: 21 }).multipliers[0]?.reason).toBe("Results in 3 weeks");
    expect(run({ daysToNextResults: 5 }).multipliers[0]?.reason).toBe("Results within a week");
  });
});

describe("computeBandHalfWidth — the final width (product, 1dp, the 60 cap)", () => {
  test("the worked composition: HIGH + grade C + micro + results in 3 weeks → 38.0", () => {

    const r = run({ confidence: "HIGH", honestyGrade: "C", liquidityTier: "micro", daysToNextResults: 21 });
    expect(r.baseHalfWidthAnnualPct).toBe(18);
    expect(r.halfWidthAnnualPct).toBeCloseTo(38, 9);
    expect(r.multipliers.map((m) => m.reason)).toEqual([
      "Data grade C",
      "Microcap liquidity",
      "Results in 3 weeks",
    ]);
  });

  test("the everything-stack is hard-capped at 60 with the cap note", () => {
    const r = run({
      confidence: "LOW",
      honestyGrade: "C",
      disagreementVerdict: "HARD TO JUDGE",
      earningsVolatilityPct: 25,
      niftyRealizedVolPct: 30,
      liquidityTier: "illiquid",
      daysToNextResults: 0,
    });

    expect(r.halfWidthAnnualPct).toBe(BAND_HARD_CAP_PCT);
    expect(BAND_HARD_CAP_PCT).toBe(60);
    expect(r.notes.some((n) => n.includes("hard-capped at 60%/yr"))).toBe(true);
    expect(r.multipliers).toHaveLength(6);
  });

  test("multipliers compose multiplicatively in application order (fixed order)", () => {
    const r = run({ earningsVolatilityPct: 10, liquidityTier: "small", daysToNextResults: 10 });

    expect(r.halfWidthAnnualPct).toBeCloseTo(30.9, 9);
    expect(r.multipliers.map((m) => m.reason)).toEqual([
      "Earnings volatility 10%",
      "Smallcap liquidity",

      "Results in 2 weeks",
    ]);
  });

  test("v1.9.3 (G-5): ±Infinity inputs are nonsense, not extremes — they apply NOTHING (the null-honest contract)", () => {
    const r = run({ earningsVolatilityPct: Number.POSITIVE_INFINITY, niftyRealizedVolPct: Number.POSITIVE_INFINITY });
    expect(r.halfWidthAnnualPct).toBe(18);
    expect(r.multipliers).toHaveLength(0);
  });
});

describe("computeBandHalfWidth — null-honesty (absent = no opinion)", () => {
  test("NaN and negative inputs apply nothing (never a narrowing multiplier)", () => {
    const r = run({ earningsVolatilityPct: Number.NaN, niftyRealizedVolPct: -30, daysToNextResults: -7 });
    expect(r.halfWidthAnnualPct).toBe(18);
    expect(r.multipliers).toHaveLength(0);
  });

  test("an explicit caller base is honored — other band systems ride the same multipliers", () => {
    const r = run({ baseHalfWidthAnnualPct: 10, confidence: "LOW", liquidityTier: "micro" });
    expect(r.baseHalfWidthAnnualPct).toBe(10);
    expect(r.halfWidthAnnualPct).toBeCloseTo(13, 9);
    expect(r.notes.some((n) => n.includes("supplied by the caller"))).toBe(true);
  });

  test("every applied multiplier carries a short reason + a human-readable note (never silently)", () => {
    const r = run({ confidence: "HIGH", honestyGrade: "C", earningsVolatilityPct: 20 });
    expect(r.multipliers).toHaveLength(2);
    for (const m of r.multipliers) {
      expect(m.reason.length).toBeGreaterThan(0);
      expect(m.factor).toBeGreaterThan(1);
    }

    expect(r.notes.length).toBeGreaterThanOrEqual(r.multipliers.length + 1);
    expect(r.notes.some((n) => n.includes("never silently") || n.includes("widens"))).toBe(true);
  });
});

describe("ROUND-2 Wave 1 (E1): the measured OHLC range-volatility rail", () => {
  test("absent → byte-identical with the base (no row, no note)", () => {
    const r = run({ confidence: "HIGH" });
    expect(r.halfWidthAnnualPct).toBe(15);
    expect(r.multipliers).toHaveLength(0);
    expect(r.notes.some((n) => n.includes("OHLC"))).toBe(false);
  });

  test("at/below the 30%/yr reference → no widening (exactly ×1.0 is no opinion)", () => {
    const at = run({ confidence: "HIGH", ohlcVolPct: 30 });
    expect(at.halfWidthAnnualPct).toBe(15);
    expect(at.multipliers).toHaveLength(0);
    const below = run({ confidence: "HIGH", ohlcVolPct: 12.5 });
    expect(below.halfWidthAnnualPct).toBe(15);
    expect(below.multipliers).toHaveLength(0);
  });

  test("above the reference widens by the GARCH law: 45% → ×1.3 (hand-derived)", () => {

    const r = run({ confidence: "HIGH", ohlcVolPct: 45 });
    expect(r.halfWidthAnnualPct).toBeCloseTo(19.5, 9);
    expect(r.multipliers.map((m) => m.reason)).toEqual(["Measured OHLC range volatility 45%"]);
    expect(r.notes.some((n) => n.includes("Parkinson/Garman–Klass/Yang–Zhang"))).toBe(true);
    expect(r.notes.some((n) => n.includes("only ever widens"))).toBe(true);
  });

  test("70% → capped ×1.4 (the same cap as the GARCH leg)", () => {

    const r = run({ confidence: "HIGH", ohlcVolPct: 70 });
    expect(r.halfWidthAnnualPct).toBeCloseTo(21, 9);
  });

  test("junk inputs (0, −5, NaN, Infinity) are absent, not extremes — byte-identical", () => {
    for (const junk of [0, -5, Number.NaN, Number.POSITIVE_INFINITY]) {
      const r = run({ confidence: "HIGH", ohlcVolPct: junk });
      expect(r.halfWidthAnnualPct).toBe(15);
      expect(r.multipliers).toHaveLength(0);
    }
  });

  test("composes with the other multipliers in application order", () => {

    const r = run({ confidence: "HIGH", ohlcVolPct: 45, liquidityTier: "small" });
    expect(r.halfWidthAnnualPct).toBeCloseTo(21.5, 9);
    expect(r.multipliers.map((m) => m.reason)).toEqual([
      "Measured OHLC range volatility 45%",
      "Smallcap liquidity",
    ]);
  });
});
