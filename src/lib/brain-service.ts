import { db } from "@/lib/db";
import { computeGoalState } from "@/lib/goal-service";
import {
  expectedReturnSurface,
  type ExpectedReturnSurface,
} from "@/lib/engine/expected-return-surface";
import {
  allocateBrainMonth,
  gradeCall,
  type BrainCandidate,
  type BrainAllocationResult,
} from "@/lib/engine/brain-optimizer";
import { blockBootstrapDrawdowns } from "@/lib/engine/fat-tail-drawdown";
import { trancheDecision } from "@/lib/engine/valuation-tranches";
import { swingSetup, swingContextNotes, applyMastersConvictionModifiers } from "@/lib/engine/swing-setup";

import { backtestSwingSetups } from "@/lib/engine/swing-backtest";
import { minerviniTrendTemplate, vcpDetect, minerviniPostBreakoutMonitor, detectShakeoutPlus3, minerviniFundamentalLegs, rsPercentileRanks, TREND_TEMPLATE_RS_RANK_BARS, TREND_TEMPLATE_RS_RANK_MIN, type MinerviniFundamentals, type MpmEnvironment } from "@/lib/engine/swing-patterns";
import { rsi2Composite } from "@/lib/engine/swing-timing";
import { swingRegimeGate } from "@/lib/engine/choppiness";
import { assembleSwingExits } from "@/lib/engine/swing-exits";

import { persistSwingBoardReads } from "@/lib/signal-ledger-service";

import {
  medianDailyTradedValueCr,
  deriveOd3Universe,
  weeklyConfluenceColumn,
  swingBoardChips,
  bearChipLine,
  sectorRotationStrip,
  swingPortfolioHeat,
  type SwingBoardRow,
  type SwingBoardBar,
  type SectorRotationStripResult,
  type SwingHeatCandidate,
  type SwingPortfolioHeat,
} from "@/lib/engine/swing-board";
import { bearEvidence } from "@/lib/engine/bear-evidence";
import { SECTOR_INDEX_ALLOWLIST } from "@/lib/market-data/sector-index-levels";

import { vixPercentile } from "@/lib/engine/india-vix";
import { regime3States } from "@/lib/engine/regime-3state";
import { SWING_RISK_PER_TRADE_PCT } from "@/lib/engine/swing-setup";
import { deliveryReading } from "@/lib/engine/delivery-analysis";
import {
  minerviniStageAnalysis,
  minerviniFiftyTwoWeekProximity,
  minerviniSellRuleChecklist,
  minerviniMarketTimingGate,
  type MarketTimingRead,
} from "@/lib/engine/swing-minervini-rules";
import { minerviniRulebookStats } from "@/lib/engine/swing-ai-engine";

import { getStoredPcrSeries } from "@/lib/market-data/options-oi";
import {
  computeEventImpact,
  aggregateEventImpacts,
  type EventForImpact,
  type EventKind,
  type PricePointLite,
} from "@/lib/engine/event-price-impact";
import { getIndexValuationHistory } from "@/lib/market-data/index-valuation";

import { loadDeliveryPctSeries } from "@/lib/market-data/bhavcopy-delivery";

import { sizeClassBenchmarkSymbol } from "@/lib/market-data/size-class-benchmark";

export function weekDeliveryPct(weekStartKey: string, deliveryPctByDate: Map<string, number>): number | null {
  const startMs = Date.parse(`${weekStartKey}T00:00:00Z`);
  if (!Number.isFinite(startMs)) return null;
  const endMs = startMs + 7 * 86_400_000;
  const vals: number[] = [];
  for (const [dateKey, pct] of deliveryPctByDate) {
    const ms = Date.parse(`${dateKey}T00:00:00Z`);
    if (!Number.isFinite(ms)) continue;
    if (ms >= startMs && ms < endMs && Number.isFinite(pct)) vals.push(pct);
  }
  if (vals.length === 0) return null;
  return vals.reduce((a, b) => a + b, 0) / vals.length;
}

export interface BrainCardLine {
  kind: "STOCK" | "FUND";
  symbol: string;
  name: string;
  sleeve: "CORE" | "SATELLITE" | "SWING";
  weightPct: number;
  amountRs: number | null;
  expectedCagrPct: number | null;
  intervalLowPct: number | null;
  intervalHighPct: number | null;
  surfaceNote: string;
  optimizerNotes: string[];
}

export interface BrainCard {
  asOfKey: string;

  trancheRs: number | null;
  trancheMultiplier: number;
  trancheBand: string;
  trancheNote: string;
  lines: BrainCardLine[];
  blendedCagrPct: number | null;
  cashPct: number;
  refused: Array<{ symbol: string; why: string }>;

  swingBoard: SwingBoardRow[];

  minerviniTiming: MarketTimingRead | null;

  minerviniRulebook: {
    totalItems: number;
    measuredItems: number;
    aiRequiredItems: number;
    families: Array<{ family: string; items: number }>;
  };

  sectorRotation: SectorRotationStripResult | null;
  trailOpen: number;
  trailGraded: number;

  gaps: string[];

  marketContext: string[];
  note: string;
}

function istKey(d: Date): string {
  const ist = new Date(d.getTime() + (5 * 60 + 30) * 60 * 1000);
  return ist.toISOString().slice(0, 10);
}

async function buildStockSurface(ticker: string): Promise<ExpectedReturnSurface | null> {

  const { getLatestMcDistributions } = await import("@/lib/goal-fit-service");
  const dist = (await getLatestMcDistributions([ticker])).get(ticker) ?? null;
  const p50 = dist?.p50AnnualPct ?? null;
  const fundamental = p50 != null && Number.isFinite(p50) && p50 > -100
    ? { cagrPct: p50, confidence: 0.6 }
    : { cagrPct: null, confidence: null };

  const est = await db.analystEstimateSnapshot.findFirst({
    where: { ticker },
    orderBy: { dateKey: "desc" },
    select: { targetMeanPrice: true },
  });
  const lastClose = await db.stockPricePoint.findFirst({
    where: { ticker },
    orderBy: { dateKey: "desc" },
    select: { close: true },
  });
  const analyst =
    est?.targetMeanPrice != null && lastClose?.close != null && lastClose.close > 0
      ? { cagrPct: (est.targetMeanPrice / lastClose.close - 1) * 100, confidence: 0.4 }
      : { cagrPct: null, confidence: null };

  const closes = await db.stockPricePoint.findMany({
    where: { ticker },
    orderBy: { dateKey: "desc" },
    take: 260,
    select: { dateKey: true, close: true },
  });
  let momentum = { cagrPct: null as number | null, confidence: null as number | null };
  if (closes.length >= 200) {
    const latest = closes[0]!.close;
    const yearAgo = closes[closes.length - 1]!.close;
    if (yearAgo > 0) momentum = { cagrPct: (latest / yearAgo - 1) * 100, confidence: 0.3 };
  }
  const surface = expectedReturnSurface({
    symbol: ticker,
    fundamental,
    analyst,
    momentum,
    regimeTiltPp: null,
  });
  return surface.expectedCagrPct == null ? null : surface;
}

async function buildFundSurface(fundId: string, fundScore: number | null, return3yCagrPct: number | null): Promise<ExpectedReturnSurface | null> {
  const navs = await db.fundNavPoint.findMany({
    where: { fundId },
    orderBy: { dateKey: "desc" },
    take: 300,
    select: { dateKey: true, nav: true },
  });
  let momentum = { cagrPct: null as number | null, confidence: null as number | null };
  if (navs.length >= 100) {
    const latest = navs[0]!.nav;
    const past = navs[navs.length - 1]!.nav;
    if (past > 0) momentum = { cagrPct: (Math.pow(latest / past, 365 / Math.max(1, (Date.parse(navs[0]!.dateKey) - Date.parse(navs[navs.length - 1]!.dateKey)) / 86_400_000)) - 1) * 100, confidence: 0.3 };
  }

  let fundamental: { cagrPct: number | null; confidence: number | null };
  let storedBasePct: number | null = null;
  try {

    const proj = await db.fundProjection.findUnique({
      where: { fundId },
      select: { json: true },
    });
    if (proj) {
      const parsed = JSON.parse(proj.json) as { basePct?: unknown };
      const b = parsed?.basePct;
      storedBasePct = typeof b === "number" && Number.isFinite(b) ? b : null;
    }
  } catch {
    storedBasePct = null;
  }
  if (storedBasePct != null) {
    fundamental = { cagrPct: storedBasePct, confidence: 0.6 };
  } else {
    fundamental = fundScore != null
      ? { cagrPct: 8 + (fundScore / 100) * 14, confidence: 0.5 }
      : return3yCagrPct != null
        ? { cagrPct: return3yCagrPct, confidence: 0.4 }
        : { cagrPct: null, confidence: null };
  }
  const surface = expectedReturnSurface({
    symbol: fundId,
    fundamental,
    analyst: { cagrPct: null, confidence: null },
    momentum,
    regimeTiltPp: null,
  });
  return surface.expectedCagrPct == null ? null : surface;
}

export async function buildBrainCard(now: Date = new Date()): Promise<BrainCard> {
  const asOfKey = istKey(now);
  const gaps: string[] = [];

  let trancheRs: number | null = null;

  let goalCorpusRs: number | null = null;
  try {
    const state = await computeGoalState(now);
    trancheRs = state.profile.monthlySip ?? null;
    goalCorpusRs = state.valuation.corpusWithCash ?? state.valuation.corpus ?? null;
  } catch {
    gaps.push("the goal profile could not be read — the tranche line is absent (never guessed)");
  }

  const peHistory = await getIndexValuationHistory();
  const latestPe = [...peHistory].reverse().find((h) => h.pe != null)?.pe ?? null;
  const td = trancheDecision(peHistory, latestPe, trancheRs);
  const trancheAfterRule = td.scaledTrancheRs;

  const niftyRows = (
    await db.marketIndicatorPoint.findMany({
      where: { name: "NIFTY_50" },
      orderBy: { dateKey: "desc" },
      take: 1300,
      select: { dateKey: true, value: true },
    })
  ).reverse();
  const niftyReturns: number[] = [];
  for (let i = 1; i < niftyRows.length; i++) {
    const prev = niftyRows[i - 1]!.value;
    if (prev > 0) niftyReturns.push(niftyRows[i]!.value / prev - 1);
  }
  const boot = niftyReturns.length >= 60 ? blockBootstrapDrawdowns(niftyReturns, { blockSize: 20, paths: 800, seed: 20261022 }) : null;
  const marketTailPct = boot?.p99Pct ?? null;
  if (boot == null) gaps.push("the NIFTY_50 history is under 60 observations — the fat-tail reading (and every tail penalty) is absent this month");

  const candidates: BrainCandidate[] = [];
  const surfaces = new Map<string, ExpectedReturnSurface>();
  try {
    const latestMcDay = await db.monteCarloOutcome.findFirst({ orderBy: { asOfKey: "desc" }, select: { asOfKey: true } });
    const mcTickers = latestMcDay
      ? (await db.monteCarloOutcome.findMany({ where: { asOfKey: latestMcDay.asOfKey }, distinct: ["ticker"], select: { ticker: true }, take: 24 })).map((r) => r.ticker)
      : [];
    const companies = await db.company.findMany({
      where: { ticker: { in: mcTickers.slice(0, 12) } },
      select: { ticker: true, name: true, sector: true },
    });
    for (const co of companies) {
      const surface = await buildStockSurface(co.ticker);
      if (!surface) continue;
      surfaces.set(co.ticker, surface);
      candidates.push({
        symbol: co.ticker,
        name: co.name,
        kind: "STOCK",
        sleeve: "SATELLITE",
        expectedCagrPct: surface.expectedCagrPct!,
        tailP99Pct: marketTailPct,
        liquidityMonths: null,
        sector: co.sector ?? null,
        isIndexFund: false,
      });
    }
  } catch {
    gaps.push("the GoalFit stock surfaces could not be assembled (no stored MC distributions yet)");
  }
  try {

    const pool = await db.mutualFund.findMany({
      where: { tier: "listed" },
      orderBy: [{ fundScore: "desc" }, { return3yCagrPct: "desc" }, { aumCr: "desc" }],
      take: 120,
      select: { id: true, schemeName: true, fundScore: true, return3yCagrPct: true, category: true },
    });
    const familyOf = (name: string) =>
      name.replace(/·.*$/, "").replace(/direct plan|regular plan/gi, "").replace(/[-–]?\s*(G|I(DCW)?)\s*$/i, "").replace(/\s+/g, " ").trim();
    const variantRank = (name: string) =>
      (/direct plan/i.test(name) ? 0 : 2) + (/\bG\s*$|growth/i.test(name) ? 0 : 1);
    const seen = new Map<string, { rank: number }>();
    const funds: typeof pool = [];
    for (const f of pool) {
      const fam = familyOf(f.schemeName);
      const rank = variantRank(f.schemeName);
      const prior = seen.get(fam);
      if (prior == null) {
        seen.set(fam, { rank });
        funds.push(f);
      } else if (rank < prior.rank) {

        const idx = funds.findIndex((x) => familyOf(x.schemeName) === fam);
        if (idx >= 0) funds[idx] = f;
        seen.set(fam, { rank });
      }
      if (funds.length >= 6) break;
    }
    for (const f of funds) {
      const surface = await buildFundSurface(f.id, f.fundScore, f.return3yCagrPct);
      if (!surface) continue;
      surfaces.set(f.id, surface);
      candidates.push({
        symbol: f.id,
        name: f.schemeName,
        kind: "FUND",
        sleeve: "CORE",
        expectedCagrPct: surface.expectedCagrPct!,
        tailP99Pct: marketTailPct,
        liquidityMonths: null,
        sector: null,
        isIndexFund: /index|nifty|sensex/i.test(f.category ?? ""),
      });
    }
  } catch {
    gaps.push("no stored funds with a usable projection — the CORE sleeve is absent this month");
  }
  if (!candidates.length) gaps.push("no candidate carries a usable surface — the optimizer has nothing to allocate (the honest empty state)");

  const alloc: BrainAllocationResult = allocateBrainMonth(candidates);
  const lines: BrainCardLine[] = alloc.allocations.map((a) => {
    const cand = candidates.find((c) => c.symbol === a.symbol)!;
    const s = surfaces.get(a.symbol);
    return {
      kind: cand.kind,
      symbol: cand.symbol,
      name: cand.name,
      sleeve: cand.sleeve,
      weightPct: a.weightPct,
      amountRs: trancheAfterRule != null ? Math.round((trancheAfterRule * a.weightPct) / 100) : null,
      expectedCagrPct: s?.expectedCagrPct ?? null,
      intervalLowPct: s?.intervalLowPct ?? null,
      intervalHighPct: s?.intervalHighPct ?? null,
      surfaceNote: s?.note ?? "",
      optimizerNotes: a.notes,
    };
  });

  const marketContext: string[] = [];
  const sentimentByTicker = new Map<string, { scorePct: number | null; label: string | null; dateKey: string }>();
  try {
    const rows = await db.sentimentSnapshot.findMany({
      orderBy: { dateKey: "desc" },
      take: 800,
      select: { ticker: true, dateKey: true, scorePct: true, label: true },
    });
    for (const r of rows) if (!sentimentByTicker.has(r.ticker)) sentimentByTicker.set(r.ticker, { scorePct: r.scorePct, label: r.label, dateKey: r.dateKey });
  } catch {
  }
  const ratingByTicker = new Map<string, { agency: string; rating: string; action: string; ratingDate: string }>();
  try {
    const rows = await db.creditRatingSnapshot.findMany({
      orderBy: { ratingDate: "desc" },
      take: 600,
      select: { ticker: true, agency: true, rating: true, action: true, ratingDate: true },
    });
    for (const r of rows) if (r.ticker && !ratingByTicker.has(r.ticker)) ratingByTicker.set(r.ticker, { agency: r.agency, rating: r.rating, action: r.action, ratingDate: r.ratingDate != null ? istKey(new Date(r.ratingDate)) : "n/a" });
  } catch {
  }
  const sebiByTicker = new Map<string, { orderNo: string; dateKey: string; category: string }>();
  try {
    const rows = await db.sebiOrderRow.findMany({
      orderBy: { dateKey: "desc" },
      take: 600,
      select: { ticker: true, orderNo: true, dateKey: true, category: true },
    });
    for (const r of rows) if (r.ticker && !sebiByTicker.has(r.ticker)) sebiByTicker.set(r.ticker, { orderNo: r.orderNo ?? "n/a", dateKey: r.dateKey ?? "n/a", category: r.category });
  } catch {
  }
  const predByTicker = new Map<string, { dateKey: string; bearPct: number | null; basePct: number | null; bullPct: number | null; confidence: string }>();
  try {
    const rows = await db.predictionSnapshot.findMany({
      orderBy: { dateKey: "desc" },
      take: 600,
      select: { ticker: true, dateKey: true, bearPct: true, basePct: true, bullPct: true, confidence: true },
    });
    for (const r of rows) if (!predByTicker.has(r.ticker)) predByTicker.set(r.ticker, { dateKey: r.dateKey, bearPct: r.bearPct, basePct: r.basePct, bullPct: r.bullPct, confidence: r.confidence });
  } catch {
  }
  const sectorBySymbol = new Map<string, string | null>();
  for (const c of candidates) sectorBySymbol.set(c.symbol, c.sector ?? null);
  const fpiBySector = new Map<string, number>();
  let fpiDateKey: string | null = null;
  try {
    const rows = await db.fpiSectorFlowDay.findMany({
      orderBy: { dateKey: "desc" },
      take: 200,
      select: { dateKey: true, sector: true, equityNetCr: true },
    });
    if (rows.length > 0) {
      fpiDateKey = rows[0]!.dateKey;
      for (const r of rows) if (r.dateKey === fpiDateKey && r.equityNetCr != null && Number.isFinite(r.equityNetCr)) fpiBySector.set(r.sector, r.equityNetCr);
    }
  } catch {
  }
  try {
    const rows = await db.googleTrendRow.findMany({
      orderBy: { dateKey: "desc" },
      take: 20,
      select: { dateKey: true, rank: true, query: true },
    });
    if (rows.length > 0) {
      const top = rows.slice(0, 3).map((r) => `"${r.query}"`).join(", ");
      marketContext.push(`India Google Trends (as of ${rows[0]!.dateKey}): the day's top queries ${top} — the retail-attention read, context only`);
    }
  } catch {
  }
  if (fpiBySector.size > 0 && fpiDateKey != null) {
    const entries = [...fpiBySector.entries()];
    const ins = entries.filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]).slice(0, 3);
    const outs = entries.filter(([, v]) => v < 0).sort((a, b) => a[1] - b[1]).slice(0, 3);
    const fmt = (e: [string, number]) => `${e[0]} ${e[1] >= 0 ? "+" : "−"}₹${Math.abs(Math.round(e[1])).toLocaleString("en-IN")}cr`;
    marketContext.push(`FPI sector flows (fortnight ended ${fpiDateKey}): IN ${ins.map(fmt).join(" · ") || "none"} | OUT ${outs.map(fmt).join(" · ") || "none"}`);
  }

  for (const line of lines) {
    if (line.kind !== "STOCK") continue;
    const sent = sentimentByTicker.get(line.symbol);
    if (sent != null && sent.scorePct != null && Number.isFinite(sent.scorePct)) {
      line.optimizerNotes.push(`news sentiment ${sent.scorePct >= 0 ? "+" : ""}${sent.scorePct.toFixed(0)} (${sent.label ?? "n/a"}) as of ${sent.dateKey}`);
    }
    const rat = ratingByTicker.get(line.symbol);
    if (rat != null) {
      line.optimizerNotes.push(`credit rating ${rat.agency} ${rat.rating}${rat.action ? ` (${rat.action})` : ""} dated ${rat.ratingDate}`);
    }
    const ord = sebiByTicker.get(line.symbol);
    if (ord != null) {
      line.optimizerNotes.push(`SEBI order ${ord.orderNo} (${ord.category}) dated ${ord.dateKey} — governance flag, read the order before acting`);
    }
    const pred = predByTicker.get(line.symbol);
    if (pred != null && pred.basePct != null && Number.isFinite(pred.basePct)) {
      const b = (v: number | null) => (v == null || !Number.isFinite(v) ? "—" : `${v >= 0 ? "+" : ""}${v.toFixed(0)}%`);
      line.optimizerNotes.push(`the prediction ledger's latest 12m band (as of ${pred.dateKey}): bear ${b(pred.bearPct)} · base ${b(pred.basePct)} · bull ${b(pred.bullPct)}, confidence ${pred.confidence}`);
    }
    const sector = sectorBySymbol.get(line.symbol) ?? null;
    const flow = sector != null ? fpiBySector.get(sector) : undefined;
    if (flow != null && Number.isFinite(flow)) {
      line.optimizerNotes.push(`the sector's FPI fortnight flow ${flow >= 0 ? "+" : "−"}₹${Math.abs(Math.round(flow)).toLocaleString("en-IN")}cr (${sector})`);
    }
  }

  let trailOpen = 0;
  try {
    for (const line of lines) {
      const existing = await db.brainCallRow.findUnique({
        where: { kind_symbol_dateKey: { kind: line.kind, symbol: line.symbol, dateKey: asOfKey } },
        select: { id: true },
      });
      if (existing) continue;
      await db.brainCallRow.create({
        data: {
          kind: line.kind,
          symbol: line.symbol,
          displayName: line.name,
          action: "BUY",
          dateKey: asOfKey,
          sleeve: line.sleeve,
          weightPct: line.weightPct,
          amountRs: line.amountRs,
          expectedCagrPct: line.expectedCagrPct,
          intervalLowPct: line.intervalLowPct,
          intervalHighPct: line.intervalHighPct,
          riskNote: marketTailPct != null ? `the market's fat-tail p99 ${marketTailPct.toFixed(0)}% (the M1 bootstrap proxy)` : "no tail reading this month",
          taxNote: "LTCG 12.5% beyond the ₹1.25L/FY exemption at 12+ months (the indian-tax table); STCG 20% before",
          reasoningJson: JSON.stringify({ surface: line.surfaceNote, optimizer: line.optimizerNotes }),
        },
      });
      trailOpen++;
    }
  } catch {
    gaps.push("the paper-trail write failed — the card still reads (the trail catches up on the next read)");
  }

  let trailGraded = 0;
  try {
    trailGraded = await gradeMaturedBrainCalls(now);
  } catch {
  }

  const swingBoard: SwingBoardRow[] = [];

  let vixZoneBoard: string | null = null;

  let marketGate: {
    niftyClose: number | null;
    dma200: number | null;
    distTo200DmaPct: number | null;
    below200Dma: boolean | null;
    hmmState: string | null;
    breadthZone: string | null;
    breadthCompositePct: number | null;
    breadthAsOfKey: string | null;
    breadthAdvancing: number | null;
    breadthDeclining: number | null;
    breadthPctAbove50Dma: number | null;
    note: string;
  } | null = null;

  let swingHeat: SwingPortfolioHeat | null = null;

  let sectorRotation: SectorRotationStripResult | null = null;

  let minerviniTiming: MarketTimingRead | null = null;
  try {
    const niftyIdxRows = (
      await db.sectorIndexPoint.findMany({
        where: { indexKey: "nifty-50" },
        orderBy: { dateKey: "desc" },
        take: 300,
        select: { dateKey: true, close: true, volume: true },
      })
    ).reverse();
    if (niftyIdxRows.length >= 26) {
      minerviniTiming = minerviniMarketTimingGate(
        niftyIdxRows.map((r) => ({
          dateKey: r.dateKey,
          o: r.close,
          h: r.close,
          l: r.close,
          c: r.close,
          v: r.volume == null ? 0 : Number(r.volume),
        })),
      );
    }
  } catch {
    minerviniTiming = null;
  }
  try {

    let vixZone: string | null = null;
    try {
      const vixRows = await db.marketIndicatorPoint.findMany({
        where: { name: "INDIA_VIX" },
        orderBy: { dateKey: "desc" },
        take: 1300,
        select: { value: true },
      });
      const vixHistory = vixRows.map((r) => r.value).filter((v) => Number.isFinite(v) && v > 0);
      if (vixHistory.length > 0) {
        const z = vixPercentile(vixHistory[0]!, vixHistory).zone;
        vixZone = z;
        vixZoneBoard = z;
      }
    } catch {
      vixZone = null;
    }

    try {
      const niftyRows = await db.marketIndicatorPoint.findMany({
        where: { name: "NIFTY_50" },
        orderBy: { dateKey: "desc" },
        take: 260,
        select: { dateKey: true, value: true },
      });
      const closes = niftyRows
        .map((r) => r.value)
        .filter((v) => typeof v === "number" && Number.isFinite(v) && v > 0)
        .reverse();
      let below200: boolean | null = null;
      let dma200: number | null = null;
      let distPct: number | null = null;
      if (closes.length >= 200) {
        const last = closes[closes.length - 1]!;
        dma200 = closes.slice(-200).reduce((s, x) => s + x, 0) / 200;
        below200 = last < dma200;
        distPct = (last / dma200 - 1) * 100;
      }

      let hmmState: string | null = null;
      if (closes.length >= 201) {
        const rets: number[] = [];
        for (let k = 1; k < closes.length; k++) {
          rets.push((closes[k]! / closes[k - 1]! - 1) * 100);
        }
        const fit = regime3States(rets);
        hmmState = fit.currentState;
      }

      let breadthZone: string | null = null;
      let breadthCompositePct: number | null = null;
      let breadthAsOfKey: string | null = null;
      let breadthAdvancing: number | null = null;
      let breadthDeclining: number | null = null;
      let breadthPctAbove50Dma: number | null = null;
      try {
        const breadthRow = await db.marketBreadthRow.findFirst({
          orderBy: { asOfKey: "desc" },
          select: { asOfKey: true, compositePct: true, zone: true, advancing: true, declining: true, pctAbove50Dma: true },
        });
        if (breadthRow != null) {
          breadthZone = breadthRow.zone;
          breadthCompositePct = breadthRow.compositePct;
          breadthAsOfKey = breadthRow.asOfKey;
          breadthAdvancing = breadthRow.advancing;
          breadthDeclining = breadthRow.declining;
          breadthPctAbove50Dma = breadthRow.pctAbove50Dma;
        }
      } catch {
      }
      const parts: string[] = [];
      parts.push(
        below200 == null
          ? "NIFTY 200-DMA: series too thin (< 200 points) — no direction gate, honestly"
          : `NIFTY 50 ${below200 ? "BELOW" : "above"} its 200-DMA (${distPct!.toFixed(1)}% away)`,
      );
      parts.push(hmmState != null ? `HMM regime: ${hmmState}` : "HMM regime: abstained (floor unmet)");
      parts.push(
        breadthZone != null
          ? `breadth: ${breadthZone} (${breadthCompositePct != null ? breadthCompositePct.toFixed(0) : "—"}/100, as of ${breadthAsOfKey})`
          : "breadth: no stored composite yet — the 21:00 pass fills it",
      );
      if (closes.length >= 10) {
        const recent = closes.slice(-30);
        let peak = recent[0]!;
        let maxSetbackPct = 0;
        for (const c of recent) {
          if (c > peak) peak = c;
          const setback = peak > 0 ? ((peak - c) / peak) * 100 : 0;
          if (setback > maxSetbackPct) maxSetbackPct = setback;
        }
        parts.push(
          `SW-49 index-setback containment: deepest peak-to-trough setback over the last ${recent.length} NIFTY sessions = ${maxSetbackPct.toFixed(1)}% — ${
            maxSetbackPct <= 5
              ? "≤ 5%, the lockout-rally containment (the tape that favors fresh swing entries)"
              : "> 5% — correction territory; the biggest winners begin their moves as the market comes OUT of the correction (SW-48)"
          } [Mark Minervini AI_Structured.json SW-49]`,
        );
      }
      marketGate = {
        niftyClose: closes.length > 0 ? closes[closes.length - 1]! : null,
        dma200,
        distTo200DmaPct: distPct,
        below200Dma: below200,
        hmmState,
        breadthZone,
        breadthCompositePct,
        breadthAsOfKey,
        breadthAdvancing,
        breadthDeclining,
        breadthPctAbove50Dma,
        note: parts.join(" · ") + (minerviniTiming != null ? ` · MINERVINI TIMING: ${minerviniTiming.note}` : ""),
      };
    } catch {
      marketGate = null;
    }

    let oiPcr: { pcr: number | null; asOfKey: string } | null = null;
    try {
      const pcrRows = await getStoredPcrSeries("NIFTY", 1);
      const latest = pcrRows.length ? pcrRows[pcrRows.length - 1]! : null;
      if (latest) oiPcr = { pcr: latest.value, asOfKey: latest.dateKey };
    } catch {
      oiPcr = null;
    }

    try {
      const nonSectorKeys = new Set([
        "nifty-50", "nifty-next-50", "nifty-100", "nifty-200", "nifty-500",
        "nifty-midcap-150", "nifty-smallcap-250", "nifty-midsmall-400", "india-vix",
      ]);
      const stripSectorKeys = SECTOR_INDEX_ALLOWLIST.map((e) => e.key).filter((k) => !nonSectorKeys.has(k));

      const stripCutoff = istKey(new Date(now.getTime() - 150 * 86_400_000));
      const stripRows = await db.sectorIndexPoint.findMany({
        where: { indexKey: { in: ["nifty-50", ...stripSectorKeys] }, dateKey: { gte: stripCutoff } },
        select: { indexKey: true, indexName: true, dateKey: true, close: true },
      });
      sectorRotation = sectorRotationStrip(
        stripRows.filter((r) => r.indexKey === "nifty-50").map((r) => ({ dateKey: r.dateKey, close: r.close })),
        stripRows
          .filter((r) => r.indexKey !== "nifty-50")
          .map((r) => ({ indexKey: r.indexKey, indexName: r.indexName, dateKey: r.dateKey, close: r.close })),
      );
      gaps.push(
        `sector rotation strip: ${sectorRotation.reads.length} sector(s) ranked vs the NIFTY 50 (1m/3m growth ratios; ${sectorRotation.abstained.length} abstained, each named — the data arrives via the desktop FETCH leg, an empty strip is honest)`,
      );
    } catch {
      sectorRotation = null;
    }

    let scanWindowStart = "";
    try {
      const latestPoint = await db.stockPricePoint.findFirst({ orderBy: { dateKey: "desc" }, select: { dateKey: true } });
      if (latestPoint) {
        scanWindowStart = istKey(new Date(Date.parse(`${latestPoint.dateKey}T00:00:00Z`) - 400 * 86_400_000));
      }
    } catch {
      scanWindowStart = "";
    }
    const readBars = async (
      tickers: string[],
    ): Promise<Map<string, Array<{ dateKey: string; close: number; volume: number | null; open: number | null; high: number | null; low: number | null; adjustedClose: number | null }>>> => {
      const out = new Map<string, Array<{ dateKey: string; close: number; volume: number | null; open: number | null; high: number | null; low: number | null; adjustedClose: number | null }>>();
      if (tickers.length === 0 || scanWindowStart === "") return out;
      const rows = await db.stockPricePoint.findMany({
        where: { ticker: { in: tickers }, dateKey: { gte: scanWindowStart } },

        select: { ticker: true, dateKey: true, close: true, volume: true, open: true, high: true, low: true, adjustedClose: true },
      });
      for (const r of rows) {
        const t = r.ticker.toUpperCase();
        const list = out.get(t) ?? [];
        list.push({
          dateKey: r.dateKey,
          close: r.close,
          volume: r.volume == null ? null : Number(r.volume),
          open: r.open == null ? null : r.open,
          high: r.high == null ? null : r.high,
          low: r.low == null ? null : r.low,
          adjustedClose: r.adjustedClose == null ? null : Number(r.adjustedClose),
        });
        out.set(t, list);
      }
      for (const list of out.values()) list.sort((a, b) => (a.dateKey < b.dateKey ? -1 : a.dateKey > b.dateKey ? 1 : 0));
      return out;
    };

    let membershipTickers: string[] = [];
    try {
      const snap = await db.indexMembershipRow.findFirst({
        where: { indexName: "NIFTY 500" },
        orderBy: { asOfKey: "desc" },
        select: { asOfKey: true },
      });
      if (snap) {
        const memberRows = await db.indexMembershipRow.findMany({
          where: { asOfKey: snap.asOfKey, indexName: "NIFTY 500", isMember: true },
          select: { ticker: true },
        });
        membershipTickers = [...new Set(memberRows.map((r) => r.ticker.trim().toUpperCase()).filter((t) => t !== ""))];
      }
    } catch {
      membershipTickers = [];
    }

    let scanCandidates: Array<{ ticker: string; name: string }> = [];
    let universeNote = "";
    let barsByTicker = new Map<string, Array<{ dateKey: string; close: number; volume: number | null; open: number | null; high: number | null; low: number | null; adjustedClose: number | null }>>();
    if (membershipTickers.length > 0) {

      const [companyRows, barsRead] = await Promise.all([
        db.company.findMany({ where: { ticker: { in: membershipTickers } }, select: { ticker: true, name: true } }),
        readBars(membershipTickers),
      ]);
      barsByTicker = barsRead;
      const liquidity = new Map<string, ReturnType<typeof medianDailyTradedValueCr>>();
      for (const [ticker, pts] of barsByTicker) {
        liquidity.set(ticker, medianDailyTradedValueCr(pts.map((p) => ({ close: p.close, volume: p.volume }))));
      }
      const od3 = deriveOd3Universe(membershipTickers, companyRows, liquidity);
      scanCandidates = od3.universe.map((u) => ({ ticker: u.ticker, name: u.name }));
      universeNote = od3.note;
    } else {

      const top = await db.company.findMany({
        orderBy: [{ marketCapCr: "desc" }],
        take: 40,
        select: { ticker: true, name: true },
      });
      scanCandidates = top.map((c) => ({ ticker: c.ticker, name: c.name }));
      barsByTicker = await readBars(scanCandidates.map((c) => c.ticker));
      universeNote =
        "swing universe FALLBACK (no OD3): no stored NIFTY 500 membership snapshot on this build (the IndexMembershipRow sweep has not run) — the board scans the prior top-40 by market cap, LABELLED; run the desktop FETCH leg's index-membership sweep to arm the dynamic universe";
    }

    let bannedSymbols = new Set<string>();
    try {
      const latestBan = await db.fnoBanRow.findFirst({ orderBy: { dateKey: "desc" }, select: { dateKey: true } });
      if (latestBan) {
        const banRows = await db.fnoBanRow.findMany({ where: { dateKey: latestBan.dateKey }, select: { symbol: true } });
        bannedSymbols = new Set(banRows.map((b) => b.symbol.toUpperCase()));
      }
    } catch {
      bannedSymbols = new Set();
    }

    let surveillanceByTicker = new Map<string, string>();
    try {
      const flags = await db.surveillanceFlag.findMany({
        select: { ticker: true, framework: true, stage: true, direction: true },
      });
      for (const f of flags) {
        const t = f.ticker.toUpperCase();
        const label = `${f.framework} ${f.stage}${f.direction === "SHORT" ? " (short)" : ""}`;
        surveillanceByTicker.set(t, surveillanceByTicker.has(t) ? `${surveillanceByTicker.get(t)} · ${label}` : label);
      }
    } catch {
      surveillanceByTicker = new Map();
    }

    let marketTimingNote: string | null = null;
    try {
      const idxRows = (
        await db.sectorIndexPoint.findMany({
          where: { indexKey: "nifty-50" },
          orderBy: { dateKey: "desc" },
          take: 260,
          select: { dateKey: true, close: true },
        })
      ).reverse();
      const closes = idxRows
        .map((r) => r.close)
        .filter((c) => typeof c === "number" && Number.isFinite(c) && c > 0);
      if (closes.length >= 200) {
        const last = closes[closes.length - 1];
        const sma200 = closes.slice(-200).reduce((a, b) => a + b, 0) / 200;
        const sma50 =
          closes.length >= 50 ? closes.slice(-50).reduce((a, b) => a + b, 0) / 50 : null;
        marketTimingNote =
          `MARKET TIMING — the NIFTY 50 closed ${last.toFixed(1)} vs its 200-day mean ${sma200.toFixed(1)} (${last >= sma200 ? "ABOVE — the long direction gate is open" : "BELOW — the long direction gate is closed"})` +
          (sma50 !== null ? ` and 50-day mean ${sma50.toFixed(1)} (${last >= sma50 ? "short trend up" : "short trend down"})` : "") +
          ` (${closes.length} stored index bars)`;
      } else if (idxRows.length > 0) {
        marketTimingNote = `MARKET TIMING — the mean-position read abstains: only ${closes.length} usable index close(s) stored (the 200-day mean needs 200; the ind_close_all lane has not backfilled this name yet)`;
      }
    } catch {
      marketTimingNote = null;
    }

    let benchSeries: PricePointLite[] = [];
    try {

      const benchRows = (
        await db.stockPricePoint.findMany({
          where: { ticker: "NIFTYBEES" },
          orderBy: { dateKey: "desc" },
          take: 1200,
          select: { dateKey: true, close: true, adjustedClose: true },
        })
      ).reverse();
      benchSeries = benchRows.map((p) => ({
        dateKey: p.dateKey,
        close: typeof p.adjustedClose === "number" && Number.isFinite(p.adjustedClose) && p.adjustedClose > 0 ? p.adjustedClose : p.close,
      }));
    } catch {
      benchSeries = [];
    }

    let earningsByTicker = new Map<string, { dateKey: string; daysAway: number; confirmed: boolean }>();
    try {
      const { getUpcomingEarnings } = await import("@/lib/market-data/earnings-dates");
      for (const u of await getUpcomingEarnings(30)) {
        if (!earningsByTicker.has(u.ticker)) {
          earningsByTicker.set(u.ticker, { dateKey: u.dateKey, daysAway: u.daysAway, confirmed: u.confirmed });
        }
      }
    } catch {
      earningsByTicker = new Map();
    }

    const trendScoreByTicker = new Map<string, number>();

    let niftyBenchCloses: Array<{ date: string; close: number }> = [];
    try {
      const benchRows = (
        await db.benchmarkRow.findMany({
          where: { symbol: "NIFTY_50_TRI" },
          orderBy: { dateKey: "desc" },
          take: 1200,
          select: { dateKey: true, close: true },
        })
      ).reverse();
      niftyBenchCloses = benchRows.map((r) => ({ date: r.dateKey, close: r.close }));
    } catch {
      niftyBenchCloses = [];
    }

    const minerviniFactsByTicker = new Map<string, MinerviniFundamentals>();
    try {
      const scanTickers = [...new Set(scanCandidates.map((c) => c.ticker.toUpperCase()))];
      if (scanTickers.length > 0) {
        const cutoffYear = new Date().getUTCFullYear() - 5;
        const fyRows = await db.financialYear.findMany({
          where: { company: { ticker: { in: scanTickers } }, year: { gte: cutoffYear } },
          select: {
            year: true, eps: true, revenue: true, grossProfit: true, pat: true,
            company: { select: { ticker: true } },
          },
          orderBy: { year: "asc" },
        });
        const byTicker = new Map<string, { year: number; eps: number | null; revenue: number | null; grossProfit: number | null; pat: number | null }[]>();
        for (const r of fyRows) {
          const t = r.company.ticker.toUpperCase();
          const list = byTicker.get(t) ?? [];
          list.push({ year: r.year, eps: r.eps ?? null, revenue: r.revenue ?? null, grossProfit: r.grossProfit ?? null, pat: r.pat ?? null });
          byTicker.set(t, list);
        }
        const cagr = (now: number | null, prev: number | null): number | null =>
          now != null && prev != null && prev > 0 && now > 0 ? (Math.pow(now / prev, 1 / 3) - 1) * 100 : null;

        const qRows = await db.quarterlyResult.findMany({
          where: { ticker: { in: scanTickers } },
          select: { ticker: true, fy: true, quarter: true, periodLabel: true, periodEndKey: true, eps: true, revenueCr: true, opmPct: true },
          orderBy: { periodEndKey: "asc" },
        });
        const qByTicker = new Map<string, typeof qRows>();
        for (const q of qRows) {
          const t = q.ticker.toUpperCase();
          const list = qByTicker.get(t) ?? [];
          list.push(q);
          qByTicker.set(t, list);
        }
        for (const [t, rows] of byTicker) {
          if (rows.length < 2) continue;
          const latest = rows[rows.length - 1]!;
          const prev3 = rows.find((r) => r.year === latest.year - 3) ?? null;
          const gm = (r: typeof latest): number | null =>
            r.grossProfit != null && r.revenue != null && r.revenue > 0 ? (r.grossProfit / r.revenue) * 100 : null;
          const gmNow = gm(latest);
          const gmPrev = prev3 ? gm(prev3) : null;
          const nm = (r: typeof latest): number | null =>
            r.pat != null && r.revenue != null && r.revenue > 0 ? (r.pat / r.revenue) * 100 : null;
          const nmNow = nm(latest);
          const nmPrev = prev3 ? nm(prev3) : null;

          let epsYoY: number | null = null;
          let salesYoY: number | null = null;
          let qLabel: string | null = null;
          const qs = qByTicker.get(t) ?? [];
          if (qs.length > 0) {
            const lastQ = qs[qs.length - 1]!;
            const yearAgo = qs.find((x) => x.fy === lastQ.fy - 1 && x.quarter === lastQ.quarter) ?? null;
            if (yearAgo != null) {
              if (lastQ.eps != null && yearAgo.eps != null && yearAgo.eps > 0 && lastQ.eps > 0) {
                epsYoY = (lastQ.eps / yearAgo.eps - 1) * 100;
                qLabel = lastQ.periodLabel;
              }
              if (lastQ.revenueCr != null && yearAgo.revenueCr != null && yearAgo.revenueCr > 0 && lastQ.revenueCr > 0) {
                salesYoY = (lastQ.revenueCr / yearAgo.revenueCr - 1) * 100;
                qLabel = qLabel ?? lastQ.periodLabel;
              }
            }
          }
          const epsYoYSeries: number[] = [];
          const salesYoYSeries: number[] = [];
          const opmSeries: number[] = [];
          for (let qi = Math.max(0, qs.length - 8); qi < qs.length; qi++) {
            const q = qs[qi]!;
            const yearAgoQ = qs.find((x) => x.fy === q.fy - 1 && x.quarter === q.quarter) ?? null;
            if (yearAgoQ != null) {
              if (q.eps != null && yearAgoQ.eps != null && yearAgoQ.eps > 0 && q.eps > 0) {
                epsYoYSeries.push((q.eps / yearAgoQ.eps - 1) * 100);
              }
              if (q.revenueCr != null && yearAgoQ.revenueCr != null && yearAgoQ.revenueCr > 0 && q.revenueCr > 0) {
                salesYoYSeries.push((q.revenueCr / yearAgoQ.revenueCr - 1) * 100);
              }
            }
            if (q.opmPct != null) opmSeries.push(q.opmPct);
          }
          minerviniFactsByTicker.set(t, {
            epsCagr3y: cagr(latest.eps, prev3?.eps ?? null),
            revenueCagr3y: cagr(latest.revenue, prev3?.revenue ?? null),
            grossMarginTrendPp: gmNow != null && gmPrev != null ? gmNow - gmPrev : null,
            netMarginTrendPp: nmNow != null && nmPrev != null ? nmNow - nmPrev : null,
            epsYoYLatestQuarterPct: epsYoY,
            salesYoYLatestQuarterPct: salesYoY,
            latestQuarterLabel: qLabel,
            epsYoYQuarterlyPct: epsYoYSeries,
            salesYoYQuarterlyPct: salesYoYSeries,
            opmQuarterlyPct: opmSeries,
          });
        }

      }
    } catch {
      minerviniFactsByTicker.clear();
    }

    let rsRankByTicker = rsPercentileRanks(
      [...barsByTicker.entries()].map(([ticker, pts]) => {
        if (pts.length < TREND_TEMPLATE_RS_RANK_BARS + 1) return { ticker, trailingReturnPct: null };
        const last = pts[pts.length - 1]!;
        const prev = pts[pts.length - 1 - TREND_TEMPLATE_RS_RANK_BARS]!;
        const a = last.adjustedClose != null && last.adjustedClose > 0 ? last.adjustedClose : last.close;
        const b = prev.adjustedClose != null && prev.adjustedClose > 0 ? prev.adjustedClose : prev.close;
        return { ticker, trailingReturnPct: a > 0 && b > 0 ? (a / b - 1) * 100 : null };
      }),
    );
    let rsRankSource = "the scanned candidates' own percentile (analytics cache cold) — NOTE: this fallback ranks plain 12-month returns, while the warm analytics map ranks 12−1 skip-month momentum (analytics-service): the same ≥70 bar applied to a different measure, always labelled here";
    try {
      const { getRsRankMap } = await import("@/lib/analytics-service");
      const cachedRank = await getRsRankMap();
      if (cachedRank.size >= 30) {
        rsRankByTicker = cachedRank;
        rsRankSource = "universe-wide (analytics cache, ≥30 names ranked)";
      } else if (cachedRank.size > rsRankByTicker.size) {
        rsRankByTicker = cachedRank;
        rsRankSource = `universe-wide (analytics cache, ${cachedRank.size} names ranked)`;
      }
    } catch {
    }
    for (const co of scanCandidates) {

      let stageLite: { stage: 1 | 2 | 3 | 4 | null; label: string | null; buyable: boolean | null } = { stage: null, label: null, buyable: null };
      let proximityLite: { tier: string | null; pctBelow52wHigh: number | null } = { tier: null, pctBelow52wHigh: null };

      const allPts = barsByTicker.get(co.ticker.toUpperCase()) ?? [];
      const pts = allPts.length > 260 ? allPts.slice(-260) : allPts;
      if (pts.length < 60) continue;

      let ohlcByDate = new Map<string, { open: number | null; high: number; low: number }>();
      try {
        const bhavRows = await db.bhavcopyArchiveRow.findMany({
          where: { symbol: co.ticker, dateKey: { in: pts.map((p) => p.dateKey) } },
          orderBy: { dateKey: "desc" },
          select: { dateKey: true, series: true, open: true, high: true, low: true },
        });
        for (const b of bhavRows) {

          const has = ohlcByDate.get(b.dateKey);
          const openOk = typeof b.open === "number" && Number.isFinite(b.open) && b.open > 0;
          if ((has == null || b.series === "EQ") && typeof b.high === "number" && Number.isFinite(b.high) && b.high > 0 && typeof b.low === "number" && Number.isFinite(b.low) && b.low > 0) {
            ohlcByDate.set(b.dateKey, { open: openOk ? b.open : null, high: b.high, low: b.low });
          }
        }
      } catch {
        ohlcByDate = new Map();
      }

      try {
        const bseRows = await db.bseBhavcopyRow.findMany({
          where: { ticker: co.ticker, dateKey: { in: pts.map((p) => p.dateKey) } },
          orderBy: { dateKey: "desc" },
          select: { dateKey: true, series: true, open: true, high: true, low: true },
        });
        const bseFilled = new Set<string>();
        for (const b of bseRows) {

          if (ohlcByDate.has(b.dateKey) && !bseFilled.has(b.dateKey)) continue;
          const openOk = typeof b.open === "number" && Number.isFinite(b.open) && b.open > 0;
          if (
            typeof b.high === "number" && Number.isFinite(b.high) && b.high > 0 &&
            typeof b.low === "number" && Number.isFinite(b.low) && b.low > 0 &&
            (!bseFilled.has(b.dateKey) || b.series === "EQ")
          ) {
            ohlcByDate.set(b.dateKey, { open: openOk ? b.open : null, high: b.high, low: b.low });
            bseFilled.add(b.dateKey);
          }
        }
      } catch {
      }

      for (const p of pts) {
        if (ohlcByDate.has(p.dateKey)) continue;
        const o = p.open;
        const h = p.high;
        const l = p.low;
        const hOk = h != null && Number.isFinite(h) && h > 0;
        const lOk = l != null && Number.isFinite(l) && l > 0;
        if (hOk && lOk) {
          ohlcByDate.set(p.dateKey, {
            open: o != null && Number.isFinite(o) && o > 0 ? o : null,
            high: h as number,
            low: l as number,
          });
        }
      }

      const boardBars: SwingBoardBar[] = pts.map((p) => {
        const ohlc = ohlcByDate.get(p.dateKey);
        return {
          dateKey: p.dateKey,
          open: ohlc?.open ?? null,
          high: ohlc?.high ?? null,
          low: ohlc?.low ?? null,
          close: p.close,
          volume: p.volume,
        };
      });
      let realRangeBars = 0;
      let adjFactorLast = 1;
      const rawBars = boardBars.map((b) => {
        if (b.high != null && b.low != null) {
          return { dateKey: b.dateKey, high: b.high, low: b.low, close: b.close };
        }
        return { dateKey: b.dateKey, high: b.close, low: b.close, close: b.close };
      });
      const swingBarsAdj = (() => {
        const out: Array<{ dateKey: string; open: number; high: number; low: number; close: number; volume?: number | null }> = [];
        for (let k = 0; k < boardBars.length; k++) {
          const b = boardBars[k]!;
          const p = pts[k]!;
          const adj =
            p.adjustedClose != null && Number.isFinite(p.adjustedClose) && p.adjustedClose > 0 && p.close > 0
              ? p.adjustedClose / p.close
              : 1;
          if (k === boardBars.length - 1) adjFactorLast = adj;
          const closeAdj = p.close > 0 ? p.close * adj : p.close;
          if (b.high != null && b.low != null) {
            realRangeBars++;
            out.push({
              dateKey: b.dateKey,
              open: (b.open ?? p.close) * adj,
              high: b.high * adj,
              low: b.low * adj,
              close: closeAdj,
              volume: b.volume ?? null,
            });
          } else {
            out.push({ dateKey: b.dateKey, open: closeAdj, high: closeAdj, low: closeAdj, close: closeAdj, volume: b.volume ?? null });
          }
        }
        return out;
      })();
      let reading = swingSetup(co.ticker, swingBarsAdj);

      const unadj = (v: number | null): number | null => (v == null || !Number.isFinite(v) ? null : v / adjFactorLast);
      if (adjFactorLast !== 1 && Number.isFinite(adjFactorLast) && adjFactorLast > 0) {
        reading = {
          ...reading,
          entryLow: unadj(reading.entryLow),
          entryHigh: unadj(reading.entryHigh),
          stop: unadj(reading.stop),
          target: unadj(reading.target),
          atr: unadj(reading.atr ?? null),
        };
      }
      if (reading.reasons == null) reading = { ...reading, reasons: [] };
      if (reading.signal == null) reading = { ...reading, signal: reading.setup === "NO_SETUP" ? "NONE" : "WATCH" };
      if (reading.conviction == null) reading = { ...reading, conviction: null };
      if (reading.riskRewardRatio == null) reading = { ...reading, riskRewardRatio: null };
      if (reading.stopPct == null) reading = { ...reading, stopPct: null };
      if (reading.targetPct == null) reading = { ...reading, targetPct: null };
      if (reading.volumeConfirm == null) reading = { ...reading, volumeConfirm: null };

      let choppyRegimeNote: string | null = null;
      try {
        const regimeBars = swingBarsAdj
          .filter((b) => Number.isFinite(b.high) && b.high > 0 && Number.isFinite(b.low) && b.low > 0)
          .map((b) => ({ date: b.dateKey, high: b.high, low: b.low, close: b.close }));
        if (regimeBars.length >= 28) {
          const regime = swingRegimeGate(regimeBars);
          if (regime.verdict === "CHOPPY") {
            choppyRegimeNote = `TAPE REGIME: CHOPPY (choppiness ${regime.chop != null ? regime.chop.toFixed(1) : "—"}, ADX ${regime.adx != null ? regime.adx.toFixed(0) : "—"}) — the per-ticker regime gate downgrades the conviction one level (a choppy tape throws off the tight-swing geometry; the market-level VIX/200-DMA gates stay the hard gates)`;
          }
        }
      } catch {
      }
      if (realRangeBars < pts.length) {

        reading = {
          ...reading,
          notes: [
            ...reading.notes,
            `ATR basis: ${realRangeBars}/${pts.length} bars carry REAL stored highs/lows (the NSE bhavcopy archive + the BSE bhavcopy fill since the 2026-11-13 wiring pass + the price store's own Yahoo-sourced open/high/low since D1); the rest synthesize high=low=close — those bars' true range narrows to the close-to-close move, understating the stop distance (stated, never hidden)`,
          ],
        };
      }

      const weeklyCol = weeklyConfluenceColumn(boardBars, reading.trend, asOfKey);

      const chipsRead = swingBoardChips({ bars: boardBars, indexCloses: niftyBenchCloses });
      reading = {
        ...reading,
        notes: [...reading.notes, chipsRead.line, `WEEKLY COLUMN: ${weeklyCol.label} — ${weeklyCol.note}`],
      };
      if (reading.setup !== "NO_SETUP") {

        let deliveryVerdict: string | null = null;

        const deliveryPctByDate = new Map<string, number>();
        try {

          const delivRows = await loadDeliveryPctSeries(co.ticker, 90);
          for (const r of delivRows) {
            if (r.deliveryPct != null && Number.isFinite(r.deliveryPct)) {
              deliveryPctByDate.set(r.dateKey, r.deliveryPct);
            }
          }
          const valid = delivRows.filter((r) => r.deliveryPct != null && Number.isFinite(r.deliveryPct));
          if (valid.length > 0 && pts.length >= 2) {
            const prev = pts[pts.length - 2]!.close;
            const last = pts[pts.length - 1]!.close;
            const dayChangePct = prev > 0 ? (last / prev - 1) * 100 : null;
            deliveryVerdict = deliveryReading({
              latestPct: valid[0]!.deliveryPct as number,
              history: valid.map((r) => r.deliveryPct as number),
              priceChangePct: dayChangePct,
            }).verdict;
          }
        } catch {
          deliveryVerdict = null;
        }

        const eventExpectationNotes: string[] = [];
        try {
          const [orders, trades, actions] = await Promise.all([
            db.orderWin.findMany({ where: { ticker: co.ticker }, orderBy: { occurredAt: "desc" }, take: 60, select: { id: true, title: true, occurredAt: true } }),
            db.sastTrade.findMany({ where: { ticker: co.ticker }, orderBy: { occurredAt: "desc" }, take: 60, select: { id: true, title: true, occurredAt: true, type: true } }),
            db.corporateActionRow.findMany({ where: { ticker: co.ticker }, orderBy: { occurredAt: "desc" }, take: 60, select: { id: true, title: true, occurredAt: true, kind: true } }),
          ]);
          const events: EventForImpact[] = [
            ...orders.map((o) => ({ kind: "order" as EventKind, ticker: co.ticker, eventMs: o.occurredAt.getTime(), label: o.title.slice(0, 120), id: `order:${o.id}` })),
            ...trades.map((t) => ({ kind: (t.type === "SELL" ? "insider-sell" : "insider-buy") as EventKind, ticker: co.ticker, eventMs: t.occurredAt.getTime(), label: t.title.slice(0, 120), id: `sast:${t.id}` })),
            ...actions.map((a) => ({ kind: "corporate-action" as EventKind, ticker: co.ticker, eventMs: a.occurredAt.getTime(), label: `${a.kind}: ${a.title}`.slice(0, 120), id: `ca:${a.id}` })),
          ].sort((a, b) => b.eventMs - a.eventMs);
          if (events.length > 0) {
            const series: PricePointLite[] = pts.map((p) => ({ dateKey: p.dateKey, close: p.close }));
            const impacts = events.map((e) => computeEventImpact(e, series, benchSeries));
            const rates = aggregateEventImpacts(impacts.filter((i) => i.baseClose != null), {});
            const kindLabel: Record<EventKind, string> = {
              order: "order wins",
              "insider-buy": "promoter buys",
              "insider-sell": "promoter sells",
              "corporate-action": "corporate actions",
            };
            for (const r of rates) {
              const h7 = r.horizons.find((x) => x.days === 7);
              if (h7 != null && h7.samples >= 3 && h7.medianExcessPct != null) {
                eventExpectationNotes.push(
                  `this name's own measured base rate — after ${kindLabel[r.kind]}: median 7-day excess ${(h7.medianExcessPct >= 0 ? "+" : "") + h7.medianExcessPct.toFixed(1)}% vs the market (n = ${h7.samples})`,
                );
              }
            }
          }
        } catch {
        }
        reading = swingContextNotes(reading, {
          vixZone,
          deliveryVerdict,
          eventExpectationNotes,
          oiPcr,

          riskSizing: { corpusRs: goalCorpusRs },
          earnings: earningsByTicker.get(co.ticker) ?? null,
        });

        let stageLiteInner: typeof stageLite = stageLite;
        let proximityLiteInner: typeof proximityLite = proximityLite;
        try {
          let noOpenBars = 0;
          const patternBars = swingBarsAdj.map((b, k) => {
            if (boardBars[k]?.open == null) noOpenBars++;
            return {
              dateKey: b.dateKey,
              o: b.open,
              h: b.high,
              l: b.low,
              c: b.close,
              v: b.volume ?? 0,
            };
          });
          const rsLine: number[] | null = (() => {
            if (niftyBenchCloses.length < 30 || swingBarsAdj.length < 30) return null;
            const benchByDate = new Map(niftyBenchCloses.map((b) => [b.date, b.close]));
            const out: number[] = [];
            for (const b of swingBarsAdj.slice(-45)) {
              const bench = benchByDate.get(b.dateKey);
              if (bench != null && bench > 0 && b.close > 0) out.push(b.close / bench);
            }
            return out.length >= 20 ? out : null;
          })();

          const tt = minerviniTrendTemplate(patternBars, rsLine ?? undefined, rsRankByTicker.get(co.ticker.toUpperCase()) ?? null);
          trendScoreByTicker.set(co.ticker, tt.score);
          const vcp = vcpDetect(patternBars);
          const stageRead = minerviniStageAnalysis(patternBars);
          const proximityRead = minerviniFiftyTwoWeekProximity(patternBars);
          const sellRuleRead = minerviniSellRuleChecklist(patternBars);
          stageLiteInner = { stage: stageRead.stage, label: stageRead.label, buyable: stageRead.buyable };
          proximityLiteInner = { tier: proximityRead.tier, pctBelow52wHigh: proximityRead.pctBelow52wHigh };

          const mpmEnv: MpmEnvironment =
            vixZoneBoard === "ELEVATED" || vixZoneBoard === "PANIC" || marketGate?.below200Dma === true
              ? "hard"
              : "normal";
          const mpm = minerviniPostBreakoutMonitor(patternBars, vcp.pivot, mpmEnv);
          const rsi2 = rsi2Composite(swingBarsAdj.map((b) => b.close));

          reading = applyMastersConvictionModifiers(reading, {
            trendTemplate: {
              passed: tt.passed,
              score: tt.score,
              maxScore: tt.maxScore,
            },
          });

          if (choppyRegimeNote != null && reading.setup !== "NO_SETUP" && reading.conviction != null) {
            const priorConv = reading.conviction;
            const downgraded = priorConv === "HIGH" ? "MEDIUM" : "LOW";
            if (priorConv !== downgraded) {
              reading = {
                ...reading,
                conviction: downgraded,
                signal: "WATCH",
                reasons: [
                  ...(reading.reasons ?? []),
                  `Tape regime CHOPPY — conviction downgraded to ${downgraded} AFTER the masters' modifiers (penalty-last: a choppy tape's veto is never cancelled by corroboration)`,
                ],
                notes: [...reading.notes, choppyRegimeNote],
              };
            }
          }

          const minerviniFund = minerviniFundamentalLegs(minerviniFactsByTicker.get(co.ticker.toUpperCase()) ?? null);
          const shakeout = detectShakeoutPlus3(patternBars);

          let leaderRhythmChip: string | null = null;
          {
            const win = swingBarsAdj.slice(-60);
            if (win.length >= 20) {
              let minC = win[0]!.close;
              let maxC = win[0]!.close;
              for (const b of win) {
                if (b.close < minC) minC = b.close;
                if (b.close > maxC) maxC = b.close;
              }
              const lastC = win[win.length - 1]!.close;
              if (minC > 0 && maxC > 0) {
                const advancePct = (maxC / minC - 1) * 100;
                const restPct = (lastC / maxC - 1) * 100;
                if (advancePct >= 15 && restPct <= -5 && restPct >= -10) {
                  leaderRhythmChip = `SW-50 leader rhythm ✓ (advance ${advancePct.toFixed(0)}% · resting ${Math.abs(restPct).toFixed(0)}% — the 15–20%-then-5–10% rhythm of the bottoming checklist)`;
                } else {
                  leaderRhythmChip = `SW-50 leader-rhythm read: advance ${advancePct.toFixed(0)}% · ${restPct >= 0 ? "at the highs" : `resting ${Math.abs(restPct).toFixed(0)}%`} (the canon's rhythm band: +15–20% advances, then 5–10% rests)`;
                }
              }
            }
          }

          const chips: string[] = [
            `Minervini Trend Template ${tt.score}/${tt.maxScore}` +
              (rsRankByTicker.has(co.ticker.toUpperCase())
                ? ` · RS rank ${rsRankByTicker.get(co.ticker.toUpperCase())!.toFixed(0)}${rsRankByTicker.get(co.ticker.toUpperCase())! >= TREND_TEMPLATE_RS_RANK_MIN ? " ✓" : ""}`
                : ""),
            ...(minerviniFund.measurable > 0
              ? [`Minervini fundamentals ${minerviniFund.passed}/${minerviniFund.measurable}`]
              : []),
            ...(shakeout.occurred === true ? ["Shakeout+3 (Minervini)"] : []),
            ...(leaderRhythmChip != null ? [leaderRhythmChip] : []),
            `VCP ${vcp.detected ? "yes" : "no"}`,
            `Stage ${stageRead.stage ?? "?"} [SW-143..146]`,
            `52W ${proximityRead.tier.replace("_", " ").toLowerCase()}${proximityRead.pctBelow52wHigh != null ? ` (${proximityRead.pctBelow52wHigh.toFixed(0)}% off the high)` : ""}`,
            ...(sellRuleRead.verdict === "SELL_WATCH" || sellRuleRead.verdict === "CAUTION"
              ? [`Sell-rule ${sellRuleRead.verdict} (${sellRuleRead.warnings.length} warning${sellRuleRead.warnings.length > 1 ? "s" : ""}) [SW-322/323]`]
              : []),
            ...(mpm.anchored && mpm.barsSinceBreakout != null && mpm.barsSinceBreakout > 0
              ? [
                  `Post-breakout ${mpm.verdict}${mpm.violations > 0 ? ` (${mpm.violations} violation${mpm.violations > 1 ? "s" : ""})` : ""}`,
                ]
              : []),
            `RSI-2 composite ${rsi2.zone ?? rsi2.value?.toFixed(0) ?? "n/a"}`,
          ];
          const chipNotes: string[] = [];
          if (noOpenBars > 0) {
            chipNotes.push(`session open synthesized on ${noOpenBars}/${boardBars.length} bars (no stored bhav open — the blindness is counted, never guessed)`);
          }

          if (minerviniFund.measurable === 0) {
            chipNotes.push("Minervini fundamentals: no 3-yr annual record (EPS/sales/margin legs all abstain — the honest empty state)");
          }

          if (mpm.violations >= 1) {
            chipNotes.push(mpm.note);
          }

          const entryMid = reading.entryLow != null && reading.entryHigh != null ? (reading.entryLow + reading.entryHigh) / 2 : null;
          const atrApprox = entryMid != null && reading.stop != null ? (entryMid - reading.stop) / 2 : null;
          const exitBars = rawBars.map((b) => ({ dateKey: b.dateKey, h: b.high, l: b.low, c: b.close }));
          const exits =
            entryMid != null && atrApprox != null && atrApprox > 0
              ? assembleSwingExits(exitBars, entryMid, 0, rawBars[rawBars.length - 1]?.close ?? null, atrApprox)
              : null;
          const exitLine =
            exits != null
              ? ` · mechanical exits: chandelier ₹${exits.chandelier.stopPrice != null ? exits.chandelier.stopPrice.toFixed(1) : "—"} · hard-loss line ₹${exits.hardLoss.stopPrice != null ? exits.hardLoss.stopPrice.toFixed(1) : "—"} · ${exits.time.verdict} (${exits.summary.includes("never an auto-sell") ? "advisory overlay, never an auto-sell" : "advisory"})`
              : "";

          const detailLines: string[] = [];

          if (minerviniFund.passed != null && minerviniFund.passed === minerviniFund.measurable && minerviniFund.measurable === 3) {
            detailLines.push(`MINERVINI FUNDAMENTALS: ${minerviniFund.note}`);
          }
          if (shakeout.occurred === true) detailLines.push(`MINERVINI SHAKEOUT+3: ${shakeout.note}`);
          detailLines.push(`MINERVINI STAGE ANALYSIS: ${stageRead.note}`);
          detailLines.push(`MINERVINI 52-WEEK PROXIMITY: ${proximityRead.note}`);
          if (sellRuleRead.verdict !== "CLEAN" && sellRuleRead.verdict !== "ABSTAINS") {
            detailLines.push(`MINERVINI SELL-RULE CHECKLIST: ${sellRuleRead.note}`);
          }
          detailLines.push(
            `MINERVINI RULEBOOK: ${minerviniRulebookStats().measuredItems} of ${minerviniRulebookStats().totalItems} canon items are measured deterministically on this board (Trend Template · VCP · shakeout · post-breakout monitor · stage · proximity · sell rules · market timing); the judgment layer (${minerviniRulebookStats().aiRequiredItems} items — fundamentals quality, catalyst, category, valuation context, checklists) runs per-name on demand via the Swing AI rulebook engine (GET /api/swing-ai?ticker=).`,
          );
          reading = {
            ...reading,
            notes: [
              ...reading.notes,
              `PATTERN CHIPS: ${chips.join(" · ")}${exitLine}`,
              ...chipNotes,
              ...detailLines,
            ],
          };
        } catch (chipErr) {
          console.error("[brain] pattern-chip block failed:", (chipErr as Error).message);
        }
        stageLite = stageLiteInner;
        proximityLite = proximityLiteInner;

        try {

          const openBars = boardBars.map((b) => ({
            dateKey: b.dateKey,
            high: b.high ?? b.close,
            low: b.low ?? b.close,
            close: b.close,
            open: b.open,
          }));
          const evidence = backtestSwingSetups(co.ticker, openBars);
          const s0 = evidence?.stats[0] ?? null;
          if (evidence != null && s0 != null && s0.closedCount > 0) {
            const exR = s0.expectancyR;
            reading = {
              ...reading,
              notes: [
                ...reading.notes,
                `SWING-RULE EVIDENCE (this tape): the rules fired ${s0.n}× — of ${s0.closedCount} closed trades: target ${s0.targetRatePct != null ? s0.targetRatePct.toFixed(0) : "—"}% · stop ${s0.stopRatePct != null ? s0.stopRatePct.toFixed(0) : "—"}% · review ${s0.reviewRatePct != null ? s0.reviewRatePct.toFixed(0) : "—"}% — expectancy ${exR != null ? `${exR >= 0 ? "+" : ""}${exR.toFixed(2)}R` : "—"} net of the ≈${evidence.roundTripCostPct.toFixed(3)}% round trip (entries overlap by design — a sample count, not an independence claim; a READING of the stored tape, never advice)`,
              ],
            };
          } else if (evidence != null && s0 != null && s0.n > 0) {
            reading = {
              ...reading,
              notes: [
                ...reading.notes,
                `SWING-RULE EVIDENCE (this tape): the rules fired ${s0.n}× — every trade still open (the review windows run past the stored tape's end): counted, never rated`,
              ],
            };
          } else if (evidence != null) {
            reading = {
              ...reading,
              notes: [
                ...reading.notes,
                "SWING-RULE EVIDENCE (this tape): the rules never fired on this name's stored history — the honest zero (measured, not assumed)",
              ],
            };
          }
        } catch {
        }
        if (bannedSymbols.has(co.ticker.toUpperCase())) {
          reading = {
            ...reading,
            notes: [
              ...reading.notes,
              "F&O BAN (NSE surveillance status): the name is on the current ban list — fresh derivative positions are blocked; the setup is listed for awareness only (status, not a signal)",
            ],
          };
        }

        const survChip = surveillanceByTicker.get(co.ticker.toUpperCase());
        if (survChip) {
          reading = {
            ...reading,
            notes: [
              ...reading.notes,
              `NSE SURVEILLANCE (status, not a signal): ${survChip} — the exchange's own surveillance framework on this name: enhanced monitoring, tightened price bands, and (GSM stages) trade-for-trade settlement; the setup is listed for awareness with the flag visible`,
            ],
          };
        }

        try {
          const [shortRows, slbRows] = await Promise.all([
            db.shortInterestRow.findMany({
              where: { symbol: co.ticker },
              orderBy: { dateKey: "desc" },
              take: 80,
              select: { dateKey: true, shortQty: true, pctOfEquity: true, shortValueCr: true },
            }),
            db.slbBhavcopyRow.findMany({
              where: { symbol: co.ticker },
              orderBy: { dateKey: "desc" },
              take: 15,
              select: { dateKey: true, lendableQty: true, borrowedQty: true, lendingFeePct: true },
            }),
          ]);
          const bear = bearEvidence({
            companyName: co.name,
            shortInterest: shortRows.map((r) => ({
              dateKey: r.dateKey,
              shortQty: Number(r.shortQty),
              pctOfEquity: r.pctOfEquity,
              shortValueCr: r.shortValueCr,
            })),
            slb: slbRows.map((r) => ({
              dateKey: r.dateKey,
              lendableQty: r.lendableQty == null ? null : Number(r.lendableQty),
              borrowedQty: r.borrowedQty == null ? null : Number(r.borrowedQty),
              lendingFeePct: r.lendingFeePct,
            })),
            consolidated: { pat: null, revenue: null },
            subsidiaries: [],
            asOfKey,
          });
          reading = { ...reading, notes: [...reading.notes, bearChipLine(bear.shortInterest, bear.slb)] };
        } catch {
          reading = {
            ...reading,
            notes: [...reading.notes, "BEAR CHIP could not be read (the short-interest/SLB query failed) — never a guessed leg"],
          };
        }
      } else {
        trendScoreByTicker.set(co.ticker, -1);
      }

      const lastBarDateKey = boardBars.length > 0 ? boardBars[boardBars.length - 1]!.dateKey : null;
      const daysStaleVsAsOf =
        lastBarDateKey != null && asOfKey != null
          ? Math.max(
              0,
              Math.round(
                (new Date(`${asOfKey}T00:00:00Z`).getTime() - new Date(`${lastBarDateKey}T00:00:00Z`).getTime()) /
                  86_400_000,
              ),
            )
          : null;
      swingBoard.push({
        ...reading,
        weeklyConfluence: weeklyCol,
        lastBarDateKey,
        daysStaleVsAsOf,
        minerviniStage: stageLite,
        minerviniProximity: proximityLite,
      });
    }
    if (!swingBoard.length) gaps.push("no name carries 60+ stored bars — the swing board is empty (never a guessed setup)");

    swingBoard.sort((a, b) => {
      const aReal = a.setup !== "NO_SETUP" ? 1 : 0;
      const bReal = b.setup !== "NO_SETUP" ? 1 : 0;
      if (aReal !== bReal) return bReal - aReal;
      return (trendScoreByTicker.get(b.symbol) ?? -1) - (trendScoreByTicker.get(a.symbol) ?? -1);
    });
    const setupsFound = swingBoard.filter((s) => s.setup !== "NO_SETUP").length;
    if (swingBoard.length > 0) {

      gaps.push(
        `swing universe: ${swingBoard.length} candidates scanned, ${setupsFound} with setups, top 8 published — ranked by the Minervini Trend Template; RS ranks sourced ${rsRankSource}. ${universeNote}`,
      );
    }

    if (vixZone === "PANIC") {
      gaps.push(
        "REGIME GATE: VIX PANIC zone — new swing setups WITHHELD (the owner-approved C11 gate; existing positions keep their exit machinery)",
      );
    }
    if (marketGate?.below200Dma === true) {
      gaps.push(
        `REGIME GATE: NIFTY 50 BELOW its 200-DMA (${marketGate.distTo200DmaPct?.toFixed(1) ?? "—"}% away) — new swing setups WITHHELD (the classic 200-DMA direction filter, Sankalp Wave 2.3; long setups against a sub-200-DMA index fight the tape itself. Existing positions keep their exit machinery)`,
      );
    }

    if (marketGate == null) {
      gaps.push(
        "REGIME GATE: the NIFTY 50 series could NOT be read — the 200-DMA direction filter is UNMEASURED, so new swing setups are WITHHELD (fail-closed: an unknown tape is treated like an unfavourable one, never guessed through; existing positions keep their exit machinery)",
      );
    } else if (marketGate.below200Dma == null) {
      gaps.push(
        "REGIME GATE: the NIFTY 50 series is too thin to measure the 200-DMA — the direction filter is UNMEASURED, so new swing setups are WITHHELD (fail-closed abstention, never a guessed direction; existing positions keep their exit machinery)",
      );
    }

    if (marketTimingNote) {
      gaps.push(marketTimingNote);
    }

    try {
      const heatWithheld =
        vixZoneBoard === "PANIC" ||
        marketGate == null ||
        marketGate.below200Dma == null ||
        marketGate.below200Dma === true;
      const heatRanked = heatWithheld
        ? []
        : swingBoard.filter((s) => s.setup !== "NO_SETUP").slice(0, 8);
      const heatCandidates: SwingHeatCandidate[] = heatRanked.map((s) => {
        const pts = (barsByTicker.get(s.symbol.toUpperCase()) ?? []).slice(-61);
        const rets: number[] = [];
        for (let k = 1; k < pts.length; k++) {
          const prev = pts[k - 1]!.close;
          const cur = pts[k]!.close;
          if (prev > 0 && cur > 0) rets.push((cur / prev - 1) * 100);
        }
        return { ticker: s.symbol, returns: rets };
      });
      swingHeat = swingPortfolioHeat(heatCandidates, SWING_RISK_PER_TRADE_PCT);
      if (swingHeat.trimmed) {
        gaps.push(`PORTFOLIO HEAT CAP: ${swingHeat.note}`);
      }
    } catch {
      swingHeat = null;
    }
  } catch {
    gaps.push("the swing board could not be read");
  }

  const withheld =
    vixZoneBoard === "PANIC" ||
    marketGate == null ||
    marketGate.below200Dma == null ||
    marketGate.below200Dma === true;
  const rankedCandidates = withheld ? [] : swingBoard.filter((s) => s.setup !== "NO_SETUP").slice(0, 8);
  const publishedSetups =
    swingHeat != null && swingHeat.publishedCount < rankedCandidates.length
      ? rankedCandidates.slice(0, swingHeat.publishedCount)
      : rankedCandidates;

  const payload = {
    asOfKey,
    trancheRs: trancheAfterRule,
    trancheMultiplier: td.multiplier,
    trancheBand: td.band,
    trancheNote: td.note,
    lines,
    blendedCagrPct: alloc.blendedCagrPct,
    cashPct: alloc.cashPct,
    refused: alloc.refused,
    swingBoard: publishedSetups.concat(swingBoard.filter((s) => s.setup === "NO_SETUP").slice(0, 2)),

    minerviniTiming,

    minerviniRulebook: minerviniRulebookStats(),

    swingHeat,

    marketGate,

    sectorRotation,
    trailOpen,
    trailGraded,
    gaps,
    marketContext,
    note:
      "Computed research — never advice, never an order (Rule 9): the Brain reads the terminal's own mathematics and states its reasoning; the final decision is the owner's. The card is recorded once per day in the paper trail and graded against reality at 6/12/24 months — the Brain holds itself to the same evidence discipline as the prediction ledger.",
  };

  try {
    if (publishedSetups.length > 0) {
      await persistSwingBoardReads(
        new Date(),
        publishedSetups.map((s) => ({
          ticker: s.symbol,
          setup: s.setup,
          quality: s.quality,
          entryLow: s.entryLow,
          entryHigh: s.entryHigh,
          stop: s.stop,
          target: s.target,
          notes: s.notes,
          conviction: s.conviction ?? null,
          signal: s.signal ?? null,
          riskRewardRatio: s.riskRewardRatio ?? null,
          trend: s.trend ?? null,
          rsi14: s.rsi14 ?? null,
          stopPct: s.stopPct ?? null,
          targetPct: s.targetPct ?? null,
          atr: s.atr ?? null,
          reasons: s.reasons ?? null,
          volumeConfirm: s.volumeConfirm != null
            ? {
                verdict: s.volumeConfirm.verdict,
                upVolDownVolRatio: s.volumeConfirm.upVolDownVolRatio ?? null,
                barsUsed: s.volumeConfirm.barsUsed ?? null,
                note: s.volumeConfirm.note ?? "",
              }
            : null,
          earningsCollision: s.earningsCollision != null
            ? {
                dateKey: s.earningsCollision.dateKey,
                daysAway: s.earningsCollision.daysAway,
                confirmed: s.earningsCollision.confirmed,
                note: s.earningsCollision.note ?? "",
              }
            : null,
        })),
      );
    }
  } catch {
  }
  return payload;
}

async function gradeMaturedBrainCalls(now: Date = new Date()): Promise<number> {
  const dayMs = 86_400_000;
  const keyOnOrBefore = (daysAgo: number): string => new Date(now.getTime() - daysAgo * dayMs).toISOString().slice(0, 10);
  const calls = await db.brainCallRow.findMany({
    where: {
      gradedAtKey: null,
      OR: [
        { outcome6mPct: null, dateKey: { lte: keyOnOrBefore(6 * 31 - 5) } },
        { outcome12mPct: null, dateKey: { lte: keyOnOrBefore(12 * 31 - 5) } },
        { outcome24mPct: null, dateKey: { lte: keyOnOrBefore(24 * 31 - 5) } },
        { dateKey: { lte: keyOnOrBefore(25 * 31) } },
      ],
    },
    orderBy: { dateKey: "asc" },
    take: 200,
  });
  if (!calls.length) return 0;

  const benchSymbols = ["NIFTY_50_TRI", "NIFTY_MIDCAP_150_TRI", "NIFTY_SMALLCAP_250_TRI"] as const;
  const benchBySymbol = new Map<string, Array<{ dateKey: string; close: number }>>();
  for (const sym of benchSymbols) {
    try {
      const rows = await db.benchmarkRow.findMany({
        where: { symbol: sym },
        orderBy: { dateKey: "asc" },
        select: { dateKey: true, close: true },
      });
      benchBySymbol.set(sym, rows.map((b) => ({ dateKey: b.dateKey, close: b.close })));
    } catch {
      benchBySymbol.set(sym, []);
    }
  }
  const marketBench = benchBySymbol.get("NIFTY_50_TRI") ?? [];

  try {
    await db.brainCallRow.updateMany({
      where: { gradedAtKey: { not: null }, excessBenchSymbol: null },
      data: { excessBenchSymbol: "NIFTY_50_TRI" },
    });
  } catch {
  }

  const stockSymbols = [...new Set(calls.filter((c) => c.kind !== "FUND").map((c) => c.symbol))];
  const mcapBySymbol = new Map<string, number | null>();
  if (stockSymbols.length > 0) {
    try {
      const compRows = await db.company.findMany({
        where: { ticker: { in: stockSymbols } },
        select: { ticker: true, marketCapCr: true },
      });
      for (const r of compRows) mcapBySymbol.set(r.ticker, r.marketCapCr);
    } catch {
    }
  }
  let graded = 0;
  for (const call of calls) {

    let benchSymbol: "NIFTY_50_TRI" | "NIFTY_MIDCAP_150_TRI" | "NIFTY_SMALLCAP_250_TRI" = "NIFTY_50_TRI";
    if (call.kind !== "FUND") {
      const picked = sizeClassBenchmarkSymbol(mcapBySymbol.get(call.symbol) ?? null);
      if ((benchBySymbol.get(picked)?.length ?? 0) > 0) benchSymbol = picked;
    }
    const bench = benchBySymbol.get(benchSymbol) ?? marketBench;

    const closes =
      call.kind === "FUND"
        ? (await db.fundNavPoint.findMany({ where: { fundId: call.symbol }, orderBy: { dateKey: "desc" }, take: 800, select: { dateKey: true, nav: true } })).reverse().map((r) => ({ dateKey: r.dateKey, close: r.nav }))
        : (await db.stockPricePoint.findMany({ where: { ticker: call.symbol }, orderBy: { dateKey: "desc" }, take: 800, select: { dateKey: true, close: true } })).reverse();
    const g6 = gradeCall(closes, bench, call.dateKey, 6);
    const g12 = gradeCall(closes, bench, call.dateKey, 12);
    const g24 = gradeCall(closes, bench, call.dateKey, 24);

    const callMs = Date.parse(`${call.dateKey}T00:00:00Z`);
    const allWindowsPassed = Number.isFinite(callMs) && now.getTime() - callMs >= 25 * 31 * 86_400_000;
    if (g6.outcomePct == null && g12.outcomePct == null && g24.outcomePct == null && !allWindowsPassed) continue;
    const final = g24.outcomePct != null || allWindowsPassed;
    await db.brainCallRow.update({
      where: { id: call.id },
      data: {
        outcome6mPct: g6.outcomePct,
        excess6mPct: g6.excessPp,
        outcome12mPct: g12.outcomePct,
        excess12mPct: g12.excessPp,
        outcome24mPct: g24.outcomePct,
        excess24mPct: g24.excessPp,
        excessBenchSymbol: benchSymbol,
        gradedAtKey: final ? istKey(now) : null,
      },
    });
    graded++;
  }
  return graded;
}

export async function getBrainTrailSummary(): Promise<{ open: number; graded: number; avgExcess12mPp: number | null; n12m: number }> {
  const [open, graded, rows] = await Promise.all([
    db.brainCallRow.count({ where: { gradedAtKey: null } }),
    db.brainCallRow.count({ where: { gradedAtKey: { not: null } } }),
    db.brainCallRow.findMany({ where: { excess12mPct: { not: null } }, select: { excess12mPct: true } }),
  ]);
  const n12m = rows.length;
  const avgExcess12mPp = n12m ? rows.reduce((s, r) => s + (r.excess12mPct ?? 0), 0) / n12m : null;
  return { open, graded, avgExcess12mPp, n12m };
}
