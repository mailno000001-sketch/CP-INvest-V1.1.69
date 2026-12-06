export interface RsLinePoint {
  date: string;
  close: number;
}

export interface RsLineOptions {

  windowBars?: number;

  minAligned?: number;

  highPct?: number;
}

export type RsLineVerdict =
  | "RS_NEW_HIGH_CONFIRMED"
  | "JOINT_NEW_HIGH"
  | "PRICE_LEADING_RS_LAGGING"
  | "NO_CONFIRMATION";

export interface RsLineResult {
  rs: number | null;
  rsPctOfHigh: number | null;
  pricePctOfHigh: number | null;
  verdict: RsLineVerdict | null;
  alignedBars: number;
  note: string;
}

export interface AlignedRsPoint {
  date: string;
  stockClose: number;
  indexClose: number;

  rs: number;
}

const DEFAULT_WINDOW_BARS = 252;
const DEFAULT_MIN_ALIGNED = 126;
const DEFAULT_HIGH_PCT = 99.5;

function optAtLeast1(x: number | undefined, dflt: number): number {
  return x !== undefined && Number.isFinite(x) && x >= 1 ? Math.floor(x) : dflt;
}

function optAtLeast0(x: number | undefined, dflt: number): number {
  return x !== undefined && Number.isFinite(x) && x >= 0 ? Math.floor(x) : dflt;
}

export function rsLineSeries(
  stockCloses: ReadonlyArray<RsLinePoint>,
  indexCloses: ReadonlyArray<RsLinePoint>,
): AlignedRsPoint[] {
  const stock = new Map<string, number>();
  for (const p of stockCloses) {
    if (Number.isFinite(p.close) && p.close > 0) stock.set(p.date, p.close);
  }
  const index = new Map<string, number>();
  for (const p of indexCloses) {
    if (Number.isFinite(p.close) && p.close > 0) index.set(p.date, p.close);
  }

  const dates: string[] = [];
  for (const d of stock.keys()) if (index.has(d)) dates.push(d);
  dates.sort();
  if (dates.length === 0) return [];

  const s0 = stock.get(dates[0]);
  const i0 = index.get(dates[0]);
  if (s0 === undefined || i0 === undefined) return [];
  const norm = (100 * i0) / s0;

  const out: AlignedRsPoint[] = [];
  for (const d of dates) {
    const s = stock.get(d);
    const i = index.get(d);
    if (s === undefined || i === undefined) continue;
    out.push({ date: d, stockClose: s, indexClose: i, rs: (s / i) * norm });
  }
  return out;
}

export function rsLine(
  stockCloses: ReadonlyArray<RsLinePoint>,
  indexCloses: ReadonlyArray<RsLinePoint>,
  opts?: RsLineOptions,
): RsLineResult {
  const windowBars = optAtLeast1(opts?.windowBars, DEFAULT_WINDOW_BARS);
  const minAligned = optAtLeast0(opts?.minAligned, DEFAULT_MIN_ALIGNED);
  const highPct =
    opts?.highPct !== undefined && Number.isFinite(opts.highPct) ? opts.highPct : DEFAULT_HIGH_PCT;

  const series = rsLineSeries(stockCloses, indexCloses);
  const alignedBars = series.length;
  if (alignedBars < Math.max(minAligned, 1)) {
    return {
      rs: null,
      rsPctOfHigh: null,
      pricePctOfHigh: null,
      verdict: null,
      alignedBars,
      note: `INSUFFICIENT ALIGNED BARS — ${alignedBars} date-matched bar${alignedBars === 1 ? "" : "s"} against the ${minAligned}-bar minimum; the RS line is not computed on a thinner overlap`,
    };
  }

  const w = Math.min(windowBars, alignedBars);
  let rsMax = series[series.length - 1].rs;
  let priceMax = series[series.length - 1].stockClose;
  for (let j = series.length - w; j < series.length; j++) {
    const p = series[j];
    if (p.rs > rsMax) rsMax = p.rs;
    if (p.stockClose > priceMax) priceMax = p.stockClose;
  }

  const last = series[series.length - 1];
  const rsPctOfHigh = (last.rs / rsMax) * 100;
  const pricePctOfHigh = (last.stockClose / priceMax) * 100;
  const rsAtHigh = rsPctOfHigh >= highPct;
  const priceAtHigh = pricePctOfHigh >= highPct;
  const verdict: RsLineVerdict =
    rsAtHigh && priceAtHigh
      ? "JOINT_NEW_HIGH"
      : rsAtHigh
        ? "RS_NEW_HIGH_CONFIRMED"
        : priceAtHigh
          ? "PRICE_LEADING_RS_LAGGING"
          : "NO_CONFIRMATION";

  const note =
    `${alignedBars} aligned bars · ${w}-bar window · RS line at ${rsPctOfHigh.toFixed(1)}% of its window high, price at ${pricePctOfHigh.toFixed(1)}% of its window high (new-high threshold ${highPct}%) · ` +
    (verdict === "RS_NEW_HIGH_CONFIRMED"
      ? "RS confirmation: the RS line is at new highs while price has not caught up — relative strength leading price (the Minervini Trend Template's leader read)"
      : verdict === "JOINT_NEW_HIGH"
        ? "RS line and price at new highs together"
        : verdict === "PRICE_LEADING_RS_LAGGING"
          ? "price is at new highs while the RS line lags below its own high — strength not confirmed versus the index"
          : "neither the RS line nor price is near its window high");

  return {
    rs: last.rs,
    rsPctOfHigh,
    pricePctOfHigh,
    verdict,
    alignedBars,
    note,
  };
}
