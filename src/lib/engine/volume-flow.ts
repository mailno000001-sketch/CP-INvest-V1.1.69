import { safeDiv } from "./math";

export interface VolumeFlowBar {
  date: string;
  high: number;
  low: number;
  close: number;
  volume: number | null;
}

export interface VolumeFlowOptions {

  cmfPeriod?: number;

  divergenceLookback?: number;
}

export interface CmfReading {

  cmf: number | null;

  validBars: number;

  windowBars: number;

  flatBars: number;

  missingVolumeBars: number;

  invalidPriceBars: number;
}

export interface VolumeFlowResult {

  obvTrendPct: number | null;
  obvDivergence: "BULLISH_DIVERGENCE" | "BEARISH_DIVERGENCE" | null;

  cmf: number | null;
  cmfVerdict: "ACCUMULATION" | "DISTRIBUTION" | "NEUTRAL" | null;

  volumeConfirmation: "BULLISH" | "BEARISH" | "NEUTRAL" | null;

  nullVolumeBars: number;

  note: string;
}

const DEFAULT_CMF_PERIOD = 20;
const DEFAULT_DIVERGENCE_LOOKBACK = 20;

const CMF_MIN_VALID_BARS = 10;

const CMF_VERDICT_THRESHOLD = 0.05;

function isUsablePrice(x: number): boolean {
  return Number.isFinite(x) && x > 0;
}

function usableVolume(v: number | null): number | null {
  if (v === null || !Number.isFinite(v) || v < 0) return null;
  return v;
}

function nullResult(nullVolumeBars: number, note: string): VolumeFlowResult {
  return {
    obvTrendPct: null,
    obvDivergence: null,
    cmf: null,
    cmfVerdict: null,
    volumeConfirmation: null,
    nullVolumeBars,
    note,
  };
}

export function obvSeries(bars: ReadonlyArray<VolumeFlowBar>): number[] {
  const obv: number[] = new Array<number>(bars.length).fill(0);
  for (let i = 1; i < bars.length; i++) {
    const c = bars[i].close;
    const prev = bars[i - 1].close;
    const dir = Number.isFinite(c) && Number.isFinite(prev) ? Math.sign(c - prev) : 0;
    const v = usableVolume(bars[i].volume);
    obv[i] = obv[i - 1] + dir * (v ?? 0);
  }
  return obv;
}

export function chaikinMoneyFlow(
  bars: ReadonlyArray<VolumeFlowBar>,
  period: number = DEFAULT_CMF_PERIOD,
): CmfReading {
  const n = bars.length;
  const p = Number.isFinite(period) ? Math.floor(period) : 0;
  const windowBars = Math.max(0, Math.min(p, n));
  let sumMfv = 0;
  let sumVol = 0;
  let validBars = 0;
  let flatBars = 0;
  let missingVolumeBars = 0;
  let invalidPriceBars = 0;
  for (let i = n - windowBars; i < n; i++) {
    const b = bars[i];
    const v = usableVolume(b.volume);
    if (v === null) {
      missingVolumeBars++;
      continue;
    }
    if (
      !isUsablePrice(b.high) ||
      !isUsablePrice(b.low) ||
      !isUsablePrice(b.close) ||
      b.high < b.low
    ) {
      invalidPriceBars++;
      continue;
    }
    if (b.high === b.low) {
      flatBars++;
      continue;
    }
    const range = b.high - b.low;
    const multiplier = ((b.close - b.low) - (b.high - b.close)) / range;
    sumMfv += multiplier * v;
    sumVol += v;
    validBars++;
  }
  const cmf = validBars > 0 ? safeDiv(sumMfv, sumVol) : null;
  return { cmf, validBars, windowBars, flatBars, missingVolumeBars, invalidPriceBars };
}

interface ObvDivergenceReading {
  value: "BULLISH_DIVERGENCE" | "BEARISH_DIVERGENCE" | null;
  detail: string;
}

function detectObvDivergence(
  bars: ReadonlyArray<VolumeFlowBar>,
  obv: ReadonlyArray<number>,
  lookback: number,
): ObvDivergenceReading {
  const n = bars.length;
  const start = Math.max(1, n - lookback + 1);
  const end = n - 2;
  const pivotLows: number[] = [];
  const pivotHighs: number[] = [];
  for (let i = start; i <= end; i++) {
    if (bars[i].low < bars[i - 1].low && bars[i].low < bars[i + 1].low) pivotLows.push(i);
    if (bars[i].high > bars[i - 1].high && bars[i].high > bars[i + 1].high) pivotHighs.push(i);
  }

  let value: "BULLISH_DIVERGENCE" | "BEARISH_DIVERGENCE" | null = null;
  let detail = "";

  if (pivotLows.length >= 2) {
    const prev = pivotLows[pivotLows.length - 2];
    const latest = pivotLows[pivotLows.length - 1];
    if (bars[latest].low < bars[prev].low && obv[latest] > obv[prev]) {
      value = "BULLISH_DIVERGENCE";
      detail =
        `price made a lower low across the pivot lows at bars ${prev} -> ${latest} ` +
        `(low ${bars[prev].low} -> ${bars[latest].low}) while the OBV at those bars made a higher low ` +
        `(${obv[prev]} -> ${obv[latest]}) — accumulation under a falling price`;
    }
  }

  if (value === null && pivotHighs.length >= 2) {
    const prev = pivotHighs[pivotHighs.length - 2];
    const latest = pivotHighs[pivotHighs.length - 1];
    if (bars[latest].high > bars[prev].high && obv[latest] < obv[prev]) {
      value = "BEARISH_DIVERGENCE";
      detail =
        `price made a higher high across the pivot highs at bars ${prev} -> ${latest} ` +
        `(high ${bars[prev].high} -> ${bars[latest].high}) while the OBV at those bars made a lower high ` +
        `(${obv[prev]} -> ${obv[latest]}) — distribution into a rising price`;
    }
  }

  if (value === null && detail === "") {
    if (pivotLows.length < 2 && pivotHighs.length < 2) {
      detail =
        `only ${pivotLows.length} pivot low(s) and ${pivotHighs.length} pivot high(s) in the ` +
        `${lookback}-bar window — a divergence needs two pivots of a kind (3-bar strict pivots: ` +
        `a pivot low's low strictly below both neighbors, a pivot high's high strictly above both)`;
    } else {
      const segs: string[] = [];
      if (pivotLows.length >= 2) {
        const prev = pivotLows[pivotLows.length - 2];
        const latest = pivotLows[pivotLows.length - 1];
        segs.push(
          bars[latest].low < bars[prev].low
            ? `at the latest pivot lows (bars ${prev} -> ${latest}) price made a lower low but the OBV did not make a higher low`
            : `at the latest pivot lows (bars ${prev} -> ${latest}) price did not make a lower low`,
        );
      }
      if (pivotHighs.length >= 2) {
        const prev = pivotHighs[pivotHighs.length - 2];
        const latest = pivotHighs[pivotHighs.length - 1];
        segs.push(
          bars[latest].high > bars[prev].high
            ? `at the latest pivot highs (bars ${prev} -> ${latest}) price made a higher high but the OBV did not make a lower high`
            : `at the latest pivot highs (bars ${prev} -> ${latest}) price did not make a higher high`,
        );
      }
      detail = segs.join("; ");
    }
  }

  return { value, detail };
}

export function volumeFlow(
  bars: ReadonlyArray<VolumeFlowBar>,
  opts?: VolumeFlowOptions,
): VolumeFlowResult {

  let nullVolumeBars = 0;
  for (const b of bars) {
    if (usableVolume(b.volume) === null) nullVolumeBars++;
  }

  const rawCmfPeriod = opts?.cmfPeriod ?? DEFAULT_CMF_PERIOD;
  if (!Number.isFinite(rawCmfPeriod) || Math.floor(rawCmfPeriod) < 1) {
    return nullResult(
      nullVolumeBars,
      `INVALID PARAMETER — cmfPeriod ${rawCmfPeriod} is not a positive whole number; no money-flow reading is computed from a broken parameter.`,
    );
  }
  const cmfPeriod = Math.floor(rawCmfPeriod);
  const rawLookback = opts?.divergenceLookback ?? DEFAULT_DIVERGENCE_LOOKBACK;
  if (!Number.isFinite(rawLookback) || Math.floor(rawLookback) < 1) {
    return nullResult(
      nullVolumeBars,
      `INVALID PARAMETER — divergenceLookback ${rawLookback} is not a positive whole number; the OBV-trend and divergence windows would be meaningless.`,
    );
  }
  const lookback = Math.floor(rawLookback);

  const n = bars.length;
  if (n === 0) {
    return nullResult(
      nullVolumeBars,
      `INSUFFICIENT BARS — 0 supplied; the volume-flow reading needs bars (realistically a lookback window plus ${CMF_MIN_VALID_BARS} valid-volume bars for the money flow). Nothing is estimated.`,
    );
  }

  let invalidPriceBars = 0;
  for (const b of bars) {
    if (
      !isUsablePrice(b.high) ||
      !isUsablePrice(b.low) ||
      !isUsablePrice(b.close) ||
      b.high < b.low
    ) {
      invalidPriceBars++;
    }
  }
  if (invalidPriceBars > 0) {
    return nullResult(
      nullVolumeBars,
      `NON-USABLE PRICE DATA — ${invalidPriceBars} of ${n} bars carry a non-finite or non-positive high/low/close, or high < low. ` +
        `Every leg of this engine reads neighboring bars (the OBV the previous close, the pivots both neighbors), so a hole is never bridged: the whole result is withheld rather than repaired.`,
    );
  }

  if (nullVolumeBars === n) {
    return nullResult(
      nullVolumeBars,
      `NO USABLE VOLUME — none of the ${n} bars carries a usable volume (${nullVolumeBars} null or non-usable). ` +
        `On-balance volume is identically zero, so the OBV trend, the OBV/price divergence, and the Chaikin Money Flow are all withheld. Nothing is estimated. ` +
        `There are no volume conditions to measure here — this is a statement about the data, not a trading signal.`,
    );
  }

  const obv = obvSeries(bars);

  const anchorIdx = n - 1 - lookback;
  let obvTrendPct: number | null = null;
  let obvTrendReason = "";
  if (anchorIdx < 0) {
    obvTrendReason = `the ${lookback}-bar window is longer than the ${n}-bar series — there is no anchor bar ${lookback} bars back`;
  } else {
    const obvAnchor = obv[anchorIdx];
    const ratio = safeDiv(obv[n - 1] - obvAnchor, Math.abs(obvAnchor));
    if (ratio === null) {
      obvTrendReason = `the OBV at the anchor bar (bar ${anchorIdx}, ${lookback} bars back) is effectively zero — a percent change from ~0 is not a measurement (technical-analysis.ts refuses the same division)`;
    } else {
      obvTrendPct = ratio * 100;
    }
  }

  const div = detectObvDivergence(bars, obv, lookback);

  const reading = chaikinMoneyFlow(bars, cmfPeriod);
  let cmf: number | null = null;
  let cmfVerdict: "ACCUMULATION" | "DISTRIBUTION" | "NEUTRAL" | null = null;
  let cmfReason = "";
  if (reading.validBars < CMF_MIN_VALID_BARS) {
    cmfReason =
      `INSUFFICIENT VALID BARS — only ${reading.validBars} of the ${reading.windowBars}-bar window carry a usable volume and a non-flat high/low range; ` +
      `at least ${CMF_MIN_VALID_BARS} valid bars are required, so no half-empty money-flow reading is emitted`;
  } else if (reading.cmf === null) {
    cmfReason = `the window's ${reading.validBars} valid bar(s) sum to ~0 volume — the money-flow ratio is not computable (never divided by ~0)`;
  } else {
    cmf = reading.cmf;
    cmfVerdict =
      cmf > CMF_VERDICT_THRESHOLD
        ? "ACCUMULATION"
        : cmf < -CMF_VERDICT_THRESHOLD
          ? "DISTRIBUTION"
          : "NEUTRAL";
  }

  let volumeConfirmation: "BULLISH" | "BEARISH" | "NEUTRAL" | null = null;
  if (div.value !== null || cmfVerdict !== null) {
    const trendUp = obvTrendPct !== null && obvTrendPct > 0;
    const trendDown = obvTrendPct !== null && obvTrendPct < 0;
    const bullEvidence =
      (div.value === "BULLISH_DIVERGENCE" || cmfVerdict === "ACCUMULATION") && trendUp;
    const bearEvidence =
      (div.value === "BEARISH_DIVERGENCE" || cmfVerdict === "DISTRIBUTION") && trendDown;
    volumeConfirmation = bullEvidence ? "BULLISH" : bearEvidence ? "BEARISH" : "NEUTRAL";
  }

  const parts: string[] = [];
  parts.push(
    `Volume-flow over ${n} bars (divergence lookback ${lookback} bars, CMF period ${cmfPeriod} bars).`,
  );

  if (obvTrendPct === null) {
    parts.push(`OBV trend: not computable — ${obvTrendReason}.`);
  } else {
    parts.push(
      `OBV trend: ${obvTrendPct >= 0 ? "+" : ""}${obvTrendPct.toFixed(2)}% across the last ${lookback} bars ` +
        `(anchor = the OBV one bar before the window opens, at bar ${anchorIdx} — the technical-analysis.ts obvTrendPct30d anchoring, at this engine's lookback window).`,
    );
  }

  parts.push(
    div.value === null
      ? `OBV/price divergence: none — ${div.detail}.`
      : `OBV/price divergence: ${div.value} — ${div.detail}.`,
  );

  if (cmf === null || cmfVerdict === null) {
    parts.push(`Chaikin Money Flow: not computable — ${cmfReason}.`);
  } else {
    parts.push(
      `Chaikin Money Flow: CMF(${cmfPeriod}) = ${cmf.toFixed(4)} over ${reading.validBars} valid bar(s) of a ${reading.windowBars}-bar window ` +
        `(${reading.flatBars} flat high===low bar(s) and ${reading.missingVolumeBars} null-volume bar(s) skipped from both sums) ` +
        `-> ${cmfVerdict} (verdict thresholds +0.05 / -0.05, the Chaikin convention).`,
    );
  }

  const bullLegs: string[] = [];
  if (div.value === "BULLISH_DIVERGENCE") bullLegs.push("a bullish OBV/price divergence");
  if (cmfVerdict === "ACCUMULATION") bullLegs.push("an accumulating money flow (CMF > +0.05)");
  const bearLegs: string[] = [];
  if (div.value === "BEARISH_DIVERGENCE") bearLegs.push("a bearish OBV/price divergence");
  if (cmfVerdict === "DISTRIBUTION") bearLegs.push("a distributing money flow (CMF < -0.05)");

  if (volumeConfirmation === "BULLISH") {
    parts.push(
      `Volume confirmation: BULLISH — ${bullLegs.join(" plus ")} with the OBV trend up` +
        `${obvTrendPct === null ? "" : ` (${obvTrendPct >= 0 ? "+" : ""}${obvTrendPct.toFixed(2)}%)`}.`,
    );
  } else if (volumeConfirmation === "BEARISH") {
    parts.push(
      `Volume confirmation: BEARISH — ${bearLegs.join(" plus ")} with the OBV trend down` +
        `${obvTrendPct === null ? "" : ` (${obvTrendPct.toFixed(2)}%)`}.`,
    );
  } else if (volumeConfirmation === "NEUTRAL") {
    parts.push(
      `Volume confirmation: NEUTRAL — no volume evidence (divergence or money-flow verdict) lines up with the OBV trend` +
        `${obvTrendPct === null ? ", which is itself not computable here" : ` at ${obvTrendPct >= 0 ? "+" : ""}${obvTrendPct.toFixed(2)}%`}.`,
    );
  } else {
    parts.push(
      `Volume confirmation: withheld — neither the OBV/price divergence nor the money flow produced a reading.`,
    );
  }

  parts.push(
    `${nullVolumeBars} of ${n} bar(s) carry null or non-usable volume — they step the OBV flat and are skipped by the money flow, counted here and never imputed.`,
  );
  parts.push(`Measured volume conditions of this series, not a trading signal.`);

  return {
    obvTrendPct,
    obvDivergence: div.value,
    cmf,
    cmfVerdict,
    volumeConfirmation,
    nullVolumeBars,
    note: parts.join(" "),
  };
}
