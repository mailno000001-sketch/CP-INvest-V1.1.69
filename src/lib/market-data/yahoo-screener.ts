import { ensureCrumb, yahooCookie, yahooUA } from "./yahoo";
import { httpFetch, logFetchFailure, readBodyBounded } from "./http";
import { db } from "@/lib/db";

const PAGE_SIZE = 250;
const PAGE_CONCURRENCY = 4;
const REQUEST_TIMEOUT = 20_000;
const SCREENER_TTL = 24 * 3600_000;

const SNAPSHOT_SETTING_KEY = "universeSnapshotV1";
const SNAPSHOT_MAX_AGE_MS = 14 * 24 * 3600_000;

export interface YsCompany {

  base: string;

  symbol: string;
  name: string;
  exchange: "NSE" | "BSE";
  sme: boolean;
  price: number | null;
  change: number | null;
  changePct: number | null;
  prevClose: number | null;
  dayHigh: number | null;
  dayLow: number | null;
  volume: number | null;
  marketCapCr: number | null;
  pe: number | null;
  week52High: number | null;
  week52Low: number | null;
  divYieldPct: number | null;
  marketState: string | null;
  time: string | null;
}

interface RawRow {
  symbol?: string;
  shortName?: string;
  longName?: string;
  regularMarketPrice?: number;
  regularMarketChange?: number;
  regularMarketChangePercent?: number;
  regularMarketPreviousClose?: number;
  regularMarketDayHigh?: number;
  regularMarketDayLow?: number;
  regularMarketVolume?: number;
  marketCap?: number;
  trailingPE?: number;
  fiftyTwoWeekHigh?: number;
  fiftyTwoWeekLow?: number;
  trailingAnnualDividendYield?: number;
  marketState?: string;
  regularMarketTime?: number;
}

interface ScreenerResponse {
  finance?: {
    result?: { total?: number; quotes?: RawRow[] }[];
    error?: { code?: string; description?: string };
  };
}

const CRORE = 1e7;
const num = (v: unknown): number | null =>
  typeof v === "number" && Number.isFinite(v) ? v : null;

interface Store {
  at: number;
  companies: YsCompany[];
  inFlight: Promise<YsCompany[]> | null;
}

const g = globalThis as unknown as { __ysScreenerStore?: Store };

function store(): Store {
  if (!g.__ysScreenerStore) g.__ysScreenerStore = { at: 0, companies: [], inFlight: null };
  return g.__ysScreenerStore;
}

export function universeCaptureAt(): number {
  return store().at;
}

interface PersistedSnapshot {
  at: number;
  companies: YsCompany[];
}

async function persistSnapshot(companies: YsCompany[]): Promise<void> {
  try {
    const payload: PersistedSnapshot = { at: Date.now(), companies };
    await db.appSetting.upsert({
      where: { key: SNAPSHOT_SETTING_KEY },
      update: { value: JSON.stringify(payload) },
      create: { key: SNAPSHOT_SETTING_KEY, value: JSON.stringify(payload) },
    });
  } catch (e) {
    console.warn("[yahoo-screener] snapshot persist failed (non-fatal):", (e as Error).message?.slice(0, 120));
  }
}

async function loadPersistedSnapshot(): Promise<PersistedSnapshot | null> {
  try {
    const row = await db.appSetting.findUnique({ where: { key: SNAPSHOT_SETTING_KEY } });
    if (!row?.value) return null;
    const parsed = JSON.parse(row.value) as PersistedSnapshot;
    if (!parsed?.at || !Array.isArray(parsed.companies) || !parsed.companies.length) return null;
    if (Date.now() - parsed.at > SNAPSHOT_MAX_AGE_MS) return null;
    return parsed;
  } catch {
    return null;
  }
}

async function fetchPage(offset: number): Promise<{ total: number; rows: RawRow[] }> {

  const c = await ensureCrumb();
  const doFetch = (crumb: string) =>
    httpFetch(`https://query2.finance.yahoo.com/v1/finance/screener?crumb=${encodeURIComponent(crumb)}&formatted=false&lang=en-IN&region=IN`, {
      method: "POST",
      timeoutMs: REQUEST_TIMEOUT,
      headers: {
        "User-Agent": yahooUA,
        "Content-Type": "application/json",
        Accept: "application/json",
        ...(yahooCookie() ? { Cookie: yahooCookie() } : {}),
        Referer: "https://finance.yahoo.com/",
        Origin: "https://finance.yahoo.com",
      },
      body: JSON.stringify({
        size: PAGE_SIZE,
        offset,
        sortField: "intradaymarketcap",
        sortAsc: false,
        quoteType: "EQUITY",
        query: { operator: "or", operands: [{ operator: "eq", operands: ["region", "in"] }] },
        parse: true,
      }),
    });
  const res = await doFetch(c);
  if (res.status === 401 || res.status === 403) {

    const c2 = await ensureCrumb(true);
    const res2 = await doFetch(c2);
    if (!res2.ok) throw new Error(`screener page HTTP ${res2.status}`);
    const j2 = JSON.parse(await readBodyBounded(res2, REQUEST_TIMEOUT)) as ScreenerResponse;
    const r2 = j2.finance?.result?.[0];
    return { total: r2?.total ?? 0, rows: r2?.quotes ?? [] };
  }
  if (!res.ok) throw new Error(`screener page HTTP ${res.status}`);
  const json = JSON.parse(await readBodyBounded(res, REQUEST_TIMEOUT)) as ScreenerResponse;
  const r = json.finance?.result?.[0];
  if (!r) throw new Error(json.finance?.error?.description ?? "screener empty result");
  return { total: r.total ?? 0, rows: r.quotes ?? [] };
}

function parseRow(raw: RawRow): YsCompany | null {
  const symbol = String(raw.symbol ?? "");
  if (!symbol.endsWith(".NS") && !symbol.endsWith(".BO")) return null;
  const base = symbol.replace(/\.(NS|BO)$/, "");
  if (!base) return null;
  const sme = base.endsWith("-SM");
  const mcap = num(raw.marketCap);
  return {
    base,
    symbol,
    name: String(raw.longName ?? raw.shortName ?? base).trim(),
    exchange: symbol.endsWith(".NS") ? "NSE" : "BSE",
    sme,
    price: num(raw.regularMarketPrice),
    change: num(raw.regularMarketChange),
    changePct: num(raw.regularMarketChangePercent),
    prevClose: num(raw.regularMarketPreviousClose),
    dayHigh: num(raw.regularMarketDayHigh),
    dayLow: num(raw.regularMarketDayLow),
    volume: num(raw.regularMarketVolume),
    marketCapCr: mcap != null ? mcap / CRORE : null,
    pe: num(raw.trailingPE),
    week52High: num(raw.fiftyTwoWeekHigh),
    week52Low: num(raw.fiftyTwoWeekLow),
    divYieldPct: num(raw.trailingAnnualDividendYield) != null ? (num(raw.trailingAnnualDividendYield) as number) * 100 : null,
    marketState: raw.marketState ? String(raw.marketState) : null,
    time: num(raw.regularMarketTime) != null ? new Date((num(raw.regularMarketTime) as number) * 1000).toISOString() : null,
  };
}

function rank(c: YsCompany): number {
  if (!c.sme && c.exchange === "NSE") return 0;
  if (!c.sme && c.exchange === "BSE") return 1;
  return 2;
}

export async function fetchYahooScreenerUniverse(force = false): Promise<YsCompany[]> {
  const s = store();
  if (!force && s.companies.length && Date.now() - s.at < SCREENER_TTL) return s.companies;
  if (s.inFlight) return s.inFlight;

  const run = (async () => {
    let companies: YsCompany[] = [];
    try {
      const first = await fetchPage(0);
      const total = first.total;
      const byBase = new Map<string, YsCompany>();
      for (const raw of first.rows) {
        const c = parseRow(raw);
        if (c) byBase.set(c.base, c);
      }
      const offsets: number[] = [];
      for (let off = PAGE_SIZE; total && off < Math.min(total, 12_000); off += PAGE_SIZE) {
        offsets.push(off);
      }

      let idx = 0;
      const workers = Array.from({ length: Math.min(PAGE_CONCURRENCY, offsets.length) }, async () => {
        while (true) {
          const i = idx++;
          if (i >= offsets.length) break;
          try {
            const { rows } = await fetchPage(offsets[i]);
            for (const raw of rows) {
              const c = parseRow(raw);
              if (!c) continue;
              const prev = byBase.get(c.base);
              if (!prev || rank(c) < rank(prev)) byBase.set(c.base, c);
            }
          } catch (err) {
            logFetchFailure("[yahoo-screener] page failed", (err as Error).message);
          }
        }
      });
      await Promise.all(workers);

      companies = [...byBase.values()].sort((a, b) => (b.marketCapCr ?? -1) - (a.marketCapCr ?? -1));
      s.companies = companies;
      s.at = Date.now();
      console.log(`[yahoo-screener] universe: ${total} instruments → ${companies.length} unique companies`);
      await persistSnapshot(companies);
    } catch (err) {
      logFetchFailure("[yahoo-screener] fetch failed", (err as Error).message);

      if (!s.companies.length) {
        const snap = await loadPersistedSnapshot();
        if (snap) {
          s.companies = snap.companies;
          s.at = snap.at;
          console.warn(
            `[yahoo-screener] Yahoo unreachable — serving the saved universe snapshot (${snap.companies.length} companies, ${Math.round((Date.now() - snap.at) / 3600_000)}h old); prices auto-refresh when Yahoo recovers`,
          );
        }
      }
      if (!s.companies.length) throw err;
    }
    return s.companies.length ? s.companies : companies;
  })();

  s.inFlight = run;
  try {
    return await run;
  } finally {
    s.inFlight = null;
  }
}
