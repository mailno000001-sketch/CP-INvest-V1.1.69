import { describe, expect, test } from "bun:test";
import {
  applyMastersConvictionModifiers,
      MASTERS_BOOST_MIN_QUALITY,
  type SwingSetupResult,
  } from "../../src/lib/engine/swing-setup";

function reading(overrides?: Partial<SwingSetupResult>): SwingSetupResult {
  return {
    symbol: "TEST",
    trend: "UP",
    rsi14: 40,
    setup: "PULLBACK_TO_SUPPORT",
    quality: "B",
    entryLow: 100,
    entryHigh: 102,
    stop: 98,
    target: 106,
    notes: ["base note"],
    signal: "BUY",
    conviction: "MEDIUM",
    riskRewardRatio: 2,
    stopPct: 4,
    targetPct: 8,
    atr: 1,
    reasons: ["base reason"],
    ...overrides,
  };
}

describe("applyMastersConvictionModifiers — null-honesty first", () => {
  test("absent context ⇒ the reading is returned untouched (byte-identical object)", () => {
    const r = reading();
    expect(applyMastersConvictionModifiers(r, null)).toBe(r);
    expect(applyMastersConvictionModifiers(r, undefined)).toBe(r);
    expect(applyMastersConvictionModifiers(r, {})).toBe(r);
  });

  test("NO_SETUP rows and null-conviction rows are never modified (cash needs no modifiers)", () => {
    const noSetup = reading({ setup: "NO_SETUP", signal: "NONE", conviction: null });
    expect(applyMastersConvictionModifiers(noSetup, {
      trendTemplate: { passed: true, score: 8, maxScore: 8 },
    })).toBe(noSetup);
  });

  test("a template that abstains (insufficient history) names itself and moves nothing", () => {
    const out = applyMastersConvictionModifiers(reading(), {
      trendTemplate: { passed: null, score: 0, maxScore: 8 },
    });
    expect(out.conviction).toBe("MEDIUM");
    expect(out.notes.some((n) => n.includes("Trend Template abstained"))).toBe(true);
  });
});

describe("corroboration — the capped, quality-gated boost", () => {
  test("full Trend Template pass on a B-quality setup ⇒ +1 level only (cap)", () => {
    const out = applyMastersConvictionModifiers(reading({ conviction: "MEDIUM", quality: "B" }), {
      trendTemplate: { passed: true, score: 8, maxScore: 8 },
    });
    expect(out.conviction).toBe("HIGH");
    expect(out.signal).toBe("BUY");
    expect((out.reasons ?? []).some((x) => x.includes("SW-02"))).toBe(true);
    expect((out.reasons ?? []).some((x) => x.includes("Trend Template"))).toBe(true);
  });

  test("a HIGH setup with a full template pass stays HIGH (clamped, never a 4th level)", () => {
    const out = applyMastersConvictionModifiers(reading({ conviction: "HIGH", quality: "A" }), {
      trendTemplate: { passed: true, score: 8, maxScore: 8 },
    });
    expect(out.conviction).toBe("HIGH");
  });

  test("corroboration NEVER lifts a C/D-quality setup — the discipline stays with the setup's own legs", () => {
    const out = applyMastersConvictionModifiers(reading({ conviction: "MEDIUM", quality: "C" }), {
      trendTemplate: { passed: true, score: 8, maxScore: 8 },
    });
    expect(out.conviction).toBe("MEDIUM");
    expect(out.notes.some((n) => n.includes("cannot lift"))).toBe(true);
    expect(MASTERS_BOOST_MIN_QUALITY.has("A")).toBe(true);
    expect(MASTERS_BOOST_MIN_QUALITY.has("B")).toBe(true);
    expect(MASTERS_BOOST_MIN_QUALITY.has("C")).toBe(false);
    expect(MASTERS_BOOST_MIN_QUALITY.has("D")).toBe(false);
  });

  test("a veto can drop a BUY to WATCH — the swing engine now obeys the masters' trend filters", () => {
    const out = applyMastersConvictionModifiers(reading({ conviction: "MEDIUM", signal: "BUY", quality: "B" }), {
      trendTemplate: { passed: false, score: 4, maxScore: 8 },
    });
    expect(out.signal).toBe("WATCH");
  });

  test("a veto on a LOW conviction stays LOW (floored, never negative)", () => {
    const out = applyMastersConvictionModifiers(reading({ conviction: "LOW", signal: "WATCH" }), {
      trendTemplate: { passed: false, score: 2, maxScore: 8 },
    });
    expect(out.conviction).toBe("LOW");
  });
});

describe("mixed contexts — veto beats boost within one call", () => {
  test("a weak template on a HIGH setup ⇒ the veto lands (net −1, quality gate respected)", () => {
    const out = applyMastersConvictionModifiers(reading({ conviction: "HIGH", quality: "B" }), {
      trendTemplate: { passed: false, score: 4, maxScore: 8 },
    });
    expect(out.conviction).toBe("MEDIUM");
  });

  test("the modifier line lands in notes with the verdict transition named", () => {
    const out = applyMastersConvictionModifiers(reading(), {
      trendTemplate: { passed: true, score: 8, maxScore: 8 },
    });
    expect(out.notes.some((n) => n.includes("MASTERS' VERDICT MODIFIERS"))).toBe(true);
    expect(out.notes.some((n) => n.includes("MEDIUM → HIGH"))).toBe(true);
  });
});
