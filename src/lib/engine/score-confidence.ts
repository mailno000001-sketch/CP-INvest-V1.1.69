export const SCORE_CI_MIN_HALF_WIDTH = 3;

export const SCORE_CI_MAX_HALF_WIDTH = 40;

export const SCORE_CI_COVERAGE_PENALTY_MAX = 45;

export const SCORE_CI_FRESH_MONTHS = 12;

export const SCORE_CI_STALENESS_PER_MONTH = 0.75;

export const SCORE_CI_STALENESS_CAP = 12;

export const SCORE_CI_BREADTH_PENALTY_MAX = 10;

export const SCORE_CI_HIGH_MAX = 8;

export const SCORE_CI_MEDIUM_MAX = 18;

export const SCORE_CI_PRICE_FRESH_DAYS = 7;

export const SCORE_CI_PRICE_STALENESS_PER_DAY = 0.05;

export const SCORE_CI_PRICE_STALENESS_CAP = 6;

export interface ScoreConfidenceComponent {

  score: number;

  max: number;

  missing?: string[];
}

export interface ScoreConfidenceInput {

  score: number;

  components: ScoreConfidenceComponent[];

  maxScore?: number;

  stalenessMonths?: number | null;

  priceAgeDays?: number | null;

  effectiveBreadthN?: number | null;

  componentCount?: number | null;
}

export interface ScoreConfidenceResult {

  halfWidth: number;

  lower: number;

  upper: number;
  tier: "HIGH" | "MEDIUM" | "LOW";

  coveragePct: number | null;

  factors: string[];
}

export function stalenessPenaltyOf(stalenessMonths: number | null | undefined): number {
  if (stalenessMonths === null || stalenessMonths === undefined || !Number.isFinite(stalenessMonths)) return 0;
  if (stalenessMonths <= SCORE_CI_FRESH_MONTHS) return 0;
  return Math.min(SCORE_CI_STALENESS_CAP, (stalenessMonths - SCORE_CI_FRESH_MONTHS) * SCORE_CI_STALENESS_PER_MONTH);
}

export function priceStalenessPenaltyOf(priceAgeDays: number | null | undefined): number {
  if (priceAgeDays === null || priceAgeDays === undefined || !Number.isFinite(priceAgeDays)) return 0;
  if (priceAgeDays <= SCORE_CI_PRICE_FRESH_DAYS) return 0;
  return Math.min(SCORE_CI_PRICE_STALENESS_CAP, (priceAgeDays - SCORE_CI_PRICE_FRESH_DAYS) * SCORE_CI_PRICE_STALENESS_PER_DAY);
}

export function scoreConfidence(input: ScoreConfidenceInput): ScoreConfidenceResult | null {
  const score = Number.isFinite(input.score) ? (input.score as number) : null;
  if (score === null) return null;
  const comps = Array.isArray(input.components) ? input.components.filter((c) => c && Number.isFinite(c.max)) : [];
  if (comps.length === 0) return null;
  const designedMax = Number.isFinite(input.maxScore) ? (input.maxScore as number) : 100;
  if (!(designedMax > 0)) return null;

  const factors: string[] = [];

  const applicableMax = comps.reduce((s, c) => s + c.max, 0);
  const fullMissingShare = Math.max(0, Math.min(1, (designedMax - applicableMax) / designedMax));
  const partialMax = comps
    .filter((c) => Array.isArray(c.missing) && (c.missing as string[]).length > 0)
    .reduce((s, c) => s + c.max, 0);
  const partialMissingShare = Math.max(0, Math.min(1, partialMax / designedMax));
  const effectiveMissingShare = Math.max(0, Math.min(1, fullMissingShare + 0.5 * partialMissingShare));
  const coveragePct = Math.round((1 - fullMissingShare) * 1000) / 10;

  if (fullMissingShare > 0)
    factors.push(
      `${Math.round(fullMissingShare * 100)}% of the designed weight abstained (missing components)`
    );
  if (partialMissingShare > 0)
    factors.push(`partial evidence inside scored components (missing inputs listed on ${comps.filter((c) => Array.isArray(c.missing) && (c.missing as string[]).length > 0).length} of ${comps.length})`);

  const staleness = stalenessPenaltyOf(input.stalenessMonths);
  if (staleness > 0)
    factors.push(
      `newest input is ${Math.round((input.stalenessMonths as number) ?? 0)} months old (staleness +${Math.round(staleness * 10) / 10})`
    );

  const priceAge = priceStalenessPenaltyOf(input.priceAgeDays);
  if (priceAge > 0)
    factors.push(
      `the price the valuation legs anchor on is ${Math.round((input.priceAgeDays as number) ?? 0)} days old (price staleness +${Math.round(priceAge * 10) / 10})`
    );

  const k = Number.isFinite(input.componentCount as number) ? (input.componentCount as number) : comps.length;
  let breadthPenalty = 0;
  if (input.effectiveBreadthN !== null && input.effectiveBreadthN !== undefined && Number.isFinite(input.effectiveBreadthN) && k >= 2) {
    const share = Math.max(0, Math.min(1, (k - (input.effectiveBreadthN as number)) / k));
    breadthPenalty = SCORE_CI_BREADTH_PENALTY_MAX * share;
    if (breadthPenalty > 0)
      factors.push(
        `components are correlated — effective breadth ${Math.round((input.effectiveBreadthN as number) * 10) / 10} of ${k} independent judgments (+${Math.round(breadthPenalty * 10) / 10})`
      );
  }

  const halfWidth = Math.max(
    SCORE_CI_MIN_HALF_WIDTH,
    Math.min(
      SCORE_CI_MAX_HALF_WIDTH,
      SCORE_CI_MIN_HALF_WIDTH +
        SCORE_CI_COVERAGE_PENALTY_MAX * effectiveMissingShare +
        staleness +
        priceAge +
        breadthPenalty
    )
  );
  const tier: ScoreConfidenceResult["tier"] = halfWidth <= SCORE_CI_HIGH_MAX ? "HIGH" : halfWidth <= SCORE_CI_MEDIUM_MAX ? "MEDIUM" : "LOW";
  if (factors.length === 0) factors.push("full evidence coverage on fresh data — the interval is the estimation floor");

  return {
    halfWidth: Math.round(halfWidth * 10) / 10,
    lower: Math.max(0, Math.round((score - halfWidth) * 10) / 10),
    upper: Math.min(designedMax, Math.round((score + halfWidth) * 10) / 10),
    tier,
    coveragePct,
    factors,
  };
}

export interface PrecisionCombinedRead {

  combined: number;

  halfWidth: number;

  weights: Array<{ label: string; weight: number; score: number; halfWidth: number }>;

  excluded: string[];

  effectiveBreadthN?: number;
  note: string;
}

export const PRECISION_COMBINE_MIN_CARRYING = 2;

export interface PrecisionOverlapInput {

  avgAbsCorrelation: number | null;
}

export function combineScoresWithPrecision(
  scores: ReadonlyArray<{ label: string; score: number | null; halfWidth: number | null }>,
  overlap?: PrecisionOverlapInput | null,
): PrecisionCombinedRead | null {
  const carrying = scores.filter(
    (s) =>
      s != null &&
      typeof s.score === "number" &&
      Number.isFinite(s.score) &&
      typeof s.halfWidth === "number" &&
      Number.isFinite(s.halfWidth) &&
      s.halfWidth > 0,
  );
  const excluded = scores.filter((s) => s != null && !carrying.includes(s)).map((s) => s.label);
  if (carrying.length < PRECISION_COMBINE_MIN_CARRYING) return null;

  const inv = carrying.map((s) => 1 / ((s.halfWidth as number) ** 2));
  const invSum = inv.reduce((a, b) => a + b, 0);
  const weights = carrying.map((s, i) => ({
    label: s.label,
    weight: inv[i]! / invSum,
    score: s.score as number,
    halfWidth: s.halfWidth as number,
  }));
  const combined = weights.reduce((a, w) => a + w.weight * w.score, 0);

  const rho =
    overlap != null &&
    typeof overlap.avgAbsCorrelation === "number" &&
    Number.isFinite(overlap.avgAbsCorrelation) &&
    overlap.avgAbsCorrelation >= 0 &&
    overlap.avgAbsCorrelation < 1
      ? (overlap.avgAbsCorrelation as number)
      : null;
  let combinedHW: number;
  let breadthN: number | undefined;
  let overlapNote = "";
  if (rho !== null) {
    let varSum = 0;
    for (let i = 0; i < weights.length; i++) {
      const wi = weights[i]!.weight;
      const hi = weights[i]!.halfWidth;
      varSum += wi * wi * hi * hi;
      for (let j = i + 1; j < weights.length; j++) {
        const wj = weights[j]!.weight;
        const hj = weights[j]!.halfWidth;
        varSum += 2 * rho * wi * wj * hi * hj;
      }
    }
    combinedHW = Math.sqrt(varSum);
    breadthN = carrying.length / (1 + (carrying.length - 1) * rho);
    overlapNote = ` · measured overlap ρ̄=${Math.round(rho * 100) / 100} priced — the instruments are correlated (effective breadth ${Math.round(breadthN * 10) / 10} of ${carrying.length}), so the interval is the equicorrelated aggregate, never the independence flattery`;
  } else {

    combinedHW = Math.sqrt(1 / invSum);
  }
  combinedHW = Math.max(combinedHW, 0.5 * Math.min(...carrying.map((s) => s.halfWidth as number)));
  const read: PrecisionCombinedRead = {
    combined: Math.round(combined * 10) / 10,
    halfWidth: Math.round(combinedHW * 10) / 10,
    weights: weights.map((w) => ({ ...w, weight: Math.round(w.weight * 1000) / 1000 })),
    excluded,
    note: `the precision-weighted composite of ${carrying.length} interval-carrying scores — inverse-variance weights (${weights
      .map((w) => `${w.label} ${Math.round(w.weight * 1000) / 10}% (±${w.halfWidth.toFixed(1)})`)
      .join(" · ")})${excluded.length > 0 ? `; EXCLUDED (no measured interval): ${excluded.join(", ")}` : ""} — the tighter instrument counts more, the ranges are never thrown away${overlapNote}`,
  };
  if (breadthN !== undefined) read.effectiveBreadthN = Math.round(breadthN * 10) / 10;
  return read;
}
