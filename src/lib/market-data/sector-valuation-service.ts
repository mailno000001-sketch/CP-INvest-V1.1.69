import { db } from "@/lib/db";
import { canonicalSector } from "@/lib/engine/industry";
import { roundTo } from "@/lib/engine/math";
import {
  computeSectorValuation,
  type SectorValuationInput,
} from "@/lib/engine/sector-valuation";

export function isIllustrativeSeed(dataProvenance: unknown): boolean {
  if (dataProvenance == null || typeof dataProvenance !== "object") return false;
  const confidence = (dataProvenance as { confidence?: unknown }).confidence;
  return confidence === "illustrative";
}

export interface SectorValuationComputeStats {

  fyRowsRead: number;

  illustrativeFyRowsSkipped: number;

  sectors: number;

  rowsWritten: number;
}

const UPSERT_CHUNK = 100;

export async function computeAndStoreSectorValuations(): Promise<SectorValuationComputeStats> {
  const fyRows = await db.financialYear.findMany({
    select: {
      year: true,
      histPe: true,
      histPb: true,
      company: { select: { sector: true, dataProvenance: true } },
    },
  });

  const inputs: SectorValuationInput[] = [];
  let illustrativeSkipped = 0;
  for (const f of fyRows) {
    if (isIllustrativeSeed(f.company.dataProvenance)) {
      illustrativeSkipped++;
      continue;
    }

    const sector = canonicalSector(f.company.sector).trim();
    if (sector.length === 0) continue;
    inputs.push({ sector, fy: f.year, histPe: f.histPe, histPb: f.histPb });
  }

  const computed = computeSectorValuation(inputs);
  const persistable = computed.filter((r) => r.companies > 0);

  for (let i = 0; i < persistable.length; i += UPSERT_CHUNK) {
    const chunk = persistable.slice(i, i + UPSERT_CHUNK);
    await db.$transaction(
      chunk.map((r) =>
        db.sectorValuationYear.upsert({
          where: { sector_fy: { sector: r.sector, fy: r.fy } },
          create: {
            sector: r.sector,
            fy: r.fy,
            medianPe: roundTo(r.medianPe, 2),
            medianPb: roundTo(r.medianPb, 2),
            companies: r.companies,
          },
          update: {
            medianPe: roundTo(r.medianPe, 2),
            medianPb: roundTo(r.medianPb, 2),
            companies: r.companies,
          },
        }),
      ),
    );
  }

  return {
    fyRowsRead: fyRows.length,
    illustrativeFyRowsSkipped: illustrativeSkipped,
    sectors: new Set(persistable.map((r) => r.sector)).size,
    rowsWritten: persistable.length,
  };
}

export interface SectorValuationApiRow {
  sector: string;
  medianPe: number | null;
  medianPb: number | null;
  companies: number;
}

export async function getSectorValuation(fy?: number | null): Promise<{
  fy: number | null;
  rows: SectorValuationApiRow[];
}> {

  if (fy != null) {
    if (!Number.isInteger(fy)) return { fy: null, rows: [] };
    const rows = await db.sectorValuationYear.findMany({
      where: { fy, companies: { gt: 0 } },
      orderBy: { sector: "asc" },
    });
    if (rows.length === 0) return { fy: null, rows: [] };
    return {
      fy,
      rows: rows.map((r) => ({ sector: r.sector, medianPe: r.medianPe, medianPb: r.medianPb, companies: r.companies })),
    };
  }

  const latest = await db.sectorValuationYear.aggregate({
    _max: { fy: true },
    where: { companies: { gt: 0 } },
  });
  const maxFy = latest._max.fy;
  if (maxFy == null) return { fy: null, rows: [] };

  const rows = await db.sectorValuationYear.findMany({
    where: { fy: maxFy, companies: { gt: 0 } },
    orderBy: { sector: "asc" },
  });
  return {
    fy: maxFy,
    rows: rows.map((r) => ({ sector: r.sector, medianPe: r.medianPe, medianPb: r.medianPb, companies: r.companies })),
  };
}
