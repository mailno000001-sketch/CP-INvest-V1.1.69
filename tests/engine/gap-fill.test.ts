import { describe, expect, test } from "bun:test";
import { gapFillStats, latestGapVerdict } from "../../src/lib/engine/gap-fill";
import type { GapFillBar } from "../../src/lib/engine/gap-fill";

function bar(date: string, open: number, high: number, low: number, close: number): GapFillBar {
  return { date, open, high, low, close };
}

function dateOf(i: number): string {
  return `bar-${String(i).padStart(3, "0")}`;
}

function upEpisodes(fillAfters: ReadonlyArray<number | null>): GapFillBar[] {
  const bars: GapFillBar[] = [];
  let d = 0;
  let base = 200;
  const push = (open: number, high: number, low: number, close: number): void => {
    bars.push(bar(dateOf(d++), open, high, low, close));
  };
  push(base, base + 1, base - 1, base);
  fillAfters.forEach((fillAfter, k) => {

    push(base + 3, base + 4, base + 2, base + 3);
    if (fillAfter === null) {

      for (let t = 0; t < 63; t++) push(base + 3, base + 4, base + 2, base + 3);
    } else {

      for (let t = 1; t < fillAfter; t++) push(base + 3, base + 4, base + 2, base + 3);
      push(base + 3, base + 4, base, base + 3);
    }
    if (k < fillAfters.length - 1) {

      push(base + 3, base + 4, base + 1, base + 2);
    }
    base += 2;
  });
  return bars;
}

function downEpisodes(count: number): GapFillBar[] {
  const bars: GapFillBar[] = [];
  let d = 0;
  let base = 300;
  const push = (open: number, high: number, low: number, close: number): void => {
    bars.push(bar(dateOf(d++), open, high, low, close));
  };
  push(base, base + 1, base - 1, base);
  for (let k = 0; k < count; k++) {

    push(base - 3, base - 2, base - 4, base - 3);

    for (let t = 0; t < 63; t++) push(base - 3, base - 2, base - 4, base - 3);
    if (k === count - 1) {

      push(base - 3, base + 1, base - 4, base - 3);
    } else {

      push(base - 3, base - 1, base - 4, base - 2);
    }
    base -= 2;
  }
  return bars;
}

describe("GAP-FILL — hand-audited base rates", () => {
  test("(a) 12 UP gaps in one bucket, 7 filling at hand-listed distances → fillRate exactly 7/12, median exactly 5", () => {

    const bars = upEpisodes([1, 2, null, 3, null, 5, 8, null, 13, null, 21, null]);
    const r = gapFillStats(bars);
    expect(r.totalGaps).toBe(12);
    expect(r.buckets).toHaveLength(1);
    const row = r.buckets[0];
    expect(row.bucket).toBe("[1,2)");
    expect(row.direction).toBe("UP");
    expect(row.samples).toBe(12);
    expect(row.fills).toBe(7);
    expect(row.fillRate).toBe(7 / 12);

    expect(row.medianBarsToFill).toBe(5);
    expect(row.note).toBeNull();
    expect(r.totalFills).toBe(7);
    expect(r.censoredGaps).toBe(0);
    expect(r.minGapPct).toBe(0.5);
    expect(r.horizonBars).toBe(63);
  });

  test("(b) DOWN gaps never filled within the horizon — a would-fill bar one bar BEYOND the window is ignored", () => {

    const r = gapFillStats(downEpisodes(10));
    expect(r.totalGaps).toBe(10);
    expect(r.buckets).toHaveLength(1);
    const row = r.buckets[0];
    expect(row.bucket).toBe("[1,2)");
    expect(row.direction).toBe("DOWN");
    expect(row.samples).toBe(10);
    expect(row.fills).toBe(0);
    expect(row.fillRate).toBe(0);
    expect(row.medianBarsToFill).toBeNull();
    expect(row.note).toBeNull();
    expect(r.totalFills).toBe(0);
    expect(r.censoredGaps).toBe(0);
  });

  test("(c) excludedDates skips that date's gap event (samples exclude it); the fill scan is untouched", () => {

    const bars = [
      bar("d0", 100, 101, 99, 100),
      bar("d1", 101.5, 102, 101, 101.5),
      bar("d2", 101.5, 102, 100, 101.5),
      bar("d3", 101.5, 102, 101, 102),
      bar("d4", 103.5, 104, 103, 103.5),
      bar("d5", 103.5, 104, 102, 103.5),
      bar("d6", 103.5, 104, 103, 103.5),
    ];
    const all = gapFillStats(bars);
    expect(all.buckets[0].samples).toBe(2);
    expect(all.buckets[0].fills).toBe(2);
    expect(all.buckets[0].bucket).toBe("[1,2)");
    expect(latestGapVerdict(bars)?.date).toBe("d4");

    const r = gapFillStats(bars, { excludedDates: new Set(["d4"]) });
    expect(r.totalGaps).toBe(1);
    expect(r.buckets[0].samples).toBe(1);
    expect(r.buckets[0].fills).toBe(1);
    expect(r.excludedBars).toBe(1);
    expect(latestGapVerdict(bars, { excludedDates: new Set(["d4"]) })?.date).toBe("d1");
  });

  test("(d) no gaps → empty table (never zero-filled) + honest note; verdict null", () => {

    const bars: GapFillBar[] = [];
    for (let i = 0; i < 20; i++) bars.push(bar(dateOf(i), 100, 101, 99, 100));
    const r = gapFillStats(bars);
    expect(r.buckets).toHaveLength(0);
    expect(r.totalGaps).toBe(0);
    expect(r.totalFills).toBe(0);
    expect(r.note).toContain("NO GAP EVENTS");
    expect(r.note).toContain("not a 0% fill rate");
    expect(latestGapVerdict(bars)).toBeNull();

    const one = gapFillStats([bar("solo", 100, 101, 99, 100)]);
    expect(one.buckets).toHaveLength(0);
    expect(one.note).toContain("INSUFFICIENT BARS");
  });

  test("(e) a gap of exactly 1.0% lands in [1,2) — the lower edge is inclusive", () => {

    const bars = [
      bar("d0", 100, 101, 99, 100),
      bar("d1", 101, 102, 100.5, 101),
      bar("d2", 101, 102, 100, 101),
    ];
    const r = gapFillStats(bars);
    expect(r.buckets).toHaveLength(1);
    expect(r.buckets[0].bucket).toBe("[1,2)");
    expect(r.buckets[0].direction).toBe("UP");
    expect(r.buckets[0].samples).toBe(1);
    expect(r.buckets[0].fills).toBe(1);
    expect(r.buckets[0].medianBarsToFill).toBe(1);
    const v = latestGapVerdict(bars);
    expect(v).not.toBeNull();
    expect(v?.gapPct).toBe(1);
    expect(v?.bucket).toBe("[1,2)");
  });

  test("(f) below the 10-sample floor → fillRate null + SAMPLE<10 note; the counts still stand", () => {

    const r = gapFillStats(upEpisodes([1, 1, 1, 1, 1, 1, 1, 1, 1]));
    expect(r.totalGaps).toBe(9);
    expect(r.buckets).toHaveLength(1);
    const row = r.buckets[0];
    expect(row.samples).toBe(9);
    expect(row.fills).toBe(9);
    expect(row.fillRate).toBeNull();
    expect(row.note).toContain("SAMPLE<10");
    expect(row.medianBarsToFill).toBe(1);
    expect(r.totalFills).toBe(9);
  });
});

describe("GAP-FILL — verdict, options, and honesty guards", () => {
  test("latestGapVerdict quotes the matching base-rate row (same table gapFillStats emits)", () => {

    const bars = upEpisodes([1, 2, null, 3, null, 5, 8, null, 13, null, 21, null]);
    const v = latestGapVerdict(bars);
    expect(v).not.toBeNull();
    expect(v?.direction).toBe("UP");
    expect(v?.bucket).toBe("[1,2)");
    expect(v?.baseClose).toBe(222);
    expect(v?.gapPct).toBeCloseTo((3 / 222) * 100, 12);
    expect(v?.index).toBe(bars.length - 64);
    expect(v?.baseRate.samples).toBe(12);
    expect(v?.baseRate.fills).toBe(7);
    expect(v?.baseRate.fillRate).toBe(7 / 12);
    expect(v?.baseRate.medianBarsToFill).toBe(5);

    expect(v?.baseRate).toEqual(gapFillStats(bars).buckets[0]);
    expect(v?.note).toContain("222.00");
    expect(v?.note).toContain("not a prediction");
    expect(v?.note).not.toContain("right-censored");
  });

  test("horizonBars option: a touch at distance 3 fills at horizon 3, not at horizon 2", () => {

    const bars = [
      bar("d0", 100, 101, 99, 100),
      bar("d1", 101, 102, 100.5, 101),
      bar("d2", 101, 102, 100.5, 101),
      bar("d3", 101, 102, 100.5, 101),
      bar("d4", 101, 102, 100, 101),
    ];
    const h2 = gapFillStats(bars, { horizonBars: 2 });
    expect(h2.buckets[0].fills).toBe(0);
    expect(h2.buckets[0].medianBarsToFill).toBeNull();
    expect(h2.censoredGaps).toBe(0);
    const h3 = gapFillStats(bars, { horizonBars: 3 });
    expect(h3.buckets[0].fills).toBe(1);
    expect(h3.buckets[0].medianBarsToFill).toBe(3);
    expect(h3.buckets[0].samples).toBe(1);
  });

  test("a DOWN gap fills when a later high TOUCHES the base (≥, inclusive)", () => {
    const bars = [
      bar("d0", 100, 101, 99, 100),
      bar("d1", 97, 98, 96, 97),
      bar("d2", 97, 100.5, 96.5, 100),
    ];
    const r = gapFillStats(bars);
    expect(r.buckets).toHaveLength(1);
    expect(r.buckets[0].bucket).toBe("[2,4)");
    expect(r.buckets[0].direction).toBe("DOWN");
    expect(r.buckets[0].samples).toBe(1);
    expect(r.buckets[0].fills).toBe(1);
    expect(r.buckets[0].medianBarsToFill).toBe(1);
    expect(r.buckets[0].fillRate).toBeNull();
    expect(r.buckets[0].note).toContain("SAMPLE<10");
  });

  test("bucket ladder: 0.75% → [0.5,1) and 5% → [4,∞); a still-open young gap is right-censored and named", () => {
    const bars = [
      bar("d0", 100, 101, 99, 100),
      bar("d1", 100.75, 101.5, 100.25, 100.75),
      bar("d2", 100.75, 101.5, 99.5, 100),
      bar("d3", 105, 106, 104, 105),
      bar("d4", 105, 106, 104, 105),
    ];
    const r = gapFillStats(bars);
    expect(r.totalGaps).toBe(2);
    expect(r.buckets).toHaveLength(2);
    expect(r.buckets[0].bucket).toBe("[0.5,1)");
    expect(r.buckets[0].direction).toBe("UP");
    expect(r.buckets[0].fills).toBe(1);
    expect(r.buckets[0].medianBarsToFill).toBe(1);
    expect(r.buckets[1].bucket).toBe("[4,∞)");
    expect(r.buckets[1].direction).toBe("UP");
    expect(r.buckets[1].fills).toBe(0);
    expect(r.buckets[1].medianBarsToFill).toBeNull();
    expect(r.totalFills).toBe(1);

    expect(r.censoredGaps).toBe(1);
    expect(r.note).toContain("right-censored");
  });

  test("non-usable bars (NaN close, high < low, open outside [low, high]) → whole table withheld", () => {
    const bars = [
      bar("d0", 100, 101, 99, 100),
      bar("d1", 100, 101, 99, NaN),
      bar("d2", 100, 98, 99, 100),
      bar("d3", 105, 104, 99, 100),
    ];
    const r = gapFillStats(bars);
    expect(r.buckets).toHaveLength(0);
    expect(r.totalGaps).toBe(0);
    expect(r.note).toContain("NON-USABLE PRICE DATA");
    expect(r.note).toContain("3 of 4");
    expect(latestGapVerdict(bars)).toBeNull();
  });

  test("broken parameters → INVALID PARAMETER, empty table, unresolved parameter fields", () => {
    const good = [
      bar("d0", 100, 101, 99, 100),
      bar("d1", 101, 102, 100.5, 101),
      bar("d2", 101, 102, 100, 101),
    ];

    const low = gapFillStats(good, { minGapPct: 0.3 });
    expect(low.note).toContain("INVALID PARAMETER");
    expect(low.buckets).toHaveLength(0);
    expect(low.totalGaps).toBe(0);
    expect(low.minGapPct).toBeNull();
    expect(low.horizonBars).toBeNull();
    expect(gapFillStats(good, { minGapPct: NaN }).note).toContain("INVALID PARAMETER");
    expect(gapFillStats(good, { horizonBars: 0 }).note).toContain("INVALID PARAMETER");
    expect(gapFillStats(good, { horizonBars: 0 }).horizonBars).toBeNull();
    expect(latestGapVerdict(good, { minGapPct: 0.3 })).toBeNull();

    expect(gapFillStats(good, { horizonBars: 63.9 }).horizonBars).toBe(63);
  });

  test("structural input: bars carrying extra fields (volume) compute identically", () => {
    const base = upEpisodes([1, null]);
    const withVolume: Array<GapFillBar & { volume: number }> = base.map((b, i) => ({
      ...b,
      volume: 1_000_000 + i,
    }));
    expect(gapFillStats(withVolume)).toEqual(gapFillStats(base));
    expect(latestGapVerdict(withVolume)).toEqual(latestGapVerdict(base));
  });
});
