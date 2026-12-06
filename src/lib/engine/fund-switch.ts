import { taxRegimeFor } from "./indian-tax";

export interface FundSwitchInput {

  currentValueRupees: number;

  costRupees: number;

  holdingMonths: number;

  currentExpensePct: number;

  targetExpensePct: number;

  expectedReturnDeltaPct: number;

  exitLoadPct: number;

  todayKey?: string;

  ltcgHeadroomRupees?: number;
}

export interface FundSwitchResult {
  usable: boolean;
  reason: string | null;
  isLongTerm: boolean;
  exitLoadRupees: number;
  realizedGainRupees: number;
  taxableLtcgRupees: number;
  taxRupees: number;
  switchingCostRupees: number;

  annualBenefitPct: number;

  cumulativeNet: Array<{ year: number; netRupees: number }>;

  breakEvenYears: number | null;
  notes: string[];
}

export function fundSwitchMath(input: FundSwitchInput): FundSwitchResult {

  const todayKey =
    input.todayKey ?? new Date(Date.now() + 5.5 * 3_600_000).toISOString().slice(0, 10);
  const regime = taxRegimeFor(todayKey);
  const headroom = Number.isFinite(input.ltcgHeadroomRupees) ? Math.max(0, input.ltcgHeadroomRupees as number) : regime.ltcgExemptionPerFY;
  const base: FundSwitchResult = {
    usable: false,
    reason: null,
    isLongTerm: false,
    exitLoadRupees: 0,
    realizedGainRupees: 0,
    taxableLtcgRupees: 0,
    taxRupees: 0,
    switchingCostRupees: 0,
    annualBenefitPct: 0,
    cumulativeNet: [],
    breakEvenYears: null,
    notes: [],
  };
  if (!Number.isFinite(input.currentValueRupees) || input.currentValueRupees <= 0 || !Number.isFinite(input.costRupees) || input.costRupees < 0) {
    return { ...base, reason: "no positive holding value to switch — the arithmetic abstains" };
  }
  const isLongTerm = input.holdingMonths >= regime.ltcgHoldingMonths;
  const exitLoadRupees = Math.round(((input.currentValueRupees * Math.max(0, input.exitLoadPct)) / 100) * 100) / 100;
  const realizedGain = Math.max(0, input.currentValueRupees - input.costRupees);
  let taxRupees = 0;
  let taxableLtcg = 0;
  if (isLongTerm) {
    taxableLtcg = Math.max(0, realizedGain - headroom);
    taxRupees = Math.round(((taxableLtcg * regime.ltcgPct) / 100) * 100) / 100;
  } else {
    taxRupees = Math.round(((realizedGain * regime.stcgPct) / 100) * 100) / 100;
  }
  const switchingCostRupees = Math.round((exitLoadRupees + taxRupees) * 100) / 100;

  const expenseDeltaPct = input.currentExpensePct - input.targetExpensePct;
  const annualBenefitPct = expenseDeltaPct + (Number.isFinite(input.expectedReturnDeltaPct) ? input.expectedReturnDeltaPct : 0);
  const redeployed = input.currentValueRupees - switchingCostRupees;
  const cumulativeNet: Array<{ year: number; netRupees: number }> = [];
  let breakEvenYears: number | null = null;
  if (redeployed > 0) {
    for (let y = 1; y <= 40; y++) {

      const net = redeployed * Math.pow(1 + annualBenefitPct / 100, y) - input.currentValueRupees;
      cumulativeNet.push({ year: y, netRupees: Math.round(net * 100) / 100 });
      if (breakEvenYears === null && net > 0) breakEvenYears = y;
    }
  }
  const notes: string[] = [
    `Switching realizes ₹${realizedGain.toLocaleString("en-IN")} of gains ${isLongTerm ? `(long-term: ${regime.ltcgPct}% beyond the ₹${headroom.toLocaleString("en-IN")} head-room — ₹${taxableLtcg.toLocaleString("en-IN")} taxable)` : `(short-term: ${regime.stcgPct}% — no exemption)`} → ₹${taxRupees.toLocaleString("en-IN")} tax, plus ₹${exitLoadRupees.toLocaleString("en-IN")} exit load.`,
    `The benefit side: the expense delta ${expenseDeltaPct >= 0 ? "+" : ""}${expenseDeltaPct.toFixed(2)}pp/yr${Number.isFinite(input.expectedReturnDeltaPct) && input.expectedReturnDeltaPct !== 0 ? ` + YOUR assumed return delta of ${input.expectedReturnDeltaPct > 0 ? "+" : ""}${input.expectedReturnDeltaPct.toFixed(1)}pp/yr (your assumption, not ours)` : ""}.`,
    breakEvenYears !== null
      ? `Break-even: the switch is ahead from year ${breakEvenYears} onward — before that, staying wins.`
      : `The switch never catches up within 40 years at these assumptions — the switching cost eats the entire benefit.`,
    `ADVISORY-ONLY (Rule 9): arithmetic with its assumptions labelled; the decision is yours. Regime: ${regime.label}.`,
  ];
  return {
    usable: true,
    reason: null,
    isLongTerm,
    exitLoadRupees,
    realizedGainRupees: Math.round(realizedGain * 100) / 100,
    taxableLtcgRupees: Math.round(taxableLtcg * 100) / 100,
    taxRupees,
    switchingCostRupees,
    annualBenefitPct: Math.round(annualBenefitPct * 100) / 100,
    cumulativeNet,
    breakEvenYears,
    notes,
  };
}

import { selfCheckRow, type GoalSelfCheck } from "./goal-math";

export function switchSelfTest(): { checks: GoalSelfCheck[]; allPass: boolean; passed: number; failed: number } {
  const checks: GoalSelfCheck[] = [];
  const c = selfCheckRow;

  const withinExemption = fundSwitchMath({
    currentValueRupees: 300000,
    costRupees: 250000,
    holdingMonths: 30,
    currentExpensePct: 1.2,
    targetExpensePct: 0.4,
    expectedReturnDeltaPct: 0,
    exitLoadPct: 0,
    todayKey: "2026-10-21",
    ltcgHeadroomRupees: 125000,
  });
  checks.push(c("ltc-inside-exemption", "₹50k gain ≤ ₹1.25L head-room ⇒ zero LTCG", "the fixture", 0, withinExemption.taxRupees, 0.001));
  checks.push(c("cost-zero", "no load + no tax ⇒ switching is free", "the fixture", 0, withinExemption.switchingCostRupees, 0.001));
  checks.push(c("benefit-0.8pp", "1.2 − 0.4 = 0.8pp/yr", "the expense delta", 0.8, withinExemption.annualBenefitPct, 0.001));
  checks.push(c("breakeven-year-1", "a free switch with a positive benefit is ahead immediately", "year 1", 1, withinExemption.breakEvenYears, 0.001));

  const big = fundSwitchMath({
    currentValueRupees: 500000,
    costRupees: 200000,
    holdingMonths: 40,
    currentExpensePct: 1.0,
    targetExpensePct: 0.5,
    expectedReturnDeltaPct: 0,
    exitLoadPct: 1,
    todayKey: "2026-10-21",
    ltcgHeadroomRupees: 125000,
  });

  checks.push(c("taxable-175k", "300k − 125k head-room", "the fixture", 175000, big.taxableLtcgRupees, 0.001));
  checks.push(c("tax-21875", "175k × 12.5%", "the fixture", 21875, big.taxRupees, 0.01));

  checks.push(c("cost-26875", "5,000 + 21,875", "the fixture", 26875, big.switchingCostRupees, 0.01));

  checks.push(c("year1-behind", "473,125 × 1.005 = 475,490.63 − 500,000", "year 1 net", -24509.38, big.cumulativeNet[0]!.netRupees, 1));

  checks.push(c("breakeven-12", "the 26,875 cost at 0.5pp/yr takes ~11 years", "year 12", 12, big.breakEvenYears, 0.001));

  const stcg = fundSwitchMath({
    currentValueRupees: 120000,
    costRupees: 100000,
    holdingMonths: 6,
    currentExpensePct: 0.8,
    targetExpensePct: 0.4,
    expectedReturnDeltaPct: 0,
    exitLoadPct: 0,
    todayKey: "2026-10-21",
  });
  checks.push(c("stcg-20", "₹20k gain × 20%", "6 months held", 4000, stcg.taxRupees, 0.01));
  checks.push(c("stcg-is-shortterm", "6 < 12 months", "the classification", 0, stcg.isLongTerm ? 1 : 0, 0.001));

  checks.push(c("no-value-refuses", "value ≤ 0 ⇒ unusable", "0", 0, fundSwitchMath({ currentValueRupees: 0, costRupees: 0, holdingMonths: 12, currentExpensePct: 1, targetExpensePct: 0.5, expectedReturnDeltaPct: 0, exitLoadPct: 0 }).usable ? 1 : 0, 0.001));

  const never = fundSwitchMath({
    currentValueRupees: 1000000,
    costRupees: 100000,
    holdingMonths: 60,
    currentExpensePct: 1.0,
    targetExpensePct: 0.98,
    expectedReturnDeltaPct: 0,
    exitLoadPct: 0,
    todayKey: "2026-10-21",
  });

  checks.push(c("never-breakeven", "a ₹96,875 cost vs 0.02pp/yr", "null", null, never.breakEvenYears as unknown as number));

  const passed = checks.filter((x) => x.pass).length;
  return { checks, allPass: passed === checks.length, passed, failed: checks.length - passed };
}
