import { roundTo } from "./math";

export interface SectorRelativeRow {
  ticker: string;
  sector: string | null;

  rocePct: number | null;

  epsCagr3yPct: number | null;

  ebitdaMarginPct: number | null;

  debtToEquity: number | null;

  pe: number | null;
}

export const SECTOR_RELATIVE_WEIGHTS = {
  roce: 25,
  growth: 25,
  margins: 20,
  balanceSheet: 20,
  valuation: 10,
} as const;

export const SECTOR_RELATIVE_MIN_SECTOR_ROWS = 3;

export const SECTOR_RELATIVE_MIN_ROWS = 10;

export interface SectorRelativeResultRow {
  ticker: string;
  sector: string | null;

  percentiles: {
    roce: number | null;
    growth: number | null;
    margins: number | null;
    balanceSheet: number | null;
    valuation: number | null;
  };

  sectorRelativeScore: number | null;

  sectorRows: number;

  status: "ranked" | "sector-too-thin" | "abstained";
}

export interface SectorRelativeResult {
  usable: boolean;
  rowsRead: number;
  rowsRanked: number;
  rowsThinSector: number;
  pillarsAbstained: number;
  sectors: number;
  rows: SectorRelativeResultRow[];
  note: string;
}

const isNum = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x);

export function percentileRanks(
  values: ReadonlyArray<number | null>,
): Array<number | null> {
  const n = values.length;
  if (n === 0) return [];

  const idx = values.map((v, i) => ({ v, i })).filter((x) => isNum(x.v)) as Array<{ v: number; i: number }>;
  const sorted = [...idx].sort((a, b) => a.v - b.v);
  const ranks = new Map<number, number>();
  let i = 0;
  while (i < sorted.length) {
    let j = i;
    while (j + 1 < sorted.length && sorted[j + 1]!.v === sorted[i]!.v) j++;
    const avgRank = (i + j) / 2 + 1;
    for (let k = i; k <= j; k++) ranks.set(sorted[k]!.i, avgRank);
    i = j + 1;
  }
  const finite = sorted.length;
  return values.map((v, i2) => {
    const r = ranks.get(i2);
    if (r == null || finite <= 1) return finite <= 1 && r != null ? 50 : null;

    return roundTo(((r - 1) / (finite - 1)) * 100, 1);
  });
}

export function sectorRelativeScore(rows: ReadonlyArray<SectorRelativeRow>): SectorRelativeResult {
  const raw = Array.isArray(rows) ? rows.filter((r) => r != null && typeof r.ticker === "string") : [];
  const refusal = (note: string): SectorRelativeResult => ({
    usable: false,
    rowsRead: raw.length,
    rowsRanked: 0,
    rowsThinSector: 0,
    pillarsAbstained: 0,
    sectors: 0,
    rows: [],
    note,
  });
  if (raw.length < SECTOR_RELATIVE_MIN_ROWS) {
    return refusal(
      `only ${raw.length} row(s) — the sector-relative reading needs ≥ ${SECTOR_RELATIVE_MIN_ROWS} (a percentile of a handful is decoration)`,
    );
  }

  const bySector = new Map<string, SectorRelativeRow[]>();
  for (const r of raw) {
    const key = typeof r.sector === "string" && r.sector.trim().length > 0 ? r.sector.trim() : "Unknown";
    const arr = bySector.get(key) ?? [];
    arr.push(r);
    bySector.set(key, arr);
  }

  const out: SectorRelativeResultRow[] = [];
  let pillarsAbstained = 0;
  let rowsRanked = 0;
  let rowsThin = 0;

  for (const [sector, group] of bySector) {
    if (group.length < SECTOR_RELATIVE_MIN_SECTOR_ROWS) {
      rowsThin += group.length;
      for (const r of group) {
        out.push({
          ticker: r.ticker,
          sector: sector === "Unknown" ? null : sector,
          percentiles: { roce: null, growth: null, margins: null, balanceSheet: null, valuation: null },
          sectorRelativeScore: null,
          sectorRows: group.length,
          status: "sector-too-thin",
        });
      }
      continue;
    }

    const inv = (v: number | null) => (isNum(v) ? -v : null);
    const ladders = {
      roce: percentileRanks(group.map((r) => (isNum(r.rocePct) ? r.rocePct : null))),
      growth: percentileRanks(group.map((r) => (isNum(r.epsCagr3yPct) ? r.epsCagr3yPct : null))),
      margins: percentileRanks(group.map((r) => (isNum(r.ebitdaMarginPct) ? r.ebitdaMarginPct : null))),
      balanceSheet: percentileRanks(group.map((r) => inv(r.debtToEquity))),
      valuation: percentileRanks(group.map((r) => inv(r.pe))),
    };
    group.forEach((r, gi) => {
      const legs: Array<{ p: number | null; w: number }> = [
        { p: ladders.roce[gi] ?? null, w: SECTOR_RELATIVE_WEIGHTS.roce },
        { p: ladders.growth[gi] ?? null, w: SECTOR_RELATIVE_WEIGHTS.growth },
        { p: ladders.margins[gi] ?? null, w: SECTOR_RELATIVE_WEIGHTS.margins },
        { p: ladders.balanceSheet[gi] ?? null, w: SECTOR_RELATIVE_WEIGHTS.balanceSheet },
        { p: ladders.valuation[gi] ?? null, w: SECTOR_RELATIVE_WEIGHTS.valuation },
      ];
      const carried = legs.filter((l) => l.p != null);
      pillarsAbstained += legs.length - carried.length;
      const wSum = carried.reduce((s, l) => s + l.w, 0);
      const score =
        carried.length === 0
          ? null
          : roundTo(carried.reduce((s, l) => s + (l.p as number) * l.w, 0) / wSum, 1);
      if (carried.length > 0) rowsRanked++;
      out.push({
        ticker: r.ticker,
        sector: sector === "Unknown" ? null : sector,
        percentiles: {
          roce: ladders.roce[gi] ?? null,
          growth: ladders.growth[gi] ?? null,
          margins: ladders.margins[gi] ?? null,
          balanceSheet: ladders.balanceSheet[gi] ?? null,
          valuation: ladders.valuation[gi] ?? null,
        },
        sectorRelativeScore: score,
        sectorRows: group.length,
        status: carried.length > 0 ? "ranked" : "abstained",
      });
    });
  }

  const order = new Map(raw.map((r, i) => [r.ticker, i]));
  out.sort((a, b) => (order.get(a.ticker) ?? 0) - (order.get(b.ticker) ?? 0));

  const usable = rowsRanked > 0;
  return {
    usable,
    rowsRead: raw.length,
    rowsRanked,
    rowsThinSector: rowsThin,
    pillarsAbstained,
    sectors: bySector.size,
    rows: out,
    note: usable
      ? `${rowsRanked}/${raw.length} row(s) ranked across ${bySector.size} sector(s)` +
        (rowsThin > 0 ? ` · ${rowsThin} in sectors under ${SECTOR_RELATIVE_MIN_SECTOR_ROWS} names passed through unranked (no distribution to rank against)` : "") +
        (pillarsAbstained > 0 ? ` · ${pillarsAbstained} pillar reading(s) abstained (null inputs, never guessed)` : "")
      : "no row could be ranked (every pillar abstained)",
  };
}

export function sectorRelativeSelfTest(): { allPass: boolean; passed: number; failed: number } {
  const checks: Array<[string, boolean]> = [
    ["percentile of the best of 5 names is 100", percentileRanks([1, 2, 3, 4, 5])[4] === 100],
    ["percentile of the worst of 5 names is 0", percentileRanks([1, 2, 3, 4, 5])[0] === 0],
    ["ties share the mean percentile", percentileRanks([5, 5, 5])[0] === 50 && percentileRanks([5, 5, 5])[2] === 50],
    ["a single finite value reads the neutral 50", percentileRanks([7])[0] === 50],
    ["nulls stay null", percentileRanks([1, null, 3])[1] === null],
  ];
  const passed = checks.filter(([, ok]) => ok).length;
  return { allPass: passed === checks.length, passed, failed: checks.length - passed };
}
