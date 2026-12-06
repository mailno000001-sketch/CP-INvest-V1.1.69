import { roundTo } from "./math";

export const CYCLE_MIN_MARGIN_YEARS = 4;

export const CYCLE_PEAK_PERCENTILE = 75;

export const CYCLE_PULL_WEIGHT = 0.5;

export const CYCLE_DEFAULT_THROUGH_CYCLE_GROWTH_PCT = 12;

export interface CyclePositionInput {

  marginHistoryPct: number[];

  growthBasePct: number | null;

  throughCycleGrowthPct?: number | null;
}

export interface CyclePositionResult {

  marginPercentile: number;

  peakAssumption: boolean;

  adjustedGrowthBasePct: number;

  warning: string | null;
}

function numOrNull(x: number | null | undefined): number | null {
  return x === null || x === undefined || !Number.isFinite(x) ? null : x;
}

function percentileLabel(p: number): string {
  return Number.isInteger(p) ? ordinal(p) : `${p}th`;
}

function ordinal(n: number): string {
  const v = Math.round(n);
  const mod100 = v % 100;
  if (mod100 >= 11 && mod100 <= 13) return `${v}th`;
  switch (v % 10) {
    case 1:
      return `${v}st`;
    case 2:
      return `${v}nd`;
    case 3:
      return `${v}rd`;
    default:
      return `${v}th`;
  }
}

export function computeCyclePosition(input: CyclePositionInput): CyclePositionResult | null {
  const growthBase = numOrNull(input.growthBasePct);
  if (growthBase === null) return null;

  const margins = (Array.isArray(input.marginHistoryPct) ? input.marginHistoryPct : []).filter(
    (m) => typeof m === "number" && Number.isFinite(m),
  );
  if (margins.length < CYCLE_MIN_MARGIN_YEARS) return null;

  const latest = margins[margins.length - 1];
  let rankUnits = 0;
  for (const m of margins) {
    if (m < latest) rankUnits += 1;
    else if (m === latest) rankUnits += 0.5;
  }
  const marginPercentile = roundTo((rankUnits / margins.length) * 100, 1) ?? 0;

  const throughCycleProvided = numOrNull(input.throughCycleGrowthPct);
  const throughCycle = throughCycleProvided !== null ? throughCycleProvided : CYCLE_DEFAULT_THROUGH_CYCLE_GROWTH_PCT;

  const peakAssumption = marginPercentile >= CYCLE_PEAK_PERCENTILE && growthBase > throughCycle;

  const adjustedGrowthBasePct = roundTo(
    peakAssumption
      ? CYCLE_PULL_WEIGHT * growthBase + (1 - CYCLE_PULL_WEIGHT) * throughCycle
      : growthBase,
    2,
  ) as number;

  const warning = peakAssumption
    ? `Peak-margins assumption detected — margins at the ${percentileLabel(marginPercentile)} percentile of their own history; growth base pulled 50% toward the through-cycle rate${
        throughCycleProvided !== null
          ? ""
          : ` (${CYCLE_DEFAULT_THROUGH_CYCLE_GROWTH_PCT}%/yr default line — no through-cycle series stored)`
      }`
    : null;

  return {
    marginPercentile,
    peakAssumption,
    adjustedGrowthBasePct,
    warning,
  };
}
