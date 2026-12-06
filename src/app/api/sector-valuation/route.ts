import { NextResponse } from "next/server";
import { SECTOR_VALUATION_THIN_SAMPLE } from "@/lib/engine/sector-valuation";
import {
  computeAndStoreSectorValuations,
  getSectorValuation,
} from "@/lib/market-data/sector-valuation-service";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    const url = new URL(request.url);
    const fyParam = (url.searchParams.get("fy") ?? "").trim();
    let fy: number | null = null;
    if (fyParam !== "") {
      const n = Number(fyParam);
      if (!Number.isInteger(n) || n < 1900 || n > 2200) {
        return NextResponse.json(
          { ok: false, error: "?fy must be a fiscal-year END integer, e.g. 2024 (April–March Indian FY)" },
          { status: 400 },
        );
      }
      fy = n;
    }

    let data = await getSectorValuation(fy);
    if (data.rows.length === 0) {
      await computeAndStoreSectorValuations();
      data = await getSectorValuation(fy);
    }

    const note =
      data.rows.length === 0
        ? "No sector valuation data yet — medians are computed from stored FY-end P/E / P/B marks; none are stored so far."
        : "Median of stored FY-end P/E / P/B marks per sector (live-imported statements; illustrative seed rows excluded). Computed locally — no fetch.";

    return NextResponse.json({
      fy: data.fy,
      rows: data.rows,
      thinSample: SECTOR_VALUATION_THIN_SAMPLE,
      note,
    });
  } catch (e) {
    return NextResponse.json(
      { ok: false, error: "sector-valuation read failed", detail: e instanceof Error ? e.message.slice(0, 160) : "unknown error" },
      { status: 500 },
    );
  }
}
