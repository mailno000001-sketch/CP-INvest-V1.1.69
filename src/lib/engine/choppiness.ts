import { adxDi, trueRange } from "./math";

export interface ChopBar {
  date: string;
  high: number;
  low: number;
  close: number;
}

export interface ChoppinessReading {

  chop: number | null;

  trueRangeSum: number | null;

  range: number | null;

  windowHigh: number | null;

  windowLow: number | null;

  note: string;
}

export interface SwingRegimeGateResult {
  verdict: "TRENDING" | "CHOPPY" | "TRANSITIONAL" | null;

  chop: number | null;

  adx: number | null;
  plusDi: number | null;
  minusDi: number | null;

  note: string;
}

export interface SwingRegimeGateOptions {

  chopPeriod?: number;

  adxPeriod?: number;
}

const DEFAULT_CHOP_PERIOD = 14;
const DEFAULT_ADX_PERIOD = 14;

export const CHOP_CHOPPY_THRESHOLD = 61.8;
const CHOP_TRENDING_THRESHOLD = 38.15;

const GATE_ADX_TRENDING_MIN = 25;
const GATE_ADX_CHOPPY_MAX = 20;

function isUsablePrice(x: number): boolean {
  return Number.isFinite(x) && x > 0;
}

function nullReading(note: string): ChoppinessReading {
  return { chop: null, trueRangeSum: null, range: null, windowHigh: null, windowLow: null, note };
}

export function choppinessIndex(
  bars: ReadonlyArray<ChopBar>,
  period: number = DEFAULT_CHOP_PERIOD,
): ChoppinessReading {

  if (!Number.isFinite(period) || Math.floor(period) < 2) {
    return nullReading(
      `INVALID PARAMETER — period ${period} is not a whole number ≥ 2; CHOP divides by log10(period) and log10(1) = 0. No choppiness is computed from a broken parameter.`,
    );
  }
  const p = Math.floor(period);

  const n = bars.length;
  if (n < p + 1) {
    return nullReading(
      `INSUFFICIENT BARS — ${n} supplied, needs ≥ period+1 = ${p + 1} bars for period ${p} ` +
        `(the window's first true range reads the close one bar before the window opens). No half-window choppiness is emitted.`,
    );
  }

  let invalidBars = 0;
  for (const b of bars) {
    if (!isUsablePrice(b.high) || !isUsablePrice(b.low) || !isUsablePrice(b.close) || b.high < b.low) {
      invalidBars++;
    }
  }
  if (invalidBars > 0) {
    return nullReading(
      `NON-USABLE PRICE DATA — ${invalidBars} of ${n} bars carry a non-finite or non-positive high/low/close, or high < low. ` +
        `The true range reads the previous bar's close, so a hole is never bridged: the whole result is withheld rather than repaired.`,
    );
  }

  const start = n - p;
  let sumTr = 0;
  let maxHigh = -Infinity;
  let minLow = Infinity;
  for (let i = start; i < n; i++) {
    const b = bars[i];
    sumTr += trueRange(bars[i - 1].close, 0, b.high, b.low);
    if (b.high > maxHigh) maxHigh = b.high;
    if (b.low < minLow) minLow = b.low;
  }
  const range = maxHigh - minLow;
  if (!(range > 0)) {
    return nullReading(
      `DEGENERATE WINDOW — maxHigh − minLow = ${range} ≤ 0 over the last ${p} bars ` +
        `(every window bar shares the same high ${maxHigh} and the same low ${minLow}; constant bars are exactly this case). ` +
        `With no range there is no choppiness to measure — withheld, never zero-filled.`,
    );
  }
  const ratio = sumTr / range;
  if (!Number.isFinite(ratio) || !(ratio > 0)) {

    return nullReading(
      `DEGENERATE WINDOW — ΣTR/range = ${ratio} is not a usable ratio (ΣTR = ${sumTr}, range = ${range}); the reading is withheld.`,
    );
  }

  const chop = (100 * Math.log10(ratio)) / Math.log10(p);

  const reading =
    chop > CHOP_CHOPPY_THRESHOLD
      ? `above the 61.8 line — choppy/consolidating (Dreiss's Fibonacci reading)`
      : chop < CHOP_TRENDING_THRESHOLD
        ? `below the 38.15 line — trending (Dreiss's Fibonacci reading)`
        : `between the 38.15 and 61.8 lines — neither leg of the classic reading fires`;
  const gapSentence =
    chop > 100
      ? ` CHOP exceeds 100 because the window's first true range reads the close one bar BEFORE the window (the standard TR definition) — a gap into the window is measured, not clamped.`
      : "";
  return {
    chop,
    trueRangeSum: sumTr,
    range,
    windowHigh: maxHigh,
    windowLow: minLow,
    note:
      `Choppiness Index(${p}) over the last ${p} of ${n} bars: CHOP = 100·log10(${sumTr}/${range})/log10(${p}) = ${chop.toFixed(4)} — ${reading}. ` +
      `True range = max(h−l, |h−prevClose|, |l−prevClose|) per bar (math.ts's trueRange), summed over the window; range = maxHigh ${maxHigh} − minLow ${minLow}.${gapSentence} ` +
      `Measured state of this series, not a trading signal.`,
  };
}

export function swingRegimeGate(
  bars: ReadonlyArray<ChopBar>,
  opts?: SwingRegimeGateOptions,
): SwingRegimeGateResult {
  const rawChopPeriod = opts?.chopPeriod ?? DEFAULT_CHOP_PERIOD;
  if (!Number.isFinite(rawChopPeriod) || Math.floor(rawChopPeriod) < 2) {
    return {
      verdict: null,
      chop: null,
      adx: null,
      plusDi: null,
      minusDi: null,
      note: `INVALID PARAMETER — chopPeriod ${rawChopPeriod} is not a whole number ≥ 2; no regime verdict is computed from a broken parameter.`,
    };
  }
  const chopPeriod = Math.floor(rawChopPeriod);
  const rawAdxPeriod = opts?.adxPeriod ?? DEFAULT_ADX_PERIOD;
  if (!Number.isFinite(rawAdxPeriod) || Math.floor(rawAdxPeriod) < 1) {
    return {
      verdict: null,
      chop: null,
      adx: null,
      plusDi: null,
      minusDi: null,
      note: `INVALID PARAMETER — adxPeriod ${rawAdxPeriod} is not a positive whole number; no regime verdict is computed from a broken parameter.`,
    };
  }
  const adxPeriod = Math.floor(rawAdxPeriod);

  const chopReading = choppinessIndex(bars, chopPeriod);
  if (chopReading.chop === null) {
    return {
      verdict: null,
      chop: null,
      adx: null,
      plusDi: null,
      minusDi: null,
      note:
        `INSUFFICIENT — the CHOP(${chopPeriod}) leg is null, so the swing regime gate withholds its verdict. ` +
        `CHOP leg: ${chopReading.note}`,
    };
  }

  const adxReading = adxDi(
    bars.map((b) => ({ h: b.high, l: b.low, c: b.close })),
    adxPeriod,
  );
  if (adxReading === null) {
    return {
      verdict: null,
      chop: chopReading.chop,
      adx: null,
      plusDi: null,
      minusDi: null,
      note:
        `INSUFFICIENT — the ADX(${adxPeriod}) leg is null (Wilder's ADX needs ≥ ${2 * adxPeriod} usable bars, and a window ` +
        `with no directional movement at all has no DX to smooth), so the swing regime gate withholds its verdict despite CHOP = ${chopReading.chop.toFixed(4)}. ` +
        `Both legs must be on record; neither is guessed.`,
    };
  }

  const chop = chopReading.chop;
  const adx = adxReading.adx;

  let verdict: "TRENDING" | "CHOPPY" | "TRANSITIONAL";
  let rule: string;
  if (chop < CHOP_TRENDING_THRESHOLD && adx >= GATE_ADX_TRENDING_MIN) {
    verdict = "TRENDING";
    rule = `CHOP ${chop.toFixed(4)} < 38.15 AND ADX ${adx.toFixed(4)} ≥ 25`;
  } else if (chop > CHOP_CHOPPY_THRESHOLD || adx < GATE_ADX_CHOPPY_MAX) {
    verdict = "CHOPPY";
    rule =
      chop > CHOP_CHOPPY_THRESHOLD && adx < GATE_ADX_CHOPPY_MAX
        ? `CHOP ${chop.toFixed(4)} > 61.8 AND ADX ${adx.toFixed(4)} < 20 (both choppy legs fired)`
        : chop > CHOP_CHOPPY_THRESHOLD
          ? `CHOP ${chop.toFixed(4)} > 61.8 (the choppy CHOP leg)`
          : `ADX ${adx.toFixed(4)} < 20 (the choppy ADX leg)`;
  } else {
    verdict = "TRANSITIONAL";
    rule = `CHOP ${chop.toFixed(4)} and ADX ${adx.toFixed(4)} satisfy neither rule (the boundary values themselves are transitional)`;
  }

  return {
    verdict,
    chop,
    adx,
    plusDi: adxReading.plusDi,
    minusDi: adxReading.minusDi,
    note:
      `Swing regime gate over ${bars.length} bars: CHOP(${chopPeriod}) = ${chop.toFixed(4)}, ADX(${adxPeriod}) = ${adx.toFixed(4)} ` +
      `(+DI ${adxReading.plusDi.toFixed(4)}, −DI ${adxReading.minusDi.toFixed(4)}) → ${verdict} — ${rule}. ` +
      `TRENDING demands CHOP < 38.15 AND ADX ≥ 25; CHOPPY fires on CHOP > 61.8 OR ADX < 20; everything else is TRANSITIONAL. ` +
      `Measured state of this series, not a trading signal.`,
  };
}
