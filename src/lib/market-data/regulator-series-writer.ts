import { db } from "@/lib/db";

export interface RegulatorSeriesRow {
  regulator: string;
  metricKey: string;
  periodLabel: string;
  value: number;
  unit: string;
  band: [number, number];
  sourceUrl?: string | null;
  sourceName: string;
  note?: string | null;
}

export interface SeriesRowVerdict {
  ok: boolean;
  reason?: string;
}

export function validateRegulatorSeriesRow(row: RegulatorSeriesRow): SeriesRowVerdict {
  if (!row.regulator || !row.regulator.trim()) return { ok: false, reason: "empty regulator" };
  if (!row.metricKey || !row.metricKey.trim()) return { ok: false, reason: "empty metricKey" };
  if (!row.unit || !row.unit.trim()) return { ok: false, reason: "empty unit" };
  if (!row.sourceName || !row.sourceName.trim()) return { ok: false, reason: "empty sourceName" };
  if (!row.periodLabel || !row.periodLabel.trim()) return { ok: false, reason: "empty periodLabel" };
  if (row.periodLabel.length > 24) return { ok: false, reason: `periodLabel too long (${row.periodLabel.length} > 24 chars)` };
  if (!Number.isFinite(row.value)) return { ok: false, reason: `non-finite value for ${row.metricKey}` };
  const [min, max] = row.band;
  if (!Number.isFinite(min) || !Number.isFinite(max) || min >= max) {
    return { ok: false, reason: `invalid band [${min}, ${max}] for ${row.metricKey}` };
  }
  if (row.value < min || row.value > max) {
    return { ok: false, reason: `value ${row.value} outside sanity band [${min}, ${max}] for ${row.metricKey}` };
  }
  return { ok: true };
}

export interface UpsertSeriesResult {
  written: number;
  rejected: Array<{ metricKey: string; periodLabel: string; reason: string }>;
}

export async function upsertRegulatorSeries(rows: RegulatorSeriesRow[]): Promise<UpsertSeriesResult> {
  const rejected: UpsertSeriesResult["rejected"] = [];
  let written = 0;
  for (const row of rows) {
    const v = validateRegulatorSeriesRow(row);
    if (!v.ok) {
      rejected.push({ metricKey: row.metricKey, periodLabel: row.periodLabel, reason: v.reason ?? "unspecified" });
      continue;
    }
    await db.regulatorDataPoint.upsert({
      where: {
        regulator_metricKey_periodLabel: {
          regulator: row.regulator,
          metricKey: row.metricKey,
          periodLabel: row.periodLabel,
        },
      },
      create: {
        regulator: row.regulator,
        metricKey: row.metricKey,
        periodLabel: row.periodLabel,
        value: row.value,
        unit: row.unit,
        sourceUrl: row.sourceUrl ?? null,
        sourceName: row.sourceName,
        note: row.note ?? null,
      },
      update: {
        value: row.value,
        unit: row.unit,
        sourceUrl: row.sourceUrl ?? null,
        sourceName: row.sourceName,
        note: row.note ?? null,
      },
    });
    written += 1;
  }
  return { written, rejected };
}
