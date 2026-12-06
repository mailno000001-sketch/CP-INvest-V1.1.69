import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { syncGoogleTrends } from "@/lib/market-data/google-trends";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    const url = new URL(request.url);
    const days = Math.min(Math.max(Number(url.searchParams.get("days")) || 3, 1), 14);
    const latest = await db.googleTrendRow.findMany({
      orderBy: [{ dateKey: "desc" }, { rank: "asc" }],
      take: days * 20,
    });
    const dayKeys = [...new Set(latest.map((r) => r.dateKey))].slice(0, days);
    const daysPayload = dayKeys.map((dateKey) => ({
      dateKey,
      items: latest
        .filter((r) => r.dateKey === dateKey)
        .map((r) => ({ rank: r.rank, query: r.query, score: r.score }))
        .sort((a, b) => a.rank - b.rank),
    }));
    const lastDay = await db.googleTrendRow.findFirst({ orderBy: { dateKey: "desc" }, select: { dateKey: true } });
    const firstDay = await db.googleTrendRow.findFirst({ orderBy: { dateKey: "asc" }, select: { dateKey: true } });
    return NextResponse.json({
      days: daysPayload,
      latestDateKey: lastDay?.dateKey ?? null,
      firstDateKey: firstDay?.dateKey ?? null,
      note: "Google Trends' free daily India trending-searches RSS — the cheapest retail-interest leading indicator; deterministic, zero AI tokens.",
    });
  } catch (error) {
    console.error("google-trends error", error);
    return NextResponse.json({ ok: false, error: "Google Trends tracker failed" }, { status: 500 });
  }
}

export async function POST() {
  try {
    const result = await syncGoogleTrends();
    return NextResponse.json(result);
  } catch (error) {
    console.error("google-trends sync error", error);
    return NextResponse.json({ ok: false, note: `sync failed: ${(error as Error).message.slice(0, 160)}` }, { status: 500 });
  }
}
