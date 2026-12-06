export interface VolumeProfileBar {
  date: string;
  high: number;
  low: number;
  close: number;
  volume: number | null;
}

export interface VolumeProfileOptions {

  window?: number;

  bins?: number;

  pivotPrice?: number;
}

export type VolumeClosePosition = "ABOVE_VA" | "BELOW_VA" | "INSIDE_VA";

export interface VolumeProfileResult {

  pocPrice: number | null;

  valueAreaHigh: number | null;

  valueAreaLow: number | null;

  closePosition: VolumeClosePosition | null;

  pivotQualityNote: string;

  binsUsed: number;

  barsUsed: number;

  note: string;
}

const VOLUME_PROFILE_WINDOW_DEFAULT = 120;

const VOLUME_PROFILE_BINS_DEFAULT = 50;

export const VOLUME_PROFILE_MIN_BARS = 30;

export const VOLUME_VALUE_AREA_SHARE = 0.7;

function resolvePositiveInt(value: number | undefined, fallback: number): number {
  if (value === undefined || !Number.isFinite(value) || Math.floor(value) !== value || value < 1) {
    return fallback;
  }
  return value;
}

function notEvaluatedPivotNote(pivotPrice: number | undefined): string {
  return pivotPrice === undefined || !Number.isFinite(pivotPrice)
    ? "NO_PIVOT_SUPPLIED"
    : "PIVOT_NOT_EVALUATED (insufficient volume data)";
}

function insufficientProfile(note: string, pivotPrice: number | undefined): VolumeProfileResult {
  return {
    pocPrice: null,
    valueAreaHigh: null,
    valueAreaLow: null,
    closePosition: null,
    pivotQualityNote: notEvaluatedPivotNote(pivotPrice),
    binsUsed: 0,
    barsUsed: 0,
    note,
  };
}

function positionOf(close: number, valueAreaLow: number, valueAreaHigh: number): VolumeClosePosition {
  if (close > valueAreaHigh) return "ABOVE_VA";
  if (close < valueAreaLow) return "BELOW_VA";
  return "INSIDE_VA";
}

function pivotQualityNote(
  pivotPrice: number | undefined,
  pocPrice: number,
  valueAreaLow: number,
  valueAreaHigh: number,
  closePosition: VolumeClosePosition | null,
): string {
  if (pivotPrice === undefined || !Number.isFinite(pivotPrice)) {

    return "NO_PIVOT_SUPPLIED";
  }
  if (Math.abs(pivotPrice - pocPrice) <= 0.01 * Math.abs(pocPrice)) {
    return "PIVOT_AT_HIGH_VOLUME_NODE (heavy supply/demand zone)";
  }
  if (pivotPrice > valueAreaHigh && closePosition === "ABOVE_VA") {
    return "CLEAN BREAKOUT ABOVE VALUE (thin shelf above VA)";
  }
  if (pivotPrice >= valueAreaLow && pivotPrice <= valueAreaHigh) {
    return "PIVOT_INSIDE_VALUE_AREA";
  }
  return "PIVOT_BELOW_VALUE";
}

interface UsableProfileBar {
  high: number;
  low: number;
  volume: number;
}

export function volumeProfile(
  bars: ReadonlyArray<VolumeProfileBar>,
  opts: VolumeProfileOptions = {},
): VolumeProfileResult {
  const window = resolvePositiveInt(opts.window, VOLUME_PROFILE_WINDOW_DEFAULT);
  const windowFellBack = opts.window !== undefined && opts.window !== window;
  const bins = resolvePositiveInt(opts.bins, VOLUME_PROFILE_BINS_DEFAULT);
  const binsFellBack = opts.bins !== undefined && opts.bins !== bins;

  const usable: UsableProfileBar[] = [];
  let skippedNoVolume = 0;
  let droppedCorruptLegs = 0;
  for (const b of bars) {
    const v = b.volume;
    if (v === null || !Number.isFinite(v) || v <= 0) {
      skippedNoVolume++;
      continue;
    }
    if (!Number.isFinite(b.high) || !Number.isFinite(b.low) || b.high < b.low) {
      droppedCorruptLegs++;
      continue;
    }
    usable.push({ high: b.high, low: b.low, volume: v });
  }

  const selected = usable.length > window ? usable.slice(-window) : usable;
  const windowTruncated = usable.length > selected.length;

  if (selected.length < VOLUME_PROFILE_MIN_BARS) {
    return insufficientProfile(
      `INSUFFICIENT VOLUME DATA — ${selected.length} usable bar${selected.length === 1 ? "" : "s"} remain ` +
        `(${usable.length} of ${bars.length} input bars carry non-null positive volume with valid price legs` +
        (droppedCorruptLegs > 0
          ? `; ${droppedCorruptLegs} more carried volume but had corrupt price legs (dropped, never repaired)`
          : "") +
        (windowTruncated ? `; the ${window}-bar window kept only the most recent ${selected.length}` : "") +
        `); at least ${VOLUME_PROFILE_MIN_BARS} are needed before a volume-at-price profile is computed. Nothing is estimated.`,
      opts.pivotPrice,
    );
  }

  let priceMin = Infinity;
  let priceMax = -Infinity;
  for (const b of selected) {
    if (b.low < priceMin) priceMin = b.low;
    if (b.high > priceMax) priceMax = b.high;
  }

  const lastBar = bars.length > 0 ? bars[bars.length - 1] : null;
  const lastClose = lastBar !== null && Number.isFinite(lastBar.close) ? lastBar.close : null;

  const commonNotes: string[] = [];
  if (windowTruncated) {
    commonNotes.push(`The ${window}-bar window kept the most recent ${selected.length} of ${usable.length} volume-carrying bars.`);
  }
  if (skippedNoVolume > 0) {
    commonNotes.push(`${skippedNoVolume} of ${bars.length} bars carried null or non-positive volume and were skipped (never zero-filled).`);
  }
  if (droppedCorruptLegs > 0) {
    commonNotes.push(`${droppedCorruptLegs} bars were dropped for corrupt price legs (non-finite, or high below low) — dropped, never repaired.`);
  }
  if (windowFellBack) {
    commonNotes.push(`opts.window was invalid and fell back to ${VOLUME_PROFILE_WINDOW_DEFAULT}.`);
  }
  if (binsFellBack) {
    commonNotes.push(`opts.bins was invalid and fell back to ${VOLUME_PROFILE_BINS_DEFAULT}.`);
  }

  if (priceMin === priceMax) {
    const closePosition = lastClose === null ? null : positionOf(lastClose, priceMin, priceMax);
    const pivotNote = pivotQualityNote(opts.pivotPrice, priceMin, priceMin, priceMax, closePosition);
    const noteParts = [
      `All ${selected.length} volume-carrying bars share a single price (₹${priceMin.toFixed(2)}) — the profile collapses to one bin: the POC and the 70% value area are both that price.`,
      ...commonNotes,
      `Pivot check: ${pivotNote}.`,
    ];
    return {
      pocPrice: priceMin,
      valueAreaHigh: priceMin,
      valueAreaLow: priceMin,
      closePosition,
      pivotQualityNote: pivotNote,
      binsUsed: 1,
      barsUsed: selected.length,
      note: noteParts.join(" "),
    };
  }

  const binWidth = (priceMax - priceMin) / bins;
  if (!Number.isFinite(binWidth) || binWidth <= 0) {

    return insufficientProfile(
      "The price range did not produce a usable bin width — the profile is not computed (no fabricated bins).",
      opts.pivotPrice,
    );
  }

  const binVolumes: number[] = new Array<number>(bins).fill(0);
  for (const b of selected) {
    if (b.high === b.low) {
      let idx = Math.floor((b.high - priceMin) / binWidth);
      if (idx < 0) idx = 0;
      if (idx > bins - 1) idx = bins - 1;
      binVolumes[idx] += b.volume;
      continue;
    }
    const range = b.high - b.low;
    for (let k = 0; k < bins; k++) {
      const bottom = priceMin + k * binWidth;
      const top = k === bins - 1 ? priceMax : priceMin + (k + 1) * binWidth;
      const overlap = Math.min(b.high, top) - Math.max(b.low, bottom);
      if (overlap > 0) binVolumes[k] += b.volume * (overlap / range);
    }
  }

  let totalVolume = 0;
  for (const v of binVolumes) totalVolume += v;
  if (!Number.isFinite(totalVolume) || totalVolume <= 0) {
    return insufficientProfile(
      "The distributed volume did not sum to a positive total — the profile is not computed.",
      opts.pivotPrice,
    );
  }

  let pocBin = 0;
  for (let k = 1; k < bins; k++) {
    if (binVolumes[k] > binVolumes[pocBin]) pocBin = k;
  }
  const pocPrice = priceMin + (pocBin + 0.5) * binWidth;

  const target = VOLUME_VALUE_AREA_SHARE * totalVolume;
  let lo = pocBin;
  let hi = pocBin;
  let cumulative = binVolumes[pocBin];
  while (cumulative < target && (lo > 0 || hi < bins - 1)) {
    const takeAbove =
      lo > 0 && hi < bins - 1
        ? binVolumes[hi + 1] > binVolumes[lo - 1]
        : hi < bins - 1;
    if (takeAbove) {
      hi += 1;
      cumulative += binVolumes[hi];
    } else {
      lo -= 1;
      cumulative += binVolumes[lo];
    }
  }
  const valueAreaLow = priceMin + lo * binWidth;
  const valueAreaHigh = hi === bins - 1 ? priceMax : priceMin + (hi + 1) * binWidth;

  const closePosition = lastClose === null ? null : positionOf(lastClose, valueAreaLow, valueAreaHigh);
  const pivotNote = pivotQualityNote(opts.pivotPrice, pocPrice, valueAreaLow, valueAreaHigh, closePosition);

  const closeSentence =
    lastClose === null
      ? "the latest bar's close is not a finite number, so the close position is not classified"
      : `latest close ₹${lastClose.toFixed(2)} → ${closePosition}`;
  const noteParts = [
    `Volume-at-price profile over the last ${selected.length} volume-carrying bars ` +
      `(${bins} price bins from ₹${priceMin.toFixed(2)} to ₹${priceMax.toFixed(2)}): ` +
      `POC ₹${pocPrice.toFixed(2)}, 70% value area ₹${valueAreaLow.toFixed(2)}–₹${valueAreaHigh.toFixed(2)}, ${closeSentence}.`,
    ...commonNotes,
    `Pivot check: ${pivotNote}.`,
  ];

  return {
    pocPrice,
    valueAreaHigh,
    valueAreaLow,
    closePosition,
    pivotQualityNote: pivotNote,
    binsUsed: bins,
    barsUsed: selected.length,
    note: noteParts.join(" "),
  };
}
