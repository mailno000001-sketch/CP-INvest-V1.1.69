import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { resolveFundId } from "@/lib/api-helpers";
import { computeFundRiskMetrics, type FundRiskMetricsResult } from "@/lib/engine/fund-risk-metrics";
import { totalReturnSeries } from "@/lib/engine/fund-rolling";
import { loadIdcwPayoutsForAmfiCode } from "@/lib/market-data/mf-dividend-history";
import { riskDisciplinePillar, fundScoreOfPillars, type FundLite, type FundPillar } from "@/lib/engine/mutual-fund";
import { buildMfInvestorScores, type MfInvestorRiskMetrics, type MfInvestorRiskPeerMedians } from "@/lib/engine/mf-investor-scores";
import { categoryMediansFromDb, loadRiskPeerMediansFromDb } from "@/lib/market-data/mutual-fund-tracker";

import {
  mapFundBenchmark,
  MF_MARKET_SERIES,
  MF_MARKET_LABEL,
} from "@/lib/market-data/benchmark-broader";

export const dynamic = "force-dynamic";

const CACHE_TTL_MS = 60 * 60 * 1000;

interface CachedRiskMetrics {
  at: number;
  payload: {
    ok: true;
    metrics: FundRiskMetricsResult;
    coverage: FundRiskMetricsResult["coverage"];
    benchmarkLabel: string;
    riskFreePct: number | null;
  };
}

const cache = new Map<string, CachedRiskMetrics>();

async function writeBackRiskMetrics(
  fundId: string,
  metrics: FundRiskMetricsResult,
): Promise<void> {
  try {
    const row = await db.mutualFund.findUnique({
      where: { id: fundId },
      select: { analysisJson: true },
    });
    if (!row?.analysisJson) return;
    let analysis: Record<string, unknown>;
    try {
      analysis = JSON.parse(row.analysisJson) as Record<string, unknown>;
      if (analysis == null || typeof analysis !== "object" || Array.isArray(analysis)) return;
    } catch {
      return;
    }
    if (analysis.riskMetrics != null) return;
    const usable =
      metrics.volPct != null || metrics.sharpe != null || metrics.sortino != null ||
      metrics.alphaPct != null || metrics.betaPct != null || metrics.trackingErrorPct != null;
    if (!usable) return;
    const riskMetrics: MfInvestorRiskMetrics = {
      volPct: metrics.volPct,
      sharpe: metrics.sharpe,
      sortino: metrics.sortino,
      alphaPct: metrics.alphaPct,
      betaPct: metrics.betaPct,
      trackingErrorPct: metrics.trackingErrorPct,
    };
    analysis.riskMetrics = riskMetrics;

    const fund = await db.mutualFund.findUnique({
      where: { id: fundId },
      select: {
        schemeName: true,
        amfiCode: true,
        fundHouse: true,
        category: true,
        tier: true,
        nav: true,
        navDate: true,
        aumCr: true,
        expenseRatioPct: true,
        portfolioTurnoverPct: true,
        return1yPct: true,
        return3yCagrPct: true,
        return5yCagrPct: true,
        returnSiP5yXirrPct: true,
        riskLevel: true,
        fundManager: true,
        inceptionDateKey: true,
      },
    });
    if (fund == null) {
      await db.mutualFund.update({
        where: { id: fundId },
        data: { analysisJson: JSON.stringify(analysis) },
      });
      return;
    }
    const holdingsRows = await db.fundHolding.findMany({
      where: { fundId },
      select: { stockName: true, ticker: true, weightPct: true },
    });
    const fundLite: FundLite = {
      schemeName: fund.schemeName,
      amfiCode: fund.amfiCode,
      fundHouse: fund.fundHouse,
      category: fund.category,
      tier: fund.tier,
      nav: fund.nav,
      navDate: fund.navDate,
      aumCr: fund.aumCr,
      expenseRatioPct: fund.expenseRatioPct,
      portfolioTurnoverPct: fund.portfolioTurnoverPct ?? null,
      return1yPct: fund.return1yPct,
      return3yCagrPct: fund.return3yCagrPct,
      return5yCagrPct: fund.return5yCagrPct,
      returnSiP5yXirrPct: fund.returnSiP5yXirrPct,
      riskLevel: fund.riskLevel,
      fundManager: fund.fundManager,
      inceptionDateKey: fund.inceptionDateKey,
      fundScore: null,
    };
    const holdingsLite = holdingsRows.map((h) => ({ stockName: h.stockName, ticker: h.ticker, weightPct: h.weightPct }));

    const riskPillar = riskDisciplinePillar(fundLite, riskMetrics);
    let fundScoreRescored: number | null = null;
    if (Array.isArray(analysis.pillars)) {
      const pillars = (analysis.pillars as FundPillar[]).filter((p) => p != null && typeof p.label === "string");
      const idx = pillars.findIndex((p) => p.label === "RISK DISCIPLINE");
      if (idx >= 0) pillars[idx] = riskPillar;
      else pillars.push(riskPillar);
      analysis.pillars = pillars;
      const rescored = fundScoreOfPillars(pillars);
      analysis.scoreCoverage = rescored.scoreCoverage;
      fundScoreRescored = rescored.score;
    }

    const medians = await categoryMediansFromDb();
    const catMed = medians.get(fund.category ?? "") ?? { return3y: null, return5y: null };
    const riskPeerMedians: MfInvestorRiskPeerMedians | null = fund.category != null
      ? await loadRiskPeerMediansFromDb(fund.category, fundId)
      : null;
    analysis.investorScores = buildMfInvestorScores({
      fund: fundLite,
      holdings: holdingsLite,
      categoryMedians: catMed,
      riskMetrics,
      riskPeerMedians,
    });

    await db.mutualFund.update({
      where: { id: fundId },
      data: fundScoreRescored != null
        ? { analysisJson: JSON.stringify(analysis), fundScore: fundScoreRescored }
        : { analysisJson: JSON.stringify(analysis) },
    });
  } catch {
  }
}

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const fundId = await resolveFundId(id);
    if (!fundId) {
      return NextResponse.json({ ok: false, error: "Fund not found" }, { status: 404 });
    }

    const hit = cache.get(fundId);
    if (hit && Date.now() - hit.at < CACHE_TTL_MS) {
      return NextResponse.json(hit.payload);
    }

    const fund = await db.mutualFund.findUnique({
      where: { id: fundId },
      select: { benchmarkLabel: true, category: true, amfiCode: true, analysisJson: true },
    });
    const mapped = mapFundBenchmark(fund?.benchmarkLabel ?? null, fund?.category ?? null);

    const [navRows, benchRows, gsec] = await Promise.all([
      db.fundNavPoint.findMany({ where: { fundId }, orderBy: { dateKey: "asc" }, select: { dateKey: true, nav: true } }),
      db.benchmarkRow.findMany({ where: { symbol: mapped.symbol }, orderBy: { dateKey: "asc" }, select: { dateKey: true, close: true } }),
      db.marketIndicatorPoint.findFirst({ where: { name: "GSEC_10Y" }, orderBy: { dateKey: "desc" }, select: { value: true } }),
    ]);

    const payouts = fund?.amfiCode != null ? await loadIdcwPayoutsForAmfiCode(fund.amfiCode) : [];
    const navPoints = navRows.map((r) => ({ dateKey: r.dateKey, nav: r.nav }));
    const tr = totalReturnSeries(navPoints, payouts);
    const useTotalReturn = tr.reinvestedPayouts > 0 && tr.series.length >= 2;
    const fundNavInput = useTotalReturn
      ? tr.series.map((p) => ({ dateKey: p.dateKey, nav: p.valuePerUnit }))
      : navPoints;
    const returnBasis: { basis: "total-return" | "raw-nav"; reinvestedPayouts: number; note: string } = {
      basis: useTotalReturn ? "total-return" : "raw-nav",
      reinvestedPayouts: tr.reinvestedPayouts,
      note: useTotalReturn
        ? `IDCW total return: ${tr.reinvestedPayouts} stored payout(s) reinvested at the ex-date NAV — a payout scheme's raw-NAV returns understate themselves (the drawer's chart may still show raw NAV)`
        : payouts.length > 0
          ? `payout rows exist but none reinvestable inside the stored NAV window (${tr.skippedPayouts} before the first stored NAV) — raw NAV stands, named`
          : "no stored payout rows for this scheme — raw NAV stands (growth schemes have none to reinvest; the IDCW lane fills as sweeps run)",
    };

    const riskFreePct = gsec != null && Number.isFinite(gsec.value) ? gsec.value : null;
    let benchSeries = benchRows.map((r) => ({ dateKey: r.dateKey, close: r.close }));
    let benchmarkLabel = mapped.label;
    let metrics = computeFundRiskMetrics({
      fundNav: fundNavInput,
      bench: benchSeries,
      riskFreePct,
    });

    if (mapped.matched && mapped.symbol !== MF_MARKET_SERIES && metrics.coverage.commonPoints < 250) {
      const marketRows = await db.benchmarkRow.findMany({ where: { symbol: MF_MARKET_SERIES }, orderBy: { dateKey: "asc" }, select: { dateKey: true, close: true } });
      const marketMetrics = computeFundRiskMetrics({
        fundNav: fundNavInput,
        bench: marketRows.map((r) => ({ dateKey: r.dateKey, close: r.close })),
        riskFreePct,
      });
      if (marketMetrics.coverage.commonPoints > metrics.coverage.commonPoints) {
        benchSeries = marketRows.map((r) => ({ dateKey: r.dateKey, close: r.close }));
        benchmarkLabel = `${mapped.label} — but the stored proxy carries only ${metrics.coverage.commonPoints} common point(s) with this fund's NAV (the engine's 250-point gate refuses it), so the ${MF_MARKET_LABEL} stands in for this read (named, never silent)`;
        metrics = marketMetrics;
      }
    }

    const payload = {
      ok: true as const,
      metrics,
      coverage: metrics.coverage,
      benchmarkLabel,
      riskFreePct,
      returnBasis,
    };
    await writeBackRiskMetrics(fundId, metrics);
    if (cache.size > 512) cache.clear();
    cache.set(fundId, { at: Date.now(), payload });
    return NextResponse.json(payload);
  } catch (error) {
    console.error("fund risk-metrics error", error);
    return NextResponse.json({ ok: false, error: "Risk metrics read failed" }, { status: 500 });
  }
}
