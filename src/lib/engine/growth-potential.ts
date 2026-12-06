import type {
  CompanyProfile,
  YearlyFinancials,
  OrderBookAnalysis,
  GrowthPotentialResult,
  GrowthFactor,
} from "./types";
import { mean } from "./math";
import { DEFAULT_RULE_CONFIG } from "./rules/config";

const g = DEFAULT_RULE_CONFIG.growthPotential;

function factor(
  key: string,
  label: string,
  score: number,
  max: number,
  basis: GrowthFactor["basis"],
  why: string,
  evidence: string[]
): GrowthFactor {
  return { key, label, score: Math.round(score * 10) / 10, max, why, evidence, basis };
}

function ramp(v: number | null, full: number): number {
  if (v === null) return 0;
  if (v <= 0) return 0;
  return Math.min(1, v / full);
}

export function buildGrowthPotential(
  profile: CompanyProfile,
  financials: YearlyFinancials[],
  orderBook: OrderBookAnalysis | null,
  sectorMedianRevenueCagrPct: number | null,

  capexPipelineCr: number | null = null
): GrowthPotentialResult {
  const factors: GrowthFactor[] = [];
  const unavailable: string[] = [];

  const industryCagr =
    sectorMedianRevenueCagrPct != null && Number.isFinite(sectorMedianRevenueCagrPct)
      ? sectorMedianRevenueCagrPct
      : null;

  const revCagr = (() => {
    const last = financials[financials.length - 1];
    const n = Math.min(10, financials.length - 1);
    if (!last || n < 3) return null;
    const first = financials[financials.length - 1 - n];

    if (!first?.revenue || first.revenue <= 0 || !last.revenue || last.revenue <= 0) return null;
    const span = last.year != null && first.year != null && last.year > first.year ? last.year - first.year : n;
    return (Math.pow(last.revenue / first.revenue, 1 / span) - 1) * 100;
  })();
  const epsCagr = (() => {
    const last = financials[financials.length - 1];
    const n = Math.min(10, financials.length - 1);
    if (!last || n < 3) return null;
    const first = financials[financials.length - 1 - n];
    if (!first?.eps || first.eps <= 0 || !last.eps || last.eps <= 0) return null;
    const span = last.year != null && first.year != null && last.year > first.year ? last.year - first.year : n;
    return (Math.pow(last.eps / first.eps, 1 / span) - 1) * 100;
  })();

  factors.push(
    revCagr === null
      ? factor("rev-cagr", "Historical revenue CAGR", 0, g.maxHistoricalRevenueCagr, "DATA UNAVAILABLE",
          "Revenue history is too short or gapped to compute a CAGR — this factor scores 0 rather than being assumed.",
          [`years available: ${financials.length}`])
      : factor("rev-cagr", "Historical revenue CAGR", ramp(revCagr, g.fullPointsRevenueCagrPct) * g.maxHistoricalRevenueCagr,
          g.maxHistoricalRevenueCagr, "MEASURED",
          `Revenue compounded ${revCagr.toFixed(1)}%/yr over the measurable window; full points at ${g.fullPointsRevenueCagrPct}%/yr.`,
          [`${revCagr.toFixed(1)}%/yr vs full-credit ${g.fullPointsRevenueCagrPct}%/yr`])
  );
  if (revCagr === null) unavailable.push("Historical revenue CAGR");

  factors.push(
    epsCagr === null
      ? factor("eps-cagr", "Historical EPS CAGR", 0, g.maxHistoricalEpsCagr, "DATA UNAVAILABLE",
          "EPS history has losses or gaps at the window start — CAGR is not computable; scores 0 honestly.",
          [])
      : factor("eps-cagr", "Historical EPS CAGR", ramp(epsCagr, g.fullPointsEpsCagrPct) * g.maxHistoricalEpsCagr,
          g.maxHistoricalEpsCagr, "MEASURED",
          `EPS compounded ${epsCagr.toFixed(1)}%/yr (per-share, already net of dilution); full points at ${g.fullPointsEpsCagrPct}%/yr.`,
          [`${epsCagr.toFixed(1)}%/yr`])
  );
  if (epsCagr === null) unavailable.push("Historical EPS CAGR");

  const obGrowth = orderBook?.orderBookGrowthPct ?? null;
  const obToRev = orderBook?.obToRevenuePct !== null && orderBook?.obToRevenuePct !== undefined
    ? (orderBook.obToRevenuePct as number) / 100
    : null;
  factors.push(
    obGrowth === null
      ? factor("ob-growth", "Order-book growth", 0, g.maxOrderBookGrowth, "DATA UNAVAILABLE",
          "No year-on-year order-book disclosures available — the factor is not scored (never zero-assumed as 'bad').",
          [])
      : factor("ob-growth", "Order-book growth",
          Math.max(0, Math.min(1, obGrowth / g.fullPointsObGrowthPct)) * g.maxOrderBookGrowth,
          g.maxOrderBookGrowth, "MEASURED",
          `Order book grew ${obGrowth.toFixed(1)}% over the latest disclosed year (full points at ${g.fullPointsObGrowthPct}%); negative growth scores 0.`,
          [`${obGrowth.toFixed(1)}% YoY`, orderBook?.orderBookCagrPct !== null ? `CAGR over disclosed window: ${(orderBook?.orderBookCagrPct ?? 0).toFixed(1)}%` : "multi-year CAGR not available"].filter(Boolean) as string[])
  );
  if (obGrowth === null) unavailable.push("Order-book growth");

  factors.push(
    obToRev === null
      ? factor("ob-rev", "Order book ÷ revenue", 0, g.maxOrderBookToRevenue, "DATA UNAVAILABLE",
          "Order book not disclosed — revenue-visibility factor not scored.",
          [])
      : factor("ob-rev", "Order book ÷ revenue", Math.min(1, obToRev / g.fullPointsObToRevenueX) * g.maxOrderBookToRevenue,
          g.maxOrderBookToRevenue, "MEASURED",
          `Order book covers ${obToRev.toFixed(2)}× one year's revenue (full points at ${g.fullPointsObToRevenueX}×). Higher coverage = more revenue already contracted (execution risk still applies).`,
          [`${obToRev.toFixed(2)}× annual revenue`])
  );
  if (obToRev === null) unavailable.push("Order book ÷ revenue");

  const capexRatio = (fs: YearlyFinancials[]) =>
    fs.map((f) => (f.revenue && f.revenue > 0 && f.capex !== null ? (f.capex as number) / f.revenue : null))
      .filter((v): v is number => v !== null);
  const recentCapex = capexRatio(financials.slice(-3));
  const priorCapex = capexRatio(financials.slice(-7, -3));
  const capexScore = (() => {
    if (recentCapex.length < 2) return { score: 0, why: "Capex history too short to read an investment trend — not scored.", basis: "DATA UNAVAILABLE" as const, evidence: [] as string[] };
    const rMaybe = mean(recentCapex);
    if (rMaybe === null) return { score: 0, why: "Capex history too short to read an investment trend — not scored.", basis: "DATA UNAVAILABLE" as const, evidence: [] as string[] };
    const r = rMaybe;
    const p = priorCapex.length >= 2 ? mean(priorCapex) : null;

    const intensity = Math.min(1, r / 0.12);
    const direction = p !== null ? (r > p * 1.25 ? 1 : r < p * 0.75 ? 0.25 : 0.6) : 0.5;
    const score = intensity * 0.6 + direction * 0.4;
    const rPct = (r * 100).toFixed(1);
    const why = p !== null
      ? `Capex ran at ${rPct}% of revenue over the last 3 years vs ${(p * 100).toFixed(1)}% in the prior 3 — ${r > p * 1.25 ? "an expanding investment phase" : r < p * 0.75 ? "a harvested/mature phase" : "steady reinvestment"}. ESTIMATE: capacity ⇒ future revenue, but conversion is not guaranteed.`
      : `Capex ran at ${rPct}% of revenue over the last 3 years. ESTIMATE: capacity ⇒ future revenue, but conversion is not guaranteed.`;
    return { score, why, basis: "ESTIMATE" as const, evidence: [`capex/revenue (3Y): ${rPct}%`, ...(p !== null ? [`capex/revenue (prior 3Y): ${(p * 100).toFixed(1)}%`] : [])] };
  })();
  factors.push(factor("capacity", "Capacity expansion (capex trend)", capexScore.score * g.maxCapacityExpansion,
      g.maxCapacityExpansion, capexScore.basis, capexScore.why, capexScore.evidence));
  if (capexScore.basis === "DATA UNAVAILABLE") unavailable.push("Capacity expansion (capex trend)");

  const recentIntake = orderBook?.recent12mValueCr ?? null;
  const revenueCr = orderBook?.revenueCr ?? financials[financials.length - 1]?.revenue ?? null;
  const intakePct = recentIntake !== null && revenueCr && revenueCr > 0 ? (recentIntake / revenueCr) * 100 : null;
  factors.push(
    intakePct === null
      ? factor("new-contracts", "New contracts (12-mo announcements)", 0, g.maxNewContracts, "DATA UNAVAILABLE",
          "No order announcements recorded in the last 12 months (or revenue unavailable) — factor not scored; absence of announcements ≠ absence of growth.",
          [])
      : factor("new-contracts", "New contracts (12-mo announcements)", Math.min(1, intakePct / 30) * g.maxNewContracts,
          g.maxNewContracts, "MEASURED",
          `Announced orders in the last 12 months = ₹${recentIntake!.toLocaleString("en-IN")} cr ≈ ${intakePct.toFixed(1)}% of annual revenue (${orderBook?.recent12mCount} orders; full points at 30%). Announced values are contracted revenue, not profit.`,
          [`${orderBook?.recent12mCount} orders · ₹${recentIntake!.toLocaleString("en-IN")} cr`])
  );
  if (intakePct === null) unavailable.push("New contracts (12-mo announcements)");

  factors.push(
    industryCagr === null
      ? factor("industry", "Industry growth (sector median)", 0, g.maxIndustryGrowth, "DATA UNAVAILABLE",
          "Sector median growth not computable (too few sector peers with history) — not scored.",
          [])
      : factor("industry", "Industry growth (sector median)", ramp(industryCagr, 15) * g.maxIndustryGrowth,
          g.maxIndustryGrowth, "MEASURED",
          `Median 5-year revenue CAGR across ${profile.sector} peers in this universe = ${industryCagr.toFixed(1)}%/yr (full points at 15%/yr). A rising industry lifts most participants; it is context, not company execution.`,
          [`${profile.sector} median: ${industryCagr.toFixed(1)}%/yr`])
  );
  if (industryCagr === null) unavailable.push("Industry growth (sector median)");

  const moatRaw = profile.moatScore;
  const moat = typeof moatRaw === "number" && Number.isFinite(moatRaw) ? moatRaw : null;
  if (moat == null) {
    unavailable.push("Market opportunity (moat input)");
  } else {
    factors.push(factor("opportunity", "Market opportunity (moat input)", (moat / 10) * g.maxMarketOpportunity,
        g.maxMarketOpportunity, "QUALITATIVE INPUT",
        `Moat score ${moat}/10 — a documented qualitative input (brand, distribution, switching costs, scale), NOT a measured number. Strong moats let a company capture industry growth at good margins; the label keeps this honest.`,
        [`moat score: ${moat}/10 (qualitative, documented)`]));
  }

  const latestRevenue = financials[financials.length - 1]?.revenue ?? null;
  const capexPipelinePct =
    capexPipelineCr !== null && Number.isFinite(capexPipelineCr) && capexPipelineCr > 0 && latestRevenue !== null && latestRevenue > 0
      ? (capexPipelineCr / latestRevenue) * 100
      : null;
  factors.push(
    capexPipelinePct === null
      ? factor("capex-pipeline", "Announced capex pipeline", 0, g.maxCapexPipeline, "DATA UNAVAILABLE",
          capexPipelineCr == null
            ? "No stored capex-project rows for this company — the factor is not scored (absence of announcements ≠ absence of expansion)."
            : "Announced capex value or annual revenue unavailable — the pipeline ratio is not computable, never guessed.",
          [])
      : factor("capex-pipeline", "Announced capex pipeline",
          Math.min(1, capexPipelinePct / g.fullPointsCapexPipelinePct) * g.maxCapexPipeline,
          g.maxCapexPipeline, "ESTIMATE",
          `Announced + under-build capex projects total ₹${capexPipelineCr!.toLocaleString("en-IN")} cr ≈ ${capexPipelinePct.toFixed(1)}% of latest annual revenue (full points at ${g.fullPointsCapexPipelinePct}%). ESTIMATE: an announced program is forward capacity evidence, neither spent nor commissioned.`,
          [`pipeline ₹${capexPipelineCr!.toLocaleString("en-IN")} cr`, `≈ ${capexPipelinePct.toFixed(1)}% of revenue`])
  );
  if (capexPipelinePct === null) unavailable.push("Announced capex pipeline");

  const margins = financials.slice(-5).map((f) => (f.revenue && f.revenue > 0 && f.ebitda !== null ? ((f.ebitda as number) / f.revenue) * 100 : null));
  const marginScore = (() => {
    const latestMargin = margins[margins.length - 1] ?? null;
    const marginHist = margins.filter((v): v is number => v !== null);
    if (latestMargin === null || marginHist.length < 3) return { score: 0, why: "Margin history insufficient — factor not scored.", basis: "DATA UNAVAILABLE" as const, evidence: [] as string[], latest: null as number | null, avg: null as number | null };
    const avg = mean(marginHist);
    if (avg === null || avg === 0) return { score: 0, why: "Margin history insufficient — factor not scored.", basis: "DATA UNAVAILABLE" as const, evidence: [] as string[], latest: null as number | null, avg: null as number | null };
    const ratio = latestMargin / avg;
    return {
      score: Math.max(0, Math.min(1, (ratio - 0.85) / 0.3)),
      why: `Latest EBITDA margin ${latestMargin.toFixed(1)}% vs 5-year average ${avg.toFixed(1)}% — ${ratio >= 1.05 ? "margins are expanding (operating leverage is working)" : ratio <= 0.95 ? "margins are compressing vs their own history" : "margins are stable vs their own history"}. Margin headroom converts growth into earnings.`,
      basis: "MEASURED" as const,
      evidence: [`latest: ${latestMargin.toFixed(1)}%`, `5Y avg: ${avg.toFixed(1)}%`],
      latest: latestMargin,
      avg,
    };
  })();
  factors.push(factor("margin", "Margin potential", marginScore.score * g.maxMarginPotential, g.maxMarginPotential,
      marginScore.basis, marginScore.why, marginScore.evidence));
  if (marginScore.basis === "DATA UNAVAILABLE") unavailable.push("Margin potential");

  const latest = financials[financials.length - 1];

  const de = latest && latest.equity && latest.equity > 0 && latest.totalDebt != null ? latest.totalDebt / latest.equity : null;
  const debtScore = (() => {
    if (profile.companyType === "financial") {

      return { score: 0.5, why: "Financial company — balance-sheet leverage is the business model; growth is funded by liability franchise, not 'debt capacity'. Neutral half-credit, documented.", basis: "QUALITATIVE INPUT" as const, evidence: ["lender: D/E is not a headroom metric"] };
    }
    if (de === null) return { score: 0, why: "Leverage not computable from the balance sheet — factor not scored.", basis: "DATA UNAVAILABLE" as const, evidence: [] as string[] };
    const headroom = Math.max(0, Math.min(1, (1.0 - de) / 1.0));
    return {
      score: headroom,
      why: `Debt/equity ${de.toFixed(2)}× — ${de < 0.3 ? "large untapped borrowing capacity to fund the next growth phase if equity returns hold" : de < 0.7 ? "moderate headroom for growth funding" : "limited leverage headroom; growth will need internal accruals or equity"}. Capacity to borrow ≠ obligation to borrow.`,
      basis: "MEASURED" as const,
      evidence: [`D/E: ${de.toFixed(2)}×`],
    };
  })();
  factors.push(factor("debt-capacity", "Debt capacity (funding headroom)", debtScore.score * g.maxDebtCapacity,
      g.maxDebtCapacity, debtScore.basis, debtScore.why, debtScore.evidence));

  if (debtScore.basis === "DATA UNAVAILABLE") unavailable.push("Debt capacity (funding headroom)");

  const govLinked = g.governmentLinkedSectors.some(
    (s) => profile.sector.toLowerCase().includes(s.toLowerCase()) || profile.industry.toLowerCase().includes(s.toLowerCase())
  );
  factors.push(factor("govt", "Government-spending relevance", govLinked ? g.maxGovernmentSpendingRelevance : 0,
      g.maxGovernmentSpendingRelevance, "QUALITATIVE INPUT",
      govLinked
        ? `${profile.sector} demand tracks public capex programmes (defence/railway/energy budgets). This is a sector classification, not a forecast of any budget — labelled qualitative.`
        : `${profile.sector} is not primarily government-capex driven — no credit given for public spending.`,
      [govLinked ? "sector is government-capex linked" : "sector is not government-capex linked"]));

  const rawGuidanceDir = profile.guidanceDirection ?? null;
  const guidanceDir =
    rawGuidanceDir === "positive" || rawGuidanceDir === "neutral" || rawGuidanceDir === "negative"
      ? rawGuidanceDir
      : null;
  const rawGuidancePct = profile.guidanceGrowthPct ?? null;
  const guidancePct =
    rawGuidancePct != null && Number.isFinite(rawGuidancePct) ? rawGuidancePct : null;
  const guidanceSnippet =
    typeof profile.guidanceSummary === "string" && profile.guidanceSummary.trim()
      ? profile.guidanceSummary.replace(/^AI deep-research \d{4}-\d{2}-\d{2}: /, "").trim().slice(0, 160)
      : null;
  const GUIDANCE_CAVEAT = "management's stated outlook is a promise, not data";
  const guidanceWhy = guidanceSnippet ? ` Stated outlook: “${guidanceSnippet}”` : "";
  if (guidanceDir == null) {
    factors.push(factor("guidance", "Management guidance", 0, g.maxManagementGuidance, "DATA UNAVAILABLE",
        "Company guidance is NOT part of this dataset (guidance is also a promise, not data). The factor is listed for completeness, scores 0, and is never estimated.",
        []));
    unavailable.push("Management guidance");
  } else if (guidanceDir === "positive" && guidancePct != null) {

    factors.push(factor("guidance", "Management guidance", ramp(guidancePct, 15) * g.maxManagementGuidance,
        g.maxManagementGuidance, "QUALITATIVE INPUT",
        `Management guided POSITIVE and stated ~${guidancePct.toFixed(1)}% growth — scored by the same ramp as the industry factor (full 5 at 15%). AI-EXTRACTED from web snippets (deep research); ${GUIDANCE_CAVEAT}.${guidanceWhy}`,
        ["AI-extracted: positive", `stated growth: ${guidancePct.toFixed(1)}%`]));
  } else if (guidanceDir === "positive") {

    factors.push(factor("guidance", "Management guidance", 3, g.maxManagementGuidance, "QUALITATIVE INPUT",
        `Management guided POSITIVE without stating a number — a fixed direction-only 3/5 (a ramp needs a stated figure). AI-EXTRACTED from web snippets (deep research); ${GUIDANCE_CAVEAT}.${guidanceWhy}`,
        ["AI-extracted: positive", "no stated growth %"]));
  } else if (guidanceDir === "neutral") {
    factors.push(factor("guidance", "Management guidance", 1, g.maxManagementGuidance, "QUALITATIVE INPUT",
        `Management guided NEUTRAL — a real 1/5 on evidence (not “no data”): the stated outlook neither commits to growth nor warns of headwinds. AI-EXTRACTED from web snippets (deep research); ${GUIDANCE_CAVEAT}.${guidanceWhy}`,
        ["AI-extracted: neutral"]));
  } else {
    factors.push(factor("guidance", "Management guidance", 0, g.maxManagementGuidance, "QUALITATIVE INPUT",
        `Management guided NEGATIVE — a real 0/5 on evidence (not “unavailable”): the stated outlook warns of headwinds. AI-EXTRACTED from web snippets (deep research); ${GUIDANCE_CAVEAT}.${guidanceWhy}`,
        ["AI-extracted: negative"]));
  }

  const total = Math.min(100, Math.round(factors.reduce((s, f) => s + Math.min(f.score, f.max), 0)));

  const max = Math.min(100, factors.reduce((s, f) => s + f.max, 0));
  const grade: GrowthPotentialResult["grade"] =
    total >= 75 ? "Strong" : total >= 55 ? "Solid" : total >= 35 ? "Moderate" : total >= 15 ? "Limited" : "Poor";

  const topDrivers = [...factors].sort((a, b) => b.score / b.max - a.score / a.max).slice(0, 2);
  const summary =
    `Growth potential ${total}/100 (${grade}). Strongest factors: ${topDrivers.map((f) => f.label).join(" & ")}. ` +
    (unavailable.length
      ? `${unavailable.length} of ${factors.length} factors could not be measured from available data (${unavailable.slice(0, 3).join(", ")}${unavailable.length > 3 ? "…" : ""}) — the score is honest, not conservative-guesswork.`
      : "All factors were measurable from the data.");

  return {
    total,
    max,
    grade,
    summary,
    factors,
    unavailableFactors: unavailable,
    note:
      "Growth potential is an evidence-weighted opinion of the ENGINE, not a forecast. MEASURED factors come from filed financials and disclosed order books; ESTIMATE and QUALITATIVE INPUT factors are labelled per-factor. High scores do not guarantee growth.",
  };
}
