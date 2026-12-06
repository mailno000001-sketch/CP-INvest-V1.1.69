export function safeDiv(a: number | null | undefined, b: number | null | undefined): number | null {
  if (a === null || a === undefined || b === null || b === undefined) return null;
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  if (Math.abs(b) < 1e-9) return null;
  return a / b;
}

export function avg2(a: number | null | undefined, b: number | null | undefined): number | null {
  const fa = finiteOrNull(a);
  const fb = finiteOrNull(b);
  if (fa === null) return fb;
  if (fb === null) return fa;
  return (fa + fb) / 2;
}

export function cagr(start: number | null | undefined, end: number | null | undefined, years: number): number | null {
  const fs = finiteOrNull(start);
  const fe = finiteOrNull(end);
  if (fs === null || fe === null) return null;
  if (!Number.isFinite(years) || years <= 0) return null;
  if (fs <= 0 || fe <= 0) return null;
  return (Math.pow(fe / fs, 1 / years) - 1) * 100;
}

export function mean(values: (number | null | undefined)[]): number | null {
  const v = finiteList(values);
  if (v.length === 0) return null;
  return v.reduce((s, x) => s + x, 0) / v.length;
}

export function stdev(values: (number | null | undefined)[]): number | null {
  const v = finiteList(values);
  if (v.length < 2) return null;
  const m = v.reduce((s, x) => s + x, 0) / v.length;
  const popVar = v.reduce((s, x) => s + (x - m) * (x - m), 0) / v.length;
  return Math.sqrt(popVar);
}

export function median(values: (number | null | undefined)[]): number | null {
  const v = finiteList(values);
  if (v.length === 0) return null;
  const s = [...v].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

export function countDefined(values: (number | null | undefined)[]): number {
  return finiteList(values).length;
}

export function clamp(x: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, x));
}

export function roundTo(x: number | null | undefined, dp = 1): number | null {
  const fv = finiteOrNull(x);
  if (fv === null) return null;
  const f = Math.pow(10, dp);

  const scaled = fv * f;
  const r = scaled < 0 ? -Math.round(-scaled) : Math.round(scaled);
  return r / f;
}

export function yoyGrowth(prev: number | null | undefined, curr: number | null | undefined): number | null {
  const fp = finiteOrNull(prev);
  const fc = finiteOrNull(curr);
  if (fp === null || fc === null) return null;
  if (fp <= 0) return null;
  return ((fc - fp) / fp) * 100;
}

export function prevAdjacent<T extends { year: number }>(rows: T[], i: number): T | undefined {
  if (!Array.isArray(rows)) return undefined;
  if (!Number.isInteger(i) || i <= 0 || i >= rows.length) return undefined;
  const cur = rows[i];
  const prev = rows[i - 1];
  if (!cur || !prev) return undefined;
  if (!Number.isFinite(cur.year) || !Number.isFinite(prev.year)) return undefined;
  return prev.year === cur.year - 1 ? prev : undefined;
}

export function bandScore(
  value: number | null | undefined,
  low: number,
  high: number,
  max: number
): number | null {
  const fv = finiteOrNull(value);
  if (fv === null) return null;
  if (high === low) return null;
  const t = (fv - low) / (high - low);
  return clamp(t, 0, 1) * max;
}

export function inverseBandScore(
  value: number | null | undefined,
  low: number,
  high: number,
  max: number
): number | null {
  const s = bandScore(value, low, high, max);
  if (s === null) return null;
  return max - s;
}

const BAND_SOFT_TRANSITION_PCT = 15;

export function softBandScore(
  value: number | null | undefined,
  low: number,
  high: number,
  max: number
): number | null {
  const fv = finiteOrNull(value);
  if (fv === null) return null;
  if (high === low) return null;
  const t = (fv - low) / (high - low);
  const delta = BAND_SOFT_TRANSITION_PCT / 100;
  if (t <= 0) return 0;
  if (t >= 1) return max;

  const ease = (x: number): number => {
    const z = x / delta;
    return delta * z * z * (2 - z);
  };
  if (t < delta) return ease(t) * max;
  if (t > 1 - delta) return (1 - ease(1 - t)) * max;
  return t * max;
}

export function softInverseBandScore(
  value: number | null | undefined,
  low: number,
  high: number,
  max: number
): number | null {
  const s = softBandScore(value, low, high, max);
  if (s === null) return null;
  return max - s;
}

const SOFT_PASS_DEFAULT_EASE_PCT = 15;

export interface SoftPassOpts {

  direction?: "min" | "max";

  ease?: number;

  easePct?: number;

  easeCap?: number;
}

export function softPass(
  value: number | null | undefined,
  threshold: number,
  opts?: SoftPassOpts
): number | null {
  const v = finiteOrNull(value);
  if (v === null) return null;
  if (!Number.isFinite(threshold)) return null;
  const direction = opts?.direction ?? "min";
  let ease: number;
  if (opts?.ease !== undefined) {
    ease = opts.ease;
  } else {
    const easePct =
      opts?.easePct !== undefined && Number.isFinite(opts.easePct)
        ? opts.easePct
        : SOFT_PASS_DEFAULT_EASE_PCT;
    ease = (Math.abs(threshold) * easePct) / 100;
  }
  if (opts?.easeCap !== undefined && Number.isFinite(opts.easeCap)) {
    ease = Math.min(ease, Math.abs(opts.easeCap));
  }
  if (!(ease > 0)) {

    return direction === "min" ? (v >= threshold ? 1 : 0) : v <= threshold ? 1 : 0;
  }
  const t =
    direction === "min"
      ? (v - (threshold - ease)) / (2 * ease)
      : (threshold + ease - v) / (2 * ease);
  const tc = Math.max(0, Math.min(1, t));
  return tc * tc * (3 - 2 * tc);
}

export function sumDefined(values: (number | null | undefined)[]): number | null {
  const v = finiteList(values);
  if (v.length === 0) return null;
  return v.reduce((s, x) => s + x, 0);
}

export function weightedAvg(items: Array<{ w: number; v: number }>): number | null {
  let wSum = 0;
  let vSum = 0;
  for (const it of items) {
    if (!Number.isFinite(it.w) || !Number.isFinite(it.v)) continue;
    if (!(it.w > 0)) continue;
    wSum += it.w;
    vSum += it.w * it.v;
  }
  return wSum > 0 && Number.isFinite(vSum) ? vSum / wSum : null;
}

export function navHistoryStats(
  points: Array<{ dateKey: string; nav: number }>,
): {
  points: number;
  firstDateKey: string | null;
  lastDateKey: string | null;
  days: number | null;
  absReturnPct: number | null;
  cagrPct: number | null;
  minNav: number | null;
  maxNav: number | null;
} {
  const clean = points.filter((p) => p.nav > 0 && /^\d{4}-\d{2}-\d{2}$/.test(p.dateKey));
  if (clean.length === 0) {
    return { points: 0, firstDateKey: null, lastDateKey: null, days: null, absReturnPct: null, cagrPct: null, minNav: null, maxNav: null };
  }
  const first = clean[0];
  const last = clean[clean.length - 1];
  const dayMs = (k: string): number => Date.parse(`${k}T00:00:00Z`);
  const msDelta = dayMs(last.dateKey) - dayMs(first.dateKey);
  const days = Number.isFinite(msDelta) ? Math.round(msDelta / 86_400_000) : null;
  const ret = clean.length >= 2 && days != null ? yoyFreeReturn(first.nav, last.nav) : null;
  const cagrPct = clean.length >= 2 && days != null && days >= 30 ? cagr(first.nav, last.nav, days / 365.25) : null;
  const navs = clean.map((p) => p.nav);
  return {
    points: clean.length,
    firstDateKey: first.dateKey,
    lastDateKey: last.dateKey,
    days: clean.length >= 2 ? days : null,
    absReturnPct: ret,
    cagrPct,
    minNav: Math.min(...navs),
    maxNav: Math.max(...navs),
  };
}

function yoyFreeReturn(start: number, end: number): number | null {
  if (!Number.isFinite(start) || !Number.isFinite(end)) return null;
  if (start <= 0 || end <= 0) return null;
  return (end / start - 1) * 100;
}

export function pctChange(start: number | null | undefined, end: number | null | undefined): number | null {
  const fs = finiteOrNull(start);
  const fe = finiteOrNull(end);
  if (fs === null || fe === null) return null;
  return yoyFreeReturn(fs, fe);
}

export function geoMeanPct(rates: (number | null | undefined)[]): number | null {
  const v = finiteList(rates);
  if (v.length === 0) return null;
  let product = 1;
  for (const r of v) {
    if (r <= -100) return null;
    product *= 1 + r / 100;
    if (!Number.isFinite(product) || product <= 0) return null;
  }
  return (Math.pow(product, 1 / v.length) - 1) * 100;
}

export function percentile(values: (number | null | undefined)[], p: number): number | null {
  const v = finiteList(values);
  if (v.length === 0) return null;
  if (v.length === 1) return v[0];
  const s = [...v].sort((a, b) => a - b);
  const clampedP = clamp(p, 0, 100);
  const rank = (clampedP / 100) * (s.length - 1);
  const lo = Math.floor(rank);
  const hi = Math.ceil(rank);
  if (lo === hi) return s[lo];
  return s[lo] + (rank - lo) * (s[hi] - s[lo]);
}

export function zscore(
  value: number | null | undefined,
  meanValue: number | null | undefined,
  stdevValue: number | null | undefined
): number | null {
  const v = finiteOrNull(value);
  const m = finiteOrNull(meanValue);
  const s = finiteOrNull(stdevValue);
  if (v === null || m === null || s === null) return null;
  if (Math.abs(s) < 1e-9) return null;
  const z = (v - m) / s;
  return Number.isFinite(z) ? z : null;
}

function finiteOrNull(x: number | null | undefined): number | null {
  return x === null || x === undefined || !Number.isFinite(x) ? null : x;
}

function finiteList(values: (number | null | undefined)[]): number[] {
  return values.filter((x): x is number => x !== null && x !== undefined && Number.isFinite(x));
}

function finitePairs(
  xs: (number | null | undefined)[],
  ys: (number | null | undefined)[]
): Array<[number, number]> {
  const n = Math.min(xs.length, ys.length);
  const pairs: Array<[number, number]> = [];
  for (let i = 0; i < n; i++) {
    const x = finiteOrNull(xs[i]);
    const y = finiteOrNull(ys[i]);
    if (x !== null && y !== null) pairs.push([x, y]);
  }
  return pairs;
}

export function sampleStdev(values: (number | null | undefined)[]): number | null {
  const v = finiteList(values);
  if (v.length < 2) return null;
  const m = mean(v);
  if (m === null) return null;
  const ss = v.reduce((s, x) => s + (x - m) * (x - m), 0);
  return Math.sqrt(ss / (v.length - 1));
}

export function variance(values: (number | null | undefined)[]): number | null {
  const v = finiteList(values);
  if (v.length < 2) return null;
  const m = mean(v);
  if (m === null) return null;
  return v.reduce((s, x) => s + (x - m) * (x - m), 0) / v.length;
}

export function covariance(
  xs: (number | null | undefined)[],
  ys: (number | null | undefined)[]
): number | null {
  const pairs = finitePairs(xs, ys);
  if (pairs.length < 2) return null;
  const mx = mean(pairs.map((p) => p[0]));
  const my = mean(pairs.map((p) => p[1]));
  if (mx === null || my === null) return null;
  return pairs.reduce((s, [x, y]) => s + (x - mx) * (y - my), 0) / pairs.length;
}

export function correlation(
  xs: (number | null | undefined)[],
  ys: (number | null | undefined)[]
): number | null {
  const pairs = finitePairs(xs, ys);
  if (pairs.length < 3) return null;
  const xsAligned = pairs.map((p) => p[0]);
  const ysAligned = pairs.map((p) => p[1]);
  const cov = covariance(xsAligned, ysAligned);
  const varX = variance(xsAligned);
  const varY = variance(ysAligned);
  if (cov === null || varX === null || varY === null) return null;
  if (varX <= 1e-12 || varY <= 1e-12) return null;
  return cov / Math.sqrt(varX * varY);
}

export function beta(
  xs: (number | null | undefined)[],
  ys: (number | null | undefined)[]
): number | null {
  const pairs = finitePairs(xs, ys);
  if (pairs.length < 2) return null;
  const cov = covariance(pairs.map((p) => p[0]), pairs.map((p) => p[1]));
  const varY = variance(pairs.map((p) => p[1]));
  if (cov === null || varY === null || varY <= 1e-12) return null;
  return cov / varY;
}

export function logReturns(prices: (number | null | undefined)[]): number[] {
  const out: number[] = [];
  for (let i = 1; i < prices.length; i++) {
    const prev = finiteOrNull(prices[i - 1]);
    const cur = finiteOrNull(prices[i]);

    if (prev === null || cur === null || prev <= 0 || cur <= 0) continue;
    out.push(Math.log(cur / prev));
  }
  return out;
}

export function annualizedVolPct(periodStdev: number | null | undefined, periodsPerYear = 252): number | null {
  const s = finiteOrNull(periodStdev);
  if (s === null) return null;
  if (!Number.isFinite(periodsPerYear) || periodsPerYear <= 0) return null;
  return s * Math.sqrt(periodsPerYear) * 100;
}

export function maxDrawdownPct(prices: (number | null | undefined)[]): number | null {

  const v = prices.filter((p): p is number => p !== null && p !== undefined && Number.isFinite(p) && p > 0);
  if (v.length < 2) return null;
  let peak = v[0];
  let worst = 0;
  for (const p of v) {
    if (p > peak) peak = p;
    const dd = (p / peak - 1) * 100;
    if (dd < worst) worst = dd;
  }
  return worst;
}

export function sma(values: (number | null | undefined)[], n: number): (number | null)[] {
  if (!Number.isFinite(n) || Math.floor(n) <= 0) return values.map(() => null);
  const w = Math.floor(n);
  const out: (number | null)[] = [];
  for (let i = 0; i < values.length; i++) {
    if (i + 1 < w) {
      out.push(null);
      continue;
    }
    let ok = true;
    let sum = 0;
    for (let j = i - w + 1; j <= i; j++) {
      const x = finiteOrNull(values[j]);
      if (x === null) {
        ok = false;
        break;
      }
      sum += x;
    }
    out.push(ok ? sum / w : null);
  }
  return out;
}

export function ema(values: (number | null | undefined)[], n: number): (number | null)[] {
  if (!Number.isFinite(n) || Math.floor(n) <= 0) return values.map(() => null);
  const alpha = 2 / (Math.floor(n) + 1);

  let state: number | null = null;
  return values.map((x): number | null => {
    const v = finiteOrNull(x);
    if (v === null) return null;
    const next = state === null ? v : alpha * v + (1 - alpha) * state;
    state = next;
    return next;
  });
}

export function rsi(prices: (number | null | undefined)[], period = 14): number | null {
  if (!Number.isFinite(period) || Math.floor(period) < 1) return null;
  const p = Math.floor(period);

  const changes: number[] = [];
  for (let i = 1; i < prices.length; i++) {
    const prev = finiteOrNull(prices[i - 1]);
    const cur = finiteOrNull(prices[i]);
    if (prev === null || cur === null || prev <= 0 || cur <= 0) continue;
    changes.push(cur - prev);
  }
  if (changes.length < p) return null;
  const first = changes.slice(0, p);
  let avgGain = first.reduce((s, c) => s + Math.max(c, 0), 0) / p;
  let avgLoss = first.reduce((s, c) => s + Math.max(-c, 0), 0) / p;
  for (let i = p; i < changes.length; i++) {
    const c = changes[i];
    avgGain = (avgGain * (p - 1) + Math.max(c, 0)) / p;
    avgLoss = (avgLoss * (p - 1) + Math.max(-c, 0)) / p;
  }
  if (avgLoss < 1e-12) return 100;
  const rs = avgGain / avgLoss;
  return 100 - 100 / (1 + rs);
}

export function linregTrend(points: Array<{ x: number; y: number }>): { slope: number; intercept: number; r2: number } | null {
  const pts = points.filter((pt) => Number.isFinite(pt.x) && Number.isFinite(pt.y));
  if (pts.length < 2) return null;
  const n = pts.length;
  const mx = pts.reduce((s, pt) => s + pt.x, 0) / n;
  const my = pts.reduce((s, pt) => s + pt.y, 0) / n;
  let sxy = 0;
  let sxx = 0;
  for (const pt of pts) {
    sxy += (pt.x - mx) * (pt.y - my);
    sxx += (pt.x - mx) * (pt.x - mx);
  }
  if (Math.abs(sxx) < 1e-12) return null;
  const slope = sxy / sxx;
  const intercept = my - slope * mx;
  let sse = 0;
  let sst = 0;
  for (const pt of pts) {
    sse += Math.pow(pt.y - (intercept + slope * pt.x), 2);
    sst += Math.pow(pt.y - my, 2);
  }
  const r2 = sst < 1e-12 ? 0 : 1 - sse / sst;
  return { slope, intercept, r2 };
}

export function rangePositionPct(
  price: number | null | undefined,
  low: number | null | undefined,
  high: number | null | undefined
): number | null {
  const p = finiteOrNull(price);
  const lo = finiteOrNull(low);
  const hi = finiteOrNull(high);
  if (p === null || lo === null || hi === null) return null;
  if (hi <= lo) return null;
  return clamp(((p - lo) / (hi - lo)) * 100, 0, 100);
}

export function sharpe(
  meanPct: number | null | undefined,
  riskFreePct: number | null | undefined,
  stdevPct: number | null | undefined,
  periodsPerYear = 252
): number | null {
  const m = finiteOrNull(meanPct);
  const rf = finiteOrNull(riskFreePct);
  const s = finiteOrNull(stdevPct);
  if (m === null || rf === null || s === null) return null;
  if (!Number.isFinite(periodsPerYear) || periodsPerYear <= 0) return null;
  if (Math.abs(s) < 1e-12) return null;
  return ((m - rf) / s) * Math.sqrt(periodsPerYear);
}

export function downsideDeviation(returns: (number | null | undefined)[], targetPct = 0): number | null {
  if (!Number.isFinite(targetPct)) return null;
  const r = finiteList(returns);
  if (r.length < 2) return null;
  const shortfalls = r.map((x) => Math.min(x - targetPct, 0));
  const v = shortfalls.reduce((a, x) => a + x * x, 0) / r.length;
  return Math.sqrt(v);
}

export function sortino(
  meanPct: number | null | undefined,
  riskFreePct: number | null | undefined,
  downDevPct: number | null | undefined,
  periodsPerYear = 252
): number | null {
  const m = finiteOrNull(meanPct);
  const rf = finiteOrNull(riskFreePct);
  const d = finiteOrNull(downDevPct);
  if (m === null || rf === null || d === null) return null;
  if (!Number.isFinite(periodsPerYear) || periodsPerYear <= 0) return null;
  if (Math.abs(d) < 1e-12) return null;
  return ((m - rf) / d) * Math.sqrt(periodsPerYear);
}

export function xirr(cashflows: Array<{ dateKey: string; amount: number }>, guess?: number): number | null {

  const flows: Array<{ days: number; amount: number }> = [];
  for (const cf of cashflows) {
    if (typeof cf.dateKey !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(cf.dateKey)) continue;
    const amount = finiteOrNull(cf.amount);
    if (amount === null || amount === 0) continue;
    const ms = Date.parse(`${cf.dateKey}T00:00:00Z`);
    if (!Number.isFinite(ms)) continue;
    flows.push({ days: ms / 86_400_000, amount });
  }
  const hasOutflow = flows.some((f) => f.amount < 0);
  const hasInflow = flows.some((f) => f.amount > 0);
  if (!hasOutflow || !hasInflow) return null;
  const d0 = Math.min(...flows.map((f) => f.days));
  const rel = flows.map((f) => ({ t: (f.days - d0) / 365, amount: f.amount }));
  if (rel.every((f) => f.t === 0)) return null;
  const npv = (r: number): number => rel.reduce((s, f) => s + f.amount / Math.pow(1 + r, f.t), 0);
  const LO = -0.9999;
  const HI = 1000;
  const fLo = npv(LO);
  const fHi = npv(HI);
  if (!Number.isFinite(fLo) || !Number.isFinite(fHi)) return null;
  if (!((fLo > 0 && fHi < 0) || (fLo < 0 && fHi > 0))) return null;
  const scale = rel.reduce((s, f) => s + Math.abs(f.amount), 0);

  let r = finiteOrNull(guess ?? 0.1) ?? 0.1;
  if (r <= LO || r >= HI) r = 0.1;
  for (let i = 0; i < 50; i++) {
    const fr = npv(r);
    if (!Number.isFinite(fr)) break;
    let d = 0;
    for (const f of rel) d += -f.t * f.amount * Math.pow(1 + r, -f.t - 1);
    if (!Number.isFinite(d) || Math.abs(d) < 1e-15) break;
    const next = r - fr / d;
    if (!Number.isFinite(next) || next <= LO || next >= HI) break;
    if (Math.abs(next - r) < 1e-12) {
      r = next;
      break;
    }
    r = next;
  }
  if (Math.abs(npv(r)) <= 1e-7 * scale) return r * 100;

  let lo = LO;
  let hi = HI;
  let flo = fLo;
  for (let i = 0; i < 100; i++) {
    const mid = (lo + hi) / 2;
    const fm = npv(mid);
    if (!Number.isFinite(fm)) return null;
    if (Math.abs(hi - lo) < 1e-12 || fm === 0) {
      lo = mid;
      hi = mid;
      break;
    }
    if (flo > 0 === fm > 0) {
      lo = mid;
      flo = fm;
    } else {
      hi = mid;
    }
  }
  const root = (lo + hi) / 2;
  if (Math.abs(npv(root)) <= 1e-7 * scale) return root * 100;
  return null;
}

export function sipFutureValue(monthly: number, annualRatePct: number, years: number, stepUpAnnualPct?: number): number | null {
  if (!Number.isFinite(monthly) || !Number.isFinite(annualRatePct) || !Number.isFinite(years)) return null;
  if (monthly <= 0 || years <= 0 || annualRatePct <= -100) return null;
  const step = stepUpAnnualPct === undefined ? 0 : stepUpAnnualPct;
  if (!Number.isFinite(step) || step < -100) return null;
  const i = annualRatePct / 100 / 12;
  const n = Math.round(years * 12);
  let fv = 0;
  for (let m = 0; m < n; m++) {

    const deposit = monthly * Math.pow(1 + step / 100, Math.floor(m / 12));
    fv = (fv + deposit) * (1 + i);
  }
  return fv;
}

export function sipForGoal(targetCorpus: number, annualRatePct: number, years: number): number | null {
  if (!Number.isFinite(targetCorpus) || !Number.isFinite(annualRatePct) || !Number.isFinite(years)) return null;
  if (targetCorpus <= 0 || years <= 0 || annualRatePct <= -100) return null;
  const i = annualRatePct / 100 / 12;
  const n = Math.round(years * 12);
  if (n < 1) return null;
  if (Math.abs(i) < 1e-12) return targetCorpus / n;
  const factor = ((1 + i) * (Math.pow(1 + i, n) - 1)) / i;
  if (!Number.isFinite(factor) || factor <= 0) return null;
  return targetCorpus / factor;
}

export function doublingTimeYears(annualRatePct: number | null | undefined): number | null {
  const r = finiteOrNull(annualRatePct);
  if (r === null || r <= 0) return null;
  return Math.log(2) / Math.log(1 + r / 100);
}

export function realReturnPct(nominalPct: number | null | undefined, inflationPct: number | null | undefined): number | null {
  const n = finiteOrNull(nominalPct);
  const i = finiteOrNull(inflationPct);
  if (n === null || i === null) return null;
  if (n <= -100 || i <= -100) return null;
  return ((1 + n / 100) / (1 + i / 100) - 1) * 100;
}

export function treynorRatio(annualReturnPct: number | null, beta: number | null, riskFreePct = 7): number | null {
  const r = finiteOrNull(annualReturnPct);
  const b = finiteOrNull(beta);
  const rf = finiteOrNull(riskFreePct);
  if (r === null || b === null || rf === null) return null;
  if (b <= 0 || Math.abs(b) < 1e-9) return null;
  return (r - rf) / b;
}

export function calmarRatio(annualReturnPct: number | null, maxDrawdownPct: number | null): number | null {
  const r = finiteOrNull(annualReturnPct);
  const d = finiteOrNull(maxDrawdownPct);
  if (r === null || d === null) return null;
  if (Math.abs(d) < 1e-9) return null;
  return r / Math.abs(d);
}

export function jensenAlpha(
  portfolioReturnPct: number | null,
  beta: number | null,
  marketReturnPct: number | null,
  riskFreePct = 7
): number | null {
  const p = finiteOrNull(portfolioReturnPct);
  const b = finiteOrNull(beta);
  const m = finiteOrNull(marketReturnPct);
  const rf = finiteOrNull(riskFreePct);
  if (p === null || b === null || m === null || rf === null) return null;
  return p - (rf + b * (m - rf));
}

export function trackingError(
  returns: (number | null | undefined)[],
  benchmarkReturns: (number | null | undefined)[]
): number | null {
  const pairs = finitePairs(returns, benchmarkReturns);
  if (pairs.length < 2) return null;
  return sampleStdev(pairs.map(([p, b]) => p - b));
}

export function informationRatio(
  portfolioReturnPct: number | null,
  benchmarkReturnPct: number | null,
  tePct: number | null
): number | null {
  const p = finiteOrNull(portfolioReturnPct);
  const b = finiteOrNull(benchmarkReturnPct);
  const te = finiteOrNull(tePct);
  if (p === null || b === null || te === null) return null;
  if (Math.abs(te) < 1e-9) return null;
  return (p - b) / te;
}

export function historicalVaRPct(returns: (number | null | undefined)[], confidencePct = 95): number | null {
  const c = finiteOrNull(confidencePct);
  if (c === null || c < 1 || c > 99) return null;
  if (finiteList(returns).length < 5) return null;
  return percentile(returns, 100 - c);
}

export function cvarPct(returns: (number | null | undefined)[], confidencePct = 95): number | null {
  const varPct = historicalVaRPct(returns, confidencePct);
  if (varPct === null) return null;
  const tail = finiteList(returns).filter((x) => x <= varPct);
  if (tail.length === 0) return null;
  return mean(tail);
}

export function omegaRatio(returns: (number | null | undefined)[], thresholdPct = 0): number | null {
  const t = finiteOrNull(thresholdPct);
  if (t === null) return null;
  const v = finiteList(returns);
  if (v.length < 2) return null;
  let gains = 0;
  let losses = 0;
  for (const r of v) {
    gains += Math.max(r - t, 0);
    losses += Math.max(t - r, 0);
  }
  if (gains === 0 && losses === 0) return null;
  if (losses === 0) return null;
  return gains / losses;
}

export function ulcerIndex(prices: (number | null | undefined)[]): number | null {
  const v = prices.filter((p): p is number => p !== null && p !== undefined && Number.isFinite(p) && p > 0);
  if (v.length < 2) return null;
  let peak = v[0];
  let sumSq = 0;
  for (const p of v) {
    if (p > peak) peak = p;
    const dd = (p / peak - 1) * 100;
    sumSq += dd * dd;
  }
  return Math.sqrt(sumSq / v.length);
}

export function skewness(values: (number | null | undefined)[]): number | null {
  const v = finiteList(values);
  const n = v.length;
  if (n < 3) return null;
  const m = mean(v);
  const s = sampleStdev(v);
  if (m === null || s === null || Math.abs(s) < 1e-12) return null;
  let sum = 0;
  for (const x of v) sum += Math.pow((x - m) / s, 3);
  return (n / ((n - 1) * (n - 2))) * sum;
}

export function excessKurtosis(values: (number | null | undefined)[]): number | null {
  const v = finiteList(values);
  const n = v.length;
  if (n < 4) return null;
  const m = mean(v);
  const s = sampleStdev(v);
  if (m === null || s === null || Math.abs(s) < 1e-12) return null;
  let sum = 0;
  for (const x of v) sum += Math.pow((x - m) / s, 4);
  return ((n * (n + 1)) / ((n - 1) * (n - 2) * (n - 3))) * sum - (3 * (n - 1) * (n - 1)) / ((n - 2) * (n - 3));
}

export function macd(
  prices: (number | null | undefined)[],
  fast = 12,
  slow = 26,
  signal = 9
): { macd: number | null; signal: number | null; histogram: number | null } | null {
  if (!Number.isFinite(fast) || !Number.isFinite(slow) || !Number.isFinite(signal)) return null;
  const f = Math.floor(fast);
  const sl = Math.floor(slow);
  const sg = Math.floor(signal);
  if (f < 1 || sl < 1 || sg < 1) return null;
  if (f >= sl) return null;
  if (finiteList(prices).length < sl + sg) return null;
  const fastE = ema(prices, f);
  const slowE = ema(prices, sl);
  const macdSeries: (number | null)[] = prices.map((_, i) =>
    fastE[i] !== null && slowE[i] !== null ? (fastE[i] as number) - (slowE[i] as number) : null
  );
  const signalSeries = ema(macdSeries, sg);
  const lastMacd = macdSeries.length > 0 ? macdSeries[macdSeries.length - 1] : null;
  const lastSignal = signalSeries.length > 0 ? signalSeries[signalSeries.length - 1] : null;
  const histogram = lastMacd !== null && lastSignal !== null ? lastMacd - lastSignal : null;
  return { macd: lastMacd, signal: lastSignal, histogram };
}

export function bollingerBands(
  prices: (number | null | undefined)[],
  n = 20,
  k = 2
): { upper: number | null; mid: number | null; lower: number | null } | null {
  if (!Number.isFinite(n) || !Number.isFinite(k)) return null;
  const w = Math.floor(n);
  if (w < 2) return null;
  const v = finiteList(prices);
  if (v.length < w) return null;
  const win = v.slice(v.length - w);
  const mid = mean(win);
  const sd = stdev(win);
  if (mid === null || sd === null) return null;
  return { upper: mid + k * sd, mid, lower: mid - k * sd };
}

export function atr(closes: (number | null | undefined)[], n = 14): number | null {
  if (!Number.isFinite(n)) return null;
  const p = Math.floor(n);
  if (p < 1) return null;
  const v = finiteList(closes);
  if (v.length < p + 1) return null;
  const trs: number[] = [];
  for (let i = 1; i < v.length; i++) trs.push(Math.abs(v[i] - v[i - 1]));
  let value = trs.slice(0, p).reduce((s, x) => s + x, 0) / p;
  for (let i = p; i < trs.length; i++) value = ((p - 1) * value + trs[i]) / p;
  return value;
}

export function stochasticPctK(closes: (number | null | undefined)[], n = 14): number | null {
  if (!Number.isFinite(n)) return null;
  const p = Math.floor(n);
  if (p < 1) return null;
  const v = finiteList(closes);
  if (v.length < p) return null;
  const win = v.slice(v.length - p);
  const lo = Math.min(...win);
  const hi = Math.max(...win);
  if (hi - lo < 1e-12) return null;
  const last = v[v.length - 1];
  return ((last - lo) / (hi - lo)) * 100;
}

export function rocPct(prices: (number | null | undefined)[], n = 12): number | null {
  if (!Number.isFinite(n)) return null;
  const p = Math.floor(n);
  if (p < 1) return null;
  const v = finiteList(prices);
  if (v.length < p + 1) return null;
  const back = v[v.length - 1 - p];
  if (back <= 0) return null;
  return (v[v.length - 1] / back - 1) * 100;
}

export function ewmaVolPct(returns: (number | null | undefined)[], lambda = 0.94): number | null {
  const lam = finiteOrNull(lambda);
  if (lam === null || lam <= 0 || lam >= 1) return null;
  const v = finiteList(returns);
  if (v.length < 2) return null;
  let sigma2 = v[0] * v[0];
  for (let i = 1; i < v.length; i++) sigma2 = lam * sigma2 + (1 - lam) * v[i] * v[i];
  return Math.sqrt(sigma2 * 252) * 100;
}

export function timeWeightedReturn(subPeriodReturnsPct: (number | null | undefined)[]): number | null {
  const v = finiteList(subPeriodReturnsPct);
  if (v.length === 0) return null;
  let growth = 1;
  for (const r of v) growth *= 1 + r / 100;
  return (growth - 1) * 100;
}

export interface DuPont3 {
  netMarginPct: number | null;
  assetTurnover: number | null;
  equityMultiplier: number | null;
  roePct: number | null;
}
function dupont3(
  netIncome: number | null | undefined,
  revenue: number | null | undefined,
  totalAssets: number | null | undefined,
  equity: number | null | undefined,
): DuPont3 {
  const ni = finiteOrNull(netIncome);
  const rev = finiteOrNull(revenue);
  const ta = finiteOrNull(totalAssets);
  const eq = finiteOrNull(equity);
  const netMarginPct = rev !== null && rev !== 0 ? (ni === null ? null : (ni / rev) * 100) : null;
  const assetTurnover = ta !== null && ta !== 0 ? (rev === null ? null : rev / ta) : null;
  const equityMultiplier = eq !== null && eq !== 0 ? (ta === null ? null : ta / eq) : null;
  const parts = [netMarginPct === null ? null : netMarginPct / 100, assetTurnover, equityMultiplier];
  const usable = parts.filter((x): x is number => x !== null);
  const roePct = usable.length === 3 ? usable.reduce((p, x) => p * x, 1) * 100 : null;
  return { netMarginPct, assetTurnover, equityMultiplier, roePct };
}

export interface DuPont5 {
  taxBurden: number | null;
  interestBurden: number | null;
  ebitMarginPct: number | null;
  assetTurnover: number | null;
  equityMultiplier: number | null;
  roePct: number | null;
}
function dupont5(
  pat: number | null | undefined,
  pbt: number | null | undefined,
  ebit: number | null | undefined,
  revenue: number | null | undefined,
  totalAssets: number | null | undefined,
  equity: number | null | undefined,
): DuPont5 {
  const patV = finiteOrNull(pat);
  const pbtV = finiteOrNull(pbt);
  const ebitV = finiteOrNull(ebit);
  const revV = finiteOrNull(revenue);
  const d3 = dupont3(pat, revenue, totalAssets, equity);
  const p = finiteOrNull(pbt);
  const e = finiteOrNull(ebit);
  const taxBurden = p !== null && p !== 0 ? (patV === null ? null : patV / p) : null;
  const interestBurden = e !== null && e !== 0 ? (pbtV === null ? null : pbtV / e) : null;
  const ebitMarginPct = revV !== null && revV !== 0 ? (ebitV === null ? null : (ebitV / revV) * 100) : null;
  const parts = [taxBurden, interestBurden, ebitMarginPct === null ? null : ebitMarginPct / 100, d3.assetTurnover, d3.equityMultiplier];
  const usable = parts.filter((x): x is number => x !== null);
  const roePct = usable.length === 5 ? usable.reduce((pr, x) => pr * x, 1) * 100 : null;
  return { taxBurden, interestBurden, ebitMarginPct, assetTurnover: d3.assetTurnover, equityMultiplier: d3.equityMultiplier, roePct };
}

export function sustainableGrowthPct(roePct: number | null | undefined, retentionRatioPct: number | null | undefined): number | null {
  const r = finiteOrNull(roePct);
  const k = finiteOrNull(retentionRatioPct);
  if (r === null || k === null) return null;
  return (r * k) / 100;
}

function retentionRatioPct(dps: number | null | undefined, eps: number | null | undefined): number | null {
  const d = finiteOrNull(dps);
  const e = finiteOrNull(eps);
  if (d === null || e === null || e <= 0) return null;
  return (1 - d / e) * 100;
}

function payoutRatioPct(dps: number | null | undefined, eps: number | null | undefined): number | null {
  const ret = retentionRatioPct(dps, eps);
  return ret === null ? null : 100 - ret;
}

function ruleOf72Years(annualRatePct: number | null | undefined): number | null {
  const r = finiteOrNull(annualRatePct);
  if (r === null || r <= 0) return null;
  return 72 / r;
}

export function pegRatio(pe: number | null | undefined, earningsGrowthPct: number | null | undefined): number | null {
  const p = finiteOrNull(pe);
  const g = finiteOrNull(earningsGrowthPct);
  if (p === null || g === null || p <= 0 || g <= 0) return null;
  return p / g;
}

function pegyRatio(pe: number | null | undefined, earningsGrowthPct: number | null | undefined, dividendYieldPct: number | null | undefined): number | null {
  const p = finiteOrNull(pe);
  const g = finiteOrNull(earningsGrowthPct);
  const y = finiteOrNull(dividendYieldPct) ?? 0;
  if (p === null || g === null || p <= 0 || g + y <= 0) return null;
  return p / (g + y);
}

export function dividendYieldPct(dps: number | null | undefined, price: number | null | undefined): number | null {
  const d = finiteOrNull(dps);
  const p = finiteOrNull(price);
  if (d === null || p === null || p <= 0) return null;
  return (d / p) * 100;
}

function gordonGrowthValue(nextYearDps: number | null | undefined, requiredReturnPct: number | null | undefined, growthPct: number | null | undefined): number | null {
  const d1 = finiteOrNull(nextYearDps);
  const r = finiteOrNull(requiredReturnPct);
  const g = finiteOrNull(growthPct);
  if (d1 === null || r === null || g === null || r - g <= 0) return null;
  return d1 / ((r - g) / 100);
}


function volatilityDragPct(annualVolPct: number | null | undefined): number | null {
  const v = finiteOrNull(annualVolPct);
  if (v === null) return null;
  const s = v / 100;
  return (s * s) / 2 * 100;
}

function avgCostBasis(shares: (number | null | undefined)[], prices: (number | null | undefined)[]): number | null {
  if (shares.length === 0 || shares.length !== prices.length) return null;
  let cost = 0;
  let total = 0;
  for (let i = 0; i < shares.length; i++) {
    const s = finiteOrNull(shares[i]);
    const p = finiteOrNull(prices[i]);
    if (s === null || p === null || s <= 0) return null;
    cost += s * p;
    total += s;
  }
  return total > 0 ? cost / total : null;
}

export function totalReturnPct(startPrice: number | null | undefined, endPrice: number | null | undefined, dividendsPerShare: number | null | undefined): number | null {
  const s = finiteOrNull(startPrice);
  const e = finiteOrNull(endPrice);
  const d = finiteOrNull(dividendsPerShare) ?? 0;
  if (s === null || e === null || s <= 0) return null;
  return ((e + d) / s - 1) * 100;
}

function realCagrPct(nominalCagrPct: number | null | undefined, inflationPct: number | null | undefined): number | null {
  return realReturnPct(nominalCagrPct, inflationPct);
}

function netPresentValue(ratePct: number | null | undefined, cashflows: (number | null | undefined)[]): number | null {
  const r = finiteOrNull(ratePct);
  if (r === null || cashflows.length === 0) return null;
  const disc = 1 + r / 100;
  let npv = 0;
  for (let t = 0; t < cashflows.length; t++) {
    const cf = finiteOrNull(cashflows[t]);
    if (cf === null) return null;
    npv += cf / Math.pow(disc, t);
  }
  return npv;
}

function irr(cashflows: (number | null | undefined)[]): number | null {
  const cf: number[] = [];
  for (const x of cashflows) {
    const v = finiteOrNull(x);
    if (v === null) return null;
    cf.push(v);
  }
  if (cf.length < 2) return null;
  const npvAt = (rPct: number): number => netPresentValue(rPct, cf) ?? 0;
  let lo = -99.9;
  let hi = 1000;
  const loNpv = npvAt(lo);
  const hiNpv = npvAt(hi);
  if (loNpv === 0) return lo;
  if (hiNpv === 0) return hi;
  if (loNpv * hiNpv > 0) return null;
  for (let i = 0; i < 200; i++) {
    const mid = (lo + hi) / 2;
    const midNpv = npvAt(mid);
    if (Math.abs(midNpv) < 1e-9 || hi - lo < 1e-9) return mid;
    if (loNpv * midNpv < 0) {
      hi = mid;
    } else {
      lo = mid;
    }
  }
  return (lo + hi) / 2;
}

export function earningsYieldPct(pe: number | null | undefined): number | null {
  const p = finiteOrNull(pe);
  if (p === null || p <= 0) return null;
  return 100 / p;
}

function dividendCover(eps: number | null | undefined, dps: number | null | undefined): number | null {
  const e = finiteOrNull(eps);
  const d = finiteOrNull(dps);
  if (e === null || d === null || d <= 0) return null;
  return e / d;
}

export interface MathCheck {

  fn: string;

  formula: string;

  input: string;
  expected: number | null;
  actual: number | null;
  pass: boolean;
}

export interface MathSelfTest {
  checks: MathCheck[];
  passed: number;
  failed: number;
  allPass: boolean;
  formulas: number;
}

function numCheck(fn: string, formula: string, input: string, expected: number, actual: number | null, tol = 1e-9): MathCheck {
  const pass = actual !== null && Math.abs(actual - expected) <= tol;
  return { fn, formula, input, expected, actual, pass };
}

function nullCheck(fn: string, formula: string, input: string, actual: number | null): MathCheck {
  return { fn, formula, input, expected: null, actual, pass: actual === null };
}

export function mathSelfTest(): MathSelfTest {
  const checks: MathCheck[] = [
    numCheck("safeDiv", "a / b (null when b ≈ 0)", "210 / 21", 10, safeDiv(210, 21)),
    nullCheck("safeDiv", "a / b (null when b ≈ 0)", "5 / 0", safeDiv(5, 0)),
    nullCheck("safeDiv", "a / b (null when b ≈ 0)", "null / 3", safeDiv(null, 3)),
    nullCheck("safeDiv", "NaN inputs are not a measurement (v4.16.7)", "NaN / 3", safeDiv(NaN, 3)),
    numCheck("avg2", "(a + b) / 2", "(10 + 20) / 2", 15, avg2(10, 20)),
    numCheck("avg2", "(a + b) / 2 (one side null → other)", "avg2(null, 7)", 7, avg2(null, 7)),
    numCheck("avg2", "(a + b) / 2 (one side NaN → other, v4.16.7)", "avg2(NaN, 7)", 7, avg2(NaN, 7)),
    numCheck("cagr", "(end/start)^(1/years) − 1, ×100", "100 → 121 over 2y", 10, cagr(100, 121, 2), 1e-9),
    nullCheck("cagr", "(end/start)^(1/years) − 1, ×100", "start −50 (non-positive)", cagr(-50, 80, 2)),
    nullCheck("cagr", "NaN endpoint is not a measurement (v4.16.7)", "cagr(NaN, 110, 2)", cagr(NaN, 110, 2)),
    numCheck("mean", "Σx / n", "mean [1, 2, 3, 4]", 2.5, mean([1, 2, 3, 4])),
    nullCheck("mean", "NaN is skipped like missing data (v4.16.7)", "mean [NaN]", mean([NaN])),
    numCheck("mean", "NaN is skipped like missing data (v4.16.7)", "mean [1, NaN, 3]", 2, mean([1, NaN, 3])),
    numCheck("stdev", "population σ", "σ [1, 2, 3, 4]", Math.sqrt(1.25), stdev([1, 2, 3, 4]), 1e-12),
    numCheck("median", "middle value (even → mean of middles)", "median [1, 2, 3, 4]", 2.5, median([1, 2, 3, 4])),
    numCheck("median", "middle value", "median [5, 1, 3]", 3, median([5, 1, 3])),
    numCheck("median", "NaN is skipped like missing data (v4.16.7)", "median [NaN, 1, 3]", 2, median([NaN, 1, 3])),
    numCheck("countDefined", "count of non-null", "[1, null, 3, undefined]", 2, countDefined([1, null, 3, undefined])),
    numCheck("clamp", "min(hi, max(lo, x))", "clamp(150, 0, 100)", 100, clamp(150, 0, 100)),
    numCheck("roundTo", "round to dp decimals", "roundTo(3.14159, 2)", 3.14, roundTo(3.14159, 2)),
    numCheck("roundTo", "half-away-from-zero, SYMMETRIC on negatives (v1.9.2-review pin)", "roundTo(−79.5, 0) vs roundTo(79.5, 0)", -80, roundTo(-79.5, 0)),
    numCheck("yoyGrowth", "(curr − prev)/prev × 100 (subtraction form — exact at boundaries)", "100 → 110", 10, yoyGrowth(100, 110)),
    numCheck("yoyGrowth", "subtraction form lands the exact-boundary case on the RIGHT side (was 39.999…9)", "100 → 140", 40, yoyGrowth(100, 140), 1e-12),
    nullCheck("yoyGrowth", "(curr − prev)/prev × 100", "prev = 0", yoyGrowth(0, 110)),
    numCheck("bandScore", "linear map onto [0, max]", "value 15 between 10..20, max 25", 12.5, bandScore(15, 10, 20, 25)),
    numCheck("bandScore", "inverted anchors (low > high) mirror the band — the low anchor earns max (v4.16.8 pin)", "value 15 between 20..10, max 25", 12.5, bandScore(15, 20, 10, 25)),
    numCheck("inverseBandScore", "bandScore mirrored (lower is better)", "value 10 of 10..20, max 25", 25, inverseBandScore(10, 10, 20, 25)),

    numCheck("softBandScore", "mid-band: EXACTLY the linear bandScore (the middle 70% is untouched)", "value 15 between 10..20, max 25", 12.5, softBandScore(15, 10, 20, 25)),
    numCheck("softBandScore", "anchors keep their exact contract", "value 10 → 0 and value 20 → max 25", 0, softBandScore(10, 10, 20, 25)),
    numCheck("softBandScore", "above the high anchor: full marks (exactly today)", "value 25 of 10..20, max 25", 25, softBandScore(25, 10, 20, 25)),
    numCheck("softBandScore", "ease-in zone inner edge (t = δ): value-continuous with the linear segment", "value 11.5 of 10..20, max 25 (linear would be 3.75)", 3.75, softBandScore(11.5, 10, 20, 25)),
    numCheck("softBandScore", "ease-in zone at the max-deviation point z = 1/3: p = δ·z²(2−z) = 5/180 → ×25", "value 10.5 of 10..20, max 25 (linear would be 1.25)", 25 * (0.15 * (1 / 9) * (5 / 3)), softBandScore(10.5, 10, 20, 25), 1e-12),
    numCheck("softBandScore", "ease-out zone (mirrored): 1 − p(1−t) with z = 2/3 → 1 − 0.15·16/27 → ×25", "value 19 of 10..20, max 25 (linear would be 22.5)", 25 * (1 - 0.15 * (16 / 27)), softBandScore(19, 10, 20, 25), 1e-12),
    numCheck("softInverseBandScore", "the soft mirror: max − softBandScore (lower is better, eased anchors)", "value 10.5 of 10..20, max 25 → 25 − 0.6944", 25 - 25 * (0.15 * (1 / 9) * (5 / 3)), softInverseBandScore(10.5, 10, 20, 25), 1e-12),

    numCheck("softPass", "the book threshold is the 50% pivot — value AT the threshold earns exactly half credit", "value 15 vs threshold 15 (min)", 0.5, softPass(15, 15), 1e-12),
    numCheck("softPass", "saturation at threshold + ease → 1.0 (the clear-pass plateau, exactly the binary rule)", "value 17.25 vs threshold 15 (min, ease 2.25)", 1, softPass(17.25, 15), 1e-12),
    numCheck("softPass", "saturation at threshold − ease → 0.0 (the clear-fail plateau, exactly the binary rule)", "value 12.75 vs threshold 15 (min, ease 2.25)", 0, softPass(12.75, 15), 1e-12),
    numCheck("softPass", "the split-adjacent case: 99.7% of the threshold now earns material credit (was 0) — t = 2.205/4.5, h = t²(3−2t)", "value 14.955 vs threshold 15 (min)", Math.pow(2.205 / 4.5, 2) * (3 - 2 * (2.205 / 4.5)), softPass(14.955, 15), 1e-12),
    numCheck("softPass", "\"max\" rules mirror: value AT the ceiling earns 0.5, ease zones either side", "value 1.0 vs threshold 1.0 (max, ease 0.15)", 0.5, softPass(1, 1, { direction: "max" }), 1e-12),
    numCheck("softPass", "\"max\" saturation: value ≤ threshold − ease → 1.0", "value 0.85 vs threshold 1.0 (max)", 1, softPass(0.85, 1, { direction: "max" }), 1e-12),
    numCheck("softPass", "explicit absolute ease overrides the 15% default (quarter-point gradient on a 2% dilution anchor)", "value 2 vs threshold 2 (max, ease 0.3)", 0.5, softPass(2, 2, { direction: "max", ease: 0.3 }), 1e-12),
    numCheck("softPass", "easeCap bounds the gradient: 15% of 199 ≈ 29.85 capped at 5", "value 199 vs threshold 199 (min, easeCap 5)", 0.5, softPass(199, 199, { easeCap: 5 }), 1e-12),
    numCheck("softPass", "zero threshold ⇒ degenerate ease ⇒ the exact binary step (documented fallback)", "value 5 vs threshold 0 (min)", 1, softPass(5, 0)),
    nullCheck("softPass", "value null/NaN/±∞ ⇒ null (the rule abstains — never a guess)", "value null", softPass(null, 15)),
    numCheck("sumDefined", "Σ defined", "[1, 2, null, 4]", 7, sumDefined([1, 2, null, 4])),
    numCheck("weightedAvg", "Σ(w·v) / Σw over w > 0", "[(1, 10), (3, 20)]", 17.5, weightedAvg([{ w: 1, v: 10 }, { w: 3, v: 20 }])),
    nullCheck("weightedAvg", "Σ(w·v) / Σw over w > 0", "all weights 0", weightedAvg([{ w: 0, v: 10 }])),
    numCheck("pctChange", "(end/start − 1) × 100", "200 → 250", 25, pctChange(200, 250)),
    nullCheck("pctChange", "(end/start − 1) × 100", "start = 0", pctChange(0, 250)),
    numCheck("geoMeanPct", "compounding-average of growth rates", "[10%, 21%] → 15.369%", 15.368973, geoMeanPct([10, 21]), 1e-4),
    numCheck("geoMeanPct", "compounding-average of growth rates", "[10, 10, 10] → 10", 10, geoMeanPct([10, 10, 10]), 1e-9),
    numCheck("percentile", "linear interpolation between ranks", "p50 of [1..5]", 3, percentile([1, 2, 3, 4, 5], 50)),
    numCheck("percentile", "linear interpolation between ranks", "p50 of [1, 2, 3, 4]", 2.5, percentile([1, 2, 3, 4], 50)),
    numCheck("percentile", "linear interpolation between ranks", "p90 of [10, 20, 30]", 28, percentile([10, 20, 30], 90)),
    numCheck("zscore", "(x − mean) / σ", "(30 − 20) / 5", 2, zscore(30, 20, 5)),
    nullCheck("zscore", "(x − mean) / σ", "σ = 0", zscore(30, 20, 0)),
    nullCheck("zscore", "non-finite inputs are not a measurement (V1.1.61 hardening)", "zscore(NaN, 20, 5)", zscore(NaN, 20, 5)),
    nullCheck("zscore", "non-finite inputs are not a measurement (V1.1.61 hardening)", "zscore(30, Infinity, 5)", zscore(30, Infinity, 5)),
    numCheck("prevAdjacent", "the prior-year row only when the year is exactly year − 1", "gap year: [2020, 2022] at i=1 → no row (V1.1.61 pin)", 0, prevAdjacent([{ year: 2020 }, { year: 2022 }], 1) ? 1 : 0),
    numCheck("prevAdjacent", "out-of-bounds i never throws (V1.1.61 hardening)", "i = 5 on a 2-row list → no row", 0, prevAdjacent([{ year: 2019 }, { year: 2020 }], 5) ? 1 : 0),
    numCheck("prevAdjacent", "adjacent year: the prior row IS returned", "[2019, 2020] at i=1", 1, prevAdjacent([{ year: 2019 }, { year: 2020 }], 1) ? 1 : 0),
    numCheck(
      "navHistoryStats",
      "tracked-NAV: (last/first − 1) × 100; CAGR only ≥ 30 days",
      "100 → 110 over 365d",
      10,
      navHistoryStats([
        { dateKey: "2024-01-01", nav: 100 },
        { dateKey: "2024-12-31", nav: 110 },
      ]).absReturnPct,
      1e-9
    ),
    numCheck(
      "navHistoryStats",
      "annualised only over ≥ 30-day spans",
      "100 → 110 over 365d (≈ +10.01%)",
      10.0072,
      navHistoryStats([
        { dateKey: "2024-01-01", nav: 100 },
        { dateKey: "2024-12-31", nav: 110 },
      ]).cagrPct,
      1e-2
    ),
    numCheck(
      "navHistoryStats",
      "one NAV point → points 1, returns null",
      "single point",
      1,
      navHistoryStats([{ dateKey: "2024-01-01", nav: 100 }]).points
    ),

    numCheck("sampleStdev", "n−1 sample σ", "s [1, 2, 3, 4] = √(5/3)", Math.sqrt(5 / 3), sampleStdev([1, 2, 3, 4]), 1e-9),
    nullCheck("sampleStdev", "n−1 sample σ", "single point [5]", sampleStdev([5])),
    numCheck("variance", "population σ²", "σ² [1, 2, 3, 4]", 1.25, variance([1, 2, 3, 4])),
    nullCheck("variance", "population σ²", "[null, undefined]", variance([null, undefined])),
    numCheck("covariance", "Σ(x−x̄)(y−ȳ)/n, pairwise-aligned", "cov [1,2,3] vs [2,4,6]", 4 / 3, covariance([1, 2, 3], [2, 4, 6]), 1e-9),
    nullCheck("covariance", "Σ(x−x̄)(y−ȳ)/n, pairwise-aligned", "only 1 shared defined pair", covariance([1, 5], [2])),
    numCheck("correlation", "cov/(σx·σy)", "corr [1,2,3] vs [2,4,6]", 1, correlation([1, 2, 3], [2, 4, 6]), 1e-9),
    numCheck("correlation", "cov/(σx·σy)", "corr [1,2,3] vs [3,2,1]", -1, correlation([1, 2, 3], [3, 2, 1]), 1e-9),
    nullCheck("correlation", "cov/(σx·σy)", "flat series [5,5,5] → σy ≈ 0", correlation([1, 2, 3], [5, 5, 5])),
    numCheck("beta", "cov(x, mkt)/var(mkt)", "beta [2,4,6,8] vs [1,2,3,4]", 2, beta([2, 4, 6, 8], [1, 2, 3, 4]), 1e-9),
    nullCheck("beta", "cov(x, mkt)/var(mkt)", "flat market [5,5,5,5] → var ≈ 0", beta([2, 4, 6, 8], [5, 5, 5, 5])),
    numCheck("logReturns", "ln(p_t/p_{t−1}), consecutive defined pairs", "r[0] of [100, 110]", Math.log(1.1), logReturns([100, 110])[0], 1e-9),
    numCheck("logReturns", "nulls break the pair — skipped, not bridged", "[100, null, 110] → 0 returns", 0, logReturns([100, null, 110]).length),
    numCheck("annualizedVolPct", "σ × √periodsPerYear × 100", "σ = 0.01, 252 periods/yr", 15.874507866387544, annualizedVolPct(0.01), 1e-9),
    nullCheck("annualizedVolPct", "σ × √periodsPerYear × 100", "σ = null", annualizedVolPct(null)),
    numCheck("maxDrawdownPct", "worst (p/peak − 1) × 100", "[100, 120, 60, 90]", -50, maxDrawdownPct([100, 120, 60, 90]), 1e-9),
    numCheck("maxDrawdownPct", "all-rising series → 0 (never positive)", "[10, 11, 12, 13]", 0, maxDrawdownPct([10, 11, 12, 13])),
    nullCheck("maxDrawdownPct", "worst (p/peak − 1) × 100", "[100] alone", maxDrawdownPct([100])),
    numCheck("sma", "mean of n consecutive defined values", "sma([1,2,3,4,5], 3)[4]", 4, sma([1, 2, 3, 4, 5], 3)[4]),
    nullCheck("sma", "mean of n consecutive defined values", "sma([1,2,3,4,5], 3)[1] (window incomplete)", sma([1, 2, 3, 4, 5], 3)[1]),
    numCheck("sma", "n ≤ 0 → all-null output", "null entries of sma([1, 2], 0)", 2, sma([1, 2], 0).filter((x) => x === null).length),
    numCheck("ema", "α = 2/(n+1), seeded with first defined value", "ema([1,2,3], 2)[1] = 5/3", 5 / 3, ema([1, 2, 3], 2)[1], 1e-9),
    numCheck("ema", "α = 2/(n+1), seeded with first defined value", "ema([1,2,3], 2)[2] = 23/9", 23 / 9, ema([1, 2, 3], 2)[2], 1e-9),
    nullCheck("ema", "nulls pause the series (output null there)", "ema([1, null, 3], 2)[1]", ema([1, null, 3], 2)[1]),
    numCheck("ema", "state persists across a pause — no reseed", "ema([1, null, 3], 2)[2] = 7/3", 7 / 3, ema([1, null, 3], 2)[2], 1e-9),
    numCheck("rsi", "Wilder: 100 − 100/(1+RS), α = 1/period", "15 rising prices [1..15], p = 14", 100, rsi([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15])),
    numCheck("rsi", "Wilder: 100 − 100/(1+RS), α = 1/period", "strictly alternating 1,2,1,2… (15 pts)", 50, rsi([1, 2, 1, 2, 1, 2, 1, 2, 1, 2, 1, 2, 1, 2, 1]), 1e-9),
    nullCheck("rsi", "Wilder: 100 − 100/(1+RS), α = 1/period", "14 prices < period+1", rsi([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14])),
    numCheck("linregTrend", "least-squares slope Σ(x−x̄)(y−ȳ)/Σ(x−x̄)²", "[(0,1),(1,3),(2,5)]", 2, linregTrend([{ x: 0, y: 1 }, { x: 1, y: 3 }, { x: 2, y: 5 }])?.slope ?? null, 1e-9),
    numCheck("linregTrend", "r² = 1 − SSE/SST", "[(0,1),(1,3),(2,5)] perfect fit", 1, linregTrend([{ x: 0, y: 1 }, { x: 1, y: 3 }, { x: 2, y: 5 }])?.r2 ?? null, 1e-9),
    nullCheck("linregTrend", "least-squares fit", "all x identical → slope undefined", linregTrend([{ x: 2, y: 1 }, { x: 2, y: 3 }])?.slope ?? null),
    numCheck("rangePositionPct", "(p−low)/(high−low) × 100, clamped [0,100]", "150 in [100, 200]", 50, rangePositionPct(150, 100, 200)),
    numCheck("rangePositionPct", "(p−low)/(high−low) × 100, clamped [0,100]", "250 in [100, 200] → clamps to 100", 100, rangePositionPct(250, 100, 200)),
    nullCheck("rangePositionPct", "(p−low)/(high−low) × 100, clamped [0,100]", "high ≤ low", rangePositionPct(150, 200, 100)),
    numCheck("sharpe", "(mean − rf)/σ × √periodsPerYear", "mean 1%, rf 0%, σ 2%, 252", 7.937253933193772, sharpe(1, 0, 2), 1e-9),
    nullCheck("sharpe", "(mean − rf)/σ × √periodsPerYear", "σ = 0 (no risk → ratio undefined)", sharpe(1, 0, 0)),
    numCheck("downsideDeviation", "LPM₂ √E[min(r − target, 0)²], all periods", "[5, −3, 4, −2] vs 0%", Math.sqrt(3.25), downsideDeviation([5, -3, 4, -2]), 1e-9),
    nullCheck("downsideDeviation", "LPM₂ √E[min(r − target, 0)²], all periods", "single return", downsideDeviation([7])),
    numCheck("sortino", "(mean − rf)/σ↓ × √periodsPerYear", "mean 1%, rf 0%, σ↓ 1.299, 252", 12.220201853215574, sortino(1, 0, Math.sqrt(1.6875)), 1e-9),
    nullCheck("sortino", "(mean − rf)/σ↓ × √periodsPerYear", "σ↓ = 0", sortino(1, 0, 0)),
    numCheck(
      "xirr",
      "money-weighted annual rate: NPV(r) = 0",
      "−100 on 2024-01-01, +110 on 2025-01-01",
      9.971358593414138,
      xirr([{ dateKey: "2024-01-01", amount: -100 }, { dateKey: "2025-01-01", amount: 110 }]),
      1e-6
    ),
    nullCheck(
      "xirr",
      "money-weighted annual rate: NPV(r) = 0",
      "all inflows — needs ≥ 1 outflow",
      xirr([{ dateKey: "2024-01-01", amount: 100 }, { dateKey: "2025-01-01", amount: 110 }])
    ),
    numCheck("sipFutureValue", "monthly annuity-due at r/12, annual step-up", "₹10,000/mo, 12% p.a., 1y", 128093.28043328942, sipFutureValue(10000, 12, 1), 1e-6),
    numCheck("sipFutureValue", "0% rate → plain sum of deposits", "₹10,000/mo, 0% p.a., 1y", 120000, sipFutureValue(10000, 0, 1)),
    nullCheck("sipFutureValue", "monthly annuity-due at r/12", "monthly ≤ 0", sipFutureValue(0, 12, 1)),
    numCheck("sipForGoal", "targetCorpus / FV-factor of ₹1 per month", "₹10,00,000 at 0% over 5y", 1000000 / 60, sipForGoal(1000000, 0, 5), 1e-6),
    numCheck(
      "sipForGoal",
      "inverse of sipFutureValue",
      "corpus = FV(₹10,000/mo, 12%, 1y)",
      10000,
      sipForGoal(sipFutureValue(10000, 12, 1) ?? -1, 12, 1),
      1e-6
    ),
    nullCheck("sipForGoal", "targetCorpus / FV-factor of ₹1 per month", "target ≤ 0", sipForGoal(0, 12, 5)),
    numCheck("doublingTimeYears", "ln2 / ln(1 + r)", "10% per year", 7.272540897341713, doublingTimeYears(10), 1e-9),
    nullCheck("doublingTimeYears", "ln2 / ln(1 + r)", "rate ≤ 0 never doubles", doublingTimeYears(0)),
    numCheck("realReturnPct", "(1 + n)/(1 + i) − 1, ×100", "10% nominal, 5% inflation", 4.761904761904767, realReturnPct(10, 5), 1e-9),
    nullCheck("realReturnPct", "(1 + n)/(1 + i) − 1, ×100", "inflation missing", realReturnPct(10, null)),

    numCheck("treynorRatio", "(annualReturn − riskFree)/beta", "18% − 7% over β 1.2", 55 / 6, treynorRatio(18, 1.2), 1e-9),
    nullCheck("treynorRatio", "(annualReturn − riskFree)/beta", "β = 0 → undefined slope", treynorRatio(18, 0)),
    numCheck("calmarRatio", "annualReturn / |maxDrawdown|", "24% over −12% drawdown", 2, calmarRatio(24, -12)),
    numCheck("calmarRatio", "annualReturn / |maxDrawdown| (either sign, via abs)", "24% over +12% input", 2, calmarRatio(24, 12)),
    nullCheck("calmarRatio", "annualReturn / |maxDrawdown|", "drawdown 0 → undefined", calmarRatio(24, 0)),
    numCheck("jensenAlpha", "rP − (rf + β(rM − rf))", "15%, β 1.1, market 12%, rf 7%", 2.5, jensenAlpha(15, 1.1, 12), 1e-9),
    nullCheck("jensenAlpha", "rP − (rf + β(rM − rf))", "market missing", jensenAlpha(15, 1.1, null)),
    numCheck(
      "trackingError",
      "sample σ of pairwise (rP − rB)",
      "[1,2,–,1,3] vs [0,0,5,0,0] (pair at index 2 dropped)",
      0.9574271077563381,
      trackingError([1, 2, null, 1, 3], [0, 0, 5, 0, 0]),
      1e-9
    ),
    nullCheck("trackingError", "sample σ of pairwise (rP − rB)", "only 1 aligned pair", trackingError([1, 5], [2])),
    numCheck("informationRatio", "(rP − rB)/trackingError", "(14% − 10%)/2", 2, informationRatio(14, 10, 2)),
    nullCheck("informationRatio", "(rP − rB)/trackingError", "TE = 0 → undefined", informationRatio(14, 10, 0)),
    numCheck(
      "historicalVaRPct",
      "percentile of returns at (100 − confidence)%",
      "5th pct of 10 returns",
      -2.775,
      historicalVaRPct([1, -2, 0.5, -1, 2, -3, 0.8, -0.5, 1.5, -2.5]),
      1e-9
    ),
    numCheck(
      "historicalVaRPct",
      "percentile of returns at (100 − confidence)%",
      "90% confidence → 10th pct",
      -2.55,
      historicalVaRPct([1, -2, 0.5, -1, 2, -3, 0.8, -0.5, 1.5, -2.5], 90),
      1e-9
    ),
    nullCheck("historicalVaRPct", "percentile of returns at (100 − confidence)%", "4 returns < 5", historicalVaRPct([1, 2, 3, 4])),
    numCheck(
      "cvarPct",
      "mean of returns ≤ VaR (expected shortfall)",
      "70% confidence, tail [−3, −2.5, −2]",
      -2.5,
      cvarPct([1, -2, 0.5, -1, 2, -3, 0.8, -0.5, 1.5, -2.5], 70),
      1e-9
    ),
    nullCheck(
      "cvarPct",
      "mean of returns ≤ VaR (expected shortfall)",
      "confidence 100 outside [1, 99]",
      cvarPct([1, -2, 0.5, -1, 2, -3, 0.8, -0.5, 1.5, -2.5], 100)
    ),
    numCheck("omegaRatio", "Σmax(r−t,0) / Σmax(t−r,0)", "[1,2,−1,3,−2] at 0%", 2, omegaRatio([1, 2, -1, 3, -2]), 1e-9),
    nullCheck("omegaRatio", "Σmax(r−t,0) / Σmax(t−r,0)", "all gains → unbounded → null", omegaRatio([1, 2, 3])),
    numCheck("ulcerIndex", "√(mean(drawdown%²))", "[100, 110, 99, 105, 90]", 9.4998912564459, ulcerIndex([100, 110, 99, 105, 90]), 1e-9),
    nullCheck("ulcerIndex", "√(mean(drawdown%²))", "single price", ulcerIndex([100])),
    numCheck("skewness", "(n/((n−1)(n−2)))·Σ((x−x̄)/s)³, s = sample σ", "[2, 2, 3, 5] = √2", Math.sqrt(2), skewness([2, 2, 3, 5]), 1e-9),
    nullCheck("skewness", "(n/((n−1)(n−2)))·Σ((x−x̄)/s)³, s = sample σ", "[5, 5, 5] → s = 0, symmetric-degenerate", skewness([5, 5, 5])),
    numCheck("excessKurtosis", "sample excess kurtosis (0 = normal)", "[2, 2, 3, 5] = 1.5", 1.5, excessKurtosis([2, 2, 3, 5]), 1e-9),
    nullCheck("excessKurtosis", "sample excess kurtosis (0 = normal)", "3 points < 4", excessKurtosis([2, 2, 3])),
    numCheck("macd", "ema(fast) − ema(slow); signal = ema(macd)", "prices 10..15, fast 2, slow 3, signal 2", 3661 / 7776, macd([10, 11, 12, 13, 14, 15], 2, 3, 2)?.macd ?? null, 1e-12),
    nullCheck("macd", "ema(fast) − ema(slow); signal = ema(macd)", "3 prices < slow+signal = 5", macd([10, 11, 12], 2, 3, 2)?.macd ?? null),
    numCheck(
      "bollingerBands",
      "SMA(n) ± k·σ (population σ)",
      "[10..100 step 10], n 5, k 2 → upper",
      108.2842712474619,
      bollingerBands([10, 20, 30, 40, 50, 60, 70, 80, 90, 100], 5, 2)?.upper ?? null,
      1e-9
    ),
    nullCheck("bollingerBands", "SMA(n) ± k·σ (population σ)", "10 prices but n = 11", bollingerBands([10, 20, 30, 40, 50, 60, 70, 80, 90, 100], 11)?.upper ?? null),
    numCheck("atr", "close-TR, Wilder RMA ((n−1)·atr + TR)/n", "[10, 12, 11, 13, 12, 14], n 3 = 44/27", 44 / 27, atr([10, 12, 11, 13, 12, 14], 3), 1e-9),
    nullCheck("atr", "close-TR, Wilder RMA ((n−1)·atr + TR)/n", "n closes < n+1", atr([10, 12, 11], 3)),
    numCheck("stochasticPctK", "(last − lowest)/(highest − lowest) × 100", "[10, 20, 30, 25], n 3", 50, stochasticPctK([10, 20, 30, 25], 3)),
    nullCheck("stochasticPctK", "(last − lowest)/(highest − lowest) × 100", "flat window → range 0", stochasticPctK([10, 10, 10, 10], 4)),
    numCheck("rocPct", "(last/(n-back) − 1) × 100, compacted", "[100, 110, –, 121, 133.1], n 2", 21, rocPct([100, 110, null, 121, 133.1], 2), 1e-9),
    nullCheck("rocPct", "(last/(n-back) − 1) × 100, compacted", "3 valid prices < n+1 = 4", rocPct([100, 110, 121], 3)),
    numCheck("ewmaVolPct", "√(λσ² + (1−λ)r²)·√252 × 100", "returns [0.01, 0.02], λ 0.94", 17.2441294358399, ewmaVolPct([0.01, 0.02]), 1e-9),
    nullCheck("ewmaVolPct", "√(λσ² + (1−λ)r²)·√252 × 100", "λ = 0 outside (0, 1)", ewmaVolPct([0.01, 0.02], 0)),
    numCheck("timeWeightedReturn", "(∏(1 + r/100) − 1) × 100, nulls skipped", "[10, −5, 20] → 1.254", 25.4, timeWeightedReturn([10, -5, 20]), 1e-9),
    nullCheck("timeWeightedReturn", "(∏(1 + r/100) − 1) × 100, nulls skipped", "no clean entries", timeWeightedReturn([null, undefined])),

    numCheck("dupont3", "ROE = margin × turnover × equity multiplier", "NI 20, Rev 200, TA 100, Eq 80 → margin 10%, turn 2, mult 1.25", 25, dupont3(20, 200, 100, 80).roePct, 1e-9),
    numCheck("dupont3", "ROE = margin × turnover × equity multiplier", "NI 20, Rev 200, TA 100, Eq 80 → margin 10", 10, dupont3(20, 200, 100, 80).netMarginPct, 1e-9),
    nullCheck("dupont3", "ROE = margin × turnover × equity multiplier", "equity null → roe null", dupont3(20, 200, 100, null).roePct),
    numCheck("dupont5", "ROE = tax × interest × EBIT margin × turnover × multiplier", "PAT 12.6, PBT 18, EBIT 30, Rev 200, TA 100, Eq 90 → 14", 14, dupont5(12.6, 18, 30, 200, 100, 90).roePct, 1e-9),
    nullCheck("dupont5", "ROE = tax × interest × EBIT margin × turnover × multiplier", "EBIT null → roe null", dupont5(12.6, 18, null, 200, 100, 90).roePct),
    numCheck("sustainableGrowthPct", "g = ROE × retention", "ROE 20%, retention 60% → 12", 12, sustainableGrowthPct(20, 60), 1e-9),
    nullCheck("sustainableGrowthPct", "g = ROE × retention", "retention null", sustainableGrowthPct(20, null)),
    numCheck("retentionRatioPct", "(1 − DPS/EPS) × 100", "DPS 2, EPS 5 → 60", 60, retentionRatioPct(2, 5), 1e-9),
    nullCheck("retentionRatioPct", "(1 − DPS/EPS) × 100", "EPS 0", retentionRatioPct(2, 0)),
    numCheck("payoutRatioPct", "DPS/EPS × 100", "DPS 2, EPS 5 → 40", 40, payoutRatioPct(2, 5), 1e-9),
    numCheck("ruleOf72Years", "72 / rate", "12% → 6y", 6, ruleOf72Years(12), 1e-9),
    nullCheck("ruleOf72Years", "72 / rate", "rate 0", ruleOf72Years(0)),
    numCheck("pegRatio", "PE / growth%", "PE 20, growth 10 → 2", 2, pegRatio(20, 10), 1e-9),
    nullCheck("pegRatio", "PE / growth%", "growth 0", pegRatio(20, 0)),
    numCheck("pegyRatio", "PE / (growth% + yield%)", "PE 20, growth 10, yield 2 → 20/12", 1.6666666666666667, pegyRatio(20, 10, 2), 1e-9),
    nullCheck("pegyRatio", "PE / (growth% + yield%)", "growth 0 and yield 0 → denominator 0", pegyRatio(20, 0, 0)),
    numCheck("dividendYieldPct", "DPS / price × 100", "DPS 5, price 250 → 2", 2, dividendYieldPct(5, 250), 1e-9),
    nullCheck("dividendYieldPct", "DPS / price × 100", "price 0", dividendYieldPct(5, 0)),
    numCheck("gordonGrowthValue", "D1 / (r − g)", "D1 4.2, r 12%, g 5% → 60", 60, gordonGrowthValue(4.2, 12, 5), 1e-9),
    nullCheck("gordonGrowthValue", "D1 / (r − g)", "r ≤ g → undefined", gordonGrowthValue(4.2, 5, 5)),
    numCheck("volatilityDragPct", "σ²/2 (in pp)", "30% vol → 4.5pp", 4.5, volatilityDragPct(30), 1e-9),
    nullCheck("volatilityDragPct", "σ²/2 (in pp)", "vol null", volatilityDragPct(null)),
    numCheck("avgCostBasis", "Σ(shares×price) / Σshares", "[(100, 20), (100, 40)] → 30", 30, avgCostBasis([100, 100], [20, 40]), 1e-9),
    nullCheck("avgCostBasis", "Σ(shares×price) / Σshares", "length mismatch", avgCostBasis([100], [20, 40])),
    numCheck("totalReturnPct", "((end + divs)/start − 1) × 100", "200 → 250 with 10 div → 30", 30, totalReturnPct(200, 250, 10), 1e-9),
    numCheck("totalReturnPct", "((end + divs)/start − 1) × 100", "no dividend → 25", 25, totalReturnPct(200, 250, 0), 1e-9),
    nullCheck("totalReturnPct", "((end + divs)/start − 1) × 100", "start 0", totalReturnPct(0, 250, 10)),
    numCheck("realCagrPct", "((1+n)/(1+i) − 1) × 100", "12% nominal, 6% inflation → 5.6603774", 5.660377358490566, realCagrPct(12, 6), 1e-9),
    numCheck("netPresentValue", "Σ CF/(1+r)^t, t from 0", "−1000, 500, 600 @ 10% → −49.5868", -49.586776859504134, netPresentValue(10, [-1000, 500, 600]), 1e-6),
    nullCheck("netPresentValue", "Σ CF/(1+r)^t, t from 0", "null entry", netPresentValue(10, [-1000, null, 600])),
    numCheck("irr", "r where NPV = 0 (bisection)", "−1000, 500, 600 → 6.3934%", 6.393398, irr([-1000, 500, 600]), 1e-3),
    nullCheck("irr", "r where NPV = 0 (bisection)", "no sign change", irr([100, 200])),
    numCheck("earningsYieldPct", "100 / PE", "PE 25 → 4", 4, earningsYieldPct(25), 1e-9),
    nullCheck("earningsYieldPct", "100 / PE", "PE 0", earningsYieldPct(0)),
    numCheck("dividendCover", "EPS / DPS", "EPS 20, DPS 5 → 4", 4, dividendCover(20, 5), 1e-9),
    nullCheck("dividendCover", "EPS / DPS", "DPS 0", dividendCover(20, 0)),
  ];
  const passed = checks.filter((c) => c.pass).length;
  return { checks, passed, failed: checks.length - passed, allPass: passed === checks.length, formulas: checks.length };
}

export function trueRange(prevClose: number | null, o: number, h: number, l: number): number {
  const pc = finiteOrNull(prevClose);
  if (pc === null) return h - l;
  return Math.max(h - l, Math.abs(h - pc), Math.abs(l - pc));
}

export function atrOhlc(
  bars: ReadonlyArray<{ o: number; h: number; l: number; c: number }>,
  period = 14
): number | null {
  if (!Number.isFinite(period)) return null;
  const p = Math.floor(period);
  if (p < 1) return null;
  const clean = bars.filter((b) => Number.isFinite(b.h) && Number.isFinite(b.l) && Number.isFinite(b.c));
  if (clean.length < p + 1) return null;
  const trs: number[] = [trueRange(null, clean[0].o, clean[0].h, clean[0].l)];
  for (let i = 1; i < clean.length; i++) {
    const b = clean[i];
    trs.push(trueRange(clean[i - 1].c, b.o, b.h, b.l));
  }
  let value = trs.slice(0, p).reduce((s, x) => s + x, 0) / p;
  for (let i = p; i < trs.length; i++) value = ((p - 1) * value + trs[i]) / p;
  return value;
}

export function stochasticPercentD(percentK: ReadonlyArray<number | null>, periodD = 3): number | null {
  if (!Number.isFinite(periodD)) return null;
  const d = Math.floor(periodD);
  if (d < 1) return null;
  if (percentK.length < d) return null;
  let sum = 0;
  for (let i = percentK.length - d; i < percentK.length; i++) {
    const v = finiteOrNull(percentK[i]);
    if (v === null) return null;
    sum += v;
  }
  return sum / d;
}

export interface AdxDiResult {
  plusDi: number;
  minusDi: number;
  adx: number;
}

export function adxDi(
  bars: ReadonlyArray<{ h: number; l: number; c: number }>,
  period = 14
): AdxDiResult | null {
  if (!Number.isFinite(period)) return null;
  const p = Math.floor(period);
  if (p < 1) return null;
  const clean = bars.filter((b) => Number.isFinite(b.h) && Number.isFinite(b.l) && Number.isFinite(b.c));
  if (clean.length < 2 * p) return null;
  const plusDm: number[] = [];
  const minusDm: number[] = [];
  const trs: number[] = [];
  for (let i = 1; i < clean.length; i++) {
    const prev = clean[i - 1];
    const cur = clean[i];
    const up = cur.h - prev.h;
    const down = prev.l - cur.l;
    plusDm.push(up > down && up > 0 ? up : 0);
    minusDm.push(down > up && down > 0 ? down : 0);
    trs.push(Math.max(cur.h - cur.l, Math.abs(cur.h - prev.c), Math.abs(cur.l - prev.c)));
  }
  const seed = (xs: number[]): number => xs.slice(0, p).reduce((s, x) => s + x, 0) / p;
  let sPlus = seed(plusDm);
  let sMinus = seed(minusDm);
  let sTr = seed(trs);
  let lastPlusDi = 0;
  let lastMinusDi = 0;
  const dxs: number[] = [];
  const pushDx = (): boolean => {
    if (sTr < 1e-12) return false;
    lastPlusDi = (100 * sPlus) / sTr;
    lastMinusDi = (100 * sMinus) / sTr;
    const diSum = lastPlusDi + lastMinusDi;
    if (diSum < 1e-12) return false;
    dxs.push((100 * Math.abs(lastPlusDi - lastMinusDi)) / diSum);
    return true;
  };
  if (!pushDx()) return null;
  for (let i = p; i < plusDm.length; i++) {
    sPlus = ((p - 1) * sPlus + plusDm[i]) / p;
    sMinus = ((p - 1) * sMinus + minusDm[i]) / p;
    sTr = ((p - 1) * sTr + trs[i]) / p;
    if (!pushDx()) return null;
  }
  let adx = dxs.slice(0, p).reduce((s, x) => s + x, 0) / p;
  for (let i = p; i < dxs.length; i++) adx = ((p - 1) * adx + dxs[i]) / p;
  return { plusDi: lastPlusDi, minusDi: lastMinusDi, adx };
}

export interface DonchianResult {
  upper: number;
  lower: number;
  mid: number;
}

export function donchianChannel(bars: ReadonlyArray<{ h: number; l: number }>, period = 20): DonchianResult | null {
  if (!Number.isFinite(period)) return null;
  const p = Math.floor(period);
  if (p < 1) return null;
  const clean = bars.filter((b) => Number.isFinite(b.h) && Number.isFinite(b.l));
  if (clean.length < p) return null;
  let upper = -Infinity;
  let lower = Infinity;
  for (let i = clean.length - p; i < clean.length; i++) {
    const b = clean[i];
    if (b.h > upper) upper = b.h;
    if (b.l < lower) lower = b.l;
  }
  return { upper, lower, mid: (upper + lower) / 2 };
}

export interface KeltnerResult {
  ema: number;
  upper: number;
  lower: number;
}

export function keltnerChannel(
  closes: ReadonlyArray<number>,
  atr: ReadonlyArray<number | null>,
  period = 20,
  mult = 1.5
): KeltnerResult | null {
  if (!Number.isFinite(period) || !Number.isFinite(mult)) return null;
  const p = Math.floor(period);
  if (p < 1) return null;
  const finiteCloses = closes.filter((c) => Number.isFinite(c));
  if (finiteCloses.length < p) return null;
  const emaSeries = ema([...closes], p);
  const mid = emaSeries.length > 0 ? emaSeries[emaSeries.length - 1] : null;
  if (mid === null) return null;
  let atrValue: number | null = null;
  const end = Math.min(atr.length, closes.length);
  for (let i = end - 1; i >= 0; i--) {
    const v = finiteOrNull(atr[i]);
    if (v !== null) {
      atrValue = v;
      break;
    }
  }
  if (atrValue === null) return null;
  return { ema: mid, upper: mid + mult * atrValue, lower: mid - mult * atrValue };
}

export function vwapCumulative(
  bars: ReadonlyArray<{ h: number; l: number; c: number; volume: number | null; value?: number | null }>,
  startIndex = 0
): number | null {
  if (!Number.isFinite(startIndex)) return null;
  const from = Math.max(0, Math.floor(startIndex));
  let sumValue = 0;
  let sumVolume = 0;
  for (let i = from; i < bars.length; i++) {
    const b = bars[i];
    const vol = finiteOrNull(b.volume);
    if (vol === null || vol <= 0) continue;
    const val = finiteOrNull(b.value);
    if (val !== null) {
      sumValue += val;
      sumVolume += vol;
      continue;
    }
    const h = finiteOrNull(b.h);
    const l = finiteOrNull(b.l);
    const c = finiteOrNull(b.c);
    if (h === null || l === null || c === null) continue;
    sumValue += ((h + l + c) / 3) * vol;
    sumVolume += vol;
  }
  if (sumVolume <= 0) return null;
  return sumValue / sumVolume;
}
