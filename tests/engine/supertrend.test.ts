import { describe, expect, test } from "bun:test";
import { supertrend } from "../../src/lib/engine/supertrend";
import type { SupertrendBar } from "../../src/lib/engine/supertrend";

function bars(rows: ReadonlyArray<[number, number, number]>): SupertrendBar[] {
  return rows.map((r, i) => ({
    date: `bar-${String(i).padStart(2, "0")}`,
    high: r[0],
    low: r[1],
    close: r[2],
  }));
}

function seriesU(): SupertrendBar[] {
  const rows: Array<[number, number, number]> = [];
  for (let i = 0; i < 10; i++) rows.push([100.2, 99.8, 100]);
  rows.push([110, 100, 110]);
  for (let i = 11; i <= 29; i++) {
    const c = 110 + 2 * (i - 10);
    rows.push([c, c - 4, c]);
  }
  return bars(rows);
}

function seriesB(): SupertrendBar[] {
  const rows: Array<[number, number, number]> = seriesU()
    .slice(0, 16)
    .map((b) => [b.high, b.low, b.close] as [number, number, number]);
  rows.push([112, 99, 100]);
  rows.push([101, 97, 98]);
  rows.push([99, 95, 96]);
  rows.push([97, 93, 94]);
  return bars(rows);
}

function seriesD(): SupertrendBar[] {
  const rows: Array<[number, number, number]> = [];
  for (let i = 0; i < 24; i++) {
    const c = 200 - 2 * i;
    rows.push([c + 1, c - 1, c]);
  }
  return bars(rows);
}

function seriesP(): SupertrendBar[] {
  const rows: Array<[number, number, number]> = [];
  for (let i = 0; i < 30; i++) {
    const c = 100 + 2 * i;
    rows.push([c + 1, c - 1, c]);
  }
  return bars(rows);
}

describe("SUPERTREND — hand-audited canonical arithmetic", () => {
  test("(e) 10-bar series, period 5: ATR seed and RMA chain hand-computed to 6 decimals", () => {

    const rows: Array<[number, number, number]> = [];
    for (let i = 0; i < 5; i++) rows.push([101, 99, 100]);
    for (let i = 0; i < 5; i++) rows.push([107, 100, 106]);
    const r = supertrend(bars(rows), { period: 5 });
    expect(r.atr).toBeCloseTo(5.3616, 6);

    expect(r.trend).toBe(-1);
    expect(r.activeBand).toBe(106);
    expect(r.lastFlipIndex).toBeNull();
    expect(r.barsSinceFlip).toBeNull();
    expect(r.note).toContain("Supertrend(5, 3)");
  });

  test("(a) 30-bar uptrend: breakout seed +1, no flip ever, final lower band rising", () => {
    const U = seriesU();
    const r = supertrend(U);

    expect(r.trend).toBe(1);
    expect(r.lastFlipIndex).toBeNull();
    expect(r.barsSinceFlip).toBeNull();

    expect(r.atr).toBeCloseTo(4 - 2.64 * 0.9 ** 19, 9);
    expect(r.activeBand).toBeCloseTo(146 - 3 * (4 - 2.64 * 0.9 ** 19), 9);

    let prevBand: number | null = null;
    for (let len = 20; len <= 30; len++) {
      const p = supertrend(U.slice(0, len));
      expect(p.trend).toBe(1);
      expect(p.lastFlipIndex).toBeNull();
      expect(p.activeBand).not.toBeNull();
      if (prevBand !== null && p.activeBand !== null) {
        expect(p.activeBand).toBeGreaterThan(prevBand);
      }
      prevBand = p.activeBand;
    }

    expect(supertrend(U.slice(0, 20)).activeBand).toBeCloseTo(
      126 - 3 * (4 - 2.64 * 0.9 ** 9),
      9,
    );
    expect(r.note).toContain("Supertrend(10, 3)");
    expect(r.note).toContain("No flip since the seed bar 10");
    expect(r.note).toContain("not a trading signal");
  });

  test("(b) uptrend then a sharp break: exactly ONE flip, at the hand-derived bar 16", () => {
    const r = supertrend(seriesB());

    expect(r.trend).toBe(-1);
    expect(r.lastFlipIndex).toBe(16);
    expect(r.barsSinceFlip).toBe(3);

    expect(r.atr).toBeCloseTo(4 + 0.9 ** 3 * ((9 * (4 - 2.64 * 0.9 ** 5) + 21) / 10 - 4), 9);

    expect(r.activeBand).toBeCloseTo(
      95 + 3 * (4 + 0.9 ** 3 * ((9 * (4 - 2.64 * 0.9 ** 5) + 21) / 10 - 4)),
      9,
    );
    expect(r.note).toContain("Flipped +1 to -1 at bar 16");
    expect(r.note).toContain("3 bar(s) ago");
  });

  test("(c) steady downtrend: −1 throughout, no flip", () => {
    const r = supertrend(seriesD());

    expect(r.trend).toBe(-1);
    expect(r.lastFlipIndex).toBeNull();
    expect(r.barsSinceFlip).toBeNull();
    expect(r.atr).toBeCloseTo(3 - 0.1 * 0.9 ** 14, 9);
    expect(r.activeBand).toBeCloseTo(154 + 3 * (3 - 0.1 * 0.9 ** 14), 9);
    expect(r.note).toContain("trend -1 (down)");
  });

  test("canonical seed semantics: a plain uptrend that starts INSIDE its bands seeds −1 and flips up at bar 14", () => {
    const r = supertrend(seriesP());

    expect(r.trend).toBe(1);
    expect(r.lastFlipIndex).toBe(14);
    expect(r.barsSinceFlip).toBe(15);

    expect(r.atr).toBeCloseTo(3 - 0.1 * 0.9 ** 20, 9);

    expect(r.activeBand).toBeCloseTo(158 - 3 * (3 - 0.1 * 0.9 ** 20), 9);
    expect(r.note).toContain("Flipped -1 to +1 at bar 14");
  });

  test("period 1 on the 2-bar minimum: full hand-derived state", () => {

    const r = supertrend(bars([[11, 9, 10], [11, 9, 10]]), { period: 1, multiplier: 3 });
    expect(r.trend).toBe(-1);
    expect(r.atr).toBe(2);
    expect(r.activeBand).toBe(16);
    expect(r.lastFlipIndex).toBeNull();
    expect(r.note).toContain("Supertrend(1, 3)");
  });
});

describe("SUPERTREND — guards and honesty", () => {
  test("(d) 15 bars (< 2×10): every output null with the INSUFFICIENT BARS note", () => {
    const rows: Array<[number, number, number]> = [];
    for (let i = 0; i < 15; i++) rows.push([101, 99, 100]);
    const r = supertrend(bars(rows));
    expect(r.trend).toBeNull();
    expect(r.activeBand).toBeNull();
    expect(r.lastFlipIndex).toBeNull();
    expect(r.barsSinceFlip).toBeNull();
    expect(r.atr).toBeNull();
    expect(r.note).toContain("INSUFFICIENT BARS (<2×period)");
    expect(r.note).toContain("15 supplied");
  });

  test("empty input: the same insufficient-bars abstain", () => {
    const r = supertrend([]);
    expect(r.trend).toBeNull();
    expect(r.atr).toBeNull();
    expect(r.note).toContain("INSUFFICIENT BARS (<2×period)");
  });

  test("NaN / zero / negative prices (and high < low): whole result null, bad bars named", () => {
    const good: Array<[number, number, number]> = [];
    for (let i = 0; i < 30; i++) good.push([101, 99, 100]);
    const cases: ReadonlyArray<[number, number, number]> = [
      [NaN, 99, 100],
      [101, 0, 100],
      [101, 99, -5],
      [98, 99, 100],
    ];
    for (const bad of cases) {
      const rows = [...good];
      rows[17] = bad;
      const r = supertrend(bars(rows));
      expect(r.trend).toBeNull();
      expect(r.activeBand).toBeNull();
      expect(r.atr).toBeNull();
      expect(r.note).toContain("NON-USABLE PRICE DATA");
      expect(r.note).toContain("1 of 30");
    }
  });

  test("broken parameters: honest null with INVALID PARAMETER, never garbage bands", () => {
    const U = seriesU();
    expect(supertrend(U, { period: 0 }).note).toContain("INVALID PARAMETER");
    expect(supertrend(U, { period: NaN }).note).toContain("INVALID PARAMETER");
    expect(supertrend(U, { period: -3 }).note).toContain("INVALID PARAMETER");
    expect(supertrend(U, { multiplier: 0 }).atr).toBeNull();
    expect(supertrend(U, { multiplier: -3 }).note).toContain("INVALID PARAMETER");
    expect(supertrend(U, { multiplier: NaN }).note).toContain("INVALID PARAMETER");
    expect(supertrend(U, { period: 0 }).trend).toBeNull();
  });

  test("fractional period floors to the whole bar (house convention, same as atrOhlc)", () => {
    const U = seriesU();
    const r10 = supertrend(U);
    const r105 = supertrend(U, { period: 10.7 });
    expect(r105.trend).toBe(r10.trend);
    expect(r105.atr).toBeCloseTo(r10.atr === null ? NaN : r10.atr, 12);
    expect(r105.activeBand).toBeCloseTo(r10.activeBand === null ? NaN : r10.activeBand, 12);
    expect(r105.lastFlipIndex).toBe(r10.lastFlipIndex);
  });

  test("structural input: bars carrying extra fields (volume) compute identically", () => {
    const U = seriesU();
    const superset: Array<SupertrendBar & { volume: number }> = U.map((b, i) => ({
      ...b,
      volume: 1_000_000 + i,
    }));
    const plain = supertrend(U);
    const withVolume = supertrend(superset);
    expect(withVolume.trend).toBe(plain.trend);
    expect(withVolume.activeBand).toBe(plain.activeBand);
    expect(withVolume.atr).toBe(plain.atr);
    expect(withVolume.lastFlipIndex).toBe(plain.lastFlipIndex);
    expect(withVolume.note).toBe(plain.note);
  });
});
