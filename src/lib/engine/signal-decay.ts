import { clamp } from "./math";

export const SIGNAL_HALF_LIFE_DEFAULT_MONTHS = 6;

export const SIGNAL_HALF_LIFE_MIN_MONTHS = 2;
export const SIGNAL_HALF_LIFE_MAX_MONTHS = 24;

export const SIGNAL_HALF_LIFE_MIN_HORIZONS = 3;

export const SIGNAL_HALF_LIFE_MIN_SAMPLES_PER_HORIZON = 5;

export const SIGNAL_HALF_LIVES_SETTING_KEY = "signal-half-lives";

export interface HalfLifeHorizonSample {

  horizonMonths: number;

  agreementRate: number;

  n: number;
}

export interface HalfLifeFit {

  halfLifeMonths: number;

  clamped: boolean;

  horizonsUsed: number;

  samplesTotal: number;

  slopePerMonth: number;
}

const isNum = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x);

export function measureHalfLifeMonths(samples: HalfLifeHorizonSample[]): HalfLifeFit | null {
  if (!Array.isArray(samples)) return null;

  const byHorizon = new Map<number, { rateSum: number; nSum: number }>();
  for (const s of samples) {
    if (s == null || !isNum(s.horizonMonths) || !isNum(s.agreementRate) || !isNum(s.n)) continue;
    if (s.horizonMonths < 1) continue;
    if (s.agreementRate <= 0.5 || s.agreementRate > 1) continue;
    if (s.n < SIGNAL_HALF_LIFE_MIN_SAMPLES_PER_HORIZON) continue;
    const key = s.horizonMonths;
    const prev = byHorizon.get(key) ?? { rateSum: 0, nSum: 0 };
    prev.rateSum += s.agreementRate * s.n;
    prev.nSum += s.n;
    byHorizon.set(key, prev);
  }
  if (byHorizon.size < SIGNAL_HALF_LIFE_MIN_HORIZONS) return null;

  let sumW = 0;
  let sumWX = 0;
  let sumWY = 0;
  for (const [h, agg] of byHorizon) {
    const w = agg.nSum;
    sumW += w;
    sumWX += w * h;
    sumWY += w * Math.log(agg.rateSum / agg.nSum - 0.5);
  }
  const xBar = sumWX / sumW;
  const yBar = sumWY / sumW;
  let num = 0;
  let den = 0;
  let samplesTotal = 0;
  for (const [h, agg] of byHorizon) {
    const w = agg.nSum;
    num += w * (h - xBar) * (Math.log(agg.rateSum / agg.nSum - 0.5) - yBar);
    den += w * (h - xBar) * (h - xBar);
    samplesTotal += agg.nSum;
  }
  if (den <= 0) return null;
  const slope = num / den;
  if (!(slope < 0)) return null;

  const rawHl = Math.LN2 / -slope;
  const clamped = rawHl < SIGNAL_HALF_LIFE_MIN_MONTHS || rawHl > SIGNAL_HALF_LIFE_MAX_MONTHS;
  const halfLifeMonths =
    Math.round(clamp(rawHl, SIGNAL_HALF_LIFE_MIN_MONTHS, SIGNAL_HALF_LIFE_MAX_MONTHS) * 10) / 10;
  return {
    halfLifeMonths,
    clamped,
    horizonsUsed: byHorizon.size,
    samplesTotal,
    slopePerMonth: slope,
  };
}

export function decayContribution(
  contributionPct: number,
  monthsElapsed: number,
  halfLifeMonths: number,
): number {
  const c = isNum(contributionPct) ? contributionPct : 0;
  const elapsed = isNum(monthsElapsed) && monthsElapsed > 0 ? monthsElapsed : 0;
  const hl = isNum(halfLifeMonths) && halfLifeMonths > 0 ? halfLifeMonths : SIGNAL_HALF_LIFE_DEFAULT_MONTHS;
  return c * Math.pow(0.5, elapsed / hl);
}

export function parseHalfLifeSet(raw: string | null | undefined): Record<string, number> | null {
  if (typeof raw !== "string" || raw.trim().length === 0) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) return null;
  const out: Record<string, number> = {};
  for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
    if (typeof k !== "string" || k.length === 0) continue;
    if (typeof v !== "number" || !Number.isFinite(v)) continue;
    out[k] = clamp(v, SIGNAL_HALF_LIFE_MIN_MONTHS, SIGNAL_HALF_LIFE_MAX_MONTHS);
  }
  return Object.keys(out).length > 0 ? out : null;
}
