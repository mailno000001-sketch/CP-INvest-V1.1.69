import { describe, expect, test } from "bun:test";
import {
  macdHistSeries,
  regularDivergence,
  macdHistDivergence,
  MACD_HIST_MIN_BARS,
  type MacdHistBar,
} from "../../src/lib/engine/macd-hist-divergence";

function barsFromCloses(closes: number[], spread = 0.5): MacdHistBar[] {
  return closes.map((c) => ({ high: c + spread, low: c - spread, close: c }));
}

describe("macd-hist-divergence — the core logic (hand-written histogram values)", () => {
  const BULL_LOWS = [10, 9, 8, 9, 8.5, 7.9, 8.2, 8.4];
  const BULL_HIGHS = [11, 11.2, 11.4, 11.6, 11.8, 12, 12.2, 12.4];

  function bullBars(): MacdHistBar[] {
    return BULL_LOWS.map((low, i) => ({ high: BULL_HIGHS[i], low, close: low }));
  }

  test("BULLISH: price lower low (8 → 7.9) + histogram higher (−5 → −3) → fires, barsSinceSignal 2", () => {
    const hist: Array<number | null> = [1, 1, -5, 1, 1, -3, 1, 1];
    const r = regularDivergence(bullBars(), hist);
    expect(r.verdict).toBe("BULLISH_DIVERGENCE");
    expect(r.leg).toBe("BULLISH");

    expect(r.pricePivotA).toEqual({ index: 2, price: 8, side: "LOW" });
    expect(r.pricePivotB).toEqual({ index: 5, price: 7.9, side: "LOW" });
    expect(r.histAtA).toBe(-5);
    expect(r.histAtB).toBe(-3);
    expect(r.barsSinceSignal).toBe(2);
    expect(r.note).toContain("bullish leg FIRES");
    expect(r.note).toContain("lower low");
    expect(r.note).toContain("regular divergence");
    expect(r.note).toContain("hidden");
    expect(r.note).toContain("price pivots");
  });

  test("BEARISH: price higher high (14 → 14.5) + histogram lower (2 → 1) → fires", () => {

    const highs = [12, 13, 14, 13.5, 13.8, 14.5, 14.2, 14];
    const lows = [12, 11.5, 11, 10.5, 10, 9.5, 9, 8.5];
    const bars = highs.map((h, i) => ({ high: h, low: lows[i], close: (h + lows[i]) / 2 }));
    const hist: Array<number | null> = [1, 1, 2, 1, 1, 1, 1, 1];
    const r = regularDivergence(bars, hist);
    expect(r.verdict).toBe("BEARISH_DIVERGENCE");
    expect(r.leg).toBe("BEARISH");
    expect(r.pricePivotA).toEqual({ index: 2, price: 14, side: "HIGH" });
    expect(r.pricePivotB).toEqual({ index: 5, price: 14.5, side: "HIGH" });
    expect(r.histAtA).toBe(2);
    expect(r.histAtB).toBe(1);
    expect(r.barsSinceSignal).toBe(2);
    expect(r.note).toContain("bearish leg FIRES");
    expect(r.note).toContain("higher high");
  });

  test("NONE: lower low but the histogram also fell (−3 → −5) — momentum still falling with price", () => {
    const hist: Array<number | null> = [1, 1, -3, 1, 1, -5, 1, 1];
    const r = regularDivergence(bullBars(), hist);
    expect(r.verdict).toBe("NONE");
    expect(r.leg).toBeNull();
    expect(r.note).toContain("did not rise");
  });

  test("STRICT inequality: lower low with an EQUAL histogram (−4 = −4) → not a divergence", () => {
    const hist: Array<number | null> = [1, 1, -4, 1, 1, -4, 1, 1];
    const r = regularDivergence(bullBars(), hist);
    expect(r.verdict).toBe("NONE");
    expect(r.note).toContain("did not rise");
  });

  test("fresher-wins: bullish (pivots 2,5) AND bearish (pivots 3,6) both fire → BEARISH is fresher", () => {

    const lows = [10, 9, 8, 9, 8.5, 7.9, 8.2, 8.4];
    const highs = [10, 11, 12, 13, 12.5, 12.8, 13.5, 13.2];

    const bars = lows.map((low, i) => ({ high: highs[i], low, close: low }));
    const hist: Array<number | null> = [0, 0, -5, 2, 0, -3, 1, 0];

    const r = regularDivergence(bars, hist);
    expect(r.verdict).toBe("BEARISH_DIVERGENCE");
    expect(r.leg).toBe("BEARISH");
    expect(r.pricePivotB).toEqual({ index: 6, price: 13.5, side: "HIGH" });
    expect(r.barsSinceSignal).toBe(1);
    expect(r.note).toContain("fresher");

    expect(r.note).toContain("bullish leg FIRES");
  });

  test("CONFLICTING: both legs fire on the SAME latest pivot bar (an outside bar) → named, never guessed", () => {

    const lows = [10, 9, 8, 9, 9.5, 9.2, 7.5, 8];
    const highs = [12, 12.5, 13, 13.5, 14, 13.8, 15, 14.5];
    const bars = lows.map((low, i) => ({ high: highs[i], low, close: low }));
    const hist: Array<number | null> = [0, 0, -5, 0, 2, 0, 1, 0];

    const r = regularDivergence(bars, hist);
    expect(r.verdict).toBe("CONFLICTING");
    expect(r.leg).toBeNull();
    expect(r.barsSinceSignal).toBeNull();
    expect(r.note).toContain("SAME bar");
    expect(r.note).toContain("outside bar");
  });

  test("DATA-GAP: histogram null at a pivot → the leg is named not-readable, never zero-filled", () => {
    const hist: Array<number | null> = [1, 1, -5, 1, 1, null, 1, 1];
    const r = regularDivergence(bullBars(), hist);
    expect(r.verdict).toBe("NONE");
    expect(r.note).toContain("not readable");
    expect(r.note).toContain("DATA-GAP");
  });

  test("no pivot pairs at all → NONE with both legs named honestly", () => {
    const closes = [1, 2, 3, 4, 5, 6, 7, 8];
    const hist: Array<number | null> = [0, 0, 0, 0, 0, 0, 0, 0];
    const r = regularDivergence(barsFromCloses(closes), hist);
    expect(r.verdict).toBe("NONE");
    expect(r.note).toContain("0 pivot lows");
    expect(r.note).toContain("0 pivot highs");
  });

  test("< 3 bars → verdict null INSUFFICIENT (no pivot can even form)", () => {
    const r = regularDivergence(
      [
        { high: 11, low: 9, close: 10 },
        { high: 11, low: 9, close: 10 },
      ],
      [1, 1],
    );
    expect(r.verdict).toBeNull();
    expect(r.note).toContain("INSUFFICIENT");
    expect(r.note).toContain("fewer than 3 bars");
  });
});

describe("macd-hist-divergence — the MACD series (exact kernel arithmetic, hand-derived)", () => {
  test("closes [100, 110, 105]: hist[0] = 0, hist[1] = 224/351, hist[2] ≈ 0.684176", () => {

    const bars = barsFromCloses([100, 110, 105]);
    const h = macdHistSeries(bars);
    expect(h).toHaveLength(3);
    expect(h[0]).toBe(0);
    expect(h[1]).toBeCloseTo(224 / 351, 12);
    expect(h[1]).toBeCloseTo(0.6381766382, 9);
    expect(h[2]).toBeCloseTo(0.6841762647, 9);
  });

  test("a null/non-finite close pauses the series there (the ema kernel convention)", () => {
    const bars: MacdHistBar[] = [
      { high: 10.5, low: 9.5, close: 10 },
      { high: 10.5, low: 9.5, close: Number.NaN },
      { high: 10.5, low: 9.5, close: Number.POSITIVE_INFINITY },
      { high: 10.5, low: 9.5, close: 11 },
    ];
    const h = macdHistSeries(bars);
    expect(h[1]).toBeNull();
    expect(h[2]).toBeNull();
    expect(h[3]).not.toBeNull();
  });

  test("determinism: the same bars produce the deep-equal series twice", () => {
    const bars = barsFromCloses([100, 102, 101, 103, 99, 98, 100, 101, 97, 96, 98, 99, 95]);
    expect(macdHistSeries(bars)).toEqual(macdHistSeries(bars));
  });
});

describe("macd-hist-divergence — the full pipeline wrapper", () => {
  test(`< ${MACD_HIST_MIN_BARS} finite closes → INSUFFICIENT (the kernel's 26+9 warmup guard)`, () => {
    const bars = barsFromCloses(Array.from({ length: 34 }, (_, i) => 100 - i));
    const r = macdHistDivergence(bars);
    expect(r.verdict).toBeNull();
    expect(r.note).toContain("INSUFFICIENT");
    expect(r.note).toContain("34 finite closes");

    const withNulls = barsFromCloses(Array.from({ length: 37 }, (_, i) => 100 - i));
    withNulls[0] = { ...withNulls[0], close: Number.NaN };
    withNulls[10] = { ...withNulls[10], close: Number.NaN };
    withNulls[20] = { ...withNulls[20], close: Number.NaN };
    expect(macdHistDivergence(withNulls).verdict).toBeNull();
  });

  test("40 constant closes → all-zero histogram, no strict pivots → honest NONE", () => {
    const bars = barsFromCloses(Array.from({ length: 40 }, () => 100));
    const r = macdHistDivergence(bars);
    expect(r.verdict).toBe("NONE");
    expect(r.note).toContain("0 pivot lows");
    expect(r.note).toContain("0 pivot highs");
  });

  test("a real declining path: pivot lows form, the histogram path is evaluated, result deterministic", () => {

    const closes: number[] = [];
    for (let i = 0; i <= 20; i++) closes.push(100 - i);
    for (let i = 1; i <= 5; i++) closes.push(80 + i * 1.2);
    for (let i = 1; i <= 13; i++) closes.push(86 - i);
    closes.push(74.7, 75.4, 76);
    const bars = barsFromCloses(closes);
    const r1 = macdHistDivergence(bars);
    const r2 = macdHistDivergence(bars);
    expect(r2).toEqual(r1);

    expect(r1.pricePivotA).toEqual({ index: 20, price: 79.5, side: "LOW" });
    expect(r1.pricePivotB).toEqual({ index: 38, price: 72.5, side: "LOW" });

    expect(r1.histAtA).toBeCloseTo(-0.8441, 3);
    expect(r1.histAtB).toBeCloseTo(-0.4436, 3);
    expect(r1.verdict).toBe("BULLISH_DIVERGENCE");
    expect(r1.leg).toBe("BULLISH");
    expect(r1.barsSinceSignal).toBe(3);
    expect(r1.note).toContain("bullish leg FIRES");
    expect(r1.note).toContain("bearish leg");
  });
});
