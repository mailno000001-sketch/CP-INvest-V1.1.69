import { describe, expect, mock, test } from "bun:test";

await import("../../src/lib/db");

const fakeDb = {
  holding: { findMany: async () => [] },
  portfolio: { count: async () => 0 },
  dividendEvent: { findMany: async () => [] },
  goalProfile: { findFirst: async () => ({ cashNow: 250000 }) },
  benchmarkRow: { findMany: async () => [] },
  portfolioOutcomeSnapshot: { findFirst: async () => null },
  fundProjection: { findUnique: async () => null },
};

mock.module("@/lib/db", () => ({ db: fakeDb }));
mock.module(require.resolve("@/lib/db"), () => ({ db: fakeDb }));

const GRM_PATH = require.resolve("../../src/lib/engine/goal-regime-mc");
const GRM = await import(GRM_PATH + "?iso=wave-h-grm-test");

describe("Wave H1 — the measured regime calibration (pure)", () => {
  test("below 120 months the calibration abstains (null)", () => {
    expect(GRM.calibrateRegimeModel(Array.from({ length: 119 }, () => 1))).toBeNull();
    expect(GRM.calibrateRegimeModel([])).toBeNull();
  });

  test("a clean 3-regime synthetic history calibrates: state months counted, transitions row-stochastic, pace shrunk toward the anchor", () => {

    const rets: number[] = [
      ...Array.from({ length: 100 }, () => 3),
      ...Array.from({ length: 80 }, () => 0.5),
      ...Array.from({ length: 60 }, () => -2),
    ];
    const c = GRM.calibrateRegimeModel(rets);
    expect(c).not.toBeNull();
    expect(c!.monthsUsed).toBe(240);
    expect(c!.stateMonths.BULL).toBeGreaterThan(0);
    expect(c!.stateMonths.BEAR).toBeGreaterThan(0);

    for (const from of ["BULL", "SIDEWAYS", "BEAR"] as const) {
      const row = c!.model.transition[from];
      const sum = row.BULL + row.SIDEWAYS + row.BEAR;
      expect(sum).toBeCloseTo(1, 3);
      expect(row.BULL).toBeGreaterThanOrEqual(0);
      expect(row.BEAR).toBeLessThanOrEqual(1);
    }

    expect(c!.model.pacePct.BULL).toBeGreaterThan(25);
    expect(c!.model.pacePct.BULL).toBeLessThan(36);
    expect(c!.note).toContain("EB-shrunk");
    expect(c!.note).toContain("Laplace");
  });

  test("the literature model export matches the pre-H1 hardcoded values (byte-identical anchor)", () => {
    expect(GRM.GOAL_REGIME_LITERATURE_MODEL.pacePct).toEqual({ BULL: 25, SIDEWAYS: 9, BEAR: -18 });
    expect(GRM.GOAL_REGIME_LITERATURE_MODEL.volPct).toEqual({ BULL: 16, SIDEWAYS: 10, BEAR: 22 });
    expect(GRM.GOAL_REGIME_LITERATURE_MODEL.transition.BULL).toEqual({ BULL: 0.8, SIDEWAYS: 0.15, BEAR: 0.05 });
  });
});

describe("Wave H3 + H4 — the cash sleeve + the tax layers (mocked db)", () => {
  test("computeCorpus reconciles the profile's cashNow into corpusWithCash", async () => {
    const GS_PATH = require.resolve("../../src/lib/goal-service");
    const GS = await import(GS_PATH + "?iso=wave-h-gs-test");
    const v = await GS.computeCorpus();
    expect(v.cashNow).toBe(250000);

    expect(v.corpus).toBeNull();
    expect(v.corpusWithCash).toBe(250000);
  });

  test("computeGoalTaxLayers: the three drags + the named note (assumptions pinned)", async () => {
    const GS_PATH = require.resolve("../../src/lib/goal-service");
    const GS = await import(GS_PATH + "?iso=wave-h-gs-test2");
    const layers = await GS.computeGoalTaxLayers(
      { sleeveSatellitePct: 50, taxSlabPct: 30 },
      { corpus: 10_000_000, dividends: 300_000, invested: 8_000_000 },
    );
    expect(layers).not.toBeNull();

    expect(layers!.dividendTaxDragPct).toBeCloseTo(0.9, 2);

    expect(layers!.rebalanceDragPct).toBeCloseTo(0.375, 2);

    expect(layers!.swingStcgDragPct).toBeCloseTo(0.6, 2);
    expect(layers!.totalDragPct).toBeCloseTo(1.875, 2);
    expect(layers!.note).toContain("ESTIMATES");
    expect(layers!.note).toContain("never silently folded");

    const noDiv = await GS.computeGoalTaxLayers(
      { sleeveSatellitePct: 50, taxSlabPct: 30 },
      { corpus: 10_000_000, dividends: null, invested: 8_000_000 },
    );
    expect(noDiv!.dividendTaxDragPct).toBeNull();
    expect(noDiv!.totalDragPct).toBeCloseTo(0.975, 2);
  });
});
