import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { syncNseShortSelling } from "@/lib/market-data/nse-short-selling";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    const url = new URL(request.url);
    const window = Math.min(Math.max(Number(url.searchParams.get("days")) || 5, 1), 30);
    const latestDay = await db.shortInterestRow.findFirst({ orderBy: { dateKey: "desc" }, select: { dateKey: true } });
    if (!latestDay) {
      return NextResponse.json({
        latestDateKey: null,
        latestRows: [],
        accumulated: [],
        note: "No short-selling rows stored yet — NSE's disclosure endpoints are datacenter-blocked; run FETCH ALL DATA from the owner's machine to fill this table.",
      });
    }
    const latestRows = await db.shortInterestRow.findMany({
      where: { dateKey: latestDay.dateKey },
      orderBy: { shortQty: "desc" },
      take: 25,
    });

    const dayKeys = (
      await db.shortInterestRow.findMany({
        orderBy: { dateKey: "desc" },
        select: { dateKey: true },
        distinct: ["dateKey"],
        take: window,
      })
    ).map((r) => r.dateKey);
    const windowRows = await db.shortInterestRow.findMany({
      where: { dateKey: { in: dayKeys } },
      orderBy: { shortQty: "desc" },
    });
    const bySymbol = new Map<string, { symbol: string; daysSeen: number; totalQty: bigint; lastValueCr: number | null }>();
    for (const r of windowRows) {
      const cur = bySymbol.get(r.symbol) ?? { symbol: r.symbol, daysSeen: 0, totalQty: BigInt(0), lastValueCr: r.shortValueCr };
      cur.daysSeen += 1;
      cur.totalQty += r.shortQty;
      if (r.dateKey === latestDay.dateKey) cur.lastValueCr = r.shortValueCr;
      bySymbol.set(r.symbol, cur);
    }
    const accumulated = [...bySymbol.values()]
      .sort((a, b) => (b.totalQty > a.totalQty ? 1 : b.totalQty < a.totalQty ? -1 : 0))
      .slice(0, 25)
      .map((s) => ({
        symbol: s.symbol,
        daysSeen: s.daysSeen,
        totalQty: s.totalQty.toString(),
        avgDailyQty: (Number(s.totalQty / BigInt(Math.max(s.daysSeen, 1)))).toString(),
        lastValueCr: s.lastValueCr,
      }));
    return NextResponse.json({
      latestDateKey: latestDay.dateKey,
      latestRows: latestRows.map((r) => ({
        symbol: r.symbol,
        shortQty: r.shortQty.toString(),
        shortValueCr: r.shortValueCr,
        pctOfEquity: r.pctOfEquity,
      })),
      accumulated,
      daysCovered: dayKeys.length,
      note: "The NSE's own daily disclosure of delivery shares sold short & outstanding — a bearish-positioning READING only (no derivatives, no intraday).",
    });
  } catch (error) {
    console.error("short-interest error", error);
    return NextResponse.json({ ok: false, error: "Short-interest tracker failed" }, { status: 500 });
  }
}

export async function POST() {
  try {
    const result = await syncNseShortSelling(3);
    return NextResponse.json(result);
  } catch (error) {
    console.error("short-interest sync error", error);
    return NextResponse.json({ ok: false, note: `sync failed: ${(error as Error).message.slice(0, 160)}` }, { status: 500 });
  }
}
