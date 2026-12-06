import { describe, expect, test } from "bun:test";
import {
  computeExpectationsGap,
  EXPECTATIONS_GAP_LABEL_BALANCED,
  EXPECTATIONS_GAP_LABEL_HEADWIND,
  EXPECTATIONS_GAP_LABEL_TAILWIND,
} from "../../src/lib/engine/expectations-gap";

describe("computeExpectationsGap — the gap sign and the tilt", () => {
  test("the headwind case: implied 20 vs consensus 12 → gap +8pp → tilt −2.0 (a quarter of the gap, sign-inverted)", () => {
    const r = computeExpectationsGap({ impliedGrowthPct: 20, consensusGrowthPct: 12 })!;
    expect(r.gapPct).toBe(8);
    expect(r.tiltPct).toBe(-2);
    expect(r.label).toBe(EXPECTATIONS_GAP_LABEL_HEADWIND);
  });

  test("the tailwind case: implied 8 vs consensus 20 → gap −12pp → tilt +3.0", () => {
    const r = computeExpectationsGap({ impliedGrowthPct: 8, consensusGrowthPct: 20 })!;
    expect(r.gapPct).toBe(-12);
    expect(r.tiltPct).toBe(3);
    expect(r.label).toBe(EXPECTATIONS_GAP_LABEL_TAILWIND);
  });

  test("the balanced case: gap 0.5pp → tilt −0.13 (small, still computed; v1.9.3: the kernel's roundTo now rounds halves AWAY FROM ZERO — −0.125 → −0.13, the symmetric convention the math review ordered; the old pin −0.12 enshrined the toward-+∞ asymmetry)", () => {
    const r = computeExpectationsGap({ impliedGrowthPct: 12, consensusGrowthPct: 11.5 })!;
    expect(r.gapPct).toBe(0.5);
    expect(r.tiltPct).toBe(-0.13);
    expect(r.label).toBe(EXPECTATIONS_GAP_LABEL_BALANCED);
  });

  test("identical legs → gap 0, tilt 0, balanced", () => {
    const r = computeExpectationsGap({ impliedGrowthPct: 12.3, consensusGrowthPct: 12.3 })!;
    expect(r.gapPct).toBe(0);
    expect(r.tiltPct).toBe(0);
    expect(r.label).toBe(EXPECTATIONS_GAP_LABEL_BALANCED);
  });

  test("the tilt is re-derivable from the DISPLAYED gap: implied 13.7 vs consensus 9.9 → gap 3.8 → −0.95", () => {
    const r = computeExpectationsGap({ impliedGrowthPct: 13.7, consensusGrowthPct: 9.9 })!;
    expect(r.gapPct).toBe(3.8);
    expect(r.tiltPct).toBe(-0.95);
  });

  test("the ±6 clamp: gap +40 → −10 raw → −6; gap −40 → +6", () => {
    expect(computeExpectationsGap({ impliedGrowthPct: 45, consensusGrowthPct: 5 })!.tiltPct).toBe(-6);
    expect(computeExpectationsGap({ impliedGrowthPct: 5, consensusGrowthPct: 45 })!.tiltPct).toBe(6);
  });
});

describe("computeExpectationsGap — the label boundaries (±5pp, on the rounded gap)", () => {
  test("gap exactly +5 → headwind; exactly −5 → tailwind (≥ / ≤, inclusive)", () => {
    expect(computeExpectationsGap({ impliedGrowthPct: 20, consensusGrowthPct: 15 })!.label).toBe(EXPECTATIONS_GAP_LABEL_HEADWIND);
    expect(computeExpectationsGap({ impliedGrowthPct: 10, consensusGrowthPct: 15 })!.label).toBe(EXPECTATIONS_GAP_LABEL_TAILWIND);
  });

  test("just inside the band → balanced (gap 4.9 and −4.9)", () => {
    expect(computeExpectationsGap({ impliedGrowthPct: 19.9, consensusGrowthPct: 15 })!.label).toBe(EXPECTATIONS_GAP_LABEL_BALANCED);
    expect(computeExpectationsGap({ impliedGrowthPct: 10.1, consensusGrowthPct: 15 })!.label).toBe(EXPECTATIONS_GAP_LABEL_BALANCED);
  });

  test("the boundary uses the ROUNDED gap the reader sees: 4.94 → 4.9 balanced; 4.99 → 5.0 headwind", () => {

    expect(computeExpectationsGap({ impliedGrowthPct: 9.94, consensusGrowthPct: 5 })!.gapPct).toBe(4.9);
    expect(computeExpectationsGap({ impliedGrowthPct: 9.94, consensusGrowthPct: 5 })!.label).toBe(EXPECTATIONS_GAP_LABEL_BALANCED);

    expect(computeExpectationsGap({ impliedGrowthPct: 10.04, consensusGrowthPct: 5.05 })!.gapPct).toBe(5);
    expect(computeExpectationsGap({ impliedGrowthPct: 10.04, consensusGrowthPct: 5.05 })!.label).toBe(EXPECTATIONS_GAP_LABEL_HEADWIND);
  });

  test("negative growth legs work too: implied −2 vs consensus 5 → gap −7 → tailwind +1.75", () => {
    const r = computeExpectationsGap({ impliedGrowthPct: -2, consensusGrowthPct: 5 })!;
    expect(r.gapPct).toBe(-7);
    expect(r.tiltPct).toBe(1.75);
    expect(r.label).toBe(EXPECTATIONS_GAP_LABEL_TAILWIND);
  });
});

describe("computeExpectationsGap — null-honesty (no gap from one leg)", () => {
  test("either leg missing → null: implied only, consensus only, both, undefined", () => {
    expect(computeExpectationsGap({ impliedGrowthPct: 20, consensusGrowthPct: null })).toBeNull();
    expect(computeExpectationsGap({ impliedGrowthPct: null, consensusGrowthPct: 12 })).toBeNull();
    expect(computeExpectationsGap({ impliedGrowthPct: null, consensusGrowthPct: null })).toBeNull();
    expect(computeExpectationsGap({})).toBeNull();
  });

  test("NaN / non-finite legs → null (never a fabricated gap)", () => {
    expect(computeExpectationsGap({ impliedGrowthPct: Number.NaN, consensusGrowthPct: 12 })).toBeNull();
    expect(computeExpectationsGap({ impliedGrowthPct: Number.POSITIVE_INFINITY, consensusGrowthPct: 12 })).toBeNull();
    expect(computeExpectationsGap({ impliedGrowthPct: 20, consensusGrowthPct: Number.NaN })).toBeNull();
  });

  test("deterministic: same input → deep-equal result (no clock, no randomness)", () => {
    const a = computeExpectationsGap({ impliedGrowthPct: 18, consensusGrowthPct: 11 });
    const b = computeExpectationsGap({ impliedGrowthPct: 18, consensusGrowthPct: 11 });
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
  });
});
