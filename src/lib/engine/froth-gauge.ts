import { clamp, roundTo } from "./math";

export interface FrothGaugeInput {

  newHighs52w: number | null;

  newLows52w: number | null;

  universeCount: number | null;

  topSectorSharePct: number | null;

  smallcapMinusNifty90dPct: number | null;
}

export type FrothLabel = "QUIET" | "HEALTHY" | "WARM" | "FROTHY";

export interface FrothGaugeResult {

  score: number;
  label: FrothLabel;

  drivers: string[];

  regimeTiltPct: 0 | -1 | -2 | -3;
}

export const FROTH_BREADTH_BASE = 0.5;

export const FROTH_BREADTH_SPAN = 0.4;

export const FROTH_CONC_BASE_PCT = 40;

export const FROTH_CONC_SPAN = 60;

export const FROTH_DIVERGENCE_BASE_PP = 10;

export const FROTH_DIVERGENCE_SPAN_PP = 25;

export const FROTH_QUIET_BELOW = 40;

export const FROTH_HEALTHY_BELOW = 60;

export const FROTH_FROTHY_AT = 75;

export const FROTH_TILT_WARM_AT = 60;
export const FROTH_TILT_FROTHY_AT = 75;
export const FROTH_TILT_EXTREME_AT = 85;

function countOrNull(x: number | null | undefined): number | null {
  return x === null || x === undefined || !Number.isFinite(x) || x < 0 ? null : x;
}

function labelOf(score: number): FrothLabel {
  if (score < FROTH_QUIET_BELOW) return "QUIET";
  if (score < FROTH_HEALTHY_BELOW) return "HEALTHY";
  if (score < FROTH_FROTHY_AT) return "WARM";
  return "FROTHY";
}

function tiltOf(score: number): 0 | -1 | -2 | -3 {
  if (score >= FROTH_TILT_EXTREME_AT) return -3;
  if (score >= FROTH_TILT_FROTHY_AT) return -2;
  if (score >= FROTH_TILT_WARM_AT) return -1;
  return 0;
}

export function computeFrothGauge(input: FrothGaugeInput): FrothGaugeResult | null {
  const highs = countOrNull(input.newHighs52w);
  const lows = countOrNull(input.newLows52w);
  const universeCount = countOrNull(input.universeCount);
  const topSectorSharePct =
    input.topSectorSharePct === null || input.topSectorSharePct === undefined || !Number.isFinite(input.topSectorSharePct)
      ? null
      : clamp(input.topSectorSharePct, 0, 100);
  const spread = Number.isFinite(input.smallcapMinusNifty90dPct as number)
    ? (input.smallcapMinusNifty90dPct as number)
    : null;

  const legs: number[] = [];
  const drivers: string[] = [];

  if (highs !== null && lows !== null && highs > 0) {
    const ratio = highs / (highs + lows);
    const leg = clamp((ratio - FROTH_BREADTH_BASE) / FROTH_BREADTH_SPAN, 0, 1) * 100;
    legs.push(leg);
    drivers.push(
      `Breadth: ${highs} of the ${universeCount != null ? `${universeCount}-name ` : ""}universe at 52-week highs vs ${lows} at lows → ${(roundTo(ratio, 2) ?? 0).toFixed(2)} of extremes at highs → ${roundTo(leg, 1)}`
    );
  }

  if (topSectorSharePct !== null) {
    const leg = clamp(topSectorSharePct - FROTH_CONC_BASE_PCT, 0, FROTH_CONC_SPAN) / (FROTH_CONC_SPAN / 100);
    legs.push(leg);
    drivers.push(
      `Concentration: the top-3 sectors carry ${roundTo(topSectorSharePct, 1)}% of the market's positive sector returns → ${roundTo(leg, 1)}`
    );
  }

  if (spread !== null) {
    const leg = clamp((spread - FROTH_DIVERGENCE_BASE_PP) / FROTH_DIVERGENCE_SPAN_PP, 0, 1) * 100;
    legs.push(leg);
    drivers.push(
      `Divergence: smallcaps ${spread >= 0 ? "+" : "−"}${Math.abs(roundTo(spread, 1) ?? 0)}pp vs Nifty over 90 days → ${roundTo(leg, 1)}${leg === 100 ? " (a full melt-up)" : ""}`
    );
  }

  if (legs.length === 0) return null;

  const score = Math.round(legs.reduce((s, v) => s + v, 0) / legs.length);
  return {
    score,
    label: labelOf(score),
    drivers,
    regimeTiltPct: tiltOf(score),
  };
}
