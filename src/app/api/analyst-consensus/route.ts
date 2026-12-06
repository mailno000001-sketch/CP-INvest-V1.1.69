import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { computeEarningsSurprise } from "@/lib/engine/sue-engine";

import { istDateKey } from "@/lib/market-data/market-indicators";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    const url = new URL(request.url);
    const ticker = (url.searchParams.get("ticker") ?? "").trim().toUpperCase();
    if (!ticker) {
      return NextResponse.json({ ok: false, error: "Missing ?ticker= — e.g. /api/analyst-consensus?ticker=RELIANCE" }, { status: 400 });
    }
    const snap = await db.analystEstimateSnapshot.findFirst({
      where: { ticker },
      orderBy: { dateKey: "desc" },
    });
    if (!snap) {
      return NextResponse.json(
        {
          ok: false,
          error: `No analyst-consensus snapshot stored for ${ticker} yet — run the manual analyst sweep (FETCH ALL DATA or the per-stock refresh) to capture one. Nothing is ever fetched automatically.`,
        },
        { status: 404 },
      );
    }

    let surprise: {
      fy: number;
      quarter: number;
      periodLabel: string;
      periodEndKey: string;
      announcementDate: string;
      actualEps: number;
      consensusEps: number;
      consensusDateKey: string;
      surpriseEps: number;
      surprisePct: number | null;
      sueZ: number | null;
      dispersionPct: number | null;
      provenanceNote: string;
    } | null = null;
    try {
      const lastAnnouncedQuarter = await db.quarterlyResult.findFirst({
        where: { ticker, eps: { not: null }, announcementDate: { not: null } },
        orderBy: [{ announcementDate: "desc" }, { periodEndKey: "desc" }],
        select: {
          fy: true,
          quarter: true,
          periodLabel: true,
          periodEndKey: true,
          eps: true,
          announcementDate: true,
        },
      });
      const actualEps = lastAnnouncedQuarter?.eps ?? null;
      const annDate = lastAnnouncedQuarter?.announcementDate ?? null;
      if (lastAnnouncedQuarter != null && actualEps != null && annDate != null) {

        const annDayKey = istDateKey(annDate);
        const preSnap = await db.analystEstimateSnapshot.findFirst({
          where: { ticker, dateKey: { lt: annDayKey } },
          orderBy: { dateKey: "desc" },
        });
        const consensusEps = preSnap?.epsCurrentQuarter ?? null;
        const reading =
          preSnap != null
            ? computeEarningsSurprise({
                actualEps,
                consensusEps,
                consensusTargetHigh: preSnap.targetHighPrice,
                consensusTargetLow: preSnap.targetLowPrice,
                consensusTargetMean: preSnap.targetMeanPrice,
                numAnalysts: preSnap.numAnalysts,
              })
            : null;
        if (reading != null && preSnap != null && consensusEps != null) {
          surprise = {
            fy: lastAnnouncedQuarter.fy,
            quarter: lastAnnouncedQuarter.quarter,
            periodLabel: lastAnnouncedQuarter.periodLabel,
            periodEndKey: lastAnnouncedQuarter.periodEndKey,
            announcementDate: annDayKey,
            actualEps,
            consensusEps,
            consensusDateKey: preSnap.dateKey,
            surpriseEps: reading.surpriseEps,
            surprisePct: reading.surprisePct,
            sueZ: reading.sueZ,
            dispersionPct: reading.dispersionPct,
            provenanceNote: reading.provenanceNote,
          };
        }
      }
    } catch (joinErr) {
      console.error("[api/analyst-consensus] earnings-surprise join degraded:", joinErr);
    }

    return NextResponse.json({
      ticker,
      dateKey: snap.dateKey,
      targetMeanPrice: snap.targetMeanPrice,
      targetHighPrice: snap.targetHighPrice,
      targetLowPrice: snap.targetLowPrice,
      numAnalysts: snap.numAnalysts,
      recommendationKey: snap.recommendationKey,
      recommendationMean: snap.recommendationMean,
      revenueCurrentYearCr: snap.revenueCurrentYearCr,
      revenueNextYearCr: snap.revenueNextYearCr,
      epsUp7d: snap.epsUp7d,
      epsDown7d: snap.epsDown7d,
      epsUp30d: snap.epsUp30d,
      epsDown30d: snap.epsDown30d,

      epsCurrentQuarter: snap.epsCurrentQuarter,
      epsNextQuarter: snap.epsNextQuarter,

      surprise,
      years: [
        {
          horizon: "Y0 — current FY",
          eps: snap.epsCurrentYear,
          growthPct: null,
          source: "Yahoo",
        },
        {
          horizon: "Y1 — next FY",
          eps: snap.epsNextYear,
          growthPct: snap.growthNextYearPct,
          source: "Yahoo",
        },
        {
          horizon: "Y2 — FY+2",
          eps: snap.epsYear2,
          growthPct: snap.growthYear2Pct,

          source: snap.epsYear2 != null || snap.growthYear2Pct != null ? "AI: Trendlyne-style consensus aggregation" : null,
        },
        {
          horizon: "Y3 — FY+3",
          eps: snap.epsYear3,
          growthPct: null,
          source: snap.epsYear3 != null ? "AI: Trendlyne-style consensus aggregation" : null,
        },
      ],
      provenance: {
        y0y1: "Yahoo Finance quoteSummary (earningsTrend + financialData) — refreshed by the manual analyst sweep.",
        y2y3:
          snap.epsYear2 != null || snap.epsYear3 != null
            ? "AI-extracted from free-aggregator consensus coverage (Trendlyne-style) during the SAME manual sweep; sanity-banded (growth within ±100%/yr vs next FY); Yahoo fields untouched. Rejects are in the data-verification log."
            : "No +2y/+3y consensus captured yet — the columns stay honestly null (Yahoo serves only the current and next FY). They fill during the next manual analyst sweep.",

        surprise: surprise
          ? `Actual ${surprise.actualEps} vs the street's ${surprise.consensusEps} (snapshot ${surprise.consensusDateKey}, the latest stored STRICTLY BEFORE the ${surprise.announcementDate} announcement — never same-day). ${surprise.provenanceNote}`
          : "No earnings-surprise reading yet — it appears once an announced quarter's stored EPS meets a pre-announcement consensus snapshot (both legs PIT-safe, never fabricated).",
      },
      note: "This consensus view is a pure local read — it refreshes only with the MANUAL analyst sweep (the owner's buttons), never automatically.",
    });
  } catch (err) {
    console.error("[api/analyst-consensus] GET failed:", err);

    return NextResponse.json({ ok: false, error: "Could not read the stored consensus. Try again in a moment." }, { status: 500 });
  }
}
