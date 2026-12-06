import { NextResponse } from "next/server";
import {
  DATA_SOURCE_DIRECTORY,
  DATA_SOURCE_DIRECTORY_COUNT,
  dataSourceDirectoryByCategory,
  dataSourceActiveCount,
} from "@/lib/market-data/data-source-directory";
import { sourcePriorityView } from "@/lib/market-data/source-priority";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const counts = dataSourceActiveCount();
    return NextResponse.json({
      ok: true,
      total: DATA_SOURCE_DIRECTORY_COUNT,
      active: counts,
      categories: dataSourceDirectoryByCategory(),
      sources: DATA_SOURCE_DIRECTORY,

      priority: sourcePriorityView(),
    });
  } catch (e) {
    return NextResponse.json(
      { ok: false, error: (e as Error).message?.slice(0, 160) ?? "directory read failed" },
      { status: 500 },
    );
  }
}
