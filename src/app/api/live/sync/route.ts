import { NextResponse } from "next/server";
import { getSyncStatus, startLiveImport, maybeAutoSync, getAutoImportStatus } from "@/lib/market-data/live-import";
import { recordDailyPrices } from "@/lib/market-data/price-history-tracker";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const auto = await maybeAutoSync();

    void recordDailyPrices().catch(() => {});
    return NextResponse.json({ ...getSyncStatus(), autoStarted: auto, auto: getAutoImportStatus() });
  } catch (error) {
    console.error("sync status error", error);
    return NextResponse.json({ ok: false, error: "Failed to read sync status" }, { status: 500 });
  }
}

export async function POST(request: Request) {
  try {
    const { searchParams } = new URL(request.url);
    const force = searchParams.get("force") === "1";

    const expandRaw = Number(searchParams.get("expand") ?? "0");
    const expand = Number.isFinite(expandRaw) ? Math.min(Math.max(Math.trunc(expandRaw), 0), 1000) : 0;
    const status = await startLiveImport({ force, expand: expand || undefined });
    return NextResponse.json(status);
  } catch (error) {
    console.error("sync start error", error);
    return NextResponse.json({ ok: false, error: "Failed to start live import" }, { status: 500 });
  }
}
