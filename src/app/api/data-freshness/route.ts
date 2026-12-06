import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { sourceInfo } from "@/lib/market-data/source-registry";

export const dynamic = "force-dynamic";

export interface DataFreshnessSource {
  sourceId: string;
  entityKind: string;
  label: string;
  site: string;
  entities: number;
  completeEntities: number;
  failingFlags: number;
  evictions: number;
  lastServedAt: string | null;
  lastFailedAt: string | null;
}

export async function GET() {
  try {
    const flagGroups = await db.dataSourceFlag.groupBy({
      by: ["sourceId", "entityKind"],
      _count: { _all: true },
      _sum: { evictions: true },
      _max: { lastServedAt: true, lastFailedAt: true },
    });
    const completeCounts = await db.dataSourceFlag.groupBy({
      by: ["sourceId", "entityKind"],
      _count: { complete: true },
      where: { complete: true },
    });
    const completeMap = new Map(completeCounts.map((c) => [`${c.sourceId}|${c.entityKind}`, c._count.complete]));
    const failingCounts = await db.dataSourceFlag.groupBy({
      by: ["sourceId", "entityKind"],
      _count: { _all: true },
      where: { failCount: { gt: 0 } },
    });
    const failingMap = new Map(failingCounts.map((c) => [`${c.sourceId}|${c.entityKind}`, c._count._all]));

    const sources: DataFreshnessSource[] = flagGroups
      .map((g) => {
        const key = `${g.sourceId}|${g.entityKind}`;
        const kind = g.entityKind === "mf" || g.entityKind === "stock" ? g.entityKind : null;
        const info = kind != null ? sourceInfo(kind, g.sourceId) : null;
        return {
          sourceId: g.sourceId,
          entityKind: g.entityKind,
          label: info?.label ?? g.sourceId,
          site: info?.site ?? "—",
          entities: g._count._all,
          completeEntities: completeMap.get(key) ?? 0,
          failingFlags: failingMap.get(key) ?? 0,
          evictions: g._sum.evictions ?? 0,
          lastServedAt: g._max.lastServedAt != null ? g._max.lastServedAt.toISOString() : null,
          lastFailedAt: g._max.lastFailedAt != null ? g._max.lastFailedAt.toISOString() : null,
        };
      })
      .filter((s) => s.entities > 0)
      .sort((a, b) => (b.lastServedAt ?? "").localeCompare(a.lastServedAt ?? ""));

    return NextResponse.json({ ok: true, generatedAt: new Date().toISOString(), sources });
  } catch (error) {
    console.error("data-freshness error", error);
    return NextResponse.json({ ok: false, error: "Failed to build the data freshness read" }, { status: 500 });
  }
}
