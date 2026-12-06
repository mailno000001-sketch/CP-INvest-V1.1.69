import { median } from "./math";

export interface SectorValuationInput {
  sector: string;

  fy: number;

  histPe: number | null;

  histPb: number | null;
}

export interface SectorValuationRow {
  sector: string;
  fy: number;
  medianPe: number | null;
  medianPb: number | null;

  companies: number;
}

export const SECTOR_VALUATION_THIN_SAMPLE = 5;

export function isThinSample(companies: number): boolean {
  return companies > 0 && companies < SECTOR_VALUATION_THIN_SAMPLE;
}

interface Group {
  sector: string;
  fy: number;
  pes: number[];
  pbs: number[];
  companies: number;
}

export function computeSectorValuation(rows: readonly SectorValuationInput[]): SectorValuationRow[] {

  const groups = new Map<string, Map<number, Group>>();

  for (const r of rows) {
    if (r.sector.length === 0) continue;
    if (!Number.isInteger(r.fy)) continue;

    const pe = r.histPe != null && Number.isFinite(r.histPe) ? r.histPe : null;
    const pb = r.histPb != null && Number.isFinite(r.histPb) ? r.histPb : null;

    let byFy = groups.get(r.sector);
    if (!byFy) {
      byFy = new Map();
      groups.set(r.sector, byFy);
    }
    let g = byFy.get(r.fy);
    if (!g) {
      g = { sector: r.sector, fy: r.fy, pes: [], pbs: [], companies: 0 };
      byFy.set(r.fy, g);
    }
    if (pe !== null) g.pes.push(pe);
    if (pb !== null) g.pbs.push(pb);
    if (pe !== null || pb !== null) g.companies++;
  }

  const out: SectorValuationRow[] = [];
  for (const byFy of groups.values()) {
    for (const g of byFy.values()) {
      out.push({
        sector: g.sector,
        fy: g.fy,
        medianPe: median(g.pes),
        medianPb: median(g.pbs),
        companies: g.companies,
      });
    }
  }

  out.sort((a, b) => (a.sector === b.sector ? a.fy - b.fy : a.sector < b.sector ? -1 : 1));
  return out;
}
