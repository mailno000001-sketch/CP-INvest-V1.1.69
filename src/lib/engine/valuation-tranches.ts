export const VALUATION_BANDS = {
  cheapPctile: 20,
  richPctile: 80,
  cheapMult: 1.25,
  neutralMult: 1.0,
  richMult: 0.75,
} as const;

export const VALUATION_MIN_OBS = 30;

export interface ValuationPercentile {

  percentile: number | null;

  n: number;

  sinceDateKey: string | null;
  note: string;
}

export function valuationPercentile(
  history: ReadonlyArray<{ dateKey: string; pe: number | null }>,
  currentPe: number | null,
): ValuationPercentile {
  const clean = history.filter((h) => typeof h.pe === "number" && Number.isFinite(h.pe)) as Array<{ dateKey: string; pe: number }>;
  if (currentPe == null || !Number.isFinite(currentPe) || !clean.length) {
    return {
      percentile: null,
      n: clean.length,
      sinceDateKey: clean[0]?.dateKey ?? null,
      note:
        currentPe == null
          ? "no current PE reading (the valuation sweep has not run or failed its gates) — the tranche stays at the neutral 1.00"
          : "no accumulated PE history yet — the tranche stays at the neutral 1.00",
    };
  }
  let below = 0;
  let equal = 0;
  for (const h of clean) {
    if (h.pe < currentPe) below++;
    else if (h.pe === currentPe) equal++;
  }

  const pctile = ((below + equal / 2) / clean.length) * 100;
  return {
    percentile: pctile,
    n: clean.length,
    sinceDateKey: clean[0]!.dateKey,
    note: `the ${pctile.toFixed(0)}th percentile of ${clean.length} accumulated NIFTY 50 PE observation(s) since ${clean[0]!.dateKey}`,
  };
}

export interface TrancheDecision {
  band: "CHEAP" | "NEUTRAL" | "RICH" | "NO_READING";
  multiplier: number;

  scaledTrancheRs: number | null;
  percentile: number | null;
  n: number;
  sinceDateKey: string | null;
  note: string;
}

export function trancheDecision(
  history: ReadonlyArray<{ dateKey: string; pe: number | null }>,
  currentPe: number | null,
  monthlyTrancheRs: number | null,
): TrancheDecision {
  const p = valuationPercentile(history, currentPe);
  const base: TrancheDecision = {
    band: "NO_READING",
    multiplier: VALUATION_BANDS.neutralMult,
    scaledTrancheRs:
      monthlyTrancheRs == null || !Number.isFinite(monthlyTrancheRs)
        ? null
        : monthlyTrancheRs * VALUATION_BANDS.neutralMult,
    percentile: p.percentile,
    n: p.n,
    sinceDateKey: p.sinceDateKey,
    note: "",
  };
  if (p.percentile == null) {
    return { ...base, note: `${p.note} — the neutral cadence stands` };
  }
  if (p.n < VALUATION_MIN_OBS) {
    return {
      ...base,
      note:
        `${p.note} — below the ${VALUATION_MIN_OBS}-observation minimum the rule REFUSES to move the tranche (a percentile of a young series is a guess dressed as a statistic; the neutral 1.00 stands until the series matures)`,
    };
  }
  const band: TrancheDecision["band"] =
    p.percentile <= VALUATION_BANDS.cheapPctile ? "CHEAP" : p.percentile > VALUATION_BANDS.richPctile ? "RICH" : "NEUTRAL";
  const mult = band === "CHEAP" ? VALUATION_BANDS.cheapMult : band === "RICH" ? VALUATION_BANDS.richMult : VALUATION_BANDS.neutralMult;
  const scaled = monthlyTrancheRs == null || !Number.isFinite(monthlyTrancheRs) ? null : monthlyTrancheRs * mult;
  const action =
    band === "CHEAP"
      ? "deploys 25% MORE this month — fear is paid for, the reserve spends"
      : band === "RICH"
        ? "deploys 25% LESS this month — the withheld amount accumulates as the governor's cash reserve"
        : "the plan's cadence, undistorted";
  return {
    band,
    multiplier: mult,
    scaledTrancheRs: scaled,
    percentile: p.percentile,
    n: p.n,
    sinceDateKey: p.sinceDateKey,
    note: `${p.note} ⇒ ${band} ⇒ ×${mult.toFixed(2)} — ${action}`,
  };
}

import { selfCheckRow, type GoalSelfCheck } from "./goal-math";

export function valuationTranchesSelfTest(): { checks: GoalSelfCheck[]; allPass: boolean; passed: number; failed: number } {
  const checks: GoalSelfCheck[] = [];
  const c = selfCheckRow;

  const hist = Array.from({ length: 40 }, (_, i) => ({
    dateKey: `2026-${String((i % 12) + 1).padStart(2, "0")}-01`,
    pe: 15 + (i % 10),
  }));

  const p45 = valuationPercentile(hist, 19);
  checks.push(c("vp-midrank", "19 in the 15..24×4 history: (16 below + 2 of 4 ties)/40 = 45%", "40 obs", 45, p45.percentile ?? NaN, 0.001));

  checks.push(c("vp-min", "a value below everything ⇒ the 0th percentile", "40 obs", 0, valuationPercentile(hist, 14).percentile ?? NaN, 0.001));

  checks.push(c("vp-max", "a value above everything ⇒ the 100th percentile", "40 obs", 100, valuationPercentile(hist, 25).percentile ?? NaN, 0.001));

  checks.push(c("vp-upper-mid", "20 in the same history: (20 + 2)/40 = 55%", "40 obs", 55, valuationPercentile(hist, 20).percentile ?? NaN, 0.001));
  checks.push(c("vp-null-current", "no current reading ⇒ null percentile + the neutral note", "40 obs", 1,
    valuationPercentile(hist, null).percentile == null ? 1 : 0, 0.001));
  checks.push(c("vp-empty", "no history ⇒ null", "[]", 1, valuationPercentile([], 20).percentile == null ? 1 : 0, 0.001));

  const mk = (pe: number | null, n: number) =>
    Array.from({ length: n }, (_, i) => ({ dateKey: `d${i}`, pe: pe == null ? null : pe + (i % 3) * 0.01 }));
  const cheap = trancheDecision(

    Array.from({ length: 40 }, (_, i) => ({ dateKey: `d${i}`, pe: 22 })),
    15,
    10000,
  );
  checks.push(c("td-cheap", "PE at the 0th percentile of 40 ⇒ CHEAP ⇒ ×1.25", "₹10,000 base", 12500, cheap.scaledTrancheRs ?? NaN, 0.001));
  const rich = trancheDecision(
    Array.from({ length: 40 }, (_, i) => ({ dateKey: `d${i}`, pe: 22 })),
    30,
    10000,
  );
  checks.push(c("td-rich", "PE at the 100th percentile ⇒ RICH ⇒ ×0.75", "₹10,000 base", 7500, rich.scaledTrancheRs ?? NaN, 0.001));
  const neutral = trancheDecision(
    Array.from({ length: 40 }, (_, i) => ({ dateKey: `d${i}`, pe: i < 20 ? 20 : 22 })),
    21,
    10000,
  );
  checks.push(c("td-neutral", "PE at the 50th percentile ⇒ NEUTRAL ⇒ ×1.00 (the cadence, undistorted)", "₹10,000 base", 10000, neutral.scaledTrancheRs ?? NaN, 0.001));

  const young = trancheDecision(
    Array.from({ length: VALUATION_MIN_OBS - 1 }, (_, i) => ({ dateKey: `d${i}`, pe: 22 })),
    15,
    10000,
  );
  checks.push(c("td-young-refusal", "29 observations (below 30) ⇒ ×1.00 even at the 0th percentile — the young-series refusal", "n=29", 10000, young.scaledTrancheRs ?? NaN, 0.001));
  checks.push(c("td-young-note", "the refusal note names the minimum + the guess-dressed-as-statistic reason", "n=29", 1,
    young.note.includes("REFUSES") && young.note.includes("young") ? 1 : 0, 0.001));
  checks.push(c("td-mature-engages", "30 observations (the exact minimum) ⇒ the rule engages", "n=30", 12500,
    trancheDecision(Array.from({ length: VALUATION_MIN_OBS }, (_, i) => ({ dateKey: `d${i}`, pe: 22 })), 15, 10000).scaledTrancheRs ?? NaN, 0.001));
  checks.push(c("td-no-reading", "no current PE ⇒ NO_READING + the neutral cadence stands", "no reading", 1,
    trancheDecision(mk(22, 40), null, 10000).band === "NO_READING" ? 1 : 0, 0.001));

  const passed = checks.filter((x) => x.pass).length;
  return { checks, allPass: passed === checks.length, passed, failed: checks.length - passed };
}
