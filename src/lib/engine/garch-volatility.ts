import { mean } from "./math";

import { choleskyLower, solveSpd } from "./self-learning-weights";

export const GARCH_MIN_OBS = 60;

export const GARCH_EWMA_FALLBACK_MIN_OBS = 30;

export const GARCH_ANNUALIZATION_DAYS = 252;

const GARCH_ALPHA_GRID: readonly number[] = [0.05, 0.1, 0.15, 0.2, 0.25];

const GARCH_BETA_GRID: readonly number[] = [0.55, 0.6, 0.65, 0.7, 0.75, 0.8, 0.85, 0.9];

const GARCH_PERSISTENCE_CAP = 0.995;

const GARCH_EWMA_LAMBDA = 0.94;

export interface GarchFit {

  omega: number;

  alpha: number;

  beta: number;

  persistence: number;

  longRunVolPct: number;

  nextVolPct: number;

  converged: boolean;

  method: "garch11" | "ewma-fallback";

  nObs: number;
}

function finiteSeries(values: Array<number | null | undefined>): number[] {
  return (values ?? []).filter((x): x is number => typeof x === "number" && Number.isFinite(x));
}

export function fitGarch11(dailyReturnsPct: Array<number | null | undefined>): GarchFit | null {
  const r = finiteSeries(dailyReturnsPct);
  const n = r.length;
  if (n < GARCH_EWMA_FALLBACK_MIN_OBS) return null;

  const s2hat = mean(r.map((x) => x * x));
  if (s2hat === null || s2hat <= 0) return null;

  const annualize = Math.sqrt(GARCH_ANNUALIZATION_DAYS);
  const longRunVolPct = Math.sqrt(s2hat) * annualize;

  if (n < GARCH_MIN_OBS) {

    let s2 = s2hat;
    for (const x of r) s2 = GARCH_EWMA_LAMBDA * s2 + (1 - GARCH_EWMA_LAMBDA) * x * x;
    return {
      omega: 0,
      alpha: 1 - GARCH_EWMA_LAMBDA,
      beta: GARCH_EWMA_LAMBDA,
      persistence: 1,
      longRunVolPct,
      nextVolPct: Math.sqrt(s2) * annualize,
      converged: true,
      method: "ewma-fallback",
      nObs: n,
    };
  }

  let bestAlpha: number | null = null;
  let bestBeta: number | null = null;
  let bestQml = -Infinity;
  for (const alpha of GARCH_ALPHA_GRID) {
    for (const beta of GARCH_BETA_GRID) {
      if (alpha + beta >= GARCH_PERSISTENCE_CAP) continue;
      const omega = s2hat * (1 - alpha - beta);

      let s2 = s2hat;
      let qml = -Math.log(s2) - (r[0] * r[0]) / s2;
      for (let t = 1; t < n; t++) {
        s2 = omega + alpha * r[t - 1] * r[t - 1] + beta * s2;
        qml += -Math.log(s2) - (r[t] * r[t]) / s2;
      }

      if (qml > bestQml) {
        bestQml = qml;
        bestAlpha = alpha;
        bestBeta = beta;
      }
    }
  }

  if (bestAlpha === null || bestBeta === null) return null;

  const omega = s2hat * (1 - bestAlpha - bestBeta);
  const lastR2 = r[n - 1] * r[n - 1];

  const nextVar = omega + bestAlpha * lastR2 + bestBeta * s2hat;

  return {
    omega,
    alpha: bestAlpha,
    beta: bestBeta,
    persistence: bestAlpha + bestBeta,
    longRunVolPct,
    nextVolPct: Math.sqrt(nextVar) * annualize,
    converged: true,
    method: "garch11",
    nObs: n,
  };
}

export function garchForecastVolPct(dailyReturnsPct: Array<number | null | undefined>): GarchFit | null {
  return fitGarch11(dailyReturnsPct);
}

export const GJR_MIN_OBS = 120;

const GJR_GAMMA_GRID: readonly number[] = [0, 0.05, 0.1, 0.15, 0.2];

const GJR_SES_STEP = 1e-3;

export interface GjrGarchFit {

  omega: number;

  alpha: number;

  gamma: number;

  beta: number;

  persistence: number;

  longRunVolPct: number;

  nextVolPct: number;

  standardErrors: { alpha: number | null; gamma: number | null; beta: number | null };

  converged: boolean;

  method: "gjr-garch11";

  nObs: number;
}

function gjrQml(
  r: readonly number[],
  s2hat: number,
  alpha: number,
  gamma: number,
  beta: number,
): number {
  const omega = s2hat * (1 - alpha - gamma / 2 - beta);
  let s2 = s2hat;
  let qml = -Math.log(s2) - (r[0]! * r[0]!) / s2;
  for (let t = 1; t < r.length; t++) {
    const prev = r[t - 1]!;
    const effAlpha = prev < 0 ? alpha + gamma : alpha;
    s2 = omega + effAlpha * prev * prev + beta * s2;
    if (!(s2 > 0)) return -Infinity;
    qml += -Math.log(s2) - (r[t]! * r[t]!) / s2;
  }
  return qml;
}

export function fitGjrGarch11(dailyReturnsPct: Array<number | null | undefined>): GjrGarchFit | null {
  const r = finiteSeries(dailyReturnsPct);
  const n = r.length;
  if (n < GJR_MIN_OBS) return null;

  const s2hat = mean(r.map((x) => x * x));
  if (s2hat === null || s2hat <= 0) return null;
  const annualize = Math.sqrt(GARCH_ANNUALIZATION_DAYS);
  const longRunVolPct = Math.sqrt(s2hat) * annualize;

  let best: { alpha: number; gamma: number; beta: number } | null = null;
  let bestQml = -Infinity;
  for (const alpha of GARCH_ALPHA_GRID) {
    for (const gamma of GJR_GAMMA_GRID) {
      for (const beta of GARCH_BETA_GRID) {

        if (alpha + gamma / 2 + beta >= GARCH_PERSISTENCE_CAP) continue;
        const qml = gjrQml(r, s2hat, alpha, gamma, beta);
        if (qml > bestQml) {
          bestQml = qml;
          best = { alpha, gamma, beta };
        }
      }
    }
  }
  if (best === null) return null;

  const { alpha, gamma, beta } = best;
  const omega = s2hat * (1 - alpha - gamma / 2 - beta);
  const lastR = r[n - 1]!;
  const nextVar = omega + (lastR < 0 ? alpha + gamma : alpha) * lastR * lastR + beta * s2hat;

  const ses = { alpha: null, gamma: null, beta: null } as { alpha: number | null; gamma: number | null; beta: number | null };
  {
    const h = GJR_SES_STEP;
    const k = 3;

    const qmlAt = (da: number, dg: number, db: number): number =>
      gjrQml(r, s2hat, alpha + da, gamma + dg, beta + db);

    const deltaVec = (i: number, si: number, j: number, sj: number): [number, number, number] => {
      const d: [number, number, number] = [0, 0, 0];
      d[i]! += si;
      if (j >= 0) d[j]! += sj;
      return d;
    };
    const H: number[][] = Array.from({ length: k }, () => new Array<number>(k).fill(0));
    let ok = true;
    for (let i = 0; i < k && ok; i++) {
      for (let j = i; j < k && ok; j++) {
        let second: number;
        if (i === j) {
          const dp = deltaVec(i, h, -1, 0);
          const dm = deltaVec(i, -h, -1, 0);
          const base = qmlAt(0, 0, 0);
          second = (qmlAt(dp[0]!, dp[1]!, dp[2]!) - 2 * base + qmlAt(dm[0]!, dm[1]!, dm[2]!)) / (h * h);
        } else {
          const pp = deltaVec(i, h, j, h);
          const pm = deltaVec(i, h, j, -h);
          const mp = deltaVec(i, -h, j, h);
          const mm = deltaVec(i, -h, j, -h);
          const f = (d: [number, number, number]): number => qmlAt(d[0]!, d[1]!, d[2]!);
          second = (f(pp) - f(pm) - f(mp) + f(mm)) / (4 * h * h);
        }
        if (!Number.isFinite(second)) {
          ok = false;
          break;
        }
        H[i]![j] = -second;
        H[j]![i] = -second;
      }
    }
    if (ok) {
      const L = choleskyLower(H);
      if (L !== null) {

        for (let i = 0; i < k; i++) {
          const e = [0, 0, 0].map((_, j) => (j === i ? 1 : 0));
          const col = solveSpd(L, e);
          const v = col[i]!;
          ses[i === 0 ? "alpha" : i === 1 ? "gamma" : "beta"] = v > 0 ? Math.sqrt(v) : null;
        }
      }
    }
  }

  return {
    omega,
    alpha,
    gamma,
    beta,
    persistence: alpha + gamma / 2 + beta,
    longRunVolPct,
    nextVolPct: Math.sqrt(nextVar) * annualize,
    standardErrors: ses,
    converged: true,
    method: "gjr-garch11",
    nObs: n,
  };
}
