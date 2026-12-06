import { describe, expect, test } from "bun:test";
import {
  advCapacity,
  afterTaxCagrPct,
  geometricOverlay,
  goalFitForStock,
  goalFitSelfTest,
  paceBandFor,
  probAtOrAbovePct,
  survivorPoints,
  GOAL_FIT_BAND_PP,
  ADV_POSITION_SHARE_PCT,
  ADV_OK_MONTHS,
  SANKALP_LTCG_PCT,
  type StoredMcDistribution,
} from "../../src/lib/engine/goal-fit";

describe("goal-fit — the Sankalp Wave-2 engine (mission-ranked universe)", () => {
  const mc: StoredMcDistribution = {
    baseAnnualPct: 20,
    p10AnnualPct: -5,
    p50AnnualPct: 12,
    p90AnnualPct: 48,
    lossProbPct: 40,
    prob15Pct: 44,
    prob25Pct: 26,
    prob43Pct: 9,
    horizonMonths: 12,
  };

  test("the self-test passes inside the suite too (37 hand-derived checks)", () => {
    const r = goalFitSelfTest();
    expect(r.allPass).toBe(true);
    expect(r.failed).toBe(0);
    expect(r.checks.length).toBe(37);
  });

  test("the contract constants are the plan's own numbers", () => {
    expect(GOAL_FIT_BAND_PP).toBe(4);
    expect(ADV_POSITION_SHARE_PCT).toBe(5);
    expect(ADV_OK_MONTHS).toBe(12);
    expect(SANKALP_LTCG_PCT).toBe(12.5);
  });

  test("survivor points: both families merged, sorted, monotone", () => {
    const pts = survivorPoints(mc);
    expect(pts.map((p) => [p.x, p.p])).toEqual([
      [-5, 90],
      [0, 60],
      [12, 50],
      [15, 44],
      [25, 26],
      [43, 9],
      [48, 9],
    ]);
  });

  test("near-duplicate x keeps the PERCENTILE point (definitional)", () => {

    const twin: StoredMcDistribution = { ...mc, p50AnnualPct: 15 };
    const pts = survivorPoints(twin);
    const at15 = pts.filter((p) => Math.abs(p.x - 15) < 0.05);
    expect(at15).toHaveLength(1);
    expect(at15[0]!.p).toBe(50);
  });

  test("P(≥ pace): stored point exact, midpoint interpolated, edges clamped + flagged", () => {
    expect(probAtOrAbovePct(mc, 12)).toEqual({ pct: 50, interpolated: false });

    expect(probAtOrAbovePct(mc, 20)).toEqual({ pct: 35, interpolated: false });

    expect(probAtOrAbovePct(mc, 50)).toEqual({ pct: 9, interpolated: true });

    expect(probAtOrAbovePct(mc, -10)).toEqual({ pct: 100, interpolated: true });

    expect(probAtOrAbovePct(mc, 500)?.pct).toBeGreaterThanOrEqual(0);
    expect(probAtOrAbovePct(mc, 500)?.pct).toBeLessThanOrEqual(100);
  });

  test("fewer than 2 stored points → honest null (nothing to interpolate)", () => {
    const lone: StoredMcDistribution = {
      ...mc,
      p10AnnualPct: null,
      p50AnnualPct: null,
      p90AnnualPct: null,
      lossProbPct: null,
      prob25Pct: null,
      prob43Pct: null,
    };
    expect(probAtOrAbovePct(lone, 20)).toBeNull();
  });

  test("the five-rung ladder with inclusive inner boundaries", () => {
    expect(paceBandFor(12, 21.26)).toBe("WELL_BELOW");
    expect(paceBandFor(15, 21.26)).toBe("BELOW");
    expect(paceBandFor(17.26, 21.26)).toBe("IN_BAND");
    expect(paceBandFor(21.26, 21.26)).toBe("IN_BAND");
    expect(paceBandFor(25.26, 21.26)).toBe("IN_BAND");
    expect(paceBandFor(27, 21.26)).toBe("ABOVE");
    expect(paceBandFor(32, 21.26)).toBe("WELL_ABOVE");
  });

  test("the geometric overlay: p50 is the compound pace, drag = base − p50", () => {
    expect(geometricOverlay(mc)).toEqual({ geometricAnnualPct: 12, varianceDragPct: 8 });
    expect(geometricOverlay({ ...mc, p50AnnualPct: null })).toEqual({ geometricAnnualPct: null, varianceDragPct: null });

    const skew = geometricOverlay({ ...mc, p50AnnualPct: 23 });
    expect(skew.varianceDragPct).toBe(-3);
  });

  test("after-tax CAGR: the LTCG ladder, hand-derived", () => {
    expect(afterTaxCagrPct(20, 1)).toBeCloseTo(17.5, 2);
    expect(afterTaxCagrPct(20, 40)).toBeCloseTo(19.6, 1);
    expect(afterTaxCagrPct(12, 40)).toBeCloseTo(11.63, 2);
  });

  test("after-tax: losses carry no set-off; 0% tax is the identity; refusals", () => {
    expect(afterTaxCagrPct(-10, 5)).toBeCloseTo(-10, 6);
    expect(afterTaxCagrPct(20, 40, 0)).toBeCloseTo(20, 6);
    expect(afterTaxCagrPct(20, 0)).toBeNull();
    expect(afterTaxCagrPct(20, 2.5)).toBeNull();
    expect(afterTaxCagrPct(Number.NaN, 5)).toBeNull();
  });

  test("ADV capacity: the exact ₹ math and the four flags", () => {
    const ok = advCapacity({ avgVolumeShares: 1_000_000, price: 500, monthlySip: 10_000 });
    expect(ok.advRupees).toBe(5e8);
    expect(ok.maxPositionRupees).toBe(2.5e7);
    expect(ok.sipMonthsAbsorbable).toBe(2500);
    expect(ok.flag).toBe("OK");
    expect(advCapacity({ avgVolumeShares: 1_000_000, price: 500, monthlySip: 4_166_666.6667 }).flag).toBe("TIGHT");
    expect(advCapacity({ avgVolumeShares: 1_000_000, price: 500, monthlySip: 3e7 }).flag).toBe("ILLIQUID");
    expect(advCapacity({ avgVolumeShares: null, price: 500, monthlySip: 10_000 }).flag).toBe("UNKNOWN");
    expect(advCapacity({ avgVolumeShares: 1e6, price: null, monthlySip: 10_000 }).flag).toBe("UNKNOWN");
    expect(advCapacity({ avgVolumeShares: 1e6, price: 500, monthlySip: null }).flag).toBe("UNKNOWN");
  });

  test("the integrated fit against the goal (required 21.26%/yr)", () => {
    const fit = goalFitForStock({
      mc,
      requiredPacePct: 21.26,
      monthlySip: 10_000,
      avgVolumeShares: 1_000_000,
      price: 500,
      holdingYears: 40,
    });
    expect(fit.usable).toBe(true);
    expect(fit.probPacePct).toBeCloseTo(32.7, 1);
    expect(fit.probPaceMethod).toBe("survivor-interp");
    expect(fit.paceBand).toBe("WELL_BELOW");
    expect(fit.inPaceBand).toBe(false);
    expect(fit.paceEstimatePct).toBe(12);
    expect(fit.paceEstimateBasis).toBe("geometric (p50)");
    expect(fit.varianceDragPct).toBe(8);
    expect(fit.lossProbPct).toBe(40);
    expect(fit.afterTaxAnnualPct).toBeCloseTo(11.63, 1);
    expect(fit.capacity.flag).toBe("OK");
    expect(fit.notes.length).toBeGreaterThanOrEqual(3);
  });

  test("honest abstentions: no MC, no required pace, non-integer horizon", () => {
    const noMc = goalFitForStock({ mc: null, requiredPacePct: 21.26, monthlySip: 10_000, avgVolumeShares: 1e6, price: 500, holdingYears: 40 });
    expect(noMc.usable).toBe(false);
    expect(noMc.reason).toContain("no stored Monte-Carlo distribution");

    const noPace = goalFitForStock({ mc, requiredPacePct: null, monthlySip: 10_000, avgVolumeShares: 1e6, price: 500, holdingYears: 40 });
    expect(noPace.usable).toBe(false);
    expect(noPace.reason).toContain("required pace");

    const frac = goalFitForStock({ mc, requiredPacePct: 21.26, monthlySip: 10_000, avgVolumeShares: 1e6, price: 500, holdingYears: 39.5 });
    expect(frac.usable).toBe(true);
    expect(frac.afterTaxAnnualPct).toBeNull();
  });

  test("the base-drift fallback when p50 is absent (labelled, never silent)", () => {
    const noP50 = goalFitForStock({ mc: { ...mc, p50AnnualPct: null }, requiredPacePct: 21.26, monthlySip: 10_000, avgVolumeShares: 1e6, price: 500, holdingYears: 40 });
    expect(noP50.usable).toBe(true);
    expect(noP50.paceEstimatePct).toBe(20);
    expect(noP50.paceEstimateBasis).toBe("base drift");
    expect(noP50.varianceDragPct).toBeNull();
  });
});
