import { rsi } from "./math";

export interface DailyBarInput {
  date: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number | null;
}

export interface WeeklyBar {
  weekStart: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  tradingDays: number;
}

export interface WeeklyResampleResult {
  weeks: WeeklyBar[];
  skippedThinWeeks: number;
}

export type WeeklyDirection = "WEEKLY_BULLISH" | "WEEKLY_BEARISH" | "WEEKLY_MIXED";

export type WeeklyConfluenceVerdict =
  | "ALIGNED_BULLISH"
  | "CONDITIONAL_BULLISH"
  | "DIVERGENT_BULLISH"
  | "ALIGNED_BEARISH"
  | "CONDITIONAL_BEARISH"
  | "DIVERGENT_BEARISH"
  | "MIXED";

export interface WeeklyConfluenceResult {
  weeklyDirection: WeeklyDirection | null;
  sma30: number | null;
  sma40: number | null;
  weeklyRsi14: number | null;
  confluence: WeeklyConfluenceVerdict | null;
  note: string;
}

export const WEEKLY_MIN_TRADING_DAYS = 3;

const WEEKLY_MIN_WEEKS = 40;

const WEEKLY_SMA_SHORT = 30;

const WEEKLY_SMA_LONG = 40;

const WEEKLY_RSI_PERIOD = 14;

const MS_PER_DAY = 86_400_000;

function finiteOrNull(x: number | null | undefined): number | null {
  if (x === null || x === undefined) return null;
  return Number.isFinite(x) ? x : null;
}

function parseUtcDateKey(dateKey: string): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateKey);
  if (m === null) return null;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  const ms = Date.UTC(year, month - 1, day);
  const d = new Date(ms);
  if (
    d.getUTCFullYear() !== year ||
    d.getUTCMonth() !== month - 1 ||
    d.getUTCDate() !== day
  ) {
    return null;
  }
  return ms;
}

function formatUtcDateKey(ms: number): string {
  const d = new Date(ms);
  return (
    `${String(d.getUTCFullYear()).padStart(4, "0")}-` +
    `${String(d.getUTCMonth() + 1).padStart(2, "0")}-` +
    `${String(d.getUTCDate()).padStart(2, "0")}`
  );
}

function isoWeekMonday(ms: number): number {
  const dayOfWeek = new Date(ms).getUTCDay();
  return ms - ((dayOfWeek + 6) % 7) * MS_PER_DAY;
}

function smaLast(values: readonly number[], n: number): number | null {
  if (!Number.isFinite(n) || Math.floor(n) <= 0) return null;
  const w = Math.floor(n);
  if (values.length < w) return null;
  let sum = 0;
  for (let k = values.length - w; k < values.length; k++) {
    if (!Number.isFinite(values[k])) return null;
    sum += values[k];
  }
  const mean = sum / w;
  return Number.isFinite(mean) ? mean : null;
}

function fmt2(x: number | null): string {
  return x !== null && Number.isFinite(x) ? x.toFixed(2) : "unavailable";
}

const HONESTY_FOOTER =
  " Deterministic weekly-bar math on the supplied bars; a read of the given bars, not investment advice.";

export function resampleDailyToWeekly(
  daily: ReadonlyArray<DailyBarInput>,
): WeeklyResampleResult {

  const parsed: Array<{
    ms: number;
    open: number;
    high: number;
    low: number;
    close: number;
    volume: number;
  }> = [];
  for (const bar of daily) {
    const ms = parseUtcDateKey(bar.date);
    if (ms === null) continue;
    const open = finiteOrNull(bar.open);
    const high = finiteOrNull(bar.high);
    const low = finiteOrNull(bar.low);
    const close = finiteOrNull(bar.close);
    if (open === null || high === null || low === null || close === null) {
      continue;
    }
    if (high < low) continue;

    const volume = bar.volume !== null && Number.isFinite(bar.volume) ? bar.volume : 0;
    parsed.push({ ms, open, high, low, close, volume });
  }

  parsed.sort((a, b) => a.ms - b.ms);

  const weeks: WeeklyBar[] = [];
  let skippedThinWeeks = 0;
  let i = 0;
  while (i < parsed.length) {
    const mondayMs = isoWeekMonday(parsed[i].ms);
    const weekEndMs = mondayMs + 7 * MS_PER_DAY;
    let j = i;
    while (j < parsed.length && parsed[j].ms < weekEndMs) j++;
    const tradingDays = j - i;
    if (tradingDays < WEEKLY_MIN_TRADING_DAYS) {
      skippedThinWeeks++;
      i = j;
      continue;
    }
    let high = -Infinity;
    let low = Infinity;
    let volumeSum = 0;
    for (let k = i; k < j; k++) {
      if (parsed[k].high > high) high = parsed[k].high;
      if (parsed[k].low < low) low = parsed[k].low;
      volumeSum += parsed[k].volume;
    }
    weeks.push({
      weekStart: formatUtcDateKey(mondayMs),
      open: parsed[i].open,
      high,
      low,
      close: parsed[j - 1].close,

      volume: Number.isFinite(volumeSum) ? volumeSum : 0,
      tradingDays,
    });
    i = j;
  }
  return { weeks, skippedThinWeeks };
}

export function weeklyConfluence(
  weekly: ReadonlyArray<WeeklyBar>,
  dailyTrend: string | null,
): WeeklyConfluenceResult {

  const usable: Array<{ ms: number; bar: WeeklyBar }> = [];
  for (const bar of weekly) {
    const ms = parseUtcDateKey(bar.weekStart);
    const open = finiteOrNull(bar.open);
    const high = finiteOrNull(bar.high);
    const low = finiteOrNull(bar.low);
    const close = finiteOrNull(bar.close);
    if (
      ms === null ||
      open === null ||
      high === null ||
      low === null ||
      close === null ||
      high < low
    ) {
      continue;
    }
    usable.push({ ms, bar });
  }
  usable.sort((a, b) => a.ms - b.ms);
  const bars = usable.map((u) => u.bar);
  const dropped = weekly.length - bars.length;
  const droppedNote =
    dropped > 0
      ? ` ${dropped} malformed weekly bar(s) were dropped before the read (unparseable weekStart, non-finite OHLC, or high < low) — counted here, never guessed over.`
      : "";

  if (bars.length < WEEKLY_MIN_WEEKS) {
    return {
      weeklyDirection: null,
      sma30: null,
      sma40: null,
      weeklyRsi14: null,
      confluence: null,
      note:
        `INSUFFICIENT WEEKS (<40) — ${bars.length} usable weekly bar(s) of ${weekly.length} supplied; ` +
        `the 30/40-week weekly regime needs at least ${WEEKLY_MIN_WEEKS} completed weeks, so every read abstains rather than guess.` +
        droppedNote,
    };
  }

  const closes = bars.map((b) => b.close);
  const price = closes[closes.length - 1];
  const sma30 = smaLast(closes, WEEKLY_SMA_SHORT);
  const sma40 = smaLast(closes, WEEKLY_SMA_LONG);

  let weeklyDirection: WeeklyDirection | null = null;
  if (sma30 !== null && sma40 !== null && Number.isFinite(price)) {
    if (price > sma30 && price > sma40 && sma30 >= sma40) {
      weeklyDirection = "WEEKLY_BULLISH";
    } else if (price < sma30 && price < sma40) {
      weeklyDirection = "WEEKLY_BEARISH";
    } else {
      weeklyDirection = "WEEKLY_MIXED";
    }
  }

  const weeklyRsi14 = rsi(closes, WEEKLY_RSI_PERIOD);

  const dailyBullish = dailyTrend === "BULLISH";
  const dailyBearish = dailyTrend === "BEARISH";
  let confluence: WeeklyConfluenceVerdict | null = null;
  if (weeklyDirection === null || dailyTrend == null) {
    confluence = null;
  } else if (dailyBullish) {
    confluence =
      weeklyDirection === "WEEKLY_BULLISH"
        ? "ALIGNED_BULLISH"
        : weeklyDirection === "WEEKLY_MIXED"
          ? "CONDITIONAL_BULLISH"
          : "DIVERGENT_BULLISH";
  } else if (dailyBearish) {
    confluence =
      weeklyDirection === "WEEKLY_BEARISH"
        ? "ALIGNED_BEARISH"
        : weeklyDirection === "WEEKLY_MIXED"
          ? "CONDITIONAL_BEARISH"
          : "DIVERGENT_BEARISH";
  } else {

    confluence = "MIXED";
  }

  const directionNote =
    weeklyDirection === null
      ? "The weekly direction could not be established — the means did not evaluate to finite numbers on these bars (a defensive guard; this should not happen above the 40-week gate)"
      : weeklyDirection === "WEEKLY_BULLISH"
        ? `Weekly direction WEEKLY_BULLISH — the latest weekly close ${fmt2(price)} sits above the ${WEEKLY_SMA_SHORT}-week mean ${fmt2(sma30)} and the ${WEEKLY_SMA_LONG}-week mean ${fmt2(sma40)}, with the ${WEEKLY_SMA_SHORT}-week mean stacked over the ${WEEKLY_SMA_LONG}-week one`
        : weeklyDirection === "WEEKLY_BEARISH"
          ? `Weekly direction WEEKLY_BEARISH — the latest weekly close ${fmt2(price)} sits below both the ${WEEKLY_SMA_SHORT}-week mean ${fmt2(sma30)} and the ${WEEKLY_SMA_LONG}-week mean ${fmt2(sma40)}`
          : `Weekly direction WEEKLY_MIXED — the latest weekly close ${fmt2(price)} vs the ${WEEKLY_SMA_SHORT}-week mean ${fmt2(sma30)} and the ${WEEKLY_SMA_LONG}-week mean ${fmt2(sma40)} satisfies neither the bullish stack (close above both means, ${WEEKLY_SMA_SHORT}-week over ${WEEKLY_SMA_LONG}-week) nor the bearish breakdown (close below both)`;

  const rsiNote =
    weeklyRsi14 === null
      ? `weekly RSI(${WEEKLY_RSI_PERIOD}) not computable on these closes (Wilder smoothing needs at least ${WEEKLY_RSI_PERIOD + 1} weekly closes in positive consecutive pairs)`
      : `weekly RSI(${WEEKLY_RSI_PERIOD}) ${weeklyRsi14.toFixed(2)} (Wilder smoothing on weekly closes)`;

  const confluenceNote =
    confluence === null && dailyTrend == null
      ? "confluence not read — the daily trend is unknown (null); confluence needs both a daily and a weekly direction"
      : confluence === null
        ? "confluence not read — the weekly direction could not be established on these bars"
        : confluence === "MIXED"
          ? `confluence MIXED — the daily trend '${dailyTrend}' is neither BULLISH nor BEARISH, so neither alignment nor divergence can be claimed`
          : `confluence ${confluence} — daily ${dailyTrend} against weekly ${weeklyDirection}`;

  const note =
    `${directionNote}. ${rsiNote}. ` +
    `${confluenceNote}.` +
    droppedNote +
    HONESTY_FOOTER;

  return { weeklyDirection, sma30, sma40, weeklyRsi14, confluence, note };
}
