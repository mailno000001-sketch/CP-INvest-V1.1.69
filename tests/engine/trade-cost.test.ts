import { describe, expect, test } from "bun:test";
import { tradeCostBreakdown, costDragOnCagrPct, roundTripRatePct } from "../../src/lib/engine/trade-cost";

describe("trade-cost — the price tag on every suggestion", () => {
  test("the D14 hand-derivation on ₹1,00,000", () => {
    expect(roundTripRatePct()).toBeCloseTo(0.393, 3);
    const bd = tradeCostBreakdown(100000)!;
    expect(bd.buyCostRupees).toBeCloseTo(154.02, 1);
    expect(bd.sellCostRupees).toBeCloseTo(239.02, 1);
    expect(bd.roundTripCostRupees).toBeCloseTo(393.04, 1);
    expect(bd.note).toContain("STT");
  });

  test("the CAGR drag over holding periods", () => {
    expect(costDragOnCagrPct(100000, 1)).toBeCloseTo(-0.393, 2);
    expect(costDragOnCagrPct(100000, 4)).toBeCloseTo(-0.0983, 3);
    expect(costDragOnCagrPct(100000, 40)).toBeCloseTo(-0.0098, 3);
    expect(costDragOnCagrPct(100000, 2.5)).toBeNull();
    expect(tradeCostBreakdown(0)).toBeNull();
  });
});
