import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { computeRiskAnalytics, type RiskPoint } from "@/lib/engine/risk-analytics";
import {
  portfolioOverlapWarning,
  sizePositionsByInverseVol,
  suggestedPositionBandPct,
  type PortfolioOverlap,
  type SuggestedBand,
  type SizingLiquidityTier,
  type SizingResult,
} from "@/lib/engine/position-sizing";

export const dynamic = "force-dynamic";

const MAX_ADHOC_TICKERS = 25;
const MAX_LAZY_BACKFILLS = 5;

export interface SizingV2Row {
  ticker: string;
  suggestedBand: SuggestedBand | null;
  convictionScore: number | null;
  confidence: "HIGH" | "MEDIUM" | "LOW" | null;
  bandHalfWidthAnnualPct: number | null;
  liquidityTier: SizingLiquidityTier | null;

  beta: number | null;

  betaPairs: number | null;
}

export async function GET(request: Request) {
  try {
    const url = new URL(request.url);
    const portfolioId = (url.searchParams.get("portfolio") ?? "").trim();
    const tickersParam = (url.searchParams.get("tickers") ?? "").trim();

    let candidates: Array<{ ticker: string; name: string; currentWeightPct: number | null; price: number | null }> = [];
    let portfolioName: string | null = null;
    let portfolioSectors: Array<{ ticker: string; sector: string | null; weightPct: number }> | null = null;

    if (portfolioId) {
      const { getPortfolio } = await import("@/lib/portfolio-service");
      const p = await getPortfolio(portfolioId);
      if (!p) {
        return NextResponse.json({ ok: false, error: `Portfolio not found: ${portfolioId}` }, { status: 404 });
      }
      portfolioName = p.name;
      candidates = p.holdings.map((h) => ({
        ticker: h.ticker,
        name: h.name,
        currentWeightPct: h.allocationPct,
        price: h.currentPrice,
      }));

      portfolioSectors = p.holdings.map((h) => ({ ticker: h.ticker, sector: h.sector, weightPct: h.allocationPct }));
    } else if (tickersParam) {
      const tickers = tickersParam
        .split(",")
        .map((t) => t.trim().toUpperCase())
        .filter(Boolean)
        .slice(0, MAX_ADHOC_TICKERS);
      if (!tickers.length) {
        return NextResponse.json({ ok: false, error: "No valid tickers in ?tickers" }, { status: 400 });
      }
      const rows = await db.company.findMany({
        where: { ticker: { in: tickers } },
        select: { ticker: true, name: true, price: true },
      });
      const byTicker = new Map(rows.map((r) => [r.ticker, r]));
      candidates = tickers.map((t) => ({
        ticker: t,
        name: byTicker.get(t)?.name ?? t,
        currentWeightPct: null,
        price: byTicker.get(t)?.price ?? null,
      }));
    } else {
      return NextResponse.json({ ok: false, error: "Missing ?portfolio or ?tickers" }, { status: 400 });
    }

    if (!candidates.length) {
      return NextResponse.json({
        portfolioName,
        sizing: null as SizingResult | null,
        sizingV2: null,
        portfolioOverlap: null as PortfolioOverlap | null,
        note: "No candidates — add holdings to the portfolio first.",
      });
    }

    const { kalmanBeta } = await import("@/lib/engine/kalman-beta");
    let benchCloses: Array<{ dateKey: string; close: number }> = [];
    try {

      const benchRows = await db.stockPricePoint.findMany({
        where: { ticker: "NIFTYBEES" },
        orderBy: { dateKey: "desc" },
        take: 400,
        select: { dateKey: true, close: true, adjustedClose: true },
      });
      benchRows.reverse();
      benchCloses = benchRows.map((p) => ({ dateKey: p.dateKey, close: p.adjustedClose ?? p.close }));
    } catch {
      benchCloses = [];
    }
    const betaOf = (points: Array<{ dateKey: string; close: number; adjustedClose: number | null }>): { beta: number | null; pairs: number | null } => {
      try {
        if (benchCloses.length < 40 || points.length < 40) return { beta: null, pairs: null };
        const benchByDate = new Map(benchCloses.map((p) => [p.dateKey, p.close]));
        const stockRets: number[] = [];
        const benchRets: number[] = [];
        for (let i = 1; i < points.length; i++) {
          const prev = points[i - 1]!;
          const cur = points[i]!;
          const sPrev = prev.adjustedClose ?? prev.close;
          const sCur = cur.adjustedClose ?? cur.close;
          const bPrev = benchByDate.get(prev.dateKey);
          const bCur = benchByDate.get(cur.dateKey);
          if (sPrev > 0 && sCur > 0 && bPrev != null && bPrev > 0 && bCur != null && bCur > 0) {
            stockRets.push(sCur / sPrev - 1);
            benchRets.push(bCur / bPrev - 1);
          }
        }
        const fit = kalmanBeta(benchRets, stockRets);
        const beta = fit.betaFinal != null && Number.isFinite(fit.betaFinal) ? fit.betaFinal : null;
        return { beta, pairs: beta !== null ? fit.nUsed : null };
      } catch {
        return { beta: null, pairs: null };
      }
    };
    let lazyBudget = MAX_LAZY_BACKFILLS;
    const sized: Array<{ ticker: string; name: string; annualVolPct: number | null; price: number | null; currentWeightPct: number | null; beta: number | null; betaPairs: number | null }> = [];
    for (const c of candidates) {

      let points: Array<{ dateKey: string; close: number; adjustedClose: number | null }> = await db.stockPricePoint.findMany({
        where: { ticker: c.ticker },

        orderBy: { dateKey: "desc" },
        take: 200,
        select: { dateKey: true, close: true, adjustedClose: true },
      });
      if (points.length < 30 && lazyBudget > 0) {

        lazyBudget--;
        try {
          const { backfillTickerPriceHistory } = await import("@/lib/market-data/price-backfill");
          await backfillTickerPriceHistory(c.ticker);
          points = await db.stockPricePoint.findMany({
            where: { ticker: c.ticker },
            orderBy: { dateKey: "desc" },
            take: 200,
            select: { dateKey: true, close: true, adjustedClose: true },
          });
        } catch {
        }
      }
      points.reverse();
      const vol = points.length >= 2 ? computeRiskAnalytics(points as RiskPoint[]).annualVolPct : null;
      const betaRead = betaOf(points);
      sized.push({ ...c, annualVolPct: vol, beta: betaRead.beta, betaPairs: betaRead.pairs });
    }

    let ticketRupees: number | null = null;
    try {
      const { computeGoalState } = await import("@/lib/goal-service");
      const goalState = await computeGoalState();
      const sipNow = goalState.sipNow;
      if (typeof sipNow === "number" && Number.isFinite(sipNow) && sipNow > 0 && candidates.length > 0) {
        ticketRupees = Math.round(sipNow / candidates.length);
      }
    } catch {
      ticketRupees = null;
    }

    const sizing = sizePositionsByInverseVol(
      sized.map((s) => ({
        ticker: s.ticker,
        name: s.name,
        annualVolPct: s.annualVolPct,
        price: s.price,
        currentWeightPct: s.currentWeightPct,
        ticketRupees,
      })),
    );

    const { buildStockInput } = await import("@/lib/prediction-inputs");
    const { predictForward } = await import("@/lib/engine/forward-prediction");
    const v2Rows: SizingV2Row[] = [];
    for (const s of sized) {
      let row: SizingV2Row = {
        ticker: s.ticker,
        suggestedBand: null,
        convictionScore: null,
        confidence: null,
        bandHalfWidthAnnualPct: null,
        liquidityTier: null,
        beta: s.beta,
        betaPairs: s.betaPairs,
      };
      try {
        const input = await buildStockInput(s.ticker);
        const pred = predictForward(input);
        const convictionScore = input.investorConsensusScore ?? null;
        const confidence = pred.usable ? pred.confidence : null;
        const bandHalfWidthAnnualPct =
          pred.usable
            ? pred.bandComposition?.finalHalfWidthPct ??
              (confidence === "HIGH" ? 15 : confidence === "MEDIUM" ? 18 : 24)
            : null;
        const liquidityTier = (input.liquidityTier as SizingLiquidityTier | null) ?? null;
        row = {
          ticker: s.ticker,
          suggestedBand:
            convictionScore !== null
              ? suggestedPositionBandPct({ convictionScore, confidence, bandHalfWidthAnnualPct, liquidityTier, beta: s.beta, betaSampleSize: s.betaPairs })
              : null,
          convictionScore,
          confidence,
          bandHalfWidthAnnualPct,
          liquidityTier,
          beta: s.beta,
          betaPairs: s.betaPairs,
        };
      } catch (err) {
        console.debug("position-sizing row degrade:", err);
      }
      v2Rows.push(row);
    }
    const v2Note =
      "Conviction × uncertainty sizing: the suggested band is 8% × conviction (master consensus ≥70 → ×1.0 · ≥50 → ×0.75 · else ×0.5) × uncertainty (15 ÷ the prediction's band half-width, clamped [0.6, 1.3]) × liquidity tier (micro/illiquid ×0.6) ÷ beta (Wave 4: the Kalman dynamic beta, banded [0.5, 2.0], ÷max(1, β) — a high-beta name swings the portfolio harder per rupee; null beta → no division, byte-identical), banded ±30% and clamped 1–12% — an opinion about BELIEF next to the equal-RISK inverse-volatility weights, never a trade instruction.";

    const portfolioOverlap = portfolioSectors !== null ? portfolioOverlapWarning(portfolioSectors) : null;

    return NextResponse.json({
      portfolioName,
      candidates: sized,
      ticketRupees,
      ticketNote:
        ticketRupees !== null
          ? `Wave K3 impact notes read a ₹${ticketRupees.toLocaleString("en-IN")} ticket — this month's Sankalp SIP split evenly across the ${candidates.length} candidates (a stated assumption; your actual ticket may differ — the note is a reading, never an order).`
          : "no readable Sankalp SIP yet — the Wave K3 per-ticket market-impact notes abstain (set the goal's monthly SIP, or FETCH the goal legs, and they return).",
      sizing,
      sizingV2: {
        rows: v2Rows.sort((a, b) => (a.ticker < b.ticker ? -1 : a.ticker > b.ticker ? 1 : 0)),
        portfolioOverlap,
        note: v2Note,
      },
      note: sizing.usable
        ? "Inverse-volatility sizing over the stored price history — a decision aid. Lower-volatility names get MORE weight; the 20% cap and 2% cut are applied WITHOUT renormalisation (the remainder is honestly CASH)."
        : "Not enough stored price history yet — open the portfolio again later (each open backfills a few names) or run FETCH ALL DATA.",
      computedAt: new Date().toISOString(),
    });
  } catch (err) {
    console.error("[api/position-sizing] GET failed:", err);
    return NextResponse.json({ ok: false, error: "Position sizing failed — could not assemble the inputs. Try again in a moment." }, { status: 500 });
  }
}
