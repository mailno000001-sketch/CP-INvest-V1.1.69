import { NextResponse } from "next/server";
import { trackerSweepPost } from "@/lib/api-helpers";
import {
  getInsiderState,
  sweepInsiderTrades,
  getInsiderSchedule,
  INSIDER_SWEEP_MIN_INTERVAL_MS,
  INSIDER_WINDOW_DAYS,
  type InsiderQuery,
  type InsiderTradeRow,
} from "@/lib/market-data/insider-tracker";
import { BACKFILL_STORE_KEYS, pendingHistoryBuckets } from "@/lib/market-data/history-backfill";

import { gradeInsiderTrades, type InsiderTradeGrade } from "@/lib/engine/insider-signal-quality";

export const dynamic = "force-dynamic";

function withInsiderGrades(trades: InsiderTradeRow[]): {
  trades: Array<InsiderTradeRow & { grade?: InsiderTradeGrade["grade"]; gradeWeight?: number; gradeReasons?: string[] }>;
  quality: Array<{ ticker: string | null; companyName: string; netQualityScore: number | null; summary: string }>;
} {
  const groups = new Map<string, InsiderTradeRow[]>();
  for (const t of trades) {
    const key = t.ticker ?? `#unresolved:${t.companyName}`;
    const arr = groups.get(key) ?? [];
    arr.push(t);
    groups.set(key, arr);
  }
  const gradeById = new Map<string, InsiderTradeGrade>();
  const quality: Array<{ ticker: string | null; companyName: string; netQualityScore: number | null; summary: string }> = [];
  for (const rows of groups.values()) {

    const mcap = rows.find((r) => r.marketCapCr != null && r.marketCapCr > 0)?.marketCapCr ?? null;
    const graded = gradeInsiderTrades(
      rows.map((r) => ({ person: r.person, type: r.type, valueCr: r.valueCr, occurredAt: r.occurredAt })),
      { mcapCr: mcap },
    );
    if (!graded) continue;
    rows.forEach((r, i) => {
      if (graded.graded[i]) gradeById.set(r.id, graded.graded[i]);
    });
    quality.push({
      ticker: rows[0].ticker,
      companyName: rows[0].companyName,
      netQualityScore: graded.netQualityScore,
      summary: graded.summary,
    });
  }
  return {
    trades: trades.map((t) => {
      const g = gradeById.get(t.id);
      return g ? { ...t, grade: g.grade, gradeWeight: g.weight, gradeReasons: g.reasons } : t;
    }),
    quality,
  };
}

export async function GET(request: Request) {
  try {
    const url = new URL(request.url);
    const daysRaw = Number(url.searchParams.get("days") ?? 90) || 90;
    const days = Math.min(1095, Math.max(1, daysRaw));
    const ticker = (url.searchParams.get("ticker") ?? "").trim().toUpperCase() || null;
    const typeRaw = (url.searchParams.get("type") ?? "").trim().toUpperCase();
    const type = typeRaw === "BUY" || typeRaw === "SELL" ? typeRaw : null;
    const search = (url.searchParams.get("search") ?? "").trim() || null;
    const sortRaw = (url.searchParams.get("sort") ?? "date").trim();
    const sort: InsiderQuery["sort"] = sortRaw === "value" ? "value" : "date";
    const limit = Math.min(500, Math.max(20, Number(url.searchParams.get("limit") ?? 250) || 250));

    const query: InsiderQuery = { days, ticker, type, search, sort, limit };
    const state = await getInsiderState(query);

    const graded = withInsiderGrades(state.trades);

    return NextResponse.json({
      trades: graded.trades,
      quality: graded.quality,
      stats: state.stats,
      netScores: state.netScores,
      lastSweepAt: state.lastSweepAt,
      sweepStale: state.sweepStale,
      sweepMinIntervalMs: INSIDER_SWEEP_MIN_INTERVAL_MS,
      schedule: getInsiderSchedule(),
      backfill: state.backfill,
    });
  } catch (error) {
    console.error("insider error", error);
    return NextResponse.json({ ok: false, error: "Insider tracker failed" }, { status: 500 });
  }
}

export async function POST(request: Request) {

  return trackerSweepPost(request, {
    tag: "insider",
    getSchedule: getInsiderSchedule,
    sweep: (opts) => sweepInsiderTrades({ force: opts.force, backfill: opts.backfill }),
    failedLabel: "Insider sweep failed",
    backfillMonths: async () => (await pendingHistoryBuckets(BACKFILL_STORE_KEYS.insider, INSIDER_WINDOW_DAYS)).length,
  });
}
