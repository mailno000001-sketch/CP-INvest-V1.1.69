import { db } from "@/lib/db";
import { getStockDetail } from "@/lib/analytics-service";
import { predictForward } from "@/lib/engine/forward-prediction";
import { computeTechnicalAnalysis } from "@/lib/engine/technical-analysis";
import { annualizedVolPct, logReturns, sampleStdev } from "@/lib/engine/math";
import { istDateKey } from "@/lib/engine/order-tracking";
import { buildStockInput } from "@/lib/prediction-inputs";
import type { ThesisStatusForExit } from "@/lib/engine/exit-signals";

export const ALERTS_ACTIVE_WINDOW_DAYS = 7;

export interface TickerContext {
  predictionBasePct: number | null;
  predictionConfidence: "LOW" | "MEDIUM" | "HIGH" | null;
  scoreTrendPct: number | null;
  technicalTrend: {
    trend: "UP" | "DOWN" | "SIDEWAYS" | null;
    priceVsSma50Pct: number | null;
    rsiZone: "OVERBOUGHT" | "OVERSOLD" | "NEUTRAL" | null;
  } | null;
  valuationVerdict: string | null;
  coffeeCanStatus: string | null;
  alerts: { urgent: number; watch: number } | null;

  realizedVolPct: number | null;
}

export async function buildTickerContext(ticker: string): Promise<TickerContext> {

  const input = await buildStockInput(ticker);
  const prediction = predictForward(input);
  const predBase = prediction.usable ? (prediction.months[11]?.basePct ?? null) : null;
  const predConf = prediction.usable ? prediction.confidence : null;

  const [points, company] = await Promise.all([
    db.stockPricePoint
      .findMany({
        where: { ticker },
        orderBy: { dateKey: "desc" },
        take: 600,

        select: { dateKey: true, close: true, adjustedClose: true },
      })
      .then((rows) => rows.reverse()),
    db.company.findUnique({ where: { ticker }, select: { price: true } }),
  ]);
  let technicalTrend: TickerContext["technicalTrend"] = null;
  if (points.length > 0) {

    const techPoints = points.map((p) => ({
      dateKey: p.dateKey,
      close: p.close,
      adjustedClose: p.adjustedClose,
    }));
    const readout = computeTechnicalAnalysis(techPoints, { currentPrice: company?.price ?? null });
    technicalTrend = {
      trend: readout.trend,
      priceVsSma50Pct: readout.priceVsSma50Pct,
      rsiZone: readout.rsiZone,
    };
  }

  const realizedVolPct: number | null = (() => {
    if (points.length < 120) return null;
    const closes = points.map((p) => p.adjustedClose ?? p.close);
    const sigma = sampleStdev(logReturns(closes));
    return sigma === null ? null : annualizedVolPct(sigma);
  })();

  let valuationVerdict: string | null = null;
  let coffeeCanStatus: string | null = null;
  try {
    const detail = await getStockDetail(ticker);
    valuationVerdict = detail?.finalReport?.valuationVerdict ?? null;
    coffeeCanStatus = detail?.coffeeCan?.status ?? null;
  } catch {
  }

  const cutoffKey = istDateKey(Date.now() - ALERTS_ACTIVE_WINDOW_DAYS * 86_400_000);
  let alerts: { urgent: number; watch: number } | null = null;
  try {
    const rows = await db.alertEvent.findMany({
      where: { ticker, dateKey: { gte: cutoffKey } },
      select: { severity: true },
    });
    if (rows.length > 0) {
      alerts = {
        urgent: rows.filter((r) => r.severity === "URGENT").length,
        watch: rows.filter((r) => r.severity === "WATCH").length,
      };
    }
  } catch {
  }

  return {
    predictionBasePct: predBase,
    predictionConfidence: predConf,
    scoreTrendPct: input.scoreTrendPct,
    technicalTrend,
    valuationVerdict,
    coffeeCanStatus,
    alerts,
    realizedVolPct,
  };
}

export const THESIS_STATUSES: ReadonlySet<string> = new Set([
  "THESIS STRENGTHENED",
  "THESIS UNCHANGED",
  "THESIS WEAKENING",
  "THESIS BROKEN",
  "INSUFFICIENT DATA",
]);

export function validThesisStatus(status: string | null | undefined): ThesisStatusForExit | null {
  return status != null && THESIS_STATUSES.has(status) ? (status as ThesisStatusForExit) : null;
}
