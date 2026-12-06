export const RSI_PERIOD = 14;
export const ATR_PERIOD = 14;

export const ENTRY_ZONE_ATR = 0.5;

export const STOP_ATR = 2;

export const REWARD_R = 2;

const MAX_STOP_PCT = 10;

export const SWING_RISK_PER_TRADE_PCT = 1;

export const SWING_ATR_PACE_SESSIONS = 1;

export const SWING_STALE_PACES = 2;

const VOLUME_CONFIRM_MIN_BARS = 20;

export interface SwingBar {
  dateKey: string;
  high: number;
  low: number;
  close: number;

  open?: number | null;

  volume?: number | null;
}

export type SwingSignal = "BUY" | "WATCH" | "NONE";

export type SwingConviction = "HIGH" | "MEDIUM" | "LOW";

export interface SwingVolumeConfirm {
  upVolDownVolRatio: number | null;
  verdict: "CONFIRMS" | "DRY" | "CHURN" | "ABSTAINS";
  barsUsed: number;
  note: string;
}

export interface SwingSetupResult {
  symbol: string;
  trend: "UP" | "DOWN" | "FLAT" | "UNKNOWN";
  rsi14: number | null;
  setup: "PULLBACK_TO_SUPPORT" | "DIVERGENCE" | "NO_SETUP";

  quality: "A" | "B" | "C" | "D";
  entryLow: number | null;
  entryHigh: number | null;
  stop: number | null;
  target: number | null;

  notes: string[];

  signal?: SwingSignal;
  conviction?: SwingConviction | null;
  riskRewardRatio?: number | null;
  stopPct?: number | null;
  targetPct?: number | null;
  atr?: number | null;
  reasons?: string[];
  volumeConfirm?: SwingVolumeConfirm | null;

  holdingPeriod?: SwingHoldingPeriod | null;

  positionSizing?: SwingPositionSizing | null;

  earningsCollision?: SwingEarningsCollision | null;
}

export interface SwingHoldingPeriod {

  sessionsToStopApprox: number;

  sessionsToTargetApprox: number;

  reviewAfterSessions: number;
  note: string;
}

export interface SwingPositionSizing {

  shares: number;

  capitalRs: number;

  riskRs: number;

  pctOfCorpus: number | null;

  cappedBy: "none" | "sleeve-budget";
  note: string;
}

export interface SwingEarningsCollision {

  dateKey: string;

  daysAway: number;

  confirmed: boolean;
  note: string;
}

import { SLEEVE_BUDGETS } from "./brain-optimizer";

export function rsi14(closes: readonly number[], period = RSI_PERIOD): number | null {
  if (closes.length < period + 1) return null;
  let gain = 0;
  let loss = 0;
  for (let i = 1; i <= period; i++) {
    const d = closes[i]! - closes[i - 1]!;
    if (d >= 0) gain += d;
    else loss -= d;
  }
  let avgG = gain / period;
  let avgL = loss / period;
  for (let i = period + 1; i < closes.length; i++) {
    const d = closes[i]! - closes[i - 1]!;
    avgG = (avgG * (period - 1) + Math.max(0, d)) / period;
    avgL = (avgL * (period - 1) + Math.max(0, -d)) / period;
  }
  if (avgG === 0 && avgL === 0) return 50;
  if (avgL === 0) return 100;
  const rs = avgG / avgL;
  return 100 - 100 / (1 + rs);
}

export function sma(closes: readonly number[], n: number): number | null {
  if (closes.length < n) return null;
  let s = 0;
  for (let i = closes.length - n; i < closes.length; i++) s += closes[i]!;
  return s / n;
}

export function atr14(bars: readonly SwingBar[], period = ATR_PERIOD): number | null {
  if (bars.length < period + 1) return null;
  const trs: number[] = [];
  for (let i = 1; i < bars.length; i++) {
    const b = bars[i]!;
    const prevClose = bars[i - 1]!.close;
    trs.push(Math.max(b.high - b.low, Math.abs(b.high - prevClose), Math.abs(b.low - prevClose)));
  }
  let atr = 0;
  for (let i = 0; i < period; i++) atr += trs[i]!;
  atr /= period;
  for (let i = period; i < trs.length; i++) atr = (atr * (period - 1) + trs[i]!) / period;
  return atr;
}

function swingVolumeConfirm(bars: readonly SwingBar[]): SwingVolumeConfirm {
  const usable = bars
    .map((b) => ({ close: b.close, volume: typeof b.volume === "number" && Number.isFinite(b.volume) && b.volume > 0 ? b.volume : null }))
    .filter((b) => b.volume != null);
  if (usable.length < VOLUME_CONFIRM_MIN_BARS) {
    return {
      upVolDownVolRatio: null,
      verdict: "ABSTAINS",
      barsUsed: usable.length,
      note:
        usable.length === 0
          ? "no stored volume on the swing bars — the volume leg abstains (stated, never faked)"
          : `only ${usable.length} volume-carrying bar(s) — the 20-bar up/down volume leg abstains (never a guessed confirmation)`,
    };
  }
  const window = usable.slice(-VOLUME_CONFIRM_MIN_BARS);
  let upVol = 0;
  let downVol = 0;
  let flatVol = 0;
  for (let i = 1; i < window.length; i++) {
    const prev = window[i - 1]!;
    const cur = window[i]!;
    const v = (cur.volume as number) ?? 0;
    if (cur.close > prev.close) upVol += v;
    else if (cur.close < prev.close) downVol += v;
    else flatVol += v;
  }
  if (downVol <= 0) {
    return {
      upVolDownVolRatio: null,
      verdict: upVol > 0 ? "CONFIRMS" : "ABSTAINS",
      barsUsed: window.length,
      note: upVol > 0 ? "every volume-carrying down-day carried zero volume — up-volume dominates by construction (a degenerate tape, read with care)" : "no directional volume at all on the window — the leg abstains",
    };
  }
  const ratio = (upVol + flatVol / 2) / downVol;
  const verdict: SwingVolumeConfirm["verdict"] = ratio >= 1.1 ? "CONFIRMS" : ratio <= 0.9 ? "CHURN" : "DRY";
  const halfCreditNote =
    flatVol > 0
      ? ` · flat-day volume half-credited to the up-side (₹{${Math.round(flatVol)}} — disclosed, never hidden)`
      : "";
  return {
    upVolDownVolRatio: Math.round(ratio * 100) / 100,
    verdict,
    barsUsed: window.length,
    note:
      verdict === "CONFIRMS"
        ? `volume CONFIRMS: up-day volume outweighs down-day volume ${ratio.toFixed(2)}× across the ${window.length - 1} up/down pairs inside the ${window.length}-bar window (SW-35 accumulation footprint — big up days larger/more frequent than big down days)${halfCreditNote}`
        : verdict === "CHURN"
          ? `volume CAUTIONS: down-day volume outweighs up-day volume ${(1 / ratio).toFixed(2)}× across the ${window.length - 1} up/down pairs inside the ${window.length}-bar window (SW-35 — a big up day followed by bigger down days is the failure footprint)${halfCreditNote}`
          : `volume neither confirms nor cautions (${ratio.toFixed(2)}× — flat participation, SW-35)${halfCreditNote}`,
  };
}

export function swingSetup(symbol: string, bars: readonly SwingBar[]): SwingSetupResult {
  const closes = bars.map((b) => b.close);
  const notes: string[] = [];
  const reasons: string[] = [];
  const last = closes.length ? closes[closes.length - 1]! : null;
  const s20 = sma(closes, 20);
  const s50 = sma(closes, 50);
  const rsi = rsi14(closes);
  const atr = atr14(bars);
  const volConfirm = swingVolumeConfirm(bars);
  let trend: SwingSetupResult["trend"] = "UNKNOWN";
  if (s20 != null && s50 != null && last != null) {
    trend = s20 > s50 * 1.005 ? "UP" : s20 < s50 * 0.995 ? "DOWN" : "FLAT";
  }

  let divergence = false;
  if (closes.length >= 20 && rsi != null) {
    const window = closes.slice(-10);
    const min1 = Math.min(...window.slice(0, 5));
    const min2 = Math.min(...window.slice(5));

    if (min2 < min1 * 0.995) {

      const i1 = closes.length - 10 + window.slice(0, 5).indexOf(min1);
      const i2 = closes.length - 5 + window.slice(5).indexOf(min2);
      const r1 = rsi14(closes.slice(0, i1 + 1));
      const r2 = rsi14(closes.slice(0, i2 + 1));
      if (r1 != null && r2 != null && r2 > r1) divergence = true;
    }
  }
  const nearSupport = s50 != null && last != null && Math.abs(last - s50) / s50 <= 0.015;
  const pullback = trend === "UP" && rsi != null && rsi < 45 && nearSupport;
  const setup: SwingSetupResult["setup"] = divergence ? "DIVERGENCE" : pullback ? "PULLBACK_TO_SUPPORT" : "NO_SETUP";

  const legs = [trend === "UP", rsi != null && rsi < 45, divergence].filter(Boolean).length;
  const quality = legs >= 3 ? "A" : legs === 2 ? "B" : legs === 1 ? "C" : "D";
  if (setup === "NO_SETUP") {
    return {
      symbol, trend, rsi14: rsi, setup, quality,
      entryLow: null, entryHigh: null, stop: null, target: null,
      signal: "NONE", conviction: null, riskRewardRatio: null, stopPct: null, targetPct: null,
      atr: atr != null && Number.isFinite(atr) ? atr : null,
      reasons: closes.length < 60 ? [`only ${closes.length} stored bar(s) — a swing reading needs 60+ (never a guessed setup)`] : ["the trend/RSI/support legs do not line up — the sleeve stays in cash this week (the discipline IS the edge)"],
      volumeConfirm: volConfirm,
      notes: [
        closes.length < 60
          ? `only ${closes.length} stored bar(s) — a swing reading needs 60+ (never a guessed setup)`
          : "no setup: the trend/RSI/support legs do not line up — the sleeve stays in cash this week (the discipline IS the edge)",
      ],
    };
  }
  if (last == null || last <= 0) {
    return {
      symbol, trend, rsi14: rsi, setup, quality,
      entryLow: null, entryHigh: null, stop: null, target: null,
      signal: "NONE", conviction: null, riskRewardRatio: null, stopPct: null, targetPct: null, atr: null,
      reasons: ["the last close is not a usable price — no trade parameters are emitted"],
      volumeConfirm: volConfirm,
      notes: ["the last close is not a usable price — no trade parameters are emitted (a setup without a level is not a trade)"],
    };
  }
  const entry = last;
  if (atr == null) {
    return {
      symbol, trend, rsi14: rsi, setup, quality,
      entryLow: null, entryHigh: null, stop: null, target: null,
      signal: "WATCH", conviction: "LOW", riskRewardRatio: null, stopPct: null, targetPct: null, atr: null,
      reasons: ["a setup appeared but the ATR could not be computed — the trade parameters are NOT emitted (a setup without a stop is not a trade)"],
      volumeConfirm: volConfirm,
      notes: ["a setup appeared but the ATR could not be computed — the trade parameters are NOT emitted (a setup without a stop is not a trade)"],
    };
  }
  const risk = STOP_ATR * atr;
  if (entry > 0 && (risk / entry) * 100 > MAX_STOP_PCT) {
    return {
      symbol, trend, rsi14: rsi, setup, quality,
      entryLow: null, entryHigh: null, stop: null, target: null,
      signal: "WATCH", conviction: "LOW", riskRewardRatio: null, stopPct: null, targetPct: null, atr,
      reasons: [
        `stop too wide: ${STOP_ATR}×ATR sits ${((risk / entry) * 100).toFixed(1)}% below the entry — beyond the ${MAX_STOP_PCT}% absolute wall (SW-64); a highly volatile stock cannot be traded with a tight stop (SW-06 — find another candidate)`,
      ],
      volumeConfirm: volConfirm,
      notes: [
        `the ${STOP_ATR}×ATR stop would sit ${((risk / entry) * 100).toFixed(1)}% below the entry — beyond the ${MAX_STOP_PCT}% absolute wall (SW-64) — and widening the stop to survive the swings exposes more downside than the expected gain justifies (SW-06 bucking bronco); the trade parameters are withheld — find a quieter candidate`,
      ],
    };
  }
  const entryLow = entry - ENTRY_ZONE_ATR * atr;
  const entryHigh = entry + ENTRY_ZONE_ATR * atr;
  const stop = entry - risk;
  const target = entry + REWARD_R * risk;
  const entryMid = (entryLow + entryHigh) / 2;
  const riskPerShare = entryMid - stop;
  const rewardPerShare = target - entryMid;
  const riskRewardRatio = riskPerShare > 0 ? Math.round((rewardPerShare / riskPerShare) * 100) / 100 : null;
  const stopPct = entryMid > 0 ? Math.round(((entryMid - stop) / entryMid) * 10000) / 100 : null;
  const targetPct = entryMid > 0 ? Math.round(((target - entryMid) / entryMid) * 10000) / 100 : null;

  if (trend === "UP") reasons.push(`Trend UP — the 20-SMA sits above the 50-SMA (the 20/50 stack)`);
  if (rsi != null && rsi < 45) reasons.push(`RSI-14 ${rsi.toFixed(0)} — pullback territory, not an overbought chase`);
  if (divergence) reasons.push(`Bullish divergence — price's lower low with RSI's higher low over the last 10 bars`);
  if (nearSupport && pullback) reasons.push(`Price within 1.5% of the 50-day average — the support leg`);
  if (volConfirm.verdict === "CONFIRMS" && volConfirm.upVolDownVolRatio != null) {
    reasons.push(`Volume confirms — up-day volume ${volConfirm.upVolDownVolRatio.toFixed(2)}× down-day volume (SW-35)`);
  } else if (volConfirm.verdict === "CHURN") {
    reasons.push(`Volume does NOT confirm — down-day volume dominates (SW-35 failure footprint)`);
  }
  if (stopPct != null) reasons.push(`Stop ${stopPct.toFixed(1)}% below the entry-band mid — ${STOP_ATR}×ATR, inside the ${MAX_STOP_PCT}% wall (SW-64)`);
  if (riskRewardRatio != null) reasons.push(`Risk-to-reward ${riskRewardRatio.toFixed(2)} : 1 by construction (${REWARD_R}R target on a ${STOP_ATR}-ATR stop)`);

  let convictionLevel = 1;
  if (quality === "A") convictionLevel = 3;
  else if (quality === "B") convictionLevel = 2;
  if (volConfirm.verdict === "CONFIRMS") convictionLevel = Math.min(3, convictionLevel + 1);
  if (volConfirm.verdict === "CHURN") convictionLevel = Math.max(1, convictionLevel - 1);
  if (trend !== "UP") convictionLevel = Math.max(1, convictionLevel - 1);
  const conviction: SwingConviction = convictionLevel >= 3 ? "HIGH" : convictionLevel === 2 ? "MEDIUM" : "LOW";
  const signal: SwingSignal = conviction === "HIGH" || conviction === "MEDIUM" ? "BUY" : "WATCH";

  notes.push(`entry ${entryLow.toFixed(1)}–${entryHigh.toFixed(1)} (±${ENTRY_ZONE_ATR} ATR) · stop ${stop.toFixed(1)} (2 ATR) · target ${target.toFixed(1)} (${REWARD_R}R) — the exit is defined BEFORE the entry`);
  notes.push(`R:R ${riskRewardRatio != null ? riskRewardRatio.toFixed(2) : "—"} : 1 · stop distance ${stopPct != null ? stopPct.toFixed(1) : "—"}% · target distance ${targetPct != null ? targetPct.toFixed(1) : "—"}% · conviction ${conviction} (${signal})`);

  const sessionsToStopApprox = Math.round((STOP_ATR * SWING_ATR_PACE_SESSIONS) * 10) / 10;
  const sessionsToTargetApprox = Math.round((STOP_ATR * REWARD_R * SWING_ATR_PACE_SESSIONS) * 10) / 10;
  const reviewAfterSessions = Math.round(sessionsToTargetApprox * SWING_STALE_PACES);
  const holdingPeriod: SwingHoldingPeriod = {
    sessionsToStopApprox,
    sessionsToTargetApprox,
    reviewAfterSessions,
    note: `holding period: ≈${sessionsToStopApprox} sessions to the stop / ≈${sessionsToTargetApprox} to the target at a 1-ATR-per-session pace (the geometry's own distances) — the swing contract is days-to-weeks, and a trade still open after ≈${reviewAfterSessions} sessions has outlived its geometry: review it, never ride it on hope`,
  };
  notes.push(holdingPeriod.note);

  notes.push("the stop and target are THEORETICAL levels computed from stored closes — an overnight gap can open beyond the stop, and a fill at the stop is never guaranteed (size so a gap-through is survivable)");
  if (volConfirm.verdict !== "ABSTAINS") notes.push(volConfirm.note);
  if (divergence) notes.push("the bullish divergence: price's lower low with RSI's higher low over the last 10 bars");
  if (pullback) notes.push(`the pullback: an UP trend with RSI ${rsi?.toFixed(0)} and price within 1.5% of the 50-day average`);
  notes.push("a READING, not a signal — the swing sleeve is capped at 10% of the corpus, every position carries this exit, and the final decision is the owner's (Rule 9)");
  return {
    symbol, trend, rsi14: rsi, setup, quality, entryLow, entryHigh, stop, target, notes, holdingPeriod,
    signal, conviction, riskRewardRatio, stopPct, targetPct, atr, reasons, volumeConfirm: volConfirm,
  };
}

export const TREND_TEMPLATE_WEAK_MAX_SCORE = 4;

export const TREND_TEMPLATE_WEAK_MIN_FAILS = 4;

export const MASTERS_BOOST_MIN_QUALITY: ReadonlySet<"A" | "B" | "C" | "D"> = new Set(["A", "B"]);

export interface SwingMastersContext {
  trendTemplate?: { passed: boolean | null; score: number; maxScore: number } | null;
}

type SwingMastersContextOrAbsent = SwingMastersContext | null | undefined;

const CONVICTION_LEVEL: Record<SwingConviction, number> = { HIGH: 3, MEDIUM: 2, LOW: 1 };

const LEVEL_NAME: ReadonlyArray<SwingConviction> = ["LOW", "LOW", "MEDIUM", "HIGH"];

export function applyMastersConvictionModifiers(
  reading: SwingSetupResult,
  ctx?: SwingMastersContextOrAbsent,
): SwingSetupResult {
  if (ctx == null || reading.setup === "NO_SETUP" || reading.conviction == null) return reading;
  const tt = ctx.trendTemplate ?? null;
  if (tt == null) return reading;

  let level = CONVICTION_LEVEL[reading.conviction];
  const reasons: string[] = [...(reading.reasons ?? [])];
  const notes: string[] = [...reading.notes];
  let boosted = 0;
  let penalized = 0;

  if (tt != null && tt.passed === true) {
    boosted += 1;
    reasons.push(
      `Minervini Trend Template ${tt.score}/${tt.maxScore} — ALL criteria pass (SW-02): the Stage-2 trend structure confirms the setup`,
    );
  } else if (
    tt != null &&
    tt.passed === false &&
    tt.score <= TREND_TEMPLATE_WEAK_MAX_SCORE &&
    tt.maxScore - tt.score >= TREND_TEMPLATE_WEAK_MIN_FAILS
  ) {
    penalized += 1;
    level = Math.max(1, level - 1);
    reasons.push(
      `Minervini Trend Template only ${tt.score}/${tt.maxScore} (SW-02): the Stage-2 trend structure is NOT confirmed — conviction down one level (a setup against the template is a counter-trend trade)`,
    );
  } else if (tt != null && tt.passed === false) {
    penalized += 1;
    level = Math.max(1, level - 1);
    reasons.push(
      `Minervini Trend Template only ${tt.score}/${tt.maxScore} with ${tt.maxScore - tt.score} failed criterion${tt.maxScore - tt.score === 1 ? "" : "a"} (SW-02 — "any stock that fails the template is off the list regardless of how attractive its fundamentals are"): the Stage-2 trend structure is NOT confirmed — conviction down one level and the signal is FLOORED to WATCH (the name stays visible for research, never a BUY against the master's own disqualifier)`,
    );
  } else if (tt != null && tt.passed === null) {
    notes.push(
      "Minervini Trend Template abstained (insufficient bar history) — no conviction adjustment; the leg is named, never guessed",
    );
  }

  if (boosted > 0 && penalized === 0 && MASTERS_BOOST_MIN_QUALITY.has(reading.quality)) {
    level = Math.min(3, level + 1);
  } else if (boosted > 0 && penalized > 0) {
    notes.push(
      `the masters' checklist${boosted > 1 ? "s" : ""} corroborate this setup, but ${penalized > 1 ? "vetoes" : "a veto"} also landed — corroboration never offsets a veto (penalty-first)`,
    );
  } else if (boosted > 0) {
    notes.push(
      `the masters' checklist${boosted > 1 ? "s" : ""} corroborate this setup, but its own quality is ${reading.quality} — corroboration cannot lift a C/D-quality setup's conviction (the discipline stays with the setup's own legs)`,
    );
  }

  const conviction = LEVEL_NAME[level] as SwingConviction;
  const templateFailed = tt != null && tt.passed === false;
  const signal: SwingSignal = templateFailed
    ? "WATCH"
    : conviction === "HIGH" || conviction === "MEDIUM"
      ? "BUY"
      : "WATCH";
  const mastersLine = `MASTERS' VERDICT MODIFIERS: ${
    penalized > 0 ? `${penalized} veto${penalized > 1 ? "s" : ""}` : "0 vetoes"
  }${boosted > 0 ? ` · ${boosted} corroboration${boosted > 1 ? "s" : ""}` : ""} → conviction ${reading.conviction} → ${conviction} (signal ${reading.signal ?? "—"} → ${signal}) — the Minervini template now MOVES the verdict, it is no longer decorative`;
  return {
    ...reading,
    conviction,
    signal,
    reasons,
    notes: [...notes, mastersLine],
  };
}

export function swingRiskSizing(input: {
  corpusRs: number | null;
  entry: number | null;
  stop: number | null;
}): SwingPositionSizing | null {
  const { corpusRs, entry, stop } = input;
  if (corpusRs == null || !Number.isFinite(corpusRs) || corpusRs <= 0) return null;
  if (entry == null || stop == null || !Number.isFinite(entry) || !Number.isFinite(stop) || entry <= 0) return null;
  const riskPerShare = entry - stop;
  if (!(riskPerShare > 0)) return null;
  const riskBudgetRs = (corpusRs * SWING_RISK_PER_TRADE_PCT) / 100;
  let shares = Math.floor(riskBudgetRs / riskPerShare);
  let cappedBy: SwingPositionSizing["cappedBy"] = "none";
  const sleeveBudgetRs = (corpusRs * SLEEVE_BUDGETS.swingMaxPct) / 100;
  if (shares > 0 && shares * entry > sleeveBudgetRs) {
    shares = Math.floor(sleeveBudgetRs / entry);
    cappedBy = "sleeve-budget";
  }
  if (!(shares > 0)) {
    return {
      shares: 0,
      capitalRs: 0,
      riskRs: 0,
      pctOfCorpus: 0,
      cappedBy,
      note: `the ${SWING_RISK_PER_TRADE_PCT}% risk budget (₹${Math.round(riskBudgetRs).toLocaleString("en-IN")}) does not buy one share at a ₹${riskPerShare.toFixed(1)} risk-per-share — the position is not sizeable at this corpus, never a forced entry`,
    };
  }
  const capitalRs = shares * entry;
  const riskRs = shares * riskPerShare;
  const pctOfCorpus = (capitalRs / corpusRs) * 100;
  return {
    shares,
    capitalRs,
    riskRs,
    pctOfCorpus: Math.round(pctOfCorpus * 10) / 10,
    cappedBy,
    note:
      `position size: ${shares.toLocaleString("en-IN")} shares ≈ ₹${Math.round(capitalRs).toLocaleString("en-IN")} (${(Math.round(pctOfCorpus * 10) / 10).toFixed(1)}% of the corpus) — ` +
      `at the stated ${SWING_RISK_PER_TRADE_PCT}%-per-trade risk budget (₹${Math.round(riskBudgetRs).toLocaleString("en-IN")} ÷ ₹${riskPerShare.toFixed(1)} risk-per-share), losing ₹${Math.round(riskRs).toLocaleString("en-IN")} AT THE THEORETICAL stop` +
      (cappedBy === "sleeve-budget" ? ` — the swing sleeve's ${SLEEVE_BUDGETS.swingMaxPct}% budget bound the size before the risk budget did` : "") +
      ` — [SW-53]: 'Risk 1.25 to 2.50 percent of total equity on any one trade; use a 10 percent maximum stop; keep average losses at no more than 5 to 6 percent' — the app's ${SWING_RISK_PER_TRADE_PCT}% budget sits BELOW the band's floor by design (the terminal's conservative end; the 10% max stop matches the band's own stop)`,
  };
}

export interface SwingContextGate {

  vixZone: string | null;

  deliveryVerdict: string | null;

  eventExpectationNotes: string[];

  oiPcr?: { pcr: number | null; asOfKey: string } | null;

  riskSizing?: { corpusRs: number | null } | null;

  earnings?: { dateKey: string; daysAway: number; confirmed: boolean } | null;
}

export function swingContextNotes(setup: SwingSetupResult, ctx: SwingContextGate): SwingSetupResult {
  if (setup.setup === "NO_SETUP") return setup;
  const notes = [...setup.notes];
  if (ctx.vixZone === "PANIC") {
    notes.push(
      "VIX PANIC gate — the zone sits in the top decile of its own history: swing-stop distances (2×ATR) blow out in panic volatility, so the same trade risks far more to the same stop; half size or stand aside is the disciplined read",
    );
  } else if (ctx.vixZone === "ELEVATED") {
    notes.push(
      "VIX ELEVATED caution — the zone sits in the 75th–90th percentile of its own history: expect wider intraday ranges and consider a smaller tranche",
    );
  }
  if (ctx.deliveryVerdict === "ACCUMULATION-LEANING") {
    notes.push("Delivery CONFIRMS: top-quartile took-delivery on a rising tape — buyers accumulated, the setup's participation is genuine");
  } else if (ctx.deliveryVerdict === "FROTH") {
    notes.push("Delivery CAUTIONS: bottom-decile took-delivery on a rising tape — the lift is intraday churn, few took delivery");
  } else if (ctx.deliveryVerdict === "DISTRIBUTION-LEANING") {
    notes.push("Delivery CAUTIONS: top-quartile took-delivery on a FALLING tape — sellers delivered into the bid; a long setup leans against genuine distribution");
  }
  for (const line of ctx.eventExpectationNotes) {
    notes.push(line);
  }

  const oiPcrCtx = ctx.oiPcr ?? null;
  const pcr = oiPcrCtx?.pcr ?? null;
  if (pcr !== null && Number.isFinite(pcr) && oiPcrCtx) {
    const asOf = oiPcrCtx.asOfKey;
    if (pcr >= 1.5) {
      notes.push(
        `OI chip: NIFTY PCR ${pcr.toFixed(2)} (${asOf}) — the put-heavy extreme (crowded fear insurance); the classic bottoming posture reads WITH a long setup — a confirmation label, never a gate`,
      );
    } else if (pcr <= 0.7) {
      notes.push(
        `OI chip: NIFTY PCR ${pcr.toFixed(2)} (${asOf}) — the call-heavy extreme (one-sided call buying, the froth family); the chip cautions against over-trusting the tape — a label, never a gate`,
      );
    } else {
      notes.push(`OI chip: NIFTY PCR ${pcr.toFixed(2)} (${asOf}) — balanced positioning, no chip effect`);
    }
  }

  const corpusRs = ctx.riskSizing?.corpusRs ?? null;
  const entryMid = setup.entryLow != null && setup.entryHigh != null ? (setup.entryLow + setup.entryHigh) / 2 : null;
  const sizing = swingRiskSizing({ corpusRs, entry: entryMid, stop: setup.stop });
  if (sizing != null) {
    notes.push(sizing.note);
  }

  const earnings = ctx.earnings ?? null;
  let earningsCollision: SwingEarningsCollision | null = null;
  if (earnings != null) {
    earningsCollision = {
      dateKey: earnings.dateKey,
      daysAway: earnings.daysAway,
      confirmed: earnings.confirmed,
      note: `results expected ${earnings.daysAway <= 0 ? "today" : `in ${earnings.daysAway} day${earnings.daysAway === 1 ? "" : "s"}`} (${earnings.dateKey}${earnings.confirmed ? ", confirmed" : ", estimated"}) — an earnings print can GAP the price past the theoretical stop; decide the position BEFORE the event, not after`,
    };
    notes.push(earningsCollision.note);
  }
  return { ...setup, notes, positionSizing: sizing, earningsCollision };
}

import { selfCheckRow, type GoalSelfCheck } from "./goal-math";

export function swingSetupSelfTest(): { checks: GoalSelfCheck[]; allPass: boolean; passed: number; failed: number } {
  const checks: GoalSelfCheck[] = [];
  const c = selfCheckRow;

  checks.push(c("rsi-all-up", "fourteen straight up-closes ⇒ RSI 100 (zero losses)", "up-only", 100, rsi14(Array.from({ length: 20 }, (_, i) => 100 + i)) ?? NaN, 0.001));

  const flat = [100, 101, 100, 101, 100, 101, 100, 101, 100, 101, 100, 101, 100, 101, 100];
  checks.push(c("rsi-50", "alternating ±1 ⇒ avgG = avgL ⇒ RSI 50", "alternating", 50, rsi14(flat) ?? NaN, 0.001));
  checks.push(c("rsi-short-null", "fewer than 15 closes ⇒ null", "14 closes", 1, rsi14(Array.from({ length: 14 }, (_, i) => 100 + i)) == null ? 1 : 0, 0.001));

  checks.push(c("sma", "the SMA of [1..20] = 10.5", "20 bars", 10.5, sma(Array.from({ length: 20 }, (_, i) => i + 1), 20) ?? NaN, 0.001));
  const bars: SwingBar[] = Array.from({ length: 20 }, (_, i) => ({
    dateKey: `d${i}`,
    high: 101 + (i % 2), low: 99 - (i % 2), close: 100 + (i % 2 === 0 ? 0.5 : -0.5),
  }));

  const atr = atr14(bars) ?? NaN;
  checks.push(c("atr-band", "the ATR of the alternating bars sits between 2.5 and 3.5 (the TR band)", "band", 1, atr >= 2.5 && atr <= 3.5 ? 1 : 0, 0.001));

  const mkBars = (n: number, base: number, drift: number) =>
    Array.from({ length: n }, (_, i) => ({
      dateKey: `d${i}`,
      high: base + drift * i + 1, low: base + drift * i - 1, close: base + drift * i,
    }));

  const up = mkBars(60, 100, 1);
  const s50 = sma(up.map((b) => b.close), 50)!;
  const pulled = [...up.slice(0, 55), ...Array.from({ length: 5 }, (_, i) => ({
    dateKey: `p${i}`, high: s50 + 2 - i * 0.2, low: s50 - 2 - i * 0.2, close: s50 + 1 - i * 0.4,
  }))];
  const r = swingSetup("TEST", pulled);
  checks.push(c("setup-pullback", "the UP-trend pullback to the 50-SMA with RSI < 45 ⇒ PULLBACK_TO_SUPPORT", "hand", 1,
    r.setup === "PULLBACK_TO_SUPPORT" ? 1 : 0, 0.001));
  checks.push(c("setup-params", "the trade parameters: entry ±0.5 ATR, stop 2 ATR below, target 2R above", "params", 1,
    r.stop != null && r.target != null && r.entryLow != null && r.target - (r.entryHigh ?? 0) >= 2 * ((r.entryLow ?? 0) - r.stop) * 0.99 ? 1 : 0, 0.001));
  checks.push(c("setup-rule9-note", "every setup carries the Rule 9 line verbatim in spirit", "note", 1,
    r.notes.some((n) => n.includes("a READING, not a signal")) ? 1 : 0, 0.001));

  const noSetup = swingSetup("X", mkBars(80, 100, 0.5));
  checks.push(c("setup-no-setup", "a steady uptrend with high RSI ⇒ NO_SETUP (the sleeve stays in cash)", "no setup", 1,
    noSetup.setup === "NO_SETUP" ? 1 : 0, 0.001));
  const thin = swingSetup("Y", mkBars(30, 100, 1));
  checks.push(c("setup-thin-refusal", "30 bars (< 60) ⇒ the honest not-enough-history note", "thin", 1,
    thin.setup === "NO_SETUP" && thin.notes[0]?.includes("never a guessed setup") ? 1 : 0, 0.001));

  const ctxBase = swingSetup("TEST", pulled);
  const gated = swingContextNotes(ctxBase, {
    vixZone: "PANIC",
    deliveryVerdict: "ACCUMULATION-LEANING",
    eventExpectationNotes: ["typical +7d move after order wins: median excess +1.8% (n=6)"],
  });
  checks.push(c("ctx-panic-note", "PANIC zone ⇒ the stand-aside gate note", "gate", 1,
    gated.notes.some((n) => n.includes("VIX PANIC gate")) ? 1 : 0, 0.001));
  checks.push(c("ctx-delivery-confirms", "ACCUMULATION verdict ⇒ the CONFIRMS note", "confirm", 1,
    gated.notes.some((n) => n.includes("Delivery CONFIRMS")) ? 1 : 0, 0.001));
  checks.push(c("ctx-event-line", "the event base-rate line rides verbatim", "panel", 1,
    gated.notes.includes("typical +7d move after order wins: median excess +1.8% (n=6)") ? 1 : 0, 0.001));
  checks.push(c("ctx-params-untouched", "the decorator NEVER touches entry/stop/target", "contract", 1,
    gated.entryLow === ctxBase.entryLow && gated.stop === ctxBase.stop && gated.target === ctxBase.target ? 1 : 0, 0.001));

  const elev = swingContextNotes(ctxBase, { vixZone: "ELEVATED", deliveryVerdict: null, eventExpectationNotes: [] });
  checks.push(c("ctx-elevated-note", "ELEVATED zone ⇒ the caution note", "caution", 1,
    elev.notes.some((n) => n.includes("VIX ELEVATED caution")) ? 1 : 0, 0.001));
  checks.push(c("ctx-froth-cautions", "FROTH verdict ⇒ the churn CAUTIONS note", "froth", 1,
    swingContextNotes(ctxBase, { vixZone: "CALM", deliveryVerdict: "FROTH", eventExpectationNotes: [] }).notes.some((n) => n.includes("Delivery CAUTIONS")) ? 1 : 0, 0.001));
  const calm = swingContextNotes(ctxBase, { vixZone: "CALM", deliveryVerdict: "NEUTRAL", eventExpectationNotes: [] });
  checks.push(c("ctx-calm-silent", "CALM zone + NEUTRAL delivery ⇒ no new notes (a calm tape is not a tailwind)", "silent", 1,
    calm.notes.length === ctxBase.notes.length ? 1 : 0, 0.001));

  const noSetupCtx = swingContextNotes(noSetup, { vixZone: "PANIC", deliveryVerdict: "FROTH", eventExpectationNotes: ["x"] });
  checks.push(c("ctx-no-setup-untouched", "NO_SETUP rows pass through byte-identical", "cash", 1,
    noSetupCtx.notes.length === noSetup.notes.length ? 1 : 0, 0.001));

  const chipPut = swingContextNotes(ctxBase, { vixZone: null, deliveryVerdict: null, eventExpectationNotes: [], oiPcr: { pcr: 1.63, asOfKey: "2026-10-27" } });
  checks.push(c("chip-put-heavy", "PCR 1.63 (≥ 1.5) ⇒ the put-heavy confirmation label rides", "chip", 1,
    chipPut.notes.some((n) => n.includes("OI chip") && n.includes("put-heavy extreme")) ? 1 : 0, 0.001));
  const chipCall = swingContextNotes(ctxBase, { vixZone: null, deliveryVerdict: null, eventExpectationNotes: [], oiPcr: { pcr: 0.58, asOfKey: "2026-10-27" } });
  checks.push(c("chip-call-heavy", "PCR 0.58 (≤ 0.7) ⇒ the call-heavy froth caution label", "chip", 1,
    chipCall.notes.some((n) => n.includes("call-heavy extreme")) ? 1 : 0, 0.001));
  const chipMid = swingContextNotes(ctxBase, { vixZone: null, deliveryVerdict: null, eventExpectationNotes: [], oiPcr: { pcr: 1.02, asOfKey: "2026-10-27" } });
  checks.push(c("chip-mid-balanced", "PCR 1.02 (mid-range) ⇒ the balanced no-effect label", "chip", 1,
    chipMid.notes.some((n) => n.includes("balanced positioning, no chip effect")) ? 1 : 0, 0.001));
  const chipAbsent = swingContextNotes(ctxBase, { vixZone: null, deliveryVerdict: null, eventExpectationNotes: [] });
  const chipNull = swingContextNotes(ctxBase, { vixZone: null, deliveryVerdict: null, eventExpectationNotes: [], oiPcr: { pcr: null, asOfKey: "2026-10-27" } });
  checks.push(c("chip-absent-null-silent", "absent chip AND null pcr ⇒ no new notes (byte-identical reading)", "chip", 1,
    chipAbsent.notes.length === ctxBase.notes.length && chipNull.notes.length === ctxBase.notes.length ? 1 : 0, 0.001));
  checks.push(c("chip-params-untouched", "the chip NEVER touches entry/stop/target (a label, never a gate)", "contract", 1,
    chipPut.entryLow === ctxBase.entryLow && chipPut.stop === ctxBase.stop && chipPut.target === ctxBase.target ? 1 : 0, 0.001));
  checks.push(c("chip-no-setup-silent", "a NO_SETUP row gains no chip label either (cash needs no chip)", "cash", 1,
    swingContextNotes(noSetup, { vixZone: null, deliveryVerdict: null, eventExpectationNotes: [], oiPcr: { pcr: 1.63, asOfKey: "2026-10-27" } }).notes.length === noSetup.notes.length ? 1 : 0, 0.001));

  const sizeRiskBudget = swingRiskSizing({ corpusRs: 1_000_000, entry: 100, stop: 90 });
  checks.push(c("sizing-risk-budget", "1% of ₹10L ÷ ₹10 risk/share ⇒ 1,000 shares ≈ ₹1,00,000 (10% — the sleeve edge, uncapped)", "hand", 1,
    sizeRiskBudget != null && sizeRiskBudget.shares === 1000 && Math.abs(sizeRiskBudget.capitalRs - 100_000) < 0.01 && Math.abs(sizeRiskBudget.riskRs - 10_000) < 0.01 && sizeRiskBudget.cappedBy === "none" ? 1 : 0, 0.001));
  const sizeSleeveCapped = swingRiskSizing({ corpusRs: 1_000_000, entry: 100, stop: 99.5 });
  checks.push(c("sizing-sleeve-cap", "a ₹0.50 risk/share ⇒ the 10% sleeve budget binds before the risk budget ⇒ 1,000 shares, cappedBy sleeve-budget", "hand", 1,
    sizeSleeveCapped != null && sizeSleeveCapped.shares === 1000 && sizeSleeveCapped.cappedBy === "sleeve-budget" && Math.abs(sizeSleeveCapped.riskRs - 500) < 0.01 ? 1 : 0, 0.001));
  checks.push(c("sizing-refusals", "no corpus / stop at-or-above entry / non-positive corpus ⇒ null (never a guessed size)", "refuse", 1,
    swingRiskSizing({ corpusRs: null, entry: 100, stop: 90 }) == null && swingRiskSizing({ corpusRs: 1_000_000, entry: 100, stop: 100 }) == null && swingRiskSizing({ corpusRs: -5, entry: 100, stop: 90 }) == null ? 1 : 0, 0.001));

  checks.push(c("holding-period", "the geometry's own time box: ≈2 sessions to the stop, ≈4 to the target, review after ≈8", "hand", 1,
    r.holdingPeriod != null && r.holdingPeriod.sessionsToStopApprox === 2 && r.holdingPeriod.sessionsToTargetApprox === 4 && r.holdingPeriod.reviewAfterSessions === 8 ? 1 : 0, 0.001));
  checks.push(c("holding-period-note", "the holding-period note states the 1-ATR-pace derivation", "note", 1,
    r.notes.some((n) => n.includes("1-ATR-per-session pace")) ? 1 : 0, 0.001));
  checks.push(c("theoretical-stop-disclaimer", "every parameter set carries the theoretical-stop / gap disclaimer", "note", 1,
    r.notes.some((n) => n.includes("never guaranteed")) ? 1 : 0, 0.001));

  checks.push(c("rsi-flat-50", "a completely flat tape (all closes equal) ⇒ RSI 50, never 100", "flat", 50, rsi14(Array.from({ length: 30 }, () => 100)) ?? NaN, 0.001));

  const divCloses = (() => {
    const closes: number[] = [];
    for (let i = 0; i < 50; i++) closes.push(200 - i);
    closes.push(151, 150, 156, 155, 154, 153, 152, 151, 150, 148);
    return closes;
  })();
  const divTape = divCloses.map((v, i) => ({ dateKey: `d${i}`, high: v + 0.5, low: v - 0.5, close: v }));
  const div = swingSetup("DIV", divTape);
  checks.push(c("divergence-direction", "price's LOWER low with RSI's higher low ⇒ DIVERGENCE (the comparison is the correct direction)", "direction", 1,
    div.setup === "DIVERGENCE" ? 1 : 0, 0.001));

  const higherLowCloses = (() => {
    const closes: number[] = [];
    for (let i = 0; i < 50; i++) closes.push(200 - i);
    closes.push(151, 150, 156, 155, 154, 153, 152, 151, 150, 149.5);
    return closes;
  })();
  const higherLowTape = higherLowCloses.map((v, i) => ({ dateKey: `d${i}`, high: v + 0.5, low: v - 0.5, close: v }));
  checks.push(c("divergence-higher-low-none", "a HIGHER low late (price making a higher low) ⇒ no divergence label", "direction", 1,
    swingSetup("HL", higherLowTape).setup === "NO_SETUP" ? 1 : 0, 0.001));

  const swingVolumeConfirmOf = (bars: SwingBar[]): string | null => {
    const probe = swingSetup("VOL", bars);
    return probe.volumeConfirm?.verdict ?? null;
  };
  checks.push(c("rr-computed", "the R:R is COMPUTED from the levels (not a hardcoded literal) — 2.0 on the ±0.5-ATR geometry", "geometry", 2,
    r.riskRewardRatio ?? NaN, 0.02));
  checks.push(c("rr-distances", "stop/target distances in % are emitted alongside", "geometry", 1,
    r.stopPct != null && r.stopPct > 0 && r.targetPct != null && r.targetPct > 0 && Math.abs((r.targetPct ?? 0) - 2 * (r.stopPct ?? 0)) < 0.01 ? 1 : 0, 0.001));
  checks.push(c("conviction-emitted", "every parameter-carrying setup carries a conviction level and a BUY/WATCH signal", "field", 1,
    (r.conviction === "HIGH" || r.conviction === "MEDIUM" || r.conviction === "LOW") && (r.signal === "BUY" || r.signal === "WATCH") ? 1 : 0, 0.001));
  checks.push(c("conviction-median-b", "the quality-B pullback with no volume data ⇒ conviction MEDIUM (no invented upgrade)", "hand", 1,
    r.quality === "B" && r.conviction === "MEDIUM" && r.signal === "BUY" ? 1 : 0, 0.001));
  checks.push(c("reasons-structured", "the trigger reasons ride as a STRUCTURED field (trend/RSI/support named)", "field", 1,
    Array.isArray(r.reasons) && r.reasons.length >= 2 && r.reasons.some((x) => x.startsWith("Trend UP")) && r.reasons.some((x) => x.startsWith("RSI-14")) ? 1 : 0, 0.001));
  checks.push(c("volume-abstains-honest", "bars with NO volume field ⇒ the volume leg abstains (never a guessed confirmation)", "honesty", 1,
    r.volumeConfirm != null && r.volumeConfirm.verdict === "ABSTAINS" && r.volumeConfirm.barsUsed === 0 ? 1 : 0, 0.001));

  const alternatingTape = (() => {
    const closes: number[] = [];
    for (let i = 0; i < 60; i++) closes.push(i % 2 === 0 ? 101 : 100.5);
    return closes;
  })();
  const confirmBars = alternatingTape.map((v, i) => ({
    dateKey: `d${i}`,
    high: Math.max(v, i > 0 ? alternatingTape[i - 1]! : v) + 0.2,
    low: Math.min(v, i > 0 ? alternatingTape[i - 1]! : v) - 0.2,
    close: v,
    volume: i >= 40 ? (i % 2 === 0 ? 1_000_000 : 100_000) : 500_000,
  }));
  const churnBars = confirmBars.map((b) => ({ ...b, volume: b.volume === 1_000_000 ? 100_000 : b.volume === 100_000 ? 1_000_000 : 500_000 }));
  checks.push(c("volume-confirms-up", "up-day volume 10× down-day volume on the last 20 bars ⇒ CONFIRMS", "hand", 1,
    swingVolumeConfirmOf(confirmBars) === "CONFIRMS" ? 1 : 0, 0.001));
  checks.push(c("volume-churn-down", "down-day volume 10× up-day volume ⇒ CHURN", "hand", 1,
    swingVolumeConfirmOf(churnBars) === "CHURN" ? 1 : 0, 0.001));

  const wideAmpTape = divCloses.map((v, i) => ({ dateKey: `d${i}`, high: v + 8, low: v - 8, close: v }));
  const wide = swingSetup("WIDE", wideAmpTape);
  checks.push(c("stop-wall-sw64", "a 2×ATR stop beyond the 10% absolute wall (SW-64) ⇒ parameters WITHHELD (the bucking bronco, SW-06)", "wall", 1,
    wide.entryLow == null && wide.stop == null && wide.target == null && wide.signal === "WATCH" && wide.conviction === "LOW" && wide.notes.some((n) => n.includes("absolute wall")) ? 1 : 0, 0.001));

  const sized = swingContextNotes(ctxBase, { vixZone: null, deliveryVerdict: null, eventExpectationNotes: [], riskSizing: { corpusRs: 1_000_000 } });
  checks.push(c("ctx-sizing-field", "a corpus-supplied reading carries positionSizing + its note", "field", 1,
    sized.positionSizing != null && sized.notes.some((n) => n.includes("position size:")) ? 1 : 0, 0.001));
  const collided = swingContextNotes(ctxBase, { vixZone: null, deliveryVerdict: null, eventExpectationNotes: [], earnings: { dateKey: "2026-11-06", daysAway: 5, confirmed: false } });
  checks.push(c("ctx-earnings-collision", "a results date inside the window ⇒ the collision field + the gap-risk note", "field", 1,
    collided.earningsCollision != null && collided.earningsCollision.daysAway === 5 && collided.notes.some((n) => n.includes("GAP the price past the theoretical stop")) ? 1 : 0, 0.001));
  checks.push(c("ctx-p15-params-untouched", "the P1-5 decorator NEVER touches entry/stop/target either", "contract", 1,
    sized.entryLow === ctxBase.entryLow && sized.stop === ctxBase.stop && sized.target === ctxBase.target && collided.target === ctxBase.target ? 1 : 0, 0.001));
  checks.push(c("ctx-p15-absent-silent", "no corpus + no earnings date ⇒ no sizing/collision fields, no new notes (byte-identical)", "silent", 1,
    chipAbsent.positionSizing == null && chipAbsent.earningsCollision == null && chipAbsent.notes.length === ctxBase.notes.length ? 1 : 0, 0.001));

  const passed = checks.filter((x) => x.pass).length;
  return { checks, allPass: passed === checks.length, passed, failed: checks.length - passed };
}
