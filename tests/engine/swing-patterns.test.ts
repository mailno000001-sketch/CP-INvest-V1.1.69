import { describe, expect, test } from "bun:test";
import {
  minerviniTrendTemplate,
  vcpDetect,
  minerviniFundamentalLegs,
  detectShakeoutPlus3,
  rsPercentileRanks,
  minerviniPostBreakoutMonitor,
  MINERVINI_EPS_CAGR_MIN_PCT,
  MINERVINI_SALES_CAGR_MIN_PCT,
  SHAKEOUT_SWING_WINDOW_BARS,
  SHAKEOUT_PIERCE_BARS,
  MPM_INITIAL_STOP_PCT,
  MPM_WALL_PCT,
  MPM_3R,
  MPM_AVG_GAIN_PCT,
  MPM_SELL_HALF_MULT,
  MPM_CLIMAX_MIN_PCT,
  MPM_CLIMAX_WINDOW_BARS,
  MPM_UPDAY_SHARE_PCT,
  MPM_UPDAY_WINDOW_BARS,
  MPM_TENNIS_BALL_BARS,
  MPM_SQUAT_WINDOW_BARS,
  MINERVINI_PRINCIPLES,
  MINERVINI_STRUCTURE_RULES,
  MINERVINI_DOC_RULE_COUNT,
  MINERVINI_DOC_SECTION_COUNTS,
  MINERVINI_DOC_SOURCE,
  TREND_TEMPLATE_MIN_BARS,
  TREND_TEMPLATE_52W_BARS,
  TREND_TEMPLATE_SMA200_TREND_BARS,
  TREND_TEMPLATE_SMA200_TREND_NEEDS,
  TREND_TEMPLATE_ABOVE_52W_LOW_PCT,
  TREND_TEMPLATE_WITHIN_52W_HIGH_PCT,
  TREND_TEMPLATE_RS_LOOKBACK,
  TREND_TEMPLATE_RS_RANK_MIN,
  TREND_TEMPLATE_RS_RANK_BARS,
  RS_RANK_MIN_UNIVERSE,
  VCP_WINDOW_BARS,
  VCP_MIN_BARS,
  VCP_SWING_NEIGHBOURHOOD,
  VCP_MAX_FIRST_CONTRACTION_PCT,
  VCP_TIGHTENING_RATIO,
  VCP_MAX_FINAL_CONTRACTION_PCT,
  VCP_DRY_UP_RATIO,
  VCP_MIN_CONTRACTIONS,
  VCP_MAX_CONTRACTIONS,
  VCP_VOL_AVG_BARS,
  VCP_PIVOT_VOL_MULT,
  VCP_PIVOT_VOL_WINDOW,
  type PatternBar,
} from "../../src/lib/engine/swing-patterns";

function bar(dateKey: string, c: number, v = 1000, halfRange = 1): PatternBar {
  return { dateKey, o: c, h: c + halfRange, l: c - halfRange, c, v };
}

function linearBars(n: number, base: number, step: number, v = 1000, halfRange = 1): PatternBar[] {
  return Array.from({ length: n }, (_, i) => bar(`d${i}`, base + step * i, v, halfRange));
}

function flatBars(n: number, c: number, v = 1000): PatternBar[] {
  return Array.from({ length: n }, (_, i) => bar(`f${i}`, c, v, 0));
}

const vcpBodyCloses = [
  70, 75, 80, 85, 90, 95,
  99,
  95, 90, 85, 81,
  84, 88, 91,
  95,
  90, 86,
  88, 91,
  92,
  90, 88, 88,
  88, 89, 90, 91,
];

function vcpDetectedBars(): PatternBar[] {
  const prefix = Array.from({ length: 30 }, (_, i) => bar(`p${i}`, 70, 1000, 1));
  const body = vcpBodyCloses.map((c, i) => bar(`v${i}`, c, i >= 20 ? 400 : 1000, 1));
  return [...prefix, ...body];
}

function canonRuleIds(): string[] {
  const ids: string[] = [];
  for (let i = 1; i <= 532; i++) ids.push(`SW-${String(i).padStart(2, "0")}`);
  return ids;
}

const LEGACY_COUNT = 95;
const TOTAL_CANON = 532;

describe("SWING-PATTERNS · the merged two-book canon (Mark Minervini AI_Structured.json 95-item slice + MARK MINIRVINI SWING AI.json — the complete TLSMW 2013 + TTLC 2017 extraction, 532 items)", () => {
  test("the merged canon's inventory: 30 ST + 25 LT + 10 MF + 532 SW = 597 — the whitelist for Minervini is the 532-item SW slice ONLY", () => {
    expect(MINERVINI_DOC_RULE_COUNT).toBe(597);
    expect(MINERVINI_DOC_SECTION_COUNTS).toEqual({ ST: 30, LT: 25, MF: 10, SW: 532 });
    expect(MINERVINI_DOC_SOURCE).toContain("Mark Minervini AI_Structured.json");
    expect(MINERVINI_DOC_SOURCE).toContain("MARK MINIRVINI SWING AI.json");
    expect(MINERVINI_DOC_SOURCE).toContain("532 items");

    const prefixes = new Set(MINERVINI_PRINCIPLES.map((p) => p.id.split("-")[0]));
    expect([...prefixes].sort()).toEqual(["SW"]);
  });

  test("MINERVINI_PRINCIPLES: the 532-item Swing canon, computed verbatim from MINERVINI_CANON (masters-canon.ts)", () => {
    expect(MINERVINI_PRINCIPLES).toHaveLength(TOTAL_CANON);
    const ids = MINERVINI_PRINCIPLES.map((p) => p.id);
    expect(new Set(ids).size).toBe(TOTAL_CANON);
    expect(ids).toEqual(canonRuleIds());
    const legacy = MINERVINI_PRINCIPLES.filter((_, i) => i < LEGACY_COUNT);
    const added = MINERVINI_PRINCIPLES.filter((_, i) => i >= LEGACY_COUNT);
    for (const p of legacy) {
      expect(p.source).toContain("Mark Minervini AI_Structured.json");
      expect(p.source).toContain("Swing Trading");
      expect(p.source).toContain(p.id);
      expect(p.text.length).toBeGreaterThan(40);
    }
    for (const p of added) {
      expect(p.source).toContain("MARK MINIRVINI SWING AI.json");
      expect(p.source).toContain("Swing Trading");
      expect(p.source).toContain(p.id);
      expect(p.text.length).toBeGreaterThan(25);
    }
    const reVerified = legacy.filter((p) => p.source.includes("re-verified against MARK MINIRVINI SWING AI.json"));
    const crossRefed = legacy.filter((p) => p.source.includes("cross-referenced to MARK MINIRVINI SWING AI.json"));
    expect(reVerified).toHaveLength(29);
    expect(crossRefed).toHaveLength(38);
    expect(added).toHaveLength(437);
  });

  test("coverage: measured structures (45 SW cites — the 2026-12-05 two-book pass added the stage/proximity/timing/sell/velocity structures) + principles cover all 532 SW ids — every measured cite ∈ canon ids", () => {
    const structureIds = MINERVINI_STRUCTURE_RULES.flatMap((s) => s.rules);
    expect(structureIds).toHaveLength(45);
    expect(new Set(structureIds).size).toBe(44);
    expect(structureIds.filter((x, i) => structureIds.indexOf(x) !== i)).toEqual(["SW-77"]);

    const canonIds = new Set(canonRuleIds());
    for (const id of structureIds) {
      expect(canonIds.has(id), `measured cite ${id} must be a canon SW id`).toBe(true);
    }

    const combined = [...structureIds, ...MINERVINI_PRINCIPLES.map((p) => p.id)];
    expect(new Set(combined).size).toBe(TOTAL_CANON);
    expect([...new Set(combined)].sort()).toEqual([...canonRuleIds()].sort());

    for (const id of structureIds) {
      expect(id.startsWith("SW-")).toBe(true);
    }
  });

  test("the canon's id scheme: SW-01..SW-532 (legacy slice SW-01..SW-95, two-book additions SW-96..SW-532), zero ST/LT/MF items", () => {
    const count = (prefix: string) => MINERVINI_PRINCIPLES.filter((p) => p.id.startsWith(prefix)).length;
    expect(count("SW-")).toBe(532);
    expect(count("ST-")).toBe(0);
    expect(count("LT-")).toBe(0);
    expect(count("MF-")).toBe(0);
  });

  test("spot-check: the JSON's numbers survive verbatim in the canon", () => {
    const byId = new Map(MINERVINI_PRINCIPLES.map((p) => [p.id, p.text]));
    expect(byId.get("SW-01")).toContain("(1) trend, (2) fundamentals, (3) catalyst, (4) entry point, and (5) exit point");
    expect(byId.get("SW-02")).toContain("all eight criteria");
    expect(byId.get("SW-02")).toContain("no less than 70");
    expect(byId.get("SW-02")).toContain("Investor's Business Daily");
    expect(byId.get("SW-02")).toContain("at least 25 percent above its 52-week low");
    expect(byId.get("SW-03")).toContain("25 to 30 percent off the 52-week low");
    expect(byId.get("SW-09")).toContain("Three out of four times the very best performers show meaningful earnings increases");
    expect(byId.get("SW-152")).toContain("minimum of 20-25 percent");
    expect(byId.get("SW-15")).toContain("Net margin = net income / sales");
    expect(byId.get("SW-29")).toContain("25 percent, then 15, then 8");
    expect(byId.get("SW-29")).toContain("two to six price contractions");
    expect(byId.get("SW-31")).toContain("between 10 and 35 percent");
    expect(byId.get("SW-31")).toContain("as much as 40");
    expect(byId.get("SW-34")).toContain("Never buy while a stock is still undercutting support");
    expect(byId.get("SW-34")).toContain("one, two, or three");
    expect(byId.get("SW-36")).toContain("line of least resistance");
    expect(byId.get("SW-36")).toContain("never chasing more than a few percentage points");
    expect(byId.get("SW-37")).toContain("below the 50-day average");
    expect(byId.get("SW-53")).toContain("1.25 to 2.50 percent");
    expect(byId.get("SW-53")).toContain("10 percent maximum stop");
    expect(byId.get("SW-53")).toContain("no more than 5 to 6 percent");
    expect(byId.get("SW-64")).toContain("more than 10 percent below purchase");
    expect(byId.get("SW-68")).toContain("Tighten stops from 7-8 percent to 5-6 percent");
    expect(byId.get("SW-68")).toContain("Reject volatility-based stop widening");
    expect(byId.get("SW-70")).toContain("Scale stop protection to conditions");
    expect(byId.get("SW-76")).toContain("25 to 50 percent or more over one to three weeks");
    expect(byId.get("SW-77")).toContain("70 percent or more up days over 7-15 days");
    expect(byId.get("SW-77")).toContain("6 to 10 days of accelerated advance");
    expect(byId.get("SW-78")).toContain("largest daily and/or weekly price decline since the Stage 2 advance began");
    expect(byId.get("SW-80")).toContain("First, limit the loss with the initial stop");
    expect(byId.get("SW-80")).toContain("protect the breakeven line");
    expect(byId.get("SW-94")).toContain("capped at 10 percent");
    expect(byId.get("SW-94")).toContain("12.05 percent loss");
    expect(byId.get("SW-94")).toContain("79.89 percent gain");
  });

  test("the measured structures cite their JSON item ids in their notes/details (SW-only)", () => {
    const rsUp = Array.from({ length: 260 }, (_, i) => 1 + 0.001 * i);
    const tt = minerviniTrendTemplate(linearBars(260, 100, 0.4), rsUp);
    for (const c of tt.criteria) {
      expect(c.detail).toContain("[SW-02 #");
    }
    expect(tt.note).toContain("SW-02");

    const fund = minerviniFundamentalLegs({
      epsCagr3y: 30, revenueCagr3y: 25, grossMarginTrendPp: 4,
      epsYoYLatestQuarterPct: 30, salesYoYLatestQuarterPct: 25, latestQuarterLabel: "Sep 2026",
    });
    expect(fund.legs[0]!.detail).toContain("[SW-09]");
    expect(fund.legs[1]!.detail).toContain("[SW-11]");
    expect(fund.legs[2]!.detail).toContain("[SW-15]");

    const vcp = vcpDetect(vcpDetectedBars());
    expect(vcp.note).toContain("[SW-29]");
    expect(vcp.note).toContain("[SW-31]");
    expect(vcp.note).toContain("[SW-36]");
    expect(vcp.note).toContain("[SW-37]");

    const shake = detectShakeoutPlus3([...linearBars(12, 100, 0, 1000, 1), bar("flush", 100.5, 2000, 3.5)]);
    expect(shake.note).toContain("[SW-34]");

    const mpm = minerviniPostBreakoutMonitor(linearBars(30, 95, 0, 1000, 1));
    for (const id of ["SW-64", "SW-68", "SW-70", "SW-76", "SW-77", "SW-78", "SW-80"]) {
      expect(mpm.note).toContain(id);
    }
    for (const id of ["ST-09", "ST-10", "ST-13", "ST-14", "ST-18", "LT-13"]) {
      expect(mpm.note).not.toContain(`[${id}`);
    }
  });
});

describe("SWING-PATTERNS · Minervini trend template [SW-02]", () => {
  test("a clean linear uptrend passes all 8 criteria (hand-derived SMAs)", () => {
    const bars = linearBars(260, 100, 0.4);
    const rsUp = Array.from({ length: 260 }, (_, i) => 1 + 0.001 * i);
    const r = minerviniTrendTemplate(bars, rsUp);

    expect(r.criteria).toHaveLength(8);
    expect(r.criteria.map((c) => c.pass)).toEqual([
      true, true, true, true, true, true, true, true,
    ]);
    expect(r.score).toBe(8);
    expect(r.maxScore).toBe(8);
    expect(r.passed).toBe(true);
    expect(r.note).toContain("8 of 8");

    expect(r.criteria[0].detail).toContain("173.8");
    expect(r.criteria[2].detail).toContain("155.4");
    expect(r.criteria[4].detail).toContain("103.0");
    expect(r.criteria[5].detail).toContain("204.6");
  });

  test("the criteria follow the JSON's own order (RS at #7, price-above-SMA50 at #8)", () => {
    const r = minerviniTrendTemplate(linearBars(260, 100, 0.4));
    const names = r.criteria.map((c) => c.name);
    expect(names[0]).toContain("SMA150 and SMA200");
    expect(names[1]).toContain("SMA150 above SMA200");
    expect(names[2]).toContain("SMA200 trending up");
    expect(names[3]).toContain("SMA50 above SMA150 and SMA200");
    expect(names[4]).toContain("52-week low");
    expect(names[5]).toContain("52-week high");
    expect(names[6]).toContain("RS rank");
    expect(names[7]).toContain("Price above SMA50");
    expect(r.criteria.map((c) => c.id)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
  });

  test("a linear downtrend fails all 8 criteria", () => {
    const bars = linearBars(260, 200, -0.4);
    const rsDown = Array.from({ length: 260 }, (_, i) => 2 - 0.001 * i);
    const r = minerviniTrendTemplate(bars, rsDown);
    expect(r.criteria.map((c) => c.pass)).toEqual([
      false, false, false, false, false, false, false, false,
    ]);
    expect(r.score).toBe(0);
    expect(r.passed).toBe(false);
    expect(r.note).toContain("0 of 8");
  });

  test("boundary — criterion 1: price a hair above SMA200 passes, a hair below fails", () => {
    const mk = (last: number) => [...flatBars(259, 100), bar("last", last, 1000, 0)];
    expect(minerviniTrendTemplate(mk(100.5)).criteria[0].pass).toBe(true);
    const fail = minerviniTrendTemplate(mk(99.5));
    expect(fail.criteria[0].pass).toBe(false);
    expect(fail.criteria[0].detail).toContain("not above both long means");
  });

  test("boundary — criterion 2: SMA150 above SMA200 passes; an inverted stack fails", () => {
    const up = [...flatBars(210, 100), ...flatBars(50, 101)];
    expect(minerviniTrendTemplate(up).criteria[1].pass).toBe(true);
    const down = [...flatBars(210, 101), ...flatBars(50, 100)];
    expect(minerviniTrendTemplate(down).criteria[1].pass).toBe(false);
  });

  test("boundary — criterion 3: a rising SMA200 passes; a flat one fails (strict >)", () => {
    const rsUp = Array.from({ length: 260 }, (_, i) => 1 + 0.001 * i);
    expect(minerviniTrendTemplate(linearBars(260, 100, 0.4), rsUp).criteria[2].pass).toBe(true);
    expect(minerviniTrendTemplate([...flatBars(259, 100), bar("l", 100, 1000, 0)]).criteria[2].pass).toBe(false);
  });

  test("boundary — criterion 5 (the re-pinned 25% above the 52-week low): exactly +25% passes, just under fails", () => {
    const mk = (last: number) => [...flatBars(259, 100), bar("last", last, 1000, 1)];
    expect(minerviniTrendTemplate(mk(125)).criteria[4].pass).toBe(true);
    expect(minerviniTrendTemplate(mk(124.9)).criteria[4].pass).toBe(false);
    expect(minerviniTrendTemplate(mk(125)).criteria[4].detail).toContain("≥ 25%");
    expect(minerviniTrendTemplate(mk(125)).criteria[4].detail).toContain("earlier framework volume used 30");
  });

  test("boundary — criterion 6 (within 25% of the 52-week high): exactly −25% passes, just outside fails", () => {
    const mk = (last: number) => [...flatBars(259, 100), bar("last", last, 1000, 1)];
    expect(minerviniTrendTemplate(mk(75.01)).criteria[5].pass).toBe(true);
    expect(minerviniTrendTemplate(mk(74.99)).criteria[5].pass).toBe(false);
  });

  test("boundary — criterion 7: an RS rank of exactly 70 passes, 69.9 fails (the rank OVERRIDES a falling line)", () => {
    const bars = linearBars(260, 100, 0.4);
    const at = minerviniTrendTemplate(bars, undefined, 70);
    expect(at.criteria[6].pass).toBe(true);
    expect(at.criteria[6].detail).toContain("≥ 70");
    const under = minerviniTrendTemplate(bars, undefined, 69.9);
    expect(under.criteria[6].pass).toBe(false);

    const rsUp = Array.from({ length: 260 }, (_, i) => 1 + 0.001 * i);
    const down = minerviniTrendTemplate(bars, rsUp, 42);
    expect(down.criteria[6].pass).toBe(false);
    expect(down.criteria[6].detail).toContain("RS rank 42");
    expect(down.score).toBe(7);
    expect(down.passed).toBe(false);
  });

  test("criterion 7 without an rsLine abstains; with the rank absent (null) the 6-week rising line decides, LABELLED a fallback", () => {
    const r = minerviniTrendTemplate(linearBars(260, 100, 0.4));
    expect(r.criteria[6].pass).toBeNull();
    expect(r.criteria[6].detail).toContain("no relative-strength line");
    expect(r.score).toBe(7);

    expect(r.passed).toBeNull();
    expect(r.note).toContain("7 of 7");
    expect(r.note).toContain("1 abstained");
    expect(r.note).toContain("WITHHELD");

    const rsUp = Array.from({ length: 260 }, (_, i) => 1 + 0.001 * i);
    const fb = minerviniTrendTemplate(linearBars(260, 100, 0.4), rsUp, null);
    expect(fb.criteria[6].pass).toBe(true);
    expect(fb.criteria[6].detail).toContain("FALLBACK");
    expect(fb.criteria[6].detail).toContain("6 weeks");
    expect(fb.criteria[6].detail).toContain("13-week");
    expect(fb.score).toBe(8);
    expect(fb.passed).toBe(true);
  });

  test("criterion 7's rank guard: out-of-range / non-finite ranks are ignored (fallback or abstain, never a guessed verdict)", () => {
    const bars = linearBars(260, 100, 0.4);
    for (const bad of [-5, 101, Number.NaN, Number.POSITIVE_INFINITY]) {
      const r = minerviniTrendTemplate(bars, undefined, bad);
      expect(r.criteria[6].pass).toBeNull();
    }
  });

  test("boundary — criterion 8: price a hair above SMA50 passes, a hair below fails", () => {
    const mk = (last: number) => [...flatBars(259, 100), bar("last", last, 1000, 0)];
    expect(minerviniTrendTemplate(mk(100.5)).criteria[7].pass).toBe(true);
    expect(minerviniTrendTemplate(mk(99.5)).criteria[7].pass).toBe(false);
  });

  test("210-bar boundary: the 1-month SMA200 slope and both 52-week legs abstain; 5/5 decidable pass — the template WITHHOLDS (never a guessed pass with an incomplete 8-point checklist)", () => {
    const bars = linearBars(210, 100, 0.4);
    const rsUp = Array.from({ length: 210 }, (_, i) => 1 + 0.001 * i);
    const r = minerviniTrendTemplate(bars, rsUp);

    expect(r.criteria.map((c) => c.pass)).toEqual([
      true, true, null, true, null, null, true, true,
    ]);
    expect(r.score).toBe(5);
    expect(r.passed).toBe(null);
    expect(r.criteria[2].detail).toContain("221");
    expect(r.criteria[4].detail).toContain("250");
    expect(r.criteria[5].detail).toContain("250");
    expect(r.note).toContain("5 of 5");
    expect(r.note).toContain("3 abstained");
    expect(r.note).toContain("WITHHELD");
  });

  test("209 bars → full abstain with the reason named on every criterion", () => {
    const r = minerviniTrendTemplate(linearBars(209, 100, 0.4));
    expect(r.passed).toBeNull();
    expect(r.score).toBe(0);
    expect(r.maxScore).toBe(8);
    expect(r.criteria.every((c) => c.pass === null)).toBe(true);
    expect(r.note).toContain("ABSTAINS");
    expect(r.note).toContain("210");
  });

  test("deterministic: the same bars twice → the identical read", () => {
    const bars = linearBars(260, 100, 0.4);
    const rsUp = Array.from({ length: 260 }, (_, i) => 1 + 0.001 * i);
    expect(JSON.stringify(minerviniTrendTemplate(bars, rsUp))).toBe(
      JSON.stringify(minerviniTrendTemplate(bars, rsUp)),
    );
  });
});

describe("SWING-PATTERNS · VCP base scan [SW-29/SW-31/SW-36/SW-37]", () => {
  test("a 3-contraction tightening base with the doc's 50-day volume dry-up is detected", () => {
    const r = vcpDetect(vcpDetectedBars());

    expect(r.detected).toBe(true);
    expect(r.contractions).toBe(3);
    expect(r.lastContractionPct).toBeCloseTo(6.451613, 6);
    expect(r.volumeDryUp).toBe(true);
    expect(r.baseDepthPct).toBeCloseTo(20, 6);
    expect(r.baseLengthBars).toBe(21);
    expect(r.pivot).toBe(93);
    expect(r.pivotTriggered).toBe(false);
    expect(r.pivotVolumeConfirmed).toBe(false);
    expect(r.note).toContain("50-day volume average");
    expect(r.note).toContain("extremely low days");
  });

  test("the doc's own 25→15→8 example ratios pass the 0.6 cap (SW-29 worked example)", () => {
    expect(VCP_TIGHTENING_RATIO).toBe(0.6);
    expect(15 / 25).toBeLessThanOrEqual(VCP_TIGHTENING_RATIO);
    expect(8 / 15).toBeLessThanOrEqual(VCP_TIGHTENING_RATIO);
  });

  test("a breakout bar above the pivot on expanding volume: triggered + volume-confirmed, dry-up intact", () => {
    const bars = vcpDetectedBars();
    bars[bars.length - 1] = bar("bo", 94, 5000, 1);
    const r = vcpDetect(bars);

    expect(r.detected).toBe(true);
    expect(r.contractions).toBe(3);
    expect(r.lastContractionPct).toBeCloseTo(6.451613, 6);
    expect(r.pivot).toBe(93);
    expect(r.pivotTriggered).toBe(true);
    expect(r.pivotVolumeConfirmed).toBe(true);
    expect(r.volumeDryUp).toBe(true);
    expect(r.baseDepthPct).toBeCloseTo(20, 6);
    expect(r.baseLengthBars).toBe(21);
  });

  test("a non-tightening second contraction restarts the chain → NOT detected, residual named", () => {
    const bars = vcpDetectedBars();
    bars[52] = bar("loose", 84, 400, 1);
    const r = vcpDetect(bars);

    expect(r.detected).toBe(false);
    expect(r.contractions).toBe(1);
    expect(r.lastContractionPct).toBeCloseTo(10.752688, 6);
    expect(r.note).toContain("≥ 2");
    expect(r.note).toContain("0.6");
  });

  test("short history: the detected geometry stands but the 50-day volume average abstains (< 50 bars)", () => {
    const short = vcpBodyCloses.map((c, i) => bar(`v${i}`, c, i >= 20 ? 400 : 1000, 1));
    const r = vcpDetect(short);
    expect(r.detected).toBe(true);
    expect(r.contractions).toBe(3);
    expect(r.volumeDryUp).toBeNull();
    expect(r.note).toContain("could not be formed");
    expect(r.note).toContain("50");
  });

  test("a monotone rally has no contraction legs → NOT detected", () => {
    const r = vcpDetect(linearBars(30, 100, 1));
    expect(r.detected).toBe(false);
    expect(r.contractions).toBe(0);
    expect(r.lastContractionPct).toBeNull();
    expect(r.note).toContain("no contraction legs");
  });

  test("insufficient bars → abstain with the floor named", () => {
    const r = vcpDetect(vcpDetectedBars().slice(0, 10));
    expect(r.detected).toBe(false);
    expect(r.contractions).toBe(0);
    expect(r.lastContractionPct).toBeNull();
    expect(r.volumeDryUp).toBeNull();
    expect(r.baseDepthPct).toBeNull();
    expect(r.baseLengthBars).toBeNull();
    expect(r.pivot).toBeNull();
    expect(r.pivotTriggered).toBeNull();
    expect(r.pivotVolumeConfirmed).toBeNull();
    expect(r.note).toContain("ABSTAINS");
    expect(r.note).toContain("15");
  });

  test("deterministic: the same bars twice → the identical read", () => {
    const bars = vcpDetectedBars();
    expect(JSON.stringify(vcpDetect(bars))).toBe(JSON.stringify(vcpDetect(bars)));
  });
});

describe("A7 — minerviniFundamentalLegs [SW-09/SW-11/SW-15]", () => {
  test("all three legs pass on a SEPA-grade record (EPS 30%, sales 25%, margins +4pp)", () => {
    const r = minerviniFundamentalLegs({ epsCagr3y: 30, revenueCagr3y: 25, grossMarginTrendPp: 4 });
    expect(r.legs).toHaveLength(3);
    expect(r.legs.every((l) => l.pass === true)).toBe(true);
    expect(r.passed).toBe(3);
    expect(r.measurable).toBe(3);
    expect(r.score).toBe(100);
    expect(r.note).toContain("3 of 3");
    expect(r.note).toContain("Trend Template");
  });

  test("each leg fails honestly below its bar; null legs abstain, never guess", () => {
    const a = minerviniFundamentalLegs({ epsCagr3y: 24.9, revenueCagr3y: 25, grossMarginTrendPp: 4 });
    expect(a.legs[0]!.pass).toBe(false);
    expect(a.passed).toBe(2);
    expect(a.score).toBe(67);

    const b = minerviniFundamentalLegs({ epsCagr3y: 30, revenueCagr3y: 19.9, grossMarginTrendPp: 4 });
    expect(b.legs[1]!.pass).toBe(false);

    expect(minerviniFundamentalLegs({ epsCagr3y: 30, revenueCagr3y: 25, grossMarginTrendPp: 0 }).legs[2]!.pass).toBe(false);
    expect(minerviniFundamentalLegs({ epsCagr3y: 30, revenueCagr3y: 25, grossMarginTrendPp: -2 }).legs[2]!.pass).toBe(false);

    const c = minerviniFundamentalLegs({ epsCagr3y: null, revenueCagr3y: 25, grossMarginTrendPp: null });
    expect(c.legs[0]!.pass).toBeNull();
    expect(c.legs[2]!.pass).toBeNull();
    expect(c.measurable).toBe(1);
    expect(c.passed).toBe(1);
    expect(c.score).toBe(33);
  });

  test("absent facts → the honest empty state (nothing measurable, never a guessed read)", () => {
    for (const empty of [null, undefined, { epsCagr3y: null, revenueCagr3y: null, grossMarginTrendPp: null }]) {
      const r = minerviniFundamentalLegs(empty as never);
      expect(r.measurable).toBe(0);
      expect(r.passed).toBeNull();
      expect(r.score).toBeNull();
      expect(r.note).toContain("no measurable leg");
      expect(r.legs.every((l) => l.pass === null)).toBe(true);
    }
  });

  test("quarterly-first: the latest quarter's YoY OVERRIDES the annual CAGR on both growth legs", () => {
    const r = minerviniFundamentalLegs({
      epsCagr3y: 30, revenueCagr3y: 25, grossMarginTrendPp: 4,
      epsYoYLatestQuarterPct: 10, salesYoYLatestQuarterPct: 25, latestQuarterLabel: "Sep 2026",
    });
    expect(r.legs[0]!.pass).toBe(false);
    expect(r.legs[0]!.name).toContain("latest quarter YoY");
    expect(r.legs[0]!.detail).toContain("Sep 2026");
    expect(r.legs[0]!.detail).toContain("10.0%");
    expect(r.legs[0]!.detail).toContain("30.0%");
    expect(r.legs[1]!.pass).toBe(true);
    expect(r.legs[1]!.name).toContain("latest quarter YoY");
  });

  test("quarterly-first: a decelerating annual record with an accelerating LATEST quarter passes his bar", () => {
    const r = minerviniFundamentalLegs({
      epsCagr3y: 12, revenueCagr3y: 15, grossMarginTrendPp: 2,
      epsYoYLatestQuarterPct: 40, salesYoYLatestQuarterPct: 28, latestQuarterLabel: "Dec 2026",
    });
    expect(r.legs[0]!.pass).toBe(true);
    expect(r.legs[1]!.pass).toBe(true);
  });

  test("quarterly-first: without the quarterly pair the legs fall back to the annual CAGR, LABELLED", () => {
    const r = minerviniFundamentalLegs({ epsCagr3y: 30, revenueCagr3y: 25, grossMarginTrendPp: 4 });
    expect(r.legs[0]!.name).toContain("annual fallback");
    expect(r.legs[0]!.pass).toBe(true);
    const q = minerviniFundamentalLegs({ epsCagr3y: 30, revenueCagr3y: 25, grossMarginTrendPp: 4, epsYoYLatestQuarterPct: null, salesYoYLatestQuarterPct: null, latestQuarterLabel: null });
    expect(q.legs[0]!.name).toContain("annual fallback");
    expect(q.legs[0]!.pass).toBe(true);
  });

  test("the published bars are pinned (EPS 25 = the doc's 20–25 band strict end; sales 20 the labelled app anchor)", () => {
    expect(MINERVINI_EPS_CAGR_MIN_PCT).toBe(25);
    expect(MINERVINI_SALES_CAGR_MIN_PCT).toBe(20);
  });
});

describe("A7 — detectShakeoutPlus3 [SW-34]", () => {
  test("a pierce-and-recover on the latest bar fires with the swing low named", () => {
    const base = linearBars(12, 100, 0, 1000, 1);
    const flush = bar("flush", 100.5, 2000, 3.5);
    const r = detectShakeoutPlus3([...base, flush]);
    expect(r.occurred).toBe(true);
    expect(r.barsAgo).toBe(0);
    expect(r.swingLow).toBe(99);
    expect(r.volumeSpiked).toBe(true);
    expect(r.note).toContain("SHAKEOUT+3");
    expect(r.note).toContain("97.00 pierced");
    expect(r.note).toContain("recovered above it on the latest bar");
    expect(r.note).toContain("volume spike");
    expect(r.note).toContain("SW-34");
  });

  test("a pierce that does NOT recover (a real breakdown) does not fire", () => {
    const base = linearBars(12, 100, 0, 1000, 1);
    const breakdown = bar("bd", 98, 1000, 1);
    const r = detectShakeoutPlus3([...base, breakdown]);
    expect(r.occurred).toBe(false);
    expect(r.note).toContain("did not fire");
  });

  test("a pierce-and-recover OUTSIDE the 3-bar window is a non-event; a quiet pierce reports no spike", () => {
    const base = linearBars(10, 100, 0, 1000, 1);
    const oldFlush = bar("old", 100.5, 2000, 3.5);
    const tail = linearBars(3, 100, 0, 1000, 1);
    expect(detectShakeoutPlus3([...base, oldFlush, ...tail]).occurred).toBe(false);

    const quiet = bar("quiet", 100.5, 1000, 3.5);
    const q = detectShakeoutPlus3([...linearBars(12, 100, 0, 1000, 1), quiet]);
    expect(q.occurred).toBe(true);
    expect(q.volumeSpiked).toBe(false);
    expect(q.note).toContain("WITHOUT a volume spike");
  });

  test("thin history abstains with the reason named (the sub-floor honesty)", () => {
    const r = detectShakeoutPlus3(linearBars(SHAKEOUT_SWING_WINDOW_BARS + SHAKEOUT_PIERCE_BARS - 1, 100, 0.1));
    expect(r.occurred).toBeNull();
    expect(r.note).toContain("ABSTAINS");
    expect(r.note).toContain("12");
    expect(detectShakeoutPlus3([]).occurred).toBeNull();
    expect(detectShakeoutPlus3([]).swingLow).toBeNull();
  });

  test("deterministic: the same bars twice → the identical read", () => {
    const bars = [...linearBars(12, 100, 0, 1000, 1), bar("flush", 100.5, 2000, 3.5)];
    expect(JSON.stringify(detectShakeoutPlus3(bars))).toBe(JSON.stringify(detectShakeoutPlus3(bars)));
  });
});

describe("SWING-PATTERNS · rsPercentileRanks (the cross-sectional kernel)", () => {
  const entry = (ticker: string, r: number | null) => ({ ticker, trailingReturnPct: r });

  test("the mean-rank percentile: strictly ordered returns map to their tie-fair percentiles", () => {
    const entries = Array.from({ length: 40 }, (_, i) => entry(`T${i}`, i));
    const ranks = rsPercentileRanks(entries);
    expect(ranks.size).toBe(40);
    expect(ranks.get("T0")).toBe(1.3);
    expect(ranks.get("T39")).toBe(98.8);
    expect(ranks.get("T20")).toBe(51.3);

    expect(ranks.get("T25")!).toBeGreaterThan(ranks.get("T24")!);
  });

  test("ties share the mean rank (the (L + 0.5·E)/N convention)", () => {
    const entries = [
      ...Array.from({ length: 10 }, (_, i) => entry(`L${i}`, -10)),
      ...Array.from({ length: 10 }, (_, i) => entry(`M${i}`, 0)),
      ...Array.from({ length: 10 }, (_, i) => entry(`H${i}`, 10)),
    ];
    const ranks = rsPercentileRanks(entries);
    expect(ranks.get("L0")).toBe(16.7);
    expect(ranks.get("M5")).toBe(50.0);
    expect(ranks.get("H9")).toBe(83.3);
  });

  test("null / non-finite returns are excluded from the cross-section entirely (they abstain, never rank 0)", () => {
    const entries = [
      ...Array.from({ length: 29 }, (_, i) => entry(`V${i}`, i)),
      entry("NULL", null),
      entry("NAN", Number.NaN),
    ];
    expect(rsPercentileRanks(entries).size).toBe(0);

    const ranks = rsPercentileRanks([...entries, entry("V29", 100)]);
    expect(ranks.size).toBe(30);
    expect(ranks.has("NULL")).toBe(false);
    expect(ranks.has("NAN")).toBe(false);

    expect(ranks.get("V29")).toBe(98.3);
  });

  test("the universe floor: below RS_RANK_MIN_UNIVERSE valid members the map is EMPTY (never a small-sample artefact)", () => {
    expect(rsPercentileRanks(Array.from({ length: 29 }, (_, i) => entry(`S${i}`, i))).size).toBe(0);
    expect(rsPercentileRanks([]).size).toBe(0);
    expect(rsPercentileRanks([entry("only", 5), entry("other", null)]).size).toBe(0);
  });

  test("deterministic + the boundary percentile never exceeds 100 or falls below 0", () => {
    const entries = Array.from({ length: 50 }, (_, i) => entry(`B${i}`, (i % 7) * 3.3));
    const a = rsPercentileRanks(entries);
    const b = rsPercentileRanks([...entries].reverse());
    expect([...a.entries()].sort()).toEqual([...b.entries()].sort());
    for (const v of a.values()) {
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThanOrEqual(100);
    }
  });
});


describe("SWING-PATTERNS · Minervini post-breakout monitor [SW-64/SW-68/SW-70/SW-76/SW-77/SW-78/SW-80]", () => {
  const baseBars = () => linearBars(25, 95, 0, 1000, 1);
  const breakoutBar = (close: number, v = 3000) => bar("bo", close, v, 1);
  const tail = (closes: number[]) => closes.map((c, i) => bar(`m${i}`, c, 1000, 1));

  test("(a) a flat tape that never clears its pivot → NO BREAKOUT, every leg null", () => {
    const r = minerviniPostBreakoutMonitor(linearBars(30, 95, 0, 1000, 1));
    expect(r.anchored).toBe(false);
    expect(r.verdict).toBe("NO BREAKOUT");
    expect(r.pivot).toBeNull();
    expect(r.entry).toBeNull();
    expect(r.barsSinceBreakout).toBeNull();
    expect(r.initialStop).toBeNull();
    expect(r.violations).toBe(0);
    expect(r.largestDownDay).toBeNull();
    expect(r.upDayExhaustion).toBeNull();
    expect(r.note).toContain("NO BREAKOUT");

    const empty = minerviniPostBreakoutMonitor([]);
    expect(empty.verdict).toBe("NO BREAKOUT");
    expect(empty.anchored).toBe(false);
    expect(empty.note).toContain("SW-64");
    expect(empty.note).toContain("SW-78");
  });

  test("(b) a healthy breakout with no sell-warning leg fired → HEALTHY, stops hand-derived", () => {
    const r = minerviniPostBreakoutMonitor(
      [...baseBars(), breakoutBar(101), ...tail([102, 101.5, 103, 102.5, 104, 103.5, 105, 106])],
      100,
    );

    expect(r.anchored).toBe(true);
    expect(r.pivot).toBe(100);
    expect(r.entry).toBe(101);
    expect(r.barsSinceBreakout).toBe(8);
    expect(r.gainPct).toBeCloseTo(4.950495, 4);
    expect(r.initialStop).toBeCloseTo(92.92, 6);
    expect(r.wallStop).toBeCloseTo(90.9, 6);
    expect(r.breakevenArmed).toBe(false);
    expect(r.protectiveStop).toBeCloseTo(92.92, 6);
    expect(r.violations).toBe(0);
    expect(r.largestDownDay).toBe(false);
    expect(r.climaxRun).toBe(false);
    expect(r.upDayExhaustion).toBe(false);
    expect(r.verdict).toBe("HEALTHY");
    expect(r.note).toContain("HEALTHY");
    expect(r.note).toContain("SW-68");
    expect(r.note).toContain("no sell warning fired");
  });

  test("(c) a gain beyond three times the 8% risk arms the breakeven stop [SW-70 trigger (1)]; 9 straight up days trip the SW-77(d) exhaustion watch ⇒ CAUTION", () => {
    const r = minerviniPostBreakoutMonitor(
      [...baseBars(), breakoutBar(101), ...tail([104, 107, 110, 113, 116, 119, 122, 126])],
      100,
    );

    expect(r.breakevenArmed).toBe(true);
    expect(r.gainPct).toBeCloseTo(24.752475, 4);
    expect(r.protectiveStop).toBeCloseTo(101, 6);
    expect(r.protectiveStop!).toBeGreaterThanOrEqual(r.entry!);
    expect(r.note).toContain("SW-70");
    expect(r.climaxRun).toBe(false);
    expect(r.upDayExhaustion).toBe(true);
    expect(r.violations).toBe(1);
    expect(r.verdict).toBe("CAUTION");
  });

  test("(d) the slump's final bar is the largest decline since the breakout AND the up-day share is exhausted ⇒ 2 sell warnings → SELL SIGNAL [SW-78]", () => {
    const ramp = [103, 105, 107, 109, 111, 113, 115, 117, 119, 121, 123, 125];
    const slump = [119, 113, 107];
    const r = minerviniPostBreakoutMonitor(
      [...baseBars(), breakoutBar(101), ...tail([...ramp, ...slump])],
      100,
    );

    expect(r.barsSinceBreakout).toBe(15);
    expect(r.violations).toBe(2);
    expect(r.verdict).toBe("SELL SIGNAL");
    expect(r.largestDownDay).toBe(true);
    expect(r.upDayExhaustion).toBe(true);
    expect(r.climaxRun).toBe(false);
    expect(r.breakevenArmed).toBe(false);
    expect(r.protectiveStop).toBeCloseTo(92.92, 6);
    expect(r.gainPct).toBeCloseTo(5.940594, 4);
    expect(r.note).toContain("SELL SIGNAL");
    expect(r.note).toContain("SW-78");
    expect(r.note).toContain("SW-77");
  });

  test("(e) the largest daily decline since the breakout → SELL SIGNAL (the largest volume rides along as context)", () => {
    const r = minerviniPostBreakoutMonitor(
      [
        ...baseBars(),
        breakoutBar(101, 1200),
        ...tail([102, 103, 104, 105, 106]),
        bar("crash", 101.5, 5000, 1),
      ],
      100,
    );

    expect(r.largestDownDay).toBe(true);
    expect(r.verdict).toBe("SELL SIGNAL");
    expect(r.violations).toBe(2);
    expect(r.gainPct).toBeCloseTo(0.49505, 4);
  });

  test("(f) a ≈+30% run within 10 bars of the breakout → the climax and exhaustion watches [SW-76/SW-77(d)] ⇒ CAUTION with 2 sell warnings", () => {
    const r = minerviniPostBreakoutMonitor(
      [...baseBars(), breakoutBar(101), ...tail([104, 107, 110, 113, 116, 119, 122, 125, 128, 131])],
      100,
    );

    expect(r.climaxRun).toBe(true);
    expect(r.upDayExhaustion).toBe(true);
    expect(r.breakevenArmed).toBe(true);
    expect(r.verdict).toBe("CAUTION");
    expect(r.violations).toBe(2);
    expect(r.note).toContain("SW-76");
    expect(r.note).toContain("SW-77(d)");
  });

  test("(g) the breakout TODAY: anchored, zero bars of monitor history, watch legs null", () => {
    const r = minerviniPostBreakoutMonitor([...baseBars(), breakoutBar(101)], 100);

    expect(r.anchored).toBe(true);
    expect(r.barsSinceBreakout).toBe(0);
    expect(r.pivot).toBe(100);
    expect(r.entry).toBe(101);
    expect(r.initialStop).toBeCloseTo(92.92, 6);
    expect(r.wallStop).toBeCloseTo(90.9, 6);
    expect(r.gainPct).toBeNull();
    expect(r.breakevenArmed).toBeNull();
    expect(r.protectiveStop).toBeNull();
    expect(r.largestDownDay).toBeNull();
    expect(r.climaxRun).toBeNull();
    expect(r.upDayExhaustion).toBeNull();
    expect(r.violations).toBe(0);
    expect(r.verdict).toBeNull();
    expect(r.note).toContain("TODAY");
    expect(r.note).toContain("SW-64");
    expect(r.note).toContain("SW-68");
  });

  test("(h) the exported pins are the JSON's numbers (the SW risk ladder) + the retired-with-the-purge constants", () => {
    expect(MPM_INITIAL_STOP_PCT).toBe(8);
    expect(MPM_WALL_PCT).toBe(10);
    expect(MPM_3R).toBe(3);
    expect(MPM_CLIMAX_MIN_PCT).toBe(25);
    expect(MPM_CLIMAX_WINDOW_BARS).toBe(15);
    expect(MPM_UPDAY_SHARE_PCT).toBe(70);
    expect(MPM_UPDAY_WINDOW_BARS).toBe(15);
    expect(MPM_AVG_GAIN_PCT).toBe(10);
    expect(MPM_SELL_HALF_MULT).toBe(2);
    expect(MPM_TENNIS_BALL_BARS).toBe(5);
    expect(MPM_SQUAT_WINDOW_BARS).toBe(10);
  });

  test("(i) determinism: the same bars twice → the identical read", () => {
    const bars = [...baseBars(), breakoutBar(101), ...tail([102, 101.5, 103, 102.5, 104, 103.5, 105, 106])];
    expect(JSON.stringify(minerviniPostBreakoutMonitor(bars, 100))).toBe(
      JSON.stringify(minerviniPostBreakoutMonitor(bars, 100)),
    );
  });
});

describe("SWING-PATTERNS · the re-pinned JSON thresholds", () => {
  test("the trend template's JSON-pinned bars [SW-02]", () => {
    expect(TREND_TEMPLATE_ABOVE_52W_LOW_PCT).toBe(25);
    expect(TREND_TEMPLATE_WITHIN_52W_HIGH_PCT).toBe(25);
    expect(TREND_TEMPLATE_RS_RANK_MIN).toBe(70);
    expect(TREND_TEMPLATE_RS_LOOKBACK).toBe(30);
    expect(TREND_TEMPLATE_SMA200_TREND_BARS).toBe(21);
    expect(TREND_TEMPLATE_SMA200_TREND_NEEDS).toBe(221);
    expect(TREND_TEMPLATE_MIN_BARS).toBe(210);
    expect(TREND_TEMPLATE_52W_BARS).toBe(250);
    expect(TREND_TEMPLATE_RS_RANK_BARS).toBe(250);
    expect(RS_RANK_MIN_UNIVERSE).toBe(30);
  });

  test("the VCP geometry [SW-29/SW-31/SW-37]", () => {
    expect(VCP_MAX_FIRST_CONTRACTION_PCT).toBe(35);
    expect(VCP_TIGHTENING_RATIO).toBe(0.6);
    expect(VCP_MAX_FINAL_CONTRACTION_PCT).toBe(12);
    expect(VCP_MIN_CONTRACTIONS).toBe(2);
    expect(VCP_MAX_CONTRACTIONS).toBe(6);
    expect(VCP_VOL_AVG_BARS).toBe(50);
    expect(VCP_DRY_UP_RATIO).toBe(0.6);
    expect(VCP_PIVOT_VOL_MULT).toBe(1.25);
    expect(VCP_PIVOT_VOL_WINDOW).toBe(50);
    expect(VCP_WINDOW_BARS).toBe(60);
    expect(VCP_MIN_BARS).toBe(15);
    expect(VCP_SWING_NEIGHBOURHOOD).toBe(3);
  });
});

describe("SWING-PATTERNS · null-honesty and preserved shapes", () => {
  test("empty bars → every read abstains (never a guessed verdict)", () => {
    const tt = minerviniTrendTemplate([]);
    expect(tt.passed).toBeNull();
    expect(tt.score).toBe(0);
    expect(tt.maxScore).toBe(8);
    expect(tt.criteria.every((c) => c.pass === null)).toBe(true);

    const vcp = vcpDetect([]);
    expect(vcp.detected).toBe(false);
    expect(vcp.volumeDryUp).toBeNull();
    expect(vcp.pivot).toBeNull();

    const shake = detectShakeoutPlus3([]);
    expect(shake.occurred).toBeNull();
    expect(shake.swingLow).toBeNull();

    const mpm = minerviniPostBreakoutMonitor([]);
    expect(mpm.verdict).toBe("NO BREAKOUT");
    expect(mpm.anchored).toBe(false);

    const fund = minerviniFundamentalLegs(null);
    expect(fund.measurable).toBe(0);
    expect(fund.score).toBeNull();
  });

  test("malformed OHLC rows are dropped, never guessed through", () => {
    const bad: PatternBar[] = [
      { dateKey: "b0", o: 100, h: 101, l: 99, c: 100, v: 1000 },
      { dateKey: "b1", o: Number.NaN, h: 101, l: 99, c: 100, v: 1000 },
      { dateKey: "b2", o: 100, h: 99, l: 101, c: 100, v: 1000 },
      { dateKey: "b3", o: 100, h: 101, l: 99, c: Number.NaN, v: 1000 },
    ];
    const tt = minerviniTrendTemplate(bad);
    expect(tt.note).toContain("ABSTAINS");
    expect(tt.note).toContain("1 usable");
    expect(vcpDetect(bad).note).toContain("ABSTAINS");
  });

  test("the exported read SHAPES are exactly the fields brain-service consumes (the purged non-SW legs removed)", () => {
    const rsUp = Array.from({ length: 260 }, (_, i) => 1 + 0.001 * i);
    const tt = minerviniTrendTemplate(linearBars(260, 100, 0.4), rsUp);
    expect(Object.keys(tt).sort()).toEqual(["criteria", "maxScore", "note", "passed", "score"]);
    expect(Object.keys(tt.criteria[0]).sort()).toEqual(["detail", "id", "name", "pass"]);

    const fund = minerviniFundamentalLegs({ epsCagr3y: 30, revenueCagr3y: 25, grossMarginTrendPp: 4 });
    expect(Object.keys(fund).sort()).toEqual(["legs", "measurable", "note", "passed", "score"]);
    expect(Object.keys(fund.legs[0]).sort()).toEqual(["detail", "name", "pass"]);

    const shake = detectShakeoutPlus3([...linearBars(12, 100, 0, 1000, 1), bar("f", 100.5, 2000, 3.5)]);
    expect(Object.keys(shake).sort()).toEqual(["barsAgo", "note", "occurred", "swingLow", "volumeSpiked"]);

    const vcp = vcpDetect(vcpDetectedBars());
    expect(Object.keys(vcp).sort()).toEqual([
      "baseDepthPct", "baseLengthBars", "contractions", "detected",
      "lastContractionPct", "note", "pivot", "pivotTriggered",
      "pivotVolumeConfirmed", "volumeDryUp",
    ]);

    const mpm = minerviniPostBreakoutMonitor(
      [...linearBars(25, 95, 0, 1000, 1), bar("bo", 101, 3000, 1), ...[102, 103, 104].map((c, i) => bar(`m${i}`, c, 1000, 1))],
      100,
    );
    expect(Object.keys(mpm).sort()).toEqual([
      "anchored", "barsSinceBreakout", "breakevenArmed", "climaxRun",
      "entry", "gainPct", "initialStop", "largestDownDay", "note",
      "pivot", "protectiveStop", "upDayExhaustion", "verdict", "violations",
      "wallStop",
    ]);

    expect(Object.keys(bar("k", 1, 1, 1)).sort()).toEqual(["c", "dateKey", "h", "l", "o", "v"]);
  });
});
