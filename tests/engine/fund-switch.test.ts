import { describe, expect, test } from "bun:test";
import { fundSwitchMath } from "../../src/lib/engine/fund-switch";

describe("fund-switch — the price the brochure never shows", () => {
  test("inside the exemption: a free switch is ahead immediately", () => {
    const r = fundSwitchMath({ currentValueRupees: 300000, costRupees: 250000, holdingMonths: 30, currentExpensePct: 1.2, targetExpensePct: 0.4, expectedReturnDeltaPct: 0, exitLoadPct: 0, todayKey: "2026-10-21", ltcgHeadroomRupees: 125000 });
    expect(r.taxRupees).toBe(0);
    expect(r.switchingCostRupees).toBe(0);
    expect(r.annualBenefitPct).toBeCloseTo(0.8, 2);
    expect(r.breakEvenYears).toBe(1);
  });

  test("beyond the exemption: the ₹26,875 cost breaks even at year 12 (hand-derived)", () => {
    const r = fundSwitchMath({ currentValueRupees: 500000, costRupees: 200000, holdingMonths: 40, currentExpensePct: 1.0, targetExpensePct: 0.5, expectedReturnDeltaPct: 0, exitLoadPct: 1, todayKey: "2026-10-21", ltcgHeadroomRupees: 125000 });
    expect(r.taxableLtcgRupees).toBe(175000);
    expect(r.taxRupees).toBeCloseTo(21875, 0);
    expect(r.switchingCostRupees).toBeCloseTo(26875, 0);
    expect(r.cumulativeNet[0]!.netRupees).toBeCloseTo(-24509.38, 0);
    expect(r.breakEvenYears).toBe(12);
  });

  test("short-term: 20% on the whole gain, no exemption", () => {
    const r = fundSwitchMath({ currentValueRupees: 120000, costRupees: 100000, holdingMonths: 6, currentExpensePct: 0.8, targetExpensePct: 0.4, expectedReturnDeltaPct: 0, exitLoadPct: 0, todayKey: "2026-10-21" });
    expect(r.isLongTerm).toBe(false);
    expect(r.taxRupees).toBeCloseTo(4000, 0);
  });

  test("the never-catches-up case is null, honestly", () => {
    const r = fundSwitchMath({ currentValueRupees: 1000000, costRupees: 100000, holdingMonths: 60, currentExpensePct: 1.0, targetExpensePct: 0.98, expectedReturnDeltaPct: 0, exitLoadPct: 0, todayKey: "2026-10-21" });
    expect(r.breakEvenYears).toBeNull();
    expect(r.notes.some((n) => n.includes("never catches up"))).toBe(true);
    expect(fundSwitchMath({ currentValueRupees: 0, costRupees: 0, holdingMonths: 12, currentExpensePct: 1, targetExpensePct: 0.5, expectedReturnDeltaPct: 0, exitLoadPct: 0 }).usable).toBe(false);
  });
});
