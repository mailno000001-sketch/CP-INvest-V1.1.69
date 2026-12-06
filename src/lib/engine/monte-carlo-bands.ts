import { excessKurtosis, mean, percentile, sampleStdev, skewness } from "./math";

const MC_DEFAULT_MONTHS = 12;

const MC_DEFAULT_PATHS = 10000;

const MC_DEFAULT_DOF = 5;

const MC_DEFAULT_SEED = 42;

const MC_DESCRIBE_MIN_OBS = 10;

const MC_MAX_VOL_PCT = 200;

const MC_MIN_DRIFT_PCT = -95;
const MC_MAX_DRIFT_PCT = 200;

const MC_MIN_MONTHS = 1;
const MC_MAX_MONTHS = 24;

const MC_MIN_PATHS = 1000;
const MC_MAX_PATHS = 100000;

const MC_MIN_DOF = 2;
const MC_MAX_DOF = 50;

const MC_MAX_JUMP_INTENSITY = 60;

const MC_JUMP_MEAN_LIMIT = 50;

const MC_MAX_JUMP_STDEV_PCT = 100;

const MC_PARAM_BLOCKS = 20;

const MC_MAX_DRIFT_SIGMA_PCT = 50;

const MC_MAX_VOL_REL_SIGMA = 1;

const MC_UNIFORM_FLOOR = 1e-12;

export interface MonteCarloResult {

  p10Pct: number;

  p25Pct: number;

  p50Pct: number;

  p75Pct: number;

  p90Pct: number;

  pLoss: number;

  meanPct: number;

  stdevPct: number;

  skewness: number;

  excessKurtosis: number;

  minPct: number;

  maxPct: number;

  paths: number;

  paramVarianceSharePct?: number;

  inputUncertainty?: { driftSigmaAnnualPct: number; volRelSigma: number } | null;
}

export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return function () {
    a = (a + 0x6d2b79f5) | 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function describeDistribution(returnsPct: Array<number | null | undefined>): MonteCarloResult | null {
  const v = (returnsPct ?? []).filter((x): x is number => typeof x === "number" && Number.isFinite(x));
  const n = v.length;
  if (n < MC_DESCRIBE_MIN_OBS) return null;

  const p10 = percentile(v, 10);
  const p25 = percentile(v, 25);
  const p50 = percentile(v, 50);
  const p75 = percentile(v, 75);
  const p90 = percentile(v, 90);
  const mu = mean(v);
  const sd = sampleStdev(v);
  const sk = skewness(v);
  const ku = excessKurtosis(v);

  if (p10 === null || p25 === null || p50 === null || p75 === null || p90 === null) return null;
  if (mu === null || sd === null || sk === null || ku === null) return null;

  let minPct = Infinity;
  let maxPct = -Infinity;
  let losses = 0;
  for (const x of v) {
    if (x < minPct) minPct = x;
    if (x > maxPct) maxPct = x;
    if (x < 0) losses++;
  }

  return {
    p10Pct: p10,
    p25Pct: p25,
    p50Pct: p50,
    p75Pct: p75,
    p90Pct: p90,
    pLoss: losses / n,
    meanPct: mu,
    stdevPct: sd,
    skewness: sk,
    excessKurtosis: ku,
    minPct,
    maxPct,
    paths: n,
  };
}

export function simulateForwardPaths(opts: {
  driftAnnualPct: number;
  volAnnualPct: number;
  months?: number;
  paths?: number;
  dof?: number;
  jumps?: { intensityPerYear: number; meanPct: number; stdevPct: number } | null;

  inputUncertainty?: { driftSigmaAnnualPct: number; volRelSigma?: number } | null;
  seed?: number;
}): MonteCarloResult | null {
  const drift = typeof opts.driftAnnualPct === "number" && Number.isFinite(opts.driftAnnualPct) ? opts.driftAnnualPct : null;
  const vol = typeof opts.volAnnualPct === "number" && Number.isFinite(opts.volAnnualPct) ? opts.volAnnualPct : null;
  if (drift === null || vol === null) return null;
  if (vol <= 0 || vol > MC_MAX_VOL_PCT) return null;
  if (drift < MC_MIN_DRIFT_PCT || drift > MC_MAX_DRIFT_PCT) return null;

  const months = typeof opts.months === "number" && Number.isFinite(opts.months) ? opts.months : MC_DEFAULT_MONTHS;
  const paths = typeof opts.paths === "number" && Number.isFinite(opts.paths) ? opts.paths : MC_DEFAULT_PATHS;
  const dof = typeof opts.dof === "number" && Number.isFinite(opts.dof) ? opts.dof : MC_DEFAULT_DOF;
  const seed = typeof opts.seed === "number" && Number.isFinite(opts.seed) ? opts.seed : MC_DEFAULT_SEED;
  if (!Number.isInteger(months) || months < MC_MIN_MONTHS || months > MC_MAX_MONTHS) return null;
  if (!Number.isInteger(paths) || paths < MC_MIN_PATHS || paths > MC_MAX_PATHS) return null;
  if (!Number.isInteger(dof) || dof < MC_MIN_DOF || dof > MC_MAX_DOF) return null;

  let jumpIntensityPerYear = 0;
  let jumpMean = 0;
  let jumpStdev = 0;
  if (opts.jumps != null) {
    const intensity = typeof opts.jumps.intensityPerYear === "number" && Number.isFinite(opts.jumps.intensityPerYear) ? opts.jumps.intensityPerYear : null;
    const jm = typeof opts.jumps.meanPct === "number" && Number.isFinite(opts.jumps.meanPct) ? opts.jumps.meanPct : null;
    const js = typeof opts.jumps.stdevPct === "number" && Number.isFinite(opts.jumps.stdevPct) ? opts.jumps.stdevPct : null;
    if (intensity === null || jm === null || js === null) return null;
    if (intensity < 0 || intensity > MC_MAX_JUMP_INTENSITY) return null;
    if (jm < -MC_JUMP_MEAN_LIMIT || jm > MC_JUMP_MEAN_LIMIT) return null;
    if (js <= 0 || js > MC_MAX_JUMP_STDEV_PCT) return null;
    jumpIntensityPerYear = intensity;
    jumpMean = jm / 100;
    jumpStdev = js / 100;
  }
  const lambdaMonth = jumpIntensityPerYear / 12;

  const rng = mulberry32(seed);

  const logUniform = (): number => {
    const u = rng();
    return u < MC_UNIFORM_FLOOR ? MC_UNIFORM_FLOOR : u;
  };

  const drawNormal = (): number => {
    const u1 = logUniform();
    const u2 = rng();
    return Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
  };

  const drawPoisson = (lambda: number): number => {
    const L = Math.exp(-lambda);
    let k = 0;
    let p = 1;
    do {
      k++;
      p *= rng();
    } while (p > L);
    return k - 1;
  };

  const mu = Math.log(1 + drift / 100) / 12;
  const sigma = vol / 100 / Math.sqrt(12);

  const iu = opts.inputUncertainty;
  const driftSigma = iu != null && typeof iu.driftSigmaAnnualPct === "number" && Number.isFinite(iu.driftSigmaAnnualPct) ? iu.driftSigmaAnnualPct : null;
  const volRelSigma = iu != null && typeof iu.volRelSigma === "number" && Number.isFinite(iu.volRelSigma) ? iu.volRelSigma : 0;
  const uncertaintyValid =
    driftSigma !== null && driftSigma > 0 && driftSigma <= MC_MAX_DRIFT_SIGMA_PCT && volRelSigma >= 0 && volRelSigma <= MC_MAX_VOL_REL_SIGMA;
  const inputUncertainty =
    uncertaintyValid && driftSigma !== null
      ? { driftSigmaAnnualPct: driftSigma, volRelSigma }
      : null;

  if (inputUncertainty !== null) {

    const blocks = MC_PARAM_BLOCKS;
    const perBlock = Math.floor(paths / blocks);
    if (perBlock < 1) return null;
    const blockTotals: number[][] = [];
    for (let b = 0; b < blocks; b++) {
      const driftDraw = drift + inputUncertainty.driftSigmaAnnualPct * drawNormal();
      const driftClamped = Math.max(MC_MIN_DRIFT_PCT, Math.min(MC_MAX_DRIFT_PCT, driftDraw));
      const volScale = inputUncertainty.volRelSigma > 0 ? Math.exp(inputUncertainty.volRelSigma * drawNormal()) : 1;
      const muB = Math.log(1 + driftClamped / 100) / 12;
      const sigmaB = sigma * volScale;
      const totalsB: number[] = new Array<number>(perBlock);
      for (let p = 0; p < perBlock; p++) {
        let logTotal = 0;
        for (let month = 0; month < months; month++) {
          const z = drawNormal();
          let chi2 = 0;
          for (let i = 0; i < dof; i++) chi2 += -2 * Math.log(logUniform());
          const tInnov = z / Math.sqrt(chi2 / dof);
          let monthlyLog = muB + sigmaB * tInnov;
          if (lambdaMonth > 0) {
            const nJumps = drawPoisson(lambdaMonth);
            for (let j = 0; j < nJumps; j++) monthlyLog += jumpMean + jumpStdev * drawNormal();
          }
          logTotal += monthlyLog;
        }
        totalsB[p] = (Math.exp(logTotal) - 1) * 100;
      }
      blockTotals.push(totalsB);
    }
    const totals: number[] = blockTotals.flat();
    const described = describeDistribution(totals);
    if (described === null) return null;

    const grandMean = totals.reduce((s, x) => s + x, 0) / totals.length;
    const totalVar = totals.reduce((s, x) => s + (x - grandMean) ** 2, 0) / (totals.length - 1);
    let withinSum = 0;
    const blockMeans = blockTotals.map((tb) => {
      const m = tb.reduce((s, x) => s + x, 0) / tb.length;
      withinSum += tb.reduce((s, x) => s + (x - m) ** 2, 0) / (tb.length - 1);
      return m;
    });
    const withinVar = withinSum / blocks;
    const grandOfMeans = blockMeans.reduce((s, m) => s + m, 0) / blocks;
    const betweenVar = blockMeans.reduce((s, m) => s + (m - grandOfMeans) ** 2, 0) / (blocks - 1);
    const paramVar = Math.max(0, betweenVar - withinVar / perBlock);
    const paramVarianceSharePct = totalVar > 1e-12 ? Math.max(0, Math.min(100, (paramVar / totalVar) * 100)) : null;

    return {
      ...described,

      ...(paramVarianceSharePct !== null ? { paramVarianceSharePct } : {}),
      inputUncertainty: {
        driftSigmaAnnualPct: inputUncertainty.driftSigmaAnnualPct,
        volRelSigma: inputUncertainty.volRelSigma,
      },
    };
  }

  const totals: number[] = new Array<number>(paths);
  for (let path = 0; path < paths; path++) {
    let logTotal = 0;
    for (let month = 0; month < months; month++) {
      const z = drawNormal();
      let chi2 = 0;
      for (let i = 0; i < dof; i++) chi2 += -2 * Math.log(logUniform());
      const tInnov = z / Math.sqrt(chi2 / dof);
      let monthlyLog = mu + sigma * tInnov;
      if (lambdaMonth > 0) {
        const nJumps = drawPoisson(lambdaMonth);
        for (let j = 0; j < nJumps; j++) monthlyLog += jumpMean + jumpStdev * drawNormal();
      }
      logTotal += monthlyLog;
    }
    totals[path] = (Math.exp(logTotal) - 1) * 100;
  }

  return describeDistribution(totals);
}
