import { ema } from "./math";

export interface MacdHistBar {
  high: number;
  low: number;
  close: number;
}

export interface MacdHistPivot {

  index: number;

  price: number;
  side: "LOW" | "HIGH";
}

export type MacdHistVerdict =
  | "BULLISH_DIVERGENCE"
  | "BEARISH_DIVERGENCE"
  | "CONFLICTING"
  | "NONE";

export interface MacdHistDivergenceResult {

  verdict: MacdHistVerdict | null;

  leg: "BULLISH" | "BEARISH" | null;

  pricePivotA: MacdHistPivot | null;

  pricePivotB: MacdHistPivot | null;

  histAtA: number | null;

  histAtB: number | null;

  barsSinceSignal: number | null;

  note: string;
}

export const MACD_HIST_MIN_BARS = 35;

export function macdHistSeries(
  bars: ReadonlyArray<MacdHistBar>,
): Array<number | null> {
  const closes: Array<number | null> = bars.map((b) =>
    Number.isFinite(b.close) ? b.close : null,
  );
  const fast = ema(closes, 12);
  const slow = ema(closes, 26);
  const macdLine: Array<number | null> = closes.map((_, i) => {
    const f = fast[i];
    const s = slow[i];
    return f !== null && s !== null ? f - s : null;
  });
  const signal = ema(macdLine, 9);
  return macdLine.map((m, i) => {
    const sg = signal[i];
    return m !== null && sg !== null ? m - sg : null;
  });
}

function pivotIndices(
  values: ReadonlyArray<number>,
  side: "LOW" | "HIGH",
): number[] {
  const out: number[] = [];
  for (let i = 1; i < values.length - 1; i++) {
    const a = values[i - 1];
    const b = values[i];
    const c = values[i + 1];
    if (!Number.isFinite(a) || !Number.isFinite(b) || !Number.isFinite(c)) continue;
    if (side === "LOW" ? b < a && b < c : b > a && b > c) out.push(i);
  }
  return out;
}

export function regularDivergence(
  bars: ReadonlyArray<MacdHistBar>,
  hist: ReadonlyArray<number | null>,
): MacdHistDivergenceResult {
  const n = bars.length;
  if (n < 3) {
    return {
      verdict: null,
      leg: null,
      pricePivotA: null,
      pricePivotB: null,
      histAtA: null,
      histAtB: null,
      barsSinceSignal: null,
      note:
        "INSUFFICIENT — fewer than 3 bars on record: a 3-bar price pivot cannot even form, so no divergence is readable (never guessed).",
    };
  }

  const lows = bars.map((b) => b.low);
  const highs = bars.map((b) => b.high);
  const lowsPiv = pivotIndices(lows, "LOW");
  const highsPiv = pivotIndices(highs, "HIGH");
  const histAt = (i: number): number | null => {
    if (i < 0 || i >= hist.length) return null;
    const v = hist[i];
    return v !== null && Number.isFinite(v) ? v : null;
  };

  let bullFires = false;
  let bullWhy: string;
  let bullA: MacdHistPivot | null = null;
  let bullB: MacdHistPivot | null = null;
  let bullHistA: number | null = null;
  let bullHistB: number | null = null;
  if (lowsPiv.length < 2) {
    bullWhy = `bullish leg: ${lowsPiv.length} pivot low${lowsPiv.length === 1 ? "" : "s"} on record (a divergence needs the last two)`;
  } else {
    const i1 = lowsPiv[lowsPiv.length - 2];
    const i2 = lowsPiv[lowsPiv.length - 1];
    bullA = { index: i1, price: lows[i1], side: "LOW" };
    bullB = { index: i2, price: lows[i2], side: "LOW" };
    const h1 = histAt(i1);
    const h2 = histAt(i2);
    bullHistA = h1;
    bullHistB = h2;
    if (h1 === null || h2 === null) {
      bullWhy =
        `bullish leg: pivot lows at bars ${i1} (low ${lows[i1]}) and ${i2} (low ${lows[i2]}) but the histogram is not readable at ${h1 === null ? i1 : i2} ` +
        "(null/non-finite — DATA-GAP; never zero-filled)";
    } else if (lows[i2] < lows[i1] && h2 > h1) {
      bullFires = true;
      bullWhy =
        `bullish leg FIRES: price lower low (bar ${i1} low ${lows[i1]} → bar ${i2} low ${lows[i2]}) while the MACD histogram rose (${h1.toFixed(4)} → ${h2.toFixed(4)}) — downside exhaustion (regular divergence, strict inequalities)`;
    } else if (!(lows[i2] < lows[i1])) {
      bullWhy =
        `bullish leg: no lower low (bar ${i1} low ${lows[i1]} → bar ${i2} low ${lows[i2]}) — the price precondition fails`;
    } else {
      bullWhy =
        `bullish leg: lower low but the histogram did not rise (bar ${i1} hist ${h1.toFixed(4)} → bar ${i2} hist ${h2.toFixed(4)}) — momentum still falling with price`;
    }
  }

  let bearFires = false;
  let bearWhy: string;
  let bearA: MacdHistPivot | null = null;
  let bearB: MacdHistPivot | null = null;
  let bearHistA: number | null = null;
  let bearHistB: number | null = null;
  if (highsPiv.length < 2) {
    bearWhy = `bearish leg: ${highsPiv.length} pivot high${highsPiv.length === 1 ? "" : "s"} on record (a divergence needs the last two)`;
  } else {
    const j1 = highsPiv[highsPiv.length - 2];
    const j2 = highsPiv[highsPiv.length - 1];
    bearA = { index: j1, price: highs[j1], side: "HIGH" };
    bearB = { index: j2, price: highs[j2], side: "HIGH" };
    const g1 = histAt(j1);
    const g2 = histAt(j2);
    bearHistA = g1;
    bearHistB = g2;
    if (g1 === null || g2 === null) {
      bearWhy =
        `bearish leg: pivot highs at bars ${j1} (high ${highs[j1]}) and ${j2} (high ${highs[j2]}) but the histogram is not readable at ${g1 === null ? j1 : j2} ` +
        "(null/non-finite — DATA-GAP; never zero-filled)";
    } else if (highs[j2] > highs[j1] && g2 < g1) {
      bearFires = true;
      bearWhy =
        `bearish leg FIRES: price higher high (bar ${j1} high ${highs[j1]} → bar ${j2} high ${highs[j2]}) while the MACD histogram fell (${g1.toFixed(4)} → ${g2.toFixed(4)}) — rally on fading momentum (regular divergence, strict inequalities)`;
    } else if (!(highs[j2] > highs[j1])) {
      bearWhy =
        `bearish leg: no higher high (bar ${j1} high ${highs[j1]} → bar ${j2} high ${highs[j2]}) — the price precondition fails`;
    } else {
      bearWhy =
        `bearish leg: higher high but the histogram did not fall (bar ${j1} hist ${g1.toFixed(4)} → bar ${j2} hist ${g2.toFixed(4)}) — momentum still rising with price`;
    }
  }

  let verdict: MacdHistVerdict | null;
  let leg: "BULLISH" | "BEARISH" | null = null;
  let pivotA: MacdHistPivot | null = null;
  let pivotB: MacdHistPivot | null = null;
  let ha: number | null = null;
  let hb: number | null = null;
  let since: number | null = null;
  let verdictWhy: string;

  if (bullFires && bearFires) {
    const bIdx = bullB?.index ?? -1;
    const rIdx = bearB?.index ?? -1;
    if (bIdx === rIdx) {
      verdict = "CONFLICTING";
      verdictWhy =
        `both legs fire and their latest price pivots are the SAME bar (${bIdx}, an outside bar): the freshest-leg tiebreak cannot separate them — both are reported, neither is guessed`;
    } else if (bIdx > rIdx) {
      verdict = "BULLISH_DIVERGENCE";
      leg = "BULLISH";
      pivotA = bullA;
      pivotB = bullB;
      ha = bullHistA;
      hb = bullHistB;
      since = n - 1 - bIdx;
      verdictWhy = `both legs fire; the bullish one is fresher (latest pivot bar ${bIdx} vs ${rIdx}) and wins`;
    } else {
      verdict = "BEARISH_DIVERGENCE";
      leg = "BEARISH";
      pivotA = bearA;
      pivotB = bearB;
      ha = bearHistA;
      hb = bearHistB;
      since = n - 1 - rIdx;
      verdictWhy = `both legs fire; the bearish one is fresher (latest pivot bar ${rIdx} vs ${bIdx}) and wins`;
    }
  } else if (bullFires) {
    verdict = "BULLISH_DIVERGENCE";
    leg = "BULLISH";
    pivotA = bullA;
    pivotB = bullB;
    ha = bullHistA;
    hb = bullHistB;
    since = bullB === null ? null : n - 1 - bullB.index;
    verdictWhy = "only the bullish leg fires";
  } else if (bearFires) {
    verdict = "BEARISH_DIVERGENCE";
    leg = "BEARISH";
    pivotA = bearA;
    pivotB = bearB;
    ha = bearHistA;
    hb = bearHistB;
    since = bearB === null ? null : n - 1 - bearB.index;
    verdictWhy = "only the bearish leg fires";
  } else {
    verdict = "NONE";
    verdictWhy = "neither leg fires";
  }

  const note =
    `MACD-histogram regular divergence (12/26/9): verdict ${verdict}${leg === null ? "" : ` on the ${leg} leg`} — ${verdictWhy}. ` +
    `Histogram read AT the price pivots (read at the price pivots; not independent oscillator pivots — labelled). ` +
    `${bullWhy}. ${bearWhy}. ` +
    "Regular divergences only — hidden (trend-continuation) divergences are deliberately excluded. " +
    "A divergence is an exhaustion prompt, never an auto-sell/buy signal.";

  return {
    verdict,
    leg,
    pricePivotA: pivotA,
    pricePivotB: pivotB,
    histAtA: ha,
    histAtB: hb,
    barsSinceSignal: since,
    note,
  };
}

export function macdHistDivergence(
  bars: ReadonlyArray<MacdHistBar>,
): MacdHistDivergenceResult {
  const finiteCloses = bars.filter((b) => Number.isFinite(b.close)).length;
  if (finiteCloses < MACD_HIST_MIN_BARS) {
    return {
      verdict: null,
      leg: null,
      pricePivotA: null,
      pricePivotB: null,
      histAtA: null,
      histAtB: null,
      barsSinceSignal: null,
      note:
        `INSUFFICIENT — ${finiteCloses} finite closes on record, the MACD(12,26,9) histogram needs ≥ ${MACD_HIST_MIN_BARS} ` +
        "(the kernel's 26+9 warmup guard; an earlier read would be an EMA artifact, not a measurement — never guessed).",
    };
  }
  return regularDivergence(bars, macdHistSeries(bars));
}
