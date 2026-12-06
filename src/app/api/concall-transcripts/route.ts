import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { sweepConcallTranscripts, getConcallSchedule, CONCALL_SOURCES } from "@/lib/market-data/concall-transcripts";
import { readJsonBody, jsonBodyErrorResponse } from "@/lib/api-helpers";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    const url = new URL(request.url);
    const ticker = (url.searchParams.get("ticker") ?? "").trim().toUpperCase() || null;
    const limit = Math.min(200, Math.max(5, Number(url.searchParams.get("limit") ?? 60) || 60));
    const transcripts = await db.concallTranscript.findMany({
      where: ticker ? { ticker } : undefined,
      orderBy: [{ createdAt: "desc" }],
      take: limit,
    });
    const [total, verified, companies] = await Promise.all([
      db.concallTranscript.count(),
      db.concallTranscript.count({ where: { verified: true } }),
      db.concallTranscript.groupBy({ by: ["ticker"], _count: { _all: true } }),
    ]);
    return NextResponse.json({
      transcripts,
      stats: { total, verified, companies: companies.length },
      sources: CONCALL_SOURCES,
      schedule: getConcallSchedule(),
    });
  } catch (error) {
    console.error("concall-transcripts error", error);
    return NextResponse.json({ ok: false, error: "Concall transcript tracker failed" }, { status: 500 });
  }
}

export async function POST(request: Request) {
  try {
    const parsed = await readJsonBody<{ tickers?: unknown; limit?: unknown }>(request, { fallback: {} });
    if (!parsed.ok) return jsonBodyErrorResponse(parsed);
    const body = parsed.body;
    const tickers = Array.isArray(body?.tickers)
      ? body.tickers.filter((t): t is string => typeof t === "string" && t.trim().length > 0).map((t) => t.trim().toUpperCase()).slice(0, 40)
      : undefined;
    const limit = Number.isFinite(Number(body?.limit)) ? Math.min(40, Math.max(1, Number(body.limit))) : undefined;
    void sweepConcallTranscripts({ tickers, limit }).catch((e: unknown) => {
      console.error("[concall-transcripts] background sweep failed:", (e as Error)?.message);
    });
    return NextResponse.json({ ok: true, started: true, schedule: getConcallSchedule() });
  } catch (error) {
    console.error("concall-transcripts sweep error", error);
    return NextResponse.json({ ok: false, error: "Concall sweep failed to start" }, { status: 500 });
  }
}
