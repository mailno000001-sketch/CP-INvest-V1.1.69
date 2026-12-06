const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/133.0.0.0 Safari/537.36";
const TIMEOUT_MS = 12_000;

import { httpFetch, logFetchFailure, isCooldownState, readBodyBounded } from "./http";
import { markSourceCooling, noteSourceSuccess } from "./fetch-circle";

export interface LiveQuote {
  symbol: string;
  ticker: string;
  exchange: "NSE" | "BSE" | "OTHER";
  name: string;
  price: number | null;
  prevClose: number | null;
  change: number | null;
  changePct: number | null;
  dayHigh: number | null;
  dayLow: number | null;
  volume: number | null;
  marketCapCr: number | null;
  trailingPE: number | null;
  dividendYieldPct: number | null;
  week52High: number | null;
  week52Low: number | null;
  currency: string;
  marketState: string | null;
  lastUpdated: string;

  sourceTier?: "yahoo" | "tradingview" | "google-finance";
}

export interface YahooFundamentals {
  trailingPE: number | null;
  forwardPE: number | null;
  priceToBook: number | null;
  dividendYieldPct: number | null;
  beta: number | null;
  profitMarginsPct: number | null;
  operatingMarginsPct: number | null;
  returnOnEquityPct: number | null;
  returnOnAssetsPct: number | null;
  revenueGrowthPct: number | null;
  earningsGrowthPct: number | null;
  totalCashCr: number | null;
  totalDebtCr: number | null;

  debtToEquity: number | null;
  freeCashflowCr: number | null;
  epsTrailing: number | null;
  epsForward: number | null;
  bookValue: number | null;
  earningsQuarterlyGrowthPct: number | null;
}

export interface YahooAnalyst {
  targetMean: number | null;
  targetHigh: number | null;
  targetLow: number | null;
  targetMedian: number | null;
  recommendation: string | null;
  numberOfAnalysts: number | null;
}

export interface YahooProfile {
  sector: string | null;
  industry: string | null;
  website: string | null;
  description: string | null;
  fullTimeEmployees: number | null;
  country: string | null;
}

export interface YahooBalanceSheetYear {

  year: number;

  currentAssetsCr: number | null;

  currentLiabilitiesCr: number | null;

  inventoryCr: number | null;

  totalAssetsCr: number | null;

  cashCr: number | null;

  goodwillCr: number | null;
}

export interface ChartPoint {
  date: string;
  close: number;

  adjustedClose?: number;

  open?: number | null;
  high?: number | null;
  low?: number | null;
  volume: number | null;
}

export const yahooUA = UA;

export function yahooCookie(): string {
  return session().cookieString;
}

export interface YahooCrumbSession {
  cookieString: string;
  crumb: string;
  crumbAt: number;

  crumbFailedAt: number;
  crumbFailCount: number;

  inFlight?: Promise<string> | null;
}
const yg = globalThis as unknown as { __yahooCrumbSession?: YahooCrumbSession };

export function session(): YahooCrumbSession {
  if (!yg.__yahooCrumbSession) {
    yg.__yahooCrumbSession = { cookieString: "", crumb: "", crumbAt: 0, crumbFailedAt: 0, crumbFailCount: 0, inFlight: null };
  }
  return yg.__yahooCrumbSession;
}

const CRUMB_FAIL_BACKOFF_MS = 3 * 60_000;

const CRUMB_FORCE_FAIL_COOLDOWN_MS = 30_000;

const CRUMB_BACKOFF_MAX_MS = 15 * 60_000;

const CRUMB_BACKOFF_FACTOR = 1.6;

export function crumbBackoffMs(failCount: number): number {
  if (failCount <= 0) return 0;
  const grown = CRUMB_FAIL_BACKOFF_MS * Math.pow(CRUMB_BACKOFF_FACTOR, Math.min(failCount - 1, 20));
  return Math.min(grown, CRUMB_BACKOFF_MAX_MS);
}

export function crumbCooldownLeftMs(): number {
  const s = session();
  if (!s.crumbFailedAt || s.crumbFailCount <= 0) return 0;
  const cooldown = crumbBackoffMs(s.crumbFailCount) || CRUMB_FAIL_BACKOFF_MS;
  return Math.max(0, cooldown - (Date.now() - s.crumbFailedAt));
}

export async function fetchTextWithTimeout(url: string, accept = "text/html,application/json,*/*"): Promise<string> {
  const res = await fetchWithTimeout(url, { headers: { Accept: accept }, cache: "no-store" });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return await readBodyBounded(res, TIMEOUT_MS);
}

async function jsonBounded(res: Response): Promise<unknown> {
  return JSON.parse(await readBodyBounded(res, TIMEOUT_MS)) as unknown;
}

export async function fetchWithTimeout(url: string, init: RequestInit = {}): Promise<Response> {

  return httpFetch(url, { ...init, timeoutMs: TIMEOUT_MS });
}

export function parseSetCookies(res: Response): string[] {

  const out: string[] = [];
  res.headers.forEach((_v, k) => {
    if (k.toLowerCase() === "set-cookie") {
      const raw = res.headers.get(k);
      if (raw) {
        for (const part of raw.split(/(?<=[;,])\s*(?=[^;]+=)/)) {
          const pair = part.split(";")[0];
          if (pair && pair.includes("=")) out.push(pair.trim());
        }
      }
    }
  });

  const anyRes = res as Response & { getSetCookie?: () => string[] };
  if (typeof anyRes.getSetCookie === "function") {
    for (const c of anyRes.getSetCookie()) {
      const pair = c.split(";")[0];
      if (pair && pair.includes("=")) out.push(pair.trim());
    }
  }
  return [...new Set(out)];
}

export async function ensureCrumb(force = false): Promise<string> {
  const s = session();
  if (!force && s.crumb && Date.now() - s.crumbAt < 55 * 60_000) return s.crumb;
  if (s.inFlight) return s.inFlight;
  s.inFlight = (async () => {

    if (s.crumbFailedAt) {
      const since = Date.now() - s.crumbFailedAt;
      const cooldown = force
        ? Math.min(CRUMB_FORCE_FAIL_COOLDOWN_MS, crumbBackoffMs(s.crumbFailCount) || CRUMB_FORCE_FAIL_COOLDOWN_MS)
        : crumbBackoffMs(s.crumbFailCount) || CRUMB_FAIL_BACKOFF_MS;
      if (since < cooldown) {
        throw new Error(
          `Yahoo is cooling down after failures (retry ready in ~${Math.ceil((cooldown - since) / 60_000)} min)`,
        );
      }
    }

    let cookies: string[] = [];
    try {
      const res = await fetchWithTimeout("https://fc.yahoo.com", { redirect: "manual" });
      cookies = parseSetCookies(res);
    } catch {
    }
    if (!cookies.length) {
      try {
        const res = await fetchWithTimeout("https://finance.yahoo.com", { redirect: "manual" });
        cookies = parseSetCookies(res);
      } catch {
      }
    }
    s.cookieString = cookies.join("; ");

    const res = await httpFetch("https://query1.finance.yahoo.com/v1/test/getcrumb", {
      headers: s.cookieString ? { Cookie: s.cookieString } : {},
      noCircuit: true,
    });
    if (res.status !== 200) {
      s.crumbFailedAt = Date.now();
      s.crumbFailCount += 1;
      markSourceCooling("yahoo-crumb", crumbBackoffMs(s.crumbFailCount), `crumb HTTP ${res.status}`);
      throw new Error(`Yahoo crumb fetch failed (HTTP ${res.status}${res.status === 429 ? " — rate-limited" : ""})`);
    }
    const text = (await readBodyBounded(res, TIMEOUT_MS)).trim();
    if (!text || text.length > 40 || text.startsWith("<")) {
      s.crumbFailedAt = Date.now();
      s.crumbFailCount += 1;
      markSourceCooling("yahoo-crumb", crumbBackoffMs(s.crumbFailCount), "crumb malformed");
      throw new Error("Yahoo crumb fetch failed (malformed response)");
    }
    s.crumb = text;
    s.crumbAt = Date.now();
    s.crumbFailedAt = 0;
    s.crumbFailCount = 0;
    noteSourceSuccess("yahoo-crumb");
    return s.crumb;
  })();
  try {
    return await s.inFlight;
  } finally {
    s.inFlight = null;
  }
}

const toNum = (v: unknown): number | null => {
  if (v == null) return null;
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  return null;
};

const fmtToNum = (v: { fmt?: string; raw?: number } | undefined): number | null => {
  if (!v) return null;
  if (typeof v.raw === "number") return Number.isFinite(v.raw) ? v.raw : null;
  if (typeof v.fmt === "string") {
    const t = v.fmt.replace(/[%,₹]/g, "").replace(/,/g, "");
    const n = Number(t);
    return Number.isFinite(n) ? n : null;
  }
  return null;
};

export const fmtYieldPct = (v: { fmt?: string; raw?: number } | undefined): number | null => {
  if (typeof v?.raw === "number") return Number.isFinite(v.raw) ? v.raw * 100 : null;
  return fmtToNum(v);
};

export const deRatio = (v?: { raw?: number }): number | null =>
  v?.raw != null && Number.isFinite(v.raw) ? v.raw / 100 : null;

export function exchangeOf(symbol: string): "NSE" | "BSE" | "OTHER" {
  if (symbol.endsWith(".NS")) return "NSE";
  if (symbol.endsWith(".BO")) return "BSE";
  return "OTHER";
}

const CRORE = 1e7;

function normalizeQuote(q: Record<string, unknown>): LiveQuote {
  const symbol = String(q.symbol ?? "");
  return {
    symbol,
    ticker: symbol.replace(/\.(NS|BO)$/, ""),
    exchange: exchangeOf(symbol),
    name: String(q.longName ?? q.shortName ?? q.symbol ?? symbol),
    price: toNum(q.regularMarketPrice),
    prevClose: toNum(q.regularMarketPreviousClose),
    change: toNum(q.regularMarketChange),
    changePct: toNum(q.regularMarketChangePercent),
    dayHigh: toNum(q.regularMarketDayHigh),
    dayLow: toNum(q.regularMarketDayLow),
    volume: toNum(q.regularMarketVolume),
    marketCapCr: toNum(q.marketCap) != null ? (toNum(q.marketCap) as number) / CRORE : null,
    trailingPE: toNum(q.trailingPE),
    dividendYieldPct: toNum(q.trailingAnnualDividendYield) != null
      ? (toNum(q.trailingAnnualDividendYield) as number) * 100
      : null,
    week52High: toNum(q.fiftyTwoWeekHigh),
    week52Low: toNum(q.fiftyTwoWeekLow),
    currency: String(q.currency ?? "INR"),
    marketState: q.marketState ? String(q.marketState) : null,
    lastUpdated: new Date(toNum(q.regularMarketTime) ? (toNum(q.regularMarketTime) as number) * 1000 : Date.now()).toISOString(),
    sourceTier: "yahoo",
  };
}

const yqg = globalThis as unknown as { __yahooQuoteOutageLogAt?: number; __yahooQuoteCooldownLogAt?: number };
function logQuoteOutageCapped(msg: string): void {
  const now = Date.now();
  if (isCooldownState(msg)) {
    if (yqg.__yahooQuoteCooldownLogAt && now - yqg.__yahooQuoteCooldownLogAt < 15 * 60_000) return;
    yqg.__yahooQuoteCooldownLogAt = now;
    console.warn("[yahoo] quotes chunk skipped (cooldown — normal rate-limit state):", msg);
    return;
  }
  yqg.__yahooQuoteCooldownLogAt = now;
  if (yqg.__yahooQuoteOutageLogAt && now - yqg.__yahooQuoteOutageLogAt < 60_000) return;
  yqg.__yahooQuoteOutageLogAt = now;
  console.error("[yahoo] quotes chunk skipped:", msg);
}

export async function getQuotes(symbols: string[]): Promise<LiveQuote[]> {
  const clean = [...new Set(symbols.filter(Boolean))];
  if (!clean.length) return [];
  const out: LiveQuote[] = [];
  const chunks: string[][] = [];
  for (let i = 0; i < clean.length; i += 80) chunks.push(clean.slice(i, i + 80));

  let idx = 0;
  const workers = Array.from({ length: Math.min(6, chunks.length) }, async () => {
    while (true) {
      const i = idx++;
      if (i >= chunks.length) break;
      const chunk = chunks[i];
      const params = chunk.map((s) => encodeURIComponent(s)).join(",");
      let attempt = 0;
      while (true) {
        attempt++;
        try {

          const c = await ensureCrumb(attempt > 1);
          const res = await fetchWithTimeout(
            `https://query1.finance.yahoo.com/v7/finance/quote?symbols=${params}&crumb=${encodeURIComponent(c)}`,
            { headers: { Cookie: session().cookieString, Referer: "https://finance.yahoo.com/" } },
          );
          if (res.status === 401 || res.status === 403) {
            if (attempt < 3) {

              await new Promise((r) => setTimeout(r, 300 * attempt));
              await ensureCrumb(true);
              continue;
            }
            logFetchFailure("[yahoo] quotes chunk dropped", `HTTP ${res.status} from quote after ${attempt} crumb refresh attempt(s) — ${chunk.length} symbol(s) served by a lower tier or left stale`);
            break;
          }
          const json = (await jsonBounded(res)) as {
            quoteResponse?: { result?: Record<string, unknown>[]; error?: unknown };
          };
          const result = json.quoteResponse?.result ?? [];
          out.push(...result.map(normalizeQuote));
          break;
        } catch (err) {
          const msg = (err as Error).message ?? "";
          if (/cooling down/.test(msg)) {
            logQuoteOutageCapped(msg);
            break;
          }
          if (attempt >= 3) {
            logFetchFailure("[yahoo] quotes chunk failed", msg);
            break;
          }

          await new Promise((r) => setTimeout(r, 300 * attempt));
        }
      }
    }
  });
  await Promise.all(workers);
  return out;
}

export function extractBalanceSheet(moduleValue: unknown): YahooBalanceSheetYear[] {
  if (moduleValue == null || typeof moduleValue !== "object") return [];
  const statements = (moduleValue as { balanceSheetStatements?: unknown }).balanceSheetStatements;
  if (!Array.isArray(statements)) return [];
  const out: YahooBalanceSheetYear[] = [];
  for (const st of statements) {
    if (st == null || typeof st !== "object") continue;
    const s = st as Record<string, unknown>;

    const endDate = s.endDate as { fmt?: string } | undefined;
    const yearMatch = typeof endDate?.fmt === "string" ? endDate.fmt.match(/(\d{4})/) : null;
    if (!yearMatch) continue;
    const year = Number(yearMatch[1]);
    if (!Number.isInteger(year) || year < 1900 || year > 2100) continue;
    const cr = (field: string): number | null => {
      const v = fmtToNum(s[field] as { fmt?: string; raw?: number } | undefined);
      return v != null ? v / CRORE : null;
    };
    out.push({
      year,
      currentAssetsCr: cr("totalCurrentAssets"),
      currentLiabilitiesCr: cr("totalCurrentLiabilities"),
      inventoryCr: cr("inventory"),
      totalAssetsCr: cr("totalAssets"),

      cashCr: cr("cash"),
      goodwillCr: cr("goodwill"),
    });
  }

  const byYear = new Map<number, YahooBalanceSheetYear>();
  for (const row of out) byYear.set(row.year, row);
  return [...byYear.values()].sort((a, b) => b.year - a.year);
}

const BALANCE_SHEET_TS_TYPES = [
  "annualCurrentAssets",
  "annualCurrentLiabilities",
  "annualInventory",
  "annualTotalAssets",
  "annualCashAndCashEquivalents",
  "annualGoodwill",
] as const;

const TS_TYPE_FIELD: Record<string, keyof Omit<YahooBalanceSheetYear, "year">> = {
  annualCurrentAssets: "currentAssetsCr",
  annualCurrentLiabilities: "currentLiabilitiesCr",
  annualInventory: "inventoryCr",
  annualTotalAssets: "totalAssetsCr",
  annualCashAndCashEquivalents: "cashCr",
  annualGoodwill: "goodwillCr",
};

export function extractBalanceSheetTimeseries(json: unknown): YahooBalanceSheetYear[] {
  if (json == null || typeof json !== "object") return [];
  const result = (json as { timeseries?: { result?: unknown } }).timeseries?.result;
  if (result == null) return [];

  let fundamentals: { type: unknown; data: unknown[] }[] = [];
  if (Array.isArray(result)) {
    fundamentals = result.flatMap((r) => {
      if (r == null || typeof r !== "object") return [];
      const rec = r as Record<string, unknown>;
      const type = typeof rec.type === "string" ? rec.type : null;

      const series = type ? rec[type] : rec.financialFundamentals;
      const data = Array.isArray(series) ? series : Array.isArray(rec.data) ? rec.data : null;
      return data ? [{ type, data }] : [];
    });
  } else if (typeof result === "object") {
    const ff = (result as Record<string, unknown>).financialFundamentals;
    if (Array.isArray(ff)) {
      fundamentals = ff.map((r) => {
        const rec = (r ?? {}) as Record<string, unknown>;
        return { type: rec.type, data: Array.isArray(rec.data) ? rec.data : [] };
      });
    }
  }

  const byYear = new Map<number, YahooBalanceSheetYear>();
  for (const { type, data } of fundamentals) {
    if (typeof type !== "string" || TS_TYPE_FIELD[type] == null) continue;
    if (!Array.isArray(data)) continue;
    for (const d of data) {
      if (d == null || typeof d !== "object") continue;
      const point = d as {
        asOfDate?: string;
        periodType?: string;
        currencyCode?: string;
        reportedValue?: { raw?: number };
      };

      if (point.periodType != null && point.periodType !== "12M") continue;

      if (point.currencyCode != null && point.currencyCode !== "INR") continue;
      const yearMatch = typeof point.asOfDate === "string" ? point.asOfDate.match(/(\d{4})/) : null;
      if (!yearMatch) continue;
      const year = Number(yearMatch[1]);
      if (!Number.isInteger(year) || year < 1900 || year > 2100) continue;
      const raw = point.reportedValue?.raw;
      const value = typeof raw === "number" && Number.isFinite(raw) ? raw / CRORE : null;
      const row =
        byYear.get(year) ??
        ({
          year,
          currentAssetsCr: null,
          currentLiabilitiesCr: null,
          inventoryCr: null,
          totalAssetsCr: null,
          cashCr: null,
          goodwillCr: null,
        } as YahooBalanceSheetYear);
      if (value != null) row[TS_TYPE_FIELD[type]] = value;
      byYear.set(year, row);
    }
  }
  return [...byYear.values()].sort((a, b) => b.year - a.year);
}

export async function getBalanceSheet(symbol: string): Promise<YahooBalanceSheetYear[]> {
  const now = Math.floor(Date.now() / 1000);

  const { HISTORY_CAP_YEARS } = await import("./history-cap");
  const period1 = now - HISTORY_CAP_YEARS * 365.25 * 24 * 60 * 60;
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      const c = await ensureCrumb(attempt > 1);
      const res = await fetchWithTimeout(
        `https://query2.finance.yahoo.com/ws/fundamentals-timeseries/v2/finance/timeseries/${encodeURIComponent(symbol)}` +
          `?symbol=${encodeURIComponent(symbol)}&type=${BALANCE_SHEET_TS_TYPES.join(",")}` +
          `&period1=${period1}&period2=${now}&merge=false&diff=true&lang=en-US&region=US&crumb=${encodeURIComponent(c)}`,
        { headers: { Cookie: session().cookieString, Referer: "https://finance.yahoo.com/" } },
      );
      if (res.status === 401 || res.status === 403) {
        await ensureCrumb(true);
        continue;
      }
      if (!res.ok) return [];
      return extractBalanceSheetTimeseries((await jsonBounded(res)) as Parameters<typeof extractBalanceSheetTimeseries>[0]);
    } catch {
      if (attempt >= 2) return [];
    }
  }
  return [];
}

export async function getQuoteSummary(symbol: string): Promise<{
  fundamentals: YahooFundamentals;
  analyst: YahooAnalyst;
  profile: YahooProfile;
  quote: LiveQuote | null;

  balanceSheet: YahooBalanceSheetYear[];
}> {

  const modules = [
    "price",
    "summaryDetail",
    "defaultKeyStatistics",
    "financialData",
    "assetProfile",
    "calendarEvents",
    "balanceSheetHistory",
  ];
  let attempt = 0;
  while (true) {
    attempt++;
    try {

      const c = await ensureCrumb(attempt > 1);
      const res = await fetchWithTimeout(
        `https://query1.finance.yahoo.com/v10/finance/quoteSummary/${encodeURIComponent(symbol)}?modules=${modules.join(",")}&crumb=${encodeURIComponent(c)}`,
        { headers: { Cookie: session().cookieString, Referer: "https://finance.yahoo.com/" } },
      );
      if (res.status === 401 || res.status === 403) {
        if (attempt < 3) {
          await ensureCrumb(true);
          continue;
        }
        throw new Error("Yahoo quoteSummary unauthorized");
      }
      const json = (await jsonBounded(res)) as {
        quoteSummary?: { result?: Record<string, Record<string, unknown>>[]; error?: unknown };
      };
      const r = json.quoteSummary?.result?.[0];
      if (!r) throw new Error("Yahoo quoteSummary empty");
      const sd = (r.summaryDetail ?? {}) as Record<string, { fmt?: string; raw?: number }>;
      const dk = (r.defaultKeyStatistics ?? {}) as Record<string, { fmt?: string; raw?: number }>;
      const fd = (r.financialData ?? {}) as Record<string, { fmt?: string; raw?: number }>;
      const ap = (r.assetProfile ?? {}) as Record<string, unknown>;
      const pr = (r.price ?? {}) as Record<string, unknown>;

      let balanceSheet = extractBalanceSheet(r.balanceSheetHistory);
      const moduleHasAmounts = balanceSheet.some(
        (b) =>
          b.currentAssetsCr != null ||
          b.currentLiabilitiesCr != null ||
          b.inventoryCr != null ||
          b.totalAssetsCr != null ||
          b.cashCr != null ||
          b.goodwillCr != null,
      );
      if (!moduleHasAmounts) {
        const fromTimeseries = await getBalanceSheet(symbol).catch(() => []);
        if (fromTimeseries.length) balanceSheet = fromTimeseries;
      }

      return {
        fundamentals: {
          trailingPE: fmtToNum(sd.trailingPE),
          forwardPE: fmtToNum(sd.forwardPE),
          priceToBook: fmtToNum(dk.priceToBook),
          dividendYieldPct: fmtYieldPct(sd.dividendYield),
          beta: fmtToNum(dk.beta),
          profitMarginsPct: fmtToNum(fd.profitMargins) != null ? (fmtToNum(fd.profitMargins) as number) * 100 : null,
          operatingMarginsPct: fmtToNum(fd.operatingMargins) != null ? (fmtToNum(fd.operatingMargins) as number) * 100 : null,
          returnOnEquityPct: fmtToNum(fd.returnOnEquity) != null ? (fmtToNum(fd.returnOnEquity) as number) * 100 : null,
          returnOnAssetsPct: fmtToNum(fd.returnOnAssets) != null ? (fmtToNum(fd.returnOnAssets) as number) * 100 : null,
          revenueGrowthPct: fmtToNum(fd.revenueGrowth) != null ? (fmtToNum(fd.revenueGrowth) as number) * 100 : null,
          earningsGrowthPct: fmtToNum(fd.earningsGrowth) != null ? (fmtToNum(fd.earningsGrowth) as number) * 100 : null,
          totalCashCr: fmtToNum(fd.totalCash) != null ? (fmtToNum(fd.totalCash) as number) / CRORE : null,
          totalDebtCr: fmtToNum(fd.totalDebt) != null ? (fmtToNum(fd.totalDebt) as number) / CRORE : null,
          debtToEquity: deRatio(fd.debtToEquity),
          freeCashflowCr: fmtToNum(fd.freeCashflow) != null ? (fmtToNum(fd.freeCashflow) as number) / CRORE : null,
          epsTrailing: fmtToNum(dk.trailingEps),
          epsForward: fmtToNum(dk.forwardEps),
          bookValue: fmtToNum(dk.bookValue),
          earningsQuarterlyGrowthPct: fmtToNum(dk.earningsQuarterlyGrowth) != null ? (fmtToNum(dk.earningsQuarterlyGrowth) as number) * 100 : null,
        },
        analyst: {
          targetMean: fmtToNum(fd.targetMeanPrice),
          targetHigh: fmtToNum(fd.targetHighPrice),
          targetLow: fmtToNum(fd.targetLowPrice),
          targetMedian: fmtToNum(fd.targetMedianPrice),
          recommendation: fd.recommendationKey ? String(fd.recommendationKey) : null,
          numberOfAnalysts: fmtToNum(fd.numberOfAnalystOpinions),
        },
        profile: {
          sector: ap.sector ? String(ap.sector) : null,
          industry: ap.industry ? String(ap.industry) : null,
          website: ap.website ? String(ap.website) : null,
          description: ap.longBusinessSummary ? String(ap.longBusinessSummary) : null,
          fullTimeEmployees: toNum(ap.fullTimeEmployees),
          country: ap.country ? String(ap.country) : null,
        },
        quote: Object.keys(pr).length ? normalizeQuote(pr) : null,
        balanceSheet,
      };
    } catch (err) {
      if (attempt >= 3) throw err;
    }
  }
}

export interface YahooSearchHit {
  symbol: string;
  name: string;
  exchange: string;
  type: string;
}

export async function searchSymbols(query: string, limit = 12): Promise<YahooSearchHit[]> {
  const q = query.trim();
  if (!q) return [];
  try {

    const [ns, bo] = await Promise.all([
      fetchWithTimeout(
        `https://query2.finance.yahoo.com/v1/finance/search?q=${encodeURIComponent(q)}&quotesCount=${limit}&newsCount=0`,
      ).then((r) => jsonBounded(r) as Promise<{ quotes?: Record<string, unknown>[] }>),
      fetchWithTimeout(
        `https://query2.finance.yahoo.com/v1/finance/search?q=${encodeURIComponent(q + " india")}&quotesCount=${limit}&newsCount=0`,
      ).then((r) => jsonBounded(r) as Promise<{ quotes?: Record<string, unknown>[] }>),
    ]);
    const seen = new Set<string>();
    const hits: YahooSearchHit[] = [];
    for (const q of [...(ns.quotes ?? []), ...(bo.quotes ?? [])]) {
      const sym = String(q.symbol ?? "");
      const exch = String(q.exchange ?? "");
      if (!/\.(NS|BO)$/.test(sym)) continue;
      if (!["NSI", "NSE", "BSE", "CAL", "BOI"].includes(exch)) continue;
      if (seen.has(sym)) continue;
      seen.add(sym);
      hits.push({
        symbol: sym,
        name: String(q.longname ?? q.shortname ?? sym),
        exchange: exch === "NSI" || exch === "NSE" ? "NSE" : "BSE",
        type: String(q.quoteType ?? "EQUITY"),
      });
    }
    return hits.slice(0, limit);
  } catch (err) {
    logFetchFailure("[yahoo] search failed", (err as Error).message);
    return [];
  }
}

interface ChartIndicators {
  quote?: { open?: (number | null)[]; high?: (number | null)[]; low?: (number | null)[]; close?: (number | null)[]; volume?: (number | null)[] }[];
  adjclose?: { adjclose?: (number | null)[] }[];
}

export function parseChartPoints(timestamp: number[], indicators: ChartIndicators | undefined): ChartPoint[] {
  const q = indicators?.quote?.[0];
  const closes = q?.close ?? [];
  const volumes = q?.volume ?? [];
  const adjusted = indicators?.adjclose?.[0]?.adjclose ?? [];

  const opens = q?.open;
  const highs = q?.high;
  const lows = q?.low;
  const ohlcSlot = (arr: (number | null)[] | undefined, i: number): number | null | undefined => {
    if (arr == null) return undefined;
    const v = arr[i];
    return typeof v === "number" && Number.isFinite(v) && v > 0 ? v : null;
  };
  const pts: ChartPoint[] = [];
  for (let i = 0; i < timestamp.length; i++) {
    const close = closes[i];
    if (close == null) continue;
    const adj = adjusted[i];
    const o = ohlcSlot(opens, i);
    const h = ohlcSlot(highs, i);
    const l = ohlcSlot(lows, i);
    pts.push({
      date: new Date(timestamp[i] * 1000).toISOString(),
      close,
      adjustedClose: typeof adj === "number" && Number.isFinite(adj) && adj > 0 ? adj : close,
      ...(opens != null ? { open: o } : {}),
      ...(highs != null ? { high: h } : {}),
      ...(lows != null ? { low: l } : {}),
      volume: volumes[i] ?? null,
    });
  }
  return pts;
}

export async function getChartQuote(symbol: string): Promise<LiveQuote | null> {
  const clean = symbol.trim().toUpperCase();
  if (!clean) return null;
  try {
    const res = await fetchWithTimeout(
      `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(clean)}?range=1d&interval=1d`,
      { headers: { Referer: "https://finance.yahoo.com/" } },
    );
    if (!res.ok) return null;
    const json = (await jsonBounded(res)) as {
      chart?: { result?: { meta?: Record<string, unknown> }[] };
    };
    const meta = json.chart?.result?.[0]?.meta;
    if (!meta) return null;
    const toNum = (v: unknown): number | null => {
      const n = Number(v);
      return Number.isFinite(n) && n > 0 ? n : null;
    };
    const price = toNum(meta.regularMarketPrice);
    if (price == null) return null;
    const ticker = clean.replace(/\.(NS|BO)$/i, "");
    const exchange: LiveQuote["exchange"] = clean.endsWith(".BO") ? "BSE" : clean.endsWith(".NS") ? "NSE" : "OTHER";
    const prevClose = toNum(meta.chartPreviousClose) ?? toNum(meta.previousClose);
    const change = prevClose != null ? price - prevClose : null;
    return {
      symbol: clean,
      ticker,
      exchange,
      name: typeof meta.longName === "string" && meta.longName ? meta.longName : ticker,
      price,
      prevClose,
      change,
      changePct: change != null && prevClose ? (change / prevClose) * 100 : null,
      dayHigh: toNum(meta.regularMarketDayHigh),
      dayLow: toNum(meta.regularMarketDayLow),
      volume: toNum(meta.regularMarketVolume),
      marketCapCr: null,
      trailingPE: null,
      dividendYieldPct: null,
      week52High: toNum(meta.fiftyTwoWeekHigh),
      week52Low: toNum(meta.fiftyTwoWeekLow),
      currency: typeof meta.currency === "string" ? meta.currency : "INR",
      marketState: typeof meta.marketState === "string" ? meta.marketState : null,
      lastUpdated: new Date(toNum(meta.regularMarketTime) ? (toNum(meta.regularMarketTime) as number) * 1000 : Date.now()).toISOString(),
      sourceTier: "yahoo",
    };
  } catch {
    return null;
  }
}

export interface ChartWithMeta {
  points: ChartPoint[];
  firstTradeYear: number | null;
}

function firstTradeYearFromMeta(meta: Record<string, unknown> | undefined): number | null {
  if (meta == null) return null;
  const raw = Number(meta.firstTradeDate);
  if (!Number.isFinite(raw) || raw <= 0) return null;
  const ms = raw > 1e12 ? raw : raw * 1000;
  const year = new Date(ms).getUTCFullYear();
  if (year < 1990 || year > 2100) return null;
  return year;
}

export async function getChartWithMeta(
  symbol: string,
  range: "1mo" | "3mo" | "6mo" | "1y" | "2y" | "5y" | "10y" | "max" = "1y",
  interval: "1d" | "1wk" | "1mo" = "1d",
): Promise<ChartWithMeta> {
  const res = await fetchWithTimeout(
    `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?range=${range}&interval=${interval}`,
  );

  if (!res.ok) return { points: [], firstTradeYear: null };
  const json = (await jsonBounded(res)) as {
    chart?: { result?: { timestamp?: number[]; indicators?: ChartIndicators; meta?: Record<string, unknown> }[] };
  };
  const r = json.chart?.result?.[0];
  if (!r?.timestamp) return { points: [], firstTradeYear: null };
  return {
    points: parseChartPoints(r.timestamp, r.indicators),
    firstTradeYear: firstTradeYearFromMeta(r.meta),
  };
}

export async function getChart(
  symbol: string,
  range: "1mo" | "3mo" | "6mo" | "1y" | "2y" | "5y" | "10y" | "max" = "1y",
  interval: "1d" | "1wk" | "1mo" = "1d",
): Promise<ChartPoint[]> {
  return (await getChartWithMeta(symbol, range, interval)).points;
}

export interface ChartDividend {

  dateKey: string;

  amount: number;
}

export interface ChartWithDividends {
  points: ChartPoint[];
  dividends: ChartDividend[];
}

function istDateKeyFromEpochSec(sec: number): string | null {
  const d = new Date(sec * 1000 + (5 * 60 + 30) * 60 * 1000);
  const y = d.getUTCFullYear();
  if (y < 1990 || y > 2100) return null;
  const m = String(d.getUTCMonth() + 1).padStart(2, "0");
  const day = String(d.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

export function parseChartDividendEvents(events: unknown): ChartDividend[] {
  if (!events || typeof events !== "object" || Array.isArray(events)) return [];
  const out: ChartDividend[] = [];
  for (const raw of Object.values(events as Record<string, unknown>)) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) continue;
    const e = raw as { date?: unknown; amount?: unknown };
    const dateSec = Number(e.date);
    const amount = Number(e.amount);
    if (!Number.isFinite(dateSec) || !Number.isFinite(amount) || amount <= 0) continue;
    const dateKey = istDateKeyFromEpochSec(dateSec);
    if (!dateKey) continue;
    out.push({ dateKey, amount });
  }
  return out;
}

export async function getChartWithDividends(
  symbol: string,
  range: "1mo" | "3mo" | "6mo" | "1y" | "2y" | "5y" | "10y" | "max" = "1y",
  interval: "1d" | "1wk" | "1mo" = "1d",
): Promise<ChartWithDividends> {
  const res = await fetchWithTimeout(
    `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?range=${range}&interval=${interval}&events=div`,
  );

  if (!res.ok) throw new Error(`Yahoo chart refused (HTTP ${res.status}) on the events=div leg for ${symbol}`);
  const json = (await jsonBounded(res)) as {
    chart?: {
      result?: {
        timestamp?: number[];
        indicators?: ChartIndicators;
        events?: { dividends?: unknown };
      }[];
    };
  };
  const r = json.chart?.result?.[0];
  if (!r?.timestamp) return { points: [], dividends: [] };

  const pts = parseChartPoints(r.timestamp, r.indicators);

  let dividends: ChartDividend[] = [];
  try {
    dividends = parseChartDividendEvents(r.events?.dividends);
  } catch {
    dividends = [];
  }
  return { points: pts, dividends };
}

export async function getChartPeriod(
  symbol: string,
  period1Sec: number,
  interval: "1d" | "1wk" | "1mo" = "1d",
  period2Sec?: number,
): Promise<ChartPoint[]> {
  const p2 = period2Sec != null && Number.isFinite(period2Sec) ? `&period2=${Math.round(period2Sec)}` : "";
  const res = await fetchWithTimeout(
    `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?period1=${Math.round(period1Sec)}${p2}&interval=${interval}`,
  );

  if (!res.ok) return [];
  const json = (await jsonBounded(res)) as {
    chart?: { result?: { timestamp?: number[]; indicators?: ChartIndicators }[] };
  };
  const r = json.chart?.result?.[0];
  if (!r?.timestamp) return [];
  return parseChartPoints(r.timestamp, r.indicators);
}
