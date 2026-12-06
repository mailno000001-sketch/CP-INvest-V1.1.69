import { cached } from "./cache";
import { mfFetch, pickSchemeHit, parseFundLaunchDate } from "./mf-sources";
import { readBodyBounded } from "./http";

const GROWW_BASE = "https://groww.in";
const GROWW_TTL_MS = 12 * 3600_000;

const MAX_TICKER_LOOKUPS = 60;

export interface GrowwHolding {
  stockName: string;
  weightPct: number;
  marketValueCr: number | null;
  sector: string | null;
  nature: string | null;
  instrument: string | null;

  stockSearchId: string | null;
}

export interface GrowwFundData {
  schemeName: string | null;
  amfiCode: string | null;
  fundHouse: string | null;
  aumCr: number | null;
  expenseRatioPct: number | null;
  return1yPct: number | null;
  return3yCagrPct: number | null;
  return5yCagrPct: number | null;
  returnSiP5yXirrPct: number | null;
  riskLevel: string | null;
  fundManager: string | null;
  inceptionDateKey: string | null;
  portfolioTurnoverPct: number | null;
  benchmarkName: string | null;

  portfolioDateKey: string | null;
  holdings: GrowwHolding[];
  sourceUrl: string;
}

export interface GrowwSchemeHit {
  id: string;
  schemeCode: string | null;
  title: string;
}

const numOrNull = (v: unknown, min: number, max: number): number | null => {
  const n = typeof v === "number" ? v : typeof v === "string" && v.trim() !== "" ? Number(v) : NaN;
  return Number.isFinite(n) && n >= min && n <= max ? n : null;
};

const strOrNull = (v: unknown, max = 160): string | null =>
  typeof v === "string" && v.trim().length >= 2 ? v.trim().slice(0, max) : null;

const RISK_LEVELS = new Set(["Low", "Moderately Low", "Moderate", "Moderately High", "High", "Very High"]);

export function parseGrowwRiskLabel(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const t = raw.trim().replace(/\s*riskometer\s*$/i, "").trim();
  return RISK_LEVELS.has(t) ? t : null;
}

function isEquityHoldingRow(h: Record<string, unknown>): boolean {
  const nature = typeof h.nature_name === "string" ? h.nature_name.trim().toUpperCase() : "";
  const instrument = typeof h.instrument_name === "string" ? h.instrument_name.trim() : "";
  if (nature !== "EQUITY" && instrument !== "Equity") return false;
  if (instrument === "Futures") return false;
  const w = typeof h.corpus_per === "number" ? h.corpus_per : Number(h.corpus_per);
  if (!Number.isFinite(w) || w <= 0) return false;
  const name = typeof h.company_name === "string" ? h.company_name.trim() : "";
  return name.length >= 2;
}

export function parseGrowwMfPage(html: string, sourceUrl: string): GrowwFundData | null {

  const m = html.match(/<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/);
  if (!m) return null;
  let mf: unknown;
  try {
    const data = JSON.parse(m[1]) as { props?: { pageProps?: { mfServerSideData?: unknown } } };
    mf = data?.props?.pageProps?.mfServerSideData;
  } catch {
    return null;
  }
  if (mf == null || typeof mf !== "object") return null;
  const d = mf as Record<string, unknown>;

  const holdingsRaw = Array.isArray(d.holdings) ? (d.holdings as Array<Record<string, unknown>>) : [];
  const equityRows = holdingsRaw.filter(isEquityHoldingRow);
  if (equityRows.length === 0) return null;

  const holdings: GrowwHolding[] = [...equityRows]
    .sort((a, b) => Number(b.corpus_per) - Number(a.corpus_per))
    .map((h) => ({
      stockName: (h.company_name as string).trim().slice(0, 120),
      weightPct: typeof h.corpus_per === "number" ? h.corpus_per : Number(h.corpus_per),
      marketValueCr: numOrNull(h.market_value, 0, 10_000_000),
      sector: strOrNull(h.sector_name, 80),
      nature: strOrNull(h.nature_name, 40),
      instrument: strOrNull(h.instrument_name, 60),
      stockSearchId: strOrNull(h.stock_search_id, 120),
    }));

  const returnStats = Array.isArray(d.return_stats) && d.return_stats.length > 0 && typeof d.return_stats[0] === "object"
    ? (d.return_stats[0] as Record<string, unknown>)
    : {};
  const sipReturn = d.sip_return != null && typeof d.sip_return === "object" ? (d.sip_return as Record<string, unknown>) : {};
  const riskLevel =
    parseGrowwRiskLabel(d.nfo_risk) ??
    parseGrowwRiskLabel(returnStats.risk);
  const portfolioDateKey =
    typeof equityRows[0].portfolio_date === "string" && equityRows[0].portfolio_date.length >= 10
      ? (equityRows[0].portfolio_date as string).slice(0, 10)
      : null;

  return {
    schemeName: strOrNull(d.scheme_name),
    amfiCode: strOrNull(d.scheme_code, 20),
    fundHouse: strOrNull(d.fund_house),
    aumCr: numOrNull(d.aum, 1, 10_000_000),
    expenseRatioPct: numOrNull(d.expense_ratio, 0.01, 5),
    return1yPct: numOrNull(returnStats.return1y, -95, 500),
    return3yCagrPct: numOrNull(returnStats.return3y, -95, 200),
    return5yCagrPct: numOrNull(returnStats.return5y, -95, 200),
    returnSiP5yXirrPct: numOrNull(sipReturn.return5y, -95, 200),
    riskLevel,
    fundManager: strOrNull(d.fund_manager, 120),
    inceptionDateKey: parseFundLaunchDate(d.launch_date),
    portfolioTurnoverPct: numOrNull(d.portfolio_turnover, 0, 1000),
    benchmarkName: strOrNull(d.benchmark_name, 120),
    portfolioDateKey,
    holdings,
    sourceUrl,
  };
}

const FACT_FIELDS = [
  "aumCr",
  "expenseRatioPct",
  "return1yPct",
  "return3yCagrPct",
  "return5yCagrPct",
  "returnSiP5yXirrPct",
  "riskLevel",
  "fundManager",
  "inceptionDateKey",
] as const;

type FactField = (typeof FACT_FIELDS)[number];

export interface GrowwFactsLike {
  aumCr: number | null;
  expenseRatioPct: number | null;
  return1yPct: number | null;
  return3yCagrPct: number | null;
  return5yCagrPct: number | null;
  returnSiP5yXirrPct: number | null;
  riskLevel: string | null;
  fundManager: string | null;
  inceptionDateKey: string | null;
  holdings: unknown[];
}

export type LlmFactsLike = Partial<Record<FactField, unknown>> | null;

export interface HoldingsSourceDecision {

  holdingsSource: "groww" | "llm";

  llmNeeded: boolean;

  missingFactFields: number;
}

export function pickHoldingsSource(groww: GrowwFactsLike | null, llmFacts?: LlmFactsLike): HoldingsSourceDecision {
  if (groww == null || !Array.isArray(groww.holdings) || groww.holdings.length < 3) {
    return { holdingsSource: "llm", llmNeeded: true, missingFactFields: FACT_FIELDS.length };
  }
  const missing = FACT_FIELDS.filter((f) => groww[f] == null);
  const coveredByLlm = llmFacts != null ? FACT_FIELDS.filter((f) => missing.includes(f) && llmFacts[f] != null) : [];
  const stillMissing = missing.length - coveredByLlm.length;
  return {
    holdingsSource: "groww",
    llmNeeded: stillMissing >= 2,
    missingFactFields: missing.length,
  };
}

async function searchGrowwSchemes(query: string): Promise<GrowwSchemeHit[]> {
  const url = `${GROWW_BASE}/v1/api/search/v1/entity?q=${encodeURIComponent(query)}&page=0&size=10&type=scheme`;
  const res = await mfFetch(url, "json");
  if (!res) return [];
  try {
    const data = JSON.parse(await readBodyBounded(res, 15_000)) as { content?: Array<{ id?: unknown; scheme_code?: unknown; title?: unknown }> };
    if (!Array.isArray(data?.content)) return [];
    const hits: GrowwSchemeHit[] = [];
    for (const c of data.content) {
      const id = typeof c?.id === "string" ? c.id.trim() : "";
      if (id.length === 0 || id.startsWith("nfo-")) continue;
      hits.push({
        id,
        schemeCode: typeof c?.scheme_code === "string" && c.scheme_code.trim() !== "" ? c.scheme_code.trim() : null,
        title: typeof c?.title === "string" ? c.title.trim() : "",
      });
    }
    return hits;
  } catch {
    return [];
  }
}

async function loadGrowwFundData(amfiCode: string | null, fundName: string): Promise<GrowwFundData | null> {
  if (fundName.trim().length < 3) return null;
  const hits = await searchGrowwSchemes(fundName.trim());
  if (hits.length === 0) {
    console.error(`[groww-mf] scheme search returned nothing for "${fundName.slice(0, 60)}"`);
    return null;
  }
  const hit = pickSchemeHit(hits, amfiCode, fundName, (h) => h.schemeCode);
  if (!hit) {
    console.error(
      `[groww-mf] no trustworthy hit for "${fundName.slice(0, 60)}"${amfiCode ? ` (AMFI ${amfiCode})` : ""} — ${hits.length} hits, none exact-code or title ≥ 0.55`,
    );
    return null;
  }
  const url = `${GROWW_BASE}/mutual-funds/${hit.id}`;
  const res = await mfFetch(url, "html");
  if (!res) return null;
  const html = await readBodyBounded(res, 15_000);
  const data = parseGrowwMfPage(html, url);
  if (data == null) {
    console.error(`[groww-mf] page parsed but no structured portfolio: ${url.slice(0, 90)}`);
  }
  return data;
}

export async function getGrowwFundHoldings(amfiCode: string | null, fundName: string): Promise<GrowwFundData | null> {
  const key = `groww:mf:${amfiCode != null && amfiCode.trim() !== "" ? amfiCode.trim() : `name:${fundName.toLowerCase()}`}`;
  try {
    const { value } = await cached<GrowwFundData>(key, GROWW_TTL_MS, async () => {
      const v = await loadGrowwFundData(amfiCode, fundName);
      if (v == null) throw new Error(`groww lookup failed for "${fundName.slice(0, 50)}" (not cached — retried next sweep)`);
      return v;
    });
    return value;
  } catch {
    return null;
  }
}

export async function growwStockTicker(companyName: string, stockSearchId: string): Promise<string | null> {
  if (companyName.trim().length < 3 || stockSearchId.trim().length < 3) return null;
  const key = `groww:stock-ticker:${stockSearchId.trim()}`;
  try {
    const { value } = await cached<string>(key, GROWW_TTL_MS, async () => {
      const url = `${GROWW_BASE}/v1/api/search/v1/entity?q=${encodeURIComponent(companyName.trim())}&page=0&size=10&type=stock`;
      const res = await mfFetch(url, "json");
      if (!res) throw new Error("groww stock search unreachable");
      const data = JSON.parse(await readBodyBounded(res, 15_000)) as { content?: Array<{ entity_type?: unknown; id?: unknown; nse_scrip_code?: unknown }> };
      for (const h of Array.isArray(data?.content) ? data.content : []) {
        if (
          h?.entity_type === "Stocks" &&
          typeof h.id === "string" &&
          h.id === stockSearchId.trim() &&
          typeof h.nse_scrip_code === "string" &&
          h.nse_scrip_code.trim().length > 0
        ) {
          return h.nse_scrip_code.trim().toUpperCase();
        }
      }
      throw new Error(`no groww stock hit for ${stockSearchId}`);
    });
    return value;
  } catch {
    return null;
  }
}

export const GROWW_TICKER_LOOKUP_CAP = MAX_TICKER_LOOKUPS;
