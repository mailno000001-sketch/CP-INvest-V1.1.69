import type { RuleResult, RuleGroup } from "../types";
import type { RuleFacts } from "./facts";
import type { ProfitabilityConfig } from "./config";
import { tally, numericRule, fmtPct } from "./helpers";

import { median } from "../math";

function robustMarginNormPct(
  series: (number | null)[] | undefined,
  legacyAvg10: number | null
): number | null {
  if (series !== undefined) return median(series);
  return legacyAvg10;
}

export function profitabilityRules(f: RuleFacts, c: ProfitabilityConfig): RuleResult[] {
  const engine = "Profitability";
  const P = f.periodLabel;
  const L = f.latestLabel;
  const out: RuleResult[] = [];
  const fmtOrDash = (v: number | null): string => (v !== null ? fmtPct(v) : "—");

  out.push(
    numericRule({
      ruleId: "PR-1",
      ruleName: "ROE (latest, with period averages reported)",
      engine,
      formula: "PAT ÷ average net worth × 100 — 1Y verdict; 3Y/5Y/10Y averages and every individual year are shown, never averaged for the verdict",
      inputs: [
        `ROE ${L}: ${fmtOrDash(f.roePct)}`,
        `ROE 10Y average: ${fmtOrDash(f.roeAvg10y)}`,
        `Per-year values: see the yearly metrics table (every year listed)`,
      ],
      bound: "min",
      threshold: c.minRoePct,
      actualValue: f.roePct,
      format: fmtPct,
      reasonPass: (v) => `Latest-year ROE of ${v.toFixed(1)}% clears the bar; the 10Y average is ${fmtOrDash(f.roeAvg10y)} — check the yearly table for the full record.`,
      reasonFail: (v) => `Latest-year ROE of ${v.toFixed(1)}% is below the bar (10Y average ${fmtOrDash(f.roeAvg10y)}); the yearly table shows exactly which years were weak.`,
      dataPeriod: `${L} (averages over ${P})`,
    })
  );

  out.push(
    numericRule({
      ruleId: "PR-2",
      ruleName: "ROCE (latest, with period averages reported)",
      engine,
      formula: f.financial ? "PAT ÷ average net worth × 100 (ROE lens for lenders)" : "EBIT ÷ average capital employed × 100",
      inputs: [
        `ROCE ${L}: ${fmtOrDash(f.rocePct)}`,
        `ROCE 10Y average: ${fmtOrDash(f.roceAvg10y)}`,
      ],
      bound: "min",
      threshold: c.minRocePct,
      actualValue: f.rocePct,
      format: fmtPct,
      reasonPass: (v) => `Latest ROCE ${v.toFixed(1)}% — capital efficiency clears the bar; 10Y average ${fmtOrDash(f.roceAvg10y)}.`,
      reasonFail: (v) => `Latest ROCE ${v.toFixed(1)}% is below the bar; 10Y average ${fmtOrDash(f.roceAvg10y)} — see the yearly table for the trajectory.`,
      dataPeriod: `${L} (averages over ${P})`,
    })
  );

  out.push(
    numericRule({
      ruleId: "PR-3",
      ruleName: "ROIC (latest)",
      engine,
      formula: "NOPAT ÷ invested capital (equity + debt − cash) × 100",
      inputs: [`ROIC ${L}: ${fmtOrDash(f.roicPct)}`, `ROIC 10Y average: ${fmtOrDash(f.roicAvg10y)}`],
      bound: "min",
      threshold: c.minRoicPct,
      actualValue: f.roicPct,
      format: fmtPct,
      reasonPass: (v) => `After-tax returns on invested capital of ${v.toFixed(1)}% clear the hurdle.`,
      reasonFail: (v) => `ROIC of ${v.toFixed(1)}% is below the hurdle — growth financed at this return destroys per-share value.`,
      notApplicable: f.financial,
      reasonNa: "Invested-capital returns are an operating-business lens; lender returns are read on ROE.",
      dataPeriod: `${L} (averages over ${P})`,
    })
  );

  out.push(
    numericRule({
      ruleId: "PR-4",
      ruleName: "ROA (latest)",
      engine,

      formula: f.financial
        ? "PAT ÷ total assets × 100 — lender lens: judged at the lender ROA floor (banks structurally earn 0.5–2% ROA; the industrial 6% bar is not a lender's scale)"
        : "PAT ÷ total assets × 100",
      inputs: [`ROA ${L}: ${fmtOrDash(f.roaPct)}`, `ROA 10Y average: ${fmtOrDash(f.roaAvg10y)}`],
      bound: "min",
      threshold: f.financial ? c.minRoaPctLender : c.minRoaPct,
      actualValue: f.roaPct,
      format: fmtPct,
      reasonPass: (v) =>
        f.financial
          ? `Asset productivity of ${v.toFixed(1)}% clears the ${c.minRoaPctLender.toFixed(1)}% lender bar — the balance sheet earns adequately for a bank/NBFC (the same floor the sector engine applies).`
          : `Asset productivity of ${v.toFixed(1)}% is healthy for an asset-bearing business.`,
      reasonFail: (v) =>
        f.financial
          ? `ROA of ${v.toFixed(1)}% is below even the ${c.minRoaPctLender.toFixed(1)}% lender floor — the asset base earns too thinly (watch NIM and credit cost in the sector engine).`
          : `ROA of ${v.toFixed(1)}% — the asset base earns thinly (compare with ROE: a big ROE−ROA gap means leverage manufactures the return).`,
      dataPeriod: `${L} (averages over ${P})`,
    })
  );

  const marginRows: {
    id: string;
    name: string;
    latest: number | null;
    avg10: number | null;
    formula: string;
    series: (number | null)[] | undefined;
  }[] = [
    { id: "PR-5", name: "Gross margin", latest: f.grossMarginPct, avg10: f.grossMarginAvg10y, formula: "(Revenue − COGS) ÷ revenue × 100", series: f.marginSeriesPct?.gross },
    { id: "PR-6", name: "EBITDA margin", latest: f.ebitdaMarginPct, avg10: f.ebitdaMarginAvg10y, formula: "EBITDA ÷ revenue × 100", series: f.marginSeriesPct?.ebitda },
    { id: "PR-7", name: "EBIT margin", latest: f.ebitMarginPct, avg10: null, formula: "EBIT ÷ revenue × 100", series: undefined },
    { id: "PR-8", name: "Net margin", latest: f.netMarginPct, avg10: f.netMarginAvg10y, formula: "PAT ÷ revenue × 100", series: f.marginSeriesPct?.net },
    { id: "PR-9", name: "FCF margin", latest: f.fcfMarginPct, avg10: f.fcfMarginAvg10y, formula: "FCF ÷ revenue × 100", series: f.marginSeriesPct?.fcf },
  ];
  for (const m of marginRows) {
    const na = f.financial && (m.id === "PR-5" || m.id === "PR-6" || m.id === "PR-7" || m.id === "PR-9");
    const norm = robustMarginNormPct(m.series, m.avg10);
    const robust = m.series !== undefined;
    const stability = m.latest !== null && norm !== null && norm > 0 ? m.latest / norm : null;
    out.push(
      numericRule({
        ruleId: m.id,
        ruleName: `${m.name} (stability vs own history)`,
        engine,
        formula: `${m.formula}; stability test: latest ≥ ${c.minMarginStabilityFactor} × own 10Y ${robust ? "MEDIAN (the outlier-proof norm — one shock year cannot move it)" : "average"}`,
        inputs: [
          `${m.name} ${L}: ${fmtOrDash(m.latest)}`,
          robust
            ? `10Y median (outlier-proof norm): ${fmtOrDash(norm)}`
            : m.avg10 !== null || !na
              ? `10Y average: ${fmtOrDash(m.avg10)}`
              : "10Y average: not applicable",
        ],
        bound: "min",
        threshold: c.minMarginStabilityFactor,
        actualValue: stability,
        format: (v) => `${(v * 100).toFixed(0)}% of 10Y ${robust ? "median" : "avg"}`,
        reasonPass: () =>
          robust
            ? `${m.name} at ${fmtOrDash(m.latest)} is at/above its own decade MEDIAN (the outlier-proof norm — one shock year cannot swing this leg); margins are stable, which is what matters (absolute margin levels are sector-dependent).`
            : `${m.name} at ${fmtOrDash(m.latest)} is at/above its own decade norm — margins are stable, which is what matters (absolute margin levels are sector-dependent).`,
        reasonFail: (v) =>
          robust
            ? `${m.name} at ${fmtOrDash(m.latest)} is ${(v * 100).toFixed(0)}% of its decade MEDIAN (the outlier-proof norm) — margin erosion; identify the mechanism (pricing, input costs, mix).`
            : `${m.name} at ${fmtOrDash(m.latest)} is ${(v * 100).toFixed(0)}% of its decade norm — margin erosion; identify the mechanism (pricing, input costs, mix).`,
        notApplicable: na,
        reasonNa: "Not a meaningful lender metric (interest-heavy revenue by design).",
        dataPeriod: `${L} (averages over ${P})`,
      })
    );
  }

  return out;
}

export function profitabilityGroup(rules: RuleResult[]): RuleGroup {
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
    key: "profitability",
    engine: "Profitability",
    title: "Profitability (1Y / 3Y / 5Y / 10Y + every year)",
    methodology:
      "Returns on equity, capital, invested capital and assets, plus gross/EBITDA/EBIT/net/FCF margins. Verdicts use the LATEST year plus a stability test against the company's own 10-year norm — never averages alone. 1Y/3Y/5Y/10Y aggregates are reported in the reasons and the full per-year series is in the yearly metrics table. Margin LEVELS are sector-dependent, so the rule tests STABILITY (latest ≥ 0.8 × own 10-year norm; T3.3: the norm is the per-year MEDIAN — the outlier-proof average, so one shock year like a COVID collapse cannot swing the verdict; the plain 10-year average is used only when the per-year series is unavailable) instead of an absolute cutoff; financials get the ROE/ROA lens only — ROA judged at the lender floor (the same 1% bar the Banks sector engine applies, FIX-A-1).",
    verdict,
    verdictKind,
    verdictWhy:
      verdict === "STRONG"
        ? `All ${evaluable} profitability tests pass — high and stable returns with intact margins.`
        : verdict === "ADEQUATE"
          ? `${counts.failed} of ${evaluable} tests fail — adequate but weakening somewhere; read the failing rows.`
          : verdict === "NOT ASSESSABLE"
            ? "Required inputs missing — verdict withheld."
            : `${counts.failed} of ${evaluable} tests fail — profitability is a genuine weak point.`,
    rules,
    counts,
  };
}
