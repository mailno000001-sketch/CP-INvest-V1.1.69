import { db } from "@/lib/db";
import { getStockDetail } from "@/lib/analytics-service";
import {
  buildAnalogues,
  shortHorizonBaseRates,
  type AnalogueCandidate,
  type AnalogueResult,
  type AnalogueTarget,
  type ShortHorizonBaseRates,
  type ShortHorizonMember,
} from "@/lib/engine/analogue-engine";
import { computeDrawdownExpectation, type DrawdownExpectationResult } from "@/lib/engine/drawdown-expectation";
import {
  closeAtOrBefore,
  closeNear,
  HORIZON_MATCH_TOLERANCE_DAYS,
  type PricePointLite,
} from "@/lib/engine/event-price-impact";
import { cagr as cagrPct, maxDrawdownPct, mean } from "@/lib/engine/math";
import { roce } from "@/lib/engine/metrics";
import type { YearlyFinancials } from "@/lib/engine/types";

export interface AnalogueComputeResult {
  ticker: string;
  name: string;
  target: AnalogueTarget;
  result: AnalogueResult;

  shortHorizon: ShortHorizonBaseRates | null;

  shortHorizonNote: string;

  drawdownExpectation: DrawdownExpectationResult | null;

  drawdownNote: string;
}

interface FyRow {
  year: number;
  revenue: number | null;
  ebit: number | null;
  equity: number | null;
  totalDebt: number | null;
  eps: number | null;
}

export async function computeAnalogueForTicker(tickerRaw: string): Promise<AnalogueComputeResult | null> {
  const ticker = tickerRaw.trim().toUpperCase();
  if (!ticker) return null;
  const detail = await getStockDetail(ticker);
  if (!detail) return null;

  const lastComputed = detail.computed[detail.computed.length - 1];
  const target: AnalogueTarget = {
    sector: detail.profile.sector,
    rocePct: lastComputed?.rocePct ?? null,
    revenueCagrPct: detail.growth.revenueCagr5y ?? detail.growth.revenueCagr3y ?? null,
    marketCapCr: detail.profile.marketCapCr ?? null,
  };

  const [fyRows, companyRows] = await Promise.all([
    db.financialYear.findMany({
      orderBy: { year: "asc" },
      select: { companyId: true, year: true, revenue: true, ebit: true, equity: true, totalDebt: true, eps: true },
    }),
    db.company.findMany({ select: { id: true, ticker: true, sector: true, marketCapCr: true, price: true } }),
  ]);

  const companyById = new Map(companyRows.map((c) => [c.id, c]));
  const rowsByCompany = new Map<string, FyRow[]>();
  for (const r of fyRows) {
    const list = rowsByCompany.get(r.companyId) ?? [];
    list.push({
      year: r.year,
      revenue: r.revenue ?? null,
      ebit: r.ebit ?? null,
      equity: r.equity ?? null,
      totalDebt: r.totalDebt ?? null,
      eps: r.eps ?? null,
    });
    rowsByCompany.set(r.companyId, list);
  }

  const candidates: AnalogueCandidate[] = [];
  for (const [companyId, rows] of rowsByCompany) {
    if (rows.length < 10) continue;
    const company = companyById.get(companyId);
    if (!company) continue;
    rows.sort((a, b) => a.year - b.year);

    for (let start = 0; start + 9 < rows.length; start += 5) {
      const entry = rows.slice(start, start + 5);
      const fwd = rows.slice(start + 5, start + 10);

      const entryRoces = entry.map((e, i) => {
        const prev = i > 0 ? entry[i - 1] : start > 0 ? rows[start - 1] : undefined;
        return roce(mapToYearly(e), prev ? mapToYearly(prev) : undefined);
      });
      const entryOk =
        entry.every((e) => e.revenue != null && e.revenue > 0) &&
        entryRoces.every((r) => r !== null && Number.isFinite(r));
      if (!entryOk) continue;

      const roceAvg = mean(entryRoces);
      if (roceAvg == null) continue;

      const fwdRevOk = fwd.every((f) => f.revenue != null && f.revenue > 0);
      const fwdEpsOk = fwd.every((f) => f.eps != null && f.eps > 0);
      if (!fwdRevOk || !fwdEpsOk) continue;
      const fwdRevenueCagr = cagrPct(fwd[0].revenue, fwd[4].revenue, 4);
      const fwdEpsCagr = cagrPct(fwd[0].eps, fwd[4].eps, 4);
      if (fwdRevenueCagr == null || fwdEpsCagr == null) continue;

      let fwdEpsCagr10y: number | null = null;
      if (start + 14 < rows.length) {
        const ten = rows.slice(start + 5, start + 15);
        if (ten.every((f) => f.eps != null && f.eps > 0)) {
          fwdEpsCagr10y = cagrPct(ten[0].eps, ten[9].eps, 9);
        }
      }

      candidates.push({
        ticker: company.ticker,
        sector: company.sector,
        entryYear: entry[0].year,
        rocePct: roceAvg,
        revenueCagrPct: cagrPct(entry[0].revenue, entry[4].revenue, 4) ?? 0,

        marketCapCr: company.marketCapCr ?? null,
        forwardRevenueCagrPct: fwdRevenueCagr,
        forwardEpsCagrPct: fwdEpsCagr,
        forwardEpsCagr10yPct: fwdEpsCagr10y,
      });
    }
  }

  const result = buildAnalogues(target, candidates);

  const { shortHorizon, shortHorizonNote, drawdownExpectation, drawdownNote } =
    await computePriceBackedSections(ticker, result, companyRows);

  return {
    ticker,
    name: detail.profile.name,
    target,
    result,
    shortHorizon,
    shortHorizonNote,
    drawdownExpectation,
    drawdownNote,
  };
}

const FORWARD_WINDOW_DAYS = 5 * 365 + 1;

const MIN_DRAWDOWN_CLOSES = 30;

function forwardAnchorKey(entryYear: number): string {
  return `${entryYear + 4}-04-01`;
}

function addDaysKey(dateKey: string, days: number): string {
  return new Date(Date.parse(`${dateKey}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
}

function return12mPct(series: readonly PricePointLite[], anchorKey: string): number | null {
  const base = closeAtOrBefore(series, anchorKey);
  if (base == null) return null;
  const horizon = closeNear(series, addDaysKey(anchorKey, 365), HORIZON_MATCH_TOLERANCE_DAYS, base.dateKey);
  if (horizon == null || base.close <= 0) return null;
  return ((horizon.close / base.close - 1) * 100);
}

async function computePriceBackedSections(
  ticker: string,
  result: AnalogueResult,
  companyRows: Array<{ ticker: string; price: number | null }>,
): Promise<{
  shortHorizon: ShortHorizonBaseRates | null;
  shortHorizonNote: string;
  drawdownExpectation: DrawdownExpectationResult | null;
  drawdownNote: string;
}> {
  const matches = result.matches;
  if (matches.length === 0) {
    return {
      shortHorizon: null,
      shortHorizonNote: "no matched companies — the 12-month base rate needs the analogue study's own matches first",
      drawdownExpectation: null,
      drawdownNote: "no matched companies — the drawdown expectation needs the analogue study's own matches first",
    };
  }

  let benchmark: PricePointLite[] = [];
  try {
    const benchRows = await db.stockPricePoint.findMany({
      where: { ticker: "NIFTYBEES" },
      orderBy: { dateKey: "asc" },
      select: { dateKey: true, close: true },
    });
    benchmark = benchRows.filter((r) => r.close > 0).map((r) => ({ dateKey: r.dateKey, close: r.close }));
  } catch {
    benchmark = [];
  }

  const members: ShortHorizonMember[] = [];
  const drawdowns: number[] = [];
  let priceCovered = 0;

  for (const m of matches) {
    const anchorKey = forwardAnchorKey(m.entryYear);
    const windowEndKey = addDaysKey(anchorKey, FORWARD_WINDOW_DAYS);
    let rows: Array<{ dateKey: string; close: number }> = [];
    try {
      rows = await db.stockPricePoint.findMany({
        where: {
          ticker: m.ticker,
          dateKey: { gte: addDaysKey(anchorKey, -14), lte: windowEndKey },
        },
        orderBy: { dateKey: "asc" },
        select: { dateKey: true, close: true },
      });
    } catch {
      rows = [];
    }
    if (rows.length === 0) continue;
    priceCovered++;
    const series: PricePointLite[] = rows.filter((r) => r.close > 0).map((r) => ({ dateKey: r.dateKey, close: r.close }));

    const fwd = return12mPct(series, anchorKey);
    const nifty = benchmark.length > 0 ? return12mPct(benchmark, anchorKey) : null;
    members.push({ ticker: m.ticker, forward12mPct: fwd, nifty12mPct: nifty });

    const windowCloses = series.filter((p) => p.dateKey >= anchorKey && p.dateKey <= windowEndKey).map((p) => p.close);
    if (windowCloses.length >= MIN_DRAWDOWN_CLOSES) {
      const dd = maxDrawdownPct(windowCloses);
      if (dd !== null) drawdowns.push(Math.abs(dd));
    }
  }

  let currentPrice: number | null = null;
  const companyRow = companyRows.find((c) => c.ticker === ticker);
  currentPrice = companyRow?.price != null && companyRow.price > 0 ? companyRow.price : null;
  if (currentPrice === null) {
    try {
      const live = await db.liveStock.findUnique({ where: { ticker }, select: { price: true } });
      currentPrice = live?.price != null && live.price > 0 ? live.price : null;
    } catch {
      currentPrice = null;
    }
  }

  let bearBandPct: number | null = null;
  try {
    const snap = await db.predictionSnapshot.findFirst({
      where: { ticker, method: "forward-prediction" },
      orderBy: { createdAt: "desc" },
      select: { bearPct: true },
    });
    bearBandPct = snap?.bearPct != null && Number.isFinite(snap.bearPct) ? Math.abs(snap.bearPct) : null;
  } catch {
    bearBandPct = null;
  }

  const usableMembers = members.filter((x) => x.forward12mPct !== null && x.nifty12mPct !== null).length;
  const shortHorizon = shortHorizonBaseRates(members);
  const shortHorizonNote = shortHorizon
    ? `each member's own 12 months after its entry window, from stored closes (nearest-close); ${usableMembers} of ${matches.length} matches have price coverage`
    : `the 12-month base rate needs ≥5 matched companies with stored prices over their own forward windows — ${priceCovered} of ${matches.length} matches have any price coverage (${usableMembers} with both legs); it fills as the price history deepens`;

  const drawdownExpectation = computeDrawdownExpectation({ cohortDrawdownsPct: drawdowns, currentPrice, bearBandPct });
  const drawdownNote = drawdownExpectation
    ? `peak-to-trough on closes inside each member's own 5-year forward window (≥${MIN_DRAWDOWN_CLOSES} closes required); ${drawdowns.length} of ${matches.length} matches measured`
    : `the drawdown expectation needs ≥3 matched companies with stored prices over their own 5-year forward windows and a current price — measured ${drawdowns.length} drawdown(s) of ${matches.length} matches${currentPrice === null ? ", and the current price is missing" : ""}; it fills as the price history deepens`;

  return { shortHorizon, shortHorizonNote, drawdownExpectation, drawdownNote };
}

function mapToYearly(r: FyRow): YearlyFinancials {
  return {
    fiscalYear: `FY${r.year}`,
    year: r.year,
    revenue: r.revenue,
    ebit: r.ebit,
    equity: r.equity,
    totalDebt: r.totalDebt,
    eps: r.eps,
  };
}
