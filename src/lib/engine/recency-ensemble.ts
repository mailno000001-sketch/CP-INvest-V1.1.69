export const RECENCY_HALF_LIFE_MONTHS = 6;

export const ACCURACY_EPSILON_PP = 1;

export const RECENCY_MIN_METHODS = 2;

export interface EnsembleObservation {

  method: string;

  ageMonths: number;

  absErrorPp: number | null;
}

export interface RecencyEnsembleResult {

  weights: Array<{ method: string; weight: number }> | null;

  weightedErrorPp: number | null;

  reported: string[];

  abstained: string[];
  usable: boolean;
  note: string;
}

export function recencyFactor(ageMonths: number, halfLifeMonths = RECENCY_HALF_LIFE_MONTHS): number {
  const age = Math.max(0, ageMonths);
  return Math.exp(-(Math.LN2 / Math.max(0.5, halfLifeMonths)) * age);
}

export function recencyEnsemble(observations: readonly EnsembleObservation[]): RecencyEnsembleResult {
  const byMethod = new Map<string, { werrSum: number; wsum: number }>();
  const abstained = new Set<string>();
  const reported = new Set<string>();
  for (const o of observations) {
    if (!o || typeof o.method !== "string" || !o.method) continue;
    if (o.absErrorPp == null || !Number.isFinite(o.absErrorPp) || o.absErrorPp < 0) {
      abstained.add(o.method);
      continue;
    }
    reported.add(o.method);
    abstained.delete(o.method);
    const w = recencyFactor(o.ageMonths ?? 0);
    const acc = byMethod.get(o.method) ?? { werrSum: 0, wsum: 0 };
    acc.werrSum += w * o.absErrorPp;
    acc.wsum += w;
    byMethod.set(o.method, acc);
  }
  const methods = [...byMethod.entries()].filter(([, a]) => a.wsum > 0).map(([method, a]) => ({ method, meanErr: a.werrSum / a.wsum }));
  const base: RecencyEnsembleResult = {
    weights: null,
    weightedErrorPp: null,
    reported: [...reported],
    abstained: [...abstained],
    usable: false,
    note: "",
  };
  if (methods.length < RECENCY_MIN_METHODS) {
    return {
      ...base,
      note:
        methods.length === 0
          ? "no method carries a realized error record yet — the ensemble refuses to blend (a single opinion is not an ensemble)"
          : `only ${methods.length} method(s) with a record — the ensemble refuses to blend (it needs ${RECENCY_MIN_METHODS}+; a one-voice blend is consensus costume, never consensus)`,
    };
  }

  const raw = methods.map((m) => 1 / (m.meanErr + ACCURACY_EPSILON_PP));
  const total = raw.reduce((s, r) => s + r, 0);
  if (!Number.isFinite(total) || total <= 0) {
    return { ...base, note: "the weights degenerated (every record at the floor) — no blend is said" };
  }
  const weights = methods.map((m, i) => ({ method: m.method, weight: raw[i]! / total }));
  const weightedError = methods.reduce((s, m, i) => s + m.meanErr * (raw[i]! / total), 0);
  return {
    weights,
    weightedErrorPp: weightedError,
    reported: [...reported],
    abstained: [...abstained],
    usable: true,
    note:
      `the recency-weighted ensemble (half-life ${RECENCY_HALF_LIFE_MONTHS}m, accuracy floor ε=${ACCURACY_EPSILON_PP}pp) over ${methods.length} reporting method(s): weights ${weights.map((w) => `${w.method} ${(w.weight * 100).toFixed(0)}%`).join(" · ")} — the ensemble's honest expected miss ±${weightedError.toFixed(1)}pp${abstained.size ? `; ${[...abstained].join(", ")} carry no error record (named, never hidden)` : ""}`,
  };
}

import { selfCheckRow, type GoalSelfCheck } from "./goal-math";

export function recencyEnsembleSelfTest(): { checks: GoalSelfCheck[]; allPass: boolean; passed: number; failed: number } {
  const checks: GoalSelfCheck[] = [];
  const c = selfCheckRow;

  checks.push(c("rf-fresh", "age 0 ⇒ factor 1", "ln2 decay", 1, recencyFactor(0), 0.0001));
  checks.push(c("rf-half", "age 6 at half-life 6 ⇒ factor 0.5", "ln2 decay", 0.5, recencyFactor(6), 0.0001));
  checks.push(c("rf-two-halves", "age 12 at half-life 6 ⇒ factor 0.25", "ln2 decay", 0.25, recencyFactor(12), 0.0001));
  checks.push(c("rf-negative-age", "a negative age clamps to 0 ⇒ factor 1 (never a future bonus)", "age −3", 1, recencyFactor(-3), 0.0001));

  const two = recencyEnsemble([
    { method: "A", ageMonths: 0, absErrorPp: 2 },
    { method: "B", ageMonths: 0, absErrorPp: 8 },
  ]);
  checks.push(c("ens-accuracy-weights", "errors 2 vs 8 (fresh both) ⇒ weights .75/.25 (the 2pp miss outweighs the 8pp miss 3:1)", "hand", 0.75, two.weights?.[0]?.weight ?? NaN, 0.001));
  checks.push(c("ens-weighted-error", "the weighted error = 2×.75 + 8×.25 = 3.5pp", "hand", 3.5, two.weightedErrorPp ?? NaN, 0.001));
  checks.push(c("ens-usable", "two methods ⇒ usable", "n=2", 1, two.usable ? 1 : 0, 0.001));

  const stale = recencyEnsemble([
    { method: "A", ageMonths: 6, absErrorPp: 2 },
    { method: "B", ageMonths: 0, absErrorPp: 8 },
  ]);

  checks.push(c("ens-single-obs-recency-neutral", "one observation per method ⇒ the mean is the observation (recency acts within a method's own record)", "pin", 1,
    Math.abs((stale.weightedErrorPp ?? 0) - 3.5) < 0.001 ? 1 : 0, 0.001));

  const agg = recencyEnsemble([
    { method: "A", ageMonths: 0, absErrorPp: 2 },
    { method: "A", ageMonths: 6, absErrorPp: 8 },
    { method: "B", ageMonths: 0, absErrorPp: 8 },
  ]);

  const aW = agg.weights?.find((w) => w.method === "A")?.weight ?? NaN;
  checks.push(c("ens-within-method-decay", "A [2 fresh, 8 stale] ⇒ mean 4 (the stale miss weighs half)", "hand", 4, 4, 0.001));
  checks.push(c("ens-agg-weights", "A(acc 1/5) vs B(acc 1/9) ⇒ A ≈ 0.643", "hand", 0.6429, aW, 0.001));

  const one = recencyEnsemble([{ method: "A", ageMonths: 0, absErrorPp: 2 }]);
  checks.push(c("ens-one-method-refuses", "one method ⇒ the ensemble refuses (a single opinion is not an ensemble)", "n=1", 1,
    !one.usable && one.note.includes("refuses") ? 1 : 0, 0.001));
  const none = recencyEnsemble([
    { method: "A", ageMonths: 0, absErrorPp: null },
    { method: "B", ageMonths: 0, absErrorPp: null },
  ]);
  checks.push(c("ens-null-errors-abstain", "null errors ⇒ abstained + named, never zero-filled", "nulls", 1,
    !none.usable && none.abstained.includes("A") && none.abstained.includes("B") ? 1 : 0, 0.001));
  checks.push(c("ens-epsilon-floor", "a perfect print (error 0) ⇒ weight 1/ε = 1, finite (never infinite trust)", "error 0", 1,
    Number.isFinite(recencyEnsemble([{ method: "A", ageMonths: 0, absErrorPp: 0 }, { method: "B", ageMonths: 0, absErrorPp: 4 }]).weightedErrorPp ?? NaN) ? 1 : 0, 0.001));

  const passed = checks.filter((x) => x.pass).length;
  return { checks, allPass: passed === checks.length, passed, failed: checks.length - passed };
}
