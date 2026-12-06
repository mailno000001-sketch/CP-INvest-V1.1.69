import { median, roundTo } from "./math";
import { madScale } from "./robust-statistics";

export interface YearlyAnchorBands {

  lower: number;

  upper: number;

  n: number;

  basis?: string;
}

export const YEARLY_ANCHOR_MIN_CROSS_SECTION = 8;

export const YEARLY_ANCHOR_LOWER_K_DEFAULT = 1.0;

export const YEARLY_ANCHOR_UPPER_K_DEFAULT = 1.5;

export interface YearlyAnchorOpts {

  lowerK?: number;

  upperK?: number;

  clampMin?: number;

  clampMax?: number;
}

export function yearlyAnchorBands(
  values: number[],
  opts?: YearlyAnchorOpts
): YearlyAnchorBands | null {
  const finite = values.filter((v) => typeof v === "number" && Number.isFinite(v));
  if (finite.length < YEARLY_ANCHOR_MIN_CROSS_SECTION) return null;
  const med = median(finite);
  const spread = madScale(finite);
  if (med === null || spread === null || spread <= 0) return null;
  const lowerK =
    typeof opts?.lowerK === "number" && Number.isFinite(opts.lowerK) && opts.lowerK > 0
      ? opts.lowerK
      : YEARLY_ANCHOR_LOWER_K_DEFAULT;
  const upperK =
    typeof opts?.upperK === "number" && Number.isFinite(opts.upperK) && opts.upperK > 0
      ? opts.upperK
      : YEARLY_ANCHOR_UPPER_K_DEFAULT;
  let lower = med - lowerK * spread;
  let upper = med + upperK * spread;
  if (typeof opts?.clampMin === "number" && Number.isFinite(opts.clampMin)) {
    lower = Math.max(lower, opts.clampMin);
  }
  if (typeof opts?.clampMax === "number" && Number.isFinite(opts.clampMax)) {
    upper = Math.min(upper, opts.clampMax);
  }
  lower = roundTo(lower, 2) ?? lower;
  upper = roundTo(upper, 2) ?? upper;
  if (!(upper > lower)) return null;
  return { lower, upper, n: finite.length };
}
