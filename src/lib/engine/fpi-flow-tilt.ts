import { parseStrictDateKeyMs } from "../date-key";

export interface FpiFlowObs {

  dateKey: string;

  equityNetCr: number | null;

  aucEquityCr?: number | null;
}

export interface FpiFlowTilt {

  tilt: number | null;
  verdict: string;

  sampleCount: number;

  windowNetCr: number | null;

  latestAucCr: number | null;
  notes: string[];
}

export const FPI_WINDOW_FORTNIGHTS = 6;

export const FPI_MIN_FORTNIGHTS = 4;

export const FPI_MIN_ABS_TILT = 0.34;

const parseDateKeyMs = parseStrictDateKeyMs;

function isFiniteNumber(v: unknown): v is number {
  return typeof v === "number" && Number.isFinite(v);
}

export function fpiFlowTilt(
  sectorLabel: string,
  obs: ReadonlyArray<FpiFlowObs>,
  asOfKey: string,
): FpiFlowTilt {
  const sector = typeof sectorLabel === "string" && sectorLabel.trim().length > 0 ? sectorLabel.trim() : "(unnamed sector)";
  const notes: string[] = ["FPI flows are positioning, not fundamentals — foreign money chases and reverses; this is evidence of direction, never a forecast"];

  const asOfMs = parseDateKeyMs(asOfKey);
  if (asOfMs === null) {
    notes.push(`the as-of key "${asOfKey}" is not a valid YYYY-MM-DD calendar date — no window could be established`);
    return {
      tilt: null,
      verdict: `ABSTAIN — as-of key "${asOfKey}" is not a valid YYYY-MM-DD date; the ${sector} FPI window cannot be formed.`,
      sampleCount: 0,
      windowNetCr: null,
      latestAucCr: null,
      notes,
    };
  }

  const byDate = new Map<string, FpiFlowObs>();
  let droppedDate = 0;
  let future = 0;
  for (const o of obs) {
    if (o == null || parseDateKeyMs(o.dateKey) === null) {
      droppedDate++;
      continue;
    }
    byDate.set(o.dateKey, o);
  }
  const inWindow: FpiFlowObs[] = [];
  for (const [key, o] of byDate) {
    const ms = parseDateKeyMs(key)!;
    if (ms > asOfMs) {
      future++;
      continue;
    }
    inWindow.push(o);
  }
  if (droppedDate > 0) notes.push(`${droppedDate} row(s) had an unparseable dateKey and were dropped entirely`);
  if (future > 0) notes.push(`${future} row(s) are dated after the as-of date and were excluded — no look-ahead`);

  inWindow.sort((a, b) => (a.dateKey < b.dateKey ? 1 : a.dateKey > b.dateKey ? -1 : 0));
  const window = inWindow.slice(0, FPI_WINDOW_FORTNIGHTS);
  const sampleCount = window.length;

  if (sampleCount === 0) {
    notes.push(`stale window: 0 ${sector} rows on or before ${asOfKey}`);
    return {
      tilt: null,
      verdict: `ABSTAIN — no stored ${sector} FPI fortnight rows on or before ${asOfKey}; an evidence tilt is withheld rather than invented.`,
      sampleCount: 0,
      windowNetCr: null,
      latestAucCr: null,
      notes,
    };
  }

  let signSum = 0;
  let nullCells = 0;
  let windowNetCr = 0;
  let netUsable = 0;
  let latestAucCr: number | null = null;
  for (const o of window) {
    if (latestAucCr === null && isFiniteNumber(o.aucEquityCr) && (o.aucEquityCr as number) > 0) {
      latestAucCr = o.aucEquityCr as number;
    }
    if (!isFiniteNumber(o.equityNetCr)) {
      nullCells++;
      continue;
    }
    const v = o.equityNetCr as number;
    signSum += Math.sign(v);
    windowNetCr += v;
    netUsable++;
  }
  if (nullCells > 0) notes.push(`${nullCells} of ${sampleCount} in-window row(s) carry a NULL net-flow cell (NSDL's own blank) — they contribute 0 and are counted, never guessed`);
  if (netUsable === 0) {
    notes.push("every in-window row is blank — no measured flow at all");
    return {
      tilt: null,
      verdict: `ABSTAIN — ${sampleCount} ${sector} row(s) in the window but every net-flow cell is blank (NSDL served no figure); no tilt is zero-filled from nothing.`,
      sampleCount,
      windowNetCr: null,
      latestAucCr,
      notes,
    };
  }

  if (sampleCount < FPI_MIN_FORTNIGHTS) {
    notes.push(`only ${sampleCount} in-window row(s) (< ${FPI_MIN_FORTNIGHTS}) — persistence from fewer reads is decoration`);
    return {
      tilt: null,
      verdict: `ABSTAIN — only ${sampleCount} ${sector} FPI row(s) in the ~${Math.round(FPI_WINDOW_FORTNIGHTS * 15)}-day window (needs ≥ ${FPI_MIN_FORTNIGHTS}); the persistence read is withheld, not guessed.`,
      sampleCount,
      windowNetCr: netUsable > 0 ? windowNetCr : null,
      latestAucCr,
      notes,
    };
  }

  const raw = signSum / sampleCount;
  if (Math.abs(raw) < FPI_MIN_ABS_TILT) {
    notes.push(`persistence ${raw.toFixed(2)} sits inside the ±${FPI_MIN_ABS_TILT} two-sided band — money is entering AND leaving; no lean claimed`);
    return {
      tilt: null,
      verdict: `ABSTAIN — ${sector} FPI flows over the last ${sampleCount} fortnights are two-sided (persistence ${raw.toFixed(2)} inside the ±${FPI_MIN_ABS_TILT} band); no direction is claimed.`,
      sampleCount,
      windowNetCr,
      latestAucCr,
      notes,
    };
  }

  const tilt = Math.max(-1, Math.min(1, raw));
  const buys = window.filter((o) => isFiniteNumber(o.equityNetCr) && (o.equityNetCr as number) > 0).length;
  const sells = window.filter((o) => isFiniteNumber(o.equityNetCr) && (o.equityNetCr as number) < 0).length;
  const cr = (v: number): string => `₹${v >= 0 ? "" : "−"}${Math.abs(v).toLocaleString("en-IN", { maximumFractionDigits: 0 })} cr`;
  const aucClause =
    latestAucCr !== null && latestAucCr > 0
      ? ` — the window's net flow equals ${((Math.abs(windowNetCr) / latestAucCr) * 100).toFixed(2)}% of the sector's latest foreign custody (₹${latestAucCr.toLocaleString("en-IN", { maximumFractionDigits: 0 })} cr AUC, context only)`
      : " — the sector's AUC leg is absent (context only, never in the math)";

  const verdict =
    `FPI SECTOR-FLOW TILT ${tilt > 0 ? "+" : ""}${tilt.toFixed(2)} (${tilt > 0 ? "persistent foreign BUYING" : "persistent foreign SELLING"}) — ${sector}: ${buys} buying and ${sells} selling fortnight(s) of ${sampleCount} in the ~${Math.round(FPI_WINDOW_FORTNIGHTS * 15)}-day window ending ${asOfKey}, net ${cr(windowNetCr)}${aucClause}. Sign-persistence only: every fortnight votes ±1, tilt = Σ/n = (${signSum})/${sampleCount}.`;

  return { tilt, verdict, sampleCount, windowNetCr, latestAucCr, notes };
}
