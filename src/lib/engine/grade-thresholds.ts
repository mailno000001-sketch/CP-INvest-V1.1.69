import { averageRanks } from "./factor-correlation";
import { ISOTONIC_MIN_SAMPLES, pavaIsotonic } from "./isotonic-calibration";
import { median, roundTo } from "./math";
import { SCORE_EVIDENCE_SURVIVORSHIP_CAVEAT } from "./score-ic-spreads";
import { twoSidedPValueFromT } from "./signal-statistics";

export interface GradeThresholdsInput {
  rows: ReadonlyArray<{ score: number | null; realizedForwardPct: number | null }>;
}

export interface GradeBandRow {
  label: string;
  lo: number | null;
  hi: number | null;
  n: number;

  medianReturnPct: number | null;
}

export interface GradeBoundaryRow {

  current: number;

  label: string;

  evidenceFor: boolean | null;
  nLow: number;
  nHigh: number;

  medianLow: number | null;

  medianHigh: number | null;

  pValue: number | null;
  note: string;
}

export interface GradeIsotonicBoundary {
  boundary: number;
  label: string;

  measuredScore: number | null;
}

export interface GradeThresholdsResult {

  bands: GradeBandRow[];

  boundaries: GradeBoundaryRow[];
  isotonic: {
    fitted: boolean;

    n: number;

    shrinkWeight: number | null;

    knots: number;

    knotSpan: { lo: number; hi: number } | null;

    flat: boolean;
    measured: GradeIsotonicBoundary[];
    note: string;
  };

  rowsUsable: number;
  note: string;
}

export const GRADE_THRESHOLDS = [85, 70, 55, 40] as const;

export const GRADE_BOUNDARY_LABELS: Readonly<Record<number, string>> = {
  85: "Excellent",
  70: "Good",
  55: "Average",
  40: "Weak",
};

export const GRADE_BANDS: ReadonlyArray<{ label: string; lo: number | null; hi: number | null }> = [
  { label: "Excellent (≥85)", lo: 85, hi: null },
  { label: "Good (70–85)", lo: 70, hi: 85 },
  { label: "Average (55–70)", lo: 55, hi: 70 },
  { label: "Weak (40–55)", lo: 40, hi: 55 },
  { label: "Poor (<40)", lo: null, hi: 40 },
];

export const GRADE_BAND_MIN_ROWS = 8;

export const GRADE_SEPARATION_ALPHA = 0.1;

const isNum = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x);
const r1 = (x: number): number => Math.round(x * 10) / 10;
const r4 = (x: number): number => Math.round(x * 10000) / 10000;
const fmt = (x: number | null | undefined): string =>
  x === null || x === undefined || !Number.isFinite(x) ? "—" : `${x > 0 ? "+" : ""}${r1(x)}`;

function rankSumTwoSidedP(low: readonly number[], high: readonly number[]): number | null {
  const n1 = low.length;
  const n2 = high.length;
  if (n1 < 1 || n2 < 1) return null;
  const n = n1 + n2;
  if (n < 2) return null;
  const ranks = averageRanks([...low, ...high]);
  let r1 = 0;
  for (let i = 0; i < n1; i++) r1 += ranks[i]!;
  const u1 = r1 - (n1 * (n1 + 1)) / 2;

  const sorted = [...low, ...high].sort((a, b) => a - b);
  let tieSum = 0;
  let i = 0;
  while (i < n) {
    let j = i;
    while (j + 1 < n && sorted[j + 1] === sorted[i]) j++;
    const t = j - i + 1;
    if (t > 1) tieSum += t * t * t - t;
    i = j + 1;
  }
  const sigmaSq = ((n1 * n2) / 12) * (n + 1 - tieSum / (n * (n - 1)));
  if (!(sigmaSq > 0)) return null;
  const mu = (n1 * n2) / 2;
  const z = (u1 - mu) / Math.sqrt(sigmaSq);
  return twoSidedPValueFromT(z);
}

export function gradeThresholdsEvidence(input: GradeThresholdsInput): GradeThresholdsResult {
  const raw = Array.isArray(input?.rows) ? input.rows : [];
  const usable = raw
    .filter((r) => r != null && isNum(r.score) && isNum(r.realizedForwardPct))
    .map((r) => ({ score: r.score as number, realized: r.realizedForwardPct as number }));

  const bandRows: GradeBandRow[] = GRADE_BANDS.map((b) => {
    const inBand = usable.filter(
      (r) => (b.lo === null || r.score >= b.lo) && (b.hi === null || r.score < b.hi),
    );
    return {
      label: b.label,
      lo: b.lo,
      hi: b.hi,
      n: inBand.length,
      medianReturnPct: inBand.length > 0 ? r1(median(inBand.map((r) => r.realized)) ?? 0) : null,
    };
  });

  const boundaries: GradeBoundaryRow[] = GRADE_THRESHOLDS.map((boundary) => {
    const highBand = bandRows.find((b) => b.lo === boundary)!;
    const lowBand = bandRows.find((b) => b.hi === boundary)!;
    const lowReturns = usable
      .filter((r) => (lowBand.lo === null || r.score >= lowBand.lo) && r.score < boundary)
      .map((r) => r.realized);
    const highReturns = usable
      .filter((r) => r.score >= boundary && (highBand.hi === null || r.score < highBand.hi))
      .map((r) => r.realized);
    const nLow = lowReturns.length;
    const nHigh = highReturns.length;
    const medianLow = nLow > 0 ? r1(median(lowReturns) ?? 0) : null;
    const medianHigh = nHigh > 0 ? r1(median(highReturns) ?? 0) : null;

    if (nLow < GRADE_BAND_MIN_ROWS || nHigh < GRADE_BAND_MIN_ROWS) {
      return {
        current: boundary,
        label: GRADE_BOUNDARY_LABELS[boundary] ?? "—",
        evidenceFor: null,
        nLow,
        nHigh,
        medianLow,
        medianHigh,
        pValue: null,
        note: `abstains — the adjacent bands carry ${nLow} / ${nHigh} rows (each side needs ≥ ${GRADE_BAND_MIN_ROWS} before a separation verdict exists; the hand-set line stands, unsaid)`,
      };
    }
    const p = rankSumTwoSidedP(lowReturns, highReturns);
    if (p === null) {
      return {
        current: boundary,
        label: GRADE_BOUNDARY_LABELS[boundary] ?? "—",
        evidenceFor: null,
        nLow,
        nHigh,
        medianLow,
        medianHigh,
        pValue: null,
        note: `abstains — every adjacent-band return is tied (the rank-sum statistic carries no variance; no separation statement exists, never a forced one)`,
      };
    }
    const separates = p < GRADE_SEPARATION_ALPHA;
    const inverted = medianLow !== null && medianHigh !== null && medianHigh < medianLow;
    const note = separates
      ? `the ADJACENT bands separate at the 90% level (rank-sum p=${r4(p)}) — the band below the line earned median ${fmt(medianLow)}% vs the band above ${fmt(medianHigh)}%` +
        (inverted ? `, but INVERTED: the higher-scored band returned LESS (the line separates, its direction is not supported by the data)` : ` (the line earns its place)`)
      : `the adjacent bands do not separate at the 90% level (rank-sum p=${r4(p)}) — median ${fmt(medianLow)}% below vs ${fmt(medianHigh)}% above; the returns on the two sides of this line are not distinguishable`;
    return {
      current: boundary,
      label: GRADE_BOUNDARY_LABELS[boundary] ?? "—",
      evidenceFor: separates,
      nLow,
      nHigh,
      medianLow,
      medianHigh,
      pValue: r4(p),
      note,
    };
  });

  const fit = pavaIsotonic(usable.map((r) => ({ forecastPct: r.score, realizedPct: r.realized })));
  let isotonic: GradeThresholdsResult["isotonic"];
  if (fit === null) {
    isotonic = {
      fitted: false,
      n: usable.length,
      shrinkWeight: null,
      knots: 0,
      knotSpan: null,
      flat: false,
      measured: GRADE_THRESHOLDS.map((b) => ({
        boundary: b,
        label: GRADE_BOUNDARY_LABELS[b] ?? "—",
        measuredScore: null,
      })),
      note: `the monotone map needs ${ISOTONIC_MIN_SAMPLES}+ usable (score, realized) pairs — only ${usable.length} here, so no measured boundary exists (the hand-set lines stand, unsaid)`,
    };
  } else {
    const w = fit.shrinkWeight;

    const rawValues = fit.knots.map((k, i) => (fit.values[i]! - (1 - w) * k) / w);
    const flat = rawValues.length < 2 || Math.max(...rawValues) - Math.min(...rawValues) <= 1e-9;
    const measured: GradeIsotonicBoundary[] = boundaries.map((b) => {
      const target = b.medianHigh;
      if (flat || target === null) return { boundary: b.current, label: b.label, measuredScore: null };

      let idx = -1;
      for (let i = 0; i < rawValues.length; i++) {
        if (rawValues[i]! > target) {
          idx = i;
          break;
        }
      }
      if (idx === -1) {
        return { boundary: b.current, label: b.label, measuredScore: null };
      }
      if (idx === 0) {
        return { boundary: b.current, label: b.label, measuredScore: r1(fit.knots[0]!) };
      }
      const kPrev = fit.knots[idx - 1]!;
      const vPrev = rawValues[idx - 1]!;
      const kNext = fit.knots[idx]!;
      const vNext = rawValues[idx]!;

      const crossing = kPrev + ((target - vPrev) / (vNext - vPrev)) * (kNext - kPrev);
      return { boundary: b.current, label: b.label, measuredScore: r1(crossing) };
    });
    const span = fit.knots.length > 0 ? { lo: r1(fit.knots[0]!), hi: r1(fit.knots[fit.knots.length - 1]!) } : null;
    isotonic = {
      fitted: true,
      n: fit.n,
      shrinkWeight: roundTo(w, 4),
      knots: fit.knots.length,
      knotSpan: span,
      flat,
      measured,
      note: flat
        ? `the fitted score→return map is FLAT across the observed span [${span ? `${span.lo}–${span.hi}` : "—"}] — the returns carry no score gradient, no measured boundary exists`
        : `the monotone score→return map (PAVA, ${fit.knots.length} knots over n=${fit.n} pairs; the identity-prior shrinkage exactly inverted — a score is not a % return) reads the score where the fitted return first exceeds each band-above's MEDIAN — compare with the hand-set line, never a replacement · measured inside the observed span [${span ? `${span.lo}–${span.hi}` : "—"}], flat outside it`,
    };
  }

  const separating = boundaries.filter((b) => b.evidenceFor === true).length;
  const abstaining = boundaries.filter((b) => b.evidenceFor === null).length;
  const note =
    `the grade cutoffs (85 / 70 / 55 / 40) are hand-set and stand; this panel measures whether the realized returns actually separate at each line — evidence for the next rule review, never a silent change · ` +
    `${separating} of ${GRADE_THRESHOLDS.length} boundaries separate at the 90% level over ${usable.length} usable rows` +
    (abstaining > 0 ? ` (${abstaining} abstain${abstaining === 1 ? "s" : ""} — thin or tied bands, named per line)` : "") +
    ` · ${SCORE_EVIDENCE_SURVIVORSHIP_CAVEAT}`;

  return { bands: bandRows, boundaries, isotonic, rowsUsable: usable.length, note };
}
