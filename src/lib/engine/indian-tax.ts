import { roundTripRatePct } from "./trade-cost";

export interface TaxRegimeRow {

  effectiveFrom: string;
  ltcgPct: number;

  ltcgExemptionPerFY: number;
  stcgPct: number;

  ltcgHoldingMonths: number;
  label: string;
}

export const INDIAN_EQUITY_TAX_TABLE: readonly TaxRegimeRow[] = [
  {
    effectiveFrom: "2024-10-23",
    ltcgPct: 12.5,
    ltcgExemptionPerFY: 125000,
    stcgPct: 20,
    ltcgHoldingMonths: 12,
    label: "Finance (No. 2) Act 2024 (full) — LTCG 12.5% beyond ₹1.25L/FY (since 23-Jul-2024), STCG 20% (since 23-Oct-2024), long-term ≥ 12 months",
  },
  {
    effectiveFrom: "2024-07-23",
    ltcgPct: 12.5,
    ltcgExemptionPerFY: 125000,
    stcgPct: 15,
    ltcgHoldingMonths: 12,
    label: "Finance (No. 2) Act 2024 transitional window (23-Jul → 22-Oct 2024) — LTCG 12.5% beyond ₹1.25L/FY, STCG still 15%",
  },
  {
    effectiveFrom: "2018-04-01",
    ltcgPct: 10,
    ltcgExemptionPerFY: 100000,
    stcgPct: 15,
    ltcgHoldingMonths: 12,
    label: "2018 LTCG re-introduction — LTCG 10% beyond ₹1L/FY, STCG 15%, long-term ≥ 12 months",
  },
  {
    effectiveFrom: "2004-10-01",
    ltcgPct: 0,
    ltcgExemptionPerFY: Number.POSITIVE_INFINITY,
    stcgPct: 15,
    ltcgHoldingMonths: 12,
    label: "STT era pre-2018 — listed-equity LTCG fully EXEMPT (no cap), STCG 15%; the 31-Jan-2018 grandfathering is not modeled",
  },
];

export function taxRegimeFor(saleDateKey: string): TaxRegimeRow {
  const rows = [...INDIAN_EQUITY_TAX_TABLE].sort((a, b) => (a.effectiveFrom < b.effectiveFrom ? 1 : -1));
  for (const r of rows) {
    if (saleDateKey >= r.effectiveFrom) return r;
  }
  return rows[rows.length - 1]!;
}

export interface TaxLot {
  ticker: string;
  quantity: number;
  costRupees: number;
  purchaseDateKey: string;
  currentPrice: number | null;

  currentValueRupees: number | null;

  unrealizedGainRupees: number | null;
  holdingMonths: number | null;
  isLongTerm: boolean | null;
}

export function buildTaxLotLedger(
  holdings: readonly { ticker: string; quantity: number | null; purchasePrice: number; purchaseDateKey: string | null; currentPrice: number | null }[],
  now: Date = new Date(),
): TaxLot[] {
  const nowMs = now.getTime();
  return holdings
    .filter((h) => h.quantity !== null && (h.quantity as number) > 0 && Number.isFinite(h.purchasePrice) && h.purchasePrice > 0)
    .map((h) => {
      const qty = h.quantity as number;
      const cost = qty * h.purchasePrice;
      const currentValue = h.currentPrice !== null && h.currentPrice > 0 ? qty * h.currentPrice : null;
      const holdingMonths =
        h.purchaseDateKey !== null && /^\d{4}-\d{2}-\d{2}$/.test(h.purchaseDateKey)
          ? Math.floor((nowMs - new Date(`${h.purchaseDateKey}T00:00:00Z`).getTime()) / (30.44 * 24 * 3600 * 1000))
          : null;
      const regime = taxRegimeFor(now.toISOString().slice(0, 10));
      return {
        ticker: h.ticker,
        quantity: qty,
        costRupees: Math.round(cost * 100) / 100,
        purchaseDateKey: h.purchaseDateKey ?? "",
        currentPrice: h.currentPrice,
        currentValueRupees: currentValue !== null ? Math.round(currentValue * 100) / 100 : null,
        unrealizedGainRupees: currentValue !== null ? Math.round((currentValue - cost) * 100) / 100 : null,
        holdingMonths,
        isLongTerm: holdingMonths !== null ? holdingMonths >= regime.ltcgHoldingMonths : null,
      };
    });
}

export interface HarvestStep {
  ticker: string;
  quantity: number;
  realizedGainRupees: number;
  saleProceedsRupees: number;
}

export interface HarvestPlanResult {
  usable: boolean;
  reason: string | null;
  fyLabel: string;
  regime: TaxRegimeRow;
  exemptionRupees: number;

  alreadyRealizedLtcgRupees: number;
  steps: HarvestStep[];
  realizedGainRupees: number;
  taxSavedRupees: number;
  roundTripCostRupees: number;
  netSavingRupees: number;
  notes: string[];
}

export function fyLabelOf(dateKey: string): string {
  const y = Number.parseInt(dateKey.slice(0, 4), 10);
  const m = Number.parseInt(dateKey.slice(5, 7), 10);
  const startYear = m >= 4 ? y : y - 1;
  return `FY${startYear}-${String((startYear + 1) % 100).padStart(2, "0")}`;
}

export function harvestPlan(
  lots: readonly TaxLot[],
  input: { todayKey?: string; alreadyRealizedLtcgRupees?: number } = {},
): HarvestPlanResult {

  const todayKey =
    input.todayKey ?? new Date(Date.now() + 5.5 * 3_600_000).toISOString().slice(0, 10);
  const regime = taxRegimeFor(todayKey);
  const fy = fyLabelOf(todayKey);
  const already = Number.isFinite(input.alreadyRealizedLtcgRupees) ? (input.alreadyRealizedLtcgRupees as number) : 0;
  const headroom = Math.max(0, regime.ltcgExemptionPerFY - already);
  const base: HarvestPlanResult = {
    usable: false,
    reason: null,
    fyLabel: fy,
    regime,
    exemptionRupees: regime.ltcgExemptionPerFY,
    alreadyRealizedLtcgRupees: already,
    steps: [],
    realizedGainRupees: 0,
    taxSavedRupees: 0,
    roundTripCostRupees: 0,
    netSavingRupees: 0,
    notes: [],
  };
  const candidates = lots.filter(
    (l) => l.isLongTerm === true && l.unrealizedGainRupees !== null && (l.unrealizedGainRupees as number) > 0,
  );
  if (candidates.length === 0) {
    return { ...base, reason: "no long-term lots with a positive unrealized gain — nothing to harvest (the exemption is use-it-or-lose-it, but only on real gains)" };
  }
  if (headroom <= 0) {
    return { ...base, reason: `the ${fy} exemption is already used (₹${already.toLocaleString("en-IN")} realized of ₹${regime.ltcgExemptionPerFY.toLocaleString("en-IN")}) — harvesting more would trigger tax, not save it` };
  }

  const sorted = [...candidates].sort((a, b) => (b.unrealizedGainRupees as number) - (a.unrealizedGainRupees as number));
  const steps: HarvestStep[] = [];
  let filled = 0;
  for (const lot of sorted) {
    const gain = lot.unrealizedGainRupees as number;
    if (filled + gain <= headroom) {
      const proceeds = lot.currentValueRupees as number;
      steps.push({ ticker: lot.ticker, quantity: lot.quantity, realizedGainRupees: Math.round(gain * 100) / 100, saleProceedsRupees: Math.round(proceeds * 100) / 100 });
      filled += gain;
    }
  }
  if (steps.length === 0) {
    return { ...base, reason: `every long-term gain exceeds the remaining ₹${headroom.toLocaleString("en-IN")} head-room — a partial-lot harvest would be needed (split a lot to fit), which the broker's lot mechanics must match; shown as arithmetic, never instructed` };
  }
  const realized = Math.round(filled * 100) / 100;
  const taxSaved = Math.round(((realized * regime.ltcgPct) / 100) * 100) / 100;
  const proceeds = steps.reduce((s, x) => s + x.saleProceedsRupees, 0);
  const roundTripCost = Math.round(((proceeds * roundTripRatePct()) / 100) * 100) / 100;
  const net = Math.round((taxSaved - roundTripCost) * 100) / 100;
  return {
    ...base,
    usable: true,
    reason: null,
    steps,
    realizedGainRupees: realized,
    taxSavedRupees: taxSaved,
    roundTripCostRupees: roundTripCost,
    netSavingRupees: net,
    notes: [
      `Realize ₹${realized.toLocaleString("en-IN")} of long-term gains inside the ${fy} exemption (₹${regime.ltcgExemptionPerFY.toLocaleString("en-IN")} — ₹${already.toLocaleString("en-IN")} already realized) → ₹${taxSaved.toLocaleString("en-IN")} of LTCG at ${regime.ltcgPct}% never owed.`,
      `Assumption (stated): the SAME exposure is re-bought immediately — a harvest is a tax event, not a view change; only the round-trip cost (₹${roundTripCost.toLocaleString("en-IN")} at ~${roundTripRatePct().toFixed(3)}%) is paid.`,
      `Loss set-off / carry-forward is NOT modeled (conservative); the plan is arithmetic with its assumptions labelled — never advice.`,
      `Regime: ${regime.label}.`,
    ],
  };
}

import { selfCheckRow, type GoalSelfCheck } from "./goal-math";

export function indianTaxSelfTest(): { checks: GoalSelfCheck[]; allPass: boolean; passed: number; failed: number } {
  const checks: GoalSelfCheck[] = [];
  const c = selfCheckRow;

  checks.push(c("table-rows", "one row per regime change (2024-10, 2024-07, 2018, 2004)", "the law as data", 4, INDIAN_EQUITY_TAX_TABLE.length, 0.001));
  checks.push(c("regime-2026", "a 2026 sale uses the 2024 regime", "2026-10-21", 12.5, taxRegimeFor("2026-10-21").ltcgPct, 0.001));
  checks.push(c("regime-2026-stcg", "a 2026 sale pays STCG 20% (since 23-Oct-2024)", "2026-10-21", 20, taxRegimeFor("2026-10-21").stcgPct, 0.001));
  checks.push(c("regime-2023", "a 2023 sale uses the 2018 regime", "2023-05-10", 10, taxRegimeFor("2023-05-10").ltcgPct, 0.001));
  checks.push(c("regime-boundary-2024", "the day itself uses the new regime", "2024-07-23", 12.5, taxRegimeFor("2024-07-23").ltcgPct, 0.001));
  checks.push(c("regime-boundary-day-before", "the day before uses the old regime", "2024-07-22", 10, taxRegimeFor("2024-07-22").ltcgPct, 0.001));

  checks.push(c("stcg-window-ltcg", "the 23-Jul→22-Oct window pays LTCG 12.5%", "2024-08-15", 12.5, taxRegimeFor("2024-08-15").ltcgPct, 0.001));
  checks.push(c("stcg-window-stcg", "the 23-Jul→22-Oct window still pays STCG 15% (the 20% rate starts 23-Oct-2024)", "2024-08-15", 15, taxRegimeFor("2024-08-15").stcgPct, 0.001));
  checks.push(c("stcg-boundary-2024", "23-Oct-2024 itself pays STCG 20%", "2024-10-23", 20, taxRegimeFor("2024-10-23").stcgPct, 0.001));
  checks.push(c("stcg-boundary-day-before", "22-Oct-2024 still pays STCG 15%", "2024-10-22", 15, taxRegimeFor("2024-10-22").stcgPct, 0.001));

  checks.push(c("regime-2017-ltcg", "a 2017 sale pays LTCG 0% (STT-era exemption)", "2017-06-10", 0, taxRegimeFor("2017-06-10").ltcgPct, 0.001));
  checks.push(c("regime-2017-stcg", "a 2017 sale pays STCG 15%", "2017-06-10", 15, taxRegimeFor("2017-06-10").stcgPct, 0.001));
  checks.push(c("regime-boundary-2018", "2018-04-01 itself re-introduces LTCG 10%", "2018-04-01", 10, taxRegimeFor("2018-04-01").ltcgPct, 0.001));
  checks.push(c("regime-boundary-2018-eve", "2018-03-31 is still the exempt era", "2018-03-31", 0, taxRegimeFor("2018-03-31").ltcgPct, 0.001));

  checks.push(c("fy-october", "Apr–Mar: October 2026 → FY2026-27", "2026-10-21", 1, fyLabelOf("2026-10-21") === "FY2026-27" ? 1 : 0, 0.001));
  checks.push(c("fy-january", "January belongs to the PREVIOUS FY", "2026-01-15", 1, fyLabelOf("2026-01-15") === "FY2025-26" ? 1 : 0, 0.001));
  checks.push(c("fy-march-edge", "March 31 → FY2025-26", "2026-03-31", 1, fyLabelOf("2026-03-31") === "FY2025-26" ? 1 : 0, 0.001));
  checks.push(c("fy-april-edge", "April 1 → FY2026-27", "2026-04-01", 1, fyLabelOf("2026-04-01") === "FY2026-27" ? 1 : 0, 0.001));

  const now = new Date("2026-10-21T10:00:00Z");
  const ledger = buildTaxLotLedger(
    [
      { ticker: "OLD", quantity: 100, purchasePrice: 100, purchaseDateKey: "2024-06-01", currentPrice: 200 },
      { ticker: "NEW", quantity: 50, purchasePrice: 200, purchaseDateKey: "2026-06-01", currentPrice: 300 },
      { ticker: "NOPRICE", quantity: 10, purchasePrice: 50, purchaseDateKey: "2020-01-01", currentPrice: null },
      { ticker: "JUNKQTY", quantity: 0, purchasePrice: 100, purchaseDateKey: "2020-01-01", currentPrice: 100 },
    ],
    now,
  );
  checks.push(c("ledger-size", "qty > 0 and priced cost kept; junk filtered", "4 in, 3 out", 3, ledger.length, 0.001));
  const oldLot = ledger.find((l) => l.ticker === "OLD")!;
  checks.push(c("old-lot-longterm", "≥ 12 months", "29 months", 1, oldLot.isLongTerm ? 1 : 0, 0.001));
  checks.push(c("old-lot-gain", "100 × (200 − 100)", "₹10,000", 10000, oldLot.unrealizedGainRupees, 0.01));
  const newLot = ledger.find((l) => l.ticker === "NEW")!;
  checks.push(c("new-lot-shortterm", "4.6 months < 12", "short-term", 0, newLot.isLongTerm ? 1 : 0, 0.001));
  checks.push(c("noprice-honest", "no live price ⇒ gain null", "NOPRICE", null, ledger.find((l) => l.ticker === "NOPRICE")!.unrealizedGainRupees));

  const mkLot = (ticker: string, gain: number, value: number): TaxLot => ({
    ticker,
    quantity: 1,
    costRupees: value - gain,
    purchaseDateKey: "2020-01-01",
    currentPrice: value,
    currentValueRupees: value,
    unrealizedGainRupees: gain,
    holdingMonths: 80,
    isLongTerm: true,
  });
  const lots = [mkLot("A", 60000, 200000), mkLot("B", 50000, 180000), mkLot("C", 40000, 150000)];
  const plan = harvestPlan(lots, { todayKey: "2026-10-21" });
  checks.push(c("harvest-usable", "positive long-term gains + head-room", "3 lots", 1, plan.usable ? 1 : 0, 0.001));

  checks.push(c("harvest-greedy", "A + B = 110k ≤ 125k; C would exceed", "2 steps", 2, plan.steps.length, 0.001));
  checks.push(c("harvest-realized", "60k + 50k", "₹1,10,000", 110000, plan.realizedGainRupees, 0.01));

  checks.push(c("harvest-tax-saved", "110k × 12.5%", "₹13,750", 13750, plan.taxSavedRupees, 0.01));

  checks.push(c("harvest-cost", "380k × 0.393046%", "₹1,493.57", 1493.57, plan.roundTripCostRupees, 0.5));

  checks.push(c("harvest-net", "saved − cost", "₹12,256.43", 12256.43, plan.netSavingRupees, 0.5));
  checks.push(c("harvest-notes-assume-rebuy", "the assumption is stated", "re-bought", 1, plan.notes.some((n) => n.includes("re-bought")) ? 1 : 0, 0.001));

  const used = harvestPlan(lots, { todayKey: "2026-10-21", alreadyRealizedLtcgRupees: 125000 });
  checks.push(c("exhausted-refuses", "₹1.25L realized ⇒ nothing to harvest", "head-room 0", 0, used.usable ? 1 : 0, 0.001));

  const partial = harvestPlan(lots, { todayKey: "2026-10-21", alreadyRealizedLtcgRupees: 100000 });
  checks.push(c("partial-lot-honest", "head-room ₹25k < smallest gain ₹40k ⇒ the partial-lot note", "no fits", 0, partial.usable ? 1 : 0, 0.001));
  checks.push(c("partial-lot-reason", "the reason names the partial-lot mechanics", "split", 1, (partial.reason ?? "").includes("partial-lot") ? 1 : 0, 0.001));

  const shortLot: TaxLot = { ...mkLot("S", 5000, 20000), isLongTerm: false };
  const none = harvestPlan([shortLot], { todayKey: "2026-10-21" });
  checks.push(c("shortterm-excluded", "short-term gains never fill the LTCG exemption", "1 short lot", 0, none.usable ? 1 : 0, 0.001));

  const passed = checks.filter((x) => x.pass).length;
  return { checks, allPass: passed === checks.length, passed, failed: checks.length - passed };
}
