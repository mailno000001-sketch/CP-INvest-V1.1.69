import { NextResponse } from "next/server";
import { recommendBestFunds } from "@/lib/engine/fund-recommend";
import { loadBestFundRows, halanFitForRows } from "@/lib/mutual-fund-ai-service";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    const url = new URL(request.url);
    const perCategory = Math.min(5, Math.max(1, Number(url.searchParams.get("perCategory") ?? 3) || 3));
    const overallCount = Math.min(10, Math.max(3, Number(url.searchParams.get("overall") ?? 6) || 6));

    const { rows, candidates, shelf } = await loadBestFundRows();
    const fits = halanFitForRows(rows, shelf);
    const withFit = candidates.map((c, i) => ({ ...c, halanFit: fits[i] ?? null }));
    const fitCount = withFit.filter((c) => c.halanFit != null).length;

    const result = recommendBestFunds(withFit, { perCategory, overallCount });

    return NextResponse.json({
      ok: true,
      fundsEvaluated: candidates.length,
      halanFitEvaluated: fitCount,
      ...result,
    });
  } catch (err) {
    return NextResponse.json({ ok: false, error: (err as Error).message?.slice(0, 200) ?? "best-funds failed" }, { status: 500 });
  }
}
