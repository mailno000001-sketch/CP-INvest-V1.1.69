import { db } from "@/lib/db";
import type { TableData } from "./screener";
import { periodColumns, rowMap, pick, at } from "./live-fundamentals";
import type { QuarterlyPeadInputs } from "@/lib/engine/pead";

export function fyAndQuarterFor(month: number, year: number): { fy: number; quarter: number } {
  if (month >= 4 && month <= 6) return { fy: year + 1, quarter: 1 };
  if (month >= 7 && month <= 9) return { fy: year + 1, quarter: 2 };
  if (month >= 10 && month <= 12) return { fy: year + 1, quarter: 3 };
  return { fy: year, quarter: 4 };
}

export function periodEndKeyFor(month: number, year: number): string {
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return `${year}-${String(month).padStart(2, "0")}-${String(lastDay).padStart(2, "0")}`;
}

export interface ParsedQuarterly {

  fy: number;

  quarter: number;

  periodLabel: string;

  periodEndKey: string;

  revenueCr: number | null;

  patCr: number | null;

  opmPct: number | null;

  eps: number | null;
}

export function parseQuarterlyResults(quarterly: TableData): ParsedQuarterly[] {
  const out: ParsedQuarterly[] = [];
  const map = rowMap(quarterly);
  const sales = pick(map, "Sales", "Revenue");
  const pat = pick(map, "Net Profit");
  const opm = pick(map, "OPM %", "OPM");
  const eps = pick(map, "EPS in Rs", "EPS");
  for (const col of periodColumns(quarterly.headers)) {
    const { fy, quarter } = fyAndQuarterFor(col.month, col.year);
    out.push({
      fy,
      quarter,
      periodLabel: quarterly.headers[col.index]?.trim() ?? "",
      periodEndKey: periodEndKeyFor(col.month, col.year),
      revenueCr: at(sales, col),
      patCr: at(pat, col),
      opmPct: at(opm, col),
      eps: at(eps, col),
    });
  }
  return out;
}

export interface QuarterlyPersistResult {
  ok: boolean;

  written: number;

  updated: number;

  unchanged: number;
}

export async function persistQuarterlyResults(
  ticker: string,
  rows: ParsedQuarterly[],
): Promise<QuarterlyPersistResult> {
  const out: QuarterlyPersistResult = { ok: true, written: 0, updated: 0, unchanged: 0 };
  if (!rows.length) return out;
  try {
    const t = ticker.trim().toUpperCase();
    const existing = await db.quarterlyResult.findMany({ where: { ticker: t } });
    const byKey = new Map(existing.map((r) => [r.periodEndKey, r]));

    for (const q of rows) {
      const prior = byKey.get(q.periodEndKey);
      const data: Record<string, unknown> = {};
      if (
        q.revenueCr != null &&
        (prior?.revenueCr == null || Math.abs(q.revenueCr - prior.revenueCr) > 0.005)
      ) {
        data.revenueCr = q.revenueCr;
      }
      if (q.patCr != null && (prior?.patCr == null || Math.abs(q.patCr - prior.patCr) > 0.005)) {
        data.patCr = q.patCr;
      }
      if (
        q.opmPct != null &&
        (prior?.opmPct == null || Math.abs(q.opmPct - prior.opmPct) > 0.005)
      ) {
        data.opmPct = q.opmPct;
      }
      if (q.eps != null && (prior?.eps == null || Math.abs(q.eps - prior.eps) > 0.005)) {
        data.eps = q.eps;
      }

      if (!prior) {
        await db.quarterlyResult.upsert({
          where: { ticker_periodEndKey: { ticker: t, periodEndKey: q.periodEndKey } },
          create: {
            ticker: t,
            fy: q.fy,
            quarter: q.quarter,
            periodLabel: q.periodLabel,
            periodEndKey: q.periodEndKey,
            revenueCr: q.revenueCr,
            patCr: q.patCr,
            opmPct: q.opmPct,
            eps: q.eps,
          },
          update: {},
        });
        out.written++;
      } else if (Object.keys(data).length > 0) {
        await db.quarterlyResult.update({ where: { id: prior.id }, data });
        out.updated++;
      } else {
        out.unchanged++;
      }
    }
    if (out.written || out.updated) {
      console.log(
        `[quarterly-results] ${t}: ${out.written} written, ${out.updated} updated (screener QUARTERS table)`,
      );
    }
  } catch (err) {
    console.warn(
      `[quarterly-results] persist failed for ${ticker} (non-fatal):`,
      (err as Error).message?.slice(0, 120),
    );
    return { ...out, ok: false };
  }
  return out;
}

export async function getQuarterlyPeadInputs(ticker: string): Promise<QuarterlyPeadInputs | null> {
  try {
    const t = ticker.trim().toUpperCase();
    const rows = await db.quarterlyResult.findMany({
      where: { ticker: t },
      orderBy: { periodEndKey: "asc" },
    });
    if (!rows.length) return null;
    const earliest = rows[0]!.periodEndKey;
    const latest = rows[rows.length - 1]!.periodEndKey;
    const sinceKey = new Date(Date.parse(earliest) - 14 * 86_400_000).toISOString().slice(0, 10);
    const closeRows = await db.stockPricePoint.findMany({
      where: { ticker: t, dateKey: { gte: sinceKey, lte: latest } },
      select: { dateKey: true, close: true },
      orderBy: { dateKey: "asc" },
    });
    return {
      quarters: rows.map((r) => ({
        fy: r.fy,
        quarter: r.quarter,
        periodLabel: r.periodLabel,
        periodEndKey: r.periodEndKey,
        revenueCr: r.revenueCr,
        patCr: r.patCr,
        opmPct: r.opmPct,
        eps: r.eps,

        announcementDate: r.announcementDate ? r.announcementDate.toISOString().slice(0, 10) : null,
      })),
      closes: closeRows
        .filter((c) => typeof c.close === "number" && Number.isFinite(c.close) && c.close > 0)
        .map((c) => ({ dateKey: c.dateKey, close: c.close })),
    };
  } catch (err) {
    console.warn(
      `[quarterly-results] PEAD inputs load failed for ${ticker} (non-fatal):`,
      (err as Error).message?.slice(0, 120),
    );
    return null;
  }
}
