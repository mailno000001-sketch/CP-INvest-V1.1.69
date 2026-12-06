import { NextResponse } from "next/server";
import { readJsonBody, jsonBodyErrorResponse } from "@/lib/api-helpers";
import {
  getPeerBenchmarkHistory,
  runWeeklySnapshotPass,
  isWeeklySnapshotPassRunning,
  getCompletedWeek,
  HISTORY_READ_CAP,
} from "@/lib/market-data/peer-benchmark-history-service";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

export async function GET(request: Request) {
  try {
    const url = new URL(request.url);
    const ticker = (url.searchParams.get("ticker") ?? "").trim().toUpperCase();
    if (!ticker) {
      return NextResponse.json({ ok: false, error: "Missing ?ticker" }, { status: 400 });
    }
    const payload = await getPeerBenchmarkHistory(ticker);
    return NextResponse.json({
      ...payload,
      historyCapWeeks: HISTORY_READ_CAP,
      completedWeek: await getCompletedWeek(),
      passRunning: isWeeklySnapshotPassRunning(),
    });
  } catch (error) {
    console.error("peer-benchmark-history GET error", error);
    return NextResponse.json({ ok: false, error: "Peer benchmark history read failed" }, { status: 500 });
  }
}

export async function POST(req: Request) {
  try {
    let body: { action?: string } = {};
    try {
      const parsed = await readJsonBody<{ action?: string }>(req);
      if (!parsed.ok) return jsonBodyErrorResponse(parsed);
      body = parsed.body;
    } catch {
    }
    const action = body.action ?? "run";
    if (action !== "run") {
      return NextResponse.json({ ok: false, error: `unknown action "${action}"` }, { status: 400 });
    }
    const report = await runWeeklySnapshotPass("manual");
    return NextResponse.json({ ok: true, report });
  } catch (error) {
    console.error("peer-benchmark-history POST error", error);
    return NextResponse.json({ ok: false, error: "Weekly snapshot pass failed" }, { status: 500 });
  }
}
