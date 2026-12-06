import { describe, expect, test } from "bun:test";
import { rsi2Composite, anchoredVwap, earningsGapStats } from "../../src/lib/engine/swing-timing";

describe("RSI-2 COMPOSITE — hand-audited Wilder arithmetic", () => {
  test("12-close vector: RSI-2 of closes and of the streak, rank leg honestly thin", () => {
    const closes = [100, 102, 101, 99, 100, 98, 96, 97, 95, 94, 96, 95];

    const r = rsi2Composite(closes);
    expect(r.rsi2).toBeCloseTo((100 * 550) / 1371, 6);

    expect(r.streakComponent).toBeCloseTo((100 * 438) / 1097, 6);

    expect(r.percentRankComponent).toBeNull();
    expect(r.value).toBeNull();
    expect(r.zone).toBeNull();
    expect(r.note).toContain("percent-rank");
    expect(r.note).toContain("honest abstain");
    expect(r.note).toContain("RSI-2 composite");
  });

  test("three up closes then a down (streak run-lengths +1,+2,+3,−1) → streak RSI 20", () => {
    const r = rsi2Composite([10, 11, 12, 13, 12]);

    expect(r.rsi2).toBeCloseTo(50, 6);

    expect(r.streakComponent).toBeCloseTo(20, 6);
    expect(r.percentRankComponent).toBeNull();
    expect(r.value).toBeNull();
    expect(r.zone).toBeNull();
  });

  test("4 closes: RSI-2 leg abstains (< 5 closes) while the streak leg still computes 75", () => {
    const r = rsi2Composite([10, 9, 8, 9]);
    expect(r.rsi2).toBeNull();
    expect(r.note).toContain("4 available");

    expect(r.streakComponent).toBeCloseTo(75, 6);
    expect(r.value).toBeNull();
    expect(r.zone).toBeNull();
  });

  test("a flat close BREAKS the run: streak [+1, 0, +1] → 50 (a run-preserving reading would say 100)", () => {
    const r = rsi2Composite([10, 11, 11, 12]);

    expect(r.streakComponent).toBeCloseTo(50, 6);
    expect(r.rsi2).toBeNull();
    expect(r.value).toBeNull();
  });

  test("perfectly motionless series: both RSI legs are 0/0, not a measurement — abstain", () => {
    const r = rsi2Composite([50, 50, 50, 50, 50, 50]);
    expect(r.rsi2).toBeNull();
    expect(r.streakComponent).toBeNull();
    expect(r.percentRankComponent).toBeNull();
    expect(r.value).toBeNull();
    expect(r.zone).toBeNull();
    expect(r.note).toContain("motionless");
  });

  test("non-finite / non-positive closes are dropped and counted, never used", () => {
    const r = rsi2Composite([NaN, 0, -5, 100, 102, 101, 99, 100]);
    expect(r.note).toContain("3 of 8 supplied closes dropped");

    expect(r.rsi2).toBeCloseTo(600 / 11, 6);

    expect(r.streakComponent).toBeCloseTo(200 / 3, 6);
    expect(r.value).toBeNull();
  });
});

describe("RSI-2 COMPOSITE — percent-rank window and zones", () => {

  const down21: number[] = [200];
  for (let i = 1; i <= 19; i++) {
    down21.push(down21[i - 1] * (i % 2 === 1 ? 0.95 : 0.99));
  }
  down21.push(down21[19] * 0.98);

  test("explicit 10-return window: rank 50 by hand; all three legs present; NEUTRAL", () => {
    const r = rsi2Composite(down21, 2, 2, 10);

    expect(r.rsi2).toBeCloseTo(0, 6);

    expect(r.streakComponent).toBeCloseTo(0, 6);

    expect(r.percentRankComponent).toBeCloseTo(50, 6);
    expect(r.value).toBeCloseTo(50 / 3, 6);
    expect(r.zone).toBe("NEUTRAL");
    expect(r.note).toContain("ranked against 10 prior daily returns");
    expect(r.note).toContain("Zone: NEUTRAL");
  });

  test("window slicing: default lookback caps at the 19 available priors; tiny lookback honored", () => {

    expect(rsi2Composite(down21).percentRankComponent).toBeCloseTo(1000 / 19, 6);

    expect(rsi2Composite(down21, 2, 2, 3).percentRankComponent).toBeCloseTo(200 / 3, 6);
  });

  test("invalid rankLookback: the rank leg abstains and is named", () => {
    const r = rsi2Composite(down21, 2, 2, 0);
    expect(r.percentRankComponent).toBeNull();
    expect(r.value).toBeNull();
    expect(r.note).toContain("rankLookback 0 is not a positive whole number");
  });

  test("zone bands: one-way rally composites to 100 (OVERBOUGHT); one-way slump to 0 (OVERSOLD)", () => {

    const up21: number[] = [200];
    let inc = 1;
    for (let i = 1; i <= 20; i++) {
      up21.push(up21[i - 1] + inc);
      inc *= 1.05;
    }
    const up = rsi2Composite(up21);
    expect(up.rsi2).toBeCloseTo(100, 6);
    expect(up.streakComponent).toBeCloseTo(100, 6);
    expect(up.percentRankComponent).toBeCloseTo(100, 6);
    expect(up.value).toBeCloseTo(100, 6);
    expect(up.zone).toBe("OVERBOUGHT");

    const downWorst21: number[] = [200];
    let dec = 1;
    for (let i = 1; i <= 20; i++) {
      downWorst21.push(downWorst21[i - 1] - dec);
      dec *= 1.05;
    }
    const down = rsi2Composite(downWorst21);
    expect(down.rsi2).toBeCloseTo(0, 6);
    expect(down.streakComponent).toBeCloseTo(0, 6);
    expect(down.percentRankComponent).toBeCloseTo(0, 6);
    expect(down.value).toBeCloseTo(0, 6);
    expect(down.zone).toBe("OVERSOLD");
  });
});

describe("ANCHORED VWAP — hand-audited sums", () => {
  const vwapBars = [
    { dateKey: "2025-01-02", h: 12, l: 10, c: 11, v: 100, value: 1150 },
    { dateKey: "2025-01-03", h: 13, l: 11, c: 12.5, v: 200, value: 2600 },
    { dateKey: "2025-01-06", h: 14, l: 12, c: 13, v: 100, value: 1300 },
  ];

  test("exchange value/qty present: Σ(value)/Σ(v) = 5050/400 = 12.625", () => {
    const r = anchoredVwap(vwapBars, 0);
    expect(r.vwap).toBeCloseTo(5050 / 400, 6);
    expect(r.barsSinceAnchor).toBe(2);
    expect(r.note).toContain("daily-precision anchored VWAP — the institutional reference level, not intraday");
    expect(r.note).toContain("exchange value");
  });

  test("no exchange value: typical-price path Σ((h+l+c)/3 × v)/Σ(v) = (14500/3)/400", () => {
    const typicalBars = [
      { dateKey: "2025-01-02", h: 12, l: 10, c: 11, v: 100 },
      { dateKey: "2025-01-03", h: 13, l: 11, c: 12.5, v: 200 },
      { dateKey: "2025-01-06", h: 14, l: 12, c: 13, v: 100 },
    ];

    const r = anchoredVwap(typicalBars, 0);
    expect(r.vwap).toBeCloseTo(14500 / 1200, 6);
    expect(r.barsSinceAnchor).toBe(2);
    expect(r.note).toContain("typical price");
  });

  test("mixed paths per bar, v ≤ 0 bar skipped, anchorIndex −5 clamped to bar 0", () => {
    const mixedBars = [
      { dateKey: "2025-01-02", h: 12, l: 10, c: 11, v: 100, value: 1150 },
      { dateKey: "2025-01-03", h: 13, l: 11, c: 12.5, v: 200 },
      { dateKey: "2025-01-07", h: 99, l: 1, c: 50, v: -50, value: 9999 },
      { dateKey: "2025-01-08", h: 14, l: 12, c: 13, v: 100, value: NaN },
    ];

    const r = anchoredVwap(mixedBars, -5);
    expect(r.vwap).toBeCloseTo(14650 / 1200, 6);
    expect(r.barsSinceAnchor).toBe(3);
    expect(r.note).toContain("snapped");
    expect(r.note).toContain("1 bar(s) skipped");
  });

  test("anchor clamped to the last bar → single-bar VWAP; fractional anchor floors to a whole bar", () => {
    const last = anchoredVwap(vwapBars, 999);
    expect(last.vwap).toBeCloseTo(1300 / 100, 6);
    expect(last.barsSinceAnchor).toBe(0);
    expect(last.note).toContain("snapped");
    const frac = anchoredVwap(vwapBars, 0.5);
    expect(frac.vwap).toBeCloseTo(5050 / 400, 6);
    expect(frac.barsSinceAnchor).toBe(2);
    expect(frac.note).toContain("snapped");
  });

  test("empty series, nothing usable, and a non-finite anchor all abstain honestly", () => {
    const empty = anchoredVwap([], 0);
    expect(empty.vwap).toBeNull();
    expect(empty.barsSinceAnchor).toBe(0);
    expect(empty.note).toContain("nothing to anchor");

    const junkBars = [
      { dateKey: "2025-01-02", h: 12, l: 10, c: 11, v: 0, value: 9999 },
      { dateKey: "2025-01-03", h: NaN, l: NaN, c: NaN, v: 100, value: NaN },
    ];
    const junk = anchoredVwap(junkBars, 0);
    expect(junk.vwap).toBeNull();
    expect(junk.barsSinceAnchor).toBe(1);
    expect(junk.note).toContain("no VWAP");

    const nanAnchor = anchoredVwap(vwapBars, NaN);
    expect(nanAnchor.vwap).toBeNull();
    expect(nanAnchor.barsSinceAnchor).toBe(0);
    expect(nanAnchor.note).toContain("not a finite number");
  });
});

function gap(
  dateKey: string,
  preClose: number,
  gapPct: number,
  ftPct: number,
  avgVolume20: number,
  dayVolume: number,
): { dateKey: string; preClose: number; open: number; dayClose: number; avgVolume20: number; dayVolume: number } {
  const open = preClose * (1 + gapPct / 100);
  return {
    dateKey,
    preClose,
    open,
    dayClose: open * (1 + ftPct / 100),
    avgVolume20,
    dayVolume,
  };
}

describe("EARNINGS-GAP BASE RATES — hand-audited", () => {
  test("6 confirmed up-gaps, 4 closed higher → continuation rate exactly 2/3; medians by hand", () => {
    const obs = [

      gap("2024-05-14", 100, 2, 2, 1000, 1500),
      gap("2024-08-13", 100, 3, -1, 1000, 2000),
      gap("2024-11-12", 100, 4, 3, 1000, 1600),
      gap("2025-02-11", 100, 5, -2, 1000, 5000),
      gap("2025-05-13", 100, 6, 1, 1000, 2000),
      gap("2025-08-12", 100, 2.5, 4, 1000, 3000),

      gap("2024-06-20", 100, 1.5, 1.5, 1000, 10000),
      gap("2025-03-25", 100, 10, 1, 1000, 1200),
    ];
    const s = earningsGapStats(obs);
    expect(s.sampleCount).toBe(8);
    expect(s.gapUpContinueRate).toBeCloseTo(2 / 3, 6);
    expect(s.gapDownContinueRate).toBeNull();

    expect(s.medianGapUpPct).toBeCloseTo(3.5, 6);

    expect(s.medianFollowThroughPct).toBeCloseTo(1.5, 6);
    expect(s.note).toContain("measured base rates, not predictions — the sample is whatever was observed");
    expect(s.note).toContain("4 of which closed above the open");
    expect(s.note).toContain("2 usable gap(s) were NOT volume-confirmed");
  });

  test("thin sample: 4 confirmed up-gaps (< 5) → every rate and median withheld", () => {
    const obs = [
      gap("2024-05-14", 100, 3, -1, 1000, 2000),
      gap("2024-08-13", 100, 4, 2, 1000, 2000),
      gap("2024-11-12", 100, 5, -2, 1000, 2000),
      gap("2025-02-11", 100, 6, 1, 1000, 2000),
    ];
    const s = earningsGapStats(obs);
    expect(s.sampleCount).toBe(4);
    expect(s.gapUpContinueRate).toBeNull();
    expect(s.gapDownContinueRate).toBeNull();
    expect(s.medianGapUpPct).toBeNull();
    expect(s.medianFollowThroughPct).toBeNull();
    expect(s.note).toContain("withheld");
  });

  test("down gaps: 3 of 5 continued down (rate 0.6); follow-through of exactly 0 is NOT continuation", () => {
    const obs = [
      gap("2024-04-16", 100, -3, -2, 1000, 2000),
      gap("2024-07-16", 100, -4, 0, 1000, 1500),
      gap("2024-10-15", 100, -5, -3, 1000, 3000),
      gap("2025-01-14", 100, -2, 2, 1000, 2000),
      gap("2025-04-15", 100, -6, -1, 1000, 2500),
    ];
    const s = earningsGapStats(obs);
    expect(s.sampleCount).toBe(5);
    expect(s.gapDownContinueRate).toBeCloseTo(0.6, 6);
    expect(s.gapUpContinueRate).toBeNull();
    expect(s.medianGapUpPct).toBeNull();

    expect(s.medianFollowThroughPct).toBeCloseTo(-1, 6);
  });

  test("mixed directions: both rates abstain (3 up / 4 down), but the all-confirmed median computes", () => {
    const obs = [
      gap("2024-04-16", 100, 3, 2, 1000, 2000),
      gap("2024-05-14", 100, -3, -2, 1000, 2000),
      gap("2024-07-16", 100, 4, -1, 1000, 2000),
      gap("2024-08-13", 100, -4, 1, 1000, 2000),
      gap("2024-10-15", 100, 5, 3, 1000, 2000),
      gap("2025-01-14", 100, -5, -3, 1000, 2000),
      gap("2025-04-15", 100, -6, -1, 1000, 2000),
    ];
    const s = earningsGapStats(obs);
    expect(s.sampleCount).toBe(7);
    expect(s.gapUpContinueRate).toBeNull();
    expect(s.gapDownContinueRate).toBeNull();
    expect(s.medianGapUpPct).toBeNull();

    expect(s.medianFollowThroughPct).toBeCloseTo(-1, 6);
  });

  test("garbage rows are skipped and counted, never repaired; empty input abstains", () => {
    const obs = [
      { dateKey: "a", preClose: 0, open: 100, dayClose: 100, avgVolume20: 1000, dayVolume: 2000 },
      { dateKey: "b", preClose: 100, open: NaN, dayClose: 100, avgVolume20: 1000, dayVolume: 2000 },
      { dateKey: "c", preClose: 100, open: 105, dayClose: 106, avgVolume20: 0, dayVolume: 5000 },
      { dateKey: "d", preClose: 100, open: 105, dayClose: 106, avgVolume20: 1000, dayVolume: Infinity },
      { dateKey: "e", preClose: -100, open: 90, dayClose: 91, avgVolume20: 1000, dayVolume: 2000 },
    ];
    const s = earningsGapStats(obs);
    expect(s.sampleCount).toBe(0);
    expect(s.gapUpContinueRate).toBeNull();
    expect(s.gapDownContinueRate).toBeNull();
    expect(s.medianGapUpPct).toBeNull();
    expect(s.medianFollowThroughPct).toBeNull();
    expect(s.note).toContain("5 skipped");

    const empty = earningsGapStats([]);
    expect(empty.sampleCount).toBe(0);
    expect(empty.gapUpContinueRate).toBeNull();
    expect(empty.note).toContain("measured base rates, not predictions");
  });
});
