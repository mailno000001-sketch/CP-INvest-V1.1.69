import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { fetchCreditRating, detectRatingChange } from "@/lib/market-data/credit-ratings";
import { readJsonBody, jsonBodyErrorResponse } from "@/lib/api-helpers";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    const url = new URL(request.url);
    const ticker = (url.searchParams.get("ticker") ?? "").trim().toUpperCase();
    if (!ticker) return NextResponse.json({ ok: false, error: "Missing ?ticker" }, { status: 400 });
    const company = await db.company.findUnique({ where: { ticker }, select: { name: true } });
    if (!company) {
      return NextResponse.json({ ok: false, error: `Unknown ticker: ${ticker} — no company stored locally.` }, { status: 404 });
    }
    const rows = await db.creditRatingSnapshot.findMany({
      where: { ticker },
      orderBy: [{ ratingDate: "desc" }, { createdAt: "desc" }],

      take: 200,
    });
    const history = rows.map((r) => ({
      agency: r.agency,
      rating: r.rating,
      action: r.action,
      ratingDate: r.ratingDate ? r.ratingDate.toISOString() : null,
      note: r.note,
      sourceUrl: r.sourceUrl,
      createdAt: r.createdAt.toISOString(),
    }));
    const change = detectRatingChange(rows);
    return NextResponse.json({
      ticker,
      companyName: company.name,
      history,
      change: {
        latest: change.latest
          ? {
              agency: change.latest.agency,
              rating: change.latest.rating,
              action: change.latest.action,
              ratingDate: change.latest.ratingDate instanceof Date ? change.latest.ratingDate.toISOString() : change.latest.ratingDate,
            }
          : null,
        previous: change.previous
          ? {
              agency: change.previous.agency,
              rating: change.previous.rating,
              action: change.previous.action,
              ratingDate: change.previous.ratingDate instanceof Date ? change.previous.ratingDate.toISOString() : change.previous.ratingDate,
            }
          : null,
        direction: change.direction,
        daysSince: change.daysSince,
      },
      note:
        history.length === 0
          ? "No rating on record — click FETCH RATING to search the latest agency action (one search + one AI extraction)."
          : null,
    });
  } catch (error) {
    console.error("credit-rating GET error", error);
    return NextResponse.json({ ok: false, error: "Credit rating read failed" }, { status: 500 });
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

    const result = await fetchCreditRating(ticker, company.name);

    const rows = await db.creditRatingSnapshot.findMany({
      where: { ticker },
      orderBy: [{ ratingDate: "desc" }, { createdAt: "desc" }],

      take: 200,
    });
    const change = detectRatingChange(rows);
    return NextResponse.json({
      ticker,
      companyName: company.name,
      fetch: { ok: result.ok, status: result.status, reason: result.reason ?? null, row: result.row ?? null },
      history: rows.map((r) => ({
        agency: r.agency,
        rating: r.rating,
        action: r.action,
        ratingDate: r.ratingDate ? r.ratingDate.toISOString() : null,
        note: r.note,
        sourceUrl: r.sourceUrl,
        createdAt: r.createdAt.toISOString(),
      })),
      change: {
        latest: change.latest
          ? { agency: change.latest.agency, rating: change.latest.rating, action: change.latest.action, ratingDate: change.latest.ratingDate instanceof Date ? change.latest.ratingDate.toISOString() : change.latest.ratingDate }
          : null,
        previous: change.previous
          ? { agency: change.previous.agency, rating: change.previous.rating, action: change.previous.action, ratingDate: change.previous.ratingDate instanceof Date ? change.previous.ratingDate.toISOString() : change.previous.ratingDate }
          : null,
        direction: change.direction,
        daysSince: change.daysSince,
      },
    });
  } catch (error) {
    console.error("credit-rating POST error", error);
    return NextResponse.json({ ok: false, error: `Credit rating fetch failed: ${(error as Error).message?.slice(0, 160) ?? "unknown error"}` }, { status: 502 });
  }
}
