import type { RuleResult, RuleGroup } from "../types";
import type { RuleFacts } from "./facts";
import type { FinancialStrengthConfig } from "./config";
import { tally, numericRule, fmtX, fmtYears, fmtCr } from "./helpers";

export function financialStrengthRules(f: RuleFacts, c: FinancialStrengthConfig): RuleResult[] {
  const engine = "Financial Strength";
  const L = f.latestLabel;
  const out: RuleResult[] = [];

  out.push(
    numericRule({
      ruleId: "FS-1",
      ruleName: "Current ratio",
      engine,
      formula: "Current assets ÷ current liabilities",
      inputs: [`Current assets ${L}: ${f.latest?.currentAssets != null ? fmtCr(f.latest.currentAssets) : "unavailable"}`, `Current liabilities ${L}: ${f.latest?.currentLiabilities != null ? fmtCr(f.latest.currentLiabilities) : "unavailable"}`],
      bound: "min",
      threshold: c.minCurrentRatio,
      actualValue: f.currentRatio,
      format: fmtX,
      reasonPass: () => "Short-term obligations are comfortably covered.",
      reasonFail: (v) => `Current liabilities exceed current assets at ${v.toFixed(2)}× — near-term funding risk.`,
      notApplicable: f.financial,
      reasonNa: "Banks/NBFCs are in the business of maturity transformation — a classified current ratio is not a meaningful lens (stated exclusion).",
      dataPeriod: L,
    }),
    numericRule({
      ruleId: "FS-2",
      ruleName: "Quick ratio (acid test)",
      engine,
      formula: "(Current assets − inventory) ÷ current liabilities — strips the least liquid current asset",
      inputs: [`Inventory ${L}: ${f.latest?.inventory != null ? fmtCr(f.latest.inventory) : "not held/unavailable"}`],
      bound: "min",
      threshold: c.minQuickRatio,
      actualValue: f.quickRatio,
      format: fmtX,
      reasonPass: () => "Even without selling inventory, current liabilities are covered.",
      reasonFail: (v) => `Only ${v.toFixed(2)}× coverage excluding inventory — liquidity depends on selling stock or collecting receivables fast.`,
      notApplicable: f.financial,
      reasonNa: "Not meaningful for lenders (no trading inventory; classified balance-sheet lens).",
      dataPeriod: L,
    }),
    numericRule({
      ruleId: "FS-3",
      ruleName: "Debt / Equity",
      engine,
      formula: "Total debt ÷ shareholders' equity",
      inputs: [`Total debt: ${f.totalDebtCr !== null ? fmtCr(f.totalDebtCr) : "unavailable"}`, `Equity: ${f.latest?.equity != null ? fmtCr(f.latest.equity) : "unavailable"}`],
      bound: "max",
      threshold: c.maxDebtToEquity,
      actualValue: f.debtToEquity,
      format: fmtX,
      reasonPass: () => "Equity cushion is large relative to borrowings.",
      reasonFail: (v) => `Borrowings are ${v.toFixed(2)}× equity — solvency depends on continued earnings and refinancing access.`,
      notApplicable: f.financial,
      reasonNa: "Gross D/E is structurally high for lenders (deposits are raw material); capital adequacy (CRAR) is the correct lens — evaluated in the sector engine (Banks).",
      dataPeriod: L,
    }),
    numericRule({
      ruleId: "FS-4",
      ruleName: "Net debt / EBITDA",
      engine,
      formula: "(Total debt − cash) ÷ EBITDA — years of operating earnings to clear net debt",
      inputs: [`Net debt: ${f.netDebtCr !== null ? fmtCr(f.netDebtCr) : "unavailable"}`, `EBITDA ${L}: ${f.latest?.ebitda != null ? fmtCr(f.latest.ebitda) : "unavailable"}`],
      bound: "max",
      threshold: c.maxNetDebtToEbitda,
      actualValue: f.netDebtToEbitda,
      format: fmtX,
      reasonPass: (v) => `${v.toFixed(1)}× net debt/EBITDA — a manageable debt load.`,
      reasonFail: (v) => `${v.toFixed(1)}× net debt/EBITDA — the debt load is heavy relative to earnings capacity.`,
      notApplicable: f.financial,
      reasonNa: "EBITDA-based leverage is not meaningful for lenders (interest is their cost of goods); capital adequacy and asset quality carry the judgment — see the sector engine.",
      dataPeriod: L,
    }),
    numericRule({
      ruleId: "FS-5",
      ruleName: "Interest coverage",
      engine,
      formula: "EBIT ÷ interest expense",
      inputs: [`EBIT ${L}: ${f.latest?.ebit != null ? fmtCr(f.latest.ebit) : "unavailable"}`, `Interest ${L}: ${f.latest?.interestExpense != null ? fmtCr(f.latest.interestExpense) : "unavailable"}`],
      bound: "min",
      threshold: c.minInterestCoverage,
      actualValue: f.interestCoverage,
      format: fmtX,
      reasonPass: (v) => `Operating earnings cover interest ${v.toFixed(1)}× — debt service is comfortable.`,
      reasonFail: (v) => `EBIT covers interest only ${v.toFixed(1)}× — earnings slippage would pressurize debt service.`,
      notApplicable: f.financial,
      reasonNa: "Interest is a lender's raw material, not a fixed charge to cover from EBIT.",
      dataPeriod: L,
    }),
    numericRule({
      ruleId: "FS-6",
      ruleName: "Debt / FCF",
      engine,
      formula: "Total debt ÷ free cash flow — years of free cash to extinguish all debt",
      inputs: [`FCF ${L}: ${f.latest?.fcf != null ? fmtCr(f.latest.fcf) : "unavailable"}`],
      bound: "max",
      threshold: c.maxDebtToFcf,
      actualValue: f.debtToFcfYears,
      format: fmtYears,
      reasonPass: (v) => `All debt could be retired with ${v.toFixed(1)} years of free cash flow.`,
      reasonFail: (v) => `It would take ${v.toFixed(1)} years of free cash flow to clear the debt — repayment capacity is stretched (negative FCF makes this undefined and the rule is not evaluated).`,
      notApplicable: f.financial,
      reasonNa: "FCF-based repayment capacity is an operating-business lens.",
      dataPeriod: L,
    }),
    numericRule({
      ruleId: "FS-7",
      ruleName: "CFO / Debt",
      engine,

      formula: "Operating cash flow ÷ total debt — the share of total debt one year of operating cash flow covers",
      inputs: [`CFO ${L}: ${f.latest?.cfo != null ? fmtCr(f.latest.cfo) : "unavailable"}`, `Total debt: ${f.totalDebtCr !== null ? fmtCr(f.totalDebtCr) : "unavailable"}`],
      bound: "min",
      threshold: c.minCfoToDebt,
      actualValue: f.cfoToDebtYears !== null && f.cfoToDebtYears > 0 ? 1 / f.cfoToDebtYears : null,
      format: (v) => `${(v * 100).toFixed(0)}%`,
      reasonPass: () => "Operating cash flow alone retires the debt stack within the bound.",
      reasonFail: (v) => `A year of operating cash flow covers only ${(v * 100).toFixed(0)}% of total debt — repayment depends on refinancing.`,
      notApplicable: f.financial,
      reasonNa: "For lenders, deposits flow through operations; CFO/total-debt is not a repayment lens.",
      dataPeriod: L,
    })
  );

  return out;
}

export function financialStrengthGroup(rules: RuleResult[]): RuleGroup {
  const counts = tally(rules);
  const evaluable = counts.passed + counts.failed;
  const verdict = (() => {
    if (rules.length > 0 && rules.every((r) => r.status === "NOT APPLICABLE")) return "NOT ASSESSABLE (FINANCIAL)";
    if (counts.dataUnavailable >= 3) return "NOT ASSESSABLE (FINANCIAL)";
    if (counts.failed === 0) return "STRONG";
    if (counts.failed <= 2) return "ADEQUATE";
    return "WEAK";
  })();
  const verdictKind =
    verdict === "STRONG" ? "good" : verdict === "ADEQUATE" ? "warn" : verdict.startsWith("NOT ASSESSABLE") ? "neutral" : "bad";
  return {
    key: "financial-strength",
    engine: "Financial Strength",
    title: "Financial Strength",
    methodology:
      "Liquidity and solvency tests with explicit applicability: current ratio, quick ratio, debt/equity, net debt/EBITDA, interest coverage, debt/FCF and CFO/debt. Ratios that are inappropriate for financial companies (banks/NBFCs) are marked NOT APPLICABLE with the reason — the company is never hidden, and the group verdict becomes NOT ASSESSABLE rather than silently passing or failing.",
    verdict,
    verdictKind,
    verdictWhy:
      verdict === "STRONG"
        ? `All ${evaluable} applicable strength tests pass.`
        : verdict === "ADEQUATE"
          ? `${counts.failed} of ${evaluable} tests fail — strength is adequate but watch the specific failures.`
          : verdict === "WEAK"
            ? `${counts.failed} of ${evaluable} tests fail — the balance sheet is a real risk factor.`
            : "Lender balance sheets are analysed via capital adequacy and asset quality, which this dataset does not carry — strength is NOT ASSESSABLE rather than guessed.",
    rules,
    counts,
  };
}
