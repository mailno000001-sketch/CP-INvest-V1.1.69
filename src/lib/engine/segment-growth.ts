import { cagr, safeDiv } from "./math";

export interface SegmentObs {
  segmentName: string;

  periodKey: string;
  revenueCr: number | null;
  patCr?: number | null;
  opmPct?: number | null;
}

export interface SegmentRead {
  segmentCount: number;
  segments: Array<{
    name: string;

    periods: number;

    revenueCagrPct: number | null;

    marginTrend: number | null;

    sharePct: number | null;
  }>;

  fastestGrowing: { name: string; revenueCagrPct: number } | null;

  concentrationHhi: number | null;

  growthQualityNote: string;

  abstain: string | null;
}

const MIN_PERIODS_FOR_CAGR = 4;

const MIN_SEGMENTS = 2;

const MIN_PERIODS_OVERALL = 4;

const SINGLE_SEGMENT_SHARE_PCT = 60;

const SHARE_EPS = 1e-9;

const QUARTERS_PER_YEAR = 4;

function finiteOrNull(x: number | null | undefined): number | null {
  return x === null || x === undefined || !Number.isFinite(x) ? null : x;
}

function compareKeys(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

interface SegmentSeries {
  name: string;
  byPeriod: Map<string, { revenueCr: number | null; patCr: number | null; opmPct: number | null }>;
}

export function segmentRead(obs: ReadonlyArray<SegmentObs>): SegmentRead {

  const rows: ReadonlyArray<SegmentObs> = Array.isArray(obs) ? obs : [];

  const series = new Map<string, SegmentSeries>();
  const allPeriodKeys = new Set<string>();
  for (const row of rows) {

    if (row === null || row === undefined || typeof row !== "object") continue;
    const name =
      typeof row.segmentName === "string" && row.segmentName.trim() !== ""
        ? row.segmentName
        : null;
    const key =
      typeof row.periodKey === "string" && row.periodKey.trim() !== ""
        ? row.periodKey
        : null;
    if (name === null || key === null) continue;
    const normalized = {
      revenueCr: finiteOrNull(row.revenueCr),
      patCr: finiteOrNull(row.patCr),
      opmPct: finiteOrNull(row.opmPct),
    };
    let s = series.get(name);
    if (s === undefined) {
      s = { name, byPeriod: new Map() };
      series.set(name, s);
    }
    s.byPeriod.set(key, normalized);
    allPeriodKeys.add(key);
  }

  const segmentCount = series.size;
  const sortedAllKeys = [...allPeriodKeys].sort(compareKeys);
  const latestKey = sortedAllKeys.length > 0 ? sortedAllKeys[sortedAllKeys.length - 1] : null;

  const presentLatest: Array<{ name: string; revenueCr: number | null }> = [];
  if (latestKey !== null) {
    for (const s of series.values()) {
      const row = s.byPeriod.get(latestKey);
      if (row === undefined) continue;
      presentLatest.push({ name: s.name, revenueCr: row.revenueCr });
    }
  }
  const latestVectorComplete =
    presentLatest.length > 0 && presentLatest.every((p) => p.revenueCr !== null);
  const latestTotal = latestVectorComplete
    ? presentLatest.reduce((sum, p) => sum + (p.revenueCr ?? 0), 0)
    : null;
  const shareByKey = new Map<string, number>();
  if (latestTotal !== null && latestTotal > 0) {
    for (const p of presentLatest) {
      const share = safeDiv(p.revenueCr, latestTotal);
      if (share !== null) shareByKey.set(p.name, share * 100);
    }
  }

  const lines: SegmentRead["segments"] = [];
  for (const s of series.values()) {
    const keys = [...s.byPeriod.keys()].sort(compareKeys);
    const first = keys.length > 0 ? s.byPeriod.get(keys[0]) : undefined;
    const last = keys.length > 0 ? s.byPeriod.get(keys[keys.length - 1]) : undefined;
    if (first === undefined || last === undefined) continue;

    const periods = keys.length;

    const revenueCagrPct =
      periods >= MIN_PERIODS_FOR_CAGR
        ? cagr(first.revenueCr, last.revenueCr, (periods - 1) / QUARTERS_PER_YEAR)
        : null;

    const marginTrend =
      first.opmPct !== null && last.opmPct !== null ? last.opmPct - first.opmPct : null;
    const sharePct = shareByKey.has(s.name) ? (shareByKey.get(s.name) ?? null) : null;

    lines.push({ name: s.name, periods, revenueCagrPct, marginTrend, sharePct });
  }

  let fastest: { name: string; revenueCagrPct: number } | null = null;
  for (const line of lines) {
    if (line.revenueCagrPct === null) continue;
    if (fastest === null || line.revenueCagrPct > fastest.revenueCagrPct) {
      fastest = { name: line.name, revenueCagrPct: line.revenueCagrPct };
    }
  }

  let anyShareUnknown = false;
  const shareFractions: number[] = [];
  for (const line of lines) {
    if (line.sharePct === null) {
      anyShareUnknown = true;
      break;
    }
    shareFractions.push(line.sharePct / 100);
  }
  let concentrationHhi: number | null = null;
  if (!anyShareUnknown && shareFractions.length > 0) {
    concentrationHhi = shareFractions.reduce((sum, f) => sum + f * f, 0) * 10000;
  }

  let abstain: string | null = null;
  if (segmentCount === 0) {
    abstain = "No segment results at all — nothing to read.";
  } else if (segmentCount < MIN_SEGMENTS) {
    abstain = `Only ${segmentCount} segment reported — segment growth quality needs at least ${MIN_SEGMENTS} segments to compare.`;
  } else if (allPeriodKeys.size < MIN_PERIODS_OVERALL) {
    abstain = `Only ${allPeriodKeys.size} quarters of segment history in total — at least ${MIN_PERIODS_OVERALL} are needed before any annualised first-to-last read.`;
  }
  if (abstain !== null) {

    fastest = null;
    concentrationHhi = null;
  }

  let growthQualityNote: string;
  if (abstain !== null) {
    growthQualityNote = "Too little segment history to judge growth quality — see the abstain reason.";
  } else if (fastest === null) {
    growthQualityNote =
      "No segment has four or more quarters of clean first-to-last revenue, so a growth leader cannot be named and growth quality cannot be judged.";
  } else {
    const fastestLine = lines.find((l) => l.name === fastest?.name);
    const fastestShare = fastestLine === undefined ? null : fastestLine.sharePct;
    if (fastestShare === null) {
      growthQualityNote =
        `${fastest.name} is the fastest-growing segment (${fastest.revenueCagrPct.toFixed(1)}% annualised) ` +
        "but its share of the latest quarter is not measurable, so growth quality cannot be judged.";
    } else if (fastestShare > SINGLE_SEGMENT_SHARE_PCT + SHARE_EPS) {
      growthQualityNote =
        `Growth is single-segment driven: ${fastest.name} (${fastest.revenueCagrPct.toFixed(1)}% annualised) ` +
        `contributes ${fastestShare.toFixed(1)}% of latest-quarter segment revenue — the growth story rests on one division.`;
    } else {
      growthQualityNote =
        `Growth is broad-based: the fastest-growing segment, ${fastest.name} (${fastest.revenueCagrPct.toFixed(1)}% annualised), ` +
        `contributes ${fastestShare.toFixed(1)}% of latest-quarter segment revenue.`;
    }
  }

  return {
    segmentCount,
    segments: lines,
    fastestGrowing: fastest,
    concentrationHhi,
    growthQualityNote,
    abstain,
  };
}
