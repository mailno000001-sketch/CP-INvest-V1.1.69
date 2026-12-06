import { NextResponse } from "next/server";
import { readJsonBody, jsonBodyErrorResponse, statusRoute } from "@/lib/api-helpers";
import {
  getDeepHistoryStatus,
  extendBatch,
  pickDeepHistoryScope,
  type DeepHistoryBatchResult,
} from "@/lib/market-data/deep-history";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

export async function GET() {
  return statusRoute(getDeepHistoryStatus, "live/deep-history");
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
        .slice(0, 40);
    } else {
      const limit = Math.min(Math.max(Number(body.limit) || 30, 1), 40);
      tickers = await pickDeepHistoryScope(limit);
    }
    if (!tickers.length) {
      return NextResponse.json({ ok: true, result: { processed: 0, rowsInserted: 0, results: [] } as DeepHistoryBatchResult, note: "no companies left in the deep-history queue" });
    }
    const result = await extendBatch(tickers);
    const status = await getDeepHistoryStatus();
    return NextResponse.json({ ok: true, result, status });
  } catch (err) {
    console.error("[api/live/deep-history] POST failed:", (err as Error).message);
    return NextResponse.json({ ok: false, error: (err as Error).message.slice(0, 200) }, { status: 500 });
  }
}
