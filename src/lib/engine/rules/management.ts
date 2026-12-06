import type { RuleResult, RuleGroup } from "../types";
import type { RuleFacts } from "./facts";
import type { ManagementConfig } from "./config";
import { tally, numericRule, rule, fmtPct } from "./helpers";

export function managementRules(f: RuleFacts, c: ManagementConfig): RuleResult[] {
  const engine = "Management";
  const L = f.latestLabel;
  const out: RuleResult[] = [];
  const noPromoter = f.promoterHoldingLatest === null;

  const drop = f.promoterHoldingFirst !== null && f.promoterHoldingLatest !== null
    ? f.promoterHoldingFirst - f.promoterHoldingLatest
    : null;
  out.push(
    numericRule({
      ruleId: "MG-1",
      ruleName: "Promoter holding not significantly diluted",
      engine,
      formula: "Promoter holding (first year) − promoter holding (latest) ≤ threshold",
      inputs: [
        `Promoter holding ${f.periodLabel.split("–")[0] ?? ""}: ${f.promoterHoldingFirst !== null ? fmtPct(f.promoterHoldingFirst) : "unavailable"}`,
        `Promoter holding ${L}: ${f.promoterHoldingLatest !== null ? fmtPct(f.promoterHoldingLatest) : "unavailable"}`,
      ],
      bound: "max",
      threshold: c.maxPromoterHoldingDropPct,
      actualValue: drop,
      format: (v) => `${v.toFixed(1)} pp`,
      reasonPass: () => "Promoter stake is stable or rising across the window.",
      reasonFail: (v) => `Promoter holding fell ${v.toFixed(1)} pp across the window — investigate why (sell-down, ESOP dilution, or pledge unwinds).`,
      notApplicable: noPromoter,
      reasonNa: "No identifiable promoter — institutionally/professionally owned (typical for large private banks and MNC subsidiaries). Nothing to test; stated, not hidden.",
      dataPeriod: f.periodLabel,
    }),

    numericRule({
      ruleId: "MG-2",
      ruleName: "Promoter pledge minimal",
      engine,
      formula: "Pledged shares ÷ promoter holding (%) ≤ threshold",
      inputs: [`Promoter pledge ${L}: ${f.promoterPledgeLatest !== null ? fmtPct(f.promoterPledgeLatest) : "not reported"}`],
      bound: "max",
      threshold: c.maxPromoterPledgePct,
      actualValue: f.promoterPledgeLatest,
      format: fmtPct,
      reasonPass: (v) => `Pledge at ${v.toFixed(1)}% — the promoter's lenders do not sit between you and the business.`,
      reasonFail: (v) => `Pledge at ${v.toFixed(1)}% of promoter holding — a stress-transmission channel exists between the promoter's lenders and your equity.`,
      notApplicable: noPromoter,
      reasonNa: "No identifiable promoter — pledge is structurally absent.",
      dataPeriod: L,
    }),

    numericRule({
      ruleId: "MG-3",
      ruleName: "Share dilution under control",
      engine,
      formula: "Share-count CAGR over the window ≤ threshold",
      inputs: [`Shares ${f.periodLabel}`],
      bound: "max",
      threshold: c.maxSharesCagrPct,
      actualValue: f.sharesCagr10y,
      format: fmtPct,
      reasonPass: (v) => `Shares compounded only ${v.toFixed(1)}%/yr — per-share compounding is barely diluted.`,
      reasonFail: (v) => `Shares compounded ${v.toFixed(1)}%/yr — your slice of the business shrank meaningfully every year; growth funded by issuance is partly an illusion.`,
      dataPeriod: f.periodLabel,
    }),

    numericRule({
      ruleId: "MG-4",
      ruleName: "Dividend record",
      engine,
      formula: "Years with a declared dividend ≥ threshold (of window years)",
      inputs: [`Dividend paid in ${f.dividendYearsPaid} of ${f.dividendYearsTotal} years`],
      bound: "min",
      threshold: c.minDividendYears,
      actualValue: f.dividendYearsPaid,
      format: (v) => `${Math.round(v)} of ${f.dividendYearsTotal} yrs`,
      reasonPass: () => "A consistent dividend record — cash reaches shareholders without drama.",
      reasonFail: (v) => `Dividends paid in only ${Math.round(v)} of ${f.dividendYearsTotal} years — either the cash is needed inside the business (judge reinvestment returns) or it never existed (judge earnings quality).`,
      dataPeriod: f.periodLabel,
    }),

    numericRule({
      ruleId: "MG-5",
      ruleName: "Payout sane (not starving, not hoarding)",
      engine,
      formula: "Latest-year dividend payout = DPS ÷ EPS ≤ threshold",
      inputs: [`DPS ${L}: ${f.latest?.dividendPerShare != null ? `₹${(f.latest.dividendPerShare as number).toFixed(2)}` : "unavailable"}`, `EPS ${L}: ${f.latest?.eps != null ? `₹${(f.latest.eps as number).toFixed(2)}` : "unavailable"}`],
      bound: "max",
      threshold: c.maxDividendPayoutPct,
      actualValue: f.dividendPayoutLatestPct,
      format: fmtPct,
      reasonPass: (v) => `Payout ${v.toFixed(0)}% — retains enough to compound while sharing cash.`,
      reasonFail: (v) => `Payout ${v.toFixed(0)}% — distributing more than the compounding engine can spare (or the payout is one-off special).`,
      dataPeriod: L,
    })
  );

  const auditorOnRecord = (f.latest?.auditor ?? "").trim().length > 0 || f.auditorQualification != null;
  out.push(
    rule({
      ruleId: "MG-6",
      ruleName: "Clean auditor opinion",
      engine,
      formula: "Latest auditor's report carries no qualification / emphasis of matter",
      inputs: [`Auditor ${L}: ${f.latest?.auditor ?? "not reported"}`, `Qualification: ${f.auditorQualification ?? "none on record"}`],
      threshold: "No qualification",
      actual: !auditorOnRecord ? "Data unavailable" : f.auditorQualification ? "QUALIFIED" : "Clean (none on record)",
      status: !auditorOnRecord ? "DATA UNAVAILABLE" : f.auditorQualification ? "FAIL" : "PASS",
      reason: !auditorOnRecord
        ? "No auditor on record for the latest year — the rule is not evaluated rather than guessed."
        : f.auditorQualification
          ? `Auditor qualification on record: "${f.auditorQualification}" — the paper trail is part of the moat; treat the numbers with more suspicion.`
          : "No qualification on record — the accounts carry an unmodified opinion.",
      dataPeriod: L,
    })
  );

  out.push(
    numericRule({
      ruleId: "MG-7",
      ruleName: "Related-party discipline",
      engine,
      formula: "Related-party transactions ÷ revenue (%) ≤ threshold",
      inputs: [`RPT share ${L}`],
      bound: "max",
      threshold: c.maxRelatedPartySharePct,
      actualValue: f.relatedPartySharePct,
      format: fmtPct,
      reasonPass: (v) => `RPTs at ${v.toFixed(1)}% of revenue — minority shareholders are not financing related businesses.`,
      reasonFail: (v) => `RPTs at ${v.toFixed(1)}% of revenue — value may leak through related parties; read the disclosures, not just the P&L.`,
      dataPeriod: L,
    }),

    numericRule({
      ruleId: "MG-8",
      ruleName: "Reinvestment quality (RR × ROIC)",
      engine,
      formula: "Implied growth = reinvestment rate × ROIC ≥ threshold",
      inputs: [`Reinvestment rate: ${f.reinvestmentRatePct !== null ? fmtPct(f.reinvestmentRatePct) : "unavailable"}`, `ROIC ${L}: ${f.roicPct !== null ? fmtPct(f.roicPct) : "unavailable"}`],
      bound: "min",
      threshold: c.minImpliedGrowthPct,
      actualValue: f.impliedGrowthPct,
      format: fmtPct,
      reasonPass: (v) => `Retained capital compounds at an implied ${v.toFixed(1)}%/yr — retention is value-accretive.`,
      reasonFail: (v) => `Implied compounding of retained capital is only ${v.toFixed(1)}%/yr — retention is not creating much value; dividends or buybacks might do better.`,
      notApplicable: f.financial,
      reasonNa: "Lender reinvestment is balance-sheet driven (equity × ROE compounding); the RR × ROIC construct is an operating-business lens. Lender capital allocation is judged by ROE, CRAR and book growth in the sector engine.",
      dataPeriod: L,
    })
  );

  return out;
}

export function managementGroup(rules: RuleResult[]): RuleGroup {
  const counts = tally(rules);
  const evaluable = counts.passed + counts.failed;
  const verdict = (() => {
    if (evaluable === 0) return "NOT ASSESSABLE";
    if (counts.failed === 0) return "STRONG";
    if (counts.failed <= 2) return "ACCEPTABLE";
    return "WEAK";
  })();
  const verdictKind =
    verdict === "STRONG" ? "good" : verdict === "ACCEPTABLE" ? "warn" : verdict === "NOT ASSESSABLE" ? "neutral" : "bad";
  return {
    key: "management",
    engine: "Management",
    title: "Management & Capital Allocation",
    methodology:
      "Owner-behaviour tests measurable from filings: dilution, promoter pledge and sell-down, dividend record and payout sanity, auditor opinion, related-party discipline, and whether retained capital actually compounds (RR × ROIC). Companies with no promoter (institutionally owned) are marked NOT APPLICABLE on promoter rules — stated, never hidden. Management quality here is judged by numbers and record, not by narrative.",
    verdict,
    verdictKind,
    verdictWhy:
      verdict === "STRONG"
        ? `All ${evaluable} management tests pass — the record shows shareholder-friendly behaviour.`
        : verdict === "ACCEPTABLE"
          ? `${counts.failed} of ${evaluable} tests fail — mostly acceptable, with specific items to watch (read each failure; two of them are governance questions, not verdicts).`
          : verdict === "WEAK"
            ? `${counts.failed} of ${evaluable} tests fail — the ownership/behaviour record itself is a risk factor.`
            : "Not enough measurable inputs to assess management on this record.",
    rules,
    counts,
  };
}
