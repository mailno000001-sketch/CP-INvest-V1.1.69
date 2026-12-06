import { ADV_POSITION_SHARE_PCT } from "./goal-fit";

import { TAIL_DEPENDENCE_MIN_PAIRS } from "./copula-portfolio";

export interface AllocationHoldingInput {
  ticker: string;
  sleeve: "CORE" | "SATELLITE";

  valueRupees: number | null;

  volPct: number | null;

  advRupees: number | null;
  sector: string | null;
}

export interface AllocationRow {
  ticker: string;
  sleeve: "CORE" | "SATELLITE";
  currentPct: number | null;
  inverseVolPct: number | null;
  correlationHaircutPct: number;
  advCapPct: number | null;
  unifiedBandPct: number | null;

  rebalanceDeltaRupees: number | null;
  flags: string[];
}

export interface UnifiedAllocation {
  usable: boolean;
  reason: string | null;
  corpusValue: number | null;
  rows: AllocationRow[];
  notes: string[];
}

export const DIVERSIFICATION_MIN_NAMES = 5;

export const HAIRCUT_PER_MISSING_NAME = 5;
export const HAIRCUT_CAP_PP = 20;

export interface AllocationTailDependenceInput {

  avgUpperLambda: number | null;

  pairCount: number | null;

  source: string;
}

function tailDependenceReadingUsable(td: AllocationTailDependenceInput | null | undefined): boolean {
  const lambda = td?.avgUpperLambda ?? null;
  const pairs = td?.pairCount ?? null;
  return (
    lambda != null && Number.isFinite(lambda) && lambda >= 0 && lambda <= 1 &&
    pairs != null && Number.isFinite(pairs) && pairs >= TAIL_DEPENDENCE_MIN_PAIRS
  );
}

function haircutPerMissingNamePct(td: AllocationTailDependenceInput | null | undefined): number {
  const lambda = td?.avgUpperLambda ?? null;
  if (!tailDependenceReadingUsable(td) || lambda == null) return HAIRCUT_PER_MISSING_NAME;
  return HAIRCUT_PER_MISSING_NAME * (0.5 + lambda);
}

export function buildUnifiedAllocation(
  holdings: readonly AllocationHoldingInput[],
  input: {
    corpusValue: number | null;
    maxPositionPct: number;
    monthlySip: number | null;

    tailDependence?: AllocationTailDependenceInput | null;
  },
): UnifiedAllocation {
  const notes: string[] = [];
  const valuedCorpus = input.corpusValue !== null && input.corpusValue > 0 ? input.corpusValue : null;
  if (holdings.length === 0) {
    return { usable: false, reason: "no holdings to allocate — the view abstains", corpusValue: valuedCorpus, rows: [], notes: ["Add holdings (or import a broker portfolio) and the unified view computes."] };
  }
  if (valuedCorpus === null) {
    return {
      usable: false,
      reason: "the corpus is unvalued (no live prices on the holdings) — percentages stay unsaid rather than guessed",
      corpusValue: null,
      rows: holdings.map((h) => ({
        ticker: h.ticker,
        sleeve: h.sleeve,
        currentPct: null,
        inverseVolPct: null,
        correlationHaircutPct: 0,
        advCapPct: null,
        unifiedBandPct: null,
        rebalanceDeltaRupees: null,
        flags: ["UNVALUED"],
      })),
      notes,
    };
  }

  const sleeveCount = (s: "CORE" | "SATELLITE") => holdings.filter((h) => h.sleeve === s).length;

  const td = input.tailDependence ?? null;
  const tdUsable = tailDependenceReadingUsable(td);
  const perMissingNamePct = haircutPerMissingNamePct(td);
  const haircutFor = (s: "CORE" | "SATELLITE"): number => {
    const n = sleeveCount(s);
    return Math.min(HAIRCUT_CAP_PP, Math.max(0, (DIVERSIFICATION_MIN_NAMES - n) * perMissingNamePct));
  };

  const inverseVolPct = new Map<string, number>();
  for (const sleeve of ["CORE", "SATELLITE"] as const) {
    const members = holdings.filter((h) => h.sleeve === sleeve && h.volPct !== null && (h.volPct as number) > 0);
    const totalInv = members.reduce((s, h) => s + 1 / (h.volPct as number), 0);
    if (members.length > 0 && totalInv > 0) {
      for (const h of members) {

        const sleeveValue = holdings.filter((x) => x.sleeve === sleeve).reduce((s, x) => s + (x.valueRupees ?? 0), 0);
        const sleeveSharePct = sleeveValue > 0 ? (sleeveValue / valuedCorpus) * 100 : 100 / 2;
        inverseVolPct.set(h.ticker, (1 / (h.volPct as number) / totalInv) * sleeveSharePct);
      }
      if (members.length < holdings.filter((h) => h.sleeve === sleeve).length) {
        notes.push(`${sleeve} sleeve: ${holdings.filter((h) => h.sleeve === sleeve).length - members.length} holding(s) carry no stored vol — their inverse-vol leg is absent, never zero.`);
      }
    }
  }

  const rows: AllocationRow[] = holdings.map((h) => {
    const currentPct = h.valueRupees !== null ? (h.valueRupees / valuedCorpus) * 100 : null;
    const haircut = haircutFor(h.sleeve) / 100;
    const invVol = inverseVolPct.get(h.ticker) ?? null;
    const advCapPct = h.advRupees !== null ? ((h.advRupees * ADV_POSITION_SHARE_PCT) / 100 / valuedCorpus) * 100 : null;
    const candidates = [invVol, input.maxPositionPct].filter((v): v is number => v !== null && Number.isFinite(v) && v > 0);
    let unifiedBandPct: number | null = null;
    if (candidates.length > 0) {
      unifiedBandPct = Math.min(...candidates) * (1 - haircut);
      if (advCapPct !== null) unifiedBandPct = Math.min(unifiedBandPct, advCapPct);
      unifiedBandPct = Math.round(unifiedBandPct * 100) / 100;
    }
    const flags: string[] = [];
    if (currentPct !== null && unifiedBandPct !== null && currentPct > unifiedBandPct * 1.25) flags.push("OVER_CONCENTRATED");
    if (advCapPct !== null && currentPct !== null && currentPct > advCapPct) flags.push("CAPACITY_BREACH");
    if (h.volPct === null) flags.push("NO_VOL_DATA");
    if (advCapPct === null) flags.push("NO_ADV_DATA");
    if (h.advRupees !== null && input.monthlySip !== null && input.monthlySip > 0) {
      const months = ((h.advRupees * ADV_POSITION_SHARE_PCT) / 100) / input.monthlySip;
      if (months < 12) flags.push(`SIP_CAPACITY_${months < 1 ? "ILLIQUID" : "TIGHT"}`);
    }
    const rebalanceDelta =
      currentPct !== null && unifiedBandPct !== null
        ? Math.round(((unifiedBandPct - currentPct) / 100) * valuedCorpus)
        : null;
    return {
      ticker: h.ticker,
      sleeve: h.sleeve,
      currentPct: currentPct !== null ? Math.round(currentPct * 100) / 100 : null,
      inverseVolPct: invVol !== null ? Math.round(invVol * 100) / 100 : null,

      correlationHaircutPct: Math.round(haircut * 1000) / 10,
      advCapPct: advCapPct !== null ? Math.round(advCapPct * 100) / 100 : null,
      unifiedBandPct,
      rebalanceDeltaRupees: rebalanceDelta,
      flags,
    };
  });

  if (tdUsable && td != null && td.avgUpperLambda != null && td.pairCount != null) {
    const lambdaDisp = Math.round(td.avgUpperLambda * 10000) / 10000;
    const perMissingDisp = Math.round(perMissingNamePct * 100) / 100;
    notes.push(
      `the concentration haircut is measured, not proxied: average upper tail dependence λ_U = ${lambdaDisp} over ${td.pairCount} co-finite observations (${td.source}) ` +
        `→ ${HAIRCUT_PER_MISSING_NAME} × (0.5 + ${lambdaDisp}) = ${perMissingDisp}pp per missing name below ${DIVERSIFICATION_MIN_NAMES} ` +
        `(the flat ${HAIRCUT_PER_MISSING_NAME}pp proxy is exactly the λ_U = 0.5 world), the total still capped at ${HAIRCUT_CAP_PP}pp — Wave K4 (2026-10-28, owner-approved 40yr-investor plan).`,
    );
  } else if (td != null) {
    notes.push(
      `a tail-dependence reading was supplied but refused (λ_U ${td.avgUpperLambda ?? "null"}, ${td.pairCount ?? "null"} co-finite observations — ` +
        `below the copula engine's ${TAIL_DEPENDENCE_MIN_PAIRS}-observation floor or λ_U outside [0, 1]) → the flat ${HAIRCUT_PER_MISSING_NAME}pp-per-missing-name proxy stands.`,
    );
  }
  notes.push(
    `unifiedBand = min(inverse-vol weight, constitution ${input.maxPositionPct}%) × (1 − the sleeve concentration haircut), capped at the ADV ceiling (${ADV_POSITION_SHARE_PCT}% of a day's traded value as a % of the corpus). A READING with the rebalancing cost shown — never a trade instruction.`,
  );
  return { usable: true, reason: null, corpusValue: valuedCorpus, rows, notes };
}

import { selfCheckRow, type GoalSelfCheck } from "./goal-math";

export function allocationSelfTest(): { checks: GoalSelfCheck[]; allPass: boolean; passed: number; failed: number } {
  const checks: GoalSelfCheck[] = [];
  const c = selfCheckRow;

  const holdings: AllocationHoldingInput[] = [
    { ticker: "FAST", sleeve: "SATELLITE", valueRupees: 60000, volPct: 40, advRupees: 1e8, sector: "IT" },
    { ticker: "SLOW", sleeve: "SATELLITE", valueRupees: 20000, volPct: 20, advRupees: 5e8, sector: "FMCG" },
    { ticker: "CORE1", sleeve: "CORE", valueRupees: 20000, volPct: null, advRupees: null, sector: null },
  ];
  const view = buildUnifiedAllocation(holdings, { corpusValue: 100000, maxPositionPct: 10, monthlySip: 10000 });
  checks.push(c("usable", "a valued corpus ⇒ usable", "₹1L corpus", 1, view.usable ? 1 : 0, 0.001));

  const fast = view.rows.find((r) => r.ticker === "FAST")!;
  const slow = view.rows.find((r) => r.ticker === "SLOW")!;

  checks.push(c("fast-invvol", "1/σ shares within the sleeve × sleeve share 80%", "FAST", 26.67, fast.inverseVolPct, 0.05));
  checks.push(c("slow-invvol", "same", "SLOW", 53.33, slow.inverseVolPct, 0.05));

  checks.push(c("fast-unified", "min(26.67, 10) × 0.85 = 8.5", "FAST", 8.5, fast.unifiedBandPct, 0.01));

  checks.push(c("slow-unified", "min(53.33, 10) × 0.85 = 8.5", "SLOW", 8.5, slow.unifiedBandPct, 0.01));

  checks.push(c("fast-over", "60% >> 8.5%", "FAST", 1, fast.flags.includes("OVER_CONCENTRATED") ? 1 : 0, 0.001));
  checks.push(c("fast-delta", "(8.5 − 60)% × 1L = −₹51,500", "FAST", -51500, fast.rebalanceDeltaRupees, 100));

  checks.push(c("slow-capacity-ok", "2500 months absorbable", "SLOW", 1, slow.flags.some((f) => f.startsWith("SIP_CAPACITY")) ? 0 : 1, 0.001));

  const core1 = view.rows.find((r) => r.ticker === "CORE1")!;
  checks.push(c("core-no-legs", "no vol/ADV ⇒ flags + null band pieces", "CORE1", 1, core1.flags.includes("NO_VOL_DATA") && core1.flags.includes("NO_ADV_DATA") ? 1 : 0, 0.001));
  checks.push(c("core-band-still-set", "min(max 10) × 0.80 = 8.0 — the constitution leg alone, the 1-name sleeve's full 20pp haircut", "CORE1", 8.0, core1.unifiedBandPct, 0.01));

  const tight = buildUnifiedAllocation(
    [{ ticker: "TIGHT", sleeve: "SATELLITE", valueRupees: 9000, volPct: 30, advRupees: 100000, sector: null }],
    { corpusValue: 10000, maxPositionPct: 10, monthlySip: 10000 },
  );
  const t = tight.rows[0]!;

  checks.push(c("tight-unified", "min(invvol 90, max 10) × 0.80 = 8.0", "single holding", 8.0, t.unifiedBandPct, 0.01));

  checks.push(c("haircut-cap-20", "1 name ⇒ 4 missing × 5 = 20pp (the cap)", "single holding", 20, t.correlationHaircutPct, 0.001));

  checks.push(c("tight-illiquid", "0.5 months absorbable", "single holding", 1, t.flags.includes("SIP_CAPACITY_ILLIQUID") ? 1 : 0, 0.001));

  const unvalued = buildUnifiedAllocation(holdings, { corpusValue: null, maxPositionPct: 10, monthlySip: 10000 });
  checks.push(c("unvalued-unusable", "no corpus ⇒ unusable with the reason", "null corpus", 0, unvalued.usable ? 1 : 0, 0.001));
  checks.push(c("unvalued-flag", "every row flagged UNVALUED", "null corpus", 1, unvalued.rows.every((r) => r.flags.includes("UNVALUED")) ? 1 : 0, 0.001));

  const passed = checks.filter((x) => x.pass).length;
  return { checks, allPass: passed === checks.length, passed, failed: checks.length - passed };
}
