import type { InvestorPrinciple } from "./peter-lynch";
import { MINERVINI_CANON } from "./masters-canon";

export type { InvestorPrinciple };

export const MINERVINI_DOC_SOURCE =
  "Mark Minervini AI_Structured.json (95-item Swing Trading slice) merged and re-verified with MARK MINIRVINI SWING AI.json — the complete two-book extraction (Trade Like a Stock Market Wizard 2013 + Think & Trade Like a Champion 2017, every rule/formula/strategy cross-verified against the source text) — carried verbatim by MINERVINI_CANON in masters-canon.ts, the exact single source of truth (532 items: 29 legacy texts re-verified against the book file, 38 cross-referenced, 399 added verbatim from the two books)";

export const MINERVINI_DOC_RULE_COUNT = 597;

export const MINERVINI_DOC_SECTION_COUNTS: Readonly<Record<"ST" | "LT" | "MF" | "SW", number>> = {
  ST: 30,
  LT: 25,
  MF: 10,
  SW: 532,
};

export interface PatternBar {
  dateKey: string;
  o: number;
  h: number;
  l: number;
  c: number;
  v: number;
}

function finiteOrNull(x: number | null | undefined): number | null {
  if (x === null || x === undefined) return null;
  return Number.isFinite(x) ? x : null;
}

function usableBars(bars: ReadonlyArray<PatternBar>): PatternBar[] {
  const out: PatternBar[] = [];
  for (const b of bars) {
    if (finiteOrNull(b.o) === null) continue;
    if (finiteOrNull(b.h) === null) continue;
    if (finiteOrNull(b.l) === null) continue;
    if (finiteOrNull(b.c) === null) continue;
    if (b.h < b.l) continue;
    out.push(b);
  }
  return out;
}

function mean(values: readonly number[]): number | null {
  if (values.length === 0) return null;
  let sum = 0;
  for (const v of values) {
    if (!Number.isFinite(v)) return null;
    sum += v;
  }
  return sum / values.length;
}

function smaLast(values: readonly number[], n: number): number | null {
  if (!Number.isFinite(n) || Math.floor(n) <= 0) return null;
  const w = Math.floor(n);
  if (values.length < w) return null;
  return mean(values.slice(values.length - w));
}

function dropPct(from: number, to: number): number | null {
  if (!Number.isFinite(from) || !Number.isFinite(to)) return null;
  if (Math.abs(from) < 1e-12) return null;
  return ((from - to) / from) * 100;
}

function pctAbove(a: number, b: number): number | null {
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  if (Math.abs(b) < 1e-12) return null;
  return ((a - b) / b) * 100;
}

function fmt1(x: number | null): string {
  return x === null ? "—" : x.toFixed(1);
}

function fmt2(x: number | null): string {
  return x === null ? "—" : x.toFixed(2);
}

export const TREND_TEMPLATE_SMA200_TREND_BARS = 21;

export const TREND_TEMPLATE_SMA200_TREND_NEEDS = 221;

export const TREND_TEMPLATE_MIN_BARS = 210;

export const TREND_TEMPLATE_52W_BARS = 250;

export const TREND_TEMPLATE_ABOVE_52W_LOW_PCT = 25;

export const TREND_TEMPLATE_WITHIN_52W_HIGH_PCT = 25;

export const TREND_TEMPLATE_RS_LOOKBACK = 30;

const TREND_TEMPLATE_RS_LOOKBACK_PREFERRED = 65;

export const TREND_TEMPLATE_RS_RANK_MIN = 70;

export const TREND_TEMPLATE_RS_RANK_BARS = 250;

const TEMPLATE_CRITERIA_NAMES: readonly string[] = [
  "Price above SMA150 and SMA200",
  "SMA150 above SMA200",
  "SMA200 trending up for at least 1 month",
  "SMA50 above SMA150 and SMA200",
  "Price at least 25% above the 52-week low",
  "Price within 25% of the 52-week high",
  "Relative strength: RS rank ≥ 70 (rising-RS-line fallback)",
  "Price above SMA50",
];

export interface TrendTemplateCriterion {
  id: number;
  name: string;

  pass: boolean | null;
  detail: string;
}

export interface TrendTemplateRead {

  passed: boolean | null;
  criteria: TrendTemplateCriterion[];

  score: number;
  maxScore: number;
  note: string;
}

export function minerviniTrendTemplate(
  bars: ReadonlyArray<PatternBar>,
  rsLine?: ReadonlyArray<number>,

  rsRankPct?: number | null
): TrendTemplateRead {
  const clean = usableBars(bars);
  const n = clean.length;
  const honesty =
    "Re-pinned to " +
    MINERVINI_DOC_SOURCE +
    ", item SW-02 (The Trend Template — a stock must meet ALL eight criteria to be considered in a confirmed Stage 2 uptrend; any failure takes it off the list regardless of how attractive its fundamentals are); the relative-strength leg's PRIMARY form is the RS rank (no less than 70, as reported in Investor's Business Daily — the app computes the 12-month-return percentile vs the scanned universe), with the supplied line's 6-week change as the labelled fallback.";

  const abstainAll = (reason: string): TrendTemplateRead => ({
    passed: null,
    criteria: TEMPLATE_CRITERIA_NAMES.map((name, i) => ({
      id: i + 1,
      name,
      pass: null,
      detail: `Not decidable: ${reason}`,
    })),
    score: 0,
    maxScore: TEMPLATE_CRITERIA_NAMES.length,
    note: `ABSTAINS — ${reason} Every criterion abstains rather than guess. ${honesty}`,
  });

  if (n < TREND_TEMPLATE_MIN_BARS) {
    return abstainAll(
      `insufficient history: ${n} usable bars (of ${bars.length} supplied); the Trend Template needs ≥ ${TREND_TEMPLATE_MIN_BARS} daily bars for its SMA200 regime.`
    );
  }

  const closes = clean.map((b) => b.c);
  const price = clean[n - 1].c;
  const sma50 = smaLast(closes, 50);
  const sma150 = smaLast(closes, 150);
  const sma200 = smaLast(closes, 200);

  const sma200Prev =
    n - TREND_TEMPLATE_SMA200_TREND_BARS >= 200
      ? smaLast(closes.slice(0, n - TREND_TEMPLATE_SMA200_TREND_BARS), 200)
      : null;

  const criteria: TrendTemplateCriterion[] = [];

  let c1: boolean | null = null;
  let c1Detail: string;
  if (sma150 === null || sma200 === null) {
    c1Detail = `Not decidable: the SMA150/SMA200 legs could not be formed (defensive guard on ${n} usable bars — this should not happen above the ${TREND_TEMPLATE_MIN_BARS}-bar gate).`;
  } else {
    c1 = price > sma150 && price > sma200;
    c1Detail = `Close ${fmt1(price)} vs SMA150 ${fmt1(sma150)} and SMA200 ${fmt1(sma200)} — ${c1 ? "above both long means" : "not above both long means"} (the template demands the close above EACH). [SW-02 #1]`;
  }
  criteria.push({ id: 1, name: TEMPLATE_CRITERIA_NAMES[0], pass: c1, detail: c1Detail });

  let c2: boolean | null = null;
  let c2Detail: string;
  if (sma150 === null || sma200 === null) {
    c2Detail = `Not decidable: the SMA150/SMA200 legs could not be formed (defensive guard on ${n} usable bars).`;
  } else {
    c2 = sma150 > sma200;
    c2Detail = `SMA150 ${fmt1(sma150)} vs SMA200 ${fmt1(sma200)} — ${c2 ? "the long-mean stack is in the right order" : "the long-mean stack is inverted or flat"}. [SW-02 #2]`;
  }
  criteria.push({ id: 2, name: TEMPLATE_CRITERIA_NAMES[1], pass: c2, detail: c2Detail });

  let c3: boolean | null = null;
  let c3Detail: string;
  if (sma200 === null || sma200Prev === null) {
    c3Detail = `Not decidable: comparing the SMA200 of ${TREND_TEMPLATE_SMA200_TREND_BARS} bars ago needs ≥ ${TREND_TEMPLATE_SMA200_TREND_NEEDS} bars of history (this read has ${n}) — the criterion abstains rather than compare against a shorter proxy window.`;
  } else {
    c3 = sma200 > sma200Prev;
    const movePct = pctAbove(sma200, sma200Prev);
    c3Detail = `SMA200 ${fmt1(sma200)} now vs ${fmt1(sma200Prev)} ${TREND_TEMPLATE_SMA200_TREND_BARS} bars ago — ${fmt1(movePct)}% over that span, ${c3 ? "trending up for at least the doc's 1-month minimum (preferably 4 to 5 months)" : "flat or falling over the month — below the 1-month minimum"}. [SW-02 #3]`;
  }
  criteria.push({ id: 3, name: TEMPLATE_CRITERIA_NAMES[2], pass: c3, detail: c3Detail });

  let c4: boolean | null = null;
  let c4Detail: string;
  if (sma50 === null || sma150 === null || sma200 === null) {
    c4Detail = `Not decidable: the SMA legs could not be formed (defensive guard on ${n} usable bars).`;
  } else {
    c4 = sma50 > sma150 && sma50 > sma200;
    c4Detail = `SMA50 ${fmt1(sma50)} vs SMA150 ${fmt1(sma150)} and SMA200 ${fmt1(sma200)} — ${c4 ? "the full stack is aligned" : "the stack is not aligned"}. [SW-02 #4]`;
  }
  criteria.push({ id: 4, name: TEMPLATE_CRITERIA_NAMES[3], pass: c4, detail: c4Detail });

  let c5: boolean | null = null;
  let c5Detail: string;
  if (n < TREND_TEMPLATE_52W_BARS) {
    c5Detail = `Not decidable: the 52-week low leg needs ≥ ${TREND_TEMPLATE_52W_BARS} bars of history (this read has ${n}) — a shorter window would not be a 52-week low, so the criterion abstains.`;
  } else {
    let low52 = Infinity;
    for (let i = n - TREND_TEMPLATE_52W_BARS; i < n; i++) {
      if (clean[i].l < low52) low52 = clean[i].l;
    }
    if (!(low52 > 0)) {
      c5Detail = `Not decidable: the 52-week low is ${fmt1(low52 === Infinity ? null : low52)} (non-positive) — a percentage distance from it is undefined.`;
    } else {
      c5 = price >= low52 * (1 + TREND_TEMPLATE_ABOVE_52W_LOW_PCT / 100);
      c5Detail = `Close ${fmt1(price)} vs the 52-week low ${fmt1(low52)} (the lowest low of the last ${TREND_TEMPLATE_52W_BARS} bars) — ${fmt1(pctAbove(price, low52))}% above it (needs ≥ ${TREND_TEMPLATE_ABOVE_52W_LOW_PCT}%; the doc's earlier framework volume used 30; many of the best selections are 100, 300 percent or more above their lows). [SW-02 #5]`;
    }
  }
  criteria.push({ id: 5, name: TEMPLATE_CRITERIA_NAMES[4], pass: c5, detail: c5Detail });

  let c6: boolean | null = null;
  let c6Detail: string;
  if (n < TREND_TEMPLATE_52W_BARS) {
    c6Detail = `Not decidable: the 52-week high leg needs ≥ ${TREND_TEMPLATE_52W_BARS} bars of history (this read has ${n}) — a shorter window would not be a 52-week high, so the criterion abstains.`;
  } else {
    let high52 = -Infinity;
    for (let i = n - TREND_TEMPLATE_52W_BARS; i < n; i++) {
      if (clean[i].h > high52) high52 = clean[i].h;
    }
    if (!(high52 > 0)) {
      c6Detail = `Not decidable: the 52-week high is ${fmt1(high52 === -Infinity ? null : high52)} (non-positive) — a percentage distance from it is undefined.`;
    } else {
      c6 = price >= high52 * (1 - TREND_TEMPLATE_WITHIN_52W_HIGH_PCT / 100);
      c6Detail = `Close ${fmt1(price)} vs the 52-week high ${fmt1(high52)} (the highest high of the last ${TREND_TEMPLATE_52W_BARS} bars) — ${fmt1(pctAbove(high52, price))}% below it (needs to be within ${TREND_TEMPLATE_WITHIN_52W_HIGH_PCT}%, i.e. ≥ ${fmt1(high52 * (1 - TREND_TEMPLATE_WITHIN_52W_HIGH_PCT / 100))} — the closer to a new high, the better). [SW-02 #6]`;
    }
  }
  criteria.push({ id: 6, name: TEMPLATE_CRITERIA_NAMES[5], pass: c6, detail: c6Detail });

  let c7: boolean | null = null;
  let c7Detail: string;
  const rank =
    typeof rsRankPct === "number" && Number.isFinite(rsRankPct) && rsRankPct >= 0 && rsRankPct <= 100
      ? rsRankPct
      : null;
  if (rank !== null) {
    c7 = rank >= TREND_TEMPLATE_RS_RANK_MIN;
    c7Detail = `RS rank ${rank.toFixed(0)} (the 12-month-return percentile within the scanned universe) vs the ≥ ${TREND_TEMPLATE_RS_RANK_MIN} bar (preferably the 80s–90s) — ${
      c7 ? "a market leader by relative strength" : "not in the market's leading tier by relative strength"
    }${rank >= TREND_TEMPLATE_RS_RANK_MIN ? "" : ", even if its own RS line is rising"}. [SW-02 #7]`;
  } else if (rsLine === undefined) {
    c7Detail = `Not decidable: no RS rank and no relative-strength line was supplied — the RS leg needs the cross-sectional rank (primary) or the line now vs ${TREND_TEMPLATE_RS_LOOKBACK} sessions back (fallback), and refuses to guess without either. [SW-02 #7]`;
  } else {
    const m = rsLine.length;
    const rsNow = m > 0 ? finiteOrNull(rsLine[m - 1]) : null;
    const rsPrev =
      m >= TREND_TEMPLATE_RS_LOOKBACK + 1
        ? finiteOrNull(rsLine[m - 1 - TREND_TEMPLATE_RS_LOOKBACK])
        : null;
    const rsPrevPreferred =
      m >= TREND_TEMPLATE_RS_LOOKBACK_PREFERRED + 1
        ? finiteOrNull(rsLine[m - 1 - TREND_TEMPLATE_RS_LOOKBACK_PREFERRED])
        : null;
    if (rsNow === null || rsPrev === null) {
      c7Detail = `Not decidable: the rsLine has ${m} point(s) — a 6-week read needs ≥ ${TREND_TEMPLATE_RS_LOOKBACK + 1} finite points (the last vs the one ${TREND_TEMPLATE_RS_LOOKBACK} sessions back). [SW-02 #7]`;
    } else {
      c7 = rsNow > rsPrev;
      c7Detail = `FALLBACK (no RS rank supplied): relative-strength line ${fmt2(rsNow)} now vs ${fmt2(rsPrev)} ${TREND_TEMPLATE_RS_LOOKBACK} sessions (6 weeks) back — ${
        c7 ? "rising — meets the doc's minimum bar for the RS line" : "flat or falling — below the doc's minimum bar for the RS line"
      }${rsPrevPreferred !== null ? `, and ${rsNow > rsPrevPreferred ? "higher" : "not higher"} over the preferred 13-week window (${TREND_TEMPLATE_RS_LOOKBACK_PREFERRED} sessions)` : ""}. [SW-02 #7]`;
    }
  }
  criteria.push({ id: 7, name: TEMPLATE_CRITERIA_NAMES[6], pass: c7, detail: c7Detail });

  let c8: boolean | null = null;
  let c8Detail: string;
  if (sma50 === null) {
    c8Detail = `Not decidable: the SMA50 leg could not be formed (defensive guard on ${n} usable bars).`;
  } else {
    c8 = price > sma50;
    c8Detail = `Close ${fmt1(price)} vs SMA50 ${fmt1(sma50)} — ${c8 ? "above the short mean (price above the 50-day as the stock comes out of a base)" : "below the short mean"}. [SW-02 #8]`;
  }
  criteria.push({ id: 8, name: TEMPLATE_CRITERIA_NAMES[7], pass: c8, detail: c8Detail });

  const passedCount = criteria.reduce((s, c) => s + (c.pass === true ? 1 : 0), 0);
  const failedCount = criteria.reduce((s, c) => s + (c.pass === false ? 1 : 0), 0);
  const abstained = criteria.filter((c) => c.pass === null);
  const decidable = criteria.length - abstained.length;
  let passed: boolean | null = null;
  if (failedCount > 0) {
    passed = false;
  } else if (abstained.length === 0) {
    passed = passedCount === criteria.length;
  } else {
    passed = null;
  }
  const note =
    abstained.length === 0
      ? `Trend Template: ${passedCount} of ${criteria.length} criteria pass — ${passed ? "an uptrend by this checklist" : "not an uptrend by this checklist"}. ${honesty}`
      : passed === false
        ? `Trend Template: ${passedCount} of ${decidable} decidable criteria pass; ${abstained.length} abstained (${abstained
            .map((c) => c.name)
            .join("; ")}) — at least one decidable criterion failed, so the template fails. ${honesty}`
        : `Trend Template: ${passedCount} of ${decidable} decidable criteria pass; ${abstained.length} abstained (${abstained
            .map((c) => c.name)
            .join("; ")}) — WITHHELD: the eight-point checklist is incomplete, so a confirmed Stage 2 read cannot be issued (never a guessed pass; an abstention is not a failure). ${honesty}`;
  return { passed, criteria, score: passedCount, maxScore: criteria.length, note };
}

export interface RsRankReturnEntry {
  ticker: string;

  trailingReturnPct: number | null;
}

export const RS_RANK_MIN_UNIVERSE = 30;

export function rsPercentileRanks(entries: ReadonlyArray<RsRankReturnEntry>): Map<string, number> {
  const valid = entries.filter(
    (e) => typeof e.trailingReturnPct === "number" && Number.isFinite(e.trailingReturnPct),
  );
  if (valid.length < RS_RANK_MIN_UNIVERSE) return new Map();
  const out = new Map<string, number>();
  for (const e of valid) {
    const r = e.trailingReturnPct as number;
    let lower = 0;
    let equal = 0;
    for (const o of valid) {
      if (o.trailingReturnPct! < r) lower++;
      else if (o.trailingReturnPct! === r) equal++;
    }
    out.set(e.ticker, Math.round(((lower + 0.5 * equal) / valid.length) * 1000) / 10);
  }
  return out;
}

export const MINERVINI_EPS_CAGR_MIN_PCT = 25;

export const MINERVINI_SALES_CAGR_MIN_PCT = 20;

export const SHAKEOUT_PIERCE_BARS = 3;

export const SHAKEOUT_SWING_WINDOW_BARS = 9;

export interface MinerviniFundamentals {

  epsCagr3y: number | null;

  revenueCagr3y: number | null;

  grossMarginTrendPp: number | null;

  netMarginTrendPp?: number | null;

  epsYoYLatestQuarterPct?: number | null;

  latestQuarterLabel?: string | null;

  salesYoYLatestQuarterPct?: number | null;

  epsYoYQuarterlyPct?: number[] | null;

  salesYoYQuarterlyPct?: number[] | null;

  opmQuarterlyPct?: number[] | null;
}

export interface MinerviniFundamentalLeg {
  name: string;

  pass: boolean | null;
  detail: string;
}

export interface MinerviniFundamentalRead {
  legs: MinerviniFundamentalLeg[];

  passed: number | null;

  measurable: number;

  score: number | null;
  note: string;
}

export function minerviniFundamentalLegs(
  f: MinerviniFundamentals | null | undefined
): MinerviniFundamentalRead {
  const legs: MinerviniFundamentalLeg[] = [];
  const absent = f == null;

  const eps = absent ? null : f.epsCagr3y;
  const epsQ = absent ? null : f.epsYoYLatestQuarterPct;
  const qLabel = absent ? null : f.latestQuarterLabel;
  if (epsQ != null) {
    legs.push({
      name: `EPS growth ≥ ${MINERVINI_EPS_CAGR_MIN_PCT}% (latest quarter YoY)`,
      pass: epsQ >= MINERVINI_EPS_CAGR_MIN_PCT,
      detail: `${qLabel ?? "the latest quarter"} EPS YoY ${epsQ.toFixed(1)}% vs the ${MINERVINI_EPS_CAGR_MIN_PCT}% bar (the doc: at least 20 to 25 percent YoY in the most recent one, two, or three quarters — the strict end pinned; 30 to 40 percent or more in superperformance phases; 40 to 100 percent or more in a bull market${
        eps != null ? `; the 3-yr annual CAGR reads ${eps.toFixed(1)}%` : ""
      }) — ${epsQ >= MINERVINI_EPS_CAGR_MIN_PCT ? "his leaders' earnings pace" : "below his leaders' bar"} [SW-09]`,
    });
  } else {
    legs.push({
      name: `EPS growth ≥ ${MINERVINI_EPS_CAGR_MIN_PCT}% (3-yr CAGR — annual fallback)`,
      pass: eps == null ? null : eps >= MINERVINI_EPS_CAGR_MIN_PCT,
      detail:
        eps == null
          ? "ABSTAINS — no 3-yr EPS pair on the stored annual record (never guessed) [SW-09]"
          : `FALLBACK (no quarterly pair stored — the doc's primary form is the latest quarter's YoY): 3-yr EPS CAGR ${eps.toFixed(1)}% vs the ${MINERVINI_EPS_CAGR_MIN_PCT}% bar — ${
              eps >= MINERVINI_EPS_CAGR_MIN_PCT ? "his leaders' earnings pace" : "below his leaders' bar"
            } [SW-09]`,
    });
  }

  const rev = absent ? null : f.revenueCagr3y;
  const revQ = absent ? null : f.salesYoYLatestQuarterPct;
  if (revQ != null) {
    legs.push({
      name: `Sales growth ≥ ${MINERVINI_SALES_CAGR_MIN_PCT}% (latest quarter YoY)`,
      pass: revQ >= MINERVINI_SALES_CAGR_MIN_PCT,
      detail: `${qLabel ?? "the latest quarter"} sales YoY ${revQ.toFixed(1)}% vs the ${MINERVINI_SALES_CAGR_MIN_PCT}% bar (app anchor — the doc demands strong and accelerating sales with no numeric floor; some new market leaders deliver triple-digit sales growth for multiple consecutive quarters${
        rev != null ? `; the 3-yr annual CAGR reads ${rev.toFixed(1)}%` : ""
      }) — ${revQ >= MINERVINI_SALES_CAGR_MIN_PCT ? "institutional-grade demand" : "below the bar"} [SW-11]`,
    });
  } else {
    legs.push({
      name: `Sales growth ≥ ${MINERVINI_SALES_CAGR_MIN_PCT}% (3-yr CAGR — annual fallback)`,
      pass: rev == null ? null : rev >= MINERVINI_SALES_CAGR_MIN_PCT,
      detail:
        rev == null
          ? "ABSTAINS — no 3-yr revenue pair on the stored annual record [SW-11]"
          : `FALLBACK (no quarterly pair stored): 3-yr revenue CAGR ${rev.toFixed(1)}% vs the ${MINERVINI_SALES_CAGR_MIN_PCT}% bar — ${
              rev >= MINERVINI_SALES_CAGR_MIN_PCT ? "institutional-grade demand" : "below the bar"
            } [SW-11]`,
    });
  }

  const gm = absent ? null : f.grossMarginTrendPp;
  const nm = absent ? null : (f.netMarginTrendPp ?? null);
  const gmOk = gm == null ? null : gm > 0;
  const nmOk = nm == null ? null : nm > 0;
  legs.push({
    name: "Margins expanding (gross AND net-margin 3-yr trends > 0pp)",
    pass:
      gmOk === false || nmOk === false
        ? false
        : gmOk === true || nmOk === true
          ? true
          : null,
    detail:
      gm == null && nm == null
        ? "ABSTAINS — neither the gross-margin nor the net-margin pair is complete on the stored record [SW-15]"
        : `gross margin ${gm == null ? "pair incomplete (stated)" : `${gm >= 0 ? "+" : "−"}${Math.abs(gm).toFixed(1)}pp`}${nm == null ? " · net-margin pair incomplete (stated)" : ` · net margin ${nm >= 0 ? "+" : "−"}${Math.abs(nm).toFixed(1)}pp`} over 3 years — ${
            gmOk === false || nmOk === false
              ? "a measured margin leg is flat or contracting"
              : gmOk === true && nmOk === true
                ? "both expanding ([SW-15]: the best margin improvement comes from pricing power rooted in strong demand)"
                : "the measured leg(s) expanding; the incomplete leg is stated, not guessed"
          } [SW-15]`,
  });

  const epsQSeries = absent ? null : (f.epsYoYQuarterlyPct ?? null);
  if (epsQSeries != null && epsQSeries.length >= 4) {
    const rollAvg: number[] = [];
    for (let i = 1; i < epsQSeries.length; i++) {
      rollAvg.push((epsQSeries[i]! + epsQSeries[i - 1]!) / 2);
    }
    const latestRoll = rollAvg[rollAvg.length - 1]!;
    const priorRoll = rollAvg[rollAvg.length - 2] ?? null;
    if (priorRoll != null) {
      legs.push({
        name: "Earnings accelerating (2-qtr rolling average rising — the smoothed YoY series)",
        pass: latestRoll > priorRoll,
        detail:
          `the two-quarter rolling average of quarterly EPS YoY over the last ${epsQSeries.length} quarters: latest ${latestRoll.toFixed(1)}% vs prior ${priorRoll.toFixed(1)}% — ${
            latestRoll > priorRoll ? "ACCELERATING (the smoothed series the master screens for — his own smoothing for noisy quarterly prints)" : "decelerating (the smoothed earnings series is flattening/rolling over)"
          } [SW-10]`,
      });
    }
  }

  const salesQSeries = absent ? null : (f.salesYoYQuarterlyPct ?? null);
  const opmSeries = absent ? null : (f.opmQuarterlyPct ?? null);
  if (
    epsQSeries != null && salesQSeries != null && opmSeries != null &&
    epsQSeries.length >= 4 && salesQSeries.length >= 4 && opmSeries.length >= 4
  ) {
    const accelerating3 = (series: number[]): boolean | null => {
      let ok: boolean | null = null;
      for (let i = series.length - 3; i < series.length; i++) {
        const now = series[i]!;
        const prev = series[i - 1] ?? null;
        if (prev == null) return null;
        const step = now > prev;
        ok = ok === null ? step : ok && step;
      }
      return ok;
    };
    const epsAccel = accelerating3(epsQSeries);
    const salesAccel = accelerating3(salesQSeries);
    const marginAccel = accelerating3(opmSeries);
    const code33 =
      epsAccel === null || salesAccel === null || marginAccel === null
        ? null
        : epsAccel === true && salesAccel === true && marginAccel === true;
    legs.push({
      name: "Code 33 — three consecutive quarters of simultaneous earnings + sales + margin acceleration",
      pass: code33,
      detail:
        `EPS YoY ${epsQSeries.slice(-4).map((x) => x.toFixed(0)).join("→")}% · sales YoY ${salesQSeries.slice(-4).map((x) => x.toFixed(0)).join("→")}% · OPM ${opmSeries.slice(-4).map((x) => x.toFixed(1)).join("→")}% — ${
          code33 === true
            ? "CODE 33: all three components accelerate together — the most powerful earnings configuration"
            : code33 === false
              ? "not a Code 33 (at least one component decelerates)"
              : "the three-quarter window is incomplete"
        } [SW-12]`,
    });
  }

  const measurableFinal = legs.filter((l) => l.pass !== null).length;
  const passedFinal = legs.reduce((s, l) => s + (l.pass === true ? 1 : 0), 0);
  const score = measurableFinal > 0 ? Math.round((passedFinal / legs.length) * 100) : null;
  const note =
    measurableFinal === 0
      ? `Minervini fundamentals: no measurable leg on the stored annual record (all ${legs.length} abstain — the honest empty state, never a guessed read).`
      : `Minervini fundamentals: ${passedFinal} of ${measurableFinal} measurable legs pass (${legs
          .map((l) => `${l.name.split(" ")[0]} ${l.pass === true ? "✓" : l.pass === false ? "✗" : "—"}`)
          .join(" · ")}) — the doc's fundamental screen beside the price-only Trend Template (the funnel's second stage: earnings, sales, and margin growth — the doc's SW-08, the acceleration leg SW-10, the Code-33 configuration SW-12); the template's own 8-criteria score is untouched.`;
  return { legs, passed: measurableFinal > 0 ? passedFinal : null, measurable: measurableFinal, score, note };
}

export interface ShakeoutRead {

  occurred: boolean | null;

  barsAgo: number | null;

  swingLow: number | null;

  volumeSpiked: boolean | null;
  note: string;
}

export function detectShakeoutPlus3(bars: ReadonlyArray<PatternBar>): ShakeoutRead {
  const usable = bars.filter((b) => Number.isFinite(b.c) && b.c > 0 && Number.isFinite(b.h) && Number.isFinite(b.l) && b.h >= b.l);
  const n = usable.length;
  const abstain = (reason: string): ShakeoutRead => ({
    occurred: null,
    barsAgo: null,
    swingLow: null,
    volumeSpiked: null,
    note: `Shakeout+3 ABSTAINS — ${reason} Every field is null rather than a guess. [SW-34]`,
  });

  if (n < SHAKEOUT_SWING_WINDOW_BARS + SHAKEOUT_PIERCE_BARS) {
    return abstain(
      `only ${n} usable bar(s) — the read needs ≥ ${SHAKEOUT_SWING_WINDOW_BARS + SHAKEOUT_PIERCE_BARS} (a ${SHAKEOUT_SWING_WINDOW_BARS}-bar swing-low window fully before the ${SHAKEOUT_PIERCE_BARS}-bar pierce window).`
    );
  }
  const swingWin = usable.slice(n - SHAKEOUT_PIERCE_BARS - SHAKEOUT_SWING_WINDOW_BARS, n - SHAKEOUT_PIERCE_BARS);
  const swingLow = Math.min(...swingWin.map((b) => b.l));

  for (let i = n - 1; i >= n - SHAKEOUT_PIERCE_BARS; i--) {
    const bar = usable[i];
    if (bar.l < swingLow && bar.c > swingLow) {
      const barsAgo = n - 1 - i;

      let volumeSpiked: boolean | null = null;
      if (i >= 10) {
        const base = usable.slice(i - 10, i);
        if (base.every((b) => Number.isFinite(b.v) && b.v > 0)) {
          const meanV = base.reduce((s, b) => s + b.v, 0) / 10;
          volumeSpiked = Number.isFinite(bar.v) && bar.v > 0 ? bar.v >= 1.5 * meanV : null;
        }
      }
      const note =
        `SHAKEOUT+3 — the low ${bar.l.toFixed(2)} pierced the prior ${SHAKEOUT_SWING_WINDOW_BARS}-bar swing low ${swingLow.toFixed(2)} and the close ${bar.c.toFixed(2)} recovered above it ${barsAgo === 0 ? "on the latest bar" : `${barsAgo} bar(s) ago`} — the doc's price shakeout that strengthens a base (at the lows, on the right side, or in the handle or pivot area; never buy while a stock is still undercutting support — wait for the turn to prove itself) [SW-34]` +
        (volumeSpiked == null ? " (the volume baseline could not be formed — abstains, never guessed)" : volumeSpiked ? ", on a volume spike (≥ 1.5× the prior 10-bar mean — the tell-tale flush)" : ", WITHOUT a volume spike (a quiet pierce — weaker but still a recovered breakdown)") +
        ".";
      return { occurred: true, barsAgo, swingLow, volumeSpiked, note };
    }
  }
  return {
    occurred: false,
    barsAgo: null,
    swingLow,
    volumeSpiked: null,
    note: `No shakeout in the last ${SHAKEOUT_PIERCE_BARS} bars — no low pierced the prior ${SHAKEOUT_SWING_WINDOW_BARS}-bar swing low ${swingLow.toFixed(2)} and recovered; the read simply did not fire (a non-event, honestly reported). [SW-34]`,
  };
}

export const VCP_WINDOW_BARS = 60;

export const VCP_MIN_BARS = 15;

export const VCP_SWING_NEIGHBOURHOOD = 3;

export const VCP_MAX_FIRST_CONTRACTION_PCT = 35;

export const VCP_TIGHTENING_RATIO = 0.6;

export const VCP_MAX_FINAL_CONTRACTION_PCT = 12;

export const VCP_MIN_CONTRACTIONS = 2;

export const VCP_MAX_CONTRACTIONS = 6;

export const VCP_VOL_AVG_BARS = 50;

export const VCP_DRY_UP_RATIO = 0.6;

export const VCP_PIVOT_VOL_MULT = 1.25;

export const VCP_PIVOT_VOL_WINDOW = 50;

export interface VcpRead {
  detected: boolean;

  contractions: number;
  lastContractionPct: number | null;
  volumeDryUp: boolean | null;
  baseDepthPct: number | null;
  baseLengthBars: number | null;

  pivot: number | null;

  pivotTriggered: boolean | null;

  pivotVolumeConfirmed: boolean | null;
  note: string;
}

interface VcpLeg {
  fromIndex: number;
  high: number;
  low: number;
  pct: number;
}

export function vcpDetect(bars: ReadonlyArray<PatternBar>): VcpRead {
  const clean = usableBars(bars);
  const n = clean.length;
  const proxyNote =
    "Re-pinned to " +
    MINERVINI_DOC_SOURCE +
    ": SW-29 (the contraction geometry), SW-31 (depth limits), SW-36 (the pivot point) and SW-37 (volume at the pivot) — a daily-bar proxy with swing pivots as ±" +
    VCP_SWING_NEIGHBOURHOOD +
    "-bar neighbourhood extremes, NOT the proprietary VCP methodology.";

  if (n < VCP_MIN_BARS) {
    return {
      detected: false,
      contractions: 0,
      lastContractionPct: null,
      volumeDryUp: null,
      baseDepthPct: null,
      baseLengthBars: null,
      pivot: null,
      pivotTriggered: null,
      pivotVolumeConfirmed: null,
      note: `ABSTAINS — insufficient history: ${n} usable bars (of ${bars.length} supplied); a VCP-style base scan needs ≥ ${VCP_MIN_BARS} bars to host its swing pivots. ${proxyNote}`,
    };
  }

  const win = clean.slice(Math.max(0, n - VCP_WINDOW_BARS));
  const W = win.length;

  const swingHighs: number[] = [];
  for (let i = 0; i < W; i++) {
    const lo = Math.max(0, i - VCP_SWING_NEIGHBOURHOOD);
    const hi = Math.min(W - 1, i + VCP_SWING_NEIGHBOURHOOD);
    let isMax = true;
    for (let j = lo; j <= hi; j++) {
      if (win[j].h > win[i].h) {
        isMax = false;
        break;
      }
    }
    if (!isMax) continue;
    if (
      swingHighs.length > 0 &&
      i - swingHighs[swingHighs.length - 1] <= VCP_SWING_NEIGHBOURHOOD
    ) {
      continue;
    }
    swingHighs.push(i);
  }

  const legs: VcpLeg[] = [];
  for (let k = 0; k < swingHighs.length; k++) {
    const sh = swingHighs[k];
    const segEnd = k + 1 < swingHighs.length ? swingHighs[k + 1] - 1 : W - 1;
    if (segEnd <= sh) continue;
    let low = Infinity;
    for (let j = sh + 1; j <= segEnd; j++) {
      if (win[j].l < low) low = win[j].l;
    }
    const pct = dropPct(win[sh].h, low);
    if (pct === null) continue;
    legs.push({ fromIndex: sh, high: win[sh].h, low, pct });
  }

  if (legs.length === 0) {
    return {
      detected: false,
      contractions: 0,
      lastContractionPct: null,
      volumeDryUp: null,
      baseDepthPct: null,
      baseLengthBars: null,
      pivot: null,
      pivotTriggered: null,
      pivotVolumeConfirmed: null,
      note: `NOT a VCP — no contraction legs could be formed in the last ${W} bars (a leg needs a swing high followed by a lower low before the next swing high or the last bar). ${proxyNote}`,
    };
  }

  let chain: VcpLeg[] = [];
  let violation = "";
  for (const leg of legs) {
    if (chain.length === 0) {
      if (leg.pct <= VCP_MAX_FIRST_CONTRACTION_PCT) chain.push(leg);

    } else {
      const prevPct = chain[chain.length - 1].pct;
      const cap = VCP_TIGHTENING_RATIO * prevPct;
      if (leg.pct <= cap) {
        chain.push(leg);
      } else {
        violation = `contraction ${chain.length + 1} (${leg.pct.toFixed(1)}%) exceeded ${VCP_TIGHTENING_RATIO} × contraction ${chain.length} (${prevPct.toFixed(1)}%) = ${cap.toFixed(1)}%`;
        chain = leg.pct <= VCP_MAX_FIRST_CONTRACTION_PCT ? [leg] : [];
      }
    }
  }

  if (chain.length === 0) {
    const deepest = Math.max(...legs.map((l) => l.pct));
    return {
      detected: false,
      contractions: 0,
      lastContractionPct: null,
      volumeDryUp: null,
      baseDepthPct: null,
      baseLengthBars: null,
      pivot: null,
      pivotTriggered: null,
      pivotVolumeConfirmed: null,
      note: `NOT a VCP — every contraction leg in the window (deepest ${fmt1(deepest)}%) exceeds the ${VCP_MAX_FIRST_CONTRACTION_PCT}% first-contraction cap (the doc: most constructive setups correct between 10 and 35 percent, with some as much as 40), so no tightening sequence can even open. ${proxyNote}`,
    };
  }

  const lastLeg = chain[chain.length - 1];
  const baseStart = chain[0].fromIndex;
  const baseLen = W - baseStart;
  let maxH = -Infinity;
  let minL = Infinity;
  for (let j = baseStart; j < W; j++) {
    if (win[j].h > maxH) maxH = win[j].h;
    if (win[j].l < minL) minL = win[j].l;
  }
  const depth = dropPct(maxH, minL);

  let volumeDryUp: boolean | null = null;
  let dryUpText = "volume dry-up NOT DECIDABLE";
  let dryUpReason = "";
  let extremeLowText = "";
  {
    const finalSeg = win.slice(lastLeg.fromIndex, W - 1);
    const segMean = finalSeg.length > 0 ? mean(finalSeg.map((b) => b.v)) : null;
    const volAvg = smaLast(clean.map((b) => b.v), VCP_VOL_AVG_BARS);
    if (segMean === null) {
      dryUpReason = "the final contraction holds non-finite volume";
    } else if (volAvg === null) {
      dryUpReason = `the 50-day volume average could not be formed (needs ≥ ${VCP_VOL_AVG_BARS} usable bars of finite volume — this read has ${n})`;
    } else if (volAvg <= 0) {
      dryUpReason = "the 50-day volume average is non-positive";
    } else {
      volumeDryUp = segMean < volAvg;
      const minSegVol = Math.min(...finalSeg.map((b) => b.v));
      const extremeLowDay = Number.isFinite(minSegVol) && minSegVol <= VCP_DRY_UP_RATIO * volAvg;
      extremeLowText = extremeLowDay
        ? `; the final leg holds a day at ≤ ${VCP_DRY_UP_RATIO * 100}% of that average (app anchor for the doc's "one or two extremely low days")`
        : "; no day at ≤ 60% of that average (the doc's extremely-low days absent)";
      dryUpText = volumeDryUp
        ? `volume dry-up TRUE (final-contraction mean ${fmt1(segMean)} < the ${VCP_VOL_AVG_BARS}-day volume average ${fmt1(volAvg)} [SW-37]${extremeLowText})`
        : `volume dry-up FALSE (final-contraction mean ${fmt1(segMean)} ≥ the ${VCP_VOL_AVG_BARS}-day volume average ${fmt1(volAvg)} [SW-37])`;
    }
  }
  if (dryUpReason !== "") dryUpText = `${dryUpText} (${dryUpReason})`;

  const pctList = chain.map((l) => `${l.pct.toFixed(1)}%`).join(" → ");

  const detected = chain.length >= VCP_MIN_CONTRACTIONS && lastLeg.pct <= VCP_MAX_FINAL_CONTRACTION_PCT;

  const pivot = lastLeg.high;
  const lastBar = win[W - 1];
  const pivotTriggered: boolean | null = lastBar.c > pivot;
  let pivotVolumeConfirmed: boolean | null = null;
  let pivotVolText = "pivot volume NOT DECIDABLE";
  {
    const volWin: number[] = [];
    for (let j = Math.max(0, W - VCP_PIVOT_VOL_WINDOW); j < W - 1; j++) {
      const v = win[j].v;
      if (Number.isFinite(v) && v >= 0) volWin.push(v);
    }
    const volMean = volWin.length >= 10 ? mean(volWin) : null;
    const lastVol = lastBar.v;
    if (volMean !== null && volMean > 0 && Number.isFinite(lastVol) && lastVol >= 0) {
      pivotVolumeConfirmed = lastVol >= VCP_PIVOT_VOL_MULT * volMean;
      pivotVolText = pivotVolumeConfirmed
        ? `pivot volume CONFIRMED (breakout-day ${fmt1(lastVol)} ≥ ${VCP_PIVOT_VOL_MULT}× the ${VCP_PIVOT_VOL_WINDOW}-bar mean ${fmt1(volMean)} — an app anchor for the doc's "expanding volume" [SW-36])`
        : `pivot volume NOT confirmed (breakout-day ${fmt1(lastVol)} < ${VCP_PIVOT_VOL_MULT}× the ${VCP_PIVOT_VOL_WINDOW}-bar mean ${fmt1(volMean)} [SW-36])`;
    } else {
      pivotVolText = "pivot volume NOT DECIDABLE (insufficient usable volume history)";
    }
  }
  const pivotText = `Pivot ${pivot.toFixed(2)} (the final contraction's swing high — the line of least resistance; buy as the price crosses it, never front-running it, never chasing more than a few percentage points above it) [SW-36]: latest close ${lastBar.c.toFixed(2)} is ${pivotTriggered ? "ABOVE" : "not above"} the pivot; ${pivotVolText}.`;

  let note: string;
  if (detected) {
    note = `VCP-STYLE BASE DETECTED — ${chain.length} contractions (${pctList}) (the doc: a sequence of two to six, usually two to four [SW-29]): the first within ${VCP_MAX_FIRST_CONTRACTION_PCT}% [SW-31], each subsequent within ${VCP_TIGHTENING_RATIO} × the previous (the doc's example 25→15→8 implies 0.6) [SW-29], the final within ${VCP_MAX_FINAL_CONTRACTION_PCT}% (app anchor — the doc's own examples end at 8% in SW-29 and 3% in SW-30); base ${baseLen} bars from the first swing high, ${fmt1(depth)}% deep; ${dryUpText}; ${pivotText} ${proxyNote}`;
  } else if (chain.length < VCP_MIN_CONTRACTIONS) {
    note = `NOT a VCP — the most recent tightening sequence (${pctList}) has only ${chain.length} contraction${chain.length === 1 ? "" : "s"} — the pattern needs ≥ ${VCP_MIN_CONTRACTIONS} (the doc: two to six, typically two to four)${violation ? `; the earlier sequence was rejected because ${violation}` : ""}. ${dryUpText}. ${proxyNote}`;
  } else {
    note = `NOT a VCP — the sequence tightened correctly (${pctList}) but the final contraction ${fmt1(lastLeg.pct)}% exceeds the ${VCP_MAX_FINAL_CONTRACTION_PCT}% cap (a valid base must end on its tightest leg). ${dryUpText}. ${proxyNote}`;
  }
  if (detected && chain.length > VCP_MAX_CONTRACTIONS) {
    note = `${note} NOTE: ${chain.length} contractions run past the doc's two-to-six band [SW-29].`;
  }

  return {
    detected,
    contractions: chain.length,
    lastContractionPct: lastLeg.pct,
    volumeDryUp,
    baseDepthPct: depth,
    baseLengthBars: baseLen,
    pivot,
    pivotTriggered,
    pivotVolumeConfirmed,
    note,
  };
}

export const MPM_INITIAL_STOP_PCT = 8;

const MPM_INITIAL_STOP_HARD_PCT = 6;

export type MpmEnvironment = "normal" | "hard";

export const MPM_WALL_PCT = 10;

export const MPM_3R = 3;

export const MPM_CLIMAX_MIN_PCT = 25;

export const MPM_CLIMAX_WINDOW_BARS = 15;

export const MPM_UPDAY_SHARE_PCT = 70;

export const MPM_UPDAY_WINDOW_BARS = 15;

export const MPM_AVG_GAIN_PCT = 10;

export const MPM_SELL_HALF_MULT = 2;

export const MPM_TENNIS_BALL_BARS = 5;

export const MPM_SQUAT_WINDOW_BARS = 10;

const MPM_LARGEST_DOWN_MIN_BARS = 3;

const MPM_UPDAY_MIN_DECIDED_DAYS = 7;

export interface MinerviniPostBreakoutRead {

  anchored: boolean;

  pivot: number | null;

  entry: number | null;

  barsSinceBreakout: number | null;

  gainPct: number | null;

  initialStop: number | null;

  wallStop: number | null;

  breakevenArmed: boolean | null;

  violations: number;

  largestDownDay: boolean | null;

  climaxRun: boolean | null;

  upDayExhaustion: boolean | null;

  protectiveStop: number | null;

  verdict: "HEALTHY" | "CAUTION" | "VIOLATIONS" | "SELL SIGNAL" | "NO BREAKOUT" | null;
  note: string;
}

export function minerviniPostBreakoutMonitor(
  bars: ReadonlyArray<PatternBar>,
  pivotHint?: number | null,
  environment?: MpmEnvironment | null,
): MinerviniPostBreakoutRead {
  const clean = usableBars(bars);
  const n = clean.length;
  const envHard = environment === "hard";
  const initialStopPct = envHard ? MPM_INITIAL_STOP_HARD_PCT : MPM_INITIAL_STOP_PCT;
  const stopPctLabel = envHard
    ? `${MPM_INITIAL_STOP_HARD_PCT}% [SW-68 — the environment-hardened stop: the JSON's own "tighten stops from 7-8 percent to 5-6 percent" when conditions turn difficult, set at the band's 6% endpoint]`
    : `${MPM_INITIAL_STOP_PCT}% [SW-68 — the JSON's 7-8% normal stop, tightened to 5-6% when the environment hardens]`;
  const proxyNote =
    " Re-pinned to " +
    MINERVINI_DOC_SOURCE +
    ": the stop ladder in the JSON's SW-80 priority order (first limit the loss with the initial stop [SW-68 — the JSON's 7–8% normal stop, tightened to 5–6% when the environment hardens], then protect the breakeven line [SW-70's 3R arming]), the 10% absolute wall [SW-64], the climax watch [SW-76], the up-day exhaustion checklist [SW-77] and the distribution sell signal [SW-78] — a daily-bar proxy, advisory, never an auto-sell. (The old ST-13 violation checklist, ST-09 tennis-ball, ST-10 pullback-to-pivot, ST-14 squat, ST-18 sell-half and LT-13 50-day-trailing legs were purged with the 2026-11 masters-data rewire: those doctrines live only in the JSON's Short-/Long-term sections, and the strict whitelist maps Minervini to the Swing Trading section ONLY.)";

  const noBreakout = (reason: string): MinerviniPostBreakoutRead => ({
    anchored: false,
    pivot: null,
    entry: null,
    barsSinceBreakout: null,
    gainPct: null,
    initialStop: null,
    wallStop: null,
    breakevenArmed: null,
    violations: 0,
    largestDownDay: null,
    climaxRun: null,
    upDayExhaustion: null,
    protectiveStop: null,
    verdict: "NO BREAKOUT",
    note: `NO BREAKOUT — ${reason}.${proxyNote}`,
  });

  if (n === 0) {
    return noBreakout("no usable bars were supplied (malformed OHLC is dropped, never guessed through)");
  }

  let pivot: number | null = null;
  if (pivotHint != null && Number.isFinite(pivotHint) && pivotHint > 0) {
    pivot = pivotHint;
  } else {
    pivot = vcpDetect(clean).pivot;
  }
  if (pivot == null || !Number.isFinite(pivot) || pivot <= 0) {
    return noBreakout(
      "no pivot to anchor to — no usable pivot hint was supplied and the VCP-style scan minted none"
    );
  }

  const scanStart = Math.max(0, n - VCP_WINDOW_BARS);
  let anchor = -1;
  for (let i = scanStart; i < n; i++) {
    if (clean[i].c > pivot) {
      anchor = i;
      break;
    }
  }
  if (anchor === -1) {
    return noBreakout(
      `no close above the pivot ${pivot.toFixed(2)} in the last ${n - scanStart} bars — the breakout trigger never fired`
    );
  }

  const entry = clean[anchor].c;
  const lastBar = clean[n - 1];
  const lastClose = lastBar.c;
  const bsb = n - 1 - anchor;

  const initialStop = entry * (1 - initialStopPct / 100);
  const wallStop = entry * (1 - MPM_WALL_PCT / 100);

  if (bsb === 0) {

    return {
      anchored: true,
      pivot,
      entry,
      barsSinceBreakout: 0,
      gainPct: null,
      initialStop,
      wallStop,
      breakevenArmed: null,
      violations: 0,
      largestDownDay: null,
      climaxRun: null,
      upDayExhaustion: null,
      protectiveStop: null,
      verdict: null,
      note: `BREAKOUT TODAY — the latest bar is the first close (${entry.toFixed(2)}) above the pivot ${pivot.toFixed(2)}; the initial stop is set ${stopPctLabel} below the entry close at ₹${initialStop.toFixed(2)} with the ${MPM_WALL_PCT}% absolute wall at ₹${wallStop.toFixed(2)} [SW-64]; no post-breakout bars to monitor yet — every watch leg abstains.${proxyNote}`,
    };
  }

  const gainPct = pctAbove(lastClose, entry);

  const breakevenArmed = gainPct !== null && gainPct >= MPM_3R * initialStopPct;

  let protectiveStop = initialStop;

  let stopBasis = `the ${stopPctLabel} initial stop [priority one of SW-80's order]`;
  if (breakevenArmed && entry > protectiveStop) {
    protectiveStop = entry;
    stopBasis = "breakeven, the three-times-risk arming [SW-70 trigger (1); priority two of SW-80's order — protect the breakeven line once the stock advances]";
  }

  const stopThrough = protectiveStop > lastClose;
  if (stopThrough) protectiveStop = lastClose;

  let largestDownDay: boolean | null = null;
  let downDayVolLargest = false;
  if (bsb >= MPM_LARGEST_DOWN_MIN_BARS) {
    const lastDecline = dropPct(clean[n - 2].c, lastClose);
    let maxOtherDecline = -Infinity;
    for (let i = anchor + 1; i <= n - 2; i++) {
      const d = dropPct(clean[i - 1].c, clean[i].c);
      if (d !== null && d > maxOtherDecline) maxOtherDecline = d;
    }
    let maxOtherVol = -Infinity;
    for (let i = anchor; i <= n - 2; i++) {
      if (clean[i].v > maxOtherVol) maxOtherVol = clean[i].v;
    }
    largestDownDay =
      lastDecline !== null && lastDecline > 0 && lastDecline >= maxOtherDecline;
    downDayVolLargest = lastBar.v >= maxOtherVol;
  }

  let climaxRun = false;
  for (let a = anchor; a < n && !climaxRun; a++) {
    for (let b = a + 1; b <= Math.min(n - 1, a + MPM_CLIMAX_WINDOW_BARS); b++) {
      const g = pctAbove(clean[b].c, clean[a].c);
      if (g !== null && g >= MPM_CLIMAX_MIN_PCT) {
        climaxRun = true;
        break;
      }
    }
  }

  let upDayExhaustion: boolean | null = null;
  {
    let upWin = 0;
    let downWin = 0;
    for (let i = Math.max(1, n - MPM_UPDAY_WINDOW_BARS); i < n; i++) {
      if (clean[i].c > clean[i - 1].c) upWin++;
      else if (clean[i].c < clean[i - 1].c) downWin++;
    }
    const decided = upWin + downWin;
    if (decided >= MPM_UPDAY_MIN_DECIDED_DAYS) {
      upDayExhaustion = (upWin / decided) * 100 >= MPM_UPDAY_SHARE_PCT;
    }
  }

  const warnings: string[] = [];
  if (climaxRun) warnings.push(`a ${MPM_CLIMAX_MIN_PCT}%+ run within ${MPM_CLIMAX_WINDOW_BARS} bars (1–3 weeks) — the climax watch [SW-76]`);
  if (upDayExhaustion === true) warnings.push(`${MPM_UPDAY_SHARE_PCT}%+ up days over the ${MPM_UPDAY_WINDOW_BARS}-bar window — the exhaustion watch [SW-77(d); the JSON's full (a)–(h) checklist also lists (a) late fourth- and fifth-stage bases, (b) P/E expansion of 2×+, (c) the climax run of 25–50%+ in 1–3 weeks, (e) 6–10 days of accelerated advance with only 2 or 3 down days, (f) the largest up day since the move began, (g) the widest daily spread since the move began, and (h) recent exhaustion gaps]`);
  if (largestDownDay === true)
    warnings.push(
      `the largest daily decline since the breakout${downDayVolLargest ? " on the largest volume" : ""} — the distribution sell signal [SW-78 — the price is down because the big players know or suspect something; listen to the stock, not the company or the media]`,
    );
  const violations = warnings.length;

  let verdict: NonNullable<MinerviniPostBreakoutRead["verdict"]>;
  if (largestDownDay === true) {
    verdict = "SELL SIGNAL";
  } else if (climaxRun || upDayExhaustion === true) {
    verdict = "CAUTION";
  } else {
    verdict = "HEALTHY";
  }

  const flags: string[] = [];
  if (breakevenArmed) flags.push("breakeven armed [SW-70 trigger (1)]");

  const warningText =
    violations === 0
      ? "no sell warning fired [SW-76/SW-77/SW-78 clear]"
      : `${violations} sell warning${violations > 1 ? "s" : ""} [the more signals that converge, the more aggressively sell into strength — SW-77]: ${warnings.join("; ")}`;

  const note =
    `${bsb} bar${bsb === 1 ? "" : "s"} past the pivot ₹${pivot.toFixed(2)} (entry ₹${entry.toFixed(2)}); ` +
    `${gainPct === null ? "—" : `${gainPct >= 0 ? "+" : ""}${gainPct.toFixed(1)}%`} from the entry close; ` +
    `governing stop ₹${protectiveStop.toFixed(2)} (${stopBasis})${stopThrough ? " — the uncapped line sits above the last close: the stop is through" : ""}; ` +
    `${warningText}${flags.length > 0 ? `; ${flags.join("; ")}` : ""} — ${verdict}.${proxyNote}`;

  return {
    anchored: true,
    pivot,
    entry,
    barsSinceBreakout: bsb,
    gainPct,
    initialStop,
    wallStop,
    breakevenArmed,
    violations,
    largestDownDay,
    climaxRun,
    upDayExhaustion,
    protectiveStop,
    verdict,
    note,
  };
}

export const MINERVINI_PRINCIPLES: InvestorPrinciple[] = MINERVINI_CANON;

export interface MinerviniStructureCoverage {
  structure: string;
  rules: readonly string[];
  note: string;
}

export const MINERVINI_STRUCTURE_RULES: readonly MinerviniStructureCoverage[] = [
  {
    structure: "minerviniTrendTemplate",
    rules: ["SW-02", "SW-06", "SW-08"],
    note: "the eight-criterion Trend Template (the JSON's SW-02 — all eight criteria in the JSON's own order, each detail citing [SW-02 #N]); SW-06's Stage-2 context and SW-08's breakout-day timing notes ride the template's detail lines",
  },
  {
    structure: "minerviniFundamentalLegs",
    rules: ["SW-09", "SW-10", "SW-11", "SW-12", "SW-15"],
    note: "the EPS leg [SW-09], the earnings-acceleration leg (2-qtr rolling average rising) [SW-10], the Code-33 three-quarter simultaneous-acceleration read [SW-12], the sales leg [SW-11] and the expanding-margins leg [SW-15]",
  },
  {
    structure: "vcpDetect",
    rules: ["SW-29", "SW-30", "SW-31", "SW-36", "SW-37"],
    note: "the VCP contraction geometry [SW-29], the base-dating/length discipline [SW-30], the depth limit [SW-31], the pivot point and its expanding-volume trigger [SW-36], and the final-contraction volume below the 50-day average [SW-37]",
  },
  {
    structure: "detectShakeoutPlus3",
    rules: ["SW-34"],
    note: "the pierce-and-recover shakeout read [SW-34]",
  },
  {
    structure: "swingVolumeConfirm (swing-setup.ts)",
    rules: ["SW-35"],
    note: "the accumulation volume signature [SW-35] — the 20-bar up/down-volume ratio lives in swingVolumeConfirm (swing-setup.ts), NOT here (audit defect 6 fix: this map previously misattributed SW-35 to the shakeout structure)",
  },
  {
    structure: "minerviniPostBreakoutMonitor",
    rules: ["SW-64", "SW-68", "SW-70", "SW-76", "SW-77", "SW-78", "SW-80"],
    note: "the 8% initial stop [SW-68 — tightened to the 6% band endpoint when the environment hardens] and the 10% absolute wall [SW-64] under SW-80's priority order, the 3R breakeven arming [SW-70], the climax run [SW-76], the up-day-exhaustion watch [SW-77] and the largest-decline sell signal [SW-78] (the old ST-09/ST-10/ST-13/ST-14/ST-18 and LT-13 legs were purged — non-whitelisted sections)",
  },
  {
    structure: "brainServiceSwingMarketContext (the swing board's market-gate and per-candidate chips)",
    rules: ["SW-48", "SW-49", "SW-50", "SW-53"],
    note: "the out-of-correction timing context [SW-48], the lockout-rally index-setback containment chip [SW-49], the bottoming checklist's leader-rhythm chip [SW-50], and the 1%-per-trade risk budget's placement below SW-53's 1.25–2.5% band [SW-53]",
  },
  {
    structure: "minerviniStageAnalysis (swing-minervini-rules.ts)",
    rules: ["SW-143", "SW-144", "SW-145", "SW-146", "SW-531", "SW-532"],
    note: "the four Weinstein–Minervini stages measured off the stored bars — Stage 1 neglect [SW-143], Stage 2 advancing (the only stage to buy) [SW-144], Stage 3 topping [SW-145], Stage 4 declining [SW-146] — plus the six-point Stage-1-to-2 transition checklist [SW-531] and the Stage-2 volume signature [SW-532]",
  },
  {
    structure: "minerviniFiftyTwoWeekProximity (swing-minervini-rules.ts)",
    rules: ["SW-142", "SW-125"],
    note: "the 52-week-high striking-distance tiers — the 5–15% striking-distance band and the new-high-list focus [SW-142] and the within-25%-of-the-high template leg [SW-125]",
  },
  {
    structure: "minerviniMarketTimingGate (swing-minervini-rules.ts)",
    rules: ["SW-384", "SW-392", "SW-381"],
    note: "the rally-confirmation volume rule — up days on rising volume, pullbacks on lighter volume [SW-384] — the leaders-above-their-own-lines bear-market exception [SW-392] and the out-of-correction window where 90%+ of superperformance stocks begin [SW-381]",
  },
  {
    structure: "minerviniSellRuleChecklist (swing-minervini-rules.ts)",
    rules: ["SW-322", "SW-323", "SW-77"],
    note: "the climax-extension sell reads the post-breakout monitor does not carry: the 70%+ up-day count when extended [SW-322], the largest up day and/or largest daily spread since the move began [SW-323] and the warnings-checklist convergence [SW-77 — the legacy late-stage exhaustion item, re-verified against the book file's warnings checklist]",
  },
  {
    structure: "minerviniVelocityMath (swing-minervini-rules.ts)",
    rules: ["SW-118", "SW-398", "SW-401", "SW-407", "SW-410"],
    note: "the velocity-trade compounding ladder [SW-118], the expectancy kernel [SW-398], the loss-recovery math [SW-401], the batting-average optimal gain/loss ratios [SW-407] and the compounding product [SW-410]",
  },
];
