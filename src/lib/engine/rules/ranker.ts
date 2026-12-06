import type {
  CategoryPass,
  HardGateReport,
  RankerResult,
  RankerWeights,
  RuleResult,
  ScorePillar,
  StrictMode,
  CoffeeCanResult,
} from "../types";
import type { RuleEngineConfig, RankingWeightsConfig, StrictModeConfig } from "./config";

import { softBandScore } from "../math";

import { recencyWeightedAvg } from "./facts";

import type { YearlyAnchorBands } from "../yearly-anchor";

import { scoreConfidence, type ScoreConfidenceResult } from "../score-confidence";

export interface RankerFacts {
  financial: boolean;
  roceAvg10y: number | null;
  roicAvg10y: number | null;
  roeAvg10y: number | null;
  roaAvg10y: number | null;
  roePct: number | null;
  fcfPatAvg5y: number | null;
  ebitdaMarginRetention: number | null;
  debtToEquity: number | null;
  crarPct: number | null;
  nimAvg5y: number | null;
  revenueCagr5y: number | null;
  sharesCagr10y: number | null;
  pe: number | null;

  returnsSeriesPct?: {
    roce: (number | null)[];
    roic: (number | null)[];
    roe: (number | null)[];
    roa: (number | null)[];
  };

  revenueGrowthSeriesPct?: (number | null)[];
}

const RETURNS_ON_CAPITAL_RULE_IDS: readonly string[] = [
  "PR-1",
  "PR-2",
  "PR-3",
  "PR-4",
  "CA-1",
  "CA-2",
  "CA-3",
];

export function passPctExReturnsOnCapital(rules: RuleResult[]): number | null {
  const rocIds = new Set(RETURNS_ON_CAPITAL_RULE_IDS);
  let passed = 0;
  let failed = 0;
  for (const r of rules) {
    if (rocIds.has(r.ruleId)) continue;
    if (r.status === "PASS") passed++;
    else if (r.status === "FAIL") failed++;
  }
  const evaluable = passed + failed;
  return evaluable > 0 ? Math.round((passed / evaluable) * 100) : null;
}

const avg = (a: number | null, b: number | null): number | null =>
  a === null && b === null ? null : a === null ? b : b === null ? a : (a + b) / 2;

const passPctOf = (cats: CategoryPass[], key: string): number | null => {
  const c = cats.find((x) => x.key === key);
  return c ? c.passPct : null;
};

export function resolveStrictModes(
  f: RankerFacts,
  coffeeCan: CoffeeCanResult,
  cats: CategoryPass[],
  defensiveVerdict: string,
  ruleModeScorePct: number | null,
  mosConservativePct: number | null,
  pe: number | null,
  sc: StrictModeConfig
): StrictMode[] {
  const out: StrictMode[] = [];

  const gdOk = sc.defensiveRequireFullPass ? defensiveVerdict === "PASS" : defensiveVerdict === "PASS" || defensiveVerdict === "NEAR PASS";
  if (gdOk) out.push("STRICT DEFENSIVE");

  const ccOk =
    coffeeCan.status === "SAURABH MUKHERJEA PASS" &&
    (!sc.coffeeCanRequireAllYears || coffeeCan.yearsPassed === coffeeCan.yearsTested);
  if (ccOk) out.push("STRICT SAURABH MUKHERJEA");

  const returnMetric = f.financial ? f.roeAvg10y : f.roceAvg10y;
  const fcfConversion = f.fcfPatAvg5y;
  const marginStability = f.financial ? (f.nimAvg5y !== null && f.nimAvg5y >= 3 ? 1 : null) : f.ebitdaMarginRetention;
  const debtOk = f.financial
    ? f.crarPct === null || f.crarPct >= 14
    : f.debtToEquity === null || f.debtToEquity <= sc.qcMaxDebtToEquity;
  const fcfOk =
    fcfConversion === null
      ? f.financial && f.roePct !== null && f.roePct >= 15
      : fcfConversion >= sc.qcMinFcfConversion;
  const qcOk =
    returnMetric !== null && returnMetric >= sc.qcMinRocePct &&
    fcfOk &&
    f.revenueCagr5y !== null && f.revenueCagr5y >= sc.qcMinRevenueCagr5yPct &&
    debtOk &&
    marginStability !== null && marginStability >= sc.qcMinMarginStability &&
    f.sharesCagr10y !== null && f.sharesCagr10y <= sc.qcMaxDilutionPct;
  if (qcOk) out.push("QUALITY COMPOUNDER");

  const vqOk =
    ruleModeScorePct !== null && ruleModeScorePct >= sc.vqMinRuleModeScorePct &&
    pe !== null && pe > 0 && pe <= sc.vqMaxPe &&
    mosConservativePct !== null && mosConservativePct >= sc.vqMinMosConservativePct;
  if (vqOk) out.push("VALUE + QUALITY");

  return out;
}

export interface RankerInput {
  facts: RankerFacts;
  categories: CategoryPass[];
  gates: HardGateReport;
  coffeeCan: CoffeeCanResult;
  defensiveVerdict: string;
  mosBasePct: number | null;
  mosConservativePct: number | null;

  weights?: Partial<RankerWeights>;
  mode?: "RULE" | "RANKING";

  roceRoicAnchorBands?: {
    financial?: YearlyAnchorBands | null;
    industrial?: YearlyAnchorBands | null;
  } | null;

  marketRegime?: "calm" | "stressed" | null;

  reliability?: {
    stalenessMonths?: number | null;
    effectiveBreadthN?: number | null;

    priceAgeDays?: number | null;
  } | null;
}

export function buildRanker(input: RankerInput, cfg: RuleEngineConfig): RankerResult {
  const f = input.facts;
  const cats = input.categories;
  const weights: RankingWeightsConfig = { ...cfg.weights, ...(input.weights ?? {}) };
  const weightSum = Object.values(weights).reduce((s, v) => s + v, 0);
  const normalizedWeights: RankingWeightsConfig =
    weightSum > 0
      ? (Object.fromEntries(
          Object.entries(weights).map(([k, v]) => [k, (v / weightSum) * 100])
        ) as unknown as RankingWeightsConfig)
      : weights;

  const totalPassed = cats.reduce((s, c) => s + c.passed, 0);
  const totalFailed = cats.reduce((s, c) => s + c.failed, 0);
  const ruleModeScorePct = totalPassed + totalFailed > 0 ? Math.round((totalPassed / (totalPassed + totalFailed)) * 100) : null;

  const exRocPassPctOf = (key: string): number | null => {
    const c = cats.find((x) => x.key === key);
    if (!c) return null;
    if (c.passPctExReturnsOnCapital === undefined) return c.passPct;
    return c.passPctExReturnsOnCapital;
  };
  const exRocEngaged = cats.some(
    (c) =>
      (c.key === "profitability" || c.key === "competitive-advantage") &&
      c.passPctExReturnsOnCapital !== undefined
  );
  const bq = avg(exRocPassPctOf("profitability"), exRocPassPctOf("competitive-advantage"));

  const growthPass = passPctOf(cats, "growth");
  const recencyGrowthPct =
    f.revenueGrowthSeriesPct !== undefined ? recencyWeightedAvg(f.revenueGrowthSeriesPct) : null;
  const recencyGrowthLeg =
    recencyGrowthPct !== null
      ? softBandScore(recencyGrowthPct, 0, cfg.growth.minRevenueCagr10yPct, 100)
      : null;
  const growth = recencyGrowthLeg !== null ? avg(growthPass, recencyGrowthLeg) : growthPass;

  const rSeries = f.returnsSeriesPct;
  const roceRecency = rSeries?.roce !== undefined ? recencyWeightedAvg(rSeries.roce) : null;
  const roicRecency = rSeries?.roic !== undefined ? recencyWeightedAvg(rSeries.roic) : null;
  const roeRecency = rSeries?.roe !== undefined ? recencyWeightedAvg(rSeries.roe) : null;
  const roaRecency = rSeries?.roa !== undefined ? recencyWeightedAvg(rSeries.roa) : null;
  const roceVal = roceRecency ?? f.roceAvg10y;
  const roicVal = roicRecency ?? f.roicAvg10y;
  const roeVal = roeRecency ?? f.roeAvg10y;
  const roaVal = roaRecency ?? f.roaAvg10y;
  const recencyEngaged = f.financial
    ? roeRecency !== null || roaRecency !== null
    : roceRecency !== null || roicRecency !== null;

  const anchorLens = input.roceRoicAnchorBands
    ? f.financial
      ? input.roceRoicAnchorBands.financial
      : input.roceRoicAnchorBands.industrial
    : undefined;
  const anchorBands =
    anchorLens &&
    Number.isFinite(anchorLens.lower) &&
    Number.isFinite(anchorLens.upper) &&
    anchorLens.upper > anchorLens.lower
      ? anchorLens
      : null;

  const roceRoic = f.financial
    ? avg(
        softBandScore(roeVal, anchorBands ? anchorBands.lower : 8, anchorBands ? anchorBands.upper : 20, 100),
        softBandScore(roaVal, 0.5, 1.8, 100)
      )
    : avg(
        softBandScore(roceVal, anchorBands ? anchorBands.lower : 8, anchorBands ? anchorBands.upper : 25, 100),
        softBandScore(roicVal, 5, 30, 100)
      );
  const fs = passPctOf(cats, "financial-strength");
  const cash = passPctOf(cats, "cash-flow");
  const mgmt = passPctOf(cats, "management");
  const val = avg(passPctOf(cats, "valuation"), passPctOf(cats, "margin-of-safety"));

  const stressed = input.marketRegime === "stressed";
  const damp = (v: number): number => (stressed ? 50 + 0.9 * (v - 50) : v);

  const growthHow =
    recencyGrowthLeg !== null
      ? `Growth category (D) pass% averaged with a recency-weighted revenue-growth reading (recent years weigh more — 4-year half-life; banded 0→${cfg.growth.minRevenueCagr10yPct}%, the growth engine's own versioned revenue floor).`
      : "Growth category (D) pass% — 3/5/10Y CAGR rules and consistency.";
  const roceHow = (() => {
    const lens = f.financial ? "Lender lens: " : "";
    const primary = f.financial ? "ROE" : "ROCE";
    const secondary = f.financial ? "ROA" : "ROIC";
    const primaryBook = f.financial ? "8→20%" : "8→25%";
    const secondaryBook = f.financial ? "0.5→1.8%" : "5→30%";
    const primaryBand = anchorBands ? `${anchorBands.lower}→${anchorBands.upper}%` : primaryBook;
    const anchorNote = anchorBands
      ? `; the ${primary} anchors are re-centered on this year's cross-section (median ± K·MAD, n=${anchorBands.n}) instead of the book ${primaryBook}${anchorBands.basis ? ` — ${anchorBands.basis}` : ""}`
      : "";
    const recencyNote = recencyEngaged
      ? `; recent years weigh more — 4-year half-life (the plain 10-year average stands in where a per-year series is too thin)`
      : "";
    return `${lens}${recencyEngaged ? "Recency-weighted" : "10Y average"} ${primary} banded ${primaryBand} and ${secondary} banded ${secondaryBook} (soft-banded 0–100, eased edges)${anchorNote}${recencyNote}.`;
  })();

  const rawPillars: Array<{
    key: string;
    label: string;
    weightPct: number;
    value: number | null;
    how: string;
  }> = [
    {
      key: "businessQuality",
      label: "Business Quality",
      weightPct: normalizedWeights.businessQuality,
      value: bq,
      how: exRocEngaged
        ? "Average of the Profitability (E) and Competitive Advantage (H) category pass% over margins + moat traces ONLY — returns-on-capital rules (PR-1..PR-4, CA-1..CA-3) are excluded here and counted once in their own dedicated ROCE/ROIC pillar."
        : "Average of the Profitability (E) and Competitive Advantage (H) category pass% — rule results, not a curated score.",
    },
    {
      key: "growth",
      label: "Growth",
      weightPct: normalizedWeights.growth,
      value: growth,
      how: growthHow,
    },
    {
      key: "roceRoic",
      label: "ROCE / ROIC",
      weightPct: normalizedWeights.roceRoic,
      value: roceRoic,
      how: roceHow,
    },
    {
      key: "financialStrength",
      label: "Financial Strength",
      weightPct: normalizedWeights.financialStrength,
      value: fs,
      how: "Financial Strength category (B) pass%.",
    },
    {
      key: "cashFlow",
      label: "Cash Flow",
      weightPct: normalizedWeights.cashFlow,
      value: cash,
      how: "Cash Flow category (F) pass% (lenders: rules abstain where FCF is not their lens — weight redistributes automatically).",
    },
    {
      key: "management",
      label: "Management",
      weightPct: normalizedWeights.management,
      value: mgmt,
      how: "Management category (G) pass% — dilution, pledge, payout, auditor, RPT, reinvestment quality.",
    },
    {
      key: "valuation",
      label: "Valuation",
      weightPct: normalizedWeights.valuation,
      value: val,
      how: "Average of the Valuation (I) and Margin of Safety (J) category pass%.",
    },
  ];

  const pillars: ScorePillar[] = rawPillars.map((p) => {
    const v = p.value === null ? null : damp(p.value);
    return {
      key: p.key,
      label: p.label,
      weightPct: p.weightPct,
      pillarScore: v === null ? null : Math.round(v),
      contribution: v === null ? null : (p.weightPct * v) / 100,
      how: stressed
        ? `${p.how} Stressed-market regime: score damped 10% toward 50 (uncertainty widens — extreme readings are less trustworthy).`
        : p.how,
    };
  });

  const scored = pillars.filter((p) => p.pillarScore !== null && p.contribution !== null);
  const availableWeight = scored.reduce((s, p) => s + p.weightPct, 0);
  const rawScore = scored.reduce((s, p) => s + (p.contribution as number), 0);
  const longTermInvestmentScore =
    availableWeight > 0 ? Math.round((rawScore / availableWeight) * 100) : null;

  const ltsConfidence: ScoreConfidenceResult | null = input.reliability
    ? scoreConfidence({
        score: longTermInvestmentScore ?? Number.NaN,
        maxScore: 100,
        components: pillars.map((p) => ({
          score: p.pillarScore ?? 0,
          max: p.pillarScore === null ? 0 : p.weightPct,
        })),
        stalenessMonths: input.reliability.stalenessMonths ?? null,
        effectiveBreadthN: input.reliability.effectiveBreadthN ?? null,
        priceAgeDays: input.reliability.priceAgeDays ?? null,
      })
    : null;

  const strictModesPassed = resolveStrictModes(
    f,
    input.coffeeCan,
    cats,
    input.defensiveVerdict,
    ruleModeScorePct,
    input.mosConservativePct,
    f.pe,
    cfg.strictModes
  );

  const gated = input.gates.anyTriggered;
  const mode = input.mode === "RULE" ? "RULE MODE" : "RANKING MODE";

  const regimeNote = stressed
    ? " Scores are damped 10% toward 50 for the stressed market regime (uncertainty widens — extreme readings are less trustworthy)."
    : "";

  const summary = gated
    ? `GATED — ${input.gates.triggeredCount} hard gate(s) triggered. ${longTermInvestmentScore !== null ? `Weighted score ${longTermInvestmentScore}/100` : "Score not computable"} is shown for transparency but CANNOT qualify this stock as a 'best' candidate or an Exceptional Compounder. Critical failures outrank arithmetic — by construction, not by judgment.${regimeNote}`
    : `${mode}: ${longTermInvestmentScore !== null ? `Long-Term Investment Score ${longTermInvestmentScore}/100` : "score not computable (too many abstaining pillars)"}; rule-mode pass ${ruleModeScorePct !== null ? ruleModeScorePct + "%" : "n/a"}${strictModesPassed.length ? `; satisfies ${strictModesPassed.join(" + ")}` : "; satisfies no strict discipline"}. Score = weighted rule results (weights editable, defaults version-controlled); it ranks, it never hides a failing category — every category pass% stays visible next to it.${regimeNote}`;

  return {
    mode,
    strictModesPassed,
    longTermInvestmentScore,
    ruleModeScorePct,
    pillars,
    gates: input.gates,
    categoryPasses: cats,
    gated,
    summary,
    weightsUsed: normalizedWeights,

    marketRegimeUsed: stressed ? "stressed" : input.marketRegime === "calm" ? "calm" : null,

    roceRoicAnchorBandsUsed: anchorBands,

    ...(ltsConfidence !== null ? { confidence: ltsConfidence } : {}),
  };
}
