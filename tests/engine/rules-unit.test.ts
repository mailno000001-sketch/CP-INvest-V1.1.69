import { describe, expect, test } from "bun:test";
import type {
  RuleResult,
  RuleStatus,
  CategoryPass,
  CoffeeCanResult,
  HardGateReport,
} from "../../src/lib/engine/types";

import {
  rule as buildRule,
  numericRule,
  fmtX,
  fmtPct,
  fmtCr,
  fmtRs,
  fmtN,
  fmtYears,
} from "../../src/lib/engine/rules/helpers";

import {
  RULE_ENGINE_VERSION,
  DEFAULT_RULE_CONFIG,
  withRuleConfigOverrides,
} from "../../src/lib/engine/rules/config";

import { buildRuleFacts, resolveSectorEngine, latestWith, type RuleFacts, type QuarterlyEpsWindow } from "../../src/lib/engine/rules/facts";

import { saurabhMukherjeaTwinFilterRules, saurabhMukherjeaTwinFilterGroup } from "../../src/lib/engine/rules/saurabh-mukherjea-rules";
import { compounderRules, compounderGroup } from "../../src/lib/engine/rules/compounder-rules";
import { financialStrengthRules, financialStrengthGroup } from "../../src/lib/engine/rules/financial-strength";
import { earningsQualityRules, earningsQualityGroup } from "../../src/lib/engine/rules/earnings-quality";
import { profitabilityRules, profitabilityGroup } from "../../src/lib/engine/rules/profitability";
import { growthRules, growthGroup } from "../../src/lib/engine/rules/growth";
import { valuationRules, valuationGroup } from "../../src/lib/engine/rules/valuation";
import { managementRules, managementGroup } from "../../src/lib/engine/rules/management";
import { competitiveAdvantageRules, competitiveAdvantageGroup } from "../../src/lib/engine/rules/competitive-advantage";
import { cashFlowRules, cashFlowGroup } from "../../src/lib/engine/rules/cash-flow";
import { marginOfSafetyRules, marginOfSafetyGroup, type MosFacts } from "../../src/lib/engine/rules/margin-of-safety-rules";
import { riskRules, riskGroup } from "../../src/lib/engine/rules/risk-rules";
import { sectorRulesFor, bankRules, nbfcRules, insuranceRules, manufacturingRules, itRules, consumerRules } from "../../src/lib/engine/rules/sector-rules";
import { assessHardGates } from "../../src/lib/engine/rules/hard-gates";
import { buildThesisBreakers } from "../../src/lib/engine/rules/thesis-breakers";
import { assessValuationStage } from "../../src/lib/engine/rules/valuation-stage";
import { buildCompoundingTest, EPS_CAGRS, TERMINAL_PES, REVENUE_CAGRS } from "../../src/lib/engine/rules/compounding-test";
import { resolveStrictModes, buildRanker, type RankerFacts } from "../../src/lib/engine/rules/ranker";

import { compounder, compounderProfile, bankYears, bankProfile, lossMakerYears, gapperYears, profile, fy, approx, makeFacts } from "./fixtures";
import { saurabhMukherjeaTest } from "../../src/lib/engine/saurabh-mukherjea";

const makeFats = makeFacts;

function rr(ruleId: string, status: RuleStatus): RuleResult {
  return buildRule({
    ruleId,
    ruleName: `synthetic ${ruleId}`,
    engine: "Test Engine",
    formula: "synthetic",
    inputs: ["input"],
    threshold: "t",
    actual: "a",
    status,
    reason: "synthetic reason",
    dataPeriod: "FY2015–FY2025",
  });
}

const byId = (rules: RuleResult[], id: string): RuleResult => {
  const r = rules.find((x) => x.ruleId === id);
  if (!r) throw new Error(`rule ${id} not found`);
  return r;
};

describe("helpers — numericRule & formatters", () => {
  const base = {
    ruleId: "T-1",
    ruleName: "test rule",
    engine: "Test",
    formula: "a ÷ b",
    inputs: ["a", "b"],
    format: fmtX,
    reasonPass: () => "pass",
    reasonFail: () => "fail",
    dataPeriod: "FY2025",
  };

  test("min bound is inclusive at the threshold (≥)", () => {
    const r = numericRule({ ...base, bound: "min", threshold: 2, actualValue: 2 });
    expect(r.status).toBe("PASS");
    expect(r.actual).toBe("2.00×");
    expect(r.threshold).toBe("≥ 2.00×");
    expect(r.thresholdValue).toBe(2);
    expect(r.actualValue).toBe(2);
  });

  test("max bound is inclusive at the threshold (≤)", () => {
    const r = numericRule({ ...base, bound: "max", threshold: 2, actualValue: 2 });
    expect(r.status).toBe("PASS");
    expect(r.threshold).toBe("≤ 2.00×");
  });

  test("values just outside the bound fail on either side", () => {
    expect(numericRule({ ...base, bound: "min", threshold: 2, actualValue: 1.999 }).status).toBe("FAIL");
    expect(numericRule({ ...base, bound: "max", threshold: 2, actualValue: 2.001 }).status).toBe("FAIL");
  });

  test("null actual ⇒ DATA UNAVAILABLE with the documented wording", () => {
    const r = numericRule({ ...base, bound: "min", threshold: 2, actualValue: null });
    expect(r.status).toBe("DATA UNAVAILABLE");
    expect(r.actual).toBe("Data unavailable");
    expect(r.reason).toContain("not evaluated rather than guessed");

    expect(r.threshold).toBe("≥ 2.00×");
    expect(r.thresholdValue).toBe(2);
  });

  test("NaN actual ⇒ DATA UNAVAILABLE (never a fabricated comparison)", () => {
    expect(numericRule({ ...base, bound: "min", threshold: 2, actualValue: Number.NaN }).status).toBe("DATA UNAVAILABLE");
  });

  test("notApplicable ⇒ NOT APPLICABLE with stated exclusion", () => {
    const r = numericRule({
      ...base, bound: "min", threshold: 2, actualValue: 5,
      notApplicable: true,
      reasonNa: "not meaningful for lenders",
    });
    expect(r.status).toBe("NOT APPLICABLE");
    expect(r.actual).toBe("—");
    expect(r.reason).toBe("not meaningful for lenders");

    const d = numericRule({ ...base, bound: "min", threshold: 2, actualValue: 5, notApplicable: true });
    expect(d.reason).toContain("documented exclusion");
  });

  test("rule() fills the optional numeric fields with null defaults", () => {
    const r = buildRule({
      ruleId: "X", ruleName: "x", engine: "e", formula: "f", inputs: ["i"],
      threshold: "t", actual: "a", status: "PASS", reason: "r", dataPeriod: "P",
    });
    expect(r.thresholdValue).toBeNull();
    expect(r.actualValue).toBeNull();
    expect(r.dataSource).toContain("FinancialYear rows");
  });

  test("formatters are deterministic and null-safe", () => {
    expect(fmtX(2.5)).toBe("2.50×");
    expect(fmtX(null)).toBe("—");
    expect(fmtPct(12.34)).toBe("12.3%");
    expect(fmtPct(null)).toBe("—");
    expect(fmtCr(4148.6)).toBe("₹4,149 cr");
    expect(fmtCr(null)).toBe("—");
    expect(fmtRs(34.44)).toBe("₹34.4");
    expect(fmtRs(null)).toBe("—");
    expect(fmtN(3)).toBe("3");
    expect(fmtN(undefined)).toBe("—");
    expect(fmtYears(2.5)).toBe("2.5 yrs");
    expect(fmtYears(null)).toBe("—");
  });
});

describe("config — versioned thresholds & overrides", () => {
  test("RULE_ENGINE_VERSION is the documented v2.6.0 set (the whitelist rewire: the Graham rule families removed, the categories re-lettered A–K)", () => {

    expect(RULE_ENGINE_VERSION).toBe("2.6.1");
  });

  test("defaults carry the documented Coffee-Can numbers (the printed repository standards)", () => {
    expect(DEFAULT_RULE_CONFIG.profitability.minRoaPctLender).toBe(1);
    expect(DEFAULT_RULE_CONFIG.bank.minRoaPct).toBe(1);

    expect(DEFAULT_RULE_CONFIG.valuationStage.disagreementSpread).toBe(4);
    expect(DEFAULT_RULE_CONFIG.coffeeCan.minRevenueGrowthPct).toBe(10);
    expect(DEFAULT_RULE_CONFIG.coffeeCan.minRocePct).toBe(15);
    expect(DEFAULT_RULE_CONFIG.coffeeCan.nearPassYears).toBe(7);
    expect(DEFAULT_RULE_CONFIG.marginOfSafety.gsecYieldPct).toBe(7.1);
    expect(DEFAULT_RULE_CONFIG.valuationStage.cheapNetVote).toBe(4);
  });

  test("no overrides returns the exact defaults object", () => {
    expect(withRuleConfigOverrides()).toBe(DEFAULT_RULE_CONFIG);
    expect(withRuleConfigOverrides(undefined)).toBe(DEFAULT_RULE_CONFIG);
  });

  test("deep-merge changes only the overridden leaf", () => {
    const cfg = withRuleConfigOverrides({ coffeeCan: { minRocePct: 18 } });
    expect(cfg.coffeeCan.minRocePct).toBe(18);
    expect(cfg.coffeeCan.minRevenueGrowthPct).toBe(10);
    expect(cfg.financialStrength).toEqual(DEFAULT_RULE_CONFIG.financialStrength);
  });

  test("wrong-typed and foreign override values are ignored (deterministic)", () => {
    const cfg = withRuleConfigOverrides({
      coffeeCan: { minRocePct: "eighteen" },
      unknownFamily: { x: 1 },
    });
    expect(cfg.coffeeCan.minRocePct).toBe(15);
    expect((cfg as unknown as Record<string, unknown>).unknownFamily).toBeUndefined();
  });

  test("arrays are replaced, not merged", () => {
    const cfg = withRuleConfigOverrides({ growthPotential: { governmentLinkedSectors: ["Railways"] } });
    expect(cfg.growthPotential.governmentLinkedSectors).toEqual(["Railways"]);
  });
});

describe("facts — resolveSectorEngine (§6 mapping)", () => {
  test("financial companies resolve by industry", () => {
    expect(resolveSectorEngine(profile({ companyType: "financial", industry: "Private Sector Bank" })).key).toBe("bank");
    expect(resolveSectorEngine(profile({ companyType: "financial", industry: "NBFC" })).key).toBe("nbfc");
    expect(resolveSectorEngine(profile({ companyType: "financial", industry: "Life Insurance" })).key).toBe("insurance");
    expect(resolveSectorEngine(profile({ companyType: "financial", industry: "Asset Management" })).key).toBe("nbfc");
  });
  test("industrials resolve by sector", () => {
    expect(resolveSectorEngine(profile({ sector: "Information Technology" })).key).toBe("it");
    expect(resolveSectorEngine(profile({ sector: "Consumer Staples" })).key).toBe("consumer");
    expect(resolveSectorEngine(profile({ sector: "Materials" })).key).toBe("manufacturing");
    expect(resolveSectorEngine(profile({ sector: "Energy" })).key).toBe("manufacturing");
  });
});

describe("facts — buildRuleFacts on fixtures", () => {

  test("forwardPe: consensus ctx flows into facts; absent ctx stays honestly null", () => {
    const noCtx = buildRuleFacts(bankProfile(), bankYears());
    expect(noCtx.forwardPe).toBeNull();
    const withCtx = buildRuleFacts(bankProfile(), bankYears(), undefined, { forwardPe: 18.4, targetMeanPrice: 610, numAnalysts: 12 });
    expect(withCtx.forwardPe).toBeCloseTo(18.4, 9);
  });

  test("bank facts: financial flag, ROE lens, bank metrics, null industrial metrics", () => {
    const f = buildRuleFacts(bankProfile(), bankYears());
    const rows = bankYears();
    const L = rows[rows.length - 1];
    const P = rows[rows.length - 2];
    expect(f.financial).toBe(true);
    expect(f.periodLabel).toBe("FY2015–FY2025");
    expect(f.latestLabel).toBe("FY2025");

    expect(approx(f.roePct, (L.pat! / ((L.equity! + P.equity!) / 2)) * 100, 0.01)).toBe(true);
    expect(approx(f.roaPct, (L.pat! / L.totalAssets!) * 100, 0.01)).toBe(true);

    expect(approx(f.loanGrowth5yPct, ((L.loanBook! / rows[5].loanBook!) ** (1 / 5) - 1) * 100, 0.05)).toBe(true);
    expect(approx(f.depositGrowth5yPct, ((L.deposits! / rows[5].deposits!) ** (1 / 5) - 1) * 100, 0.05)).toBe(true);
    expect(f.loanBookCr).toBe(L.loanBook ?? null);
    expect(f.gnpaPct).toBe(1.5);
    expect(f.gnpaTrendPp).toBe(0);
    expect(f.crarMin5y).toBe(16);

    expect(f.evEbitda).toBeNull();
    expect(f.ebitdaMarginAvg10y).toBeNull();
    expect(f.debtToEquity).toBeNull();
  });

  test("lender '3Y-ago' GNPA and 1Y loan growth resolve by FISCAL YEAR, not row index (v4.16.8)", () => {

    const gapped = [
      fy({ fiscalYear: "FY2021", year: 2021, gnpaPct: 4, loanBook: 100 }),
      fy({ fiscalYear: "FY2022", year: 2022, gnpaPct: 3, loanBook: 110 }),
      fy({ fiscalYear: "FY2023", year: 2023, gnpaPct: 2, loanBook: 121 }),
      fy({ fiscalYear: "FY2025", year: 2025, gnpaPct: 1, loanBook: 146.41 }),
    ];
    const f = buildRuleFacts(bankProfile(), gapped);
    expect(f.gnpaPct).toBe(1);
    expect(f.gnpa3yAgo).toBe(3);
    expect(f.gnpaTrendPp).toBe(-2);

    expect(f.loanGrowth1yPct).toBeNull();

    const contig = [
      fy({ fiscalYear: "FY2024", year: 2024, gnpaPct: 2.5, loanBook: 100 }),
      fy({ fiscalYear: "FY2025", year: 2025, gnpaPct: 1, loanBook: 110 }),
      fy({ fiscalYear: "FY2026", year: 2026, gnpaPct: 1.5, loanBook: 121 }),
      fy({ fiscalYear: "FY2027", year: 2027, gnpaPct: 1.2, loanBook: 133.1 }),
    ];
    const c = buildRuleFacts(bankProfile(), contig);
    expect(c.gnpa3yAgo).toBe(2.5);
    expect(approx(c.loanGrowth1yPct, 10, 0.01)).toBe(true);
  });

  test("missing FY(latest − 3) row ⇒ gnpa3yAgo null-honest, trend withheld (v4.16.8)", () => {

    const rows = [
      fy({ fiscalYear: "FY2021", year: 2021, gnpaPct: 4 }),
      fy({ fiscalYear: "FY2023", year: 2023, gnpaPct: 2 }),
      fy({ fiscalYear: "FY2024", year: 2024, gnpaPct: 1.8 }),
      fy({ fiscalYear: "FY2025", year: 2025, gnpaPct: 1.5 }),
    ];
    const f = buildRuleFacts(bankProfile(), rows);
    expect(f.gnpa3yAgo).toBeNull();
    expect(f.gnpaTrendPp).toBeNull();
  });

  test("gapper facts: sparse CAGRs refuse instead of extrapolating", () => {
    const f = buildRuleFacts(profile(), gapperYears());
    expect(f.yearsCount).toBe(5);
    expect(f.periodLabel).toBe("FY2021–FY2025");
    expect(f.revenueCagr10y).toBeNull();
    expect(f.epsCagr10y).toBeNull();
    expect(f.patCagr10y).toBeNull();
    expect(f.currentRatio).toBeNull();
    expect(f.marketCapCr).toBe(5000);

    expect(approx(f.revenueGrowthConsistencyPct, 100, 0.01)).toBe(true);

    expect(f.dividendYearsPaid).toBe(2);
    expect(f.dividendYearsTotal).toBe(5);
  });

  test("compounder facts: industrial ROE is computed (PAT ÷ average equity)", () => {
    const rows = compounder();
    const f = buildRuleFacts(compounderProfile(), rows);
    const L = rows[rows.length - 1];
    const P = rows[rows.length - 2];
    expect(f.financial).toBe(false);
    expect(approx(f.roePct, (L.pat! / ((L.equity! + P.equity!) / 2)) * 100, 0.01)).toBe(true);
    expect(approx(f.rocePct, (L.ebit! / ((L.equity! + 20 + P.equity! + 20) / 2)) * 100, 0.02)).toBe(true);
    expect(f.lossYears).toBe(0);
    expect(f.dividendYearsPaid).toBe(11);
    expect(f.moatScore).toBe(6);
    expect(f.promoterPledgeLatest).toBe(0);
  });

  test("empty record: yearsCount 0, latest null, everything numeric null", () => {
    const f = buildRuleFacts(profile(), []);
    expect(f.yearsCount).toBe(0);
    expect(f.latest).toBeNull();
    expect(f.prev).toBeNull();
    expect(f.periodLabel).toBe("—");
    expect(f.latestLabel).toBe("—");
    expect(f.pe).toBeNull();
    expect(f.dividendYearsTotal).toBe(0);
  });

  test("latestWith re-export: latest row carrying a non-null field", () => {
    expect(latestWith(gapperYears(), "ebitda")?.fiscalYear).toBe("FY2025");
    expect(latestWith(gapperYears(), "cfo")?.fiscalYear).toBe("FY2025");
    expect(latestWith(gapperYears(), "revenue")?.fiscalYear).toBe("FY2025");
    expect(latestWith([fy(), fy()], "revenue")).toBeUndefined();
  });
});

describe("saurabh-mukherjea-rules — wrapper integrity", () => {
  test("per-year rows mirror saurabhMukherjeaTest results 1:1", () => {
    const cc = saurabhMukherjeaTwinFilterRules(compounderProfile(), compounder(), saurabhMukherjeaTest(compounderProfile(), compounder()), DEFAULT_RULE_CONFIG.coffeeCan);
    const yearRows = cc.filter((r) => r.ruleId.startsWith("CC-20"));
    expect(yearRows).toHaveLength(11);
    expect(byId(cc, "CC-2015").status).toBe("DATA UNAVAILABLE");
    expect(byId(cc, "CC-2015").reason).toContain("First year");
    for (const y of yearRows.slice(1)) {
      expect(y.status).toBe("PASS");
      expect(y.actual).toContain("Growth 15.0%");
      expect(y.threshold).toBe("Growth ≥ 10.0% AND ROCE ≥ 15.0%");
    }
  });

  test("summary rows are informational (NOT APPLICABLE) and honest about the verdict basis", () => {
    const cc = saurabhMukherjeaTest(compounderProfile(), compounder());
    const rules = saurabhMukherjeaTwinFilterRules(compounderProfile(), compounder(), cc, DEFAULT_RULE_CONFIG.coffeeCan);
    expect(byId(rules, "CC-S1").status).toBe("NOT APPLICABLE");
    expect(byId(rules, "CC-S1").actual).toContain("10 passed · 0 failed · 1 not testable");
    expect(byId(rules, "CC-S1").reason).toContain("SAURABH MUKHERJEA QUALIFIED");
    expect(byId(rules, "CC-S2").reason).toContain("never allows");
  });

  test("group verdict is exactly the coffee-can status; methodology is stated", () => {
    const cc = saurabhMukherjeaTest(compounderProfile(), compounder());
    const g = saurabhMukherjeaTwinFilterGroup(saurabhMukherjeaTwinFilterRules(compounderProfile(), compounder(), cc, DEFAULT_RULE_CONFIG.coffeeCan), cc, makeFacts());
    expect(g.key).toBe("coffee-can");
    expect(g.verdict).toBe("SAURABH MUKHERJEA PASS");
    expect(g.verdictKind).toBe("good");
    expect(g.methodology).toContain("Averages are never used for the verdict");
    expect(g.verdictWhy).toContain("10/10 testable years passed");
  });

  test("a gappy record yields DATA UNAVAILABLE year rows with the engine's notes", () => {
    const cc = saurabhMukherjeaTest(profile(), gapperYears());
    const rules = saurabhMukherjeaTwinFilterRules(profile(), gapperYears(), cc, DEFAULT_RULE_CONFIG.coffeeCan);
    const first = byId(rules, "CC-2021");
    expect(first.status).toBe("DATA UNAVAILABLE");
    expect(first.actual).toBe("Not testable");
    expect(first.reason).toContain("First year");
    const cc2022 = byId(rules, "CC-2022");
    expect(cc2022.status).toBe("DATA UNAVAILABLE");
    expect(cc2022.reason).toContain("Revenue not available");
  });
});

describe("compounding-test — 10Y scenario grid arithmetic", () => {
  test("grid constants are the documented 3 × 4 × 3 scenario sets", () => {
    expect(EPS_CAGRS).toEqual([10, 15, 20]);
    expect(TERMINAL_PES).toEqual([15, 20, 25, 30]);
    expect(REVENUE_CAGRS).toEqual([10, 15, 20]);
  });

  test("each cell: future EPS, future price, dividends-as-cash, total return, CAGR", () => {
    const f = makeFacts({ price: 100, latest: fy({ eps: 5, dividendPerShare: 2, revenue: 1000, shares: 10 }) });
    const t = buildCompoundingTest(f);
    expect(t.grid).toHaveLength(12);
    const cell = t.grid.find((c) => c.epsCagrPct === 10 && c.terminalPe === 15)!;
    const futureEps = 5 * 1.1 ** 10;
    const futurePrice = futureEps * 15;
    const finalValue = futurePrice + 2 * 10;
    expect(approx(cell.futureEps, Math.round(futureEps * 10) / 10, 0.001)).toBe(true);
    expect(approx(cell.futurePrice, Math.round(futurePrice * 10) / 10, 0.001)).toBe(true);
    expect(approx(cell.totalReturnX, Math.round((finalValue / 100) * 100) / 100, 0.001)).toBe(true);
    expect(approx(cell.priceCagrPct, Math.round((((finalValue / 100) ** 0.1 - 1) * 100) * 10) / 10, 0.01)).toBe(true);

    expect(t.dividendYieldPct).toBe(2);
    expect(t.note).toContain("SCENARIO ANALYSIS — NOT A PREDICTION");
  });

  test("cells abstain (all null) when EPS or price is unavailable", () => {
    const t = buildCompoundingTest(makeFacts({ price: null, latest: fy({ eps: null }) }));
    for (const c of t.grid) {
      expect(c.futureEps).toBeNull();
      expect(c.futurePrice).toBeNull();
      expect(c.totalReturnX).toBeNull();
    }
    expect(t.price).toBeNull();
    expect(t.eps).toBeNull();
  });

  test("revenue scenarios tie EPS paths to the net margin they imply", () => {
    const f = makeFacts({ latest: fy({ eps: 5, revenue: 1000, shares: 10 }) });
    const t = buildCompoundingTest(f);
    const g10 = t.revenueScenarios.find((s) => s.cagrPct === 10)!;
    expect(approx(g10.futureRevenue, Math.round(1000 * 1.1 ** 10), 0.001)).toBe(true);

    const margin = ((5 * 1.1 ** 10 * 10) / (1000 * 1.1 ** 10)) * 100;
    expect(approx(g10.impliedNetMarginAtEps["10"], Math.round(margin * 10) / 10, 0.01)).toBe(true);

    const g20 = t.revenueScenarios.find((s) => s.cagrPct === 20)!;
    expect(g20.impliedNetMarginAtEps["10"]!).toBeLessThan(g10.impliedNetMarginAtEps["10"]!);
  });
});

describe("hard-gates — each gate fires independently (risk config)", () => {
  const c = DEFAULT_RULE_CONFIG.risk;
  const clean = makeFacts({
    cfoPatAvg3y: 1, receivablesGrowthExcessPp: 0, otherIncomePctOfPbt: 5,
    debtToEquity: 0.5, netDebtToEbitda: 1, interestCoverage: 10, fcfNegativeYearsOf5: 0,
    promoterPledgeLatest: 0, relatedPartySharePct: 1, auditorQualification: null,
    epsDeclineStreakYears: 0, epsDepthRatio: 1,
  });

  test("a clean record triggers nothing; the effect says the gates WOULD have overridden", () => {
    const g = assessHardGates(clean, c);
    expect(g.anyTriggered).toBe(false);
    expect(g.triggeredCount).toBe(0);
    expect(g.gates).toHaveLength(5);
    expect(g.effect).toContain("No hard gate triggers");
    for (const gate of g.gates) {
      expect(gate.triggered).toBe(false);
      expect(gate.formula.length).toBeGreaterThan(10);
      expect(gate.evidence.length).toBeGreaterThan(0);
    }
  });

  test("gate 1 — severe accounting warning (CFO/PAT, receivables, other income)", () => {
    const g = assessHardGates(makeFacts({ ...clean, cfoPatAvg3y: 0.4 }), c);
    expect(g.gates.find((x) => x.key === "severe-accounting-warning")!.triggered).toBe(true);
    const g2 = assessHardGates(makeFacts({ ...clean, receivablesGrowthExcessPp: 16 }), c);
    expect(g2.gates.find((x) => x.key === "severe-accounting-warning")!.triggered).toBe(true);
    const g3 = assessHardGates(makeFats({ ...clean, otherIncomePctOfPbt: 26 }), c);
    expect(g3.gates.find((x) => x.key === "severe-accounting-warning")!.triggered).toBe(true);
  });

  test("gate 2 — unsustainable debt (D/E, net debt/EBITDA, interest coverage)", () => {
    for (const over of [{ debtToEquity: 2.6 }, { netDebtToEbitda: 5.1 }, { interestCoverage: 1.4 }]) {
      const g = assessHardGates(makeFacts({ ...clean, ...over }), c);
      expect(g.gates.find((x) => x.key === "unsustainable-debt")!.triggered).toBe(true);
    }
  });

  test("gate 2 lender branch — CRAR below the regulatory floor triggers; deposits are not 'debt'", () => {
    const bank = makeFats({ ...clean, financial: true, debtToEquity: 20, crarPct: 11 });
    const g = assessHardGates(bank, c);
    const debt = g.gates.find((x) => x.key === "unsustainable-debt")!;
    expect(debt.triggered).toBe(true);
    expect(debt.evidence.join(" ")).toContain("CRAR");
    expect(debt.evidence.join(" ")).toContain("not by D/E on deposits");

    const ok = assessHardGates(makeFacts({ ...clean, financial: true, debtToEquity: 20, crarPct: 16 }), c);
    expect(ok.gates.find((x) => x.key === "unsustainable-debt")!.triggered).toBe(false);
  });

  test("gate 3 — persistent negative cash flow (industrial only; lenders abstain)", () => {
    const g = assessHardGates(makeFacts({ ...clean, fcfNegativeYearsOf5: 4 }), c);
    expect(g.gates.find((x) => x.key === "persistent-negative-cash-flow")!.triggered).toBe(true);
    const lender = assessHardGates(makeFacts({ ...clean, financial: true, fcfNegativeYearsOf5: 5 }), c);
    const gate = lender.gates.find((x) => x.key === "persistent-negative-cash-flow")!;
    expect(gate.triggered).toBe(false);
    expect(gate.evidence.join(" ")).toContain("Lender");
  });

  test("gate 4 — governance (pledge, RPTs, qualified auditor)", () => {
    for (const over of [{ promoterPledgeLatest: 26 }, { relatedPartySharePct: 11 }, { auditorQualification: "emphasis of matter" }]) {
      const g = assessHardGates(makeFacts({ ...clean, ...over }), c);
      expect(g.gates.find((x) => x.key === "major-governance-warning")!.triggered).toBe(true);
    }
  });

  test("gate 5 — severe earnings deterioration needs BOTH streak and depth", () => {
    const det = (streak: number, depth: number | null) =>
      assessHardGates(makeFacts({ ...clean, epsDeclineStreakYears: streak, epsDepthRatio: depth }), c)
        .gates.find((x) => x.key === "severe-earnings-deterioration")!;
    expect(det(3, 0.5).triggered).toBe(true);
    expect(det(3, 0.9).triggered).toBe(false);
    expect(det(1, 0.5).triggered).toBe(false);
    expect(det(3, null).triggered).toBe(false);
  });

  test("the loss-maker fixture trips 3 gates and the effect explains the override", () => {
    const f = buildRuleFacts(profile(), lossMakerYears());
    const g = assessHardGates(f, c);
    expect(g.anyTriggered).toBe(true);
    expect(g.triggeredCount).toBe(3);
    expect(g.gates.filter((x) => x.triggered).map((x) => x.key)).toEqual([
      "unsustainable-debt",
      "persistent-negative-cash-flow",
      "major-governance-warning",
    ]);
    expect(g.effect).toContain("cannot be classified as an Exceptional Compounder");
  });
});

describe("financial-strength — rules & ladder", () => {
  const c = DEFAULT_RULE_CONFIG.financialStrength;
  const strong = makeFacts({
    currentRatio: 2, quickRatio: 1.2, debtToEquity: 0.4, netDebtToEbitda: 1,
    interestCoverage: 5, debtToFcfYears: 3, cfoToDebtYears: 0.5,
  });

  test("strong industrial balance sheet passes all seven tests ⇒ STRONG", () => {
    const g = financialStrengthGroup(financialStrengthRules(strong, c));
    expect(g.counts.passed).toBe(7);
    expect(g.verdict).toBe("STRONG");
  });

  test("every ratio has its documented bound", () => {
    const rules = financialStrengthRules(strong, c);
    expect(byId(rules, "FS-1").threshold).toBe("≥ 1.50×");
    expect(byId(rules, "FS-2").threshold).toBe("≥ 1.00×");
    expect(byId(rules, "FS-3").threshold).toBe("≤ 1.00×");
    expect(byId(rules, "FS-4").threshold).toBe("≤ 3.00×");
    expect(byId(rules, "FS-5").threshold).toBe("≥ 3.00×");
    expect(byId(rules, "FS-6").threshold).toBe("≤ 10.0 yrs");
    expect(byId(rules, "FS-7").threshold).toBe("≥ 20%");
  });

  test("≤2 failures ⇒ ADEQUATE; ≥3 ⇒ WEAK", () => {
    const two = financialStrengthGroup(financialStrengthRules(makeFacts({ ...strong, currentRatio: 1, quickRatio: 0.5 }), c));
    expect(two.verdict).toBe("ADEQUATE");
    const three = financialStrengthGroup(financialStrengthRules(makeFacts({ ...strong, currentRatio: 1, quickRatio: 0.5, debtToEquity: 2 }), c));
    expect(three.verdict).toBe("WEAK");
  });

  test("lender: all rules NOT APPLICABLE ⇒ NOT ASSESSABLE (FINANCIAL)", () => {
    const rules = financialStrengthRules(makeFacts({ financial: true }), c);
    expect(rules.every((r) => r.status === "NOT APPLICABLE")).toBe(true);
    const g = financialStrengthGroup(rules);
    expect(g.verdict).toBe("NOT ASSESSABLE (FINANCIAL)");
    expect(g.verdictWhy).toContain("capital adequacy");
  });

  test("≥3 DATA UNAVAILABLE also withholds the verdict", () => {
    const g = financialStrengthGroup(financialStrengthRules(makeFats({ currentRatio: 2, quickRatio: 1.2 }), c));
    expect(g.counts.dataUnavailable).toBe(5);
    expect(g.verdict).toBe("NOT ASSESSABLE (FINANCIAL)");
  });
});

describe("earnings-quality — rules & ladder", () => {
  const c = DEFAULT_RULE_CONFIG.earningsQuality;

  test("every threshold from the versioned config; boundary values pass", () => {
    const rules = earningsQualityRules(
      makeFacts({
        cfoPatAvg5y: 0.8, fcfPatAvg5y: 0.5, receivablesGrowthExcessPp: 5,
        inventoryGrowthExcessPp: 10, sharesCagr10y: 2, otherIncomePctOfPbt: 15, exceptionalPctOfPbt: 10,
      }),
      c,
    );

    for (const r of rules) expect(r.status).toBe("PASS");
  });

  test("each abnormal relationship fails its own rule", () => {
    const cases: [Partial<RuleFacts>, string][] = [
      [{ cfoPatAvg5y: 0.79 }, "EQ-1"],
      [{ fcfPatAvg5y: 0.49 }, "EQ-2"],
      [{ receivablesGrowthExcessPp: 5.1 }, "EQ-3"],
      [{ inventoryGrowthExcessPp: 10.1 }, "EQ-4"],
      [{ sharesCagr10y: 2.1 }, "EQ-5"],
      [{ otherIncomePctOfPbt: 15.1 }, "EQ-6"],
      [{ exceptionalPctOfPbt: 10.1 }, "EQ-7"],
    ];
    for (const [over, id] of cases) {
      const rules = earningsQualityRules(makeFacts(over), c);
      expect(byId(rules, id).status).toBe("FAIL");
    }
  });

  test("EQ-3 wording flags risk without accusing ('Requires Investigation')", () => {
    const rules = earningsQualityRules(makeFacts({ receivablesGrowthExcessPp: 12 }), c);
    expect(byId(rules, "EQ-3").reason).toContain("Requires Investigation");
  });

  test("lender exclusions: FCF/PAT, inventory, other-income rules abstain", () => {
    const rules = earningsQualityRules(makeFacts({ financial: true, cfoPatAvg5y: 1, sharesCagr10y: 0 }), c);
    expect(byId(rules, "EQ-2").status).toBe("NOT APPLICABLE");
    expect(byId(rules, "EQ-4").status).toBe("NOT APPLICABLE");
    expect(byId(rules, "EQ-6").status).toBe("NOT APPLICABLE");
  });

  test("verdict ladder: HIGH / ACCEPTABLE / LOW / NOT ASSESSABLE", () => {
    const allPass = [rr("E1", "PASS"), rr("E2", "PASS")];
    expect(earningsQualityGroup(allPass).verdict).toBe("HIGH");
    expect(earningsQualityGroup([rr("E1", "PASS"), rr("E2", "FAIL"), rr("E3", "FAIL")]).verdict).toBe("ACCEPTABLE");
    expect(earningsQualityGroup([rr("E1", "FAIL"), rr("E2", "FAIL"), rr("E3", "FAIL")]).verdict).toBe("LOW");
    expect(earningsQualityGroup([rr("E1", "DATA UNAVAILABLE"), rr("E2", "DATA UNAVAILABLE"), rr("E3", "DATA UNAVAILABLE"), rr("E4", "DATA UNAVAILABLE")]).verdict).toBe("NOT ASSESSABLE");
    expect(earningsQualityGroup([rr("E1", "NOT APPLICABLE")]).verdict).toBe("NOT ASSESSABLE");
  });
});

describe("profitability — rules & ladder", () => {
  const c = DEFAULT_RULE_CONFIG.profitability;

  test("return thresholds are inclusive at the config floors", () => {
    const rules = profitabilityRules(
      makeFacts({ roePct: 15, rocePct: 15, roicPct: 12, roaPct: 6, grossMarginPct: 55, grossMarginAvg10y: 55, ebitdaMarginPct: 25, ebitdaMarginAvg10y: 25, netMarginPct: 15, netMarginAvg10y: 15, fcfMarginPct: 9, fcfMarginAvg10y: 9, ebitMarginPct: 20 }),
      c,
    );
    expect(byId(rules, "PR-1").status).toBe("PASS");
    expect(byId(rules, "PR-2").status).toBe("PASS");
    expect(byId(rules, "PR-3").status).toBe("PASS");
    expect(byId(rules, "PR-4").status).toBe("PASS");

    expect(approx(byId(rules, "PR-5").actualValue, 1, 0.0001)).toBe(true);
    expect(byId(rules, "PR-5").status).toBe("PASS");
  });

  test("PR-4 states exactly what is computed (closing-assets ROA)", () => {
    const rules = profitabilityRules(makeFacts({ roaPct: 5 }), c);
    expect(byId(rules, "PR-4").formula).toBe("PAT ÷ total assets × 100");
    expect(byId(rules, "PR-4").status).toBe("FAIL");
  });

  test("margin erosion is measured against the company's own decade (not a sector norm)", () => {
    const rules = profitabilityRules(makeFacts({ grossMarginPct: 39, grossMarginAvg10y: 55 }), c);
    const pr5 = byId(rules, "PR-5");
    expect(approx(pr5.actualValue, 39 / 55, 0.0001)).toBe(true);
    expect(pr5.status).toBe("FAIL");
    expect(pr5.reason).toContain("margin erosion");
  });

  test("lender lens: ROIC and the EBITDA/FCF margin rules abstain; ROE/ROA apply", () => {
    const rules = profitabilityRules(makeFacts({ financial: true, roePct: 19, roaPct: 1.6, netMarginPct: 28, netMarginAvg10y: 28 }), c);
    expect(byId(rules, "PR-1").status).toBe("PASS");
    expect(byId(rules, "PR-3").status).toBe("NOT APPLICABLE");
    for (const id of ["PR-5", "PR-6", "PR-7", "PR-9"]) {
      expect(byId(rules, id).status).toBe("NOT APPLICABLE");
    }

    expect(byId(rules, "PR-4").status).toBe("PASS");
    expect(byId(rules, "PR-4").threshold).toBe("≥ 1.0%");
    expect(byId(rules, "PR-4").thresholdValue).toBe(1);
    expect(byId(rules, "PR-4").formula).toContain("lender lens");
  });

  test("FIX-A-1: PR-4's lender floor is inclusive at 1.0% and the industrial floor is untouched", () => {

    const atFloor = profitabilityRules(makeFacts({ financial: true, roaPct: 1 }), c);
    expect(byId(atFloor, "PR-4").status).toBe("PASS");

    const belowFloor = profitabilityRules(makeFacts({ financial: true, roaPct: 0.99 }), c);
    expect(byId(belowFloor, "PR-4").status).toBe("FAIL");
    expect(byId(belowFloor, "PR-4").reason).toContain("lender floor");

    const industrial = profitabilityRules(makeFacts({ financial: false, roaPct: 1.6 }), c);
    expect(byId(industrial, "PR-4").status).toBe("FAIL");
    expect(byId(industrial, "PR-4").threshold).toBe("≥ 6.0%");
    expect(byId(industrial, "PR-4").formula).toBe("PAT ÷ total assets × 100");
  });

  test("FIX-A-1: the Profitability group can reach STRONG for a lender (no vacuous PR-4 fail)", () => {

    const rules = profitabilityRules(
      makeFacts({ financial: true, roePct: 18, rocePct: 18, roaPct: 1.5, netMarginPct: 26, netMarginAvg10y: 26 }),
      c,
    );
    const g = profitabilityGroup(rules);
    expect(g.counts).toEqual({ passed: 4, failed: 0, notApplicable: 5, dataUnavailable: 0 });
    expect(g.verdict).toBe("STRONG");
  });

  test("verdict ladder: STRONG / ADEQUATE / WEAK / NOT ASSESSABLE", () => {
    expect(profitabilityGroup([rr("P1", "PASS")]).verdict).toBe("STRONG");
    expect(profitabilityGroup([rr("P1", "PASS"), rr("P2", "FAIL"), rr("P3", "FAIL")]).verdict).toBe("ADEQUATE");
    expect(profitabilityGroup([rr("P1", "FAIL"), rr("P2", "FAIL"), rr("P3", "FAIL")]).verdict).toBe("WEAK");
    expect(profitabilityGroup([rr("P1", "DATA UNAVAILABLE")]).verdict).toBe("NOT ASSESSABLE");
  });
});

describe("growth — rules & ladder", () => {
  const c = DEFAULT_RULE_CONFIG.growth;

  test("GR-3 PAT CAGR uses the configured PAT floor (8%), not the revenue floor", () => {
    const rules = growthRules(makeFacts({ patCagr10y: 9 }), c);
    const gr3 = byId(rules, "GR-3");
    expect(gr3.thresholdValue).toBe(c.minPatCagr10yPct);
    expect(gr3.threshold).toBe("≥ 8.0%");
    expect(gr3.status).toBe("PASS");
    const fail = growthRules(makeFats({ patCagr10y: 7.9 }), c);
    expect(byId(fail, "GR-3").status).toBe("FAIL");
  });

  test("revenue and EPS rows keep their own configured floors", () => {
    const rules = growthRules(makeFacts({ revenueCagr10y: 10, epsCagr10y: 8 }), c);
    expect(byId(rules, "GR-1").thresholdValue).toBe(10);
    expect(byId(rules, "GR-1").status).toBe("PASS");
    expect(byId(rules, "GR-2").thresholdValue).toBe(8);
    expect(byId(rules, "GR-2").status).toBe("PASS");
  });

  test("consistency floor is inclusive at 70%", () => {
    const rules = growthRules(makeFacts({ revenueGrowthConsistencyPct: 70 }), c);
    expect(byId(rules, "GR-6").status).toBe("PASS");
  });

  test("CAGR rows abstain when the 10Y figure is unavailable (negative endpoints)", () => {
    const rules = growthRules(makeFacts(), c);
    for (const id of ["GR-1", "GR-2", "GR-3", "GR-4", "GR-5", "GR-6"]) {
      expect(byId(rules, id).status).toBe("DATA UNAVAILABLE");
    }
  });

  test("verdict ladder: STRONG / ADEQUATE / WEAK / NOT ASSESSABLE", () => {
    expect(growthGroup([rr("G1", "PASS")]).verdict).toBe("STRONG");
    expect(growthGroup([rr("G1", "PASS"), rr("G2", "FAIL")]).verdict).toBe("ADEQUATE");
    expect(growthGroup([rr("G1", "FAIL"), rr("G2", "FAIL"), rr("G3", "FAIL")]).verdict).toBe("WEAK");
    expect(growthGroup([rr("G1", "DATA UNAVAILABLE")]).verdict).toBe("NOT ASSESSABLE");
  });
});

describe("valuation rules — bounds, history, sector & PEG gating", () => {
  const c = DEFAULT_RULE_CONFIG.valuation;

  test("V-2 forward P/E is permanently refused (no consensus in dataset)", () => {
    const rules = valuationRules(makeFacts({ pe: 20 }), c);
    const v2 = byId(rules, "V-2");
    expect(v2.status).toBe("DATA UNAVAILABLE");
    expect(v2.reason).toContain("fabricated");
    expect(v2.dataSource).toContain("N/A");
  });

  test("V-4 P/E vs sector median is inclusive at +25%", () => {
    const rules = valuationRules(makeFacts({ pe: 50, sectorMedianPe: 40 }), c);
    const v4 = byId(rules, "V-4");
    expect(v4.actualValue).toBe(25);
    expect(v4.status).toBe("PASS");
    const fail = valuationRules(makeFacts({ pe: 50.1, sectorMedianPe: 40 }), c);
    expect(byId(fail, "V-4").status).toBe("FAIL");

    const du = valuationRules(makeFacts({ pe: 50, sectorMedianPe: null }), c);
    expect(byId(du, "V-4").status).toBe("DATA UNAVAILABLE");
  });

  test("V-11 PEG is computed only when P/E and EPS growth are both positive", () => {
    const ok = valuationRules(makeFacts({ pe: 20, epsCagr10y: 10, peg: 2 }), c);
    expect(byId(ok, "V-11").actualValue).toBe(2);
    expect(byId(ok, "V-11").status).toBe("PASS");
    const noGrowth = valuationRules(makeFacts({ pe: 20, epsCagr10y: 0 }), c);
    expect(byId(noGrowth, "V-11").status).toBe("DATA UNAVAILABLE");
    const noPe = valuationRules(makeFats({ pe: null, epsCagr10y: 10 }), c);
    expect(byId(noPe, "V-11").status).toBe("DATA UNAVAILABLE");
  });

  test("hardcoded sanity bounds are displayed where documented (P/B 3, EV/EBITDA 15, EV/EBIT 20, P/FCF 30)", () => {
    const rules = valuationRules(makeFacts({ pb: 3, evEbitda: 15, evEbit: 20, pFcf: 30, fcfYieldPct: 3, earningsYieldPct: 4, pe: 20 }), c);
    expect(byId(rules, "V-5").status).toBe("PASS");
    expect(byId(rules, "V-6").status).toBe("PASS");
    expect(byId(rules, "V-7").status).toBe("PASS");
    expect(byId(rules, "V-8").status).toBe("PASS");
    expect(byId(rules, "V-9").status).toBe("PASS");
    expect(byId(rules, "V-10").status).toBe("PASS");
  });

  test("lender abstentions: EV/EBITDA, EV/EBIT, P/FCF, FCF yield", () => {
    const rules = valuationRules(makeFacts({ financial: true, pe: 10, pb: 1 }), c);
    for (const id of ["V-6", "V-7", "V-8", "V-9"]) {
      expect(byId(rules, id).status).toBe("NOT APPLICABLE");
    }
    expect(byId(rules, "V-5").status).toBe("PASS");
  });

  test("verdict ladder: REASONABLE / STRETCHED / EXPENSIVE / NOT ASSESSABLE", () => {
    expect(valuationGroup([rr("V1", "PASS")]).verdict).toBe("REASONABLE");
    expect(valuationGroup([rr("V1", "FAIL"), rr("V2", "FAIL"), rr("V3", "FAIL")]).verdict).toBe("STRETCHED");
    expect(valuationGroup([rr("V1", "FAIL"), rr("V2", "FAIL"), rr("V3", "FAIL"), rr("V4", "FAIL")]).verdict).toBe("EXPENSIVE");
    expect(valuationGroup([rr("V1", "DATA UNAVAILABLE")]).verdict).toBe("NOT ASSESSABLE");
  });
});

describe("management — measurable owner behaviour", () => {
  const c = DEFAULT_RULE_CONFIG.management;

  test("promoter rules abstain when there is no identifiable promoter", () => {
    const rules = managementRules(makeFacts({ promoterHoldingLatest: null, promoterHoldingFirst: null, promoterPledgeLatest: null }), c);
    for (const id of ["MG-1", "MG-2"]) {
      expect(byId(rules, id).status).toBe("NOT APPLICABLE");
      expect(byId(rules, id).reason).toContain("No identifiable promoter");
    }
  });

  test("MG-1 promoter sell-down: >3pp across the window fails", () => {
    const ok = managementRules(makeFacts({ promoterHoldingFirst: 55, promoterHoldingLatest: 52 }), c);
    expect(byId(ok, "MG-1").status).toBe("PASS");
    const fail = managementRules(makeFacts({ promoterHoldingFirst: 55, promoterHoldingLatest: 51.9 }), c);
    expect(byId(fail, "MG-1").status).toBe("FAIL");
    expect(byId(fail, "MG-1").reason).toContain("fell");
  });

  test("MG-2 pledge is inclusive at 5%; MG-3 dilution at 2%/yr", () => {
    expect(byId(managementRules(makeFacts({ promoterHoldingLatest: 55, promoterPledgeLatest: 5 }), c), "MG-2").status).toBe("PASS");
    expect(byId(managementRules(makeFacts({ promoterHoldingLatest: 55, promoterPledgeLatest: 5.1 }), c), "MG-2").status).toBe("FAIL");
    expect(byId(managementRules(makeFacts({ sharesCagr10y: 2 }), c), "MG-3").status).toBe("PASS");
    expect(byId(managementRules(makeFacts({ sharesCagr10y: 2.1 }), c), "MG-3").status).toBe("FAIL");
  });

  test("MG-6 auditor opinion: qualification fails with the quoted text", () => {
    const clean = managementRules(makeFacts({ auditorQualification: null }), c);
    expect(byId(clean, "MG-6").status).toBe("PASS");
    expect(byId(clean, "MG-6").actual).toContain("Clean");
    const qualified = managementRules(makeFacts({ auditorQualification: "going concern" }), c);
    const q = byId(qualified, "MG-6");
    expect(q.status).toBe("FAIL");
    expect(q.actual).toBe("QUALIFIED");
    expect(q.reason).toContain("going concern");

    const noAuditor = managementRules(makeFacts({ latest: fy({ auditor: null }), auditorQualification: null }), c);
    const na = byId(noAuditor, "MG-6");
    expect(na.status).toBe("DATA UNAVAILABLE");
    expect(na.actual).toBe("Data unavailable");
    expect(na.reason).toContain("not evaluated rather than guessed");

    const qualifiedNoName = managementRules(makeFacts({ latest: fy({ auditor: null }), auditorQualification: "going concern" }), c);
    expect(byId(qualifiedNoName, "MG-6").status).toBe("FAIL");
  });

  test("MG-5 payout ceiling 60%; MG-7 RPT ceiling 5%; MG-8 reinvestment floor 8%", () => {
    expect(byId(managementRules(makeFacts({ dividendPayoutLatestPct: 60 }), c), "MG-5").status).toBe("PASS");
    expect(byId(managementRules(makeFacts({ dividendPayoutLatestPct: 61 }), c), "MG-5").status).toBe("FAIL");
    expect(byId(managementRules(makeFacts({ relatedPartySharePct: 5 }), c), "MG-7").status).toBe("PASS");
    expect(byId(managementRules(makeFacts({ relatedPartySharePct: 5.1 }), c), "MG-7").status).toBe("FAIL");
    expect(byId(managementRules(makeFacts({ impliedGrowthPct: 8 }), c), "MG-8").status).toBe("PASS");
    expect(byId(managementRules(makeFacts({ impliedGrowthPct: 7.9 }), c), "MG-8").status).toBe("FAIL");
  });

  test("MG-8 RR × ROIC abstains for lenders (documented substitution)", () => {
    const rules = managementRules(makeFacts({ financial: true, impliedGrowthPct: 20 }), c);
    const mg8 = byId(rules, "MG-8");
    expect(mg8.status).toBe("NOT APPLICABLE");
    expect(mg8.reason).toContain("sector engine");
  });

  test("verdict ladder: STRONG / ACCEPTABLE / WEAK / NOT ASSESSABLE", () => {
    expect(managementGroup([rr("M1", "PASS")]).verdict).toBe("STRONG");
    expect(managementGroup([rr("M1", "PASS"), rr("M2", "FAIL")]).verdict).toBe("ACCEPTABLE");
    expect(managementGroup([rr("M1", "FAIL"), rr("M2", "FAIL"), rr("M3", "FAIL")]).verdict).toBe("WEAK");
    expect(managementGroup([rr("M1", "DATA UNAVAILABLE")]).verdict).toBe("NOT ASSESSABLE");
  });
});

describe("competitive-advantage — moat quantified", () => {
  const c = DEFAULT_RULE_CONFIG.competitiveAdvantage;

  test("sustained ROCE, consistency, spread and margin stability are inclusive at floors", () => {
    const rules = competitiveAdvantageRules(
      makeFacts({
        roceAvg10y: 15, roceYearsAbovePct: 60, roicAvg10y: 15,
        grossMarginPct: 45, grossMarginAvg10y: 60, grossMarginRangePp: 12, moatScore: 6,
      }),
      c,
    );
    expect(byId(rules, "CA-1").status).toBe("PASS");
    expect(byId(rules, "CA-2").status).toBe("PASS");
    expect(byId(rules, "CA-3").actualValue).toBe(3);
    expect(byId(rules, "CA-3").status).toBe("PASS");
    expect(byId(rules, "CA-4").status).toBe("PASS");
    expect(byId(rules, "CA-5").status).toBe("PASS");
    expect(byId(rules, "CA-6").status).toBe("PASS");
  });

  test("CA-3 spread = average ROIC − configured WACC", () => {
    const rules = competitiveAdvantageRules(makeFacts({ roicAvg10y: 13 }), c);
    expect(byId(rules, "CA-3").actualValue).toBe(1);
    expect(byId(rules, "CA-3").status).toBe("FAIL");
  });

  test("CA-6 moat score is an INPUT: 5/10 fails, missing abstains", () => {
    expect(byId(competitiveAdvantageRules(makeFacts({ moatScore: 5 }), c), "CA-6").status).toBe("FAIL");
    const du = competitiveAdvantageRules(makeFacts({ moatScore: null }), c);
    expect(byId(du, "CA-6").status).toBe("DATA UNAVAILABLE");
    expect(byId(du, "CA-6").reason).toContain("not evaluated rather than guessed");
  });

  test("gross-margin rules abstain for lenders (NIM is the sector lens)", () => {
    const rules = competitiveAdvantageRules(makeFats({ financial: true, roceAvg10y: 20, roceYearsAbovePct: 100 }), c);
    expect(byId(rules, "CA-4").status).toBe("NOT APPLICABLE");
    expect(byId(rules, "CA-5").status).toBe("NOT APPLICABLE");
  });

  test("verdict ladder: WIDE / NARROW / ERODING / NOT ASSESSABLE", () => {
    expect(competitiveAdvantageGroup([rr("C1", "PASS")]).verdict).toBe("WIDE");
    expect(competitiveAdvantageGroup([rr("C1", "PASS"), rr("C2", "FAIL")]).verdict).toBe("NARROW");
    expect(competitiveAdvantageGroup([rr("C1", "FAIL"), rr("C2", "FAIL"), rr("C3", "FAIL")]).verdict).toBe("ERODING");
    expect(competitiveAdvantageGroup([rr("C1", "NOT APPLICABLE")]).verdict).toBe("NOT ASSESSABLE");
  });
});

describe("cash-flow — cash as its own discipline", () => {
  const c = DEFAULT_RULE_CONFIG.cashFlow;

  test("FCF-positive years, CAGR, margin and conversion floors are inclusive", () => {
    const rules = cashFlowRules(
      makeFacts({ yearsCount: 10, fcfDisclosedYears: 10, fcfPositiveYears: 7, fcfCagr5y: 0, fcfMarginPct: 3, cfoPatAvg5y: 0.8, fcfPatAvg5y: 0.5 }),
      c,
    );
    expect(byId(rules, "CF-1").actualValue).toBe(70);
    expect(byId(rules, "CF-1").status).toBe("PASS");
    expect(byId(rules, "CF-2").status).toBe("PASS");
    expect(byId(rules, "CF-3").status).toBe("PASS");
    expect(byId(rules, "CF-4").status).toBe("PASS");
    expect(byId(rules, "CF-5").status).toBe("PASS");
  });

  test("FIX-A-2: a record that NEVER disclosed FCF abstains instead of vacuously failing CF-1", () => {

    const rules = cashFlowRules(
      makeFacts({ yearsCount: 6, fcfDisclosedYears: 0, fcfPositiveYears: 0, fcfCagr5y: 0, fcfMarginPct: 3, cfoPatAvg5y: 0.8, fcfPatAvg5y: 0.5 }),
      c,
    );
    const cf1 = byId(rules, "CF-1");
    expect(cf1.status).toBe("NOT APPLICABLE");
    expect(cf1.reason).toContain("never disclosed");
    expect(cf1.reason).toContain("abstain rather than accuse");
    expect(cf1.actual).toBe("—");
  });

  test("FIX-A-2: partial FCF disclosure evaluates on the disclosed subset with the coverage stated", () => {

    const partial = cashFlowRules(makeFacts({ yearsCount: 10, fcfDisclosedYears: 4, fcfPositiveYears: 3 }), c);
    const cf1 = byId(partial, "CF-1");
    expect(cf1.actualValue).toBe(75);
    expect(cf1.status).toBe("PASS");
    expect(cf1.inputs[1]).toContain("4 of 10 years on record");

    const thin = cashFlowRules(makeFacts({ yearsCount: 10, fcfDisclosedYears: 5, fcfPositiveYears: 2 }), c);
    expect(byId(thin, "CF-1").actualValue).toBe(40);
    expect(byId(thin, "CF-1").status).toBe("FAIL");
    expect(byId(thin, "CF-1").reason).toContain("40% of disclosed-FCF years");
  });

  test("CF-6 uses the DYNAMIC threshold (FCF CAGR ≥ PAT CAGR − tolerance)", () => {
    const fail = cashFlowRules(makeFacts({ fcfCagr5y: 14, patCagr5y: 20 }), c);
    const cf6 = byId(fail, "CF-6");
    expect(cf6.status).toBe("FAIL");
    expect(cf6.threshold).toBe("≥ 15.0%");
    expect(cf6.reason).toContain("accrual-based");
    const pass = cashFlowRules(makeFacts({ fcfCagr5y: 16, patCagr5y: 20 }), c);
    expect(byId(pass, "CF-6").status).toBe("PASS");
  });

  test("lender rules abstain (FCF is not the lender lens) but CFO/PAT still applies", () => {
    const rules = cashFlowRules(makeFacts({ financial: true, cfoPatAvg5y: 1 }), c);
    for (const id of ["CF-1", "CF-2", "CF-3", "CF-5", "CF-6"]) {
      expect(byId(rules, id).status).toBe("NOT APPLICABLE");
    }
    expect(byId(rules, "CF-4").status).toBe("PASS");
  });

  test("verdict ladder: STRONG / ADEQUATE / WEAK / NOT ASSESSABLE", () => {
    expect(cashFlowGroup([rr("F1", "PASS")]).verdict).toBe("STRONG");
    expect(cashFlowGroup([rr("F1", "PASS"), rr("F2", "FAIL")]).verdict).toBe("ADEQUATE");
    expect(cashFlowGroup([rr("F1", "FAIL"), rr("F2", "FAIL"), rr("F3", "FAIL")]).verdict).toBe("WEAK");
    expect(cashFlowGroup([rr("F1", "NOT APPLICABLE")]).verdict).toBe("NOT ASSESSABLE");
  });
});

describe("compounder-rules — the compounder checklist", () => {
  const c = DEFAULT_RULE_CONFIG.compounder;

  test("the fixture compounder passes every evaluable dimension", () => {
    const f = buildRuleFacts(compounderProfile(), compounder());
    const rules = compounderRules(f, c);
    const g = compounderGroup(rules);
    expect(g.verdict).toBe("COMPOUNDER PROFILE");
    for (const r of rules) {
      expect(["PASS", "NOT APPLICABLE", "DATA UNAVAILABLE"]).toContain(r.status);
      expect(r.status).not.toBe("FAIL");
    }
  });

  test("dimension bounds: D/E 0.5, ROCE 15, implied growth 8, margin retention 0.8", () => {
    const rules = compounderRules(
      makeFacts({ debtToEquity: 0.5, rocePct: 15, impliedGrowthPct: 8, ebitdaMarginPct: 24, ebitdaMarginAvg10y: 30, revenueCagr10y: 10, epsCagr10y: 8, revenueGrowthConsistencyPct: 70 }),
      c,
    );
    expect(byId(rules, "CP-4a").status).toBe("PASS");
    expect(byId(rules, "CP-2a").status).toBe("PASS");
    expect(byId(rules, "CP-6a").status).toBe("PASS");
    expect(byId(rules, "CP-5a").status).toBe("PASS");
    expect(byId(rules, "CP-1a").status).toBe("PASS");
    expect(byId(rules, "CP-1b").status).toBe("PASS");
    expect(byId(rules, "CP-1c").status).toBe("PASS");
  });

  test("ROCE trend rule compares latest to the decade average", () => {
    const rules = compounderRules(makeFacts({ rocePct: 20, roceAvg10y: 18 }), c);
    expect(byId(rules, "CP-2b").actualValue).toBe(2);
    expect(byId(rules, "CP-2b").status).toBe("PASS");
    const fail = compounderRules(makeFacts({ rocePct: 18, roceAvg10y: 20 }), c);
    expect(byId(fail, "CP-2b").status).toBe("FAIL");
  });

  test("verdict ladder: COMPOUNDER / PARTIAL / NOT A COMPOUNDER / INSUFFICIENT DATA", () => {
    expect(compounderGroup([rr("C1", "PASS")]).verdict).toBe("COMPOUNDER PROFILE");
    expect(compounderGroup([rr("C1", "PASS"), rr("C2", "FAIL")]).verdict).toBe("PARTIAL PROFILE");
    expect(compounderGroup([rr("C1", "FAIL"), rr("C2", "FAIL"), rr("C3", "FAIL")]).verdict).toBe("NOT A COMPOUNDER");

    expect(compounderGroup([rr("C1", "PASS"), rr("C2", "DATA UNAVAILABLE"), rr("C3", "DATA UNAVAILABLE"), rr("C4", "DATA UNAVAILABLE")]).verdict).toBe("INSUFFICIENT DATA");
  });
});

describe("margin-of-safety rules — price discipline", () => {
  const c = DEFAULT_RULE_CONFIG.marginOfSafety;
  const mos: MosFacts = { mosBasePct: 15, mosConservativePct: 0, mosRefused: false };

  test("MS-1/MS-2 floors are inclusive; absent MoS facts abstain", () => {
    const rules = marginOfSafetyRules(makeFacts({ earningsYieldPct: 11 }), mos, c);
    expect(byId(rules, "MS-1").status).toBe("PASS");
    expect(byId(rules, "MS-2").status).toBe("PASS");
    const none = marginOfSafetyRules(makeFacts(), undefined, c);
    expect(byId(none, "MS-1").status).toBe("DATA UNAVAILABLE");
    expect(byId(none, "MS-2").status).toBe("DATA UNAVAILABLE");
  });

  test("MS-3 bond-alternative: earnings yield ≥ 1.5 × G-sec (7.1%) = 10.65%", () => {
    const rules = marginOfSafetyRules(makeFacts({ earningsYieldPct: 10.65 }), mos, c);
    expect(byId(rules, "MS-3").status).toBe("PASS");
    const fail = marginOfSafetyRules(makeFacts({ earningsYieldPct: 10.64 }), mos, c);
    expect(byId(fail, "MS-3").status).toBe("FAIL");
    expect(byId(fail, "MS-3").reason).toContain("bond");
  });

  test("MS-4 own-history de-rating test is inclusive at +25%", () => {
    expect(byId(marginOfSafetyRules(makeFacts({ peVs5yPct: 25 }), mos, c), "MS-4").status).toBe("PASS");
    expect(byId(marginOfSafetyRules(makeFacts({ peVs5yPct: 26 }), mos, c), "MS-4").status).toBe("FAIL");
  });

  test("verdict ladder: WIDE / ADEQUATE / NONE / NOT ASSESSABLE", () => {
    expect(marginOfSafetyGroup([rr("M1", "PASS")]).verdict).toBe("WIDE");
    expect(marginOfSafetyGroup([rr("M1", "PASS"), rr("M2", "FAIL")]).verdict).toBe("ADEQUATE");
    expect(marginOfSafetyGroup([rr("M1", "FAIL"), rr("M2", "FAIL"), rr("M3", "FAIL")]).verdict).toBe("NONE");
    expect(marginOfSafetyGroup([rr("M1", "DATA UNAVAILABLE")]).verdict).toBe("NOT ASSESSABLE");
  });
});

describe("risk-rules — each risk condition and its critical bound", () => {
  const c = DEFAULT_RULE_CONFIG.risk;
  const clean = makeFacts({
    cfoPatAvg3y: 0.5, receivablesGrowthExcessPp: 15, otherIncomePctOfPbt: 25,
    netDebtToEbitda: 5, interestCoverage: 1.5, fcfNegativeYearsOf5: 1,
    promoterPledgeLatest: 25, relatedPartySharePct: 10, promoterHoldingLatest: 60,
    epsDeclineStreakYears: 1, epsDepthRatio: 0.8, ebitdaMarginRetention: 0.6,
  });

  test("all critical bounds are inclusive — a record exactly at every bound is LOW risk", () => {
    const g = riskGroup(riskRules(clean, c));
    expect(g.counts.failed).toBe(0);
    expect(g.verdict).toBe("LOW");
  });

  test("each individual risk fires just past its bound", () => {
    const cases: [Partial<RuleFacts>, string][] = [
      [{ cfoPatAvg3y: 0.49 }, "RS-1"],
      [{ receivablesGrowthExcessPp: 15.1 }, "RS-2"],
      [{ otherIncomePctOfPbt: 25.1 }, "RS-3"],
      [{ netDebtToEbitda: 5.1 }, "RS-4"],
      [{ interestCoverage: 1.49 }, "RS-5"],
      [{ fcfNegativeYearsOf5: 2 }, "RS-6"],
      [{ promoterPledgeLatest: 25.1 }, "RS-7"],
      [{ relatedPartySharePct: 10.1 }, "RS-8"],
      [{ ebitdaMarginRetention: 0.59 }, "RS-10"],
    ];
    for (const [over, id] of cases) {
      const rules = riskRules(makeFacts({ ...clean, ...over }), c);
      expect(byId(rules, id).status).toBe("FAIL");
    }
  });

  test("RS-9 earnings deterioration: FAIL only with streak AND depth", () => {
    const at = riskRules(makeFacts({ ...clean, epsDeclineStreakYears: 2, epsDepthRatio: 0.8 }), c);
    expect(byId(at, "RS-9").status).toBe("PASS");
    const severe = riskRules(makeFacts({ ...clean, epsDeclineStreakYears: 2, epsDepthRatio: 0.79 }), c);
    expect(byId(severe, "RS-9").status).toBe("FAIL");
    const unknown = riskRules(makeFacts({ ...clean, epsDepthRatio: null }), c);
    expect(byId(unknown, "RS-9").status).toBe("DATA UNAVAILABLE");
  });

  test("lender abstentions: receivables, EBITDA leverage, coverage, FCF persistence, margin", () => {
    const rules = riskRules(makeFats({ ...clean, financial: true, promoterHoldingLatest: 60 }), c);
    for (const id of ["RS-2", "RS-4", "RS-5", "RS-6", "RS-10"]) {
      expect(byId(rules, id).status).toBe("NOT APPLICABLE");
    }

    expect(byId(rules, "RS-7").status).toBe("PASS");
  });

  test("verdict ladder: LOW / ELEVATED / HIGH / CRITICAL / NOT ASSESSABLE", () => {
    expect(riskGroup([rr("R1", "PASS")]).verdict).toBe("LOW");
    expect(riskGroup([rr("R1", "FAIL"), rr("R2", "FAIL")]).verdict).toBe("ELEVATED");
    expect(riskGroup([rr("R1", "FAIL"), rr("R2", "FAIL"), rr("R3", "FAIL"), rr("R4", "FAIL")]).verdict).toBe("HIGH");
    expect(riskGroup([rr("R1", "FAIL"), rr("R2", "FAIL"), rr("R3", "FAIL"), rr("R4", "FAIL"), rr("R5", "FAIL")]).verdict).toBe("CRITICAL");
    expect(riskGroup([rr("R1", "NOT APPLICABLE")]).verdict).toBe("NOT ASSESSABLE");
  });
});

describe("sector-rules — bank engine", () => {
  const c = DEFAULT_RULE_CONFIG.bank;
  const good = makeFacts({
    financial: true, sectorEngineKey: "bank",
    roaPct: 1, roePct: 14, nimPct: 3, gnpaPct: 3, nnpaPct: 1, creditCostPct: 1.5,
    crarPct: 14, loanGrowth5yPct: 10, depositGrowth5yPct: 10, casaPct: 35,
    provisionCoveragePct: 60, gnpaTrendPp: 0,
  });

  test("every bank bound is inclusive at the regulatory-franchise floors", () => {
    const g = sectorRulesFor(good, DEFAULT_RULE_CONFIG).group;
    expect(g.counts.passed).toBe(12);
    expect(g.verdict).toBe("STRONG FOR SECTOR");
  });

  test("individual bank rules fire past their bounds", () => {
    const cases: [Partial<RuleFacts>, string][] = [
      [{ roaPct: 0.99 }, "BK-1"], [{ roePct: 13.9 }, "BK-2"], [{ nimPct: 2.9 }, "BK-3"],
      [{ gnpaPct: 3.1 }, "BK-4"], [{ nnpaPct: 1.1 }, "BK-5"], [{ creditCostPct: 1.6 }, "BK-6"],
      [{ crarPct: 13.9 }, "BK-7"], [{ loanGrowth5yPct: 9.9 }, "BK-8"], [{ depositGrowth5yPct: 9.9 }, "BK-9"],
      [{ casaPct: 34.9 }, "BK-10"], [{ provisionCoveragePct: 59.9 }, "BK-11"], [{ gnpaTrendPp: 0.1 }, "BK-12"],
    ];
    for (const [over, id] of cases) {
      const rules = bankRules(makeFacts({ ...good, ...over }), c);
      expect(byId(rules, id).status).toBe("FAIL");
    }
  });
});

describe("sector-rules — NBFC, manufacturing, IT, consumer engines", () => {
  test("NBFC: spread, funding cost, CRAR and AUM growth bounds", () => {
    const c = DEFAULT_RULE_CONFIG.nbfc;
    const ok = makeFacts({
      financial: true, sectorEngineKey: "nbfc",
      roaPct: 1.5, roePct: 15, nimPct: 5, costOfFundsPct: 9, gnpaPct: 2, nnpaPct: 1,
      creditCostPct: 2, crarPct: 15, loanGrowth5yPct: 15, gnpaTrendPp: 0,
    });
    expect(nbfcRules(ok, c).every((r) => r.status === "PASS")).toBe(true);
    const fail = nbfcRules(makeFacts({ ...ok, costOfFundsPct: 9.1, loanGrowth5yPct: 14.9 }), c);
    expect(byId(fail, "NB-4").status).toBe("FAIL");
    expect(byId(fail, "NB-9").status).toBe("FAIL");
  });

  test("manufacturing: ROCE/ROIC/turnover/debt/WC/FCF/coverage with cyclical buffer", () => {
    const c = DEFAULT_RULE_CONFIG.manufacturing;
    const ok = makeFacts({
      rocePct: 15, roicPct: 12, assetTurnoverLatest: 0.9, assetTurnoverAvg5y: 1,
      debtToEquity: 1, currentRatio: 1.2, fcfPositiveYears: 7, fcfDisclosedYears: 11, yearsCount: 11, interestCoverage: 3,
    });
    const rules = manufacturingRules(ok, c);
    expect(rules.every((r) => r.status === "PASS")).toBe(true);
    expect(byId(rules, "MF-7").threshold).toBe("≥ 3.00×");
    const fail = manufacturingRules(makeFacts({ ...ok, interestCoverage: 2.9, assetTurnoverLatest: 0.89 }), c);
    expect(byId(fail, "MF-7").status).toBe("FAIL");
    expect(byId(fail, "MF-3").status).toBe("FAIL");
  });

  test("FIX-A-2: MF-6 abstains when FCF was never disclosed (no vacuous 0-of-N fail)", () => {
    const c = DEFAULT_RULE_CONFIG.manufacturing;

    const rules = manufacturingRules(
      makeFacts({ yearsCount: 8, fcfDisclosedYears: 0, fcfPositiveYears: 0, rocePct: 15, roicPct: 12, assetTurnoverLatest: 0.9, assetTurnoverAvg5y: 1, debtToEquity: 1, currentRatio: 1.2, interestCoverage: 3 }),
      c,
    );
    const mf6 = byId(rules, "MF-6");
    expect(mf6.status).toBe("NOT APPLICABLE");
    expect(mf6.reason).toContain("never disclosed");
    expect(mf6.reason).toContain("abstain rather than accuse");
  });

  test("IT services: growth, margin, ROIC, client concentration, people cost, cash", () => {
    const c = DEFAULT_RULE_CONFIG.it;
    const ok = makeFacts({
      sectorEngineKey: "it", revenueCagr5y: 8, ebitMarginPct: 15, roicPct: 25,
      clientTopPct: 12, employeeCostPct: 62, cfoPatAvg5y: 0.9,
      fcfPositiveYears: 9, fcfDisclosedYears: 10, yearsCount: 10, fcfMarginPct: 10,
    });
    expect(itRules(ok, c).every((r) => r.status === "PASS")).toBe(true);
    const fail = itRules(makeFacts({ ...ok, clientTopPct: 12.1, fcfMarginPct: 9.9 }), c);
    expect(byId(fail, "IT-4").status).toBe("FAIL");
    expect(byId(fail, "IT-8").status).toBe("FAIL");
  });

  test("FIX-A-2: IT-7 abstains on zero FCF disclosure; partial disclosure ratios the disclosed subset", () => {
    const c = DEFAULT_RULE_CONFIG.it;

    const none = itRules(
      makeFacts({ sectorEngineKey: "it", yearsCount: 6, fcfDisclosedYears: 0, fcfPositiveYears: 0, revenueCagr5y: 8, ebitMarginPct: 15, roicPct: 25, clientTopPct: 12, employeeCostPct: 62, cfoPatAvg5y: 0.9, fcfMarginPct: 10 }),
      c,
    );
    const it7 = byId(none, "IT-7");
    expect(it7.status).toBe("NOT APPLICABLE");
    expect(it7.reason).toContain("never disclosed");

    const partial = itRules(
      makeFacts({ sectorEngineKey: "it", yearsCount: 12, fcfDisclosedYears: 9, fcfPositiveYears: 8, revenueCagr5y: 8, ebitMarginPct: 15, roicPct: 25, clientTopPct: 12, employeeCostPct: 62, cfoPatAvg5y: 0.9, fcfMarginPct: 10 }),
      c,
    );
    expect(approx(byId(partial, "IT-7").actualValue, 800 / 9, 0.01)).toBe(true);
    expect(byId(partial, "IT-7").status).toBe("FAIL");
    expect(byId(partial, "IT-7").inputs[1]).toContain("9 of 12 years on record");
  });

  test("consumer: demand compounding, margin stability, brand economics, moat input", () => {
    const c = DEFAULT_RULE_CONFIG.consumer;
    const ok = makeFacts({
      sectorEngineKey: "consumer", revenueCagr10y: 10, ebitdaMarginRetention: 0.8,
      rocePct: 20, fcfPatAvg5y: 0.6, moatScore: 7,
    });
    const rules = consumerRules(ok, c);
    expect(byId(rules, "CN-1").status).toBe("PASS");
    expect(byId(rules, "CN-2").status).toBe("PASS");
    expect(byId(rules, "CN-3").status).toBe("PASS");
    expect(byId(rules, "CN-4").status).toBe("PASS");
    expect(byId(rules, "CN-5").status).toBe("PASS");

    expect(byId(rules, "CN-6").status).toBe("DATA UNAVAILABLE");
    expect(byId(rules, "CN-6").ruleName).toContain("Volume growth");
    expect(byId(rules, "CN-7").status).toBe("DATA UNAVAILABLE");
  });

  test("insurance engine without snapshot facts: every rule reads DATA UNAVAILABLE (labelled, never guessed)", () => {

    const rules = insuranceRules(makeFacts({ sectorEngineKey: "insurance" }), DEFAULT_RULE_CONFIG.insurance);
    expect(rules).toHaveLength(5);
    for (const r of rules) {
      expect(r.status).toBe("DATA UNAVAILABLE");
      expect(r.reason).toContain("not present in the captured data");
    }
  });

  test("sectorRulesFor dispatches exactly one engine per sectorEngineKey", () => {
    const keys: Array<RuleFacts["sectorEngineKey"]> = ["bank", "nbfc", "insurance", "it", "consumer", "manufacturing"];
    for (const key of keys) {
      const { group } = sectorRulesFor(makeFacts({ sectorEngineKey: key }), DEFAULT_RULE_CONFIG);
      expect(group.key).toBe("sector-engine");
      expect(group.engine).toContain("Sector Engine");
    }
    expect(sectorRulesFor(makeFats({ sectorEngineKey: "bank" }), DEFAULT_RULE_CONFIG).group.rules[0].ruleId).toBe("BK-1");
    expect(sectorRulesFor(makeFacts({ sectorEngineKey: "nbfc" }), DEFAULT_RULE_CONFIG).group.rules[0].ruleId).toBe("NB-1");
    expect(sectorRulesFor(makeFacts({ sectorEngineKey: "it" }), DEFAULT_RULE_CONFIG).group.rules[0].ruleId).toBe("IT-1");
    expect(sectorRulesFor(makeFacts({ sectorEngineKey: "consumer" }), DEFAULT_RULE_CONFIG).group.rules[0].ruleId).toBe("CN-1");
    expect(sectorRulesFor(makeFacts({ sectorEngineKey: "manufacturing" }), DEFAULT_RULE_CONFIG).group.rules[0].ruleId).toBe("MF-1");
  });

  test("sector verdict ladder: STRONG / ADEQUATE / WEAK FOR SECTOR", () => {
    const strong = sectorRulesFor(makeFacts({ sectorEngineKey: "it", revenueCagr5y: 20, ebitMarginPct: 30, roicPct: 40, cfoPatAvg5y: 1, fcfPositiveYears: 10, fcfDisclosedYears: 10, yearsCount: 10, fcfMarginPct: 20 }), DEFAULT_RULE_CONFIG).group;
    expect(strong.verdict).toBe("STRONG FOR SECTOR");

    const weak = sectorRulesFor(makeFacts({ sectorEngineKey: "it", revenueCagr5y: 0, ebitMarginPct: 1, roicPct: 1, cfoPatAvg5y: 0.1, fcfPositiveYears: 0, fcfDisclosedYears: 10, yearsCount: 10, fcfMarginPct: 0 }), DEFAULT_RULE_CONFIG).group;
    expect(weak.verdict).toBe("WEAK FOR SECTOR");
  });
});

describe("valuation-stage — per-method votes on the −2…+2 scale", () => {
  const c = DEFAULT_RULE_CONFIG.valuationStage;
  const voteOf = (a: ReturnType<typeof assessValuationStage>, method: string) =>
    a.evidence.find((e) => e.method === method)!.vote;

  test("trailing P/E bands: 15→+2, 20→+1, 22→0, 25→−1, 35→−2 (low is cheap)", () => {
    for (const [pe, vote] of [[15, 2], [20, 1], [22, 0], [25, -1], [35, -2]] as const) {
      const a = assessValuationStage({ facts: makeFacts({ pe }), mosBasePct: null, mosConservativePct: null, mosRefused: false, reverseDcfRequiredGrowthPct: null, reverseDcfDeliveredGrowthPct: null }, c);
      expect(voteOf(a, "Trailing P/E")).toBe(vote);
    }
  });

  test("forward P/E (analyst consensus) bands: 12→+2, 18→+1, 20→0, 22→−1, 30→−2; null/≤0 abstains", () => {
    for (const [fwd, vote] of [[12, 2], [18, 1], [20, 0], [22, -1], [30, -2]] as const) {
      const a = assessValuationStage({ facts: makeFacts({ forwardPe: fwd }), mosBasePct: null, mosConservativePct: null, mosRefused: false, reverseDcfRequiredGrowthPct: null, reverseDcfDeliveredGrowthPct: null }, c);
      expect(voteOf(a, "Forward P/E (analyst consensus)")).toBe(vote);
    }

    const noCov = assessValuationStage({ facts: makeFacts({ forwardPe: null }), mosBasePct: null, mosConservativePct: null, mosRefused: false, reverseDcfRequiredGrowthPct: null, reverseDcfDeliveredGrowthPct: null }, c);
    expect(voteOf(noCov, "Forward P/E (analyst consensus)")).toBeNull();
    expect(noCov.evidence.find((e) => e.method === "Forward P/E (analyst consensus)")!.note).toContain("abstains");

    const losses = assessValuationStage({ facts: makeFacts({ forwardPe: -8 }), mosBasePct: null, mosConservativePct: null, mosRefused: false, reverseDcfRequiredGrowthPct: null, reverseDcfDeliveredGrowthPct: null }, c);
    expect(voteOf(losses, "Forward P/E (analyst consensus)")).toBeNull();
  });

  test("EV/EBITDA and FCF yield abstain for lenders by design", () => {
    const a = assessValuationStage({ facts: makeFacts({ financial: true, pe: 10 }), mosBasePct: null, mosConservativePct: null, mosRefused: false, reverseDcfRequiredGrowthPct: null, reverseDcfDeliveredGrowthPct: null }, c);
    expect(voteOf(a, "EV/EBITDA")).toBeNull();
    expect(a.evidence.find((e) => e.method === "EV/EBITDA")!.note).toContain("abstains by design");
    expect(voteOf(a, "P/FCF & FCF yield")).toBeNull();
  });

  test("refused valuation abstains honestly on both DCF methods", () => {
    const a = assessValuationStage({ facts: makeFacts({ pe: 10 }), mosBasePct: null, mosConservativePct: null, mosRefused: true, reverseDcfRequiredGrowthPct: null, reverseDcfDeliveredGrowthPct: null }, c);
    expect(voteOf(a, "DCF margin of safety (base)")).toBeNull();
    expect(a.evidence.find((e) => e.method.startsWith("DCF"))!.note).toContain("REFUSED");
  });

  test("fewer than 2 voting methods ⇒ CANNOT ASSESS (honest refusal)", () => {
    const a = assessValuationStage({ facts: makeFacts({ pe: 10 }), mosBasePct: null, mosConservativePct: null, mosRefused: true, reverseDcfRequiredGrowthPct: null, reverseDcfDeliveredGrowthPct: null }, c);
    expect(a.methodsAvailable).toBe(1);
    expect(a.stage).toBe("CANNOT ASSESS");
    expect(a.why).toContain("refuses to call a stage");
    expect(a.methodsTotal).toBe(9);
  });

  test("the ladder buckets the net vote (CHEAP ≥ 4 … EXTREMELY EXPENSIVE below −4)", () => {

    const cheap = assessValuationStage({ facts: makeFacts({ pe: 12, fcfYieldPct: 7 }), mosBasePct: null, mosConservativePct: null, mosRefused: false, reverseDcfRequiredGrowthPct: null, reverseDcfDeliveredGrowthPct: null }, c);
    expect(cheap.netVote).toBe(4);
    expect(cheap.stage).toBe("CHEAP");

    const reasonable = assessValuationStage({ facts: makeFacts({ pe: 20, fcfYieldPct: 6 }), mosBasePct: null, mosConservativePct: null, mosRefused: false, reverseDcfRequiredGrowthPct: null, reverseDcfDeliveredGrowthPct: null }, c);
    expect(reasonable.netVote).toBe(3);
    expect(reasonable.stage).toBe("REASONABLE");

    const fv = assessValuationStage({ facts: makeFacts({ pe: 22, fcfYieldPct: 3.5 }), mosBasePct: null, mosConservativePct: null, mosRefused: false, reverseDcfRequiredGrowthPct: null, reverseDcfDeliveredGrowthPct: null }, c);
    expect(fv.netVote).toBe(0);
    expect(fv.stage).toBe("FULLY VALUED");

    const ex = assessValuationStage({ facts: makeFacts({ pe: 40, fcfYieldPct: 1.6 }), mosBasePct: null, mosConservativePct: null, mosRefused: false, reverseDcfRequiredGrowthPct: null, reverseDcfDeliveredGrowthPct: null }, c);
    expect(ex.netVote).toBe(-3);
    expect(ex.stage).toBe("EXPENSIVE");

    const xt = assessValuationStage({ facts: makeFacts({ pe: 40, fcfYieldPct: 0.5, peVs5yPct: 30 }), mosBasePct: -20, mosConservativePct: -20, mosRefused: false, reverseDcfRequiredGrowthPct: 20, reverseDcfDeliveredGrowthPct: 0 }, c);
    expect(xt.netVote).toBeLessThanOrEqual(-5);
    expect(xt.stage).toBe("EXTREMELY EXPENSIVE");
  });

  test("FIX-A-5: disagreement fires at the maximal ±2-vs-−2 spread of 4 (the v2.3.0 default)", () => {

    const a = assessValuationStage({ facts: makeFacts({ pe: 12, peVs5yPct: 30 }), mosBasePct: null, mosConservativePct: null, mosRefused: false, reverseDcfRequiredGrowthPct: null, reverseDcfDeliveredGrowthPct: null }, c);
    expect(a.disagreement).toBe(true);
    expect(a.disagreementWhy).toContain("Methods disagree strongly");
    expect(a.disagreementWhy).toContain("Treat the stage as fragile");

    const near = assessValuationStage({ facts: makeFacts({ pe: 12, fcfYieldPct: 2 }), mosBasePct: null, mosConservativePct: null, mosRefused: false, reverseDcfRequiredGrowthPct: null, reverseDcfDeliveredGrowthPct: null }, c);
    expect(near.disagreement).toBe(false);
    expect(near.disagreementWhy).toContain("No strong two-sided disagreement");
  });

  test("every evidence row carries method, verdict and note (transparency §18)", () => {
    const a = assessValuationStage({ facts: makeFacts({ pe: 18, evEbitda: 10, fcfYieldPct: 5, peVs5yPct: -10, sectorMedianPe: 25, forwardPe: 15 }), mosBasePct: 20, mosConservativePct: 6, mosRefused: false, reverseDcfRequiredGrowthPct: 5, reverseDcfDeliveredGrowthPct: 15 }, c);
    expect(a.evidence).toHaveLength(9);
    for (const e of a.evidence) {
      expect(e.method.length).toBeGreaterThan(0);
      expect(e.verdict.length).toBeGreaterThan(0);
      expect(e.note.length).toBeGreaterThan(0);
    }

    expect(voteOf(a, "Reverse DCF (implied vs delivered growth)")).toBe(2);
    expect(a.ladder).toContain("Never P/E alone");
  });
});

describe("thesis-breakers — tripwire bands (industrial branches)", () => {
  test("TB-1 ROCE floor: comfortable ≥ 15, watch 12–15, trigger < 12", () => {
    const st = (rocePct: number | null) => buildThesisBreakers(makeFacts({ rocePct })).breakers.find((b) => b.ruleId === "TB-1")!.status;
    expect(st(16)).toBe("NOT TRIGGERED");
    expect(st(15)).toBe("NOT TRIGGERED");
    expect(st(14)).toBe("WATCH");
    expect(st(12)).toBe("WATCH");
    expect(st(11.9)).toBe("TRIGGERED");
    expect(st(null)).toBe("DATA UNAVAILABLE");
  });

  test("TB-2/3/5: growth, cash conversion and dilution ceilings/floors", () => {
    const b = buildThesisBreakers(makeFacts({ revenueCagr3y: 5.9, cfoPatAvg3y: 0.59, sharesCagr10y: 4.1 }));
    expect(b.breakers.find((x) => x.ruleId === "TB-2")!.status).toBe("TRIGGERED");
    expect(b.breakers.find((x) => x.ruleId === "TB-3")!.status).toBe("TRIGGERED");
    expect(b.breakers.find((x) => x.ruleId === "TB-5")!.status).toBe("TRIGGERED");
    const watch = buildThesisBreakers(makeFacts({ revenueCagr3y: 8, cfoPatAvg3y: 0.7, sharesCagr10y: 3 }));
    expect(watch.breakers.find((x) => x.ruleId === "TB-2")!.status).toBe("WATCH");
    expect(watch.breakers.find((x) => x.ruleId === "TB-3")!.status).toBe("WATCH");
    expect(watch.breakers.find((x) => x.ruleId === "TB-5")!.status).toBe("WATCH");
  });

  test("TB-4 industrial leverage: watch > 1.0×, trigger > 1.5×", () => {
    const b = buildThesisBreakers(makeFacts({ debtToEquity: 1.6 }));
    const tb4 = b.breakers.find((x) => x.ruleId === "TB-4")!;
    expect(tb4.status).toBe("TRIGGERED");
    expect(tb4.name).toContain("Leverage ceiling");
  });

  test("TB-4 lender branch swaps to CRAR (trigger < 13%)", () => {
    const b = buildThesisBreakers(makeFacts({ financial: true, crarPct: 12.9, debtToEquity: 20 }));
    const tb4 = b.breakers.find((x) => x.ruleId === "TB-4")!;
    expect(tb4.name).toContain("capital adequacy");
    expect(tb4.status).toBe("TRIGGERED");
    expect(tb4.why).toContain("dilution");
  });

  test("TB-6 pledge: no promoter ⇒ structurally absent (NOT TRIGGERED, never DU)", () => {
    const b = buildThesisBreakers(makeFacts({ promoterHoldingLatest: null, promoterPledgeLatest: null }));
    const tb6 = b.breakers.find((x) => x.ruleId === "TB-6")!;
    expect(tb6.status).toBe("NOT TRIGGERED");
    expect(tb6.why).toContain("structurally absent");

    expect(buildThesisBreakers(makeFacts({ promoterHoldingLatest: 50, promoterPledgeLatest: 5.1 })).breakers.find((x) => x.ruleId === "TB-6")!.status).toBe("WATCH");
    expect(buildThesisBreakers(makeFacts({ promoterHoldingLatest: 50, promoterPledgeLatest: 20.1 })).breakers.find((x) => x.ruleId === "TB-6")!.status).toBe("TRIGGERED");
  });

  test("TB-7 industrial margin collapse (bps vs own average) / lender NIM", () => {
    const b = buildThesisBreakers(makeFacts({ grossMarginPct: 20, grossMarginAvg10y: 23.1 }));
    expect(b.breakers.find((x) => x.ruleId === "TB-7")!.status).toBe("TRIGGERED");
    const lender = buildThesisBreakers(makeFacts({ financial: true, nimPct: 2.4 }));
    const tb7 = lender.breakers.find((x) => x.ruleId === "TB-7")!;
    expect(tb7.name).toContain("NIM compression");
    expect(tb7.status).toBe("TRIGGERED");
  });

  test("TB-8 lender GNPA ceiling / industrial moat floor", () => {
    expect(buildThesisBreakers(makeFacts({ financial: true, gnpaPct: 5.1 })).breakers.find((x) => x.ruleId === "TB-8")!.status).toBe("TRIGGERED");
    expect(buildThesisBreakers(makeFacts({ moatScore: 4.9 })).breakers.find((x) => x.ruleId === "TB-8")!.status).toBe("TRIGGERED");
    expect(buildThesisBreakers(makeFacts({ moatScore: 5.5 })).breakers.find((x) => x.ruleId === "TB-8")!.status).toBe("WATCH");
  });

  test("TB-9 earnings persistence and TB-10 debt-service floor", () => {
    const ok = buildThesisBreakers(makeFacts({ epsDeclineStreakYears: 0, epsDepthRatio: 1.2, interestCoverage: 3 }));
    expect(ok.breakers.find((x) => x.ruleId === "TB-9")!.status).toBe("NOT TRIGGERED");
    expect(ok.breakers.find((x) => x.ruleId === "TB-10")!.status).toBe("NOT TRIGGERED");
    const bad = buildThesisBreakers(makeFacts({ epsDeclineStreakYears: 2, epsDepthRatio: 0.7, interestCoverage: 1.9 }));
    expect(bad.breakers.find((x) => x.ruleId === "TB-9")!.status).toBe("TRIGGERED");
    expect(bad.breakers.find((x) => x.ruleId === "TB-10")!.status).toBe("TRIGGERED");

    expect(buildThesisBreakers(makeFacts({ epsDeclineStreakYears: 1, epsDepthRatio: 0.95 })).breakers.find((x) => x.ruleId === "TB-9")!.status).toBe("WATCH");
  });

  test("ten breakers, documented statuses, counts and honest summary", () => {
    const b = buildThesisBreakers(makeFacts({ rocePct: 20, revenueCagr3y: 15, cfoPatAvg3y: 1, debtToEquity: 0.3, sharesCagr10y: 0, promoterHoldingLatest: 55, promoterPledgeLatest: 0, grossMarginPct: 50, grossMarginAvg10y: 50, moatScore: 7, epsDeclineStreakYears: 0, epsDepthRatio: 1.1, interestCoverage: 10 }));
    expect(b.breakers).toHaveLength(10);
    for (const x of b.breakers) {
      expect(["NOT TRIGGERED", "WATCH", "TRIGGERED", "DATA UNAVAILABLE"]).toContain(x.status);
      expect(x.formula.length).toBeGreaterThan(10);
      expect(x.threshold.length).toBeGreaterThan(5);
      expect(x.why.length).toBeGreaterThan(10);
    }
    expect(b.triggered).toBe(0);
    expect(b.watch).toBe(0);
    expect(b.summary).toContain("comfortably inside the thesis bounds");

    const lm = buildThesisBreakers(buildRuleFacts(profile(), lossMakerYears()));
    expect(lm.triggered).toBe(6);
    expect(lm.summary).toContain("TRIGGERED");
  });
});

describe("ranker — resolveStrictModes (the four disciplines)", () => {
  const sc = DEFAULT_RULE_CONFIG.strictModes;
  const cc = (status: CoffeeCanResult["status"], passed: number, tested: number): CoffeeCanResult =>
    ({ status, yearsTested: tested, yearsPassed: passed, yearsFailed: tested - passed, yearsMissing: 0, strictYearByYear: true, revenueGrowthThresholdPct: 10, roceThresholdPct: 15, years: [], summary: "", methodology: "" }) as CoffeeCanResult;
  const cats: CategoryPass[] = [];

  test("STRICT DEFENSIVE requires the full PASS (NEAR PASS is not strict)", () => {
    const f: RankerFacts = { financial: false, roceAvg10y: null, roicAvg10y: null, roeAvg10y: null, roaAvg10y: null, roePct: null, fcfPatAvg5y: null, ebitdaMarginRetention: null, debtToEquity: null, crarPct: null, nimAvg5y: null, revenueCagr5y: null, sharesCagr10y: null, pe: null };
    const near = resolveStrictModes(f, cc("FAIL", 0, 10), cats, "NEAR PASS", null, null, null, sc);
    expect(near).not.toContain("STRICT DEFENSIVE");
    const pass = resolveStrictModes(f, cc("FAIL", 0, 10), cats, "PASS", null, null, null, sc);
    expect(pass).toContain("STRICT DEFENSIVE");

    const relaxed = resolveStrictModes(f, cc("FAIL", 0, 10), cats, "NEAR PASS", null, null, null, { ...sc, defensiveRequireFullPass: false });
    expect(relaxed).toContain("STRICT DEFENSIVE");
  });

  test("STRICT SAURABH MUKHERJEA requires every testable year", () => {
    const f: RankerFacts = { financial: false, roceAvg10y: null, roicAvg10y: null, roeAvg10y: null, roaAvg10y: null, roePct: null, fcfPatAvg5y: null, ebitdaMarginRetention: null, debtToEquity: null, crarPct: null, nimAvg5y: null, revenueCagr5y: null, sharesCagr10y: null, pe: null };
    expect(resolveStrictModes(f, cc("SAURABH MUKHERJEA PASS", 10, 10), cats, "FAIL", null, null, null, sc)).toContain("STRICT SAURABH MUKHERJEA");
    expect(resolveStrictModes(f, cc("SAURABH MUKHERJEA PASS", 9, 10), cats, "FAIL", null, null, null, sc)).not.toContain("STRICT SAURABH MUKHERJEA");
    expect(resolveStrictModes(f, cc("NEAR PASS", 9, 10), cats, "FAIL", null, null, null, sc)).not.toContain("STRICT SAURABH MUKHERJEA");
  });

  test("QUALITY COMPOUNDER pillars (industrial)", () => {
    const f: RankerFacts = { financial: false, roceAvg10y: 20, roicAvg10y: null, roeAvg10y: null, roaAvg10y: null, roePct: null, fcfPatAvg5y: 0.8, ebitdaMarginRetention: 0.9, debtToEquity: 0.4, crarPct: null, nimAvg5y: null, revenueCagr5y: 13, sharesCagr10y: 1, pe: null };
    expect(resolveStrictModes(f, cc("FAIL", 0, 10), cats, "FAIL", null, null, null, sc)).toContain("QUALITY COMPOUNDER");

    const missReturn = { ...f, roceAvg10y: 17.9 };
    expect(resolveStrictModes(missReturn, cc("FAIL", 0, 10), cats, "FAIL", null, null, null, sc)).not.toContain("QUALITY COMPOUNDER");
    const missDebt = { ...f, debtToEquity: 0.6 };
    expect(resolveStrictModes(missDebt, cc("FAIL", 0, 10), cats, "FAIL", null, null, null, sc)).not.toContain("QUALITY COMPOUNDER");
    const missDilution = { ...f, sharesCagr10y: 2.1 };
    expect(resolveStrictModes(missDilution, cc("FAIL", 0, 10), cats, "FAIL", null, null, null, sc)).not.toContain("QUALITY COMPOUNDER");
  });

  test("QUALITY COMPOUNDER lender substitutions (ROE/CRAR/NIM stand in for ROCE/D-E/margins)", () => {
    const f: RankerFacts = { financial: true, roceAvg10y: null, roicAvg10y: null, roeAvg10y: 19, roaAvg10y: 1.6, roePct: 18, fcfPatAvg5y: null, ebitdaMarginRetention: null, debtToEquity: 20, crarPct: 16, nimAvg5y: 4, revenueCagr5y: 13, sharesCagr10y: 1, pe: null };
    expect(resolveStrictModes(f, cc("FAIL", 0, 10), cats, "FAIL", null, null, null, sc)).toContain("QUALITY COMPOUNDER");

    const thin = { ...f, crarPct: 13.9 };
    expect(resolveStrictModes(thin, cc("FAIL", 0, 10), cats, "FAIL", null, null, null, sc)).not.toContain("QUALITY COMPOUNDER");
  });

  test("VALUE + QUALITY needs fundamentals AND price AND margin of safety", () => {
    const f: RankerFacts = { financial: false, roceAvg10y: null, roicAvg10y: null, roeAvg10y: null, roaAvg10y: null, roePct: null, fcfPatAvg5y: null, ebitdaMarginRetention: null, debtToEquity: null, crarPct: null, nimAvg5y: null, revenueCagr5y: null, sharesCagr10y: null, pe: 20 };
    expect(resolveStrictModes(f, cc("FAIL", 0, 10), cats, "FAIL", 65, 12, 20, sc)).toContain("VALUE + QUALITY");

    expect(resolveStrictModes(f, cc("FAIL", 0, 10), cats, "FAIL", 40, null, 20, sc)).not.toContain("VALUE + QUALITY");

    expect(resolveStrictModes(f, cc("FAIL", 0, 10), cats, "FAIL", 59, 12, 20, sc)).not.toContain("VALUE + QUALITY");

    expect(resolveStrictModes(f, cc("FAIL", 0, 10), cats, "FAIL", 65, 12, 26, sc)).not.toContain("VALUE + QUALITY");
  });
});

describe("ranker — buildRanker (weighted LTIS, gates outrank arithmetic)", () => {
  const cats = (passed: number, failed: number): CategoryPass[] => [
    { key: "profitability", letter: "H", title: "Profitability", passed, failed, testable: passed + failed, passPct: passed + failed > 0 ? Math.round((passed / (passed + failed)) * 100) : null, verdict: "x", verdictKind: "good" },
    { key: "growth", letter: "G", title: "Growth", passed, failed, testable: passed + failed, passPct: passed + failed > 0 ? Math.round((passed / (passed + failed)) * 100) : null, verdict: "x", verdictKind: "good" },
  ];
  const noGates: HardGateReport = { anyTriggered: false, triggeredCount: 0, gates: [], effect: "none" };
  const ccFail: CoffeeCanResult = ({ status: "FAIL", yearsTested: 10, yearsPassed: 3, yearsFailed: 7, yearsMissing: 0, strictYearByYear: true, revenueGrowthThresholdPct: 10, roceThresholdPct: 15, years: [], summary: "", methodology: "" }) as CoffeeCanResult;
  const baseFacts: RankerFacts = {
    financial: false, roceAvg10y: 20, roicAvg10y: 15, roeAvg10y: null, roaAvg10y: null,
    roePct: null, fcfPatAvg5y: 0.8, ebitdaMarginRetention: 0.9, debtToEquity: 0.3,
    crarPct: null, nimAvg5y: null, revenueCagr5y: 12, sharesCagr10y: 1, pe: 20,
  };

  test("rule-mode pass% is the unweighted pass rate across every category", () => {
    const r = buildRanker({ facts: baseFacts, categories: cats(7, 3), gates: noGates, coffeeCan: ccFail, defensiveVerdict: "FAIL", mosBasePct: null, mosConservativePct: null }, DEFAULT_RULE_CONFIG);
    expect(r.ruleModeScorePct).toBe(70);
  });

  test("weights normalize to 100% and each pillar documents its derivation", () => {
    const r = buildRanker({ facts: baseFacts, categories: cats(10, 0), gates: noGates, coffeeCan: ccFail, defensiveVerdict: "FAIL", mosBasePct: 20, mosConservativePct: 10, weights: { businessQuality: 40 } }, DEFAULT_RULE_CONFIG);
    const sum = Object.values(r.weightsUsed).reduce((s, v) => s + v, 0);
    expect(approx(sum, 100, 0.01)).toBe(true);
    expect(r.weightsUsed.businessQuality).toBeGreaterThan(30);
    for (const p of r.pillars) {
      expect(p.how.length).toBeGreaterThan(20);
      expect(p.weightPct).toBeGreaterThan(0);
    }

    const bq = r.pillars.find((p) => p.key === "businessQuality")!;
    expect(bq.pillarScore).toBe(100);
  });

  test("ROCE/ROIC pillar bands: 10Y ROCE 20% (8→25 band) + ROIC 15% (5→30) → 55 (v1.0.10 — MOVED from 56 by the one-rounding rule)", () => {
    const r = buildRanker({ facts: baseFacts, categories: cats(10, 0), gates: noGates, coffeeCan: ccFail, defensiveVerdict: "FAIL", mosBasePct: null, mosConservativePct: null }, DEFAULT_RULE_CONFIG);
    const roce = r.pillars.find((p) => p.key === "roceRoic")!;

    expect(roce.pillarScore).toBe(55);
  });

  test("v1.0.10 ranker soft pillar: the mid-band is EXACTLY the old linear value, the band EDGES ease (no cliff)", () => {

    const mid = buildRanker(
      { facts: { ...baseFacts, roceAvg10y: 16.5, roicAvg10y: null }, categories: cats(10, 0), gates: noGates, coffeeCan: ccFail, defensiveVerdict: "FAIL", mosBasePct: null, mosConservativePct: null },
      DEFAULT_RULE_CONFIG,
    );
    expect(mid.pillars.find((p) => p.key === "roceRoic")!.pillarScore).toBe(50);

    const edge = buildRanker(
      { facts: { ...baseFacts, roceAvg10y: 8.85, roicAvg10y: null }, categories: cats(10, 0), gates: noGates, coffeeCan: ccFail, defensiveVerdict: "FAIL", mosBasePct: null, mosConservativePct: null },
      DEFAULT_RULE_CONFIG,
    );
    expect(edge.pillars.find((p) => p.key === "roceRoic")!.pillarScore).toBe(3);

    const lo = buildRanker(
      { facts: { ...baseFacts, roceAvg10y: 8, roicAvg10y: null }, categories: cats(10, 0), gates: noGates, coffeeCan: ccFail, defensiveVerdict: "FAIL", mosBasePct: null, mosConservativePct: null },
      DEFAULT_RULE_CONFIG,
    );
    expect(lo.pillars.find((p) => p.key === "roceRoic")!.pillarScore).toBe(0);
    const hi = buildRanker(
      { facts: { ...baseFacts, roceAvg10y: 25, roicAvg10y: null }, categories: cats(10, 0), gates: noGates, coffeeCan: ccFail, defensiveVerdict: "FAIL", mosBasePct: null, mosConservativePct: null },
      DEFAULT_RULE_CONFIG,
    );
    expect(hi.pillars.find((p) => p.key === "roceRoic")!.pillarScore).toBe(100);
  });

  test("missing pillars shrink the denominator — the score is never faked from absent data", () => {
    const sparse: RankerFacts = { financial: false, roceAvg10y: null, roicAvg10y: null, roeAvg10y: null, roaAvg10y: null, roePct: null, fcfPatAvg5y: null, ebitdaMarginRetention: null, debtToEquity: null, crarPct: null, nimAvg5y: null, revenueCagr5y: null, sharesCagr10y: null, pe: null };
    const r = buildRanker({ facts: sparse, categories: cats(0, 0), gates: noGates, coffeeCan: ccFail, defensiveVerdict: "DATA GAP", mosBasePct: null, mosConservativePct: null }, DEFAULT_RULE_CONFIG);
    expect(r.longTermInvestmentScore).toBeNull();
    expect(r.summary).toContain("score not computable");
  });

  test("a triggered hard gate marks the stock GATED regardless of its score", () => {
    const gates: HardGateReport = { anyTriggered: true, triggeredCount: 1, gates: [], effect: "gated" };
    const r = buildRanker({ facts: baseFacts, categories: cats(10, 0), gates, coffeeCan: ccFail, defensiveVerdict: "FAIL", mosBasePct: 20, mosConservativePct: 10 }, DEFAULT_RULE_CONFIG);
    expect(r.gated).toBe(true);
    expect(r.summary).toContain("GATED");
    expect(r.summary).toContain("outrank arithmetic");
  });

  test("mode label follows the input (RULE MODE vs RANKING MODE)", () => {
    expect(buildRanker({ facts: baseFacts, categories: cats(10, 0), gates: noGates, coffeeCan: ccFail, defensiveVerdict: "FAIL", mosBasePct: null, mosConservativePct: null, mode: "RULE" }, DEFAULT_RULE_CONFIG).mode).toBe("RULE MODE");
    expect(buildRanker({ facts: baseFacts, categories: cats(10, 0), gates: noGates, coffeeCan: ccFail, defensiveVerdict: "FAIL", mosBasePct: null, mosConservativePct: null, mode: "RANKING" }, DEFAULT_RULE_CONFIG).mode).toBe("RANKING MODE");
  });
});

describe("facts — bvpsCagr5y uses the YEAR SPAN, not the point count (v4.16.4)", () => {
  const bvpsRow = (year: number, equity: number | null, shares: number | null) =>
    fy({ fiscalYear: `FY${year}`, year, equity, shares });

  test("dense 6-year window: 5-year span CAGR (unchanged behaviour)", () => {

    const rows = [100, 110, 121, 133.1, 146.41, 161.051].map((e, i) => bvpsRow(2020 + i, e, 100));
    const f = buildRuleFacts(profile(), rows);
    expect(approx(f.bvpsCagr5y!, 10, 0.01)).toBe(true);
  });

  test("sparse window (one missing year): the exponent is the 5-YEAR span, not 4 points", () => {

    const rows = [
      bvpsRow(2020, 100, 100),
      bvpsRow(2021, 110, 100),
      bvpsRow(2022, null, 100),
      bvpsRow(2023, 133.1, 100),
      bvpsRow(2024, 146.41, 100),
      bvpsRow(2025, 161.051, 100),
    ];
    const f = buildRuleFacts(profile(), rows);
    expect(approx(f.bvpsCagr5y!, 10, 0.01)).toBe(true);
  });

  test("two adjacent points (1-year span): refused — a 1-year growth is not a 5y CAGR", () => {
    const rows = [
      bvpsRow(2020, null, 100),
      bvpsRow(2021, null, 100),
      bvpsRow(2022, null, 100),
      bvpsRow(2023, null, 100),
      bvpsRow(2024, 100, 100),
      bvpsRow(2025, 161.051, 100),
    ];
    const f = buildRuleFacts(profile(), rows);
    expect(f.bvpsCagr5y).toBeNull();
  });

  test("two points 5 years apart: the span is honest (5), never the point count (1)", () => {

    const rows = [
      bvpsRow(2020, 100, 100),
      bvpsRow(2021, null, 100),
      bvpsRow(2022, null, 100),
      bvpsRow(2023, null, 100),
      bvpsRow(2024, null, 100),
      bvpsRow(2025, 161.051, 100),
    ];
    const f = buildRuleFacts(profile(), rows);
    expect(approx(f.bvpsCagr5y!, 10, 0.01)).toBe(true);
  });

  test("non-positive endpoints refuse (never a fractional-power NaN)", () => {
    const rows = [bvpsRow(2020, -50, 100), bvpsRow(2021, 110, 100), bvpsRow(2022, 121, 100), bvpsRow(2023, 133.1, 100), bvpsRow(2024, 146.41, 100), bvpsRow(2025, 161.051, 100)];
    const f = buildRuleFacts(profile(), rows);
    expect(f.bvpsCagr5y).toBeNull();
  });
});

const num2 = (v: number | null | undefined): number => v as number;

describe("Task 6-a facts — pCfo / numAnalysts / epsAvg7y / coverage stats / asset tiers", () => {
  test("pCfo mirrors pFcf: mcap ÷ latest CFO, negative CFO refuses", () => {
    const cRowsLocal = compounder();
    const cLast = cRowsLocal[cRowsLocal.length - 1];
    const f = buildRuleFacts(compounderProfile(), cRowsLocal);
    expect(f.pCfo).not.toBeNull();
    expect(approx(f.pCfo, 5000 / num2(cLast.cfo), 0.01)).toBe(true);

    const lossF = buildRuleFacts(profile(), lossMakerYears());
    expect(lossF.pCfo).toBeNull();

    expect(approx(buildRuleFacts(profile(), gapperYears()).pCfo, 5000 / 13, 0.01)).toBe(true);
  });

  test("numAnalysts flows from the ConsensusCtx; absent ctx stays null", () => {
    const noCtx = buildRuleFacts(bankProfile(), bankYears());
    expect(noCtx.numAnalysts).toBeNull();
    const withCtx = buildRuleFacts(bankProfile(), bankYears(), undefined, { forwardPe: 18.4, targetMeanPrice: 610, numAnalysts: 12 });
    expect(withCtx.numAnalysts).toBe(12);
    const zero = buildRuleFacts(bankProfile(), bankYears(), undefined, { forwardPe: 18.4, numAnalysts: 0 });
    expect(zero.numAnalysts).toBe(0);
  });

  test("epsAvg7y = mean of the last 7 non-null EPS; below 4 points refuses", () => {
    const cRowsLocal = compounder();
    const f = buildRuleFacts(compounderProfile(), cRowsLocal);
    const epsLast7 = cRowsLocal.slice(-7).map((r) => num2(r.eps));
    expect(approx(f.epsAvg7y, epsLast7.reduce((s, x) => s + x, 0) / 7, 0.001)).toBe(true);

    const thin = buildRuleFacts(profile(), [fy({ year: 2024, eps: 10 }), fy({ year: 2025, eps: 11 })]);
    expect(thin.epsAvg7y).toBeNull();
    expect(buildRuleFacts(profile(), gapperYears()).epsAvg7y).toBeNull();
  });

  test("ttmEps = sum of the last 4 CONSECUTIVE quarterly EPS; gaps and short records refuse [A3]", () => {
    const q = (end: string, eps: number | null): QuarterlyEpsWindow => ({ periodEndKey: end, eps });

    const good: QuarterlyEpsWindow[] = [
      q("2024-03-31", 5), q("2024-06-30", 6), q("2024-09-30", 7), q("2024-12-31", 8),
    ];
    const fGood = buildRuleFacts(profile(), [fy({ year: 2024, eps: 22 }), fy({ year: 2025, eps: 26 })], undefined, undefined, undefined, good);
    expect(fGood.ttmEps).toBe(26);

    const noWin = buildRuleFacts(profile(), [fy({ year: 2025, eps: 26 })]);
    expect(noWin.ttmEps).toBeNull();

    expect(buildRuleFacts(profile(), [fy({ year: 2025, eps: 26 })], undefined, undefined, undefined, good.slice(1)).ttmEps).toBeNull();

    const gappy: QuarterlyEpsWindow[] = [
      q("2024-03-31", 5), q("2024-06-30", 6), q("2024-12-31", 8), q("2025-03-31", 9),
    ];
    expect(buildRuleFacts(profile(), [fy({ year: 2025, eps: 26 })], undefined, undefined, undefined, gappy).ttmEps).toBeNull();

    const hole: QuarterlyEpsWindow[] = [
      q("2024-03-31", 5), q("2024-06-30", null), q("2024-09-30", 7), q("2024-12-31", 8),
    ];
    expect(buildRuleFacts(profile(), [fy({ year: 2025, eps: 26 })], undefined, undefined, undefined, hole).ttmEps).toBeNull();

    const five: QuarterlyEpsWindow[] = [
      q("2023-09-30", 1), q("2024-03-31", 5), q("2024-06-30", 6), q("2024-09-30", 7), q("2024-12-31", 8),
    ];
    expect(buildRuleFacts(profile(), [fy({ year: 2025, eps: 26 })], undefined, undefined, undefined, five).ttmEps).toBe(26);
  });

  test("interestCoverageAvg7y / Min10y from the per-year EBIT÷interest series", () => {
    const cRowsLocal = compounder();
    const f = buildRuleFacts(compounderProfile(), cRowsLocal);
    const cov = (r: (typeof cRowsLocal)[number]) => num2(r.ebit) / num2(r.interestExpense);
    const last7 = cRowsLocal.slice(-7).map(cov);
    expect(approx(f.interestCoverageAvg7y, last7.reduce((s, x) => s + x, 0) / 7, 0.01)).toBe(true);
    expect(approx(f.interestCoverageMin10y, Math.min(...cRowsLocal.slice(-10).map(cov)), 0.01)).toBe(true);

    const noInterest = buildRuleFacts(bankProfile(), bankYears());
    expect(noInterest.interestCoverageAvg7y).toBeNull();
    expect(noInterest.interestCoverageMin10y).toBeNull();

    expect(buildRuleFacts(profile(), gapperYears()).interestCoverageAvg7y).toBeNull();
  });

});

describe("T3.3 — robust stability legs (median norm + winsorized band)", () => {
  const ca = DEFAULT_RULE_CONFIG.competitiveAdvantage;
  const pr = DEFAULT_RULE_CONFIG.profitability;
  const consumer = DEFAULT_RULE_CONFIG.consumer;

  const WINDFALL_GM = [40, 41, 42, 43, 44, 45, 46, 47, 88, 34];

  const COVID_GM = [38, 39, 40, 40, 40, 41, 41, 42, 43, 15];

  test("CA-4 flip: one windfall year dragged the plain average and FAILED the leg; the median norm PASSES it", () => {

    const rules = competitiveAdvantageRules(
      makeFacts({
        grossMarginPct: 34,
        grossMarginAvg10y: 47,
        marginSeriesPct: { gross: WINDFALL_GM, ebitda: [], net: [], fcf: [] },
      }),
      ca,
    );
    const ca4 = byId(rules, "CA-4");
    expect(approx(ca4.actualValue, 34 / 43.5, 0.0001)).toBe(true);
    expect(ca4.status).toBe("PASS");

    expect(ca4.reason).toContain("median");
    expect(ca4.reason).toContain("outlier-proof");
    expect(ca4.formula).toContain("MEDIAN");
  });

  test("CA-5 flip: one COVID year stretched the raw band to 28pp (FAIL); the winsorized band is 6.4pp (PASS)", () => {

    const rules = competitiveAdvantageRules(
      makeFacts({
        grossMarginPct: 43,
        grossMarginAvg10y: 37.9,
        grossMarginRangePp: 28,
        marginSeriesPct: { gross: COVID_GM, ebitda: [], net: [], fcf: [] },
      }),
      ca,
    );
    const ca5 = byId(rules, "CA-5");
    expect(approx(ca5.actualValue, 6.4, 0.0001)).toBe(true);
    expect(ca5.status).toBe("PASS");
    expect(ca5.reason).toContain("winsorized");
    expect(ca5.formula).toContain("winsorized");
  });

  test("CA-5 genuine instability still fails after winsorizing (the robust band is not a free pass)", () => {

    const atBoundary = competitiveAdvantageRules(
      makeFacts({ marginSeriesPct: { gross: [20, 32, 20, 32, 20, 32, 20, 32, 20, 32], ebitda: [], net: [], fcf: [] } }),
      ca,
    );
    expect(approx(byId(atBoundary, "CA-5").actualValue, 12.0, 0.0001)).toBe(true);
    expect(byId(atBoundary, "CA-5").status).toBe("PASS");
    const beyond = competitiveAdvantageRules(
      makeFacts({ marginSeriesPct: { gross: [20, 32, 20, 32, 20, 32, 20, 32, 20, 33], ebitda: [], net: [], fcf: [] } }),
      ca,
    );
    expect(approx(byId(beyond, "CA-5").actualValue, 12.1, 0.0001)).toBe(true);
    expect(byId(beyond, "CA-5").status).toBe("FAIL");
  });

  test("PR-5 flip: the windfall year fails the plain-average stability test, passes the median norm (0.8 floor)", () => {

    const legacy = profitabilityRules(
      makeFacts({ grossMarginPct: 35, grossMarginAvg10y: 47 }),
      pr,
    );
    expect(approx(byId(legacy, "PR-5").actualValue, 35 / 47, 0.0001)).toBe(true);
    expect(byId(legacy, "PR-5").status).toBe("FAIL");
    const robust = profitabilityRules(
      makeFacts({
        grossMarginPct: 35,
        grossMarginAvg10y: 47,
        marginSeriesPct: { gross: WINDFALL_GM, ebitda: [], net: [], fcf: [] },
      }),
      pr,
    );
    expect(approx(byId(robust, "PR-5").actualValue, 35 / 43.5, 0.0001)).toBe(true);
    expect(byId(robust, "PR-5").status).toBe("PASS");
    expect(byId(robust, "PR-5").reason).toContain("MEDIAN");
    expect(byId(robust, "PR-5").formula).toContain("MEDIAN");
  });

  test("PR-6/PR-8/PR-9 ride their own series' median; clean series ⇒ median = mean ⇒ identical verdicts", () => {

    const clean = [24.4, 25.4, 26.4, 26.4, 26.4, 26.4, 26.4, 26.4, 27.4, 28.4];
    const rules = profitabilityRules(
      makeFacts({
        ebitdaMarginPct: 26.4, ebitdaMarginAvg10y: 26.4,
        netMarginPct: 26.4, netMarginAvg10y: 26.4,
        fcfMarginPct: 26.4, fcfMarginAvg10y: 26.4,
        marginSeriesPct: { gross: [], ebitda: clean, net: clean, fcf: clean },
      }),
      pr,
    );
    for (const id of ["PR-6", "PR-8", "PR-9"]) {
      expect(approx(byId(rules, id).actualValue, 1, 0.0001)).toBe(true);
      expect(byId(rules, id).status).toBe("PASS");
    }

    const mixed = profitabilityRules(
      makeFacts({
        ebitdaMarginPct: 35, ebitdaMarginAvg10y: 47,
        netMarginPct: 26.4, netMarginAvg10y: 26.4,
        marginSeriesPct: { gross: [], ebitda: WINDFALL_GM, net: clean, fcf: [] },
      }),
      pr,
    );
    expect(approx(byId(mixed, "PR-6").actualValue, 35 / 43.5, 0.0001)).toBe(true);
    expect(byId(mixed, "PR-6").status).toBe("PASS");
    expect(approx(byId(mixed, "PR-8").actualValue, 1, 0.0001)).toBe(true);
  });

  test("PR-7 (EBIT margin) deliberately stays DATA UNAVAILABLE even with the series present", () => {

    const rules = profitabilityRules(
      makeFacts({
        ebitMarginPct: 20,
        marginSeriesPct: { gross: WINDFALL_GM, ebitda: [], net: [], fcf: [] },
      }),
      pr,
    );
    expect(byId(rules, "PR-7").status).toBe("DATA UNAVAILABLE");
  });

  test("CN-2 (consumer margin stability) rides the EBITDA series' median", () => {

    const legacy = consumerRules(
      makeFacts({ sectorEngineKey: "consumer", ebitdaMarginPct: 35, ebitdaMarginRetention: 35 / 47 }),
      consumer,
    );
    expect(byId(legacy, "CN-2").status).toBe("FAIL");
    const robust = consumerRules(
      makeFacts({
        sectorEngineKey: "consumer",
        ebitdaMarginPct: 35,
        ebitdaMarginRetention: 35 / 47,
        marginSeriesPct: { gross: [], ebitda: WINDFALL_GM, net: [], fcf: [] },
      }),
      consumer,
    );
    expect(approx(byId(robust, "CN-2").actualValue, 35 / 43.5, 0.0001)).toBe(true);
    expect(byId(robust, "CN-2").status).toBe("PASS");
    expect(byId(robust, "CN-2").reason).toContain("MEDIAN");
  });

  test("legacy fallback: fact bases WITHOUT the series keep the exact old numbers (byte-identical path)", () => {

    const rules = competitiveAdvantageRules(
      makeFacts({ grossMarginPct: 45, grossMarginAvg10y: 60, grossMarginRangePp: 12 }),
      ca,
    );
    expect(approx(byId(rules, "CA-4").actualValue, 45 / 60, 0.0001)).toBe(true);
    expect(byId(rules, "CA-4").status).toBe("PASS");
    expect(byId(rules, "CA-4").formula).not.toContain("MEDIAN");
    expect(byId(rules, "CA-5").actualValue).toBe(12);
    expect(byId(rules, "CA-5").status).toBe("PASS");
    expect(byId(rules, "CA-5").formula).not.toContain("winsorized");
  });

  test("all-null series: honest DATA UNAVAILABLE for CA-4 (no norm), legacy band fallback for CA-5", () => {

    const rules = competitiveAdvantageRules(
      makeFacts({
        grossMarginPct: 40,
        grossMarginAvg10y: 40,
        grossMarginRangePp: 9,
        marginSeriesPct: { gross: [null, null, null, null], ebitda: [], net: [], fcf: [] },
      }),
      ca,
    );
    expect(byId(rules, "CA-4").status).toBe("DATA UNAVAILABLE");
    expect(byId(rules, "CA-5").actualValue).toBe(9);
  });

  test("buildRuleFacts carries the per-year series end-to-end (constant-margin fixture ⇒ median = mean)", () => {

    const rows = compounder();
    const f = buildRuleFacts(compounderProfile(), rows);
    expect(f.marginSeriesPct?.gross).toHaveLength(rows.length);
    for (const v of f.marginSeriesPct?.gross ?? []) expect(approx(v, 55, 0.01)).toBe(true);
    const caRules = competitiveAdvantageRules(f, ca);
    expect(approx(byId(caRules, "CA-4").actualValue, 1, 0.001)).toBe(true);
    const prRules = profitabilityRules(f, pr);
    expect(approx(byId(prRules, "PR-5").actualValue, 1, 0.001)).toBe(true);
  });
});
