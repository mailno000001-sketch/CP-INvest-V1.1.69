import { trueRange } from "./math";

export interface SupertrendBar {
  date: string;
  high: number;
  low: number;
  close: number;
}

export interface SupertrendOptions {

  period?: number;

  multiplier?: number;
}

export interface SupertrendResult {

  trend: 1 | -1 | null;

  activeBand: number | null;

  lastFlipIndex: number | null;

  barsSinceFlip: number | null;

  atr: number | null;

  note: string;
}

const DEFAULT_PERIOD = 10;
const DEFAULT_MULTIPLIER = 3;

function isUsablePrice(x: number): boolean {
  return Number.isFinite(x) && x > 0;
}

function nullResult(note: string): SupertrendResult {
  return { trend: null, activeBand: null, lastFlipIndex: null, barsSinceFlip: null, atr: null, note };
}

export function supertrend(
  bars: ReadonlyArray<SupertrendBar>,
  opts?: SupertrendOptions,
): SupertrendResult {

  const rawPeriod = opts?.period ?? DEFAULT_PERIOD;
  if (!Number.isFinite(rawPeriod) || Math.floor(rawPeriod) < 1) {
    return nullResult(
      `INVALID PARAMETER — period ${rawPeriod} is not a positive whole number; no Supertrend is computed from a broken parameter.`,
    );
  }
  const period = Math.floor(rawPeriod);
  const multiplier = opts?.multiplier ?? DEFAULT_MULTIPLIER;
  if (!Number.isFinite(multiplier) || multiplier <= 0) {
    return nullResult(
      `INVALID PARAMETER — multiplier ${multiplier} is not a positive finite number; the bands would be meaningless.`,
    );
  }

  const minBars = 2 * period;
  if (bars.length < minBars) {
    return nullResult(
      `INSUFFICIENT BARS (<2×period) — ${bars.length} supplied, ${minBars} needed for period ${period} (the ATR warmup plus a trend window). No half-warmed Supertrend is emitted.`,
    );
  }

  let invalidBars = 0;
  for (const b of bars) {
    if (
      !isUsablePrice(b.high) ||
      !isUsablePrice(b.low) ||
      !isUsablePrice(b.close) ||
      b.high < b.low
    ) {
      invalidBars++;
    }
  }
  if (invalidBars > 0) {
    return nullResult(
      `NON-USABLE PRICE DATA — ${invalidBars} of ${bars.length} bars carry a non-finite or non-positive high/low/close, or high < low. Every step of the Supertrend recursion reads the previous bar, so a hole is never bridged: the whole result is withheld rather than repaired.`,
    );
  }

  const n = bars.length;

  const tr: number[] = new Array<number>(n);
  for (let i = 0; i < n; i++) {
    const b = bars[i];
    tr[i] = trueRange(i === 0 ? null : bars[i - 1].close, 0, b.high, b.low);
  }

  let atr = 0;
  for (let i = 0; i < period; i++) atr += tr[i];
  atr /= period;

  const hl2 = (i: number): number => (bars[i].high + bars[i].low) / 2;
  let basicUpper = hl2(period - 1) + multiplier * atr;
  let basicLower = hl2(period - 1) - multiplier * atr;
  let finalUpper = basicUpper;
  let finalLower = basicLower;
  let trend: 1 | -1 = 1;
  let lastFlipIndex: number | null = null;
  let flippedFrom: 1 | -1 | null = null;

  for (let i = period; i < n; i++) {
    atr = ((period - 1) * atr + tr[i]) / period;
    basicUpper = hl2(i) + multiplier * atr;
    basicLower = hl2(i) - multiplier * atr;

    finalUpper =
      basicUpper < finalUpper || bars[i - 1].close > finalUpper ? basicUpper : finalUpper;
    finalLower =
      basicLower > finalLower || bars[i - 1].close < finalLower ? basicLower : finalLower;
    if (i === period) {

      trend = bars[i].close > basicUpper ? 1 : -1;
    } else {
      const prevTrend: 1 | -1 = trend;
      trend =
        prevTrend === 1
          ? bars[i].close < finalLower
            ? -1
            : 1
          : bars[i].close > finalUpper
            ? 1
            : -1;
      if (trend !== prevTrend) {
        lastFlipIndex = i;
        flippedFrom = prevTrend;
      }
    }
  }

  const activeBand = trend === 1 ? finalLower : finalUpper;
  const barsSinceFlip = lastFlipIndex === null ? null : n - 1 - lastFlipIndex;

  const trendWord = trend === 1 ? "+1 (up)" : "-1 (down)";
  const bandSentence =
    trend === 1
      ? `Active band = final lower band ${finalLower.toFixed(6)} — the trailing level a +1 trend defends.`
      : `Active band = final upper band ${finalUpper.toFixed(6)} — the ceiling a -1 trend must reclaim to flip up.`;
  const flipSentence =
    lastFlipIndex === null
      ? `No flip since the seed bar ${period}.`
      : `Flipped ${flippedFrom === 1 ? "+1 to -1" : "-1 to +1"} at bar ${lastFlipIndex} (${barsSinceFlip} bar(s) ago) when close ${bars[lastFlipIndex].close.toFixed(2)} crossed the ${flippedFrom === 1 ? "final lower" : "final upper"} band.`;
  const seedSentence =
    ` Seed rule: close above the basic upper band at bar ${period} starts +1, otherwise -1 — ` +
    `a series that opens inside its bands therefore seeds down and flips up only when the close crosses the final upper band.`;

  return {
    trend,
    activeBand,
    lastFlipIndex,
    barsSinceFlip,
    atr,
    note:
      `Supertrend(${period}, ${multiplier}) over ${n} bars: trend ${trendWord}. ` +
      `${bandSentence} ${flipSentence}` +
      ` ATR(${period}) = ${atr.toFixed(6)} (Wilder RMA of true range; seed = mean of the first ${period} true ranges).` +
      `${seedSentence} Measured state of this series, not a trading signal.`,
  };
}
