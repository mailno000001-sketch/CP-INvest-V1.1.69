import { jacobiEigenvalues } from "./factor-correlation";

export interface RebalancingBonusAsset {

  name: string;

  annualVolPct: number;

  weightPct: number;
}

export interface RebalancingBonus {

  expectedAnnualBonusPct: number;

  bonusBps: number;

  herfindahlEffectiveN: number;

  perAssetContribution: Array<{ name: string; bonusPct: number }>;

  note: string;
}

export const RB_WEIGHT_SUM_TOL = 1;

export const RB_CORR_TOL = 1e-10;

export const RB_PSD_TOL = 1e-8;

export function rebalancingBonus(
  assets: Array<{ name: string; annualVolPct: number; weightPct: number }>,
  correlations: number[][],
): RebalancingBonus | null {
  if (!Array.isArray(assets) || assets.length < 2) return null;
  const n = assets.length;
  if (!Array.isArray(correlations) || correlations.length !== n) return null;

  const names: string[] = [];
  const vols: number[] = [];
  const weights: number[] = [];
  let weightSum = 0;
  let hasNegativeWeight = false;
  for (const asset of assets) {
    if (asset == null || typeof asset !== "object") return null;
    if (typeof asset.name !== "string" || asset.name.length === 0) return null;
    if (typeof asset.annualVolPct !== "number" || !Number.isFinite(asset.annualVolPct) || asset.annualVolPct <= 0) return null;
    if (typeof asset.weightPct !== "number" || !Number.isFinite(asset.weightPct)) return null;
    names.push(asset.name);
    vols.push(asset.annualVolPct / 100);
    weights.push(asset.weightPct / 100);
    weightSum += asset.weightPct;
    if (asset.weightPct < 0) hasNegativeWeight = true;
  }
  if (Math.abs(weightSum - 100) > RB_WEIGHT_SUM_TOL) return null;

  for (let i = 0; i < n; i++) {
    const row = correlations[i]!;
    if (!Array.isArray(row) || row.length !== n) return null;
    for (let j = 0; j < n; j++) {
      const v = row[j]!;
      if (typeof v !== "number" || !Number.isFinite(v)) return null;
      if (i === j) {
        if (Math.abs(v - 1) > RB_CORR_TOL) return null;
      } else if (Math.abs(v) >= 1) {
        return null;
      }
    }
  }
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      if (Math.abs(correlations[i]![j]! - correlations[j]![i]!) > RB_CORR_TOL) return null;
    }
  }

  const sigma: number[][] = [];
  for (let i = 0; i < n; i++) {
    const row: number[] = [];
    for (let j = 0; j < n; j++) row.push(vols[i]! * vols[j]! * correlations[i]![j]!);
    sigma.push(row);
  }

  const eigenvalues = jacobiEigenvalues(sigma);
  for (const l of eigenvalues) {
    if (l < -RB_PSD_TOL * Math.max(1, n)) return null;
  }

  let weightedVarianceDrain = 0;
  for (let i = 0; i < n; i++) weightedVarianceDrain += weights[i]! * vols[i]! * vols[i]!;
  let portfolioVariance = 0;
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) portfolioVariance += weights[i]! * sigma[i]![j]! * weights[j]!;
  }
  const bonusDecimal = 0.5 * (weightedVarianceDrain - portfolioVariance);
  const expectedAnnualBonusPct = bonusDecimal * 100;
  const bonusBps = expectedAnnualBonusPct * 100;

  let sumWSq = 0;
  for (const w of weights) sumWSq += w * w;
  const herfindahlEffectiveN = 1 / sumWSq;

  const perAssetContribution: Array<{ name: string; bonusPct: number }> = [];
  for (let i = 0; i < n; i++) {
    let coMovedVol = 0;
    for (let j = 0; j < n; j++) coMovedVol += weights[j]! * correlations[i]![j]! * vols[j]!;
    perAssetContribution.push({ name: names[i]!, bonusPct: 0.5 * weights[i]! * vols[i]! * (vols[i]! - coMovedVol) * 100 });
  }

  const note =
    `Rebalancing bonus (the diversification return): ` +
    `½·(Σᵢwᵢσᵢ² − wᵀΣw) = ½·(${weightedVarianceDrain.toFixed(6)} − ${portfolioVariance.toFixed(6)}) = ${expectedAnnualBonusPct.toFixed(4)}%/yr ` +
    `(${bonusBps.toFixed(1)} bps) for ${n} sleeves at Herfindahl effective N = ${herfindahlEffectiveN.toFixed(3)}. ` +
    `The rebalanced book compounds this ABOVE the weighted average of its parts' log growths — harvested variance, not alpha; ` +
    `it is zero only if everything moves as one.` +
    (hasNegativeWeight
      ? ` LONG-ONLY CAVEAT: this book contains a negative weight — the ≥ 0 guarantee (the weighted pairwise-divergence identity) holds for long-only books; read this number as an algebraic difference, not a floor.`
      : ``);

  return { expectedAnnualBonusPct, bonusBps, herfindahlEffectiveN, perAssetContribution, note };
}
