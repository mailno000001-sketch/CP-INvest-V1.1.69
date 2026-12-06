import { describe, expect, test } from "bun:test";
import { goalRegimeMc, type GoalRegimeModel } from "../../src/lib/engine/goal-regime-mc";

const model = (over: Partial<GoalRegimeModel> = {}): GoalRegimeModel => ({
  pacePct: { BULL: 30, SIDEWAYS: 10, BEAR: -15 },
  volPct: { BULL: 16, SIDEWAYS: 10, BEAR: 22 },
  transition: {
    BULL: { BULL: 0.8, SIDEWAYS: 0.15, BEAR: 0.05 },
    SIDEWAYS: { BULL: 0.25, SIDEWAYS: 0.55, BEAR: 0.2 },
    BEAR: { BULL: 0.15, SIDEWAYS: 0.35, BEAR: 0.5 },
  },
  ...over,
});

const input = (over: Record<string, unknown> = {}) => ({
  startCapital: 500000,
  monthlySip: 10000,
  stepUpPct: 10,
  horizonYears: 20,
  targetCorpus: 5e7,
  model: model(),
  paths: 2000,
  seed: 7,
  ...over,
}) as Parameters<typeof goalRegimeMc>[0];

describe("goalRegimeMc — the Sankalp regime walk", () => {
  test("deterministic per (seed, input): identical calls → identical results", () => {
    const a = goalRegimeMc(input())!;
    const b = goalRegimeMc(input())!;
    expect(a).toEqual(b);
  });

  test("different seeds → the same distribution within Monte-Carlo tolerance", () => {
    const a = goalRegimeMc(input({ seed: 1 }))!;
    const b = goalRegimeMc(input({ seed: 99 }))!;
    expect(Math.abs(a.pGoalPct - b.pGoalPct)).toBeLessThanOrEqual(6);
  });

  test("the occupancy shares sum to 100% and land in [0, 100]", () => {
    const r = goalRegimeMc(input())!;
    const sum = r.occupancyPct.BULL + r.occupancyPct.SIDEWAYS + r.occupancyPct.BEAR;
    expect(Math.abs(sum - 100)).toBeLessThanOrEqual(0.2);
    for (const v of Object.values(r.occupancyPct)) {
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThanOrEqual(100);
    }
  });

  test("a BEAR-absorbing chain (P[BEAR→BEAR]=1) → P(goal) collapses to 0 and the corpus compounds DOWN (far below everything invested)", () => {
    const bear = model({ transition: { BULL: { BULL: 0, SIDEWAYS: 0, BEAR: 1 }, SIDEWAYS: { BULL: 0, SIDEWAYS: 0, BEAR: 1 }, BEAR: { BULL: 0, SIDEWAYS: 0, BEAR: 1 } } });
    const r = goalRegimeMc(input({ model: bear }))!;
    expect(r.pGoalPct).toBe(0);

    expect(r.p90Corpus).toBeLessThan(8_000_000);
    expect(r.p90Corpus).toBeGreaterThan(0);
  });

  test("a BULL-absorbing chain → P(goal) near 1 (the monotone sanity rail)", () => {
    const bull = model({ pacePct: { BULL: 30, SIDEWAYS: 30, BEAR: 30 }, transition: { BULL: { BULL: 1, SIDEWAYS: 0, BEAR: 0 }, SIDEWAYS: { BULL: 1, SIDEWAYS: 0, BEAR: 0 }, BEAR: { BULL: 1, SIDEWAYS: 0, BEAR: 0 } } });
    const r = goalRegimeMc(input({ model: bull, targetCorpus: 2e7 }))!;
    expect(r.pGoalPct).toBeGreaterThan(95);
  });

  test("the quantiles order p10 ≤ p50 ≤ p90 (the order-statistic law)", () => {
    const r = goalRegimeMc(input())!;
    expect(r.p10Corpus).toBeLessThanOrEqual(r.p50Corpus);
    expect(r.p50Corpus).toBeLessThanOrEqual(r.p90Corpus);
  });

  test("null-honest: degenerate inputs never produce a fabricated probability", () => {
    expect(goalRegimeMc(input({ horizonYears: 0 }))).toBeNull();
    expect(goalRegimeMc(input({ targetCorpus: -5 }))).toBeNull();
    expect(goalRegimeMc(input({ model: model({ transition: { BULL: { BULL: 0.5, SIDEWAYS: 0.2, BEAR: 0.1 }, SIDEWAYS: { BULL: 0.3, SIDEWAYS: 0.4, BEAR: 0.3 }, BEAR: { BULL: 0.2, SIDEWAYS: 0.3, BEAR: 0.5 } } }) }))).toBeNull();
    expect(goalRegimeMc(input({ model: model({ volPct: { BULL: -5, SIDEWAYS: 10, BEAR: 22 } }) }))).toBeNull();
  });

  test("the paths floor: a sub-floor request silently uses the documented default (2,000), never a thin decoration", () => {
    const r = goalRegimeMc(input({ paths: 5 }))!;
    expect(r.paths).toBe(2000);
  });

  test("NaN-tail guard: an extreme-vol BEAR whose raw draws cross −100%/yr stays FINITE — quantiles ordered, p10 ≥ 0, p90 > 0, never NaN", () => {

    const extreme = model({
      pacePct: { BULL: 25, SIDEWAYS: 9, BEAR: -45 },
      volPct: { BULL: 16, SIDEWAYS: 10, BEAR: 150 },
    });
    const r = goalRegimeMc(input({ model: extreme, horizonYears: 40 }))!;
    expect(Number.isFinite(r.pGoalPct)).toBe(true);
    expect(Number.isFinite(r.p10Corpus)).toBe(true);
    expect(Number.isFinite(r.p50Corpus)).toBe(true);
    expect(Number.isFinite(r.p90Corpus)).toBe(true);
    expect(r.p10Corpus).toBeGreaterThanOrEqual(0);
    expect(r.p10Corpus).toBeLessThanOrEqual(r.p50Corpus);
    expect(r.p50Corpus).toBeLessThanOrEqual(r.p90Corpus);
    expect(r.p90Corpus).toBeGreaterThan(0);

    expect(goalRegimeMc(input({ model: extreme, horizonYears: 40 }))).toEqual(r);
  });

  test("null-honest (NaN-tail fix): a state pace ≤ −100%/yr is degenerate model input → null (the goal-math rate convention)", () => {
    expect(goalRegimeMc(input({ model: model({ pacePct: { BULL: 30, SIDEWAYS: 10, BEAR: -120 } }) }))).toBeNull();
    expect(goalRegimeMc(input({ model: model({ pacePct: { BULL: -100, SIDEWAYS: 10, BEAR: -15 } }) }))).toBeNull();
  });
});
