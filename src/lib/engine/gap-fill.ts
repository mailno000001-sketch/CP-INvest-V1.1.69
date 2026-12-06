import { median, safeDiv } from "./math";

export interface GapFillBar {
  date: string;
  open: number;
  high: number;
  low: number;
  close: number;
}

export interface GapFillOptions {

  minGapPct?: number;

  horizonBars?: number;

  excludedDates?: ReadonlySet<string>;
}

export type GapDirection = "UP" | "DOWN";

export interface GapBucketStats {

  bucket: string;
  direction: GapDirection;

  samples: number;

  fills: number;

  fillRate: number | null;

  medianBarsToFill: number | null;

  note: string | null;
}

export interface GapFillStatsResult {

  minGapPct: number | null;

  horizonBars: number | null;

  buckets: GapBucketStats[];

  totalGaps: number;

  totalFills: number;

  excludedBars: number;

  censoredGaps: number;

  barCount: number;

  note: string;
}

export interface LatestGapVerdict {

  date: string;

  index: number;
  direction: GapDirection;

  gapPct: number;

  bucket: string;

  baseClose: number;

  baseRate: GapBucketStats;
  note: string;
}

const DEFAULT_MIN_GAP_PCT = 0.5;
const DEFAULT_HORIZON_BARS = 63;

const SAMPLE_FLOOR = 10;

const SMALLEST_BUCKET_EDGE = 0.5;

const BUCKET_ORDER = ["[0.5,1)", "[1,2)", "[2,4)", "[4,∞)"] as const;
const DIRECTIONS: readonly GapDirection[] = ["UP", "DOWN"];

function bucketOf(absGapPct: number): string {
  if (absGapPct >= 4) return "[4,∞)";
  if (absGapPct >= 2) return "[2,4)";
  if (absGapPct >= 1) return "[1,2)";
  return "[0.5,1)";
}

function isUsableBar(b: GapFillBar): boolean {
  return (
    Number.isFinite(b.open) && b.open > 0 &&
    Number.isFinite(b.high) && b.high > 0 &&
    Number.isFinite(b.low) && b.low > 0 &&
    Number.isFinite(b.close) && b.close > 0 &&
    b.high >= b.low &&
    b.open >= b.low && b.open <= b.high &&
    b.close >= b.low && b.close <= b.high
  );
}

interface GapEvent {

  index: number;
  date: string;

  gapPct: number;
  direction: GapDirection;
  bucket: string;

  baseClose: number;
  filled: boolean;

  barsToFill: number | null;

  censored: boolean;
}

type GapScan =
  | { ok: false; note: string }
  | {
      ok: true;
      minGapPct: number;
      horizonBars: number;
      events: GapEvent[];
      excludedBars: number;
      barCount: number;
    };

function scanGaps(bars: ReadonlyArray<GapFillBar>, opts?: GapFillOptions): GapScan {

  const rawMinGap = opts?.minGapPct ?? DEFAULT_MIN_GAP_PCT;
  if (!Number.isFinite(rawMinGap) || rawMinGap < SMALLEST_BUCKET_EDGE) {
    return {
      ok: false,
      note:
        `INVALID PARAMETER — minGapPct ${rawMinGap} is not a finite number ≥ ${SMALLEST_BUCKET_EDGE} ` +
        "(the smallest bucket's lower edge); a smaller threshold would mint gap events the fixed ladder " +
        "[0.5,1), [1,2), [2,4), [4,∞) cannot honestly bucket. No table is emitted from a broken parameter.",
    };
  }
  const minGapPct = rawMinGap;
  const rawHorizon = opts?.horizonBars ?? DEFAULT_HORIZON_BARS;
  if (!Number.isFinite(rawHorizon) || Math.floor(rawHorizon) < 1) {
    return {
      ok: false,
      note:
        `INVALID PARAMETER — horizonBars ${rawHorizon} is not a positive whole number ≥ 1; ` +
        "the fill window would be meaningless. No table is emitted from a broken parameter.",
    };
  }
  const horizonBars = Math.floor(rawHorizon);

  let invalidBars = 0;
  for (const b of bars) {
    if (!isUsableBar(b)) invalidBars++;
  }
  if (invalidBars > 0) {
    return {
      ok: false,
      note:
        `NON-USABLE PRICE DATA — ${invalidBars} of ${bars.length} bars carry a non-finite or non-positive ` +
        "open/high/low/close, high < low, or an open/close outside [low, high]. The fill scan reads arbitrary " +
        "later bars, so a hole is never bridged: the whole table is withheld rather than repaired.",
    };
  }

  const events: GapEvent[] = [];
  let excludedBars = 0;
  const excluded = opts?.excludedDates;
  const n = bars.length;
  for (let i = 1; i < n; i++) {
    if (excluded != null && excluded.has(bars[i].date)) {
      excludedBars++;
      continue;
    }
    const prevClose = bars[i - 1].close;
    const gapPct = ((bars[i].open - prevClose) / prevClose) * 100;

    if (!Number.isFinite(gapPct)) continue;
    const absGap = Math.abs(gapPct);
    if (absGap < minGapPct) continue;
    const direction: GapDirection = gapPct > 0 ? "UP" : "DOWN";
    const bucket = bucketOf(absGap);
    let barsToFill: number | null = null;
    const lastJ = Math.min(i + horizonBars, n - 1);
    for (let j = i + 1; j <= lastJ; j++) {
      const touched = direction === "UP" ? bars[j].low <= prevClose : bars[j].high >= prevClose;
      if (touched) {
        barsToFill = j - i;
        break;
      }
    }
    const filled = barsToFill !== null;
    events.push({
      index: i,
      date: bars[i].date,
      gapPct,
      direction,
      bucket,
      baseClose: prevClose,
      filled,
      barsToFill,
      censored: !filled && n - 1 - i < horizonBars,
    });
  }
  return { ok: true, minGapPct, horizonBars, events, excludedBars, barCount: n };
}

function buildRows(events: ReadonlyArray<GapEvent>): GapBucketStats[] {
  const rows: GapBucketStats[] = [];
  for (const bucket of BUCKET_ORDER) {
    for (const direction of DIRECTIONS) {
      const cell = events.filter((e) => e.bucket === bucket && e.direction === direction);
      if (cell.length === 0) continue;
      const samples = cell.length;
      const filledEvents = cell.filter((e) => e.filled);
      const fills = filledEvents.length;
      const fillRate = samples >= SAMPLE_FLOOR ? safeDiv(fills, samples) : null;
      const medianBarsToFill =
        fills > 0 ? median(filledEvents.map((e) => e.barsToFill)) : null;
      const note =
        samples < SAMPLE_FLOOR
          ? `SAMPLE<10 — ${samples} gap(s) in this bucket×direction; the fill rate is withheld (a rate from so few gaps would be noise) but the counts stand.`
          : null;
      rows.push({ bucket, direction, samples, fills, fillRate, medianBarsToFill, note });
    }
  }
  return rows;
}

export function gapFillStats(
  bars: ReadonlyArray<GapFillBar>,
  opts?: GapFillOptions,
): GapFillStatsResult {
  const scan = scanGaps(bars, opts);
  if (!scan.ok) {
    return {
      minGapPct: null,
      horizonBars: null,
      buckets: [],
      totalGaps: 0,
      totalFills: 0,
      excludedBars: 0,
      censoredGaps: 0,
      barCount: bars.length,
      note: scan.note,
    };
  }

  const rows = buildRows(scan.events);
  const totalGaps = scan.events.length;
  const totalFills = scan.events.filter((e) => e.filled).length;
  const censoredGaps = scan.events.filter((e) => e.censored).length;

  let note: string;
  if (scan.barCount < 2) {
    note =
      `INSUFFICIENT BARS — ${scan.barCount} supplied; a gap needs a previous bar's close to gap from, ` +
      "so no gap event can exist. The table is empty rather than zero-filled: an empty cell is not a 0% fill rate.";
  } else if (totalGaps === 0) {
    note =
      `NO GAP EVENTS — none of the ${scan.barCount - 1} open-vs-previous-close moves reached ` +
      `|gap| ≥ ${scan.minGapPct}%${scan.excludedBars > 0 ? ` (${scan.excludedBars} bar(s) additionally skipped via excludedDates before testing)` : ""}. ` +
      "The table is empty rather than zero-filled: an empty cell is not a 0% fill rate.";
  } else {
    note =
      `Gap-fill base rates over ${scan.barCount} bars: gap = open vs the previous close, events at ` +
      `|gap| ≥ ${scan.minGapPct}%, fill horizon ${scan.horizonBars} bars, buckets [0.5,1), [1,2), [2,4), [4,∞) ` +
      "by absolute size × UP/DOWN by direction. An UP gap fills when a later low TOUCHES or crosses the gap's " +
      `base (the previous close); a DOWN gap when a later high does — ${totalGaps} gap event(s), ${totalFills} filled. ` +
      (scan.excludedBars > 0
        ? `${scan.excludedBars} bar(s) skipped via excludedDates — earnings gaps are the caller's to exclude; this engine measures ALL other gaps. `
        : "Earnings-gap dates are excluded by the caller via excludedDates; this engine measures ALL other gaps. ") +
      (censoredGaps > 0
        ? `${censoredGaps} unfilled gap(s) are right-censored (the horizon runs past the last bar) and count as unfilled-so-far. `
        : "") +
      "Base rates are measured history on this series, not a prediction.";
  }

  return {
    minGapPct: scan.minGapPct,
    horizonBars: scan.horizonBars,
    buckets: rows,
    totalGaps,
    totalFills,
    excludedBars: scan.excludedBars,
    censoredGaps,
    barCount: scan.barCount,
    note,
  };
}

export function latestGapVerdict(
  bars: ReadonlyArray<GapFillBar>,
  opts?: GapFillOptions,
): LatestGapVerdict | null {
  const scan = scanGaps(bars, opts);
  if (!scan.ok || scan.events.length === 0) return null;

  const last = scan.events[scan.events.length - 1];
  const rows = buildRows(scan.events);
  const baseRate = rows.find((r) => r.bucket === last.bucket && r.direction === last.direction);
  if (baseRate === undefined) {

    return null;
  }

  const rateSentence =
    baseRate.fillRate !== null
      ? `${baseRate.fills}/${baseRate.samples} filled (${(baseRate.fillRate * 100).toFixed(1)}%)`
      : `${baseRate.fills}/${baseRate.samples} filled (fill rate withheld: SAMPLE<10)`;
  const medianSentence =
    baseRate.medianBarsToFill !== null
      ? `median ${baseRate.medianBarsToFill} bars to fill`
      : "no fill in this bucket yet to take a median from";
  const censorSentence = last.censored
    ? ` Only ${scan.barCount - 1 - last.index} of ${scan.horizonBars} horizon bars have elapsed since this gap; ` +
      "it counts as unfilled-so-far in its own row (right-censored)."
    : "";

  const note =
    `Most recent gap: ${last.gapPct.toFixed(2)}% ${last.direction} on ${last.date} (bar ${last.index}), ` +
    `bucket ${last.bucket}. Fill level = the gap's base, the previous close ${last.baseClose.toFixed(2)}: the gap ` +
    `fills when a later ${last.direction === "UP" ? "low touches or drops below" : "high touches or rises above"} ` +
    `that level within ${scan.horizonBars} bars. Base rate for ${last.direction} ${last.bucket} gaps on this ` +
    `series: ${rateSentence}, ${medianSentence}.${censorSentence} Base rates are measured history, not a prediction.`;

  return {
    date: last.date,
    index: last.index,
    direction: last.direction,
    gapPct: last.gapPct,
    bucket: last.bucket,
    baseClose: last.baseClose,
    baseRate,
    note,
  };
}
