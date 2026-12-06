import { db } from "@/lib/db";
import { getAllBundles } from "@/lib/analytics-service";
import type { CompanyBundle } from "@/lib/engine";
import { canonicalSector } from "@/lib/engine/industry";
import {
  roce,
  roe,
  ebitMargin,
  netMargin,
  debtToEquity,
  fieldCagr,
  marketValuation,
} from "@/lib/engine/metrics";
import {
  sectorBenchmark,
  type SectorPeerMetrics,
  type SectorBenchmarkResult,
} from "@/lib/engine/sector-benchmark";

export const MIN_PEERS_FOR_BENCHMARK = 4;

export function valuationProfile(marketCapCr: number | null) {
  return {
    id: "",
    ticker: "",
    name: "",
    exchanges: "",
    sector: "",
    industry: "",
    companyType: "industrial" as const,
    description: "",
    businessOverview: "",
    moatNotes: "",
    managementNotes: "",
    riskNotes: "",
    moatScore: 0,
    marketCapCr,
    dataProvenance: { source: "", asOf: "", methodology: "", confidence: "illustrative" as const },
  };
}

export function computePeerMetrics(
  marketCapCr: number | null | undefined,
  ticker: string,
  name: string,
  financials: readonly {
    year: number;
    fiscalYear: string;
    revenue?: number | null;
    ebit?: number | null;
    ebitda?: number | null;
    pat?: number | null;
    equity?: number | null;
    totalDebt?: number | null;
    cash?: number | null;
    fcf?: number | null;
  }[],
): SectorPeerMetrics {
  const rows = financials as import("@/lib/engine/types").YearlyFinancials[];
  const n = rows.length;
  const latest = n > 0 ? rows[n - 1] : null;

  const prev = n > 1 ? rows[n - 2] : null;
  if (!latest) {
    return {
      ticker,
      name,
      rocePct: null,
      roePct: null,
      ebitMarginPct: null,
      netMarginPct: null,
      revenueCagrPct: null,
      debtToEquity: null,
      pe: null,
    };
  }
  return {
    ticker,
    name,
    rocePct: roce(latest, prev ?? undefined),
    roePct: roe(latest, prev ?? undefined),
    ebitMarginPct: ebitMargin(latest),
    netMarginPct: netMargin(latest),
    revenueCagrPct: fieldCagr(rows, "revenue", 5),
    debtToEquity: debtToEquity(latest),
    pe: marketValuation(valuationProfile(marketCapCr ?? null), latest).pe ?? null,
  };
}

export interface TickerBenchmark {
  ticker: string;
  name: string;
  sector: string;
  sectorKey: string;
  peerCount: number;
  returnLens: "ROCE" | "ROE";
  result: SectorBenchmarkResult;
}

export async function computeSectorBenchmarkForTicker(ticker: string): Promise<
  | { status: "not-found" }
  | { status: "insufficient-peers"; peerCount: number; sector: string }
  | { status: "ok"; benchmark: TickerBenchmark }
> {
  const company = await db.company.findUnique({ where: { ticker } });
  if (!company) return { status: "not-found" };

  const sector = company.sector;
  const sectorKey = canonicalSector(sector);
  const returnLens: "ROCE" | "ROE" = company.companyType === "financial" ? "ROE" : "ROCE";

  const bundles = await getAllBundles();
  const peers: CompanyBundle[] = [];
  let selfFinancials: import("@/lib/engine/types").YearlyFinancials[] | null = null;
  let selfMarketCap: number | null | undefined;
  for (const b of bundles) {
    if (b.profile.id === company.id) {
      selfFinancials = b.financials;
      selfMarketCap = b.profile.marketCapCr;
      continue;
    }
    if (canonicalSector(b.profile.sector) === sectorKey) peers.push(b);
  }

  if (peers.length < MIN_PEERS_FOR_BENCHMARK) {
    return { status: "insufficient-peers", peerCount: peers.length, sector };
  }

  if (!selfFinancials) {
    const rawRows = await db.financialYear.findMany({
      where: { companyId: company.id },
      orderBy: { year: "asc" },
    });
    selfFinancials = rawRows.map((r) => ({
      fiscalYear: r.fiscalYear,
      year: r.year,
      revenue: r.revenue,
      ebitda: r.ebitda,
      ebit: r.ebit,
      pat: r.pat,
      equity: r.equity,
      totalDebt: r.totalDebt,
      cash: r.cash,
      fcf: r.fcf,
      shares: r.shares,
    }));
  }

  const companyMetrics = computePeerMetrics(
    company.marketCapCr ?? selfMarketCap ?? null,
    ticker,
    company.name,
    selfFinancials,
  );
  const peerMetrics = peers.map((b) =>
    computePeerMetrics(b.profile.marketCapCr, b.profile.ticker, b.profile.name, b.financials),
  );
  const result = sectorBenchmark(companyMetrics, peerMetrics, { returnLens });

  return {
    status: "ok",
    benchmark: { ticker, name: company.name, sector, sectorKey, peerCount: result.peerCount, returnLens, result },
  };
}

export interface UniverseBenchmarkRow {
  companyId: string;
  ticker: string;
  name: string;
  sector: string;
  sectorKey: string;
  peerCount: number;
  returnLens: "ROCE" | "ROE";
  result: SectorBenchmarkResult;
}

export async function benchmarkWholeUniverse(): Promise<{
  rows: UniverseBenchmarkRow[];
  sectorsBenchmarked: number;
  companiesConsidered: number;
}> {
  const bundles = await getAllBundles();

  const groups = new Map<string, CompanyBundle[]>();
  for (const b of bundles) {
    const key = canonicalSector(b.profile.sector);
    const list = groups.get(key);
    if (list) list.push(b);
    else groups.set(key, [b]);
  }

  const rows: UniverseBenchmarkRow[] = [];
  let sectorsBenchmarked = 0;
  for (const [sectorKey, members] of groups) {
    if (members.length < MIN_PEERS_FOR_BENCHMARK) continue;
    sectorsBenchmarked++;
    const metrics = members.map((b) =>
      computePeerMetrics(b.profile.marketCapCr, b.profile.ticker, b.profile.name, b.financials),
    );
    for (let i = 0; i < members.length; i++) {
      const m = members[i];
      const lens: "ROCE" | "ROE" = m.profile.companyType === "financial" ? "ROE" : "ROCE";
      const peerMetrics = metrics.filter((_, j) => j !== i);
      const result = sectorBenchmark(metrics[i], peerMetrics, { returnLens: lens });
      rows.push({
        companyId: m.profile.id,
        ticker: m.profile.ticker,
        name: m.profile.name,
        sector: m.profile.sector,
        sectorKey,
        peerCount: result.peerCount,
        returnLens: lens,
        result,
      });
    }
  }

  return { rows, sectorsBenchmarked, companiesConsidered: bundles.length };
}

export function compactMetricsJson(result: SectorBenchmarkResult): string {
  const arr = result.metrics
    .filter((m) => m.percentile !== null)
    .map((m) => ({ k: m.key, p: m.percentile }));
  return JSON.stringify(arr);
}
