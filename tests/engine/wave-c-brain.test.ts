import { describe, expect, test } from "bun:test";
import {
  allocateBrainMonth,
  candidateScore,
  gradeCall,
  addMonthsIso,
  MAX_POSITION_PCT,
  MAX_INDEX_POSITION_PCT,
  MAX_SECTOR_PCT,
  SLEEVE_BUDGETS,
  TAIL_LAMBDA,
} from "../../src/lib/engine/brain-optimizer";
import { rsi14, sma, atr14, swingSetup, type SwingBar } from "../../src/lib/engine/swing-setup";

import { sizeClassBenchmarkSymbol } from "../../src/lib/market-data/size-class-benchmark";

import {
  medianDailyTradedValueCr,
  deriveOd3Universe,
  weeklyConfluenceColumn,
  swingBoardChips,
  bearChipLine,
  sectorRotationStrip,
  swingPortfolioHeat,
  SWING_PORTFOLIO_HEAT_CAP_PCT,
  OD3_LIQUIDITY_FLOOR_CR,
  type SwingBoardBar,
  type WeeklyColumnBar,
  type Od3LiquidityRead,
  type SwingHeatCandidate,
} from "../../src/lib/engine/swing-board";
import { bearEvidence } from "../../src/lib/engine/bear-evidence";

describe("C2 — the constitution-constrained fill", () => {
  test("the score: expected − 0.25·|tail|", () => {
    expect(TAIL_LAMBDA).toBe(0.25);
    expect(candidateScore({ expectedCagrPct: 20, tailP99Pct: -24 })).toBeCloseTo(14, 6);
    expect(candidateScore({ expectedCagrPct: 20, tailP99Pct: null })).toBe(20);
  });

  test("the caps as math: position 10 · index CORE 25 · sector 25 · swing 10", () => {
    expect(MAX_POSITION_PCT).toBe(10);
    expect(MAX_INDEX_POSITION_PCT).toBe(25);
    expect(MAX_SECTOR_PCT).toBe(25);
    expect(SLEEVE_BUDGETS.swingMaxPct).toBe(10);
    const r = allocateBrainMonth([
      { symbol: "IDX", name: "i", kind: "FUND", sleeve: "CORE", expectedCagrPct: 14, tailP99Pct: -30, liquidityMonths: 500, sector: null, isIndexFund: true },
      { symbol: "S1", name: "s", kind: "STOCK", sleeve: "SATELLITE", expectedCagrPct: 20, tailP99Pct: -20, liquidityMonths: 40, sector: "IT", isIndexFund: false },
      { symbol: "S2", name: "s", kind: "STOCK", sleeve: "SATELLITE", expectedCagrPct: 19, tailP99Pct: -20, liquidityMonths: 40, sector: "IT", isIndexFund: false },
      { symbol: "S3", name: "s", kind: "STOCK", sleeve: "SATELLITE", expectedCagrPct: 18, tailP99Pct: -20, liquidityMonths: 40, sector: "IT", isIndexFund: false },
    ]);
    const by = new Map(r.allocations.map((a) => [a.symbol, a.weightPct]));
    expect(by.get("IDX")).toBe(25);
    expect(by.get("S1")).toBe(10);
    expect(by.get("S2")).toBe(10);
    expect(by.get("S3")).toBe(5);
    expect(r.refused.length).toBe(0);
  });

  test("the deployed blend carries each line's EXPECTED CAGR, not the score (Task-20 live fix)", () => {

    const r = allocateBrainMonth([
      { symbol: "IDX", name: "i", kind: "FUND", sleeve: "CORE", expectedCagrPct: 14, tailP99Pct: -30, liquidityMonths: 500, sector: null, isIndexFund: true },
      { symbol: "S1", name: "s", kind: "STOCK", sleeve: "SATELLITE", expectedCagrPct: 20, tailP99Pct: -20, liquidityMonths: 40, sector: null, isIndexFund: false },
    ]);
    expect(r.blendedCagrPct).toBeCloseTo(550 / 35, 10);
    expect(r.blendedTailPct).toBeCloseTo(-950 / 35, 10);
    expect(r.cashPct).toBeCloseTo(65, 10);
  });

  test("thin liquidity ⇒ half weight, named; the swing sleeve caps at 10%", () => {
    const thin = allocateBrainMonth([
      { symbol: "T", name: "t", kind: "STOCK", sleeve: "SATELLITE", expectedCagrPct: 25, tailP99Pct: -20, liquidityMonths: 5, sector: null, isIndexFund: false },
    ]);
    expect(thin.allocations[0]!.weightPct).toBe(5);
    expect(thin.allocations[0]!.notes.some((n) => n.includes("thin liquidity"))).toBe(true);
    const swing = allocateBrainMonth(
      Array.from({ length: 5 }, (_, i) => ({ symbol: `W${i}`, name: `w`, kind: "STOCK" as const, sleeve: "SWING" as const, expectedCagrPct: 30 - i, tailP99Pct: -15, liquidityMonths: 40, sector: null, isIndexFund: false })),
    );
    expect(swing.allocations[0]!.weightPct).toBe(10);
    expect(swing.refused.length).toBe(4);
  });
});

describe("C6 — the grading math", () => {
  test("the 12-month outcome + the benchmark excess (hand-derived)", () => {
    const closes = [{ dateKey: "2026-01-01", close: 100 }, { dateKey: "2026-07-01", close: 110 }, { dateKey: "2027-01-01", close: 121 }];
    const bench = [{ dateKey: "2026-01-01", close: 200 }, { dateKey: "2027-01-01", close: 210 }];
    const g = gradeCall(closes, bench, "2026-01-01", 12);
    expect(g.outcomePct).toBeCloseTo(21, 6);
    expect(g.excessPp).toBeCloseTo(16, 6);

    expect(gradeCall(closes, bench, "2026-01-01", 24).outcomePct).toBeNull();
  });

  test("addMonthsIso: the month-end clamp + the leap year + the year roll", () => {
    expect(addMonthsIso("2026-01-31", 1)).toBe("2026-02-28");
    expect(addMonthsIso("2028-01-31", 1)).toBe("2028-02-29");
    expect(addMonthsIso("2026-11-15", 3)).toBe("2027-02-15");
  });
});

describe("C4 — the swing discipline", () => {
  test("RSI: 100 all-up · 50 alternating · null short", () => {
    expect(rsi14(Array.from({ length: 20 }, (_, i) => 100 + i))).toBe(100);
    expect(rsi14([100, 101, 100, 101, 100, 101, 100, 101, 100, 101, 100, 101, 100, 101, 100])).toBeCloseTo(50, 6);
    expect(rsi14(Array.from({ length: 14 }, (_, i) => 100 + i))).toBeNull();
  });

  test("SMA + ATR hand vectors", () => {
    expect(sma(Array.from({ length: 20 }, (_, i) => i + 1), 20)).toBeCloseTo(10.5, 6);
    const bars: SwingBar[] = Array.from({ length: 20 }, (_, i) => ({
      dateKey: `d${i}`, high: 101 + (i % 2), low: 99 - (i % 2), close: 100,
    }));
    const atr = atr14(bars)!;
    expect(atr).toBeGreaterThanOrEqual(2.5);
    expect(atr).toBeLessThanOrEqual(3.5);
  });

  test("the pullback setup + the honest refusals", () => {
    const mk = (n: number, base: number, drift: number) =>
      Array.from({ length: n }, (_, i) => ({ dateKey: `d${i}`, high: base + drift * i + 1, low: base + drift * i - 1, close: base + drift * i }));
    const up = mk(60, 100, 1);
    const s50 = sma(up.map((b) => b.close), 50)!;
    const pulled = [...up.slice(0, 55), ...Array.from({ length: 5 }, (_, i) => ({
      dateKey: `p${i}`, high: s50 + 2 - i * 0.2, low: s50 - 2 - i * 0.2, close: s50 + 1 - i * 0.4,
    }))];
    const r = swingSetup("TEST", pulled);
    expect(r.setup).toBe("PULLBACK_TO_SUPPORT");
    expect(r.stop).not.toBeNull();
    expect(r.target!).toBeGreaterThan(r.entryHigh!);
    expect(r.notes.some((n) => n.includes("a READING, not a signal"))).toBe(true);

    expect(swingSetup("X", mk(80, 100, 0.5)).setup).toBe("NO_SETUP");
    const thin = swingSetup("Y", mk(30, 100, 1));
    expect(thin.setup).toBe("NO_SETUP");
    expect(thin.notes[0]).toContain("never a guessed setup");
  });
});

describe("Wave K9 — the size-class benchmark picker (the grading yardstick)", () => {
  test("the E4 cut-points: ≥1,00,000 large→NIFTY 50 · ≥25,000 mid→MIDCAP 150 · ≥5,000 small→SMALLCAP 250 · micro rides SMALLCAP (no free microcap series)", () => {
    expect(sizeClassBenchmarkSymbol(250_000)).toBe("NIFTY_50_TRI");
    expect(sizeClassBenchmarkSymbol(100_000)).toBe("NIFTY_50_TRI");
    expect(sizeClassBenchmarkSymbol(99_999)).toBe("NIFTY_MIDCAP_150_TRI");
    expect(sizeClassBenchmarkSymbol(25_000)).toBe("NIFTY_MIDCAP_150_TRI");
    expect(sizeClassBenchmarkSymbol(24_999)).toBe("NIFTY_SMALLCAP_250_TRI");
    expect(sizeClassBenchmarkSymbol(5_000)).toBe("NIFTY_SMALLCAP_250_TRI");
    expect(sizeClassBenchmarkSymbol(4_999)).toBe("NIFTY_SMALLCAP_250_TRI");
    expect(sizeClassBenchmarkSymbol(1)).toBe("NIFTY_SMALLCAP_250_TRI");
  });
  test("an absent/invalid market cap ⇒ the NIFTY 50 TRI market default — never a guessed class", () => {
    expect(sizeClassBenchmarkSymbol(null)).toBe("NIFTY_50_TRI");
    expect(sizeClassBenchmarkSymbol(undefined)).toBe("NIFTY_50_TRI");
    expect(sizeClassBenchmarkSymbol(0)).toBe("NIFTY_50_TRI");
    expect(sizeClassBenchmarkSymbol(-50_000)).toBe("NIFTY_50_TRI");
    expect(sizeClassBenchmarkSymbol(Number.NaN)).toBe("NIFTY_50_TRI");
    expect(sizeClassBenchmarkSymbol(Number.POSITIVE_INFINITY)).toBe("NIFTY_50_TRI");
  });
});

function isoDatePlus(startKey: string, addDays: number): string {
  const d = new Date(`${startKey}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + addDays);
  return d.toISOString().slice(0, 10);
}

function mkBars(n: number, opts?: {
  base?: number; step?: number; hPad?: number; lPad?: number;
  openAt?: (i: number) => number | null; highAt?: (i: number) => number | null;
  lowAt?: (i: number) => number | null; closeAt?: (i: number) => number;
  volumeAt?: (i: number) => number | null; startKey?: string;
}): SwingBoardBar[] {
  const base = opts?.base ?? 1000;
  const step = opts?.step ?? 1;
  const hPad = opts?.hPad ?? 1;
  const lPad = opts?.lPad ?? 1;
  const startKey = opts?.startKey ?? "2026-01-05";
  return Array.from({ length: n }, (_, i) => {
    const close = opts?.closeAt ? opts.closeAt(i) : base + i * step;
    return {
      dateKey: isoDatePlus(startKey, i),
      open: opts?.openAt ? opts.openAt(i) : close,
      high: opts?.highAt ? opts.highAt(i) : close + hPad,
      low: opts?.lowAt ? opts.lowAt(i) : close - lPad,
      close,
      volume: opts?.volumeAt ? opts.volumeAt(i) : 1000,
    };
  });
}

describe("W5a OD3 — medianDailyTradedValueCr (the liquidity leg's own math)", () => {
  test("hand-derived median: 5 days of volume×close → ₹2.5/5/7.5/10/12.5cr ⇒ median ₹7.5cr", () => {
    const vols = [1_000_000, 500_000, 250_000, 750_000, 1_250_000];
    const r = medianDailyTradedValueCr(vols.map((v) => ({ close: 100, volume: v })));
    expect(r.samples).toBe(5);
    expect(r.medianTradedValueCr).toBeCloseTo(7.5, 9);
  });
  test("the 63-bar cap: 7 thin days (₹1cr) + 63 liquid days (₹10cr) ⇒ the median runs over the LAST 63 ⇒ ₹10cr", () => {
    const pts = [
      ...Array.from({ length: 7 }, () => ({ close: 100, volume: 100_000 })),
      ...Array.from({ length: 63 }, () => ({ close: 100, volume: 1_000_000 })),
    ];
    const r = medianDailyTradedValueCr(pts);
    expect(r.samples).toBe(63);
    expect(r.medianTradedValueCr).toBeCloseTo(10, 9);
  });
  test("null volume / non-positive close are NOT measurements — excluded, never imputed; all-missing ⇒ null (the floor abstains)", () => {
    const r = medianDailyTradedValueCr([
      { close: 100, volume: null },
      { close: null, volume: 1000 },
      { close: 0, volume: 1000 },
      { close: 100, volume: -5 },
      { close: Number.NaN, volume: 1000 },
    ]);
    expect(r.samples).toBe(0);
    expect(r.medianTradedValueCr).toBeNull();
  });
});

describe("W5a OD3 — deriveOd3Universe (membership ∩ company ∩ the ₹5cr floor)", () => {
  const companies = [
    { ticker: "RELIANCE", name: "Reliance Industries" },
    { ticker: "TCS", name: "Tata Consultancy" },
    { ticker: "ILLIQ", name: "Illiquid Corp" },
    { ticker: "NOVOL", name: "No Volume Co" },

  ];
  const liq = new Map<string, Od3LiquidityRead>([
    ["RELIANCE", { medianTradedValueCr: 12.5, samples: 63 }],
    ["TCS", { medianTradedValueCr: 4.99, samples: 63 }],
    ["ILLIQ", { medianTradedValueCr: 5.0, samples: 63 }],
    ["NOVOL", { medianTradedValueCr: null, samples: 0 }],
  ]);
  const r = deriveOd3Universe(["RELIANCE", "TCS", "ILLIQ", "NOVOL", "GHOST", "reliance"], companies, liq);
  test("the derivation's exact counts (deduped membership 5 · matched 4 · ghost 1 · passed 2 · below-floor 1 · no-volume 1)", () => {
    expect(r.membershipTickers).toBe(5);
    expect(r.companiesMatched).toBe(4);
    expect(r.notInCompanyTable).toBe(1);
    expect(r.passedLiquidity).toBe(2);
    expect(r.failedLiquidityFloor).toBe(1);
    expect(r.noStoredVolume).toBe(1);
    expect(r.floorCr).toBe(OD3_LIQUIDITY_FLOOR_CR);
    expect(OD3_LIQUIDITY_FLOOR_CR).toBe(5);
  });
  test("the universe: most-liquid first, the boundary name in, the illiquid and volume-less names out", () => {
    expect(r.universe.map((u) => u.ticker)).toEqual(["RELIANCE", "ILLIQ"]);
    expect(r.universe[0]!.medianTradedValueCr).toBeCloseTo(12.5, 9);
    expect(r.universe[1]!.name).toBe("Illiquid Corp");
  });
  test("the note labels the sources exactly (IndexMembershipRow · volume×close · the 63-bar median · the trend-template rank)", () => {
    expect(r.note).toContain("NIFTY 500 membership (IndexMembershipRow, the latest snapshot");
    expect(r.note).toContain("median daily traded value ≥ ₹5.00cr");
    expect(r.note).toContain("stored volume × stored close (StockPricePoint)");
    expect(r.note).toContain("most recent 63 volume-carrying bars");
    expect(r.note).toContain("Minervini Trend Template");
  });
  test("no membership on record ⇒ the honest abstain, never a guessed candidate", () => {
    const empty = deriveOd3Universe([], companies, liq);
    expect(empty.universe).toEqual([]);
    expect(empty.note).toContain("no NIFTY 500 membership rows on record");
  });
  test("a broken floor parameter abstains the whole derivation", () => {
    const bad = deriveOd3Universe(["RELIANCE"], companies, liq, Number.NaN);
    expect(bad.universe).toEqual([]);
    expect(bad.note).toContain("ABSTAINS");
  });
});

describe("W5a — the weekly confluence column (weekly-resample × the daily trend)", () => {

  const risingWeeks = (weeks: number): WeeklyColumnBar[] => {
    const bars: WeeklyColumnBar[] = [];
    let i = 0;
    for (let w = 0; w < weeks; w++) {
      for (let d = 0; d < 5; d++) {
        const close = 100 + i;
        bars.push({ dateKey: isoDatePlus("2026-01-05", w * 7 + d), open: close - 0.5, high: close + 1, low: close - 1, close, volume: 1000 });
        i++;
      }
    }
    return bars;
  };

  const bars225 = risingWeeks(45);
  const lastKey = bars225[bars225.length - 1]!.dateKey;

  test("ALIGNED BULLISH: rising closes ⇒ weekly WEEKLY_BULLISH above both 30/40-week means, daily UP", () => {
    const r = weeklyConfluenceColumn(bars225, "UP", lastKey);
    expect(r.weeklyDirection).toBe("WEEKLY_BULLISH");
    expect(r.confluence).toBe("ALIGNED_BULLISH");
    expect(r.label).toBe("ALIGNED BULLISH");
    expect(r.note).toContain("weekly-resample, consumed");
    expect(r.note).toContain("still-forming week");
  });
  test("DIVERGENT BEARISH: the same weekly tape against a DOWN daily trend", () => {
    const r = weeklyConfluenceColumn(bars225, "DOWN", lastKey);
    expect(r.confluence).toBe("DIVERGENT_BEARISH");
    expect(r.label).toBe("DIVERGENT BEARISH");
  });
  test("MIXED: a FLAT daily read is a KNOWN non-directional leg — neither alignment nor divergence is claimed", () => {
    const r = weeklyConfluenceColumn(bars225, "FLAT", lastKey);
    expect(r.confluence).toBe("MIXED");
    expect(r.label).toBe("MIXED");
  });
  test("an UNKNOWN daily trend ⇒ confluence null (either leg unknown ⇒ no read, ever)", () => {
    const r = weeklyConfluenceColumn(bars225, "UNKNOWN", lastKey);
    expect(r.confluence).toBeNull();
    expect(r.label).toBe("— weekly n/a");
  });
  test("insufficient weekly history: 30 weeks (one dropped as forming) < the 40-week gate ⇒ every read abstains, named", () => {
    const thin = risingWeeks(30);
    const r = weeklyConfluenceColumn(thin, "UP", thin[thin.length - 1]!.dateKey);
    expect(r.confluence).toBeNull();
    expect(r.weeklyDirection).toBeNull();
    expect(r.label).toBe("— weekly n/a");
    expect(r.note).toContain("INSUFFICIENT WEEKS (<40)");
  });
  test("an as-of date AFTER the final week's Sunday keeps the completed week (a stale-data read)", () => {
    const r = weeklyConfluenceColumn(bars225, "UP", isoDatePlus(lastKey, 4));
    expect(r.confluence).toBe("ALIGNED_BULLISH");
    expect(r.note).not.toContain("still-forming week");
  });
});

describe("W5a — the eight technical chips: the per-chip fire cases (hand-derived)", () => {
  test("volume-profile: a heavy narrow cluster at ₹100–100.2 + a light wide cluster at ₹109–111 ⇒ the POC bin ₹100.11 holds ALL 40000 heavy volume, the 70% VA is that one bin, close 110 ABOVE_VA", () => {

    const bars = mkBars(80, {
      closeAt: (i) => (i < 40 ? 100.1 : 110),
      highAt: (i) => (i < 40 ? 100.2 : 111),
      lowAt: (i) => (i < 40 ? 100 : 109),
      volumeAt: (i) => (i < 40 ? 1000 : 100),
    });
    const r = swingBoardChips({ bars });
    const chip = r.chips.find((c) => c.key === "volume-profile")!;
    expect(chip.fired).toBe(true);
    expect(chip.label).toContain("Vol-Profile POC ₹100.11");
    expect(chip.label).toContain("close ABOVE_VA of the 70% VA ₹100.00–₹100.22 (80 bars)");
  });
  test("supertrend: a monotonic up series seeds −1, flips +1 when the close crosses the frozen upper band, ends +1 with the lower band ₹153.00", () => {
    const bars = mkBars(60, { base: 100, step: 1 });
    const r = swingBoardChips({ bars });
    const chip = r.chips.find((c) => c.key === "supertrend")!;
    expect(chip.fired).toBe(true);
    expect(chip.label).toContain("Supertrend +1 up (ADVISORY, never a stop order)");
    expect(chip.label).toContain("active band ₹153.00");
    expect(chip.label).toContain("flip 43 bars ago");
  });
  test("adx-chop: one-way displacement ⇒ swingRegimeGate TRENDING (CHOP = 100·log10(28/15)/log10(14) ≈ 23.7 < 38.15 · ADX = 100 ≥ 25)", () => {
    const bars = mkBars(60, { base: 100, step: 1 });
    const r = swingBoardChips({ bars });
    const chip = r.chips.find((c) => c.key === "adx-chop")!;
    expect(chip.fired).toBe(true);
    expect(chip.label).toContain("ADX/CHOP TRENDING (CHOP 23.7 · ADX 100.0)");
  });
  test("macd-hist-divergence: a monotonic series has no 3-bar pivots ⇒ the computed verdict NONE (a measurement, not an abstain)", () => {
    const bars = mkBars(60, { base: 100, step: 1 });
    const r = swingBoardChips({ bars });
    const chip = r.chips.find((c) => c.key === "macd-hist-divergence")!;
    expect(chip.fired).toBe(true);
    expect(chip.label).toBe("MACD-hist NONE");
  });
  test("rs-line: stock 1000→1139 vs a flat NIFTY ⇒ the RS line and price both at their highs ⇒ JOINT_NEW_HIGH", () => {
    const bars = mkBars(140, { base: 1000, step: 1 });
    const indexCloses = bars.map((b) => ({ date: b.dateKey, close: 1000 }));
    const r = swingBoardChips({ bars, indexCloses });
    const chip = r.chips.find((c) => c.key === "rs-line")!;
    expect(chip.fired).toBe(true);
    expect(chip.label).toContain("RS vs NIFTY JOINT_NEW_HIGH (100.0% of its 252-bar high · 140 aligned bars)");
  });
  test("gap-fill: a +2% UP gap (open ₹1090.38 over prev close ₹1069) ⇒ bucket [2,4), fill rate withheld (SAMPLE<10, 0/1)", () => {
    const bars = mkBars(80, {
      base: 1000,
      step: 1,
      openAt: (i) => (i === 70 ? 1069 * 1.02 : 1000 + i),
      highAt: (i) => (i === 70 ? 1091 : 1000 + i + 1),
      lowAt: (i) => (i === 70 ? 1068 : 1000 + i - 1),
    });
    const r = swingBoardChips({ bars });
    const chip = r.chips.find((c) => c.key === "gap-fill")!;
    expect(chip.fired).toBe(true);
    expect(chip.label).toContain("Gap +2.0% UP [2,4)");
    expect(chip.label).toContain("bucket fill withheld (SAMPLE<10) (0/1)");

    expect(chip.note).toContain("unfilled-so-far");
  });
  test("measured-move: the one unbroken DOWN leg (pivot high ₹110.30 at bar 10 → pivot low ₹103.50 at bar 39) ⇒ T1 ₹96.70 · T2 ₹89.90, no confluence", () => {
    const bars = mkBars(60, {
      closeAt: (i) => (i <= 9 ? 100 + i : i <= 39 ? 110 - (i - 9) * 0.2 : 104 + (i - 39) * 0.5),
      hPad: 0.5,
      lPad: 0.5,
    });
    const r = swingBoardChips({ bars });
    const chip = r.chips.find((c) => c.key === "measured-move")!;
    expect(chip.fired).toBe(true);
    expect(chip.label).toBe("Measured-move DOWN leg · T1 ₹96.70 · T2 ₹89.90");
  });
  test("volume-flow: 60 up-closes @ vol 1000 ⇒ OBV +51.3% ((59000−39000)/39000), CMF 0.00 NEUTRAL (symmetric bars)", () => {
    const bars = mkBars(60, { base: 1000, step: 1 });
    const r = swingBoardChips({ bars });
    const chip = r.chips.find((c) => c.key === "volume-flow")!;
    expect(chip.fired).toBe(true);
    expect(chip.label).toContain("Volume-flow OBV +51.3%");
    expect(chip.label).toContain("CMF 0.00 NEUTRAL");
  });
});

describe("W5a — the eight technical chips: the full-data line + the stripped-data abstains", () => {

  const full = mkBars(140, {
    base: 1000,
    step: 1,
    openAt: (i) => (i === 135 ? 1134 * 1.02 : 1000 + i),
    highAt: (i) => (i === 135 ? 1157 : 1000 + i + 1),
    lowAt: (i) => (i === 135 ? 1134.5 : 1000 + i - 1),
  });
  test("the full-data smoke: all eight chips present, the range/open/volume readers fire, the line names the engines", () => {
    const r = swingBoardChips({ bars: full, indexCloses: full.map((b) => ({ date: b.dateKey, close: 1000 })) });
    expect(r.chips).toHaveLength(8);
    const byKey = new Map(r.chips.map((c) => [c.key, c]));
    expect(byKey.get("volume-profile")!.fired).toBe(true);
    expect(byKey.get("supertrend")!.fired).toBe(true);
    expect(byKey.get("supertrend")!.label).toContain("+1 up");
    expect(byKey.get("adx-chop")!.fired).toBe(true);
    expect(byKey.get("adx-chop")!.label).toContain("TRENDING");
    expect(byKey.get("macd-hist-divergence")!.fired).toBe(true);
    expect(byKey.get("macd-hist-divergence")!.label).toContain("MACD-hist NONE");
    expect(byKey.get("rs-line")!.fired).toBe(true);
    expect(byKey.get("rs-line")!.label).toContain("JOINT_NEW_HIGH");
    expect(byKey.get("gap-fill")!.fired).toBe(true);
    expect(byKey.get("gap-fill")!.label).toContain("UP [2,4)");
    expect(byKey.get("volume-flow")!.fired).toBe(true);
    expect(byKey.get("volume-flow")!.label).toContain("OBV +16.8%");

    expect(byKey.get("measured-move")!.label).toContain("Measured-move no active leg");
    expect(r.line).toStartWith("TECHNICAL CHIPS (engines consumed, named):");
    expect(r.line).toContain("Vol-Profile POC");
    expect(r.line.split(" · ").length).toBeGreaterThanOrEqual(8);
  });
  test("the stripped-data abstains: no highs/lows, no opens, no volume, no benchmark ⇒ six named abstains; the close-only readers still measure", () => {
    const stripped = mkBars(140, {
      base: 1000,
      step: 1,
      openAt: () => null,
      highAt: () => null,
      lowAt: () => null,
      volumeAt: () => null,
    });
    const r = swingBoardChips({ bars: stripped });
    const byKey = new Map(r.chips.map((c) => [c.key, c]));
    expect(byKey.get("volume-profile")!.fired).toBe(false);
    expect(byKey.get("volume-profile")!.label).toContain("Vol-Profile ABSTAIN (only 0 real-range volume-carrying bars — 30 needed");
    expect(byKey.get("supertrend")!.fired).toBe(false);
    expect(byKey.get("supertrend")!.label).toContain("Supertrend ABSTAIN (only 0 real-range bars — 20 needed; a close-only band is not a measurement)");
    expect(byKey.get("adx-chop")!.fired).toBe(false);
    expect(byKey.get("adx-chop")!.label).toContain("ADX/CHOP ABSTAIN (only 0 real-range bars — 28 needed");
    expect(byKey.get("rs-line")!.fired).toBe(false);
    expect(byKey.get("rs-line")!.label).toContain("RS vs NIFTY ABSTAIN (no stored benchmark series");
    expect(byKey.get("gap-fill")!.fired).toBe(false);
    expect(byKey.get("gap-fill")!.label).toContain("Gap-fill ABSTAIN (0/140 bars carry a stored session open");
    expect(byKey.get("gap-fill")!.label).toContain("never synthesized from closes");
    expect(byKey.get("volume-flow")!.fired).toBe(false);
    expect(byKey.get("volume-flow")!.label).toContain("Volume-flow ABSTAIN (no stored volume");

    expect(byKey.get("macd-hist-divergence")!.fired).toBe(true);
    expect(byKey.get("macd-hist-divergence")!.label).toBe("MACD-hist NONE");
    expect(byKey.get("measured-move")!.label).toContain("Measured-move no active leg");
  });
  test("a too-short macd history abstains by the engine's own 35-close warmup guard", () => {
    const r = swingBoardChips({ bars: mkBars(20, { base: 1000 }) });
    const chip = r.chips.find((c) => c.key === "macd-hist-divergence")!;
    expect(chip.fired).toBe(false);
    expect(chip.label).toContain("MACD-hist ABSTAIN");
    expect(chip.label).toContain("INSUFFICIENT");
  });
});

describe("W5a — the bear chip (bear-evidence's short/SLB legs, reused verbatim)", () => {
  test("fired legs: short interest RISING +30.0% and SLB utilization HIGH 60.0% — shown, not scored", () => {
    const read = bearEvidence({
      companyName: "TEST",
      shortInterest: [
        { dateKey: "2026-09-25", shortQty: 1000 },
        { dateKey: "2026-10-28", shortQty: 1300, pctOfEquity: 1.25 },
      ],
      slb: [{ dateKey: "2026-10-27", lendableQty: 100, borrowedQty: 60, lendingFeePct: 0.5 }],
      consolidated: { pat: null, revenue: null },
      subsidiaries: [],
      asOfKey: "2026-10-30",
    });
    const line = bearChipLine(read.shortInterest, read.slb);
    expect(line).toStartWith("BEAR CHIP (the bear-evidence engine's own reads, reused — SHOWN, NOT SCORED):");
    expect(line).toContain("short interest RISING +30.0%");
    expect(line).toContain("the exchange's own 1.25% of equity");
    expect(line).toContain("SLB utilization HIGH 60.0%");
    expect(line).toContain("lending fee 0.50%");
  });
  test("the honest abstains: no stored short-interest rows and no stored SLB session rows — named, never silent", () => {
    const read = bearEvidence({
      companyName: "TEST",
      shortInterest: [],
      slb: [],
      consolidated: { pat: null, revenue: null },
      subsidiaries: [],
      asOfKey: "2026-10-30",
    });
    const line = bearChipLine(read.shortInterest, read.slb);
    expect(line).toContain("short interest ABSTAIN (no stored short-interest rows");
    expect(line).toContain("SLB utilization ABSTAIN (no stored SLB session rows");
  });
});

describe("W5a — the sector rotation strip (1m/3m growth ratios vs the NIFTY 50)", () => {

  const series = (base: number, step: number, n = 64) =>
    Array.from({ length: n }, (_, i) => ({ dateKey: isoDatePlus("2026-01-05", i), close: base + step * i }));
  const nifty = series(1000, 1);
  const rows = [
    ...series(100, 0.5).map((p) => ({ indexKey: "nifty-it", indexName: "Nifty IT", ...p })),
    ...series(100, -0.2).map((p) => ({ indexKey: "nifty-metal", indexName: "Nifty Metal", ...p })),
    ...series(100, 0).map((p) => ({ indexKey: "nifty-pharma", indexName: "Nifty Pharma", ...p })),
    ...series(100, 1, 10).map((p) => ({ indexKey: "nifty-realty", indexName: "Nifty Realty", ...p })),
  ];
  test("hand-derived ratios: IT 1.315/1.063 · pharma 1/1.063 · metal 0.874/1.063, ranked top3/bottom3(worst first)", () => {
    const r = sectorRotationStrip(nifty, rows);
    expect(r.asOfKey).toBe(isoDatePlus("2026-01-05", 63));
    expect(r.niftyReturn3mPct).toBeCloseTo(6.3, 9);
    expect(r.niftyReturn1mPct).toBeCloseTo((1063 / 1042 - 1) * 100, 9);
    const byKey = new Map(r.reads.map((x) => [x.indexKey, x]));
    expect(byKey.get("nifty-it")!.rs3m).toBeCloseTo(1.315 / 1.063, 9);
    expect(byKey.get("nifty-it")!.rs1m).toBeCloseTo(131.5 / 121 / (1063 / 1042), 9);
    expect(byKey.get("nifty-pharma")!.rs3m).toBeCloseTo(1 / 1.063, 9);
    expect(byKey.get("nifty-metal")!.rs3m).toBeCloseTo(0.874 / 1.063, 9);
    expect(r.top3.map((x) => x.indexKey)).toEqual(["nifty-it", "nifty-pharma", "nifty-metal"]);
    expect(r.bottom3.map((x) => x.indexKey)).toEqual(["nifty-metal", "nifty-pharma", "nifty-it"]);
    expect(r.abstained).toEqual([
      { indexKey: "nifty-realty", label: "Nifty Realty", why: "only 10 stored closes (< 64 needed for the 63-bar window)" },
    ]);
  });
  test("the strip's labels: the allow-list family + the desktop-FETCH honesty note (the sandbox cannot reach NSE)", () => {
    const r = sectorRotationStrip(nifty, rows);
    expect(r.note).toContain("SECTOR_INDEX_ALLOWLIST's curated sector family");
    expect(r.note).toContain("broad ladder and India VIX are excluded");
    expect(r.note).toContain("desktop FETCH leg");
    expect(r.note).toContain("an empty strip is the honest state, never a guessed ratio");
    expect(r.note).toContain("nifty-it, nifty-metal, nifty-pharma, nifty-realty");
  });
  test("no stored rows at all ⇒ the honest empty strip (reads/top/bottom empty, the note names the state)", () => {
    const r = sectorRotationStrip([], []);
    expect(r.asOfKey).toBeNull();
    expect(r.reads).toEqual([]);
    expect(r.top3).toEqual([]);
    expect(r.bottom3).toEqual([]);
    expect(r.niftyReturn1mPct).toBeNull();
    expect(r.note).toContain("an empty strip is the honest state");
  });
  test("a too-short NIFTY benchmark ⇒ every sector abstains naming the BENCHMARK as the missing leg", () => {
    const r = sectorRotationStrip(series(1000, 1, 30), rows.filter((x) => x.indexKey === "nifty-it"));
    expect(r.reads).toEqual([]);
    expect(r.abstained.length).toBe(1);
    expect(r.abstained[0]!.why).toContain("the NIFTY 50 benchmark itself has only 30 stored closes");
  });
  test("equal 3m ratios tie-break by indexKey ascending (deterministic, never insertion order)", () => {

    const flat = [
      ...series(100, 0).map((p) => ({ indexKey: "nifty-zeta", indexName: "Nifty Zeta", ...p })),
      ...series(100, 0).map((p) => ({ indexKey: "nifty-alpha", indexName: "Nifty Alpha", ...p })),
    ];
    const r = sectorRotationStrip(nifty, flat);
    expect(r.reads.map((x) => x.indexKey)).toEqual(["nifty-alpha", "nifty-zeta"]);
  });
  test("a 1m window longer than the series abstains rs1m while the 3m window still reads (the null-1m contract, named)", () => {

    const r = sectorRotationStrip(nifty, rows.filter((x) => x.indexKey === "nifty-it"), { window1mBars: 100, window3mBars: 21 });
    expect(r.reads).toHaveLength(1);
    expect(r.reads[0]!.rs3m).not.toBeNull();
    expect(r.reads[0]!.rs1m).toBeNull();
    expect(r.top3.map((x) => x.indexKey)).toEqual(["nifty-it"]);
  });
  test("fewer than 3 readable sectors ⇒ top/bottom degenerate by slice (2 reads: top = both ranked, bottom = both reversed)", () => {
    const two = rows.filter((x) => x.indexKey === "nifty-it" || x.indexKey === "nifty-metal");
    const r = sectorRotationStrip(nifty, two);
    expect(r.reads).toHaveLength(2);
    expect(r.top3.map((x) => x.indexKey)).toEqual(["nifty-it", "nifty-metal"]);
    expect(r.bottom3.map((x) => x.indexKey)).toEqual(["nifty-metal", "nifty-it"]);
  });
});

describe("swingPortfolioHeat — the sleeve's concurrent-risk budget", () => {

  const mk = (n: number, marketWeight: number, seed: number): SwingHeatCandidate[] => {
    const rng = (s: number): () => number => {
      let x = s;
      return () => {
        x = (x * 1103515245 + 12345) % 2147483648;
        return x / 2147483648;
      };
    };
    const rM = rng(seed);
    const market = Array.from({ length: 40 }, () => (rM() - 0.5) * 4);
    return Array.from({ length: n }, (_, i) => {
      const rI = rng(seed + 1000 + i * 17);
      return {
        ticker: `T${i}`,
        returns: market.map((m) => marketWeight * m + (1 - marketWeight) * (rI() - 0.5) * 4),
      };
    });
  };

  test("independent candidates (ρ̄ ≈ 0): effective heat = √n × 1% — diversification is real", () => {
    const h = swingPortfolioHeat(mk(6, 0, 42), 1);
    expect(h.candidatesCount).toBe(6);
    expect(h.publishedCount).toBe(6);
    expect(h.effectiveHeatPct).toBeCloseTo(Math.sqrt(6), 1);
    expect(h.naiveHeatPct).toBe(6);
    expect(h.trimmed).toBe(false);
    expect(Math.abs(h.avgPairwiseRho!)).toBeLessThan(0.35);
  });

  test("one correlated cluster (ρ̄ → 1): effective heat = n × 1% — the trim fires, rank order kept", () => {

    const h = swingPortfolioHeat(mk(8, 0.97, 7), 1);
    expect(h.avgPairwiseRho!).toBeGreaterThan(0.7);
    expect(h.trimmed).toBe(true);
    expect(h.publishedCount).toBe(6);
    expect(h.publishedCount).toBeLessThan(8);

    expect(h.effectiveHeatPct!).toBeLessThanOrEqual(SWING_PORTFOLIO_HEAT_CAP_PCT + 1e-9);

    const b = swingPortfolioHeat(mk(6, 0.97, 7), 1);
    expect(b.trimmed).toBe(false);
    expect(b.effectiveHeatPct).toBeCloseTo(5.99, 1);
  });

  test("single candidate: no measurable correlation, heat = its own 1%", () => {
    const h = swingPortfolioHeat(mk(1, 0, 3), 1);
    expect(h.avgPairwiseRho).toBeNull();
    expect(h.publishedCount).toBe(1);
    expect(h.effectiveHeatPct).toBeCloseTo(1, 9);
    expect(h.trimmed).toBe(false);
  });

  test("no usable candidates → the honest abstain (never a guessed heat)", () => {
    expect(swingPortfolioHeat([], 1).publishedCount).toBe(0);
    expect(swingPortfolioHeat([{ ticker: "X", returns: [1, 2] }], 1).note).toContain("abstains");

    expect(swingPortfolioHeat([{ ticker: "X", returns: [1, Number.NaN, 3, 4, 5, 6, 7, 8, 9, 10] }], 1).note).toContain("abstains");
  });

  test("the cap constant is the owner-approved 6% concurrent-risk budget", () => {
    expect(SWING_PORTFOLIO_HEAT_CAP_PCT).toBe(6);
  });
});
