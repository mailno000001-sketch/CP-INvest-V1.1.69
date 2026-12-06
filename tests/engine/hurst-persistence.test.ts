import { describe, expect, test } from "bun:test";
import {
  HURST_MIN_POINTS,
  hurstExponent,
  persistenceVerdict,
  varianceRatioTest,
} from "../../src/lib/engine/hurst-persistence";

describe("hurstExponent — the trending synthetic (a straight ramp, hand-derived)", () => {
  test("the pinned constants", () => {
    expect(HURST_MIN_POINTS).toBe(64);
  });

  test("a ramp of 128 points: H ≈ 0.996 raw, reported 0.95 (the defensive clamp), r² ≈ 1", () => {

    const ramp: number[] = Array.from({ length: 128 }, (_, i) => i);
    const fit = hurstExponent(ramp)!;
    expect(fit).not.toBeNull();
    expect(fit.n).toBe(128);
    expect(fit.nWindows).toBe(4);
    expect(fit.logLogSlope).toBeCloseTo(0.9964329784014083, 12);
    expect(fit.r2).toBeCloseTo(0.9999965357196297, 12);
    expect(fit.hurst).toBe(0.95);
    expect(persistenceVerdict(fit.hurst)).toBe("TRENDING");
  });

  test("a ramp with one null: 127 finite points → 3 window sizes (64 > 127/2), same verdict", () => {

    const rampWithNull: Array<number | null> = [null, ...Array.from({ length: 127 }, (_, i) => i)];
    const fit = hurstExponent(rampWithNull)!;
    expect(fit.n).toBe(127);
    expect(fit.nWindows).toBe(3);
    expect(fit.logLogSlope).toBeCloseTo(0.9946723734386463, 12);
    expect(fit.hurst).toBe(0.95);
    expect(persistenceVerdict(fit.hurst)).toBe("TRENDING");
  });

  test("±Infinity entries are junk, not observations (same as a null)", () => {
    const withJunk: Array<number | null> = [Number.POSITIVE_INFINITY, ...Array.from({ length: 127 }, (_, i) => i)];
    const fit = hurstExponent(withJunk)!;
    expect(fit.n).toBe(127);
    expect(fit.nWindows).toBe(3);
  });
});

describe("hurstExponent — the mean-reverting synthetic (alternating values)", () => {
  test("alternating 0/1 × 128: R/S = 1 at EVERY size → slope 0 → H clamps to 0.05", () => {

    const alt: number[] = Array.from({ length: 128 }, (_, i) => (i % 2 === 0 ? 0 : 1));
    const fit = hurstExponent(alt)!;
    expect(fit).not.toBeNull();
    expect(fit.n).toBe(128);
    expect(fit.nWindows).toBe(4);
    expect(fit.logLogSlope).toBe(0);
    expect(fit.r2).toBe(0);
    expect(fit.hurst).toBe(0.05);
    expect(persistenceVerdict(fit.hurst)).toBe("MEAN-REVERTING");
  });

  test("exactly 64 points (the HURST_MIN_POINTS boundary): 3 window sizes, same verdict", () => {
    const alt: number[] = Array.from({ length: 64 }, (_, i) => (i % 2 === 0 ? 0 : 1));
    const fit = hurstExponent(alt)!;
    expect(fit.n).toBe(64);
    expect(fit.nWindows).toBe(3);
    expect(fit.hurst).toBe(0.05);
  });

  test("the [2,4,6,8] block pinned BY HAND — R = 4, S = √5, R/S = 4/√5 ≈ 1.7888544", () => {

    const cyclical: number[] = [];
    for (let i = 0; i < 16; i++) cyclical.push(2, 4, 6, 8);
    const fit = hurstExponent(cyclical)!;
    expect(fit).not.toBeNull();
    expect(fit.n).toBe(64);
    expect(fit.nWindows).toBe(3);
    expect(fit.logLogSlope).toBe(0);
    expect(fit.hurst).toBe(0.05);
    expect(persistenceVerdict(fit.hurst)).toBe("MEAN-REVERTING");

    expect(4 / Math.sqrt(5)).toBeCloseTo(1.7888543819998317, 15);
  });
});

describe("hurstExponent — the honest refusals", () => {
  test("fewer than HURST_MIN_POINTS finite points → null", () => {
    expect(hurstExponent(Array.from({ length: 63 }, (_, i) => i))).toBeNull();
    expect(hurstExponent([])).toBeNull();
  });

  test("a constant series → null (no range structure at any scale)", () => {

    expect(hurstExponent(Array.from({ length: 128 }, () => 5))).toBeNull();
  });

  test("fewer than 3 usable window sizes → null (two points make a line, not evidence)", () => {

    const stair: number[] = [];
    for (let v = 0; v < 8; v++) for (let k = 0; k < 8; k++) stair.push(v);
    expect(hurstExponent(stair)).toBeNull();
  });
});

describe("varianceRatioTest — Lo–MacKinlay (hand-derived)", () => {
  test("the alternating series: VR = 0, z = −√n — significant mean reversion", () => {

    const alt: number[] = Array.from({ length: 41 }, (_, i) => (i % 2 === 0 ? 0 : 1));
    const r = varianceRatioTest(alt, 2)!;
    expect(r).not.toBeNull();
    expect(r.vr).toBe(0);
    expect(r.zStat).toBeCloseTo(-Math.sqrt(40), 10);
    expect(r.significant).toBe(true);
  });

  test("the trending series: VR = 240/133 ≈ 1.8045, z ≈ 3.5979 — significant persistence", () => {

    const rets: number[] = Array.from({ length: 20 }, (_, i) => i + 1);
    const logPrices: number[] = [0];
    for (const r of rets) logPrices.push(logPrices[logPrices.length - 1] + r);
    const result = varianceRatioTest(logPrices, 2)!;
    expect(result.vr).toBeCloseTo(240 / 133, 10);
    expect(result.zStat).toBeCloseTo(3.597883813420714, 9);
    expect(result.significant).toBe(true);
  });

  test("the default q = 4 on the alternating series: z = −1/√0.0875 ≈ −3.3806", () => {

    const alt: number[] = Array.from({ length: 41 }, (_, i) => (i % 2 === 0 ? 0 : 1));
    const r = varianceRatioTest(alt)!;
    expect(r.vr).toBe(0);
    expect(r.zStat).toBeCloseTo(-3.3806170189140663, 10);
    expect(r.significant).toBe(true);
  });

  test("no bridging: a null breaks the return pair around it (n = 38, z = −√38)", () => {

    const altWithNull: Array<number | null> = Array.from({ length: 41 }, (_, i) => (i % 2 === 0 ? 0 : 1));
    altWithNull[20] = null;
    const r = varianceRatioTest(altWithNull, 2)!;
    expect(r.vr).toBe(0);
    expect(r.zStat).toBeCloseTo(-Math.sqrt(38), 10);
    expect(r.significant).toBe(true);
  });

  test("guards: q outside [2,32], non-integer q, n < 4q, zero 1-period variance — null", () => {
    const ramp: number[] = Array.from({ length: 50 }, (_, i) => i);
    expect(varianceRatioTest(ramp, 1)).toBeNull();
    expect(varianceRatioTest(ramp, 33)).toBeNull();
    expect(varianceRatioTest(ramp, 2.5)).toBeNull();
    expect(varianceRatioTest(ramp, Number.NaN)).toBeNull();

    expect(varianceRatioTest([0, 1, 2, 3, 4, 5, 6, 7, 8, 9], 4)).toBeNull();

    expect(varianceRatioTest(Array.from({ length: 50 }, () => 5), 2)).toBeNull();
    expect(varianceRatioTest([], 2)).toBeNull();
  });
});

describe("persistenceVerdict — the bands and the honest dead-band", () => {
  test("> 0.55 TRENDING · < 0.45 MEAN-REVERTING · [0.45, 0.55] RANDOM-WALK-ISH", () => {
    expect(persistenceVerdict(0.6)).toBe("TRENDING");
    expect(persistenceVerdict(0.56)).toBe("TRENDING");
    expect(persistenceVerdict(0.55)).toBe("RANDOM-WALK-ISH");
    expect(persistenceVerdict(0.5)).toBe("RANDOM-WALK-ISH");
    expect(persistenceVerdict(0.45)).toBe("RANDOM-WALK-ISH");
    expect(persistenceVerdict(0.44)).toBe("MEAN-REVERTING");
    expect(persistenceVerdict(0.05)).toBe("MEAN-REVERTING");
  });

  test("non-finite H → null (not a measurement → no verdict)", () => {
    expect(persistenceVerdict(null)).toBeNull();
    expect(persistenceVerdict(undefined)).toBeNull();
    expect(persistenceVerdict(Number.NaN)).toBeNull();
    expect(persistenceVerdict(Number.POSITIVE_INFINITY)).toBeNull();
  });

  test("the two engine synths land on opposite sides of the dead-band", () => {
    const ramp = hurstExponent(Array.from({ length: 128 }, (_, i) => i))!;
    const alt = hurstExponent(Array.from({ length: 128 }, (_, i) => (i % 2 === 0 ? 0 : 1)))!;
    expect(persistenceVerdict(ramp.hurst)).toBe("TRENDING");
    expect(persistenceVerdict(alt.hurst)).toBe("MEAN-REVERTING");
  });
});
