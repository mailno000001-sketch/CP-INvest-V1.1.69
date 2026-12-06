import { clamp, roundTo } from "./math";

export const EVENT_TILT_SHRINKAGE_PRIOR_SAMPLES = 20;

export const EVENT_TILT_SIGN_FLIP_MIN_N = 40;

export const EVENT_TILT_EMPIRICAL_CAP_MULT = 1.5;

export interface EventTiltCalibrationInput {

  kind?: string | null;

  priorPct: number | null;

  medianExcess90dPct?: number | null;

  n?: number | null;
}

export interface EventTiltCalibration {

  tiltPct: number;

  weight: number;

  n: number;

  note: string;
}

export interface EventTiltCalibrationRow {

  kind: string;

  priorPct: number;

  tiltPct: number;
  n: number;
  weight: number;
  note: string;
}

function numOrNull(x: number | null | undefined): number | null {
  return x === null || x === undefined || Number.isNaN(x) || !Number.isFinite(x) ? null : x;
}

function signed1(x: number): string {
  return `${x > 0 ? "+" : ""}${x.toFixed(1)}`.replace("-", "−");
}

export function calibrateEventTilt(input: EventTiltCalibrationInput): EventTiltCalibration | null {
  const prior = numOrNull(input.priorPct);
  const empiricalRaw = numOrNull(input.medianExcess90dPct);
  const n = numOrNull(input.n);

  if (prior === null || empiricalRaw === null || n === null || n <= 0) return null;

  const kind = typeof input.kind === "string" && input.kind.trim().length > 0 ? input.kind.trim() : "event";

  const w = n / (n + EVENT_TILT_SHRINKAGE_PRIOR_SAMPLES);

  const cap = EVENT_TILT_EMPIRICAL_CAP_MULT * Math.abs(prior);
  const empirical = clamp(empiricalRaw, -cap, cap);

  let tilt = prior * (1 - w) + empirical * w;

  if (n < EVENT_TILT_SIGN_FLIP_MIN_N) {
    if (prior > 0) tilt = Math.max(tilt, 0);
    else if (prior < 0) tilt = Math.min(tilt, 0);

  }

  const tiltPct = roundTo(tilt, 2) ?? 0;
  const weight = roundTo(w, 2) ?? 0;
  const note = `${kind} tilt ${signed1(prior)} → ${signed1(tiltPct)} (${n} events, weight ${weight.toFixed(2)})`;
  return { tiltPct, weight, n, note };
}
