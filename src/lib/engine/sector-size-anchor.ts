import { roundTo } from "./math";
import { yearlyAnchorBands, type YearlyAnchorBands, type YearlyAnchorOpts } from "./yearly-anchor";

export const SIZE_BAND_LARGE_CR = 100_000;

export const SIZE_BAND_MID_CR = 25_000;

export type SizeClass = "LARGE" | "MID" | "SMALL";

export function sizeClassOf(marketCapCr: number | null | undefined): SizeClass | null {
  if (typeof marketCapCr !== "number" || !Number.isFinite(marketCapCr)) return null;
  if (marketCapCr >= SIZE_BAND_LARGE_CR) return "LARGE";
  if (marketCapCr >= SIZE_BAND_MID_CR) return "MID";
  return "SMALL";
}

export const PEER_PERCENTILE_MIN_N = 5;

export interface CohortPercentileRank {

  percentile: number;

  n: number;
}

export function cohortPercentileRank(
  cohortValues: ReadonlyArray<number | null | undefined>,
  value: number,
): CohortPercentileRank | null {
  if (typeof value !== "number" || !Number.isFinite(value)) return null;
  const usable = (Array.isArray(cohortValues) ? cohortValues : []).filter(
    (v): v is number => typeof v === "number" && Number.isFinite(v),
  );
  if (usable.length < PEER_PERCENTILE_MIN_N) return null;
  let below = 0;
  let ties = 0;
  for (const v of usable) {
    if (v < value) below++;
    else if (v === value) ties++;
  }
  const pct = roundTo(((below + 0.5 * ties) / usable.length) * 100, 1);
  if (pct === null) return null;
  return { percentile: pct, n: usable.length };
}

export const SECTOR_ANCHOR_SHRINK_K = 12;

export function sectorSizeAnchorBand(
  cohortValues: ReadonlyArray<number | null | undefined>,
  lensBand: YearlyAnchorBands | null,
  opts?: YearlyAnchorOpts,
): YearlyAnchorBands | null {
  if (lensBand === null) return null;
  const finite = (Array.isArray(cohortValues) ? cohortValues : []).filter(
    (v): v is number => typeof v === "number" && Number.isFinite(v),
  );
  const cohortBand = yearlyAnchorBands(finite, opts);
  if (cohortBand === null) return lensBand;
  const k = cohortBand.n / (cohortBand.n + SECTOR_ANCHOR_SHRINK_K);
  const lower = roundTo(k * cohortBand.lower + (1 - k) * lensBand.lower, 2);
  const upper = roundTo(k * cohortBand.upper + (1 - k) * lensBand.upper, 2);
  if (lower === null || upper === null || !(upper > lower)) return lensBand;
  return {
    lower,
    upper,
    n: cohortBand.n,
    basis: `sector×size cohort n=${cohortBand.n}, EB-shrunk toward the lens band (k=${k.toFixed(2)})`,
  };
}
