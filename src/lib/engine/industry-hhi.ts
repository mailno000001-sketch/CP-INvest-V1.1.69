import { linregTrend, roundTo } from "./math";

export interface IndustryHhiYear {
  year: number;
  revenues?: number[];
  shares?: number[];
}

export interface IndustryHhiResult {
  perYear: Array<{ year: number; hhi: number | null; effectiveN: number | null }>;
  nYearsUsed: number;
  nYearsSkipped: number;
  hhiFirst: number | null;
  hhiLast: number | null;
  deltaPoints: number | null;
  slopePerYear: number | null;
  verdict: "insufficient-data" | "consolidating" | "fragmenting" | "stable";
  note: string;
}

const HHI_MIN_YEARS = 3;

const HHI_SUM_BAND = 0.05;

const HHI_STABLE_DELTA_POINTS = 100;
const HHI_STABLE_SLOPE_POINTS = 10;

function finiteOrNull(x: number | null | undefined): number | null {
  return x === null || x === undefined || !Number.isFinite(x) ? null : x;
}

function sharesForYear(entry: IndustryHhiYear): number[] | null {
  const hasShares = entry.shares !== undefined && entry.shares !== null;
  const hasRevenues = entry.revenues !== undefined && entry.revenues !== null;

  if (hasShares) {

    return Array.isArray(entry.shares) ? entry.shares : null;
  }
  if (hasRevenues) {
    const revs = entry.revenues;
    if (!Array.isArray(revs) || revs.length < 2) return null;
    let total = 0;
    for (const r of revs) {

      if (!Number.isFinite(r) || r <= 0) return null;
      total += r;
    }

    return revs.map((r) => r / total);
  }
  return null;
}

export function hhiFromShares(shares: number[]): number | null {
  if (!Array.isArray(shares)) return null;
  if (shares.length < 2) return null;
  let sum = 0;
  let sumSq = 0;
  for (const s of shares) {
    if (!Number.isFinite(s) || s < 0) return null;
    sum += s;
    sumSq += s * s;
  }
  if (sum < 1 - HHI_SUM_BAND || sum > 1 + HHI_SUM_BAND) return null;
  return roundTo(10000 * sumSq, 1);
}

export function effectiveNFromHhi(hhi: number | null): number | null {
  const h = finiteOrNull(hhi);
  if (h === null || h <= 0) return null;
  return roundTo(10000 / h, 3);
}

export function industryHhiTrend(years: IndustryHhiYear[]): IndustryHhiResult {

  const raw = Array.isArray(years) ? years : [];

  const labeled: Array<{ year: number; entry: IndustryHhiYear }> = [];
  let nYearsSkipped = 0;
  for (const e of raw) {
    if (e === null || typeof e !== "object") {
      nYearsSkipped++;
      continue;
    }
    const y = (e as IndustryHhiYear).year;
    if (!Number.isFinite(y)) {
      nYearsSkipped++;
      continue;
    }
    labeled.push({ year: y, entry: e as IndustryHhiYear });
  }

  labeled.sort((a, b) => a.year - b.year);

  const perYear: IndustryHhiResult["perYear"] = [];
  const usable: Array<{ year: number; hhi: number; effectiveN: number | null }> = [];
  for (const { year, entry } of labeled) {
    const shares = sharesForYear(entry);
    const hhi = shares === null ? null : hhiFromShares(shares);
    const effectiveN = hhi === null ? null : effectiveNFromHhi(hhi);
    perYear.push({ year, hhi, effectiveN });
    if (hhi === null) nYearsSkipped++;
    else usable.push({ year, hhi, effectiveN });
  }
  const nYearsUsed = usable.length;

  const hhiFirst = nYearsUsed > 0 ? usable[0]!.hhi : null;
  const hhiLast = nYearsUsed > 0 ? usable[nYearsUsed - 1]!.hhi : null;
  const deltaPoints =
    hhiFirst !== null && hhiLast !== null ? roundTo(hhiLast - hhiFirst, 1) : null;

  let slopePerYear: number | null = null;
  if (nYearsUsed >= HHI_MIN_YEARS) {

    const fit = linregTrend(usable.map((u) => ({ x: u.year, y: u.hhi })));
    slopePerYear = fit === null ? null : roundTo(fit.slope, 2);
  }

  let verdict: IndustryHhiResult["verdict"];
  if (nYearsUsed < HHI_MIN_YEARS) {
    verdict = "insufficient-data";
  } else {

    const deltaAbs = deltaPoints === null ? 0 : Math.abs(deltaPoints);
    const slopeAbs = slopePerYear === null ? 0 : Math.abs(slopePerYear);
    verdict =
      deltaAbs < HHI_STABLE_DELTA_POINTS && slopeAbs < HHI_STABLE_SLOPE_POINTS
        ? "stable"
        : (deltaPoints ?? 0) > 0
          ? "consolidating"
          : "fragmenting";
  }

  const note = buildNote({
    verdict,
    nYearsUsed,
    nYearsSkipped,
    usable,
    hhiFirst,
    hhiLast,
    deltaPoints,
    slopePerYear,
  });

  return {
    perYear,
    nYearsUsed,
    nYearsSkipped,
    hhiFirst,
    hhiLast,
    deltaPoints,
    slopePerYear,
    verdict,
    note,
  };
}

function buildNote(args: {
  verdict: IndustryHhiResult["verdict"];
  nYearsUsed: number;
  nYearsSkipped: number;
  usable: Array<{ year: number; hhi: number; effectiveN: number | null }>;
  hhiFirst: number | null;
  hhiLast: number | null;
  deltaPoints: number | null;
  slopePerYear: number | null;
}): string {
  const { verdict, nYearsUsed, nYearsSkipped, usable, hhiFirst, hhiLast, deltaPoints, slopePerYear } = args;
  const fmt = (x: number | null): string => (x === null ? "n/a" : String(x));
  const skip =
    nYearsSkipped > 0 ? ` ${nYearsSkipped} garbage year${nYearsSkipped === 1 ? "" : "s"} skipped.` : "";

  if (verdict === "insufficient-data") {
    return (
      `Industry HHI: insufficient data — ${nYearsUsed} usable year${nYearsUsed === 1 ? "" : "s"} ` +
      `of ${nYearsUsed + nYearsSkipped} supplied (minimum ${HHI_MIN_YEARS} for a trend).${skip} ` +
      `No consolidation or fragmentation is claimed.`
    );
  }

  const first = usable[0]!;
  const last = usable[usable.length - 1]!;
  const span = first.year === last.year ? `${first.year}` : `${first.year}–${last.year}`;
  const effN = `${fmt(first.effectiveN)} → ${fmt(last.effectiveN)} effective players`;
  const move = `HHI ${fmt(hhiFirst)} → ${fmt(hhiLast)} points over ${span} (${fmt(deltaPoints)} pts, ${fmt(slopePerYear)}/yr OLS)`;

  if (verdict === "consolidating") {
    return (
      `Industry ${move}: CONSOLIDATING — scale winners are taking share, and leader pricing power ` +
      `usually improves as concentration rises. ${effN}.${skip}`
    );
  }
  if (verdict === "fragmenting") {
    return (
      `Industry ${move}: FRAGMENTING — competition is intensifying and moats are under attack. ` +
      `${effN}.${skip}`
    );
  }
  return (
    `Industry ${move}: STABLE — inside the dead-band (|Δ| < ${HHI_STABLE_DELTA_POINTS} pts and ` +
    `|slope| < ${HHI_STABLE_SLOPE_POINTS} pts/yr); no concentration trend worth acting on. ${effN}.${skip}`
  );
}
