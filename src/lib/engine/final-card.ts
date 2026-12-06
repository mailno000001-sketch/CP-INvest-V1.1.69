import type { StockDetail, StockCard, StockCardScenarioStrip } from "./types";
import { defensiveVerdictOf } from "./ii-score";

function scenarioStrip(detail: StockDetail, horizon: "3-MONTH" | "6-MONTH"): StockCardScenarioStrip | null {
  const h = horizon === "3-MONTH" ? detail.priceScenarios?.threeMonth : detail.priceScenarios?.sixMonth;
  if (!h) return null;
  const get = (l: "Bear" | "Base" | "Bull") => h.points.find((p) => p.label === l)?.price ?? null;
  return { horizon, bear: get("Bear"), base: get("Base"), bull: get("Bull") };
}

export function buildStockCard(detail: StockDetail): StockCard {
  const { profile } = detail;
  const summary = detail.ruleReport?.summary;

  const catPass = (key: string): number | null => {
    const c = summary?.categories.find((x) => x.key === key);
    if (!c || c.passPct === null) return null;
    return Math.round(c.passPct);
  };
  const fsPass = catPass("financial-strength");
  const eqPass = catPass("earnings-quality");
  const cfPass = catPass("cash-flow");
  const parts = [fsPass, eqPass, cfPass].filter((v): v is number => v !== null);
  const financialQuality = parts.length ? Math.round(parts.reduce((s, v) => s + v, 0) / parts.length) : null;

  const whyQualifies: string[] = [];
  const whyItMayFail: string[] = [];

  const gd = defensiveVerdictOf(detail.intelligentInvestor?.total ?? null);
  if (gd === "PASS") whyQualifies.push(`Defensive Strength engine: PASS — the 0–100 defensive score cleared the 70 bar on financial strength, stability, cash generation and valuation cushion.`);
  else if (gd === "NEAR PASS") whyQualifies.push(`Defensive Strength engine: NEAR PASS — the 0–100 defensive score sits in the 55–69 band (see the score breakdown).`);
  else whyItMayFail.push(`Defensive Strength engine: ${gd} — the 0–100 defensive score sits below the 55 bar (see the score breakdown).`);

  const cc = detail.coffeeCan;
  if (cc.status === "SAURABH MUKHERJEA PASS") {
    whyQualifies.push(`Saurabh Mukherjea: ${cc.yearsPassed}/${cc.yearsTested} years cleared the 10% growth + 15% ROCE bar — year-by-year, not averaged.`);
  } else if (cc.status === "NEAR PASS") {
    whyQualifies.push(`Saurabh Mukherjea: NEAR PASS — ${cc.yearsPassed}/${cc.yearsTested} years passed; the misses are shown per year.`);
    whyItMayFail.push(`Saurabh Mukherjea misses ${cc.yearsTested - cc.yearsPassed} of ${cc.yearsTested} tested years (see year-by-year table).`);
  } else if (cc.status === "INSUFFICIENT DATA") {
    whyItMayFail.push(`Saurabh Mukherjea: INSUFFICIENT DATA — only ${cc.yearsTested} testable year(s) on record; history is too short for the discipline.`);
  } else {
    whyItMayFail.push(`Saurabh Mukherjea: ${cc.yearsPassed}/${cc.yearsTested} years passed — fails the year-by-year consistency test.`);
  }

  for (const mode of detail.ranker?.strictModesPassed ?? []) {
    whyQualifies.push(`Satisfies the "${mode}" discipline (deterministic rule set, ranker section).`);
  }
  if ((detail.ranker?.gates.triggeredCount ?? 0) > 0) {
    whyItMayFail.push(`HARD GATES TRIGGERED: ${(detail.ranker?.gates.gates ?? []).filter((g) => g.triggered).map((g) => g.name).join("; ")} — these outrank every score.`);
  }
  const mos = detail.marginOfSafety?.mosBasePct ?? null;

  const mosCapNote = mos !== null && Math.abs(mos) >= 80 ? " (display capped at ±80% — the raw gap is larger; see the valuation panel)" : "";
  if (mos !== null && mos > 0) whyQualifies.push(`Margin of safety +${mos.toFixed(0)}% vs the base DCF value (assumption-dependent — see valuation panel).${mosCapNote}`);
  if (mos !== null && mos < 0) whyItMayFail.push(`Margin of safety ${mos.toFixed(0)}% — the base DCF value sits BELOW the current price (no cushion at these assumptions).${mosCapNote}`);

  const stage = detail.valuationStage?.stage ?? "CANNOT ASSESS";
  if (stage === "CHEAP" || stage === "REASONABLE") {
    whyQualifies.push(`Valuation stage: ${stage} — the multi-method vote (own history, peers, DCF cross-checks) leans cheap.`);
  } else if (stage !== "CANNOT ASSESS") {
    whyItMayFail.push(`Valuation stage: ${stage} — price already embeds optimistic assumptions at multiple levels.`);
  }

  const gp = detail.growthPotential;
  if (gp && gp.total >= 55) whyQualifies.push(`Growth potential ${gp.total}/100 (${gp.grade}) — ${gp.summary.split(". ")[1] ?? ""}`.trim());
  if (gp && gp.total < 35) whyItMayFail.push(`Growth potential ${gp.total}/100 (${gp.grade}) — measured growth drivers are thin${gp.unavailableFactors.length ? ` and ${gp.unavailableFactors.length} factors had no data` : ""}.`);

  const ob = detail.orderBook;
  if (ob?.status === "ORDER-DRIVEN" && ob.obToRevenuePct !== null && ob.obToRevenuePct >= 100) {
    whyQualifies.push(`Order book ₹${(ob.orderBookCr ?? 0).toLocaleString("en-IN")} cr covers ${ob.obToRevenuePct.toFixed(0)}% of a year's revenue (ESTIMATE — execution pace applies).`);
  }
  if (ob?.status === "ORDER-DRIVEN" && ob.orderBookGrowthPct !== null && ob.orderBookGrowthPct < 0) {
    whyItMayFail.push(`Order book shrank ${Math.abs(ob.orderBookGrowthPct).toFixed(1)}% YoY — order inflow is trailing execution.`);
  }

  const riskVerdict = summary?.risk;
  if (riskVerdict === "HIGH" || riskVerdict === "CRITICAL") {
    whyItMayFail.push(`Risk engine verdict: ${riskVerdict}.`);
  }

  const majorRisks: string[] = [];
  for (const f of (detail.redFlags?.flags ?? []).filter((x) => x.severity === "high").slice(0, 3)) {
    majorRisks.push(f.rule);
  }
  if (majorRisks.length < 3 && riskVerdict && riskVerdict !== "LOW" && riskVerdict !== "NOT ASSESSABLE") {
    majorRisks.push(`Rule-engine risk verdict: ${riskVerdict} (see risk rules).`);
  }
  if (majorRisks.length < 3 && detail.profile.riskNotes) {
    majorRisks.push(profile.riskNotes.split(/(?<=\.)\s/)[0]);
  }

  const thesis =
    detail.finalReport?.thesis ??
    `${profile.name}: no composite thesis computed — read the rule engine and valuation panels for the full record.`;

  return {
    ticker: profile.ticker,
    name: profile.name,
    sector: profile.sector,
    industry: profile.industry,
    price: profile.price ?? null,
    marketCapCr: profile.marketCapCr ?? null,
    defensive: gd,
    defensiveWhy:
      gd === "PASS" || gd === "NEAR PASS"
        ? "Defensive Strength criteria met — the composite score and its pillars are shown in the score breakdown panel."
        : gd === "DATA GAP"
          ? "Insufficient data to compute the Defensive Strength score — gaps are itemised, never guessed."
          : "The Defensive Strength score sits below the defensive bar — see the score breakdown panel.",
    coffeeCan: cc.status,
    coffeeCanWhy: `Year-by-year test: ${cc.yearsPassed}/${cc.yearsTested} years passed (10% revenue growth AND 15% ROCE per year).`,
    financialQuality,
    businessQuality: detail.businessQuality?.total ?? null,
    growthPotential: gp?.total ?? null,
    orderBookCr: ob?.orderBookCr ?? null,
    obToRevenuePct: ob?.obToRevenuePct ?? null,
    valuation: stage,
    valuationWhy: detail.valuationStage?.why ?? "Valuation stage not computed.",
    marginOfSafetyPct: mos,
    threeMonth: scenarioStrip(detail, "3-MONTH"),
    sixMonth: scenarioStrip(detail, "6-MONTH"),
    majorRisks: majorRisks.slice(0, 4),
    thesis,
    whyQualifies: whyQualifies.slice(0, 7),
    whyItMayFail: whyItMayFail.slice(0, 7),
    strictModes: detail.ranker?.strictModesPassed ?? [],
    disclaimer:
      "This card summarises deterministic engine outputs. It is not a recommendation. Scenario prices are MODEL SCENARIOS (Expected EPS × Assumed P/E), not predictions; verify every number against exchange filings.",
  };
}
