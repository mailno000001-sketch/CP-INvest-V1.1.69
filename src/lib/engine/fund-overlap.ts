export interface OverlapPosition {

  key: string;

  byTicker: boolean;
  weightPctA: number;
  weightPctB: number;
}

export interface OverlapResult {
  positionsCountA: number;
  positionsCountB: number;
  common: OverlapPosition[];

  overlapCoefficient: number;

  verdict: "DISTINCT" | "PARTIAL" | "HEAVY" | "NEAR-TWINS";
  uniqueToA: string[];
  uniqueToB: string[];
  note: string;
}

export function normalizeStockName(name: string): string {
  return name
    .toUpperCase()
    .replace(/[^A-Z0-9 ]/g, " ")
    .replace(/\s+/g, " ")
    .replace(/\b(LTD|LIMITED|INDIA|INC|CORP|CORPORATION|CO|PVT|PRIVATE)\b/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

const HEAVY_THRESHOLD = 0.35;
const TWINS_THRESHOLD = 0.6;

export { HEAVY_THRESHOLD as OVERLAP_HEAVY_THRESHOLD, TWINS_THRESHOLD as OVERLAP_TWINS_THRESHOLD };

function overlapVerdictOf(coefficient: number): OverlapResult["verdict"] {
  return coefficient >= TWINS_THRESHOLD ? "NEAR-TWINS" : coefficient >= HEAVY_THRESHOLD ? "HEAVY" : coefficient > 0 ? "PARTIAL" : "DISTINCT";
}

function keyOf(h: { ticker: string | null; stockName: string }): { key: string; byTicker: boolean } {
  const byTicker = typeof h.ticker === "string" && h.ticker.length > 0;
  return { key: byTicker ? h.ticker!.toUpperCase() : `name:${normalizeStockName(h.stockName)}`, byTicker };
}

function buildWeightMap(
  holdings: readonly { ticker: string | null; stockName: string; weightPct: number }[],
): Map<string, { byTicker: boolean; weightPct: number }> {
  const map = new Map<string, { byTicker: boolean; weightPct: number }>();
  for (const h of holdings) {
    if (!Number.isFinite(h.weightPct) || h.weightPct <= 0) continue;
    const { key, byTicker } = keyOf(h);
    const existing = map.get(key);
    if (existing) existing.weightPct += h.weightPct;
    else map.set(key, { byTicker, weightPct: h.weightPct });
  }
  return map;
}

export function fundOverlap(
  a: readonly { ticker: string | null; stockName: string; weightPct: number }[],
  b: readonly { ticker: string | null; stockName: string; weightPct: number }[],
): OverlapResult {
  const mapA = buildWeightMap(a);
  const mapB = buildWeightMap(b);
  const common: OverlapPosition[] = [];
  for (const [key, entry] of mapA) {
    const other = mapB.get(key);
    if (other) {
      common.push({
        key: entry.byTicker ? key : key.replace("name:", ""),
        byTicker: entry.byTicker || other.byTicker,
        weightPctA: Math.round(entry.weightPct * 100) / 100,
        weightPctB: Math.round(other.weightPct * 100) / 100,
      });
    }
  }
  common.sort((x, y) => Math.min(y.weightPctA, y.weightPctB) - Math.min(x.weightPctA, x.weightPctB));
  const overlapCoefficient = Math.round(common.reduce((s, p) => s + Math.min(p.weightPctA, p.weightPctB), 0) / 100 * 1000) / 1000;
  const verdict = overlapVerdictOf(overlapCoefficient);
  const uniqueToA = [...mapA.entries()].filter(([k]) => !mapB.has(k)).map(([k]) => (k.startsWith("name:") ? k.slice(5) : k));
  const uniqueToB = [...mapB.entries()].filter(([k]) => !mapA.has(k)).map(([k]) => (k.startsWith("name:") ? k.slice(5) : k));
  return {
    positionsCountA: mapA.size,
    positionsCountB: mapB.size,
    common,
    overlapCoefficient,
    verdict,
    uniqueToA,
    uniqueToB,
    note:
      common.length === 0
        ? "No common names — the two portfolios are stock-level distinct."
        : `Overlap coefficient ${overlapCoefficient.toFixed(2)} (Σ of the smaller weight on each common name). ${verdict === "NEAR-TWINS" ? "These are close to the same portfolio — the second fund adds complexity, not diversification." : verdict === "HEAVY" ? "A heavy overlap: the unique names are the only real diversification the second fund adds." : "A partial overlap — check the common names' combined weight against your concentration rules."} Matching is by resolved NSE ticker where the sweep resolved it, else by the normalized disclosed name (the weaker key — provenance per row).`,
  };
}

export interface OverlapListEntry {

  key: string;
  holdings: readonly { ticker: string | null; stockName: string; weightPct: number }[];
}

export interface PairwiseOverlapCell {
  aKey: string;
  bKey: string;

  coefficient: number;
  verdict: OverlapResult["verdict"];
  commonCount: number;
}

export interface CombinedHoldingRow {

  key: string;
  byTicker: boolean;

  combinedWeightPct: number;

  heldByCount: number;
}

export interface MultiFundOverlapResult {
  fundsCount: number;
  pairs: PairwiseOverlapCell[];

  aggregateOverlapCoefficient: number | null;

  avgPairwiseOverlap: number | null;
  aggregateVerdict: OverlapResult["verdict"] | null;

  combinedHoldings: CombinedHoldingRow[];
  note: string;
}

export function multiFundOverlap(lists: readonly OverlapListEntry[]): MultiFundOverlapResult {
  const n = lists.length;
  if (n < 2) {
    return {
      fundsCount: n,
      pairs: [],
      aggregateOverlapCoefficient: null,
      avgPairwiseOverlap: null,
      aggregateVerdict: null,
      combinedHoldings: lists.length === 1 ? combineWeightMaps([buildWeightMap(lists[0]!.holdings)]) : [],
      note: "fewer than 2 portfolios — a portfolio cannot overlap itself, nothing to aggregate",
    };
  }
  const maps = lists.map((l) => buildWeightMap(l.holdings));
  const pairs: PairwiseOverlapCell[] = [];
  let aggregate = 0;
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      const cell = fundOverlap(lists[i]!.holdings, lists[j]!.holdings);
      pairs.push({ aKey: lists[i]!.key, bKey: lists[j]!.key, coefficient: cell.overlapCoefficient, verdict: cell.verdict, commonCount: cell.common.length });

      aggregate += (2 / (n * n)) * cell.overlapCoefficient;
    }
  }
  const aggregateOverlapCoefficient = Math.round(aggregate * 1000) / 1000;

  const avgPairwise = aggregate / (1 - 1 / n);
  const avgPairwiseOverlap = Math.round(avgPairwise * 1000) / 1000;
  const combinedHoldings = combineWeightMaps(maps);
  return {
    fundsCount: n,
    pairs,
    aggregateOverlapCoefficient,
    avgPairwiseOverlap,
    aggregateVerdict: overlapVerdictOf(avgPairwiseOverlap),
    combinedHoldings,
    note:
      `Equal weights (each fund ${Math.round((1 / n) * 100)}% of the combined portfolio — stated, not AUM-weighted). ` +
      `Aggregate ${aggregateOverlapCoefficient.toFixed(2)} = Σ over pairs of the pair's portfolio share (2/n²) × its overlap coefficient — the share of the combined portfolio that duplicates another held fund. ` +
      `Average pairwise ${avgPairwiseOverlap.toFixed(2)} is the pair-share-weighted mean coefficient, read against the same bands as each cell (≥ ${HEAVY_THRESHOLD} HEAVY, ≥ ${TWINS_THRESHOLD} NEAR-TWINS). Matching is by resolved NSE ticker where the sweep resolved it, else by the normalized disclosed name.`,
  };
}

function combineWeightMaps(maps: ReadonlyArray<Map<string, { byTicker: boolean; weightPct: number }>>): CombinedHoldingRow[] {
  const n = maps.length;
  if (n === 0) return [];
  const totals = new Map<string, { byTicker: boolean; weightPct: number; heldBy: number }>();
  for (const map of maps) {
    for (const [key, entry] of map) {
      const existing = totals.get(key);
      if (existing) {
        existing.weightPct += entry.weightPct;
        existing.heldBy += 1;
      } else {
        totals.set(key, { byTicker: entry.byTicker, weightPct: entry.weightPct, heldBy: 1 });
      }
    }
  }
  return [...totals.entries()]
    .map(([key, t]) => ({
      key: t.byTicker ? key : key.replace("name:", ""),
      byTicker: t.byTicker,
      combinedWeightPct: Math.round((t.weightPct / n) * 100) / 100,
      heldByCount: t.heldBy,
    }))
    .sort((a, b) => b.combinedWeightPct - a.combinedWeightPct);
}

import { selfCheckRow, type GoalSelfCheck } from "./goal-math";

export function overlapSelfTest(): { checks: GoalSelfCheck[]; allPass: boolean; passed: number; failed: number } {
  const checks: GoalSelfCheck[] = [];
  const c = selfCheckRow;

  const fundA = [
    { ticker: "HDFCBANK", stockName: "HDFC Bank Ltd", weightPct: 9 },
    { ticker: "RELIANCE", stockName: "Reliance Industries", weightPct: 8 },
    { ticker: "ICICIBANK", stockName: "ICICI Bank", weightPct: 7 },
    { ticker: "INFY", stockName: "Infosys", weightPct: 6 },
  ];
  const fundB = [
    { ticker: "HDFCBANK", stockName: "HDFC Bank Ltd", weightPct: 10 },
    { ticker: "RELIANCE", stockName: "Reliance Industries", weightPct: 7 },
    { ticker: "TCS", stockName: "Tata Consultancy", weightPct: 6 },
    { ticker: "INFY", stockName: "Infosys", weightPct: 5 },
  ];
  const r = fundOverlap(fundA, fundB);

  checks.push(c("overlap-0.21", "Σ min(wA,wB) over HDFCBANK/RELIANCE/INFY", "the fixture", 0.21, r.overlapCoefficient, 0.001));
  checks.push(c("verdict-partial", "0 < 0.21 < 0.35", "the fixture", 1, r.verdict === "PARTIAL" ? 1 : 0, 0.001));
  checks.push(c("common-3", "HDFCBANK + RELIANCE + INFY shared; ICICIBANK/TCS unique", "the fixture", 3, r.common.length, 0.001));
  checks.push(c("common-sorted", "the biggest min-weight first", "HDFCBANK 9", 1, r.common[0]!.key === "HDFCBANK" ? 1 : 0, 0.001));
  checks.push(c("uniques", "ICICIBANK only in A, TCS only in B", "the fixture", 1, r.uniqueToA.includes("ICICIBANK") && r.uniqueToB.includes("TCS") ? 1 : 0, 0.001));

  const idxA = Array.from({ length: 10 }, (_, i) => ({ ticker: `S${i}`, stockName: `Stock ${i}`, weightPct: 10 }));
  const twinsB = idxA.map((h) => ({ ...h, weightPct: 10 }));
  const twinsResult = fundOverlap(idxA, twinsB);
  checks.push(c("twins-1.0", "identical portfolios ⇒ coefficient 1.0", "the 10×10% fixture", 1, twinsResult.overlapCoefficient, 0.001));
  checks.push(c("twins-verdict", "≥ 0.6 ⇒ NEAR-TWINS", "the fixture", 1, twinsResult.verdict === "NEAR-TWINS" ? 1 : 0, 0.001));

  const byName = fundOverlap(
    [{ ticker: null, stockName: "Bajaj Finance Limited", weightPct: 5 }],
    [{ ticker: null, stockName: "BAJAJ FINANCE LTD.", weightPct: 4 }],
  );
  checks.push(c("name-fallback-matches", "normalized names match across case/punctuation/suffixes", "Bajaj Finance", 1, byName.common.length === 1 ? 1 : 0, 0.001));
  checks.push(c("name-fallback-min", "min(5,4) = 4%", "the fixture", 0.04, byName.overlapCoefficient, 0.001));

  const distinct = fundOverlap([{ ticker: "A", stockName: "A", weightPct: 100 }], [{ ticker: "B", stockName: "B", weightPct: 100 }]);
  checks.push(c("distinct", "nothing shared ⇒ 0.0 DISTINCT", "A vs B", 1, distinct.overlapCoefficient === 0 && distinct.verdict === "DISTINCT" ? 1 : 0, 0.001));

  checks.push(c("normalize-strips", "legal suffixes + punctuation + case", "Bajaj Finance Limited → BAJAJ FINANCE", 1, normalizeStockName("Bajaj Finance Limited") === "BAJAJ FINANCE" ? 1 : 0, 0.001));

  const m1 = Array.from({ length: 10 }, (_, i) => ({ ticker: `S${i}`, stockName: `Stock ${i}`, weightPct: 10 }));
  const m3 = Array.from({ length: 10 }, (_, i) => ({ ticker: `T${i}`, stockName: `Other ${i}`, weightPct: 10 }));
  const multi = multiFundOverlap([
    { key: "F1", holdings: m1 },
    { key: "F2", holdings: m1.map((h) => ({ ...h })) },
    { key: "F3", holdings: m3 },
  ]);
  checks.push(c("multi-pairs-count", "3 funds ⇒ 3 pairs", "the multi fixture", 3, multi.pairs.length, 0.001));
  checks.push(c("multi-twins-pair", "identical portfolios ⇒ 1.0 NEAR-TWINS", "F1↔F2", 1, multi.pairs.find((p) => p.aKey === "F1" && p.bKey === "F2")!.coefficient, 0.001));
  checks.push(c("multi-distinct-pairs", "F1↔F3 and F2↔F3 share nothing ⇒ 0", "the multi fixture", 1, multi.pairs.filter((p) => p.coefficient === 0).length === 2 ? 1 : 0, 0.001));

  checks.push(c("multi-aggregate-0.222", "Σ 2/n²·O over the pairs", "3 equal-weight funds", 0.222, multi.aggregateOverlapCoefficient, 0.001));
  checks.push(c("multi-avg-0.333", "aggregate ÷ (1 − 1/n)", "3 equal-weight funds", 0.333, multi.avgPairwiseOverlap, 0.001));

  checks.push(c("multi-combined-top", "the twin-held names lead at 6.67%", "the multi fixture", 6.67, multi.combinedHoldings[0]!.combinedWeightPct, 0.001));
  checks.push(c("multi-heldby", "held by 2 of the 3 funds", "the multi fixture", 2, multi.combinedHoldings[0]!.heldByCount, 0.001));

  const twins2 = multiFundOverlap([
    { key: "A", holdings: m1 },
    { key: "B", holdings: m1.map((h) => ({ ...h })) },
  ]);
  checks.push(c("multi-two-identical", "aggregate 0.5 · avg 1.0 NEAR-TWINS", "2 identical funds", 1, twins2.aggregateOverlapCoefficient === 0.5 && twins2.avgPairwiseOverlap === 1 && twins2.aggregateVerdict === "NEAR-TWINS" ? 1 : 0, 0.001));

  const passed = checks.filter((x) => x.pass).length;
  return { checks, allPass: passed === checks.length, passed, failed: checks.length - passed };
}
