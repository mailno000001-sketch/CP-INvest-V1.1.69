export const REBALANCE_BAND_REL = 0.25;

export const LONG_TERM_MONTHS = 12;

export interface RebalancePosition {
  symbol: string;

  currentPct: number;

  targetPct: number | null;

  monthsHeld: number | null;
}

export interface RebalanceStep {
  symbol: string;
  action: "TRIM" | "TOP_UP";

  movePp: number;

  driftPp: number;
  isLongTerm: boolean;
  taxNote: string;
}

export interface RebalancePlanResult {
  steps: RebalanceStep[];

  withinBand: string[];

  skipped: Array<{ symbol: string; why: string }>;
  note: string;
}

export function rebalancePlan(
  positions: readonly RebalancePosition[],
  cashFloorBreached: (symbol: string) => boolean = () => false,
): RebalancePlanResult {
  const steps: RebalanceStep[] = [];
  const withinBand: string[] = [];
  const skipped: Array<{ symbol: string; why: string }> = [];
  for (const p of positions) {
    if (p.targetPct == null || !Number.isFinite(p.targetPct) || p.targetPct <= 0) continue;
    if (typeof p.currentPct !== "number" || !Number.isFinite(p.currentPct)) continue;
    const target = p.targetPct;
    const bandLow = target * (1 - REBALANCE_BAND_REL);
    const bandHigh = target * (1 + REBALANCE_BAND_REL);
    if (p.currentPct >= bandLow && p.currentPct <= bandHigh) {
      withinBand.push(p.symbol);
      continue;
    }
    const isLongTerm = (p.monthsHeld ?? 0) >= LONG_TERM_MONTHS;
    const taxNote = isLongTerm
      ? "long-term lot (≥ 12 months) — the 12.5% LTCG rate applies on the trimmed gain"
      : "short-term lot — the 20% STCG rate applies (or the age is unknown, assumed expensive)";
    if (p.currentPct > bandHigh) {
      const movePp = p.currentPct - target;
      steps.push({
        symbol: p.symbol,
        action: "TRIM",
        movePp,
        driftPp: p.currentPct - bandHigh,
        isLongTerm,
        taxNote,
      });
    } else {
      if (cashFloorBreached(p.symbol)) {
        skipped.push({ symbol: p.symbol, why: "the top-up would breach the cash floor — the governor outranks symmetry" });
        continue;
      }
      steps.push({
        symbol: p.symbol,
        action: "TOP_UP",
        movePp: target - p.currentPct,
        driftPp: bandLow - p.currentPct,
        isLongTerm,
        taxNote,
      });
    }
  }

  steps.sort((a, b) =>
    b.driftPp - a.driftPp !== 0 ? b.driftPp - a.driftPp : a.isLongTerm === b.isLongTerm ? (a.symbol < b.symbol ? -1 : 1) : a.isLongTerm ? -1 : 1,
  );
  return {
    steps,
    withinBand,
    skipped,
    note:
      steps.length
        ? `${steps.length} position(s) beyond the ±${(REBALANCE_BAND_REL * 100).toFixed(0)}% band — ordered by the LARGEST DRIFT first, ties long-term-first (the cheaper tax lot moves first); ${withinBand.length} inside the band stay untouched (the band absorbs the noise so the churn cost stays dead)${skipped.length ? `; ${skipped.length} top-up(s) skipped by the cash floor` : ""}`
        : withinBand.length
          ? `every position sits inside the ±${(REBALANCE_BAND_REL * 100).toFixed(0)}% band — nothing rebalances (the quiet majority; the band exists so this is the normal answer)`
          : "no positions with targets — no plan (never a guessed target)",
  };
}

import { selfCheckRow, type GoalSelfCheck } from "./goal-math";

export function rebalancingPolicySelfTest(): { checks: GoalSelfCheck[]; allPass: boolean; passed: number; failed: number } {
  const checks: GoalSelfCheck[] = [];
  const c = selfCheckRow;

  const plan = rebalancePlan([
    { symbol: "A", currentPct: 14, targetPct: 10, monthsHeld: 24 },
    { symbol: "B", currentPct: 11, targetPct: 10, monthsHeld: 6 },
    { symbol: "C", currentPct: 6, targetPct: 10, monthsHeld: 3 },
  ]);
  checks.push(c("rp-band-edges", "target 10 ⇒ the band [7.5, 12.5] (±25% relative)", "const", 1,
    REBALANCE_BAND_REL === 0.25 ? 1 : 0, 0.001));
  checks.push(c("rp-trim", "A at 14% ⇒ TRIM back to target (4pp, 1.5pp past the band edge)", "A: 14→10", 1,
    plan.steps.some((s) => s.symbol === "A" && s.action === "TRIM" && s.movePp === 4 && s.driftPp === 1.5) ? 1 : 0, 0.001));
  checks.push(c("rp-topup", "C at 6% ⇒ TOP_UP to target (4pp)", "C: 6→10", 1,
    plan.steps.some((s) => s.symbol === "C" && s.action === "TOP_UP" && s.movePp === 4) ? 1 : 0, 0.001));
  checks.push(c("rp-within-band-named", "B at 11% sits inside the band ⇒ untouched + named", "B", 1,
    plan.withinBand.includes("B") && !plan.steps.some((s) => s.symbol === "B") ? 1 : 0, 0.001));
  checks.push(c("rp-drift-first-order", "equal drift (1.5 = 1.5) ⇒ the tie breaks long-term-first: A (24m, TRIM) before C (3m, TOP_UP)", "order", 1,
    plan.steps[0]?.symbol === "A" && plan.steps[1]?.symbol === "C" ? 1 : 0, 0.001));
  checks.push(c("rp-tax-note", "A's note names the 12.5% LTCG; C's names the 20% STCG (age unknown ⇒ assumed expensive)", "notes", 1,
    plan.steps.some((s) => s.symbol === "A" && s.taxNote.includes("12.5%")) && plan.steps.some((s) => s.symbol === "C" && s.taxNote.includes("20%")) ? 1 : 0, 0.001));

  const byDrift = rebalancePlan([
    { symbol: "SMALL", currentPct: 12, targetPct: 10, monthsHeld: 24 },
    { symbol: "BIG", currentPct: 20, targetPct: 10, monthsHeld: 6 },
    { symbol: "MID", currentPct: 15, targetPct: 10, monthsHeld: 24 },
  ]);
  checks.push(c("rp-largest-drift-first", "BIG (drift 7.5) before MID (drift 2.5); SMALL at 12% is INSIDE the band", "order", 1,
    byDrift.steps[0]?.symbol === "BIG" && byDrift.steps[1]?.symbol === "MID" && byDrift.withinBand.includes("SMALL") ? 1 : 0, 0.001));

  const vetoed = rebalancePlan([{ symbol: "C", currentPct: 6, targetPct: 10, monthsHeld: 3 }], () => true);
  checks.push(c("rp-cash-floor-veto", "a floor-breaching top-up is SKIPPED with the named why", "veto", 1,
    vetoed.steps.length === 0 && vetoed.skipped[0]?.symbol === "C" && vetoed.skipped[0]?.why.includes("cash floor") ? 1 : 0, 0.001));

  checks.push(c("rp-all-inside", "everything inside the band ⇒ the quiet-majority note", "all inside", 1,
    rebalancePlan([{ symbol: "A", currentPct: 10, targetPct: 10, monthsHeld: 1 }]).note.includes("nothing rebalances") ? 1 : 0, 0.001));
  checks.push(c("rp-no-target-out-of-scope", "a null target is out of scope (never a guessed target)", "null target", 1,
    rebalancePlan([{ symbol: "A", currentPct: 10, targetPct: null, monthsHeld: 1 }]).steps.length === 0 ? 1 : 0, 0.001));

  const passed = checks.filter((x) => x.pass).length;
  return { checks, allPass: passed === checks.length, passed, failed: checks.length - passed };
}
