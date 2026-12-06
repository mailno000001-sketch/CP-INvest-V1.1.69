import { describe, expect, test } from "bun:test";
import {
  assembleSwingExits,
  chandelierExit,
  hardLossStop,
  timeStop,
  type ExitBar,
} from "../../src/lib/engine/swing-exits";

const ADVISORY = "advisory overlay — never an auto-sell";

const HARDLOSS_LINE =
  "the app's own hard-loss discipline — losses beyond the line are never averaged down";

function bar(i: number, h: number, l: number, c: number): ExitBar {
  return { dateKey: `d${i}`, h, l, c };
}

function setA(): ExitBar[] {
  const bars: ExitBar[] = [];
  for (let i = 0; i < 30; i++) {
    if (i < 8) bars.push(bar(i, 120, 117, 119));
    else if (i === 26) bars.push(bar(i, 110, 107, 108.5));
    else bars.push(bar(i, 108, 105, 106));
  }
  return bars;
}

describe("CHANDELIER — the ratcheting trailing stop", () => {
  test("30-bar set: anchor 110 over the last 22 bars, ATR 2, mult 3 → stop 104", () => {

    const r = chandelierExit(setA(), 100, 2);
    expect(r.stopPrice).toBeCloseTo(104, 6);
    expect(r.anchorHigh).toBeCloseTo(110, 6);
    expect(r.barsSinceHigh).toBe(3);
    expect(r.note).toContain(ADVISORY);
  });

  test("shorter window via period 3: anchor 108 → stop 102, 0 bars since the high", () => {

    const r = chandelierExit(setA(), 100, 2, 3, 3);
    expect(r.stopPrice).toBeCloseTo(102, 6);
    expect(r.anchorHigh).toBeCloseTo(108, 6);
    expect(r.barsSinceHigh).toBe(0);
  });

  test("floor rule: a falling window computes 89 but the entry floor 94 wins", () => {

    const bars: ExitBar[] = [];
    for (let i = 0; i < 22; i++) bars.push(bar(i, 95 - i, 93 - i, 94 - i));
    const r = chandelierExit(bars, 100, 2);
    expect(r.stopPrice).toBeCloseTo(94, 6);
    expect(r.anchorHigh).toBeCloseTo(95, 6);
    expect(r.barsSinceHigh).toBe(21);
    expect(r.note).toContain("floor");
    expect(r.note).toContain("never moves down");
    expect(r.note).toContain(ADVISORY);
  });

  test("a rising window ending at its high: anchor at the newest bar, 0 bars since", () => {

    const bars: ExitBar[] = [];
    for (let i = 0; i < 22; i++) bars.push(bar(i, 89 + i, 87 + i, 88 + i));
    const r = chandelierExit(bars, 100, 2);
    expect(r.stopPrice).toBeCloseTo(104, 6);
    expect(r.anchorHigh).toBeCloseTo(110, 6);
    expect(r.barsSinceHigh).toBe(0);
  });

  test("a repeated anchor high counts from its MOST RECENT occurrence", () => {

    const bars = [
      bar(0, 110, 108, 109),
      bar(1, 108, 106, 107),
      bar(2, 110, 108, 109),
      bar(3, 107, 105, 106),
    ];
    const r = chandelierExit(bars, 100, 2);
    expect(r.anchorHigh).toBeCloseTo(110, 6);
    expect(r.barsSinceHigh).toBe(1);
    expect(r.stopPrice).toBeCloseTo(104, 6);
  });

  test("ATR null → stopPrice null; the anchor and bar count are still stated", () => {
    const r = chandelierExit(setA(), 100, null);
    expect(r.stopPrice).toBeNull();
    expect(r.anchorHigh).toBeCloseTo(110, 6);
    expect(r.barsSinceHigh).toBe(3);
    expect(r.note).toContain("ATR");
    expect(r.note).toContain(ADVISORY);
  });

  test("a NaN, zero or negative ATR is refused, never propagated", () => {

    for (const bad of [Number.NaN, 0, -2]) {
      const r = chandelierExit(setA(), 100, bad);
      expect(r.stopPrice).toBeNull();
      expect(r.anchorHigh).toBeCloseTo(110, 6);
    }
  });

  test("no bars at all → anchorHigh null, stopPrice null", () => {
    const r = chandelierExit([], 100, 2);
    expect(r.stopPrice).toBeNull();
    expect(r.anchorHigh).toBeNull();
    expect(r.barsSinceHigh).toBe(0);
    expect(r.note).toContain(ADVISORY);
  });

  test("an invalid period is named and refused", () => {
    const r = chandelierExit(setA(), 100, 2, 3, 0);
    expect(r.stopPrice).toBeNull();
    expect(r.anchorHigh).toBeNull();
    expect(r.barsSinceHigh).toBe(0);
    expect(r.note).toContain("refused");
  });
});

describe("TIME STOP — the expected-move window", () => {
  test("boundaries with the default 4-bar expected window", () => {

    expect(timeStop(4).verdict).toBe("WITHIN_WINDOW");
    expect(timeStop(5).verdict).toBe("REVIEW");
    expect(timeStop(8).verdict).toBe("REVIEW");
    expect(timeStop(9).verdict).toBe("TIME_EXIT");
    expect(timeStop(0).verdict).toBe("WITHIN_WINDOW");
    expect(timeStop(9).barsHeld).toBe(9);
    expect(timeStop(9).note).toContain("capital rotation beats hope");
    expect(timeStop(4).note).toContain(ADVISORY);
  });

  test("a custom 6-bar window moves all three boundaries", () => {

    expect(timeStop(6, 6).verdict).toBe("WITHIN_WINDOW");
    expect(timeStop(7, 6).verdict).toBe("REVIEW");
    expect(timeStop(12, 6).verdict).toBe("REVIEW");
    expect(timeStop(13, 6).verdict).toBe("TIME_EXIT");
    expect(timeStop(13, 6).note).toContain(ADVISORY);
  });

  test("a non-finite bars-held count is refused — a bad number never becomes a sell signal", () => {

    const r = timeStop(Number.NaN);
    expect(r.verdict).toBe("WITHIN_WINDOW");
    expect(r.barsHeld).toBe(0);
    expect(r.note).toContain("refused");
    expect(r.note).toContain(ADVISORY);
  });
});

describe("The hard-loss line — 7.5% (the app's own discipline)", () => {
  test("a close exactly at the line is a breach: entry 100 → stop 92.50, close 92.50", () => {

    const r = hardLossStop(100, 92.5);
    expect(r.stopPrice).toBeCloseTo(92.5, 6);
    expect(r.breached).toBe(true);
    expect(r.lossPctIfBreached).toBeCloseTo(7.5, 6);
    expect(r.note).toContain("7.50%");
    expect(r.note).toContain(HARDLOSS_LINE);
    expect(r.note).toContain(ADVISORY);
  });

  test("one paisa above the line holds it", () => {

    const r = hardLossStop(100, 92.51);
    expect(r.stopPrice).toBeCloseTo(92.5, 6);
    expect(r.breached).toBe(false);
    expect(r.lossPctIfBreached).toBeNull();
  });

  test("a deep breach states the actual loss: close 90 → 10%", () => {

    const r = hardLossStop(100, 90);
    expect(r.breached).toBe(true);
    expect(r.lossPctIfBreached).toBeCloseTo(10, 6);
    expect(r.note).toContain(HARDLOSS_LINE);
  });

  test("no usable latest close → the line stands untested (breached null)", () => {

    const r = hardLossStop(100, null);
    expect(r.stopPrice).toBeCloseTo(92.5, 6);
    expect(r.breached).toBeNull();
    expect(r.lossPctIfBreached).toBeNull();
    expect(r.note).toContain(HARDLOSS_LINE);
    expect(hardLossStop(100, Number.NaN).breached).toBeNull();
  });

  test("custom entry and pct: entry 200, 5% → stop 190; close 185 → 7.5% loss", () => {

    const r = hardLossStop(200, 185, 5);
    expect(r.stopPrice).toBeCloseTo(190, 6);
    expect(r.breached).toBe(true);
    expect(r.lossPctIfBreached).toBeCloseTo(7.5, 6);
  });
});

function assemblyBars(lastClose: number): ExitBar[] {
  const bars: ExitBar[] = [bar(0, 100, 97, 98)];
  for (let i = 1; i < 22; i++) bars.push(bar(i, 96, 92, lastClose));
  return bars;
}

describe("ASSEMBLY — precedence HARDLOSS > TIME > CHANDELIER", () => {
  test("time and chandelier both fire, Hard loss quiet → TIME wins", () => {

    const asm = assembleSwingExits(assemblyBars(93), 100, 9, 93, 2);
    expect(asm.chandelier.stopPrice).toBeCloseTo(94, 6);
    expect(asm.chandelier.anchorHigh).toBeCloseTo(100, 6);
    expect(asm.chandelier.barsSinceHigh).toBe(21);
    expect(asm.time.verdict).toBe("TIME_EXIT");
    expect(asm.hardLoss.breached).toBe(false);
    expect(asm.hardLoss.stopPrice).toBeCloseTo(92.5, 6);
    expect(asm.strongestSignal).toBe("TIME");
    expect(asm.summary).toContain("Strongest signal: TIME");
    expect(asm.summary).toContain("94.00");
    expect(asm.summary).toContain("92.50");
    expect(asm.summary).toContain("93.00");
    expect(asm.summary).toContain("capital rotation beats hope");
    expect(asm.summary).toContain(ADVISORY);
  });

  test("a breached Hard loss line outranks time and chandelier", () => {

    const asm = assembleSwingExits(assemblyBars(90), 100, 9, 90, 2);
    expect(asm.hardLoss.breached).toBe(true);
    expect(asm.hardLoss.lossPctIfBreached).toBeCloseTo(10, 6);
    expect(asm.chandelier.stopPrice).toBeCloseTo(94, 6);
    expect(asm.time.verdict).toBe("TIME_EXIT");
    expect(asm.strongestSignal).toBe("HARDLOSS");
    expect(asm.summary).toContain("Strongest signal: HARDLOSS");
    expect(asm.summary).toContain("10.00%");
    expect(asm.summary).toContain(ADVISORY);
  });

  test("only the chandelier fires → CHANDELIER", () => {

    const asm = assembleSwingExits(assemblyBars(93.5), 100, 3, 93.5, 2);
    expect(asm.chandelier.stopPrice).toBeCloseTo(94, 6);
    expect(asm.time.verdict).toBe("WITHIN_WINDOW");
    expect(asm.hardLoss.breached).toBe(false);
    expect(asm.strongestSignal).toBe("CHANDELIER");
    expect(asm.summary).toContain("Strongest signal: CHANDELIER");
  });

  test("nothing fires → NONE", () => {

    const asm = assembleSwingExits(assemblyBars(95.5), 100, 3, 95.5, 2);
    expect(asm.strongestSignal).toBe("NONE");
    expect(asm.summary).toContain("Strongest signal: NONE");
    expect(asm.summary).toContain(ADVISORY);
  });

  test("ATR null: the chandelier cannot fire even below its would-be stop", () => {

    const asm = assembleSwingExits(assemblyBars(93), 100, 2, 93, null);
    expect(asm.chandelier.stopPrice).toBeNull();
    expect(asm.hardLoss.breached).toBe(false);
    expect(asm.strongestSignal).toBe("NONE");
    expect(asm.summary).toContain("no stop");
    expect(asm.summary).toContain(ADVISORY);
  });
});
