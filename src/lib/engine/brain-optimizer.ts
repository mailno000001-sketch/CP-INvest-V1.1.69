export const SLEEVE_BUDGETS = {
  coreMinPct: 50,
  coreMaxPct: 60,
  satelliteMinPct: 30,
  satelliteMaxPct: 40,
  swingMaxPct: 10,

  cashFloorPct: 5,
} as const;

export const MAX_POSITION_PCT = 10;

export const MAX_INDEX_POSITION_PCT = 25;

export const MAX_SECTOR_PCT = 25;

export const TAIL_LAMBDA = 0.25;

export const LIQUIDITY_MIN_MONTHS = 12;

export interface BrainCandidate {
  symbol: string;
  name: string;
  kind: "STOCK" | "FUND";
  sleeve: "CORE" | "SATELLITE" | "SWING";

  expectedCagrPct: number;

  tailP99Pct: number | null;

  liquidityMonths: number | null;

  sector: string | null;

  isIndexFund: boolean;
}

export interface BrainAllocation {
  symbol: string;
  weightPct: number;
  score: number;
  notes: string[];
}

export interface BrainAllocationResult {
  allocations: BrainAllocation[];

  blendedCagrPct: number | null;

  blendedTailPct: number | null;

  cashPct: number;

  refused: Array<{ symbol: string; why: string }>;
  note: string;
}

export function candidateScore(c: Pick<BrainCandidate, "expectedCagrPct" | "tailP99Pct">): number {
  const tail = c.tailP99Pct != null && Number.isFinite(c.tailP99Pct) ? Math.abs(c.tailP99Pct) : 0;
  return c.expectedCagrPct - TAIL_LAMBDA * tail;
}

export function allocateBrainMonth(
  candidates: readonly BrainCandidate[],
): BrainAllocationResult {
  const refused: Array<{ symbol: string; why: string }> = [];
  const scored = candidates
    .filter((c) => Number.isFinite(c.expectedCagrPct))
    .map((c) => ({ c, score: candidateScore(c) }));
  scored.sort((a, b) =>
    b.score - a.score !== 0
      ? b.score - a.score
      : (a.c.tailP99Pct ?? -999) - (b.c.tailP99Pct ?? -999) !== 0
        ? (b.c.tailP99Pct ?? -999) - (a.c.tailP99Pct ?? -999)
        : a.c.symbol < b.c.symbol ? -1 : 1,
  );

  let core = SLEEVE_BUDGETS.coreMaxPct;
  let sat = SLEEVE_BUDGETS.satelliteMaxPct;
  let swing = SLEEVE_BUDGETS.swingMaxPct;
  const sectorUsed = new Map<string, number>();
  const allocations: BrainAllocation[] = [];
  for (const { c, score } of scored) {
    const notes: string[] = [];
    const room = c.sleeve === "CORE" ? core : c.sleeve === "SATELLITE" ? sat : swing;
    if (room <= 0.005) {
      refused.push({ symbol: c.symbol, why: `the ${c.sleeve} sleeve is full this month` });
      continue;
    }
    const posCap = c.sleeve === "CORE" && c.isIndexFund ? MAX_INDEX_POSITION_PCT : MAX_POSITION_PCT;
    let weight = Math.min(room, posCap);
    if (c.sector) {
      const sectorRoom = MAX_SECTOR_PCT - (sectorUsed.get(c.sector) ?? 0);
      if (sectorRoom <= 0.005) {
        refused.push({ symbol: c.symbol, why: `the ${c.sector} sector is at its ${MAX_SECTOR_PCT}% cap` });
        continue;
      }
      weight = Math.min(weight, sectorRoom);
    }
    if (c.liquidityMonths != null && Number.isFinite(c.liquidityMonths) && c.liquidityMonths < LIQUIDITY_MIN_MONTHS) {
      weight = weight / 2;
      notes.push(`thin liquidity (${c.liquidityMonths.toFixed(1)} months of the SIP per day's volume < ${LIQUIDITY_MIN_MONTHS}) ⇒ half weight`);
    }
    if (c.tailP99Pct == null) notes.push("no tail reading yet — the score carries no tail penalty (named, never guessed)");
    weight = Math.round(weight * 100) / 100;
    if (weight <= 0.005) {
      refused.push({ symbol: c.symbol, why: "the caps left no room" });
      continue;
    }
    if (c.sleeve === "CORE") core -= weight;
    else if (c.sleeve === "SATELLITE") sat -= weight;
    else swing -= weight;
    if (c.sector) sectorUsed.set(c.sector, (sectorUsed.get(c.sector) ?? 0) + weight);
    allocations.push({ symbol: c.symbol, weightPct: weight, score, notes });
  }
  const deployed = allocations.reduce((s, a) => s + a.weightPct, 0);
  const cashPct = Math.max(0, 100 - deployed);

  const blendedCagr = deployed > 0
    ? allocations.reduce((s, a) => {
        const c = candidates.find((x) => x.symbol === a.symbol);
        return s + a.weightPct * (c?.expectedCagrPct ?? 0);
      }, 0) / deployed
    : null;
  const blendedTail = deployed > 0
    ? allocations.reduce((s, a) => {
        const c = candidates.find((x) => x.symbol === a.symbol);
        return s + a.weightPct * (c?.tailP99Pct ?? 0);
      }, 0) / deployed
    : null;
  return {
    allocations,
    blendedCagrPct: blendedCagr,
    blendedTailPct: blendedTail,
    cashPct,
    refused,
    note:
      allocations.length
        ? `${allocations.length} position(s), ${deployed.toFixed(1)}% deployed · cash reserve ${cashPct.toFixed(1)}% — the greedy fill by score (expected CAGR − ${TAIL_LAMBDA}·|tail p99|), every cap enforced: position ${MAX_POSITION_PCT}% (index CORE ${MAX_INDEX_POSITION_PCT}%) · sector ${MAX_SECTOR_PCT}% · swing ≤ ${SLEEVE_BUDGETS.swingMaxPct}%${refused.length ? `; ${refused.length} refused with reasons named` : ""}`
        : "no candidates with a usable surface — nothing is allocated (never a guessed weight)",
  };
}

export interface GradedOutcome {

  outcomePct: number | null;

  excessPp: number | null;
}

const GRADE_GRACE_DAYS = 45;

export function gradeCall(
  closes: ReadonlyArray<{ dateKey: string; close: number }>,
  benchmarkCloses: ReadonlyArray<{ dateKey: string; close: number }>,
  callDateKey: string,
  months: number,
): GradedOutcome {
  const targetDate = addMonthsIso(callDateKey, months);
  const atOrBefore = (rows: typeof closes) => {
    const eligible = rows.filter((r) => r.dateKey <= targetDate);
    return eligible.length ? eligible[eligible.length - 1]! : null;
  };
  const startRow = closes.find((r) => r.dateKey === callDateKey)
    ?? (() => { const e = closes.filter((r) => r.dateKey <= callDateKey); return e.length ? e[e.length - 1]! : null; })();
  const endRow = atOrBefore(closes);
  if (!startRow || !endRow || startRow.close <= 0) return { outcomePct: null, excessPp: null };

  if (daysBetweenIso(endRow.dateKey, targetDate) > GRADE_GRACE_DAYS) {
    return { outcomePct: null, excessPp: null };
  }
  if (endRow.dateKey <= callDateKey) return { outcomePct: null, excessPp: null };
  const outcome = (endRow.close / startRow.close - 1) * 100;
  const benchStart = benchmarkCloses.find((r) => r.dateKey === callDateKey)
    ?? (() => { const e = benchmarkCloses.filter((r) => r.dateKey <= callDateKey); return e.length ? e[e.length - 1]! : null; })();
  const benchEnd = atOrBefore(benchmarkCloses);
  const excess = benchStart && benchEnd && benchStart.close > 0
    ? outcome - (benchEnd.close / benchStart.close - 1) * 100
    : null;
  return { outcomePct: outcome, excessPp: excess };
}

export function daysBetweenIso(a: string, b: string): number {
  const da = Date.parse(a);
  const db = Date.parse(b);
  if (Number.isNaN(da) || Number.isNaN(db)) return Number.POSITIVE_INFINITY;
  return Math.abs(db - da) / 86_400_000;
}

export function addMonthsIso(dateKey: string, months: number): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateKey);
  if (!m) return dateKey;
  const y = Number(m[1]);
  const mo = Number(m[2]) - 1 + months;
  const d = Number(m[3]);
  const ny = y + Math.floor(mo / 12);
  const nmo = ((mo % 12) + 12) % 12;
  const lastDay = new Date(Date.UTC(ny, nmo + 1, 0)).getUTCDate();
  return `${ny}-${String(nmo + 1).padStart(2, "0")}-${String(Math.min(d, lastDay)).padStart(2, "0")}`;
}

import { selfCheckRow, type GoalSelfCheck } from "./goal-math";

export function brainOptimizerSelfTest(): { checks: GoalSelfCheck[]; allPass: boolean; passed: number; failed: number } {
  const checks: GoalSelfCheck[] = [];
  const c = selfCheckRow;

  checks.push(c("score-hand", "20 − 0.25×24 = 14", "tail −24", 14, candidateScore({ expectedCagrPct: 20, tailP99Pct: -24 }), 0.001));
  checks.push(c("score-null-tail", "a null tail ⇒ no penalty (20), the note carried by the caller", "null tail", 20, candidateScore({ expectedCagrPct: 20, tailP99Pct: null }), 0.001));

  const r = allocateBrainMonth([
    { symbol: "FUND-A", name: "A", kind: "FUND", sleeve: "CORE", expectedCagrPct: 14, tailP99Pct: -30, liquidityMonths: 500, sector: null, isIndexFund: true },
    { symbol: "FUND-B", name: "B", kind: "FUND", sleeve: "CORE", expectedCagrPct: 12, tailP99Pct: -28, liquidityMonths: 500, sector: null, isIndexFund: true },
    { symbol: "STOCK-X", name: "X", kind: "STOCK", sleeve: "SATELLITE", expectedCagrPct: 20, tailP99Pct: -40, liquidityMonths: 20, sector: "IT", isIndexFund: false },
    { symbol: "STOCK-Y", name: "Y", kind: "STOCK", sleeve: "SATELLITE", expectedCagrPct: 19, tailP99Pct: -36, liquidityMonths: 20, sector: "IT", isIndexFund: false },
  ]);

  const bySym = new Map(r.allocations.map((a) => [a.symbol, a]));
  checks.push(c("fill-order", "the tie at score 10 breaks to the shallower tail: STOCK-Y before STOCK-X", "order", 1,
    r.allocations.findIndex((a) => a.symbol === "STOCK-Y") < r.allocations.findIndex((a) => a.symbol === "STOCK-X") ? 1 : 0, 0.001));

  checks.push(c("fill-pos-cap", "STOCK-Y fills at the 10% position cap", "cap", 10, bySym.get("STOCK-Y")?.weightPct ?? NaN, 0.001));
  checks.push(c("fill-sector-cumulative", "STOCK-X fills 10% more (the IT sector at 20% ≤ the 25% cap)", "sector", 10, bySym.get("STOCK-X")?.weightPct ?? NaN, 0.001));

  checks.push(c("fill-index-cap", "FUND-A fills at the index-fund 25% cap", "index cap", 25, bySym.get("FUND-A")?.weightPct ?? NaN, 0.001));
  checks.push(c("fill-core-budget", "FUND-B fills 25% more (50 ≤ the 60% CORE budget)", "core", 25, bySym.get("FUND-B")?.weightPct ?? NaN, 0.001));

  checks.push(c("fill-cash-reserve", "70% deployed ⇒ the 30% cash reserve (the governor's ammunition)", "cash", 30, r.cashPct, 0.01));
  checks.push(c("fill-refused-empty", "nothing refused in this fill (all caps held)", "refused", 0, r.refused.length, 0.001));

  const thin = allocateBrainMonth([
    { symbol: "T", name: "T", kind: "STOCK", sleeve: "SATELLITE", expectedCagrPct: 25, tailP99Pct: -20, liquidityMonths: 5, sector: null, isIndexFund: false },
  ]);
  checks.push(c("fill-thin-liquidity", "5 months of SIP per day's volume (< 12) ⇒ half weight (5%) + the named note", "thin", 5, thin.allocations[0]?.weightPct ?? NaN, 0.001));
  checks.push(c("fill-thin-note", "the half-weight note names the liquidity reading", "note", 1,
    (thin.allocations[0]?.notes ?? []).some((n) => n.includes("thin liquidity")) ? 1 : 0, 0.001));

  const sector = allocateBrainMonth(
    Array.from({ length: 4 }, (_, i) => ({ symbol: `S${i}`, name: `S${i}`, kind: "STOCK" as const, sleeve: "SATELLITE" as const, expectedCagrPct: 20 - i, tailP99Pct: -20, liquidityMonths: 40, sector: "PSU", isIndexFund: false })),
  );

  checks.push(c("fill-sector-cap-bites", "PSU at 25%: S0 10 + S1 10 + S2 5, S3 refused with the sector named", "sector cap", 1,
    (sector.allocations.find((a) => a.symbol === "S2")?.weightPct ?? 0) === 5 && sector.refused.some((f) => f.symbol === "S3" && f.why.includes("PSU")) ? 1 : 0, 0.001));
  const sleeveFull = allocateBrainMonth(
    Array.from({ length: 5 }, (_, i) => ({ symbol: `W${i}`, name: `W${i}`, kind: "STOCK" as const, sleeve: "SWING" as const, expectedCagrPct: 30 - i, tailP99Pct: -15, liquidityMonths: 40, sector: null, isIndexFund: false })),
  );
  checks.push(c("fill-swing-cap", "the SWING sleeve caps at 10%: W0 10, the rest refused (the sleeve is full)", "swing", 1,
    (sleeveFull.allocations[0]?.weightPct ?? 0) === 10 && sleeveFull.refused.length === 4 ? 1 : 0, 0.001));

  const closes = [{ dateKey: "2026-01-01", close: 100 }, { dateKey: "2026-07-01", close: 110 }, { dateKey: "2027-01-01", close: 121 }];
  const bench = [{ dateKey: "2026-01-01", close: 200 }, { dateKey: "2027-01-01", close: 210 }];
  const g = gradeCall(closes, bench, "2026-01-01", 12);
  checks.push(c("grade-outcome", "100 → 121 over 12 months = +21%", "hand", 21, g.outcomePct ?? NaN, 0.001));
  checks.push(c("grade-excess", "the benchmark 200 → 210 = +5% ⇒ the excess +16pp", "hand", 16, g.excessPp ?? NaN, 0.001));
  checks.push(c("grade-immature", "a 24-month ask with data only to 2027-01 ⇒ null (honest)", "not matured", 1,
    gradeCall(closes, bench, "2026-01-01", 24).outcomePct == null ? 1 : 0, 0.001));
  checks.push(c("addmonths-clamp", "2026-01-31 + 1 month = 2026-02-28 (the month-end clamp)", "leap-adjacent", 1,
    addMonthsIso("2026-01-31", 1) === "2026-02-28" ? 1 : 0, 0.001));
  checks.push(c("addmonths-leap", "2028-01-31 + 1 = 2028-02-29 (the leap year)", "leap", 1,
    addMonthsIso("2028-01-31", 1) === "2028-02-29" ? 1 : 0, 0.001));
  checks.push(c("addmonths-year-roll", "2026-11-15 + 3 = 2027-02-15", "roll", 1,
    addMonthsIso("2026-11-15", 3) === "2027-02-15" ? 1 : 0, 0.001));

  const passed = checks.filter((x) => x.pass).length;
  return { checks, allPass: passed === checks.length, passed, failed: checks.length - passed };
}
