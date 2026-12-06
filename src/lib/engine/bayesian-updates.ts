export const JAMES_STEIN_MIN_K = 3;

function finiteOrNull(x: number | null | undefined): number | null {
  return x === null || x === undefined || !Number.isFinite(x) ? null : x;
}

function finiteList(values: Array<number | null | undefined>): number[] {
  return values.filter((x): x is number => x !== null && x !== undefined && Number.isFinite(x));
}

export const PRECISION_FACTOR_MIN = 0.5;
export const PRECISION_FACTOR_MAX = 2.0;

export const PRECISION_VARIANCE_FLOOR = 1e-6;

export function precisionEnsembleFactors(
  variances: Array<number | null | undefined>,
): { factors: number[]; applied: boolean } | null {
  const safe = Array.isArray(variances) ? variances : [];
  if (safe.length === 0) return null;

  const measured: number[] = [];
  for (const v of safe) {
    const f = finiteOrNull(v ?? null);
    if (f !== null && f > 0) measured.push(Math.max(f, PRECISION_VARIANCE_FLOOR));
  }
  if (measured.length < 2) {
    return { factors: safe.map(() => 1), applied: false };
  }

  const logPrecisionSum = measured.reduce((s, v) => s - Math.log(v), 0);
  const geoMeanPrecision = Math.exp(logPrecisionSum / measured.length);

  const factors = safe.map((v) => {
    const f = finiteOrNull(v ?? null);
    if (f === null || f <= 0) return 1;
    const precision = 1 / Math.max(f, PRECISION_VARIANCE_FLOOR);
    const raw = precision / geoMeanPrecision;
    return Math.max(PRECISION_FACTOR_MIN, Math.min(PRECISION_FACTOR_MAX, raw));
  });
  return { factors, applied: true };
}

export function empiricalBayesShrinkage(input: {
  estimate: number | null;
  prior: number | null;
  n: number | null;
  priorStrength: number;
}): number | null {
  const estimate = finiteOrNull(input.estimate);
  const prior = finiteOrNull(input.prior);
  const n = finiteOrNull(input.n);
  const strength = finiteOrNull(input.priorStrength);
  if (estimate === null || prior === null || n === null || strength === null) return null;
  if (n < 0 || strength <= 0) return null;
  const w = n / (n + strength);
  return w * estimate + (1 - w) * prior;
}

export function jamesSteinShrinkage(
  estimates: Array<number | null | undefined>,
  priorMean: number
): { shrunk: number[]; shrinkageFactor: number } | null {
  const prior = finiteOrNull(priorMean);
  if (prior === null) return null;
  const v = finiteList(estimates);
  const k = v.length;
  if (k < JAMES_STEIN_MIN_K) return null;

  let s = 0;
  for (const x of v) s += (x - prior) * (x - prior);
  if (s === 0) return { shrunk: v, shrinkageFactor: 0 };

  const c = Math.min(1, Math.max(0, (k - 2) / s));
  const shrunk = v.map((x) => prior + (1 - c) * (x - prior));
  return { shrunk, shrinkageFactor: c };
}

export function precisionWeightedBlend(
  observations: Array<{ value: number | null; variance: number | null }>
): { mean: number; variance: number; weights: number[] } | null {
  const w: number[] = new Array(observations.length).fill(0);
  const xs: number[] = [];
  const ws: number[] = [];
  for (let i = 0; i < observations.length; i++) {
    const x = finiteOrNull(observations[i].value);
    const varr = finiteOrNull(observations[i].variance);
    if (x === null || varr === null || varr <= 0) continue;
    const wi = 1 / varr;
    w[i] = wi;
    xs.push(x);
    ws.push(wi);
  }
  if (xs.length === 0) return null;
  const sumW = ws.reduce((s, x) => s + x, 0);
  if (sumW <= 0) return null;
  const m = xs.reduce((s, x, i) => s + ws[i] * x, 0) / sumW;
  return {
    mean: m,
    variance: 1 / sumW,
    weights: w.map((wi) => wi / sumW),
  };
}

export function posteriorUpdate(input: {
  priorMean: number;
  priorVar: number;
  obsMean: number;
  obsVar: number;
}): { mean: number; variance: number } | null {
  const pm = finiteOrNull(input.priorMean);
  const pv = finiteOrNull(input.priorVar);
  const om = finiteOrNull(input.obsMean);
  const ov = finiteOrNull(input.obsVar);
  if (pm === null || pv === null || om === null || ov === null) return null;
  if (pv <= 0 || ov <= 0) return null;
  const precision = 1 / pv + 1 / ov;
  if (precision <= 0) return null;
  const m = (om / ov + pm / pv) / precision;
  return { mean: m, variance: 1 / precision };
}

export function bayesianModelAverage(models: Array<{ logScore: number | null }>): { weights: number[] } | null {
  const valid: Array<{ index: number; score: number }> = [];
  for (let i = 0; i < models.length; i++) {
    const s = finiteOrNull(models[i].logScore);
    if (s !== null) valid.push({ index: i, score: s });
  }
  if (valid.length < 2) return null;

  const max = Math.max(...valid.map((v) => v.score));
  const exps = valid.map((v) => Math.exp(v.score - max));
  const sum = exps.reduce((s, x) => s + x, 0);
  if (!Number.isFinite(sum) || sum <= 0) return null;

  const weights: number[] = new Array(models.length).fill(0);
  valid.forEach((v, j) => {
    weights[v.index] = exps[j] / sum;
  });
  return { weights };
}

export function pearsonCorrelation(xs: Array<number | null>, ys: Array<number | null>): number | null {
  if (xs.length !== ys.length) return null;
  const px: number[] = [];
  const py: number[] = [];
  for (let i = 0; i < xs.length; i++) {
    const x = finiteOrNull(xs[i]);
    const y = finiteOrNull(ys[i]);
    if (x === null || y === null) continue;
    px.push(x);
    py.push(y);
  }
  const n = px.length;
  if (n < 3) return null;
  const mx = px.reduce((s, x) => s + x, 0) / n;
  const my = py.reduce((s, y) => s + y, 0) / n;
  let sxy = 0;
  let sxx = 0;
  let syy = 0;
  for (let i = 0; i < n; i++) {
    const dx = px[i] - mx;
    const dy = py[i] - my;
    sxy += dx * dy;
    sxx += dx * dx;
    syy += dy * dy;
  }
  if (sxx <= 0 || syy <= 0) return null;
  const r = sxy / Math.sqrt(sxx * syy);
  if (!Number.isFinite(r)) return null;
  return Math.max(-1, Math.min(1, r));
}

export function meanAbsPairwiseCorrelation(series: Array<Array<number | null>>): number | null {
  const usable = series.filter((s) => Array.isArray(s) && s.length > 0);
  if (usable.length < 2) return null;
  const rs: number[] = [];
  for (let i = 0; i < usable.length; i++) {
    for (let j = i + 1; j < usable.length; j++) {
      const r = pearsonCorrelation(usable[i], usable[j]);
      if (r !== null) rs.push(Math.abs(r));
    }
  }
  if (rs.length === 0) return null;
  const rho = rs.reduce((s, x) => s + x, 0) / rs.length;
  if (!Number.isFinite(rho)) return null;
  return rho;
}

export function effectiveBreadth(k: number | null, meanAbsRho: number | null): number | null {
  const kk = finiteOrNull(k);
  const rho = finiteOrNull(meanAbsRho);
  if (kk === null || rho === null) return null;
  if (kk < 2) return null;
  const rhoClamped = Math.max(0, Math.min(1, rho));
  const nEff = kk / (1 + (kk - 1) * rhoClamped);
  if (!Number.isFinite(nEff) || nEff <= 0) return null;
  return nEff;
}

export const GROWTH_SECTOR_ANCHOR_STRENGTH = 8;

export const GROWTH_MARKET_ANCHOR_STRENGTH = 16;

export interface HierarchicalGrowthInput {

  stockEstimatePct: number | null;

  stockNEstimators?: number | null;

  stockDisagreementPct?: number | null;

  sectorMedianPct?: number | null;

  sectorCompanyCount?: number | null;

  marketMedianPct?: number | null;

  marketCompanyCount?: number | null;

  sectorSpreadPct?: number | null;

  marketSpreadPct?: number | null;
}

export interface HierarchicalGrowthPosterior {

  posteriorMeanPct: number;

  posteriorSdPct: number | null;

  weights: { stock: number; sector: number; market: number };

  notes: string[];
}

export function hierarchicalGrowthPosterior(input: HierarchicalGrowthInput): HierarchicalGrowthPosterior | null {
  const stock = finiteOrNull(input.stockEstimatePct);
  if (stock === null) return null;
  const nRaw = finiteOrNull(input.stockNEstimators ?? null);
  const n = nRaw !== null && nRaw > 0 ? nRaw : 3;
  const mRaw = finiteOrNull(input.sectorCompanyCount ?? null);
  const m = mRaw !== null && mRaw > 0 ? mRaw : 0;
  const sector = finiteOrNull(input.sectorMedianPct ?? null);
  const market = finiteOrNull(input.marketMedianPct ?? null);
  const sectorSpread = finiteOrNull(input.sectorSpreadPct ?? null);
  const marketSpread = finiteOrNull(input.marketSpreadPct ?? null);
  const stockDisagreement = finiteOrNull(input.stockDisagreementPct ?? null);

  const wStock = n / (n + GROWTH_SECTOR_ANCHOR_STRENGTH);
  const sectorLeg = 1 - wStock;
  const wSectorAnchor = m / (m + GROWTH_MARKET_ANCHOR_STRENGTH);
  const wSector = sectorLeg * wSectorAnchor;
  const wMarket = sectorLeg * (1 - wSectorAnchor);

  let posteriorMeanPct: number;
  const notes: string[] = [];
  if (sector !== null && market !== null) {

    const sectorPosterior =
      empiricalBayesShrinkage({
        estimate: sector,
        prior: market,
        n: m > 0 ? m : null,
        priorStrength: GROWTH_MARKET_ANCHOR_STRENGTH,
      }) ?? sector;
    posteriorMeanPct =
      empiricalBayesShrinkage({
        estimate: stock,
        prior: sectorPosterior,
        n,
        priorStrength: GROWTH_SECTOR_ANCHOR_STRENGTH,
      }) ?? stock;
    notes.push(
      `hierarchical growth anchor: ${Math.round(wStock * 100)}% stock · ${Math.round(wSector * 100)}% sector · ${Math.round(wMarket * 100)}% market (n=${n} analysts, sector cross-section ${m} names — thin coverage leans on the sector, a thin sector leans on the market)`,
    );
  } else if (sector !== null) {

    posteriorMeanPct =
      empiricalBayesShrinkage({
        estimate: stock,
        prior: sector,
        n,
        priorStrength: GROWTH_SECTOR_ANCHOR_STRENGTH,
      }) ?? stock;
    notes.push(
      `hierarchical growth anchor: ${Math.round(wStock * 100)}% stock · ${Math.round(sectorLeg * 100)}% sector (no market median stored — the shrink stops at the sector)`,
    );
  } else {

    posteriorMeanPct = stock;
    notes.push("growth anchor: the stock's own estimate alone (no sector/market medians stored yet — no shrink possible)");
  }

  const sdStock = stockDisagreement !== null ? stockDisagreement : sectorSpread;
  let posteriorSdPct: number | null = null;
  if (sdStock !== null && sectorSpread !== null) {
    const variance = wStock * wStock * sdStock * sdStock + sectorLeg * sectorLeg * sectorSpread * sectorSpread;
    if (variance > 0) {
      const sd = Math.sqrt(variance);
      posteriorSdPct = sd;
      notes.push(
        `anchor uncertainty ±${Math.round(sd * 10) / 10}%/yr (analyst disagreement ± sector spread, variance-weighted through the same level weights${stockDisagreement === null ? " — the stock's own disagreement is unmeasured, the sector spread substitutes" : ""})`,
      );
    }
  } else if (marketSpread !== null && sectorLeg > 0) {

    const sd = sectorLeg * marketSpread;
    posteriorSdPct = sd;
    notes.push(
      `anchor uncertainty ±${Math.round(sd * 10) / 10}%/yr (sector spread unmeasured — the market spread through the non-stock weights, the coarser honest bound)`,
    );
  }

  return { posteriorMeanPct, posteriorSdPct, weights: { stock: wStock, sector: wSector, market: wMarket }, notes };
}
