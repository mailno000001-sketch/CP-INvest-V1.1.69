import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { getMeta, getUniverseStats } from "@/lib/analytics-service";
import { DATA_SOURCE_HIERARCHY, IMPORT_PIPELINE_NOTE } from "@/lib/engine/types";
import { maybeAutoSync, getSyncStatus, getAutoImportStatus } from "@/lib/market-data/live-import";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    await maybeAutoSync();
    const meta = await getMeta();
    const universe = await getUniverseStats();

    const researchSectors = await db.researchResult
      .findMany({ where: { sector: { not: null } }, select: { sector: true }, distinct: ["sector"] })
      .then((rs) => rs.map((r) => r.sector as string));
    const sectors = [...new Set([...(meta.sectors ?? []), ...researchSectors])].sort();
    return NextResponse.json({
      ...meta,
      sectors,
      universe,
      liveSync: getSyncStatus(),
      autoImport: getAutoImportStatus(),
      importPipeline: IMPORT_PIPELINE_NOTE,
      sourceHierarchy: DATA_SOURCE_HIERARCHY,
      sourceNote:
        "Financials are IMPORTED LIVE from screener.in consolidated statements (latest FY + current prices via Yahoo). Companies whose live source is temporarily unavailable fall back to the labelled seed rows — provenance is recorded per company and displayed in every dossier.",
    });
  } catch (error) {
    console.error("meta error", error);
    return NextResponse.json({ ok: false, error: "Failed to load metadata" }, { status: 500 });
  }
}
