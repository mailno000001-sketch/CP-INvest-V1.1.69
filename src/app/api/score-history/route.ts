import { NextResponse } from "next/server";
import { getScoreSnapshots, getScoreChangelog } from "@/lib/market-data/alerts-service";
import { summarizeScoreTrend, scoreDeltas, sparkline } from "@/lib/engine/score-history";

import { masterScoreDeltas, masterSparklineSeries } from "@/lib/engine/score-changelog";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    const url = new URL(request.url);
    const ticker = (url.searchParams.get("ticker") ?? "").trim().toUpperCase();
    if (!ticker) {
      return NextResponse.json({ ok: false, error: "Missing ?ticker" }, { status: 400 });
    }
    const [{ snapshots, name }, changelog] = await Promise.all([
      getScoreSnapshots(ticker, 60),
      getScoreChangelog(ticker, 20),
    ]);
    return NextResponse.json({
      ticker,
      name,
      snapshots,
      trend: summarizeScoreTrend(snapshots),
      deltas: scoreDeltas(snapshots),
      sparkline: sparkline(snapshots, "iiScore"),
      masterDeltas: masterScoreDeltas(snapshots),
      masterSparkline: masterSparklineSeries(snapshots),
      changelog,
    });
  } catch (error) {
    console.error("score-history error", error);
    return NextResponse.json({ ok: false, error: "Score history failed" }, { status: 500 });
  }
}
