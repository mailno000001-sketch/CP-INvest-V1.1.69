import { NextResponse } from "next/server";
import { db } from "@/lib/db";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    const url = new URL(request.url);
    const raw = (url.searchParams.get("tickers") ?? url.searchParams.get("ticker") ?? "").toUpperCase();
    const tickers = [...new Set(raw.split(/[,\s]+/).map((t) => t.trim()).filter(Boolean))].slice(0, 20);
    if (tickers.length === 0) {
      return NextResponse.json({ ok: false, error: "tickers is required (comma-separated, max 20)" }, { status: 400 });
    }
    const rows = await db.liveStock.findMany({
      where: { ticker: { in: tickers } },
      select: {
        ticker: true,
        name: true,
        price: true,
        marketCapCr: true,
        week52High: true,
        week52Low: true,
        updatedAt: true,
        lastYahooAt: true,
      },
    });
    const byTicker = new Map(rows.map((r) => [r.ticker, r]));
    const quotes = tickers.map((t) => {
      const r = byTicker.get(t);
      if (!r) return { ticker: t, name: null, price: null, marketCapCr: null, week52High: null, week52Low: null, updatedAt: null, source: "no-row" as const };
      return {
        ticker: r.ticker,
        name: r.name,
        price: r.price,
        marketCapCr: r.marketCapCr,
        week52High: r.week52High,
        week52Low: r.week52Low,
        updatedAt: (r.lastYahooAt ?? r.updatedAt).toISOString(),
        source: "live-stock" as const,
      };
    });
    return NextResponse.json({ ok: true, quotes });
  } catch (err) {
    return NextResponse.json({ ok: false, error: (err as Error).message?.slice(0, 200) ?? "live quote read failed" }, { status: 500 });
  }
}
