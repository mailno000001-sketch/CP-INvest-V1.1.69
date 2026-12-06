import { clamp, median } from "./math";

const COMPOSITE_OVERSOLD_BAND = 10;
const COMPOSITE_OVERBOUGHT_BAND = 90;

const MOTIONLESS_EPS = 1e-12;

const RSI_MIN_CLOSES = 5;

const STREAK_MIN_POINTS = 3;

const RANK_MIN_RETURNS = 20;

const GAP_MIN_ABS_PCT = 2;
const GAP_VOLUME_MULTIPLE = 1.5;
const GAP_MIN_SAMPLE = 5;

function isUsablePrice(x: number): boolean {
  return Number.isFinite(x) && x > 0;
}

function wilderRsi(series: readonly number[], period: number): number | null {
  if (!Number.isFinite(period) || Math.floor(period) < 1) return null;
  const p = Math.floor(period);
  if (series.length < p + 1) return null;
  const changes: number[] = [];
  for (let i = 1; i < series.length; i++) {
    changes.push(series[i] - series[i - 1]);
  }
  const first = changes.slice(0, p);
  let avgGain = first.reduce((s, c) => s + Math.max(c, 0), 0) / p;
  let avgLoss = first.reduce((s, c) => s + Math.max(-c, 0), 0) / p;
  for (let i = p; i < changes.length; i++) {
    const c = changes[i];
    avgGain = (avgGain * (p - 1) + Math.max(c, 0)) / p;
    avgLoss = (avgLoss * (p - 1) + Math.max(-c, 0)) / p;
  }
  if (avgGain < MOTIONLESS_EPS && avgLoss < MOTIONLESS_EPS) return null;
  if (avgLoss < MOTIONLESS_EPS) return 100;
  const rs = avgGain / avgLoss;
  return 100 - 100 / (1 + rs);
}

function streakSeries(px: readonly number[]): number[] {
  const out: number[] = [];
  for (let i = 1; i < px.length; i++) {
    const d = px[i] - px[i - 1];
    if (d > 0) {
      out.push(out.length > 0 && out[out.length - 1] > 0 ? out[out.length - 1] + 1 : 1);
    } else if (d < 0) {
      out.push(out.length > 0 && out[out.length - 1] < 0 ? out[out.length - 1] - 1 : -1);
    } else {
      out.push(0);
    }
  }
  return out;
}

export interface Rsi2CompositeRead {

  value: number | null;

  streakComponent: number | null;

  percentRankComponent: number | null;

  rsi2: number | null;
  zone: "OVERSOLD" | "NEUTRAL" | "OVERBOUGHT" | null;
  note: string;
}

export function rsi2Composite(
  closes: ReadonlyArray<number>,
  rsiPeriod = 2,
  streakPeriod = 2,
  rankLookback = 100,
): Rsi2CompositeRead {
  const px = closes.filter((c) => Number.isFinite(c) && c > 0);
  const dropped = closes.length - px.length;

  const rsiP = Number.isFinite(rsiPeriod) && Math.floor(rsiPeriod) >= 1 ? Math.floor(rsiPeriod) : null;
  let rsi2: number | null = null;
  let rsi2Reason = "";
  if (rsiP === null) {
    rsi2Reason = `rsiPeriod ${rsiPeriod} is not a positive whole number`;
  } else if (px.length < RSI_MIN_CLOSES) {
    rsi2Reason = `the RSI-of-closes leg needs ≥ ${RSI_MIN_CLOSES} usable closes (${px.length} available)`;
  } else if (px.length < rsiP + 1) {
    rsi2Reason = `the RSI-of-closes leg needs ≥ ${rsiP + 1} usable closes for period ${rsiP} (${px.length} available)`;
  } else {
    rsi2 = wilderRsi(px, rsiP);
    if (rsi2 === null) {
      rsi2Reason = "the close series is motionless (every close-to-close change is 0 — RSI is 0/0, not a measurement)";
    }
  }

  const streak = streakSeries(px);
  const sp = Number.isFinite(streakPeriod) && Math.floor(streakPeriod) >= 1 ? Math.floor(streakPeriod) : null;
  let streakComponent: number | null = null;
  let streakReason = "";
  if (sp === null) {
    streakReason = `streakPeriod ${streakPeriod} is not a positive whole number`;
  } else if (streak.length < STREAK_MIN_POINTS) {
    streakReason = `the streak leg needs ≥ ${STREAK_MIN_POINTS} streak points (${streak.length} available — one point per close-to-close change, so ≥ 4 usable closes)`;
  } else if (streak.length < sp + 1) {
    streakReason = `the streak leg needs ≥ ${sp + 1} streak points for period ${sp} (${streak.length} available)`;
  } else {
    streakComponent = wilderRsi(streak, sp);
    if (streakComponent === null) {
      streakReason = "the streak series is motionless (the run length never changes — RSI is 0/0, not a measurement)";
    }
  }

  const returns: number[] = [];
  for (let i = 1; i < px.length; i++) {
    returns.push(((px[i] - px[i - 1]) / px[i - 1]) * 100);
  }
  let percentRankComponent: number | null = null;
  let rankReason = "";
  let rankWindowN = 0;
  const lookbackOk = Number.isFinite(rankLookback) && Math.floor(rankLookback) >= 1;
  if (!lookbackOk) {
    rankReason = `rankLookback ${rankLookback} is not a positive whole number`;
  } else if (returns.length < RANK_MIN_RETURNS) {
    rankReason = `the percent-rank leg needs ≥ ${RANK_MIN_RETURNS} daily returns (${returns.length} available from ${px.length} usable closes)`;
  } else {
    const current = returns[returns.length - 1];
    rankWindowN = Math.min(Math.floor(rankLookback), returns.length - 1);
    const prior = returns.slice(returns.length - 1 - rankWindowN, returns.length - 1);
    percentRankComponent = (100 * prior.filter((r) => r <= current).length) / rankWindowN;
  }

  const droppedNote =
    dropped > 0 ? ` ${dropped} of ${closes.length} supplied closes dropped as non-usable (non-finite or ≤ 0).` : "";
  const proxy =
    'Honest label: the RSI-2 momentum composite is the app\'s own three-leg composite of public-domain components (Wilder RSI + percent-rank), with the app\'s chosen zone bands.';

  if (rsi2 !== null && streakComponent !== null && percentRankComponent !== null && rsiP !== null && sp !== null) {
    const value = (rsi2 + streakComponent + percentRankComponent) / 3;
    const zone: "OVERSOLD" | "NEUTRAL" | "OVERBOUGHT" =
      value <= COMPOSITE_OVERSOLD_BAND ? "OVERSOLD" : value >= COMPOSITE_OVERBOUGHT_BAND ? "OVERBOUGHT" : "NEUTRAL";
    return {
      value,
      streakComponent,
      percentRankComponent,
      rsi2,
      zone,
      note:
        `RSI-2 composite ${value.toFixed(2)} = mean of three legs: RSI-${rsiP} of closes ${rsi2.toFixed(2)}; ` +
        `RSI-${sp} of the up/down close streak ${streakComponent.toFixed(2)}; ` +
        `percent-rank of the latest 1-day return ${percentRankComponent.toFixed(1)} (ranked against ${rankWindowN} prior daily returns). ` +
        `Zone: ${zone} (bands: ≤ ${COMPOSITE_OVERSOLD_BAND} oversold, ≥ ${COMPOSITE_OVERBOUGHT_BAND} overbought, else neutral). ` +
        `${proxy}${droppedNote}`,
    };
  }

  const missing: string[] = [];
  if (rsi2 === null) missing.push(rsi2Reason);
  if (streakComponent === null) missing.push(streakReason);
  if (percentRankComponent === null) missing.push(rankReason);
  return {
    value: null,
    streakComponent,
    percentRankComponent,
    rsi2,
    zone: null,
    note:
      `RSI-2 composite not computable — ${missing.join("; ")}. ` +
      `The composite averages all three legs, so a partial average is refused (honest abstain — no value, no zone). ` +
      `${proxy}${droppedNote}`,
  };
}

export interface AvwapBar {

  dateKey: string;
  h: number;
  l: number;
  c: number;

  v: number;

  value?: number | null;
}

export interface AnchoredVwapRead {

  vwap: number | null;

  barsSinceAnchor: number;
  note: string;
}

export function anchoredVwap(bars: ReadonlyArray<AvwapBar>, anchorIndex: number): AnchoredVwapRead {
  const honest =
    "daily-precision anchored VWAP — the institutional reference level, not intraday";
  if (!Number.isFinite(anchorIndex)) {
    return {
      vwap: null,
      barsSinceAnchor: 0,
      note: `${honest}. anchorIndex ${anchorIndex} is not a finite number — no anchor, no VWAP.`,
    };
  }
  if (bars.length === 0) {
    return { vwap: null, barsSinceAnchor: 0, note: `${honest}. No bars supplied — nothing to anchor.` };
  }

  const clamped = clamp(Math.floor(anchorIndex), 0, bars.length - 1);
  const adjusted = clamped !== anchorIndex;

  let num = 0;
  let den = 0;
  let usedValue = 0;
  let usedTypical = 0;
  let skipped = 0;
  for (let i = clamped; i < bars.length; i++) {
    const b = bars[i];
    if (!Number.isFinite(b.v) || b.v <= 0) {
      skipped++;
      continue;
    }
    if (typeof b.value === "number" && isUsablePrice(b.value)) {
      num += b.value;
      den += b.v;
      usedValue++;
      continue;
    }
    if (isUsablePrice(b.h) && isUsablePrice(b.l) && isUsablePrice(b.c)) {
      num += ((b.h + b.l + b.c) / 3) * b.v;
      den += b.v;
      usedTypical++;
      continue;
    }
    skipped++;
  }

  const vwap = den > 0 ? num / den : null;
  const barsSinceAnchor = bars.length - 1 - clamped;
  const anchorDate = bars[clamped].dateKey;

  const anchorNote =
    `Anchored at bar ${clamped} of ${bars.length - 1}${anchorDate ? ` (${anchorDate})` : ""}` +
    `${adjusted ? ` — anchorIndex ${anchorIndex} snapped to a whole bar in range [0, ${bars.length - 1}]` : ""}. ` +
    `${barsSinceAnchor} bar(s) elapsed since the anchor; the cumulative window holds ${bars.length - clamped} bar(s) including the anchor. `;

  const methodNote =
    usedValue > 0 && usedTypical > 0
      ? `Method: per bar the exchange's value/quantity pair when usable (${usedValue} bar(s)), typical price (h+l+c)/3 × volume otherwise (${usedTypical} bar(s)).`
      : usedValue > 0
        ? `Method: Σ(exchange value) ÷ Σ(volume) over ${usedValue} bar(s) — every bar reported a usable exchange value/quantity pair.`
        : usedTypical > 0
          ? `Method: Σ(typical price × volume) ÷ Σ(volume) over ${usedTypical} bar(s) — no bar reported a usable exchange value, so the typical price carried every bar.`
          : "Method: nothing — no bar from the anchor onward had usable volume and price.";

  const skipNote =
    skipped > 0 ? ` ${skipped} bar(s) skipped (volume ≤ 0, or no usable exchange value and no computable typical price).` : "";

  const resultNote =
    vwap === null
      ? " Nothing usable accumulated — no VWAP (honest abstain)."
      : ` VWAP = ${vwap.toFixed(4)}.`;

  return { vwap, barsSinceAnchor, note: `${honest}. ${anchorNote}${methodNote}${skipNote}${resultNote}` };
}

export interface GapObs {

  dateKey: string;

  preClose: number;
  open: number;
  dayClose: number;

  avgVolume20: number;
  dayVolume: number;
}

export interface GapStats {

  sampleCount: number;

  gapUpContinueRate: number | null;

  gapDownContinueRate: number | null;

  medianGapUpPct: number | null;

  medianFollowThroughPct: number | null;
  note: string;
}

export function earningsGapStats(obs: ReadonlyArray<GapObs>): GapStats {
  let usable = 0;
  let skipped = 0;
  const confirmedUp: Array<{ gapPct: number; ft: number }> = [];
  const confirmedDown: Array<{ gapPct: number; ft: number }> = [];

  for (const o of obs) {
    const ok =
      isUsablePrice(o.preClose) &&
      isUsablePrice(o.open) &&
      isUsablePrice(o.dayClose) &&
      Number.isFinite(o.dayVolume) &&
      Number.isFinite(o.avgVolume20) &&
      o.avgVolume20 > 0;
    if (!ok) {
      skipped++;
      continue;
    }
    usable++;
    const gapPct = ((o.open - o.preClose) / o.preClose) * 100;
    const ft = ((o.dayClose - o.open) / o.open) * 100;
    const sizeConfirmed = Math.abs(gapPct) >= GAP_MIN_ABS_PCT;
    const volumeConfirmed = o.dayVolume >= GAP_VOLUME_MULTIPLE * o.avgVolume20;
    if (sizeConfirmed && volumeConfirmed) {
      if (gapPct >= GAP_MIN_ABS_PCT) {
        confirmedUp.push({ gapPct, ft });
      } else if (gapPct <= -GAP_MIN_ABS_PCT) {
        confirmedDown.push({ gapPct, ft });
      }
    }
  }

  const upContinued = confirmedUp.filter((g) => g.ft > 0).length;
  const downContinued = confirmedDown.filter((g) => g.ft < 0).length;
  const confirmedTotal = confirmedUp.length + confirmedDown.length;

  const gapUpContinueRate = confirmedUp.length >= GAP_MIN_SAMPLE ? upContinued / confirmedUp.length : null;
  const gapDownContinueRate = confirmedDown.length >= GAP_MIN_SAMPLE ? downContinued / confirmedDown.length : null;
  const medianGapUpPct =
    confirmedUp.length >= GAP_MIN_SAMPLE ? median(confirmedUp.map((g) => g.gapPct)) : null;
  const medianFollowThroughPct =
    confirmedTotal >= GAP_MIN_SAMPLE
      ? median([...confirmedUp, ...confirmedDown].map((g) => g.ft))
      : null;

  const unconfirmed = usable - confirmedTotal;
  const fmtPct = (x: number | null): string =>
    x === null ? "not computable (thin sample)" : `${x.toFixed(2)}%`;

  const upNote =
    gapUpContinueRate === null
      ? `${confirmedUp.length} volume-confirmed up-gap(s) — fewer than ${GAP_MIN_SAMPLE}, so the up-continuation rate is withheld (thin sample, honest abstain)`
      : `${confirmedUp.length} volume-confirmed up-gaps, ${upContinued} of which closed above the open (continuation rate ${gapUpContinueRate.toFixed(3)})`;
  const downNote =
    gapDownContinueRate === null
      ? `${confirmedDown.length} volume-confirmed down-gap(s) — fewer than ${GAP_MIN_SAMPLE}, so the down-continuation rate is withheld (thin sample, honest abstain)`
      : `${confirmedDown.length} volume-confirmed down-gaps, ${downContinued} of which closed below the open (continuation rate ${gapDownContinueRate.toFixed(3)})`;
  const unconfirmedNote =
    unconfirmed > 0
      ? `${unconfirmed} usable gap(s) were NOT volume-confirmed (|gap| < ${GAP_MIN_ABS_PCT}%, or day volume < ${GAP_VOLUME_MULTIPLE}× the 20-day average) and are excluded from every rate. `
      : usable > 0
        ? "every usable gap was volume-confirmed. "
        : "";

  return {
    sampleCount: usable,
    gapUpContinueRate,
    gapDownContinueRate,
    medianGapUpPct,
    medianFollowThroughPct,
    note:
      "measured base rates, not predictions — the sample is whatever was observed. " +
      `${usable} of ${obs.length} observation(s) usable` +
      `${skipped > 0 ? ` (${skipped} skipped — non-finite or non-positive prices, or no 20-day volume basis)` : ""}; ` +
      `${upNote}; ${downNote}. ${unconfirmedNote}` +
      `Medians: gap-up ${fmtPct(medianGapUpPct)} (confirmed up-gaps), follow-through ${fmtPct(medianFollowThroughPct)} (all ${confirmedTotal} confirmed gaps, both directions).`,
  };
}
