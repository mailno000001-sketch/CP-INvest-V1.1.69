import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { computeRiskAnalytics } from "@/lib/engine/risk-analytics";
import { computeTechnicalAnalysis } from "@/lib/engine/technical-analysis";
import { backfillTickerPriceHistory, backfillBenchmark, MIN_POINTS_FOR_RISK, markAutoRun } from "@/lib/market-data/price-backfill";
import { GSEC_10Y_NAME, GSEC_YIELD_MIN, GSEC_YIELD_MAX } from "@/lib/market-data/market-indicators";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET(request: Request) {
  try {
    const url = new URL(request.url);
    const ticker = (url.searchParams.get("ticker") ?? "").trim().toUpperCase();
    if (!ticker) {
      return NextResponse.json({ ok: false, error: "Missing ?ticker" }, { status: 400 });
    }

    const count = await db.stockPricePoint.count({ where: { ticker } });
    if (count < MIN_POINTS_FOR_RISK) {
      markAutoRun();
      const [stockRes] = await Promise.all([backfillTickerPriceHistory(ticker), backfillBenchmark()]);
      if (stockRes.pointsWritten > 0) {
        console.log(`[risk] lazy price backfill: ${ticker} +${stockRes.pointsWritten} historical closes`);
      }
    }

    const [points, company, benchmarkPoints] = await Promise.all([
      db.stockPricePoint.findMany({
        where: { ticker },

        orderBy: { dateKey: "desc" },
        take: 600,

        select: { dateKey: true, close: true, adjustedClose: true, volume: true },
      }),
      db.company.findUnique({
        where: { ticker },
        select: { price: true, w52High: true, w52Low: true },
      }),
      db.stockPricePoint.findMany({
        where: { ticker: "NIFTYBEES" },

        orderBy: { dateKey: "desc" },
        take: 600,

        select: { dateKey: true, close: true, adjustedClose: true },
      }),
    ]);

    points.reverse();
    benchmarkPoints.reverse();

    if (points.length === 0 && !company) {
      return NextResponse.json(
        { ok: false, error: `No tracked price history and no company row for ${ticker} — nothing to compute (never guessed)` },
        { status: 404 },
      );
    }

    const useBenchmark = benchmarkPoints.length >= 30;

    const gsec = await db.marketIndicatorPoint.findFirst({
      where: { name: GSEC_10Y_NAME },
      orderBy: { dateKey: "desc" },
      select: { value: true, dateKey: true },
    });
    const gsecUsable =
      gsec !== null && Number.isFinite(gsec.value) && gsec.value >= GSEC_YIELD_MIN && gsec.value <= GSEC_YIELD_MAX;

    const analytics = computeRiskAnalytics(points, {
      currentPrice: company?.price ?? null,
      w52High: company?.w52High ?? null,
      w52Low: company?.w52Low ?? null,
      benchmark: useBenchmark ? benchmarkPoints : undefined,
      benchmarkLabel: useBenchmark ? "NIFTYBEES ETF (market benchmark)" : null,
      riskFreeAnnualPct: gsecUsable ? gsec!.value : undefined,
      riskFreeSourceLabel: gsecUsable
        ? `stored G-sec 10Y (${gsec!.value.toFixed(2)}%, as of ${gsec!.dateKey}) — the real Indian risk-free rate`
        : "documented 7% fallback — no stored G-sec history yet (the macro engine fills it daily)",
    });

    const technicals = computeTechnicalAnalysis(

      points.map((p) => ({
        dateKey: p.dateKey,
        close: p.close,
        adjustedClose: p.adjustedClose,
        volume: p.volume == null ? null : Number(p.volume),
      })),
      {
        currentPrice: company?.price ?? null,
        w52High: company?.w52High ?? null,
        w52Low: company?.w52Low ?? null,
      },
    );

    return NextResponse.json({
      ticker,
      computedAt: new Date().toISOString(),
      analytics,
      technicals,
    });
  } catch (error) {
    console.error("risk analytics error", error);
    return NextResponse.json({ ok: false, error: "Risk analytics failed" }, { status: 500 });
  }
}
