import { db } from "@/lib/db";
import type { NumericFilter, ScreenFilters, ScreenerRow } from "@/lib/engine/types";
import { getScreenerRows } from "@/lib/analytics-service";

async function getSnapshotRows(): Promise<ScreenerRow[]> {

  const rs = await db.researchResult.findMany({
    select: {
      ticker: true, name: true, sector: true, price: true, marketCapCr: true,
      pe: true, divYieldPct: true, verdict: true, changePct: true, week52PosPct: true,
    },
  });
  return rs.map((r) => ({
    id: `snap:${r.ticker}`,
    ticker: r.ticker,
    name: r.name,
    sector: r.sector ?? "Snapshot tier",
    industry: r.sector ?? "—",
    companyType: "industrial" as const,

    marketCapCr: r.marketCapCr ?? null,
    pe: r.pe ?? null,

    price: r.price ?? null,

    revenueCagr3y: null, revenueCagr5y: null, revenueCagr10y: null,
    epsCagr3y: null, epsCagr5y: null, epsCagr10y: null,
    patCagr3y: null, patCagr5y: null, patCagr10y: null,
    fcfCagr3y: null, fcfCagr5y: null,
    roe: null, roce: null, roic: null,
    ebitdaMargin: null, ebitMargin: null, cfoToPat: null,
    debtToEquity: null, netDebtToEbitda: null, interestCoverage: null,
    promoterHolding: null, promoterPledge: null,
    evEbitda: null, pFcf: null, fcfYield: null,
    iiScore: null, bqScore: null,

    iiScoreFloor: null,
    coffeeCan: "INSUFFICIENT DATA" as const,
    coffeeCanYearsPassed: null, coffeeCanYearsTested: null,
    redFlagHigh: 0, redFlagTotal: 0,
    compounderScore: null, classification: null,
    marginOfSafetyPct: null, valuationVerdict: null, peVs5yPct: null, pbVs5yPct: null,
    defensiveVerdict: null,
    strictModesPassed: [], longTermScore: null, ruleModeScorePct: null,
    hardGateCount: 0, valuationStage: null, sectorEngine: null,
    historyYears: null,

    depth: "snapshot" as const,
    snapshotVerdict: r.verdict ?? null,
    changePct: r.changePct ?? null,
    w52PositionPct: r.week52PosPct ?? null,
  }));
}

export async function getWholeMarketRows(): Promise<ScreenerRow[]> {
  const [deep, snapshot] = await Promise.all([getScreenerRows(), getSnapshotRows()]);

  const deepSet = new Set(deep.map((r) => r.ticker));
  return [...deep.map((r) => ({ ...r, depth: "deep" as const })), ...snapshot.filter((r) => !deepSet.has(r.ticker))];
}

export function sanitizeScreenFilters(raw: unknown): ScreenFilters | null {
  if (!raw || typeof raw !== "object") return null;
  const src = raw as Record<string, unknown>;
  const out: ScreenFilters = {};
  const numFilterFields = [
    "marketCapCr", "revenueCagr3y", "revenueCagr5y", "revenueCagr10y", "epsCagr3y", "epsCagr5y", "epsCagr10y",
    "patCagr3y", "patCagr5y", "patCagr10y", "fcfCagr3y", "fcfCagr5y", "roe", "roce", "roic", "ebitdaMargin",
    "ebitMargin", "cfoToPat", "debtToEquity", "netDebtToEbitda", "interestCoverage", "promoterHolding",
    "promoterPledge", "pe", "evEbitda", "pFcf", "fcfYield", "iiScore", "bqScore", "compounderScore",
    "marginOfSafetyPct", "peVs5yPct", "pbVs5yPct",
  ];
  let any = false;
  for (const k of numFilterFields) {
    const v = src[k];
    if (v && typeof v === "object") {
      const o = v as Record<string, unknown>;
      const nf: NumericFilter = {};
      if (typeof o.min === "number" && Number.isFinite(o.min)) nf.min = o.min;
      if (typeof o.max === "number" && Number.isFinite(o.max)) nf.max = o.max;
      if (nf.min !== undefined || nf.max !== undefined) {
        (out as Record<string, unknown>)[k] = nf;
        any = true;
      }
    }
  }
  if (Array.isArray(src.sectors) && src.sectors.every((s) => typeof s === "string")) {
    out.sectors = src.sectors as string[];
    any = true;
  }
  if (Array.isArray(src.classification) && src.classification.every((s) => typeof s === "string")) {
    out.classification = src.classification as string[];
    any = true;
  }
  if (src.companyType === "industrial" || src.companyType === "financial") {
    out.companyType = src.companyType;
    any = true;
  }
  if (src.coffeeCanPassOnly === true) {
    out.coffeeCanPassOnly = true;
    any = true;
  }
  if (typeof src.maxRedFlagHigh === "number" && Number.isFinite(src.maxRedFlagHigh)) {
    out.maxRedFlagHigh = Math.max(0, Math.min(14, Math.round(src.maxRedFlagHigh)));
    any = true;
  }
  if (typeof src.search === "string" && src.search.length > 0 && src.search.length < 60) {
    out.search = src.search;
    any = true;
  }
  return any ? out : null;
}
