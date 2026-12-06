import type { RuleResult, RuleGroup } from "../types";
import type { RuleFacts } from "./facts";
import type { ValuationRuleConfig } from "./config";
import { tally, numericRule, fmtX, fmtPct } from "./helpers";

export function valuationRules(f: RuleFacts, c: ValuationRuleConfig): RuleResult[] {
  const engine = "Valuation";
  const L = f.latestLabel;
  const out: RuleResult[] = [];

  out.push(
    numericRule({
      ruleId: "V-1",
      ruleName: "P/E vs configured bound",
      engine,
      formula: "Market cap ÷ latest PAT",
      inputs: [`P/E ${L}: ${f.pe !== null ? fmtX(f.pe) : "unavailable"}`],
      bound: "max",
      threshold: c.maxPe,
      actualValue: f.pe,
      format: fmtX,
      reasonPass: () => "P/E is inside the configured bound.",
      reasonFail: (v) => `P/E of ${v.toFixed(1)}× is above the bound — you are paying aggressively for current earnings.`,
      dataPeriod: L,
    })
  );

  out.push({
    ruleId: "V-2",
    ruleName: "Forward P/E",
    engine,
    formula: "Price ÷ consensus next-12-month EPS — only meaningful with reliable estimates",
    inputs: ["Consensus forward EPS: not present in this dataset"],
    threshold: "Only computed where reliable estimates exist",
    thresholdValue: null,
    actual: "Not computed",
    actualValue: null,
    status: "DATA UNAVAILABLE",
    reason:
      "This dataset carries no analyst consensus estimates. A forward P/E built from invented estimates would be fabricated data — the rule stays un-evaluated rather than guessed. Trailing multiples (V-1, V-3…V-8) remain fully evaluated.",
    dataPeriod: L,
    dataSource: "N/A — this terminal carries no consensus-estimate source, seed or live (invented estimates would be fabricated data)",
  });

  out.push(
    numericRule({
      ruleId: "V-3",
      ruleName: "P/E vs own 5-year median",
      engine,
      formula: "(Current P/E − 5Y median historical P/E) ÷ 5Y median × 100",
      inputs: [
        `Current P/E: ${f.pe !== null ? fmtX(f.pe) : "unavailable"}`,
        `5Y median: ${f.medianHistPe5y !== null ? fmtX(f.medianHistPe5y) : "unavailable"}`,
        `10Y median: ${f.medianHistPe10y !== null ? fmtX(f.medianHistPe10y) : "—"}`,
      ],
      bound: "max",
      threshold: c.maxPeVs5yPremiumPct,
      actualValue: f.peVs5yPct,
      format: (v) => `${v >= 0 ? "+" : ""}${v.toFixed(1)}%`,
      reasonPass: (v) => `Trading at ${v.toFixed(1)}% vs its own 5-year median — within the premium band (a negative number means de-rated vs history).`,
      reasonFail: (v) => `A ${v.toFixed(1)}% premium to its own 5-year multiple — you are paying MORE than the market has historically paid for this earnings stream; the margin of safety shrinks accordingly.`,
      dataPeriod: `5Y history to ${L}`,
    })
  );

  out.push(
    numericRule({
      ruleId: "V-4",
      ruleName: "P/E vs sector median",
      engine,
      formula: "(Current P/E − sector median P/E) ÷ sector median × 100",
      inputs: [
        `Current P/E: ${f.pe !== null ? fmtX(f.pe) : "unavailable"}`,
        `Sector median P/E: ${f.sectorMedianPe !== null ? fmtX(f.sectorMedianPe) : "unavailable"}`,
        `Peer median (same sector, ≥3 peers): ${f.peerMedianPe !== null ? fmtX(f.peerMedianPe) : "not enough peers"}`,
      ],
      bound: "max",
      threshold: c.maxPeVsSectorPremiumPct,
      actualValue:
        f.pe !== null && f.sectorMedianPe !== null && f.sectorMedianPe > 0
          ? ((f.pe - f.sectorMedianPe) / f.sectorMedianPe) * 100
          : null,
      format: (v) => `${v >= 0 ? "+" : ""}${v.toFixed(1)}%`,
      reasonPass: (v) => `${v >= 0 ? "Premium of" : "Discount of"} ${Math.abs(v).toFixed(1)}% to the sector median — within the band. A premium can be EARNED by superior quality (ROCE/consistency); check the Saurabh Mukherjea and Profitability groups before judging it expensive.`,
      reasonFail: (v) => `A ${v.toFixed(1)}% premium to the sector median — only justified if the business is structurally superior; the other rule groups show whether it is.`,
      dataPeriod: L,
    })
  );

  out.push(
    numericRule({
      ruleId: "V-5",
      ruleName: "P/B (banks' primary lens)",
      engine,
      formula: "Market cap ÷ shareholders' equity",
      inputs: [`P/B ${L}: ${f.pb !== null ? fmtX(f.pb) : "unavailable"}`],
      bound: "max",
      threshold: 3,
      actualValue: f.pb,
      format: fmtX,
      reasonPass: () => `P/B inside the sanity bound. For banks this is the PRIMARY multiple — judge it against ROE (justified P/B ≈ (ROE − g)/(r − g)).`,
      reasonFail: (v) => `P/B of ${v.toFixed(2)}× — for asset-light businesses a high P/B is structural, not a verdict; for banks it signals the market pricing high returns/growth.`,
      dataPeriod: L,
    })
  );

  out.push(
    numericRule({
      ruleId: "V-6",
      ruleName: "EV/EBITDA",
      engine,
      formula: "(Market cap + net debt) ÷ EBITDA",
      inputs: [
        `EV/EBITDA ${L}: ${f.evEbitda !== null ? fmtX(f.evEbitda) : "unavailable"}`,
        `Sector median: ${f.sectorMedianPe !== null ? "see methodology panel" : "—"} (sector medians computed per sector in analytics)`,
      ],
      bound: "max",
      threshold: 15,
      actualValue: f.evEbitda,
      format: fmtX,
      reasonPass: () => "Capital-structure-neutral multiple is inside the sanity bound.",
      reasonFail: (v) => `EV/EBITDA of ${v.toFixed(1)}× — high on the capital-structure-neutral lens; especially relevant for leveraged companies where P/E flatters.`,
      notApplicable: f.financial,
      reasonNa: "EV/EBITDA is not meaningful for lenders (interest is operating cost; deposits distort EV).",
      dataPeriod: L,
    })
  );

  out.push(
    numericRule({
      ruleId: "V-7",
      ruleName: "EV/EBIT",
      engine,
      formula: "(Market cap + net debt) ÷ EBIT",
      inputs: [`EV/EBIT ${L}: ${f.evEbit !== null ? fmtX(f.evEbit) : "unavailable"}`],
      bound: "max",
      threshold: 20,
      actualValue: f.evEbit,
      format: fmtX,
      reasonPass: () => "Pre-interest, pre-tax multiple is inside the sanity bound.",
      reasonFail: (v) => `EV/EBIT of ${v.toFixed(1)}× — the operating business is priced richly.`,
      notApplicable: f.financial,
      reasonNa: "EBIT-based multiples are not meaningful for lenders.",
      dataPeriod: L,
    })
  );

  out.push(
    numericRule({
      ruleId: "V-8",
      ruleName: "P/FCF",
      engine,
      formula: "Market cap ÷ free cash flow",
      inputs: [`P/FCF ${L}: ${f.pFcf !== null ? fmtX(f.pFcf) : "unavailable"}`],
      bound: "max",
      threshold: 30,
      actualValue: f.pFcf,
      format: fmtX,
      reasonPass: () => "Price relative to distributable cash is inside the sanity bound.",
      reasonFail: (v) => `P/FCF of ${v.toFixed(1)}× — high relative to cash generation (heavy capex can legitimately elevate it; see CP-6a).`,
      notApplicable: f.financial,
      reasonNa: "Capex-derived FCF is not a lender metric.",
      dataPeriod: L,
    })
  );

  out.push(
    numericRule({
      ruleId: "V-9",
      ruleName: "FCF yield",
      engine,
      formula: "FCF ÷ market cap × 100",
      inputs: [`FCF yield ${L}: ${f.fcfYieldPct !== null ? fmtPct(f.fcfYieldPct) : "unavailable"}`],
      bound: "min",
      threshold: c.minFcfYieldPct,
      actualValue: f.fcfYieldPct,
      format: fmtPct,
      reasonPass: (v) => `A ${v.toFixed(1)}% FCF yield — cash generation alone provides a meaningful return floor.`,
      reasonFail: (v) => `Only ${v.toFixed(1)}% FCF yield — the price relies on growth, not current cash.`,
      notApplicable: f.financial,
      reasonNa: "FCF yield is an operating-business lens.",
      dataPeriod: L,
    })
  );

  out.push(
    numericRule({
      ruleId: "V-10",
      ruleName: "Earnings yield (the bond-yield comparison)",
      engine,
      formula: "100 ÷ P/E — compare against long-bond yield to decide stocks vs bonds",
      inputs: [`Earnings yield ${L}: ${f.earningsYieldPct !== null ? fmtPct(f.earningsYieldPct) : "unavailable"}`],
      bound: "min",
      threshold: c.minEarningsYieldPct,
      actualValue: f.earningsYieldPct,
      format: fmtPct,
      reasonPass: (v) => `Earnings yield of ${v.toFixed(1)}% clears the bond-alternative bar — equities are competitively priced vs fixed income.`,
      reasonFail: (v) => `Earnings yield of only ${v.toFixed(1)}% — the earnings return is thin relative to the bond alternative; the investment case must rest on growth.`,
      dataPeriod: L,
    })
  );

  out.push(
    numericRule({
      ruleId: "V-11",
      ruleName: "PEG (where appropriate)",
      engine,
      formula: "P/E ÷ 10Y EPS CAGR — growth-adjusted valuation (appropriate only when both are positive)",
      inputs: [
        `P/E: ${f.pe !== null ? fmtX(f.pe) : "unavailable"}`,
        `EPS CAGR 10Y: ${f.epsCagr10y !== null ? fmtPct(f.epsCagr10y) : "unavailable"}`,
      ],
      bound: "max",
      threshold: 3,
      actualValue: f.peg,
      format: (v) => v.toFixed(2),
      reasonPass: (v) => `PEG of ${v.toFixed(2)} — the growth genuinely discounts the multiple. (PEG ignores quality and duration of growth — never use it alone.)`,
      reasonFail: (v) => `PEG of ${v.toFixed(2)} — the multiple is not supported by delivered per-share growth.`,
      dataPeriod: L,
    })
  );

  return out;
}

export function valuationGroup(rules: RuleResult[]): RuleGroup {
  const counts = tally(rules);
  const evaluable = counts.passed + counts.failed;
  const verdict = (() => {
    if (evaluable === 0) return "NOT ASSESSABLE";
    if (counts.failed === 0) return "REASONABLE";
    if (counts.failed <= 3) return "STRETCHED";
    return "EXPENSIVE";
  })();
  const verdictKind =
    verdict === "REASONABLE" ? "good" : verdict === "STRETCHED" ? "warn" : verdict === "NOT ASSESSABLE" ? "neutral" : "bad";
  return {
    key: "valuation",
    engine: "Valuation",
    title: "Valuation vs Bound, History, Sector & Peers",
    methodology:
      "Trailing multiples with four comparison lenses: (a) configured absolute bounds, (b) the company's OWN 5Y/10Y historical multiples (stored per fiscal year), (c) the sector median, (d) the peer median (same sector, ≥3 peers). Forward P/E is evaluated ONLY where reliable estimates exist — this dataset has none, so the row is labelled rather than fabricated. PEG is computed only when P/E and EPS growth are both positive. Sector-premium rules allow a documented band (25%) because superior quality can EARN a premium — the other groups show whether it does. Margin-of-safety synthesis (DCF, EPV, multi-method) lives in the Valuation & Margin-of-Safety section of the dossier.",
    verdict,
    verdictKind,
    verdictWhy:
      verdict === "REASONABLE"
        ? `All ${evaluable} valuation tests pass.`
        : verdict === "STRETCHED"
          ? `${counts.failed} of ${evaluable} valuation tests fail — the price leans on growth or quality that must be verified.`
          : verdict === "NOT ASSESSABLE"
            ? "Required inputs missing — verdict withheld."
            : `${counts.failed} of ${evaluable} valuation tests fail — price is aggressive on multiple lenses.`,
    rules,
    counts,
  };
}
