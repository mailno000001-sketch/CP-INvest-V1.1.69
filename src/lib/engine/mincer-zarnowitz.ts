import { linregTrend, mean } from "./math";

export interface MzRow {
  forecastPct: number | null;
  realizedPct: number | null;
}

export interface MincerZarnowitzResult {
  n: number;
  alpha: number;
  beta: number;
  alphaSe: number;
  betaSe: number;
  alphaT: number;
  betaT: number;
  waldStat: number;
  jointP: number;
  r2: number;
  meanError: number;
  verdict: "UNBIASED" | "BIASED" | "INSUFFICIENT";
  factors: string[];
}

export const MZ_MIN_SAMPLES = 20;

const MZ_ALPHA = 0.05;

const MZ_EXACT_FIT_REL_TOL = 1e-9;

function fin(x: number | null | undefined): number | null {
  return typeof x === "number" && Number.isFinite(x) ? x : null;
}

const dp4 = (x: number): string => (Math.round(x * 1e4) / 1e4).toFixed(4);

const pDisplay = (p: number): string => (p > 0 && p < 1e-4 ? p.toExponential(2) : dp4(p));

export function mincerZarnowitz(rows: MzRow[], maxLag?: number): MincerZarnowitzResult | null {

  const safe = Array.isArray(rows) ? rows : [];
  const f: number[] = [];
  const y: number[] = [];
  let dropped = 0;
  for (const r of safe) {
    if (r == null) {
      dropped += 1;
      continue;
    }
    const fi = fin(r.forecastPct);
    const yi = fin(r.realizedPct);
    if (fi === null || yi === null) {
      dropped += 1;
      continue;
    }
    f.push(fi);
    y.push(yi);
  }
  const n = f.length;
  if (n < MZ_MIN_SAMPLES) return null;

  let L: number;
  if (maxLag === undefined) {
    L = Math.max(1, Math.floor(4 * Math.pow(n / 100, 2 / 9)));
  } else {
    if (!Number.isFinite(maxLag) || maxLag < 1) return null;
    L = Math.floor(maxLag);
  }
  L = Math.min(L, n - 1);

  const fit = linregTrend(f.map((fi, i) => ({ x: fi, y: y[i] })));
  if (fit === null) return null;
  const alpha = fit.intercept;
  const beta = fit.slope;
  const r2 = fit.r2;

  const meanErrorOrNull = mean(f.map((fi, i) => y[i] - fi));
  if (meanErrorOrNull === null) return null;
  const meanError = meanErrorOrNull;

  const resid = new Array<number>(n);
  let maxAbsResid = 0;
  let scale = 1;
  for (let t = 0; t < n; t++) {
    resid[t] = y[t] - (alpha + beta * f[t]);
    const a = Math.abs(resid[t]);
    if (a > maxAbsResid) maxAbsResid = a;
    const m = Math.max(Math.abs(f[t]), Math.abs(y[t]));
    if (m > scale) scale = m;
  }
  const exactFitTol = MZ_EXACT_FIT_REL_TOL * scale;

  const sumF = f.reduce((s, v) => s + v, 0);
  const sumF2 = f.reduce((s, v) => s + v * v, 0);
  const detA = n * sumF2 - sumF * sumF;

  const invA = [
    [sumF2 / detA, -sumF / detA],
    [-sumF / detA, n / detA],
  ];

  const gammas: number[][][] = [];
  for (let l = 0; l <= L; l++) {
    const g = [
      [0, 0],
      [0, 0],
    ];
    for (let t = l; t < n; t++) {
      const e = resid[t];
      const eL = resid[t - l];
      g[0][0] += e * eL;
      g[0][1] += e * (f[t - l] * eL);
      g[1][0] += f[t] * e * eL;
      g[1][1] += f[t] * e * f[t - l] * eL;
    }
    gammas.push(g);
  }

  const S = [
    [gammas[0][0][0], gammas[0][0][1]],
    [gammas[0][1][0], gammas[0][1][1]],
  ];
  for (let l = 1; l <= L; l++) {
    const w = 1 - l / (L + 1);
    const g = gammas[l];
    S[0][0] += w * (g[0][0] + g[0][0]);
    S[0][1] += w * (g[0][1] + g[1][0]);
    S[1][0] += w * (g[1][0] + g[0][1]);
    S[1][1] += w * (g[1][1] + g[1][1]);
  }

  const V = [
    [0, 0],
    [0, 0],
  ];
  for (let i = 0; i < 2; i++) {
    for (let j = 0; j < 2; j++) {
      let acc = 0;
      for (let k = 0; k < 2; k++) {
        for (let m = 0; m < 2; m++) {
          acc += invA[i][k] * S[k][m] * invA[m][j];
        }
      }
      V[i][j] = n * acc;
    }
  }

  const q1 = alpha - 0;
  const q2 = beta - 1;

  const factors: string[] = [];
  factors.push(
    `Mincer–Zarnowitz regression realized = α + β·forecast over n = ${n} pairwise-complete leg${n === 1 ? "" : "s"}` +
      (dropped > 0 ? ` (${dropped} row${dropped === 1 ? "" : "s"} dropped for a missing forecast or realized leg — never silently mixed in)` : ""),
  );

  const exactFit = maxAbsResid <= exactFitTol;
  const singularV = !(V[0][0] > 0) || !(V[1][1] > 0) || !Number.isFinite(V[0][0]) || !Number.isFinite(V[1][1]);
  const detV = V[0][0] * V[1][1] - V[0][1] * V[0][1];
  if (exactFit || singularV || !(detV > 0)) {
    const reason = exactFit
      ? "the fit is EXACT in sample (residuals zero to machine precision) — the HAC covariance collapses to zero"
      : "the HAC covariance matrix is singular (a zero-variance direction) — the joint test has no finite denominator";
    const atNull = Math.abs(q1) <= exactFitTol && Math.abs(q2) <= exactFitTol;
    const alphaSe = V[0][0] > 0 ? Math.sqrt(V[0][0]) : 0;
    const betaSe = V[1][1] > 0 ? Math.sqrt(V[1][1]) : 0;

    const alphaT = alphaSe > 0 ? alpha / alphaSe : alpha === 0 ? 0 : Math.sign(alpha) * Infinity;
    const betaT = betaSe > 0 ? beta / betaSe : beta === 0 ? 0 : Math.sign(beta) * Infinity;
    const waldStat = atNull ? 0 : Infinity;
    const jointP = atNull ? 1 : 0;
    const verdict: MincerZarnowitzResult["verdict"] = jointP < MZ_ALPHA ? "BIASED" : "UNBIASED";
    factors.push(`α = ${dp4(alpha)} (HAC SE ${dp4(alphaSe)}, t ${alphaT === Infinity ? "+∞" : alphaT === -Infinity ? "−∞" : dp4(alphaT)}) — the intercept leg of the null`);
    factors.push(`β = ${dp4(beta)} (HAC SE ${dp4(betaSe)}, t ${betaT === Infinity ? "+∞" : betaT === -Infinity ? "−∞" : dp4(betaT)} vs 0) — the slope leg of the null`);
    factors.push(
      atNull
        ? `joint test (α=0 ∧ β=1): W ≡ 0, p = exp(−W/2) = 1 — ${reason}; (α, β) reproduces (0, 1) exactly → UNBIASED`
        : `joint test (α=0 ∧ β=1): the Wald statistic DIVERGES (W = +∞, p = 0) — ${reason}; the bias is measured with zero residual uncertainty → BIASED`,
    );
    factors.push(`mean error (realized − forecast) = ${meanError >= 0 ? "+" : ""}${dp4(meanError)}pp — the average call runs ${Math.abs(meanError) < 1e-9 ? "exactly on" : meanError > 0 ? "cold (realized above forecast)" : "hot (realized below forecast)"}`);
    return { n, alpha, beta, alphaSe, betaSe, alphaT, betaT, waldStat, jointP, r2, meanError, verdict, factors };
  }

  const alphaSe = Math.sqrt(V[0][0]);
  const betaSe = Math.sqrt(V[1][1]);
  const alphaT = alpha / alphaSe;
  const betaT = beta / betaSe;

  let waldStat = (V[1][1] * q1 * q1 - 2 * V[0][1] * q1 * q2 + V[0][0] * q2 * q2) / detV;
  if (waldStat < 0) waldStat = 0;
  const jointP = Math.max(0, Math.min(1, Math.exp(-waldStat / 2)));

  if (
    !Number.isFinite(alpha) || !Number.isFinite(beta) ||
    !Number.isFinite(alphaSe) || !Number.isFinite(betaSe) ||
    !Number.isFinite(alphaT) || !Number.isFinite(betaT) ||
    Number.isNaN(waldStat) || Number.isNaN(jointP)
  ) {
    return null;
  }

  const verdict: MincerZarnowitzResult["verdict"] = jointP < MZ_ALPHA ? "BIASED" : "UNBIASED";

  factors.push(
    `α = ${dp4(alpha)} (HAC SE ${dp4(alphaSe)}, t ${dp4(alphaT)} vs 0) — ${Math.abs(alphaT) < 1.96 ? "the intercept is indistinguishable from 0" : Math.sign(alpha) > 0 ? "a systematic optimistic level: every call starts " + dp4(alpha) + "pp too high" : "a systematic pessimistic level: every call starts " + dp4(-alpha) + "pp too low"}`,
  );
  factors.push(
    `β = ${dp4(beta)} (HAC SE ${dp4(betaSe)}, t ${dp4(betaT)} vs 0; t vs the unbiased 1 = ${dp4(q2 / betaSe)}) — ${Math.abs(q2 / betaSe) < 1.96 ? "the slope is statistically consistent with 1" : beta < 1 ? "SYSTEMATIC OVERSTATEMENT: every call should be shrunk toward zero by " + dp4(1 - beta) : "SYSTEMATIC UNDERSTATEMENT: realized moves run " + dp4(beta - 1) + "× the call beyond the level"}`,
  );
  factors.push(
    `joint Wald W = ${waldStat === Infinity ? "+∞" : dp4(waldStat)}, χ²(2) p = exp(−W/2) = ${pDisplay(jointP)} (the closed-form survival; the 5% critical value is 2·ln20 ≈ 5.9915) — (α,β) = (0,1) ${verdict === "UNBIASED" ? "NOT rejected: UNBIASED at the 5% level" : "REJECTED: BIASED at the 5% level"}`,
  );
  factors.push(
    `mean error (realized − forecast) = ${meanError >= 0 ? "+" : ""}${dp4(meanError)}pp — the average call runs ${Math.abs(meanError) < 1e-9 ? "exactly on" : meanError > 0 ? "cold (realized above forecast)" : "hot (realized below forecast)"}`,
  );

  return { n, alpha, beta, alphaSe, betaSe, alphaT, betaT, waldStat, jointP, r2, meanError, verdict, factors };
}
