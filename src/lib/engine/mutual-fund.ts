export interface FundLite {
  schemeName: string;
  amfiCode: string | null;
  fundHouse: string | null;
  category: string | null;
  tier: string;
  nav: number | null;
  navDate: string | null;
  aumCr: number | null;
  expenseRatioPct: number | null;

  portfolioTurnoverPct?: number | null;
  return1yPct: number | null;
  return3yCagrPct: number | null;
  return5yCagrPct: number | null;
  returnSiP5yXirrPct: number | null;
  riskLevel: string | null;
  fundManager: string | null;
  inceptionDateKey: string | null;
  fundScore: number | null;
}

export interface HoldingLite {
  stockName: string;
  ticker: string | null;
  weightPct: number;
}

export interface StockAnalysisLite {
  ticker: string;
  companyName: string;
  iiScore: number | null;
  compounderScore: number | null;
  growthPotentialScore: number | null;
  verdict: string | null;
  valuationVerdict: string | null;
}

export interface CategoryMedians {
  return3y: number | null;
  return5y: number | null;
}

export type FundSort = "score" | "return3y" | "return5y" | "aum" | "expense" | "name" | "return1y" | "nav" | "risk" | "house" | "inception";

export interface FundRiskMetricsLite {
  volPct: number | null;
  sharpe: number | null;
  sortino: number | null;
  alphaPct: number | null;
  betaPct: number | null;
  trackingErrorPct?: number | null;
}

export interface FundPillar {
  label: string;
  score: number | null;
  max: number;
  why: string;
}

export interface FundHoldingsQuality {
  analysedCount: number;
  unresolvedCount: number;
  weightedIi: number | null;
  weightedCompounder: number | null;
  weightedGrowth: number | null;
}

export interface FundRankResult {

  score: number | null;

  scoreCoverage: number;
  max: 100;
  pillars: FundPillar[];
  holdingsQuality: FundHoldingsQuality;
}

export interface FundOutlook {
  label: "FAVOURABLE" | "NEUTRAL" | "CAUTION" | "INSUFFICIENT DATA";
  conviction: "LOW" | "MEDIUM" | "HIGH";
  weightedGrowth: number | null;
  valuationMix: { cheap: number; fair: number; rich: number } | null;
  thesis: string;
}

export interface FundAnalysis {
  pillars: FundPillar[];
  holdingsQuality: FundHoldingsQuality;
  prediction: FundOutlook;

  investorScores?: MfInvestorScoresSummary;

  scoreCoverage?: number;

  sourceUrls?: string[];
}

export interface AmfiNavRow {
  schemeCode: string;
  schemeName: string;
  nav: number;
  navDate: string;
  fundHouse?: string | null;
  plan?: string | null;
  option?: string | null;
}

const PILLAR_MAX = 25;
const FUND_SCORE_MAX = 100;

const TURNOVER_COST_PCT_PER_FULL_TURN = 0.3;

export const FUND_EQUITY_CATEGORIES: readonly string[] = [
  "Large Cap",
  "Large & Mid Cap",
  "Mid Cap",
  "Small Cap",
  "Multi Cap",
  "Flexi Cap",
  "ELSS",
  "Value",
  "Focused",
  "Dividend Yield",
  "Sectoral/Thematic",
  "Equity",
];

import { weightedAvg, navHistoryStats, median as mathMedian } from "./math";
import type { MfInvestorScoresSummary } from "./mf-investor-scores";

export { weightedAvg, navHistoryStats };

const weightedAvgR1 = (items: Array<{ w: number; v: number }>): number | null => {
  const v = weightedAvg(items);
  return v == null ? null : round1(v);
};

export interface NavPointLite {
  dateKey: string;
  nav: number;
}

export type NavHistoryStats = ReturnType<typeof navHistoryStats>;

const round1 = (n: number): number => Math.round(n * 10) / 10;

function median(values: number[]): number | null {
  const m = mathMedian(values);
  if (m == null || values.length % 2 === 1) return m;
  return round1(m);
}

const fmtNum1 = (v: number | null): string => (v == null ? "—" : `${round1(v)}`);

function performancePillar(fund: FundLite, medians: CategoryMedians): FundPillar {
  const r3 = fund.return3yCagrPct;
  const r5 = fund.return5yCagrPct;
  const r1 = fund.return1yPct;
  if (r3 == null && r5 == null && r1 == null) {
    return { label: "PERFORMANCE", score: null, max: PILLAR_MAX, why: "No disclosed returns (1y/3y/5y all unavailable) — pillar not scored, never estimated." };
  }

  const sub = (ret: number, med: number | null): { score: number; why: string } => {
    if (med != null) {
      const excess = ret - med;
      const s = excess >= 5 ? 25 : excess >= 2 ? 21 : excess >= -2 ? 15 : excess >= -5 ? 9 : 4;
      return { score: s, why: `${round1(ret)}% vs category median ${round1(med)}% (${excess >= 0 ? "+" : ""}${round1(excess)}pp) → ${s}/25` };
    }
    const s = ret >= 15 ? 25 : ret >= 10 ? 21 : ret >= 5 ? 15 : ret >= 0 ? 9 : 4;
    return { score: s, why: `${round1(ret)}% (no category median — absolute bands) → ${s}/25` };
  };

  const parts: string[] = [];
  const scores: number[] = [];

  if (r3 != null) {
    const m3 = sub(r3, medians.return3y);
    scores.push(m3.score);
    parts.push(`3Y CAGR ${m3.why}`);
  }
  if (r5 != null) {
    const m5 = sub(r5, medians.return5y);
    scores.push(m5.score);
    parts.push(`5Y CAGR ${m5.why}`);
  }
  if (scores.length === 0) {

    const m1 = sub(r1 as number, null);
    const capped = Math.min(20, m1.score);
    parts.push(`1Y ${round1(r1 as number)}% (SHORT WINDOW — only the 1-year return is disclosed, score capped at 20/25) → ${capped}/25`);
    return { label: "PERFORMANCE", score: capped, max: PILLAR_MAX, why: parts.join(" · ") };
  }

  const avg = round1(scores.reduce((s, v) => s + v, 0) / scores.length);
  if (r3 != null && r5 == null) parts.push("5Y return undisclosed — scored on 3Y alone");
  if (r5 != null && r3 == null) parts.push("3Y return undisclosed — scored on 5Y alone");
  parts.push(`Averaged → ${avg}/25`);
  return { label: "PERFORMANCE", score: avg, max: PILLAR_MAX, why: parts.join(" · ") };
}

function analysedHoldings(holdings: HoldingLite[], stockMap: Map<string, StockAnalysisLite>): Array<HoldingLite & { a: StockAnalysisLite }> {
  const out: Array<HoldingLite & { a: StockAnalysisLite }> = [];
  for (const h of holdings) {
    if (h.ticker == null) continue;
    const a = stockMap.get(h.ticker);
    if (a) out.push({ ...h, a });
  }
  return out;
}

function holdingsQualityPillar(holdings: HoldingLite[], stockMap: Map<string, StockAnalysisLite>): { pillar: FundPillar; quality: FundHoldingsQuality } {
  const totalWeight = holdings.reduce((s, h) => s + h.weightPct, 0);
  const analysed = analysedHoldings(holdings, stockMap);
  const unresolved = holdings.length - analysed.length;

  const csItems = analysed.filter((h) => h.a.compounderScore != null).map((h) => ({ w: h.weightPct, v: h.a.compounderScore as number }));
  const iiItems = analysed.filter((h) => h.a.iiScore != null).map((h) => ({ w: h.weightPct, v: h.a.iiScore as number }));
  const gpItems = analysed.filter((h) => h.a.growthPotentialScore != null).map((h) => ({ w: h.weightPct, v: h.a.growthPotentialScore as number }));

  const weightedCompounder = weightedAvgR1(csItems);
  const weightedIi = weightedAvgR1(iiItems);
  const weightedGrowth = weightedAvgR1(gpItems);

  const quality: FundHoldingsQuality = {
    analysedCount: analysed.length,
    unresolvedCount: unresolved,
    weightedIi,
    weightedCompounder,
    weightedGrowth,
  };

  const blendItems = analysed
    .map((h) => {
      const cs = h.a.compounderScore;
      const ii = h.a.iiScore;
      if (cs != null && ii != null) return { w: h.weightPct, v: 0.6 * cs + 0.4 * ii, h };
      if (cs != null) return { w: h.weightPct, v: cs, h };
      if (ii != null) return { w: h.weightPct, v: ii, h };
      return null;
    })
    .filter((x): x is { w: number; v: number; h: HoldingLite & { a: StockAnalysisLite } } => x != null);

  const coverage = totalWeight > 0 ? analysed.reduce((s, h) => s + h.weightPct, 0) / totalWeight : 0;
  const coveragePct = Math.round(coverage * 100);

  if (holdings.length === 0) {
    return {
      pillar: { label: "HOLDINGS QUALITY", score: null, max: PILLAR_MAX, why: "No disclosed holdings — pillar not scored (holdings are only stored for deep-swept funds)." },
      quality,
    };
  }
  if (coverage < 0.4) {
    return {
      pillar: {
        label: "HOLDINGS QUALITY",
        score: null,
        max: PILLAR_MAX,
        why: `Insufficient coverage — only ${analysed.length} of ${holdings.length} holdings (${coveragePct}% of portfolio weight) resolve to the terminal's per-stock analysis; the pillar needs ≥40% coverage. Unresolved names stay unresolved, never guessed.`,
      },
      quality,
    };
  }
  if (blendItems.length === 0) {
    return {
      pillar: {
        label: "HOLDINGS QUALITY",
        score: null,
        max: PILLAR_MAX,
        why: `${analysed.length} holdings resolve to our stock universe (${coveragePct}% weight) but none carry a Compounder/II score — pillar not scored.`,
      },
      quality,
    };
  }

  const blend = weightedAvgR1(blendItems);

  if (blend == null) {
    return {
      pillar: {
        label: "HOLDINGS QUALITY",
        score: null,
        max: PILLAR_MAX,
        why: `${analysed.length} holdings resolve to our stock universe (${coveragePct}% weight) but the scored ones carry no positive disclosed weight — the weighted blend is not computable; pillar not scored.`,
      },
      quality,
    };
  }
  const score = round1(((blend as number) / 100) * PILLAR_MAX);

  const top = [...blendItems]
    .sort((a, b) => b.w - a.w)
    .slice(0, 3)
    .map((t) => {
      const cs = t.h.a.compounderScore;
      const ii = t.h.a.iiScore;
      const scoreTxt = cs != null ? `CS ${Math.round(cs)}` : ii != null ? `II ${Math.round(ii)}` : "no score";
      return `${t.h.ticker ?? t.h.stockName} ${round1(t.w)}% (${scoreTxt})`;
    })
    .join(", ");

  const why =
    `Weighted quality of ${analysed.length} analysed holdings (${coveragePct}% of disclosed weight; ${unresolved} unresolved): blend ${fmtNum1(blend)}/100 → ${score}/25. ` +
    `Top contributors: ${top}. Blend = 60% Compounder + 40% Intelligent-Investor score per stock (single score when only one is on file).`;

  return { pillar: { label: "HOLDINGS QUALITY", score, max: PILLAR_MAX, why }, quality };
}

function costsScalePillar(fund: FundLite): FundPillar {
  const er = fund.expenseRatioPct;
  const aum = fund.aumCr;

  const turnover = fund.portfolioTurnoverPct ?? null;
  const turnoverUsable = turnover != null && Number.isFinite(turnover) && turnover >= 0;
  const turnoverDragPct = turnoverUsable ? (turnover / 100) * TURNOVER_COST_PCT_PER_FULL_TURN : null;
  const turnoverLine = !turnoverUsable
    ? "Portfolio turnover undisclosed — the turnover-cost drag estimate is not printed (never guessed)"
    : `Portfolio turnover ${turnover!.toFixed(0)}% p.a. → drag estimate ${turnoverDragPct!.toFixed(2)}% (turnover × ${TURNOVER_COST_PCT_PER_FULL_TURN.toFixed(2)}% per full turn, the Indian delivery-cost assumption — ESTIMATE, labelled; never folded into the score)` +
      (er != null ? ` · all-in annual drag ≈ ${(er + turnoverDragPct!).toFixed(2)}% (TER + turnover drag, ESTIMATE)` : "");

  const expenseSub = (v: number): number => (v <= 0.3 ? 15 : v <= 0.7 ? 12 : v <= 1.2 ? 8 : 3);
  const aumSub = (v: number): number => (v >= 500 && v <= 50_000 ? 10 : v < 500 ? 6 : 8);

  if (er == null && aum == null) {
    return { label: "COSTS & SCALE", score: null, max: PILLAR_MAX, why: `Expense ratio and AUM both undisclosed — pillar not scored. ${turnoverLine}` };
  }

  const parts: string[] = [];
  let score: number;

  if (er != null && aum != null) {
    score = round1(expenseSub(er) + aumSub(aum));
    parts.push(`Expense ratio ${round1(er)}% → ${expenseSub(er)}/15 (equity DIRECT-plan norms: ≤0.3 excellent · 0.3–0.7 good · 0.7–1.2 fair · >1.2 poor; regular plans run roughly double)`);
    parts.push(
      aum < 500
        ? `AUM ₹${Math.round(aum).toLocaleString("en-IN")} cr → ${aumSub(aum)}/10 (below ₹500 cr — niche scheme, watch closure/merge risk)`
        : aum > 50_000
          ? `AUM ₹${Math.round(aum).toLocaleString("en-IN")} cr → ${aumSub(aum)}/10 (above ₹50,000 cr — very large AUM can reduce agility in mid/small caps)`
          : `AUM ₹${Math.round(aum).toLocaleString("en-IN")} cr → ${aumSub(aum)}/10 (moderate band — scalable and agile)`,
    );
    parts.push(`Total → ${score}/25`);
  } else if (er != null) {
    score = round1((expenseSub(er) * 25) / 15);
    parts.push(`Expense ratio ${round1(er)}% → ${expenseSub(er)}/15, rescaled to /25 (AUM undisclosed) → ${score}/25`);
    parts.push("AUM undisclosed — scale not assessed");
  } else {
    score = round1((aumSub(aum as number) * 25) / 10);
    const band =
      (aum as number) < 500
        ? "below ₹500 cr — niche scheme, watch closure/merge risk"
        : (aum as number) > 50_000
          ? "above ₹50,000 cr — agility note"
          : "moderate band";
    parts.push(`AUM ₹${Math.round(aum as number).toLocaleString("en-IN")} cr (${band}) → ${aumSub(aum as number)}/10, rescaled to /25 (expense undisclosed) → ${score}/25`);
    parts.push("Expense ratio undisclosed — cost not assessed");
  }

  return { label: "COSTS & SCALE", score, max: PILLAR_MAX, why: [...parts, turnoverLine].join(" · ") };
}

const RISK_LEVEL_SCORE: Record<string, number> = {
  "very low": 23,
  low: 22,
  "moderately low": 21,
  moderate: 18,
  "moderately high": 13,
  high: 13,
  "very high": 8,
};

function riskMetricsAdjust(m: FundRiskMetricsLite): { delta: number; parts: string[] } {
  const parts: string[] = [];
  let delta = 0;
  if (m.sharpe != null && Number.isFinite(m.sharpe)) {
    if (m.sharpe >= 1) {
      delta += 3;
      parts.push(`measured Sharpe ${m.sharpe.toFixed(2)} ≥ 1.0 → +3 (risk-adjusted edge confirmed on the NAV record)`);
    } else if (m.sharpe >= 0.5) {
      delta += 1;
      parts.push(`measured Sharpe ${m.sharpe.toFixed(2)} → +1 (decent return per unit of risk)`);
    } else if (m.sharpe < 0) {
      delta -= 4;
      parts.push(`measured Sharpe ${m.sharpe.toFixed(2)} < 0 → −4 (the NAV record shows more risk than reward)`);
    } else {
      parts.push(`measured Sharpe ${m.sharpe.toFixed(2)} → neutral band`);
    }
  }
  if (m.volPct != null && Number.isFinite(m.volPct) && m.volPct >= 25) {
    delta -= 2;
    parts.push(`measured volatility ${m.volPct.toFixed(1)}% p.a. ≥ 25% → −2 (genuinely bumpy ride)`);
  }
  if (m.sortino != null && Number.isFinite(m.sortino) && m.sortino < 0) {
    delta -= 3;
    parts.push(`measured Sortino ${m.sortino.toFixed(2)} < 0 → −3 (downside moves outweigh upside on the record)`);
  }
  return { delta, parts };
}

export function riskDisciplinePillar(fund: FundLite, riskMetrics?: FundRiskMetricsLite | null): FundPillar {
  const rl = fund.riskLevel?.trim().toLowerCase() ?? null;
  const hasReturns = fund.return1yPct != null || fund.return3yCagrPct != null || fund.return5yCagrPct != null;
  const rm =
    riskMetrics != null && (riskMetrics.sharpe != null || riskMetrics.volPct != null || riskMetrics.sortino != null)
      ? riskMetrics
      : null;
  if (rl == null && !hasReturns && rm == null) {
    return { label: "RISK DISCIPLINE", score: null, max: PILLAR_MAX, why: "Risk level and returns both undisclosed — pillar not scored." };
  }

  const drawdownFlag =
    fund.return1yPct != null && fund.return1yPct < -15 && fund.return3yCagrPct != null && fund.return3yCagrPct > 0;

  if (rl == null) {
    if (rm != null && rm.sharpe != null && Number.isFinite(rm.sharpe)) {
      const s = rm.sharpe;
      const base = s >= 1 ? 20 : s >= 0.5 ? 17 : s >= 0 ? 13 : 6;
      const adj = riskMetricsAdjust(rm);
      const score = Math.max(0, round1(base + adj.delta));
      return {
        label: "RISK DISCIPLINE",
        score,
        max: PILLAR_MAX,
        why: [
          `Risk label undisclosed — scored from the measured NAV record instead`,
          `Sharpe ${s.toFixed(2)} → ${base}/25`,
          ...(adj.parts.length > 0 ? adj.parts : []),
          `Total → ${score}/25`,
        ].join(" · "),
      };
    }
    const score = drawdownFlag ? 8 : 12;
    return {
      label: "RISK DISCIPLINE",
      score,
      max: PILLAR_MAX,
      why: drawdownFlag
        ? `Risk level undisclosed, but behaviour is inconsistent: 1Y ${round1(fund.return1yPct as number)}% (deep drawdown) while 3Y CAGR ${round1(fund.return3yCagrPct as number)}% is positive → flagged, ${score}/25.`
        : `Risk level undisclosed — no 1-year drawdown inconsistency observed (1Y ${fmtNum1(fund.return1yPct)}%, 3Y ${fmtNum1(fund.return3yCagrPct)}%), neutral ${score}/25.`,
    };
  }

  const base = RISK_LEVEL_SCORE[rl] ?? 12;
  const adj = rm != null ? riskMetricsAdjust(rm) : { delta: 0, parts: [] as string[] };
  const score = Math.max(0, round1(base - (drawdownFlag ? 6 : 0) + (rm != null ? adj.delta : 0)));
  const labelTxt = fund.riskLevel?.trim() ?? "";
  const parts: string[] = [`Risk label "${labelTxt}" → ${base}/25`];
  if (rl === "low" || rl === "moderately low") parts.push("conservative labelling");
  if (rl === "very high") parts.push("flagged — very high risk label");
  if (drawdownFlag) {
    parts.push(
      `inconsistency flag (−6): 1Y ${round1(fund.return1yPct as number)}% vs positive 3Y CAGR ${round1(fund.return3yCagrPct as number)}% — the label and the behaviour do not match`,
    );
  }
  if (rm != null) parts.push(...adj.parts);
  if (!hasReturns) parts.push("returns undisclosed — label-only assessment");
  parts.push(`Total → ${score}/25`);
  return { label: "RISK DISCIPLINE", score, max: PILLAR_MAX, why: parts.join(" · ") };
}

const MIN_SCORE_PILLARS = 2;
export const MIN_SCORE_COVERAGE = 50;

export function fundScoreOfPillars(pillars: FundPillar[]): { score: number | null; scoreCoverage: number } {
  const scored = pillars.filter((p): p is FundPillar & { score: number } => p.score != null);
  const availableMax = scored.reduce((s, p) => s + p.max, 0);
  const score =
    availableMax > 0
      ? round1((scored.reduce((s, p) => s + (p.score as number), 0) / availableMax) * FUND_SCORE_MAX)
      : null;
  const publishable = scored.length >= MIN_SCORE_PILLARS && availableMax >= MIN_SCORE_COVERAGE;
  return { score: publishable ? score : null, scoreCoverage: availableMax };
}

export function rankMutualFund(
  fund: FundLite,
  holdings: HoldingLite[],
  stockMap: Map<string, StockAnalysisLite>,
  categoryMedians: CategoryMedians,
  riskMetrics?: FundRiskMetricsLite | null,
): FundRankResult {
  const perf = performancePillar(fund, categoryMedians);
  const hq = holdingsQualityPillar(holdings, stockMap);
  const costs = costsScalePillar(fund);
  const risk = riskDisciplinePillar(fund, riskMetrics);
  const pillars = [perf, hq.pillar, costs, risk];

  const { score, scoreCoverage: availableMax } = fundScoreOfPillars(pillars);

  return {
    score,
    scoreCoverage: availableMax,
    max: FUND_SCORE_MAX,
    pillars,
    holdingsQuality: hq.quality,
  };
}

export function bucketValuationVerdict(verdict: string | null | undefined): "cheap" | "fair" | "rich" | null {
  if (!verdict) return null;
  const v = verdict.toLowerCase();
  if (v.includes("cheap") || v.includes("undervalu")) return "cheap";
  if (v.includes("expensive") || v.includes("rich") || v.includes("overvalu")) return "rich";
  if (v.includes("fair")) return "fair";
  return null;
}

export function predictFundOutlook(
  fund: FundLite,
  holdings: HoldingLite[],
  stockMap: Map<string, StockAnalysisLite>,
  consensus?: number | null,
  consensusScored?: number | null,
): FundOutlook {
  const totalWeight = holdings.reduce((s, h) => s + h.weightPct, 0);
  const analysed = analysedHoldings(holdings, stockMap);
  const coverage = totalWeight > 0 ? analysed.reduce((s, h) => s + h.weightPct, 0) / totalWeight : 0;
  const coveragePct = Math.round(coverage * 100);

  const gpItems = analysed.filter((h) => h.a.growthPotentialScore != null).map((h) => ({ w: h.weightPct, v: h.a.growthPotentialScore as number }));
  const weightedGrowth = weightedAvgR1(gpItems);

  const buckets = analysed
    .map((h) => bucketValuationVerdict(h.a.valuationVerdict))
    .filter((b): b is "cheap" | "fair" | "rich" => b != null);
  const valuationMix =
    buckets.length > 0
      ? {
          cheap: buckets.filter((b) => b === "cheap").length,
          fair: buckets.filter((b) => b === "fair").length,
          rich: buckets.filter((b) => b === "rich").length,
        }
      : null;

  const topNames = [...analysed]
    .sort((a, b) => b.weightPct - a.weightPct)
    .slice(0, 3)
    .map((h) => {
      const bits: string[] = [`${h.a.companyName ?? h.stockName} ${round1(h.weightPct)}%`];
      if (h.a.compounderScore != null) bits.push(`CS ${Math.round(h.a.compounderScore)}`);
      if (h.a.growthPotentialScore != null) bits.push(`GP ${Math.round(h.a.growthPotentialScore)}`);
      return bits.join(" ");
    });

  if (analysed.length < 3 || coverage < 0.3) {
    return {
      label: "INSUFFICIENT DATA",
      conviction: "LOW",
      weightedGrowth,
      valuationMix,
      thesis:
        `MODEL ESTIMATE — insufficient data: only ${analysed.length} of ${holdings.length} holdings (${coveragePct}% of disclosed weight) resolve to the terminal's per-stock analysis (needs ≥3 holdings and ≥30% coverage). ` +
        `No honest outlook can be built for "${fund.schemeName}" — import more holdings or grow the stock universe. This is never padded with guesses.`,
    };
  }

  const richHeavy = valuationMix != null ? valuationMix.rich > valuationMix.cheap + valuationMix.fair : false;
  const wg = weightedGrowth;

  let label: FundOutlook["label"];
  if (wg != null && wg >= 62 && !richHeavy) label = "FAVOURABLE";
  else if ((wg != null && wg < 45) || richHeavy) label = "CAUTION";
  else label = "NEUTRAL";

  let conviction: FundOutlook["conviction"];
  if (coverage < 0.6) conviction = "MEDIUM";
  else conviction = analysed.length >= 6 ? "HIGH" : "MEDIUM";

  const thesisParts: string[] = [
    `MODEL ESTIMATE on the fund's HOLDINGS (not a NAV forecast, not advice): weighted growth potential ${fmtNum1(wg)}/100 across ${analysed.length} analysed holdings (${coveragePct}% of disclosed weight).`,
  ];
  if (topNames.length > 0) thesisParts.push(`Top analysed positions: ${topNames.join(", ")}.`);
  if (valuationMix != null) {
    thesisParts.push(
      `Valuation mix of analysed holdings: ${valuationMix.cheap} cheap / ${valuationMix.fair} fair / ${valuationMix.rich} rich${richHeavy ? " — rich-heavy, the fund owns quality at full prices" : ""}.`,
    );
  } else {
    thesisParts.push("Valuation verdicts not on file for the analysed holdings — valuation mix not assessed.");
  }

  let finalLabel = label;
  let finalConviction = conviction;
  if (consensus != null) {
    const scoredTxt =
      consensusScored != null && Number.isFinite(consensusScored) ? ` from ${consensusScored} of 2 rule sets` : " from the available rule sets";
    let shiftTxt: string;
    if (consensus >= 75 && wg != null && wg >= 0 && label === "CAUTION") {
      finalLabel = "NEUTRAL";
      shiftTxt = "upgraded one step CAUTION→NEUTRAL";
    } else if (consensus >= 75 && wg != null && wg >= 0 && label === "NEUTRAL") {
      finalLabel = "FAVOURABLE";
      shiftTxt = "upgraded one step NEUTRAL→FAVOURABLE";
    } else if (consensus < 35 && label === "FAVOURABLE") {
      finalLabel = "NEUTRAL";
      finalConviction = conviction === "HIGH" ? "MEDIUM" : conviction;
      shiftTxt = "downgraded one step FAVOURABLE→NEUTRAL";
    } else if (consensus < 35 && label === "NEUTRAL") {
      finalLabel = "CAUTION";
      finalConviction = conviction === "HIGH" ? "MEDIUM" : conviction;
      shiftTxt = "downgraded one step NEUTRAL→CAUTION";
    } else if (consensus < 35 && label === "CAUTION") {
      shiftTxt = "no shift (CAUTION is never downgraded further)";
    } else if (consensus >= 75 && label === "FAVOURABLE") {
      shiftTxt = "no shift (FAVOURABLE is never upgraded further)";
    } else if (consensus >= 75) {

      shiftTxt = "no shift (weighted growth not ≥ 0 — the upgrade guard holds)";
    } else {
      shiftTxt = "no shift (score inside the 35–75 neutral band)";
    }
    thesisParts.push(
      `Investor-consensus overlay: combined fund-master score ${fmtNum1(consensus)}/100${scoredTxt} → ${shiftTxt} — bounded to a single step; the holdings-based estimate itself is unchanged.`,
    );
  }

  return { label: finalLabel, conviction: finalConviction, weightedGrowth, valuationMix, thesis: thesisParts.join(" ") };
}

export function fundRankList(
  funds: FundLite[],
  holdingsByFund: Map<string, HoldingLite[]>,
  stockMap: Map<string, StockAnalysisLite>,
  categoryMedians: Map<string, CategoryMedians>,
): Array<FundLite & { rank: number; score: number | null }> {
  const scored = funds.map((f) => {
    const holdings = holdingsByFund.get(f.schemeName) ?? [];
    const med = (f.category != null ? categoryMedians.get(f.category) : undefined) ?? { return3y: null, return5y: null };
    const r = rankMutualFund(f, holdings, stockMap, med);
    return { ...f, score: r.score };
  });
  scored.sort((a, b) => {
    if (a.score == null && b.score == null) return a.schemeName.localeCompare(b.schemeName);
    if (a.score == null) return 1;
    if (b.score == null) return -1;
    return b.score - a.score || a.schemeName.localeCompare(b.schemeName);
  });
  return scored.map((f, i) => ({ ...f, rank: i + 1 }));
}

export interface FundStats {
  total: number;
  deepCount: number;
  byCategory: Array<{ category: string | null; count: number; median3y: number | null }>;
  medianExpenseRatio: number | null;
  topFund: FundLite | null;
}

export function computeFundStats(funds: FundLite[]): FundStats {
  const deep = funds.filter((f) => f.tier === "deep");
  const byCat = new Map<string, FundLite[]>();
  for (const f of funds) {
    const k = f.category ?? "";
    byCat.set(k, [...(byCat.get(k) ?? []), f]);
  }
  const byCategory = [...byCat.entries()]
    .map(([k, list]) => ({
      category: k === "" ? null : k,
      count: list.length,
      median3y: median(list.map((f) => f.return3yCagrPct).filter((v): v is number => v != null)),
    }))
    .sort((a, b) => b.count - a.count || (a.category ?? "").localeCompare(b.category ?? ""));

  const expenses = funds.map((f) => f.expenseRatioPct).filter((v): v is number => v != null);
  const top = funds
    .filter((f) => f.fundScore != null)
    .sort((a, b) => (b.fundScore as number) - (a.fundScore as number))[0] ?? null;

  return { total: funds.length, deepCount: deep.length, byCategory, medianExpenseRatio: median(expenses), topFund: top };
}

const RISK_RANK: Record<string, number> = {
  Low: 0,
  "Low to Moderate": 1,
  "Moderately Low": 1,
  Moderate: 2,
  "Moderately High": 3,
  High: 4,
  "Very High": 5,
};
export function sortMutualFunds(funds: FundLite[], sort: FundSort, dir: "asc" | "desc"): FundLite[] {
  const mul = dir === "desc" ? -1 : 1;
  const val = (f: FundLite): number | null => {
    switch (sort) {
      case "score":
        return f.fundScore;
      case "return3y":
        return f.return3yCagrPct;
      case "return5y":
        return f.return5yCagrPct;
      case "return1y":
        return f.return1yPct;
      case "aum":
        return f.aumCr;
      case "expense":
        return f.expenseRatioPct;
      case "nav":
        return f.nav;
      case "risk":
        return f.riskLevel != null ? (RISK_RANK[f.riskLevel] ?? null) : null;
      default:
        return null;
    }
  };
  const out = [...funds];
  if (sort === "name") {
    out.sort((a, b) => (dir === "desc" ? b.schemeName.localeCompare(a.schemeName) : a.schemeName.localeCompare(b.schemeName)));
    return out;
  }
  if (sort === "house") {
    out.sort((a, b) => {
      const va = (a.fundHouse ?? "").trim();
      const vb = (b.fundHouse ?? "").trim();
      if (!va && !vb) return a.schemeName.localeCompare(b.schemeName);
      if (!va) return 1;
      if (!vb) return -1;
      return (va.localeCompare(vb, "en")) * mul || a.schemeName.localeCompare(b.schemeName);
    });
    return out;
  }
  if (sort === "inception") {

    out.sort((a, b) => {
      const ka = a.inceptionDateKey;
      const kb = b.inceptionDateKey;
      if (ka == null && kb == null) return a.schemeName.localeCompare(b.schemeName);
      if (ka == null) return 1;
      if (kb == null) return -1;
      return (ka < kb ? -1 : ka > kb ? 1 : 0) * mul || a.schemeName.localeCompare(b.schemeName);
    });
    return out;
  }
  out.sort((a, b) => {
    const va = val(a);
    const vb = val(b);
    if (va == null && vb == null) return a.schemeName.localeCompare(b.schemeName);
    if (va == null) return 1;
    if (vb == null) return -1;
    return (va - vb) * mul || a.schemeName.localeCompare(b.schemeName);
  });
  return out;
}

const NAV_MONTHS: Record<string, number> = {
  jan: 1, january: 1,
  feb: 2, february: 2,
  mar: 3, march: 3,
  apr: 4, april: 4,
  may: 5,
  jun: 6, june: 6,
  jul: 7, july: 7,
  aug: 8, august: 8,
  sep: 9, sept: 9, september: 9,
  oct: 10, october: 10,
  nov: 11, november: 11,
  dec: 12, december: 12,
};

function normalizeNavDate(raw: string): string {
  const t = raw.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(t)) return t;
  const m = t.match(/^(\d{1,2})[-/ ]([A-Za-z]+)[-/ ](\d{2,4})$/);
  if (m) {
    const mon = NAV_MONTHS[m[2].toLowerCase()];
    if (mon) {
      const year = m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3]);
      return `${year}-${String(mon).padStart(2, "0")}-${String(Number(m[1])).padStart(2, "0")}`;
    }
  }
  return t;
}

interface NavColMap {
  code: number;
  name: number;
  plan: number;
  option: number;
  nav: number;
  date: number;
}

const DEFAULT_8COL: NavColMap = { code: 0, name: 3, plan: 4, option: 5, nav: 6, date: 7 };

const cleanHeaderField = (s: string): string => s.replace(/\s+/g, " ").trim().toLowerCase();

function colMapFromHeader(fields: string[]): NavColMap | null {
  const cleaned = fields.map(cleanHeaderField);
  const find = (...needles: string[]): number => cleaned.findIndex((f) => needles.some((n) => f === n));
  const code = find("scheme code");
  const name = find("scheme name");
  const nav = find("net asset value", "nav");
  const date = find("date");
  if (code < 0 || name < 0 || nav < 0 || date < 0) return null;
  return { code, name, plan: find("plan"), option: find("option"), nav, date };
}

export function parseAmfiNavList(text: string): AmfiNavRow[] {
  if (!text) return [];
  const rows: AmfiNavRow[] = [];
  let col: NavColMap = DEFAULT_8COL;
  let fundHouse: string | null = null;

  for (const rawLine of text.replace(/\uFEFF/g, "").split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;

    if (/scheme code/i.test(line)) {
      const map = colMapFromHeader(line.split(";"));
      if (map) col = map;
      continue;
    }

    const fields = line.split(";");
    const code0 = (fields[0] ?? "").trim();

    if (!/^\d+$/.test(code0) || Number(code0) === 0) {

      if (/schemes?\s*\(|^open ended|^close ended|^interval/i.test(line)) continue;
      const house =
        fields
          .slice(1)
          .map((f) => f.trim())
          .find((f) => f.length > 0) ?? line;
      if (house.length > 1 && house.length < 120 && /[A-Za-z]/.test(house)) fundHouse = house;
      continue;
    }

    const name = (fields[col.name] ?? "").trim();
    const navRaw = (fields[col.nav] ?? "").trim();
    const nav = Number(navRaw);
    if (!name || !Number.isFinite(nav) || nav <= 0) continue;
    const dateRaw = (fields[col.date] ?? "").trim();
    if (!dateRaw) continue;

    rows.push({
      schemeCode: code0,
      schemeName: name,
      nav,
      navDate: normalizeNavDate(dateRaw),
      fundHouse,
      plan: col.plan >= 0 ? (fields[col.plan] ?? "").trim() || null : null,
      option: col.option >= 0 ? (fields[col.option] ?? "").trim() || null : null,
    });
  }
  return rows;
}

const CATEGORY_RULES: Array<{ re: RegExp; category: string }> = [
  { re: /\belss\b|tax/i, category: "ELSS" },
  { re: /large\s*(?:and|&)\s*mid\s*cap/i, category: "Large & Mid Cap" },
  { re: /large\s*cap|largecap|blue\s*chip|bluechip/i, category: "Large Cap" },
  { re: /\bmid\s*cap/i, category: "Mid Cap" },
  { re: /small\s*cap|smallcap/i, category: "Small Cap" },
  { re: /multi\s*cap|multicap/i, category: "Multi Cap" },
  { re: /flexi\s*cap|flexicap/i, category: "Flexi Cap" },
  { re: /focused/i, category: "Focused" },
  { re: /value/i, category: "Value" },
  { re: /dividend\s*yield/i, category: "Dividend Yield" },
  { re: /sectoral|thematic/i, category: "Sectoral/Thematic" },
  { re: /equity/i, category: "Equity" },
  { re: /index|\bnifty\b|sensex|\bbse\b|s&p|equal\s*weight/i, category: "Index" },
  { re: /hybrid|balanced|arbitrage|multi[ -]?asset|equity\s*savings|aggressive|conservative/i, category: "Hybrid" },
  { re: /liquid|overnight|money\s*market|treasury|\bcash\b/i, category: "Liquid" },
  { re: /debt|bond|gilt|corporate|income|credit|fixed\s*(?:term|maturity)|interval|floater|ultra\s*short|short[\s-]*term|short[\s-]*duration|\bfmp\b/i, category: "Debt" },
];

export function amfiSchemeCategory(schemeName: string, fundHouse: string | null): string {
  const text = (schemeName?.trim() || fundHouse?.trim() || "").replace(/\s+/g, " ");
  if (!text) return "Other";
  for (const rule of CATEGORY_RULES) {
    if (rule.re.test(text)) return rule.category;
  }
  return "Other";
}
