import { describe, expect, test } from "bun:test";
import { spearman, buildPillarEvidence, buildAutopsy } from "../../src/lib/engine/pillar-evidence";

describe("pillar-evidence — the ratchet's evidence layer", () => {
  test("Spearman: monotone, reversed, ties, constant, thin", () => {
    expect(spearman([1, 2, 3, 4, 5], [10, 20, 30, 40, 50])).toBeCloseTo(1, 3);
    expect(spearman([1, 2, 3, 4, 5], [50, 40, 30, 20, 10])).toBeCloseTo(-1, 3);
    expect(spearman([1, 1, 2], [1, 2, 3])).toBeCloseTo(0.866, 2);
    expect(spearman([1, 2, 3, 4], [7, 7, 7, 7])).toBe(0);
    expect(spearman([1, 2], [1, 2])).toBeNull();
  });

  test("the evidence table: strong categories survive, noise is labelled noise", () => {
    const rows: Array<{ category: string; passPct: number | null; forwardReturnPct: number | null }> = [];
    for (let i = 0; i < 12; i++) {
      rows.push({ category: "valuation", passPct: i * 5, forwardReturnPct: i * 2 });
      rows.push({ category: "momentum", passPct: i * 5, forwardReturnPct: i % 2 === 0 ? 10 : -10 });
    }
    const ev = buildPillarEvidence(rows);
    const valuation = ev.rows.find((r) => r.category === "valuation")!;
    const momentum = ev.rows.find((r) => r.category === "momentum")!;
    expect(valuation.ic).toBeCloseTo(1, 2);
    expect(valuation.significant).toBe(true);
    expect(momentum.significant).toBe(false);
    expect(ev.significantCount).toBe(1);
    expect(ev.pillars.some((p) => p.pillar === "valuation" && p.significant === 1)).toBe(true);
    expect(ev.note).toContain("1 of 2");
  });

  test("thin categories abstain; the autopsy histogram names the dominant cause", () => {
    const thin = buildPillarEvidence([{ category: "coffee-can", passPct: 50, forwardReturnPct: 5 }]);
    expect(thin.rows[0]!.ic).toBeNull();
    expect(thin.rows[0]!.label).toContain("1 paired");
    const autopsy = buildAutopsy([{ cause: "EARNINGS_MISS" }, { cause: "EARNINGS_MISS" }, { cause: "MULTIPLE_DERATE" }, { cause: "" }]);
    expect(autopsy.dominantCause).toBe("EARNINGS_MISS");
    expect(autopsy.byCause[0]!.sharePct).toBeCloseTo(50, 1);
    expect(autopsy.note).toContain("growth/quality");
  });
});
