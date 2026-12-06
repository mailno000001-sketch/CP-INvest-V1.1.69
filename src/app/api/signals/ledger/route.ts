import { NextResponse } from "next/server";
import { gradeDueSignalOutcomes, signalLedgerStats } from "@/lib/signal-ledger-service";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  try {
    const url = new URL(req.url);
    const limit = Math.min(Math.max(Number(url.searchParams.get("limit")) || 50, 1), 200);
    const stats = await signalLedgerStats(limit);
    return NextResponse.json({
      ok: true,
      stats,
      note: "The permanent append-only ledger: every exit/swing/pairs read the engines produce, graded against stored adj-closes at 3/6/12 months (MFE/MAE/realized/excess vs the NIFTY 50 TRI proxy). Computed research — never advice (Rule 9).",
    });
  } catch (error) {
    console.error("signal-ledger GET error", error);
    return NextResponse.json({ ok: false, error: "The signal ledger read failed — nothing is fabricated; try again in a moment." }, { status: 500 });
  }
}

export async function POST() {
  try {
    const result = await gradeDueSignalOutcomes(new Date());
    return NextResponse.json({ ok: true, ...result });
  } catch (error) {
    console.error("signal-ledger POST error", error);
    return NextResponse.json({ ok: false, error: "The grader run failed — windows stay pending, nothing is guessed." }, { status: 500 });
  }
}
