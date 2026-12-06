import type { RuleResult, RuleGroup } from "../types";
import type { RuleFacts } from "./facts";
import type { CompounderRuleConfig } from "./config";
import { tally, numericRule, fmtPct, fmtX } from "./helpers";

export function compounderRules(f: RuleFacts, c: CompounderRuleConfig): RuleResult[] {
  const engine = "Saurabh Mukherjea Compounder";
  const P = f.periodLabel;
  const L = f.latestLabel;
  const out: RuleResult[] = [];

  out.push(
    numericRule({
      ruleId: "CP-1a",
      ruleName: "Revenue CAGR (10Y)",
      engine,
      formula: "(Revenue_latest ÷ Revenue_10Y_ago)^(1/years) − 1",
      inputs: [`Revenue CAGR ${P}: ${f.revenueCagr10y !== null ? fmtPct(f.revenueCagr10y) : "unavailable"}`],
      bound: "min",
      threshold: c.minRevenueCagr10yPct,
      actualValue: f.revenueCagr10y,
      format: fmtPct,
      reasonPass: () => `Revenue compounded above the compounding floor — the top line grows fast enough to matter.`,
      reasonFail: (v) => `Revenue CAGR of ${v.toFixed(1)}% is below the floor — compounding needs a growing base.`,
      dataPeriod: P,
    }),
    numericRule({
      ruleId: "CP-1b",
      ruleName: "EPS CAGR (10Y)",
      engine,
      formula: "(EPS_latest ÷ EPS_10Y_ago)^(1/years) − 1",
      inputs: [`EPS CAGR ${P}: ${f.epsCagr10y !== null ? fmtPct(f.epsCagr10y) : "unavailable"}`],
      bound: "min",
      threshold: c.minEpsCagr10yPct,
      actualValue: f.epsCagr10y,
      format: fmtPct,
      reasonPass: () => `Per-share value compounded with the business — and faster than revenue only if margins expanded; check the margin-trend rule for the mechanism.`,
      reasonFail: (v) => `EPS CAGR of ${v.toFixed(1)}% is below the floor — either earnings lag revenue (margin squeeze) or dilution ate the growth (compare with the share-count rule).`,
      dataPeriod: P,
    }),
    numericRule({
      ruleId: "CP-1c",
      ruleName: "Growth consistency (share of years with positive revenue growth)",
      engine,
      formula: "Years with positive YoY revenue growth ÷ years with computable growth × 100",
      inputs: [`Consistency: ${f.revenueGrowthConsistencyPct !== null ? fmtPct(f.revenueGrowthConsistencyPct) : "unavailable"}`],
      bound: "min",
      threshold: 70,
      actualValue: f.revenueGrowthConsistencyPct,
      format: fmtPct,
      reasonPass: () => `Growth is consistent year-to-year — compounding that depends on occasional spikes is fragile.`,
      reasonFail: (v) => `Only ${v.toFixed(0)}% of years had positive growth — the record is lumpy, which is the opposite of the Saurabh Mukherjea profile.`,
      dataPeriod: P,
    })
  );

  out.push(
    numericRule({
      ruleId: "CP-2a",
      ruleName: "ROCE (latest year)",
      engine,
      formula: f.financial ? "PAT ÷ average net worth × 100 (ROE lens for lenders)" : "EBIT ÷ average capital employed × 100",
      inputs: [`ROCE ${L}: ${f.rocePct !== null ? fmtPct(f.rocePct) : "unavailable"}`, `ROCE 10Y average: ${f.roceAvg10y !== null ? fmtPct(f.roceAvg10y) : "—"}`],
      bound: "min",
      threshold: c.minRocePct,
      actualValue: f.rocePct,
      format: fmtPct,
      reasonPass: () => `Returns on capital clear the compounding threshold — every reinvested rupee earns well above the cost of capital.`,
      reasonFail: (v) => `ROCE of ${v.toFixed(1)}% is below ${c.minRocePct}% — reinvestment at this return dilutes per-share value rather than compounding it.`,
      dataPeriod: `${L} (10Y average reported)`,
    }),
    numericRule({
      ruleId: "CP-2b",
      ruleName: "ROCE trend (latest vs 10Y average)",
      engine,
      formula: "Latest ROCE − 10Y average ROCE (improving returns are the engine of re-rating)",
      inputs: [`Latest: ${f.rocePct !== null ? fmtPct(f.rocePct) : "—"}`, `10Y avg: ${f.roceAvg10y !== null ? fmtPct(f.roceAvg10y) : "—"}`],
      bound: "min",
      threshold: 0,
      actualValue: f.rocePct !== null && f.roceAvg10y !== null ? f.rocePct - f.roceAvg10y : null,
      format: (v) => `${v >= 0 ? "+" : ""}${v.toFixed(1)} pp`,
      reasonPass: (v) => `Returns on capital are ${v.toFixed(1)} pp ABOVE the decade average — the engine is strengthening, not fading.`,
      reasonFail: (v) => `Returns on capital are ${Math.abs(v).toFixed(1)} pp below the decade average — efficiency is fading; investigate whether the moat or pricing power is eroding.`,
      dataPeriod: P,
    }),
    numericRule({
      ruleId: "CP-2c",
      ruleName: "ROIC (latest year)",
      engine,
      formula: "NOPAT ÷ invested capital (equity + debt − cash) × 100",
      inputs: [`ROIC ${L}: ${f.roicPct !== null ? fmtPct(f.roicPct) : "unavailable"}`],
      bound: "min",
      threshold: 12,
      actualValue: f.roicPct,
      format: fmtPct,
      reasonPass: () => `After-tax operating returns on invested capital clear the cost-of-capital bar.`,
      reasonFail: (v) => `ROIC of ${v.toFixed(1)}% — capital is being returned below a reasonable cost-of-capital hurdle.`,
      notApplicable: f.financial,
      reasonNa: "NOPAT/invested-capital is an operating-business lens; for lenders ROE is the meaningful return (see CP-2a).",
      dataPeriod: L,
    })
  );

  out.push(
    numericRule({
      ruleId: "CP-3a",
      ruleName: "FCF conversion (5Y average FCF/PAT)",
      engine,
      formula: "Average of (FCF ÷ PAT) over the last 5 years",
      inputs: [`FCF/PAT 5Y avg: ${f.fcfPatAvg5y !== null ? `${f.fcfPatAvg5y.toFixed(2)}×` : "unavailable"}`],
      bound: "min",
      threshold: c.minFcfConversion,
      actualValue: f.fcfPatAvg5y,
      format: fmtX,
      reasonPass: () => `Reported profits convert to free cash — accounting earnings and shareholder cash roughly agree.`,
      reasonFail: (v) => `Only ${v.toFixed(2)}× of profit becomes free cash — profits are absorbed by receivables/inventory/capex; check the Earnings Quality engine for where.`,
      dataPeriod: P,
    })
  );

  out.push(
    numericRule({
      ruleId: "CP-4a",
      ruleName: "Debt / Equity (compounder bound)",
      engine,
      formula: "Total debt ÷ shareholders' equity",
      inputs: [`D/E ${L}: ${f.debtToEquity !== null ? fmtX(f.debtToEquity) : "unavailable"}`],
      bound: "max",
      threshold: c.maxDebtToEquity,
      actualValue: f.debtToEquity,
      format: fmtX,
      reasonPass: () => `Balance sheet does not impede compounding — debt service will not crowd out reinvestment.`,
      reasonFail: (v) => `Debt at ${v.toFixed(2)}× equity — leverage constrains the reinvestment runway and adds fragility.`,
      notApplicable: f.financial,
      reasonNa: "Lender balance sheets are structurally levered; the ROE-vs-cost-of-funds spread is the lens instead.",
      dataPeriod: L,
    }),
    numericRule({
      ruleId: "CP-4b",
      ruleName: "Debt trend (5Y debt CAGR vs EBITDA CAGR)",
      engine,
      formula: "5Y debt CAGR − 5Y EBITDA CAGR (debt growing faster than earnings capacity is a warning)",
      inputs: [
        `Debt CAGR 5Y: ${f.debtCagr5y !== null ? fmtPct(f.debtCagr5y) : "unavailable"}`,
        `EBITDA CAGR 5Y: ${f.ebitdaCagr5yForDebtCheck !== null ? fmtPct(f.ebitdaCagr5yForDebtCheck) : "unavailable"}`,
      ],
      bound: "max",
      threshold: 0,
      actualValue: f.debtCagr5y !== null && f.ebitdaCagr5yForDebtCheck !== null ? f.debtCagr5y - f.ebitdaCagr5yForDebtCheck : null,
      format: (v) => `${v >= 0 ? "+" : ""}${v.toFixed(1)} pp`,
      reasonPass: (v) => `Debt is growing ${Math.abs(v).toFixed(1)} pp SLOWER than earnings capacity — leverage is being absorbed by growth.`,
      reasonFail: (v) => `Debt is growing ${v.toFixed(1)} pp faster than EBITDA — the debt trajectory outruns the earnings engine.`,
      notApplicable: f.financial,
      reasonNa: "For lenders, deposit/book growth vs earnings growth is the analogous check; EBITDA is not a lender metric.",
      dataPeriod: P,
    })
  );

  out.push(
    numericRule({
      ruleId: "CP-5a",
      ruleName: "Margin trend (EBITDA margin vs 10Y average)",
      engine,
      formula: `Latest EBITDA margin ≥ ${c.minMarginRetention} × 10Y average margin`,
      inputs: [
        `EBITDA margin ${L}: ${f.ebitdaMarginPct !== null ? fmtPct(f.ebitdaMarginPct) : "unavailable"}`,
        `10Y average: ${f.ebitdaMarginAvg10y !== null ? fmtPct(f.ebitdaMarginAvg10y) : "—"}`,
      ],
      bound: "min",
      threshold: c.minMarginRetention,
      actualValue:
        f.ebitdaMarginPct !== null && f.ebitdaMarginAvg10y !== null && f.ebitdaMarginAvg10y !== 0
          ? f.ebitdaMarginPct / f.ebitdaMarginAvg10y
          : null,
      format: (v) => `${(v * 100).toFixed(0)}% of 10Y avg`,
      reasonPass: () => `Margins are at or above the decade norm — pricing power is intact.`,
      reasonFail: (v) => `Margins are at ${(v * 100).toFixed(0)}% of the decade norm — structurally below average; the compounding engine leaks here.`,
      notApplicable: f.financial,
      reasonNa: "EBITDA margin is not a meaningful lender metric (revenue is interest-heavy by design).",
      dataPeriod: P,
    })
  );

  out.push(
    numericRule({
      ruleId: "CP-6a",
      ruleName: "Reinvestment runway (RR × ROIC implied growth)",
      engine,
      formula: "Implied growth = Reinvestment Rate × ROIC, where RR = 1 − FCF/EBITDA",
      inputs: [
        `Reinvestment rate: ${f.reinvestmentRatePct !== null ? fmtPct(f.reinvestmentRatePct) : "unavailable"}`,
        `ROIC: ${f.roicPct !== null ? fmtPct(f.roicPct) : "unavailable"}`,
      ],
      bound: "min",
      threshold: c.minImpliedGrowthPct,
      actualValue: f.impliedGrowthPct,
      format: fmtPct,
      reasonPass: () => `The business can self-fund growth above the floor — a long runway of compounding without needing capital markets.`,
      reasonFail: (v) => `Implied self-funded growth is only ${v.toFixed(1)}% — either reinvestment is low (mature business) or returns on it are weak; growth beyond this needs debt or dilution.`,
      notApplicable: f.financial,
      reasonNa: "The RR × ROIC identity is an operating-business formula; lender growth is governed by capital adequacy instead.",
      dataPeriod: L,
    })
  );

  return out;
}

export function compounderGroup(rules: RuleResult[]): RuleGroup {
  const counts = tally(rules);
  const evaluable = counts.passed + counts.failed;
  const verdict =
    evaluable === 0 || counts.dataUnavailable > 2
      ? "INSUFFICIENT DATA"
      : counts.failed === 0
        ? "COMPOUNDER PROFILE"
        : counts.failed <= 2
          ? "PARTIAL PROFILE"
          : "NOT A COMPOUNDER";
  const verdictKind =
    verdict === "COMPOUNDER PROFILE" ? "good" : verdict === "PARTIAL PROFILE" ? "warn" : verdict === "INSUFFICIENT DATA" ? "neutral" : "bad";
  return {
    key: "compounder",
    engine: "Saurabh Mukherjea Compounder",
    title: "Saurabh Mukherjea Compounder Profile",
    methodology:
      "The compounder checklist: consistent growth (revenue + EPS CAGR, year-by-year consistency), high capital efficiency (ROCE ≥ 15% AND improving, ROIC), strong cash generation (FCF/PAT conversion), low leverage (D/E bound, debt vs EBITDA trajectory), intact margins (vs own decade average), and a long reinvestment runway via the identity Implied growth = Reinvestment Rate × ROIC. Verdict: COMPOUNDER PROFILE = all evaluable dimensions pass; PARTIAL = ≤ 2 fail.",
    verdict,
    verdictKind,
    verdictWhy:
      verdict === "COMPOUNDER PROFILE"
        ? `All ${evaluable} compounder dimensions pass — consistent growth, high efficiency, cash-backed, unlevered, with a self-funded runway.`
        : verdict === "PARTIAL PROFILE"
          ? `${counts.failed} of ${evaluable} dimensions fail — a mostly-compounding profile with specific weaknesses; read which ones before extrapolating.`
          : verdict === "INSUFFICIENT DATA"
            ? "Too many required inputs are missing — profile withheld rather than guessed."
            : `${counts.failed} of ${evaluable} dimensions fail — this is not a compounder profile as it stands.`,
    rules,
    counts,
  };
}
