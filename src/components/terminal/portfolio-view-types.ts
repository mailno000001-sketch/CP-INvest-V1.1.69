import type { SizingResult } from "@/lib/engine/position-sizing";

export interface CompanyLite {
  id: string;
  ticker: string;
  name: string;
  sector: string;
  price: number | null;
}

export interface HydratedHolding {
  id: string;
  companyId: string;
  ticker: string;
  name: string;
  sector: string;
  allocationPct: number;
  purchasePrice: number;
  purchaseDate: string | null;
  quantity: number | null;
  thesis: string;
  currentPrice: number | null;
  priceChangePct: number | null;
  valuationVerdict: string | null;
  qualityScore: number | null;
  compounderScore: number | null;
  intelligentInvestorScore: number | null;
  riskLevel: number | null;
  coffeeCanStatus: string | null;
  marginOfSafetyPct: number | null;
  classification: string | null;
  latestReview: { id: string; date: string; status: string } | null;
}

export interface HydratedPortfolio {
  id: string;
  name: string;
  type: string;
  typeLabel: string;
  note: string | null;
  holdings: HydratedHolding[];
  totals: {
    holdingsCount: number;
    allocationSum: number;
    avgCompounder: number | null;
    avgQuality: number | null;
    highRiskCount: number;
    latestReviewStatuses: Record<string, number>;
  };
  noteOnPrice: string;
}

export interface SizingV2Row {
  ticker: string;
  suggestedBand: {
    minPct: number;
    maxPct: number;
    basePct: number;
    factors: string[];
  } | null;
  convictionScore: number | null;
  confidence: "HIGH" | "MEDIUM" | "LOW" | null;
  bandHalfWidthAnnualPct: number | null;
  liquidityTier: string | null;
}

export interface PositionSizingResponse {
  portfolioName: string | null;
  candidates: {
    ticker: string;
    name: string;
    annualVolPct: number | null;
    price: number | null;
    currentWeightPct: number | null;
  }[];
  sizing: SizingResult | null;
  sizingV2?: {
    rows: SizingV2Row[];
    portfolioOverlap: {
      topSectors: { sector: string; weightPct: number }[];
      combinedTop3Pct: number;
      thresholdPct: number;
      exceeded: boolean;
      message: string;
    } | null;
    note: string;
  } | null;
  note: string;
  computedAt: string;
}

export type PfSortKey =
  | "name" | "alloc" | "cost" | "now" | "dprice" | "valuation"
  | "mos" | "bq" | "cmpd" | "risk" | "cc" | "classification";

export type PfSortDir = "asc" | "desc";

export interface SaleLedgerRow {
  id: string;
  ticker: string;
  name: string;
  portfolioName: string;
  qty: number;
  price: number;
  feesInr: number;
  realizedPnlInr: number;
  taxLabel: string;
  dateKey: string;
}

export interface JournalEntryRow {
  id: string;
  ticker: string;
  action: string;
  dateKey: string;
  qty: number | null;
  price: number | null;
  conviction: number;
  thesisNote: string;
  predictionMethod: string | null;
  predictionDateKey: string | null;
  predictionBasePct: number | null;
  predictionConfidence: string | null;
  outcomeGrade: string;
  outcomeNote: string | null;
  reviewedAt: string | null;
  createdAt: string;
  reviewHint: "PENDING REVIEW" | null;
  realizedPct: number | null;
  realizedNote: string | null;
  suggested: { grade: string; reason: string } | null;
}

export interface JournalResponse {
  entries: JournalEntryRow[];
  counts: { total: number; pending: number; right: number; wrong: number; mixed: number; reviewDue: number };
  note: string;
  error?: string;
}

export interface SellPreviewLot {
  id: string;
  qty: number;
  price: number;
  feesInr: number;
  dateKey: string;
}

export interface SellPreview {
  holdingId: string;
  ticker: string;
  name: string;
  currentPrice: number | null;
  openQty: number;
  lots: SellPreviewLot[];
  backfillPlan: { qty: number; price: number; dateKey: string } | null;
  realizedFY: { fyLabel: string; realizedStcgRupees: number; realizedLtcgRupees: number; realizedTotalRupees: number; salesCount: number } | null;
  preview: {
    fragments: Array<{ lotId: string; qty: number; costPrice: number; purchaseDateKey: string; realizedPnlRupees: number; feeShareRupees: number; taxLabel: string }>;
    unmetQty: number;
    proceedsRupees: number;
    totalFeesRupees: number;
    realizedPnlRupees: number;
    byTax: { STCG: number; LTCG: number };
  } | null;
  note: string;
}
