import type { RuleResult, RuleGroup } from "../types";
import type { RuleFacts } from "./facts";
import type { GrowthConfig } from "./config";
import { tally, numericRule, fmtPct } from "./helpers";

export function growthRules(f: RuleFacts, c: GrowthConfig): RuleResult[] {
  const engine = "Growth";
  const P = f.periodLabel;
  const out: RuleResult[] = [];
  const row = (
    id: string,
    name: string,
    c3: number | null,
    c5: number | null,
    c10: number | null,
    field: string,

    threshold: number = c.minRevenueCagr10yPct
  ): RuleResult =>
    numericRule({
      ruleId: id,
      ruleName: `${name} CAGR (3Y / 5Y / 10Y)`,
      engine,
      formula: `(${field}_latest ÷ ${field}_base)^(1/years) − 1, for 3 / 5 / 10 years — geometric, undefined for negative endpoints (reported as unavailable, never guessed)`,
      inputs: [
        `3Y: ${c3 !== null ? fmtPct(c3) : "—"}`,
        `5Y: ${c5 !== null ? fmtPct(c5) : "—"}`,
        `10Y: ${c10 !== null ? fmtPct(c10) : "—"}`,
        `Year-by-year growth: see the yearly metrics table`,
      ],
      bound: "min",
      threshold,
      actualValue: c10,
      format: fmtPct,
      reasonPass: (v) => `10Y ${name} CAGR of ${v.toFixed(1)}% clears the compounding floor; shorter windows are reported above for acceleration/deceleration.`,
      reasonFail: (v) => `10Y ${name} CAGR of ${v.toFixed(1)}% is below the floor — compare 3Y/5Y/10Y to see whether growth is accelerating or fading, and the yearly table for lumps.`,
      dataPeriod: P,
    });

  out.push(row("GR-1", "Revenue", f.revenueCagr3y, f.revenueCagr5y, f.revenueCagr10y, "revenue"));
  out.push(
    numericRule({
      ruleId: "GR-2",
      ruleName: "EPS CAGR (3Y / 5Y / 10Y)",
      engine,
      formula: "(EPS_latest ÷ EPS_base)^(1/years) − 1 — the OWNER's growth metric (already nets out dilution)",
      inputs: [
        `3Y: ${f.epsCagr3y !== null ? fmtPct(f.epsCagr3y) : "—"}`,
        `5Y: ${f.epsCagr5y !== null ? fmtPct(f.epsCagr5y) : "—"}`,
        `10Y: ${f.epsCagr10y !== null ? fmtPct(f.epsCagr10y) : "—"}`,
      ],
      bound: "min",
      threshold: c.minEpsCagr10yPct,
      actualValue: f.epsCagr10y,
      format: fmtPct,
      reasonPass: (v) => `10Y EPS CAGR ${v.toFixed(1)}% — per-share compounding is real.`,
      reasonFail: (v) => `10Y EPS CAGR ${v.toFixed(1)}% — either earnings lag sales or dilution absorbed them (see EQ-5).`,
      dataPeriod: P,
    })
  );
  out.push(row("GR-3", "PAT", f.patCagr3y, f.patCagr5y, f.patCagr10y, "PAT", c.minPatCagr10yPct));
  out.push(row("GR-4", "EBITDA", null, f.ebitdaCagr5y, f.ebitdaCagr10y, "EBITDA"));
  out.push(row("GR-5", "FCF", null, f.fcfCagr5y, f.fcfCagr10y, "FCF"));

  out.push(
    numericRule({
      ruleId: "GR-6",
      ruleName: "Growth consistency (year-by-year)",
      engine,
      formula: "Years with positive YoY revenue growth ÷ years with computable growth × 100 — consistency is checked per year, never via averages",
      inputs: [
        `Consistency: ${f.revenueGrowthConsistencyPct !== null ? fmtPct(f.revenueGrowthConsistencyPct) : "unavailable"}`,
        `Profitable years: ${f.yearsCount - f.lossYears} of ${f.yearsCount}`,
      ],
      bound: "min",
      threshold: c.minConsistencyPct,
      actualValue: f.revenueGrowthConsistencyPct,
      format: fmtPct,
      reasonPass: (v) => `${v.toFixed(0)}% of years grew — growth arrives steadily, which is what long-term compounding requires.`,
      reasonFail: (v) => `Only ${v.toFixed(0)}% of years grew — growth is episodic; averages flatter the record (see the yearly table).`,
      dataPeriod: P,
    })
  );

  return out;
}

export function growthGroup(rules: RuleResult[]): RuleGroup {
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
    key: "growth",
    engine: "Growth",
    title: "Growth (3Y / 5Y / 10Y + year-by-year consistency)",
    methodology:
      "Geometric CAGRs for revenue, EPS, PAT, EBITDA and FCF over 3 / 5 / 10 years. CAGR is undefined for negative endpoints (loss years) — reported as unavailable rather than guessed. Year-by-year consistency (share of years with positive growth) is tested separately because averages alone can flatter a lumpy record. Verdict: STRONG = all evaluable growth tests pass.",
    verdict,
    verdictKind,
    verdictWhy:
      verdict === "STRONG"
        ? `All ${evaluable} growth tests pass.`
        : verdict === "ADEQUATE"
          ? `${counts.failed} of ${evaluable} growth tests fail.`
          : verdict === "NOT ASSESSABLE"
            ? "Required inputs missing — verdict withheld."
            : `${counts.failed} of ${evaluable} growth tests fail — the growth record is weak or inconsistent.`,
    rules,
    counts,
  };
}
