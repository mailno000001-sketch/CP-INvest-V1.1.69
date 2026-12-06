import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { assessAnalystRevisions, type EstimateSnapshot, type AnalystRevisionResult } from "@/lib/engine/analyst-revision";
import { assessMarketRegime, type MarketFlowRow, type IndicatorRow } from "@/lib/engine/market-regime";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    const url = new URL(request.url);
    const ticker = (url.searchParams.get("ticker") ?? "").trim().toUpperCase();
    if (!ticker) {
      return NextResponse.json({ ok: false, error: "Missing ?ticker" }, { status: 400 });
    }

    const company = await db.company.findUnique({
      where: { ticker },
      select: { price: true },
    });
    const live = await db.liveStock.findUnique({ where: { ticker }, select: { price: true } });
    const price = company?.price ?? live?.price ?? null;

    let revision: AnalystRevisionResult | null = null;
    const snaps = await db.analystEstimateSnapshot.findMany({
      where: { ticker },
      orderBy: { dateKey: "asc" },

      take: 730,
    });
    if (snaps.length > 0) {
      const snapshots: EstimateSnapshot[] = snaps.map((s) => ({
        dateKey: s.dateKey,
        targetMeanPrice: s.targetMeanPrice,
        epsCurrentYear: s.epsCurrentYear,
        epsNextYear: s.epsNextYear,
        growthNextYearPct: s.growthNextYearPct,
        recommendationKey: s.recommendationKey,
        recommendationMean: s.recommendationMean,
        numAnalysts: s.numAnalysts,
        epsUp7d: s.epsUp7d,
        epsDown7d: s.epsDown7d,
        epsUp30d: s.epsUp30d,
        epsDown30d: s.epsDown30d,
      }));
      revision = assessAnalystRevisions({ ticker, price, snapshots });
    }

    const surveillance = await db.surveillanceFlag.findMany({
      where: { ticker },
      orderBy: { updatedAt: "desc" },
      select: { framework: true, stage: true, direction: true, effectiveDate: true, updatedAt: true },
    });

    const surveillanceHistory = await db.surveillanceFlagHistory.findMany({
      where: { ticker },
      orderBy: { lastSeenKey: "desc" },
      select: { framework: true, stage: true, firstSeenKey: true, lastSeenKey: true, timesSeen: true },
    });

    const [flowsRaw, gsecRaw] = await Promise.all([
      db.marketFlowDay.findMany({ orderBy: { dateKey: "desc" }, take: 45 }),
      db.marketIndicatorPoint.findMany({ where: { name: "GSEC_10Y" }, orderBy: { dateKey: "desc" }, take: 45 }),
    ]);
    const flows: MarketFlowRow[] = flowsRaw.slice().reverse().map((f) => ({
      dateKey: f.dateKey,
      fiiNetCr: f.fiiNetCr,
      diiNetCr: f.diiNetCr,
      niftyClose: f.niftyClose,
    }));
    const gsec: IndicatorRow[] = gsecRaw.slice().reverse().map((g) => ({ dateKey: g.dateKey, value: g.value }));
    const regime = assessMarketRegime(flows, gsec);

    return NextResponse.json({
      ticker,
      computedAt: new Date().toISOString(),
      revision,
      surveillance,
      surveillanceHistory,
      regimeTiltPct: flows.length ? regime.regimeTiltPct : null,
      note: [
        revision ? null : "No analyst-estimate history yet — the sweep builds one snapshot per day from its first run (FETCH ALL DATA or the engine-refresh pass).",
        surveillance.length ? null : "Not under exchange surveillance (ASM/GSM lists are swept per pass).",
        surveillanceHistory.length
          ? `Surveillance history: ${surveillanceHistory.length} flag(s) observed in the last 6 months (archive since ${surveillanceHistory[surveillanceHistory.length - 1].firstSeenKey}).`
          : null,
      ]
        .filter((x): x is string => x !== null)
        .join(" "),
    });
  } catch (err) {
    console.error("[api/stock-context] GET failed:", err);
    return NextResponse.json({ ok: false, error: "Stock context failed — could not read the stored history. Try again in a moment." }, { status: 500 });
  }
}
