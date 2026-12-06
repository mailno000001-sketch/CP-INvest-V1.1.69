import {
  adxDi,
  atr as atrKernel,
  atrOhlc,
  bollingerBands,
  donchianChannel,
  keltnerChannel,
  macd as macdKernel,
  pctChange,
  rocPct,
  rsi as rsiKernel,
  sma,
  stochasticPctK,
  stochasticPercentD,
  trueRange,
  vwapCumulative,
} from "@/lib/engine/math";

export interface TechnicalPoint {
  dateKey: string;
  close: number;
  adjustedClose?: number | null;
  volume?: number | null;
}

export interface TechnicalReadout {

  usable: boolean;
  points: number;
  firstDateKey: string | null;
  lastDateKey: string | null;

  trend: "UP" | "DOWN" | "SIDEWAYS" | null;

  trendBasis: string | null;

  sma20Last: number | null;
  sma50Last: number | null;
  sma200Last: number | null;

  priceVsSma50Pct: number | null;

  priceVsSma200Pct: number | null;

  sma50Vs200Pct: number | null;

  crossEvent: "GOLDEN CROSS" | "DEATH CROSS" | null;

  crossDaysAgo: number | null;

  rsi14: number | null;
  rsiZone: "OVERBOUGHT" | "OVERSOLD" | "NEUTRAL" | null;

  macd: { macd: number; signal: number; histogram: number } | null;

  macdState: string | null;

  stochasticK14: number | null;

  roc12Pct: number | null;
  roc30Pct: number | null;

  bollingerPercentB: number | null;
  bollinger: { upper: number; mid: number; lower: number } | null;

  atr14Pct: number | null;

  w52PositionPct: number | null;
  w52High: number | null;
  w52Low: number | null;
  from52wHighPct: number | null;
  from52wLowPct: number | null;

  support: number | null;

  resistance: number | null;
  supportBasis: string | null;
  resistanceBasis: string | null;

  chg7dPct: number | null;
  chg30dPct: number | null;

  volSma20Last: number | null;

  volRatioLatest: number | null;

  obvTrendPct30d: number | null;

  volumeSurge: boolean | null;

  volumeTrendPct30d: number | null;

  atrTrue: number | null;

  stochasticPercentD: number | null;

  adx: { plusDi: number; minusDi: number; adx: number } | null;

  donchian20: { upper: number; lower: number; mid: number } | null;

  keltner: { ema: number; upper: number; lower: number } | null;

  vwapAnchoredQuarter: number | null;

  ohlcNote: string | null;

  summary: string[];

  notes: string[];
}

export const TECHNICAL_ENGINE_DISCLAIMER =
  "Technical conditions computed from real daily closes stored locally — the terminal's own day-by-day recordings plus genuine exchange history backfilled from Yahoo Finance. Indicators describe conditions; they never produce a buy or sell instruction. Volume indicators are included where the stored history carries volume; sources that do not serve volume leave them honestly null.";

export interface OhlcBar {
  o: number;
  h: number;
  l: number;
  c: number;
  v: number;
  value?: number | null;
}

export interface TechnicalOptions {

  currentPrice?: number | null;

  w52High?: number | null;
  w52Low?: number | null;

  ohlcBars?: ReadonlyArray<OhlcBar> | null;
}

export const MIN_POINTS_FOR_TECHNICALS = 20;

function fmtRs(v: number | null): string {
  return v === null ? "n/a" : `₹${v.toFixed(v >= 100 ? 0 : 2)}`;
}

function pivots(closes: number[], window: number, k: number): { lows: Array<{ i: number; v: number }>; highs: Array<{ i: number; v: number }> } {
  const w = closes.slice(Math.max(0, closes.length - window));
  const base = closes.length - w.length;
  const lows: Array<{ i: number; v: number }> = [];
  const highs: Array<{ i: number; v: number }> = [];
  for (let i = k; i < w.length - k; i++) {
    const c = w[i];
    let isLow = true;
    let isHigh = true;
    for (let j = i - k; j <= i + k; j++) {
      if (j === i) continue;
      if (w[j] <= c) isLow = false;
      if (w[j] >= c) isHigh = false;
    }
    if (isLow) lows.push({ i: base + i, v: c });
    if (isHigh) highs.push({ i: base + i, v: c });
  }
  return { lows, highs };
}

function isValidOhlcBar(b: OhlcBar): boolean {
  return (
    Number.isFinite(b.o) &&
    Number.isFinite(b.h) &&
    Number.isFinite(b.l) &&
    Number.isFinite(b.c) &&
    Number.isFinite(b.v) &&
    b.o > 0 &&
    b.h > 0 &&
    b.l > 0 &&
    b.c > 0 &&
    b.v >= 0 &&
    b.h >= b.l &&
    b.h >= b.o &&
    b.h >= b.c &&
    b.l <= b.o &&
    b.l <= b.c
  );
}

interface OhlcAlignment {
  bars: OhlcBar[];
  pairedCloses: number[];
  corruptDropped: number;
}

function alignOhlcRich(closes: ReadonlyArray<number>, ohlc: ReadonlyArray<OhlcBar> | null | undefined): OhlcAlignment | null {
  if (ohlc === null || ohlc === undefined || ohlc.length === 0 || closes.length === 0) return null;
  const overlap = Math.min(ohlc.length, closes.length);
  const bars: OhlcBar[] = [];
  const pairedCloses: number[] = [];
  let corruptDropped = 0;
  for (let k = 0; k < overlap; k++) {
    const bar = ohlc[ohlc.length - overlap + k];
    if (isValidOhlcBar(bar)) {
      bars.push(bar);
      pairedCloses.push(closes[closes.length - overlap + k]);
    } else {
      corruptDropped++;
    }
  }
  if (bars.length === 0) return null;
  return { bars, pairedCloses, corruptDropped };
}

export function alignOhlcToCloses(
  closes: ReadonlyArray<number>,
  ohlc: ReadonlyArray<{ o: number; h: number; l: number; c: number; v: number }> | null | undefined,
): Array<{ o: number; h: number; l: number; c: number; v: number }> | null {
  const aligned = alignOhlcRich(closes, ohlc);
  return aligned === null ? null : aligned.bars.map((b) => ({ o: b.o, h: b.h, l: b.l, c: b.c, v: b.v }));
}

function atrSeriesOhlc(bars: ReadonlyArray<OhlcBar>, period: number): (number | null)[] {
  const out: (number | null)[] = Array.from({ length: bars.length }, () => null);
  if (!Number.isFinite(period)) return out;
  const p = Math.floor(period);
  if (p < 1 || bars.length < p + 1) return out;
  const trs: number[] = new Array<number>(bars.length);
  trs[0] = trueRange(null, bars[0].o, bars[0].h, bars[0].l);
  for (let i = 1; i < bars.length; i++) {
    trs[i] = trueRange(bars[i - 1].c, bars[i].o, bars[i].h, bars[i].l);
  }
  let value = 0;
  for (let i = 0; i < p; i++) value += trs[i];
  value /= p;
  for (let i = p; i < bars.length; i++) {
    value = ((p - 1) * value + trs[i]) / p;
    out[i] = value;
  }
  return out;
}

export function computeTechnicalAnalysis(points: TechnicalPoint[], opts: TechnicalOptions = {}): TechnicalReadout {

  const valid = points.filter(
    (p) => typeof p.dateKey === "string" && /^\d{4}-\d{2}-\d{2}$/.test(p.dateKey) && Number.isFinite(p.close) && p.close > 0,
  );
  const closes = valid.map((p) =>
    typeof p.adjustedClose === "number" && Number.isFinite(p.adjustedClose) && p.adjustedClose > 0 ? p.adjustedClose : p.close,
  );
  const n = closes.length;

  const usable = n >= MIN_POINTS_FOR_TECHNICALS;
  const base: TechnicalReadout = {
    usable,
    points: n,
    firstDateKey: valid.length ? valid[0].dateKey : null,
    lastDateKey: valid.length ? valid[valid.length - 1].dateKey : null,
    trend: null,
    trendBasis: null,
    sma20Last: null,
    sma50Last: null,
    sma200Last: null,
    priceVsSma50Pct: null,
    priceVsSma200Pct: null,
    sma50Vs200Pct: null,
    crossEvent: null,
    crossDaysAgo: null,
    rsi14: null,
    rsiZone: null,
    macd: null,
    macdState: null,
    stochasticK14: null,
    roc12Pct: null,
    roc30Pct: null,
    bollingerPercentB: null,
    bollinger: null,
    atr14Pct: null,
    w52PositionPct: null,
    w52High: opts.w52High ?? null,
    w52Low: opts.w52Low ?? null,
    from52wHighPct: null,
    from52wLowPct: null,
    support: null,
    resistance: null,
    supportBasis: null,
    resistanceBasis: null,
    chg7dPct: null,
    chg30dPct: null,
    volSma20Last: null,
    volRatioLatest: null,
    obvTrendPct30d: null,
    volumeSurge: null,
    volumeTrendPct30d: null,
    atrTrue: null,
    stochasticPercentD: null,
    adx: null,
    donchian20: null,
    keltner: null,
    vwapAnchoredQuarter: null,
    ohlcNote: null,
    summary: [],
    notes: [],
  };

  if (!usable) {
    base.notes.push(
      n === 0
        ? "No stored closes yet — technical conditions appear once the price history exists (the app records one close per day and backfills real exchange history on demand)."
        : `Only ${n} close${n === 1 ? "" : "s"} stored — at least ${MIN_POINTS_FOR_TECHNICALS} are needed before any indicator is computed. Nothing is estimated.`,
    );
    return base;
  }

  const price = opts.currentPrice != null && Number.isFinite(opts.currentPrice) && opts.currentPrice > 0 ? opts.currentPrice : closes[n - 1];

  const sma20Series = sma(closes, 20);
  const sma50Series = sma(closes, 50);
  const sma200Series = sma(closes, 200);
  const lastOf = (s: (number | null)[]): number | null => (s.length ? s[s.length - 1] : null);
  base.sma20Last = lastOf(sma20Series);
  base.sma50Last = lastOf(sma50Series);
  base.sma200Last = lastOf(sma200Series);

  if (base.sma50Last != null) base.priceVsSma50Pct = (price / base.sma50Last - 1) * 100;
  if (base.sma200Last != null) base.priceVsSma200Pct = (price / base.sma200Last - 1) * 100;
  if (base.sma50Last != null && base.sma200Last != null && base.sma200Last > 0) {
    base.sma50Vs200Pct = (base.sma50Last / base.sma200Last - 1) * 100;
  }

  if (base.sma50Last != null && base.sma200Last != null) {
    const above = price > base.sma50Last && base.sma50Last > base.sma200Last;
    const below = price < base.sma50Last && base.sma50Last < base.sma200Last;
    base.trend = above ? "UP" : below ? "DOWN" : "SIDEWAYS";
    base.trendBasis =
      above
        ? `price ${fmtRs(price)} > 50-day ${fmtRs(base.sma50Last)} > 200-day ${fmtRs(base.sma200Last)}`
        : below
          ? `price ${fmtRs(price)} < 50-day ${fmtRs(base.sma50Last)} < 200-day ${fmtRs(base.sma200Last)}`
          : `the averages are mixed (price ${fmtRs(price)}, 50-day ${fmtRs(base.sma50Last)}, 200-day ${fmtRs(base.sma200Last)}) — no clean ordering`;

    let crossIdx = -1;
    let crossTo: "GOLDEN" | "DEATH" | null = null;
    for (let i = 1; i < closes.length; i++) {
      const a = sma50Series[i];
      const b = sma200Series[i];
      const pa = sma50Series[i - 1];
      const pb = sma200Series[i - 1];
      if (a == null || b == null || pa == null || pb == null) continue;
      const diffNow = a - b;
      const diffPrev = pa - pb;
      if (diffPrev <= 0 && diffNow > 0) {
        crossIdx = i;
        crossTo = "GOLDEN";
      } else if (diffPrev >= 0 && diffNow < 0) {
        crossIdx = i;
        crossTo = "DEATH";
      }
    }
    if (crossIdx >= 0 && crossTo != null) {
      base.crossEvent = crossTo === "GOLDEN" ? "GOLDEN CROSS" : "DEATH CROSS";
      base.crossDaysAgo = closes.length - 1 - crossIdx;
    }
  } else if (base.sma50Last != null) {
    base.trend = price > base.sma50Last ? "UP" : "DOWN";
    base.trendBasis = `price ${fmtRs(price)} vs the 50-day average ${fmtRs(base.sma50Last)} — the 200-day average needs 200 stored closes (only ${n} so far), so the long-trend leg is not yet available`;
    base.notes.push("SMA-200 needs 200 stored closes — the trend classification is 50-day based until the long average exists (never extrapolated).");
  }

  base.rsi14 = rsiKernel(closes, 14);
  if (base.rsi14 != null) {
    base.rsiZone = base.rsi14 > 70 ? "OVERBOUGHT" : base.rsi14 < 30 ? "OVERSOLD" : "NEUTRAL";
  }
  const m = macdKernel(closes, 12, 26, 9);
  if (m && m.macd != null && m.signal != null && m.histogram != null) {
    base.macd = { macd: m.macd, signal: m.signal, histogram: m.histogram };
    base.macdState = m.histogram > 0 ? "BULLISH — macd line above its signal line" : m.histogram < 0 ? "BEARISH — macd line below its signal line" : "FLAT — macd line on its signal line";
  }
  base.stochasticK14 = stochasticPctK(closes, 14);
  base.roc12Pct = rocPct(closes, 12);
  base.roc30Pct = rocPct(closes, 30);

  const bb = bollingerBands(closes, 20, 2);
  if (bb && bb.upper != null && bb.lower != null && bb.upper > bb.lower) {
    base.bollinger = { upper: bb.upper, mid: bb.mid ?? 0, lower: bb.lower };
    base.bollingerPercentB = ((price - bb.lower) / (bb.upper - bb.lower)) * 100;
  } else if (bb && bb.upper != null && bb.lower != null) {

    base.notes.push("The 20-day Bollinger window is perfectly flat (σ = 0) — %B has no range to position in, so it is not computed.");
  }
  const atr14 = atrKernel(closes, 14);
  if (atr14 != null && price > 0) base.atr14Pct = (atr14 / price) * 100;

  const w52High = opts.w52High ?? null;
  const w52Low = opts.w52Low ?? null;
  if (w52High != null && w52High > 0) {
    base.w52High = w52High;
    base.from52wHighPct = (price / w52High - 1) * 100;
  } else {
    base.notes.push("The 52-week high is not collected for this company — distance-from-high is not computed (never derived from a shorter stored window).");
  }
  if (w52Low != null && w52Low > 0) {
    base.w52Low = w52Low;
    base.from52wLowPct = (price / w52Low - 1) * 100;
  }
  if (w52High != null && w52Low != null && w52High > w52Low) {
    base.w52PositionPct = ((price - w52Low) / (w52High - w52Low)) * 100;
  }
  base.chg7dPct = n > 7 ? pctChange(closes[n - 1 - 7], price) : null;
  base.chg30dPct = n > 30 ? pctChange(closes[n - 1 - 30], price) : null;

  const { lows, highs } = pivots(closes, Math.min(90, n), 3);
  const below = lows.filter((l) => l.v < price);
  const above = highs.filter((h) => h.v > price);
  if (below.length) {
    const nearest = below.reduce((best, cur) => (cur.v > best.v ? cur : best));
    base.support = nearest.v;
    const daysAgo = n - 1 - nearest.i;
    base.supportBasis = `highest swing low below price — a 3-bar pivot from ${daysAgo === 0 ? "today" : `${daysAgo} trading day${daysAgo === 1 ? "" : "s"} ago`} (last 90 closes)`;
  } else {
    const win = closes.slice(Math.max(0, n - 90));
    const min = Math.min(...win);
    base.support = win.length ? min : null;

    base.supportBasis = base.support != null ? `the ${win.length}-close minimum (no pivot low below price)` : null;
  }
  if (above.length) {
    const nearest = above.reduce((best, cur) => (cur.v < best.v ? cur : best));
    base.resistance = nearest.v;
    const daysAgo = n - 1 - nearest.i;
    base.resistanceBasis = `lowest swing high above price — a 3-bar pivot from ${daysAgo === 0 ? "today" : `${daysAgo} trading day${daysAgo === 1 ? "" : "s"} ago`} (last 90 closes)`;
  } else {
    const win = closes.slice(Math.max(0, n - 90));
    const max = Math.max(...win);
    base.resistance = win.length ? max : null;
    base.resistanceBasis = base.resistance != null ? `the ${win.length}-close maximum (no pivot high above price)` : null;
  }

  const vols: (number | null)[] = valid.map((p) =>
    typeof p.volume === "number" && Number.isFinite(p.volume) && p.volume >= 0 ? p.volume : null,
  );
  const nonNullVols = vols.filter((v): v is number => v !== null);
  const volNotes: string[] = [];
  if (nonNullVols.length >= 21) {
    const avg = (a: number[]) => a.reduce((s, x) => s + x, 0) / a.length;
    base.volSma20Last = avg(nonNullVols.slice(-20));
    const latestVol = nonNullVols[nonNullVols.length - 1];
    if (base.volSma20Last > 0) {
      base.volRatioLatest = latestVol / base.volSma20Last;
      base.volumeSurge = base.volRatioLatest >= 2.5;
    }

    if (nonNullVols.length >= 60) {
      const prior30 = avg(nonNullVols.slice(-60, -30));
      if (prior30 > 0) base.volumeTrendPct30d = (avg(nonNullVols.slice(-30)) / prior30 - 1) * 100;
    } else {
      volNotes.push(`Only ${nonNullVols.length} stored volume days — the 30-day volume trend needs 60, so it is not computed.`);
    }

    if (nonNullVols.length >= 31 && n >= 31) {
      const obv: number[] = new Array(n).fill(0);
      for (let i = 1; i < n; i++) {
        const dir = Math.sign(closes[i] - closes[i - 1]);
        obv[i] = obv[i - 1] + dir * (vols[i] ?? 0);
      }
      const obvThen = obv[n - 1 - 30];
      if (Math.abs(obvThen) >= 1) {
        base.obvTrendPct30d = ((obv[n - 1] - obvThen) / Math.abs(obvThen)) * 100;
      } else {
        volNotes.push("The 30-day-ago on-balance volume is effectively zero — the OBV trend is not computable from it (never divided by ~0).");
      }
    } else {
      volNotes.push(`Only ${nonNullVols.length} stored volume day${nonNullVols.length === 1 ? "" : "s"} — the 30-day OBV trend needs 31, so it is not computed.`);
    }
  } else if (nonNullVols.length > 0) {
    volNotes.push(
      `Only ${nonNullVols.length} stored volume day${nonNullVols.length === 1 ? "" : "s"} — at least 21 are needed before any volume indicator is computed. Nothing is estimated.`,
    );
  }
  for (const vn of volNotes) base.notes.push(vn);

  const ohlcInput = opts.ohlcBars ?? null;
  if (ohlcInput !== null && ohlcInput.length > 0) {
    const aligned = alignOhlcRich(closes, ohlcInput);
    if (aligned === null) {
      base.notes.push(
        "Stored OHLC bars were supplied but none passed validation — every true-range indicator stays null (corrupt records are dropped, never repaired).",
      );
    } else {
      const { bars, pairedCloses, corruptDropped } = aligned;
      const usableBars = bars.length;

      base.atrTrue = atrOhlc(bars.slice(Math.max(0, usableBars - 260)), 14);

      base.stochasticPercentD = stochasticPercentD(
        [
          stochasticPctK(closes.slice(0, n - 2), 14),
          stochasticPctK(closes.slice(0, n - 1), 14),
          stochasticPctK(closes, 14),
        ],
        3,
      );

      base.adx = adxDi(bars, 14);

      base.donchian20 = donchianChannel(bars, 20);

      base.keltner = keltnerChannel(pairedCloses, atrSeriesOhlc(bars, 20), 20, 1.5);

      base.vwapAnchoredQuarter = vwapCumulative(
        bars.map((b) => ({ h: b.h, l: b.l, c: b.c, volume: b.v, value: b.value ?? null })),
        Math.max(0, usableBars - 63),
      );

      base.ohlcNote = `true-range indicators active (${usableBars} bars of stored OHLC${corruptDropped > 0 ? `; ${corruptDropped} corrupt bar${corruptDropped === 1 ? "" : "s"} dropped` : ""})`;

      const missing: string[] = [];
      if (base.atrTrue === null) missing.push("true-range ATR-14 needs 15 usable bars");
      if (base.donchian20 === null) missing.push("the Donchian-20 channel needs 20");
      if (base.keltner === null) missing.push("Keltner bands need 21 (a 20-close EMA plus a true-range ATR)");
      if (base.adx === null) missing.push("ADX-14 needs 28");
      if (missing.length > 0) {
        base.notes.push(
          `Stored OHLC provides only ${usableBars} usable bar${usableBars === 1 ? "" : "s"} — ${missing.join("; ")}; those indicators are not computed (nothing estimated).`,
        );
      }
      if (usableBars < 63) {
        base.notes.push(
          `The quarter-anchored VWAP reaches only ${usableBars} usable bar${usableBars === 1 ? "" : "s"} back (a full quarter is 63) — a shorter anchor, stated, never padded.`,
        );
      }
    }
  }

  const s: string[] = [];

  if (base.trend != null && base.trendBasis != null) {
    if (base.trend === "UP") {
      s.push(`The price structure is an UP trend: ${base.trendBasis}.`);
    } else if (base.trend === "DOWN") {
      s.push(`The price structure is a DOWN trend: ${base.trendBasis}.`);
    } else {
      s.push(`The price structure is SIDEWAYS: ${base.trendBasis}.`);
    }
    if (base.crossEvent != null && base.crossDaysAgo != null) {
      s.push(
        base.crossEvent === "GOLDEN CROSS"
          ? `A golden cross (50-day average crossing above the 200-day) occurred ${base.crossDaysAgo} trading days ago inside the stored window.`
          : `A death cross (50-day average crossing below the 200-day) occurred ${base.crossDaysAgo} trading days ago inside the stored window.`,
      );
    }
  }

  if (base.rsi14 != null) {
    const rsiSentence =
      base.rsiZone === "OVERBOUGHT"
        ? `RSI-14 is ${base.rsi14.toFixed(0)} — in the overbought zone (above 70), which often precedes a pause or pullback.`
        : base.rsiZone === "OVERSOLD"
          ? `RSI-14 is ${base.rsi14.toFixed(0)} — in the oversold zone (below 30), which often precedes a bounce.`
          : `RSI-14 is ${base.rsi14.toFixed(0)} — neutral (between 30 and 70).`;
    s.push(rsiSentence + (base.macdState != null ? ` MACD: ${base.macdState.toLowerCase()}.` : ""));
  } else if (base.macdState != null) {
    s.push(`MACD: ${base.macdState.toLowerCase()}.`);
  }

  const ext: string[] = [];
  if (base.priceVsSma50Pct != null) {
    ext.push(
      base.priceVsSma50Pct > 15
        ? `price is stretched ${base.priceVsSma50Pct.toFixed(0)}% ABOVE its 50-day average`
        : base.priceVsSma50Pct < -15
          ? `price is deep below its 50-day average (${base.priceVsSma50Pct.toFixed(0)}%)`
          : `price is ${Math.abs(base.priceVsSma50Pct).toFixed(0)}% ${base.priceVsSma50Pct >= 0 ? "above" : "below"} its 50-day average`,
    );
  }
  if (base.from52wHighPct != null) {

    ext.push(
      base.from52wHighPct >= 0
        ? `price is above its stored 52-week high by ${base.from52wHighPct.toFixed(0)}% (fresh highs)`
        : `${Math.abs(base.from52wHighPct).toFixed(0)}% below its 52-week high`,
    );
  }
  if (ext.length) s.push(`Positioning: ${ext.join(" · ")}.`);
  if (base.bollingerPercentB != null) {
    s.push(
      base.bollingerPercentB > 100
        ? "Price is ABOVE the upper Bollinger band — unusually strong short-term extension."
        : base.bollingerPercentB < 0
          ? "Price is BELOW the lower Bollinger band — unusually weak short-term extension."
          : `Bollinger %B is ${base.bollingerPercentB.toFixed(0)} (0 = at the lower band, 100 = at the upper).`,
    );
  }

  if (base.support != null && base.resistance != null) {
    s.push(`Nearby reference levels: support ≈ ${fmtRs(base.support)}, resistance ≈ ${fmtRs(base.resistance)} (close-based pivots — reference levels, not guarantees).`);
  }

  if (base.atr14Pct != null) {
    s.push(`A typical day moves about ${base.atr14Pct.toFixed(1)}% (ATR-14) — size any position so a normal day does not force a decision.`);
  }

  if (n < 200) {
    s.push(`${n} closes are stored — indicators cover that window; the 200-day average and long-trend confirmation need 200.`);
  }

  if (base.volRatioLatest != null) {
    const parts: string[] = [
      `Volume: the latest stored day traded ${base.volRatioLatest.toFixed(1)}× its 20-day average${base.volumeSurge ? " — an unusually heavy session (≥ 2.5× the average)" : ""}.`,
    ];
    if (base.volumeTrendPct30d != null) {
      parts.push(`The last 30 days traded ${base.volumeTrendPct30d >= 0 ? `${base.volumeTrendPct30d.toFixed(0)}% more` : `${Math.abs(base.volumeTrendPct30d).toFixed(0)}% less`} volume per day than the 30 before them.`);
    }
    if (base.obvTrendPct30d != null) {
      parts.push(`On-balance volume is ${base.obvTrendPct30d >= 0 ? "accumulating" : "distributing"} over the last 30 trading days (${base.obvTrendPct30d >= 0 ? "+" : ""}${base.obvTrendPct30d.toFixed(0)}%).`);
    }
    s.push(parts.join(" "));
  } else {
    s.push("Volume is not part of this readout — this stock's stored history carries no usable volume, so volume confirmation is not available for it (stated, never faked). Volume indicators are included where the stored history carries volume; sources that do not serve volume leave them honestly null.");
  }
  base.summary = s;

  return base;
}
