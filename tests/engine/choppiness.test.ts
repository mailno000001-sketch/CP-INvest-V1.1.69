import { describe, expect, test } from "bun:test";
import { choppinessIndex, swingRegimeGate } from "../../src/lib/engine/choppiness";
import type { ChopBar } from "../../src/lib/engine/choppiness";

function bars(rows: ReadonlyArray<[number, number, number]>): ChopBar[] {
  return rows.map((r, i) => ({
    date: `bar-${String(i).padStart(2, "0")}`,
    high: r[0],
    low: r[1],
    close: r[2],
  }));
}

function seriesAlt(n = 15): ChopBar[] {
  return bars(Array.from({ length: n }, (_, i): [number, number, number] => {
    const c = i % 2 === 0 ? 100 : 110;
    return [c, c, c];
  }));
}

function seriesMono(): ChopBar[] {
  return bars(Array.from({ length: 15 }, (_, i): [number, number, number] => [100 + i, 100 + i, 100 + i]));
}

function seriesWide(): ChopBar[] {
  return bars(Array.from({ length: 15 }, (_, i): [number, number, number] => [101 + i, 99 + i, 100 + i]));
}

function seriesGap(): ChopBar[] {
  const rows: Array<[number, number, number]> = [[200, 200, 200]];
  for (let i = 1; i < 15; i++) {
    const c = i % 2 === 1 ? 110 : 100;
    rows.push([c, c, c]);
  }
  return bars(rows);
}

function seriesTrendGate(n = 29): ChopBar[] {
  return bars(Array.from({ length: n }, (_, i): [number, number, number] => {
    const c = 100 + 2 * i;
    return [c, c - 2, c];
  }));
}

function seriesTransGate(n = 29): ChopBar[] {
  const w = 1 + Math.sqrt(14);
  return bars(Array.from({ length: n }, (_, i): [number, number, number] => [100 + i, 100 + i - w, 100 + i]));
}

function seriesFlatGate(n = 29): ChopBar[] {
  return bars(
    Array.from({ length: n }, (_, i): [number, number, number] => [101, 99, i % 2 === 0 ? 100.5 : 99.5]),
  );
}

describe("CHOPPINESS INDEX — hand-audited canonical arithmetic", () => {
  test("(a) tight oscillation (ALT): CHOP = 100 EXACTLY — ΣTR = 140 = 14 × range", () => {

    const r = choppinessIndex(seriesAlt(), 14);
    expect(r.chop).toBe(100);
    expect(r.trueRangeSum).toBe(140);
    expect(r.range).toBe(10);
    expect(r.windowHigh).toBe(110);
    expect(r.windowLow).toBe(100);
    expect(r.note).toContain("above the 61.8 line");
  });

  test("(b) pure trend (MONO): CHOP = 100·log10(14/13)/log10(14) ≈ 2.8081", () => {

    const r = choppinessIndex(seriesMono(), 14);
    expect(r.trueRangeSum).toBe(14);
    expect(r.range).toBe(13);
    expect(r.chop).toBeCloseTo((100 * Math.log10(14 / 13)) / Math.log10(14), 12);
    expect(r.note).toContain("below the 38.15 line");
  });

  test("(c) trend with intrabar range (WIDE): CHOP = 100·log10(28/15)/log10(14) ≈ 23.6507", () => {

    const r = choppinessIndex(seriesWide(), 14);
    expect(r.trueRangeSum).toBe(28);
    expect(r.range).toBe(15);
    expect(r.chop).toBeCloseTo((100 * Math.log10(28 / 15)) / Math.log10(14), 12);
  });

  test("(d) gap INTO the window (GAP): CHOP = 100·log10(22)/log10(14) ≈ 117.13 — above 100, unclamped", () => {

    const r = choppinessIndex(seriesGap(), 14);
    expect(r.trueRangeSum).toBe(220);
    expect(r.range).toBe(10);
    expect(r.chop).toBeCloseTo((100 * Math.log10(22)) / Math.log10(14), 12);
    expect(r.chop).toBeGreaterThan(100);
    expect(r.note).toContain("exceeds 100");
  });

  test("(e) guards: sufficiency, data validity, degenerate range, broken period", () => {

    const short = choppinessIndex(seriesAlt(14), 14);
    expect(short.chop).toBeNull();
    expect(short.note).toContain("INSUFFICIENT BARS");
    expect(short.note).toContain("needs ≥ period+1 = 15 bars");

    const withNan = seriesAlt();
    withNan[7] = { ...withNan[7], close: NaN };
    const nanReading = choppinessIndex(withNan, 14);
    expect(nanReading.chop).toBeNull();
    expect(nanReading.note).toContain("NON-USABLE PRICE DATA");
    expect(nanReading.note).toContain("1 of 15");

    const neg = seriesAlt();
    neg[3] = { ...neg[3], low: -1 };
    expect(choppinessIndex(neg, 14).note).toContain("NON-USABLE PRICE DATA");
    const inverted = seriesAlt();
    inverted[3] = { ...inverted[3], high: 100, low: 110 };
    expect(choppinessIndex(inverted, 14).note).toContain("NON-USABLE PRICE DATA");

    const constant = bars(Array.from({ length: 15 }, (): [number, number, number] => [100, 100, 100]));
    const degenerate = choppinessIndex(constant, 14);
    expect(degenerate.chop).toBeNull();
    expect(degenerate.note).toContain("DEGENERATE WINDOW");
    expect(degenerate.note).toContain("constant bars are exactly this case");

    expect(choppinessIndex(seriesAlt(), 1).note).toContain("INVALID PARAMETER");
    expect(choppinessIndex(seriesAlt(), 0).note).toContain("INVALID PARAMETER");
    expect(choppinessIndex(seriesAlt(), Number.NaN).note).toContain("INVALID PARAMETER");

    expect(choppinessIndex(seriesAlt(), 14.7).chop).toBe(100);
  });
});

describe("SWING REGIME GATE — hand-audited CHOP × ADX combination", () => {
  test("(a) TRENDING: CHOP = 0 EXACTLY and ADX = 100 EXACTLY (both closed forms)", () => {

    const g = swingRegimeGate(seriesTrendGate());
    expect(g.verdict).toBe("TRENDING");
    expect(g.chop).toBe(0);
    expect(g.adx).toBe(100);
    expect(g.plusDi).toBe(100);
    expect(g.minusDi).toBe(0);

    expect(g.note).toContain("CHOP(14) = 0.0000");
    expect(g.note).toContain("ADX(14) = 100.0000");
    expect(g.note).toContain("TRENDING");
  });

  test("(b) TRANSITIONAL: CHOP = 50 EXACTLY (ratio = √14 by construction) with ADX = 100", () => {

    const g = swingRegimeGate(seriesTransGate());
    expect(g.verdict).toBe("TRANSITIONAL");
    expect(g.chop).toBeCloseTo(50, 10);
    expect(g.adx).toBe(100);
    expect(g.plusDi).toBeCloseTo(100 / (1 + Math.sqrt(14)), 10);
    expect(g.minusDi).toBe(0);
    expect(g.note).toContain("TRANSITIONAL");
    expect(g.note).toContain("CHOP(14) = 50.0000");
    expect(g.note).toContain("ADX(14) = 100.0000");
  });

  test("(c) CHOPPY: CHOP = 100 EXACTLY, ADX < 20 PROVABLY (every DX ≤ 50/7)", () => {

    const g = swingRegimeGate(seriesAlt(29));
    expect(g.verdict).toBe("CHOPPY");
    expect(g.chop).toBe(100);
    expect(g.adx).not.toBeNull();
    expect(g.adx as number).toBeLessThan(20);
    expect(g.adx).toBeCloseTo(3.5277219837, 10);

    expect((g.plusDi as number) + (g.minusDi as number)).toBeCloseTo(100, 10);
    expect(g.note).toContain("CHOPPY");
    expect(g.note).toContain("CHOP 100.0000 > 61.8");
    expect(g.note).toContain("ADX 3.5277 < 20");
  });

  test("(d) INSUFFICIENT paths: short series, flat ADX window, dirty data", () => {

    const short = swingRegimeGate(seriesAlt(20));
    expect(short.verdict).toBeNull();
    expect(short.chop).toBe(100);
    expect(short.adx).toBeNull();
    expect(short.note).toContain("INSUFFICIENT");
    expect(short.note).toContain("ADX(14) leg is null");

    const flat = swingRegimeGate(seriesFlatGate());
    expect(flat.verdict).toBeNull();
    expect(flat.chop).toBe(100);
    expect(flat.adx).toBeNull();
    expect(flat.note).toContain("INSUFFICIENT");
    expect(flat.note).toContain("ADX(14) leg is null");

    const dirty = seriesTrendGate();
    dirty[5] = { ...dirty[5], close: Number.NaN };
    const dirtyGate = swingRegimeGate(dirty);
    expect(dirtyGate.verdict).toBeNull();
    expect(dirtyGate.chop).toBeNull();
    expect(dirtyGate.note).toContain("NON-USABLE PRICE DATA");

    const tiny = swingRegimeGate(seriesAlt(14));
    expect(tiny.verdict).toBeNull();
    expect(tiny.note).toContain("CHOP(14) leg is null");
    expect(tiny.note).toContain("INSUFFICIENT BARS");
  });

  test("(e) parameter guards: broken periods are refused before any math", () => {
    expect(swingRegimeGate(seriesTrendGate(), { chopPeriod: 1 }).note).toContain(
      "INVALID PARAMETER — chopPeriod",
    );
    expect(swingRegimeGate(seriesTrendGate(), { adxPeriod: 0 }).note).toContain(
      "INVALID PARAMETER — adxPeriod",
    );
    expect(swingRegimeGate(seriesTrendGate(), { chopPeriod: Number.NaN }).verdict).toBeNull();
  });
});
