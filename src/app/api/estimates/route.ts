import { NextResponse } from "next/server";
import { db } from "@/lib/db";

import { roundTo } from "@/lib/engine/math";

export const dynamic = "force-dynamic";

interface EstimatePoint {
  dateKey: string;
  targetMeanPrice: number | null;
  targetHighPrice: number | null;
  targetLowPrice: number | null;
  numAnalysts: number | null;
  recommendationKey: string | null;
  recommendationMean: number | null;
  epsCurrentYear: number | null;
  epsNextYear: number | null;
  growthNextYearPct: number | null;
  revenueCurrentYearCr: number | null;
  revenueNextYearCr: number | null;
  epsYear2: number | null;
  epsYear3: number | null;
  growthYear2Pct: number | null;
  epsUp7d: number | null;
  epsDown7d: number | null;
  epsUp30d: number | null;
  epsDown30d: number | null;
}

type EstimateSnapshotRow = { [K in keyof EstimatePoint]: EstimatePoint[K] };

function fin(v: number | null): number | null {
  return v != null && Number.isFinite(v) ? v : null;
}

function toPoint(r: EstimateSnapshotRow): EstimatePoint {
  return {
    dateKey: r.dateKey,
    targetMeanPrice: fin(r.targetMeanPrice),
    targetHighPrice: fin(r.targetHighPrice),
    targetLowPrice: fin(r.targetLowPrice),
    numAnalysts: fin(r.numAnalysts),
    recommendationKey: typeof r.recommendationKey === "string" && r.recommendationKey ? r.recommendationKey : null,
    recommendationMean: fin(r.recommendationMean),
    epsCurrentYear: fin(r.epsCurrentYear),
    epsNextYear: fin(r.epsNextYear),
    growthNextYearPct: fin(r.growthNextYearPct),
    revenueCurrentYearCr: fin(r.revenueCurrentYearCr),
    revenueNextYearCr: fin(r.revenueNextYearCr),
    epsYear2: fin(r.epsYear2),
    epsYear3: fin(r.epsYear3),
    growthYear2Pct: fin(r.growthYear2Pct),
    epsUp7d: fin(r.epsUp7d),
    epsDown7d: fin(r.epsDown7d),
    epsUp30d: fin(r.epsUp30d),
    epsDown30d: fin(r.epsDown30d),
  };
}

export async function GET(request: Request) {
  try {
    const url = new URL(request.url);
    const ticker = (url.searchParams.get("ticker") ?? "").trim().toUpperCase();
    if (!ticker) {
      return NextResponse.json(
        { ok: false, error: "Missing ?ticker= — e.g. /api/estimates?ticker=RELIANCE" },
        { status: 400 },
      );
    }

    const rows = await db.analystEstimateSnapshot.findMany({
      where: { ticker },
      orderBy: { dateKey: "asc" },

      take: 730,
    });
    const history: EstimatePoint[] = rows.map(toPoint);
    const latest: EstimatePoint | null = history.length > 0 ? history[history.length - 1] : null;

    const withNext = history.filter((s) => s.epsNextYear !== null);
    let revisionTrend: "UP" | "DOWN" | "FLAT" | null = null;
    let revisionTrendWhy: string;
    if (withNext.length >= 2) {
      const prev = withNext[withNext.length - 2];
      const last = withNext[withNext.length - 1];
      const prevEps = prev.epsNextYear as number;
      const lastEps = last.epsNextYear as number;
      const diff = lastEps - prevEps;
      revisionTrend = diff > 0 ? "UP" : diff < 0 ? "DOWN" : "FLAT";
      revisionTrendWhy =
        `Next-FY consensus EPS ₹${lastEps.toFixed(2)} on ${last.dateKey} vs ₹${prevEps.toFixed(2)} on ${prev.dateKey} — ` +
        (diff === 0 ? "unchanged" : diff > 0 ? `revised up by ₹${diff.toFixed(2)}` : `revised down by ₹${Math.abs(diff).toFixed(2)}`) +
        ".";
    } else {
      revisionTrendWhy =
        `Revision trend needs at least two snapshots carrying a next-FY consensus — ${withNext.length} observation(s) across ${history.length} stored snapshot(s); history builds as daily sweeps run.`;
    }

    const firstObs = withNext.length > 0 ? withNext[0] : null;
    const lastObs = withNext.length > 0 ? withNext[withNext.length - 1] : null;
    const firstEps = firstObs?.epsNextYear ?? null;
    const lastEps = lastObs?.epsNextYear ?? null;
    const driftPct =
      withNext.length >= 2 && firstEps != null && firstEps > 0 && lastEps != null
        ? roundTo(((lastEps - firstEps) / firstEps) * 100, 2)
        : null;

    return NextResponse.json({
      ticker,
      history,
      latest,
      revisionTrend,
      revisionTrendWhy,
      nextEps: {
        first: firstObs ? { dateKey: firstObs.dateKey, value: firstEps } : null,
        last: lastObs ? { dateKey: lastObs.dateKey, value: lastEps } : null,
        driftPct,
        points: withNext.length,
      },
      sparkline: withNext.map((s) => ({ dateKey: s.dateKey, value: s.epsNextYear as number })),
      note:
        history.length > 0
          ? `One snapshot per IST day (first observation of the day wins) — ${history.length} stored, ${history[0].dateKey} → ${latest?.dateKey ?? history[0].dateKey}. Pure local read; history builds as daily sweeps run.`
          : "No estimate snapshots stored for this ticker yet — history builds as daily sweeps run (the manual analyst sweep / FETCH ALL DATA captures the first row; nothing is ever fetched from this read).",
    });
  } catch (err) {
    console.error("[api/estimates] GET failed:", err);
    return NextResponse.json({ ok: false, error: "Could not read the estimate history. Try again in a moment." }, { status: 500 });
  }
}
