import { NextResponse } from "next/server";
import { buildLiveDossier } from "@/lib/market-data/live-stock";
import { db } from "@/lib/db";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET(req: Request) {
  const url = new URL(req.url);
  const ticker = (url.searchParams.get("ticker") ?? "").trim().toUpperCase();
  const exchangeParam = url.searchParams.get("exchange");

  const exchange =
    exchangeParam === "BSE" || exchangeParam === "NSE" ? (exchangeParam as "BSE" | "NSE") : undefined;
  const rangeParam = url.searchParams.get("range") ?? "1y";
  const range = (["1mo", "3mo", "6mo", "1y", "2y", "5y", "max"].includes(rangeParam) ? rangeParam : "1y") as
    | "1mo" | "3mo" | "6mo" | "1y" | "2y" | "5y" | "max";
  const intel = url.searchParams.get("intel") !== "0";

  if (!ticker) return NextResponse.json({ ok: false, error: "ticker is required" }, { status: 400 });
  if (!/^[A-Z0-9&\-\s]+$/.test(ticker)) return NextResponse.json({ ok: false, error: "invalid ticker" }, { status: 400 });

  try {
    const dossier = await buildLiveDossier(ticker, { exchange, withIntel: intel, range });
    return NextResponse.json({ ok: true, dossier });
  } catch (err) {
    console.error("[api/live/stock]", (err as Error).message);

    try {
      const [ls, points] = await Promise.all([
        db.liveStock.findUnique({ where: { ticker } }),
        db.stockPricePoint.findMany({
          where: { ticker },

          orderBy: { dateKey: "desc" },
          take: 600,
          select: { dateKey: true, close: true },
        }),
      ]);
      points.reverse();
      if (ls || points.length) {
        const lastPoint = points.length ? points[points.length - 1] : null;
        const price = ls?.price ?? lastPoint?.close ?? null;
        const lastKnownAt = ls?.updatedAt?.toISOString() ?? lastPoint?.dateKey ?? null;
        const dossier = {
          ticker,
          name: ls?.name ?? ticker,
          yahooSymbol: ls?.yahooSymbol ?? ticker,
          sector: ls?.sector ?? null,
          industry: null,
          about: null,
          website: null,
          exchange: (ls?.exchange ?? exchange ?? "NSE") as "NSE" | "BSE",
          quote: {
            price,
            change: null,
            changePct: null,
            dayHigh: null,
            dayLow: null,
            prevClose: null,
            volume: null,
            marketCapCr: ls?.marketCapCr ?? null,
            week52High: ls?.week52High ?? null,
            week52Low: ls?.week52Low ?? null,
            marketState: null,
            lastUpdated: null,
            priceSource: "db-stale" as const,
            lastKnownAt,
          },
          valuation: {
            trailingPE: ls?.pe ?? null,
            forwardPE: null,
            priceToBook: null,
            dividendYieldPct: null,
            beta: null,
            epsTrailing: null,
            epsForward: null,
            bookValue: null,
          },
          financials: {
            profitMarginsPct: null,
            operatingMarginsPct: null,
            returnOnEquityPct: null,
            returnOnAssetsPct: null,
            revenueGrowthPct: null,
            earningsGrowthPct: null,
            totalCashCr: null,
            totalDebtCr: null,
            debtToEquity: null,
            freeCashflowCr: null,
            earningsQuarterlyGrowthPct: null,
          },
          analyst: {
            targetMean: null,
            targetHigh: null,
            targetLow: null,
            targetMedian: null,
            recommendation: null,
            numberOfAnalysts: null,
          },
          chart: {
            range,
            points: points.map((p) => ({ date: `${p.dateKey}T10:00:00.000Z`, close: p.close, volume: null })),
          },
          screener: {
            available: false,
            note: "Offline — live sources unreachable. Serving the last known data from the local database.",
            url: `https://screener.in/company/${ticker}/`,
            ratios: null,
            quarterly: null,
            profitLoss: null,
            balanceSheet: null,
            cashFlow: null,
            ratiosTable: null,
            shareholding: null,
            peers: [],
            documents: [],
          },
          intelligence: null,
          sources: [
            {
              name: "Local database (offline fallback)",
              status: "partial" as const,
              note: `Live fetch failed (${(err as Error).message?.slice(0, 80)}) — the last known price recorded ${lastKnownAt?.slice(0, 10) ?? "earlier"} is shown, honestly stale.`,
            },
          ],
          fetchedAt: new Date().toISOString(),
        };
        return NextResponse.json({ ok: true, dossier });
      }
    } catch (dbErr) {
      console.error("[api/live/stock] offline fallback failed:", (dbErr as Error).message);
    }
    return NextResponse.json(
      { ok: false, error: `Live dossier fetch failed for ${ticker}. The symbol may be invalid or sources are busy — retry in a moment.` },
      { status: 502 },
    );
  }
}
