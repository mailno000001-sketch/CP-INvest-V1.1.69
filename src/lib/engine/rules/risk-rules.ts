import type { RuleResult, RuleGroup } from "../types";
import type { RuleFacts } from "./facts";
import type { RiskConfig } from "./config";
import { tally, numericRule, rule, fmtPct, fmtX } from "./helpers";

export function riskRules(f: RuleFacts, c: RiskConfig): RuleResult[] {
  const engine = "Risk";
  const L = f.latestLabel;
  const out: RuleResult[] = [];

  out.push(
    numericRule({
      ruleId: "RS-1",
      ruleName: "Cash backing of profits",
      engine,
      formula: "3Y average CFO ÷ PAT ≥ threshold (below = profits are not arriving as cash)",
      inputs: [`CFO/PAT: last 3 years`],
      bound: "min",
      threshold: c.criticalCfoPatAvg3y,
      actualValue: f.cfoPatAvg3y,
      format: fmtX,
      reasonPass: (v) => `CFO/PAT averages ${v.toFixed(2)}× — profits are cash-backed.`,
      reasonFail: (v) => `CFO/PAT averages only ${v.toFixed(2)}× across 3 years — a classic accounting-quality red flag: the P&L grows faster than the bank account.`,
      dataPeriod: f.periodLabel,
    }),
    numericRule({
      ruleId: "RS-2",
      ruleName: "Receivables not outrunning sales",
      engine,
      formula: "Latest receivables growth − revenue growth ≤ threshold",
      inputs: [
        `Receivables growth ${L}: available`,
        `Revenue growth ${L}: available`,
      ],
      bound: "max",
      threshold: c.criticalReceivablesExcessPp,
      actualValue: f.receivablesGrowthExcessPp,
      format: (v) => `${v >= 0 ? "+" : ""}${v.toFixed(0)} pp`,
      reasonPass: (v) => `Receivables grew ${v.toFixed(0)}pp relative to sales — collections are healthy.`,
      reasonFail: (v) => `Receivables grew ${v.toFixed(0)}pp FASTER than sales — sales may be channel-stuffed or credit terms loosened.`,
      notApplicable: f.financial,
      reasonNa: "Lenders carry a loan book, not trade receivables; asset quality is judged by GNPA/NNPA in the sector engine.",
      dataPeriod: L,
    }),
    numericRule({
      ruleId: "RS-3",
      ruleName: "Other-income dependence",
      engine,
      formula: "Other income ÷ PBT ≤ threshold",
      inputs: [`Other income ${L}`, `PBT ${L}`],
      bound: "max",
      threshold: c.criticalOtherIncomePct,
      actualValue: f.otherIncomePctOfPbt,
      format: fmtPct,
      reasonPass: (v) => `Other income is ${v.toFixed(1)}% of PBT — earnings come from operations.`,
      reasonFail: (v) => `Other income is ${v.toFixed(1)}% of PBT — reported profitability leans on non-operating items; core earnings are weaker than they look.`,
      dataPeriod: L,
    })
  );

  out.push(
    numericRule({
      ruleId: "RS-4",
      ruleName: "Leverage sustainable",
      engine,
      formula: "Net debt ÷ EBITDA ≤ threshold",
      inputs: [`Net debt: ${f.netDebtCr !== null ? `₹${Math.round(f.netDebtCr).toLocaleString("en-IN")} cr` : "unavailable"}`, `EBITDA ${L}`],
      bound: "max",
      threshold: c.criticalNetDebtToEbitda,
      actualValue: f.netDebtToEbitda,
      format: fmtX,
      reasonPass: (v) => `Net debt is ${v.toFixed(1)}× EBITDA — the debt load is serviceable.`,
      reasonFail: (v) => `Net debt is ${v.toFixed(1)}× EBITDA — leverage has crossed into the zone where the balance sheet makes the decisions.`,
      notApplicable: f.financial,
      reasonNa: "EBITDA leverage is not a lender lens — CRAR and asset quality carry it (see the sector engine).",
      dataPeriod: L,
    }),
    numericRule({
      ruleId: "RS-5",
      ruleName: "Interest coverage adequate",
      engine,
      formula: "EBIT ÷ interest expense ≥ threshold",
      inputs: [`EBIT ${L}`, `Interest ${L}`],
      bound: "min",
      threshold: c.minInterestCoverage,
      actualValue: f.interestCoverage,
      format: fmtX,
      reasonPass: (v) => `EBIT covers interest ${v.toFixed(1)}×.`,
      reasonFail: (v) => `EBIT covers interest only ${v.toFixed(1)}× — one bad year from a covenant/liquidity squeeze.`,
      notApplicable: f.financial,
      reasonNa: "Interest is a lender's cost of goods, not a fixed charge from EBIT.",
      dataPeriod: L,
    }),

    numericRule({
      ruleId: "RS-6",
      ruleName: "No persistent negative cash flow",
      engine,
      formula: `FCF-negative years among the last 5 ≤ ${5 - c.criticalFcfNegativeYearsOf5}`,
      inputs: [
        f.fcfYearsOf5 < 5
          ? `FCF disclosed for only ${f.fcfYearsOf5} of the last 5 years (needs all 5)`
          : `FCF ≤ 0 in ${f.fcfNegativeYearsOf5} of the last 5 years`,
      ],
      bound: "max",
      threshold: 5 - c.criticalFcfNegativeYearsOf5,

      actualValue: f.fcfYearsOf5 >= 5 ? f.fcfNegativeYearsOf5 : null,
      format: (v) => `${Math.round(v)} of 5 yrs`,
      reasonPass: (v) => `FCF was negative in only ${Math.round(v)} of the last 5 years — cash generation persists.`,
      reasonFail: (v) => `FCF was negative in ${Math.round(v)} of the last 5 years — the business repeatedly consumes cash.`,
      notApplicable: f.financial,
      reasonNa: "Lender cash-flow persistence is judged via NIM/credit-cost stability (sector engine).",
      dataPeriod: f.periodLabel,
    })
  );

  out.push(
    numericRule({
      ruleId: "RS-7",
      ruleName: "Promoter pledge not critical",
      engine,
      formula: "Promoter pledge (% of holding) ≤ threshold",
      inputs: [`Pledge ${L}: ${f.promoterPledgeLatest !== null ? fmtPct(f.promoterPledgeLatest) : "not reported"}`],
      bound: "max",
      threshold: c.criticalPledgePct,
      actualValue: f.promoterPledgeLatest,
      format: fmtPct,
      reasonPass: (v) => `Pledge at ${v.toFixed(1)}% — below the critical channel.`,
      reasonFail: (v) => `Pledge at ${v.toFixed(1)}% — the promoter's lenders can transmit stress directly into your equity.`,
      notApplicable: f.promoterHoldingLatest === null,
      reasonNa: "No identifiable promoter — pledge is structurally absent.",
      dataPeriod: L,
    }),
    numericRule({
      ruleId: "RS-8",
      ruleName: "Related-party leakage contained",
      engine,
      formula: "Related-party transactions ÷ revenue ≤ threshold",
      inputs: [`RPT share ${L}`],
      bound: "max",
      threshold: c.criticalRelatedPartySharePct,
      actualValue: f.relatedPartySharePct,
      format: fmtPct,
      reasonPass: (v) => `RPTs at ${v.toFixed(1)}% of revenue — contained.`,
      reasonFail: (v) => `RPTs at ${v.toFixed(1)}% of revenue — significant value can move through related parties; this is a governance risk.`,
      dataPeriod: L,
    })
  );

  const deteriorated =
    f.epsDeclineStreakYears >= c.epsDeclineYears &&
    f.epsDepthRatio !== null &&
    f.epsDepthRatio < c.epsDeclineDepthRatio;
  out.push(
    rule({
      ruleId: "RS-9",
      ruleName: "No severe earnings deterioration",
      engine,
      formula: `NOT (EPS declined ≥ ${c.epsDeclineYears} consecutive years AND latest EPS < ${c.epsDeclineDepthRatio}× the EPS of ${c.epsDeclineYears === 2 ? "3" : c.epsDeclineYears + 1} years ago)`,
      inputs: [
        `EPS decline streak: ${f.epsDeclineStreakYears} consecutive year(s)`,
        `EPS depth ratio (latest ÷ 3Y-ago): ${f.epsDepthRatio !== null ? fmtX(f.epsDepthRatio) : "unavailable"}`,
      ],
      threshold: `streak < ${c.epsDeclineYears} yrs OR depth ≥ ${c.epsDeclineDepthRatio}×`,
      actual: `${f.epsDeclineStreakYears}-year streak, depth ${f.epsDepthRatio !== null ? fmtX(f.epsDepthRatio) : "unavailable"}`,
      status: f.epsDepthRatio === null ? "DATA UNAVAILABLE" : deteriorated ? "FAIL" : "PASS",
      reason: deteriorated
        ? "Earnings have fallen for consecutive years AND are materially below their level three years ago — the earnings engine, not just the multiple, is deteriorating."
        : f.epsDepthRatio === null
          ? "EPS depth cannot be computed on this record (losses or missing years) — not evaluated rather than guessed."
          : "Earnings deterioration is not severe by the configured test (streak and depth are both within bounds).",
      dataPeriod: f.periodLabel,
    })
  );

  out.push(
    numericRule({
      ruleId: "RS-10",
      ruleName: "No margin collapse",
      engine,
      formula: "Latest EBITDA margin ÷ 10Y average ≥ threshold",
      inputs: [`EBITDA margin ${L}: ${f.ebitdaMarginPct !== null ? fmtPct(f.ebitdaMarginPct) : "unavailable"}`, `10Y average: ${f.ebitdaMarginAvg10y !== null ? fmtPct(f.ebitdaMarginAvg10y) : "unavailable"}`],
      bound: "min",
      threshold: c.marginCollapseFromAvg,
      actualValue: f.ebitdaMarginRetention,
      format: fmtX,
      reasonPass: (v) => `Margins are at ${v.toFixed(2)}× their own 10Y average — no collapse.`,
      reasonFail: (v) => `Margins are at only ${v.toFixed(2)}× their own 10Y average — a structural margin collapse is underway (competitive attack, input shock, or pricing power loss).`,
      notApplicable: f.financial,
      reasonNa: "EBITDA margin is not the lender lens (NIM carries it — see sector engine).",
      dataPeriod: f.periodLabel,
    })
  );

  return out;
}

export function riskGroup(rules: RuleResult[]): RuleGroup {
  const counts = tally(rules);
  const evaluable = counts.passed + counts.failed;
  const verdict = (() => {
    if (evaluable === 0) return "NOT ASSESSABLE";
    if (counts.failed === 0) return "LOW";
    if (counts.failed <= 2) return "ELEVATED";
    if (counts.failed <= 4) return "HIGH";
    return "CRITICAL";
  })();
  const verdictKind =
    verdict === "LOW" ? "good" : verdict === "ELEVATED" ? "warn" : verdict === "NOT ASSESSABLE" ? "neutral" : "bad";
  return {
    key: "risk",
    engine: "Risk",
    title: "Risk",
    methodology:
      "Risk-first rules: FAILING a rule means the risk is PRESENT. Accounting quality (CFO/PAT, receivables vs sales, other income), debt sustainability, cash-flow persistence, governance channels (pledge, RPTs), severe earnings deterioration and margin collapse. The CRITICAL composites of these same conditions are enforced as HARD GATES in the ranker — a high score can never paper over them.",
    verdict,
    verdictKind,
    verdictWhy:
      verdict === "LOW"
        ? `No risk rule fires — the delivered record is clean.`
        : verdict === "ELEVATED"
          ? `${counts.failed} of ${evaluable} risk rules fire — each is a monitoring item, not an accusation.`
          : verdict === "HIGH"
            ? `${counts.failed} of ${evaluable} risk rules fire — the risk stack is material; the hard-gates engine decides whether any are disqualifying.`
            : verdict === "CRITICAL"
              ? `${counts.failed} of ${evaluable} risk rules fire — the risk profile is severe. Check the hard gates: this can bar the stock from 'best' lists regardless of score.`
              : "Not enough measurable risk inputs on this record.",
    rules,
    counts,
  };
}
