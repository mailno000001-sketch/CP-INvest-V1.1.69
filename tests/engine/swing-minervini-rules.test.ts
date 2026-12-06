import { describe, expect, test } from "bun:test";
import {
  minerviniStageAnalysis,
  minerviniFiftyTwoWeekProximity,
  minerviniMarketTimingGate,
  minerviniSellRuleChecklist,
  minerviniVelocityMath,
  minerviniRulesSelfTest,
  STAGE_MIN_BARS,
  PROXIMITY_STRIKING_MAX_PCT,
  PROXIMITY_WITHIN_PCT,
  SELL_UPDAY_SHARE_PCT,
} from "../../src/lib/engine/swing-minervini-rules";
import type { PatternBar } from "../../src/lib/engine/swing-patterns";

function bar(dateKey: string, o: number, h: number, l: number, c: number, v: number): PatternBar {
  return { dateKey, o, h, l, c, v };
}

function flatBars(n: number, c: number, v = 1000): PatternBar[] {
  return Array.from({ length: n }, (_, i) => bar(`f${i}`, c, c, c, c, v));
}

function upTape(n = 340): PatternBar[] {
  return Array.from({ length: n }, (_, i) => {
    const c = 100 + i * 1.2 + Math.sin(i / 5) * 3;
    return bar(`u${i}`, c, c + 2, c - 2, c, i % 7 === 0 ? 5000 : 1000 + i);
  });
}

function downTape(n = 340): PatternBar[] {
  return Array.from({ length: n }, (_, i) => {
    const c = 900 - i * 1.4 + Math.sin(i / 5) * 3;
    return bar(`d${i}`, c, c + 2, c - 2, c, 1000);
  });
}

describe("SWING-MINERVINI-RULES · stage analysis [SW-143..SW-146 · SW-531 · SW-532]", () => {
  test("abstains under the SMA200 regime floor — never a guessed stage", () => {
    const read = minerviniStageAnalysis(flatBars(STAGE_MIN_BARS - 1, 100));
    expect(read.stage).toBeNull();
    expect(read.buyable).toBeNull();
    expect(read.note).toContain("ABSTAINS");
  });

  test("a flat tape is Stage 1 neglect — never buyable", () => {
    const read = minerviniStageAnalysis(flatBars(330, 100));
    expect(read.stage).toBe(1);
    expect(read.buyable).toBe(false);
    expect(read.note).toContain("Stage 1");
    expect(read.transitionPassed).toBe(false);
  });

  test("a steady stair-step advance is Stage 2 — the only buyable stage", () => {
    const read = minerviniStageAnalysis(upTape());
    expect(read.stage).toBe(2);
    expect(read.buyable).toBe(true);
    expect(read.transitionPassed).toBe(true);
    for (const t of read.transition) {
      expect(t.pass).toBe(true);
    }
    expect(read.note).toContain("SW-144");
  });

  test("a steady decline is Stage 4 — the never-long stage", () => {
    const read = minerviniStageAnalysis(downTape());
    expect(read.stage).toBe(4);
    expect(read.buyable).toBe(false);
    expect(read.note).toContain("SW-146");
  });

  test("the Stage-1-to-2 transition checklist carries the six book points in order", () => {
    const read = minerviniStageAnalysis(upTape());
    expect(read.transition.map((t) => t.id)).toEqual([1, 2, 3, 4, 5, 6]);
    expect(read.transition[0]!.label).toContain("150-day and 200-day");
    expect(read.transition[3]!.label).toContain("higher highs and higher lows");
    expect(read.transition[4]!.label).toContain("volume spikes");
  });

  test("determinism: the same bars twice → the identical read", () => {
    const a = minerviniStageAnalysis(upTape());
    const b = minerviniStageAnalysis(upTape());
    expect(a).toEqual(b);
  });
});

describe("SWING-MINERVINI-RULES · 52-week proximity [SW-142 · SW-125]", () => {
  test("at the highs → NEW_HIGH tier", () => {
    const read = minerviniFiftyTwoWeekProximity(upTape());
    expect(read.tier).toBe("NEW_HIGH");
    expect(read.pctBelow52wHigh).toBeLessThanOrEqual(0.5);
  });

  test("a deep decline → FAR tier (outside the template's 25% band)", () => {
    const read = minerviniFiftyTwoWeekProximity(downTape());
    expect(read.tier).toBe("FAR");
    expect(read.pctBelow52wHigh!).toBeGreaterThan(PROXIMITY_WITHIN_PCT);
  });

  test("the striking-distance band boundary: 5–15% off the high", () => {
    const bars = upTape(400).map((b, i, arr) =>
      i === arr.length - 1 ? { ...b, c: b.c * 0.9, l: b.c * 0.9, h: b.c * 0.92 } : b,
    );
    const read = minerviniFiftyTwoWeekProximity(bars);
    expect(read.tier).toBe("STRIKING_DISTANCE");
    expect(read.pctBelow52wHigh!).toBeGreaterThan(PROXIMITY_STRIKING_MAX_PCT - 5);
    expect(read.pctBelow52wHigh!).toBeLessThanOrEqual(PROXIMITY_STRIKING_MAX_PCT);
    expect(read.note).toContain("SW-142");
  });

  test("abstains under 250 bars — a shorter window is not a 52-week window", () => {
    const read = minerviniFiftyTwoWeekProximity(flatBars(200, 100));
    expect(read.tier).toBe("ABSTAINS");
    expect(read.note).toContain("ABSTAINS");
  });
});

describe("SWING-MINERVINI-RULES · market timing gate [SW-384 · SW-392 · SW-381]", () => {
  test("a confirmed up-tape with volume → FAVORS_ENTRIES", () => {
    const read = minerviniMarketTimingGate(upTape(300));
    expect(read.rallyVolumeConfirms).toBe(true);
    expect(read.verdict).toBe("FAVORS_ENTRIES");
    expect(read.note).toContain("SW-384");
  });

  test("down-day volume dominance breaks the rally-confirmation leg → CAUTION", () => {
    const bars = upTape(300).map((b, i) =>
      i % 3 === 0 ? { ...b, c: b.c * 0.98, h: b.c, l: b.c * 0.97, v: 90000 } : { ...b, v: 100 },
    );
    const read = minerviniMarketTimingGate(bars);
    expect(read.rallyVolumeConfirms).toBe(false);
    expect(read.verdict).toBe("CAUTION");
  });

  test("abstains under the 26-session window", () => {
    const read = minerviniMarketTimingGate(upTape(20));
    expect(read.verdict).toBe("ABSTAINS");
    expect(read.upDayVolRatio).toBeNull();
  });

  test("the leaders-above-their-own-lines context rides the note [SW-392]", () => {
    const read = minerviniMarketTimingGate(upTape(300), 55);
    expect(read.note).toContain("55% of the board's candidates");
  });
});

describe("SWING-MINERVINI-RULES · sell-rule checklist [SW-322 · SW-323 · SW-77]", () => {
  test("a balanced oscillating tape → CLEAN (no extension, no climax bar)", () => {
    const bars: PatternBar[] = [];
    for (let i = 0; i < 80; i++) {
      const c = 100 + Math.sin(i / 1.6) * 4;
      bars.push(bar(`c${i}`, c, c + 1, c - 1, c, 1000));
    }
    const read = minerviniSellRuleChecklist(bars);
    expect(read.upDayExtension).toBe(false);
    expect(read.largestUpDay).not.toBe(true);
    expect(read.largestSpread).not.toBe(true);
    expect(read.verdict).toBe("CLEAN");
  });

  test("a 70%+ up-day extension fires the SW-322 warning", () => {
    const bars: PatternBar[] = [];
    for (let i = 0; i < 80; i++) {
      const up = i % 10 < 8;
      const c = 100 + i * (up ? 1.5 : -0.5);
      bars.push(bar(`e${i}`, c, c + 1, c - 1, c, 1000));
    }
    const read = minerviniSellRuleChecklist(bars);
    expect(read.upDaySharePct!).toBeGreaterThanOrEqual(SELL_UPDAY_SHARE_PCT);
    expect(read.upDayExtension).toBe(true);
    expect(read.warnings.join(" ")).toContain("SW-322");
    expect(["CAUTION", "SELL_WATCH"]).toContain(read.verdict);
  });

  test("the largest up day of the window on the LATEST bar fires SW-323", () => {
    const bars: PatternBar[] = [];
    for (let i = 0; i < 80; i++) {
      const c = 100 + Math.sin(i / 4) * 3 + i * 0.08;
      bars.push(bar(`l${i}`, c, c + 1, c - 1, c, 1000));
    }
    const last = bars[bars.length - 1]!;
    bars[bars.length - 1] = { ...last, c: last.c * 1.07, h: last.c * 1.08, l: last.c * 1.05 };
    const read = minerviniSellRuleChecklist(bars);
    expect(read.largestUpDay).toBe(true);
    expect(read.warnings.join(" ")).toContain("SW-323");
  });

  test("abstains on a thin tape", () => {
    const read = minerviniSellRuleChecklist(flatBars(5, 100));
    expect(read.verdict).toBe("ABSTAINS");
  });
});

describe("SWING-MINERVINI-RULES · velocity math [SW-118 · SW-398 · SW-401 · SW-407 · SW-410]", () => {
  test("expectancy: 50% win rate, 20% gains, 10% losses → +5% per trade [SW-398]", () => {
    const read = minerviniVelocityMath({ winRatePct: 50, avgGainPct: 20, avgLossPct: 10 });
    expect(read.expectancyPct).toBe(5);
    expect(read.payoffRatio).toBe(2);
    expect(read.note).toContain("SW-398");
  });

  test("expectancy: 40% win rate, 20%/10% → +2%", () => {
    expect(minerviniVelocityMath({ winRatePct: 40, avgGainPct: 20, avgLossPct: 10 }).expectancyPct).toBe(2);
  });

  test("loss-recovery math: -33% needs +49.3%, -75% needs +300% [SW-401]", () => {
    const read = minerviniVelocityMath({ winRatePct: null, avgGainPct: null, avgLossPct: null });
    expect(read.requiredRecoveryPct.get("-33%")).toBe(49.3);
    expect(read.requiredRecoveryPct.get("-75%")).toBe(300);
  });

  test("the compounding ladder: twelve 10% legs ≈ +213.8%, two 40% legs = +96% [SW-410 · SW-118]", () => {
    const read = minerviniVelocityMath({ winRatePct: 50, avgGainPct: 20, avgLossPct: 10 });
    const twelve = read.compoundingLadder!.find((l) => l.label.startsWith("twelve"))!;
    const two = read.compoundingLadder!.find((l) => l.label.startsWith("two"))!;
    expect(twelve.totalReturnPct).toBeCloseTo(213.8, 1);
    expect(two.totalReturnPct).toBeCloseTo(96, 1);
  });

  test("a sub-2:1 payoff draws the discipline flag [SW-407]", () => {
    const read = minerviniVelocityMath({ winRatePct: 50, avgGainPct: 12, avgLossPct: 10 });
    expect(read.optimalRatioNote).toContain("BELOW the 2:1 discipline");
  });

  test("no closed-trade stats → expectancy abstains, the ladder still states the math", () => {
    const read = minerviniVelocityMath({ winRatePct: null, avgGainPct: null, avgLossPct: null });
    expect(read.expectancyPct).toBeNull();
    expect(read.note).toContain("abstains");
    expect(read.compoundingLadder).toHaveLength(3);
  });
});

describe("SWING-MINERVINI-RULES · the self-test", () => {
  test("minerviniRulesSelfTest: all 14 known-answer checks pass", () => {
    const st = minerviniRulesSelfTest();
    expect(st.checks).toHaveLength(14);
    expect(st.allPass).toBe(true);
  });
});
