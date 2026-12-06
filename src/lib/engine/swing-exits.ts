export interface ExitBar {
  dateKey: string;

  h: number;
  l: number;
  c: number;
}

export interface ChandelierRead {

  stopPrice: number | null;

  anchorHigh: number | null;

  barsSinceHigh: number;
  note: string;
}

export interface TimeStopRead {
  verdict: "WITHIN_WINDOW" | "REVIEW" | "TIME_EXIT";
  barsHeld: number;
  note: string;
}

export interface HardLossStopRead {

  breached: boolean | null;
  stopPrice: number | null;

  lossPctIfBreached: number | null;
  note: string;
}

export interface SwingExitAssembly {
  chandelier: ChandelierRead;
  time: TimeStopRead;
  hardLoss: HardLossStopRead;
  strongestSignal: "CHANDELIER" | "TIME" | "HARDLOSS" | "NONE";

  summary: string;
}

const CHANDELIER_DEFAULT_MULT = 3;

const CHANDELIER_DEFAULT_PERIOD = 22;

const EXPECTED_MOVE_BARS_DEFAULT = 4;

const HARD_LOSS_STOP_PCT_DEFAULT = 7.5;

const ADVISORY_LINE =
  "This is an advisory overlay — never an auto-sell; signals advise, the human decides.";

function fmt(x: number): string {
  return x.toFixed(2);
}

export function chandelierExit(
  bars: ReadonlyArray<ExitBar>,
  entryPrice: number,
  atr: number | null,
  mult: number = CHANDELIER_DEFAULT_MULT,
  period: number = CHANDELIER_DEFAULT_PERIOD,
): ChandelierRead {

  if (!Number.isInteger(period) || period < 1) {
    return {
      stopPrice: null,
      anchorHigh: null,
      barsSinceHigh: 0,
      note: `Chandelier refused: the lookback period supplied (${period}) is not a whole number of at least 1 bar, so no anchor high and no stop can be formed. ${ADVISORY_LINE}`,
    };
  }

  const windowBars = bars.slice(-period);

  let anchorHigh: number | null = null;
  let anchorIdx = -1;
  let unusable = 0;
  for (let i = 0; i < windowBars.length; i++) {
    const h = windowBars[i].h;
    if (!Number.isFinite(h) || h <= 0) {
      unusable += 1;
      continue;
    }
    if (anchorHigh === null || h >= anchorHigh) {
      anchorHigh = h;
      anchorIdx = i;
    }
  }
  const excludedNote =
    unusable > 0
      ? ` (${unusable} of the ${windowBars.length} window bars had an unusable high and were excluded from the anchor)`
      : "";

  if (anchorHigh === null) {
    return {
      stopPrice: null,
      anchorHigh: null,
      barsSinceHigh: 0,
      note: `Chandelier refused: no usable bars in the last ${period}-bar lookback (${windowBars.length === 0 ? "the bar list is empty" : `all ${windowBars.length} supplied bars have an unusable high`}) — no anchor high, no stop. ${ADVISORY_LINE}`,
    };
  }

  const barsSinceHigh = windowBars.length - 1 - anchorIdx;
  const anchorPhrase = `Anchor high ${fmt(anchorHigh)} over the last ${windowBars.length} bars, ${barsSinceHigh} bars since the high${excludedNote}`;

  if (atr == null || !Number.isFinite(atr) || atr <= 0) {
    return {
      stopPrice: null,
      anchorHigh,
      barsSinceHigh,
      note: `${anchorPhrase} — but no usable ATR was supplied (null, non-finite or non-positive), and a chandelier distance without a volatility reading is a guess: stopPrice is null, never guessed. ${ADVISORY_LINE}`,
    };
  }

  if (!Number.isFinite(mult) || mult <= 0) {
    return {
      stopPrice: null,
      anchorHigh,
      barsSinceHigh,
      note: `${anchorPhrase} — but the multiplier supplied (${mult}) is not a usable positive number, so the stop distance is undefined: stopPrice is null, never guessed. ${ADVISORY_LINE}`,
    };
  }

  const computedStop = anchorHigh - mult * atr;
  const entryOk = Number.isFinite(entryPrice) && entryPrice > 0;
  const floor = entryOk ? entryPrice - mult * atr : null;
  const stopPrice = floor === null ? computedStop : Math.max(computedStop, floor);

  const floorClause =
    floor === null
      ? ` — the entry-derived never-below floor could not be formed (the entry price supplied, ${entryPrice}, is not a usable positive number), so this stop is quoted WITHOUT the floor: treat it with that caveat`
      : floor > computedStop
        ? ` — the entry-derived floor (entry ${fmt(entryPrice)} − ${String(mult)} × ATR ${fmt(atr)} = ${fmt(floor)}) is higher, so the floor wins and the stop is held at ${fmt(stopPrice)}: a chandelier stop never moves down`
        : ` — the entry-derived floor (entry ${fmt(entryPrice)} − ${String(mult)} × ATR ${fmt(atr)} = ${fmt(floor)}) sits below, so the computed stop stands: a chandelier stop never moves down`;

  return {
    stopPrice,
    anchorHigh,
    barsSinceHigh,
    note: `Chandelier stop ${fmt(stopPrice)}: anchor high ${fmt(anchorHigh)} over the last ${windowBars.length} bars − ${String(mult)} × ATR ${fmt(atr)} = ${fmt(computedStop)}${floorClause}. ${barsSinceHigh} bars since the anchor high${excludedNote}. ${ADVISORY_LINE}`,
  };
}

export function timeStop(
  barsHeld: number,
  expectedMoveBars: number = EXPECTED_MOVE_BARS_DEFAULT,
): TimeStopRead {
  const heldOk = Number.isFinite(barsHeld) && barsHeld >= 0;
  const expOk = Number.isFinite(expectedMoveBars) && expectedMoveBars > 0;

  if (!heldOk || !expOk) {
    const problems: string[] = [];
    if (!heldOk) problems.push(`bars held (${barsHeld}) is not a usable count (negative or non-finite)`);
    if (!expOk) problems.push(`the expected-move window (${expectedMoveBars} bars) is not a usable positive number`);
    return {
      verdict: "WITHIN_WINDOW",
      barsHeld: heldOk ? barsHeld : 0,
      note: `Time stop refused: ${problems.join("; and ")}. No honest verdict can be formed, so the engine claims NO time exit — the non-firing state is deliberate: a bad number must never become a sell signal${heldOk ? "" : " (barsHeld is echoed as 0 because the supplied value is unusable)"}. ${ADVISORY_LINE}`,
    };
  }

  const grace = 2 * expectedMoveBars;

  if (barsHeld <= expectedMoveBars) {
    return {
      verdict: "WITHIN_WINDOW",
      barsHeld,
      note: `${barsHeld} bars held vs the ${expectedMoveBars}-bar expected window — still inside the window the trade was entered for; the move has time to work. ${ADVISORY_LINE}`,
    };
  }
  if (barsHeld <= grace) {
    return {
      verdict: "REVIEW",
      barsHeld,
      note: `${barsHeld} bars held vs the ${expectedMoveBars}-bar expected window — past the expected move but inside the 2× grace band (up to ${grace} bars): a review point, not an exit; the trade must show its move or give up its seat. ${ADVISORY_LINE}`,
    };
  }
  return {
    verdict: "TIME_EXIT",
    barsHeld,
    note: `${barsHeld} bars held vs the ${expectedMoveBars}-bar expected window — beyond the 2× grace band (${grace} bars): a swing that has not worked within twice its own window is dead money, and capital rotation beats hope. ${ADVISORY_LINE}`,
  };
}

export function hardLossStop(
  entryPrice: number,
  latestClose: number | null,
  stopPct: number = HARD_LOSS_STOP_PCT_DEFAULT,
): HardLossStopRead {
  const entryOk = Number.isFinite(entryPrice) && entryPrice > 0;
  const pctOk = Number.isFinite(stopPct) && stopPct > 0 && stopPct < 100;

  if (!entryOk || !pctOk) {
    const problems: string[] = [];
    if (!entryOk) problems.push(`the entry price (${entryPrice}) is not a usable positive number`);
    if (!pctOk) problems.push(`the stop percentage (${stopPct}%) is not a usable number between 0 and 100`);
    return {
      breached: null,
      stopPrice: null,
      lossPctIfBreached: null,
      note: `Hard-loss line refused: ${problems.join("; and ")} — no stop line can be formed, so nothing is tested and nothing is assumed breached — the app's own hard-loss discipline — losses beyond the line are never averaged down. ${ADVISORY_LINE}`,
    };
  }

  const stopPrice = entryPrice - (entryPrice * stopPct) / 100;

  const close: number | null =
    latestClose !== null && Number.isFinite(latestClose) && latestClose > 0 ? latestClose : null;

  if (close === null) {
    return {
      breached: null,
      stopPrice,
      lossPctIfBreached: null,
      note: `Hard-loss line ${fmt(stopPrice)} = entry ${fmt(entryPrice)} × (1 − ${String(stopPct)}%) — no usable latest close was supplied, so the line stands untested (breached is null, never guessed) — the app's own hard-loss discipline — losses beyond the line are never averaged down. ${ADVISORY_LINE}`,
    };
  }

  const breached = close <= stopPrice;
  if (!breached) {
    return {
      breached: false,
      stopPrice,
      lossPctIfBreached: null,
      note: `Hard-loss line ${fmt(stopPrice)} = entry ${fmt(entryPrice)} × (1 − ${String(stopPct)}%); latest close ${fmt(close)} is above the line — not breached — the app's own hard-loss discipline — losses beyond the line are never averaged down. ${ADVISORY_LINE}`,
    };
  }

  const lossPctIfBreached = ((entryPrice - close) / entryPrice) * 100;
  return {
    breached: true,
    stopPrice,
    lossPctIfBreached,
    note: `Hard-loss line ${fmt(stopPrice)} = entry ${fmt(entryPrice)} × (1 − ${String(stopPct)}%); latest close ${fmt(close)} is at or below the line — BREACHED, a ${fmt(lossPctIfBreached)}% loss if exited at that close — the app's own hard-loss discipline — losses beyond the line are never averaged down. ${ADVISORY_LINE}`,
  };
}

export function assembleSwingExits(
  bars: ReadonlyArray<ExitBar>,
  entryPrice: number,
  barsHeld: number,
  latestClose: number | null,
  atr: number | null,
): SwingExitAssembly {
  const chandelier = chandelierExit(bars, entryPrice, atr);
  const time = timeStop(barsHeld);
  const hardLoss = hardLossStop(entryPrice, latestClose);

  const close: number | null =
    latestClose !== null && Number.isFinite(latestClose) && latestClose > 0 ? latestClose : null;

  const chandelierFired =
    close !== null && chandelier.stopPrice !== null && close <= chandelier.stopPrice;

  let strongestSignal: SwingExitAssembly["strongestSignal"] = "NONE";
  if (hardLoss.breached === true) strongestSignal = "HARDLOSS";
  else if (time.verdict === "TIME_EXIT") strongestSignal = "TIME";
  else if (chandelierFired) strongestSignal = "CHANDELIER";

  const parts: string[] = [];

  if (chandelier.stopPrice !== null && chandelier.anchorHigh !== null) {
    const chandelierClause =
      close === null
        ? "no usable latest close to test it against"
        : chandelierFired
          ? `the latest close ${fmt(close)} is at or below it`
          : `the latest close ${fmt(close)} is above it`;
    parts.push(
      `Chandelier: stop ${fmt(chandelier.stopPrice)} from the anchor high ${fmt(chandelier.anchorHigh)} over the last ${CHANDELIER_DEFAULT_PERIOD} bars (or all there are) minus ${String(CHANDELIER_DEFAULT_MULT)} × ATR, ${chandelier.barsSinceHigh} bars since the high — ${chandelierClause}.`
    );
  } else {
    parts.push(
      "Chandelier: no stop is quoted — the reason is in the chandelier note (an empty lookback, an unusable ATR or an invalid parameter; a stop is never guessed)."
    );
  }

  const heldOk = Number.isFinite(barsHeld) && barsHeld >= 0;
  if (!heldOk) {
    parts.push(
      "Time: the bars-held count is not a usable number — no time verdict is claimed (the time note says why)."
    );
  } else {
    const timeClause =
      time.verdict === "WITHIN_WINDOW"
        ? "still inside its window"
        : time.verdict === "REVIEW"
          ? "past the expected move, inside the 2× grace band — review"
          : "beyond twice its window — capital rotation beats hope";
    parts.push(
      `Time: ${time.barsHeld} bars held vs the ${EXPECTED_MOVE_BARS_DEFAULT}-bar expected window — ${timeClause}.`
    );
  }

  if (hardLoss.stopPrice === null) {
    parts.push("Hard loss: no line can be formed — the reason is in the hard-loss note.");
  } else if (hardLoss.breached === true) {
    parts.push(
      `Hard loss: the ${String(HARD_LOSS_STOP_PCT_DEFAULT)}% line at ${fmt(hardLoss.stopPrice)} is breached${close === null ? "" : ` at ${fmt(close)}`}${hardLoss.lossPctIfBreached === null ? "" : ` — a ${fmt(hardLoss.lossPctIfBreached)}% loss if exited there`} — the hard-loss discipline, never averaged down.`
    );
  } else if (hardLoss.breached === false) {
    parts.push(
      `Hard loss: the ${String(HARD_LOSS_STOP_PCT_DEFAULT)}% line at ${fmt(hardLoss.stopPrice)} holds${close === null ? "" : ` — latest close ${fmt(close)} is above it`}.`
    );
  } else {
    parts.push(
      `Hard loss: the ${String(HARD_LOSS_STOP_PCT_DEFAULT)}% line at ${fmt(hardLoss.stopPrice)} stands untested — no usable latest close.`
    );
  }

  const strongestClause =
    strongestSignal === "HARDLOSS"
      ? "the hard-loss line is breached — the first discipline a swing answers to"
      : strongestSignal === "TIME"
        ? "the position has outlived twice its expected window — dead money"
        : strongestSignal === "CHANDELIER"
          ? "price has closed at or below the trailing stop"
          : "no mechanical exit condition is firing";
  parts.push(`Strongest signal: ${strongestSignal} — ${strongestClause}.`);

  const summary = `${parts.join(" ")} ${ADVISORY_LINE}`;

  return { chandelier, time, hardLoss, strongestSignal, summary };
}
