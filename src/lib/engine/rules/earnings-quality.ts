import type { RuleResult, RuleGroup } from "../types";
import type { RuleFacts } from "./facts";
import type { EarningsQualityConfig } from "./config";
import { tally, numericRule, fmtX, fmtPct } from "./helpers";

export function earningsQualityRules(f: RuleFacts, c: EarningsQualityConfig): RuleResult[] {
  const engine = "Earnings Quality";
  const P = f.periodLabel;
  const L = f.latestLabel;
  const out: RuleResult[] = [];

  out.push(
    numericRule({
      ruleId: "EQ-1",
      ruleName: "CFO / PAT (5Y average)",
      engine,
      formula: "Average of (operating cash flow ÷ profit after tax) over 5 years — reported profits should arrive as cash",
      inputs: [`CFO/PAT 5Y avg: ${f.cfoPatAvg5y !== null ? fmtX(f.cfoPatAvg5y) : "unavailable"}`],
      bound: "min",
      threshold: c.minCfoPat,
      actualValue: f.cfoPatAvg5y,
      format: fmtX,
      reasonPass: (v) => `Profits convert to operating cash at ${v.toFixed(2)}× — accrual earnings are cash-backed.`,
      reasonFail: (v) => `Only ${v.toFixed(2)}× of profit arrives as operating cash — earnings are accrual-heavy; investigate receivables/inventory below.`,
      dataPeriod: P,
    }),
    numericRule({
      ruleId: "EQ-2",
      ruleName: "FCF / PAT (5Y average)",
      engine,
      formula: "Average of (free cash flow ÷ PAT) over 5 years — what remains after reinvestment",
      inputs: [`FCF/PAT 5Y avg: ${f.fcfPatAvg5y !== null ? fmtX(f.fcfPatAvg5y) : "unavailable"}`],
      bound: "min",
      threshold: c.minFcfPat,
      actualValue: f.fcfPatAvg5y,
      format: fmtX,
      reasonPass: (v) => `${(v * 100).toFixed(0)}% of profit survives capex — shareholder-distributable cash is real.`,
      reasonFail: (v) => `Only ${(v * 100).toFixed(0)}% of profit survives reinvestment — earnings are consumed by capex/working capital before reaching shareholders.`,
      notApplicable: f.financial,
      reasonNa: "Capex-based FCF is not a meaningful lender metric (loans are the balance-sheet growth engine).",
      dataPeriod: P,
    }),
    numericRule({
      ruleId: "EQ-3",
      ruleName: "Receivables growth vs revenue growth (latest year)",
      engine,
      formula: "YoY receivables growth − YoY revenue growth (pp) — receivables growing faster than sales can signal channel stuffing or loose credit",
      inputs: [
        `Receivables growth ${L}: computed`,
        `Revenue growth ${L}: computed`,
        `Excess: ${f.receivablesGrowthExcessPp !== null ? `${f.receivablesGrowthExcessPp.toFixed(1)} pp` : "unavailable"}`,
      ],
      bound: "max",
      threshold: c.maxReceivablesGrowthExcessPp,
      actualValue: f.receivablesGrowthExcessPp,
      format: (v) => `${v >= 0 ? "+" : ""}${v.toFixed(1)} pp`,
      reasonPass: () => "Receivables are growing in line with (or slower than) revenue — sales are real and collected.",
      reasonFail: (v) => `Receivables outgrew revenue by ${v.toFixed(1)} pp — Potential Risk — Requires Investigation: loose credit terms or aggressive revenue recognition.`,
      dataPeriod: L,
    }),
    numericRule({
      ruleId: "EQ-4",
      ruleName: "Inventory growth vs revenue growth (latest year)",
      engine,
      formula: "YoY inventory growth − YoY revenue growth (pp)",
      inputs: [`Excess: ${f.inventoryGrowthExcessPp !== null ? `${f.inventoryGrowthExcessPp.toFixed(1)} pp` : "unavailable"}`],
      bound: "max",
      threshold: c.maxInventoryGrowthExcessPp,
      actualValue: f.inventoryGrowthExcessPp,
      format: (v) => `${v >= 0 ? "+" : ""}${v.toFixed(1)} pp`,
      reasonPass: () => "Inventory moves with sales — no unsold-stock build-up.",
      reasonFail: (v) => `Inventory outgrew revenue by ${v.toFixed(1)} pp — Possible Risk — Requires Investigation: demand miscalculation or obsolescence risk (mild for capacity-building businesses).`,
      notApplicable: f.financial,
      reasonNa: "Lenders do not carry trading inventory.",
      dataPeriod: L,
    }),
    numericRule({
      ruleId: "EQ-5",
      ruleName: "Shares outstanding growth (10Y CAGR)",
      engine,
      formula: "(Shares_latest ÷ Shares_10Y_ago)^(1/years) − 1 — dilution silently redirects compounding from owners to new shareholders",
      inputs: [`Shares CAGR ${P}: ${f.sharesCagr10y !== null ? fmtPct(f.sharesCagr10y) : "unavailable"}`],
      bound: "max",
      threshold: c.maxSharesCagrPct,
      actualValue: f.sharesCagr10y,
      format: fmtPct,
      reasonPass: (v) => `Share count compounds at ${v.toFixed(1)}%/yr — essentially no dilution; per-share metrics can be trusted as owner metrics.`,
      reasonFail: (v) => `Share count compounds at ${v.toFixed(1)}%/yr — dilution materially slows per-share compounding (ESOPs, QIPs or capital raises; check the promoter-holding trend too).`,
      dataPeriod: P,
    }),
    numericRule({
      ruleId: "EQ-6",
      ruleName: "Other income / PBT (latest year)",
      engine,
      formula: "Other (non-operating) income ÷ profit before tax × 100 — earnings should come from the business, not treasury income or asset sales",
      inputs: [`Other income ${L}: ${f.latest?.otherIncome != null ? `₹${Math.round(f.latest.otherIncome).toLocaleString("en-IN")} cr` : "unavailable"}`],
      bound: "max",
      threshold: c.maxOtherIncomePct,
      actualValue: f.otherIncomePctOfPbt,
      format: fmtPct,
      reasonPass: () => "Earnings are overwhelmingly operating in nature.",
      reasonFail: (v) => `${v.toFixed(1)}% of pre-tax profit is non-operating — recurring earnings power is overstated by headline PAT.`,
      notApplicable: f.financial,
      reasonNa: "For lenders, interest/treasury income is core operations, not 'other'.",
      dataPeriod: L,
    }),
    numericRule({
      ruleId: "EQ-7",
      ruleName: "Exceptional items / PBT (latest year)",
      engine,
      formula: "|exceptional items| ÷ PBT × 100 — one-offs distort the true earnings run-rate",
      inputs: [`Exceptional ${L}: ${f.latest?.exceptionalItems != null ? `₹${Math.round(f.latest.exceptionalItems).toLocaleString("en-IN")} cr` : "none reported"}`],
      bound: "max",
      threshold: c.maxExceptionalPct,
      actualValue: f.exceptionalPctOfPbt,
      format: fmtPct,
      reasonPass: () => "No material one-off items — headline profit is a fair run-rate.",
      reasonFail: (v) => `Exceptional items equal ${v.toFixed(1)}% of PBT — normalized earnings should be re-derived before valuing the business.`,
      dataPeriod: L,
    })
  );

  return out;
}

export function earningsQualityGroup(rules: RuleResult[]): RuleGroup {
  const counts = tally(rules);
  const evaluable = counts.passed + counts.failed;
  const verdict = (() => {
    if (evaluable === 0 || counts.dataUnavailable >= 4) return "NOT ASSESSABLE";
    if (counts.failed === 0) return "HIGH";
    if (counts.failed <= 2) return "ACCEPTABLE";
    return "LOW";
  })();
  const verdictKind =
    verdict === "HIGH" ? "good" : verdict === "ACCEPTABLE" ? "warn" : verdict === "NOT ASSESSABLE" ? "neutral" : "bad";
  return {
    key: "earnings-quality",
    engine: "Earnings Quality",
    title: "Earnings Quality",
    methodology:
      "Accrual-vs-cash tests: CFO/PAT and FCF/PAT conversion, receivables and inventory growth vs revenue growth (channel-stuffing / obsolescence signals), shares-outstanding growth (dilution), other-income share of PBT, and exceptional-items share of PBT. (The debt-growth-vs-EBITDA-growth test lives in the compounder CP-4b and Peter Lynch rule families.) Abnormal relationships are flagged deterministically with the exact numbers — wording is always 'Requires Investigation', never an accusation.",
    verdict,
    verdictKind,
    verdictWhy:
      verdict === "HIGH"
        ? `All ${evaluable} quality tests pass — reported earnings are cash-backed and clean of abnormal relationships.`
        : verdict === "ACCEPTABLE"
          ? `${counts.failed} of ${evaluable} tests flag — quality is acceptable with specific watch items.`
          : verdict === "NOT ASSESSABLE"
            ? "Too many required inputs are missing — quality withheld rather than guessed."
            : `${counts.failed} of ${evaluable} tests flag — multiple abnormal relationships; treat headline earnings with suspicion.`,
    rules,
    counts,
  };
}
