import { clamp, roundTo } from "./math";

export const EXPECTATIONS_GAP_LABEL_THRESHOLD_PCT = 5;

export const EXPECTATIONS_GAP_TILT_SCALE = 0.25;

export const EXPECTATIONS_GAP_TILT_MAX_PCT = 6;

export const EXPECTATIONS_GAP_LABEL_HEADWIND = "MARKET PRICED FOR MORE — headwind";
export const EXPECTATIONS_GAP_LABEL_TAILWIND = "MARKET PRICED FOR LESS — tailwind";
export const EXPECTATIONS_GAP_LABEL_BALANCED = "EXPECTATIONS ROUGHLY BALANCED";

export interface ExpectationsGapInput {

  impliedGrowthPct?: number | null;

  consensusGrowthPct?: number | null;
}

export interface ExpectationsGapResult {

  gapPct: number;

  tiltPct: number;

  label: string;
}

function numOrNull(x: number | null | undefined): number | null {
  return x === null || x === undefined || Number.isNaN(x) || !Number.isFinite(x) ? null : x;
}

export function computeExpectationsGap(input: ExpectationsGapInput): ExpectationsGapResult | null {
  const implied = numOrNull(input.impliedGrowthPct);
  const consensus = numOrNull(input.consensusGrowthPct);
  if (implied === null || consensus === null) return null;

  const gapRaw = implied - consensus;
  const gapPct = roundTo(gapRaw, 1) ?? 0;

  const tiltPct =
    (roundTo(clamp(-gapPct * EXPECTATIONS_GAP_TILT_SCALE, -EXPECTATIONS_GAP_TILT_MAX_PCT, EXPECTATIONS_GAP_TILT_MAX_PCT), 2) ?? 0) + 0;
  const label =
    gapPct >= EXPECTATIONS_GAP_LABEL_THRESHOLD_PCT
      ? EXPECTATIONS_GAP_LABEL_HEADWIND
      : gapPct <= -EXPECTATIONS_GAP_LABEL_THRESHOLD_PCT
        ? EXPECTATIONS_GAP_LABEL_TAILWIND
        : EXPECTATIONS_GAP_LABEL_BALANCED;
  return { gapPct, tiltPct, label };
}
