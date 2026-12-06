import { clamp, median } from "./math";

export const REBALANCE_FLOW_WINDOW_BARS = 20;

const REBALANCE_FLOW_MIN_SAMPLE = 3;

const REBALANCE_FLOW_TILT_FULL_SPREAD_PCT = 20;

export interface RebalanceEventObs {
  ticker: string;
  kind: "ADD" | "REMOVE";
  effectiveDateKey: string;
}

export interface PriceBar {
  dateKey: string;
  close: number;
}

export interface RebalanceEventStudy {
  ticker: string;
  kind: "ADD" | "REMOVE";

  preWindowPct: number | null;

  postWindowPct: number | null;

  sample: boolean;
}

export interface RebalanceFlowRead {
  adds: RebalanceEventStudy[];
  removes: RebalanceEventStudy[];
  addPostDriftMedianPct: number | null;
  removePostDriftMedianPct: number | null;

  tilt: number | null;
  verdict: string;
  notes: string[];
}

const DATE_KEY_RE = /^\d{4}-\d{2}-\d{2}$/;

function pctChange(end: number, base: number): number | null {
  if (!Number.isFinite(end) || !Number.isFinite(base)) return null;
  if (end <= 0 || base <= 0) return null;
  return ((end - base) / base) * 100;
}

function lowerBoundDate(bars: ReadonlyArray<PriceBar>, target: string): number {
  let lo = 0;
  let hi = bars.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (bars[mid].dateKey < target) {
      lo = mid + 1;
    } else {
      hi = mid;
    }
  }
  return lo;
}

function upperBoundDate(bars: ReadonlyArray<PriceBar>, target: string): number {
  let lo = 0;
  let hi = bars.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (bars[mid].dateKey <= target) {
      lo = mid + 1;
    } else {
      hi = mid;
    }
  }
  return lo;
}

function studyEvent(
  ev: RebalanceEventObs,
  bars: ReadonlyArray<PriceBar> | undefined,
): RebalanceEventStudy {

  if (!DATE_KEY_RE.test(ev.effectiveDateKey)) {
    return { ticker: ev.ticker, kind: ev.kind, preWindowPct: null, postWindowPct: null, sample: false };
  }

  const sorted: PriceBar[] =
    bars == null
      ? []
      : [...bars].sort((a, b) => (a.dateKey < b.dateKey ? -1 : a.dateKey > b.dateKey ? 1 : 0));

  const idxBefore = lowerBoundDate(sorted, ev.effectiveDateKey);
  const idxAfter = upperBoundDate(sorted, ev.effectiveDateKey);

  const preAnchorIdx = idxBefore - 1 - REBALANCE_FLOW_WINDOW_BARS;
  const preEndIdx = idxBefore - 1;
  const preWindowPct =
    preAnchorIdx >= 0 && preEndIdx < sorted.length
      ? pctChange(sorted[preEndIdx].close, sorted[preAnchorIdx].close)
      : null;

  const postBaseIdx = idxAfter;
  const postEndIdx = idxAfter + REBALANCE_FLOW_WINDOW_BARS - 1;
  const postWindowPct =
    postBaseIdx < sorted.length && postEndIdx < sorted.length
      ? pctChange(sorted[postEndIdx].close, sorted[postBaseIdx].close)
      : null;

  return {
    ticker: ev.ticker,
    kind: ev.kind,
    preWindowPct,
    postWindowPct,

    sample: preWindowPct !== null && postWindowPct !== null,
  };
}

function fmtPct(x: number | null): string {
  return x === null ? "not measurable" : `${x >= 0 ? "+" : ""}${x.toFixed(1)}%`;
}

export function rebalanceFlowRead(
  events: ReadonlyArray<RebalanceEventObs>,
  prices: Readonly<Record<string, ReadonlyArray<PriceBar>>>,
): RebalanceFlowRead {

  const adds: RebalanceEventStudy[] = [];
  const removes: RebalanceEventStudy[] = [];
  for (const ev of events) {
    const study = studyEvent(ev, prices[ev.ticker]);
    if (ev.kind === "ADD") {
      adds.push(study);
    } else {
      removes.push(study);
    }
  }

  const sampledAdds = adds.filter((s) => s.sample);
  const sampledRemoves = removes.filter((s) => s.sample);
  const addPostDriftMedianPct = median(sampledAdds.map((s) => s.postWindowPct));
  const removePostDriftMedianPct = median(sampledRemoves.map((s) => s.postWindowPct));

  const thinSample =
    sampledAdds.length < REBALANCE_FLOW_MIN_SAMPLE ||
    sampledRemoves.length < REBALANCE_FLOW_MIN_SAMPLE;

  const spread =
    addPostDriftMedianPct !== null && removePostDriftMedianPct !== null
      ? addPostDriftMedianPct - removePostDriftMedianPct
      : null;

  const tilt =
    spread !== null && !thinSample
      ? clamp(spread / REBALANCE_FLOW_TILT_FULL_SPREAD_PCT, -1, 1)
      : null;

  const unsampledCount = events.length - sampledAdds.length - sampledRemoves.length;
  const addsLabel = `${sampledAdds.length} sampled ADD${sampledAdds.length === 1 ? "" : "s"}`;
  const removesLabel = `${sampledRemoves.length} sampled REMOVE${sampledRemoves.length === 1 ? "" : "s"}`;

  const notes: string[] = [
    `Windows (daily closes in ₹): pre = the ${REBALANCE_FLOW_WINDOW_BARS}-bar return ending the bar BEFORE the effective date; post = the ${REBALANCE_FLOW_WINDOW_BARS}-bar return starting the bar AFTER it. A bar ON the effective date belongs to neither window, and a missing effective-date bar (an exchange holiday) is handled identically — the effective date is the boundary, located by lexicographic dateKey comparison.`,
    `An event is a SAMPLE only when BOTH windows are measurable: at least ${REBALANCE_FLOW_WINDOW_BARS + 1} bars strictly before and ${REBALANCE_FLOW_WINDOW_BARS} strictly after the effective date, with positive finite closes at the window endpoints. A zero or negative close is corrupt price data, never a -100% return — the window stays null rather than being fabricated.`,
    `Aggregation: medians over SAMPLED events only — ${addsLabel}, ${removesLabel}. The tilt is withheld below ${REBALANCE_FLOW_MIN_SAMPLE} sampled of each kind (an abstention, never a guess from a thin set).`,
    `tilt = clamp((ADD post-drift median − REMOVE post-drift median) ÷ ${REBALANCE_FLOW_TILT_FULL_SPREAD_PCT}, −1, +1) — a ${REBALANCE_FLOW_TILT_FULL_SPREAD_PCT} pct-pt median spread is a full ±1. Interpretation per this event set's aggregate: ADDs historically drift with the forced buying into the effective date, REMOVEs the reverse — but the engine MEASURES, it never assumes direction.`,
    `Index inclusion is PUBLIC knowledge weeks ahead — the flows are anticipated well before the effective date and the post-effective drift often REVERSES once the forced trading is done. This read measures what this event set actually did; it is not a prediction rule.`,
    `ETF tracking flows around index changes are real but bounded (an index fund holds a fixed slice of the index) — a tilt on the margin, never a re-rating.`,
  ];
  if (unsampledCount > 0) {
    notes.push(
      `${unsampledCount} of ${events.length} supplied event${events.length === 1 ? "" : "s"} ${unsampledCount === 1 ? "was" : "were"} unsampled — price bars missing around the effective date (new listing, suspension, or a thin price history) — and ${unsampledCount === 1 ? "is" : "are"} excluded from both medians and the tilt.`,
    );
  }

  let verdict: string;
  if (events.length === 0) {
    verdict =
      "No index-rebalance events supplied — nothing to measure. Feed the weekly NSE membership-diff events (ticker, ADD/REMOVE, effective date) alongside each ticker's daily closes; every window is then measured, never assumed.";
  } else if (tilt !== null && spread !== null) {
    verdict =
      `Index-rebalance flow tilt ${tilt >= 0 ? "+" : ""}${tilt.toFixed(2)} — measured post-effective drift over the ${REBALANCE_FLOW_WINDOW_BARS} bars after each effective date: ADDs ${fmtPct(addPostDriftMedianPct)} median vs REMOVEs ${fmtPct(removePostDriftMedianPct)} median, a spread of ${spread >= 0 ? "+" : ""}${spread.toFixed(1)} pct pts (tilt = clamp(spread ÷ ${REBALANCE_FLOW_TILT_FULL_SPREAD_PCT}, −1, +1)). ` +
      `Positive tilt = ADDs out-drifted REMOVEs after inclusion (the forced-buying pattern); negative = the reverse (the post-effective reversal). A MEASUREMENT of this event set — the engine never assumes a direction.`;
  } else {
    verdict =
      `Index-rebalance flow tilt WITHHELD — thin sample (${addsLabel}, ${removesLabel}; the tilt needs at least ${REBALANCE_FLOW_MIN_SAMPLE} sampled of each kind — a documented abstention, never a guess). ` +
      `Measured post-effective drift over the ${REBALANCE_FLOW_WINDOW_BARS} bars after each effective date: ADDs ${fmtPct(addPostDriftMedianPct)} median, REMOVEs ${fmtPct(removePostDriftMedianPct)} median.`;
  }

  return {
    adds,
    removes,
    addPostDriftMedianPct,
    removePostDriftMedianPct,
    tilt,
    verdict,
    notes,
  };
}
