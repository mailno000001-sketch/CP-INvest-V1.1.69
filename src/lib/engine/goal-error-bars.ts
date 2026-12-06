export interface GoalErrorBarsInput {

  paceCagrPct: number;

  realizedErrorsPp: readonly (number | null)[];

  pAt: (paceCagrPct: number) => number | null;
}

export interface GoalErrorBarsResult {

  pBasePct: number | null;

  pOptimisticPct: number | null;

  pMedianPct: number | null;

  pPessimisticPct: number | null;

  q10Pp: number | null;
  q50Pp: number | null;
  q90Pp: number | null;

  n: number;
  usable: boolean;
  note: string;
}

export function empiricalQuantile(sorted: readonly number[], q: number): number | null {
  if (!sorted.length) return null;
  if (sorted.length === 1) return sorted[0]!;
  const pos = q * (sorted.length - 1);
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  if (lo === hi) return sorted[lo]!;
  return sorted[lo]! + (sorted[hi]! - sorted[lo]!) * (pos - lo);
}

export const GOAL_ERROR_MIN_N = 8;

export function goalErrorBars(input: GoalErrorBarsInput): GoalErrorBarsResult {
  const errors = input.realizedErrorsPp.filter(
    (e): e is number => typeof e === "number" && Number.isFinite(e),
  );
  const pBase = input.pAt(input.paceCagrPct);
  if (errors.length < GOAL_ERROR_MIN_N) {
    return {
      pBasePct: pBase,
      pOptimisticPct: null,
      pMedianPct: null,
      pPessimisticPct: null,
      q10Pp: null,
      q50Pp: null,
      q90Pp: null,
      n: errors.length,
      usable: false,
      note:
        errors.length === 0
          ? "no matured predictions yet — the error bar cannot be drawn (the base number stands alone, its limitation named)"
          : `only ${errors.length} matured prediction(s) — an error distribution needs ${GOAL_ERROR_MIN_N}+ (the base number stands alone, never decorated with a thin sample)`,
    };
  }
  const sorted = [...errors].sort((a, b) => a - b);
  const q10 = empiricalQuantile(sorted, 0.1)!;
  const q50 = empiricalQuantile(sorted, 0.5)!;
  const q90 = empiricalQuantile(sorted, 0.9)!;
  const pOpt = input.pAt(input.paceCagrPct + q10);
  const pMed = input.pAt(input.paceCagrPct + q50);
  const pPes = input.pAt(input.paceCagrPct + q90);
  return {
    pBasePct: pBase,
    pOptimisticPct: pOpt,
    pMedianPct: pMed,
    pPessimisticPct: pPes,
    q10Pp: q10,
    q50Pp: q50,
    q90Pp: q90,
    n: errors.length,
    usable: true,
    note:
      `P(goal) re-read at the pace shifted by the model's OWN realized 12m error quantiles (n=${errors.length}: q10 ${q10.toFixed(1)}pp · q50 ${q50.toFixed(1)}pp · q90 ${q90.toFixed(1)}pp) — the pessimistic arm is the number a 40-year plan must survive, never the optimistic one`,
  };
}

import { selfCheckRow, type GoalSelfCheck } from "./goal-math";

export function goalErrorBarsSelfTest(): { checks: GoalSelfCheck[]; allPass: boolean; passed: number; failed: number } {
  const checks: GoalSelfCheck[] = [];
  const c = selfCheckRow;

  const s = [10, 20, 30, 40];
  checks.push(c("eq-median", "the interpolated median of [10,20,30,40] = 25", "4 obs", 25, empiricalQuantile(s, 0.5), 0.001));
  checks.push(c("eq-q25", "q0.25 = 10 + 0.75·(20−10) = 17.5", "4 obs", 17.5, empiricalQuantile(s, 0.25), 0.001));
  checks.push(c("eq-edges", "q0 = the min, q1 = the max", "4 obs", 1,
    empiricalQuantile(s, 0) === 10 && empiricalQuantile(s, 1) === 40 ? 1 : 0, 0.001));
  checks.push(c("eq-single", "one observation ⇒ every quantile is that observation", "[7]", 7, empiricalQuantile([7], 0.9), 0.001));
  checks.push(c("eq-empty", "no observations ⇒ null (never a fabricated number)", "[]", 0, empiricalQuantile([], 0.5) ?? 0, 0.001));

  const pAt = (pace: number) => 50 + 2 * (pace - 20);

  const errors = [-6, -2, 2, 6, -6, -2, 2, 6];
  const r = goalErrorBars({ paceCagrPct: 20, realizedErrorsPp: errors, pAt });

  checks.push(c("band-q10", "q10 of [−6,−6,−2,−2,2,2,6,6] = −6 (the first order statistic, pos 0.7 between two −6s)", "n=8", -6, r.q10Pp ?? NaN, 0.001));
  checks.push(c("band-q50", "q50 = the interpolated median = 0", "n=8", 0, r.q50Pp ?? NaN, 0.001));
  checks.push(c("band-q90", "q90 = 6 (the last pair)", "n=8", 6, r.q90Pp ?? NaN, 0.001));
  checks.push(c("band-p-base", "pAt(20) = 50", "pace 20", 50, r.pBasePct ?? NaN, 0.001));
  checks.push(c("band-p-optimistic", "pAt(20 + (−6)) = pAt(14) = 38", "q10 shift", 38, r.pOptimisticPct ?? NaN, 0.001));
  checks.push(c("band-p-pessimistic", "pAt(20 + 6) = pAt(26) = 62", "q90 shift", 62, r.pPessimisticPct ?? NaN, 0.001));
  checks.push(c("band-usable", "8 errors = the minimum ⇒ usable", "n=8", 1, r.usable ? 1 : 0, 0.001));

  const thin = goalErrorBars({ paceCagrPct: 20, realizedErrorsPp: [1, 2, 3], pAt });
  checks.push(c("band-abstains-thin", "3 errors ⇒ every quantile null + usable=false", "n=3", 1,
    !thin.usable && thin.q50Pp == null && thin.pPessimisticPct == null ? 1 : 0, 0.001));
  checks.push(c("band-base-survives", "the base P still reads (50) even when the band abstains", "n=3", 50, thin.pBasePct ?? NaN, 0.001));
  checks.push(c("band-null-errors-tolerated", "null entries in the ledger are dropped, not zeroed", "n=8 with nulls", 1,
    goalErrorBars({ paceCagrPct: 20, realizedErrorsPp: [null, -6, -2, null, 2, 6, -6, -2, 2, 6], pAt }).usable ? 1 : 0, 0.001));

  const passed = checks.filter((x) => x.pass).length;
  return { checks, allPass: passed === checks.length, passed, failed: checks.length - passed };
}
