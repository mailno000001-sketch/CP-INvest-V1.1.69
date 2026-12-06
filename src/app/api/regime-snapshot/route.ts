import { NextResponse } from "next/server";

import { istDateKey } from "@/lib/engine/order-tracking";
import { db } from "@/lib/db";
import { assessMarketRegime, type MarketFlowRow, type IndicatorRow, type MacroSeriesInput } from "@/lib/engine/market-regime";
import { vixPercentile } from "@/lib/engine/india-vix";
import { buildDeployPlan } from "@/lib/engine/deployment-scheduler";
import { buildSeasonalityAtlas } from "@/lib/engine/seasonality";
import { gsecCurveSpreadPct, getIndiaVixSeries, INDIA_VIX_NAME } from "@/lib/market-data/market-indicators";
import { getLatestBreadth, computeMarketBreadth } from "@/lib/market-data/breadth-compute";
import { getUniverseDeliveryRead } from "@/lib/market-data/bhavcopy-delivery";

import { macroEventCalendar } from "@/lib/engine/macro-event-calendar";

import { indexEarnings, type IndexSeriesPoint } from "@/lib/engine/index-earnings";

import { getStoredPcrSeries } from "@/lib/market-data/options-oi";
import { ensureGoalProfile } from "@/lib/goal-service";
import { cagr } from "@/lib/engine/math";

export const dynamic = "force-dynamic";

export async function GET() {
  try {

    const vixSeries = await getIndiaVixSeries();
    const vixLatest = vixSeries.length ? vixSeries[vixSeries.length - 1]! : null;
    const vixRead = vixLatest ? vixPercentile(vixLatest.value, vixSeries.map((v) => v.value)) : { percentilePct: null, zone: null, note: "the India VIX series is not stored yet — run FETCH ALL (the market stage fetches ^INDIAVIX)" };

    await computeMarketBreadth();
    const breadth = await getLatestBreadth();

    const delivery = await getUniverseDeliveryRead();

    const pcrSeries = await getStoredPcrSeries("NIFTY", 1);
    const pcrLatest = pcrSeries.length ? pcrSeries[pcrSeries.length - 1]! : null;
    const optionsPcrLeg = pcrLatest ? { latest: pcrLatest.value, asOfKey: pcrLatest.dateKey } : null;

    const flowsRaw = await db.marketFlowDay.findMany({ orderBy: { dateKey: "desc" }, take: 45 });
    const gsecRaw = await db.marketIndicatorPoint.findMany({ where: { name: "GSEC_10Y" }, orderBy: { dateKey: "desc" }, take: 45 });
    const readSeries = async (name: string): Promise<IndicatorRow[]> => {
      const rows = await db.marketIndicatorPoint.findMany({ where: { name }, orderBy: { dateKey: "desc" }, take: 45 });
      return rows.map((g) => ({ dateKey: g.dateKey, value: g.value })).reverse();
    };
    let regime = null as Awaited<ReturnType<typeof assessMarketRegime>> | null;
    if (flowsRaw.length > 0 || gsecRaw.length > 0) {
      const flows: MarketFlowRow[] = flowsRaw
        .map((f) => ({ dateKey: f.dateKey, fiiNetCr: f.fiiNetCr, diiNetCr: f.diiNetCr, niftyClose: f.niftyClose }))
        .reverse();
      const gsec: IndicatorRow[] = gsecRaw.map((g) => ({ dateKey: g.dateKey, value: g.value })).reverse();
      const macro: MacroSeriesInput = {
        repoRate: await readSeries("REPO_RATE"),
        cpiYoy: await readSeries("CPI_YOY"),
        brentCrude: await readSeries("BRENT_CRUDE"),
        usdInr: await readSeries("USDINR"),
      };
      regime = assessMarketRegime(
        flows,
        gsec,
        undefined,
        macro,
        null,
        {
          vix: vixLatest
            ? { latestPct: vixLatest.value, percentilePct: vixRead.percentilePct, zone: vixRead.zone }
            : null,
          breadth: breadth
            ? { compositePct: breadth.compositePct, zone: breadth.zone, universeCount: breadth.universeCount, asOfKey: breadth.asOfKey }
            : null,
          delivery: delivery.asOfKey !== null
            ? { universeMedianPercentilePct: delivery.universeMedianPercentilePct, asOfKey: delivery.asOfKey }
            : null,

          optionsPcr: optionsPcrLeg,
        },
      );
    }

    let deployAmount: number | null = null;
    try {
      const profile = await ensureGoalProfile();

      deployAmount = profile.monthlySip;
    } catch {
      deployAmount = null;
    }
    const deployPlan =
      deployAmount !== null
        ? buildDeployPlan({
            amountRupees: deployAmount,
            vixZone: vixRead.zone,
            breadthZone: breadth?.zone ?? null,
            regimeTiltPct: regime?.regimeTiltPct ?? null,
          })
        : { usable: false, reason: "no goal profile — the plan abstains", bias: "BASE", trancheCount: 0, tranches: [], policyNote: "" };

    const niftyRows = await db.marketIndicatorPoint.findMany({
      where: { name: "NIFTY_50" },
      orderBy: { dateKey: "asc" },
      select: { dateKey: true, value: true },
    });
    const monthly: Array<{ yearMonth: string; returnPct: number }> = [];
    {

      const byMonth = new Map<string, { dateKey: string; value: number }>();
      for (const r of niftyRows) {
        if (typeof r.value !== "number" || !Number.isFinite(r.value) || r.value <= 0) continue;
        const ym = r.dateKey.slice(0, 7);
        const prev = byMonth.get(ym);
        if (!prev || r.dateKey > prev.dateKey) byMonth.set(ym, { dateKey: r.dateKey, value: r.value });
      }
      const anchors = [...byMonth.entries()].sort((a, b) => (a[0] < b[0] ? -1 : 1));
      for (let i = 1; i < anchors.length; i++) {
        const prev = anchors[i - 1]!;
        const cur = anchors[i]!;
        const years = (new Date(`${cur[1].dateKey}T00:00:00Z`).getTime() - new Date(`${prev[1].dateKey}T00:00:00Z`).getTime()) / (365.25 * 24 * 3600 * 1000);
        const ret = cagr(prev[1].value, cur[1].value, years);
        if (ret !== null) monthly.push({ yearMonth: cur[0], returnPct: ret });
      }
    }
    const seasonality = monthly.length >= 24 ? buildSeasonalityAtlas(monthly) : null;

    let indexEarningsBlock: ReturnType<typeof indexEarnings> | null = null;
    try {
      const [levelRows, peRows, gsecRows] = await Promise.all([
        db.marketIndicatorPoint.findMany({ where: { name: "NIFTY_50" }, orderBy: { dateKey: "asc" }, select: { dateKey: true, value: true } }),
        db.marketIndicatorPoint.findMany({ where: { name: "NIFTY50_PE" }, orderBy: { dateKey: "asc" }, select: { dateKey: true, value: true } }),
        db.marketIndicatorPoint.findMany({ where: { name: "GSEC_10Y" }, orderBy: { dateKey: "asc" }, select: { dateKey: true, value: true } }),
      ]);
      const toPts = (rows: Array<{ dateKey: string; value: number }>): IndexSeriesPoint[] =>
        rows.filter((r) => typeof r.value === "number" && Number.isFinite(r.value)).map((r) => ({ date: r.dateKey, value: r.value }));
      indexEarningsBlock = indexEarnings(toPts(levelRows), toPts(peRows), toPts(gsecRows));
    } catch (err) {
      console.error("regime-snapshot index-earnings read failed", err);
      indexEarningsBlock = null;
    }

    return NextResponse.json({
      asOfKey: istDateKey(Date.now()),
      vix: {
        seriesName: INDIA_VIX_NAME,
        latestPct: vixLatest?.value ?? null,
        latestDateKey: vixLatest?.dateKey ?? null,
        observations: vixSeries.length,
        ...vixRead,
      },
      breadth,
      delivery: {
        asOfKey: delivery.asOfKey,
        universeCount: delivery.universeCount,
        universeMedianPercentilePct: delivery.universeMedianPercentilePct,
        medianDeliveryPct: delivery.medianDeliveryPct,
        notable: delivery.notable.map((n) => ({ ticker: n.ticker, ...n.reading })),
        note: delivery.note,
      },
      regime: regime
        ? {
            regimeTiltPct: regime.regimeTiltPct,
            verdict: regime.verdict,
            why: regime.why,
            notes: regime.notes,
            fiiVerdict: regime.fiiVerdict,
            diiVerdict: regime.diiVerdict,
            gsecVerdict: regime.gsecVerdict,
            gsecYieldPct: regime.gsecYieldPct,
            macroSummary: regime.macroSummary ?? null,
          }
        : null,
      deploy: deployPlan,

      curve: await gsecCurveSpreadPct(),
      seasonality: seasonality
        ? { months: seasonality.months, significantCount: seasonality.significantCount, note: seasonality.note, monthlyObservations: monthly.length }
        : null,

      indexEarnings: indexEarningsBlock,

      macroEvent: macroEventCalendar(istDateKey(Date.now())),
      note: "The multi-asset regime v2 (flows + G-sec + macro + VIX + breadth + delivery + the index-level NIFTY PCR leg) with every leg's provenance. The PCR leg is INDEX-LEVEL only (the owner's 2026-10-28 order — never per-instrument F&O). Master-plan Phase 2 (2026-11-08): the live prediction path now carries these SAME v2 legs in its own regime call (each honest-absent without rows, named in the prediction's provenance note; the accuracy ledger keeps grading — the evidence loop stays armed). The deployment plan is ADVISORY-ONLY. The seasonality labels are decided by the Benjamini–Hochberg FDR gate, never by the best story. The macro event calendar is a static convention read (never confirmed dates).",
    });
  } catch (error) {
    console.error("regime-snapshot error", error);
    return NextResponse.json({ ok: false, error: "Failed to build the regime snapshot" }, { status: 500 });
  }
}
