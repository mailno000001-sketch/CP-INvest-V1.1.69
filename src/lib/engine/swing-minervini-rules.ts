import type { PatternBar } from "./swing-patterns";
import { TREND_TEMPLATE_52W_BARS } from "./swing-patterns";

export type MinerviniStage = 1 | 2 | 3 | 4 | null;

export interface StageTransitionCheck {
  id: number;
  label: string;
  pass: boolean | null;
  detail: string;
}

export interface StageAnalysisRead {
  stage: MinerviniStage;
  label: string;
  buyable: boolean | null;
  transition: StageTransitionCheck[];
  transitionPassed: boolean | null;
  evidence: string[];
  note: string;
}

export interface ProximityRead {
  pctBelow52wHigh: number | null;
  tier: "NEW_HIGH" | "STRIKING_DISTANCE" | "WITHIN_25" | "FAR" | "ABSTAINS";
  note: string;
}

export interface MarketTimingRead {
  upDayVolRatio: number | null;
  rallyVolumeConfirms: boolean | null;
  downDaysLast25: number | null;
  distributionLean: boolean | null;
  indexAbove200Dma: boolean | null;
  verdict: "FAVORS_ENTRIES" | "NEUTRAL" | "CAUTION" | "ABSTAINS";
  note: string;
}

export interface SellRuleChecklistRead {
  upDaySharePct: number | null;
  upDayExtension: boolean | null;
  largestUpDay: boolean | null;
  largestSpread: boolean | null;
  warnings: string[];
  verdict: "CLEAN" | "CAUTION" | "SELL_WATCH" | "ABSTAINS";
  note: string;
}

export interface VelocityMathInput {
  winRatePct: number | null;
  avgGainPct: number | null;
  avgLossPct: number | null;
  tradeReturnsPct?: ReadonlyArray<number>;
}

export interface VelocityMathRead {
  expectancyPct: number | null;
  payoffRatio: number | null;
  requiredRecoveryPct: Map<string, number>;
  optimalRatioNote: string;
  compoundingLadder: Array<{ label: string; totalReturnPct: number }> | null;
  note: string;
}

function cleanBars(bars: ReadonlyArray<PatternBar>): PatternBar[] {
  return bars.filter(
    (b) => Number.isFinite(b.c) && b.c > 0 && Number.isFinite(b.h) && Number.isFinite(b.l) && b.h >= b.l,
  );
}

function sma(values: readonly number[], n: number, endIdx: number): number | null {
  if (endIdx + 1 < n) return null;
  let sum = 0;
  for (let i = endIdx - n + 1; i <= endIdx; i++) sum += values[i]!;
  return sum / n;
}

export const STAGE_MIN_BARS = 210;
export const STAGE_SMA200_SLOPE_BARS = 63;
export const PROXIMITY_STRIKING_MAX_PCT = 15;
export const PROXIMITY_WITHIN_PCT = 25;
export const TIMING_WINDOW_BARS = 25;
export const SELL_UPDAY_WINDOW_BARS = 10;
export const SELL_UPDAY_MIN_DECIDED = 7;
export const SELL_UPDAY_SHARE_PCT = 70;
export const VELOCITY_LADDER_STOPS: ReadonlyArray<{ label: string; legs: ReadonlyArray<number> }> = [
  { label: "two 40% winners", legs: [40, 40] },
  { label: "four 20% winners", legs: [20, 20, 20, 20] },
  { label: "twelve 10% winners (one per month)", legs: [10, 10, 10, 10, 10, 10, 10, 10, 10, 10, 10, 10] },
];

export function minerviniStageAnalysis(bars: ReadonlyArray<PatternBar>): StageAnalysisRead {
  const clean = cleanBars(bars);
  const n = clean.length;
  const abstain = (why: string): StageAnalysisRead => ({
    stage: null,
    label: "UNKNOWN",
    buyable: null,
    transition: [],
    transitionPassed: null,
    evidence: [],
    note: `Stage analysis ABSTAINS — ${why} The four-stage cycle needs the SMA200 regime and the 52-week window; a guessed stage is never issued. [SW-143..SW-146 · SW-531 · SW-532]`,
  });
  if (n < STAGE_MIN_BARS) {
    return abstain(`insufficient history: ${n} usable bars (needs ≥ ${STAGE_MIN_BARS} for the SMA200 regime).`);
  }
  const closes = clean.map((b) => b.c);
  const price = closes[n - 1]!;
  const sma50 = sma(closes, 50, n - 1);
  const sma150 = sma(closes, 150, n - 1);
  const sma200 = sma(closes, 200, n - 1);
  const sma200Prev = sma(closes, 200, n - 1 - STAGE_SMA200_SLOPE_BARS);
  if (sma200 === null || sma150 === null || sma50 === null || sma200Prev === null) {
    return abstain("the SMA50/SMA150/SMA200 legs could not be formed on this tape.");
  }
  const sma200Rising = sma200 > sma200Prev;
  const sma200Falling = sma200 < sma200Prev;
  const pctBelow200 = ((sma200 - price) / sma200) * 100;
  const pctAbove200 = ((price - sma200) / sma200) * 100;

  let low52 = Infinity;
  let high52 = -Infinity;
  for (let i = n - TREND_TEMPLATE_52W_BARS; i < n; i++) {
    if (clean[i]!.l < low52) low52 = clean[i]!.l;
    if (clean[i]!.h > high52) high52 = clean[i]!.h;
  }

  let upVol = 0;
  let downVol = 0;
  const volWin = clean.slice(-STAGE_SMA200_SLOPE_BARS);
  for (let i = 1; i < volWin.length; i++) {
    const v = volWin[i]!.v;
    if (!Number.isFinite(v) || v <= 0) continue;
    if (volWin[i]!.c > volWin[i - 1]!.c) upVol += v;
    else if (volWin[i]!.c < volWin[i - 1]!.c) downVol += v;
  }
  const upVolDominates = upVol > 0 && downVol === 0 ? true : upVol > 0 && downVol > 0 ? upVol > downVol : null;

  let higherHighs = 0;
  let lowerLows = 0;
  const structWin = clean.slice(-40);
  if (structWin.length >= 20) {
    const half = Math.floor(structWin.length / 2);
    let firstHigh = -Infinity;
    let firstLow = Infinity;
    let secondHigh = -Infinity;
    let secondLow = Infinity;
    for (let i = 0; i < half; i++) {
      if (structWin[i]!.h > firstHigh) firstHigh = structWin[i]!.h;
      if (structWin[i]!.l < firstLow) firstLow = structWin[i]!.l;
    }
    for (let i = half; i < structWin.length; i++) {
      if (structWin[i]!.h > secondHigh) secondHigh = structWin[i]!.h;
      if (structWin[i]!.l < secondLow) secondLow = structWin[i]!.l;
    }
    if (secondHigh > firstHigh) higherHighs = 2;
    if (secondLow < firstLow) lowerLows = 2;
  }

  const volSpike = (() => {
    const win = clean.slice(-STAGE_SMA200_SLOPE_BARS);
    let maxDownVol = 0;
    let maxDownPct = 0;
    let maxUpVol = 0;
    let maxUpPct = 0;
    for (let i = 1; i < win.length; i++) {
      const chgPct = ((win[i]!.c - win[i - 1]!.c) / win[i - 1]!.c) * 100;
      if (chgPct < 0 && Math.abs(chgPct) > Math.abs(maxDownPct)) {
        maxDownPct = chgPct;
        maxDownVol = win[i]!.v;
      }
      if (chgPct > 0 && chgPct > maxUpPct) {
        maxUpPct = chgPct;
        maxUpVol = win[i]!.v;
      }
    }
    let maxOtherVol = 0;
    for (let i = 1; i < win.length - 1; i++) maxOtherVol = Math.max(maxOtherVol, win[i]!.v);
    return { maxDownPct, maxDownVol, maxUpPct, maxUpVol, maxOtherVol };
  })();

  const evidence: string[] = [];
  let stage: MinerviniStage = null;

  const above200 = price > sma200;
  const stackAligned = sma50 > sma150 && sma150 > sma200;

  if (above200 && sma200Rising && stackAligned) {
    const climaxBreak =
      volSpike.maxDownPct < -3 &&
      volSpike.maxDownVol >= volSpike.maxOtherVol * 0.95 &&
      pctAbove200 < 15;
    stage = climaxBreak ? 3 : 2;
    evidence.push(
      `close ₹${price.toFixed(1)} is ${pctAbove200.toFixed(1)}% above a RISING SMA200 (₹${sma200.toFixed(1)}) with the 50>150>200 stack aligned [SW-144]`,
    );
    if (climaxBreak) {
      evidence.push(
        `BUT the window's largest decline (${volSpike.maxDownPct.toFixed(1)}%) landed on ~the heaviest volume of the window — the Stage-3 signature: a major price break on increased volume, often the largest one-day decline since the advance began [SW-145]`,
      );
    }
    if (upVolDominates != null) {
      evidence.push(
        `up-day volume ${upVolDominates ? "exceeds" : "trails"} down-day volume over the last ${STAGE_SMA200_SLOPE_BARS} bars — the Stage-2 demand signature ${upVolDominates ? "holds" : "is missing"} [SW-532]`,
      );
    }
    if (higherHighs >= 2 && lowerLows === 0) {
      evidence.push(`the 40-bar swing structure stair-steps: ${higherHighs} confirmed higher pivots, no lower lows [SW-144]`);
    }
  } else if (!above200 && !sma200Falling && Math.abs(pctBelow200) <= 12) {
    stage = 1;
    evidence.push(
      `close ₹${price.toFixed(1)} oscillates ${Math.abs(pctBelow200).toFixed(1)}% around a FLAT SMA200 (₹${sma200.toFixed(1)}) — the Stage-1 neglect/basing signature: sideways, no sustained trend [SW-143]`,
    );
    if (high52 > 0 && low52 > 0 && high52 / low52 < 1.6) {
      evidence.push(`the 52-week range is compressed (high/low ${ (high52 / low52).toFixed(2)}×) — months of basing, never a Stage-2 claim [SW-143]`);
    }
  } else if (!above200 && sma200Falling) {
    stage = 4;
    evidence.push(
      `close ₹${price.toFixed(1)} sits ${Math.abs(pctBelow200).toFixed(1)}% below a FALLING SMA200 (₹${sma200.toFixed(1)}) — the Stage-4 decline: price below a downtrending 200-day line [SW-146 · SW-135 — never go long a stock below its declining 200-day]`,
    );
    if (low52 > 0 && price <= low52 * 1.1) {
      evidence.push(`the close is within 10% of the 52-week low ₹${low52.toFixed(1)} — Stage-4 capitulation territory [SW-146]`);
    }
    if (lowerLows >= 2 && higherHighs === 0) {
      evidence.push(`the 40-bar swing structure stair-steps DOWN: ${lowerLows} lower pivots, no higher highs [SW-146]`);
    }
  } else if (above200 && (sma200Falling || !stackAligned)) {
    stage = 3;
    evidence.push(
      `close ₹${price.toFixed(1)} is still above the SMA200 (₹${sma200.toFixed(1)}) but the regime is breaking: SMA200 ${sma200Falling ? "falling" : "flat"} and the 50>150>200 stack ${stackAligned ? "aligned" : "INVERTED"} — the Stage-3 topping signature of volatility and a rolling 200-day line [SW-145]`,
    );
  } else {
    stage = 1;
    evidence.push(
      `close ₹${price.toFixed(1)} vs SMA200 ₹${sma200.toFixed(1)} (${pctAbove200 >= 0 ? "+" : ""}${pctAbove200.toFixed(1)}%) with the SMA200 ${sma200Rising ? "rising" : sma200Falling ? "falling" : "flat"} — read as Stage 1: no confirmed Stage-2 stack, no Stage-4 breakdown [SW-143]`,
    );
  }

  const transition: StageTransitionCheck[] = [
    {
      id: 1,
      label: "Price above both the 150-day and 200-day MAs",
      pass: price > sma150 && price > sma200,
      detail: `close ₹${price.toFixed(1)} vs SMA150 ₹${sma150.toFixed(1)} · SMA200 ₹${sma200.toFixed(1)} [SW-531 #1]`,
    },
    {
      id: 2,
      label: "The 150-day MA above the 200-day MA",
      pass: sma150 > sma200,
      detail: `SMA150 ₹${sma150.toFixed(1)} vs SMA200 ₹${sma200.toFixed(1)} [SW-531 #2]`,
    },
    {
      id: 3,
      label: "The 200-day MA has turned up",
      pass: sma200Rising,
      detail: `SMA200 ₹${sma200.toFixed(1)} vs ₹${sma200Prev.toFixed(1)} ${STAGE_SMA200_SLOPE_BARS} bars ago [SW-531 #3]`,
    },
    {
      id: 4,
      label: "A series of higher highs and higher lows",
      pass: higherHighs >= 2 && lowerLows === 0 ? true : lowerLows >= 2 && higherHighs === 0 ? false : null,
      detail: `the last 40 bars' second half ${higherHighs >= 2 ? "carries HIGHER highs" : "does not carry higher highs"} and ${lowerLows >= 2 ? "LOWER lows" : "holds the lows"} versus the first half [SW-531 #4]`,
    },
    {
      id: 5,
      label: "Large up weeks on volume spikes contrasted with low-volume pullbacks",
      pass: upVolDominates,
      detail:
        upVolDominates === null
          ? "no usable volume on this tape — abstains"
          : `up-day volume ${upVolDominates ? ">" : "≤"} down-day volume over ${STAGE_SMA200_SLOPE_BARS} bars [SW-531 #5]`,
    },
    {
      id: 6,
      label: "More up weeks on volume than down weeks on volume",
      pass: upVolDominates,
      detail:
        upVolDominates === null
          ? "no usable volume on this tape — abstains"
          : `the same daily-volume read aggregated ${upVolDominates ? "favors" : "does not favor"} up days [SW-531 #6]`,
    },
  ];
  const tFailed = transition.filter((t) => t.pass === false).length;
  const tAbstained = transition.filter((t) => t.pass === null).length;
  const transitionPassed = tFailed > 0 ? false : tAbstained > 0 ? null : true;

  const labelMap: Record<NonNullable<MinerviniStage>, string> = {
    1: "Stage 1 — neglect/basing (NEVER buy here)",
    2: "Stage 2 — advancing (the ONLY stage to buy)",
    3: "Stage 3 — topping/distribution (sell into strength)",
    4: "Stage 4 — declining (never long; short territory)",
  };
  const note =
    stage === null
      ? `Stage analysis ABSTAINS on this tape. [SW-143..SW-146]`
      : `${labelMap[stage]}. Evidence: ${evidence.join("; ")}. Stage-1→2 transition checklist: ${transition.filter((t) => t.pass === true).length}/${transition.length} pass${tAbstained > 0 ? `, ${tAbstained} abstain` : ""}${tFailed > 0 ? `, ${tFailed} FAIL` : ""} — ${
          transitionPassed === true
            ? "a confirmed Stage-2 transition"
            : transitionPassed === false
              ? "the transition is NOT confirmed"
              : "undecided (abstentions present)"
        }. [SW-143..SW-146 · SW-531 · SW-532 — Mark Minervini, MARK MINIRVINI SWING AI.json]`;

  return {
    stage,
    label: stage === null ? "UNKNOWN" : labelMap[stage],
    buyable: stage === 2 ? true : stage === null ? null : false,
    transition,
    transitionPassed,
    evidence,
    note,
  };
}

export function minerviniFiftyTwoWeekProximity(bars: ReadonlyArray<PatternBar>): ProximityRead {
  const clean = cleanBars(bars);
  const n = clean.length;
  if (n < TREND_TEMPLATE_52W_BARS) {
    return {
      pctBelow52wHigh: null,
      tier: "ABSTAINS",
      note: `52-week proximity ABSTAINS — ${n} usable bars (needs ≥ ${TREND_TEMPLATE_52W_BARS}); a shorter window would not be a 52-week high. [SW-142 · SW-125]`,
    };
  }
  let high52 = -Infinity;
  for (let i = n - TREND_TEMPLATE_52W_BARS; i < n; i++) {
    if (clean[i]!.h > high52) high52 = clean[i]!.h;
  }
  const price = clean[n - 1]!.c;
  if (!(high52 > 0)) {
    return { pctBelow52wHigh: null, tier: "ABSTAINS", note: "52-week proximity ABSTAINS — the 52-week high is non-positive." };
  }
  const pctBelow = ((high52 - price) / high52) * 100;
  let tier: ProximityRead["tier"];
  if (pctBelow <= 0.5) tier = "NEW_HIGH";
  else if (pctBelow <= PROXIMITY_STRIKING_MAX_PCT) tier = "STRIKING_DISTANCE";
  else if (pctBelow <= PROXIMITY_WITHIN_PCT) tier = "WITHIN_25";
  else tier = "FAR";
  const note =
    tier === "NEW_HIGH"
      ? `AT A NEW 52-WEEK HIGH — the new-high list is where the market leaders live [SW-142]`
      : tier === "STRIKING_DISTANCE"
        ? `WITHIN STRIKING DISTANCE: ${pctBelow.toFixed(1)}% below the 52-week high — the 5–15% band where the leaders are bought, never chased [SW-142]`
        : tier === "WITHIN_25"
          ? `${pctBelow.toFixed(1)}% below the 52-week high — inside the template's 25% band but NOT in the 5–15% striking-distance tier [SW-125 · SW-142]`
          : `${pctBelow.toFixed(1)}% below the 52-week high — outside the 25% band: this name is not on the leader list [SW-125 · SW-142]`;
  return { pctBelow52wHigh: Number(pctBelow.toFixed(2)), tier, note };
}

export function minerviniMarketTimingGate(
  indexBars: ReadonlyArray<PatternBar>,
  leadersAboveOwn200DmaPct: number | null = null,
): MarketTimingRead {
  const clean = cleanBars(indexBars);
  const n = clean.length;
  if (n < TIMING_WINDOW_BARS + 1) {
    return {
      upDayVolRatio: null,
      rallyVolumeConfirms: null,
      downDaysLast25: null,
      distributionLean: null,
      indexAbove200Dma: null,
      verdict: "ABSTAINS",
      note: `Market timing ABSTAINS — ${n} usable index bars (needs ≥ ${TIMING_WINDOW_BARS + 1}). [SW-384 · SW-392 · SW-381]`,
    };
  }
  const closes = clean.map((b) => b.c);
  const last = closes[n - 1]!;
  const win = clean.slice(-(TIMING_WINDOW_BARS + 1));
  let upDayVol = 0;
  let downDayVol = 0;
  let upDays = 0;
  let downDays = 0;
  let decided = 0;
  for (let i = 1; i < win.length; i++) {
    const chg = win[i]!.c - win[i - 1]!.c;
    if (chg > 0) {
      upDays++;
      decided++;
      if (Number.isFinite(win[i]!.v) && win[i]!.v > 0) upDayVol += win[i]!.v;
    } else if (chg < 0) {
      downDays++;
      decided++;
      if (Number.isFinite(win[i]!.v) && win[i]!.v > 0) downDayVol += win[i]!.v;
    }
  }
  const hasVol = upDayVol > 0 && downDayVol > 0;
  const upDayVolRatio = hasVol ? upDayVol / downDayVol : null;
  const rallyVolumeConfirms =
    upDayVol > 0 && downDayVol === 0 ? true : hasVol ? upDayVol / downDayVol > 1 : null;
  const sma200 = closes.length >= 200 ? sma(closes, 200, n - 1) : null;
  const indexAbove200Dma = sma200 != null ? last > sma200 : null;
  const downDaysLast25 = downDays;
  const distributionLean = decided >= TIMING_WINDOW_BARS * 0.6 ? downDays > upDays : null;

  const parts: string[] = [];
  parts.push(
    rallyVolumeConfirms === null
      ? "the rally-confirmation volume leg abstains (no usable index volume stored)"
      : downDayVol === 0 && upDayVol > 0
        ? `every decided session in the window closed UP (no pullback to test the volume leg — the up-volume dominates by definition) [SW-384]`
        : `up-day volume ${rallyVolumeConfirms ? "EXCEEDS" : "TRAILS"} down-day volume ${upDayVolRatio != null ? `(${upDayVolRatio.toFixed(2)}×)` : ""} over the last ${TIMING_WINDOW_BARS} sessions [SW-384]`,
  );
  parts.push(
    `${downDays} down days in the last ${TIMING_WINDOW_BARS} sessions${distributionLean === true ? " — a distribution lean (pullbacks outnumber advances)" : ""}`,
  );
  if (indexAbove200Dma != null) {
    parts.push(
      `the index sits ${indexAbove200Dma ? "above" : "below"} its 200-DMA${indexAbove200Dma ? "" : ` — the bear-market regime where only leaders above their OWN 200-day lines with strong RS are buyable [SW-392]`}`,
    );
  } else {
    parts.push("the index 200-DMA leg abstains (< 200 stored sessions)");
  }
  if (leadersAboveOwn200DmaPct != null) {
    parts.push(
      `${leadersAboveOwn200DmaPct.toFixed(0)}% of the board's candidates sit above their own 200-DMA${leadersAboveOwn200DmaPct >= 40 ? " — leaders acting well even as the index lags [SW-392 · SW-381]" : ""}`,
    );
  }

  let verdict: MarketTimingRead["verdict"];
  if (rallyVolumeConfirms === true && distributionLean !== true && indexAbove200Dma !== false) {
    verdict = "FAVORS_ENTRIES";
  } else if (rallyVolumeConfirms === false || distributionLean === true) {
    verdict = "CAUTION";
  } else if (indexAbove200Dma === false && leadersAboveOwn200DmaPct != null && leadersAboveOwn200DmaPct >= 40) {
    verdict = "NEUTRAL";
  } else {
    verdict = "NEUTRAL";
  }
  const verdictLine =
    verdict === "FAVORS_ENTRIES"
      ? "VERDICT: FAVORS ENTRIES — the rally-confirmation volume rule holds [SW-384]"
      : verdict === "CAUTION"
        ? "VERDICT: CAUTION — the tape's volume/vote legs do not confirm the rally; smaller sizes, tighter stops [SW-384]"
        : verdict === "NEUTRAL"
          ? "VERDICT: NEUTRAL — no confirmation either way; the watch list multiplies while the tape decides [SW-381 · SW-392]"
          : "VERDICT: ABSTAINS";
  return {
    upDayVolRatio: upDayVolRatio != null ? Number(upDayVolRatio.toFixed(3)) : null,
    rallyVolumeConfirms,
    downDaysLast25,
    distributionLean,
    indexAbove200Dma,
    verdict,
    note: `${parts.join(" · ")}. ${verdictLine} [Mark Minervini market-timing rules — MARK MINIRVINI SWING AI.json]`,
  };
}

export function minerviniSellRuleChecklist(bars: ReadonlyArray<PatternBar>): SellRuleChecklistRead {
  const clean = cleanBars(bars);
  const n = clean.length;
  const abstain = (why: string): SellRuleChecklistRead => ({
    upDaySharePct: null,
    upDayExtension: null,
    largestUpDay: null,
    largestSpread: null,
    warnings: [],
    verdict: "ABSTAINS",
    note: `Sell-rule checklist ABSTAINS — ${why} [SW-322 · SW-323 · SW-77]`,
  });
  if (n < SELL_UPDAY_WINDOW_BARS + 1) {
    return abstain(`insufficient history: ${n} usable bars.`);
  }
  const win = clean.slice(-(SELL_UPDAY_WINDOW_BARS + 1));
  let up = 0;
  let down = 0;
  for (let i = 1; i < win.length; i++) {
    if (win[i]!.c > win[i - 1]!.c) up++;
    else if (win[i]!.c < win[i - 1]!.c) down++;
  }
  const decided = up + down;
  if (decided < SELL_UPDAY_MIN_DECIDED) {
    return abstain(`only ${decided} decided sessions in the last ${SELL_UPDAY_WINDOW_BARS} (needs ≥ ${SELL_UPDAY_MIN_DECIDED}).`);
  }
  const upDaySharePct = (up / decided) * 100;
  const upDayExtension = upDaySharePct >= SELL_UPDAY_SHARE_PCT;

  let lastUpPct = 0;
  let maxUpPct = 0;
  let lastSpread = 0;
  let maxSpread = 0;
  const extWin = clean.slice(-63);
  for (let i = 1; i < extWin.length; i++) {
    const chgPct = ((extWin[i]!.c - extWin[i - 1]!.c) / extWin[i - 1]!.c) * 100;
    const spreadPct = ((extWin[i]!.h - extWin[i]!.l) / extWin[i]!.c) * 100;
    const isLast = i === extWin.length - 1;
    if (chgPct > 0) {
      if (isLast) {
        lastUpPct = chgPct;
      }
      if (chgPct > maxUpPct) maxUpPct = chgPct;
    }
    if (isLast) lastSpread = spreadPct;
    if (spreadPct > maxSpread) {
      maxSpread = spreadPct;
    }
  }
  const lastBarUp = extWin[extWin.length - 1]!.c > extWin[extWin.length - 2]!.c;
  const largestUpDay = lastBarUp && lastUpPct > 0 && lastUpPct >= maxUpPct - 0.001 && lastUpPct >= 3;
  const largestSpread = lastSpread > 0 && lastSpread >= maxSpread - 0.001 && lastSpread >= 5;

  const warnings: string[] = [];
  if (upDayExtension) {
    warnings.push(
      `${upDaySharePct.toFixed(0)}% up days over the last ${decided} sessions — the 70%+ extension count that marks an overextended advance [SW-322]`,
    );
  }
  if (largestUpDay) {
    warnings.push(
      `the latest bar is the LARGEST up day (+${lastUpPct.toFixed(1)}%) of the 63-bar window — that last blast of momentum usually marks the top [SW-323]`,
    );
  }
  if (largestSpread) {
    warnings.push(
      `the latest bar carries the widest daily spread of the 63-bar window (${lastSpread.toFixed(1)}% high-to-low) — erratic, loose action [SW-323]`,
    );
  }
  const verdict: SellRuleChecklistRead["verdict"] =
    warnings.length >= 2 ? "SELL_WATCH" : warnings.length === 1 ? "CAUTION" : "CLEAN";
  const note =
    warnings.length === 0
      ? `Sell-rule checklist CLEAN — up-day share ${upDaySharePct.toFixed(0)}% (< ${SELL_UPDAY_SHARE_PCT}%), the latest bar is neither the largest up day nor the widest spread of the window. [SW-322 · SW-323 · SW-77]`
      : `Sell-rule checklist: ${warnings.length} warning(s) — ${warnings.join("; ")}. The more signals that converge, the more aggressively sell into strength [SW-77]. [SW-322 · SW-323 · SW-77 — MARK MINIRVINI SWING AI.json]`;
  return {
    upDaySharePct: Number(upDaySharePct.toFixed(1)),
    upDayExtension,
    largestUpDay,
    largestSpread,
    warnings,
    verdict,
    note,
  };
}

export function minerviniVelocityMath(input: VelocityMathInput): VelocityMathRead {
  const winRate = input.winRatePct;
  const avgGain = input.avgGainPct;
  const avgLoss = input.avgLossPct;
  const usable = winRate != null && avgGain != null && avgLoss != null && winRate > 0 && winRate < 100 && avgGain > 0 && avgLoss > 0;
  const expectancyPct = usable ? (winRate / 100) * avgGain - (1 - winRate / 100) * avgLoss : null;
  const payoffRatio = usable && avgLoss > 0 ? avgGain / avgLoss : null;

  const requiredRecoveryPct = new Map<string, number>();
  for (const loss of [5, 10, 20, 33, 50, 75]) {
    requiredRecoveryPct.set(`-${loss}%`, Number(((1 / (1 - loss / 100) - 1) * 100).toFixed(1)));
  }

  const optimalRatioNote = usable
    ? `At a ${winRate.toFixed(0)}% batting average the canon's measured optimums: 50% → 48%/24% (2:1), 40% → 20%/10% (2:1 but smaller both ways); you run ${avgGain.toFixed(1)}%/${avgLoss.toFixed(1)}% (${payoffRatio != null ? payoffRatio.toFixed(2) : "—"}:1) — ${
        payoffRatio != null && payoffRatio >= 2 ? "at or above the 2:1 discipline" : "BELOW the 2:1 discipline — contain losses to half your gains [SW-407]"
      } [SW-407]`
    : `The optimal gain/loss ratios need win rate, average gain and average loss — abstains until a closed-trade record exists. [SW-407]`;

  const compoundingLadder = VELOCITY_LADDER_STOPS.map((s) => ({
    label: s.label,
    totalReturnPct: Number((s.legs.reduce((acc, r) => acc * (1 + r / 100), 1) * 100 - 100).toFixed(1)),
  }));

  const expectancyLine = usable
    ? `Expectancy = ${(winRate / 100).toFixed(2)} × ${avgGain.toFixed(1)}% − ${(1 - winRate / 100).toFixed(2)} × ${avgLoss.toFixed(1)}% = ${expectancyPct != null ? (expectancyPct >= 0 ? "+" : "") + expectancyPct.toFixed(2) : "—"}% per trade [SW-398]`
    : "Expectancy abstains — no closed-trade statistics supplied (win rate / average gain / average loss). [SW-398]";
  const ladderLine = `The velocity ladder: ${compoundingLadder.map((l) => `${l.label} = +${l.totalReturnPct}%`).join(" · ")} — turnover with an edge compounds; a 10% monthly clip more than triples the account in a year [SW-118 · SW-410]`;
  const recoveryLine = `Loss-recovery math: ${[...requiredRecoveryPct.entries()].slice(0, 3).map(([k, v]) => `${k} needs +${v}%`).join(", ")} — your money in a stock is always 100% at risk [SW-401]`;

  return {
    expectancyPct: expectancyPct != null ? Number(expectancyPct.toFixed(2)) : null,
    payoffRatio: payoffRatio != null ? Number(payoffRatio.toFixed(2)) : null,
    requiredRecoveryPct,
    optimalRatioNote,
    compoundingLadder,
    note: `${expectancyLine}. ${optimalRatioNote} ${ladderLine}. ${recoveryLine}. [Mark Minervini formulas — MARK MINIRVINI SWING AI.json]`,
  };
}

export function minerviniRulesSelfTest(): { checks: Array<{ name: string; pass: boolean }>; allPass: boolean } {
  const checks: Array<{ name: string; pass: boolean }> = [];
  const mk = (n: number, c: number) => Array.from({ length: n }, (_, i) => ({ dateKey: `d${i}`, o: c, h: c, l: c, c, v: 1000 }) as PatternBar);
  checks.push({ name: "stage abstains under 210 bars", pass: minerviniStageAnalysis(mk(100, 50)).stage === null });
  const flat = mk(330, 100);
  const flatRead = minerviniStageAnalysis(flat);
  checks.push({ name: "flat tape reads Stage 1 (not 2)", pass: flatRead.stage === 1 });
  const up: PatternBar[] = [];
  for (let i = 0; i < 340; i++) {
    const c = 100 + i * 1.2 + Math.sin(i / 5) * 3;
    up.push({ dateKey: `u${i}`, o: c, h: c + 2, l: c - 2, c, v: i % 7 === 0 ? 5000 : 1000 + i });
  }
  const upRead = minerviniStageAnalysis(up);
  checks.push({ name: "steady advance reads Stage 2", pass: upRead.stage === 2 });
  checks.push({ name: "Stage 2 is buyable", pass: upRead.buyable === true });
  checks.push({ name: "up-tape transition checklist passes", pass: upRead.transitionPassed === true });
  const down: PatternBar[] = [];
  for (let i = 0; i < 340; i++) {
    const c = 900 - i * 1.4 + Math.sin(i / 5) * 3;
    down.push({ dateKey: `d${i}`, o: c, h: c + 2, l: c - 2, c, v: 1000 });
  }
  checks.push({ name: "steady decline reads Stage 4", pass: minerviniStageAnalysis(down).stage === 4 });
  const prox = minerviniFiftyTwoWeekProximity(up);
  checks.push({ name: "up tape at new highs → NEW_HIGH tier", pass: prox.tier === "NEW_HIGH" });
  const proxFar = minerviniFiftyTwoWeekProximity(down);
  checks.push({ name: "declining tape → FAR tier", pass: proxFar.tier === "FAR" });
  const timing = minerviniMarketTimingGate(up);
  checks.push({ name: "timing gate on up tape favors entries", pass: timing.verdict === "FAVORS_ENTRIES" });
  const vel = minerviniVelocityMath({ winRatePct: 50, avgGainPct: 20, avgLossPct: 10 });
  checks.push({ name: "velocity expectancy 50/20/10 = +5%", pass: vel.expectancyPct === 5 });
  const vel2 = minerviniVelocityMath({ winRatePct: 40, avgGainPct: 20, avgLossPct: 10 });
  checks.push({ name: "velocity expectancy 40/20/10 = +2%", pass: vel2.expectancyPct === 2 });
  const lad = vel.compoundingLadder?.find((l) => l.label.startsWith("twelve"));
  checks.push({ name: "twelve 10% legs compound to +213.8%", pass: lad != null && Math.abs(lad.totalReturnPct - 213.8) < 0.2 });
  const rec = vel.requiredRecoveryPct.get("-33%");
  checks.push({ name: "recovery after -33% = +49.3%", pass: rec === 49.3 });
  const sell = minerviniSellRuleChecklist(mk(40, 100));
  checks.push({ name: "flat tape sell checklist abstains or clean", pass: sell.verdict === "ABSTAINS" || sell.verdict === "CLEAN" });
  return { checks, allPass: checks.every((c) => c.pass) };
}
