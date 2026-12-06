import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { computeMomentumScore } from "@/lib/engine/momentum-score";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    const url = new URL(request.url);
    const ticker = (url.searchParams.get("ticker") ?? "").trim().toUpperCase();
    if (!ticker) return NextResponse.json({ ok: false, error: "ticker required" }, { status: 400 });

    const company = await db.company.findUnique({
      where: { ticker },
      select: { price: true },
    });

    const rows = await db.stockPricePoint.findMany({
      where: { ticker },

      orderBy: { dateKey: "desc" },

      select: { close: true, adjustedClose: true, volume: true },
      take: 400,
    });

    rows.reverse();
    if (rows.length === 0) {
      return NextResponse.json(
        { ok: false, error: `No stored closes for ${ticker} — the momentum engine never guesses (run the price backfill first)` },
        { status: 404 },
      );
    }

    const benchRaw = await db.marketIndicatorPoint.findMany({
      where: { name: "NIFTY_50" },
      orderBy: { dateKey: "desc" },
      take: 400,
      select: { dateKey: true, value: true },
    });
    const benchmarkCloses = benchRaw.map((b) => b.value).reverse();

    const result = computeMomentumScore({
      closes: rows.map((r) => r.close),

      adjustedCloses: rows.map((r) => r.adjustedClose),
      volumes: rows.map((r) => (r.volume == null ? null : Number(r.volume))),
      benchmarkCloses: benchmarkCloses.length >= 253 ? benchmarkCloses : undefined,
      price: company?.price ?? null,
    });

    return NextResponse.json({ ticker, points: rows.length, result });
  } catch (error) {
    console.error("momentum error", error);
    return NextResponse.json({ ok: false, error: "Momentum computation failed" }, { status: 500 });
  }
}
