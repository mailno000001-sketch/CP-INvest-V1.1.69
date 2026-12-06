import { mean, percentile, sampleStdev } from "./math";

import { mulberry32 } from "./monte-carlo-bands";

import { normalCdf } from "./signal-statistics";

export const COPULA_BEAR_STRESS_CORR = 0.15;

export const COPULA_MIN_ASSETS = 2;

export const COPULA_MIN_SIMS = 1000;

const COPULA_DEFAULT_SIMS = 5000;

const COPULA_DEFAULT_SEED = 7;

const COPULA_MAX_AVG_CORR = 0.95;

export { COPULA_MAX_AVG_CORR };

const COPULA_DIAG_TOLERANCE = 0.001;

const COPULA_JITTER_LADDER = [1e-6, 1e-5, 1e-4, 1e-3] as const;

function fin(x: number | null | undefined): number | null {
  return typeof x === "number" && Number.isFinite(x) ? x : null;
}

function coFiniteAssets(
  weights: Array<number | null | undefined>,
  volsPct: Array<number | null | undefined>,
  driftsPct?: Array<number | null | undefined> | null,
): Array<{ w: number; vol: number; drift: number }> {
  const useDrifts = Array.isArray(driftsPct);
  const out: Array<{ w: number; vol: number; drift: number }> = [];
  const len = Math.max(weights.length, volsPct.length, useDrifts ? driftsPct!.length : 0);
  for (let i = 0; i < len; i++) {
    const w = fin(weights[i]);
    const vol = fin(volsPct[i]);
    const drift = useDrifts ? fin(driftsPct![i]) : 0;
    if (w === null || vol === null || drift === null) continue;
    out.push({ w, vol, drift });
  }
  return out;
}

function nextNormal(rng: () => number): number {
  const u1 = rng() + 2.3283064365386963e-10;
  const u2 = rng();
  return Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
}

export function equicorrelatedPortfolioVolPct(input: {
  weights: Array<number | null | undefined>;
  volsPct: Array<number | null | undefined>;
  avgCorr: number;
}): number | null {
  const assets = coFiniteAssets(input.weights, input.volsPct);
  if (assets.length < COPULA_MIN_ASSETS) return null;
  const rho = fin(input.avgCorr);
  if (rho === null || rho < 0 || rho > COPULA_MAX_AVG_CORR) return null;
  if (assets.some((a) => a.w < 0)) return null;

  const sumW = assets.reduce((s, a) => s + a.w, 0);
  if (sumW <= 0) return null;
  const norm = assets.map((a) => a.w / sumW);

  const sumSqVols = norm.reduce((s, wi, i) => s + wi * wi * assets[i].vol * assets[i].vol, 0);
  const sumWV = norm.reduce((s, wi, i) => s + wi * assets[i].vol, 0);
  const variance = sumSqVols * (1 - rho) + rho * sumWV * sumWV;
  return Math.sqrt(variance);
}

export function diversificationRatio(input: {
  weights: Array<number | null | undefined>;
  volsPct: Array<number | null | undefined>;
  avgCorr: number;
}): number | null {
  const assets = coFiniteAssets(input.weights, input.volsPct);
  if (assets.length < COPULA_MIN_ASSETS) return null;
  const rho = fin(input.avgCorr);
  if (rho === null || rho < 0 || rho > COPULA_MAX_AVG_CORR) return null;
  if (assets.some((a) => a.w < 0)) return null;

  const sumW = assets.reduce((s, a) => s + a.w, 0);
  if (sumW <= 0) return null;
  const weightedVolSum = assets.reduce((s, a) => s + (a.w / sumW) * a.vol, 0);

  const sigmaP = equicorrelatedPortfolioVolPct(input);
  if (sigmaP === null || sigmaP <= 0) return null;
  return weightedVolSum / sigmaP;
}

export function cholesky(matrix: number[][]): number[][] | null {
  const n = matrix.length;
  if (n === 0) return null;
  for (let i = 0; i < n; i++) {
    if (!Array.isArray(matrix[i]) || matrix[i].length !== n) return null;
    for (let j = 0; j < n; j++) {
      if (!Number.isFinite(matrix[i][j])) return null;
    }
  }

  const L: number[][] = Array.from({ length: n }, () => new Array<number>(n).fill(0));
  for (let i = 0; i < n; i++) {
    for (let j = 0; j <= i; j++) {
      let s = 0;
      for (let k = 0; k < j; k++) {
        s += L[i][k] * L[j][k];
      }
      if (i === j) {
        const pivot = matrix[i][i] - s;
        if (pivot <= 0) return null;
        L[i][i] = Math.sqrt(pivot);
      } else {
        L[i][j] = (matrix[i][j] - s) / L[j][j];
      }
    }
  }
  return L;
}

export function gaussianCopulaPortfolio(input: {
  weights: Array<number | null | undefined>;
  volsPct: Array<number | null | undefined>;
  corrMatrix: number[][];
  driftsPct?: Array<number | null | undefined> | null;
  nSims?: number;
  seed?: number;
}): {
  portfolioVolPct: number;
  p5Pct: number;
  p95Pct: number;
  meanPct: number;
  nSims: number;

  tailDependence?: CopulaTailDependence;
} | null {
  const assets = coFiniteAssets(input.weights, input.volsPct, input.driftsPct ?? null);
  const k = assets.length;
  if (k < COPULA_MIN_ASSETS) return null;

  const nSimsRaw = fin(input.nSims ?? COPULA_DEFAULT_SIMS);
  if (nSimsRaw === null || nSimsRaw < COPULA_MIN_SIMS) return null;
  const nSims = Math.floor(nSimsRaw);

  const seed = fin(input.seed ?? COPULA_DEFAULT_SEED);
  if (seed === null) return null;

  const corr = input.corrMatrix;
  if (!Array.isArray(corr) || corr.length !== k) return null;
  for (let i = 0; i < k; i++) {
    if (!Array.isArray(corr[i]) || corr[i].length !== k) return null;
    for (let j = 0; j < k; j++) {
      if (!Number.isFinite(corr[i][j])) return null;
      if (i === j && Math.abs(corr[i][j] - 1) > COPULA_DIAG_TOLERANCE) return null;
      if (i !== j && Math.abs(corr[i][j]) > 1) return null;
    }
  }

  let L = cholesky(corr);
  if (L === null) {
    for (const epsilon of COPULA_JITTER_LADDER) {
      const jittered = corr.map((row, i) => row.map((v, j) => (i === j ? v + epsilon : v)));
      L = cholesky(jittered);
      if (L !== null) break;
    }
  }
  if (L === null) return null;

  const sumW = assets.reduce((s, a) => s + a.w, 0);
  if (sumW <= 0) return null;
  const weights = assets.map((a) => a.w / sumW);

  const uniforms: number[][] = Array.from({ length: k }, () => new Array<number>(nSims));

  const rng = mulberry32(seed);
  const returns: number[] = new Array<number>(nSims);
  for (let s = 0; s < nSims; s++) {
    const normals = new Array<number>(k);
    for (let i = 0; i < k; i++) {
      normals[i] = nextNormal(rng);
    }
    let portfolioReturn = 0;
    for (let i = 0; i < k; i++) {
      let z = 0;
      for (let j = 0; j <= i; j++) {
        z += L[i][j] * normals[j];
      }
      const r = assets[i].drift / 100 + (assets[i].vol / 100) * z;
      portfolioReturn += weights[i] * r;
      uniforms[i][s] = normalCdf(z);
    }
    returns[s] = portfolioReturn;
  }

  const m = mean(returns);
  const sd = sampleStdev(returns);
  const p5 = percentile(returns, 5);
  const p95 = percentile(returns, 95);
  if (m === null || sd === null || p5 === null || p95 === null) return null;

  return {
    portfolioVolPct: sd * 100,
    p5Pct: p5 * 100,
    p95Pct: p95 * 100,
    meanPct: m * 100,
    nSims,
    tailDependence: gaussianPortfolioTailDependence(corr, uniforms),
  };
}

export function stressedBearVolPct(input: {
  weights: Array<number | null | undefined>;
  volsPct: Array<number | null | undefined>;
  avgCorr: number;
}): number | null {
  const rho = fin(input.avgCorr);
  if (rho === null) return null;
  return equicorrelatedPortfolioVolPct({
    weights: input.weights,
    volsPct: input.volsPct,
    avgCorr: Math.min(COPULA_MAX_AVG_CORR, rho + COPULA_BEAR_STRESS_CORR),
  });
}

const TAIL_DEPENDENCE_U = 0.9;

export const TAIL_DEPENDENCE_MIN_PAIRS = 200;

const TAIL_DEPENDENCE_MIN_TAIL_OBS = 20;

export type CopulaFamily = "gaussian" | "clayton" | "gumbel" | "frank";

export interface CopulaTailDependence {
  lambdaUpper: number;
  lambdaLower: number;
  method: "analytical" | "empirical";
  note: string;
}

export function analyticalTailDependence(input: {
  family: CopulaFamily;

  theta?: number | null;

  rho?: number | null;
}): CopulaTailDependence | null {
  if (input == null || typeof input !== "object") return null;
  const theta = fin(input.theta ?? null);
  const rho = fin(input.rho ?? null);

  if (input.family === "clayton") {
    if (theta === null || theta <= 0) return null;
    const lambdaLower = Math.pow(2, -1 / theta);
    return {
      lambdaUpper: 0,
      lambdaLower,
      method: "analytical",
      note:
        `Clayton copula (θ = ${theta}): λ_L = 2^(−1/θ) = ${lambdaLower.toFixed(4)}, λ_U = 0 — the ANALYTICAL pair (primary). ` +
        `Clayton's generator (t^(−θ) − 1)/θ is singular at the LOWER corner, so co-crashes persist: reading λ_L = ${lambdaLower.toFixed(4)} — ` +
        `when the first name crashes into its worst 10% (u ≤ 0.10), the second follows ${(lambdaLower * 100).toFixed(1)}% of the time in the limit; ` +
        `the upper corner has no singularity (λ_U = 0 — co-booms decay to independence as u → 1). ` +
        `Anchors: θ → 0⁺ is independence (λ_L → 0); θ = 2 → 2^(−1/2) = 0.7071; θ → ∞ approaches comonotonicity (λ_L → 1).`,
    };
  }

  if (input.family === "gumbel") {
    if (theta === null || theta < 1) return null;
    const lambdaUpper = 2 - Math.pow(2, 1 / theta);
    return {
      lambdaUpper,
      lambdaLower: 0,
      method: "analytical",
      note:
        `Gumbel copula (θ = ${theta}): λ_U = 2 − 2^(1/θ) = ${lambdaUpper.toFixed(4)}, λ_L = 0 — the ANALYTICAL pair (primary). ` +
        `Gumbel is the max-stable family (the copula of componentwise maxima; its generator (−ln t)^θ is singular at the UPPER corner), so extremes CLUSTER at the top: ` +
        `reading λ_U = ${lambdaUpper.toFixed(4)} — when the first name runs into its extreme top decile (u > 0.90 — the crash side when the variable is oriented so high = loss, e.g. losses or drawdowns), ` +
        `the second follows ${(lambdaUpper * 100).toFixed(1)}% of the time in the limit; the lower corner has no singularity (λ_L = 0). ` +
        `Anchors: θ = 1 is exactly independence (λ_U = 0); θ = 2 → 2 − √2 = 0.5858; θ → ∞ approaches comonotonicity (λ_U → 1).`,
    };
  }

  if (input.family === "gaussian") {
    if (rho === null || rho < -1 || rho > 1) return null;
    if (rho === 1) {
      return {
        lambdaUpper: 1,
        lambdaLower: 1,
        method: "analytical",
        note:
          `Gaussian copula at ρ = 1 — the COMONOTONE limit M: U = V almost surely, so λ_U = λ_L = 1 exactly. ` +
          `Both names are the same coin: when the first crashes into any decile, the second is in it with certainty. ` +
          `No diversification exists to measure (the Lehman limit at its extreme).`,
      };
    }
    if (rho === -1) {
      return {
        lambdaUpper: 0,
        lambdaLower: 0,
        method: "analytical",
        note:
          `Gaussian copula at ρ = −1 — the COUNTERMONOTONE limit W: V = 1−U, so both joint tails are EMPTY and λ_U = λ_L = 0 exactly. ` +
          `Co-crashes are impossible by construction (a hedging book, not a fund — this engine's long-only layers refuse such correlation).`,
      };
    }
    return {
      lambdaUpper: 0,
      lambdaLower: 0,
      method: "analytical",
      note:
        `Gaussian copula (ρ = ${rho}): λ_U = λ_L = 0 — ASYMPTOTIC INDEPENDENCE, the famous Gaussian blind spot (the ANALYTICAL pair, primary). ` +
        `WHY: a bivariate normal's joint tail P(X>t, Y>t) decays like exp(−t²/(1+ρ)) while the marginal P(X>t) decays like exp(−t²/2); for every |ρ| < 1 the joint exponent 2/(1+ρ) is strictly heavier than the marginal's 1, ` +
        `so P(Y>t | X>t) → 0 — correlation, however high short of perfect, buys ZERO asymptotic co-crash probability. This is the property behind Li's Gaussian-copula CDO formula (2000) pricing AAA tranches as if mortgages could not co-default. ` +
        `Finite-quantile co-exceedance at u = 0.90 is real but bounded and DECAYS toward 0 as u → 1 (see the empirical cross-check); this engine's bear-stress leg (ρ̄ + 0.15) is the compensation priced instead of pretending the Gaussian tail exists.`,
    };
  }

  if (input.family === "frank") {
    if (theta === null) return null;
    return {
      lambdaUpper: 0,
      lambdaLower: 0,
      method: "analytical",
      note:
        `Frank copula (θ = ${theta}): λ_U = λ_L = 0 — asymptotically independent in BOTH tails for every θ (the ANALYTICAL pair, primary). ` +
        `Frank's generator −ln((e^(−θt) − 1)/(e^(−θ) − 1)) has no power singularity at either corner, so neither joint tail is persistent — the classic symmetric no-tail-dependence family. ` +
        `θ = 0 is the independence limit (also 0/0). Use Clayton/Gumbel when a crash side or a boom side must persist; use Frank (or Gaussian) only when the data says neither does.`,
    };
  }

  return null;
}

import { averageRanks as averageRanksCopula } from "./factor-correlation";

function empiricalTailFromRanks(
  uRanks: number[],
  vRanks: number[],
  t: number,
): {
  lambdaUpper: number;
  lambdaLower: number;
  numUpper: number;
  denUpper: number;
  numLower: number;
  denLower: number;
} | null {
  const n = uRanks.length;
  let numUpper = 0;
  let denUpper = 0;
  let numLower = 0;
  let denLower = 0;
  for (let i = 0; i < n; i++) {
    const u = uRanks[i] / (n + 1);
    const v = vRanks[i] / (n + 1);
    if (v > t) {
      denUpper++;
      if (u > t) numUpper++;
    }
    if (v <= 1 - t) {
      denLower++;
      if (u <= 1 - t) numLower++;
    }
  }
  if (denUpper < TAIL_DEPENDENCE_MIN_TAIL_OBS || denLower < TAIL_DEPENDENCE_MIN_TAIL_OBS) return null;
  return {
    lambdaUpper: numUpper / denUpper,
    lambdaLower: numLower / denLower,
    numUpper,
    denUpper,
    numLower,
    denLower,
  };
}

function empiricalTailNote(
  est: { lambdaUpper: number; lambdaLower: number; numUpper: number; denUpper: number; numLower: number; denLower: number },
  t: number,
  nPairs: number,
  source: string,
): string {
  return (
    `Empirical tail dependence at u = ${t.toFixed(2)} over ${nPairs} co-finite rank pairs (${source}; ` +
    `pseudo-observations rank/(n+1), average ranks for ties): ` +
    `λ̂_U = P(U>${t.toFixed(2)} | V>${t.toFixed(2)}) = ${est.numUpper}/${est.denUpper} = ${est.lambdaUpper.toFixed(4)}, ` +
    `λ̂_L = P(U≤${(1 - t).toFixed(2)} | V≤${(1 - t).toFixed(2)}) = ${est.numLower}/${est.denLower} = ${est.lambdaLower.toFixed(4)} — method: EMPIRICAL (no family assumed). ` +
    `Reading: λ_L = ${est.lambdaLower.toFixed(4)} — when the first name crashes into its worst ${(100 * (1 - t)).toFixed(0)}%, the second follows ${(est.lambdaLower * 100).toFixed(1)}% of the time ` +
    `(λ_U is the same reading on the other side, u > ${(t).toFixed(2)}). ` +
    `FINITE-u HONESTY: at u = ${t.toFixed(2)} an INDEPENDENT pair already shows ${(1 - t).toFixed(2)} (that is P(U > u) itself), so "near zero" at this quantile means near the ${(1 - t).toFixed(2)} independence floor; ` +
    `the discriminating signatures are the LEVEL (tail-dependent families sit at 0.5–0.8 here) and the DEEPENING threshold (an asymptotically independent family's λ̂ decays toward its analytic 0 as u → 1; a tail-dependent family's λ̂ stays at its limit).`
  );
}

export function empiricalTailDependence(input: {
  x: Array<number | null | undefined>;
  y: Array<number | null | undefined>;

  threshold?: number;
}): (CopulaTailDependence & { nPairs: number }) | null {
  if (input == null || typeof input !== "object") return null;
  if (!Array.isArray(input.x) || !Array.isArray(input.y)) return null;

  const t = fin(input.threshold ?? TAIL_DEPENDENCE_U);
  if (t === null || t <= 0.5 || t >= 1) return null;

  const xs: number[] = [];
  const ys: number[] = [];
  const n = Math.min(input.x.length, input.y.length);
  for (let i = 0; i < n; i++) {
    const xi = input.x[i];
    const yi = input.y[i];
    if (typeof xi === "number" && Number.isFinite(xi) && typeof yi === "number" && Number.isFinite(yi)) {
      xs.push(xi);
      ys.push(yi);
    }
  }
  if (xs.length < TAIL_DEPENDENCE_MIN_PAIRS) return null;

  const est = empiricalTailFromRanks(averageRanksCopula(xs), averageRanksCopula(ys), t);
  if (est === null) return null;
  return {
    lambdaUpper: est.lambdaUpper,
    lambdaLower: est.lambdaLower,
    method: "empirical",
    note: empiricalTailNote(est, t, xs.length, "caller data"),
    nPairs: xs.length,
  };
}

export function sampleBivariateCopula(input: {
  family: CopulaFamily;
  theta?: number | null;
  rho?: number | null;
  nSims: number;
  seed: number;
}): Array<{ u: number; v: number }> | null {
  if (input == null || typeof input !== "object") return null;
  const nSimsRaw = fin(input.nSims);
  if (nSimsRaw === null || nSimsRaw < COPULA_MIN_SIMS) return null;
  const nSims = Math.floor(nSimsRaw);
  const seed = fin(input.seed);
  if (seed === null) return null;

  if (input.family === "gaussian") {
    const rho = fin(input.rho ?? null);
    if (rho === null || rho <= -1 || rho >= 1) return null;
    const L = cholesky([
      [1, rho],
      [rho, 1],
    ]);
    if (L === null) return null;
    const rng = mulberry32(seed);
    const out: Array<{ u: number; v: number }> = new Array(nSims);
    for (let s = 0; s < nSims; s++) {
      const n1 = nextNormal(rng);
      const n2 = nextNormal(rng);
      const z1 = L[0][0] * n1;
      const z2 = L[1][0] * n1 + L[1][1] * n2;
      out[s] = { u: normalCdf(z1), v: normalCdf(z2) };
    }
    return out;
  }

  if (input.family === "clayton") {
    const theta = fin(input.theta ?? null);
    if (theta === null || theta <= 0) return null;
    const rng = mulberry32(seed);
    const out: Array<{ u: number; v: number }> = new Array(nSims);
    for (let s = 0; s < nSims; s++) {
      const u = rng();
      const w = rng();

      out[s] = { u, v: Math.pow(Math.pow(u, -theta) * (Math.pow(w, -theta / (theta + 1)) - 1) + 1, -1 / theta) };
    }
    return out;
  }

  return null;
}

export function copulaTailDependence(input: {
  family: CopulaFamily;
  theta?: number | null;
  rho?: number | null;

  nSims?: number;

  seed?: number;
}): CopulaTailDependence | null {
  const analytical = analyticalTailDependence({
    family: input?.family,
    theta: input?.theta ?? null,
    rho: input?.rho ?? null,
  });
  if (analytical === null) return null;

  const nSimsRaw = fin(input?.nSims ?? COPULA_DEFAULT_SIMS);
  const seed = fin(input?.seed ?? COPULA_DEFAULT_SEED);
  if (nSimsRaw === null || seed === null || nSimsRaw < COPULA_MIN_SIMS) {
    return analytical;
  }
  const nSims = Math.floor(nSimsRaw);

  const sample = sampleBivariateCopula({
    family: input.family,
    theta: input.theta ?? null,
    rho: input.rho ?? null,
    nSims,
    seed,
  });
  if (sample === null) {
    return {
      ...analytical,
      note:
        analytical.note +
        ` No seeded sampler exists for the ${input.family} family in this engine (Gumbel needs a positive-stable Marshall–Olkin deviate, Frank a Debye-function inversion — neither is hand-derivable in this terminal's discipline); the ANALYTICAL value stands alone.`,
    };
  }
  const est = empiricalTailFromRanks(
    averageRanksCopula(sample.map((p) => p.u)),
    averageRanksCopula(sample.map((p) => p.v)),
    TAIL_DEPENDENCE_U,
  );
  if (est === null) return analytical;
  return {
    ...analytical,
    note:
      analytical.note +
      ` Seeded cross-check (EMPIRICAL on the family's own seeded rank sample, nSims = ${nSims}, seed = ${seed}, u = 0.90): ` +
      `λ̂_U = ${est.numUpper}/${est.denUpper} = ${est.lambdaUpper.toFixed(4)}, λ̂_L = ${est.numLower}/${est.denLower} = ${est.lambdaLower.toFixed(4)} ` +
      `— the ANALYTICAL values above are PRIMARY; the empirical is the finite-sample sanity check.`,
  };
}

function gaussianPortfolioTailDependence(corr: number[][], uniforms: number[][]): CopulaTailDependence {
  const k = corr.length;
  const nSims = uniforms[0]?.length ?? 0;

  let maxRho = -Infinity;
  for (let i = 1; i < k; i++) {
    for (let j = 0; j < i; j++) {
      if (corr[i][j] > maxRho) maxRho = corr[i][j];
    }
  }
  const base = analyticalTailDependence({ family: "gaussian", rho: maxRho })!;

  const ranksPerAsset = uniforms.map((col) => averageRanksCopula(col));
  let worstI = -1;
  let worstJ = -1;
  let worstScore = -Infinity;
  let worstUpper = Number.NaN;
  let worstLower = Number.NaN;
  for (let i = 0; i < k; i++) {
    for (let j = i + 1; j < k; j++) {
      const est = empiricalTailFromRanks(ranksPerAsset[i], ranksPerAsset[j], TAIL_DEPENDENCE_U);
      if (est === null) continue;
      const score = Math.max(est.lambdaUpper, est.lambdaLower);
      if (score > worstScore) {
        worstScore = score;
        worstI = i;
        worstJ = j;
        worstUpper = est.lambdaUpper;
        worstLower = est.lambdaLower;
      }
    }
  }

  const crossCheck =
    worstI >= 0 && Number.isFinite(worstUpper)
      ? ` Seeded cross-check (EMPIRICAL, this simulation's own copula uniforms, nSims = ${nSims}, u = 0.90): the co-crashing-est pair is holdings ${worstI + 1} & ${worstJ + 1} ` +
        `with λ̂_U = ${worstUpper.toFixed(4)} and λ̂_L = ${worstLower.toFixed(4)} — FINITE-quantile co-exceedance, NOT asymptotic dependence: it does not survive u → 1 for any |ρ| < 1 ` +
        `(the analytic λs above are the limit); read it as "when holding ${worstI + 1} crashes into its worst 10%, holding ${worstJ + 1} follows ${(worstLower * 100).toFixed(0)}% of the time" on the low side.`
      : "";

  return {
    lambdaUpper: base.lambdaUpper,
    lambdaLower: base.lambdaLower,
    method: "analytical",
    note: base.note + crossCheck,
  };
}
