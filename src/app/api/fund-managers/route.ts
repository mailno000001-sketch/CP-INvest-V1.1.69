import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { sweepFundManagerEvents, getFundManagerSchedule } from "@/lib/market-data/fund-manager-tracker";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    const url = new URL(request.url);
    const fundId = (url.searchParams.get("fundId") ?? "").trim() || null;
    const limit = Math.min(500, Math.max(10, Number(url.searchParams.get("limit") ?? 200) || 200));
    const events = await db.fundManagerEvent.findMany({
      where: fundId ? { fundId } : undefined,
      orderBy: [{ effectiveDateKey: "desc" }, { createdAt: "desc" }],
      take: limit,
    });
    const [funds, joined, left, firstSeen] = await Promise.all([
      db.mutualFund.count(),
      db.fundManagerEvent.count({ where: { eventType: "JOINED" } }),
      db.fundManagerEvent.count({ where: { eventType: "LEFT" } }),
      db.fundManagerEvent.count({ where: { eventType: "FIRST_SEEN" } }),
    ]);
    return NextResponse.json({
      events,
      stats: { funds, events: events.length, joined, left, firstSeen },
      schedule: getFundManagerSchedule(),
    });
  } catch (error) {
    console.error("fund-managers error", error);
    return NextResponse.json({ ok: false, error: "Fund manager tracker failed" }, { status: 500 });
  }
}

export async function POST() {
  try {
    void sweepFundManagerEvents().catch((e: unknown) => {
      console.error("[fund-managers] background diff failed:", (e as Error)?.message);
    });
    return NextResponse.json({ ok: true, started: true, schedule: getFundManagerSchedule() });
  } catch (error) {
    console.error("fund-managers sweep error", error);
    return NextResponse.json({ ok: false, error: "Fund manager diff failed to start" }, { status: 500 });
  }
}
