import { describe, expect, test } from "bun:test";
import { taxRegimeFor, buildTaxLotLedger, harvestPlan, fyLabelOf, type TaxLot } from "../../src/lib/engine/indian-tax";

describe("indian-tax — the law as data + the harvest", () => {
  test("the versioned table picks the regime by SALE DATE (the boundary hand-checked)", () => {
    expect(taxRegimeFor("2026-10-21").ltcgPct).toBe(12.5);
    expect(taxRegimeFor("2023-05-10").ltcgPct).toBe(10);
    expect(taxRegimeFor("2024-07-23").ltcgPct).toBe(12.5);
    expect(taxRegimeFor("2024-07-22").ltcgPct).toBe(10);
    expect(taxRegimeFor("2026-10-21").ltcgExemptionPerFY).toBe(125000);
  });

  test("the FY labels (April–March, both edges)", () => {
    expect(fyLabelOf("2026-10-21")).toBe("FY2026-27");
    expect(fyLabelOf("2026-01-15")).toBe("FY2025-26");
    expect(fyLabelOf("2026-03-31")).toBe("FY2025-26");
    expect(fyLabelOf("2026-04-01")).toBe("FY2026-27");
  });

  test("the lot ledger: classification + unrealized gains + honest nulls", () => {
    const ledger = buildTaxLotLedger(
      [
        { ticker: "OLD", quantity: 100, purchasePrice: 100, purchaseDateKey: "2024-06-01", currentPrice: 200 },
        { ticker: "NEW", quantity: 50, purchasePrice: 200, purchaseDateKey: "2026-06-01", currentPrice: 300 },
        { ticker: "NOPRICE", quantity: 10, purchasePrice: 50, purchaseDateKey: "2020-01-01", currentPrice: null },
        { ticker: "JUNKQTY", quantity: 0, purchasePrice: 100, purchaseDateKey: "2020-01-01", currentPrice: 100 },
      ],
      new Date("2026-10-21T10:00:00Z"),
    );
    expect(ledger).toHaveLength(3);
    const old = ledger.find((l) => l.ticker === "OLD")!;
    expect(old.isLongTerm).toBe(true);
    expect(old.unrealizedGainRupees).toBe(10000);
    expect(ledger.find((l) => l.ticker === "NEW")!.isLongTerm).toBe(false);
    expect(ledger.find((l) => l.ticker === "NOPRICE")!.unrealizedGainRupees).toBeNull();
  });

  test("the harvest: greedy largest-that-fits, re-bought, cost-subtracted (hand-derived)", () => {
    const mkLot = (ticker: string, gain: number, value: number): TaxLot => ({
      ticker, quantity: 1, costRupees: value - gain, purchaseDateKey: "2020-01-01",
      currentPrice: value, currentValueRupees: value, unrealizedGainRupees: gain,
      holdingMonths: 80, isLongTerm: true,
    });
    const plan = harvestPlan([mkLot("A", 60000, 200000), mkLot("B", 50000, 180000), mkLot("C", 40000, 150000)], { todayKey: "2026-10-21" });
    expect(plan.usable).toBe(true);
    expect(plan.steps.map((s) => s.ticker)).toEqual(["A", "B"]);
    expect(plan.realizedGainRupees).toBe(110000);
    expect(plan.taxSavedRupees).toBe(13750);
    expect(plan.roundTripCostRupees).toBeCloseTo(1493.57, 0);
    expect(plan.netSavingRupees).toBeCloseTo(12256.43, 0);
    expect(plan.notes.some((n) => n.includes("re-bought"))).toBe(true);

    expect(harvestPlan([mkLot("A", 60000, 200000)], { todayKey: "2026-10-21", alreadyRealizedLtcgRupees: 125000 }).usable).toBe(false);
    const partial = harvestPlan([mkLot("A", 60000, 200000)], { todayKey: "2026-10-21", alreadyRealizedLtcgRupees: 100000 });
    expect(partial.usable).toBe(false);
    expect(partial.reason).toContain("partial-lot");

    expect(harvestPlan([{ ...mkLot("S", 5000, 20000), isLongTerm: false }], { todayKey: "2026-10-21" }).usable).toBe(false);
  });
});
