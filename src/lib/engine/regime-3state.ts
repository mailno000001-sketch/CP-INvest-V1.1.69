import { percentile, roundTo, stdev } from "./math";

export const REGIME3_MIN_OBS = 200;

export const REGIME3_DEFAULT_MAX_ITER = 50;

const REGIME3_VAR_FLOOR = 1e-8;

const REGIME3_TRANS_FLOOR = 1e-9;

const REGIME3_LL_MONO_TOL = 1e-9;

const REGIME3_LL_CONV_TOL = 1e-6;

const REGIME3_LABELS: readonly Regime3Label[] = ["bull", "sideways", "bear"];

export type Regime3Label = "bull" | "sideways" | "bear";

export interface Regime3State {
  label: Regime3Label;
  meanAnnualizedPct: number | null;
  volAnnualizedPct: number | null;
  sharePct: number | null;
}

export interface Regime3Result {
  states: Regime3State[];
  transition: Array<[number, number, number]> | null;
  currentStateProbs: [number, number, number] | null;
  currentState: Regime3Label | null;
  path: Regime3Label[] | null;
  logLik: number | null;
  n: number;
  converged: boolean;
  iterations: number;
  note: string;
}

interface Hmm3Params {
  means: [number, number, number];
  variances: [number, number, number];

  trans: Array<[number, number, number]>;
}

interface Hmm3EStep {
  logLik: number;
  gamma: Array<[number, number, number]>;
  xi: Array<[number, number, number]>;
  alphaLogLast: [number, number, number];
}

function logSumExp(xs: readonly number[]): number {
  let m = Number.NEGATIVE_INFINITY;
  for (const x of xs) if (x > m) m = x;
  if (m === Number.NEGATIVE_INFINITY) return m;
  if (!Number.isFinite(m)) return m;
  let s = 0;
  for (const x of xs) s += Math.exp(x - m);
  return m + Math.log(s);
}

function logGauss(x: number, mu: number, variance: number): number {
  const v = Math.max(variance, REGIME3_VAR_FLOOR);
  const d = x - mu;
  return -0.5 * Math.log(2 * Math.PI * v) - (d * d) / (2 * v);
}

const LOG_PRIOR_UNIFORM = Math.log(1 / 3);

function forwardBackward(r: number[], p: Hmm3Params): Hmm3EStep {
  const n = r.length;

  const logB: number[][] = r.map((x) => [
    logGauss(x, p.means[0], p.variances[0]),
    logGauss(x, p.means[1], p.variances[1]),
    logGauss(x, p.means[2], p.variances[2]),
  ]);
  const logA: number[][] = p.trans.map((row) => [
    Math.log(Math.max(row[0], REGIME3_TRANS_FLOOR)),
    Math.log(Math.max(row[1], REGIME3_TRANS_FLOOR)),
    Math.log(Math.max(row[2], REGIME3_TRANS_FLOOR)),
  ]);

  const alpha: number[][] = new Array(n);
  alpha[0] = [
    LOG_PRIOR_UNIFORM + logB[0][0],
    LOG_PRIOR_UNIFORM + logB[0][1],
    LOG_PRIOR_UNIFORM + logB[0][2],
  ];
  for (let t = 1; t < n; t++) {
    const prev = alpha[t - 1];
    alpha[t] = [
      logB[t][0] + logSumExp([prev[0] + logA[0][0], prev[1] + logA[1][0], prev[2] + logA[2][0]]),
      logB[t][1] + logSumExp([prev[0] + logA[0][1], prev[1] + logA[1][1], prev[2] + logA[2][1]]),
      logB[t][2] + logSumExp([prev[0] + logA[0][2], prev[1] + logA[1][2], prev[2] + logA[2][2]]),
    ];
  }
  const logLik = logSumExp(alpha[n - 1]);

  const beta: number[][] = new Array(n);
  beta[n - 1] = [0, 0, 0];
  for (let t = n - 2; t >= 0; t--) {
    const nxt = beta[t + 1];
    beta[t] = [
      logSumExp([
        logA[0][0] + logB[t + 1][0] + nxt[0],
        logA[0][1] + logB[t + 1][1] + nxt[1],
        logA[0][2] + logB[t + 1][2] + nxt[2],
      ]),
      logSumExp([
        logA[1][0] + logB[t + 1][0] + nxt[0],
        logA[1][1] + logB[t + 1][1] + nxt[1],
        logA[1][2] + logB[t + 1][2] + nxt[2],
      ]),
      logSumExp([
        logA[2][0] + logB[t + 1][0] + nxt[0],
        logA[2][1] + logB[t + 1][1] + nxt[1],
        logA[2][2] + logB[t + 1][2] + nxt[2],
      ]),
    ];
  }

  const gamma: Array<[number, number, number]> = new Array(n);
  const xi: Array<[number, number, number]> = [
    [0, 0, 0],
    [0, 0, 0],
    [0, 0, 0],
  ];
  for (let t = 0; t < n; t++) {
    const zGamma = logSumExp([
      alpha[t][0] + beta[t][0],
      alpha[t][1] + beta[t][1],
      alpha[t][2] + beta[t][2],
    ]);
    gamma[t] =
      Number.isFinite(zGamma) && zGamma !== Number.NEGATIVE_INFINITY
        ? [
            Math.exp(alpha[t][0] + beta[t][0] - zGamma),
            Math.exp(alpha[t][1] + beta[t][1] - zGamma),
            Math.exp(alpha[t][2] + beta[t][2] - zGamma),
          ]
        : [1 / 3, 1 / 3, 1 / 3];
    if (t < n - 1) {
      const cells: number[] = new Array(9);
      for (let i = 0; i < 3; i++) {
        for (let j = 0; j < 3; j++) {
          cells[i * 3 + j] = alpha[t][i] + logA[i][j] + logB[t + 1][j] + beta[t + 1][j];
        }
      }
      const zXi = logSumExp(cells);
      if (Number.isFinite(zXi) && zXi !== Number.NEGATIVE_INFINITY) {
        for (let i = 0; i < 3; i++) {
          for (let j = 0; j < 3; j++) {
            xi[i][j] += Math.exp(cells[i * 3 + j] - zXi);
          }
        }
      }
    }
  }

  return { logLik, gamma, xi, alphaLogLast: [alpha[n - 1][0], alpha[n - 1][1], alpha[n - 1][2]] };
}

function mStep(r: number[], e: Hmm3EStep, prev: Hmm3Params): Hmm3Params {
  const n = r.length;
  const means: [number, number, number] = [prev.means[0], prev.means[1], prev.means[2]];
  const variances: [number, number, number] = [prev.variances[0], prev.variances[1], prev.variances[2]];

  for (let j = 0; j < 3; j++) {
    let gSum = 0;
    let wxSum = 0;
    for (let t = 0; t < n; t++) {
      const w = e.gamma[t][j];
      gSum += w;
      wxSum += w * r[t];
    }
    if (gSum > 1e-12) {
      const mu = wxSum / gSum;
      let vSum = 0;
      for (let t = 0; t < n; t++) {
        const d = r[t] - mu;
        vSum += e.gamma[t][j] * d * d;
      }
      means[j] = mu;
      variances[j] = Math.max(vSum / gSum, REGIME3_VAR_FLOOR);
    }
  }

  const trans: Array<[number, number, number]> = [
    [prev.trans[0][0], prev.trans[0][1], prev.trans[0][2]],
    [prev.trans[1][0], prev.trans[1][1], prev.trans[1][2]],
    [prev.trans[2][0], prev.trans[2][1], prev.trans[2][2]],
  ];
  for (let i = 0; i < 3; i++) {
    const rowSum = e.xi[i][0] + e.xi[i][1] + e.xi[i][2];
    if (rowSum > 0) {

      const floored: [number, number, number] = [
        Math.max(e.xi[i][0] / rowSum, REGIME3_TRANS_FLOOR),
        Math.max(e.xi[i][1] / rowSum, REGIME3_TRANS_FLOOR),
        Math.max(e.xi[i][2] / rowSum, REGIME3_TRANS_FLOOR),
      ];
      const fSum = floored[0] + floored[1] + floored[2];
      trans[i] = [floored[0] / fSum, floored[1] / fSum, floored[2] / fSum];
    }
  }

  return { means, variances, trans };
}

function viterbi3(r: number[], p: Hmm3Params): number[] {
  const n = r.length;
  const logB: number[][] = r.map((x) => [
    logGauss(x, p.means[0], p.variances[0]),
    logGauss(x, p.means[1], p.variances[1]),
    logGauss(x, p.means[2], p.variances[2]),
  ]);
  const logA: number[][] = p.trans.map((row) => [
    Math.log(Math.max(row[0], REGIME3_TRANS_FLOOR)),
    Math.log(Math.max(row[1], REGIME3_TRANS_FLOOR)),
    Math.log(Math.max(row[2], REGIME3_TRANS_FLOOR)),
  ]);

  const delta: number[][] = new Array(n);
  const psi: number[][] = new Array(n);
  delta[0] = [
    LOG_PRIOR_UNIFORM + logB[0][0],
    LOG_PRIOR_UNIFORM + logB[0][1],
    LOG_PRIOR_UNIFORM + logB[0][2],
  ];
  psi[0] = [-1, -1, -1];
  for (let t = 1; t < n; t++) {
    const prev = delta[t - 1];
    const d: number[] = [0, 0, 0];
    const bp: number[] = [0, 0, 0];
    for (let j = 0; j < 3; j++) {
      let bestI = 0;
      let bestV = prev[0] + logA[0][j];
      for (let i = 1; i < 3; i++) {
        const v = prev[i] + logA[i][j];
        if (v > bestV) {
          bestV = v;
          bestI = i;
        }
      }
      d[j] = bestV + logB[t][j];
      bp[j] = bestI;
    }
    delta[t] = d;
    psi[t] = bp;
  }

  let z = 0;
  let best = delta[n - 1][0];
  for (let j = 1; j < 3; j++) {
    if (delta[n - 1][j] > best) {
      best = delta[n - 1][j];
      z = j;
    }
  }
  const states: number[] = new Array(n);
  states[n - 1] = z;
  for (let t = n - 2; t >= 0; t--) states[t] = psi[t + 1][states[t + 1]];
  return states;
}

export function regime3States(returns: number[], opts?: { maxIter?: number }): Regime3Result {

  const raw = Array.isArray(returns) ? returns : [];
  const r = raw.filter((x) => Number.isFinite(x)) as number[];
  const dropped = raw.length - r.length;
  const n = r.length;

  if (n < REGIME3_MIN_OBS) {
    return {
      states: [
        { label: "bull", meanAnnualizedPct: null, volAnnualizedPct: null, sharePct: null },
        { label: "sideways", meanAnnualizedPct: null, volAnnualizedPct: null, sharePct: null },
        { label: "bear", meanAnnualizedPct: null, volAnnualizedPct: null, sharePct: null },
      ],
      transition: null,
      currentStateProbs: null,
      currentState: null,
      path: null,
      logLik: null,
      n,
      converged: false,
      iterations: 0,
      note:
        `insufficient history: ${n} finite daily return${n === 1 ? "" : "s"} < ` +
        `REGIME3_MIN_OBS = 200 — the 3-state model abstains (nulls, not noise)` +
        (dropped > 0 ? `; ${dropped} non-finite entr${dropped === 1 ? "y" : "ies"} dropped` : ""),
    };
  }

  const rawMaxIter = opts?.maxIter;
  const maxIter =
    rawMaxIter !== undefined && Number.isFinite(rawMaxIter) && Math.floor(rawMaxIter) >= 1
      ? Math.floor(rawMaxIter)
      : REGIME3_DEFAULT_MAX_ITER;

  const p70 = percentile(r, 70) ?? 0;
  const p50 = percentile(r, 50) ?? 0;
  const p30 = percentile(r, 30) ?? 0;
  const globalSd = stdev(r) ?? 0;
  const initVar = Math.max(globalSd * globalSd, REGIME3_VAR_FLOOR);
  let params: Hmm3Params = {
    means: [p70, p50, p30],
    variances: [initVar, initVar, initVar],
    trans: [
      [0.9, 0.05, 0.05],
      [0.05, 0.9, 0.05],
      [0.05, 0.05, 0.9],
    ],
  };

  let bestParams = params;
  let bestEst: Hmm3EStep | null = null;
  let iterations = 0;
  let converged = false;
  let monoStopped = false;
  for (let it = 1; it <= maxIter; it++) {
    iterations = it;
    const est = forwardBackward(r, params);

    if (bestEst !== null && est.logLik < bestEst.logLik - REGIME3_LL_MONO_TOL) {
      monoStopped = true;
      break;
    }
    const delta = bestEst === null ? Number.POSITIVE_INFINITY : est.logLik - bestEst.logLik;
    bestParams = params;
    bestEst = est;
    if (delta <= REGIME3_LL_CONV_TOL) {
      converged = true;
      break;
    }
    if (it === maxIter) break;
    params = mStep(r, est, params);
  }
  if (bestEst === null) {

    return {
      states: [
        { label: "bull", meanAnnualizedPct: null, volAnnualizedPct: null, sharePct: null },
        { label: "sideways", meanAnnualizedPct: null, volAnnualizedPct: null, sharePct: null },
        { label: "bear", meanAnnualizedPct: null, volAnnualizedPct: null, sharePct: null },
      ],
      transition: null,
      currentStateProbs: null,
      currentState: null,
      path: null,
      logLik: null,
      n,
      converged: false,
      iterations,
      note: `the EM loop could not run (maxIter = ${maxIter} < 1) — the fit abstains`,
    };
  }
  const finalParams = bestParams;
  const est = bestEst;

  const perm = [0, 1, 2].sort((a, b) => finalParams.means[b] - finalParams.means[a] || a - b);
  const reindexed: Hmm3Params = {
    means: [finalParams.means[perm[0]], finalParams.means[perm[1]], finalParams.means[perm[2]]],
    variances: [finalParams.variances[perm[0]], finalParams.variances[perm[1]], finalParams.variances[perm[2]]],
    trans: perm.map(
      (i) =>
        [finalParams.trans[i][perm[0]], finalParams.trans[i][perm[1]], finalParams.trans[i][perm[2]]] as [
          number,
          number,
          number,
        ],
    ),
  };

  const shareSum = [0, 0, 0];
  for (let t = 0; t < n; t++) {
    shareSum[0] += est.gamma[t][0];
    shareSum[1] += est.gamma[t][1];
    shareSum[2] += est.gamma[t][2];
  }
  const states: Regime3State[] = [0, 1, 2].map((k) => ({
    label: REGIME3_LABELS[k],
    meanAnnualizedPct: roundTo(finalParams.means[perm[k]] * 252 * 100, 4),
    volAnnualizedPct: roundTo(Math.sqrt(finalParams.variances[perm[k]]) * Math.sqrt(252) * 100, 4),
    sharePct: roundTo((shareSum[perm[k]] / n) * 100, 4),
  }));

  const filterLog = [
    est.alphaLogLast[perm[0]],
    est.alphaLogLast[perm[1]],
    est.alphaLogLast[perm[2]],
  ];
  const zFilter = logSumExp(filterLog);
  let probs: [number, number, number] =
    Number.isFinite(zFilter) && zFilter !== Number.NEGATIVE_INFINITY
      ? [Math.exp(filterLog[0] - zFilter), Math.exp(filterLog[1] - zFilter), Math.exp(filterLog[2] - zFilter)]
      : [1 / 3, 1 / 3, 1 / 3];
  const probSum = probs[0] + probs[1] + probs[2];
  if (probSum > 0) probs = [probs[0] / probSum, probs[1] / probSum, probs[2] / probSum];
  let currentIdx = 0;
  for (let j = 1; j < 3; j++) {
    if (probs[j] > probs[currentIdx]) currentIdx = j;
  }

  const path = viterbi3(r, reindexed).map((z) => REGIME3_LABELS[z]);

  const bits: string[] = [`${iterations} Baum-Welch iteration${iterations === 1 ? "" : "s"}`];
  if (converged) bits.push("converged (|\u0394LL| \u2264 1e-6)");
  else if (monoStopped)
    bits.push(
      `stopped at iteration ${iterations}: the log-likelihood would have decreased — the last monotone iterate is reported`,
    );
  else bits.push(`EM capped at maxIter = ${maxIter}, not converged`);
  if (dropped > 0) bits.push(`${dropped} non-finite return${dropped === 1 ? "" : "s"} dropped before fitting`);

  return {
    states,
    transition: reindexed.trans,
    currentStateProbs: probs,
    currentState: REGIME3_LABELS[currentIdx],
    path,
    logLik: est.logLik,
    n,
    converged,
    iterations,
    note:
      `3-state Gaussian HMM fitted on ${n} daily returns: ${bits.join("; ")}; ` +
      `states re-indexed by descending mean (bull > sideways > bear)`,
  };
}
