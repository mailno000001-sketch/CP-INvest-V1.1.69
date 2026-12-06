import { mean, sma } from "./math";

export const MARKOV_MIN_TRANSITIONS = 5;

export const MARKOV_SUFFICIENT_PER_STATE = 10;

const FIT_HORIZON_PERIODS = 12;

export interface TwoStateFit {
  p00: number;
  p11: number;
  stationary0: number;
  expectedOccupancy0: number;
  transitionsFrom0: number;
  transitionsFrom1: number;
  sufficientData: boolean;
}

function isState(x: 0 | 1 | null | undefined): x is 0 | 1 {
  return x === 0 || x === 1;
}

export function estimateTwoStateTransition(
  regimeSeries: Array<0 | 1 | null | undefined>,
): TwoStateFit | null {

  let n00 = 0;
  let n01 = 0;
  let n10 = 0;
  let n11 = 0;
  for (let i = 0; i < regimeSeries.length - 1; i++) {
    const a = regimeSeries[i];
    const b = regimeSeries[i + 1];
    if (!isState(a) || !isState(b)) continue;
    if (a === 0 && b === 0) n00++;
    else if (a === 0 && b === 1) n01++;
    else if (a === 1 && b === 0) n10++;
    else n11++;
  }

  const transitionsFrom0 = n00 + n01;
  const transitionsFrom1 = n10 + n11;
  const total = transitionsFrom0 + transitionsFrom1;
  if (total < MARKOV_MIN_TRANSITIONS) return null;

  if (transitionsFrom0 === 0 || transitionsFrom1 === 0) {

    return null;
  }

  const p00 = n00 / transitionsFrom0;
  const p11 = n11 / transitionsFrom1;

  const denominator = 2 - p00 - p11;
  const stationary0 = denominator > 0 ? (1 - p11) / denominator : 0.5;

  let p0 = stationary0;
  let p1 = 1 - stationary0;
  const states0: number[] = [];
  for (let t = 0; t < FIT_HORIZON_PERIODS; t++) {
    const next0 = p0 * p00 + p1 * (1 - p11);
    const next1 = p0 * (1 - p00) + p1 * p11;
    p0 = next0;
    p1 = next1;
    states0.push(p0);
  }
  const expectedOccupancy0 = mean(states0) ?? stationary0;

  return {
    p00,
    p11,
    stationary0,
    expectedOccupancy0,
    transitionsFrom0,
    transitionsFrom1,
    sufficientData:
      transitionsFrom0 >= MARKOV_SUFFICIENT_PER_STATE &&
      transitionsFrom1 >= MARKOV_SUFFICIENT_PER_STATE,
  };
}

export function expectedRegimeTilt(input: {
  tiltCurrentPct: number;
  currentState: 0 | 1;
  p00: number;
  p11: number;
  horizonPeriods: number;
}): { expectedTiltPct: number; occupancyCurrent: number; flipProbability: number } | null {
  const tilt = Number.isFinite(input.tiltCurrentPct) ? input.tiltCurrentPct : null;
  const p00 = Number.isFinite(input.p00) ? input.p00 : null;
  const p11 = Number.isFinite(input.p11) ? input.p11 : null;
  const H = Number.isFinite(input.horizonPeriods) ? Math.floor(input.horizonPeriods) : null;
  if (tilt === null || p00 === null || p11 === null || H === null) return null;
  if (p00 < 0 || p00 > 1 || p11 < 0 || p11 > 1) return null;
  if (H < 1 || H > 60) return null;
  if (input.currentState !== 0 && input.currentState !== 1) return null;

  let p0 = input.currentState === 0 ? 1 : 0;
  let p1 = input.currentState === 1 ? 1 : 0;
  const atCurrent: number[] = [];
  for (let t = 0; t < H; t++) {
    const next0 = p0 * p00 + p1 * (1 - p11);
    const next1 = p0 * (1 - p00) + p1 * p11;
    p0 = next0;
    p1 = next1;
    atCurrent.push(input.currentState === 0 ? p0 : p1);
  }

  const occupancyCurrent = mean(atCurrent) ?? 0;
  const flipProbability = 1 - (input.currentState === 0 ? p0 : p1);
  return {
    expectedTiltPct: tilt * occupancyCurrent,
    occupancyCurrent,
    flipProbability,
  };
}

export function regimeSeriesFromCloses(
  closes: Array<number | null | undefined>,
  smaWindow = 200,
): Array<0 | 1> | null {
  if (!Number.isFinite(smaWindow) || Math.floor(smaWindow) < 1) return null;
  const w = Math.floor(smaWindow);
  const s = sma(closes, w);

  const out: Array<0 | 1> = [];
  for (let i = w - 1; i < closes.length; i++) {
    const close = Number.isFinite(closes[i]) ? (closes[i] as number) : null;
    const avg = s[i];
    if (close === null || avg === null) continue;
    out.push(close > avg ? 1 : 0);
  }

  if (out.length < 30) return null;
  return out;
}
