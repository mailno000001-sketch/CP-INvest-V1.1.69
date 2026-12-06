import { NextResponse } from "next/server";
import { backfillNavBatch, navBackfillStatus } from "@/lib/market-data/mf-nav-backfill";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

export async function GET() {
  try {
    const status = await navBackfillStatus();
    return NextResponse.json({ status });
  } catch (error) {
    console.error("nav backfill status error", error);
    return NextResponse.json({ ok: false, error: "Status read failed" }, { status: 500 });
  }
}

export async function POST(request: Request) {
  try {

    let limit = 200;
    try {
      const url = new URL(request.url);
      const q = Number(url.searchParams.get("limit") ?? "200");
      if (Number.isFinite(q) && q >= 1 && q <= 500) limit = Math.floor(q);
    } catch (err) {
      console.debug("nav-backfill limit default:", err);
    }
    const result = await backfillNavBatch(limit);
    return NextResponse.json({ ok: true, result });
  } catch (error) {
    console.error("nav backfill error", error);
    return NextResponse.json(
      { ok: false, error: `NAV history backfill failed — ${(error as Error).message.slice(0, 200)}. Tracked NAVs are safe.` },
      { status: 500 },
    );
  }
}
