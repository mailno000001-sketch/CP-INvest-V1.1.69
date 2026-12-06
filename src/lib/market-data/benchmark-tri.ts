import { Prisma } from "@prisma/client";
import { db } from "../db";
import { withSqliteBusyRetry } from "../sqlite-busy-retry";

export const BENCHMARK_TRI_SYMBOL = "NIFTY_50_TRI";

export const BENCHMARK_TRI_DISPLAY = "NIFTY 50 TRI (NIFTYBEES adj-close proxy)";

export const BENCHMARK_TRI_PROXY_TICKER = "NIFTYBEES";

export const BENCHMARK_TRI_SOURCE = "niftybees-adjclose-proxy";

export const BENCHMARK_TRI_CAVEAT =
  "TRI = the stored NIFTYBEES dividend-adjusted closes (the free honest proxy for NIFTY 50 total return); the ~0.05-0.15%/yr ETF cost drag understates the true TRI, so any excess vs this series is marginally overstated, never hidden";

const CHUNK_SIZE = 60;

export interface BenchmarkTriResult {
  ok: boolean;

  rowsWritten: number;

  skippedNoAdjClose: number;

  rowsStored: number;

  firstDate: string | null;
  lastDate: string | null;
  note?: string;
}

export interface BenchmarkTriStatus {
  points: number;
  firstDate: string | null;
  lastDate: string | null;

  source: string | null;

  proxyAdjClosePoints: number;
}

export async function materializeBenchmarkTri(): Promise<BenchmarkTriResult> {
  try {
    const points = await db.stockPricePoint.findMany({
      where: { ticker: BENCHMARK_TRI_PROXY_TICKER, adjustedClose: { not: null } },
      orderBy: { dateKey: "asc" },
      select: { dateKey: true, adjustedClose: true },
    });
    if (!points.length) {
      return {
        ok: false,
        rowsWritten: 0,
        skippedNoAdjClose: 0,
        rowsStored: 0,
        firstDate: null,
        lastDate: null,
        note: "no NIFTYBEES adjusted closes stored yet — run FETCH ALL DATA (the history stage backfills the benchmark first)",
      };
    }

    const rows: Array<{ dateKey: string; value: number }> = [];
    let skipped = 0;
    const byDate = new Map<string, number>();
    for (const p of points) {
      const level = p.adjustedClose;
      if (typeof level !== "number" || !Number.isFinite(level) || level <= 0) {
        skipped++;
        continue;
      }
      if (!/^\d{4}-\d{2}-\d{2}$/.test(p.dateKey)) {
        skipped++;
        continue;
      }

      byDate.set(p.dateKey, level);
    }
    for (const [dateKey, value] of byDate) rows.push({ dateKey, value });
    rows.sort((a, b) => (a.dateKey < b.dateKey ? -1 : a.dateKey > b.dateKey ? 1 : 0));
    if (!rows.length) {
      return {
        ok: false,
        rowsWritten: 0,
        skippedNoAdjClose: skipped,
        rowsStored: 0,
        firstDate: null,
        lastDate: null,
        note: "no valid NIFTYBEES adjusted-close levels stored",
      };
    }

    const now = new Date();
    let written = 0;
    for (let i = 0; i < rows.length; i += CHUNK_SIZE) {
      const chunk = rows.slice(i, i + CHUNK_SIZE);
      const values: Array<ReturnType<typeof Prisma.sql>> = [];
      for (const r of chunk) {
        values.push(
          Prisma.sql`(lower(hex(randomblob(16))), ${BENCHMARK_TRI_SYMBOL}, ${r.dateKey}, ${r.value}, ${true}, ${BENCHMARK_TRI_SOURCE}, ${now})`,
        );
      }

      const res = await withSqliteBusyRetry(() => db.$executeRaw`
        INSERT INTO BenchmarkRow (id, symbol, dateKey, close, isTri, source, createdAt)
        VALUES ${Prisma.join(values)}
        ON CONFLICT(symbol, dateKey) DO UPDATE SET
          close = excluded.close,
          isTri = excluded.isTri,
          source = excluded.source
        WHERE BenchmarkRow.close != excluded.close`);
      written += res;
    }
    const status = await getBenchmarkTriStatus();
    console.log(
      `[benchmark-tri] ${BENCHMARK_TRI_SYMBOL}: ${rows.length} adjusted-close level(s) materialized from ${BENCHMARK_TRI_PROXY_TICKER}, ${written} new/revised — stored ${status.points} point(s) ${status.firstDate ?? "?"} → ${status.lastDate ?? "?"}${skipped ? ` (${skipped} junk skipped)` : ""}`,
    );
    return {
      ok: true,
      rowsWritten: written,
      skippedNoAdjClose: skipped,
      rowsStored: status.points,
      firstDate: status.firstDate,
      lastDate: status.lastDate,
    };
  } catch (err) {
    const note = (err as Error).message?.slice(0, 160) ?? "unknown error";
    console.warn("[benchmark-tri] materialization failed:", note);
    return { ok: false, rowsWritten: 0, skippedNoAdjClose: 0, rowsStored: 0, firstDate: null, lastDate: null, note };
  }
}

export async function getBenchmarkTriStatus(): Promise<BenchmarkTriStatus> {
  try {
    const [points, first, last, proxyAdj] = await Promise.all([
      db.benchmarkRow.count({ where: { symbol: BENCHMARK_TRI_SYMBOL } }),
      db.benchmarkRow.findFirst({
        where: { symbol: BENCHMARK_TRI_SYMBOL },
        orderBy: { dateKey: "asc" },
        select: { dateKey: true },
      }),
      db.benchmarkRow.findFirst({
        where: { symbol: BENCHMARK_TRI_SYMBOL },
        orderBy: { dateKey: "desc" },
        select: { dateKey: true, source: true },
      }),
      db.stockPricePoint.count({
        where: { ticker: BENCHMARK_TRI_PROXY_TICKER, adjustedClose: { not: null } },
      }),
    ]);
    return {
      points,
      firstDate: first?.dateKey ?? null,
      lastDate: last?.dateKey ?? null,
      source: last?.source ?? null,
      proxyAdjClosePoints: proxyAdj,
    };
  } catch {
    return { points: 0, firstDate: null, lastDate: null, source: null, proxyAdjClosePoints: 0 };
  }
}

export async function triNearestLevelOnOrBefore(
  dateKey: string,
  symbol: string = BENCHMARK_TRI_SYMBOL,
): Promise<{ dateKey: string; close: number } | null> {
  try {
    const row = await db.benchmarkRow.findFirst({
      where: { symbol, dateKey: { lte: dateKey } },
      orderBy: { dateKey: "desc" },
      select: { dateKey: true, close: true },
    });
    if (!row || typeof row.close !== "number" || !Number.isFinite(row.close) || row.close <= 0) return null;
    return { dateKey: row.dateKey, close: row.close };
  } catch {
    return null;
  }
}
