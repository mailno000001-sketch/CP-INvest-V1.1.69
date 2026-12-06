import type { RuleResult, RuleGroup } from "../types";
import type { RuleFacts } from "./facts";
import type { CompetitiveAdvantageConfig } from "./config";
import { tally, numericRule, rule, fmtPct, fmtX } from "./helpers";

import { winsorize } from "../robust-statistics";
import { median } from "../math";

function robustGrossMarginNormPct(f: RuleFacts): number | null {
  const series = f.marginSeriesPct?.gross;
  if (series !== undefined) return median(series);
  return f.grossMarginAvg10y;
}

function robustGrossMarginBandPp(f: RuleFacts): number | null {
  const series = f.marginSeriesPct?.gross;
  if (series !== undefined) {
    const capped = winsorize(series, 10, 90);
    if (capped.length >= 2) return Math.max(...capped) - Math.min(...capped);
    return f.grossMarginRangePp;
  }
  return f.grossMarginRangePp;
}

export function competitiveAdvantageRules(f: RuleFacts, c: CompetitiveAdvantageConfig): RuleResult[] {
  const engine = "Competitive Advantage";
  const out: RuleResult[] = [];

  const gmNorm = robustGrossMarginNormPct(f);
  const gmBand = robustGrossMarginBandPp(f);
  const gmRobust = f.marginSeriesPct?.gross !== undefined;

  out.push(
    numericRule({
      ruleId: "CA-1",
      ruleName: "Sustained high ROCE (10Y average)",
      engine,
      formula: "Average ROCE across the window ≥ threshold",
      inputs: [`ROCE series ${f.periodLabel}`],
      bound: "min",
      threshold: c.minRoceAvg10yPct,
      actualValue: f.roceAvg10y,
      format: fmtPct,
      reasonPass: (v) => `Average ROCE of ${v.toFixed(1)}% across the window — capital consistently earns well above its cost.`,
      reasonFail: (v) => `Average ROCE of only ${v.toFixed(1)}% — on the delivered record, this is not a franchise that compounds capital at a premium.`,
      dataPeriod: f.periodLabel,
    }),
    numericRule({
      ruleId: "CA-2",
      ruleName: "ROCE consistency (moat = persistence)",
      engine,
      formula: "Share of years with ROCE ≥ 15% ≥ threshold",
      inputs: [`Years with ROCE ≥ 15%: ${f.roceYearsAbovePct !== null ? fmtPct(f.roceYearsAbovePct) : "unavailable"} of the window`],
      bound: "min",
      threshold: c.minRoceYearsAbovePct,
      actualValue: f.roceYearsAbovePct,
      format: fmtPct,
      reasonPass: (v) => `ROCE stayed ≥15% in ${v.toFixed(0)}% of years — the advantage survives cycles, which is the whole test.`,
      reasonFail: (v) => `ROCE was ≥15% in only ${v.toFixed(0)}% of years — returns arrive sporadically; that is cyclicality, not a moat.`,
      dataPeriod: f.periodLabel,
    }),
    numericRule({
      ruleId: "CA-3",
      ruleName: "ROIC spread over cost of capital",
      engine,
      formula: `Average ROIC − WACC (WACC = ${c.waccPct}% configurable) ≥ threshold`,
      inputs: [`Average ROIC ${f.periodLabel}: ${f.roicAvg10y !== null ? fmtPct(f.roicAvg10y) : "unavailable"}`, `WACC proxy: ${fmtPct(c.waccPct)}`],
      bound: "min",
      threshold: c.minRoicSpreadPp,
      actualValue: f.roicAvg10y !== null ? f.roicAvg10y - c.waccPct : null,
      format: (v) => `${v >= 0 ? "+" : ""}${v.toFixed(1)} pp`,
      reasonPass: (v) => `ROIC beats the cost of capital by ${v.toFixed(1)} pp on average — growth creates value, not just size.`,
      reasonFail: (v) => `ROIC clears the cost of capital by only ${v.toFixed(1)} pp — growth at these returns builds scale faster than value.`,
      dataPeriod: f.periodLabel,
    }),
    numericRule({
      ruleId: "CA-4",
      ruleName: "Gross margin stability (pricing power trace)",
      engine,

      formula: gmRobust
        ? "Latest gross margin ÷ 10Y MEDIAN gross margin (the outlier-proof norm — one shock year cannot move it) ≥ threshold"
        : "Latest gross margin ÷ 10Y average gross margin ≥ threshold",
      inputs: [
        `Gross margin ${f.latestLabel}: ${f.grossMarginPct !== null ? fmtPct(f.grossMarginPct) : "unavailable"}`,
        gmRobust
          ? `10Y median: ${gmNorm !== null ? fmtPct(gmNorm) : "unavailable"} (outlier-proof norm)`
          : `10Y average: ${f.grossMarginAvg10y !== null ? fmtPct(f.grossMarginAvg10y) : "unavailable"}`,
      ],
      bound: "min",
      threshold: c.minGrossMarginStability,
      actualValue: f.grossMarginPct !== null && gmNorm !== null && gmNorm > 0
        ? f.grossMarginPct / gmNorm
        : null,
      format: fmtX,
      reasonPass: (v) =>
        gmRobust
          ? `Gross margin is at ${v.toFixed(2)}× its own 10-year median — the outlier-proof norm, so one shock year (a COVID collapse, a one-off windfall) cannot swing this leg; pricing power has not been competed away.`
          : `Gross margin is at ${v.toFixed(2)}× its own 10Y average — pricing power has not been competed away.`,
      reasonFail: (v) =>
        gmRobust
          ? `Gross margin is at ${v.toFixed(2)}× its own 10-year median (the outlier-proof norm) — margins are eroding; moats die through margins first.`
          : `Gross margin is at ${v.toFixed(2)}× its own average — margins are eroding; moats die through margins first.`,
      notApplicable: f.financial,
      reasonNa: "Gross margin is not a meaningful lens for lenders (interest spread is the margin; see the sector engine's NIM rules).",
      dataPeriod: f.latestLabel,
    }),
    numericRule({
      ruleId: "CA-5",
      ruleName: "Gross margin band (10Y range)",
      engine,

      formula: gmRobust
        ? "10Y gross-margin range after pulling in extreme years (winsorized at 10th/90th percentiles — one shock year cannot stretch the band) ≤ threshold band"
        : "10Y gross-margin range (max − min) ≤ threshold band",
      inputs: [
        gmRobust
          ? `10Y gross-margin range with extreme years pulled in: ${gmBand !== null ? `${gmBand.toFixed(1)} pp` : "unavailable"}`
          : `10Y gross-margin range: ${f.grossMarginRangePp !== null ? `${f.grossMarginRangePp.toFixed(1)} pp` : "unavailable"}`,
      ],
      bound: "max",
      threshold: 12,
      actualValue: gmBand,
      format: (v) => `${v.toFixed(1)} pp`,
      reasonPass: (v) =>
        gmRobust
          ? `Gross margins moved within a ${v.toFixed(1)} pp band across the decade once the extreme years were pulled in (winsorized) — the business prices stably; one shock year cannot stretch this band.`
          : `Gross margins moved within a ${v.toFixed(1)} pp band across the decade — the business prices stably.`,
      reasonFail: (v) =>
        gmRobust
          ? `Gross margins swung across a ${v.toFixed(1)} pp band even after pulling in the extreme years (winsorized) — pricing (or input costs) are not under control.`
          : `Gross margins swung across a ${v.toFixed(1)} pp band — pricing (or input costs) are not under control.`,
      notApplicable: f.financial,
      reasonNa: "Not meaningful for lenders.",
      dataPeriod: f.periodLabel,
    })
  );

  out.push(
    rule({
      ruleId: "CA-6",
      ruleName: "Documented moat assessment (qualitative input)",
      engine,
      formula: "Curated moat score (0–10) from the company profile — an INPUT, not computed from financials",
      inputs: [`moatScore on profile: ${f.moatScore !== null ? `${f.moatScore}/10` : "not documented"}`, "Source: profile.moatNotes (documented rationale)"],
      threshold: `≥ ${c.minMoatScore}/10`,
      thresholdValue: c.minMoatScore,
      actual: f.moatScore !== null ? `${f.moatScore}/10` : "not documented",
      actualValue: f.moatScore,
      status: f.moatScore === null ? "DATA UNAVAILABLE" : f.moatScore >= c.minMoatScore ? "PASS" : "FAIL",
      reason:
        f.moatScore === null
          ? "No documented moat assessment on the profile — the rule is not evaluated rather than guessed."
          : f.moatScore >= c.minMoatScore
            ? `Documented moat assessment ${f.moatScore}/10 — brand/switching-cost/scale advantages are described in the profile and this number is curated, labelled, and challengeable.`
            : `Documented moat assessment only ${f.moatScore}/10 — the qualitative case for durable advantage is thin; the quantitative rules above carry the verdict.`,
      dataPeriod: "Company profile (as of dataset date)",
    })
  );

  return out;
}

export function competitiveAdvantageGroup(rules: RuleResult[]): RuleGroup {
  const counts = tally(rules);
  const evaluable = counts.passed + counts.failed;
  const verdict = (() => {
    if (evaluable === 0) return "NOT ASSESSABLE";
    if (counts.failed === 0) return "WIDE";
    if (counts.failed <= 2) return "NARROW";
    return "ERODING";
  })();
  const verdictKind =
    verdict === "WIDE" ? "good" : verdict === "NARROW" ? "warn" : verdict === "NOT ASSESSABLE" ? "neutral" : "bad";
  return {
    key: "competitive-advantage",
    engine: "Competitive Advantage",
    title: "Competitive Advantage (Moat)",
    methodology:
      "A moat is only real if it shows up in returns held over time: 10Y average ROCE, the share of years ROCE stayed ≥15%, the ROIC−WACC spread, and gross-margin stability (the visible trace of pricing power — T3.3: the stability leg is judged against the outlier-proof 10-year MEDIAN and the band test winsorizes the extreme years, so one shock year like the COVID collapse cannot swing the verdict). One documented qualitative input (moat score 0–10) is included but LABELLED as an input — it can support, never replace, the quantitative record.",
    verdict,
    verdictKind,
    verdictWhy:
      verdict === "WIDE"
        ? `All ${evaluable} moat tests pass — returns have been sustained, consistent, and above the cost of capital.`
        : verdict === "NARROW"
          ? `${counts.failed} of ${evaluable} moat tests fail — the advantage is present but not impregnable; identify which pillar is weak before paying a premium.`
          : verdict === "ERODING"
            ? `${counts.failed} of ${evaluable} moat tests fail — the delivered record does not support a durable advantage.`
            : "Not enough measurable inputs to assess the moat on this record.",
    rules,
    counts,
  };
}
