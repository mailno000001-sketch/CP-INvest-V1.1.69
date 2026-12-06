import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { ensureResearchScheduler } from "@/lib/research/daily-engine";
import { istDateKey } from "@/lib/market-data/market-indicators";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    void ensureResearchScheduler().catch(() => {});
    const url = new URL(request.url);
    const page = Math.max(1, Number(url.searchParams.get("page") ?? 1) || 1);
    const pageSize = Math.min(100, Math.max(10, Number(url.searchParams.get("pageSize") ?? 50) || 50));
    const category = url.searchParams.get("category") ?? undefined;
    const ticker = (url.searchParams.get("ticker") ?? "").trim().toUpperCase() || undefined;
    const search = (url.searchParams.get("search") ?? "").trim() || undefined;

    const where = {
      ...(category ? { category } : {}),
      ...(ticker ? { ticker } : {}),
      ...(search
        ? {
            OR: [
              { companyName: { contains: search } },
              { ticker: { contains: search.toUpperCase() } },
              { title: { contains: search } },
            ],
          }
        : {}),
    };

    const [rows, total, todayCount, categoryCounts] = await Promise.all([
      db.announcement.findMany({
        where,
        orderBy: [{ occurredAt: "desc" }, { createdAt: "desc" }],
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      db.announcement.count({ where }),
      db.announcement.count({ where: { dateKey: istDateKey(new Date()) } }),
      db.announcement.groupBy({ by: ["category"], _count: { _all: true } }),
    ]);

    return NextResponse.json({
      rows,
      total,
      page,
      pageSize,
      todayCount,
      categoryCounts: Object.fromEntries(categoryCounts.map((c) => [c.category, c._count._all])),
    });
  } catch (error) {
    console.error("announcements error", error);
    return NextResponse.json({ ok: false, error: "Announcement feed failed" }, { status: 500 });
  }
}
