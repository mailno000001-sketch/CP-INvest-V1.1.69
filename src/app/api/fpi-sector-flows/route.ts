import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { sweepFpiSectorFlows } from "@/lib/market-data/fpi-sector-flows";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const total = await db.fpiSectorFlowDay.count();
    const latest = total
      ? await db.fpiSectorFlowDay.findFirst({ orderBy: { dateKey: "desc" }, select: { dateKey: true } })
      : null;
    const latestKey = latest?.dateKey ?? null;

    const latestRows = latestKey
      ? await db.fpiSectorFlowDay.findMany({ where: { dateKey: latestKey }, orderBy: { sector: "asc" } })
      : [];

    const prevKeys = latestKey
      ? (
          await db.fpiSectorFlowDay.findMany({
            where: { dateKey: { lt: latestKey } },
            select: { dateKey: true },
            distinct: ["dateKey"],
            orderBy: { dateKey: "desc" },
            take: 2,
          })
        ).map((r) => r.dateKey)
      : [];
    const prevMap = new Map<string, number>();
    if (prevKeys.length) {
      const prevRows = await db.fpiSectorFlowDay.findMany({
        where: { dateKey: { in: prevKeys } },
        select: { dateKey: true, sector: true, equityNetCr: true },
      });
      for (const r of prevRows) prevMap.set(`${r.dateKey}|${r.sector}`, r.equityNetCr ?? 0);
    }
    const sectors = latestRows
      .map((r) => {
        const prev1 = prevKeys[0] ? prevMap.get(`${prevKeys[0]}|${r.sector}`) ?? null : null;
        const prev2 = prevKeys[1] ? prevMap.get(`${prevKeys[1]}|${r.sector}`) ?? null : null;
        return {
          sector: r.sector,
          netCr: r.equityNetCr,
          aucCr: r.aucEquityCr,
          prevNetCr: prev1,
          prev2NetCr: prev2,
          updatedAt: r.updatedAt.toISOString(),
        };
      })
      .sort((a, b) => Math.abs(b.netCr ?? 0) - Math.abs(a.netCr ?? 0));
    return NextResponse.json({
      ok: true,
      coverage: {
        rowsStored: total,
        latestDateKey: latestKey,
        prevDateKeys: prevKeys,
      },
      sectors,
    });
  } catch (err) {
    console.error("[fpi-sector-flows] read failed:", (err as Error).message?.slice(0, 160));
    return NextResponse.json(
      { ok: false, sectors: [], coverage: { rowsStored: 0, latestDateKey: null, prevDateKeys: [] }, note: (err as Error).message?.slice(0, 160) ?? "read failed" },
      { status: 500 },
    );
  }
}

export async function POST() {
  try {
    const result = await sweepFpiSectorFlows();
    return NextResponse.json({ ok: result.ok, result });
  } catch (err) {
    console.error("[fpi-sector-flows] sweep failed:", (err as Error).message?.slice(0, 160));
    return NextResponse.json(
      { ok: false, note: (err as Error).message?.slice(0, 160) ?? "sweep failed" },
      { status: 500 },
    );
  }
}
