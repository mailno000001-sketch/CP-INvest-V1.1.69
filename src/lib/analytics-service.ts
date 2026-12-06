import { db } from "@/lib/db";
import { Prisma } from "@prisma/client";
import type {
  CompanyProfile,
  YearlyFinancials,
  StockDetail,
  ScreenerRow,
  PeerRow,
  OrderRecord,
  OrderBookYearRecord,
} from "@/lib/engine/types";
import { buildAnalytics, buildScreenerRow, type CompanyBundle, type SectorCtx, type ConsensusCtx, type LenderCtx } from "@/lib/engine";
import type { MasterEvidenceMap } from "@/lib/engine/investor-rules";
import { industryGroup, canonicalSector } from "@/lib/engine/industry";
import { mean, median as kernelMedian } from "@/lib/engine/math";

import { winsorize, tukeyFences } from "@/lib/engine/robust-statistics";
import { universeMedianFyOverFyDriftPct } from "@/lib/engine/pead";
import { computeRiskAnalytics, type RiskPoint } from "@/lib/engine/risk-analytics";

import { computeMomentumScore } from "@/lib/engine/momentum-score";
import {
  assessMarketRegime,
  regimeLabelOf,
  type MarketFlowRow,
  type IndicatorRow,
  type MacroSeriesInput,
} from "@/lib/engine/market-regime";
import { getQuarterlyPeadInputs } from "@/lib/market-data/quarterly-results";
import type { QuarterlyPeadInputs } from "@/lib/engine/pead";
import { getSastInsiderSummary12m } from "@/lib/market-data/insider-tracker";
import { computeInsiderStats, type InsiderRole, type InsiderTrade } from "@/lib/engine/insider-tracking";
import { loadLenderCtxMap } from "@/lib/market-data/lender-metrics";

import { getCalibratedConsensusPrior, getMasterOverlapCorrelation } from "@/lib/market-data/master-evidence-store";

import { buildRuleFacts } from "@/lib/engine/rules/facts";
import {
  yearlyAnchorBands,
  type YearlyAnchorBands,
  type YearlyAnchorOpts,
} from "@/lib/engine/yearly-anchor";

import {
  cohortPercentileRank,
  sectorSizeAnchorBand,
  sizeClassOf,
} from "@/lib/engine/sector-size-anchor";

import { computeMoatDecay } from "@/lib/engine/moat-decay";

import {
  industryHhiTrend,
  type IndustryHhiResult,
  type IndustryHhiYear,
} from "@/lib/engine/industry-hhi";

import { deliveryReading } from "@/lib/engine/delivery-analysis";

import {
  COMPOSITE_MULTIPLIERS_SETTING_KEY,
  parseAppliedMultipliers,
  type AppliedCompositeMultipliers,
} from "@/lib/engine/composite-weight-fit";

interface CompanyRecord {
  profile: CompanyProfile;
  financials: YearlyFinancials[];
  orders: OrderRecord[];
  orderBookYears: OrderBookYearRecord[];

  capexPipelineCr?: number | null;
}

const CACHE_TTL_MS = 30 * 60 * 1000;

interface Cache {
  loadedAt: number;
  companies: CompanyRecord[];
  byId: Map<string, CompanyRecord>;
  sectorMedians: Map<string, SectorCtx>;
  screenerRows: ScreenerRow[];

  effectiveBreadth: { ii: number | null; bq: number | null; compounder: number | null; ltis?: number | null } | null;

  analytics: LruAnalyticsCache;

  universePeDrift: number | null;

  annualVolByTicker: Map<string, number>;

  priceAgeDaysByTicker: Map<string, number>;

  consensusByTicker: Map<string, ConsensusCtx>;

  lenderByTicker: Map<string, LenderCtx>;

  institutionalSharePctByTicker: Map<string, number | null>;

  sastByTicker: Map<string, { total: number; buys: number; sells: number; netValueCr: number | null } | null>;

  quarterlyByTicker: Map<string, QuarterlyPeadInputs | null>;

  ratingActionByTicker: Map<string, string | null>;

  deliveryFrothByTicker: Map<string, boolean | null>;

  masterEvidence: MasterEvidenceMap | null;

  consensusPrior: Awaited<ReturnType<typeof getCalibratedConsensusPrior>>;

  masterCorrelation: Awaited<ReturnType<typeof getMasterOverlapCorrelation>>;

  gsecYieldPct: number | null;

  rsRankByTicker: Map<string, number>;

  regimeTiltPct: number | null;

  rankerAnchorBands: { financial: YearlyAnchorBands | null; industrial: YearlyAnchorBands | null };

  peerAnchorBandsByTicker: Map<string, { financial: YearlyAnchorBands | null; industrial: YearlyAnchorBands | null }>;

  marketRegime: "calm" | "stressed" | null;

  compositeOverlap: { avgAbsCorrelation: number | null } | null;

  appliedCompositeMultipliers: AppliedCompositeMultipliers | null;
}

let cache: Cache | null = null;

let cacheGeneration = 0;

const ANALYTICS_LRU_MAX = 1_000;

export class LruAnalyticsCache {
  private map = new Map<string, StockDetail>();

  get(id: string): StockDetail | undefined {
    const hit = this.map.get(id);
    if (hit != null) {

      this.map.delete(id);
      this.map.set(id, hit);
    }
    return hit;
  }

  set(id: string, detail: StockDetail): void {
    if (this.map.has(id)) this.map.delete(id);
    this.map.set(id, detail);
    if (this.map.size > ANALYTICS_LRU_MAX) {

      const oldest = this.map.keys().next().value;
      if (oldest !== undefined) this.map.delete(oldest);
    }
  }

  get size(): number {
    return this.map.size;
  }
}

function toProfile(c: {
  id: string;
  ticker: string;
  name: string;
  exchanges: string;
  sector: string;
  industry: string;
  companyType: string;
  listingYear: number | null;
  marketCapCr: number | null;
  price: number | null;
  currency: string;
  description: string;
  businessOverview: string;
  moatNotes: string;
  managementNotes: string;
  riskNotes: string;
  moatScore: number | null;
  w52High: number | null;
  w52Low: number | null;

  guidanceDirection: string | null;
  guidanceSummary: string | null;
  guidanceGrowthPct: number | null;

  transcriptSummary: string | null;
  transcriptTone: string | null;
  lastAuditor: string | null;
  auditorChangedRecent: boolean;
  dataProvenance: unknown;
}): CompanyProfile {
  const prov = (c.dataProvenance ?? {}) as Record<string, unknown>;
  return {
    id: c.id,
    ticker: c.ticker,
    name: c.name,
    exchanges: c.exchanges,
    sector: c.sector,
    industry: c.industry,
    companyType: c.companyType === "financial" ? "financial" : "industrial",
    listingYear: c.listingYear,
    marketCapCr: c.marketCapCr,
    price: c.price,
    description: c.description,
    businessOverview: c.businessOverview,
    moatNotes: c.moatNotes,
    managementNotes: c.managementNotes,
    riskNotes: c.riskNotes,
    moatScore: c.moatScore,
    w52High: c.w52High,
    w52Low: c.w52Low,

    guidanceDirection: c.guidanceDirection ?? null,
    guidanceSummary: c.guidanceSummary ?? null,
    guidanceGrowthPct: c.guidanceGrowthPct ?? null,

    transcriptSummary: c.transcriptSummary ?? null,
    transcriptTone: c.transcriptTone ?? null,
    lastAuditor: c.lastAuditor ?? null,
    auditorChangedRecent: c.auditorChangedRecent === true ? true : null,
    dataProvenance: {
      source: (prov.source as string) ?? "Unknown source",
      asOf: (prov.asOf as string) ?? "",
      methodology: (prov.methodology as string) ?? "",
      confidence: (prov.confidence as "verified" | "illustrative") ?? "illustrative",
    },
  };
}

export function toFinancials(f: Record<string, unknown>): YearlyFinancials {
  const n = (v: unknown): number | null => (typeof v === "number" ? v : null);
  const s = (v: unknown): string | null => (typeof v === "string" ? v : null);
  return {
    fiscalYear: f.fiscalYear as string,
    year: f.year as number,
    reportingDate: s(f.reportingDate),
    revenue: n(f.revenue),
    ebitda: n(f.ebitda),
    ebit: n(f.ebit),
    otherIncome: n(f.otherIncome),
    exceptionalItems: n(f.exceptionalItems),
    interestExpense: n(f.interestExpense),
    tax: n(f.tax),
    pat: n(f.pat),
    eps: n(f.eps),
    cfo: n(f.cfo),
    capex: n(f.capex),
    fcf: n(f.fcf),
    equity: n(f.equity),
    totalDebt: n(f.totalDebt),
    cash: n(f.cash),
    shares: n(f.shares),
    receivables: n(f.receivables),
    inventory: n(f.inventory),
    goodwill: n(f.goodwill),
    currentAssets: n(f.currentAssets),
    currentLiabilities: n(f.currentLiabilities),
    totalAssets: n(f.totalAssets),
    grossProfit: n(f.grossProfit),

    researchSpend: n(f.researchSpend),
    promoterHolding: n(f.promoterHolding),
    promoterPledge: n(f.promoterPledge),

    promoterRemunerationCr: n(f.promoterRemunerationCr),
    kmpTotalPayCr: n(f.kmpTotalPayCr),
    dividendPerShare: n(f.dividendPerShare),
    auditor: s(f.auditor),
    auditorQualification: s(f.auditorQualification),
    relatedPartyShare: n(f.relatedPartyShare),
    histPe: n(f.histPe),
    histPb: n(f.histPb),

    nimPct: n(f.nimPct),
    gnpaPct: n(f.gnpaPct),
    nnpaPct: n(f.nnpaPct),
    creditCostPct: n(f.creditCostPct),
    crarPct: n(f.crarPct),
    casaPct: n(f.casaPct),
    provisionCoveragePct: n(f.provisionCoveragePct),
    loanBook: n(f.loanBook),
    deposits: n(f.deposits),
    costOfFundsPct: n(f.costOfFundsPct),
    employeeCostPct: n(f.employeeCostPct),
    clientTopPct: n(f.clientTopPct),

    depreciation: n(f.depreciation),
    fixedAssets: n(f.fixedAssets),
    grossBlock: n(f.grossBlock),
    accumulatedDepreciation: n(f.accumulatedDepreciation),
    totalLiabilities: n(f.totalLiabilities),
    otherCostPct: n(f.otherCostPct),
    materialCostPct: n(f.materialCostPct),
    manufacturingCostPct: n(f.manufacturingCostPct),
    tradePayables: n(f.tradePayables),
    shortTermDebt: n(f.shortTermDebt),
    longTermDebt: n(f.longTermDebt),

    cwip: n(f.cwip),
  };
}

function peerMultiples(rec: CompanyRecord): PeerRow {
  const latest = rec.financials[rec.financials.length - 1];
  const mcap = rec.profile.marketCapCr;
  const base: PeerRow = { ticker: rec.profile.ticker, name: rec.profile.name };
  if (!latest || !mcap) return base;
  const cyclical = industryGroup(rec.profile) === "cyclical";
  const pats = rec.financials.slice(-3).map((f) => f.pat ?? null).filter((p): p is number => p !== null && p > 0);
  const pat3 = pats.length ? mean(pats) : null;
  const normalizedPat = cyclical ? (pat3 ?? latest.pat ?? null) : (latest.pat ?? null);
  const pe = normalizedPat !== null && normalizedPat > 0 ? mcap / normalizedPat : null;
  const pb = latest.equity != null && latest.equity > 0 ? mcap / latest.equity : null;
  const evEbitda = (() => {
    if (rec.profile.companyType === "financial") return null;
    const nd = latest.totalDebt != null ? latest.totalDebt - (latest.cash ?? 0) : null;
    const ev = mcap + (nd ?? 0);
    return latest.ebitda != null && latest.ebitda > 0 ? ev / latest.ebitda : null;
  })();
  const fcfYield = rec.profile.companyType === "financial" ? null : latest.fcf != null ? (latest.fcf / mcap) * 100 : null;
  return { ...base, pe: pe !== null && pe > 0 ? pe : null, pb, evEbitda, fcfYield };
}

function dataAgeMonthsOf(latestFyYear: number | null | undefined, nowMs: number): number | null {
  if (latestFyYear === null || latestFyYear === undefined || !Number.isFinite(latestFyYear)) return null;
  const fyEndMs = Date.UTC(latestFyYear, 2, 31);
  const months = (nowMs - fyEndMs) / (30.4375 * 24 * 3600 * 1000);
  return Number.isFinite(months) ? Math.max(0, months) : null;
}

let loadInFlight: Promise<Cache> | null = null;

function startLoadFlight(): Promise<Cache> {
  loadInFlight = (async () => {
    try {

      if (cache && Date.now() - cache.loadedAt < CACHE_TTL_MS) return cache;
      return await rebuildCache();
    } finally {
      loadInFlight = null;
    }
  })();
  return loadInFlight;
}

async function loadCache(): Promise<Cache> {
  if (cache && Date.now() - cache.loadedAt < CACHE_TTL_MS) return cache;

  if (cache) {
    if (!loadInFlight) {
      startLoadFlight().catch((err) => {
        console.debug(
          "[analytics] SWR background rebuild failed (next TTL-hit caller retries):",
          (err instanceof Error ? err.message : String(err)).slice(0, 120),
        );
        return null;
      });
    }
    return cache;
  }
  if (loadInFlight) return loadInFlight;
  return startLoadFlight();
}

async function rebuildCache(): Promise<Cache> {
  if (cache && Date.now() - cache.loadedAt < CACHE_TTL_MS) return cache;
  const generation = cacheGeneration;

  const companies: CompanyRecord[] = [];
  const CHUNK = 400;
  let cursor: { ticker: string } | undefined;
  for (;;) {
    const companiesRaw = await db.company.findMany({

      where: {
        OR: [
          { dataProvenance: { equals: Prisma.DbNull } },
          { NOT: [{ dataProvenance: { path: "confidence", equals: "illustrative" } }] },
        ],
      },
      include: { financials: true, orders: true, orderBookYears: true },
      orderBy: { ticker: "asc" },
      take: CHUNK,
      ...(cursor ? { cursor, skip: 1 } : {}),
    });
    if (!companiesRaw.length) break;
    for (const c of companiesRaw) {
      companies.push({
        profile: toProfile(c),
        financials: (c.financials as unknown as Record<string, unknown>[])
          .slice()
          .sort((a, b) => (a.year as number) - (b.year as number))
          .map(toFinancials),
        orders: (c.orders as unknown as Record<string, unknown>[])
          .slice()
          .sort((a, b) => (a.announcedOn as string).localeCompare(b.announcedOn as string))
          .map((o) => ({
            id: o.id as string,
            announcedOn: o.announcedOn as string,
            orderValueCr: o.orderValueCr as number,
            customer: o.customer as string,
            customerType: o.customerType as string,
            orderType: o.orderType as string,
            executionMonths: (o.executionMonths as number | null) ?? null,
            expectedCompletion: (o.expectedCompletion as string | null) ?? null,
            source: o.source as string,
            sourceRef: (o.sourceRef as string | null) ?? null,
            note: (o.note as string | null) ?? null,
            flaggedEstimate: o.flaggedEstimate === true,
          })),
        orderBookYears: (c.orderBookYears as unknown as Record<string, unknown>[])
          .slice()
          .sort((a, b) => (a.year as number) - (b.year as number))
          .map((o) => ({
            year: o.year as number,
            fiscalYear: o.fiscalYear as string,
            orderBookCr: o.orderBookCr as number,
            orderIntakeCr: (o.orderIntakeCr as number | null) ?? null,
            source: o.source as string,
          })),
      });
    }
    if (companiesRaw.length < CHUNK) break;
    cursor = { ticker: companiesRaw[companiesRaw.length - 1].ticker };

    await new Promise<void>((resolve) => setImmediate(resolve));
  }

  try {
    const capexRows = await db.capexProject.findMany({
      where: { status: { in: ["ANNOUNCED", "UNDER BUILD"] }, capexCr: { not: null } },
      select: { ticker: true, capexCr: true },
    });
    const pipelineByTicker = new Map<string, number>();
    for (const r of capexRows) {
      const v = r.capexCr;
      if (v == null || !Number.isFinite(v) || v <= 0) continue;
      const t = r.ticker.toUpperCase();
      pipelineByTicker.set(t, (pipelineByTicker.get(t) ?? 0) + v);
    }
    for (const c of companies) {
      const sum = pipelineByTicker.get(c.profile.ticker.toUpperCase());
      if (sum != null && Number.isFinite(sum) && sum > 0) c.capexPipelineCr = sum;
    }
  } catch {
  }

  const byId = new Map<string, CompanyRecord>();
  for (const c of companies) {
    byId.set(c.profile.id, c);
    byId.set(c.profile.ticker, c);
  }

  const bySector = new Map<string, { recs: CompanyRecord[]; pes: number[]; evs: number[]; pbs: number[] }>();
  for (const c of companies) {
    const entry = bySector.get(canonicalSector(c.profile.sector)) ?? { recs: [], pes: [], evs: [], pbs: [] };
    entry.recs.push(c);
    bySector.set(canonicalSector(c.profile.sector), entry);
  }
  const sectorMedians = new Map<string, SectorCtx>();
  for (const [sector, e] of bySector) {
    const peers = e.recs.map(peerMultiples);
    for (const pr of peers) {
      if (pr.pe != null && pr.pe > 0) e.pes.push(pr.pe);
      if (pr.evEbitda != null && pr.evEbitda > 0) e.evs.push(pr.evEbitda);
      if (pr.pb != null && pr.pb > 0) e.pbs.push(pr.pb);
    }

    const pesWinsorized = winsorize(e.pes);
    const evsWinsorized = winsorize(e.evs);
    const pbsWinsorized = winsorize(e.pbs);
    const med = (raw: number[], winsorized: number[]): number | null => {
      const src = winsorized.length >= 3 ? winsorized : raw;
      return src.length ? kernelMedian(src) : null;
    };

    const peFences = tukeyFences(e.pes);
    const pbFences = tukeyFences(e.pbs);
    let fencedPeerCount = 0;
    for (const pr of peers) {
      const peOut = peFences !== null && pr.pe != null && (pr.pe < peFences.lo || pr.pe > peFences.hi);
      const pbOut = pbFences !== null && pr.pb != null && (pr.pb < pbFences.lo || pr.pb > pbFences.hi);
      if (peOut || pbOut) {
        pr.outlier = true;
        fencedPeerCount++;
      }
    }

    const cagrs = e.recs
      .map((rec) => {
        const fs = rec.financials;
        if (fs.length < 6) return null;
        const lastRow = fs[fs.length - 1];
        const firstRow = fs[fs.length - 6];
        const lastRev = lastRow?.revenue ?? null;
        const firstRev = firstRow?.revenue ?? null;
        if (lastRev === null || firstRev === null || firstRev <= 0 || lastRev <= 0) return null;
        const spanYears = (lastRow?.year ?? 0) - (firstRow?.year ?? 0);
        if (!(spanYears > 0)) return null;
        return (Math.pow(lastRev / firstRev, 1 / spanYears) - 1) * 100;
      })
      .filter((v): v is number => v !== null && Number.isFinite(v));
    sectorMedians.set(sector, {
      pe: med(e.pes, pesWinsorized),
      evEbitda: med(e.evs, evsWinsorized),
      pb: med(e.pbs, pbsWinsorized),
      peers,

      ...(pesWinsorized.length >= 3 ? { peerPeSample: pesWinsorized } : {}),
      ...(pbsWinsorized.length >= 3 ? { peerPbSample: pbsWinsorized } : {}),
      ...(fencedPeerCount > 0 ? { fencedPeerCount } : {}),
      sectorMedianRevenueCagr5yPct: (() => { const m = med(cagrs, winsorize(cagrs)); return m !== null ? Math.round(m * 10) / 10 : null; })(),
    });
  }

  const universePeDrift = universeMedianFyOverFyDriftPct(
    companies.map((c) => ({ companyType: c.profile.companyType, financials: c.financials }))
  );

  const annualVolByTicker = new Map<string, number>();
  try {
    const sinceKey = new Date(Date.now() - 200 * 86_400_000).toISOString().slice(0, 10);
    const volRows = (await db.$queryRawUnsafe(
      "SELECT ticker, dateKey, close, adjustedClose FROM StockPricePoint WHERE dateKey >= ? ORDER BY ticker, dateKey",
      sinceKey,
    )) as Array<{ ticker: string; dateKey: string; close: number; adjustedClose: number | null }>;
    const byTicker = new Map<string, RiskPoint[]>();
    for (const r of volRows) {
      if (typeof r.close !== "number" || !Number.isFinite(r.close) || r.close <= 0) continue;
      let arr = byTicker.get(r.ticker);
      if (!arr) {
        arr = [];
        byTicker.set(r.ticker, arr);
      }
      arr.push({ dateKey: r.dateKey, close: r.close, adjustedClose: r.adjustedClose });
    }
    for (const [tk, pts] of byTicker) {
      const vol = computeRiskAnalytics(pts).annualVolPct;
      if (vol !== null && Number.isFinite(vol)) annualVolByTicker.set(tk, vol);
    }
  } catch (err) {
    console.warn("[analytics] volatility map build failed:", (err as Error).message?.slice(0, 120));
  }

  const priceAgeDaysByTicker = new Map<string, number>();
  try {
    const ageRows = (await db.$queryRawUnsafe(
      "SELECT ticker, MAX(dateKey) AS newestKey FROM StockPricePoint GROUP BY ticker",
    )) as Array<{ ticker: string; newestKey: string }>;
    const nowMs = Date.now();
    for (const r of ageRows) {
      if (!r?.ticker || typeof r.newestKey !== "string") continue;
      const t = Date.parse(`${r.newestKey}T00:00:00Z`);
      if (!Number.isFinite(t)) continue;
      const ageDays = Math.floor((nowMs - t) / 86_400_000);
      if (Number.isFinite(ageDays) && ageDays >= 0) priceAgeDaysByTicker.set(r.ticker, ageDays);
    }
  } catch (err) {
    console.warn("[analytics] price-age map build failed:", (err as Error).message?.slice(0, 120));
  }

  const consensusByTicker = new Map<string, ConsensusCtx>();
  try {
    const snapRows = (await db.$queryRawUnsafe(
      `SELECT e.ticker AS ticker, e.targetMeanPrice AS targetMeanPrice, e.epsNextYear AS epsNextYear, e.numAnalysts AS numAnalysts
       FROM AnalystEstimateSnapshot e
       JOIN (SELECT ticker, MAX(dateKey) AS dk FROM AnalystEstimateSnapshot GROUP BY ticker) m
         ON e.ticker = m.ticker AND e.dateKey = m.dk`,
    )) as Array<{ ticker: string; targetMeanPrice: number | null; epsNextYear: number | null; numAnalysts: number | null }>;
    const priceByTicker = new Map<string, number | null>(companies.map((c) => [c.profile.ticker, c.profile.price ?? null]));
    for (const r of snapRows) {
      if (!r?.ticker) continue;
      const price = priceByTicker.get(r.ticker) ?? null;
      const eps = typeof r.epsNextYear === "number" && Number.isFinite(r.epsNextYear) ? r.epsNextYear : null;
      const forwardPe = price !== null && price > 0 && eps !== null && eps > 0 ? price / eps : null;
      consensusByTicker.set(r.ticker, {
        forwardPe,
        targetMeanPrice: typeof r.targetMeanPrice === "number" && Number.isFinite(r.targetMeanPrice) ? r.targetMeanPrice : null,
        numAnalysts: typeof r.numAnalysts === "number" && Number.isFinite(r.numAnalysts) ? r.numAnalysts : null,
      });
    }
  } catch (err) {
    console.warn("[analytics] consensus map build failed:", (err as Error).message?.slice(0, 120));
  }

  let lenderByTicker: Map<string, LenderCtx> = new Map();
  try {
    lenderByTicker = await loadLenderCtxMap();
  } catch (err) {
    console.warn("[analytics] lender ctx map build failed:", (err as Error).message?.slice(0, 120));
  }

  let gsecYieldPct: number | null = null;
  try {
    const g = await db.marketIndicatorPoint.findFirst({
      where: { name: "GSEC_10Y" },
      orderBy: { dateKey: "desc" },
      select: { value: true },
    });
    if (g && Number.isFinite(g.value)) gsecYieldPct = g.value;
  } catch (err) {
    console.warn("[analytics] gsec read failed:", (err as Error).message?.slice(0, 120));
  }

  const rsRankByTicker = new Map<string, number>();
  try {
    const sinceKey = new Date(Date.now() - 450 * 86_400_000).toISOString().slice(0, 10);

    const momRows = (await db.$queryRawUnsafe(
      "SELECT ticker, dateKey, close, adjustedClose FROM StockPricePoint WHERE dateKey >= ? ORDER BY ticker, dateKey",
      sinceKey,
    )) as Array<{ ticker: string; dateKey: string; close: number; adjustedClose: number | null }>;
    const closesByTicker = new Map<string, number[]>();
    for (const r of momRows) {
      if (typeof r.close !== "number" || !Number.isFinite(r.close) || r.close <= 0) continue;
      const adj =
        typeof r.adjustedClose === "number" && Number.isFinite(r.adjustedClose) && r.adjustedClose > 0
          ? r.adjustedClose
          : r.close;
      let arr = closesByTicker.get(r.ticker);
      if (!arr) {
        arr = [];
        closesByTicker.set(r.ticker, arr);
      }
      arr.push(adj);
    }
    const measured: Array<{ ticker: string; mom: number }> = [];
    for (const [tk, closes] of closesByTicker) {
      const mom = computeMomentumScore({ closes }).mom12_1Pct;
      if (mom !== null && Number.isFinite(mom)) measured.push({ ticker: tk, mom });
    }
    if (measured.length >= 2) {
      const moms = measured.map((m) => m.mom).sort((a, b) => a - b);
      for (const { ticker: tk, mom } of measured) {
        let below = 0;
        for (const v of moms) {
          if (v < mom) below++;
          else break;
        }
        rsRankByTicker.set(tk, (100 * below) / (moms.length - 1));
      }
    }
  } catch (err) {
    console.warn("[analytics] rs-rank map build failed:", (err as Error).message?.slice(0, 120));
  }

  let regimeTiltPct: number | null = null;
  try {
    const flowsRaw = await db.marketFlowDay.findMany({
      orderBy: { dateKey: "desc" },
      take: 45,
    });
    if (flowsRaw.length > 0) {
      const flows: MarketFlowRow[] = flowsRaw
        .map((f) => ({
          dateKey: f.dateKey,
          fiiNetCr: f.fiiNetCr,
          diiNetCr: f.diiNetCr,
          niftyClose: f.niftyClose,
        }))
        .reverse();
      const readSeries = async (name: string): Promise<IndicatorRow[]> => {
        const rows = await db.marketIndicatorPoint.findMany({
          where: { name },
          orderBy: { dateKey: "desc" },
          take: 45,
        });
        return rows.map((g) => ({ dateKey: g.dateKey, value: g.value })).reverse();
      };
      const gsec = await readSeries("GSEC_10Y");
      const macro: MacroSeriesInput = {
        repoRate: await readSeries("REPO_RATE"),
        cpiYoy: await readSeries("CPI_YOY"),
        brentCrude: await readSeries("BRENT_CRUDE"),
        usdInr: await readSeries("USDINR"),
      };
      regimeTiltPct = assessMarketRegime(flows, gsec, undefined, macro).regimeTiltPct;
    }
  } catch (err) {
    console.warn("[analytics] regime tilt build failed:", (err as Error).message?.slice(0, 120));
  }

  let effectiveBreadth: Cache["effectiveBreadth"] = null;
  try {
    const row = await db.appSetting.findUnique({
      where: { key: "score-breadth" },
      select: { value: true },
    });
    if (row?.value) {
      const parsed = JSON.parse(row.value) as Cache["effectiveBreadth"];
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        effectiveBreadth = {
          ii: typeof parsed.ii === "number" && Number.isFinite(parsed.ii) ? parsed.ii : null,
          bq: typeof parsed.bq === "number" && Number.isFinite(parsed.bq) ? parsed.bq : null,
          compounder:
            typeof parsed.compounder === "number" && Number.isFinite(parsed.compounder)
              ? parsed.compounder
              : null,

          ltis: typeof parsed.ltis === "number" && Number.isFinite(parsed.ltis) ? parsed.ltis : null,
        };
      }
    }
  } catch (err) {
    console.warn("[analytics] score-breadth read failed:", (err as Error).message?.slice(0, 120));
  }

  const roceCrossSection: number[] = [];
  const roeCrossSection: number[] = [];

  const peerRows: Array<{
    ticker: string;
    financial: boolean;
    metric: number;
    sector: string;
    sizeClass: "LARGE" | "MID" | "SMALL" | null;
  }> = [];
  for (const rec of companies) {
    try {
      const facts = buildRuleFacts(rec.profile, rec.financials);
      const metric = facts.financial ? facts.roeAvg10y : facts.roceAvg10y;
      if (facts.financial) {
        if (facts.roeAvg10y !== null) roeCrossSection.push(facts.roeAvg10y);
      } else if (facts.roceAvg10y !== null) {
        roceCrossSection.push(facts.roceAvg10y);
      }
      if (metric !== null) {
        peerRows.push({
          ticker: rec.profile.ticker,
          financial: facts.financial,
          metric,
          sector: canonicalSector(rec.profile.sector),
          sizeClass: sizeClassOf(rec.profile.marketCapCr),
        });
      }
    } catch (err) {
      console.debug("analytics cross-section skip:", err);
    }
  }
  const rankerAnchorBands: Cache["rankerAnchorBands"] = {

    financial: yearlyAnchorBands(roeCrossSection, { clampMin: 0, clampMax: 40 }),
    industrial: yearlyAnchorBands(roceCrossSection, { clampMin: 0, clampMax: 60 }),
  };

  const peerAnchorBandsByTicker: Cache["peerAnchorBandsByTicker"] = new Map();
  {
    const cohortKey = (r: (typeof peerRows)[number]): string => `${r.financial ? "F" : "I"}|${r.sector}|${r.sizeClass ?? "?"}`;
    const cohorts = new Map<string, number[]>();
    for (const r of peerRows) {
      const k = cohortKey(r);
      const arr = cohorts.get(k);
      if (arr) arr.push(r.metric);
      else cohorts.set(k, [r.metric]);
    }
    for (const r of peerRows) {
      const lensBand = r.financial ? rankerAnchorBands.financial : rankerAnchorBands.industrial;
      const clamps: YearlyAnchorOpts = r.financial ? { clampMin: 0, clampMax: 40 } : { clampMin: 0, clampMax: 60 };
      let blended = sectorSizeAnchorBand(cohorts.get(cohortKey(r)) ?? [], lensBand, clamps);
      if (blended !== null && blended !== lensBand) {
        const rank = cohortPercentileRank(cohorts.get(cohortKey(r)) ?? [], r.metric);
        const sizeLabel =
          r.sizeClass === "LARGE" ? "large-cap" : r.sizeClass === "MID" ? "mid-cap" : r.sizeClass === "SMALL" ? "small-cap" : "size-unknown";
        const pctNote =
          rank !== null
            ? `this ${r.financial ? "ROE" : "ROCE"} sits at the cohort's ${rank.percentile.toFixed(0)}th percentile; `
            : "";
        blended = {
          ...blended,
          basis: `${r.sector} · ${sizeLabel} cohort — ${pctNote}${blended.basis ?? ""}`,
        };
      }
      peerAnchorBandsByTicker.set(r.ticker, r.financial ? { financial: blended, industrial: null } : { financial: null, industrial: blended });
    }
  }
  const regimeLabel = regimeLabelOf(regimeTiltPct === null ? null : { regimeTiltPct });
  const marketRegime: Cache["marketRegime"] =
    regimeLabel === "BEARISH" ? "stressed" : regimeLabel === null ? null : "calm";

  let compositeOverlap: Cache["compositeOverlap"] = null;
  try {
    const snapRows = await db.scoreSnapshotRow.findMany({
      orderBy: [{ dateKey: "desc" }, { createdAt: "desc" }],
      take: 600,
    });
    const seen = new Set<string>();
    const newestCross = snapRows.filter((r) => {
      if (seen.has(r.ticker)) return false;
      seen.add(r.ticker);
      return true;
    });
    const { compositeOverlap: measureOverlap } = await import("@/lib/engine/score-ic-spreads");
    const measured = measureOverlap(
      newestCross.map((r) => ({ ii: r.iiScore, quality: r.qualityScore, compounder: r.compounderScore, ltis: r.ltis })),
    );
    compositeOverlap = { avgAbsCorrelation: measured.avgAbsCorrelation };
  } catch (err) {
    compositeOverlap = null;
    console.warn("[analytics] composite-overlap read failed:", (err as Error).message.slice(0, 120));
  }

  const universeTickers = companies.map((c) => c.profile.ticker).filter(Boolean);
  const institutionalSharePctByTicker = new Map<string, number | null>();
  try {
    const snapRows = await db.shareholdingSnapshot.findMany({
      where: { ticker: { in: universeTickers } },
      orderBy: { capturedAt: "asc" },
      select: { ticker: true, fiiPct: true, diiPct: true, capturedAt: true },
    });
    const byTk = new Map<string, Array<{ inst: number; at: number }>>();
    for (const s of snapRows) {
      if (s.fiiPct == null || s.diiPct == null) continue;
      let arr = byTk.get(s.ticker);
      if (!arr) {
        arr = [];
        byTk.set(s.ticker, arr);
      }
      arr.push({ inst: s.fiiPct + s.diiPct, at: s.capturedAt.getTime() });
    }
    for (const [tk, arr] of byTk) institutionalSharePctByTicker.set(tk, arr.length ? arr[arr.length - 1]!.inst : null);
  } catch (err) {
    console.warn("[analytics] institutional share map build failed:", (err as Error).message?.slice(0, 120));
  }

  const sastByTicker: Cache["sastByTicker"] = new Map();
  try {
    const since = new Date(Date.now() - 365 * 86_400_000);
    const rows = await db.sastTrade.findMany({
      where: { ticker: { in: universeTickers }, occurredAt: { gte: since } },
      select: { id: true, ticker: true, companyName: true, person: true, role: true, type: true, valueCr: true, sharesLakh: true, occurredAt: true, sourceUrl: true },
    });
    const byTk = new Map<string, InsiderTrade[]>();
    for (const r of rows) {
      if (!r.ticker) continue;
      const engineTrade: InsiderTrade = {
        id: r.id,
        ticker: r.ticker,
        companyName: r.companyName,
        person: r.person,
        role: (r.role === "Promoter" || r.role === "Director" || r.role === "Officer" ? r.role : "Other") as InsiderRole,
        type: r.type === "SELL" ? "SELL" : "BUY",
        valueCr: r.valueCr,
        dateMs: r.occurredAt.getTime(),
        sharesLakh: r.sharesLakh,
        sourceUrl: r.sourceUrl ?? "",
      };
      let arr = byTk.get(r.ticker);
      if (!arr) {
        arr = [];
        byTk.set(r.ticker, arr);
      }
      arr.push(engineTrade);
    }
    for (const [tk, arr] of byTk) {
      const stats = computeInsiderStats(arr, Date.now());
      sastByTicker.set(tk, { total: stats.total, buys: stats.buys, sells: stats.sells, netValueCr: stats.netValueCr });
    }
  } catch (err) {
    console.warn("[analytics] SAST summary map build failed:", (err as Error).message?.slice(0, 120));
  }

  const quarterlyByTicker: Cache["quarterlyByTicker"] = new Map();
  try {
    for (let i = 0; i < universeTickers.length; i += 10) {
      const chunk = universeTickers.slice(i, i + 10);
      await Promise.all(
        chunk.map(async (tk) => {
          const q = await getQuarterlyPeadInputs(tk);
          quarterlyByTicker.set(tk, q);
        }),
      );
    }
  } catch (err) {
    console.warn("[analytics] quarterly inputs map build failed:", (err as Error).message?.slice(0, 120));
  }

  const deliveryFrothByTicker = new Map<string, boolean | null>();
  try {
    const sinceKey = new Date(Date.now() - 90 * 86_400_000).toISOString().slice(0, 10);
    const delivRows = (await db.$queryRawUnsafe(
      "SELECT ticker, dateKey, deliveryPct FROM DeliveryStatRow WHERE dateKey >= ? ORDER BY ticker, dateKey",
      sinceKey,
    )) as Array<{ ticker: string; dateKey: string; deliveryPct: number | null }>;
    const byTk = new Map<string, number[]>();
    for (const r of delivRows) {
      if (typeof r.deliveryPct !== "number" || !Number.isFinite(r.deliveryPct)) continue;
      let arr = byTk.get(r.ticker);
      if (!arr) {
        arr = [];
        byTk.set(r.ticker, arr);
      }
      arr.push(r.deliveryPct);
    }
    const lastCloses = new Map<string, number[]>();
    if (byTk.size > 0) {
      const closeRows = (await db.$queryRawUnsafe(
        "SELECT ticker, dateKey, close FROM StockPricePoint WHERE dateKey >= ? ORDER BY ticker, dateKey",
        new Date(Date.now() - 10 * 86_400_000).toISOString().slice(0, 10),
      )) as Array<{ ticker: string; dateKey: string; close: number | null }>;
      for (const r of closeRows) {
        if (typeof r.close !== "number" || !Number.isFinite(r.close) || r.close <= 0) continue;
        let arr = lastCloses.get(r.ticker);
        if (!arr) {
          arr = [];
          lastCloses.set(r.ticker, arr);
        }
        arr.push(r.close);
      }
    }
    for (const [tk, hist] of byTk) {
      const closes = lastCloses.get(tk) ?? [];
      const dayChangePct = closes.length >= 2 && closes[closes.length - 2]! > 0
        ? ((closes[closes.length - 1]! / closes[closes.length - 2]!) - 1) * 100
        : null;
      deliveryFrothByTicker.set(
        tk,
        deliveryReading({ latestPct: hist[hist.length - 1]!, history: hist, priceChangePct: dayChangePct }).verdict === "FROTH",
      );
    }
  } catch (err) {
    console.warn("[analytics] delivery-froth map build failed:", (err as Error).message?.slice(0, 120));
  }

  const ratingActionByTicker: Cache["ratingActionByTicker"] = new Map();
  try {
    const since1y = new Date(Date.now() - 365 * 86_400_000);
    const ratingRows = await db.creditRatingSnapshot.findMany({
      where: { ticker: { in: universeTickers }, ratingDate: { gte: since1y } },
      orderBy: { ratingDate: "asc" },
      select: { ticker: true, action: true },
    });
    for (const r of ratingRows) if (r.action) ratingActionByTicker.set(r.ticker, r.action);
  } catch (err) {
    console.warn("[analytics] rating-action map build failed:", (err as Error).message?.slice(0, 120));
  }

  let masterEvidence: Cache["masterEvidence"] = null;
  try {
    masterEvidence = await getMasterEvidence();
  } catch {
    masterEvidence = null;
  }

  const [consensusPrior, masterCorrelation] = await Promise.all([
    getCalibratedConsensusPrior().catch(() => null),
    getMasterOverlapCorrelation().catch(() => null),
  ]);

  let appliedCompositeMultipliers: Cache["appliedCompositeMultipliers"] = null;
  try {
    const appliedRow = await db.appSetting.findUnique({
      where: { key: COMPOSITE_MULTIPLIERS_SETTING_KEY },
      select: { value: true },
    });
    if (appliedRow?.value) {
      const parsedApplied = parseAppliedMultipliers(appliedRow.value);
      if (parsedApplied !== null) {
        appliedCompositeMultipliers = parsedApplied;
      } else {
        console.warn(
          "[analytics] applied composite multipliers store is malformed — refused, the hand-set weights stand",
        );
      }
    }
  } catch (err) {
    console.warn("[analytics] applied multipliers read failed:", (err as Error).message?.slice(0, 120));
  }

  const nowMs = Date.now();
  const screenerRows = companies.map((c) =>

    buildScreenerRow(c, sectorCtxFor(c.profile.sector, sectorMedians), {
      dataAgeMonths: dataAgeMonthsOf(c.financials[c.financials.length - 1]?.year, nowMs),
      effectiveBreadth,

      rankerAnchorBands: peerAnchorBandsByTicker.get(c.profile.ticker) ?? rankerAnchorBands,
      marketRegime,
      appliedCompositeMultipliers,

      priceAgeDays: priceAgeDaysByTicker.get(c.profile.ticker) ?? null,
    })
  );

  const fresh: Cache = {
    loadedAt: Date.now(),
    companies,
    byId,
    sectorMedians,
    screenerRows,
    analytics: new LruAnalyticsCache(),
    universePeDrift,
    annualVolByTicker,
    priceAgeDaysByTicker,
    consensusByTicker,
    lenderByTicker,
    institutionalSharePctByTicker,
    sastByTicker,
    quarterlyByTicker,
    ratingActionByTicker,
    deliveryFrothByTicker,
    masterEvidence,
    consensusPrior,
    masterCorrelation,
    gsecYieldPct,
    rsRankByTicker,
    regimeTiltPct,
    rankerAnchorBands,
    peerAnchorBandsByTicker,
    marketRegime,
    effectiveBreadth,
    compositeOverlap,
    appliedCompositeMultipliers,
  };

  if (generation !== cacheGeneration) return fresh;
  cache = fresh;
  return fresh;
}

export function sectorCtxFor(sector: string, medians: Map<string, SectorCtx>): SectorCtx {
  return medians.get(canonicalSector(sector)) ?? { peers: [] };
}

export async function getRsRankMap(): Promise<Map<string, number>> {
  const c = await loadCache();
  return c.rsRankByTicker;
}

export async function getAnnualVolMap(): Promise<Map<string, number>> {
  const c = await loadCache();
  return c.annualVolByTicker;
}

export async function getScreenerRows(): Promise<ScreenerRow[]> {
  const c = await loadCache();
  return c.screenerRows;
}

export async function getCompanyList() {
  const c = await loadCache();

  return c.companies.map((x) => {
    const latest = x.financials[x.financials.length - 1];
    const price = x.profile.price ?? null;
    const eps = latest?.eps ?? null;
    const pe = price !== null && eps !== null && eps > 0 ? price / eps : null;
    const divYield =
      price !== null && latest?.dividendPerShare != null && price > 0
        ? (latest.dividendPerShare / price) * 100
        : null;
    return {
      id: x.profile.id,
      ticker: x.profile.ticker,
      name: x.profile.name,
      sector: x.profile.sector,
      price,
      eps,
      pe,
      divYield,
    };
  });
}

async function getInstitutionalShareholding(
  ticker: string
): Promise<{ latestPct: number | null; trendPp: number | null }> {
  try {
    const snaps = await db.shareholdingSnapshot.findMany({
      where: { ticker },
      orderBy: { capturedAt: "desc" },
      take: 5,
      select: { fiiPct: true, diiPct: true, capturedAt: true },
    });

    const both = snaps
      .filter((s) => s.fiiPct != null && s.diiPct != null)
      .map((s) => ({ inst: (s.fiiPct as number) + (s.diiPct as number), at: s.capturedAt.getTime() }))
      .sort((a, b) => a.at - b.at);
    return {
      latestPct: both.length ? both[both.length - 1].inst : null,
      trendPp: both.length >= 2 ? both[both.length - 1].inst - both[0].inst : null,
    };
  } catch {
    return { latestPct: null, trendPp: null };
  }
}

export function fyEndMarketCaps(
  fys: YearlyFinancials[],
  closes: { dateKey: string; close: number }[]
): Array<{ year: number; marketCapCr: number } | null> {
  return fys.map((f) => {
    const shares = f.shares ?? null;
    if (shares == null || shares <= 0) return null;
    const fyEnd = `${f.year}-03-31`;
    const windowStart = new Date(Date.parse(fyEnd) - 14 * 86_400_000).toISOString().slice(0, 10);
    let close: number | null = null;
    for (const c of closes) {
      if (c.dateKey > fyEnd) break;
      if (c.dateKey >= windowStart) close = c.close;
    }
    if (close == null || close <= 0) return null;
    return { year: f.year, marketCapCr: close * shares };
  });
}

async function getMasterEvidence(): Promise<MasterEvidenceMap | null> {
  try {
    const row = await db.appSetting.findUnique({
      where: { key: "master-evidence" },
      select: { value: true },
    });
    if (!row?.value) return null;
    const parsed = JSON.parse(row.value) as MasterEvidenceMap;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;

    const out: MasterEvidenceMap = {};
    for (const [k, v] of Object.entries(parsed)) {
      if (v && typeof v === "object") {
        out[k] = {
          ...(typeof v.hitRate === "number" && Number.isFinite(v.hitRate) ? { hitRate: v.hitRate } : {}),
          ...(typeof v.n === "number" && Number.isFinite(v.n) ? { n: v.n } : {}),
        };
      }
    }
    return Object.keys(out).length > 0 ? out : null;
  } catch {
    return null;
  }
}

function industryHhiTrendFor(rec: CompanyRecord, universe: CompanyRecord[]): IndustryHhiResult | null {
  try {
    const industry = (rec.profile.industry ?? "").trim();
    if (!industry) return null;

    const byCompany = new Map<string, Map<number, number>>();
    for (const p of universe) {
      if ((p.profile.industry ?? "").trim() !== industry) continue;
      const byYear = new Map<number, number>();
      for (const f of p.financials) {
        const rev = f.revenue;
        if (typeof rev !== "number" || !Number.isFinite(rev) || rev <= 0) continue;
        if (!Number.isFinite(f.year)) continue;
        byYear.set(f.year, rev);
      }
      if (byYear.size > 0) byCompany.set(p.profile.id, byYear);
    }

    const yearSet = new Set<number>();
    for (const byYear of byCompany.values()) for (const y of byYear.keys()) yearSet.add(y);
    const windowYears = [...yearSet].sort((a, b) => a - b).slice(-5);
    if (windowYears.length === 0) return null;

    let thickCompanies = 0;
    for (const byYear of byCompany.values()) {
      let yearsWithData = 0;
      for (const y of windowYears) if (byYear.has(y)) yearsWithData++;
      if (yearsWithData >= 3) thickCompanies++;
    }
    if (thickCompanies < 3) return null;

    const years: IndustryHhiYear[] = windowYears.map((y) => {
      const revs: number[] = [];
      for (const byYear of byCompany.values()) {
        const r = byYear.get(y);
        if (r !== undefined) revs.push(r);
      }
      revs.sort((a, b) => b - a);
      return { year: y, revenues: revs.slice(0, 8) };
    });
    return industryHhiTrend(years);
  } catch {
    return null;
  }
}

function withMoatDecay(detail: StockDetail, industryHhi: IndustryHhiResult | null): StockDetail {
  try {
    const financial = detail.profile.companyType === "financial";
    const returnsSeriesPct = detail.computed.map((c) => (financial ? c.roePct : c.rocePct) ?? null);
    const labels = detail.computed.map((c) => c.fiscalYear);
    return {
      ...detail,
      moatDecay: computeMoatDecay({ returnsSeriesPct, labels, financial, industryHhiTrend: industryHhi }),
    };
  } catch {
    return detail;
  }
}

export async function getStockDetail(id: string): Promise<StockDetail | null> {
  const c = await loadCache();
  const hit = c.analytics.get(id);
  if (hit) return hit;
  const rec = c.byId.get(id);
  if (!rec) return null;

  const quarterly = c.quarterlyByTicker.has(rec.profile.ticker)
    ? (c.quarterlyByTicker.get(rec.profile.ticker) ?? null)
    : await getQuarterlyPeadInputs(rec.profile.ticker);

  const institutional = await getInstitutionalShareholding(rec.profile.ticker);
  const institutionalSharePct = institutional.latestPct;

  const sastInsiderSummary12m = await getSastInsiderSummary12m(rec.profile.ticker);

  const masterEvidence = c.masterEvidence;

  const consensusPriorCtx = c.consensusPrior;
  const masterCorrelationCtx = c.masterCorrelation;

  let recentRatingAction: string | null = null;
  try {
    const since1y = new Date(Date.now() - 365 * 86_400_000);
    const latest = await db.creditRatingSnapshot.findFirst({
      where: { ticker: rec.profile.ticker, ratingDate: { gte: since1y } },
      orderBy: { ratingDate: "desc" },
      select: { action: true },
    });
    if (latest && latest.action) recentRatingAction = latest.action;
  } catch {
    recentRatingAction = null;
  }
  let deliveryFroth: boolean | null = null;
  try {
    const delivRows = await db.deliveryStatRow.findMany({
      where: { ticker: rec.profile.ticker },
      orderBy: { dateKey: "desc" },
      take: 90,
      select: { deliveryPct: true },
    });
    const validDeliv = delivRows.filter((r) => r.deliveryPct != null && Number.isFinite(r.deliveryPct));
    if (validDeliv.length > 0) {
      const closes = await db.stockPricePoint.findMany({
        where: { ticker: rec.profile.ticker },
        orderBy: { dateKey: "desc" },
        take: 2,
        select: { close: true },
      });
      const dayChangePct =
        closes.length === 2 && closes[1]!.close > 0 ? ((closes[0]!.close / closes[1]!.close) - 1) * 100 : null;
      deliveryFroth =
        deliveryReading({
          latestPct: validDeliv[0]!.deliveryPct as number,
          history: validDeliv.map((r) => r.deliveryPct as number),
          priceChangePct: dayChangePct,
        }).verdict === "FROTH";
    }
  } catch {
    deliveryFroth = null;
  }

  const detail = withMoatDecay(
    buildAnalytics(rec, sectorCtxFor(rec.profile.sector, c.sectorMedians), {
      universePeDrift: c.universePeDrift,
      consensus: c.consensusByTicker.get(rec.profile.ticker),
      lender: c.lenderByTicker.get(rec.profile.ticker),
      quarterly,
      gsecYieldPct: c.gsecYieldPct,
      institutionalSharePct,
      sastInsiderSummary12m,
      masterEvidence,

      recentRatingAction,
      deliveryFroth,

      consensusPrior: consensusPriorCtx,
      masterCorrelation: masterCorrelationCtx,

      dataAgeMonths: dataAgeMonthsOf(rec.financials[rec.financials.length - 1]?.year, Date.now()),
      effectiveBreadth: c.effectiveBreadth,

      priceAgeDays: c.priceAgeDaysByTicker.get(rec.profile.ticker) ?? null,

      compositeOverlap: c.compositeOverlap,

      appliedCompositeMultipliers: c.appliedCompositeMultipliers,

      rankerAnchorBands: c.peerAnchorBandsByTicker.get(rec.profile.ticker) ?? c.rankerAnchorBands,
      marketRegime: c.marketRegime,
    }),
    industryHhiTrendFor(rec, c.companies),
  );
  c.analytics.set(rec.profile.id, detail);

  c.analytics.set(rec.profile.ticker, detail);
  return detail;
}

export async function getCompanyBundle(id: string): Promise<CompanyBundle | null> {
  const c = await loadCache();
  const rec = c.byId.get(id);
  if (!rec) return null;
  return rec;
}

export async function getSectorCtxBySector(sector: string): Promise<SectorCtx> {
  const c = await loadCache();
  return c.sectorMedians.get(canonicalSector(sector)) ?? { peers: [] };
}

async function getDataFreshness(): Promise<{
  asOf: string | null;
  liveCompanies: number;
  total: number;
  latestFy: string | null;
  livePrice: number;
}> {
  const c = await loadCache();
  let asOf: string | null = null;
  let liveCompanies = 0;
  let latestYear = 0;
  let livePrice = 0;
  for (const rec of c.companies) {
    const prov = rec.profile.dataProvenance;
    if (prov.confidence === "verified") {
      liveCompanies++;
      if (prov.asOf && (!asOf || prov.asOf > asOf)) asOf = prov.asOf;
    }
    const y = rec.financials[rec.financials.length - 1]?.year ?? 0;
    if (y > latestYear) latestYear = y;
    if (rec.profile.price != null) livePrice++;
  }
  return {
    asOf,
    liveCompanies,
    total: c.companies.length,
    latestFy: latestYear ? `FY${latestYear}` : null,
    livePrice,
  };
}

export async function getAllBundles(): Promise<CompanyBundle[]> {
  const c = await loadCache();
  return c.companies;
}

export function peekCachedAnalyticsTickers(): string[] {
  if (!cache || Date.now() - cache.loadedAt >= CACHE_TTL_MS) return [];
  return cache.companies.map((r) => r.profile.ticker);
}

export async function getAllAnalytics(): Promise<{ profile: CompanyProfile; detail: StockDetail }[]> {
  const c = await loadCache();
  return c.companies.map((rec) => {
    let detail = c.analytics.get(rec.profile.id);
    if (!detail) {

      detail = buildAnalytics(
        rec,
        sectorCtxFor(rec.profile.sector, c.sectorMedians),
        {
          universePeDrift: c.universePeDrift,
          consensus: c.consensusByTicker.get(rec.profile.ticker),
          lender: c.lenderByTicker.get(rec.profile.ticker),
          quarterly: c.quarterlyByTicker.get(rec.profile.ticker) ?? null,
          gsecYieldPct: c.gsecYieldPct,
          institutionalSharePct: c.institutionalSharePctByTicker.get(rec.profile.ticker) ?? null,
          sastInsiderSummary12m: c.sastByTicker.get(rec.profile.ticker) ?? null,
          masterEvidence: c.masterEvidence,
          consensusPrior: c.consensusPrior,
          masterCorrelation: c.masterCorrelation,
          recentRatingAction: c.ratingActionByTicker.get(rec.profile.ticker) ?? null,
          deliveryFroth: c.deliveryFrothByTicker.get(rec.profile.ticker) ?? null,

          dataAgeMonths: dataAgeMonthsOf(rec.financials[rec.financials.length - 1]?.year, Date.now()),
          effectiveBreadth: c.effectiveBreadth,

          priceAgeDays: c.priceAgeDaysByTicker.get(rec.profile.ticker) ?? null,

          compositeOverlap: c.compositeOverlap,

          appliedCompositeMultipliers: c.appliedCompositeMultipliers,

          rankerAnchorBands: c.peerAnchorBandsByTicker.get(rec.profile.ticker) ?? c.rankerAnchorBands,
          marketRegime: c.marketRegime,
        }
      );
      c.analytics.set(rec.profile.id, detail);
    }
    return { profile: rec.profile, detail };
  });
}

export async function getMeta() {
  const c = await loadCache();
  const sectors = [...new Set(c.companies.map((x) => x.profile.sector))].sort();
  const industries = [...new Set(c.companies.map((x) => x.profile.industry))].sort();
  const sectorsWithIndustries = sectors.map((s) => ({
    sector: s,
    industries: c.companies.filter((x) => x.profile.sector === s).map((x) => x.profile.industry),
  }));
  const classifications = [
    ...new Set(c.screenerRows.map((r) => r.classification ?? "").filter(Boolean)),
  ];
  const fresh = await getDataFreshness();
  const live = fresh.liveCompanies > 0;
  return {
    asOf: fresh.asOf ?? fresh.latestFy ?? "unknown",
    latestFy: fresh.latestFy,
    liveImported: live,
    liveCompanies: fresh.liveCompanies,
    companyCount: c.companies.length,
    sectors,
    industries,
    classifications,
    sectorsWithIndustries,
    dataSource: {
      name: live ? "Live import — Screener.in + Yahoo Finance" : "Sandbox seed dataset",
      mode: live ? "live" : "illustrative",
      note: live
        ? `Financials imported live from screener.in consolidated statements (latest ${fresh.latestFy ?? "—"}) with live Yahoo quotes; imported ${fresh.liveCompanies}/${fresh.total} companies as of ${fresh.asOf ?? "—"}. Missing sources fall back to the labelled seed rows.`
        : "All figures are illustrative reconstructions for demonstrating the analysis engine. Verify against exchange filings before acting.",
    },
  };
}

export function invalidateCache() {
  cache = null;
  cacheGeneration++;
}

export async function getUniverseStats() {
  const c = await loadCache();
  const capBand = (m: number | null | undefined): string =>
    m === null || m === undefined
      ? "unknown"
      : m >= 100000
        ? "Large (≥ ₹1 lakh cr)"
        : m >= 25000
          ? "Mid-large (₹25k–1 lakh cr)"
          : m >= 5000
            ? "Mid (₹5k–25k cr)"
            : m >= 2000
              ? "Small (₹2k–5k cr)"
              : "Micro/small (< ₹2k cr)";
  const bands = new Map<string, number>();
  for (const rec of c.companies) {
    const b = capBand(rec.profile.marketCapCr);
    bands.set(b, (bands.get(b) ?? 0) + 1);
  }
  const newlyListed = c.companies.filter((r) => r.profile.listingYear && r.profile.listingYear >= 2020).length;
  const orderDriven = c.companies.filter((r) => r.orders.length > 0).length;
  const psu = c.companies.filter((r) => /PSU|defence|railway/i.test(`${r.profile.sector} ${r.profile.industry}`)).length;
  return {
    companyCount: c.companies.length,
    byCapBand: [...bands.entries()].map(([band, count]) => ({ band, count })).sort((a, b) => b.count - a.count),
    newlyListedSince2020: newlyListed,
    companiesWithOrderData: orderDriven,
    psuOrGovernmentLinked: psu,
    financialCompanies: c.companies.filter((r) => r.profile.companyType === "financial").length,
  };
}
