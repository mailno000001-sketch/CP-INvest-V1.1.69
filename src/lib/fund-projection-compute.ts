import { db } from "@/lib/db";
import { predictForward } from "@/lib/engine/forward-prediction";
import { totalReturnSeries } from "@/lib/engine/fund-rolling";
import { loadIdcwPayoutsForAmfiCode } from "@/lib/market-data/mf-dividend-history";
import {
  projectFundLongHorizon,
  pePercentileRank,
  type HoldingProjectionInput,
  type FundLongProjection,
  type FundBenchmarkInput,
  type FundStyleWatchInput,
  type StartingValuationContext,
  type FundConcentrationInput,
  type FundCopulaBandInput,
} from "@/lib/engine/fund-projection";

import { assessFundStyleDrift, daysBetweenKeys } from "@/lib/engine/fund-style-drift";
import { annualizedVolPct, logReturns, median, sampleStdev } from "@/lib/engine/math";

import { pearsonCorrelation } from "@/lib/engine/bayesian-updates";

import { empiricalTailDependence, TAIL_DEPENDENCE_MIN_PAIRS } from "@/lib/engine/copula-portfolio";
import { buildStockInput } from "@/lib/prediction-inputs";
import { getFundDetail, fundStyleSnapshotHistory } from "@/lib/market-data/mutual-fund-tracker";

import {
  mapFundBenchmark,
  mfSeriesCaveat,
  MF_MARKET_SERIES,
  MF_MARKET_LABEL,
  MF_SERIES_LABELS,
} from "@/lib/market-data/benchmark-broader";

export async function holdingReadiness(h: { stockName: string; ticker: string | null; weightPct: number }): Promise<HoldingProjectionInput> {
  const base = {
    name: h.stockName,
    ticker: h.ticker,
    weightPct: h.weightPct,
  };
  if (!h.ticker) {
    return {
      ...base,
      hasDeepResearch: false,
      hasPrediction: false,
      expectedReturnPct: null,
      dataYears: null,
      flagReason:
        "not in the terminal's NSE+BSE listed universe (unlisted/foreign/ETF instrument) — cannot be deep-researched; estimated only through the fund's realized CAGR",
    };
  }
  const input = await buildStockInput(h.ticker);
  const p = predictForward(input);
  const [co, research] = await Promise.all([
    db.company.findUnique({
      where: { ticker: h.ticker },
      select: { financials: { select: { revenue: true, pat: true } } },
    }),
    db.researchResult.findUnique({ where: { ticker: h.ticker }, select: { ticker: true } }),
  ]);
  const dataYears = co ? co.financials.filter((f) => f.pat != null || f.revenue != null).length : 0;
  const hasDeepResearch = research != null && dataYears >= 1;

  const expectedReturnPct =
    input.earningsCagrPct != null ? input.earningsCagrPct : p.usable ? (p.months[11]?.basePct ?? null) : null;
  const hasPrediction = p.usable || expectedReturnPct != null;
  let flagReason: string | null = null;
  if (!hasDeepResearch) {
    flagReason =
      "no deep-research dossier / stored statements for this holding yet — flagged; estimated only through the fund's realized CAGR";
  } else if (!hasPrediction) {
    flagReason = `${dataYears} year(s) of statements stored — not enough for a holding-level prediction; predicted from available data and the fund's realized CAGR`;
  }
  return {
    ...base,
    hasDeepResearch,
    hasPrediction,
    expectedReturnPct,
    dataYears: dataYears > 0 ? dataYears : null,
    flagReason,
  };
}

export interface FundLongProjectionResult {
  fundId: string;
  schemeName: string;
  amfiCode: string | null;
  tier: string;
  projection: FundLongProjection;
}

const MIN_BENCHMARK_OVERLAP_DAYS = 365;

function daysBetweenDateKeys(a: string, b: string): number | null {
  return daysBetweenKeys(a, b);
}

function annualizedPct(first: number, last: number, elapsedDays: number): number | null {
  if (!(first > 0) || !(last > 0) || elapsedDays <= 0) return null;
  return (Math.pow(last / first, 365.25 / elapsedDays) - 1) * 100;
}

export async function fundBenchmarkComparison(fundId: string): Promise<FundBenchmarkInput | null> {
  try {

    const fund = await db.mutualFund.findUnique({
      where: { id: fundId },
      select: { benchmarkLabel: true, category: true, amfiCode: true },
    });
    const mapped = mapFundBenchmark(fund?.benchmarkLabel ?? null, fund?.category ?? null);

    const [fundFirst, fundLast] = await Promise.all([
      db.fundNavPoint.findFirst({ where: { fundId }, orderBy: { dateKey: "asc" }, select: { dateKey: true } }),
      db.fundNavPoint.findFirst({ where: { fundId }, orderBy: { dateKey: "desc" }, select: { dateKey: true } }),
    ]);
    if (!fundFirst || !fundLast || fundFirst.dateKey > fundLast.dateKey) return null;

    interface SeriesRead {
      symbol: string;
      overlapStart: string;
      overlapEnd: string;

      commonDays: number;
      overlapYears: number | null;
      cagrPct: number | null;
    }
    const measureSeries = async (symbol: string): Promise<SeriesRead | null> => {
      const [first, last] = await Promise.all([
        db.benchmarkRow.findFirst({ where: { symbol }, orderBy: { dateKey: "asc" }, select: { dateKey: true, close: true } }),
        db.benchmarkRow.findFirst({ where: { symbol }, orderBy: { dateKey: "desc" }, select: { dateKey: true, close: true } }),
      ]);
      if (!first || !last || first.dateKey > last.dateKey) return null;
      const overlapStart = fundFirst.dateKey > first.dateKey ? fundFirst.dateKey : first.dateKey;
      const overlapEnd = fundLast.dateKey < last.dateKey ? fundLast.dateKey : last.dateKey;
      if (overlapStart > overlapEnd) {
        return { symbol, overlapStart, overlapEnd, commonDays: 0, overlapYears: 0, cagrPct: null };
      }

      const [benchStart, benchEnd] = await Promise.all([
        db.benchmarkRow.findFirst({ where: { symbol, dateKey: { gte: overlapStart } }, orderBy: { dateKey: "asc" }, select: { dateKey: true, close: true } }),
        db.benchmarkRow.findFirst({ where: { symbol, dateKey: { lte: overlapEnd } }, orderBy: { dateKey: "desc" }, select: { dateKey: true, close: true } }),
      ]);
      if (!benchStart || !benchEnd || benchStart.dateKey > benchEnd.dateKey) {
        return { symbol, overlapStart, overlapEnd, commonDays: 0, overlapYears: 0, cagrPct: null };
      }
      const benchDays = daysBetweenDateKeys(benchStart.dateKey, benchEnd.dateKey);
      if (benchDays == null || benchDays <= 0) {
        return { symbol, overlapStart, overlapEnd, commonDays: 0, overlapYears: 0, cagrPct: null };
      }
      const overlapYears = benchDays / 365.25;
      if (benchDays < MIN_BENCHMARK_OVERLAP_DAYS) {
        return { symbol, overlapStart, overlapEnd, commonDays: benchDays, overlapYears, cagrPct: null };
      }
      const cagrPct = annualizedPct(benchStart.close, benchEnd.close, benchDays);
      return { symbol, overlapStart, overlapEnd, commonDays: benchDays, overlapYears, cagrPct };
    };

    let chosen = await measureSeries(mapped.symbol);
    let name = mapped.label;
    let fallbackNote: string | null = null;
    if ((chosen === null || chosen.cagrPct === null) && mapped.symbol !== MF_MARKET_SERIES) {
      const market = await measureSeries(MF_MARKET_SERIES);
      if (market !== null && (chosen === null || market.commonDays > chosen.commonDays)) {
        fallbackNote =
          chosen === null
            ? `The fund's own mapped benchmark (${MF_SERIES_LABELS[mapped.symbol] ?? mapped.symbol}) has no stored rows yet — the ${MF_MARKET_LABEL} stands in for this read (named, never silent).`
            : `The fund's own mapped benchmark (${MF_SERIES_LABELS[mapped.symbol] ?? mapped.symbol}) shares only ${chosen.commonDays} common day(s) with this fund's stored NAV — the ${MF_MARKET_LABEL} stands in for this read (named, never silent).`;
        chosen = market;
        name = MF_MARKET_LABEL;
      }
    }
    if (chosen === null) {

      return {
        name,
        cagrPct: null,
        overlapYears: null,
        fundCagrPct: null,
        caveat: mfSeriesCaveat(mapped.symbol),
        fallbackNote,
      };
    }

    const navRows = await db.fundNavPoint.findMany({
      where: { fundId, dateKey: { lte: chosen.overlapEnd } },
      orderBy: { dateKey: "asc" },
      select: { dateKey: true, nav: true },
    });
    const navPoints = navRows.map((r) => ({ dateKey: r.dateKey, nav: r.nav }));
    const payouts = fund?.amfiCode != null ? await loadIdcwPayoutsForAmfiCode(fund.amfiCode) : [];
    const tr = totalReturnSeries(navPoints, payouts);

    const fundSeries: Array<{ dateKey: string; value: number }> =
      tr.reinvestedPayouts > 0
        ? tr.series.map((p) => ({ dateKey: p.dateKey, value: p.valuePerUnit }))
        : navPoints.map((p) => ({ dateKey: p.dateKey, value: p.nav }));
    const inWindow = fundSeries.filter((p) => p.dateKey >= chosen.overlapStart && p.dateKey <= chosen.overlapEnd);
    let fundCagrPct: number | null = null;

    if (chosen.cagrPct !== null && inWindow.length >= 2) {
      const firstP = inWindow[0]!;
      const lastP = inWindow[inWindow.length - 1]!;
      const fundDays = daysBetweenDateKeys(firstP.dateKey, lastP.dateKey);
      if (fundDays != null && fundDays > 0) {
        fundCagrPct = annualizedPct(firstP.value, lastP.value, fundDays);
      }
    }

    return {
      name,
      cagrPct: chosen.cagrPct,
      overlapYears: chosen.overlapYears,
      fundCagrPct,
      caveat: mfSeriesCaveat(chosen.symbol),

      ...(fundCagrPct !== null && tr.reinvestedPayouts > 0
        ? { returnBasis: "total-return" as const, reinvestedPayouts: tr.reinvestedPayouts }
        : {}),
      fallbackNote,
    };
  } catch {
    return null;
  }
}

export async function computeFundLongProjection(fundId: string): Promise<FundLongProjectionResult | null> {
  const detail = await getFundDetail(fundId);
  if (!detail) return null;

  const holdings = await Promise.all(detail.holdings.map((h) => holdingReadiness(h)));

  const benchmark = await fundBenchmarkComparison(detail.fund.id);

  const styleWatch = await fundStyleWatchForProjection(detail.fund.id).catch(() => null);

  const startingValuationContext = await buildStartingValuationContext(detail.holdings).catch(() => null);

  const concentration = await fundConcentrationForProjection(detail.holdings).catch(() => null);

  const fundRealizedVolPct = await fundRealizedVolForProjection(detail.fund.id).catch(() => null);

  const copulaBand = await fundCopulaBandForProjection(detail.holdings).catch(() => null);

  const regimeBand = await fundRegimeBandForProjection(detail.fund.id).catch(() => null);
  const projection = projectFundLongHorizon({
    fundName: detail.fund.schemeName,
    category: detail.fund.category ?? null,
    expenseRatioPct: detail.fund.expenseRatioPct,
    holdings,
    fundRealizedCagrPct: detail.navStats?.cagrPct ?? null,
    benchmark,
    styleWatch,
    startingValuationContext,
    concentration,
    fundRealizedVolPct,
    copulaBand,
    regimeBand,
  });
  return {
    fundId: detail.fund.id,
    schemeName: detail.fund.schemeName,
    amfiCode: detail.fund.amfiCode,
    tier: detail.fund.tier,
    projection,
  };
}

const REGIME_BAND_HORIZON_YEARS = 10;

async function fundRegimeBandForProjection(fundId: string): Promise<{ p10FinalPct: number; p90FinalPct: number; horizonYears: number } | null> {
  const rows = await db.fundScenarioOutcome.findMany({
    where: { fundKey: fundId, mode: "LUMPSUM", horizonYears: REGIME_BAND_HORIZON_YEARS },
    orderBy: { asOfKey: "desc" },
    take: 1,
    select: { p10FinalPct: true, p90FinalPct: true },
  });
  const row = rows[0];
  if (
    !row ||
    row.p10FinalPct == null ||
    row.p90FinalPct == null ||
    !Number.isFinite(row.p10FinalPct) ||
    !Number.isFinite(row.p90FinalPct) ||
    row.p10FinalPct <= 0 ||
    row.p90FinalPct <= 0
  ) {
    return null;
  }
  return { p10FinalPct: row.p10FinalPct, p90FinalPct: row.p90FinalPct, horizonYears: REGIME_BAND_HORIZON_YEARS };
}

export async function fundRegimeHalfWidthAnnualPctForProjection(fundId: string): Promise<number | null> {
  try {
    const rows = await db.fundScenarioOutcome.findMany({
      where: { fundKey: fundId, mode: "LUMPSUM", horizonYears: 1 },
      orderBy: { asOfKey: "desc" },
      take: 1,
      select: { p10FinalPct: true, p90FinalPct: true },
    });
    const row = rows[0];
    if (
      !row ||
      row.p10FinalPct == null ||
      row.p90FinalPct == null ||
      !Number.isFinite(row.p10FinalPct) ||
      !Number.isFinite(row.p90FinalPct) ||
      row.p10FinalPct <= 0 ||
      row.p90FinalPct <= 0 ||
      row.p90FinalPct < row.p10FinalPct
    ) {
      return null;
    }

    const halfWidth = (row.p90FinalPct - row.p10FinalPct) / 2;
    if (!Number.isFinite(halfWidth) || halfWidth <= 0) return null;
    return Math.round(halfWidth * 100) / 100;
  } catch {
    return null;
  }
}

export async function fundStyleWatchForProjection(fundId: string): Promise<FundStyleWatchInput | null> {
  const snapshots = await fundStyleSnapshotHistory(fundId);
  if (snapshots == null || snapshots.length === 0) return null;
  const watch = assessFundStyleDrift(snapshots, Date.now());
  const lastChange = watch.managerChanges.length > 0 ? watch.managerChanges[watch.managerChanges.length - 1]! : null;
  const reason =
    watch.status === "MANAGER UNPROVEN"
      ? lastChange != null
        ? `manager unproven (changed ${lastChange.onKey})`
        : "manager unproven"
      : watch.status === "DRIFTING"
        ? "style drifting"
        : null;
  return {
    status: watch.status,
    bandWideningPp: watch.bandWideningPp,
    reason,
    managerTenureDays: watch.managerTenureDays,
    managerSinceKey: watch.managerSinceKey,
    notesCount: watch.notes.length,
  };
}

export async function fundRealizedVolForProjection(fundId: string): Promise<number | null> {
  try {
    const rows = await db.fundNavPoint.findMany({
      where: { fundId },
      orderBy: { dateKey: "asc" },
      select: { dateKey: true, nav: true },
    });
    if (rows.length < 60) return null;

    let navLadder: Array<{ dateKey: string; nav: number }> = rows.map((r) => ({ dateKey: r.dateKey, nav: r.nav }));
    try {
      const fund = await db.mutualFund.findUnique({ where: { id: fundId }, select: { amfiCode: true } });
      const payouts = fund?.amfiCode != null ? await loadIdcwPayoutsForAmfiCode(fund.amfiCode) : [];
      if (payouts.length > 0) {
        const tr = totalReturnSeries(navLadder, payouts);
        if (tr.reinvestedPayouts > 0 && tr.series.length >= 2) {
          navLadder = tr.series.map((p) => ({ dateKey: p.dateKey, nav: p.valuePerUnit }));
        }
      }
    } catch {
    }
    const returns: number[] = [];
    for (let i = 1; i < navLadder.length; i++) {
      const prev = navLadder[i - 1]!;
      const cur = navLadder[i]!;
      if (cur.dateKey === prev.dateKey) continue;
      if (!(prev.nav > 0) || !(cur.nav > 0)) continue;
      returns.push(cur.nav / prev.nav - 1);
    }
    if (returns.length < 30) return null;
    const firstMs = Date.parse(`${navLadder[0]!.dateKey}T00:00:00Z`);
    const lastMs = Date.parse(`${navLadder[navLadder.length - 1]!.dateKey}T00:00:00Z`);
    if (!Number.isFinite(firstMs) || !Number.isFinite(lastMs)) return null;
    const spanYears = (lastMs - firstMs) / (365.25 * 86_400_000);
    if (spanYears < 1) return null;
    const periodsPerYear = returns.length / spanYears;
    const mean = returns.reduce((s, r) => s + r, 0) / returns.length;
    const variance =
      returns.reduce((s, r) => s + (r - mean) * (r - mean), 0) / returns.length;
    const volPct = Math.sqrt(variance) * Math.sqrt(periodsPerYear) * 100;
    if (!Number.isFinite(volPct) || volPct <= 0) return null;
    return Math.round(volPct * 100) / 100;
  } catch {
    return null;
  }
}

export async function fundConcentrationForProjection(
  holdings: Array<{ ticker: string | null; weightPct: number }>,
): Promise<FundConcentrationInput | null> {
  if (holdings.length === 0) return null;
  const weight = (h: { weightPct: number }) => (Number.isFinite(h.weightPct) ? h.weightPct : 0);
  const top5WeightPct = Math.round(
    holdings
      .map(weight)
      .sort((a, b) => b - a)
      .slice(0, 5)
      .reduce((s, w) => s + w, 0) * 10,
  ) / 10;

  const tickers = [...new Set(holdings.filter((h) => h.ticker != null).map((h) => h.ticker as string))];
  if (tickers.length === 0) return { top5WeightPct, topSectorWeightPct: null, topSectorName: null };
  const rows = await db.company.findMany({
    where: { ticker: { in: tickers } },
    select: { ticker: true, sector: true },
  });
  const sectorByTicker = new Map(
    rows.filter((r) => typeof r.sector === "string" && r.sector !== "").map((r) => [r.ticker, r.sector as string]),
  );
  if (sectorByTicker.size === 0) return { top5WeightPct, topSectorWeightPct: null, topSectorName: null };

  const sectorWeight = new Map<string, number>();
  for (const h of holdings) {
    const sector = h.ticker != null ? sectorByTicker.get(h.ticker) : undefined;
    if (sector == null) continue;
    sectorWeight.set(sector, (sectorWeight.get(sector) ?? 0) + weight(h));
  }
  let topSectorName: string | null = null;
  let topSectorWeightPct = 0;
  for (const [name, w] of sectorWeight) {
    if (w > topSectorWeightPct) {
      topSectorWeightPct = w;
      topSectorName = name;
    }
  }
  if (topSectorName == null) return { top5WeightPct, topSectorWeightPct: null, topSectorName: null };
  return { top5WeightPct, topSectorWeightPct: Math.round(topSectorWeightPct * 10) / 10, topSectorName };
}

const COPULA_BAND_MIN_CLOSES = 120;

const COPULA_BAND_MIN_PAIR_OVERLAP = 60;

const COPULA_BAND_MIN_PAIRS = 3;

const COPULA_BAND_CLOSE_WINDOW = 260;

export async function fundCopulaBandForProjection(
  holdings: Array<{ ticker: string | null; weightPct: number }>,
): Promise<FundCopulaBandInput | null> {
  const resolvable = holdings.filter(
    (h) => h.ticker != null && h.ticker !== "" && Number.isFinite(h.weightPct) && h.weightPct > 0,
  );
  if (resolvable.length < 2) return null;

  const closesByTicker = new Map<string, Map<string, number>>();
  for (const h of resolvable) {
    const ticker = h.ticker as string;
    const rows = await db.stockPricePoint.findMany({
      where: { ticker },
      orderBy: { dateKey: "desc" },
      take: COPULA_BAND_CLOSE_WINDOW,
      select: { dateKey: true, close: true, adjustedClose: true },
    });
    if (rows.length < COPULA_BAND_MIN_CLOSES) continue;
    const byDate = new Map<string, number>();
    for (const r of rows) {
      const px =
        r.adjustedClose != null && Number.isFinite(r.adjustedClose) && r.adjustedClose > 0
          ? r.adjustedClose
          : r.close;
      if (px != null && Number.isFinite(px) && px > 0) byDate.set(r.dateKey, px);
    }
    if (byDate.size >= COPULA_BAND_MIN_CLOSES) closesByTicker.set(ticker, byDate);
  }
  if (closesByTicker.size < 2) return null;

  const retsByTicker = new Map<string, Map<string, number>>();
  const volByTicker = new Map<string, number>();
  for (const [ticker, byDate] of closesByTicker) {
    const keys = [...byDate.keys()].sort();
    const closes = keys.map((k) => byDate.get(k)!);
    const rets = logReturns(closes);
    if (rets.length < COPULA_BAND_MIN_CLOSES - 1) continue;
    const vol = annualizedVolPct(sampleStdev(rets));
    if (vol == null || !Number.isFinite(vol) || vol <= 0) continue;
    const rmap = new Map<string, number>();
    for (let i = 1; i < keys.length; i++) rmap.set(keys[i]!, rets[i - 1]!);
    retsByTicker.set(ticker, rmap);
    volByTicker.set(ticker, vol);
  }
  if (volByTicker.size < 2) return null;

  const measured: number[] = [];
  const crashLambdas: number[] = [];
  const tickers = [...volByTicker.keys()];
  for (let i = 0; i < tickers.length; i++) {
    for (let j = i + 1; j < tickers.length; j++) {
      const a = retsByTicker.get(tickers[i]!);
      const b = retsByTicker.get(tickers[j]!);
      if (a == null || b == null) continue;
      const common = [...a.keys()].filter((k) => b.has(k));
      if (common.length < COPULA_BAND_MIN_PAIR_OVERLAP) continue;
      const xs = common.map((k) => a.get(k)!);
      const ys = common.map((k) => b.get(k)!);
      const r = pearsonCorrelation(xs, ys);
      if (r != null && Number.isFinite(r)) measured.push(r);

      if (common.length >= TAIL_DEPENDENCE_MIN_PAIRS) {
        const tail = empiricalTailDependence({ x: xs, y: ys });
        if (tail != null && Number.isFinite(tail.lambdaLower)) crashLambdas.push(tail.lambdaLower);
      }
    }
  }
  const avgCorrelation =
    measured.length >= COPULA_BAND_MIN_PAIRS ? measured.reduce((s, r) => s + r, 0) / measured.length : null;
  const avgCrashTailLambda =
    crashLambdas.length > 0 ? crashLambdas.reduce((s, l) => s + l, 0) / crashLambdas.length : null;

  const assets: Array<{ weightPct: number; volPct: number }> = [];
  for (const h of resolvable) {
    const vol = volByTicker.get(h.ticker as string);
    if (vol == null) continue;
    assets.push({ weightPct: h.weightPct, volPct: Math.round(vol * 100) / 100 });
  }
  if (assets.length < 2) return null;
  return {
    assets,
    avgCorrelation: avgCorrelation == null ? null : Math.round(avgCorrelation * 10000) / 10000,

    avgCrashTailLambda: avgCrashTailLambda == null ? null : Math.round(avgCrashTailLambda * 10000) / 10000,
  };
}

const MIN_UNIVERSE_PE_ROWS = 50;

export async function buildStartingValuationContext(
  holdings: Array<{ ticker: string | null; weightPct: number }>,
): Promise<StartingValuationContext | null> {
  const resolved = holdings.filter((h) => h.ticker != null && Number.isFinite(h.weightPct) && h.weightPct > 0);
  const tickers = [...new Set(resolved.map((h) => h.ticker as string))];

  let peByTicker = new Map<string, number>();
  if (tickers.length > 0) {
    const rows = await db.liveStock.findMany({
      where: { ticker: { in: tickers } },
      select: { ticker: true, pe: true },
    });
    peByTicker = new Map(
      rows
        .filter((r) => r.pe != null && Number.isFinite(r.pe) && r.pe > 0)
        .map((r) => [r.ticker, r.pe as number]),
    );
  }
  let peWeight = 0;
  let peWeightedSum = 0;
  for (const h of resolved) {
    const pe = peByTicker.get(h.ticker as string);
    if (pe != null) {
      peWeight += h.weightPct;
      peWeightedSum += h.weightPct * pe;
    }
  }
  const portfolioWeightedPe = peWeight > 0 ? peWeightedSum / peWeight : null;
  if (portfolioWeightedPe == null) return null;

  const universeRows = await db.liveStock.findMany({
    where: { pe: { gt: 0, lt: 200 } },
    select: { pe: true },
  });
  const universePes = universeRows.map((r) => r.pe as number);
  if (universePes.length < MIN_UNIVERSE_PE_ROWS) return null;

  const universePeMedian = median(universePes);
  const universePePercentile = pePercentileRank(portfolioWeightedPe, universePes);
  if (universePePercentile == null) return null;

  const totalWeight = holdings.reduce((s, h) => s + (Number.isFinite(h.weightPct) ? h.weightPct : 0), 0);
  const coveragePct = totalWeight > 0 ? Math.round((peWeight / totalWeight) * 100) : 0;

  return {
    portfolioWeightedPe: Math.round(portfolioWeightedPe * 10) / 10,
    universePeMedian: universePeMedian != null ? Math.round(universePeMedian * 10) / 10 : null,
    universePePercentile,
    coverageNote: `P/E coverage ${coveragePct}% of weight (live quotes for ${peWeight > 0 ? "the resolved holdings" : "no holding"} only — the rest is not counted, never guessed)`,
  };
}

export async function persistFundLongProjection(fundId: string): Promise<
  | { ok: true; fundId: string; schemeName: string; computedAt: string; coverage: FundLongProjection["coverage"]; basePct: number | null }
  | { ok: false; error: string }
> {
  try {
    const result = await computeFundLongProjection(fundId);
    if (!result) {
      return { ok: false, error: `Mutual fund not found: ${fundId}` };
    }
    const computedAt = new Date();
    await db.fundProjection.upsert({
      where: { fundId: result.fundId },
      create: {
        fundId: result.fundId,
        schemeName: result.schemeName,
        json: JSON.stringify(result.projection),
        computedAt,
      },
      update: {
        schemeName: result.schemeName,
        json: JSON.stringify(result.projection),
        computedAt,
      },
    });
    return {
      ok: true,
      fundId: result.fundId,
      schemeName: result.schemeName,
      computedAt: computedAt.toISOString(),
      coverage: result.projection.coverage,
      basePct: result.projection.basePct,
    };
  } catch (e) {
    return { ok: false, error: (e as Error).message?.slice(0, 160) ?? "fund projection failed" };
  }
}
