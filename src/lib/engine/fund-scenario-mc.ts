import { percentile, sampleStdev } from "./math";
import { PROJECTION_HORIZON_YEARS } from "./fund-projection";

import { mulberry32 } from "./monte-carlo-bands";

export const FUND_SCENARIO_METHOD = "regime-mc";

export const FUND_SCENARIO_METHOD_POOLED = "regime-mc-pooled";

export const FUND_SCENARIO_HORIZON_YEARS = PROJECTION_HORIZON_YEARS;

export const FUND_SCENARIO_MIN_MONTH_ENDS = 37;

export const FUND_SCENARIO_MIN_REGIME_MONTHS = 12;

const FUND_SCENARIO_POOLED_MIN_OWN_MONTH_ENDS = 13;

const FUND_SCENARIO_POOLED_MIN_FUNDS = 3;

const FUND_SCENARIO_POOLED_MIN_MONTHS = 37;

export const FUND_SCENARIO_TRANSITION_PRIOR_MONTHS = 60;

const FUND_SCENARIO_BULL_THRESHOLD_PCT = 20;

const FUND_SCENARIO_BEAR_THRESHOLD_PCT = -10;

export const FUND_SCENARIO_MIN_PATHS = 500;

export const FUND_SCENARIO_DEFAULT_PATHS = 2000;

export const FUND_SCENARIO_DEFAULT_SEED = 7;

const LUMPSUM_START = 100_000;
const SIP_MONTHLY = 10_000;

export const FUND_SCENARIO_DISCLAIMER =
  "Regime-switching Monte Carlo, not a forecast: thousands of seeded, reproducible futures under a stated 3-regime model (fitted on this fund's own NAV history where it exists, Indian-market defaults named where it does not). Actual outcomes will differ — read the p10–p90 band, never the median alone.";

export type ScenarioRegime = "bull" | "base" | "bear";
const REGIMES: readonly ScenarioRegime[] = ["bull", "base", "bear"];

export interface RegimeParams {
  driftPct: number;
  volPct: number;
}

export const FUND_SCENARIO_REGIME_DEFAULTS: Record<ScenarioRegime, RegimeParams> = {
  bull: { driftPct: 24, volPct: 12 },
  base: { driftPct: 13, volPct: 10 },
  bear: { driftPct: -18, volPct: 22 },
};

export const FUND_SCENARIO_DEFAULT_TRANSITION: readonly (readonly number[])[] = [
  [0.97, 0.02, 0.01],
  [0.02, 0.96, 0.02],
  [0.03, 0.07, 0.90],
];

export interface FundScenarioNavPoint {
  dateKey: string;
  nav: number;
}

export type ScenarioMode = "LUMPSUM" | "SIP";

export interface FundScenarioInput {

  navPoints: FundScenarioNavPoint[];

  basePct: number | null;

  pooledPeerNavPoints?: FundScenarioNavPoint[][] | null;

  goalFinalValue?: number | null;

  goalPaceAnnualPct?: number | null;

  horizons?: readonly number[];

  nPaths?: number;

  seed?: number;
}

export interface RegimeStat {
  regime: ScenarioRegime;
  monthsObserved: number;
  driftPct: number;
  volPct: number;
  source: "fitted" | "default";
}

export interface ScenarioOutcomePoint {
  horizonYears: number;
  mode: ScenarioMode;

  p10FinalPct: number | null;
  p50FinalPct: number | null;
  p90FinalPct: number | null;

  successProbPct: number | null;
}

export interface FundScenarioResult {
  usable: boolean;

  insufficientReason: string | null;
  method: typeof FUND_SCENARIO_METHOD;

  modelSource: "fund-own" | "category-pooled" | null;

  pooled: { funds: number; months: number; firstYm: string; lastYm: string } | null;

  navMonths: number;
  navFirstKey: string | null;
  navLastKey: string | null;
  navSpanYears: number | null;

  regimes: RegimeStat[];

  transitionMatrix: number[][];

  transitionDataSharePct: number;

  startRegime: ScenarioRegime;
  outcomes: ScenarioOutcomePoint[];
  notes: string[];
  disclaimer: string;
}

const DATE_KEY_RE = /^\d{4}-\d{2}-\d{2}$/;

function fin(x: number | null | undefined): number | null {
  return typeof x === "number" && Number.isFinite(x) ? x : null;
}

function monthEndNavs(points: FundScenarioNavPoint[]): Array<{ ym: string; dateKey: string; nav: number }> {
  const byMonth = new Map<string, { dateKey: string; nav: number }>();
  for (const p of points) {
    if (!p || typeof p.dateKey !== "string" || !DATE_KEY_RE.test(p.dateKey)) continue;
    if (typeof p.nav !== "number" || !Number.isFinite(p.nav) || p.nav <= 0) continue;
    const ym = p.dateKey.slice(0, 7);
    const prev = byMonth.get(ym);
    if (prev === undefined || p.dateKey >= prev.dateKey) {
      byMonth.set(ym, { dateKey: p.dateKey, nav: p.nav });
    }
  }
  return [...byMonth.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([ym, v]) => ({ ym, dateKey: v.dateKey, nav: v.nav }));
}

function dayDiff(a: string, b: string): number {
  return Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);
}

function r2(x: number): number {
  return Math.round(x * 100) / 100;
}

interface PooledPeerModel {

  funds: number;

  months: number;

  firstYm: string;
  lastYm: string;

  levels: Array<{ ym: string; nav: number }>;
}

function pooledPeerModel(peerSeries: readonly (FundScenarioNavPoint[] | null | undefined)[] | null | undefined): PooledPeerModel | null {
  if (!Array.isArray(peerSeries)) return null;
  const perPeer: Array<Map<string, number>> = [];
  for (const pts of peerSeries) {
    if (!Array.isArray(pts)) continue;
    const me = monthEndNavs(pts);
    if (me.length < 2) continue;
    const m = new Map<string, number>();
    for (let i = 1; i < me.length; i++) {
      if (me[i - 1]!.nav > 0 && me[i]!.nav > 0) {
        m.set(me[i]!.ym, me[i]!.nav / me[i - 1]!.nav - 1);
      }
    }
    if (m.size > 0) perPeer.push(m);
  }
  if (perPeer.length < FUND_SCENARIO_POOLED_MIN_FUNDS) return null;
  const yms = new Set<string>();
  for (const m of perPeer) for (const k of m.keys()) yms.add(k);
  const sorted = [...yms].sort();
  const rets: number[] = [];
  for (const ym of sorted) {
    let s = 0;
    let n = 0;
    for (const m of perPeer) {
      const r = m.get(ym);
      if (r !== undefined) {
        s += r;
        n++;
      }
    }
    if (n > 0) rets.push(s / n);
  }
  if (rets.length < FUND_SCENARIO_POOLED_MIN_MONTHS) return null;
  let level = 100;
  const levels = rets.map((r, i) => {
    level *= 1 + r;
    return { ym: sorted[i]!, nav: level };
  });
  return { funds: perPeer.length, months: rets.length, firstYm: sorted[0]!, lastYm: sorted[sorted.length - 1]!, levels };
}

export function simulateFundScenarioOutcomes(input: FundScenarioInput): FundScenarioResult {
  const notes: string[] = [];
  const horizons = (() => {
    const raw = (input.horizons ?? PROJECTION_HORIZON_YEARS)
      .map((h) => fin(h))
      .filter((h): h is number => h !== null && Number.isInteger(h) && h >= 1);
    return [...new Set(raw)].sort((a, b) => a - b);
  })();
  const nPaths = Math.floor(fin(input.nPaths) ?? FUND_SCENARIO_DEFAULT_PATHS);
  const seed = fin(input.seed) ?? FUND_SCENARIO_DEFAULT_SEED;

  const monthEnds = monthEndNavs(input.navPoints ?? []);
  const pooled = pooledPeerModel(input.pooledPeerNavPoints);
  const usePooled =
    monthEnds.length >= FUND_SCENARIO_POOLED_MIN_OWN_MONTH_ENDS &&
    monthEnds.length < FUND_SCENARIO_MIN_MONTH_ENDS &&
    pooled !== null;
  if (!usePooled && monthEnds.length < FUND_SCENARIO_MIN_MONTH_ENDS) {
    return abstained(
      monthEnds.length < FUND_SCENARIO_POOLED_MIN_OWN_MONTH_ENDS
        ? `insufficient NAV history: only ${monthEnds.length} month-end NAV${monthEnds.length === 1 ? "" : "s"} stored (needs ${FUND_SCENARIO_MIN_MONTH_ENDS} — three years of monthly returns; even the category-pooled fallback needs ${FUND_SCENARIO_POOLED_MIN_OWN_MONTH_ENDS} of the fund's own month-ends for an honest starting regime); a regime model on less would be noise dressed as math`
        : `insufficient NAV history: only ${monthEnds.length} month-end NAVs stored (needs ${FUND_SCENARIO_MIN_MONTH_ENDS} — three years of monthly returns)${pooled === null ? ` and no qualifying same-category pool was supplied (needs ≥ ${FUND_SCENARIO_POOLED_MIN_FUNDS} peer funds over ≥ ${FUND_SCENARIO_POOLED_MIN_MONTHS} pooled months)` : ""}; a regime model on less would be noise dressed as math`,
      notes,
    );
  }

  const basePct = fin(input.basePct);
  if (basePct === null || basePct <= -99.5) {
    return abstained(
      basePct === null
        ? "no deterministic base case to measure against — the fund's long projection is not usable yet (run the sweep so holdings/NAV history exist), and percentiles 'as % of base' are meaningless without it"
        : "the deterministic base case is at or below −99.5%/yr — the base multiple is degenerate, so no honest ratio distribution exists",
      notes,
    );
  }

  if (horizons.length === 0 || nPaths < FUND_SCENARIO_MIN_PATHS) {
    return abstained(
      horizons.length === 0
        ? "no valid horizon requested (needs whole years ≥ 1)"
        : `too few simulation paths (${nPaths}; needs ≥ ${FUND_SCENARIO_MIN_PATHS}) — tail percentiles from fewer are noise`,
      notes,
    );
  }

  const ownRegimeOf: Array<ScenarioRegime | null> = monthEnds.map((_, i) => {
    if (i < 12) return null;
    const t12 = (monthEnds[i]!.nav / monthEnds[i - 12]!.nav - 1) * 100;
    if (t12 >= FUND_SCENARIO_BULL_THRESHOLD_PCT) return "bull";
    if (t12 <= FUND_SCENARIO_BEAR_THRESHOLD_PCT) return "bear";
    return "base";
  });

  const fitMonthEnds: Array<{ ym: string; nav: number }> = usePooled ? pooled!.levels : monthEnds;
  const monthlyReturns: number[] = [];
  for (let i = 1; i < fitMonthEnds.length; i++) {
    monthlyReturns.push(fitMonthEnds[i]!.nav / fitMonthEnds[i - 1]!.nav - 1);
  }

  const regimeOf: Array<ScenarioRegime | null> = fitMonthEnds.map((_, i) => {
    if (i < 12) return null;
    const t12 = (fitMonthEnds[i]!.nav / fitMonthEnds[i - 12]!.nav - 1) * 100;
    if (t12 >= FUND_SCENARIO_BULL_THRESHOLD_PCT) return "bull";
    if (t12 <= FUND_SCENARIO_BEAR_THRESHOLD_PCT) return "bear";
    return "base";
  });

  const regimes: RegimeStat[] = REGIMES.map((regime) => {
    const rets = monthlyReturns.filter((_, i) => regimeOf[i + 1] === regime);
    if (rets.length >= FUND_SCENARIO_MIN_REGIME_MONTHS) {
      const m = rets.reduce((s, r) => s + r, 0) / rets.length;
      const s = sampleStdev(rets) ?? 0;
      const driftPct = r2((Math.pow(1 + m, 12) - 1) * 100);
      const volPct = r2(s * Math.sqrt(12) * 100);
      if (Number.isFinite(driftPct) && Number.isFinite(volPct)) {
        return { regime, monthsObserved: rets.length, driftPct, volPct, source: "fitted" };
      }
    }
    const d = FUND_SCENARIO_REGIME_DEFAULTS[regime];
    return { regime, monthsObserved: rets.length, driftPct: d.driftPct, volPct: d.volPct, source: "default" };
  });

  const counts = [0, 0, 0].map(() => [0, 0, 0]) as number[][];
  let transitions = 0;
  for (let i = 1; i < regimeOf.length; i++) {
    const from = regimeOf[i - 1]!;
    const to = regimeOf[i]!;
    if (from == null || to == null) continue;
    counts[REGIMES.indexOf(from)]![REGIMES.indexOf(to)]! += 1;
    transitions++;
  }
  const prior = FUND_SCENARIO_TRANSITION_PRIOR_MONTHS;

  const rowTotals = counts.map((row) => row.reduce((s, c) => s + c, 0));
  const transitionMatrix = counts.map((row, from) =>
    row.map((c, to) => {
      const rowTotal = rowTotals[from]!;
      const empirical = rowTotal > 0 ? c / rowTotal : 0;

      const blended = (rowTotal * empirical + prior * FUND_SCENARIO_DEFAULT_TRANSITION[from]![to]!) / (rowTotal + prior);
      return Math.round(blended * 10000) / 10000;
    }),
  );
  const transitionDataSharePct = Math.round((transitions / (transitions + prior)) * 1000) / 10;

  let startRegime: ScenarioRegime = "base";
  for (let i = ownRegimeOf.length - 1; i >= 0; i--) {
    if (ownRegimeOf[i] != null) {
      startRegime = ownRegimeOf[i]!;
      break;
    }
  }

  const monthlyDrift = regimes.map((r) => Math.pow(1 + r.driftPct / 100, 1 / 12) - 1);
  const monthlyVol = regimes.map((r) => r.volPct / 100 / Math.sqrt(12));
  const rowCum = transitionMatrix.map((row) => {
    const cum = [row[0]!, row[0]! + row[1]!, 1];
    return cum;
  });

  const baseLump = new Map<number, number>();
  const baseSip = new Map<number, number>();

  const baseMonthlyRate = Math.pow(1 + basePct / 100, 1 / 12) - 1;
  for (const h of horizons) {
    baseLump.set(h, Math.pow(1 + basePct / 100, h));
    let sipFv = 0;
    const months = Math.round(h * 12);
    for (let m = 0; m < months; m++) sipFv = (sipFv + 1) * (1 + baseMonthlyRate);
    baseSip.set(h, Number.isFinite(sipFv) ? sipFv : Number.NaN);
  }
  const goalValue = fin(input.goalFinalValue ?? null);

  const goalPace = fin(input.goalPaceAnnualPct ?? null);
  const lumpGoalByH = new Map<number, number>();
  const sipGoalByH = new Map<number, number>();
  if (goalValue === null && goalPace !== null) {
    const goalMonthlyRate = Math.pow(1 + goalPace / 100, 1 / 12) - 1;
    for (const h of horizons) {
      lumpGoalByH.set(h, LUMPSUM_START * Math.pow(1 + goalPace / 100, h));
      let sipFv = 0;
      const months = Math.round(h * 12);
      for (let mIdx = 0; mIdx < months; mIdx++) sipFv = (sipFv + SIP_MONTHLY) * (1 + goalMonthlyRate);
      if (Number.isFinite(sipFv) && sipFv > 0) sipGoalByH.set(h, sipFv);
    }
  }

  const maxMonths = horizons[horizons.length - 1]! * 12;
  const horizonSet = new Set(horizons);
  const lumpRatioPct = new Map<number, number[]>();
  const sipRatioPct = new Map<number, number[]>();
  const lumpGoalHit = new Map<number, number>();
  const sipGoalHit = new Map<number, number>();
  for (const h of horizons) {
    lumpRatioPct.set(h, []);
    sipRatioPct.set(h, []);
    lumpGoalHit.set(h, 0);
    sipGoalHit.set(h, 0);
  }

  const rng = mulberry32(seed);
  for (let p = 0; p < nPaths; p++) {
    let regimeIdx = REGIMES.indexOf(startRegime);
    let lump = LUMPSUM_START;
    let sip = 0;
    for (let m = 0; m < maxMonths; m++) {

      const u1 = rng() + 2.3283064365386963e-10;
      const u2 = rng();
      const z = Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
      const r = monthlyDrift[regimeIdx]! + monthlyVol[regimeIdx]! * z;
      lump *= 1 + r;
      sip = (sip + SIP_MONTHLY) * (1 + r);

      if (!(lump > 0)) lump = 0;
      if (!(sip > 0)) sip = 0;

      const monthIndex = m + 1;
      if (monthIndex % 12 === 0) {
        const h = monthIndex / 12;
        if (horizonSet.has(h)) {
          const bl = baseLump.get(h)!;
          const bs = baseSip.get(h)!;
          if (Number.isFinite(bl) && bl > 0) {
            lumpRatioPct.get(h)!.push((lump / (LUMPSUM_START * bl)) * 100);
          }
          if (Number.isFinite(bs) && bs > 0) {
            sipRatioPct.get(h)!.push((sip / (SIP_MONTHLY * bs)) * 100);
          }
          if (goalValue !== null) {
            if (lump >= goalValue) lumpGoalHit.set(h, lumpGoalHit.get(h)! + 1);
            if (sip >= goalValue) sipGoalHit.set(h, sipGoalHit.get(h)! + 1);
          } else {
            const lg = lumpGoalByH.get(h);
            if (lg !== undefined && lump >= lg) lumpGoalHit.set(h, lumpGoalHit.get(h)! + 1);
            const sg = sipGoalByH.get(h);
            if (sg !== undefined && sip >= sg) sipGoalHit.set(h, sipGoalHit.get(h)! + 1);
          }
        }
      }

      const u3 = rng();
      const cum = rowCum[regimeIdx]!;
      regimeIdx = u3 < cum[0]! ? 0 : u3 < cum[1]! ? 1 : 2;
    }
  }

  const outcomes: ScenarioOutcomePoint[] = [];
  for (const h of horizons) {
    for (const mode of ["LUMPSUM", "SIP"] as const) {
      const ratios = (mode === "LUMPSUM" ? lumpRatioPct : sipRatioPct).get(h)!;
      if (ratios.length < FUND_SCENARIO_MIN_PATHS) continue;
      const p10 = percentile(ratios, 10);
      const p50 = percentile(ratios, 50);
      const p90 = percentile(ratios, 90);
      if (p10 === null || p50 === null || p90 === null) continue;
      const hits = (mode === "LUMPSUM" ? lumpGoalHit : sipGoalHit).get(h)!;
      const goalActive = goalValue !== null || lumpGoalByH.has(h) || sipGoalByH.has(h);
      outcomes.push({
        horizonYears: h,
        mode,
        p10FinalPct: r2(p10),
        p50FinalPct: r2(p50),
        p90FinalPct: r2(p90),
        successProbPct: goalActive ? r2((hits / ratios.length) * 100) : null,
      });
    }
  }

  const first = monthEnds[0]!;
  const last = monthEnds[monthEnds.length - 1]!;
  const spanDays = dayDiff(first.dateKey, last.dateKey);
  const spanYears = Math.round((spanDays / 365.25) * 10) / 10;
  notes.push(
    usePooled
      ? `POOLED regime model — the fund's own ${monthEnds.length} month-ends (${first.dateKey} → ${last.dateKey}, ${spanYears} years) are too few for their own 3-regime fit, so the model is the equal-weight pooled monthly composite of ${pooled!.funds} same-category peer funds over ${pooled!.months} pooled months (${pooled!.firstYm} → ${pooled!.lastYm}; early months average fewer constituents — an equal-weight composite index, never dressed as this fund's own fit).`
      : `Regime model built on ${monthlyReturns.length} monthly returns (${first.dateKey} → ${last.dateKey}, ${spanYears} years of stored NAV history).`,
  );
  for (const r of regimes) {
    notes.push(
      r.source === "fitted"
        ? `${r.regime.toUpperCase()} regime FITTED from ${usePooled ? "the pooled category composite" : "the fund's own history"}: ${r.monthsObserved} months observed → ${r.driftPct}%/yr drift at ${r.volPct}%/yr volatility.`
        : `${r.regime.toUpperCase()} regime uses the INDIAN-MARKET DEFAULT (${r.driftPct}%/yr drift, ${r.volPct}%/yr vol) — only ${r.monthsObserved} month${r.monthsObserved === 1 ? "" : "s"} of ${usePooled ? "the pooled composite" : "this fund's stored history"} sit in that regime (needs ${FUND_SCENARIO_MIN_REGIME_MONTHS}); a stated default, never dressed up as a fit.`,
    );
  }
  notes.push(
    transitions > 0
      ? `Transition matrix: ${transitions} observed month-to-month regime changes blended with the Indian-market default (prior strength ${prior} months) — ${transitionDataSharePct}% of the blend is ${usePooled ? "the pooled category composite's" : "this fund's"} own data.`
      : `Transition matrix: 100% the Indian-market default — ${usePooled ? "the pooled composite" : "this fund's stored history"} contains no two consecutive classified months to observe a transition from.`,
  );
  notes.push(
    `Simulation starts from the fund's LAST observed regime (${startRegime.toUpperCase()}) — a fund in a bear window today carries that into its first simulated month${usePooled ? ` (the label comes from the fund's own ${monthEnds.length} month-ends, not the pool — the pool sets the regime DYNAMICS, the fund sets where it stands today)` : ""}.`,
  );
  notes.push(
    `${nPaths.toLocaleString("en-IN")} seeded paths per horizon (deterministic — the same history, base case and seed always reproduce these percentiles); LUMPSUM paths compound ₹1,00,000, SIP paths invest ₹10,000 at the start of every month (annuity-due) — the projection card's standard basis.`,
  );
  notes.push(
    goalValue !== null
      ? `Goal test: probability the final value reaches ₹${goalValue.toLocaleString("en-IN")}.`
      : goalPace !== null
        ? `Goal test (Sankalp pace): probability the final value reaches the program pace ${goalPace}%/yr compounded on the standard basis (₹1,00,000 lumpsum / the flat ₹10,000-per-month annuity-due FV) — the goal-profile's required program pace, measured per horizon.`
        : `No goal set — success probability stays unsaid rather than invented.`,
  );

  return {
    usable: true,
    insufficientReason: null,
    method: FUND_SCENARIO_METHOD,
    modelSource: usePooled ? "category-pooled" : "fund-own",
    pooled: usePooled
      ? { funds: pooled!.funds, months: pooled!.months, firstYm: pooled!.firstYm, lastYm: pooled!.lastYm }
      : null,
    navMonths: monthEnds.length - 1,
    navFirstKey: first.dateKey,
    navLastKey: last.dateKey,
    navSpanYears: spanYears,
    regimes,
    transitionMatrix,
    transitionDataSharePct,
    startRegime,
    outcomes,
    notes,
    disclaimer: FUND_SCENARIO_DISCLAIMER,
  };
}

function abstained(reason: string, notes: string[]): FundScenarioResult {
  return {
    usable: false,
    insufficientReason: reason,
    method: FUND_SCENARIO_METHOD,
    modelSource: null,
    pooled: null,
    navMonths: 0,
    navFirstKey: null,
    navLastKey: null,
    navSpanYears: null,
    regimes: [],
    transitionMatrix: [],
    transitionDataSharePct: 0,
    startRegime: "base",
    outcomes: [],
    notes,
    disclaimer: FUND_SCENARIO_DISCLAIMER,
  };
}
