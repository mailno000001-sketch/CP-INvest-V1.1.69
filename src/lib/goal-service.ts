import { db } from "@/lib/db";
import { Prisma } from "@prisma/client";
import { istDateKey } from "@/lib/market-data/market-indicators";
import { xirr, cagr, roundTo, sampleStdev, annualizedVolPct } from "@/lib/engine/math";
import { triNearestLevelOnOrBefore, BENCHMARK_TRI_CAVEAT } from "@/lib/market-data/benchmark-tri";
import { goalErrorBars, type GoalErrorBarsResult } from "@/lib/engine/goal-error-bars";
import { resolveNearestCloseMove, LEAGUE_EXCLUDED_METHOD } from "@/lib/engine/prediction-accuracy";
import { taxRegimeFor } from "@/lib/engine/indian-tax";
import { backtestBuyRatePct, backtestSellRatePct, BACKTEST_DEFAULT_COSTS } from "@/lib/engine/trade-cost";

import { achievableIr, edgeOverBenchmarkPct } from "@/lib/engine/alpha-budget";
import { compositeWeightFit } from "@/lib/engine/composite-weight-fit";
import { readScoringOutcomeRows } from "@/lib/market-data/scoring-outcome-rows";
import { SCORE_EVIDENCE_SURVIVORSHIP_CAVEAT } from "@/lib/engine/score-ic-spreads";
import {
  programFv,
  investedByYear,
  requiredCagrLumpsum,
  requiredCagrWithProgram,
  glidePath,
  pathPercentile,
  probAtOrAbove,
  milestoneLadder,
  phaseForYear,
  sleeveGlide,
  fourLeverPanel,
  afterExitTaxPacePct,
  phaseBlendedProgramFv,

  goalProgramPathCorpus,
  firstPassageRungs,
  decumulationRead,
  flexProgramFv,
  capacityGlide,
  type GoalMathInput,
  type GoalPhase,
  type GoalRung,
  type GlidePathPoint,
  type SleeveGlide,
  type FourLeverPanel,
} from "@/lib/engine/goal-math";

const RECOMMENDED_GOAL = {
  label: "Sankalp",
  startCapital: 5000000,
  monthlySip: 10000,
  stepUpPct: 10,

  horizonYears: 30,
  targetCorpus: 5e9,
  assumedCagrPct: 22,
  volPct: 20,
  sleeveCorePct: 50,
  sleeveSatellitePct: 50,
  constitutionJson: JSON.stringify({
    maxPositionPct: 10,
    maxSectorPct: 25,
    cashFloorPct: 5,
    drawdownLadder: [
      { atPct: -10, trimToExposurePct: 80 },
      { atPct: -20, trimToExposurePct: 50 },
    ],
    monthlyReview: true,
    yearlyReSign: true,
  }),
  note: "₹50,00,000 → ₹500 Cr in 30 years — the five-rung ladder, walked monthly.",
} as const;

export interface GoalProfileRow {
  id: string;
  label: string;
  startCapital: number;
  startYearKey: string | null;
  monthlySip: number;
  stepUpPct: number;
  horizonYears: number;
  targetCorpus: number;
  assumedCagrPct: number;
  volPct: number;
  sleeveCorePct: number;
  sleeveSatellitePct: number;
  constitutionJson: string;
  note: string | null;

  cashNow: number;

  taxSlabPct: number;
  createdAt: string;
  updatedAt: string;
}

export interface GoalSimulationRow {
  portfolioName: string;
  goalProbPct: number | null;
  goalProbWithSipPct: number | null;
  p50CagrPct: number | null;
}

export interface GoalTruthPack {

  errorBars: GoalErrorBarsResult;

  simulation: {
    horizonYears: number;
    asOfKey: string | null;
    rows: GoalSimulationRow[];
    method: string;
    note: string;
  } | null;

  inflation: {
    cpiLatestPct: number | null;
    cpiAsOfKey: string | null;
    realTargetCorpusTodayRs: number | null;
    realAssumedCagrPct: number | null;
    note: string;
  };

  tax: {
    ltcgPct: number;
    regimeLabel: string;
    corpusGrossRs: number | null;
    corpusNetRs: number | null;
    taxPaidRs: number | null;
    pacePct: number | null;
    pGoalAfterTaxPct: number | null;

    layers: {
      dividendTaxDragPct: number | null;
      rebalanceDragPct: number | null;
      swingStcgDragPct: number | null;
      totalDragPct: number | null;
      note: string;
    } | null;
    note: string;
  };

  baseRates: {
    requiredPacePct: number | null;
    triMeasuredCagrPct: number | null;
    triWindowYears: number | null;
    literature: Array<{ label: string; cagrPct: number; note: string }>;

    achievableIr: {
      ir: number | null;
      shrunkIc: number | null;
      breadthPerYear: number | null;
      edgePct: number | null;
      note: string;
    };
    note: string;
  };

  measuredInputs: {
    assumedCagrPct: number | null;
    volPct: number | null;
    method: string;
  };

  phaseBlended: {
    satellitePacePct: number;
    corePacePct: number;
    corePaceSource: string;
    corpusAtHorizonRs: number | null;
    equivalentPacePct: number | null;
    realizedAveragePacePct: number | null;
    pGoalBlendedPct: number | null;
    note: string;
  } | null;

  firstPassage: ReturnType<typeof firstPassageRungs>;

  decumulation: ReturnType<typeof decumulationRead>;

  journeyFlex: { cleanFv: number | null; withFrictionsFv: number | null; dragPct: number | null; note: string } | null;

  capacityGlide: ReturnType<typeof capacityGlide>;

  engineExpected: {
    stocksPct: number | null;
    stocksCoveredPct: number | null;
    fundsPct: number | null;
    fundsCount: number;
    blendedPct: number | null;
    divergencePp: number | null;
    note: string;
  } | null;

  regimeWalk: {
    pGoalPct: number;
    p10Corpus: number;
    p50Corpus: number;
    p90Corpus: number;
    occupancyPct: { BULL: number; SIDEWAYS: number; BEAR: number };
    paths: number;
    note: string;
  } | null;
}

type PrismaGoalProfile = Awaited<ReturnType<typeof db.goalProfile.findFirst>>;

function toRow(p: NonNullable<PrismaGoalProfile>): GoalProfileRow {
  return {
    id: p.id,
    label: p.label,
    startCapital: p.startCapital,
    startYearKey: p.startYearKey,
    monthlySip: p.monthlySip,
    stepUpPct: p.stepUpPct,
    horizonYears: p.horizonYears,
    targetCorpus: p.targetCorpus,
    assumedCagrPct: p.assumedCagrPct,
    volPct: p.volPct,
    sleeveCorePct: p.sleeveCorePct,
    sleeveSatellitePct: p.sleeveSatellitePct,
    constitutionJson: p.constitutionJson,
    note: p.note,
    cashNow: typeof p.cashNow === "number" && Number.isFinite(p.cashNow) && p.cashNow > 0 ? p.cashNow : 0,
    taxSlabPct: typeof p.taxSlabPct === "number" && Number.isFinite(p.taxSlabPct) && p.taxSlabPct > 0 && p.taxSlabPct <= 100 ? p.taxSlabPct : 30,
    createdAt: p.createdAt.toISOString(),
    updatedAt: p.updatedAt.toISOString(),
  };
}

export async function getActiveGoalProfile(): Promise<GoalProfileRow | null> {
  const p = await db.goalProfile.findFirst({ where: { isActive: true }, orderBy: { createdAt: "desc" } });
  return p ? toRow(p) : null;
}

export async function ensureGoalProfile(): Promise<GoalProfileRow> {
  const existing = await getActiveGoalProfile();
  if (existing) return existing;
  const created = await db.goalProfile.create({ data: { ...RECOMMENDED_GOAL, isActive: true } });
  await db.goalProfileLog.create({
    data: {
      profileId: created.id,
      field: "*",
      newValue: "profile created with the approved Sankalp defaults (Decision Desk D1–D7, 2026-10-21; re-based by Wave J, 2026-10-28: ₹50L start / 30y → ₹500 Cr)",
      reason: "owner approved the Sankalp plan — Waves 0–8; Wave J re-based the defaults (40yr-investor plan)",
    },
  });
  return toRow(created);
}

const NUM_FIELDS = [
  "startCapital",
  "monthlySip",
  "stepUpPct",
  "horizonYears",
  "targetCorpus",
  "assumedCagrPct",
  "volPct",
  "sleeveCorePct",
  "sleeveSatellitePct",

  "cashNow",
  "taxSlabPct",
] as const;
const STR_FIELDS = ["label", "startYearKey", "note", "constitutionJson"] as const;

export async function updateGoalProfile(
  patch: Record<string, unknown>,
  reason?: string,
): Promise<{ profile: GoalProfileRow; changed: string[] } | { error: string }> {
  const current = await ensureGoalProfile();
  const data: Record<string, string | number> = {};
  const changed: string[] = [];
  for (const f of NUM_FIELDS) {
    const v = patch[f];
    if (v === undefined || v === null || v === "") continue;
    const n = typeof v === "number" ? v : Number(v);
    if (!Number.isFinite(n)) return { error: `${f} must be a number` };
    if (n < 0) return { error: `${f} must be ≥ 0` };
    if (f === "horizonYears" && (!Number.isInteger(n) || n < 1 || n > 60)) return { error: "horizonYears must be an integer 1–60" };
    if (f === "sleeveCorePct" && n > 100) return { error: "sleeveCorePct must be ≤ 100" };
    if (f === "sleeveSatellitePct" && n > 100) return { error: "sleeveSatellitePct must be ≤ 100" };

    if (f === "taxSlabPct" && (n <= 0 || n > 100)) return { error: "taxSlabPct must be 1–100" };
    if (n !== current[f]) {
      data[f] = n;
      changed.push(f);
    }
  }
  for (const f of STR_FIELDS) {
    const v = patch[f];
    if (v === undefined || v === null) continue;
    if (typeof v !== "string") return { error: `${f} must be a string` };
    if (f === "label" && (v.trim().length === 0 || v.length > 60)) return { error: "label must be 1–60 characters" };
    if (f === "startYearKey" && v !== "" && !/^\d{4}$/.test(v)) return { error: "startYearKey must be YYYY (or empty)" };
    if (f === "note" && v.length > 500) return { error: "note must be ≤ 500 characters" };
    if (f === "constitutionJson" && v !== "") {
      try {
        JSON.parse(v);
      } catch {
        return { error: "constitutionJson must be valid JSON" };
      }
    }
    const next = f === "startYearKey" && v === "" ? null : v;
    if (next !== current[f]) {
      data[f] = next ?? "";
      changed.push(f);
    }
  }
  if (changed.length === 0) return { profile: current, changed: [] };
  const updated = await db.$transaction(async (tx) => {
    const row = await tx.goalProfile.update({ where: { id: current.id }, data });
    for (const f of changed) {
      await tx.goalProfileLog.create({
        data: {
          profileId: current.id,
          field: f,
          oldValue: String(current[f as keyof GoalProfileRow] ?? ""),
          newValue: String(data[f]),
          reason: reason?.slice(0, 300) ?? null,
        },
      });
    }
    return row;
  });
  return { profile: toRow(updated), changed };
}

export interface CorpusValuation {

  corpus: number | null;

  invested: number | null;

  dividends: number | null;
  valuedHoldings: number;
  unvaluedHoldings: number;
  holdingsTotal: number;
  portfoliosCount: number;

  cashNow: number;

  corpusWithCash: number | null;
}

interface HoldingLike {
  ticker: string;
  quantity: number | null;
  purchasePrice: number;
  purchaseDateKey: string | null;
  livePrice: number | null;
}

export async function computeGoalTaxLayers(
  profile: { sleeveSatellitePct: number; taxSlabPct: number },
  valuation: { corpus: number | null; dividends: number | null; invested: number | null },
): Promise<GoalTruthPack["tax"]["layers"]> {
  try {

    let dividendYieldPct: number | null = null;
    if (valuation.corpus != null && valuation.corpus > 0 && valuation.dividends != null && valuation.dividends > 0) {
      dividendYieldPct = (valuation.dividends / valuation.corpus) * 100;
    }
    const slab = Number.isFinite(profile.taxSlabPct) && profile.taxSlabPct > 0 && profile.taxSlabPct <= 100 ? profile.taxSlabPct : 30;
    const dividendTaxDragPct = dividendYieldPct != null ? Number(((dividendYieldPct * slab) / 100).toFixed(3)) : null;

    const ltcg = taxRegimeFor(istDateKey(new Date())).ltcgPct;
    const satelliteShare = Math.max(0, Math.min(100, profile.sleeveSatellitePct)) / 100;
    const rebalanceDragPct = Number((0.2 * satelliteShare * 0.3 * (ltcg / 100) * 100).toFixed(3));

    const swingStcgDragPct = Number((0.1 * 0.3 * 0.2 * 100).toFixed(3));
    const total =
      (dividendTaxDragPct ?? 0) + (Number.isFinite(rebalanceDragPct) ? rebalanceDragPct : 0) + (Number.isFinite(swingStcgDragPct) ? swingStcgDragPct : 0);
    return {
      dividendTaxDragPct,
      rebalanceDragPct,
      swingStcgDragPct,
      totalDragPct: Number(total.toFixed(3)),
      note:
        `second-order tax layers (ESTIMATES, assumptions pinned): dividend tax ${dividendTaxDragPct == null ? "— (no trailing dividends stored yet; appears when the dividend events land)" : dividendYieldPct!.toFixed(2) + "% trailing yield × " + slab + "% slab = " + dividendTaxDragPct + "%/yr"} · rebalance drag ${rebalanceDragPct}%/yr (20%/yr turnover on the ${(satelliteShare * 100).toFixed(0)}% satellite sleeve × 30%-of-churn-is-gain × ${ltcg}% LTCG) · swing STCG ${swingStcgDragPct}%/yr (the constitution's 10% swing sleeve, full annual churn × 30%-gain × 20% STCG) — total ≈${total.toFixed(2)}%/yr of pace drag BESIDE the exit-tax floor (stated, never silently folded into P(goal); the turnover/gain-share assumptions are the owner's to adjust)`,
    };
  } catch {
    return null;
  }
}

export async function computeCorpus(_now: Date = new Date()): Promise<CorpusValuation> {
  const holdings = await db.holding.findMany({
    where: { archivedAt: null },
    select: {
      quantity: true,
      purchasePrice: true,
      purchaseDate: true,
      company: { select: { ticker: true, price: true } },
    },
  });
  const mapped: HoldingLike[] = holdings.map((h) => ({
    ticker: h.company?.ticker ?? "?",
    quantity: h.quantity,
    purchasePrice: h.purchasePrice,
    purchaseDateKey: h.purchaseDate,
    livePrice: h.company?.price ?? null,
  }));
  const valued = mapped.filter((h) => h.quantity !== null && h.quantity > 0 && h.livePrice !== null && h.livePrice > 0);
  const complete = valued.filter((h) => h.purchaseDateKey !== null && h.purchasePrice > 0);

  const corpus = valued.length ? valued.reduce((s, h) => s + (h.quantity as number) * (h.livePrice as number), 0) : null;
  const invested = valued.length ? valued.reduce((s, h) => s + (h.quantity as number) * h.purchasePrice, 0) : null;

  let dividends: number | null = null;
  if (complete.length) {
    const tickers = [...new Set(complete.map((h) => h.ticker))];
    const events = await db.dividendEvent.findMany({ where: { ticker: { in: tickers } }, select: { ticker: true, exDateKey: true, amount: true } });
    let div = 0;
    for (const h of complete) {
      for (const ev of events) {
        if (ev.ticker === h.ticker && h.purchaseDateKey && ev.exDateKey > h.purchaseDateKey) {
          div += ev.amount * (h.quantity as number);
        }
      }
    }
    dividends = div;
  }

  const portfoliosCount = await db.portfolio.count();

  let cashNow = 0;
  try {
    const active = await db.goalProfile.findFirst({ where: { isActive: true }, select: { cashNow: true } });
    cashNow = active && Number.isFinite(active.cashNow) && active.cashNow > 0 ? active.cashNow : 0;
  } catch {
    cashNow = 0;
  }
  return {
    corpus,
    invested,
    dividends,
    valuedHoldings: valued.length,
    unvaluedHoldings: mapped.length - valued.length,
    holdingsTotal: mapped.length,
    portfoliosCount,
    cashNow,
    corpusWithCash: corpus == null ? (cashNow > 0 ? cashNow : null) : corpus + cashNow,
  };
}

export async function computePortfolioCorpus(portfolioId: string): Promise<number | null> {
  const holdings = await db.holding.findMany({
    where: { portfolioId, archivedAt: null },
    select: { quantity: true, company: { select: { price: true } } },
  });
  let total = 0;
  let valued = 0;
  for (const h of holdings) {
    if (h.quantity !== null && h.quantity > 0 && h.company?.price !== null && h.company?.price !== undefined && h.company.price > 0) {
      total += h.quantity * h.company.price;
      valued++;
    }
  }
  return valued > 0 ? total : null;
}

export interface GoalState {
  asOfKey: string;
  profile: GoalProfileRow;

  yearsElapsed: number;
  yearsRemaining: number;

  sipNow: number;

  investedPlanned: number;
  valuation: CorpusValuation;

  xirrOverallPct: number | null;

  xirrNetOfCostPct: number | null;
  xirr1yPct: number | null;
  xirr3yPct: number | null;
  xirrMethod: string;

  triCagrOverallPct: number | null;
  triCagr3yPct: number | null;

  xirrExcessOverallPct: number | null;
  xirrExcess3yPct: number | null;

  benchmarkMethod: string;

  requiredCagrNowPct: number | null;

  requiredLumpsumPacePct: number | null;
  pathPercentile: number | null;
  glidePath: GlidePathPoint[];
  rungs: GoalRung[];
  pGoalPct: number | null;

  pGoalPrimaryPct: number | null;
  pGoalPrimaryBasis: "REGIME_WALK" | "STATIC_LOGNORMAL";
  pGoalPrimaryNote: string;

  truthPack: GoalTruthPack;
  yearsToRung1AtXirr: number | null;
  phase: GoalPhase;
  phaseLabel: string;
  sleeve: SleeveGlide;

  contributionSharePct: number | null;
  growthSharePct: number | null;
  levers: FourLeverPanel;
  alertFlags: string[];
  snapshotPersisted: boolean;
}

function programStart(profile: GoalProfileRow): Date {
  if (profile.startYearKey) return new Date(`${profile.startYearKey}-04-01T00:00:00Z`);
  return new Date(profile.createdAt);
}

async function nearestCloseBefore(ticker: string, cutoffKey: string): Promise<number | null> {
  const rows = await db.stockPricePoint.findMany({
    where: { ticker, dateKey: { lte: cutoffKey } },
    orderBy: { dateKey: "desc" },
    take: 1,
    select: { close: true, adjustedClose: true },
  });
  if (rows.length === 0) return null;
  return rows[0].adjustedClose ?? rows[0].close;
}

function yearsBetween(a: Date, b: Date): number {
  return (b.getTime() - a.getTime()) / (365.25 * 24 * 3600 * 1000);
}

function addYears(d: Date, years: number): Date {
  return new Date(d.getTime() + years * 365.25 * 24 * 3600 * 1000);
}

async function triWindowCagrPct(fromKey: string, toKey: string): Promise<number | null> {
  const start = await triNearestLevelOnOrBefore(fromKey);
  const end = await triNearestLevelOnOrBefore(toKey);
  if (!start || !end) return null;
  const years = yearsBetween(new Date(`${start.dateKey}T00:00:00Z`), new Date(`${end.dateKey}T00:00:00Z`));
  return cagr(start.close, end.close, years);
}

async function realizedPredictionErrorsPp(now: Date, cap = 400): Promise<(number | null)[]> {
  try {
    const cutoff = new Date(now.getTime() - 366 * 86_400_000);
    const rows = await db.predictionSnapshot.findMany({
      where: {
        createdAt: { lte: cutoff },
        horizonMonths: 12,
        basePct: { not: null },
        priceAtPrediction: { not: null },
        method: { not: LEAGUE_EXCLUDED_METHOD },
      },
      orderBy: { createdAt: "desc" },
      take: cap,
      select: { ticker: true, dateKey: true, createdAt: true, basePct: true, priceAtPrediction: true, horizonMonths: true },
    });
    if (rows.length === 0) return [];

    const tickers = [...new Set(rows.map((r) => r.ticker))];
    const pointsByTicker = new Map<string, Array<{ dateKey: string; close: number }>>();
    const minKeyByTicker = new Map<string, string>();
    for (const r of rows) {
      const startKey = istDateKey(new Date(Date.parse(`${r.dateKey}T00:00:00Z`) + 10 * 86_400_000));
      const cur = minKeyByTicker.get(r.ticker);
      if (cur === undefined || startKey < cur) minKeyByTicker.set(r.ticker, startKey);
    }
    for (const t of tickers) {
      const pts = await db.stockPricePoint.findMany({
        where: { ticker: t, dateKey: { gte: minKeyByTicker.get(t) ?? "0000-00-00" } },
        orderBy: { dateKey: "asc" },
        select: { dateKey: true, close: true, adjustedClose: true },
      });
      pointsByTicker.set(t, pts.map((p) => ({ dateKey: p.dateKey, close: p.adjustedClose ?? p.close })));
    }
    return rows.map((r) => {
      const realized = resolveNearestCloseMove({
        points: pointsByTicker.get(r.ticker) ?? [],
        priceAtPrediction: r.priceAtPrediction,
        dateKey: r.dateKey,
        createdAt: r.createdAt,
        months: r.horizonMonths,
      });
      if (realized === null || r.basePct === null) return null;
      return realized - r.basePct;
    });
  } catch {
    return [];
  }
}

export async function computeGoalState(now: Date = new Date()): Promise<GoalState> {
  const profile = await ensureGoalProfile();
  const asOf = istDateKey(now);
  const start = programStart(profile);
  const yearsElapsed = Math.max(0, yearsBetween(start, now));
  const yearsRemaining = Math.max(0, profile.horizonYears - yearsElapsed);
  const wholeYearsElapsed = Math.floor(yearsElapsed);
  const sipNow = profile.monthlySip * Math.pow(1 + profile.stepUpPct / 100, wholeYearsElapsed);

  const valuation = await computeCorpus(now);

  const xirrFlows: Array<{ dateKey: string; amount: number }> = [];
  const holdings = await db.holding.findMany({
    where: { archivedAt: null },
    select: { quantity: true, purchasePrice: true, purchaseDate: true, company: { select: { ticker: true, price: true } } },
  });
  const complete = holdings.filter(
    (h) => h.quantity !== null && h.quantity > 0 && h.purchaseDate && h.company?.ticker && h.company?.price !== null && h.company?.price !== undefined,
  );
  let xirrCorpus = 0;
  for (const h of complete) {
    const qty = h.quantity as number;
    xirrCorpus += qty * (h.company?.price as number);
    xirrFlows.push({ dateKey: h.purchaseDate as string, amount: -qty * h.purchasePrice });
  }
  if (complete.length) {
    const tickers = [...new Set(complete.map((h) => h.company?.ticker as string))];
    const events = await db.dividendEvent.findMany({ where: { ticker: { in: tickers } }, select: { ticker: true, exDateKey: true, amount: true } });
    for (const h of complete) {
      for (const ev of events) {
        if (ev.ticker === h.company?.ticker && h.purchaseDate && ev.exDateKey > h.purchaseDate) {
          xirrFlows.push({ dateKey: ev.exDateKey, amount: ev.amount * (h.quantity as number) });
        }
      }
    }
  }
  const todayKey = asOf;
  if (xirrCorpus > 0) xirrFlows.push({ dateKey: todayKey, amount: xirrCorpus });
  const xirrOverallPct = xirrFlows.length >= 2 ? xirr(xirrFlows) : null;

  const buyRatePct = backtestBuyRatePct(BACKTEST_DEFAULT_COSTS);
  const sellRatePct = backtestSellRatePct(BACKTEST_DEFAULT_COSTS);
  const xirrNetOfCostPct = xirrFlows.length >= 2
    ? xirr(
        xirrFlows.map((f) => ({
          dateKey: f.dateKey,
          amount:
            f.amount < 0
              ? f.amount * (1 + buyRatePct / 100)
              : f.dateKey === todayKey
                ? f.amount * (1 - sellRatePct / 100)
                : f.amount,
        })),
      )
    : null;

  async function windowXirr(years: number): Promise<number | null> {
    if (complete.length === 0 || yearsElapsed < years) return null;
    const cutoff = addYears(now, -years);
    const cutoffKey = istDateKey(cutoff);
    const flows: Array<{ dateKey: string; amount: number }> = [];
    let cutoffValue = 0;
    for (const h of complete) {
      const qty = h.quantity as number;
      if (h.purchaseDate && h.purchaseDate > cutoffKey) {
        flows.push({ dateKey: h.purchaseDate, amount: -qty * h.purchasePrice });
      } else {
        const px = await nearestCloseBefore(h.company?.ticker as string, cutoffKey);
        if (px === null) return null;
        cutoffValue += qty * px;
      }
    }
    if (cutoffValue <= 0) return null;
    flows.push({ dateKey: cutoffKey, amount: -cutoffValue });

    const tickers = [...new Set(complete.map((h) => h.company?.ticker as string))];
    const events = await db.dividendEvent.findMany({ where: { ticker: { in: tickers } }, select: { ticker: true, exDateKey: true, amount: true } });
    for (const h of complete) {
      for (const ev of events) {

        if (ev.ticker === h.company?.ticker && ev.exDateKey > cutoffKey && ev.exDateKey <= todayKey && (!h.purchaseDate || ev.exDateKey > h.purchaseDate)) {
          flows.push({ dateKey: ev.exDateKey, amount: ev.amount * (h.quantity as number) });
        }
      }
    }
    flows.push({ dateKey: todayKey, amount: xirrCorpus });
    return xirr(flows);
  }

  const xirr1yPct = await windowXirr(1);
  const xirr3yPct = await windowXirr(3);

  const cutoff3yKey = istDateKey(addYears(now, -3));
  const firstFlowKey = complete.length
    ? complete.reduce<string | null>((earliest, h) => (h.purchaseDate && (!earliest || h.purchaseDate < earliest) ? h.purchaseDate : earliest), null)
    : null;
  const triCagrOverallPct = firstFlowKey && xirrOverallPct !== null ? await triWindowCagrPct(firstFlowKey, todayKey) : null;
  const triCagr3yPct = xirr3yPct !== null ? await triWindowCagrPct(cutoff3yKey, todayKey) : null;
  const round1 = (v: number) => Math.round(v * 10) / 10;
  const xirrExcessOverallPct = xirrOverallPct !== null && triCagrOverallPct !== null ? round1(xirrOverallPct - triCagrOverallPct) : null;
  const xirrExcess3yPct = xirr3yPct !== null && triCagr3yPct !== null ? round1(xirr3yPct - triCagr3yPct) : null;

  const corpusNow = valuation.corpusWithCash ?? valuation.corpus ?? profile.startCapital;
  const remainingWhole = Math.max(1, Math.ceil(yearsRemaining));
  const kernelInput: GoalMathInput = {
    startCapital: corpusNow,
    monthlySip: sipNow,
    stepUpPct: profile.stepUpPct,
    horizonYears: remainingWhole,
    targetCorpus: profile.targetCorpus,
    assumedCagrPct: profile.assumedCagrPct,
    volPct: profile.volPct,
  };
  const fullInput: GoalMathInput = {
    startCapital: profile.startCapital,
    monthlySip: profile.monthlySip,
    stepUpPct: profile.stepUpPct,
    horizonYears: profile.horizonYears,
    targetCorpus: profile.targetCorpus,
    assumedCagrPct: profile.assumedCagrPct,
    volPct: profile.volPct,
  };

  const requiredCagrNowPct = valuation.corpus !== null ? requiredCagrWithProgram(kernelInput) : requiredCagrWithProgram(fullInput);
  const requiredLumpsumPacePct =
    valuation.corpus !== null && valuation.corpus > 0 && yearsRemaining > 0
      ? requiredCagrLumpsum(profile.targetCorpus, valuation.corpus, Math.max(1, Math.ceil(yearsRemaining)))
      : requiredCagrLumpsum(profile.targetCorpus, profile.startCapital, profile.horizonYears);

  const path = glidePath(fullInput) ?? [];
  let pctl: number | null = null;
  if (valuation.corpus !== null && wholeYearsElapsed >= 1 && path.length > wholeYearsElapsed) {
    const expected = path[wholeYearsElapsed].p50;
    pctl = pathPercentile(expected, valuation.corpus, profile.volPct, wholeYearsElapsed);
  }

  const rungs = milestoneLadder(kernelInput) ?? [];
  const pGoalPct = probAtOrAbove(profile.targetCorpus, kernelInput, remainingWhole);

  const realizedErrorsPp = await realizedPredictionErrorsPp(now);
  const errorBars = goalErrorBars({
    paceCagrPct: profile.assumedCagrPct,
    realizedErrorsPp,
    pAt: (pace) => probAtOrAbove(profile.targetCorpus, { ...kernelInput, assumedCagrPct: pace }, remainingWhole),
  });

  let simulation: GoalTruthPack["simulation"] = null;
  let simOneYearRow: { p10CagrPct: number | null; p90CagrPct: number | null } | null = null;
  try {

    const { PORTFOLIO_OUTCOME_HORIZON_YEARS: horizons, PORTFOLIO_OUTCOME_METHOD: method } =
      await import("@/lib/market-data/portfolio-outcome-service");
    const stored = [...horizons];
    const simH = stored.filter((h) => h <= remainingWhole).pop() ?? null;
    if (simH !== null) {
      const portfoliosList = await db.portfolio.findMany({ select: { id: true, name: true } });
      const rows: GoalSimulationRow[] = [];
      let latestKey: string | null = null;
      for (const pf of portfoliosList) {
        const snap = await db.portfolioOutcomeSnapshot.findFirst({
          where: { portfolioId: pf.id, horizonYears: simH },
          orderBy: { asOfKey: "desc" },
          select: { asOfKey: true, goalProbPct: true, goalProbWithSipPct: true, p50CagrPct: true },
        });
        if (!snap) continue;
        if (latestKey === null || snap.asOfKey > latestKey) latestKey = snap.asOfKey;
        rows.push({
          portfolioName: pf.name,
          goalProbPct: snap.goalProbPct,
          goalProbWithSipPct: snap.goalProbWithSipPct,
          p50CagrPct: snap.p50CagrPct,
        });
      }

      const oneYear = await db.portfolioOutcomeSnapshot.findFirst({
        where: { horizonYears: 1 },
        orderBy: [{ asOfKey: "desc" }, { createdAt: "desc" }],
        select: { p10CagrPct: true, p90CagrPct: true },
      });
      simOneYearRow = oneYear ? { p10CagrPct: oneYear.p10CagrPct, p90CagrPct: oneYear.p90CagrPct } : null;
      if (rows.length > 0) {
        simulation = {
          horizonYears: simH,
          asOfKey: latestKey,
          rows,
          method: `${method} (the daily portfolio-outcome pass over the ACTUAL holdings' measured joint behaviour; the with-SIP leg flows the goal program's SIP + step-up in, corpus-share-allocated per portfolio)`,
          note:
            `the second, simulation-based P(goal) beside the formula-based one — the largest stored horizon (${simH}y) within the remaining ${remainingWhole}y; the lumpsum leg compounds today's corpus only, the with-SIP leg adds the goal's monthly SIP + ${profile.stepUpPct}%/yr step-up`,
        };
      }
    }
  } catch {
    simulation = null;
  }

  let cpiLatestPct: number | null = null;
  let cpiAsOfKey: string | null = null;
  try {
    const cpi = await db.marketIndicatorPoint.findFirst({
      where: { name: "CPI_YOY" },
      orderBy: { dateKey: "desc" },
      select: { value: true, dateKey: true },
    });
    if (cpi && Number.isFinite(cpi.value)) {
      cpiLatestPct = cpi.value;
      cpiAsOfKey = cpi.dateKey;
    }
  } catch {
    cpiLatestPct = null;
  }
  const inflation: GoalTruthPack["inflation"] = {
    cpiLatestPct,
    cpiAsOfKey,
    realTargetCorpusTodayRs:
      cpiLatestPct !== null && cpiLatestPct > -100
        ? profile.targetCorpus / Math.pow(1 + cpiLatestPct / 100, remainingWhole)
        : null,
    realAssumedCagrPct:
      cpiLatestPct !== null && cpiLatestPct > -100
        ? Math.round((((1 + profile.assumedCagrPct / 100) / (1 + cpiLatestPct / 100) - 1) * 100) * 10) / 10
        : null,
    note:
      cpiLatestPct !== null
        ? `at the latest stored CPI (${cpiLatestPct}% y/y, ${cpiAsOfKey}): the ₹${(profile.targetCorpus / 1e7).toFixed(0)} Cr target in ${remainingWhole}y buys what ₹${(profile.targetCorpus / Math.pow(1 + cpiLatestPct / 100, remainingWhole) / 1e7).toFixed(1)} Cr buys today, and the real (after-inflation) pace of the assumed ${profile.assumedCagrPct}% is the number that matters to a life`
        : "no stored CPI observation yet — the real-terms line draws once the macro sweep stores one (Settings → Data, or FETCH ALL)",
  };

  const horizonDateKey = istDateKey(addYears(now, yearsRemaining));
  const taxRegime = taxRegimeFor(horizonDateKey);
  const taxMath = afterExitTaxPacePct(kernelInput, taxRegime.ltcgPct);

  const taxLayers = await computeGoalTaxLayers(profile, valuation);
  const tax: GoalTruthPack["tax"] = {
    ltcgPct: taxRegime.ltcgPct,
    regimeLabel: taxRegime.label,
    corpusGrossRs: taxMath ? taxMath.corpusGross : null,
    corpusNetRs: taxMath ? taxMath.corpusNet : null,
    taxPaidRs: taxMath ? taxMath.taxPaid : null,
    pacePct: taxMath ? Math.round(taxMath.pacePct * 100) / 100 : null,
    pGoalAfterTaxPct: taxMath
      ? probAtOrAbove(profile.targetCorpus, { ...kernelInput, assumedCagrPct: taxMath.pacePct }, remainingWhole)
      : null,
    layers: taxLayers,
    note:
      taxMath

        ? `a ${profile.horizonYears}-year delivery-based program's flows are all long-term holdings, so the honest first-order tax statement is the SINGLE liquidation at the horizon: ${taxRegime.ltcgPct}% LTCG on the gain (the ${taxRegime.label.split(" — ")[0]} regime) turns the ₹${(taxMath.corpusGross / 1e7).toFixed(1)} Cr gross corpus into ₹${(taxMath.corpusNet / 1e7).toFixed(1)} Cr — a pace of ${taxMath.pacePct.toFixed(2)}%/yr after tax, and P(goal) re-read at that pace. Yearly rebalancing would drag more; this is the floor, not the ceiling${taxLayers ? ` · the second-order layers below add ≈${taxLayers.totalDragPct}%/yr of further drag (stated beside the floor, never folded in silently)` : ""}`
        : "the exit-tax leg could not compute (degenerate program inputs)",
  };

  let triMeasuredCagrPct: number | null = null;
  let triWindowYears: number | null = null;
  try {
    const firstTri = await db.benchmarkRow.findFirst({
      where: { symbol: "NIFTY_50_TRI" },
      orderBy: { dateKey: "asc" },
      select: { dateKey: true, close: true },
    });
    const lastTri = await db.benchmarkRow.findFirst({
      where: { symbol: "NIFTY_50_TRI" },
      orderBy: { dateKey: "desc" },
      select: { dateKey: true, close: true },
    });
    if (firstTri && lastTri && lastTri.dateKey > firstTri.dateKey && firstTri.close > 0 && lastTri.close > 0) {
      const days = (Date.parse(`${lastTri.dateKey}T00:00:00Z`) - Date.parse(`${firstTri.dateKey}T00:00:00Z`)) / 86_400_000;
      const years = days / 365.25;
      if (years >= 1) {
        triWindowYears = Math.round(years * 10) / 10;
        triMeasuredCagrPct = Math.round((Math.pow(lastTri.close / firstTri.close, 1 / years) - 1) * 100 * 100) / 100;
      }
    }
  } catch {
    triMeasuredCagrPct = null;
  }

  let k9Ir: number | null = null;
  let k9ShrunkIc: number | null = null;
  let k9BreadthPerYear: number | null = null;
  let k9EdgePct: number | null = null;
  let k9Note = "not measured yet — the league needs ≥30 matured cross-sections";
  try {
    const read = await readScoringOutcomeRows();
    const fit = compositeWeightFit({
      rows: read.rows.map((r) => ({
        ii: r.ii,
        quality: r.quality,
        compounder: r.compounder,
        ltis: r.ltis,
        realizedForwardPct: r.realized12mPct,
      })),
    });

    let breadthPerYear: number | null = null;
    const byDate = new Map<string, number>();
    for (const r of read.rows) byDate.set(r.dateKey, (byDate.get(r.dateKey) ?? 0) + 1);
    const distinctDates = byDate.size;
    let avgTickersPerDate: number | null = null;
    if (distinctDates >= 2 && read.rows.length > 0) {
      const dateKeys = [...byDate.keys()].sort();
      const spanYears = (Date.parse(`${dateKeys[dateKeys.length - 1]!}T00:00:00Z`) - Date.parse(`${dateKeys[0]!}T00:00:00Z`)) / (365.25 * 86_400_000);
      if (spanYears > 0) {
        avgTickersPerDate = read.rows.length / distinctDates;
        breadthPerYear = roundTo(avgTickersPerDate * ((distinctDates - 1) / spanYears), 1);
      }
    }

    const ics = fit.components.map((c) => c.ic).filter((v): v is number => v !== null);
    const meanIc = ics.length > 0 ? ics.reduce((s, v) => s + v, 0) / ics.length : null;
    const budget = achievableIr({ ic: meanIc, icN: fit.rowsComplete, breadthPerYear });
    if (budget.ir !== null && budget.shrunkIc !== null) {

      let triVolPct: number | null = null;
      try {
        const volRows = await db.benchmarkRow.findMany({
          where: { symbol: "NIFTY_50_TRI" },
          orderBy: { dateKey: "desc" },
          take: 250,
          select: { close: true },
        });
        const volCloses = volRows
          .map((r) => r.close)
          .filter((v) => Number.isFinite(v) && v > 0)
          .reverse();
        if (volCloses.length >= 60) {
          const logs: number[] = [];
          for (let i = 1; i < volCloses.length; i++) logs.push(Math.log(volCloses[i]! / volCloses[i - 1]!));
          triVolPct = annualizedVolPct(sampleStdev(logs));
        }
      } catch {
        triVolPct = null;
      }
      k9EdgePct = edgeOverBenchmarkPct(budget.ir, triVolPct);
      k9Ir = budget.ir;
      k9ShrunkIc = budget.shrunkIc;
      k9BreadthPerYear = breadthPerYear;
      k9Note =
        `${budget.note} over ${fit.rowsComplete} complete cross-section rows` +
        (avgTickersPerDate !== null && k9BreadthPerYear !== null ? ` · breadth ≈${avgTickersPerDate.toFixed(1)} names/cross-section × the stored cadence → ≈${k9BreadthPerYear}/yr` : "") +
        ` · ${SCORE_EVIDENCE_SURVIVORSHIP_CAVEAT}` +
        (triVolPct !== null && k9EdgePct !== null
          ? ` · the edge-in-pp leg reads IR × the measured NIFTY 50 TRI vol (${Math.round(triVolPct * 100) / 100}%/yr over the newest ~250 stored TRI closes) ≈ ${k9EdgePct}pp/yr`
          : " · the edge-in-pp leg (IR × benchmark vol) waits for a measured NIFTY 50 TRI vol — not measured yet");
    } else {

      k9Note = fit.usable ? `${budget.note} · ${SCORE_EVIDENCE_SURVIVORSHIP_CAVEAT}` : k9Note;
    }
  } catch {
    k9Ir = null;
    k9ShrunkIc = null;
    k9BreadthPerYear = null;
    k9EdgePct = null;
    k9Note = "not measured yet — the league needs ≥30 matured cross-sections";
  }
  const baseRates: GoalTruthPack["baseRates"] = {
    requiredPacePct: requiredCagrNowPct !== null ? Math.round(requiredCagrNowPct * 100) / 100 : null,
    triMeasuredCagrPct,
    triWindowYears,
    literature: [
      { label: "NIFTY 50 long-run total return", cagrPct: 12.5, note: "literature: the index's own long-run TRI is ~12–13%/yr (NSE factsheet family) — the passive baseline" },
      { label: "Peter Lynch · Magellan 1977–1990", cagrPct: 29.2, note: `literature: the greatest mutual-fund run — ~29%/yr over 13 years (a shorter window than a ${profile.horizonYears}-year sankalp)` },
    ],
    achievableIr: {
      ir: k9Ir,
      shrunkIc: k9ShrunkIc,
      breadthPerYear: k9BreadthPerYear,
      edgePct: k9EdgePct,
      note: k9Note,
    },
    note:
      triMeasuredCagrPct !== null
        ? `your required pace sits against the measured NIFTY 50 TRI window stored in this app (${triMeasuredCagrPct}%/yr over ${triWindowYears}y — ${BENCHMARK_TRI_CAVEAT}) and the documented long-run records below; the honest question the panel asks: what edge carries the gap?`
        : "the measured TRI window is not stored yet (the benchmark legs materialize from NIFTYBEES on FETCH ALL / the 21:00 pass) — the literature rows stand alone until then",
  };

  const measuredVolPct =
    simOneYearRow && simOneYearRow.p10CagrPct !== null && simOneYearRow.p90CagrPct !== null && simOneYearRow.p90CagrPct > simOneYearRow.p10CagrPct
      ? Math.round(((simOneYearRow.p90CagrPct - simOneYearRow.p10CagrPct) / (2 * 1.2816)) * 10) / 10
      : null;
  const measuredInputs: GoalTruthPack["measuredInputs"] = {
    assumedCagrPct: xirrOverallPct !== null ? Math.round(xirrOverallPct * 10) / 10 : null,
    volPct: measuredVolPct,
    method:
      `assumedCagrPct suggestion = the portfolio's measured money-weighted XIRR (needs ≥ 1 actual purchase + a live value); volPct suggestion = the copula MC's own 1-year p10–p90 spread ÷ 2.56 (the stored PortfolioOutcomeSnapshot, updated daily). Both are SUGGESTIONS — the profile's own numbers stay until you apply them`,
  };

  let engineExpected: GoalTruthPack["engineExpected"] = null;
  try {
    const stockHoldings = await db.holding.findMany({
      where: { archivedAt: null },
      select: {
        quantity: true,
        company: { select: { ticker: true, price: true } },
      },
    });
    const valued = stockHoldings.filter(
      (h) => (h.quantity ?? 0) > 0 && (h.company?.price ?? 0) > 0 && typeof h.company?.ticker === "string",
    );
    let stocksPct: number | null = null;
    let stocksCoveredPct: number | null = null;
    if (valued.length > 0) {
      const byTicker = new Map<string, number>();
      let totalValue = 0;
      for (const h of valued) {
        const v = (h.quantity as number) * (h.company?.price as number);
        totalValue += v;
        byTicker.set(h.company!.ticker, (byTicker.get(h.company!.ticker) ?? 0) + v);
      }
      const tickers = [...byTicker.keys()];
      const calls = await db.predictionSnapshot.findMany({
        where: { ticker: { in: tickers }, method: "forward-prediction", basePct: { not: null } },
        orderBy: { createdAt: "desc" },
        select: { ticker: true, basePct: true, createdAt: true },
      });
      const latestByTicker = new Map<string, number>();
      for (const c of calls) {
        if (!latestByTicker.has(c.ticker) && c.basePct != null && Number.isFinite(c.basePct)) {
          latestByTicker.set(c.ticker, c.basePct);
        }
      }
      let weighted = 0;
      let covered = 0;
      for (const [t, v] of byTicker) {
        const pct = latestByTicker.get(t);
        if (pct !== undefined) {
          weighted += (v / totalValue) * pct;
          covered += v;
        }
      }
      stocksCoveredPct = Math.round((covered / totalValue) * 1000) / 10;
      if (covered > 0) stocksPct = Math.round(weighted * 10) / 10;
    }

    let fundsPct: number | null = null;
    let fundsCount = 0;
    const fundRows = await db.fundProjection.findMany({ select: { json: true } });
    const fundPaces: number[] = [];
    for (const fr of fundRows) {
      try {
        const parsed = JSON.parse(fr.json) as { basePct?: unknown };
        if (typeof parsed?.basePct === "number" && Number.isFinite(parsed.basePct)) fundPaces.push(parsed.basePct);
      } catch (err) {
        console.debug("goal fund projection skip:", err);
      }
    }
    fundsCount = fundPaces.length;
    if (fundPaces.length > 0) {
      fundPaces.sort((a, b) => a - b);
      const mid = Math.floor(fundPaces.length / 2);
      const medianPace = fundPaces.length % 2 === 0 ? (fundPaces[mid - 1]! + fundPaces[mid]!) / 2 : fundPaces[mid]!;
      fundsPct = Math.round(medianPace * 10) / 10;
    }
    const sat = Math.max(0, Math.min(100, profile.sleeveSatellitePct)) / 100;
    const blendedPct =
      stocksPct !== null && fundsPct !== null
        ? Math.round((stocksPct * sat + fundsPct * (1 - sat)) * 10) / 10
        : stocksPct !== null
          ? stocksPct
          : fundsPct;
    engineExpected = {
      stocksPct,
      stocksCoveredPct,
      fundsPct,
      fundsCount,
      blendedPct,
      divergencePp:
        blendedPct !== null
          ? Math.round((blendedPct - profile.assumedCagrPct) * 10) / 10
          : null,
      note:
        blendedPct !== null
          ? `the engine's own expected pace: the holdings-weighted stored stock predictions (${stocksPct !== null ? `${stocksPct}%/yr over ${stocksCoveredPct}% of stock-sleeve value` : "no stored stock calls yet"}) ${fundsPct !== null ? `blended with the median stored fund projection (${fundsPct}%/yr over ${fundsCount} fund(s))` : ""} at the profile's ${profile.sleeveSatellitePct}/${profile.sleeveCorePct} sleeve split — ${blendedPct}%/yr against the hand-set ${profile.assumedCagrPct}% (a ${Math.abs(blendedPct - profile.assumedCagrPct).toFixed(1)}pp ${blendedPct >= profile.assumedCagrPct ? "surplus" : "gap"}). A SUGGESTION, never a silent replacement — the profile's number stays until you apply it`
          : "no stored engine calls to blend yet — the stock predictions and fund projections fill this leg as the daily passes mature (status, not a bug)",
    };
  } catch {
    engineExpected = null;
  }

  const engineCorePace = engineExpected?.fundsPct ?? null;
  const corePacePct = engineCorePace ?? triMeasuredCagrPct ?? 11;
  const corePaceSource =
    engineCorePace !== null
      ? `the engine's own median fund projection (${engineCorePace}%/yr over ${engineExpected?.fundsCount ?? 0} stored projection(s))`
      : triMeasuredCagrPct !== null
        ? `the measured NIFTY 50 TRI window (${triMeasuredCagrPct}%/yr)`
        : "the 11%/yr literature fallback (the NIFTY long-run TRI — used until the measured window is stored)";
  const blendedMath = phaseBlendedProgramFv(
    { startCapital: kernelInput.startCapital, monthlySip: kernelInput.monthlySip, stepUpPct: kernelInput.stepUpPct, horizonYears: remainingWhole },
    profile.assumedCagrPct,
    corePacePct,
  );
  const phaseBlended: GoalTruthPack["phaseBlended"] = blendedMath
    ? {
        satellitePacePct: profile.assumedCagrPct,
        corePacePct,
        corePaceSource,
        corpusAtHorizonRs: blendedMath.corpus,
        equivalentPacePct: Math.round(blendedMath.equivalentPacePct * 100) / 100,
        realizedAveragePacePct: Math.round(blendedMath.realizedAveragePacePct * 100) / 100,
        pGoalBlendedPct: probAtOrAbove(
          profile.targetCorpus,
          { ...kernelInput, assumedCagrPct: blendedMath.equivalentPacePct },
          remainingWhole,
        ),
        note:
          `the app's own sleeve-glide advice (satellite share falls SHIKSHAN→SAMPATTI while the core rises) applied to the projection: satellite money compounds at your assumed ${profile.assumedCagrPct}%, core money at ${corePacePct}% (${corePaceSource}), rebalanced to each year's phase target. The flat-pace corpus and the glide-advised corpus now sit side by side — the advice and the math finally agree`,
      }
    : null;

  const corpusVolPct =
    measuredInputs.volPct !== null && measuredInputs.volPct > 0
      ? measuredInputs.volPct
      : 18;
  const remainingForCorpus = typeof remainingWhole === "number" && Number.isFinite(remainingWhole) && remainingWhole >= 1 ? remainingWhole : null;
  const corpus =
    remainingForCorpus !== null
      ? goalProgramPathCorpus(
          { startCapital: kernelInput.startCapital, monthlySip: kernelInput.monthlySip, stepUpPct: kernelInput.stepUpPct },
          profile.assumedCagrPct,
          corpusVolPct,
          { accumulationYears: remainingForCorpus, totalYears: remainingForCorpus },
        ) ?? null
      : null;
  const firstPassage = corpus !== null && remainingForCorpus !== null ? firstPassageRungs(corpus, rungs.map((r) => r.amount), remainingForCorpus) : null;
  const decumulation =
    corpus !== null && remainingForCorpus !== null
      ? decumulationRead(corpus, {
          retirementYearIndex: Math.max(0, remainingForCorpus - 1),
          harvestYears: 30,
        })
      : null;

  const cleanFlex =
    remainingForCorpus !== null
      ? flexProgramFv(
          { startCapital: kernelInput.startCapital, monthlySip: kernelInput.monthlySip, stepUpPct: kernelInput.stepUpPct },
          profile.assumedCagrPct,
          remainingForCorpus,
          null,
        )
      : null;
  const frictionsFlex =
    remainingForCorpus !== null
      ? flexProgramFv(
          { startCapital: kernelInput.startCapital, monthlySip: kernelInput.monthlySip, stepUpPct: kernelInput.stepUpPct },
          profile.assumedCagrPct,
          remainingForCorpus,
          { sipHolidayMonths: [60, 61, 62], costBpsPerInstalment: 30 },
        )
      : null;
  const journeyFlex =
    cleanFlex !== null && frictionsFlex !== null && cleanFlex.corpus > 0
      ? {
          cleanFv: cleanFlex.corpus,
          withFrictionsFv: frictionsFlex.corpus,
          dragPct: Math.round(((frictionsFlex.corpus / cleanFlex.corpus) - 1) * 10000) / 100,
          note:
            "the cost of realistic flexibility, one honest scenario: a 3-month SIP holiday in year 5 and a 30bps buy cost on every instalment — the corpus lands measurably lower at the horizon; the other levers (lumpsum injections, fixed-₹ step-ups) are modelled in goal-math's flexProgramFv and surface here as the program's own sensitivity, never advice",
        }
      : null;

  const glide = capacityGlide({
    satellitePacePct: profile.assumedCagrPct,
    corePacePct,
    sleeveAdvRupees: null,
    nameCount: null,
    positionCapPct: 5,
    marks: [],
  });

  let regimeWalk: GoalTruthPack["regimeWalk"] = null;
  try {
    const { goalRegimeMc, calibrateRegimeModel, GOAL_REGIME_LITERATURE_MODEL } = await import("@/lib/engine/goal-regime-mc");

    let model = GOAL_REGIME_LITERATURE_MODEL;
    let modelNote =
      "the model is literature-anchored and STATED (bull +25%/16vol · sideways +9%/10vol · bear −18%/22vol; the persistence diagonal matches the documented regime clustering)";
    try {
      const triRows = await db.benchmarkRow.findMany({
        where: { symbol: "NIFTY_50_TRI" },
        orderBy: { dateKey: "asc" },
        select: { dateKey: true, close: true },
      });
      const monthlyRets: number[] = [];

      const byMonth = new Map<string, { first: number; last: number }>();
      for (const r of triRows) {
        const mk = r.dateKey.slice(0, 7);
        const b = byMonth.get(mk);
        if (!b) byMonth.set(mk, { first: r.close, last: r.close });
        else b.last = r.close;
      }
      const keys = [...byMonth.keys()].sort();
      for (let i = 1; i < keys.length; i++) {
        const prev = byMonth.get(keys[i - 1]!)!;
        const cur = byMonth.get(keys[i]!)!;
        if (prev.last > 0 && cur.last > 0) monthlyRets.push((cur.last / prev.last - 1) * 100);
      }
      const calib = calibrateRegimeModel(monthlyRets);
      if (calib != null) {
        model = calib.model;
        modelNote = `MEASURED — ${calib.note}`;
      } else {
        modelNote += `; the measured calibration from the stored NIFTY TRI abstains (${monthlyRets.length} monthly return(s) < 120 — the literature model stands)`;
      }
    } catch {
      modelNote += "; the measured calibration read failed — the literature model stands";
    }
    const walk = goalRegimeMc({
      startCapital: kernelInput.startCapital,
      monthlySip: kernelInput.monthlySip,
      stepUpPct: kernelInput.stepUpPct,
      horizonYears: Math.max(1, remainingWhole),
      targetCorpus: profile.targetCorpus,
      model,
    });
    if (walk !== null) {
      regimeWalk = {
        pGoalPct: walk.pGoalPct,
        p10Corpus: walk.p10Corpus,
        p50Corpus: walk.p50Corpus,
        p90Corpus: walk.p90Corpus,
        occupancyPct: walk.occupancyPct,
        paths: walk.paths,
        note:
          walk.note +
          " — " + modelNote,
      };
    }
  } catch {
    regimeWalk = null;
  }

  const pGoalPrimaryPct = regimeWalk !== null ? regimeWalk.pGoalPct : pGoalPct;
  const pGoalPrimaryBasis: GoalState["pGoalPrimaryBasis"] =
    regimeWalk !== null ? "REGIME_WALK" : "STATIC_LOGNORMAL";
  const pGoalPrimaryNote =
    regimeWalk !== null
      ? `the 3-state regime walk's own P(goal) — the sequence-risk PRIMARY: the ORDER the regimes arrive in dominates a multi-decade program, so the walk leads; the static lognormal formula (${pGoalPct !== null ? pGoalPct.toFixed(1) : "—"}%) stays as the named average-pace reference`
      : "the static lognormal formula leads only because the regime walk abstained (degenerate program inputs — the walk never fabricates; named, never hidden)";

  const truthPack: GoalTruthPack = {
    errorBars,
    simulation,
    inflation,
    tax,
    baseRates,
    measuredInputs,
    phaseBlended,
    firstPassage,
    decumulation,
    journeyFlex,
    capacityGlide: glide,
    engineExpected,
    regimeWalk,
  };

  const phase = phaseForYear(yearsElapsed, profile.horizonYears) ?? "SHIKSHAN";
  const sleeve = sleeveGlide(phase);

  const investedPlanned = investedByYear(
    { startCapital: profile.startCapital, monthlySip: profile.monthlySip, stepUpPct: profile.stepUpPct },
    wholeYearsElapsed,
  );

  const contributionSharePct =
    valuation.corpus !== null && valuation.corpus > 0 && valuation.invested !== null
      ? Math.min(100, Math.max(0, (valuation.invested / valuation.corpus) * 100))
      : null;
  const growthSharePct = contributionSharePct !== null ? Math.round((100 - contributionSharePct) * 10) / 10 : null;

  const rung1 = rungs.find((r) => r.index === 1);
  const yearsToRung1AtXirr =
    xirrOverallPct !== null && xirrOverallPct > 0 && valuation.corpus !== null && valuation.corpus > 0 && rung1
      ? Math.log(rung1.amount / valuation.corpus) / Math.log(1 + xirrOverallPct / 100)
      : null;

  const alertFlags: string[] = [];
  if (pctl !== null && pctl < 10) alertFlags.push("PATH_BELOW_P10");
  if (pctl !== null && pctl > 90) alertFlags.push("PATH_ABOVE_P90");
  if (xirrOverallPct !== null && wholeYearsElapsed >= 1 && xirrOverallPct < profile.assumedCagrPct - 5) alertFlags.push("XIRR_5PT_BELOW_ASSUMPTION");

  if (engineExpected?.divergencePp !== null && engineExpected?.divergencePp !== undefined && Math.abs(engineExpected.divergencePp) > 5) {
    alertFlags.push(engineExpected.divergencePp < 0 ? "ENGINE_PACE_5PT_BELOW_ASSUMPTION" : "ENGINE_PACE_5PT_ABOVE_ASSUMPTION");
  }
  if (valuation.unvaluedHoldings > 0) alertFlags.push("HOLDINGS_UNVALUED");

  if (yearsToRung1AtXirr !== null) {
    const cutoff = istDateKey(addYears(now, -28 / 365.25));
    const prior = await db.goalSnapshot.findFirst({
      where: { asOfKey: { gte: cutoff, lt: asOf }, yearsToRung1: { not: null } },
      orderBy: { asOfKey: "desc" },
    });
    if (prior?.yearsToRung1 !== null && prior?.yearsToRung1 !== undefined && yearsToRung1AtXirr - prior.yearsToRung1 > 0.5) {
      alertFlags.push("RUNG1_SLIPPED_6M");
    }
  }

  const levers = fourLeverPanel(kernelInput) ?? {
    requiredCagrNowPct: null,
    sipNowForAssumed: null,
    sipPerCagrPoint: null,
    cagrPointsPer5Years: null,
    corpusAtHorizon: programFv(kernelInput, profile.assumedCagrPct, remainingWhole),
    corpusIfMinus2: programFv(kernelInput, profile.assumedCagrPct - 2, remainingWhole),
    corpusIfPlus2: programFv(kernelInput, profile.assumedCagrPct + 2, remainingWhole),
  };

  const state: GoalState = {
    asOfKey: asOf,
    profile,
    yearsElapsed: Math.round(yearsElapsed * 100) / 100,
    yearsRemaining: Math.round(yearsRemaining * 100) / 100,
    sipNow: Math.round(sipNow),
    investedPlanned: investedPlanned ?? 0,
    valuation,
    xirrOverallPct,
    xirrNetOfCostPct,
    xirr1yPct,
    xirr3yPct,
    xirrMethod:
      "money-weighted (XIRR): purchases at cost −, per-share dividends × current quantity + (stated approximation), today's live value +; rolling windows value pre-cutoff lots at the nearest stored adjusted close (static-lot approximation)",
    triCagrOverallPct: triCagrOverallPct !== null ? round1(triCagrOverallPct) : null,
    triCagr3yPct: triCagr3yPct !== null ? round1(triCagr3yPct) : null,
    xirrExcessOverallPct,
    xirrExcess3yPct,
    benchmarkMethod: `benchmark = NIFTY 50 TRI proxy, same window, nearest stored level on/before each anchor; ${BENCHMARK_TRI_CAVEAT}`,
    requiredCagrNowPct,
    requiredLumpsumPacePct,
    pathPercentile: pctl,
    glidePath: path,
    rungs,
    pGoalPct,
    pGoalPrimaryPct,
    pGoalPrimaryBasis,
    pGoalPrimaryNote,
    truthPack,
    yearsToRung1AtXirr: yearsToRung1AtXirr !== null ? Math.round(yearsToRung1AtXirr * 10) / 10 : null,
    phase,
    phaseLabel: sleeve.phaseLabel,
    sleeve,
    contributionSharePct: contributionSharePct !== null ? Math.round(contributionSharePct * 10) / 10 : null,
    growthSharePct,
    levers,
    alertFlags,
    snapshotPersisted: false,
  };

  state.snapshotPersisted = await persistGoalSnapshot(state);
  return state;
}

async function persistGoalSnapshot(state: GoalState): Promise<boolean> {
  const existing = await db.goalSnapshot.findUnique({ where: { asOfKey: state.asOfKey } });
  if (existing) return false;
  try {
    await db.goalSnapshot.create({
    data: {
      asOfKey: state.asOfKey,
      corpus: state.valuation.corpus,
      investedToDate: state.valuation.invested,
      xirrOverallPct: state.xirrOverallPct,
      xirr1yPct: state.xirr1yPct,
      xirr3yPct: state.xirr3yPct,
      triCagrOverallPct: state.triCagrOverallPct,
      triCagr3yPct: state.triCagr3yPct,
      xirrExcessOverallPct: state.xirrExcessOverallPct,
      xirrExcess3yPct: state.xirrExcess3yPct,
      requiredPacePct: state.requiredCagrNowPct ?? 0,
      pathPercentile: state.pathPercentile,
      pGoalPct: state.pGoalPct,
      pRung1Pct: state.rungs[0]?.probByHorizonPct ?? null,
      pRung2Pct: state.rungs[1]?.probByHorizonPct ?? null,
      pRung3Pct: state.rungs[2]?.probByHorizonPct ?? null,
      pRung4Pct: state.rungs[3]?.probByHorizonPct ?? null,
      pRung5Pct: state.rungs[4]?.probByHorizonPct ?? null,
      yearsToRung1: state.yearsToRung1AtXirr,
      phase: state.phase,
      contributionShare: state.contributionSharePct,
      growthShare: state.growthSharePct,
      alertFlagsJson: JSON.stringify(state.alertFlags),
    },
    });
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") return false;
    throw err;
  }
  return true;
}

export interface GoalHistoryRow {
  asOfKey: string;
  corpus: number | null;
  requiredPacePct: number;
  pathPercentile: number | null;
  xirrOverallPct: number | null;
  xirr1yPct: number | null;
  xirr3yPct: number | null;
  triCagr3yPct: number | null;
  xirrExcess3yPct: number | null;
  xirrExcessOverallPct: number | null;
  phase: string;
}

export async function goalSnapshotHistory(limit = 90): Promise<GoalHistoryRow[]> {
  const rows = await db.goalSnapshot.findMany({ orderBy: { asOfKey: "desc" }, take: Math.min(365, Math.max(1, limit)) });
  return rows.map((r) => ({
    asOfKey: r.asOfKey,
    corpus: r.corpus,
    requiredPacePct: r.requiredPacePct,
    pathPercentile: r.pathPercentile,
    xirrOverallPct: r.xirrOverallPct,
    xirr1yPct: r.xirr1yPct,
    xirr3yPct: r.xirr3yPct,
    triCagr3yPct: r.triCagr3yPct,
    xirrExcess3yPct: r.xirrExcess3yPct,
    xirrExcessOverallPct: r.xirrExcessOverallPct,
    phase: r.phase,
  }));
}
