import { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { computeGoalState } from "@/lib/goal-service";
import { requiredCagrWithProgram } from "@/lib/engine/goal-math";
import { GOAL_FIT_BAND_PP, ADV_LOOKBACK_DAYS, type StoredMcDistribution } from "@/lib/engine/goal-fit";

export interface SankalpPaceContext {

  programPaceFullPct: number | null;

  requiredPaceNowPct: number | null;

  paceUsedPct: number | null;
  bandLowPct: number | null;
  bandHighPct: number | null;

  monthlySipNow: number | null;

  yearsRemaining: number | null;
  horizonYears: number | null;

  paceBasis: string;
}

export async function getSankalpPaceContext(now: Date = new Date()): Promise<SankalpPaceContext> {
  let programPaceFullPct: number | null = null;
  try {
    const state = await computeGoalState(now);
    const profile = state.profile;
    programPaceFullPct = requiredCagrWithProgram({
      startCapital: profile.startCapital,
      monthlySip: profile.monthlySip,
      stepUpPct: profile.stepUpPct,
      targetCorpus: profile.targetCorpus,
      horizonYears: profile.horizonYears,
      assumedCagrPct: profile.assumedCagrPct,
      volPct: profile.volPct,
    });

    const corpusMeasured = state.valuation.corpus !== null && state.requiredCagrNowPct !== null;
    const paceUsed = state.requiredCagrNowPct ?? programPaceFullPct;
    const basis = corpusMeasured
      ? `required pace from TODAY (corpus-aware, the Sankalp view's own number)`
      : state.requiredCagrNowPct !== null || programPaceFullPct !== null
        ? `corpus unvalued — the full-horizon program pace shown instead`
        : `the goal profile could not yield a pace`;
    return {
      programPaceFullPct: programPaceFullPct !== null ? Math.round(programPaceFullPct * 100) / 100 : null,
      requiredPaceNowPct: state.requiredCagrNowPct,
      paceUsedPct: paceUsed !== null ? Math.round(paceUsed * 100) / 100 : null,
      bandLowPct: paceUsed !== null ? Math.round((paceUsed - GOAL_FIT_BAND_PP) * 100) / 100 : null,
      bandHighPct: paceUsed !== null ? Math.round((paceUsed + GOAL_FIT_BAND_PP) * 100) / 100 : null,
      monthlySipNow: state.sipNow,
      yearsRemaining: Math.max(0, Math.floor(state.yearsRemaining)),
      horizonYears: profile.horizonYears,
      paceBasis: basis,
    };
  } catch (e) {
    return {
      programPaceFullPct: null,
      requiredPaceNowPct: null,
      paceUsedPct: null,
      bandLowPct: null,
      bandHighPct: null,
      monthlySipNow: null,
      yearsRemaining: null,
      horizonYears: null,
      paceBasis: `the goal read failed (${(e as Error)?.message ?? "unknown"}) — the fit abstains rather than guess`,
    };
  }
}

export interface McDistributionRowLite extends StoredMcDistribution {
  ticker: string;
  asOfKey: string;
  method: string;
}

export async function getLatestMcDistributions(tickers: string[]): Promise<Map<string, McDistributionRowLite>> {
  const out = new Map<string, McDistributionRowLite>();
  const list = tickers.map((t) => t.trim().toUpperCase()).filter(Boolean);
  if (list.length === 0) return out;
  try {
    const rows = await db.monteCarloOutcome.findMany({
      where: { ticker: { in: list } },
      orderBy: [{ ticker: "asc" }, { asOfKey: "desc" }, { createdAt: "desc" }],
      select: {
        ticker: true,
        asOfKey: true,
        horizonMonths: true,
        baseAnnualPct: true,
        p10AnnualPct: true,
        p50AnnualPct: true,
        p90AnnualPct: true,
        lossProbPct: true,
        prob15Pct: true,
        prob25Pct: true,
        prob43Pct: true,
        method: true,
        createdAt: true,
      },
    });
    for (const r of rows) {
      if (out.has(r.ticker)) continue;
      out.set(r.ticker, {
        ticker: r.ticker,
        asOfKey: r.asOfKey,
        method: r.method,
        horizonMonths: r.horizonMonths,
        baseAnnualPct: r.baseAnnualPct,
        p10AnnualPct: r.p10AnnualPct,
        p50AnnualPct: r.p50AnnualPct,
        p90AnnualPct: r.p90AnnualPct,
        lossProbPct: r.lossProbPct,
        prob15Pct: r.prob15Pct,
        prob25Pct: r.prob25Pct,
        prob43Pct: r.prob43Pct,
      });
    }
  } catch (err) {
    console.debug("goal-fit distributions skip:", err);
  }
  return out;
}

export async function getAdvSharesByTickers(tickers: string[]): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  const list = Array.from(new Set(tickers.map((t) => t.trim().toUpperCase()).filter(Boolean)));
  if (list.length === 0) return out;

  const safe = list.filter((t) => /^[A-Z0-9.\-_&]{1,32}$/.test(t));
  if (safe.length === 0) return out;
  const sql = Prisma.sql`SELECT ticker, AVG(volume) AS avgVolume FROM (
      SELECT ticker, volume, ROW_NUMBER() OVER (PARTITION BY ticker ORDER BY dateKey DESC) AS rn
      FROM StockPricePoint WHERE volume IS NOT NULL AND ticker IN (${Prisma.join(safe)})
    ) WHERE rn <= ${ADV_LOOKBACK_DAYS} GROUP BY ticker`;
  try {
    const rows = (await db.$queryRaw(sql)) as Array<{ ticker: string; avgVolume: number | bigint | null }>;
    for (const r of rows) {
      const v = typeof r.avgVolume === "bigint" ? Number(r.avgVolume) : r.avgVolume;
      if (typeof v === "number" && Number.isFinite(v) && v > 0) out.set(r.ticker, v);
    }
  } catch (err) {
    console.debug("goal-fit adv skip:", err);
  }
  return out;
}
