import type { RuleResult, RuleGroup, CompanyProfile, YearlyFinancials, CoffeeCanResult } from "../types";
import { tally, fmtPct, DATA_SOURCE } from "./helpers";
import type { RuleFacts } from "./facts";
import type { CoffeeCanRuleConfig } from "./config";

export function saurabhMukherjeaTwinFilterRules(
  profile: CompanyProfile,
  financials: YearlyFinancials[],
  cc: CoffeeCanResult,
  cfg: CoffeeCanRuleConfig
): RuleResult[] {
  const engine = "Saurabh Mukherjea";
  const P = `${financials[0]?.fiscalYear ?? "—"}–${financials[financials.length - 1]?.fiscalYear ?? "—"}`;
  const out: RuleResult[] = [];

  const financial = profile.companyType === "financial";
  const returnMetric = cc.stats?.returnMetricName ?? (financial ? "ROE" : "ROCE");
  const growthLabel = financial ? "Loan-book growth" : "Revenue growth";
  const yearFormula = financial
    ? "Loan-book growth ≥ 15% AND ROE ≥ 15% — this specific year, independently"
    : "Revenue growth ≥ 10% AND ROCE/ROC ≥ 15% — this specific year, independently";
  const yearThreshold = financial ? "Loan growth ≥ 15.0% AND ROE ≥ 15.0%" : "Growth ≥ 10.0% AND ROCE ≥ 15.0%";

  for (const y of cc.years) {
    if (y.overallPass === null) {
      out.push({
        ruleId: `CC-${y.year}`,
        ruleName: `Mukherjea twin filter ${y.fiscalYear}`,
        engine,
        formula: yearFormula,
        inputs: [
          `${growthLabel} ${y.fiscalYear}: ${y.revenueGrowthPct !== null ? fmtPct(y.revenueGrowthPct) : "unavailable"}`,
          `${returnMetric} ${y.fiscalYear}: ${y.rocePct !== null ? fmtPct(y.rocePct) : "unavailable"}`,
        ],
        threshold: yearThreshold,
        actual: "Not testable",
        status: "DATA UNAVAILABLE",
        reason: y.note ?? "Inputs unavailable for this year — the year is excluded from the count rather than guessed.",
        dataPeriod: y.fiscalYear,
        dataSource: DATA_SOURCE,
      });
      continue;
    }
    out.push({
      ruleId: `CC-${y.year}`,
      ruleName: `Saurabh Mukherjea ${y.fiscalYear}`,
      engine,
      formula: yearFormula,
      inputs: [
        `${growthLabel} ${y.fiscalYear}: ${fmtPct(y.revenueGrowthPct as number)}`,
        `${returnMetric} ${y.fiscalYear}: ${fmtPct(y.rocePct as number)}`,
      ],
      threshold: yearThreshold,
      thresholdValue: financial ? 15 : 10,
      actual: `${financial ? "Loan growth" : "Growth"} ${fmtPct(y.revenueGrowthPct as number)} · ${returnMetric} ${fmtPct(y.rocePct as number)}`,
      actualValue: y.revenueGrowthPct ?? null,
      status: y.overallPass ? "PASS" : "FAIL",
      reason: y.overallPass
        ? financial
          ? "Both lender hurdles cleared in this specific year — 15%+ loan-book growth WITH 15%+ ROE."
          : "Both hurdles cleared in this specific year — double-digit growth WITH high returns on capital."
        : !y.growthPass && !y.rocePass
          ? "Both hurdles missed this year."
          : !y.growthPass
            ? financial
              ? `Loan-book growth ${fmtPct(y.revenueGrowthPct as number)} is below the 15% bar — the lender growth leg failed this year.`
              : `Revenue growth ${fmtPct(y.revenueGrowthPct as number)} is below the 10% bar — growth failed this year.`
            : `${returnMetric} ${fmtPct(y.rocePct as number)} is below the 15% bar — capital efficiency failed this year.`,
      dataPeriod: y.fiscalYear,
      dataSource: DATA_SOURCE,
    });
  }

  const s = cc.stats;
  out.push({
    ruleId: "CC-S1",
    ruleName: "Mukherjea screen — years passed / failed",
    engine,
    formula: "Count of years where BOTH hurdles cleared / missed (from the year-by-year rows above)",
    inputs: [`Testable years: ${cc.yearsTested}`],
    threshold: `≥ ${cfg.fullWindowYears} of ${cfg.fullWindowYears} for PASS · ${cfg.nearPassYears}–${cfg.fullWindowYears - 1} for NEAR`,
    thresholdValue: cfg.fullWindowYears,
    actual: `${cc.yearsPassed} passed · ${cc.yearsFailed} failed · ${cc.yearsMissing} not testable`,
    actualValue: cc.yearsPassed,
    status: "NOT APPLICABLE",
    reason:
      cc.status === "SAURABH MUKHERJEA PASS"
        ? `SAURABH MUKHERJEA QUALIFIED — all ${cc.yearsTested} testable years passed.`
        : cc.status === "NEAR PASS"
          ? `NEAR QUALIFICATION — ${cc.yearsPassed}/${cc.yearsTested} years passed (band ${cfg.nearPassYears}–${cfg.fullWindowYears - 1}).`
          : cc.status === "FAIL"
            ? `FAILED — only ${cc.yearsPassed}/${cc.yearsTested} years passed (≤ ${cfg.nearPassYears - 1}).`
            : `INSUFFICIENT DATA — fewer than ${cfg.minTestableYears} testable years; no verdict is issued.`,
    dataPeriod: P,
    dataSource: DATA_SOURCE,
  });
  out.push({
    ruleId: "CC-S2",
    ruleName: "Mukherjea screen — summary statistics",
    engine,
    formula: financial
      ? "Revenue CAGR (context) · average / median / minimum ROE · minimum loan-book growth — REPORTED from the year-by-year record (the verdict NEVER uses averages; the lender growth leg is loan-book growth ≥ 15%/yr)"
      : "Revenue CAGR · average / median / minimum ROCE · minimum revenue growth — REPORTED from the year-by-year record (the verdict NEVER uses averages)",
    inputs: [
      `Revenue CAGR${financial ? " (context)" : ""}: ${s?.revenueCagr10y != null ? fmtPct(s.revenueCagr10y) : "unavailable"}`,
      `${returnMetric} avg: ${s?.averageRoce != null ? fmtPct(s.averageRoce) : "—"} · median: ${s?.medianRoce != null ? fmtPct(s.medianRoce) : "—"} · min: ${s?.minimumRoce != null ? fmtPct(s.minimumRoce) : "—"}`,
      `${financial ? "Min loan-book growth" : "Min revenue growth"}: ${s?.minimumRevenueGrowthPct != null ? fmtPct(s.minimumRevenueGrowthPct) : "—"}`,
    ],
    threshold: "No threshold — reported for transparency",
    thresholdValue: null,
    actual: `CAGR ${s?.revenueCagr10y != null ? fmtPct(s.revenueCagr10y) : "—"} · ${returnMetric} avg/med/min ${s?.averageRoce != null ? fmtPct(s.averageRoce) : "—"}/${s?.medianRoce != null ? fmtPct(s.medianRoce) : "—"}/${s?.minimumRoce != null ? fmtPct(s.minimumRoce) : "—"} · ${financial ? "min loan growth" : "min growth"} ${s?.minimumRevenueGrowthPct != null ? fmtPct(s.minimumRevenueGrowthPct) : "—"}`,
    actualValue: null,
    status: "NOT APPLICABLE",
    reason: "Summary statistics are derived from the SAME year-by-year results. They are displayed so a '10/10 PASS' can be distinguished from a 'pass driven by average', which the Mukherjea engine never allows.",
    dataPeriod: P,
    dataSource: DATA_SOURCE,
  });

  return out;
}

export function saurabhMukherjeaTwinFilterGroup(rules: RuleResult[], cc: CoffeeCanResult, _f: RuleFacts): RuleGroup {
  const counts = tally(rules);
  const verdictKind =
    cc.status === "SAURABH MUKHERJEA PASS" ? "good" : cc.status === "NEAR PASS" ? "warn" : cc.status === "FAIL" ? "bad" : "neutral";
  const verdict = cc.status;
  const years = cc.yearsTested;

  const financial = _f.financial;
  return {
    key: "coffee-can",
    engine: "Saurabh Mukherjea",
    title: "Saurabh Mukherjea — Consistent Compounders Test (the twin filter, strict, year-by-year)",
    methodology: financial
      ? "For EACH of the previous 10 years, INDEPENDENTLY (the book's lender variant): YoY LOAN-BOOK growth ≥ 15% AND ROE ≥ 15% — the loan-growth leg REPLACES the revenue leg ('ROE of 15 per cent and loan book growth of 15 per cent every year', Coffee Can Investing pp. 49, 221); a lender that does not report its loan book abstains, never a revenue fallback. Averages are never used for the verdict — only the per-year rows above decide. Status: PASS = every testable year; NEAR QUALIFICATION = 7–9 of 10; FAILED = ≤ 6; INSUFFICIENT DATA = fewer than 5 testable years. Summary statistics (Revenue CAGR as context, average/median/minimum ROE, minimum loan-book growth) are reported for transparency only."
      : "For EACH of the previous 10 years, INDEPENDENTLY: YoY revenue growth ≥ 10% AND ROCE ≥ 15% (loan-book growth ≥ 15% AND ROE ≥ 15% for banks/NBFCs — the book's lender variant). Averages are never used for the verdict — only the per-year rows above decide. Status: PASS = every testable year; NEAR QUALIFICATION = 7–9 of 10; FAILED = ≤ 6; INSUFFICIENT DATA = fewer than 5 testable years. Summary statistics (Revenue CAGR, average/median/minimum ROCE, minimum growth) are reported for transparency only.",
    verdict,
    verdictKind,
    verdictWhy: `${cc.yearsPassed}/${years} testable years passed. ${cc.summary}`,
    rules,
    counts,
  };
}
