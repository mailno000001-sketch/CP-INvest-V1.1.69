import { Prisma } from "@prisma/client";
import { db } from "../db";
import { withSqliteBusyRetry } from "../sqlite-busy-retry";
import { getChart } from "./yahoo";

export const BENCHMARK_INDEX_NAME = "NIFTY_50";

export const BENCHMARK_SYMBOL = "^NSEI";

export const BENCHMARK_RANGE = "5y" as const;

export const BENCHMARK_SOURCE = "yahoo-chart";

const CHUNK_SIZE = 60;

export function istDateKeyFromChartIso(iso: string): string | null {
  const parsed = Date.parse(iso);
  if (Number.isNaN(parsed)) return null;
  const ist = new Date(parsed + (5 * 60 + 30) * 60 * 1000);
  const y = ist.getUTCFullYear();
  if (y < 1990 || y > 2100) return null;
  const mo = String(ist.getUTCMonth() + 1).padStart(2, "0");
  const day = String(ist.getUTCDate()).padStart(2, "0");
  return `${y}-${mo}-${day}`;
}

export interface BenchmarkFetchResult {
  ok: boolean;

  pointsWritten: number;

  pointsStored: number;

  firstDate: string | null;
  lastDate: string | null;
  note?: string;
}

export interface BenchmarkStatus {
  points: number;
  firstDate: string | null;
  lastDate: string | null;

  source: string | null;
}

export async function fetchBenchmarkIndex(): Promise<BenchmarkFetchResult> {
  try {
    const points = await getChart(BENCHMARK_SYMBOL, BENCHMARK_RANGE, "1d");
    if (!points.length) {
      return { ok: false, pointsWritten: 0, pointsStored: 0, firstDate: null, lastDate: null, note: "Yahoo chart returned no NIFTY 50 bars" };
    }

    const rows: Array<{ dateKey: string; value: number }> = [];
    for (const p of points) {
      if (typeof p.close !== "number" || !Number.isFinite(p.close) || p.close <= 0) continue;
      const dateKey = istDateKeyFromChartIso(p.date);
      if (!dateKey) continue;
      rows.push({ dateKey, value: p.close });
    }
    if (!rows.length) {
      return { ok: false, pointsWritten: 0, pointsStored: 0, firstDate: null, lastDate: null, note: "no valid NIFTY 50 levels in the chart response" };
    }

    const byDate = new Map<string, number>();
    for (const r of rows) byDate.set(r.dateKey, r.value);
    const clean = [...byDate.entries()].map(([dateKey, value]) => ({ dateKey, value }));
    clean.sort((a, b) => (a.dateKey < b.dateKey ? -1 : a.dateKey > b.dateKey ? 1 : 0));

    const now = new Date();
    let written = 0;
    for (let i = 0; i < clean.length; i += CHUNK_SIZE) {
      const chunk = clean.slice(i, i + CHUNK_SIZE);
      const values: Array<ReturnType<typeof Prisma.sql>> = [];
      for (const r of chunk) {
        values.push(
          Prisma.sql`(lower(hex(randomblob(16))), ${BENCHMARK_INDEX_NAME}, ${r.dateKey}, ${r.value}, ${BENCHMARK_SOURCE}, ${now})`,
        );
      }

      const res = await withSqliteBusyRetry(() => db.$executeRaw`
        INSERT INTO MarketIndicatorPoint (id, name, dateKey, value, source, createdAt)
        VALUES ${Prisma.join(values)}
        ON CONFLICT(name, dateKey) DO UPDATE SET
          value = excluded.value,
          source = excluded.source
        WHERE MarketIndicatorPoint.value != excluded.value`);
      written += res;
    }
    const status = await getBenchmarkStatus();
    console.log(
      `[benchmark-index] NIFTY_50 ${BENCHMARK_SYMBOL}: ${clean.length} daily level(s) served, ${written} new/revised — stored ${status.points} point(s) ${status.firstDate ?? "?"} → ${status.lastDate ?? "?"}`,
    );
    return {
      ok: true,
      pointsWritten: written,
      pointsStored: status.points,
      firstDate: status.firstDate,
      lastDate: status.lastDate,
    };
  } catch (err) {
    const note = (err as Error).message?.slice(0, 160) ?? "unknown error";
    console.warn("[benchmark-index] NIFTY 50 fetch failed:", note);
    return { ok: false, pointsWritten: 0, pointsStored: 0, firstDate: null, lastDate: null, note };
  }
}

export async function getBenchmarkStatus(): Promise<BenchmarkStatus> {
  try {
    const [points, first, last] = await Promise.all([
      db.marketIndicatorPoint.count({ where: { name: BENCHMARK_INDEX_NAME } }),
      db.marketIndicatorPoint.findFirst({
        where: { name: BENCHMARK_INDEX_NAME },
        orderBy: { dateKey: "asc" },
        select: { dateKey: true },
      }),
      db.marketIndicatorPoint.findFirst({
        where: { name: BENCHMARK_INDEX_NAME },
        orderBy: { dateKey: "desc" },
        select: { dateKey: true, source: true },
      }),
    ]);
    return {
      points,
      firstDate: first?.dateKey ?? null,
      lastDate: last?.dateKey ?? null,
      source: last?.source ?? null,
    };
  } catch {
    return { points: 0, firstDate: null, lastDate: null, source: null };
  }
}
