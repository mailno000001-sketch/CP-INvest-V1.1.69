import { describe, expect, test } from "bun:test";
import { fitGjrGarch11, GJR_MIN_OBS, garchForecastVolPct } from "../../src/lib/engine/garch-volatility";
import { computePeadEffect } from "../../src/lib/engine/pead-event-risk";
import {
  crossHorizonGapCheck,
  crossHorizonDirectionFlag,
  CROSS_HORIZON_GAP_BAND_PP,
} from "../../src/lib/engine/long-horizon-projection";
import { HANDSET_CONSTANT_TRIALS } from "../../src/lib/engine/deflated-sharpe";
import {
  sizeMatchedBenchmarkRead,
  SIZE_MATCHED_MIN_ROWS,
  type SizeMatchedRow,
} from "../../src/lib/engine/prediction-accuracy";

describe("B5-b 4.10 — fitGjrGarch11 (the asymmetric volatility fit)", () => {

  const asym = Array.from({ length: 12 }, () => [
    0.8, 0.8, 0.8, 0.8, -0.9,
    -3.0,
    2.5, -2.2, 1.8, -1.5, 1.2,
  ]).flat();

  test("GJR_MIN_OBS is 120 and shorter series → null (the symmetric fit stands)", () => {
    expect(GJR_MIN_OBS).toBe(120);
    expect(fitGjrGarch11(asym.slice(0, 119))).toBeNull();
    expect(fitGjrGarch11([])).toBeNull();
  });

  test("a clearly asymmetric series fits γ > 0 with persistence guarded < 1", () => {
    const f = fitGjrGarch11(asym)!;
    expect(f).not.toBeNull();
    expect(f.converged).toBe(true);
    expect(f.gamma!).toBeGreaterThan(0);
    expect(f.persistence).toBeLessThan(1);
    expect(f.nextVolPct).toBeGreaterThan(0);
    expect(f.longRunVolPct).toBeGreaterThan(0);
  });

  test("a SYMMETRIC series collapses toward γ ≈ 0 (the symmetric special case is on the grid)", () => {
    const sym = Array.from({ length: 130 }, (_, i) => (i % 2 === 0 ? 1.0 : -1.0));
    const f = fitGjrGarch11(sym)!;
    expect(Math.abs(f.gamma!)).toBeLessThan(0.02);
  });

  test("junk rows (null/NaN) are dropped, never propagated; the symmetric forecast stays available as the fallback", () => {
    const withJunk = [...asym, null, Number.NaN, undefined] as Array<number | null | undefined>;
    expect(fitGjrGarch11(withJunk)).not.toBeNull();
    expect(garchForecastVolPct(asym.slice(0, 60))).not.toBeNull();
  });
});

describe("B5-b 4.15 — the SUE-z TREND rides the PEAD drift (the 3/2/1 decay)", () => {
  const base = {
    daysToNextResults: 20,
    lastSueZ: 1.8,
  };
  test("a single z (no history) → the effective z IS the stored latest z (byte-compat)", () => {
    const r = computePeadEffect(base)!;
    expect(r.effectiveSueZ).toBe(1.8);
  });
  test("z history [2.0, 1.0, 0.5] (latest-first) → zEff = (3·2 + 2·1 + 0.5)/6 = 8.5/6 ≈ 1.4167", () => {
    const r = computePeadEffect({ ...base, sueHistory: [2.0, 1.0, 0.5] })!;
    expect(r.effectiveSueZ!).toBeCloseTo(8.5 / 6, 4);
  });
  test("two quarters [2, 1] → zEff = (3·2 + 2·1)/5 = 1.6; a repeated surprise keeps the drift alive", () => {
    const r = computePeadEffect({ ...base, sueHistory: [2, 1] })!;
    expect(r.effectiveSueZ!).toBeCloseTo(1.6, 10);
  });
  test("a one-off spike decays: [3, 0, 0] → zEff = (9 + 0 + 0)/6 = 1.5 < the raw 3", () => {
    const r = computePeadEffect({ ...base, lastSueZ: 3, sueHistory: [3, 0, 0] })!;
    expect(r.effectiveSueZ!).toBeCloseTo(1.5, 10);
  });
});

describe("B5-b 4.11 — crossHorizonGapCheck (the horizon-consistency magnitude)", () => {
  test("the band constant is ±5pp", () => {
    expect(CROSS_HORIZON_GAP_BAND_PP).toBe(5);
  });
  test("+12% vs +14% → gap −2.0, inside the band — one story told twice", () => {
    const g = crossHorizonGapCheck(12, 14)!;
    expect(g.gapPp).toBe(2);
    expect(g.withinBand).toBe(true);
    expect(g.note).toContain("one story");
  });
  test("+25% vs +9% → gap −16.0, DIVERGENT beyond the band — escalated by name, never rescaled", () => {
    const g = crossHorizonGapCheck(25, 9)!;
    expect(g.gapPp).toBe(-16);
    expect(g.withinBand).toBe(false);
    expect(g.note).toContain("HORIZON DIVERGENCE");
    expect(g.note).toContain("read BOTH");
  });
  test("null-honest on either missing leg (an absent view is never a divergence)", () => {
    expect(crossHorizonGapCheck(null, 9)).toBeNull();
    expect(crossHorizonGapCheck(12, Number.NaN)).toBeNull();
    expect(crossHorizonGapCheck(null, null)).toBeNull();
  });
  test("the direction flag and the gap check compose (the route carries both)", () => {
    const flag = crossHorizonDirectionFlag(25, -3)!;
    const g = crossHorizonGapCheck(25, -3)!;
    expect(flag.disagree).toBe(true);
    expect(g.withinBand).toBe(false);
  });
});

describe("B5-b 4.13 — HANDSET_CONSTANT_TRIALS (the constant space pays the multiple-testing price)", () => {
  test("the documented count: 24 families (the enumeration lives in the constant's comment)", () => {
    expect(HANDSET_CONSTANT_TRIALS).toBe(24);
    expect(Number.isInteger(HANDSET_CONSTANT_TRIALS)).toBe(true);
    expect(HANDSET_CONSTANT_TRIALS).toBeGreaterThan(0);
  });
});

describe("B5-b 4.8 — sizeMatchedBenchmarkRead (the size decomposition)", () => {
  const mk = (bucket: SizeMatchedRow["bucket"], excesses: number[]): SizeMatchedRow[] =>
    excesses.map((e, i) => ({ realizedPct: e + 10 + i * 0.001, benchmarkPct: 10 + i * 0.001, bucket }));

  test("the floor constant is 5 per bucket", () => {
    expect(SIZE_MATCHED_MIN_ROWS).toBe(5);
  });

  test("hand-derived medians per bucket + the size gap (small crowd +4.1pp vs large)", () => {

    const rows = [
      ...mk("large", [1, 2, 3, 4, 5]),
      ...mk("small", [6, 7, 8, 9, 10]),
      ...mk("mid", [0, 1, 2, 3, 4]),
    ];
    const r = sizeMatchedBenchmarkRead(rows);
    const large = r.buckets.find((b) => b.bucket === "large")!;
    const small = r.buckets.find((b) => b.bucket === "small")!;
    expect(large.medianExcessPp).toBe(3);
    expect(large.beatRate).toBe(1);
    expect(small.medianExcessPp).toBe(8);
    expect(r.sizeGapPp).toBe(5);
    expect(r.nGraded).toBe(15);
    expect(r.nUnbucketed).toBe(0);
    expect(r.note).toContain("size gap");
  });

  test("thin buckets abstain (null medians, never a guess); the unbucketed are counted", () => {
    const rows = [
      ...mk("large", [1, 2, 3, 4, 5]),
      ...mk("micro", [7]),
      { realizedPct: 5, benchmarkPct: 4, bucket: null },
    ];
    const r = sizeMatchedBenchmarkRead(rows);
    const micro = r.buckets.find((b) => b.bucket === "micro")!;
    expect(micro.n).toBe(1);
    expect(micro.medianExcessPp).toBeNull();
    expect(r.sizeGapPp).toBeNull();
    expect(r.nUnbucketed).toBe(1);
    expect(r.note).toContain("unbucketed (excluded, never guessed)");
  });

  test("empty / all-junk → the honest empty read, never a crash", () => {
    const r = sizeMatchedBenchmarkRead([]);
    expect(r.buckets.every((b) => b.n === 0)).toBe(true);
    expect(r.sizeGapPp).toBeNull();
    const junk = sizeMatchedBenchmarkRead([
      { realizedPct: Number.NaN, benchmarkPct: 5, bucket: "large" },
      { realizedPct: 5, benchmarkPct: Number.NaN, bucket: "large" },
      null as unknown as SizeMatchedRow,
    ]);
    expect(junk.nGraded).toBe(0);
  });
});
