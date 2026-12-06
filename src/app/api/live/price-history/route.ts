import { NextResponse } from "next/server";
import { readJsonBody, jsonBodyErrorResponse, statusRoute } from "@/lib/api-helpers";
import {
  getPriceBackfillStatus,
  backfillBatch,
  pickBackfillScope,
  MIN_POINTS_FOR_RISK,
  type PriceBackfillBatchResult,
} from "@/lib/market-data/price-backfill";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

export async function GET() {
  return statusRoute(getPriceBackfillStatus, "live/price-history", {
    minPointsForRisk: MIN_POINTS_FOR_RISK,
  });
}

export async function POST(req: Request) {
  try {
    const parsed = await readJsonBody<{ tickers?: string[]; limit?: number }>(req, { fallback: {} });
    if (!parsed.ok) return jsonBodyErrorResponse(parsed);
    const body = parsed.body;
    let tickers: string[] = [];
    if (Array.isArray(body.tickers) && body.tickers.length) {
      tickers = body.tickers
        .map((t) => String(t).trim().toUpperCase())
        .filter((t) => /^[A-Z0-9&\-\s]+$/.test(t))
        .slice(0, 60);
    } else {
      const limit = Math.min(Math.max(Number(body.limit) || 30, 1), 60);
      tickers = await pickBackfillScope(limit);
    }
    if (!tickers.length) {
      return NextResponse.json({ ok: true, result: { processed: 0, pointsWritten: 0, results: [] } as PriceBackfillBatchResult, note: "no tickers need backfill right now" });
    }
    const result = await backfillBatch(tickers);
    const status = await getPriceBackfillStatus();
    return NextResponse.json({ ok: true, result, status });
  } catch (err) {
    console.error("[api/live/price-history] POST failed:", (err as Error).message);
    return NextResponse.json({ ok: false, error: (err as Error).message.slice(0, 200) }, { status: 500 });
  }
}
