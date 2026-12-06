import { describe, expect, test } from "bun:test";
import { intelligentInvestorScore } from "../../src/lib/engine/ii-score";
import type { ValuationAssessment, ValuationMultiple } from "../../src/lib/engine/types";
import {
  compounder,
  compounderProfile,
  bankYears,
  bankProfile,
  lossMakerYears,
  fy,
  profile,
} from "./fixtures";

function valuation(over: {
  mos?: number | null;
  multiples?: ValuationMultiple[];
  verdict?: ValuationAssessment["verdict"];
} = {}): ValuationAssessment {
  return {
    multiples: over.multiples ?? [],
    intrinsicValuePerShare: null,
    intrinsicValuePerShareRange: null,
    marginOfSafetyPct: over.mos ?? null,
    method: "test",
    assumptions: [],
    industryNotes: "test",
    verdict: over.verdict ?? "Cannot assess",
    why: "test",
  };
}

const EXPECTED_KEYS = [
  "financial-strength",
  "earnings-stability",
  "balance-sheet-quality",
  "cash-generation",
  "valuation",
  "dividend-history",
];

describe("intelligentInvestorScore — structure & invariants", () => {
  const r = intelligentInvestorScore(
    compounderProfile(),
    compounder(),
    valuation({ mos: 20, multiples: [{ name: "P/E", value: 25 }, { name: "FCF yield", value: 5 }] }),
  );

  test("six documented components in weight order", () => {
    expect(r.components.map((c) => c.key)).toEqual(EXPECTED_KEYS);
    expect(r.components.find((c) => c.key === "financial-strength")?.max).toBe(25);
    expect(r.components.find((c) => c.key === "earnings-stability")?.max).toBe(20);
    expect(r.components.find((c) => c.key === "balance-sheet-quality")?.max).toBe(10);
    expect(r.components.find((c) => c.key === "cash-generation")?.max).toBe(15);
    expect(r.components.find((c) => c.key === "valuation")?.max).toBe(20);
    expect(r.components.find((c) => c.key === "dividend-history")?.max).toBe(10);
  });
  test("full data → applicable max is exactly 100 and components never exceed their max", () => {
    const applicableMax = r.components.reduce((s, c) => s + c.max, 0);
    expect(applicableMax).toBe(100);
    for (const c of r.components) {
      expect(c.score).toBeGreaterThanOrEqual(0);
      expect(c.score).toBeLessThanOrEqual(c.max);
      expect(c.evidence.length).toBeGreaterThan(0);
      expect(c.why.length).toBeGreaterThan(0);
    }
  });
  test("total = round(raw / applicableMax × 100) and grade matches the documented ladder", () => {
    const raw = r.components.reduce((s, c) => s + c.score, 0);
    const applicableMax = r.components.reduce((s, c) => s + c.max, 0);
    expect(r.total).toBe(Math.round((raw / applicableMax) * 100));
    const expectedGrade =
      r.total >= 85 ? "Excellent" : r.total >= 70 ? "Good" : r.total >= 55 ? "Average" : r.total >= 40 ? "Weak" : "Poor";
    expect(r.grade).toBe(expectedGrade);
  });
  test("summary names the strongest and weakest pillar and is not a buy/sell signal", () => {
    expect(r.summary).toContain("Strongest pillar:");
    expect(r.summary).toContain("Weakest:");
    expect(r.summary).toContain("not a buy signal");
  });
});

describe("intelligentInvestorScore — the quality compounder grades high", () => {
  test("clean compounder with a fair price lands in Good/Excellent", () => {
    const r = intelligentInvestorScore(
      compounderProfile(),
      compounder(),
      valuation({ mos: 20, multiples: [{ name: "P/E", value: 25 }, { name: "FCF yield", value: 5 }], verdict: "Reasonably valued" }),
    );
    expect(r.total).toBeGreaterThanOrEqual(75);
    expect(["Good", "Excellent"]).toContain(r.grade);
    expect(r.missingData).toHaveLength(0);
  });
  test("same business at a silly price loses the valuation pillar", () => {
    const rich = intelligentInvestorScore(
      compounderProfile(),
      compounder(),
      valuation({ mos: -40, multiples: [{ name: "P/E", value: 90 }, { name: "FCF yield", value: 1 }], verdict: "Richly valued" }),
    );
    const fair = intelligentInvestorScore(
      compounderProfile(),
      compounder(),
      valuation({ mos: 20, multiples: [{ name: "P/E", value: 25 }, { name: "FCF yield", value: 5 }], verdict: "Reasonably valued" }),
    );
    const richVal = rich.components.find((c) => c.key === "valuation")!;
    const fairVal = fair.components.find((c) => c.key === "valuation")!;
    expect(richVal.score).toBeLessThan(fairVal.score);
    expect(rich.total).toBeLessThan(fair.total);
    expect(richVal.why).toContain("negative margin of safety");
  });
});

describe("intelligentInvestorScore — financial-company adjustment", () => {
  const r = intelligentInvestorScore(
    bankProfile(),
    bankYears(),
    valuation({ mos: 10, multiples: [{ name: "P/B", value: 2.0 }], verdict: "Reasonably valued" }),
  );

  test("banks: financial strength judged on ROE + book compounding, not coverage ratios", () => {
    const fs = r.components.find((c) => c.key === "financial-strength")!;
    expect(fs.max).toBe(25);
    expect(fs.why).toContain("return on equity");
    expect(fs.evidence.join(" ")).toContain("ROE");
    expect(fs.evidence.join(" ")).toContain("Net worth CAGR");

    expect(fs.evidence.join(" ")).not.toContain("Interest coverage");
  });
  test("banks: cash generation shrinks to 8 max (FCF not meaningful — payout capacity instead)", () => {
    const cg = r.components.find((c) => c.key === "cash-generation")!;
    expect(cg.max).toBe(8);
    expect(cg.why).toContain("not meaningful for lenders");
    expect(cg.missing).toContain("FCF (not meaningful for financials)");
  });
  test("banks: valuation pillar scores P/B, not P/E or FCF yield", () => {
    const val = r.components.find((c) => c.key === "valuation")!;
    expect(val.evidence.join(" ")).toContain("P/B");
    expect(val.why).toContain("price-to-book");
    expect(val.max).toBe(20);
  });
  test("bank with full data still ends within 0–100 with a valid grade", () => {
    expect(r.total).toBeGreaterThanOrEqual(0);
    expect(r.total).toBeLessThanOrEqual(100);
    expect(["Excellent", "Good", "Average", "Weak", "Poor"]).toContain(r.grade);
  });
});

describe("intelligentInvestorScore — dividend weight redistribution", () => {
  test("non-payer: dividend max collapses to 0 and is explained (growth companies not penalised)", () => {
    const noDiv = compounder({ payoutPct: 0 });
    const r = intelligentInvestorScore(
      compounderProfile(),
      noDiv,
      valuation({ mos: 20, multiples: [{ name: "P/E", value: 25 }, { name: "FCF yield", value: 5 }] }),
    );
    const div = r.components.find((c) => c.key === "dividend-history")!;
    expect(div.max).toBe(0);
    expect(div.score).toBe(0);
    expect(div.why).toContain("redistributed");

    const applicableMax = r.components.reduce((s, c) => s + c.max, 0);
    expect(applicableMax).toBe(90);
  });
  test("compounder with rising dividends earns full dividend marks", () => {
    const r = intelligentInvestorScore(
      compounderProfile(),
      compounder(),
      valuation({ mos: 20, multiples: [{ name: "P/E", value: 25 }, { name: "FCF yield", value: 5 }] }),
    );
    const div = r.components.find((c) => c.key === "dividend-history")!;
    expect(div.score).toBe(10);
  });
});

describe("intelligentInvestorScore — weakness & missing data", () => {
  test("loss-maker grades Weak/Poor with explanatory evidence", () => {
    const r = intelligentInvestorScore(
      profile(),
      lossMakerYears(),
      valuation({ mos: -60, multiples: [{ name: "P/E", value: null }] }),
    );
    expect(["Weak", "Poor"]).toContain(r.grade);
    expect(r.total).toBeLessThan(40);
    const fs = r.components.find((c) => c.key === "financial-strength")!;
    expect(fs.why).toContain("Interest coverage below 2");
    expect(fs.why).toContain("Debt exceeds equity");
  });
  test("all-null data: nothing fabricated, missing inputs listed, score still 0–100", () => {
    const r = intelligentInvestorScore(profile(), [fy(), fy(), fy(), fy(), fy(), fy()], valuation());
    expect(r.total).toBeGreaterThanOrEqual(0);
    expect(r.total).toBeLessThanOrEqual(100);
    expect(r.missingData.length).toBeGreaterThan(3);
    expect(r.missingData.join(" ")).toContain("Interest coverage");
    expect(r.missingData.join(" ")).toContain("CFO/PAT");

    const val = r.components.find((c) => c.key === "valuation")!;
    expect(val.score).toBe(0);

    const es = r.components.find((c) => c.key === "earnings-stability")!;
    expect(es.missing).toContain("EPS growth history (short record)");
  });
  test("empty financials never crash the scorer", () => {
    expect(() => intelligentInvestorScore(profile(), [], valuation())).not.toThrow();
  });
});
