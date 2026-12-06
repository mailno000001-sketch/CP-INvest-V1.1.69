import {
  ATR_PERIOD,
  REWARD_R,
  RSI_PERIOD,
  STOP_ATR,
  SWING_ATR_PACE_SESSIONS,
  SWING_STALE_PACES,
  atr14,
  rsi14,
  sma,
  type SwingBar,
} from "./swing-setup";
import { roundTo } from "./math";
import { roundTripRatePct } from "./trade-cost";

export interface SwingBacktestTrade {

  entryIdx: number;

  entryDateKey: string;

  setup: "PULLBACK_TO_SUPPORT" | "DIVERGENCE";

  quality: "A" | "B" | "C" | "D";

  entryPrice: number;

  stopPrice: number;

  targetPrice: number;

  exitKind: "target" | "stop" | "review" | "open";

  gapFill: "stop-open" | "target-open" | null;

  exitDateKey: string | null;

  exitPrice: number | null;

  barsHeld: number | null;

  retPct: number | null;

  retNetPct: number | null;

  rMultiple: number | null;
}

export interface SwingBacktestStat {

  group: "PULLBACK_TO_SUPPORT" | "DIVERGENCE" | "ALL";

  n: number;

  openCount: number;

  closedCount: number;

  targetRatePct: number | null;

  stopRatePct: number | null;

  reviewRatePct: number | null;

  meanRetPct: number | null;

  meanNetRetPct: number | null;

  medianRetPct: number | null;

  expectancyR: number | null;

  meanBarsToTarget: number | null;

  meanBarsToStop: number | null;

  meanBarsToReview: number | null;
}

export interface SwingBacktestResult {
  symbol: string;

  trades: SwingBacktestTrade[];

  stats: SwingBacktestStat[];

  notes: string[];

  roundTripCostPct: number;

  gapStopFills: number;

  gapTargetFills: number;

  blindGapBars: number;

  impactPctPerSide: number | null;
}

export interface SwingSetupLegsAt {
  trend: "UP" | "DOWN" | "FLAT" | "UNKNOWN";
  rsi14: number | null;
  atr: number | null;
  divergence: boolean;
  nearSupport: boolean;
  pullback: boolean;
  setup: "PULLBACK_TO_SUPPORT" | "DIVERGENCE" | "NO_SETUP";
  quality: "A" | "B" | "C" | "D";
}

export function swingSetupLegsAt(bars: readonly SwingBar[], i: number): SwingSetupLegsAt | null {
  if (!Array.isArray(bars) || !Number.isInteger(i) || i < 0 || i >= bars.length) return null;

  if (i + 1 < 60) return null;
  const closes = bars.slice(0, i + 1).map((b) => b.close);
  const last = closes[closes.length - 1]!;
  const s20 = sma(closes, 20);
  const s50 = sma(closes, 50);
  const rsi = rsi14(closes);
  const atr = atr14(bars.slice(0, i + 1), ATR_PERIOD);
  let trend: SwingSetupLegsAt["trend"] = "UNKNOWN";
  if (s20 != null && s50 != null) {
    trend = s20 > s50 * 1.005 ? "UP" : s20 < s50 * 0.995 ? "DOWN" : "FLAT";
  }

  let divergence = false;
  if (closes.length >= 20 && rsi != null) {
    const win = closes.slice(i - 9, i + 1);
    const min1 = Math.min(...win.slice(0, 5));
    const min2 = Math.min(...win.slice(5));
    if (min2 < min1 * 0.995) {
      const i1 = i - 9 + win.slice(0, 5).indexOf(min1);
      const i2 = i - 4 + win.slice(5).indexOf(min2);
      const r1 = rsi14(closes.slice(0, i1 + 1), RSI_PERIOD);
      const r2 = rsi14(closes.slice(0, i2 + 1), RSI_PERIOD);
      if (r1 != null && r2 != null && r2 > r1) divergence = true;
    }
  }
  const nearSupport = s50 != null && Math.abs(last - s50) / s50 <= 0.015;
  const pullback = trend === "UP" && rsi != null && rsi < 45 && nearSupport;
  const setup: SwingSetupLegsAt["setup"] = divergence
    ? "DIVERGENCE"
    : pullback
      ? "PULLBACK_TO_SUPPORT"
      : "NO_SETUP";
  const legs = [trend === "UP", rsi != null && rsi < 45, divergence].filter(Boolean).length;
  const quality = legs >= 3 ? "A" : legs === 2 ? "B" : legs === 1 ? "C" : "D";
  return { trend, rsi14: rsi, atr, divergence, nearSupport, pullback, setup, quality };
}

export const SWING_REVIEW_SESSIONS = SWING_STALE_PACES * STOP_ATR * REWARD_R * SWING_ATR_PACE_SESSIONS;

export function backtestSwingSetups(
  symbol: string,
  bars: readonly SwingBar[],
  opts?: { impactPctPerSide?: number | null },
): SwingBacktestResult | null {

  if (!Array.isArray(bars) || !symbol) return null;

  for (const b of bars) {
    if (
      b == null ||
      !Number.isFinite(b.close) ||
      !Number.isFinite(b.high) ||
      !Number.isFinite(b.low) ||
      !b.dateKey
    ) {
      return null;
    }
  }

  if (bars.length < 60) return null;

  const rt = roundTripRatePct();

  const impactPerSide =
    opts != null && typeof opts.impactPctPerSide === "number" && Number.isFinite(opts.impactPctPerSide) && opts.impactPctPerSide > 0
      ? opts.impactPctPerSide
      : null;
  const FLAT_SLIPPAGE_PER_SIDE_PCT = 0.1;
  const netCostPct =
    impactPerSide != null
      ? rt - 2 * FLAT_SLIPPAGE_PER_SIDE_PCT + 2 * impactPerSide
      : rt;
  const trades: SwingBacktestTrade[] = [];
  let gapStopFills = 0;
  let gapTargetFills = 0;
  let blindGapBars = 0;

  for (let i = 59; i < bars.length; i++) {
    const legs = swingSetupLegsAt(bars, i);
    if (legs == null || legs.setup === "NO_SETUP" || legs.atr == null || !(legs.atr > 0)) continue;

    const entryPrice = bars[i]!.close;
    const risk = STOP_ATR * legs.atr;
    const stopPrice = entryPrice - risk;
    const targetPrice = entryPrice + REWARD_R * risk;
    const riskPct = (risk / entryPrice) * 100;
    const reviewEnd = i + SWING_REVIEW_SESSIONS;

    let exitKind: SwingBacktestTrade["exitKind"] = "open";
    let exitIdx: number | null = null;
    let exitPrice: number | null = null;
    let gapFill: SwingBacktestTrade["gapFill"] = null;

    for (let j = i + 1; j <= Math.min(reviewEnd, bars.length - 1); j++) {
      const bar = bars[j]!;
      const barOpen = typeof bar.open === "number" && Number.isFinite(bar.open) && bar.open > 0 ? bar.open : null;

      if (bar.low <= stopPrice) {
        exitKind = "stop";
        exitIdx = j;
        if (barOpen != null && barOpen < stopPrice) {
          exitPrice = barOpen;
          gapFill = "stop-open";
          gapStopFills++;
        } else {
          exitPrice = stopPrice;
          if (barOpen == null) blindGapBars++;
        }
        break;
      }

      if (bar.high >= targetPrice) {
        exitKind = "target";
        exitIdx = j;
        if (barOpen != null && barOpen > targetPrice) {
          exitPrice = barOpen;
          gapFill = "target-open";
          gapTargetFills++;
        } else {
          exitPrice = targetPrice;
          if (barOpen == null) blindGapBars++;
        }
        break;
      }
      if (j === reviewEnd) {
        exitKind = "review";
        exitIdx = j;
        exitPrice = bar.close;
        break;
      }
    }

    const retPct = exitPrice == null ? null : (exitPrice / entryPrice - 1) * 100;
    const retPctRounded = retPct == null ? null : roundTo(retPct, 4);
    trades.push({
      entryIdx: i,
      entryDateKey: bars[i]!.dateKey,
      setup: legs.setup,
      quality: legs.quality,
      entryPrice,
      stopPrice,
      targetPrice,
      exitKind,
      gapFill,
      exitDateKey: exitIdx == null ? null : bars[exitIdx]!.dateKey,
      exitPrice,
      barsHeld: exitIdx == null ? null : exitIdx - i,
      retPct: retPctRounded,
      retNetPct: retPctRounded == null ? null : retPctRounded - netCostPct,
      rMultiple: retPct == null || !(riskPct > 0) ? null : roundTo(retPct / riskPct, 4),
    });
  }

  const statOf = (group: SwingBacktestStat["group"], ts: SwingBacktestTrade[]): SwingBacktestStat => {
    const closed = ts.filter((t) => t.exitKind !== "open");
    const openCount = ts.length - closed.length;
    const n = ts.length;
    const rate = (kind: SwingBacktestTrade["exitKind"]): number | null =>
      closed.length === 0 ? null : roundTo((closed.filter((t) => t.exitKind === kind).length / closed.length) * 100, 2);
    const mean = (xs: number[]): number | null =>
      xs.length === 0 ? null : roundTo(xs.reduce((s, x) => s + x, 0) / xs.length, 4);
    const median = (xs: number[]): number | null => {
      if (xs.length === 0) return null;
      const s = [...xs].sort((a, b) => a - b);
      const m = Math.floor(s.length / 2);
      return roundTo(s.length % 2 === 1 ? s[m]! : (s[m - 1]! + s[m]!) / 2, 4);
    };
    const meanBars = (kind: SwingBacktestTrade["exitKind"]): number | null => {
      const xs = closed.filter((t) => t.exitKind === kind && t.barsHeld != null).map((t) => t.barsHeld as number);
      return xs.length === 0 ? null : roundTo(xs.reduce((s, x) => s + x, 0) / xs.length, 2);
    };
    return {
      group,
      n,
      openCount,
      closedCount: closed.length,
      targetRatePct: rate("target"),
      stopRatePct: rate("stop"),
      reviewRatePct: rate("review"),
      meanRetPct: mean(closed.map((t) => t.retPct as number)),
      meanNetRetPct: mean(closed.map((t) => t.retNetPct).filter((x): x is number => x != null)),
      medianRetPct: median(closed.map((t) => t.retPct as number)),
      expectancyR: mean(closed.map((t) => t.rMultiple as number)),
      meanBarsToTarget: meanBars("target"),
      meanBarsToStop: meanBars("stop"),
      meanBarsToReview: meanBars("review"),
    };
  };

  const groups: SwingBacktestStat["group"][] = [
    "ALL",
    "PULLBACK_TO_SUPPORT",
    "DIVERGENCE",
  ];
  const stats = [statOf("ALL", trades)];
  for (const g of groups.slice(1)) {
    const ts = trades.filter((t) => t.setup === g);
    if (ts.length > 0) stats.push(statOf(g, ts));
  }

  const notes: string[] = [
    `the swing rules measured on the stored tape: ${trades.length} reading${trades.length === 1 ? "" : "s"} fired over ${bars.length} bars — every leg evaluated on the bars BEFORE it (no look-ahead), the trade taken at the detector's own geometry (entry at the reading close · stop ${STOP_ATR}×ATR · target ${REWARD_R}R · review after ≈${SWING_REVIEW_SESSIONS} sessions)`,
    `barrier convention (Sankalp Wave 2.1 — REALISTIC FILLS): a bar's LOW touching the stop or its HIGH touching the target is a fill AT the level, EXCEPT a gap — a bar that OPENS beyond a barrier fills at that OPEN (a gap below the stop is the worse open; a gap above the target is the better open — both credited as they would fill); the same-bar tie-break stays the STOP first (the pessimistic side of every ambiguity)`,
    gapStopFills + gapTargetFills + blindGapBars > 0
      ? `gap accounting: ${gapStopFills} stop fill(s) at the OPEN (worse than the level), ${gapTargetFills} target fill(s) at the OPEN (better), ${blindGapBars} barrier bar(s) had NO stored open (the level fill stood — counted, never guessed)`
      : "gap accounting: every barrier bar carried a stored open and none gapped through — no gap fills on this tape",
    `net figures are primary — every net number removes ${impactPerSide != null ? `the D14 round trip MINUS its flat 0.10%/side slippage PLUS the Almgren–Chriss impact model at ${impactPerSide.toFixed(3)}%/side (the caller's own ticket reading — never double-counted) ≈ ${netCostPct.toFixed(3)}% all-in` : `the D14 all-in round trip ≈ ${rt.toFixed(3)}% (the ONE cost model)`}; a rule set whose gross edge does not clear its own round trip is not an edge`,
    `entries OVERLAP by design — a tape that stays in setup fires a cluster of readings and each counts: the n is a sample count, not an independence claim, so the rates weight clusters (the same convention as the triple-barrier labels)`,
    `open trades (${stats[0]!.openCount}) are counted and never rated — a review window past the series end is the future, not a guess`,
    "the live card's ±0.5-ATR entry band means a real fill may sit away from the reading close — the backtest anchors at the close (deterministic, honest), and the live band's fill risk rides the theoretical-stop disclaimer already on every card",
    "a READING of what the rules DID on the stored tape — never a signal, never advice (Rule 9); the swing sleeve stays capped at 10% of the corpus and every live position carries its exit before entry",
  ];
  if (trades.length === 0) {
    notes.push(
      "no setup fired on this tape — the honest zero: the rules refused every bar (the discipline IS the edge), and a zero-sample reading carries no rates by construction",
    );
  }

  return { symbol, trades, stats, notes, roundTripCostPct: rt, gapStopFills, gapTargetFills, blindGapBars, impactPctPerSide: impactPerSide };
}
