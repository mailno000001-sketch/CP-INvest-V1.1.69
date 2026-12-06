import { describe, expect, test } from "bun:test";
import { computeTechnicalAnalysis, MIN_POINTS_FOR_TECHNICALS, type TechnicalPoint } from "../../src/lib/engine/technical-analysis";
import { rsi as rsiKernel, sma, bollingerBands, atr, stochasticPctK, rocPct } from "../../src/lib/engine/math";
import { adxDi, atrOhlc, donchianChannel, ema as emaKernel } from "../../src/lib/engine/math";
import { alignOhlcToCloses, type OhlcBar } from "../../src/lib/engine/technical-analysis";

function seq(n: number, start: number, step = 1): TechnicalPoint[] {
  const out: TechnicalPoint[] = [];
  for (let i = 0; i < n; i++) {
    const d = new Date(Date.UTC(2025, 0, 1 + i));
    out.push({ dateKey: d.toISOString().slice(0, 10), close: start + step * i });
  }
  return out;
}

function pts(closes: number[]): TechnicalPoint[] {
  const base = Date.UTC(2024, 0, 1);
  return closes.map((c, i) => ({ dateKey: new Date(base + i * 86400000).toISOString().slice(0, 10), close: c }));
}

describe("technical-analysis — sanitisation & the honest unusable state", () => {
  test("empty input → unusable, all null, one plain note", () => {
    const r = computeTechnicalAnalysis([]);
    expect(r.usable).toBe(false);
    expect(r.points).toBe(0);
    expect(r.trend).toBeNull();
    expect(r.rsi14).toBeNull();
    expect(r.summary).toHaveLength(0);
    expect(r.notes.length).toBeGreaterThanOrEqual(1);
    expect(r.notes[0]).toContain("No stored closes");
  });

  test("below the 20-close minimum → unusable with a counting note", () => {
    const r = computeTechnicalAnalysis(seq(19, 100));
    expect(r.usable).toBe(false);
    expect(r.points).toBe(19);
    expect(r.notes[0]).toContain("19 closes stored");
  });

  test("invalid closes are dropped (≤ 0, NaN, junk dateKeys)", () => {
    const mixed: TechnicalPoint[] = [
      { dateKey: "2024-01-01", close: 100 },
      { dateKey: "2024-01-02", close: -5 },
      { dateKey: "2024-01-03", close: Number.NaN },
      { dateKey: "junk", close: 101 },
      { dateKey: "2024-01-05", close: 102 },
    ];
    const r = computeTechnicalAnalysis(mixed);
    expect(r.points).toBe(2);
    expect(r.usable).toBe(false);
  });

  test("exactly 20 valid closes → usable", () => {
    expect(MIN_POINTS_FOR_TECHNICALS).toBe(20);
    const r = computeTechnicalAnalysis(seq(20, 100));
    expect(r.usable).toBe(true);
    expect(r.firstDateKey).toBe("2025-01-01");
    expect(r.lastDateKey).toBe("2025-01-20");
  });
});

describe("technical-analysis — trend structure", () => {
  test("rising series with price above both averages → UP with basis", () => {

    const r = computeTechnicalAnalysis(seq(210, 219, 1));
    expect(r.trend).toBe("UP");
    expect(r.sma50Last).not.toBeNull();
    expect(r.sma200Last).not.toBeNull();
    expect(r.priceVsSma50Pct).not.toBeNull();
    expect(r.priceVsSma200Pct).not.toBeNull();
    expect((r.priceVsSma50Pct ?? 0)).toBeGreaterThan(0);
    expect(r.trendBasis).toContain("50-day");
    expect(r.trendBasis).toContain("200-day");
  });

  test("falling series with price below both averages → DOWN", () => {
    const closes: number[] = [];
    for (let i = 0; i < 210; i++) closes.push(300 - i);
    const r = computeTechnicalAnalysis(pts(closes));
    expect(r.trend).toBe("DOWN");
    expect((r.priceVsSma50Pct ?? 0)).toBeLessThan(0);
  });

  test("below 200 closes the long average is null and the note says so (no extrapolation)", () => {
    const r = computeTechnicalAnalysis(seq(120, 200));
    expect(r.sma200Last).toBeNull();
    expect(r.sma50Last).not.toBeNull();
    expect(r.trend).not.toBeNull();
    expect(r.notes.some((n) => n.includes("SMA-200 needs 200"))).toBe(true);
  });

  test("golden cross detected inside the window (V-shape: fall then rise)", () => {

    const closes: number[] = [];
    for (let i = 0; i < 300; i++) closes.push(200 - i * 0.1);
    for (let i = 0; i < 100; i++) closes.push(170 + i * 1.5);
    const r = computeTechnicalAnalysis(pts(closes));
    expect(r.crossEvent).toBe("GOLDEN CROSS");
    expect(r.crossDaysAgo).not.toBeNull();
    expect(r.crossDaysAgo!).toBeGreaterThan(0);

    expect(r.summary.some((s) => s.includes("golden cross"))).toBe(true);
  });

  test("death cross detected inside the window (rise then fall)", () => {
    const closes: number[] = [];
    for (let i = 0; i < 130; i++) closes.push(50 + i);
    for (let i = 0; i < 130; i++) closes.push(179 - i * 0.8);
    const r = computeTechnicalAnalysis(pts(closes));
    expect(r.crossEvent).toBe("DEATH CROSS");
    expect(r.summary.some((s) => s.includes("death cross"))).toBe(true);
  });

  test("monotone series never crosses → no cross event", () => {
    const r = computeTechnicalAnalysis(seq(260, 300, 1));
    expect(r.crossEvent).toBeNull();
    expect(r.crossDaysAgo).toBeNull();
  });
});

describe("technical-analysis — momentum (kernel-consistent)", () => {
  test("RSI + zone consistent with the kernel", () => {
    const p = seq(60, 100, 1);
    const r = computeTechnicalAnalysis(p);
    expect(r.rsi14).toBe(rsiKernel(p.map((x) => x.close), 14));

    if (r.rsi14 != null && r.rsi14 > 70) expect(r.rsiZone).toBe("OVERBOUGHT");
    else if (r.rsi14 != null && r.rsi14 < 30) expect(r.rsiZone).toBe("OVERSOLD");
    else if (r.rsi14 != null) expect(r.rsiZone).toBe("NEUTRAL");
  });

  test("MACD state matches histogram sign", () => {
    const r = computeTechnicalAnalysis(seq(80, 100, 1));
    if (r.macd) {
      expect(r.macd.histogram).toBeGreaterThan(0);
      expect(r.macdState).toContain("BULLISH");
    }
    const falling: number[] = [];
    for (let i = 0; i < 80; i++) falling.push(200 - i * 1.5);
    const rf = computeTechnicalAnalysis(pts(falling));
    if (rf.macd) {
      expect(rf.macd.histogram).toBeLessThan(0);
      expect(rf.macdState).toContain("BEARISH");
    }
  });

  test("stochastic %K and ROC delegate to the kernel", () => {
    const p = seq(60, 120, 1.3);
    const closes = p.map((x) => x.close);
    const r = computeTechnicalAnalysis(p);
    expect(r.stochasticK14).toBe(stochasticPctK(closes, 14));
    expect(r.roc12Pct).toBe(rocPct(closes, 12));
    expect(r.roc30Pct).toBe(rocPct(closes, 30));
  });

  test("7/30-day changes computed from the stored closes", () => {
    const closes: number[] = [];
    for (let i = 0; i < 40; i++) closes.push(100 + Math.sin(i / 5) * 8 + i * 0.1);
    const r = computeTechnicalAnalysis(pts(closes));
    const n = closes.length;
    expect(r.chg7dPct).toBeCloseTo((closes[n - 1] / closes[n - 8] - 1) * 100, 10);
    expect(r.chg30dPct).toBeCloseTo((closes[n - 1] / closes[n - 31] - 1) * 100, 10);
  });
});

describe("technical-analysis — Bollinger, ATR, 52-week range", () => {
  test("Bollinger %B consistent with the kernel bands", () => {
    const p = seq(60, 100, 1);
    const closes = p.map((x) => x.close);
    const r = computeTechnicalAnalysis(p);
    const bb = bollingerBands(closes, 20, 2);
    expect(bb).not.toBeNull();
    const price = closes[closes.length - 1];
    const expectedB = ((price - bb!.lower!) / (bb!.upper! - bb!.lower!)) * 100;
    expect(r.bollingerPercentB).toBeCloseTo(expectedB, 10);
    expect(r.bollinger!.upper).toBeCloseTo(bb!.upper!, 10);
  });

  test("ATR% = kernel ATR / price × 100", () => {
    const closes: number[] = [];
    for (let i = 0; i < 60; i++) closes.push(100 + Math.sin(i / 3) * 5);
    const r = computeTechnicalAnalysis(pts(closes));
    const a = atr(closes, 14)!;
    expect(r.atr14Pct).toBeCloseTo((a / closes[closes.length - 1]) * 100, 10);
  });

  test("flat Bollinger window → %B null with an honest note", () => {
    const r = computeTechnicalAnalysis(pts(Array(30).fill(100)));
    expect(r.bollingerPercentB).toBeNull();
    expect(r.notes.some((n) => n.includes("flat"))).toBe(true);
  });

  test("52-week range drives position and distances", () => {
    const p = seq(60, 100, 1);
    const r = computeTechnicalAnalysis(p, { currentPrice: 150, w52High: 200, w52Low: 100 });
    expect(r.w52PositionPct).toBeCloseTo(50, 10);
    expect(r.from52wHighPct).toBeCloseTo(-25, 10);
    expect(r.from52wLowPct).toBeCloseTo(50, 10);
  });

  test("missing 52-week range → honest note, no derived numbers", () => {
    const r = computeTechnicalAnalysis(seq(60, 100, 1));
    expect(r.w52High).toBeNull();
    expect(r.from52wHighPct).toBeNull();
    expect(r.w52PositionPct).toBeNull();
    expect(r.notes.some((n) => n.includes("52-week high is not collected"))).toBe(true);
  });
});

describe("technical-analysis — support & resistance pivots", () => {
  test("support = highest pivot low below price; resistance = lowest pivot high above price", () => {

    const closes: number[] = [];
    for (let i = 0; i < 40; i++) closes.push(100);
    closes[10] = 80;
    closes[25] = 120;
    closes[38] = 70;
    const r = computeTechnicalAnalysis(pts(closes), { currentPrice: 100 });

    expect(r.support).toBe(80);

    expect(r.resistance).toBe(120);
    expect(r.supportBasis).toContain("pivot");
    expect(r.resistanceBasis).toContain("pivot");
  });

  test("no pivot below price → support falls back to the window minimum (label = ACTUAL window)", () => {
    const closes: number[] = [];
    for (let i = 0; i < 40; i++) closes.push(100 + i);
    const r = computeTechnicalAnalysis(pts(closes));

    expect(r.resistance).toBe(closes[closes.length - 1]);

    expect(r.resistanceBasis).toContain("40-close maximum");
    expect(r.resistanceBasis).not.toContain("90-close");

    expect(r.support).toBe(closes[0]);
    expect(r.supportBasis).toContain("40-close minimum");
  });
});

describe("technical-analysis — summary wording (conditions, never advice)", () => {
  test("usable readouts always carry the volume honesty line", () => {
    const r = computeTechnicalAnalysis(seq(60, 100, 1));
    expect(r.summary.some((s) => s.includes("Volume is not part of this readout"))).toBe(true);
  });

  test("summary never contains buy/sell instruction words", () => {
    const cases = [
      seq(260, 300, 1),
      (() => {
        const c: number[] = [];
        for (let i = 0; i < 260; i++) c.push(300 - i);
        return pts(c);
      })(),
    ];
    for (const c of cases) {
      const r = computeTechnicalAnalysis(c);
      const text = (r.summary.join(" ") + " " + r.notes.join(" ")).toLowerCase();
      expect(text).not.toContain("buy");
      expect(text).not.toContain("sell");
      expect(text).not.toContain("target price");
    }
  });

  test("short windows get the honest sentence about stored closes", () => {
    const r = computeTechnicalAnalysis(seq(60, 100, 1));
    expect(r.summary.some((s) => s.includes("closes are stored"))).toBe(true);
  });
});

describe("technical-analysis — SMA values cross-checked with the kernel", () => {
  test("sma20/50/200 equal the kernel's last values", () => {
    const p = seq(220, 100, 1);
    const closes = p.map((x) => x.close);
    const r = computeTechnicalAnalysis(p);
    const s20 = sma(closes, 20);
    const s50 = sma(closes, 50);
    const s200 = sma(closes, 200);
    expect(r.sma20Last).toBe(s20[s20.length - 1]);
    expect(r.sma50Last).toBe(s50[s50.length - 1]);
    expect(r.sma200Last).toBe(s200[s200.length - 1]);
  });
});

function vpts(closes: number[], vols: (number | null)[]): TechnicalPoint[] {
  const base = Date.UTC(2024, 0, 1);
  return closes.map((c, i) => ({
    dateKey: new Date(base + i * 86400000).toISOString().slice(0, 10),
    close: c,
    volume: vols[i] ?? null,
  }));
}

describe("technical-analysis — volume technicals (Task 25-a item 2)", () => {
  test("no volumes at all → every volume field null; the honest no-volume summary line stays", () => {
    const r = computeTechnicalAnalysis(seq(60, 100, 1));
    expect(r.usable).toBe(true);
    expect(r.volSma20Last).toBeNull();
    expect(r.volRatioLatest).toBeNull();
    expect(r.volumeSurge).toBeNull();
    expect(r.obvTrendPct30d).toBeNull();
    expect(r.volumeTrendPct30d).toBeNull();
    expect(r.summary.some((s) => s.includes("Volume is not part of this readout"))).toBe(true);
  });

  test("below 21 non-null volumes → all volume fields null with the counting note (nothing estimated)", () => {
    const closes: number[] = [];
    for (let i = 0; i < 60; i++) closes.push(100 + i);
    const vols: (number | null)[] = new Array(60).fill(null);
    for (let i = 0; i < 20; i++) vols[i] = 1000;
    const r = computeTechnicalAnalysis(vpts(closes, vols));
    expect(r.volSma20Last).toBeNull();
    expect(r.volRatioLatest).toBeNull();
    expect(r.volumeSurge).toBeNull();
    expect(r.notes.some((n) => n.includes("20 stored volume days") && n.includes("21"))).toBe(true);

    expect(r.summary.some((s) => s.includes("Volume is not part of this readout"))).toBe(true);
  });

  test("unusable readout (< 20 closes) keeps every volume field null even when volumes exist", () => {
    const r = computeTechnicalAnalysis(vpts(new Array(15).fill(100), new Array(15).fill(500)));
    expect(r.usable).toBe(false);
    expect(r.volSma20Last).toBeNull();
    expect(r.volumeSurge).toBeNull();
  });

  test("full path: volSma20 = mean of the last 20 non-null volumes; ratio and surge from it", () => {
    const closes: number[] = [];
    for (let i = 0; i < 40; i++) closes.push(100 + i);
    const vols: (number | null)[] = new Array(40).fill(1000);
    vols[39] = 2500;
    const r = computeTechnicalAnalysis(vpts(closes, vols));

    expect(r.volSma20Last).toBe(1075);
    expect(r.volRatioLatest).toBeCloseTo(2500 / 1075, 6);
    expect(r.volumeSurge).toBe(2500 / 1075 >= 2.5);
  });

  test("surge flag at the exact 2.5× boundary (≥ 2.5 → true)", () => {
    const closes: number[] = [];
    for (let i = 0; i < 25; i++) closes.push(100 + i);
    const vols: (number | null)[] = new Array(25).fill(100);
    vols[24] = 250;

    vols[24] = (2.5 * 19 * 100) / (20 - 2.5);
    const r = computeTechnicalAnalysis(vpts(closes, vols));
    expect(r.volRatioLatest).toBeCloseTo(2.5, 6);
    expect(r.volumeSurge).toBe(true);

    vols[24] = vols[24] - 1;
    const r2 = computeTechnicalAnalysis(vpts(closes, vols));
    expect(r2.volRatioLatest).toBeLessThan(2.5);
    expect(r2.volumeSurge).toBe(false);
  });

  test("null volume days are skipped (latest non-null volume drives the ratio), never zero-filled", () => {
    const closes: number[] = [];
    for (let i = 0; i < 30; i++) closes.push(100 + i);
    const vols: (number | null)[] = new Array(30).fill(100);
    vols[29] = null;
    const r = computeTechnicalAnalysis(vpts(closes, vols));
    expect(r.volSma20Last).toBe(100);
    expect(r.volRatioLatest).toBe(1);
    expect(r.volumeSurge).toBe(false);

    const junk: (number | null)[] = new Array(30).fill(100);
    junk[28] = -5;
    junk[27] = Number.NaN;
    const r2 = computeTechnicalAnalysis(vpts(closes, junk));
    expect(r2.volSma20Last).toBe(100);
  });

  test("OBV trend: 30-trading-day change of cumulative signed volume (rising series → +750%)", () => {
    const closes: number[] = [];
    for (let i = 0; i < 35; i++) closes.push(100 + i);
    const vols: (number | null)[] = new Array(35).fill(100);
    const r = computeTechnicalAnalysis(vpts(closes, vols));

    expect(r.obvTrendPct30d).toBeCloseTo(750, 6);
    expect(r.summary.some((s) => s.includes("accumulating"))).toBe(true);
  });

  test("OBV trend: falling series → distribution (−750%)", () => {
    const closes: number[] = [];
    for (let i = 0; i < 35; i++) closes.push(134 - i);
    const vols: (number | null)[] = new Array(35).fill(100);
    const r = computeTechnicalAnalysis(vpts(closes, vols));

    expect(r.obvTrendPct30d).toBeCloseTo(-750, 6);
    expect(r.summary.some((s) => s.includes("distributing"))).toBe(true);
  });

  test("OBV trend honestly null when the 30d-ago OBV is ~zero (no division by ~0)", () => {

    const closes: number[] = [100, 100, 100, 100, 100];
    for (let i = 0; i < 30; i++) closes.push(101 + i);
    const vols: (number | null)[] = new Array(35).fill(100);
    const r = computeTechnicalAnalysis(vpts(closes, vols));
    expect(r.obvTrendPct30d).toBeNull();
    expect(r.notes.some((n) => n.includes("on-balance volume is effectively zero"))).toBe(true);
  });

  test("OBV trend honestly null below 31 volume points (21–30 non-null)", () => {
    const closes: number[] = [];
    for (let i = 0; i < 28; i++) closes.push(100 + i);
    const vols: (number | null)[] = new Array(28).fill(100);
    const r = computeTechnicalAnalysis(vpts(closes, vols));
    expect(r.obvTrendPct30d).toBeNull();
    expect(r.notes.some((n) => n.includes("OBV trend needs 31"))).toBe(true);

    expect(r.volSma20Last).toBe(100);
    expect(r.volRatioLatest).toBe(1);
  });

  test("volumeTrendPct30d: last 30 vs prior 30 non-null (≥ 60 required)", () => {
    const closes: number[] = [];
    for (let i = 0; i < 60; i++) closes.push(100 + i);
    const vols: (number | null)[] = new Array(60).fill(100);
    for (let i = 30; i < 60; i++) vols[i] = 200;
    const r = computeTechnicalAnalysis(vpts(closes, vols));
    expect(r.volumeTrendPct30d).toBeCloseTo(100, 6);
    expect(r.summary.some((s) => s.includes("100% more volume"))).toBe(true);

    const vols59: (number | null)[] = [...vols];
    vols59[0] = null;
    const r2 = computeTechnicalAnalysis(vpts(closes, vols59));
    expect(r2.volumeTrendPct30d).toBeNull();
    expect(r2.notes.some((n) => n.includes("volume trend needs 60"))).toBe(true);
  });

  test("volume summary sentences stay condition-worded (no buy/sell instructions)", () => {
    const closes: number[] = [];
    for (let i = 0; i < 60; i++) closes.push(100 + i);
    const vols: (number | null)[] = new Array(60).fill(100);
    vols[59] = 300;
    const r = computeTechnicalAnalysis(vpts(closes, vols));
    expect(r.summary.some((s) => s.startsWith("Volume:"))).toBe(true);
    const text = (r.summary.join(" ") + " " + r.notes.join(" ")).toLowerCase();
    expect(text).not.toContain("buy");
    expect(text).not.toContain("sell");
    expect(text).not.toContain("target price");
  });
});

function bar(c: number, v: number): OhlcBar {
  return { o: c - 1, h: c + 2, l: c - 2, c, v };
}

describe("technical-analysis — true-OHLC companion: backward compatibility (W-D)", () => {
  test("same closes without ohlcBars → every existing field byte-identical, every new field null", () => {
    const p = seq(60, 100, 1);
    const plain = computeTechnicalAnalysis(p);
    const undefinedBars = computeTechnicalAnalysis(p, { ohlcBars: undefined });
    const nullBars = computeTechnicalAnalysis(p, { ohlcBars: null });

    const j = JSON.stringify(plain);
    expect(JSON.stringify(undefinedBars)).toBe(j);
    expect(JSON.stringify(nullBars)).toBe(j);

    const newKeys = ["atrTrue", "stochasticPercentD", "adx", "donchian20", "keltner", "vwapAnchoredQuarter", "ohlcNote"] as const;
    for (const r of [plain, undefinedBars, nullBars]) {
      for (const k of newKeys) expect(r[k]).toBeNull();
    }

    expect(plain.sma20Last).toBeCloseTo(149.5, 10);
    expect(plain.sma50Last).toBeCloseTo(134.5, 10);
    expect(plain.sma200Last).toBeNull();
    expect(plain.rsi14).toBeCloseTo(100, 10);
    expect(plain.stochasticK14).toBeCloseTo(100, 10);
    expect(plain.atr14Pct).toBeCloseTo((1 / 159) * 100, 10);
    expect(plain.support).toBe(100);
    expect(plain.resistance).toBe(159);
    expect(plain.roc12Pct).toBeCloseTo((159 / 147 - 1) * 100, 10);
    expect(plain.chg7dPct).toBeCloseTo((159 / 152 - 1) * 100, 10);
  });
});

describe("technical-analysis — true-OHLC companion: 40-bar hand-built fixture (W-D)", () => {
  test("atrTrue / adx / donchian20 / keltner / vwap / %D hand-derived on constant-TR bars", () => {

    const closes: number[] = [];
    for (let i = 0; i < 40; i++) closes.push(100 + i);
    const bars: OhlcBar[] = [];
    for (let i = 0; i < 40; i++) bars.push(bar(100 + i, 1000 + 10 * i));
    const r = computeTechnicalAnalysis(pts(closes), { ohlcBars: bars });

    expect(r.ohlcNote).toBe("true-range indicators active (40 bars of stored OHLC)");

    expect(r.atrTrue).toBeCloseTo(4, 6);
    expect(r.atrTrue).toBe(atrOhlc(bars, 14));

    expect(r.stochasticPercentD).toBeCloseTo(100, 6);

    expect(r.adx).not.toBeNull();
    expect(r.adx?.plusDi).toBeCloseTo(25, 6);
    expect(r.adx?.minusDi).toBeCloseTo(0, 6);
    expect(r.adx?.adx).toBeCloseTo(100, 6);
    const ax = adxDi(bars, 14);
    expect(ax).not.toBeNull();
    expect(r.adx?.plusDi).toBe(ax?.plusDi);
    expect(r.adx?.adx).toBe(ax?.adx);

    expect(r.donchian20).toEqual({ upper: 141, lower: 118, mid: 129.5 });

    const mid = emaKernel(closes, 20)[39];
    expect(mid).not.toBeNull();
    expect(r.keltner?.ema).toBeCloseTo(mid ?? 0, 6);
    expect(r.keltner?.upper).toBeCloseTo((mid ?? 0) + 6, 6);
    expect(r.keltner?.lower).toBeCloseTo((mid ?? 0) - 6, 6);

    expect(r.vwapAnchoredQuarter).toBeCloseTo((40 * 100000 + 2000 * 780 + 10 * 20540) / (40 * 1000 + 10 * 780), 6);
    expect(r.vwapAnchoredQuarter).toBeCloseTo(28827 / 239, 6);
  });

  test("supplying ohlcBars never changes an existing field (the companion is purely additive)", () => {
    const closes: number[] = [];
    for (let i = 0; i < 40; i++) closes.push(100 + i);
    const bars: OhlcBar[] = [];
    for (let i = 0; i < 40; i++) bars.push(bar(100 + i, 1000 + 10 * i));
    const r0 = computeTechnicalAnalysis(pts(closes));
    const r1 = computeTechnicalAnalysis(pts(closes), { ohlcBars: bars });

    const existingKeys = [
      "usable", "points", "firstDateKey", "lastDateKey", "trend", "trendBasis", "sma20Last", "sma50Last",
      "sma200Last", "priceVsSma50Pct", "priceVsSma200Pct", "sma50Vs200Pct", "crossEvent", "crossDaysAgo",
      "rsi14", "rsiZone", "macd", "macdState", "stochasticK14", "roc12Pct", "roc30Pct", "bollingerPercentB",
      "bollinger", "atr14Pct", "w52PositionPct", "w52High", "w52Low", "from52wHighPct", "from52wLowPct",
      "support", "resistance", "supportBasis", "resistanceBasis", "chg7dPct", "chg30dPct", "volSma20Last",
      "volRatioLatest", "obvTrendPct30d", "volumeSurge", "volumeTrendPct30d", "summary",
    ] as const;
    for (const key of existingKeys) {
      expect(JSON.stringify(r1[key])).toBe(JSON.stringify(r0[key]));
    }

    expect(r1.notes.slice(0, r0.notes.length)).toEqual(r0.notes);
  });
});

describe("technical-analysis — true-OHLC companion: alignment (W-D)", () => {
  test("shorter ohlcBars overlay the most recent closes (keltner rides the TAIL; ohlcNote names the count)", () => {

    const closes: number[] = [];
    for (let i = 0; i < 35; i++) closes.push(500 - i);
    for (let j = 0; j < 25; j++) closes.push(300 + j);
    const bars: OhlcBar[] = [];
    for (let j = 0; j < 25; j++) bars.push(bar(300 + j, 1000));
    const r = computeTechnicalAnalysis(pts(closes), { ohlcBars: bars });

    expect(r.ohlcNote).toBe("true-range indicators active (25 bars of stored OHLC)");
    expect(alignOhlcToCloses(closes, bars)?.length).toBe(25);
    const tail = closes.slice(35);
    const mid = emaKernel(tail, 20)[24];
    expect(mid).not.toBeNull();
    expect(r.keltner?.ema).toBeCloseTo(mid ?? 0, 6);
    expect(r.keltner?.upper).toBeCloseTo((mid ?? 0) + 6, 6);
    expect(r.keltner?.lower).toBeCloseTo((mid ?? 0) - 6, 6);
    expect(r.donchian20).toEqual({ upper: 326, lower: 303, mid: 314.5 });
    expect(r.atrTrue).toBeCloseTo(4, 6);
    expect(r.vwapAnchoredQuarter).toBeCloseTo(312, 6);
    expect(r.stochasticPercentD).toBeCloseTo(100, 6);
    expect(r.adx).toBeNull();
    expect(r.notes.some((s) => s.includes("25 usable bars") && s.includes("ADX-14 needs 28"))).toBe(true);
  });

  test("longer ohlcBars use only their last closes.length bars (the close history defines the window)", () => {
    const closes = [101, 102, 103, 104];
    const bars: OhlcBar[] = [];
    for (let i = 0; i < 6; i++) bars.push(bar(200 + i, 100));
    const aligned = alignOhlcToCloses(closes, bars);
    expect(aligned?.length).toBe(4);
    expect(aligned?.[0]).toEqual(bars[2]);
    expect(aligned?.[3]).toEqual(bars[5]);
  });

  test("atrTrue caps its window at the last 260 bars (the documented one-year cap)", () => {

    const closes: number[] = [];
    const bars: OhlcBar[] = [];
    for (let i = 0; i < 300; i++) {
      const c = 100 + i;
      closes.push(c);
      bars.push(i < 40 ? { o: 500000, h: 1000000, l: 1000, c: 500000, v: 1000 } : bar(c, 1000));
    }
    const r = computeTechnicalAnalysis(pts(closes), { ohlcBars: bars });
    expect(r.ohlcNote).toBe("true-range indicators active (300 bars of stored OHLC)");
    expect(r.atrTrue).toBeCloseTo(4, 6);
    expect(atrOhlc(bars, 14)).not.toBeCloseTo(4, 6);
    expect(r.atrTrue).toBe(atrOhlc(bars.slice(-260), 14));

    expect(r.vwapAnchoredQuarter).toBeCloseTo(368, 6);
  });
});

describe("technical-analysis — true-OHLC companion: corrupt bars (W-D)", () => {
  test("corrupt bars are dropped, counted in ohlcNote, and never leak into the indicators", () => {

    const closes: number[] = [];
    const bars: OhlcBar[] = [];
    for (let j = 0; j < 30; j++) {
      closes.push(100 + j);
      bars.push(bar(100 + j, 1000));
    }
    bars[5] = { o: 50, h: 10, l: 90, c: 50, v: 100 };
    bars[12] = { o: 112, h: 114, l: 110, c: Number.NaN, v: 100 };
    bars[20] = { o: 120, h: 505, l: 500, c: 120, v: 100 };
    const r = computeTechnicalAnalysis(pts(closes), { ohlcBars: bars });

    expect(r.ohlcNote).toBe("true-range indicators active (27 bars of stored OHLC; 3 corrupt bars dropped)");
    expect(alignOhlcToCloses(closes, bars)?.length).toBe(27);
    const kept = bars.filter((b) => Number.isFinite(b.c) && b.h >= b.l && b.l <= b.o && b.l <= b.c);
    expect(kept.length).toBe(27);

    expect(r.donchian20).toEqual({ upper: 131, lower: 106, mid: 118.5 });
    expect(r.donchian20).toEqual(donchianChannel(kept, 20));

    expect(r.atrTrue).toBeCloseTo(4, 6);
    expect(r.atrTrue).toBe(atrOhlc(kept, 14));

    const keptCloses = closes.filter((_, i) => i !== 5 && i !== 12 && i !== 20);
    const mid = emaKernel(keptCloses, 20)[26];
    expect(mid).not.toBeNull();
    expect(r.keltner?.ema).toBeCloseTo(mid ?? 0, 6);
    expect(r.keltner?.upper).toBeCloseTo((mid ?? 0) + 6, 6);

    expect(r.adx).toBeNull();
    expect(r.notes.some((s) => s.includes("27 usable bars") && s.includes("ADX-14 needs 28"))).toBe(true);
  });

  test("every bar corrupt → the companion fully abstains (null fields, honest note)", () => {
    const closes: number[] = [];
    for (let i = 0; i < 25; i++) closes.push(100 + i);
    const bars: OhlcBar[] = [];
    for (let i = 0; i < 5; i++) bars.push({ o: 100, h: 90, l: 110, c: 100, v: 100 });
    const r = computeTechnicalAnalysis(pts(closes), { ohlcBars: bars });
    expect(r.ohlcNote).toBeNull();
    expect(r.atrTrue).toBeNull();
    expect(r.stochasticPercentD).toBeNull();
    expect(r.adx).toBeNull();
    expect(r.donchian20).toBeNull();
    expect(r.keltner).toBeNull();
    expect(r.vwapAnchoredQuarter).toBeNull();
    expect(alignOhlcToCloses(closes, bars)).toBeNull();
    expect(r.notes.some((s) => s.includes("none passed validation"))).toBe(true);
  });
});

describe("technical-analysis — true-OHLC companion: insufficient bars (W-D)", () => {
  test("10 usable bars → per-field nulls with the reason; VWAP stays exact over the shorter anchor", () => {

    const closes: number[] = [];
    for (let i = 0; i < 40; i++) closes.push(100 + i);
    const bars: OhlcBar[] = [];
    for (let i = 0; i < 10; i++) bars.push(bar(200 + i, 500));
    const r = computeTechnicalAnalysis(pts(closes), { ohlcBars: bars });

    expect(r.ohlcNote).toBe("true-range indicators active (10 bars of stored OHLC)");
    expect(r.atrTrue).toBeNull();
    expect(r.adx).toBeNull();
    expect(r.donchian20).toBeNull();
    expect(r.keltner).toBeNull();
    expect(r.stochasticPercentD).toBeCloseTo(100, 6);
    expect(r.vwapAnchoredQuarter).toBeCloseTo(204.5, 6);
    expect(r.notes.some((s) => s.includes("10 usable bars") && s.includes("ADX-14 needs 28"))).toBe(true);
    expect(r.notes.some((s) => s.includes("quarter-anchored VWAP reaches only 10"))).toBe(true);
  });

  test("below the 20-close minimum the whole readout abstains — OHLC included", () => {
    const p = seq(15, 100, 1);
    const bars: OhlcBar[] = [];
    for (let i = 0; i < 15; i++) bars.push(bar(100 + i, 1000));
    const r = computeTechnicalAnalysis(p, { ohlcBars: bars });
    expect(r.usable).toBe(false);
    expect(r.ohlcNote).toBeNull();
    expect(r.atrTrue).toBeNull();
    expect(r.stochasticPercentD).toBeNull();
    expect(r.adx).toBeNull();
    expect(r.donchian20).toBeNull();
    expect(r.keltner).toBeNull();
    expect(r.vwapAnchoredQuarter).toBeNull();
  });
});
