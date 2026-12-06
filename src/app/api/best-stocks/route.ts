import { NextResponse } from "next/server";
import type {
  BestStocksQuery,
  BestStockRow,
  RankingList,
  StrictMode,
  RankerWeights,
  CategoryPass,
  RuleReportSummary,
} from "@/lib/engine/types";
import { getAllAnalytics } from "@/lib/analytics-service";
import { buildRanker } from "@/lib/engine/rules/ranker";
import { DEFAULT_RULE_CONFIG } from "@/lib/engine/rules/config";
import { goalFitForStock } from "@/lib/engine/goal-fit";
import { getAdvSharesByTickers, getLatestMcDistributions, getSankalpPaceContext } from "@/lib/goal-fit-service";
import { readJsonBody, jsonBodyErrorResponse } from "@/lib/api-helpers";
import { defensiveVerdictOf } from "@/lib/engine/ii-score";

export const dynamic = "force-dynamic";

const STRICT_MODES: StrictMode[] = ["STRICT DEFENSIVE", "STRICT SAURABH MUKHERJEA", "QUALITY COMPOUNDER", "VALUE + QUALITY"];

const RANKING_LISTS: RankingList[] = [
  "BEST DEFENSIVE STRENGTH",
  "BEST SAURABH MUKHERJEA",
  "PASSING BOTH",
  "BEST QUALITY + VALUE",
  "BEST ORDER-BOOK OPPORTUNITIES",
  "BEST GROWTH OPPORTUNITIES",
  "BEST UNDERVALUED COMPOUNDERS",
  "SANKALP GOALFIT",
  "REQUIRING FURTHER RESEARCH",
];

interface Row {
  profile: { id: string; ticker: string; name: string; sector: string; exchanges: string; marketCapCr?: number | null; price?: number | null };
  detail: import("@/lib/engine/types").StockDetail;
  ranker: import("@/lib/engine/types").RankerResult;
}

const WEIGHT_KEYS = ["businessQuality", "growth", "roceRoic", "financialStrength", "cashFlow", "management", "valuation"] as const;

function sanitizeWeights(w: unknown): Partial<RankerWeights> {
  const weights: Partial<RankerWeights> = {};
  if (w === undefined || w === null) return weights;
  if (typeof w !== "object" || Array.isArray(w)) {
    throw new Error("weights must be an object of the 7 pillar weights");
  }
  const raw = w as Record<string, unknown>;
  for (const k of WEIGHT_KEYS) {
    const v = raw[k];
    if (v === undefined) continue;
    if (typeof v !== "number" || !Number.isFinite(v) || v < 0) {
      throw new Error(`weight "${k}" must be a finite non-negative number`);
    }
    weights[k] = v;
  }
  return weights;
}

async function runBestStocks(q: BestStocksQuery) {
  const mode = q.mode === "RULE" ? "RULE" : "RANKING";
  const riskLevel = q.riskLevel === "LOW" || q.riskLevel === "HIGH" ? q.riskLevel : "MODERATE";
  const limit = Math.max(1, Math.min(50, Number(q.limit) || 10));
  const market = q.market ?? "ALL";
  const sectorFilter = q.sector && q.sector !== "ALL" ? q.sector : null;
  const minMarketCap = typeof q.minMarketCapCr === "number" && q.minMarketCapCr > 0 ? q.minMarketCapCr : null;
  const minHistory = typeof q.minHistoryYears === "number" && q.minHistoryYears > 0 ? q.minHistoryYears : null;
  const style = q.style && q.style !== "ANY" && STRICT_MODES.includes(q.style) ? q.style : null;
  const ranking = q.ranking && q.ranking !== "ANY" && RANKING_LISTS.includes(q.ranking) ? q.ranking : null;
  const weights = sanitizeWeights(q.weights);

  const all = await getAllAnalytics();

  let selected: Row[] = all.map(({ profile, detail }) => {
    const ranker =
      detail.ruleReport && detail.ranker && detail.rankerFacts
        ? buildRanker(
            {
              facts: detail.rankerFacts,
              categories: detail.ruleReport.summary.categories,
              gates: detail.ranker.gates,
              coffeeCan: detail.coffeeCan,
              defensiveVerdict: defensiveVerdictOf(detail.financials.length === 0 ? null : detail.intelligentInvestor?.total ?? null),
              mosBasePct: detail.marginOfSafety?.mosBasePct ?? null,
              mosConservativePct: detail.marginOfSafety?.mosConservativePct ?? null,

              roceRoicAnchorBands: detail.ranker.roceRoicAnchorBandsUsed
                ? {
                    financial: detail.ranker.roceRoicAnchorBandsUsed,
                    industrial: detail.ranker.roceRoicAnchorBandsUsed,
                  }
                : null,
              marketRegime: detail.ranker.marketRegimeUsed ?? null,
              weights,
              mode,
            },
            DEFAULT_RULE_CONFIG
          )
        : detail.ranker;
    return { profile, detail, ranker: (ranker ?? detail.ranker) as import("@/lib/engine/types").RankerResult };
  });

  const iiPass = (r: Row) => {
    const v = defensiveVerdictOf(r.detail.financials.length === 0 ? null : r.detail.intelligentInvestor?.total ?? null);
    return v === "PASS" || v === "NEAR PASS";
  };
  const ccPass = (r: Row) => {
    const v = r.detail.coffeeCan.status;
    return v === "SAURABH MUKHERJEA PASS" || v === "NEAR PASS";
  };

  if (ranking === "BEST DEFENSIVE STRENGTH") selected = selected.filter(iiPass);
  if (ranking === "BEST SAURABH MUKHERJEA") selected = selected.filter(ccPass);
  if (ranking === "PASSING BOTH") selected = selected.filter((r) => iiPass(r) && ccPass(r));
  if (ranking === "BEST QUALITY + VALUE") selected = selected.filter((r) => (r.ranker?.strictModesPassed ?? []).includes("VALUE + QUALITY"));
  if (ranking === "BEST ORDER-BOOK OPPORTUNITIES") {
    selected = selected.filter((r) => r.detail.orderBook?.status === "ORDER-DRIVEN");
  }
  if (ranking === "BEST UNDERVALUED COMPOUNDERS") {
    selected = selected.filter(
      (r) =>
        (r.detail.compounder?.total ?? 0) >= 55 &&
        ((r.detail.marginOfSafety?.mosBasePct ?? -999) > 0 ||
          ["CHEAP", "REASONABLE"].includes(r.detail.valuationStage?.stage ?? ""))
    );
  }
  if (ranking === "BEST GROWTH OPPORTUNITIES") {
    selected = selected.filter((r) => (r.detail.growthPotential?.total ?? 0) > 0);
  }
  if (ranking === "REQUIRING FURTHER RESEARCH") {

    selected = selected.filter((r) => {
      const history = r.detail.financials.length;
      const dv = defensiveVerdictOf(r.detail.financials.length === 0 ? null : r.detail.intelligentInvestor?.total ?? null);
      const nearMiss =
        dv === "NEAR PASS" || r.detail.coffeeCan.status === "NEAR PASS";
      const dataGap =
        dv === "DATA GAP" ||
        r.detail.coffeeCan.status === "INSUFFICIENT DATA" ||
        r.detail.finalReport?.classification === "Insufficient Data" ||
        history < 8;
      const gated = (r.ranker?.gates.triggeredCount ?? 0) > 0;
      return !(iiPass(r) && ccPass(r)) && (nearMiss || dataGap || gated);
    });
  }

  selected = selected.filter(({ profile, detail, ranker }) => {
    if (market !== "ALL" && !profile.exchanges.includes(market)) return false;
    if (sectorFilter && profile.sector !== sectorFilter) return false;
    if (minMarketCap !== null && (profile.marketCapCr ?? 0) < minMarketCap) return false;
    if (minHistory !== null && detail.financials.length < minHistory) return false;
    if (style && !((ranker ?? detail.ranker)?.strictModesPassed ?? []).includes(style)) return false;

    const gated = ((ranker ?? detail.ranker)?.gates.triggeredCount ?? 0) > 0;
    if (ranking !== "REQUIRING FURTHER RESEARCH" && ranking !== "SANKALP GOALFIT" && riskLevel !== "HIGH" && gated) return false;
    if (riskLevel === "LOW" && (detail.redFlags?.highCount ?? 0) > 0) return false;
    return true;
  });

  let goalFitData: {
    context: Awaited<ReturnType<typeof getSankalpPaceContext>>;
    fits: Map<string, { fit: ReturnType<typeof goalFitForStock>; mcAsOfKey: string | null; mcMethod: string | null }>;
    excludedNoMc: number;
  } | null = null;
  if (ranking === "SANKALP GOALFIT") {
    const [context, mcMap, advMap] = await Promise.all([
      getSankalpPaceContext(),
      getLatestMcDistributions(selected.map((r) => r.profile.ticker)),
      getAdvSharesByTickers(selected.map((r) => r.profile.ticker)),
    ]);
    const fits: Map<string, { fit: ReturnType<typeof goalFitForStock>; mcAsOfKey: string | null; mcMethod: string | null }> = new Map();
    const keep: typeof selected = [];
    let excludedNoMc = 0;
    for (const r of selected) {
      const mc = mcMap.get(r.profile.ticker.toUpperCase()) ?? null;
      const fit = goalFitForStock({
        mc,
        requiredPacePct: context.paceUsedPct,
        monthlySip: context.monthlySipNow,
        avgVolumeShares: advMap.get(r.profile.ticker.toUpperCase()) ?? null,
        price: r.profile.price ?? null,
        holdingYears: context.yearsRemaining,
      });
      if (!fit.usable) {
        excludedNoMc++;
        continue;
      }
      fits.set(r.profile.ticker, { fit, mcAsOfKey: mc?.asOfKey ?? null, mcMethod: mc?.method ?? null });
      keep.push(r);
    }
    goalFitData = { context, fits, excludedNoMc };
    selected = keep;
  }

  const scoreOf = (x: Row) =>
    mode === "RULE" ? (x.ranker?.ruleModeScorePct ?? -1) : (x.ranker?.longTermInvestmentScore ?? -1);

  const orderBookOpportunity = (x: Row): number => {
    const ob = x.detail.orderBook;
    if (!ob) return -1;
    const coverage = ob.obToRevenuePct !== null ? ob.obToRevenuePct / 100 : 0;
    const growth = ob.orderBookGrowthPct !== null ? ob.orderBookGrowthPct / 100 : 0;
    const intake = ob.intakeToRevenuePct !== null ? ob.intakeToRevenuePct / 100 : 0;
    const recent = ob.recent12mValueCr !== null && (ob.revenueCr ?? 0) > 0 ? ob.recent12mValueCr / (ob.revenueCr as number) : 0;

    return coverage * 0.4 + growth * 0.2 + intake * 0.2 + recent * 0.2;
  };

  const researchPriority = (x: Row): number => {
    const s = x.detail.ruleReport?.summary;
    const history = x.detail.financials.length;
    const dataUnavailable = s?.dataUnavailable ?? 0;
    const dv = defensiveVerdictOf(x.detail.financials.length === 0 ? null : x.detail.intelligentInvestor?.total ?? null);
    let p = 0;
    if (history < 8) p += 3;
    if (history < 5) p += 2;
    if (dv === "DATA GAP") p += 2;
    if (x.detail.coffeeCan.status === "INSUFFICIENT DATA") p += 2;
    if (dv === "NEAR PASS") p += 1;
    if (x.detail.coffeeCan.status === "NEAR PASS") p += 1;
    if ((x.ranker?.gates.triggeredCount ?? 0) > 0) p += 2;
    p += Math.min(3, dataUnavailable / 10);
    return p;
  };

  const ranked = selected
    .map((x) => ({ ...x, score: scoreOf(x) }))
    .sort((a, b) => {
      const aGated = (a.ranker?.gated ? 1 : 0) - (b.ranker?.gated ? 1 : 0);
      if (ranking === "SANKALP GOALFIT") {

        if (aGated !== 0) return aGated;
        const aP = goalFitData?.fits.get(a.profile.ticker)?.fit.probPacePct ?? -1;
        const bP = goalFitData?.fits.get(b.profile.ticker)?.fit.probPacePct ?? -1;
        const dP = bP - aP;
        if (dP !== 0) return dP;
        return a.profile.ticker.localeCompare(b.profile.ticker);
      }
      if (ranking !== "REQUIRING FURTHER RESEARCH" && aGated !== 0) return aGated;
      let diff = 0;
      if (ranking === "BEST DEFENSIVE STRENGTH") {
        diff =
          (b.detail.intelligentInvestor?.total ?? -1) -
          (a.detail.intelligentInvestor?.total ?? -1);
      } else if (ranking === "BEST SAURABH MUKHERJEA") {
        diff =
          b.detail.coffeeCan.yearsPassed / Math.max(1, b.detail.coffeeCan.yearsTested) -
          a.detail.coffeeCan.yearsPassed / Math.max(1, a.detail.coffeeCan.yearsTested);
      } else if (ranking === "BEST ORDER-BOOK OPPORTUNITIES") {
        diff = orderBookOpportunity(b) - orderBookOpportunity(a);
      } else if (ranking === "BEST GROWTH OPPORTUNITIES") {
        diff = (b.detail.growthPotential?.total ?? -1) - (a.detail.growthPotential?.total ?? -1);
      } else if (ranking === "BEST UNDERVALUED COMPOUNDERS") {
        diff =
          (b.detail.compounder?.total ?? -1) + Math.min(40, Math.max(0, b.detail.marginOfSafety?.mosBasePct ?? 0)) / 2 -
          ((a.detail.compounder?.total ?? -1) + Math.min(40, Math.max(0, a.detail.marginOfSafety?.mosBasePct ?? 0)) / 2);
      } else if (ranking === "REQUIRING FURTHER RESEARCH") {
        diff = researchPriority(b) - researchPriority(a);
      } else {
        diff = b.score - a.score;
      }
      if (diff !== 0) return diff;
      return a.profile.ticker.localeCompare(b.profile.ticker);
    });

  const listReasonFor = (x: Row): string => {
    switch (ranking ?? "ANY") {
      case "BEST DEFENSIVE STRENGTH":
        return `Defensive Strength: ${defensiveVerdictOf(x.detail.financials.length === 0 ? null : x.detail.intelligentInvestor?.total ?? null)} — iiScore ${Math.round(x.detail.intelligentInvestor?.total ?? 0)}/100.`;
      case "BEST SAURABH MUKHERJEA":
        return `Saurabh Mukherjea: ${x.detail.coffeeCan.yearsPassed}/${x.detail.coffeeCan.yearsTested} years cleared 10% growth + 15% ROCE.`;
      case "PASSING BOTH":
        return `Both engines: Defensive Strength ${defensiveVerdictOf(x.detail.financials.length === 0 ? null : x.detail.intelligentInvestor?.total ?? null)} · Saurabh Mukherjea ${x.detail.coffeeCan.status}.`;
      case "BEST QUALITY + VALUE":
        return `VALUE + QUALITY discipline satisfied (quality pass% + valuation pass% both clear their bars).`;
      case "BEST ORDER-BOOK OPPORTUNITIES": {
        const ob = x.detail.orderBook;
        if (!ob) return "No order data.";
        const parts: string[] = [];
        if (ob.obToRevenuePct !== null) parts.push(`OB/revenue ${ob.obToRevenuePct.toFixed(0)}%`);
        if (ob.orderBookGrowthPct !== null) parts.push(`OB growth ${ob.orderBookGrowthPct.toFixed(0)}% YoY`);
        if (ob.intakeToRevenuePct !== null) parts.push(`intake ${ob.intakeToRevenuePct.toFixed(0)}% of revenue`);
        return `Order-book metrics: ${parts.join(" · ")}. Coverage is revenue VISIBILITY, not profit.`;
      }
      case "BEST GROWTH OPPORTUNITIES": {
        const gp = x.detail.growthPotential;
        return `Growth potential ${gp?.total ?? 0}/100 (${gp?.grade ?? "n/a"}) — ${gp?.summary.split(". ")[1] ?? ""}`.trim();
      }
      case "BEST UNDERVALUED COMPOUNDERS":
        return `Compounder ${x.detail.compounder?.total ?? 0}/100 with MoS ${x.detail.marginOfSafety?.mosBasePct?.toFixed(0) ?? "n/a"}% and stage ${x.detail.valuationStage?.stage ?? "CANNOT ASSESS"}.`;
      case "SANKALP GOALFIT": {
        const f = goalFitData?.fits.get(x.profile.ticker)?.fit;
        if (!f) return "No stored Monte-Carlo distribution — the fit stays unsaid.";
        const parts = [
          `P(pace) ${f.probPacePct !== null ? `${f.probPacePct.toFixed(1)}%` : "n/a"} — probability the stored distribution compounds ≥ the goal's required pace`,
        ];
        if (f.paceEstimatePct !== null && f.paceBand !== null) {
          parts.push(`expected compound pace ${f.paceEstimatePct.toFixed(1)}%/yr (${f.paceEstimateBasis}) → ${f.paceBand.replace("_", " ")}`);
        }
        if (f.varianceDragPct !== null) parts.push(`variance drag ${f.varianceDragPct.toFixed(1)}pp`);
        return `${parts.join(" · ")}.`;
      }
      case "REQUIRING FURTHER RESEARCH": {
        const reasons: string[] = [];
        const history = x.detail.financials.length;
        if (history < 8) reasons.push(`only ${history}y of history`);
        if (defensiveVerdictOf(x.detail.financials.length === 0 ? null : x.detail.intelligentInvestor?.total ?? null) === "DATA GAP") reasons.push("Defensive Strength verdict is a data gap");
        if (x.detail.coffeeCan.status === "INSUFFICIENT DATA") reasons.push("Saurabh Mukherjea: insufficient data");
        if (defensiveVerdictOf(x.detail.financials.length === 0 ? null : x.detail.intelligentInvestor?.total ?? null) === "NEAR PASS") reasons.push("NEAR PASS on Defensive Strength");
        if (x.detail.coffeeCan.status === "NEAR PASS") reasons.push("NEAR PASS on Saurabh Mukherjea");
        if ((x.ranker?.gates.triggeredCount ?? 0) > 0) reasons.push("hard gate triggered");
        return reasons.length ? `Research needed: ${reasons.join("; ")}.` : "Not on any qualified list — investigate before deciding.";
      }
      default:
        return mode === "RULE"
          ? `${Math.round(x.ranker?.ruleModeScorePct ?? 0)}% of all testable rules pass (unweighted).`
          : `Long-Term Investment Score ${x.ranker?.longTermInvestmentScore ?? "n/a"}/100 (weighted pillars shown below).`;
    }
  };

  const failNoteFor = (x: Row): string => {
    const parts: string[] = [];
    if (ranking === "BEST DEFENSIVE STRENGTH" && !ccPass(x)) parts.push(`Saurabh Mukherjea: ${x.detail.coffeeCan.status} (not a combined qualifier)`);
    if ((ranking === "BEST SAURABH MUKHERJEA" || ranking === "PASSING BOTH") && !iiPass(x)) parts.push(`Defensive Strength: ${defensiveVerdictOf(x.detail.financials.length === 0 ? null : x.detail.intelligentInvestor?.total ?? null)}`);
    if (ranking === "PASSING BOTH" && !ccPass(x)) parts.push(`Saurabh Mukherjea: ${x.detail.coffeeCan.status}`);
    if (ranking === "BEST ORDER-BOOK OPPORTUNITIES") {
      if ((x.ranker?.gates.triggeredCount ?? 0) > 0) parts.push("HARD GATES TRIGGERED — order flow cannot outrank them");
      if ((x.detail.redFlags?.highCount ?? 0) > 0) parts.push(`${x.detail.redFlags?.highCount} high-severity red flag(s)`);
      parts.push(`Valuation stage: ${x.detail.valuationStage?.stage ?? "CANNOT ASSESS"} — a big order book does not make a cheap stock`);
    }
    if (ranking === "BEST GROWTH OPPORTUNITIES" && (x.detail.growthPotential?.unavailableFactors.length ?? 0) > 0) {
      parts.push(`${x.detail.growthPotential?.unavailableFactors.length} growth factors had NO data (score is honest, not padded)`);
    }
    if (ranking === "BEST UNDERVALUED COMPOUNDERS" && (x.detail.marginOfSafety?.mosBasePct ?? 0) <= 0) {
      parts.push("MoS ≤ 0 on conservative DCF — cheapness rests on the base case only");
    }
    if (ranking === "SANKALP GOALFIT") {
      const f = goalFitData?.fits.get(x.profile.ticker)?.fit;
      if (f) {
        if (f.lossProbPct !== null) parts.push(`P(loss over the MC horizon) ${f.lossProbPct.toFixed(0)}%`);
        if (f.capacity.flag !== "OK") parts.push(`Capacity ${f.capacity.flag}: ${f.capacity.note}`);
        if (f.afterTaxAnnualPct !== null && f.paceEstimatePct !== null) {
          parts.push(`after-tax ${f.afterTaxAnnualPct.toFixed(1)}%/yr vs pre-tax ${f.paceEstimatePct.toFixed(1)}% (12.5% LTCG, no exemption assumed)`);
        }
        if (f.probPaceMethod === "survivor-extrap") parts.push("P(pace) EXTRAPOLATED beyond the stored distribution's support — treat as a rough edge estimate");
      }
    }
    if ((x.ranker?.gates.triggeredCount ?? 0) > 0) {
      parts.push(`Gates: ${(x.ranker?.gates.gates ?? []).filter((g) => g.triggered).map((g) => g.name).join("; ")}`);
    }
    if ((x.detail.redFlags?.highCount ?? 0) > 0 && !parts.some((p) => p.includes("red flag"))) {
      parts.push(`${x.detail.redFlags?.highCount} high-severity red flag(s)`);
    }
    const failedCats = (x.ranker?.categoryPasses ?? [])
      .filter((c) => c.passPct !== null && c.passPct < 50)
      .slice(0, 2)
      .map((c) => `${c.title} ${Math.round(c.passPct ?? 0)}%`);
    if (failedCats.length) parts.push(`Weakest categories: ${failedCats.join(", ")}`);
    return parts.length ? parts.join(" · ") : "No critical failures flagged by the rule engines for this list.";
  };

  const rows: BestStockRow[] = ranked.slice(0, limit).map((x, i) => {
    const s: RuleReportSummary | undefined = x.detail.ruleReport?.summary;
    const r = x.ranker;
    const cat = (key: string): CategoryPass | undefined => r?.categoryPasses.find((c) => c.key === key);
    return {
      rank: i + 1,
      id: x.profile.id,
      ticker: x.profile.ticker,
      name: x.profile.name,
      sector: x.profile.sector,
      price: x.profile.price ?? null,
      defensive: defensiveVerdictOf(x.detail.financials.length === 0 ? null : x.detail.intelligentInvestor?.total ?? null),
      coffeeCan: x.detail.coffeeCan.status,
      quality: (() => {
        const pr = cat("profitability");
        const ca = cat("competitive-advantage");
        const pct = [pr?.passPct, ca?.passPct].filter((v): v is number => v !== null && v !== undefined);
        return pct.length ? `${Math.round(pct.reduce((a2, b2) => a2 + b2, 0) / pct.length)}% rules pass` : "NOT ASSESSABLE";
      })(),
      financialStrength: s?.financialStrength ?? "NOT ASSESSABLE",
      valuation: x.detail.valuationStage?.stage ?? "CANNOT ASSESS",
      valuationStage: x.detail.valuationStage?.stage ?? "CANNOT ASSESS",
      marginOfSafetyPct: x.detail.marginOfSafety?.mosBasePct ?? null,
      majorRisks: x.detail.finalReport?.majorRisks?.slice(0, 3) ?? [],
      finalScore: mode === "RULE" ? (r?.ruleModeScorePct ?? null) : (r?.longTermInvestmentScore ?? null),
      finalScoreKind: mode === "RULE" ? "RULE" : "RANKING",
      gated: r?.gated ?? false,
      gates: (r?.gates.gates ?? []).filter((g) => g.triggered).map((g) => g.name),
      strictModesPassed: r?.strictModesPassed ?? [],
      longTermScore: r?.longTermInvestmentScore ?? null,
      classification: x.detail.finalReport?.classification ?? "Insufficient Data",
      classificationWhy: x.detail.finalReport?.classificationWhy ?? "",
      categoryPasses: r?.categoryPasses ?? [],
      pillars: r?.pillars ?? [],

      fatalFlaw: x.detail.scoringHonesty
        ? {
            capApplied: x.detail.scoringHonesty.capApplied,
            cappedScore: x.detail.scoringHonesty.cappedConsensusScore,
            reason: x.detail.scoringHonesty.capReason,
          }
        : null,

      ranking: ranking ?? undefined,
      listReason: listReasonFor(x),
      failNote: failNoteFor(x),
      orderBookCr: x.detail.orderBook?.orderBookCr ?? null,
      obToRevenuePct: x.detail.orderBook?.obToRevenuePct ?? null,
      growthPotential: x.detail.growthPotential?.total ?? null,

      ...(ranking === "SANKALP GOALFIT" && goalFitData
        ? (() => {
            const entry = goalFitData.fits.get(x.profile.ticker) ?? null;
            const f = entry?.fit ?? null;

            if (!f) return {};
            return {
              goalFit: {
                probPacePct: f.probPacePct,
                probPaceMethod: f.probPaceMethod,
                paceBand: f.paceBand,
                inPaceBand: f.inPaceBand,
                paceEstimatePct: f.paceEstimatePct,
                paceEstimateBasis: f.paceEstimateBasis,
                varianceDragPct: f.varianceDragPct,
                lossProbPct: f.lossProbPct,
                afterTaxAnnualPct: f.afterTaxAnnualPct,
                advRupeesCr:
                  f.capacity.advRupees !== null ? Math.round((f.capacity.advRupees / 1e7) * 100) / 100 : null,
                capacityFlag: f.capacity.flag,
                capacityNote: f.capacity.note,
                mcAsOfKey: entry?.mcAsOfKey ?? null,
                mcMethod: entry?.mcMethod ?? null,
                requiredPacePct: goalFitData.context.paceUsedPct,
              },
            };
          })()
        : {}),
    };
  });

  const filterSummary: string[] = [];
  if (ranking) filterSummary.push(`Ranking list: ${ranking}`);
  else filterSummary.push(`Mode: ${mode === "RULE" ? "RULE (pure pass/fail)" : "RANKING (weighted Long-Term Investment Score)"}`);
  if (market !== "ALL") filterSummary.push(`Market: ${market}`);
  if (sectorFilter) filterSummary.push(`Sector: ${sectorFilter}`);
  if (minMarketCap !== null) filterSummary.push(`Market cap ≥ ₹${minMarketCap.toLocaleString("en-IN")} cr`);
  if (minHistory !== null) filterSummary.push(`Minimum history: ${minHistory} years`);
  if (style) filterSummary.push(`Investment style: ${style}`);
  if (!ranking) {
    filterSummary.push(
      `Risk level: ${riskLevel}${riskLevel === "LOW" ? " (no hard gates, no high-severity red flags)" : riskLevel === "MODERATE" ? " (no hard gates)" : " (hard-gated stocks remain visible, sorted last)"}`
    );
  } else if (ranking === "REQUIRING FURTHER RESEARCH") {
    filterSummary.push("Hard-gated names remain visible on this list (flagged) — they need research, not hiding");
  } else if (ranking === "SANKALP GOALFIT" && goalFitData) {
    const c = goalFitData.context;
    filterSummary.push(
      c.paceUsedPct !== null
        ? `Sankalp pace band: ${c.bandLowPct!.toFixed(2)}%–${c.bandHighPct!.toFixed(2)}%/yr (required ${c.paceUsedPct.toFixed(2)}% ± 4pp, ${c.paceBasis}) — P(pace) = probability of compounding ≥ the required pace`
        : `Sankalp pace unavailable — ${c.paceBasis}`,
    );
    filterSummary.push("Hard-gated names stay visible but rank BELOW every clean name on this list — always");
    if (goalFitData.excludedNoMc > 0) {
      filterSummary.push(
        `${goalFitData.excludedNoMc} name${goalFitData.excludedNoMc === 1 ? "" : "s"} had no stored Monte-Carlo distribution (the daily MC pass covers watchlist, holdings and researched names) — excluded, never guessed in`,
      );
    }
  }

  const note =
    ranking === "SANKALP GOALFIT"
      ? "Sankalp GoalFit ranks the universe on the goal's own question — the probability each name's STORED Monte-Carlo distribution compounds at or above the goal's required pace (P(pace), interpolated from the stored percentiles and threshold probabilities; never a second simulation). The pace band is required ± 4pp on the GEOMETRIC pace (the median compound outcome — Law 1: the arithmetic drift minus the variance drag is what actually compounds). Every row also carries the ADV capacity flag (how many months of the current SIP one day's volume absorbs within the 5% liquidity cap) and the after-tax CAGR (12.5% LTCG on gains at exit, no ₹1.25L exemption assumed — conservative). HARD GATES OVERRIDE ALL OF IT: a gated name (pledge, fatal flaw, red-flag discipline) ranks below every clean name on this list, always — the plan's rule, in code. Nothing here is a recommendation; the goal fit is a reading of stored distributions."
      : ranking === "BEST ORDER-BOOK OPPORTUNITIES"
      ? "Order-book ranking sorts on disclosed order-book coverage, growth and recent intake. A large order book is revenue visibility, NOT profit: margins, execution risk, working capital and customer concentration are shown per company, and hard gates still exclude names at this risk level. No assumption is made that a big order means big profit."
      : ranking === "REQUIRING FURTHER RESEARCH"
        ? "This list surfaces near-misses, data gaps and gated companies that a disciplined investor should investigate (or discard with evidence). Nothing here is a recommendation, and every failed rule stays visible."
        : ranking
          ? `Ranking list "${ranking}" — membership and ordering are computed from rule results only; every row shows why it qualified AND what it failed.`
          : "Ranking is computed from RULE RESULTS, never popularity. In RULE MODE the sort key is the unweighted pass% across every rule category; in RANKING MODE it is the weighted Long-Term Investment Score (weights editable above; re-applied server-side and shown per pillar). Stocks with a triggered HARD GATE are never presented as 'best' at LOW/MODERATE risk levels — at HIGH risk they remain visible but sorted last and marked GATED. Click 'WHY THIS RANK?' on any row to see every rule, its formula, actual value and threshold.";

  return {
    rows,
    totalUniverse: all.length,
    matched: selected.length,
    returned: rows.length,
    mode,
    riskLevel,
    ranking: ranking ?? "ANY",
    weightsUsed: ranked[0]?.ranker?.weightsUsed ?? DEFAULT_RULE_CONFIG.weights,
    filterSummary,
    note,
  };
}

export async function POST(request: Request) {
  try {
    let q: BestStocksQuery = {};

    const parsed = await readJsonBody<BestStocksQuery>(request, { fallback: {} });
    if (!parsed.ok) return jsonBodyErrorResponse(parsed);
    if (parsed.body && typeof parsed.body === "object") q = parsed.body;

    try {
      sanitizeWeights(q.weights);
    } catch (e) {
      return NextResponse.json({ ok: false, error: (e as Error).message.slice(0, 200) }, { status: 400 });
    }
    const result = await runBestStocks(q);
    void persistInvestLedgerFor(result).catch(() => {});
    return NextResponse.json(result);
  } catch (error) {
    console.error("best-stocks error", error);
    return NextResponse.json({ ok: false, error: "Failed to run the best-stocks finder" }, { status: 500 });
  }
}

export async function GET() {
  try {
    const result = await runBestStocks({});
    void persistInvestLedgerFor(result).catch(() => {});
    return NextResponse.json(result);
  } catch (error) {
    console.error("best-stocks error", error);
    return NextResponse.json({ ok: false, error: "Failed to run the best-stocks finder" }, { status: 500 });
  }
}

async function persistInvestLedgerFor(result: Awaited<ReturnType<typeof runBestStocks>>): Promise<void> {
  const top = (result.rows ?? []).slice(0, 10);
  if (!top.length) return;
  const { persistInvestReads } = await import("@/lib/signal-ledger-service");
  await persistInvestReads(
    new Date(),
    top.map((r) => ({
      ticker: r.ticker,
      listName: result.ranking ?? "ANY",
      rank: r.rank,
      score: r.finalScore ?? null,
      strictModesPassed: r.strictModesPassed ?? [],
      gated: r.gated ?? false,
      listReason: r.listReason ?? "",
    })),
  );
}
