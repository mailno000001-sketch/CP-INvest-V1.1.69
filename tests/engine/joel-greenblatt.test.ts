import { describe, expect, test } from "bun:test";
import { joelGreenblattRules, GREENBLATT_MCAP_FLOOR_CR, GREENBLATT_ROC_FLOOR_PCT } from "../../src/lib/engine/joel-greenblatt";
import { GREENBLATT_CANON, MASTERS_CANON_COUNTS } from "../../src/lib/engine/masters-canon";
import type { RuleFacts } from "../../src/lib/engine/rules/facts";
import type { YearlyFinancials } from "../../src/lib/engine/types";

function fy(over: Partial<YearlyFinancials> = {}): YearlyFinancials {
  return {
    fiscalYear: "FY2025", year: 2025, revenue: 100, ebitda: 39, ebit: 90, otherIncome: 0, exceptionalItems: 0,
    interestExpense: 3, tax: 4, pat: 20, eps: 2, cfo: 24, capex: 5, fcf: 19, equity: 100, totalDebt: 100, cash: 50,
    shares: 10, receivables: 12, inventory: 8, goodwill: 0, currentAssets: 80, currentLiabilities: 30,
    totalAssets: 260, grossProfit: 40, grossBlock: 300, accumulatedDepreciation: 120, fixedAssets: 180,
    dividendPerShare: 1, ...over,
  };
}

function facts(over: Partial<RuleFacts> = {}): RuleFacts {
  return {
    financial: false, utilityLike: false, periodLabel: "FY2015–FY2025", latestLabel: "FY2025", yearsCount: 11,
    latest: fy(), prev: fy({ fiscalYear: "FY2024", year: 2024 }),
    marketCapCr: 850, price: 85,
    earningsYieldPct: 10, roaPct: 25, pe: 20, sectorMedianPe: 25,
    marginalRoicPct: 30, epsCagr3y: 15,
    ...over,
  } as RuleFacts;
}

describe("joel-greenblatt — the Magic Formula measured rows (the owner's 2026-12-02 order)", () => {
  const r = joelGreenblattRules(facts(), { gsec10yPct: 7 });

  test("4 measured checks citing the canon's own LT ids", () => {
    expect(r.checks.map((c) => c.id)).toEqual(["LT-FORMULA-11", "LT-FORMULA-05", "LT-FORMULA-06", "LT-FORMULA-08"]);
    expect(r.excluded).toBe(false);
  });

  test("earnings yield = EBIT ÷ (mcap + debt − cash): 90 ÷ (850+100−50) = 900 ⇒ 10.00%", () => {
    expect(r.earningsYieldPct).toBeCloseTo(10, 6);
  });

  test("return on capital = EBIT ÷ (NWC + NFA): NWC = 80−50−30 = 0, NFA 180 ⇒ 90÷180 ⇒ 50.00%", () => {
    expect(r.returnOnCapitalPct).toBeCloseTo(50, 6);
  });

  test("all legs pass vs the live G-sec hurdle and the India cost-of-capital anchor ⇒ score 100, BUY ZONE", () => {
    expect(r.score).toBe(100);
    expect(r.verdict).toBe("MAGIC FORMULA BUY ZONE (100/100)");
    expect(r.verdictKind).toBe("good");
  });

  test("the below-hurdle dossier: EY 2% < G-sec 7% and ROC 10% < 15% ⇒ only the gates row passes ⇒ score 25, OUTSIDE", () => {
    const f = joelGreenblattRules(facts({ latest: fy({ ebit: 18 }) }), { gsec10yPct: 7 });
    expect(f.earningsYieldPct).toBeCloseTo(2, 6);
    expect(f.returnOnCapitalPct).toBeCloseTo(10, 6);
    expect(f.score).toBe(25);
    expect(f.verdict).toBe("OUTSIDE THE MAGIC FORMULA (25/100)");
    expect(f.verdictKind).toBe("bad");
  });

  test("the app anchors are the labelled constants: ₹100 Cr liquidity floor, 15% cost-of-capital ROC bar", () => {
    expect(GREENBLATT_MCAP_FLOOR_CR).toBe(100);
    expect(GREENBLATT_ROC_FLOOR_PCT).toBe(15);
  });

  test("the combined read demands BOTH legs measurable (a one-legged rank is never a rank)", () => {
    const eyPassRocFail = joelGreenblattRules(facts({ latest: fy({ ebit: 90, fixedAssets: 5000 }) }), { gsec10yPct: 7 });
    expect(eyPassRocFail.returnOnCapitalPct).toBeCloseTo(1.8, 6);
    expect(eyPassRocFail.checks.find((c) => c.id === "LT-FORMULA-08")?.pass).toBe(false);
    const noGsec = joelGreenblattRules(facts());
    expect(noGsec.checks.find((c) => c.id === "LT-FORMULA-08")?.pass).toBeNull();
  });
});

describe("joel-greenblatt — the screen-gate exclusions (LT-FORMULA-11)", () => {
  test("a financial company is EXCLUDED before any leg: score null, zero checks, EXCLUDED verdict", () => {
    const r = joelGreenblattRules(facts({ financial: true }), { gsec10yPct: 7 });
    expect(r.excluded).toBe(true);
    expect(r.checks).toHaveLength(0);
    expect(r.score).toBeNull();
    expect(r.verdict).toContain("EXCLUDED BY THE SCREEN GATES");
    expect(r.verdict).toContain("financial company");
    expect(r.verdictKind).toBe("neutral");
  });

  test("a utility-like company is EXCLUDED before any leg (the sector-hint gate from the facts builder)", () => {
    const r = joelGreenblattRules(facts({ utilityLike: true }), { gsec10yPct: 7 });
    expect(r.excluded).toBe(true);
    expect(r.score).toBeNull();
    expect(r.verdict).toContain("EXCLUDED BY THE SCREEN GATES");
  });

  test("the market-cap liquidity floor: at/below ₹100 Cr fails the gates row, above passes", () => {
    const below = joelGreenblattRules(facts({ marketCapCr: 100 }), { gsec10yPct: 7 });
    expect(below.checks.find((c) => c.id === "LT-FORMULA-11")?.pass).toBe(false);
    const above = joelGreenblattRules(facts({ marketCapCr: 101 }), { gsec10yPct: 7 });
    expect(above.checks.find((c) => c.id === "LT-FORMULA-11")?.pass).toBe(true);
  });
});

describe("joel-greenblatt — the honest abstentions", () => {
  test("no live G-sec yield ⇒ the earnings-yield and combined legs abstain (ROC still measures); applicable 2 < minApplicable 3 ⇒ score null", () => {
    const r = joelGreenblattRules(facts());
    expect(r.earningsYieldPct).not.toBeNull();
    expect(r.checks.find((c) => c.id === "LT-FORMULA-05")?.pass).toBeNull();
    expect(r.checks.find((c) => c.id === "LT-FORMULA-08")?.pass).toBeNull();
    expect(r.checks.find((c) => c.id === "LT-FORMULA-06")?.pass).toBe(true);
    expect(r.applicable).toBe(2);
    expect(r.score).toBeNull();
    expect(r.verdict).toBe("GREENBLATT VERDICT: INSUFFICIENT DATA (the Magic Formula legs abstain — never guessed)");
    expect(r.verdictKind).toBe("neutral");
  });

  test("no latest row ⇒ every leg abstains: applicable 0, score null", () => {
    const r = joelGreenblattRules(
      facts({ yearsCount: 0, latest: null, prev: null, marketCapCr: null, price: null, earningsYieldPct: null, roaPct: null, pe: null, sectorMedianPe: null, marginalRoicPct: null, epsCagr3y: null })
    );
    expect(r.checks).toHaveLength(4);
    expect(r.applicable).toBe(0);
    expect(r.score).toBeNull();
    expect(r.verdictKind).toBe("neutral");
    expect(r.principles).toHaveLength(375);
  });

  test("missing fixed assets ⇒ the return-on-capital leg abstains (missing ≠ zero, never guessed)", () => {
    const r = joelGreenblattRules(facts({ latest: fy({ fixedAssets: null as unknown as number }) }), { gsec10yPct: 7 });
    expect(r.returnOnCapitalPct).toBeNull();
    expect(r.checks.find((c) => c.id === "LT-FORMULA-06")?.pass).toBeNull();
  });
});

describe("joel-greenblatt — the 375-item ST+LT canon coverage law", () => {
  const r = joelGreenblattRules(facts());

  test("375 principles — the complete ST+LT slice of the two Joel Greenblatt JSONs, exactly once each", () => {
    expect(r.principles).toHaveLength(375);
    expect(MASTERS_CANON_COUNTS["joel-greenblatt"].total).toBe(375);
    expect(MASTERS_CANON_COUNTS["joel-greenblatt"].ST).toBe(366);
    expect(MASTERS_CANON_COUNTS["joel-greenblatt"].LT).toBe(9);
  });

  test("the principles carry the JSONs' verbatim ids: 19 ST rules + 10 ST formulas + 7 ST strategies + 330 GB three-book items + 9 LT Magic Formula items", () => {
    const ids = r.principles.map((p) => p.id);
    const expected = [
      ...Array.from({ length: 19 }, (_, i) => `ST-RULE-${String(i + 1).padStart(2, "0")}`),
      ...Array.from({ length: 10 }, (_, i) => `ST-FORMULA-${String(i + 1).padStart(2, "0")}`),
      ...Array.from({ length: 7 }, (_, i) => `ST-STRATEGY-${String(i + 1).padStart(2, "0")}`),
      "LT-FORMULA-05", "LT-FORMULA-06", "LT-FORMULA-07", "LT-FORMULA-08", "LT-FORMULA-11",
      "LT-STRATEGY-01", "LT-STRATEGY-02", "LT-STRATEGY-03", "LT-STRATEGY-04",
      ...Array.from({ length: 330 }, (_, i) => `GB-${String(i + 1).padStart(3, "0")}`),
    ];
    expect(ids).toEqual(expected);
    expect(new Set(ids).size).toBe(375);
  });

  test("every principle cites one of the two uploaded JSONs and carries a real text", () => {
    for (const pr of r.principles) {
      expect(pr.text.length).toBeGreaterThan(15);
      expect(
        pr.source.includes("Joel Greenblatt AI_Structured.json") ||
          pr.source.includes("JOEL GREENBLATT SHORT TERM INVEST AI.json"),
      ).toBe(true);
    }
  });

  test("the measured rows all cite LT-formula canon ids present in the canon (measured and displayed, never dropped)", () => {
    const canonIds = new Set(GREENBLATT_CANON.map((p) => p.id));
    for (const c of r.checks) {
      expect(c.id.startsWith("LT-FORMULA-")).toBe(true);
      expect(canonIds.has(c.id)).toBe(true);
    }
  });
});

describe("joel-greenblatt — determinism", () => {
  test("two runs produce byte-identical results (the canon slice is filtered, never mutated)", () => {
    const a = joelGreenblattRules(facts(), { gsec10yPct: 7 });
    const b = joelGreenblattRules(facts(), { gsec10yPct: 7 });
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
  });

  test("mutating one result's principles never leaks into the next run or the canon itself", () => {
    const a = joelGreenblattRules(facts());
    a.principles[0]!.text = "mutated";
    const b = joelGreenblattRules(facts());
    expect(b.principles[0]!.text).not.toBe("mutated");
    expect(GREENBLATT_CANON[0]!.text).not.toBe("mutated");
  });
});
