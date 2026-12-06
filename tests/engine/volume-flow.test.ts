import { describe, expect, test } from "bun:test";
import { chaikinMoneyFlow, obvSeries, volumeFlow } from "../../src/lib/engine/volume-flow";
import type { VolumeFlowBar } from "../../src/lib/engine/volume-flow";

function closeMidBars(rows: ReadonlyArray<[number, number | null]>): VolumeFlowBar[] {
  return rows.map(([close, volume], i) => ({
    date: `bar-${String(i).padStart(2, "0")}`,
    high: close + 1,
    low: close - 1,
    close,
    volume,
  }));
}

function pathBars(
  lows: ReadonlyArray<number>,
  volFirst: number,
  volUp: number,
  volDown: number,
): VolumeFlowBar[] {
  return lows.map((low, i) => {
    const volume =
      i === 0 ? volFirst : low < lows[i - 1] ? volDown : low > lows[i - 1] ? volUp : volFirst;
    return {
      date: `bar-${String(i).padStart(2, "0")}`,
      high: low + 2,
      low,
      close: low + 1,
      volume,
    };
  });
}

function nullVolumePath(lows: ReadonlyArray<number>): VolumeFlowBar[] {
  return lows.map((low, i) => ({
    date: `bar-${String(i).padStart(2, "0")}`,
    high: low + 2,
    low,
    close: low + 1,
    volume: null,
  }));
}

function seriesA(): VolumeFlowBar[] {
  return closeMidBars([
    [100, 1000],
    [102, 3000],
    [101, 1500],
    [101, 800],
    [104, 2000],
    [103, null],
    [105, 2500],
    [104, 1000],
    [106, 4000],
    [105, 2000],
  ]);
}

const BULL_LOWS: ReadonlyArray<number> = [
  109, 108, 107, 106, 105, 104, 103, 102, 101, 100, 101, 102, 103, 104, 103, 102, 100, 95, 96,
  97, 98, 99, 100, 101,
];

const BEAR_LOWS: ReadonlyArray<number> = [
  89, 90, 91, 92, 93, 94, 95, 96, 97, 98, 97, 96, 95, 94, 95, 96, 98, 103, 102, 101, 100, 99, 98,
  97,
];

function cmfBoundaryBars(lastClose: number): VolumeFlowBar[] {
  const bars: VolumeFlowBar[] = [];
  for (let i = 0; i < 9; i++) {
    bars.push({ date: `bar-${String(i).padStart(2, "0")}`, high: 11, low: 9, close: 10, volume: 1000 });
  }
  bars.push({ date: "bar-09", high: 12, low: 8, close: lastClose, volume: 1000 });
  return bars;
}

describe("VOLUME-FLOW — hand-audited arithmetic", () => {
  test("(a) OBV on a 10-bar series: exact cumulative values (up +vol, down -vol, equal flat, null flat and counted)", () => {
    const bars = seriesA();

    expect(obvSeries(bars)).toEqual([0, 3000, 1500, 1500, 3500, 3500, 6000, 5000, 9000, 7000]);

    const r = volumeFlow(bars, { divergenceLookback: 5 });
    expect(r.nullVolumeBars).toBe(1);

    expect(r.obvTrendPct).toBe(100);

    expect(r.obvDivergence).toBeNull();

    expect(r.cmf).toBeNull();
    expect(r.cmfVerdict).toBeNull();
    expect(r.note).toContain("INSUFFICIENT VALID BARS");
    expect(r.note).toContain("only 9 of the 10-bar window");

    expect(r.volumeConfirmation).toBeNull();
  });

  test("(a2) OBV-trend anchoring: obv[n-1-lookback], one bar before the window (the obvTrendPct30d anchor shape)", () => {
    const bars = seriesA();

    expect(volumeFlow(bars, { divergenceLookback: 8 }).obvTrendPct).toBeCloseTo(
      (4000 / 3000) * 100,
      9,
    );

    expect(volumeFlow(bars, { divergenceLookback: 9 }).obvTrendPct).toBeNull();

    expect(volumeFlow(bars).obvTrendPct).toBeNull();
  });

  test("(b) CMF kernel on a 5-bar mini-series: hand-computed to 6 decimals, the high===low bar skipped from BOTH sums", () => {
    const mini: VolumeFlowBar[] = [
      { date: "b0", high: 12, low: 8, close: 11, volume: 1000 },
      { date: "b1", high: 11, low: 9, close: 9, volume: 500 },
      { date: "b2", high: 10, low: 10, close: 10, volume: 999 },
      { date: "b3", high: 14, low: 10, close: 13, volume: 2000 },
      { date: "b4", high: 13, low: 11, close: 12, volume: 400 },
    ];
    const r = chaikinMoneyFlow(mini, 5);

    expect(r.cmf).toBeCloseTo(1000 / 3900, 6);
    expect(r.validBars).toBe(4);
    expect(r.windowBars).toBe(5);
    expect(r.flatBars).toBe(1);
    expect(r.missingVolumeBars).toBe(0);
    expect(r.invalidPriceBars).toBe(0);

    expect(obvSeries(mini)).toEqual([0, -500, 499, 2499, 2099]);

    const vf = volumeFlow(mini, { cmfPeriod: 5 });
    expect(vf.cmf).toBeNull();
    expect(vf.cmfVerdict).toBeNull();
    expect(vf.note).toContain("INSUFFICIENT VALID BARS");
    expect(vf.note).toContain("only 4 of the 5-bar window");

    expect(vf.obvDivergence).toBeNull();
    expect(vf.obvTrendPct).toBeNull();
    expect(vf.volumeConfirmation).toBeNull();
    expect(vf.nullVolumeBars).toBe(0);
  });

  test("(c) constructed bullish divergence: price lower low + OBV higher low at hand-built pivots", () => {
    const bars = pathBars(BULL_LOWS, 500, 3000, 1000);

    const obv = obvSeries(bars);
    expect(obv[9]).toBe(-9000);
    expect(obv[13]).toBe(3000);
    expect(obv[17]).toBe(-1000);
    expect(obv[23]).toBe(17000);

    const r = volumeFlow(bars);

    expect(r.obvDivergence).toBe("BULLISH_DIVERGENCE");

    expect(r.obvTrendPct).toBeCloseTo((20000 / 3000) * 100, 9);

    expect(r.cmf).toBe(0);
    expect(r.cmfVerdict).toBe("NEUTRAL");

    expect(r.volumeConfirmation).toBe("BULLISH");
    expect(r.nullVolumeBars).toBe(0);
    expect(r.note).toContain("BULLISH_DIVERGENCE");
    expect(r.note).toContain("Volume confirmation: BULLISH");
    expect(r.note).toContain("not a trading signal");
  });

  test("(c2) the bearish mirror: price higher high + OBV lower high at hand-built pivots", () => {
    const bars = pathBars(BEAR_LOWS, 500, 1000, 3000);

    const obv = obvSeries(bars);
    expect(obv[9]).toBe(9000);
    expect(obv[13]).toBe(-3000);
    expect(obv[17]).toBe(1000);
    expect(obv[23]).toBe(-17000);

    const r = volumeFlow(bars);

    expect(r.obvDivergence).toBe("BEARISH_DIVERGENCE");

    expect(r.obvTrendPct).toBeCloseTo((-20000 / 3000) * 100, 9);
    expect(r.cmf).toBe(0);
    expect(r.cmfVerdict).toBe("NEUTRAL");
    expect(r.volumeConfirmation).toBe("BEARISH");
    expect(r.note).toContain("BEARISH_DIVERGENCE");
  });

  test("(e) CMF verdict boundary: exactly +/-0.05 is NEUTRAL (strict thresholds)", () => {

    const plus = volumeFlow(cmfBoundaryBars(11));
    expect(plus.cmf).toBeCloseTo(0.05, 6);
    expect(plus.cmfVerdict).toBe("NEUTRAL");
    const minus = volumeFlow(cmfBoundaryBars(9));
    expect(minus.cmf).toBeCloseTo(-0.05, 6);
    expect(minus.cmfVerdict).toBe("NEUTRAL");

    expect(volumeFlow(cmfBoundaryBars(11.5)).cmfVerdict).toBe("ACCUMULATION");
    expect(volumeFlow(cmfBoundaryBars(8.5)).cmfVerdict).toBe("DISTRIBUTION");

    expect(plus.obvDivergence).toBeNull();
    expect(plus.obvTrendPct).toBeNull();
    expect(plus.volumeConfirmation).toBe("NEUTRAL");

    expect(volumeFlow(cmfBoundaryBars(11.5)).volumeConfirmation).toBe("NEUTRAL");
  });

  test("CMF skips in the positive direction: flats and null volumes inside the window still leave 10 valid bars", () => {

    const flats: VolumeFlowBar[] = [
      ...cmfBoundaryBars(11),
      { date: "bar-10", high: 10, low: 10, close: 10, volume: 5000 },
      { date: "bar-11", high: 10, low: 10, close: 10, volume: 5000 },
    ];
    const rf = chaikinMoneyFlow(flats, 20);
    expect(rf.cmf).toBeCloseTo(0.05, 6);
    expect(rf.validBars).toBe(10);
    expect(rf.windowBars).toBe(12);
    expect(rf.flatBars).toBe(2);
    const vf = volumeFlow(flats);
    expect(vf.cmf).toBeCloseTo(0.05, 6);
    expect(vf.cmfVerdict).toBe("NEUTRAL");
    expect(vf.note).toContain("2 flat high===low");

    const nulls: VolumeFlowBar[] = [
      ...cmfBoundaryBars(11),
      { date: "bar-10", high: 11, low: 9, close: 10, volume: null },
      { date: "bar-11", high: 11, low: 9, close: 10, volume: null },
    ];
    const rn = chaikinMoneyFlow(nulls, 20);
    expect(rn.cmf).toBeCloseTo(0.05, 6);
    expect(rn.validBars).toBe(10);
    expect(rn.missingVolumeBars).toBe(2);
    const vn = volumeFlow(nulls);
    expect(vn.cmf).toBeCloseTo(0.05, 6);
    expect(vn.cmfVerdict).toBe("NEUTRAL");
    expect(vn.nullVolumeBars).toBe(2);
  });
});

describe("VOLUME-FLOW — guards and honesty", () => {
  test("(d) no volume anywhere: every reading null, the holes counted, the note honest", () => {

    const bars = nullVolumePath([
      109, 108, 107, 106, 105, 104, 100, 101, 102, 103, 95, 96,
    ]);
    const r = volumeFlow(bars);
    expect(r.obvTrendPct).toBeNull();
    expect(r.obvDivergence).toBeNull();
    expect(r.cmf).toBeNull();
    expect(r.cmfVerdict).toBeNull();
    expect(r.volumeConfirmation).toBeNull();
    expect(r.nullVolumeBars).toBe(12);
    expect(r.note).toContain("NO USABLE VOLUME");
    expect(r.note).toContain("not a trading signal");
  });

  test("empty input: the insufficient-bars abstain", () => {
    const r = volumeFlow([]);
    expect(r.obvTrendPct).toBeNull();
    expect(r.obvDivergence).toBeNull();
    expect(r.cmf).toBeNull();
    expect(r.cmfVerdict).toBeNull();
    expect(r.volumeConfirmation).toBeNull();
    expect(r.nullVolumeBars).toBe(0);
    expect(r.note).toContain("INSUFFICIENT BARS");
  });

  test("broken parameters: INVALID PARAMETER, never garbage", () => {
    const bars = pathBars(BULL_LOWS, 500, 3000, 1000);
    for (const bad of [0, -3, NaN]) {
      expect(volumeFlow(bars, { cmfPeriod: bad }).note).toContain("INVALID PARAMETER");
      expect(volumeFlow(bars, { divergenceLookback: bad }).note).toContain("INVALID PARAMETER");
      expect(volumeFlow(bars, { cmfPeriod: bad }).cmf).toBeNull();
      expect(volumeFlow(bars, { divergenceLookback: bad }).volumeConfirmation).toBeNull();
    }
  });

  test("NaN / zero / negative prices (and high < low): whole result null, bad bars named", () => {
    const good = pathBars(BULL_LOWS, 500, 3000, 1000);

    const cases: ReadonlyArray<[number, number, number]> = [
      [NaN, 95, 96],
      [97, 0, 96],
      [97, 95, -5],
      [94, 95, 96],
    ];
    for (const [high, low, close] of cases) {
      const bars = good.map((b, i) => (i === 17 ? { ...b, high, low, close } : b));
      const r = volumeFlow(bars);
      expect(r.obvTrendPct).toBeNull();
      expect(r.obvDivergence).toBeNull();
      expect(r.cmf).toBeNull();
      expect(r.cmfVerdict).toBeNull();
      expect(r.volumeConfirmation).toBeNull();
      expect(r.note).toContain("NON-USABLE PRICE DATA");
      expect(r.note).toContain("1 of 24");
    }
  });

  test("fractional parameters floor to whole bars (house convention, same as supertrend)", () => {
    const bars = pathBars(BULL_LOWS, 500, 3000, 1000);
    const r20 = volumeFlow(bars);
    const rFrac = volumeFlow(bars, { cmfPeriod: 20.7, divergenceLookback: 20.9 });
    expect(rFrac).toEqual(r20);
  });

  test("structural input: bars carrying extra fields compute identically", () => {
    const bars = pathBars(BULL_LOWS, 500, 3000, 1000);
    const superset: Array<VolumeFlowBar & { open: number; turnover: number }> = bars.map(
      (b, i) => ({ ...b, open: b.close - 1, turnover: i * 1000 }),
    );
    expect(volumeFlow(superset)).toEqual(volumeFlow(bars));
    expect(chaikinMoneyFlow(superset, 20)).toEqual(chaikinMoneyFlow(bars, 20));
    expect(obvSeries(superset)).toEqual(obvSeries(bars));
  });
});
