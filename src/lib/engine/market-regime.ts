import { clamp } from "./math";

import type { FrothGaugeResult } from "./froth-gauge";

export interface MarketFlowRow {

  dateKey: string;

  fiiNetCr: number | null;

  diiNetCr: number | null;

  niftyClose?: number | null;
}

export interface IndicatorRow {

  dateKey: string;

  value: number;
}

export interface MarketRegimeOptions {

  windowDays?: number;
}

export type FrothRegimeLeg = FrothGaugeResult;

export interface MacroSeriesInput {

  repoRate?: IndicatorRow[];

  cpiYoy?: IndicatorRow[];

  brentCrude?: IndicatorRow[];

  usdInr?: IndicatorRow[];

  spx?: IndicatorRow[] | null;

  gsec2y?: IndicatorRow[] | null;
}

export interface MacroSignalSummary {
  series: "REPO_RATE" | "CPI_YOY" | "BRENT_CRUDE" | "USDINR" | "SPX" | "GSEC_2S10S";

  latest: number | null;

  changeOverWindow: number | null;

  verdict: string;

  tiltPct: number;

  note: string | null;
}

export type MarketFlowVerdict =
  | "STRONG BUYING"
  | "BUYING"
  | "NEUTRAL"
  | "SELLING"
  | "STRONG SELLING"
  | "NO DATA";

export type GsecRateVerdict =
  | "RISING (rate headwind)"
  | "FALLING (rate tailwind)"
  | "FLAT"
  | "NO DATA";

export interface MarketRegimeResult {

  windowDays: number;

  flowDays: number | null;

  fiiNetWindowCr: number | null;

  diiNetWindowCr: number | null;

  combinedNetWindowCr: number | null;

  fiiStreakDays: number | null;

  diiStreakDays: number | null;
  fiiVerdict: MarketFlowVerdict;
  diiVerdict: MarketFlowVerdict;

  gsecYieldPct: number | null;

  gsecYieldChangePct: number | null;
  gsecVerdict: GsecRateVerdict;

  regimeTiltPct: number;

  verdict: string;

  why: string;

  notes: string[];

  macroSummary?: MacroSignalSummary[];
}

export const FLOW_STRONG_CR = 15_000;

export const FLOW_MID_CR = 5_000;

export const GSEC_MOVE_PP = 0.25;

const TILT_FII_STRONG = 1.5;

const TILT_FII_MID = 0.75;

const TILT_DII_FACTOR = 0.5;

const TILT_GSEC = 0.75;

export const TILT_CLAMP = 3;

export const BRENT_MOVE_PCT = 10;

export const USDINR_MOVE_PCT = 2;

export const REPO_MOVE_PP = 0.05;

export const CPI_TOLERANCE_PCT = 6;

export const TILT_CRUDE = 0.5;

export const TILT_USDINR = 0.5;

export const TILT_REPO = 0.25;

export const SPX_MOVE_PCT = 5;

export const TILT_SPX_RISKOFF = 0.5;

export const TILT_SPX_RISKON = 0.25;

export const CURVE_STEEP_PP = 1.0;

export const CURVE_FLAT_PP = 0.25;

export const TILT_CURVE_STEEP = 0.25;

export const TILT_CURVE_FLAT = 0.5;

const DATE_KEY_RE = /^\d{4}-\d{2}-\d{2}$/;
const DAY_MS = 86_400_000;

function finiteOrNull(x: number | null | undefined): number | null {
  return x === null || x === undefined || !Number.isFinite(x) ? null : x;
}

function keyToMs(dateKey: string): number | null {
  if (typeof dateKey !== "string" || !DATE_KEY_RE.test(dateKey)) return null;
  const ms = Date.parse(`${dateKey}T00:00:00Z`);
  return Number.isNaN(ms) ? null : ms;
}

function sanitizeFlows(rows: MarketFlowRow[] | null | undefined): MarketFlowRow[] {
  if (!rows || !Array.isArray(rows)) return [];
  const byDate = new Map<string, MarketFlowRow>();
  for (const r of rows) {
    if (!r || keyToMs(r.dateKey) === null) continue;
    byDate.set(r.dateKey, {
      dateKey: r.dateKey,
      fiiNetCr: finiteOrNull(r.fiiNetCr),
      diiNetCr: finiteOrNull(r.diiNetCr),
      niftyClose: finiteOrNull(r.niftyClose ?? null),
    });
  }
  return [...byDate.values()].sort((a, b) => (a.dateKey < b.dateKey ? -1 : a.dateKey > b.dateKey ? 1 : 0));
}

function sanitizeIndicator(rows: IndicatorRow[] | null | undefined): IndicatorRow[] {
  if (!rows || !Array.isArray(rows)) return [];
  const byDate = new Map<string, number>();
  for (const r of rows) {
    if (!r || keyToMs(r.dateKey) === null) continue;
    const v = finiteOrNull(r.value);
    if (v === null) continue;
    byDate.set(r.dateKey, v);
  }
  return [...byDate.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([dateKey, value]) => ({ dateKey, value }));
}

function windowSum(rows: MarketFlowRow[], pick: (r: MarketFlowRow) => number | null): number | null {
  let sum: number | null = null;
  for (const r of rows) {
    const v = pick(r);
    if (v !== null) sum = (sum ?? 0) + v;
  }
  return sum;
}

function streakDays(rows: MarketFlowRow[], pick: (r: MarketFlowRow) => number | null): number | null {
  const usable = rows.filter((r) => pick(r) !== null);
  if (usable.length < 2) return null;
  const sign = (v: number): number => (v > 0 ? 1 : v < 0 ? -1 : 0);
  const lastSign = sign(pick(usable[usable.length - 1])!);
  if (lastSign === 0) return 0;
  let n = 0;
  for (let i = usable.length - 1; i >= 0; i--) {
    if (sign(pick(usable[i])!) !== lastSign) break;
    n++;
  }
  return lastSign > 0 ? n : -n;
}

function flowVerdictOf(sum: number | null): MarketFlowVerdict {
  if (sum === null) return "NO DATA";
  const abs = Math.abs(sum);
  if (abs >= FLOW_STRONG_CR) return sum > 0 ? "STRONG BUYING" : "STRONG SELLING";
  if (abs >= FLOW_MID_CR) return sum > 0 ? "BUYING" : "SELLING";
  return "NEUTRAL";
}

function flowTiltOf(v: MarketFlowVerdict, strong: number, mid: number): number {
  switch (v) {
    case "STRONG BUYING":
      return strong;
    case "BUYING":
      return mid;
    case "SELLING":
      return -mid;
    case "STRONG SELLING":
      return -strong;
    default:
      return 0;
  }
}

const fmtCr = (x: number): string => Math.round(x).toLocaleString("en-IN");
const fmtPct = (x: number): string => `${parseFloat(x.toFixed(3))}`;

function macroWindowOf(
  rows: IndicatorRow[] | null | undefined,
  windowDays: number,
): { latest: number | null; first: number | null; change: number | null; relativePct: number | null } {
  const clean = sanitizeIndicator(rows);
  if (clean.length === 0) return { latest: null, first: null, change: null, relativePct: null };
  const latestMs = keyToMs(clean[clean.length - 1]!.dateKey)!;
  const windowStartMs = latestMs - (windowDays - 1) * DAY_MS;
  const win = clean.filter((r) => (keyToMs(r.dateKey) ?? -Infinity) >= windowStartMs);
  const latest = clean[clean.length - 1]!.value;
  if (win.length < 2) return { latest, first: null, change: null, relativePct: null };
  const first = win[0]!.value;
  const change = latest - first;
  const relativePct = first !== 0 ? (latest / first - 1) * 100 : null;
  return { latest, first, change, relativePct };
}

function buildMacroSummary(
  macro: MacroSeriesInput,
  windowDays: number,
  gsec10yClean: IndicatorRow[] = [],
): { summary: MacroSignalSummary[]; tilt: number } {
  const legs: MacroSignalSummary[] = [];
  let tilt = 0;

  {
    const w = macroWindowOf(macro.repoRate, windowDays);
    let verdict: string;
    let legTilt = 0;
    if (w.latest == null) verdict = "NO DATA";
    else if (w.change == null) verdict = "NO DATA";
    else if (w.change >= REPO_MOVE_PP) {
      verdict = "CYCLE TIGHTENING (hike)";
      legTilt = -TILT_REPO;
    } else if (w.change <= -REPO_MOVE_PP) {
      verdict = "EASING (cut)";
      legTilt = +TILT_REPO;
    } else verdict = "FLAT (on hold)";
    tilt += legTilt;
    legs.push({ series: "REPO_RATE", latest: w.latest, changeOverWindow: w.change, verdict, tiltPct: legTilt, note: null });
  }

  {
    const w = macroWindowOf(macro.cpiYoy, windowDays);
    const verdict = w.latest == null ? "NO DATA" : w.latest >= CPI_TOLERANCE_PCT ? "ABOVE RBI TOLERANCE BAND" : "WITHIN BAND";
    legs.push({
      series: "CPI_YOY",
      latest: w.latest,
      changeOverWindow: w.change,
      verdict,
      tiltPct: 0,
      note:
        w.latest != null && w.latest >= CPI_TOLERANCE_PCT
          ? `CPI ${fmtPct(w.latest)}% is above the RBI 2–6% tolerance band — informational, adds no tilt`
          : null,
    });
  }

  {
    const w = macroWindowOf(macro.brentCrude, windowDays);
    let verdict: string;
    let legTilt = 0;
    if (w.latest == null || w.relativePct == null) verdict = "NO DATA";
    else if (w.relativePct >= BRENT_MOVE_PCT) {
      verdict = "RISING HEADWIND";
      legTilt = -TILT_CRUDE;
    } else if (w.relativePct <= -BRENT_MOVE_PCT) {
      verdict = "FALLING TAILWIND";
      legTilt = +TILT_CRUDE;
    } else verdict = "FLAT";
    tilt += legTilt;
    legs.push({ series: "BRENT_CRUDE", latest: w.latest, changeOverWindow: w.relativePct, verdict, tiltPct: legTilt, note: null });
  }

  {
    const w = macroWindowOf(macro.usdInr, windowDays);
    let verdict: string;
    let legTilt = 0;
    if (w.latest == null || w.relativePct == null) verdict = "NO DATA";
    else if (w.relativePct >= USDINR_MOVE_PCT) {
      verdict = "RISING (rupee weakness — headwind)";
      legTilt = -TILT_USDINR;
    } else if (w.relativePct <= -USDINR_MOVE_PCT) {
      verdict = "FALLING (rupee strength — tailwind)";
      legTilt = +TILT_USDINR;
    } else verdict = "FLAT";
    tilt += legTilt;
    legs.push({ series: "USDINR", latest: w.latest, changeOverWindow: w.relativePct, verdict, tiltPct: legTilt, note: null });
  }

  if (macro.spx != null) {
    const w = macroWindowOf(macro.spx, windowDays);
    let verdict: string;
    let legTilt = 0;
    if (w.latest == null || w.relativePct == null) verdict = "NO DATA";
    else if (w.relativePct <= -SPX_MOVE_PCT) {
      verdict = "GLOBAL RISK-OFF (selling)";
      legTilt = -TILT_SPX_RISKOFF;
    } else if (w.relativePct >= SPX_MOVE_PCT) {
      verdict = "GLOBAL RISK-ON (buying)";
      legTilt = +TILT_SPX_RISKON;
    } else verdict = "FLAT";
    tilt += legTilt;
    legs.push({ series: "SPX", latest: w.latest, changeOverWindow: w.relativePct, verdict, tiltPct: legTilt, note: null });
  }

  if (macro.gsec2y != null) {
    const w2 = macroWindowOf(macro.gsec2y, windowDays);
    const y10 = gsec10yClean.length > 0 ? gsec10yClean[gsec10yClean.length - 1].value : null;
    const y2 = w2.latest;
    const spreadPp = y10 != null && y2 != null ? y10 - y2 : null;
    let verdict: string;
    let legTilt = 0;
    let note: string | null = null;
    if (spreadPp == null) {
      verdict = "NO DATA";
      note =
        y10 == null && y2 == null
          ? "neither the 10Y nor the 2Y is stored yet — the curve stays unsaid"
          : y10 == null
            ? "no stored 10Y leg yet — the curve stays unsaid"
            : "no stored 2Y leg yet — the curve stays unsaid";
    } else if (spreadPp >= CURVE_STEEP_PP) {
      verdict = "STEEP (bank-NIM tailwind)";
      legTilt = +TILT_CURVE_STEEP;
    } else if (spreadPp <= CURVE_FLAT_PP) {
      verdict = "FLAT/INVERTED (bank-NIM stress)";
      legTilt = -TILT_CURVE_FLAT;
    } else {
      verdict = "NORMAL";
    }
    tilt += legTilt;
    legs.push({
      series: "GSEC_2S10S",
      latest: spreadPp,
      changeOverWindow: null,
      verdict,
      tiltPct: legTilt,
      note,
    });
  }

  return { summary: legs, tilt };
}

export const REGIME_LABEL_TILT_THRESHOLD = 0.75;

export function regimeLabelOf(result: { regimeTiltPct: number } | null | undefined): "BULLISH" | "BEARISH" | "NEUTRAL" | null {
  if (result == null || typeof result.regimeTiltPct !== "number" || !Number.isFinite(result.regimeTiltPct)) return null;
  if (result.regimeTiltPct >= REGIME_LABEL_TILT_THRESHOLD) return "BULLISH";
  if (result.regimeTiltPct <= -REGIME_LABEL_TILT_THRESHOLD) return "BEARISH";
  return "NEUTRAL";
}

export interface RegimeV2ExtraLegs {
  vix?: { latestPct: number | null; percentilePct: number | null; zone: string | null } | null;
  breadth?: { compositePct: number | null; zone: string; universeCount: number; asOfKey: string } | null;
  delivery?: { universeMedianPercentilePct: number | null; asOfKey: string } | null;

  optionsPcr?: { latest: number | null; asOfKey: string } | null;

  participantOi?: { fiiFuturesNetChange5dContracts: number | null; asOfKey: string } | null;

  futuresBasis?: { nearMonthBasisPct: number | null; asOfKey: string } | null;
}

export const TILT_VIX_ELEVATED = 0.5;
export const TILT_VIX_PANIC = 1.0;
export const TILT_BREADTH_FROZEN = 1.0;
export const TILT_BREADTH_WEAK = 0.5;
export const TILT_BREADTH_BROAD = 0.5;
export const TILT_DELIVERY = 0.25;

export const PCR_PUT_HEAVY = 1.5;
export const PCR_CALL_HEAVY = 0.7;
export const TILT_PCR_PUT_HEAVY = 0.25;
export const TILT_PCR_CALL_HEAVY = 0.25;

export const TILT_PARTICIPANT_OI = 0.25;
const FII_FUT_NET_CHANGE_5D = 15000;
export const TILT_FUTURES_BASIS = 0.25;
export const FUTURES_BASIS_PREMIUM_PCT = 0.35;
export const FUTURES_BASIS_DISCOUNT_PCT = -0.15;

export function assessMarketRegime(
  flows: MarketFlowRow[],
  gsecYield: IndicatorRow[],
  opts?: MarketRegimeOptions,
  macro?: MacroSeriesInput,
  froth?: FrothRegimeLeg | null,
  extra?: RegimeV2ExtraLegs | null
): MarketRegimeResult {
  const windowDays = Math.max(1, Math.round(opts?.windowDays ?? 30));
  const notes: string[] = [];

  const cleanFlows = sanitizeFlows(flows);
  const flowsEmpty = cleanFlows.length === 0;
  const flowLatestMs = flowsEmpty ? null : keyToMs(cleanFlows[cleanFlows.length - 1].dateKey);
  const flowWindowStartMs = flowLatestMs === null ? null : flowLatestMs - (windowDays - 1) * DAY_MS;
  const flowWindow = flowsEmpty
    ? []
    : cleanFlows.filter((r) => (keyToMs(r.dateKey) ?? -Infinity) >= flowWindowStartMs!);
  const flowDays = flowsEmpty ? null : flowWindow.length;

  const fiiNetWindowCr = windowSum(flowWindow, (r) => r.fiiNetCr);
  const diiNetWindowCr = windowSum(flowWindow, (r) => r.diiNetCr);
  const combinedNetWindowCr =
    fiiNetWindowCr !== null && diiNetWindowCr !== null ? fiiNetWindowCr + diiNetWindowCr : null;

  const fiiStreak = streakDays(flowWindow, (r) => r.fiiNetCr);
  const diiStreak = streakDays(flowWindow, (r) => r.diiNetCr);

  const fiiVerdict = flowVerdictOf(fiiNetWindowCr);
  const diiVerdict = flowVerdictOf(diiNetWindowCr);

  if (flowsEmpty) {
    notes.push("FII/DII flow history is empty — flow legs absent.");
  } else {

    if ((keyToMs(cleanFlows[0].dateKey) ?? -Infinity) > flowWindowStartMs!) {
      notes.push(`FII/DII history starts ${cleanFlows[0].dateKey} — window shorter than ${windowDays} days.`);
    }
    const fiiNullDays = flowWindow.filter((r) => r.fiiNetCr === null).length;
    const diiNullDays = flowWindow.filter((r) => r.diiNetCr === null).length;
    if (fiiNullDays > 0 && flowDays != null) {
      notes.push(`${fiiNullDays} of ${flowDays} flow days in the window carry no FII figure — excluded from the FII sum and streak, never zero-filled.`);
    }
    if (diiNullDays > 0 && flowDays != null) {
      notes.push(`${diiNullDays} of ${flowDays} flow days in the window carry no DII figure — excluded from the DII sum and streak, never zero-filled.`);
    }
  }

  const cleanGsec = sanitizeIndicator(gsecYield);
  const gsecEmpty = cleanGsec.length === 0;
  const gsecLatestMs = gsecEmpty ? null : keyToMs(cleanGsec[cleanGsec.length - 1].dateKey);
  const gsecWindowStartMs = gsecLatestMs === null ? null : gsecLatestMs - (windowDays - 1) * DAY_MS;
  const gsecWindow = gsecEmpty
    ? []
    : cleanGsec.filter((r) => (keyToMs(r.dateKey) ?? -Infinity) >= gsecWindowStartMs!);

  const gsecYieldPct = gsecEmpty ? null : cleanGsec[cleanGsec.length - 1].value;

  const gsecYieldChangePct =
    gsecWindow.length >= 2 ? gsecWindow[gsecWindow.length - 1].value - gsecWindow[0].value : null;

  let gsecVerdict: GsecRateVerdict;
  if (gsecYieldPct === null) {
    gsecVerdict = "NO DATA";
    notes.push("G-sec yield not tracked yet — rate leg absent.");
  } else if (gsecYieldChangePct === null) {
    gsecVerdict = "NO DATA";
    notes.push(`G-sec yield has only ${gsecWindow.length} observation(s) inside the ${windowDays}-day window — change over the window not measurable (direction shown as NO DATA, never extrapolated).`);
  } else {
    gsecVerdict =
      Math.abs(gsecYieldChangePct) >= GSEC_MOVE_PP
        ? gsecYieldChangePct > 0
          ? "RISING (rate headwind)"
          : "FALLING (rate tailwind)"
        : "FLAT";
  }

  const macroBuilt = macro ? buildMacroSummary(macro, windowDays, cleanGsec) : null;
  const frothTiltContribution = froth && Number.isFinite(froth.regimeTiltPct) ? -froth.regimeTiltPct : 0;

  const vixLeg = extra?.vix ?? null;
  const breadthLeg = extra?.breadth ?? null;
  const deliveryLeg = extra?.delivery ?? null;

  const optionsPcrLeg = extra?.optionsPcr ?? null;
  const optionsPcrLatest =
    optionsPcrLeg && optionsPcrLeg.latest !== null && Number.isFinite(optionsPcrLeg.latest) ? optionsPcrLeg.latest : null;
  const pcrTilt =
    optionsPcrLatest === null
      ? 0
      : optionsPcrLatest >= PCR_PUT_HEAVY
        ? TILT_PCR_PUT_HEAVY
        : optionsPcrLatest <= PCR_CALL_HEAVY
          ? -TILT_PCR_CALL_HEAVY
          : 0;

  const participantOiLeg = extra?.participantOi ?? null;
  const fiiFutChange =
    participantOiLeg && participantOiLeg.fiiFuturesNetChange5dContracts !== null && Number.isFinite(participantOiLeg.fiiFuturesNetChange5dContracts)
      ? participantOiLeg.fiiFuturesNetChange5dContracts
      : null;
  const participantOiTilt =
    fiiFutChange === null
      ? 0
      : fiiFutChange >= FII_FUT_NET_CHANGE_5D
        ? TILT_PARTICIPANT_OI
        : fiiFutChange <= -FII_FUT_NET_CHANGE_5D
          ? -TILT_PARTICIPANT_OI
          : 0;
  const futuresBasisLeg = extra?.futuresBasis ?? null;
  const nearMonthBasisPct =
    futuresBasisLeg && futuresBasisLeg.nearMonthBasisPct !== null && Number.isFinite(futuresBasisLeg.nearMonthBasisPct)
      ? futuresBasisLeg.nearMonthBasisPct
      : null;
  const futuresBasisTilt =
    nearMonthBasisPct === null
      ? 0
      : nearMonthBasisPct >= FUTURES_BASIS_PREMIUM_PCT || nearMonthBasisPct <= FUTURES_BASIS_DISCOUNT_PCT
        ? -TILT_FUTURES_BASIS
        : 0;
  const vixCooling =
    vixLeg && vixLeg.zone === "PANIC" ? TILT_VIX_PANIC : vixLeg && vixLeg.zone === "ELEVATED" ? TILT_VIX_ELEVATED : 0;
  const breadthTilt =
    breadthLeg && breadthLeg.zone === "FROZEN" ? -TILT_BREADTH_FROZEN
    : breadthLeg && breadthLeg.zone === "WEAK" ? -TILT_BREADTH_WEAK
    : breadthLeg && breadthLeg.zone === "BROAD" ? TILT_BREADTH_BROAD
    : 0;
  const deliveryTilt =
    deliveryLeg && deliveryLeg.universeMedianPercentilePct !== null
      ? deliveryLeg.universeMedianPercentilePct >= 75 ? TILT_DELIVERY : deliveryLeg.universeMedianPercentilePct <= 25 ? -TILT_DELIVERY : 0
      : 0;
  const tilt =
    flowTiltOf(fiiVerdict, TILT_FII_STRONG, TILT_FII_MID) +
    flowTiltOf(diiVerdict, TILT_FII_STRONG * TILT_DII_FACTOR, TILT_FII_MID * TILT_DII_FACTOR) +
    (gsecVerdict === "RISING (rate headwind)" ? -TILT_GSEC : gsecVerdict === "FALLING (rate tailwind)" ? TILT_GSEC : 0) +
    (macroBuilt ? macroBuilt.tilt : 0) -
    frothTiltContribution -
    vixCooling +
    breadthTilt +
    deliveryTilt +
    pcrTilt +
    participantOiTilt +
    futuresBasisTilt;
  const regimeTiltPct = clamp(tilt, -TILT_CLAMP, TILT_CLAMP);
  if (froth && frothTiltContribution > 0) {

    notes.push(
      `Froth gauge: ${froth.label} (score ${froth.score}/100) — cools the regime tilt by up to ${Math.abs(froth.regimeTiltPct)}%/yr (one-sided: froth never adds heat).`
    );
  }

  if (vixLeg) {
    notes.push(
      vixLeg.zone
        ? `India VIX ${vixLeg.latestPct !== null ? `${vixLeg.latestPct.toFixed(2)}` : "n/a"} at the ${vixLeg.percentilePct !== null ? `${vixLeg.percentilePct.toFixed(0)}th` : "n/a"} percentile of its own stored history (${vixLeg.zone})${vixCooling > 0 ? ` — cools the tilt ${vixCooling}%/yr through the variance-drag channel (g ≈ mu − σ²/2), never as a contrarian bet` : " — no tilt change"}.`
        : "India VIX tracked but with too little stored history for a percentile — the zone (and the tilt leg) stays unsaid."
    );
  }
  if (breadthLeg) {
    notes.push(
      `Market breadth (${breadthLeg.asOfKey}, ${breadthLeg.universeCount} priced names): composite ${breadthLeg.compositePct !== null ? `${breadthLeg.compositePct}/100` : "n/a"} — ${breadthLeg.zone}${breadthTilt !== 0 ? ` (tilt ${breadthTilt > 0 ? "+" : ""}${breadthTilt}%/yr)` : " (no tilt change)"}.`
    );
  }
  if (deliveryLeg) {
    notes.push(
      deliveryLeg.universeMedianPercentilePct !== null
        ? `Universe delivery percentile ${deliveryLeg.universeMedianPercentilePct.toFixed(0)} (median scrip's own-history rank, ${deliveryLeg.asOfKey})${deliveryTilt !== 0 ? ` — tilt ${deliveryTilt > 0 ? "+" : ""}${deliveryTilt}%/yr` : " — no tilt change"}.`
        : "Delivery legs tracked but with too little per-scrip history — the tilt leg stays unsaid."
    );
  }

  if (optionsPcrLeg) {
    notes.push(
      optionsPcrLatest !== null
        ? `NIFTY options PCR ${optionsPcrLatest.toFixed(2)} (${optionsPcrLeg.asOfKey}): ${
            optionsPcrLatest >= PCR_PUT_HEAVY
              ? "put-heavy extreme — crowded fear insurance, the contrarian-supportive read"
              : optionsPcrLatest <= PCR_CALL_HEAVY
                ? "call-heavy froth — one-sided call buying, the cooling read"
                : "balanced positioning"
          }${pcrTilt !== 0 ? ` — tilt ${pcrTilt > 0 ? "+" : ""}${pcrTilt}%/yr (index-level positioning only, never per-instrument F&O)` : " — no tilt change"}.`
        : "NIFTY options PCR tracked but with no stored reading yet — the tilt leg stays unsaid."
    );
  }

  if (participantOiLeg) {
    notes.push(
      fiiFutChange !== null
        ? `FII index-futures positioning ${fiiFutChange >= 0 ? "+" : "−"}${Math.abs(fiiFutChange).toLocaleString("en-IN")} net contracts over the trailing 5 sessions (${participantOiLeg.asOfKey}): ${
            participantOiTilt > 0
              ? "a net long buildup — supportive leverage"
              : participantOiTilt < 0
                ? "a net short buildup — distribution pressure"
                : "inside the ±" + FII_FUT_NET_CHANGE_5D.toLocaleString("en-IN") + " contract band"
          }${participantOiTilt !== 0 ? ` — tilt ${participantOiTilt > 0 ? "+" : ""}${participantOiTilt}%/yr (contract counts, market-wide — the ₹ columns stay unstored)` : " — no tilt change"}.`
        : "FII futures positioning tracked but without a measurable 5-session change — the tilt leg stays unsaid."
    );
  }
  if (futuresBasisLeg) {
    notes.push(
      nearMonthBasisPct !== null
        ? `Near-month NIFTY futures basis ${nearMonthBasisPct >= 0 ? "+" : "−"}${Math.abs(nearMonthBasisPct).toFixed(2)}% (${futuresBasisLeg.asOfKey}): ${
            nearMonthBasisPct >= FUTURES_BASIS_PREMIUM_PCT
              ? "an overheated premium — the cooling read"
              : nearMonthBasisPct <= FUTURES_BASIS_DISCOUNT_PCT
                ? "a discount to spot — hedging pressure, the cooling read"
                : "inside the normal carry band"
          }${futuresBasisTilt !== 0 ? ` — tilt ${futuresBasisTilt}%/yr (market-wide futures research, the owner's exception (a))` : " — no tilt change"}.`
        : "Near-month futures basis tracked but without a stored reading — the tilt leg stays unsaid."
    );
  }

  const daysWord = flowDays != null ? `${flowDays} day${flowDays === 1 ? "" : "s"}` : `${windowDays} days`;
  const fiiPart =
    fiiVerdict === "NO DATA"
      ? "FII flow data not available"
      : fiiVerdict === "NEUTRAL"
        ? `FII flows net ₹${fmtCr(fiiNetWindowCr!)} cr over ${daysWord} (neutral)`
        : fiiVerdict.endsWith("SELLING")
          ? `FIIs sold ₹${fmtCr(Math.abs(fiiNetWindowCr!))} cr over ${daysWord}`
          : `FIIs bought ₹${fmtCr(fiiNetWindowCr!)} cr over ${daysWord}`;
  const diiPart =
    diiVerdict === "NO DATA"
      ? "DII flow data not available"
      : diiVerdict === "NEUTRAL"
        ? `DII flows net ₹${fmtCr(diiNetWindowCr!)} cr over ${daysWord} (neutral)`
        : diiVerdict.endsWith("SELLING")
          ? `DIIs sold ₹${fmtCr(Math.abs(diiNetWindowCr!))} cr over ${daysWord}`
          : fiiVerdict.endsWith("SELLING")
            ? `DIIs absorbed ₹${fmtCr(diiNetWindowCr!)} cr over ${daysWord}`
            : `DIIs bought ₹${fmtCr(diiNetWindowCr!)} cr over ${daysWord}`;
  const gsecPart =
    gsecYieldPct === null
      ? "10Y G-sec yield not tracked yet"
      : gsecYieldChangePct === null
        ? `10Y G-sec yield ${fmtPct(gsecYieldPct)}% (direction not measurable in the window)`
        : `10Y G-sec yield ${fmtPct(gsecYieldPct)}% ${gsecVerdict === "FLAT" ? "flat" : gsecVerdict.startsWith("RISING") ? "rising" : "falling"} ${gsecYieldChangePct > 0 ? "+" : "−"}${fmtPct(Math.abs(gsecYieldChangePct))}pp over the window`;
  const regimeWord =
    regimeTiltPct <= -0.5 ? "cautious regime" : regimeTiltPct >= 0.5 ? "supportive regime" : "balanced regime";

  const macroPart = (() => {
    if (!macroBuilt) return "";
    const nameOf: Record<MacroSignalSummary["series"], string> = {
      REPO_RATE: "repo",
      CPI_YOY: "CPI",
      BRENT_CRUDE: "Brent",
      USDINR: "USD/INR",

      SPX: "S&P 500",
      GSEC_2S10S: "2s10s curve",
    };
    const clauses: string[] = [];
    for (const leg of macroBuilt.summary) {
      if (leg.verdict === "NO DATA") continue;
      const chg =
        leg.changeOverWindow == null
          ? ""
          : leg.series === "REPO_RATE" || leg.series === "CPI_YOY"
            ? `${leg.changeOverWindow > 0 ? "+" : "−"}${fmtPct(Math.abs(leg.changeOverWindow))}pp`
            : `${leg.changeOverWindow > 0 ? "+" : "−"}${fmtPct(Math.abs(leg.changeOverWindow))}%`;
      clauses.push(`${nameOf[leg.series]}${chg ? ` ${chg}` : ""} → ${leg.verdict.toLowerCase()}`);
    }
    return clauses.length ? ` Macro: ${clauses.join("; ")}.` : " Macro legs not tracked yet.";
  })();
  const verdict = `${fiiPart}; ${diiPart}; ${gsecPart} — ${regimeWord} (tilt ${regimeTiltPct > 0 ? "+" : regimeTiltPct < 0 ? "−" : ""}${fmtPct(Math.abs(regimeTiltPct))}%).${macroPart}`;

  const why =
    `Methodology: FII/DII rows and the 10Y G-sec series are each sanitised (valid YYYY-MM-DD keys, ascending, same-day duplicates last-wins) and cut to the trailing ${windowDays}-calendar-day window anchored at each series' own latest date. ` +
    `Flow verdict thresholds on the window sum in ₹ cr: |sum| ≥ ${FLOW_STRONG_CR.toLocaleString("en-IN")} = STRONG (${fmtCr(FLOW_STRONG_CR)}+), |sum| ≥ ${FLOW_MID_CR.toLocaleString("en-IN")} = mid, else NEUTRAL; nulls are never zero-filled (a null day counts as a day but joins no sum and no streak). ` +
    `Streaks = consecutive same-sign days ending at the latest dated figure (null days skipped, not treated as sign breaks; a streak needs ≥ 2 usable days). ` +
    `G-sec verdict on the window change: |Δ| ≥ ${GSEC_MOVE_PP}pp = RISING/FALLING else FLAT; < 2 in-window observations = NO DATA. ` +
    `Regime tilt (bounded ±${TILT_CLAMP}%): FII ${TILT_FII_STRONG > 0 ? "±" : ""}${TILT_FII_STRONG} STRONG / ±${TILT_FII_MID} mid; DII at half weight ±${TILT_FII_STRONG * TILT_DII_FACTOR} STRONG / ±${TILT_FII_MID * TILT_DII_FACTOR} mid; G-sec RISING −${TILT_GSEC} (rate headwind) / FALLING +${TILT_GSEC} (rate tailwind); NEUTRAL and NO DATA legs contribute 0; the sum is clamped to ±${TILT_CLAMP}.` +
    (macroBuilt
      ? ` Macro legs (Task 25-d, only when supplied): Brent 30d Δ% ≥ +${BRENT_MOVE_PCT}% −${TILT_CRUDE} (RISING HEADWIND) / ≤ −${BRENT_MOVE_PCT}% +${TILT_CRUDE} (FALLING TAILWIND); USD/INR 30d Δ% ≥ +${USDINR_MOVE_PCT}% −${TILT_USDINR} (rupee weakness) / ≤ −${USDINR_MOVE_PCT}% +${TILT_USDINR} (strength); repo 30d Δ ≥ +${REPO_MOVE_PP}pp −${TILT_REPO} (CYCLE TIGHTENING) / ≤ −${REPO_MOVE_PP}pp +${TILT_REPO} (EASING); CPI level ≥ ${CPI_TOLERANCE_PCT}% carries the above-band note and NEVER tilts; < 2 in-window observations = NO DATA, never extrapolated.`
      : "") +
    (froth
      ? ` Froth leg (10-f, only when supplied): the froth gauge's one-sided 0…−3 tilt COOLS the regime (QUIET/HEALTHY 0 · WARM −1 · ≥75 −2 · ≥85 −3); the final sum stays clamped ±${TILT_CLAMP}.`
      : "") +
    (extra
      ? ` Sankalp v2 legs (W3.4, only when supplied): India VIX ELEVATED −${TILT_VIX_ELEVATED} / PANIC −${TILT_VIX_PANIC} (the variance-drag channel g ≈ mu − σ²/2, never a contrarian bet); breadth FROZEN −${TILT_BREADTH_FROZEN} · WEAK −${TILT_BREADTH_WEAK} · BROAD +${TILT_BREADTH_BROAD} · EUPHORIC 0 (euphoria's cooling is the froth leg's job — no double counting); universe median delivery percentile ≥ 75 +${TILT_DELIVERY} / ≤ 25 −${TILT_DELIVERY}; the final sum stays clamped ±${TILT_CLAMP}.`
      : "") +

    (extra?.optionsPcr
      ? ` NIFTY options PCR leg (Wave L1, index-level only — the owner's 2026-10-28 order; never per-instrument F&O): PCR ≥ ${PCR_PUT_HEAVY} put-heavy extreme +${TILT_PCR_PUT_HEAVY} (contrarian-supportive — crowded fear insurance; the VIX leg already cools realized-vol fear, no double counting) / ≤ ${PCR_CALL_HEAVY} call-heavy froth −${TILT_PCR_CALL_HEAVY} (the one-sided cooling the froth family shares) / mid-range 0; the final sum stays clamped ±${TILT_CLAMP}.`
      : "") +
    (extra?.participantOi
      ? ` FII futures positioning leg (2026-11-13 wiring fix — the participant-OI table's FII/FPI futures row, contract counts): 5-session net change ≥ +${FII_FUT_NET_CHANGE_5D.toLocaleString("en-IN")} contracts +${TILT_PARTICIPANT_OI} (supportive leverage) / ≤ −${FII_FUT_NET_CHANGE_5D.toLocaleString("en-IN")} −${TILT_PARTICIPANT_OI} (distribution) / inside the band 0; market-wide research scope, the final sum stays clamped ±${TILT_CLAMP}.`
      : "") +
    (extra?.futuresBasis
      ? ` Near-month futures basis leg (2026-11-13 wiring fix — the F&O bhavcopy's basis read, the owner's exception (a)): premium ≥ +${FUTURES_BASIS_PREMIUM_PCT}% overheated carry −${TILT_FUTURES_BASIS} / discount ≤ ${FUTURES_BASIS_DISCOUNT_PCT}% hedging pressure −${TILT_FUTURES_BASIS} / normal carry band 0; both effects COOL (a basis extreme is stress in either direction), the final sum stays clamped ±${TILT_CLAMP}.`
      : "");

  return {
    windowDays,
    flowDays,
    fiiNetWindowCr,
    diiNetWindowCr,
    combinedNetWindowCr,
    fiiStreakDays: fiiStreak,
    diiStreakDays: diiStreak,
    fiiVerdict,
    diiVerdict,
    gsecYieldPct,
    gsecYieldChangePct,
    gsecVerdict,
    regimeTiltPct,
    verdict,
    why,
    notes,

    ...(macroBuilt ? { macroSummary: macroBuilt.summary } : {}),
  };
}
