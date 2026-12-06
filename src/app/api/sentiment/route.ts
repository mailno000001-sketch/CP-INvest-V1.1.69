import { NextResponse } from "next/server";
import { readJsonBody, jsonBodyErrorResponse } from "@/lib/api-helpers";
import { db } from "@/lib/db";
import { scoreSentiment, isSentimentFresh, type SentimentDriver } from "@/lib/market-data/sentiment";

export const dynamic = "force-dynamic";

interface SnapshotEcho {
  dateKey: string;
  asOfDate: string;
  scorePct: number;
  label: string;
  drivers: SentimentDriver[];
  itemCount: number;
}

function echo(r: { dateKey: string; asOfDate: Date; scorePct: number; label: string; driversJson: string; itemCount: number }): SnapshotEcho {
  let drivers: SentimentDriver[] = [];
  try {
    const parsed = JSON.parse(r.driversJson) as SentimentDriver[];
    if (Array.isArray(parsed)) drivers = parsed;
  } catch {
  }
  return {
    dateKey: r.dateKey,
    asOfDate: r.asOfDate.toISOString(),
    scorePct: r.scorePct,
    label: r.label,
    drivers,
    itemCount: r.itemCount,
  };
}

export async function GET(request: Request) {
  try {
    const url = new URL(request.url);
    const ticker = (url.searchParams.get("ticker") ?? "").trim().toUpperCase();
    if (!ticker) return NextResponse.json({ ok: false, error: "Missing ?ticker" }, { status: 400 });
    const company = await db.company.findUnique({ where: { ticker }, select: { name: true } });
    if (!company) {
      return NextResponse.json({ ok: false, error: `Unknown ticker: ${ticker} — no company stored locally.` }, { status: 404 });
    }
    const rows = await db.sentimentSnapshot.findMany({
      where: { ticker },
      orderBy: { dateKey: "desc" },

      take: 365,
      select: { dateKey: true, asOfDate: true, scorePct: true, label: true, driversJson: true, itemCount: true },
    });
    const history = rows.map(echo);
    const latest = history[0] ?? null;
    return NextResponse.json({
      ticker,
      companyName: company.name,
      latest,
      history,
      fresh: latest ? isSentimentFresh({ asOfDate: latest.asOfDate }) : false,
      note:
        latest == null
          ? "No sentiment scored yet — click SCORE NOW to score the stored announcements (no new fetching; reads what the app already holds)."
          : !isSentimentFresh({ asOfDate: latest.asOfDate })
            ? `Scored ${latest.dateKey} — stale (>30 days old). Rescore with SCORE NOW for the prediction wiring.`
            : null,
    });
  } catch (error) {
    console.error("sentiment GET error", error);
    return NextResponse.json({ ok: false, error: "Sentiment read failed" }, { status: 500 });
  }
}

export async function POST(request: Request) {
  try {
    const parsed = await readJsonBody<{ ticker?: string }>(request, { fallback: {} });
    if (!parsed.ok) return jsonBodyErrorResponse(parsed);
    const body = parsed.body;
    const ticker = (body.ticker ?? "").trim().toUpperCase();
    if (!ticker) return NextResponse.json({ ok: false, error: "Missing {ticker}" }, { status: 400 });
    const company = await db.company.findUnique({ where: { ticker }, select: { name: true } });
    if (!company) {
      return NextResponse.json({ ok: false, error: `Unknown ticker: ${ticker} — no company stored locally.` }, { status: 404 });
    }

    const result = await scoreSentiment(ticker);
    const rows = await db.sentimentSnapshot.findMany({
      where: { ticker },
      orderBy: { dateKey: "desc" },

      take: 365,
      select: { dateKey: true, asOfDate: true, scorePct: true, label: true, driversJson: true, itemCount: true },
    });
    const history = rows.map(echo);
    return NextResponse.json({
      ticker,
      companyName: company.name,
      score: { ok: result.ok, status: result.status, itemCount: result.itemCount, reason: result.reason ?? null },
      latest: history[0] ?? null,
      history,
      fresh: history[0] ? isSentimentFresh({ asOfDate: history[0]!.asOfDate }) : false,
    });
  } catch (error) {
    console.error("sentiment POST error", error);
    return NextResponse.json({ ok: false, error: `Sentiment scoring failed: ${(error as Error).message?.slice(0, 160) ?? "unknown error"}` }, { status: 500 });
  }
}
