import type { YearlyFinancials } from "./types";

export const COST_OF_DEBT_MIN_PCT = 0;
export const COST_OF_DEBT_MAX_PCT = 25;

export const STABLE_BAND_PP = 0.3;

export type CostOfDebtBasis = "AVG_DEBT" | "CLOSING_DEBT";

export interface EffectiveInterestRate {
  pct: number | null;
  basis: CostOfDebtBasis | null;
  note: string;
}

export function effectiveInterestRatePct(fy: YearlyFinancials, prev?: YearlyFinancials): EffectiveInterestRate {
  const interest = fy.interestExpense ?? null;
  const debtNow = fy.totalDebt ?? null;
  const debtPrev = prev?.totalDebt ?? null;
  if (interest == null || interest <= 0) {
    return { pct: null, basis: null, note: debtNow != null && debtNow > 0 ? "interest expense not disclosed — never a guessed rate" : "no debt serviced — effectively debt-free, an undefined rate is not a zero" };
  }
  if (debtNow != null && debtNow > 0 && debtPrev != null && debtPrev > 0) {
    const avg = (debtNow + debtPrev) / 2;
    const pct = (interest / avg) * 100;
    if (!Number.isFinite(pct) || pct < COST_OF_DEBT_MIN_PCT || pct > COST_OF_DEBT_MAX_PCT) {
      return { pct: null, basis: "AVG_DEBT", note: `rate ${pct.toFixed(1)}% outside the [0, 25]% sanity band — rejected, never clamped (a data error until proven otherwise)` };
    }
    return { pct, basis: "AVG_DEBT", note: "interest ÷ average debt (prior + current closing)" };
  }
  if (debtNow != null && debtNow > 0) {
    const pct = (interest / debtNow) * 100;
    if (!Number.isFinite(pct) || pct < COST_OF_DEBT_MIN_PCT || pct > COST_OF_DEBT_MAX_PCT) {
      return { pct: null, basis: "CLOSING_DEBT", note: `rate ${pct.toFixed(1)}% outside the [0, 25]% sanity band — rejected, never clamped` };
    }
    return { pct, basis: "CLOSING_DEBT", note: "interest ÷ closing debt (the prior year's debt is not disclosed — single-year basis, named)" };
  }
  return { pct: null, basis: null, note: "debt not disclosed with interest paid — a DATA GAP, never a guessed denominator" };
}

export interface CostOfDebtReading {

  costOfDebtPct: number | null;
  basis: CostOfDebtBasis | null;

  priorPct: number | null;

  deltaPp: number | null;
  direction: "RISING" | "FALLING" | "STABLE" | "ONE-YEAR" | null;
  note: string;
}

export function costOfDebtReading(financials: YearlyFinancials[]): CostOfDebtReading {
  const sorted = [...financials].sort((a, b) => a.year - b.year);
  const computed: Array<{ pct: number; basis: CostOfDebtBasis }> = [];
  let last: EffectiveInterestRate | null = null;
  for (let i = 0; i < sorted.length; i++) {
    const r = effectiveInterestRatePct(sorted[i]!, i > 0 ? sorted[i - 1] : undefined);
    if (r.pct != null) computed.push({ pct: r.pct, basis: r.basis! });
    if (i === sorted.length - 1) last = r;
  }
  const latest = computed.length > 0 ? computed[computed.length - 1]! : null;
  const prior = computed.length > 1 ? computed[computed.length - 2]! : null;
  if (!latest) {
    return { costOfDebtPct: null, basis: null, priorPct: prior?.pct ?? null, deltaPp: null, direction: null, note: last?.note ?? "no financial years stored" };
  }
  const deltaPp = prior ? Number((latest.pct - prior.pct).toFixed(3)) : null;
  const direction: CostOfDebtReading["direction"] = prior
    ? deltaPp != null && deltaPp > STABLE_BAND_PP
      ? "RISING"
      : deltaPp != null && deltaPp < -STABLE_BAND_PP
        ? "FALLING"
        : "STABLE"
    : "ONE-YEAR";
  return {
    costOfDebtPct: Number(latest.pct.toFixed(2)),
    basis: latest.basis,
    priorPct: prior ? Number(prior.pct.toFixed(2)) : null,
    deltaPp,
    direction,
    note: last?.note ?? "",
  };
}
