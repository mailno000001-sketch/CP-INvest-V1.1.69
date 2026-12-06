import type { RuleResult, RuleGroup } from "../types";
import type { RuleFacts } from "./facts";
import type { CashFlowConfig } from "./config";
import { tally, numericRule, rule, fmtPct, fmtX } from "./helpers";

export function cashFlowRules(f: RuleFacts, c: CashFlowConfig): RuleResult[] {
  const engine = "Cash Flow";
  const L = f.latestLabel;

  const fcfDisclosed = f.fcfDisclosedYears ?? f.yearsCount;

  return [
    numericRule({
      ruleId: "CF-1",
      ruleName: "FCF-positive years",
      engine,
      formula: "Years with FCF > 0 ÷ disclosed-FCF years ≥ threshold (a record that never disclosed FCF abstains rather than accuse)",
      inputs: [
        `FCF > 0 in ${f.fcfPositiveYears} of ${fcfDisclosed} disclosed FCF years`,
        fcfDisclosed === f.yearsCount
          ? `FCF disclosed in every year of ${f.periodLabel}`
          : `FCF disclosed in ${fcfDisclosed} of ${f.yearsCount} years on record — the ratio reflects disclosed years only`,
      ],
      bound: "min",
      threshold: c.minFcfPositiveYearsPct,
      actualValue: fcfDisclosed > 0 ? (f.fcfPositiveYears / fcfDisclosed) * 100 : null,
      format: (v) => `${fmtPct(v)} of years`,
      reasonPass: (v) => `Free cash flow is positive in ${v.toFixed(0)}% of disclosed-FCF years — the business funds itself.`,
      reasonFail: (v) => `Free cash flow is positive in only ${v.toFixed(0)}% of disclosed-FCF years — growth is repeatedly financed externally.`,
      notApplicable: f.financial || fcfDisclosed === 0,
      reasonNa: f.financial
        ? "FCF (CFO − capex) is an operating-business construct; for lenders, cash generation is judged through ROE, NIM and credit cost in the sector engine."
        : "Free cash flow was never disclosed in the stored record — abstain rather than accuse (the persistence ratio would be a vacuous 0%).",
      dataPeriod: f.periodLabel,
    }),
    numericRule({
      ruleId: "CF-2",
      ruleName: "5Y FCF CAGR",
      engine,
      formula: "(FCF_latest ÷ FCF_5Y-ago)^(1/5) − 1 ≥ threshold",
      inputs: [`FCF ${L}: ${f.latest?.fcf != null ? `₹${Math.round(f.latest.fcf).toLocaleString("en-IN")} cr` : "unavailable"}`],
      bound: "min",
      threshold: c.minFcfCagr5yPct,
      actualValue: f.fcfCagr5y,
      format: fmtPct,
      reasonPass: (v) => `Free cash flow compounds at ${v.toFixed(1)}%/yr — the cash engine grows.`,
      reasonFail: (v) => `Free cash flow compounds at ${v.toFixed(1)}%/yr — cash generation is shrinking despite the P&L.`,
      notApplicable: f.financial,
      reasonNa: "Not applicable to lenders (no capex-based FCF).",
      dataPeriod: f.periodLabel,
    }),
    numericRule({
      ruleId: "CF-3",
      ruleName: "FCF margin",
      engine,
      formula: "FCF ÷ revenue ≥ threshold",
      inputs: [`Revenue ${L}: ${f.latest?.revenue != null ? `₹${Math.round(f.latest.revenue).toLocaleString("en-IN")} cr` : "unavailable"}`, `FCF ${L}: ${f.latest?.fcf != null ? `₹${Math.round(f.latest.fcf).toLocaleString("en-IN")} cr` : "unavailable"}`],
      bound: "min",
      threshold: c.minFcfMarginPct,
      actualValue: f.fcfMarginPct,
      format: fmtPct,
      reasonPass: (v) => `${v.toFixed(1)}% of every revenue rupee converts to free cash.`,
      reasonFail: (v) => `Only ${v.toFixed(1)}% of revenue converts to free cash — the model absorbs cash to grow (or profits are not cash).`,
      notApplicable: f.financial,
      reasonNa: "Not applicable to lenders.",
      dataPeriod: L,
    }),
    numericRule({
      ruleId: "CF-4",
      ruleName: "Accrual conversion (CFO/PAT, 5Y average)",
      engine,
      formula: "Average (operating cash flow ÷ net profit) over 5 years ≥ threshold",
      inputs: [`CFO/PAT series: last 5 years`],
      bound: "min",
      threshold: c.minCfoPatAvg5y,
      actualValue: f.cfoPatAvg5y,
      format: fmtX,
      reasonPass: (v) => `CFO/PAT averages ${v.toFixed(2)}× — reported profits arrive as cash.`,
      reasonFail: (v) => `CFO/PAT averages only ${v.toFixed(2)}× — a meaningful share of profit lives in receivables/inventory, not the bank account.`,
      dataPeriod: f.periodLabel,
    }),
    numericRule({
      ruleId: "CF-5",
      ruleName: "FCF conversion of profits",
      engine,
      formula: "Average (FCF ÷ PAT) over 5 years ≥ threshold",
      inputs: [`FCF/PAT series: last 5 years`],
      bound: "min",
      threshold: 0.5,
      actualValue: f.fcfPatAvg5y,
      format: fmtX,
      reasonPass: (v) => `FCF/PAT averages ${v.toFixed(2)}× — after reinvestment, cash still reaches shareholders.`,
      reasonFail: (v) => `FCF/PAT averages only ${v.toFixed(2)}× — reinvestment consumes most of the profit.`,
      notApplicable: f.financial,
      reasonNa: "Not applicable to lenders.",
      dataPeriod: f.periodLabel,
    }),

    rule({
      ruleId: "CF-6",
      ruleName: "Cash growth keeps pace with profit growth",
      engine,
      formula: `5Y FCF CAGR ≥ 5Y PAT CAGR − ${c.fcfVsPatCagrTolerancePp}pp (dynamic threshold: set by the PAT growth actually delivered)`,
      inputs: [
        `5Y FCF CAGR: ${f.fcfCagr5y !== null ? fmtPct(f.fcfCagr5y) : "unavailable"}`,
        `5Y PAT CAGR: ${f.patCagr5y !== null ? fmtPct(f.patCagr5y) : "unavailable"}`,
      ],
      threshold: `≥ ${(f.patCagr5y !== null ? f.patCagr5y - c.fcfVsPatCagrTolerancePp : 0).toFixed(1)}%`,
      actual: f.fcfCagr5y !== null ? fmtPct(f.fcfCagr5y) : "unavailable",
      actualValue: f.fcfCagr5y,
      status:
        f.financial
          ? "NOT APPLICABLE"
          : f.fcfCagr5y === null || f.patCagr5y === null
            ? "DATA UNAVAILABLE"
            : f.fcfCagr5y >= f.patCagr5y - c.fcfVsPatCagrTolerancePp
              ? "PASS"
              : "FAIL",
      reason:
        f.financial
          ? "Lender cash-flow growth is judged through the book (NIM, credit cost) in the sector engine — FCF-vs-PAT is an operating-business lens."
          : f.fcfCagr5y === null || f.patCagr5y === null
            ? "FCF or PAT growth not computable on this record — not evaluated rather than guessed."
            : f.fcfCagr5y >= f.patCagr5y - c.fcfVsPatCagrTolerancePp
              ? `FCF compounds at ${f.fcfCagr5y.toFixed(1)}%/yr vs PAT ${f.patCagr5y.toFixed(1)}%/yr — cash generation keeps pace with accounting profit.`
              : `FCF compounds at ${f.fcfCagr5y.toFixed(1)}%/yr while PAT grows at ${f.patCagr5y.toFixed(1)}%/yr — profits are increasingly accrual-based; demand an explanation.`,
      dataPeriod: f.periodLabel,
    }),
  ];
}

export function cashFlowGroup(rules: RuleResult[]): RuleGroup {
  const counts = tally(rules);
  const evaluable = counts.passed + counts.failed;
  const verdict = (() => {
    if (evaluable === 0) return "NOT ASSESSABLE";
    if (counts.failed === 0) return "STRONG";
    if (counts.failed <= 2) return "ADEQUATE";
    return "WEAK";
  })();
  const verdictKind =
    verdict === "STRONG" ? "good" : verdict === "ADEQUATE" ? "warn" : verdict === "NOT ASSESSABLE" ? "neutral" : "bad";
  return {
    key: "cash-flow",
    engine: "Cash Flow",
    title: "Cash Flow",
    methodology:
      "Cash generation measured directly: FCF-positive years, 5Y FCF CAGR, FCF margin, accrual conversion (CFO/PAT), FCF conversion of profits (FCF/PAT), and whether cash growth keeps pace with profit growth. Lender rules are marked NOT APPLICABLE with the sector engine carrying their cash lens — never silently passed. The FCF-persistence ratio runs on DISCLOSED FCF years only: a record that never disclosed FCF abstains rather than score a vacuous 0% (FIX-A-2).",
    verdict,
    verdictKind,
    verdictWhy:
      verdict === "STRONG"
        ? `All ${evaluable} cash tests pass — earnings are backed by cash.`
        : verdict === "ADEQUATE"
          ? `${counts.failed} of ${evaluable} cash tests fail — cash generation has specific weak spots (read each).`
          : verdict === "WEAK"
            ? `${counts.failed} of ${evaluable} cash tests fail — the P&L and the bank account tell different stories.`
            : "Not enough measurable cash-flow inputs on this record.",
    rules,
    counts,
  };
}
