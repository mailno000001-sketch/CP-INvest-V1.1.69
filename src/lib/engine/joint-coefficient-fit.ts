import {
  ridgeBeta,
  RIDGE_LAMBDA_GRID,
  LEARN_MIN_SAMPLES,
  LEARNED_WEIGHT_MIN,
  LEARNED_WEIGHT_MAX,
  weightForFactor,
  choleskyLower,
  solveSpd,
  type RidgeLearnRow,
} from "./self-learning-weights";
import { BH_DEFAULT_Q, benjaminiHochberg, twoSidedPValueFromT } from "./signal-statistics";
import { clamp } from "./math";

export interface JointFactorOutcome {
  factor: string;

  slope: number;

  se: number;
  tStat: number;

  weight: number;

  capped: boolean;

  fdrVerdict: string;

  samples: number;
}

export interface JointCoefficientFitResult {

  version: number;

  weights: Record<string, number>;

  lambda: number;
  gcv: number;

  interceptPct: number;

  n: number;
  perFactor: JointFactorOutcome[];

  summary: string;
}

export const JOINT_COEFFICIENT_SHRINK_K = 20;

export function fitJointCoefficients(
  rows: RidgeLearnRow[],
  currentWeights?: Record<string, number>,
): JointCoefficientFitResult | null {
  const safeRows = (Array.isArray(rows) ? rows : []).filter(
    (r) => r !== null && typeof r === "object" && typeof r.realizedExcessPct === "number" && Number.isFinite(r.realizedExcessPct),
  );
  const contributionsOf = (r: RidgeLearnRow): Record<string, number> =>
    r.factorContributions !== null && typeof r.factorContributions === "object"
      ? (r.factorContributions as Record<string, number>)
      : {};

  const order: string[] = [];
  const seen = new Set<string>();
  const countOf = new Map<string, number>();
  for (const r of safeRows) {
    for (const [key, value] of Object.entries(contributionsOf(r))) {
      if (typeof value !== "number" || !Number.isFinite(value)) continue;
      if (!seen.has(key)) {
        seen.add(key);
        order.push(key);
      }
      countOf.set(key, (countOf.get(key) ?? 0) + 1);
    }
  }

  const candidates = order.filter((f) => (countOf.get(f) ?? 0) >= LEARN_MIN_SAMPLES);
  const belowFloor = order.filter((f) => (countOf.get(f) ?? 0) < LEARN_MIN_SAMPLES);
  if (candidates.length === 0) return null;

  const usable = safeRows.filter((r) => {
    const c = contributionsOf(r);
    return candidates.every((f) => typeof c[f] === "number" && Number.isFinite(c[f]));
  });
  const n = usable.length;
  if (n < LEARN_MIN_SAMPLES) return null;

  const colMean: number[] = [];
  const colSd: number[] = [];
  for (let j = 0; j < candidates.length; j++) {
    const column = usable.map((r) => contributionsOf(r)[candidates[j]!]!);
    const m = column.reduce((s, v) => s + v, 0) / n;
    colMean.push(m);
    colSd.push(Math.sqrt(column.reduce((s, v) => s + (v - m) * (v - m), 0) / n));
  }
  const zeroVar = candidates.filter((f, j) => colSd[j]! <= 0);
  const modelIdx = candidates.map((f, j) => ({ f, j })).filter(({ j }) => colSd[j]! > 0);
  if (modelIdx.length === 0) return null;
  const yRaw = usable.map((r) => r.realizedExcessPct);
  const yMean = yRaw.reduce((s, v) => s + v, 0) / n;
  const ySd = Math.sqrt(yRaw.reduce((s, v) => s + (v - yMean) * (v - yMean), 0) / n);
  if (!(ySd > 0)) return null;

  const X: number[][] = usable.map((r) => modelIdx.map(({ j }) => contributionsOf(r)[candidates[j]!]! - colMean[j]!));
  const y: number[] = yRaw.map((v) => v - yMean);
  const k = modelIdx.length;

  const G: number[][] = Array.from({ length: k }, () => new Array<number>(k).fill(0));
  for (let i = 0; i < k; i++) {
    for (let j = i; j < k; j++) {
      let s = 0;
      for (let r = 0; r < n; r++) s += X[r]![i]! * X[r]![j]!;
      G[i]![j] = s;
      G[j]![i] = s;
    }
  }

  let bestLambda: number = RIDGE_LAMBDA_GRID[0];
  let bestGcv = Infinity;
  let bestBeta: number[] | null = null;
  let bestRss = 0;
  let bestTrH = 0;
  for (const lambda of RIDGE_LAMBDA_GRID) {
    const beta = ridgeBeta(X, y, lambda);
    if (beta === null) continue;
    let rss = 0;
    for (let r = 0; r < n; r++) {
      let pred = 0;
      for (let j = 0; j < k; j++) pred += X[r]![j]! * beta[j]!;
      const resid = y[r]! - pred;
      rss += resid * resid;
    }

    const S: number[][] = G.map((row, i) => row.map((v, j) => v + (i === j ? lambda : 0)));
    const L = choleskyLower(S);
    if (L === null) continue;
    let trH = 0;
    for (let i = 0; i < k; i++) {
      const e = new Array<number>(k).fill(0);
      e[i] = 1;
      const aCol = solveSpd(L, e);
      for (let j = 0; j < k; j++) trH += aCol[j]! * G[j]![i]!;
    }
    const denom = n - trH;
    if (!(denom > 0)) continue;
    const gcv = (n * rss) / (denom * denom);
    if (gcv < bestGcv) {
      bestGcv = gcv;
      bestLambda = lambda;
      bestBeta = beta;
      bestRss = rss;
      bestTrH = trH;
    }
  }
  if (bestBeta === null) return null;

  let intercept = yMean;
  for (let i = 0; i < k; i++) intercept -= bestBeta[i]! * colMean[modelIdx[i]!.j]!;

  const sigma2 = bestRss / (n - bestTrH);
  const S: number[][] = G.map((row, i) => row.map((v, j) => v + (i === j ? bestLambda : 0)));
  const L = choleskyLower(S);
  if (L === null) return null;
  const A: number[][] = Array.from({ length: k }, () => new Array<number>(k).fill(0));
  for (let i = 0; i < k; i++) {
    const e = new Array<number>(k).fill(0);
    e[i] = 1;
    const col = solveSpd(L, e);
    for (let j = 0; j < k; j++) A[j]![i] = col[j]!;
  }
  const varDiag: number[] = new Array<number>(k).fill(0);
  for (let i = 0; i < k; i++) {
    let s = 0;
    for (let p = 0; p < k; p++) {
      for (let q = 0; q < k; q++) s += A[i]![p]! * G[p]![q]! * A[q]![i]!;
    }
    varDiag[i] = sigma2 * s;
  }

  const tStats: number[] = [];
  const pValues: Array<number | null> = [];
  for (let i = 0; i < k; i++) {
    const se = Math.sqrt(Math.max(0, varDiag[i]!));
    if (se > 0) {
      const t = bestBeta[i]! / se;
      tStats.push(t);
      pValues.push(twoSidedPValueFromT(t));
    } else {
      const deterministic = Math.abs(bestBeta[i]!) > 0;
      tStats.push(deterministic ? Infinity : 0);
      pValues.push(deterministic ? 0 : null);
    }
  }
  const bh = benjaminiHochberg({ pValues, q: BH_DEFAULT_Q });
  const survives = new Map<string, boolean>();
  modelIdx.forEach((m, i) => survives.set(m.f, bh !== null && bh.rejected[i] === true));

  const shrink = n / (n + JOINT_COEFFICIENT_SHRINK_K);
  const weights: Record<string, number> = { ...(currentWeights ?? {}) };
  const perFactor: JointFactorOutcome[] = [];
  let cappedCount = 0;
  let survivedCount = 0;
  let blockedCount = 0;
  for (const m of modelIdx) {
    const i = modelIdx.indexOf(m);
    const slope = bestBeta[i]!;
    const se = Math.sqrt(Math.max(0, varDiag[i]!));
    const current = weightForFactor(currentWeights, m.f);
    let verdict: string;
    let weight = current;
    let capped = false;
    if (survives.get(m.f) === true) {
      verdict = "SURVIVES";
      survivedCount++;
      const shrunkSlope = 1 + (slope - 1) * shrink;
      const unclamped = shrunkSlope;
      weight = clamp(unclamped, LEARNED_WEIGHT_MIN, LEARNED_WEIGHT_MAX);
      capped = Math.abs(weight - unclamped) > 1e-12;
      if (capped) cappedCount++;
    } else {
      verdict = "NOT SIGNIFICANT";
      blockedCount++;
    }
    weights[m.f] = weight;
    perFactor.push({
      factor: m.f,
      slope,
      se,
      tStat: tStats[i]!,
      weight,
      capped,
      fdrVerdict: verdict,
      samples: countOf.get(m.f) ?? 0,
    });
  }

  for (const f of zeroVar) {
    perFactor.push({
      factor: f,
      slope: 0,
      se: 0,
      tStat: 0,
      weight: weightForFactor(currentWeights, f),
      capped: false,
      fdrVerdict: "ZERO VARIANCE — NO SLOPE",
      samples: countOf.get(f) ?? 0,
    });
  }

  const parts: string[] = [
    `joint coefficient fit (plan 4.1): ${modelIdx.length} factor${modelIdx.length === 1 ? "" : "s"} fitted jointly on ${n} matured complete-case rows — λ = ${bestLambda} by GCV over [${RIDGE_LAMBDA_GRID.join(", ")}] (GCV ${Math.round(bestGcv * 1e6) / 1e6})`,
    `slopes are in the contributions' OWN units (β = 1 means the hand-set coefficient was exactly right; β = 0.6 means each point of contribution delivered 0.6 points of realized excess), shrunk toward 1 by n/(n+${JOINT_COEFFICIENT_SHRINK_K}) = ${Math.round(shrink * 1000) / 1000} (the hand-set prior keeps the floor)`,
    `intercept ${Math.round(intercept * 100) / 100}%/yr — the market-wide level the factors do not explain; REPORTED ONLY, never applied (cross-sectional centering owns the level, plan 4.2 — applying it here too would double-count the ledger)`,
    `FDR gate (Benjamini–Hochberg q=${BH_DEFAULT_Q}): ${survivedCount} survived, ${blockedCount} blocked as NOT SIGNIFICANT — a coefficient that cannot prove itself keeps the hand-set number`,
  ];
  if (cappedCount > 0) parts.push(`${cappedCount} weight${cappedCount === 1 ? "" : "s"} hit the [${LEARNED_WEIGHT_MIN}, ${LEARNED_WEIGHT_MAX}] band`);
  if (zeroVar.length > 0) parts.push(`${zeroVar.length} constant factor${zeroVar.length === 1 ? " was" : "s were"} measured but carried no slope (weight unchanged, listed honestly)`);
  if (belowFloor.length > 0) parts.push(`${belowFloor.length} factor${belowFloor.length === 1 ? "" : "s"} below the ${LEARN_MIN_SAMPLES}-sample honesty floor kept their weight${belowFloor.length === 1 ? "" : "s"}`);

  return {
    version: 1,
    weights,
    lambda: bestLambda,
    gcv: bestGcv,
    interceptPct: intercept,
    n,
    perFactor,
    summary: parts.join(" — "),
  };
}

import { selfCheckRow, type GoalSelfCheck } from "./goal-math";

export function jointCoefficientSelfTest(): { checks: GoalSelfCheck[]; allPass: boolean; passed: number; failed: number } {
  const checks: GoalSelfCheck[] = [];
  const c = selfCheckRow;

  const rowsOf = (m: number) =>
    Array.from({ length: 12 }, (_, i) => ({
      factorContributions: { "Test factor": i + 1 },
      realizedExcessPct: m * (i + 1),
    }));

  const fit2 = fitJointCoefficients(rowsOf(2));
  checks.push(c("joint-slope-2x", "β = 2·143/143.1 = 1.998604 (the with-intercept ridge on centered data)", "12 rows, y = 2x", 1.9986038, fit2 === null ? -1 : fit2.perFactor[0]?.slope ?? -1, 0.0001));
  checks.push(c("joint-lambda-2x", "GCV picks the smallest grid λ for an exact fit", "12 rows, y = 2x", 0.1, fit2 === null ? -1 : fit2.lambda, 0.0001));

  checks.push(c("joint-weight-band", "shrunk 1.3745 stays inside the OD4 [0.5, 1.5] band (no clamp)", "12 rows, y = 2x", 1.3744764, fit2 === null ? -1 : fit2.perFactor[0]?.weight ?? -1, 0.0001));

  const fit5 = fitJointCoefficients(rowsOf(5));
  checks.push(c("joint-weight-capped", "shrunk 2.4987 → the [0.5, 1.5] OD4 band bites at 1.5", "12 rows, y = 5x", 1.5, fit5 === null ? -1 : fit5.perFactor[0]?.weight ?? -1, 0.0001));
  checks.push(c("joint-cap-flagged", "the capped flag is set (never silent)", "12 rows, y = 5x", 1, fit5 !== null && fit5.perFactor[0]?.capped === true ? 1 : 0, 0.001));

  checks.push(c("joint-deterministic-survives", "SE = 0, slope ≠ 0 → SURVIVES (the deterministic-edge precedent)", "12 rows, y = 2x", 1, fit2 !== null && fit2.perFactor[0]?.fdrVerdict === "SURVIVES" ? 1 : 0, 0.001));

  const fit08 = fitJointCoefficients(rowsOf(0.8));
  checks.push(c("joint-slope-0-8x", "β = 0.8·143/143.1 = 0.799441", "12 rows, y = 0.8x", 0.799441, fit08 === null ? -1 : fit08.perFactor[0]?.slope ?? -1, 0.0001));
  checks.push(c("joint-weight-uncapped", "shrunk 1 − 0.200559×0.375 = 0.924790 — the exact pin", "12 rows, y = 0.8x", 0.9247904, fit08 === null ? -1 : fit08.perFactor[0]?.weight ?? -1, 0.0001));

  const rowsShift = Array.from({ length: 12 }, (_, i) => ({
    factorContributions: { "Test factor": i + 1 },
    realizedExcessPct: 5 + (i + 1),
  }));
  const fitShift = fitJointCoefficients(rowsShift);
  checks.push(c("joint-intercept-reported", "α = 5 + 6.5×(1−143/143.1) = 5.004542 (the recovered level)", "12 rows, y = 5 + x", 5.0045423, fitShift === null ? -1 : fitShift.interceptPct, 0.0001));
  checks.push(c("joint-intercept-not-a-weight", "the intercept never becomes a factor weight (the level is 4.2's job)", "the weights keys", 1, fitShift !== null && !("INTERCEPT" in fitShift.weights) && Object.keys(fitShift.weights).length === 1 ? 1 : 0, 0.001));

  const thinRows = Array.from({ length: 9 }, (_, i) => ({
    factorContributions: { "Test factor": i + 1 },
    realizedExcessPct: 2 * (i + 1),
  }));
  checks.push(c("joint-floor-null", "9 rows < 10 → null (never a noise-shaped fit)", "9 rows", null, fitJointCoefficients(thinRows) === null ? null : -1));

  const mixed = [
    ...rowsOf(2),
    { factorContributions: { "Thin factor": 3 }, realizedExcessPct: 1 },
  ];
  const fitMixed = fitJointCoefficients(mixed);
  checks.push(c("joint-thin-factor-kept", "a 1-row factor never enters the design — its weight is untouched", "13 rows", 1, fitMixed !== null && fitMixed.weights["Thin factor"] === undefined ? 1 : 0, 0.001));

  const constRows = Array.from({ length: 12 }, (_, i) => ({
    factorContributions: { "Test factor": i + 1, "Constant factor": 7 },
    realizedExcessPct: 2 * (i + 1),
  }));
  const fitConst = fitJointCoefficients(constRows);
  const constOutcome = fitConst?.perFactor.find((f) => f.factor === "Constant factor");
  checks.push(c("joint-constant-no-slope", "a constant column → ZERO VARIANCE — NO SLOPE (listed, weight 1)", "12 rows", 1, constOutcome != null && constOutcome.fdrVerdict === "ZERO VARIANCE — NO SLOPE" && constOutcome.weight === 1 ? 1 : 0, 0.001));

  const passed = checks.filter((x) => x.pass).length;
  return { checks, allPass: passed === checks.length, passed, failed: checks.length - passed };
}
