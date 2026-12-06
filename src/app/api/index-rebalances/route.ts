import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { sweepIndexRebalances, getIndexRebalanceSchedule } from "@/lib/market-data/index-rebalance-tracker";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    const url = new URL(request.url);
    const indexName = (url.searchParams.get("indexName") ?? "").trim() || null;
    const limit = Math.min(500, Math.max(10, Number(url.searchParams.get("limit") ?? 250) || 250));
    const events = await db.indexRebalanceEvent.findMany({
      where: indexName ? { indexName } : undefined,
      orderBy: [{ effectiveDateKey: "desc" }, { createdAt: "desc" }],
      take: limit,
    });
    const [groups, added, removed] = await Promise.all([
      db.indexRebalanceEvent.groupBy({ by: ["indexName"], _count: { _all: true } }),
      db.indexRebalanceEvent.count({ where: { eventName: "ADDED" } }),
      db.indexRebalanceEvent.count({ where: { eventName: "REMOVED" } }),
    ]);
    return NextResponse.json({
      events,
      stats: {
        indexes: groups.length,
        events: groups.reduce((s, r) => s + r._count._all, 0),
        added,
        removed,
      },
      schedule: getIndexRebalanceSchedule(),
    });
  } catch (error) {
    console.error("index-rebalances error", error);
    return NextResponse.json({ ok: false, error: "Index rebalance tracker failed" }, { status: 500 });
  }
}

export async function POST() {
  try {
    void sweepIndexRebalances().catch((e: unknown) => {
      console.error("[index-rebalances] background diff failed:", (e as Error)?.message);
    });
    return NextResponse.json({ ok: true, started: true, schedule: getIndexRebalanceSchedule() });
  } catch (error) {
    console.error("index-rebalances sweep error", error);
    return NextResponse.json({ ok: false, error: "Index rebalance diff failed to start" }, { status: 500 });
  }
}
