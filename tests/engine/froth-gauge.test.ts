import { describe, expect, test } from "bun:test";
import {
  computeFrothGauge,
  FROTH_BREADTH_BASE,
  FROTH_BREADTH_SPAN,
  FROTH_CONC_BASE_PCT,
  FROTH_CONC_SPAN,
  FROTH_DIVERGENCE_BASE_PP,
  FROTH_DIVERGENCE_SPAN_PP,
  FROTH_QUIET_BELOW,
  FROTH_HEALTHY_BELOW,
  FROTH_FROTHY_AT,
  FROTH_TILT_WARM_AT,
  FROTH_TILT_FROTHY_AT,
  FROTH_TILT_EXTREME_AT,
} from "../../src/lib/engine/froth-gauge";

describe("computeFrothGauge — the pinned constants", () => {
  test("the leg anchors: breadth 0.5/0.4 · concentration 40/60 · divergence 10/25 · labels 40/60/75 · tilts 60/75/85", () => {
    expect(FROTH_BREADTH_BASE).toBe(0.5);
    expect(FROTH_BREADTH_SPAN).toBe(0.4);
    expect(FROTH_CONC_BASE_PCT).toBe(40);
    expect(FROTH_CONC_SPAN).toBe(60);
    expect(FROTH_DIVERGENCE_BASE_PP).toBe(10);
    expect(FROTH_DIVERGENCE_SPAN_PP).toBe(25);
    expect(FROTH_QUIET_BELOW).toBe(40);
    expect(FROTH_HEALTHY_BELOW).toBe(60);
    expect(FROTH_FROTHY_AT).toBe(75);
    expect(FROTH_TILT_WARM_AT).toBe(60);
    expect(FROTH_TILT_FROTHY_AT).toBe(75);
    expect(FROTH_TILT_EXTREME_AT).toBe(85);
  });
});

describe("computeFrothGauge — the legs (hand-computed)", () => {
  test("breadth-only: 120 highs vs 40 lows → ratio 0.75 → (0.75−0.5)/0.4 = 62.5 → score 63 WARM, tilt −1", () => {
    const r = computeFrothGauge({ newHighs52w: 120, newLows52w: 40, universeCount: 500, topSectorSharePct: null, smallcapMinusNifty90dPct: null });
    expect(r).not.toBeNull();
    expect(r!.score).toBe(63);
    expect(r!.label).toBe("WARM");
    expect(r!.regimeTiltPct).toBe(-1);
    expect(r!.drivers).toHaveLength(1);
    expect(r!.drivers[0]).toMatch(/^Breadth:/);
  });

  test("even extremes (ratio 0.5) → breadth 0; the driver still names the leg", () => {
    const r = computeFrothGauge({ newHighs52w: 50, newLows52w: 50, universeCount: 500, topSectorSharePct: null, smallcapMinusNifty90dPct: null });
    expect(r!.score).toBe(0);
    expect(r!.label).toBe("QUIET");
    expect(r!.regimeTiltPct).toBe(0);
  });

  test("zero new highs (no extremes at all) → NO breadth leg — neither a fake 0 nor a fake 50; the concentration leg alone can still speak", () => {
    const r = computeFrothGauge({ newHighs52w: 0, newLows52w: 5, universeCount: 500, topSectorSharePct: 50, smallcapMinusNifty90dPct: null });
    expect(r).not.toBeNull();
    expect(r!.drivers.some((d) => d.startsWith("Breadth:"))).toBe(false);
    expect(r!.drivers.some((d) => d.startsWith("Concentration:"))).toBe(true);

    expect(computeFrothGauge({ newHighs52w: 0, newLows52w: 5, universeCount: 500, topSectorSharePct: null, smallcapMinusNifty90dPct: null })).toBeNull();
  });

  test("concentration: 76% of positive returns in 3 sectors → (76−40)/60 = 60", () => {
    const r = computeFrothGauge({ newHighs52w: null, newLows52w: null, universeCount: null, topSectorSharePct: 76, smallcapMinusNifty90dPct: null });
    expect(r!.score).toBe(60);
    expect(r!.label).toBe("WARM");
    expect(r!.regimeTiltPct).toBe(-1);
  });

  test("divergence: smallcaps +35pp over Nifty in 90d → (35−10)/25 = 100 (a full melt-up)", () => {
    const r = computeFrothGauge({ newHighs52w: null, newLows52w: null, universeCount: null, topSectorSharePct: null, smallcapMinusNifty90dPct: 35 });
    expect(r!.score).toBe(100);
    expect(r!.label).toBe("FROTHY");
    expect(r!.regimeTiltPct).toBe(-3);
  });

  test("divergence below the base (+5pp) scores 0 — a cool smallcap tape is not froth", () => {
    const r = computeFrothGauge({ newHighs52w: null, newLows52w: null, universeCount: null, topSectorSharePct: null, smallcapMinusNifty90dPct: 5 });
    expect(r!.score).toBe(0);
    expect(r!.regimeTiltPct).toBe(0);
  });

  test("the full gauge: breadth 100 + concentration 60 + divergence 100 → mean 86.67 → 87 FROTHY, tilt −3", () => {
    const r = computeFrothGauge({
      newHighs52w: 90,
      newLows52w: 10,
      universeCount: 500,
      topSectorSharePct: 76,
      smallcapMinusNifty90dPct: 35,
    });
    expect(r!.score).toBe(87);
    expect(r!.label).toBe("FROTHY");
    expect(r!.regimeTiltPct).toBe(-3);
    expect(r!.drivers).toHaveLength(3);
  });

  test("the QUIET middle: share 45 → 8.3, spread 5 → 0 → mean 4.17 → 4 QUIET, tilt 0 (a quiet market is not a headwind)", () => {
    const r = computeFrothGauge({
      newHighs52w: null,
      newLows52w: null,
      universeCount: null,
      topSectorSharePct: 45,
      smallcapMinusNifty90dPct: 5,
    });
    expect(r!.score).toBe(4);
    expect(r!.label).toBe("QUIET");
    expect(r!.regimeTiltPct).toBe(0);
  });

  test("three cool legs: breadth 62.5 + share 8.3 + spread 0 → mean 23.6 → 24 QUIET", () => {
    const r = computeFrothGauge({
      newHighs52w: 120,
      newLows52w: 40,
      universeCount: 500,
      topSectorSharePct: 45,
      smallcapMinusNifty90dPct: 5,
    });
    expect(r!.score).toBe(24);
    expect(r!.label).toBe("QUIET");
    expect(r!.regimeTiltPct).toBe(0);
  });
});

describe("computeFrothGauge — honesty floors", () => {
  test("every input null → null (the honest cannot-say)", () => {
    expect(computeFrothGauge({ newHighs52w: null, newLows52w: null, universeCount: null, topSectorSharePct: null, smallcapMinusNifty90dPct: null })).toBeNull();
  });

  test("junk inputs (NaN / negative counts) are treated as absent, never as zeros", () => {
    const r = computeFrothGauge({ newHighs52w: Number.NaN, newLows52w: -5, universeCount: Number.NaN, topSectorSharePct: Number.NaN, smallcapMinusNifty90dPct: 20 });
    expect(r).not.toBeNull();
    expect(r!.drivers).toHaveLength(1);
    expect(r!.score).toBe(40);
    expect(r!.label).toBe("HEALTHY");
  });

  test("the tilt is one-sided: the coolest possible gauge never ADDS heat (tilt 0, never +)", () => {
    const r = computeFrothGauge({ newHighs52w: 10, newLows52w: 100, universeCount: 500, topSectorSharePct: 0, smallcapMinusNifty90dPct: 0 });
    expect(r!.regimeTiltPct).toBe(0);
    expect(r!.regimeTiltPct).toBeGreaterThanOrEqual(-3);
  });
});
