import { median } from "./math";

export interface MeasuredMoveBar {
  date: string;
  high: number;
  low: number;
  close: number;
}

export interface MeasuredMoveOptions {

  horizonBars?: number;

  sampleFloor?: number;
}

export type MeasuredMoveConfluence = "CONFLUENCE_NEAR_TARGET" | "NO_CONFLUENCE";

export interface MeasuredMoveResult {
  legDirection: "UP" | "DOWN" | null;
  legLow: number | null;
  legHigh: number | null;
  legPct: number | null;
  target1: number | null;
  target2: number | null;
  fib382: number | null;
  fib50: number | null;
  fib618: number | null;
  nearestConfluence: MeasuredMoveConfluence | null;
  hitRateT1: number | null;
  hitRateT2: number | null;
  medianBarsToT1: number | null;
  samples: number;
  note: string;
}

interface Pivot {
  i: number;
  price: number;
}

interface Leg {
  dir: "UP" | "DOWN";
  nearIdx: number;
  near: number;
  farIdx: number;
  far: number;

  breakoutIdx: number | null;
}

const DEFAULT_HORIZON_BARS = 63;
const DEFAULT_SAMPLE_FLOOR = 10;

function usableBar(b: MeasuredMoveBar): boolean {
  return (
    Number.isFinite(b.high) &&
    Number.isFinite(b.low) &&
    Number.isFinite(b.close) &&
    b.high >= b.low &&
    b.close >= b.low &&
    b.close <= b.high
  );
}

function optAtLeast1(x: number | undefined, dflt: number): number {
  return x !== undefined && Number.isFinite(x) && x >= 1 ? Math.floor(x) : dflt;
}

function optAtLeast0(x: number | undefined, dflt: number): number {
  return x !== undefined && Number.isFinite(x) && x >= 0 ? Math.floor(x) : dflt;
}

function swingPivots(bars: MeasuredMoveBar[]): { highs: Pivot[]; lows: Pivot[] } {
  const highs: Pivot[] = [];
  const lows: Pivot[] = [];
  for (let i = 1; i < bars.length - 1; i++) {
    if (bars[i].high > bars[i - 1].high && bars[i].high > bars[i + 1].high) {
      highs.push({ i, price: bars[i].high });
    }
    if (bars[i].low < bars[i - 1].low && bars[i].low < bars[i + 1].low) {
      lows.push({ i, price: bars[i].low });
    }
  }
  return { highs, lows };
}

function breakoutIndex(bars: MeasuredMoveBar[], leg: Leg): number | null {
  for (let j = leg.farIdx + 1; j < bars.length; j++) {
    const c = bars[j].close;
    if (leg.dir === "UP" ? c > leg.far : c < leg.far) return j;
  }
  return null;
}

export function measuredMove(
  bars: ReadonlyArray<MeasuredMoveBar>,
  opts?: MeasuredMoveOptions,
): MeasuredMoveResult {
  const horizonBars = optAtLeast1(opts?.horizonBars, DEFAULT_HORIZON_BARS);
  const sampleFloor = optAtLeast0(opts?.sampleFloor, DEFAULT_SAMPLE_FLOOR);

  const clean: MeasuredMoveBar[] = [];
  let dropped = 0;
  for (const b of bars) {
    if (usableBar(b)) clean.push({ date: b.date, high: b.high, low: b.low, close: b.close });
    else dropped++;
  }
  const n = clean.length;

  const { highs, lows } = swingPivots(clean);

  const legs: Leg[] = [];

  let hi = 0;
  for (const p of lows) {
    while (hi < highs.length && highs[hi].i <= p.i) hi++;
    if (hi < highs.length) {
      legs.push({
        dir: "UP",
        nearIdx: p.i,
        near: p.price,
        farIdx: highs[hi].i,
        far: highs[hi].price,
        breakoutIdx: null,
      });
    }
  }

  let lo = 0;
  for (const p of highs) {
    while (lo < lows.length && lows[lo].i <= p.i) lo++;
    if (lo < lows.length) {
      legs.push({
        dir: "DOWN",
        nearIdx: p.i,
        near: p.price,
        farIdx: lows[lo].i,
        far: lows[lo].price,
        breakoutIdx: null,
      });
    }
  }
  for (const leg of legs) leg.breakoutIdx = breakoutIndex(clean, leg);

  let current: Leg | null = null;
  for (const leg of legs) {
    if (leg.breakoutIdx !== null) continue;
    if (
      current === null ||
      leg.farIdx > current.farIdx ||
      (leg.farIdx === current.farIdx && leg.nearIdx > current.nearIdx)
    ) {
      current = leg;
    }
  }

  const confirmed = legs.filter((l) => l.breakoutIdx !== null);
  const samples = confirmed.length;
  let t1Hits = 0;
  let t2Hits = 0;
  let censored = 0;
  const barsToT1: number[] = [];
  for (const leg of confirmed) {
    const bo = leg.breakoutIdx;
    if (bo === null) continue;
    const size = leg.far - leg.near;
    const t1 = leg.far + size;
    const t2 = leg.far + 2 * size;

    const lastJ = Math.min(bo + horizonBars, n - 1);
    if (bo + horizonBars > n - 1) censored++;
    let hit1 = false;
    let hit2 = false;
    let firstT1 = -1;
    for (let j = bo + 1; j <= lastJ; j++) {
      const c = clean[j].close;
      if (!hit1 && (leg.dir === "UP" ? c >= t1 : c <= t1)) {
        hit1 = true;
        firstT1 = j;
      }
      if (!hit2 && (leg.dir === "UP" ? c >= t2 : c <= t2)) hit2 = true;
    }
    if (hit1) {
      t1Hits++;
      barsToT1.push(firstT1 - bo);
    }
    if (hit2) t2Hits++;
  }

  const ratesReady = samples >= sampleFloor && samples >= 1;

  let legDirection: "UP" | "DOWN" | null = null;
  let legLow: number | null = null;
  let legHigh: number | null = null;
  let legPct: number | null = null;
  let target1: number | null = null;
  let target2: number | null = null;
  let fib382: number | null = null;
  let fib50: number | null = null;
  let fib618: number | null = null;
  let nearestConfluence: MeasuredMoveConfluence | null = null;

  if (current !== null) {
    const size = current.far - current.near;
    const t1 = current.far + size;
    const t2 = current.far + 2 * size;

    const f382 = current.far - 0.382 * size;
    const f50 = current.far - 0.5 * size;
    const f618 = current.far - 0.618 * size;
    const pct = (Math.abs(size) / current.near) * 100;
    legDirection = current.dir;
    legLow = Math.min(current.near, current.far);
    legHigh = Math.max(current.near, current.far);
    legPct = Number.isFinite(pct) ? pct : null;
    target1 = t1;
    target2 = t2;
    fib382 = f382;
    fib50 = f50;
    fib618 = f618;

    const levels: number[] = [f382, f50, f618];
    for (const p of highs) levels.push(p.price);
    for (const p of lows) levels.push(p.price);
    const within1Pct = (lvl: number): boolean =>
      lvl !== 0 && Number.isFinite(lvl) && (Math.abs(t1 - lvl) / Math.abs(lvl)) * 100 <= 1;
    nearestConfluence = levels.some(within1Pct) ? "CONFLUENCE_NEAR_TARGET" : "NO_CONFLUENCE";
  }

  const parts: string[] = [];
  if (dropped > 0) {
    parts.push(
      `${dropped} unusable bar${dropped === 1 ? "" : "s"} dropped (non-finite or inconsistent high/low/close)`,
    );
  }
  if (highs.length === 0 && lows.length === 0) {
    parts.push(
      "NO_PIVOTS — no 3-bar swing pivots in the usable bars (series monotonic or too short); no legs to measure",
    );
  } else if (legs.length === 0) {
    parts.push(
      "NO_LEGS — swing pivots exist but no pivot low is followed by a pivot high (or vice versa); no leg to measure",
    );
  } else if (current === null) {
    parts.push(
      "NO_ACTIVE_LEG — every swing leg has already broken its far end; no pending measured-move setup",
    );
  } else {
    parts.push(
      `ACTIVE_LEG — most recent unbroken swing is a ${current.dir} leg ` +
        `${Math.min(current.near, current.far)}→${Math.max(current.near, current.far)} (breakout pending)`,
    );
  }
  if (!ratesReady) {
    parts.push(
      samples < sampleFloor
        ? `SAMPLE<${sampleFloor} — ${samples} confirmed leg${samples === 1 ? "" : "s"} below the ${sampleFloor}-leg floor; base rates withheld (counts still returned)`
        : "SAMPLE=0 — no confirmed leg to measure; base rates are 0/0 and withheld",
    );
  } else {
    parts.push(
      `${samples} confirmed leg${samples === 1 ? "" : "s"} · T1/T2 hit rates within ${horizonBars} bar${horizonBars === 1 ? "" : "s"} after each breakout` +
        (censored > 0
          ? ` · ${censored} window${censored === 1 ? "" : "s"} truncated by end of data (right-censored)`
          : ""),
    );
  }

  return {
    legDirection,
    legLow,
    legHigh,
    legPct,
    target1,
    target2,
    fib382,
    fib50,
    fib618,
    nearestConfluence,
    hitRateT1: ratesReady ? t1Hits / samples : null,
    hitRateT2: ratesReady ? t2Hits / samples : null,
    medianBarsToT1: ratesReady ? median(barsToT1) : null,
    samples,
    note: parts.join(" · "),
  };
}
