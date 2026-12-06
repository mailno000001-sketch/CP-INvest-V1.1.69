import { Prisma } from "@prisma/client";
import { db } from "../db";
import { logFetchFailure } from "./http";
import { UNIVERSE_PART1 } from "./universe-part1";
import { UNIVERSE_PART2 } from "./universe-part2";
import { UNIVERSE_PART3 } from "./universe-part3";
import {
  fetchTickertapeUniverse,
  fetchTickertapeQuotes,
  searchTickertape,
  type TTQuote,
} from "./tickertape";
import { getQuotes, type LiveQuote } from "./yahoo";
import { fetchYahooScreenerUniverse } from "./yahoo-screener";
import { kiteDormantStocks } from "./kite";
import { TTL } from "./cache";

interface CuratedEntry {
  ticker: string;
  name: string;
  sector: string;
  cap: "LARGE" | "MID" | "SMALL";
}

export interface UniverseEntry {
  ticker: string;
  name: string;
  sector: string;
  cap: "LARGE" | "MID" | "SMALL" | null;
  type: "stock" | "etf";
  sid: string;
  isin: string | null;

  sme?: boolean;

  noFeed?: boolean;

  bseCode?: string;
}

export interface UniverseRow extends UniverseEntry {
  yahooSymbol: string | null;
  exchange: "NSE" | "BSE" | null;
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
  lastUpdated: string | null;
}

interface YahooEnrich {
  yahooSymbol: string;
  exchange: "NSE" | "BSE";
  price: number | null;
  changePct: number | null;
  prevClose: number | null;
  dayHigh: number | null;
  dayLow: number | null;
  marketCapCr: number | null;
  pe: number | null;
  week52High: number | null;
  week52Low: number | null;
  divYieldPct: number | null;
  volume: number | null;
  marketState: string | null;
  lastUpdated: string | null;
  resolvedAt: number;
}

export interface UniverseSyncStatus {
  universeTotal: number;
  stocks: number;
  etfs: number;
  quotesLive: number;
  quotesAt: string | null;
  yahooResolved: number;
  yahooPhase: "idle" | "ns" | "bo" | "sm" | "rescue" | "refresh" | "done";
  yahooProgress: { done: number; total: number };
  yahooInFlight: boolean;
  lastYahooAt: string | null;
  sectorsClassified: number;
  sectorInFlight: boolean;
  extendedMerging: boolean;
  extendedAt: string | null;
  liveQuoted: number;
  dormantListed: number;
  smeCount: number;
  lastError: string | null;
}

interface Store {
  entries: UniverseEntry[];
  byTicker: Map<string, UniverseEntry>;
  ttQuotes: Map<string, TTQuote>;
  ttQuotesAt: number;
  ttInFlight: Promise<void> | null;
  yahoo: Map<string, YahooEnrich>;
  lastYahooSyncAt: number;
  yahooInFlight: Promise<number> | null;
  yahooPhase: UniverseSyncStatus["yahooPhase"];
  yahooProgress: { done: number; total: number };
  sectorInFlight: Promise<number> | null;
  sectorsEnriched: number;
  lastSectorKickAt: number;
  universeAt: number;
  universeLoading: Promise<void> | null;
  extendedAt: number;
  extendedLoading: Promise<void> | null;
  lastError: string | null;

  intervalsArmed: boolean;
}

const g = globalThis as unknown as { __liveUniverseStore?: Store };

function store(): Store {
  if (!g.__liveUniverseStore) {
    g.__liveUniverseStore = {
      entries: [],
      byTicker: new Map(),
      ttQuotes: new Map(),
      ttQuotesAt: 0,
      ttInFlight: null,
      yahoo: new Map(),
      lastYahooSyncAt: 0,
      yahooInFlight: null,
      yahooPhase: "idle",
      yahooProgress: { done: 0, total: 0 },
      sectorInFlight: null,
      sectorsEnriched: 0,
      lastSectorKickAt: 0,
      universeAt: 0,
      universeLoading: null,
      extendedAt: 0,
      extendedLoading: null,
      lastError: null,
      intervalsArmed: false,
    };
  }
  return g.__liveUniverseStore;
}

const CURATED: CuratedEntry[] = [...UNIVERSE_PART1, ...UNIVERSE_PART2, ...UNIVERSE_PART3];

export const UNIVERSE_BY_TICKER: Map<string, UniverseEntry> = store().byTicker;

const UNIVERSE_TTL_MS = 12 * 3600_000;

export async function ensureUniverse(options?: { localOnly?: boolean; force?: boolean }): Promise<void> {
  const s = store();
  if (!options?.force && s.entries.length && Date.now() - s.universeAt < UNIVERSE_TTL_MS) return;
  if (s.universeLoading) return s.universeLoading;

  const load = (async () => {
    try {
      const [ttSecs, dbRows] = await Promise.all([
        options?.localOnly
          ? Promise.resolve([] as Awaited<ReturnType<typeof fetchTickertapeUniverse>>)
          : fetchTickertapeUniverse().catch(() => [] as Awaited<ReturnType<typeof fetchTickertapeUniverse>>),
        (async () => {
          try {
            return await db.liveStock.findMany();
          } catch {
            return [] as Awaited<ReturnType<typeof db.liveStock.findMany>>;
          }
        })(),
      ]);

      const curatedByTicker = new Map(CURATED.map((c) => [c.ticker, c]));
      const dbByTicker = new Map(dbRows.map((r) => [r.ticker, r]));

      const entries: UniverseEntry[] = [];
      const seen = new Set<string>();
      for (const sec of ttSecs) {
        if (seen.has(sec.ticker)) continue;
        seen.add(sec.ticker);
        const c = curatedByTicker.get(sec.ticker);
        const d = dbByTicker.get(sec.ticker);
        entries.push({
          ticker: sec.ticker,
          name: sec.name,
          sector: d?.sector ?? c?.sector ?? "Unclassified",
          cap: c?.cap ?? null,
          type: sec.type,
          sid: sec.sid,
          isin: sec.isin,
        });
      }

      for (const c of CURATED) {
        if (seen.has(c.ticker)) continue;
        seen.add(c.ticker);
        const d = dbByTicker.get(c.ticker);
        entries.push({
          ticker: c.ticker,
          name: d?.name ?? c.name,
          sector: d?.sector ?? c.sector,
          cap: c.cap,
          type: "stock",
          sid: d?.sid ?? "",
          isin: null,
        });
      }

      for (const d of dbRows) {
        if (d.feed !== "yahoo" || seen.has(d.ticker)) continue;
        seen.add(d.ticker);
        entries.push({
          ticker: d.ticker,
          name: d.name,
          sector: d.sector ?? "Unclassified",
          cap: null,
          type: "stock",
          sid: d.sid ?? "",
          isin: null,
          sme: d.ticker.endsWith("-SM") || (d.yahooSymbol?.includes("-SM") ?? false),
        });
      }

      for (const d of dbRows) {
        if (d.feed !== "kite" || seen.has(d.ticker)) continue;
        seen.add(d.ticker);
        entries.push({
          ticker: d.ticker,
          name: d.name,
          sector: "BSE Listed (No Feed)",
          cap: null,
          type: "stock",
          sid: "",
          isin: null,
          noFeed: true,
          bseCode: d.bseCode ?? undefined,
        });
      }

      for (const d of dbRows) {
        if (seen.has(d.ticker)) continue;
        seen.add(d.ticker);
        entries.push({
          ticker: d.ticker,
          name: d.name,
          sector: d.sector ?? "Unclassified",
          cap: null,
          type: d.type === "etf" ? "etf" : "stock",
          sid: d.sid ?? "",
          isin: null,
          sme: d.ticker.endsWith("-SM") || (d.yahooSymbol?.includes("-SM") ?? false),
        });
      }

      for (const [ticker, d] of dbByTicker) {
        if (d.yahooSymbol && (d.yahooSymbol.endsWith(".NS") || d.yahooSymbol.endsWith(".BO"))) {
          if (!s.yahoo.has(ticker)) {
            s.yahoo.set(ticker, {
              yahooSymbol: d.yahooSymbol,
              exchange: d.exchange === "BSE" ? "BSE" : "NSE",
              price: d.price ?? null,
              changePct: null,
              prevClose: null,
              dayHigh: null,
              dayLow: null,
              marketCapCr: d.marketCapCr ?? null,
              pe: d.pe ?? null,
              week52High: d.week52High ?? null,
              week52Low: d.week52Low ?? null,
              divYieldPct: null,
              volume: null,
              marketState: null,
              lastUpdated: d.lastYahooAt ? d.lastYahooAt.toISOString() : null,
              resolvedAt: 0,
            });
          }
        }
      }

      s.entries = entries;
      s.byTicker = new Map(entries.map((e) => [e.ticker, e]));

      UNIVERSE_BY_TICKER.clear();
      for (const [k, v] of s.byTicker) UNIVERSE_BY_TICKER.set(k, v);
      s.universeAt = Date.now();

      if (!options?.localOnly) {
        void persistRows(
          entries.map((e) => ({
            ticker: e.ticker,
            sid: e.sid || null,
            name: e.name,
            type: e.type,
            sector: e.sector === "Unclassified" ? null : e.sector,
            yahooSymbol: s.yahoo.get(e.ticker)?.yahooSymbol ?? null,
            exchange: s.yahoo.get(e.ticker)?.exchange ?? null,
            price: s.yahoo.get(e.ticker)?.price ?? null,
            marketCapCr: s.yahoo.get(e.ticker)?.marketCapCr ?? null,
            pe: s.yahoo.get(e.ticker)?.pe ?? null,
            week52High: s.yahoo.get(e.ticker)?.week52High ?? null,
            week52Low: s.yahoo.get(e.ticker)?.week52Low ?? null,
            lastYahooAt: null,
          })),
        ).catch(() => undefined);
      }
    } catch (err) {
      store().lastError = `universe load: ${(err as Error).message}`;
      logFetchFailure("[universe] load failed", (err as Error).message);
    } finally {
      store().universeLoading = null;
    }
  })();

  s.universeLoading = load;
  return load;
}

const EXTENDED_TTL_MS = 12 * 3600_000;

export async function ensureExtendedUniverse(force = false): Promise<void> {
  const s = store();
  if (!force && s.extendedAt && Date.now() - s.extendedAt < EXTENDED_TTL_MS) return;
  if (s.extendedLoading) return s.extendedLoading;

  const load = (async () => {
    try {
      await ensureUniverse();
      const st = store();
      if (!st.entries.length) return;

      const ysCompanies = await fetchYahooScreenerUniverse().catch(() => []);
      const existing = new Set(st.entries.map((e) => e.ticker));
      const extras: UniverseEntry[] = [];
      const persistRowsExtras: PersistRow[] = [];
      for (const c of ysCompanies) {
        if (c.base.includes("-RE")) continue;
        if (c.sme) {

          const plain = c.base.endsWith("-SM") ? c.base.slice(0, -3) : c.base;
          const e = st.byTicker.get(plain) ?? extras.find((x) => x.ticker === plain);
          if (e) {
            e.sme = true;
            continue;
          }
        }
        const baseKey = c.base.endsWith("-SM") ? c.base.slice(0, -3) : c.base;
        if (existing.has(baseKey)) continue;
        existing.add(baseKey);
        const entry: UniverseEntry = {
          ticker: c.base,
          name: c.name || c.base,
          sector: "Unclassified",
          cap: null,
          type: "stock",
          sid: "",
          isin: null,
          sme: c.sme,
        };
        extras.push(entry);

        st.yahoo.set(c.base, {
          yahooSymbol: c.symbol,
          exchange: c.exchange,
          price: c.price,
          changePct: c.changePct,
          prevClose: null,
          dayHigh: null,
          dayLow: null,
          marketCapCr: c.marketCapCr,
          pe: c.pe,
          week52High: c.week52High,
          week52Low: c.week52Low,
          divYieldPct: c.divYieldPct,
          volume: c.volume,
          marketState: c.marketState,
          lastUpdated: c.time,
          resolvedAt: Date.now() - YAHOO_REFRESH_MS,
        });
        persistRowsExtras.push({
          ticker: c.base,
          sid: null,
          name: c.name || c.base,
          type: "stock",
          sector: null,
          yahooSymbol: c.symbol,
          exchange: c.exchange,
          price: c.price,
          marketCapCr: c.marketCapCr,
          pe: c.pe,
          week52High: c.week52High,
          week52Low: c.week52Low,
          volume: c.volume,
          lastYahooAt: c.time ? new Date(c.time) : new Date(),
          feed: "yahoo",
          bseCode: null,
        });
      }

      const dormant = await kiteDormantStocks(existing).catch(() => [] as Awaited<ReturnType<typeof kiteDormantStocks>>);
      const persistRowsDormant: PersistRow[] = [];
      for (const sc of dormant) {
        if (existing.has(sc.ticker)) continue;
        existing.add(sc.ticker);
        extras.push({
          ticker: sc.ticker,
          name: sc.name,
          sector: "BSE Listed (No Feed)",
          cap: null,
          type: "stock",
          sid: "",
          isin: null,
          noFeed: true,
          bseCode: sc.bseCode,
        });
        persistRowsDormant.push({
          ticker: sc.ticker,
          sid: null,
          name: sc.name,
          type: "stock",
          sector: null,
          yahooSymbol: null,
          exchange: "BSE",
          price: null,
          marketCapCr: null,
          pe: null,
          week52High: null,
          week52Low: null,
          lastYahooAt: null,
          feed: "kite",
          bseCode: sc.bseCode,
        });
      }

      if (extras.length) {

        st.entries = [...st.entries, ...extras];
        st.byTicker = new Map(st.entries.map((e) => [e.ticker, e]));
        UNIVERSE_BY_TICKER.clear();
        for (const [k, v] of st.byTicker) UNIVERSE_BY_TICKER.set(k, v);
        st.universeAt = Date.now();
        void persistRows([...persistRowsExtras, ...persistRowsDormant]).catch(() => undefined);
        console.log(
          `[universe] extended: +${persistRowsExtras.length} Yahoo-screener companies (incl. SME), ` +
            `+${persistRowsDormant.length} BSE-only no-feed listings → total ${st.entries.length}`,
        );
      }
      st.extendedAt = Date.now();
    } catch (err) {
      store().lastError = `extended universe: ${(err as Error).message}`;
      console.error("[universe] extended merge failed:", (err as Error).message);
    } finally {
      store().extendedLoading = null;
    }
  })();

  s.extendedLoading = load;
  return load;
}

const TT_TTL_MS = 60_000;

const TT_YAHOO_CONFLICT_TOL_PCT = 5;

function ttPriceSafe(tt: number | null | undefined, y: number | null | undefined): number | null {
  if (tt == null || !Number.isFinite(tt) || tt <= 0) return y ?? null;
  if (y == null || !Number.isFinite(y) || y <= 0) return tt;
  const conflictPct = (Math.abs(tt - y) / Math.max(Math.abs(tt), Math.abs(y))) * 100;
  return conflictPct <= TT_YAHOO_CONFLICT_TOL_PCT ? tt : y;
}

export async function syncTickertapeQuotes(force = false): Promise<void> {
  await ensureUniverse();
  const s2 = store();
  if (!s2.entries.length) return;
  if (!force && s2.ttQuotes.size && Date.now() - s2.ttQuotesAt < TT_TTL_MS) return;
  if (s2.ttInFlight) return s2.ttInFlight;

  const run = (async () => {
    try {
      const quotes = await fetchTickertapeQuotes(s2.entries.map((e) => e.sid).filter(Boolean));
      s2.ttQuotes = quotes;
      s2.ttQuotesAt = Date.now();

      let conflictSkipped = 0;
      void persistRows(
        s2.entries
          .filter((e) => {
            if (!e.sid) return false;
            const q = quotes.get(e.sid);
            if (q?.price == null) return false;

            const yPrice = s2.yahoo.get(e.ticker)?.price;
            if (yPrice != null && Number.isFinite(yPrice) && yPrice > 0) {
              const conflictPct = (Math.abs((q.price as number) - yPrice) / Math.max(Math.abs(q.price as number), yPrice)) * 100;
              if (conflictPct > TT_YAHOO_CONFLICT_TOL_PCT) {
                conflictSkipped++;
                return false;
              }
            }
            return true;
          })
          .map((e) => {
            const q = quotes.get(e.sid) as TTQuote;
            return {
              ticker: e.ticker,
              sid: e.sid,
              name: e.name,
              type: e.type,
              sector: null,
              yahooSymbol: null,
              exchange: null,
              price: q.price,
              marketCapCr: null,
              pe: null,
              week52High: null,
              week52Low: null,
              volume: q.volume,
              lastYahooAt: q.date ? new Date(q.date) : new Date(),
            } satisfies PersistRow;
          }),
      ).catch(() => undefined);
      if (conflictSkipped > 0) {
        console.warn(
          `[universe] ${conflictSkipped} tickertape quote(s) NOT persisted — price disagrees with the Yahoo chain beyond ${TT_YAHOO_CONFLICT_TOL_PCT}% (the verified leg wins, never the unverified one)`,
        );
      }
    } catch (err) {
      s2.lastError = `tickertape quotes: ${(err as Error).message}`;
      logFetchFailure("[universe] tickertape quotes failed", (err as Error).message);
    } finally {
      store().ttInFlight = null;
    }
  })();
  s2.ttInFlight = run;
  return run;
}

function applyYahooQuote(q: LiveQuote) {
  const s = store();
  const ticker = q.ticker;
  if (!ticker || !q.symbol) return;

  const keys = ticker.endsWith("-SM") ? [ticker, ticker.slice(0, -3)] : [ticker];
  for (const key of keys) {
    s.yahoo.set(key, {
      yahooSymbol: q.symbol,
      exchange: q.symbol.endsWith(".BO") ? "BSE" : "NSE",
      price: q.price,
      changePct: q.changePct,
      prevClose: q.prevClose,
      dayHigh: q.dayHigh,
      dayLow: q.dayLow,
      marketCapCr: q.marketCapCr,
      pe: q.trailingPE,
      week52High: q.week52High,
      week52Low: q.week52Low,
      divYieldPct: q.dividendYieldPct,
      volume: q.volume,
      marketState: q.marketState,
      lastUpdated: q.lastUpdated,
      resolvedAt: Date.now(),
    });

    const entry = s.byTicker.get(key);
    if (entry && q.symbol.includes("-SM.")) entry.sme = true;
  }
}

const YAHOO_REFRESH_MS = 10 * 60_000;
const YAHOO_BATCH = 80;
const YAHOO_CONCURRENCY = 6;

export function syncYahooEnrichment(): Promise<number> {
  const s = store();
  if (s.yahooInFlight) return s.yahooInFlight;

  const run = (async () => {
    await ensureUniverse();
    const st = store();
    const resolvedBefore = st.yahoo.size;
    let newlyResolved = 0;
    try {

      const unresolved = st.entries.filter((e) => !e.noFeed && !st.yahoo.has(e.ticker));
      if (unresolved.length) {
        st.yahooPhase = "ns";
        st.yahooProgress = { done: 0, total: unresolved.length };
        const symbols = unresolved.map((e) => `${e.ticker}.NS`);
        let done = 0;
        for (let i = 0; i < symbols.length; i += YAHOO_BATCH * YAHOO_CONCURRENCY) {
          const mega = symbols.slice(i, i + YAHOO_BATCH * YAHOO_CONCURRENCY);
          const groups = mega.map((_, j) => mega.slice(j * YAHOO_BATCH, (j + 1) * YAHOO_BATCH)).filter((g) => g.length);
          await Promise.all(
            groups.map(async (group) => {
              const quotes = await getQuotes(group);
              for (const q of quotes) applyYahooQuote(q);
              st.yahooProgress.done = Math.min(st.yahooProgress.total, done += group.length);
            }),
          );
        }
      }

      const stillMissing = st.entries.filter((e) => !e.noFeed && !st.yahoo.has(e.ticker));
      if (stillMissing.length) {
        st.yahooPhase = "bo";
        st.yahooProgress = { done: 0, total: stillMissing.length };
        const symbols = stillMissing.map((e) => `${e.ticker}.BO`);
        let done = 0;
        for (let i = 0; i < symbols.length; i += YAHOO_BATCH * YAHOO_CONCURRENCY) {
          const mega = symbols.slice(i, i + YAHOO_BATCH * YAHOO_CONCURRENCY);
          const groups = mega.map((_, j) => mega.slice(j * YAHOO_BATCH, (j + 1) * YAHOO_BATCH)).filter((g) => g.length);
          await Promise.all(
            groups.map(async (group) => {
              const quotes = await getQuotes(group);
              for (const q of quotes) applyYahooQuote(q);
              st.yahooProgress.done = Math.min(st.yahooProgress.total, done += group.length);
            }),
          );
        }
      }

      const missingSme = st.entries.filter((e) => !e.noFeed && !st.yahoo.has(e.ticker));
      if (missingSme.length) {
        st.yahooPhase = "sm";
        st.yahooProgress = { done: 0, total: missingSme.length };
        const symbols = missingSme.map((e) => `${e.ticker}-SM.NS`);
        let done = 0;
        for (let i = 0; i < symbols.length; i += YAHOO_BATCH * YAHOO_CONCURRENCY) {
          const mega = symbols.slice(i, i + YAHOO_BATCH * YAHOO_CONCURRENCY);
          const groups = mega.map((_, j) => mega.slice(j * YAHOO_BATCH, (j + 1) * YAHOO_BATCH)).filter((g) => g.length);
          await Promise.all(
            groups.map(async (group) => {
              const quotes = await getQuotes(group);
              for (const q of quotes) applyYahooQuote(q);
              st.yahooProgress.done = Math.min(st.yahooProgress.total, done += group.length);
            }),
          );
        }
      }
      newlyResolved = st.yahoo.size;

      const missingAfterProbes = st.entries.filter((e) => !e.noFeed && !st.yahoo.has(e.ticker));
      if (missingAfterProbes.length > 500 && resolvedBefore === st.yahoo.size) {
        st.yahooPhase = "rescue";
        console.warn(
          `[universe] Yahoo tier-1 resolved ${resolvedBefore}/the map this sync with ${missingAfterProbes.length} still missing — crumb wall suspected; running the chart-tier rescue pass`,
        );

        const { getQuotesReliable } = await import("./quote-fallback");
        const nsSymbols = missingAfterProbes.map((e) => `${e.ticker}.NS`);
        const nsQuotes = await getQuotesReliable(nsSymbols);
        for (const q of nsQuotes) applyYahooQuote(q);
        const stillBo = st.entries.filter((e) => !e.noFeed && !st.yahoo.has(e.ticker));
        if (stillBo.length) {
          const boQuotes = await getQuotesReliable(stillBo.map((e) => `${e.ticker}.BO`));
          for (const q of boQuotes) applyYahooQuote(q);
        }
        console.log(
          `[universe] chart-tier rescue resolved ${st.yahoo.size - resolvedBefore} of ${missingAfterProbes.length} walled symbol(s)`,
        );
        newlyResolved = st.yahoo.size;
      }

      const stale = [...st.yahoo.entries()]
        .filter(([, y]) => Date.now() - y.resolvedAt > YAHOO_REFRESH_MS)
        .map(([ticker]) => ticker);
      if (stale.length) {
        st.yahooPhase = "refresh";
        st.yahooProgress = { done: 0, total: stale.length };
        const symbols = stale.map((t) => st.yahoo.get(t)!.yahooSymbol);
        let done = 0;
        for (let i = 0; i < symbols.length; i += YAHOO_BATCH * YAHOO_CONCURRENCY) {
          const mega = symbols.slice(i, i + YAHOO_BATCH * YAHOO_CONCURRENCY);
          const groups = mega.map((_, j) => mega.slice(j * YAHOO_BATCH, (j + 1) * YAHOO_BATCH)).filter((g) => g.length);
          await Promise.all(
            groups.map(async (group) => {
              const quotes = await getQuotes(group);
              for (const q of quotes) applyYahooQuote(q);
              st.yahooProgress.done = Math.min(st.yahooProgress.total, done += group.length);
            }),
          );
        }
      }

      st.yahooPhase = "done";
      st.lastYahooSyncAt = Date.now();

      const persistTargets = st.entries.filter((e) => st.yahoo.has(e.ticker));
      await persistRows(
        persistTargets.map((e) => {
          const y = st.yahoo.get(e.ticker)!;
          return {
            ticker: e.ticker,
            sid: e.sid || null,
            name: e.name,
            type: e.type,
            sector: null,
            yahooSymbol: y.yahooSymbol,
            exchange: y.exchange,
            price: y.price,
            marketCapCr: y.marketCapCr,
            pe: y.pe,
            week52High: y.week52High,
            week52Low: y.week52Low,
            volume: y.volume,
            lastYahooAt: y.lastUpdated ? new Date(y.lastUpdated) : new Date(),
          };
        }),
      ).catch(() => undefined);
    } catch (err) {
      st.lastError = `yahoo sync: ${(err as Error).message}`;
      logFetchFailure("[universe] yahoo sync failed", (err as Error).message);
      st.yahooPhase = "done";
    } finally {
      store().yahooInFlight = null;
    }
    return newlyResolved;
  })();

  store().yahooInFlight = run;
  return run;
}

export async function resolveYahooSymbol(ticker: string): Promise<{ yahooSymbol: string; exchange: "NSE" | "BSE" } | null> {
  const t = ticker.trim().toUpperCase().replace(/\.(NS|BO)$/i, "");
  await ensureUniverse();
  const s = store();
  const existing = s.yahoo.get(t);
  if (existing) return { yahooSymbol: existing.yahooSymbol, exchange: existing.exchange };

  const { getQuotesReliable } = await import("./quote-fallback");
  const [quotes] = await Promise.all([
    getQuotesReliable([
      `${t}.NS`,
      `${t}.BO`,
      `${t}-SM.NS`,
      `${t.replace(/\s+/g, "")}.NS`,
      `${t.replace(/\s+/g, "-")}.BO`,
    ]),
  ]);
  const pick =
    quotes.find((q) => q.symbol === `${t}.NS` && q.price != null) ??
    quotes.find((q) => q.symbol === `${t.replace(/\s+/g, "")}.NS` && q.price != null) ??
    quotes.find((q) => q.symbol === `${t}.BO` && q.price != null) ??
    quotes.find((q) => q.symbol === `${t}-SM.NS` && q.price != null) ??
    quotes.find((q) => q.price != null) ??
    null;
  if (pick) {
    applyYahooQuote(pick);
    if (pick.ticker !== t) applyYahooQuote({ ...pick, ticker: t });
    void persistRows([
      {
        ticker: t,
        sid: s.byTicker.get(t)?.sid || null,
        name: s.byTicker.get(t)?.name ?? t,
        type: s.byTicker.get(t)?.type ?? "stock",
        sector: null,
        yahooSymbol: pick.symbol,
        exchange: pick.symbol.endsWith(".BO") ? "BSE" : "NSE",
        price: pick.price,
        marketCapCr: pick.marketCapCr,
        pe: pick.trailingPE,
        week52High: pick.week52High,
        week52Low: pick.week52Low,
        volume: pick.volume,
        lastYahooAt: new Date(),
      },
    ]).catch(() => undefined);
    return { yahooSymbol: pick.symbol, exchange: pick.symbol.endsWith(".BO") ? "BSE" : "NSE" };
  }
  return null;
}

async function enrichSectors(limit = 1_000): Promise<number> {
  const s = store();
  if (s.sectorInFlight) return s.sectorInFlight;
  const run = (async () => {
    await ensureUniverse();
    const st = store();
    const targets = st.entries.filter((e) => e.sector === "Unclassified").slice(0, limit);
    let found = 0;
    const updates: PersistRow[] = [];
    for (let i = 0; i < targets.length; i += 3) {
      const batch = targets.slice(i, i + 3);
      const results = await Promise.allSettled(
        batch.map(async (e) => {
          const hits = await searchTickertape(e.ticker);
          const hit = hits.find((h) => h.ticker === e.ticker) ?? (hits.length === 1 ? hits[0] : null);
          if (hit?.sector) return { entry: e, sector: hit.sector };
          return null;
        }),
      );
      for (const r of results) {
        if (r.status === "fulfilled" && r.value) {
          r.value.entry.sector = r.value.sector;
          st.sectorsEnriched++;
          found++;
          updates.push({
            ticker: r.value.entry.ticker,
            sid: r.value.entry.sid || null,
            name: r.value.entry.name,
            type: r.value.entry.type,
            sector: r.value.sector,
            yahooSymbol: st.yahoo.get(r.value.entry.ticker)?.yahooSymbol ?? null,
            exchange: st.yahoo.get(r.value.entry.ticker)?.exchange ?? null,
            price: null,
            marketCapCr: null,
            pe: null,
            week52High: null,
            week52Low: null,
            lastYahooAt: null,
          });
        }
      }
    }
    if (updates.length) {
      await persistRows(updates).catch(() => undefined);
    }
    return found;
  })();
  store().sectorInFlight = run;
  try {
    return await run;
  } finally {
    store().sectorInFlight = null;
  }
}

interface PersistRow {
  ticker: string;
  sid: string | null;
  name: string;
  type: "stock" | "etf";
  sector: string | null;
  yahooSymbol: string | null;
  exchange: string | null;
  price: number | null;
  marketCapCr: number | null;
  pe: number | null;
  week52High: number | null;
  week52Low: number | null;

  volume?: number | null;
  lastYahooAt: Date | null;
  feed?: string | null;
  bseCode?: string | null;
}

async function persistRows(rows: PersistRow[]): Promise<void> {
  if (!rows.length) return;
  const now = new Date();
  for (let i = 0; i < rows.length; i += 60) {
    const chunk = rows.slice(i, i + 60);
    const values = chunk.map(
      (r) =>
        Prisma.sql`(${r.ticker}, ${r.sid}, ${r.name}, ${r.type}, ${r.sector}, ${r.yahooSymbol}, ${r.exchange}, ${r.price}, ${r.marketCapCr}, ${r.pe}, ${r.week52High}, ${r.week52Low}, ${r.volume != null ? BigInt(Math.round(r.volume)) : null}, ${r.lastYahooAt}, ${r.feed ?? null}, ${r.bseCode ?? null}, ${now})`,
    );
    try {
      await db.$executeRaw`
        INSERT INTO LiveStock (ticker, sid, name, type, sector, yahooSymbol, exchange, price, marketCapCr, pe, week52High, week52Low, volume, lastYahooAt, feed, bseCode, updatedAt)
        VALUES ${Prisma.join(values)}
        ON CONFLICT(ticker) DO UPDATE SET
          sid = COALESCE(excluded.sid, LiveStock.sid),
          name = excluded.name,
          type = excluded.type,
          sector = CASE WHEN excluded.sector IS NOT NULL AND excluded.sector <> 'Unclassified' THEN excluded.sector ELSE LiveStock.sector END,
          yahooSymbol = COALESCE(excluded.yahooSymbol, LiveStock.yahooSymbol),
          exchange = COALESCE(excluded.exchange, LiveStock.exchange),
          price = COALESCE(excluded.price, LiveStock.price),
          marketCapCr = COALESCE(excluded.marketCapCr, LiveStock.marketCapCr),
          pe = COALESCE(excluded.pe, LiveStock.pe),
          week52High = COALESCE(excluded.week52High, LiveStock.week52High),
          week52Low = COALESCE(excluded.week52Low, LiveStock.week52Low),
          volume = COALESCE(excluded.volume, LiveStock.volume),
          lastYahooAt = COALESCE(excluded.lastYahooAt, LiveStock.lastYahooAt),
          feed = COALESCE(excluded.feed, LiveStock.feed),
          bseCode = COALESCE(excluded.bseCode, LiveStock.bseCode),
          updatedAt = excluded.updatedAt`;
    } catch (err) {
      console.error("[universe] persist chunk failed:", (err as Error).message);
    }
  }
}

export function getSyncStatus(): UniverseSyncStatus {
  const s = store();
  const quotesLive = [...s.ttQuotes.values()].filter((q) => q.price != null).length;
  const dormant = s.entries.filter((e) => e.noFeed).length;
  const liveQuoted = s.entries.filter(
    (e) => e.sid || s.yahoo.has(e.ticker),
  ).length;
  return {
    universeTotal: s.entries.length,
    stocks: s.entries.filter((e) => e.type === "stock").length,
    etfs: s.entries.filter((e) => e.type === "etf").length,
    quotesLive,
    quotesAt: s.ttQuotesAt ? new Date(s.ttQuotesAt).toISOString() : null,
    yahooResolved: s.yahoo.size,
    yahooPhase: s.yahooPhase,
    yahooProgress: { ...s.yahooProgress },
    yahooInFlight: Boolean(s.yahooInFlight),
    lastYahooAt: s.lastYahooSyncAt ? new Date(s.lastYahooSyncAt).toISOString() : null,
    sectorsClassified: s.entries.filter((e) => e.sector !== "Unclassified" && e.sector !== "BSE Listed (No Feed)").length,
    sectorInFlight: Boolean(s.sectorInFlight),
    extendedMerging: Boolean(s.extendedLoading),
    extendedAt: s.extendedAt ? new Date(s.extendedAt).toISOString() : null,
    liveQuoted,
    dormantListed: dormant,
    smeCount: s.entries.filter((e) => e.sme).length,
    lastError: s.lastError,
  };
}

function mergeRow(e: UniverseEntry): UniverseRow {
  const s = store();
  const tt = e.sid ? s.ttQuotes.get(e.sid) : undefined;
  const y = s.yahoo.get(e.ticker);
  return {
    ...e,
    yahooSymbol: y?.yahooSymbol ?? null,
    exchange: y?.exchange ?? (e.noFeed ? "BSE" : null),
    price: ttPriceSafe(tt?.price, y?.price),
    change: tt?.change ?? null,
    changePct: tt ? tt.changePct : (y?.changePct ?? null),
    prevClose: tt?.close ?? y?.prevClose ?? null,
    dayHigh: tt?.high ?? y?.dayHigh ?? null,
    dayLow: tt?.low ?? y?.dayLow ?? null,
    volume: tt?.volume ?? y?.volume ?? null,
    marketCapCr: y?.marketCapCr ?? null,
    pe: y?.pe ?? null,
    week52High: y?.week52High ?? null,
    week52Low: y?.week52Low ?? null,
    divYieldPct: y?.divYieldPct ?? null,
    marketState: y?.marketState ?? null,
    lastUpdated: tt?.date ?? y?.lastUpdated ?? null,
  };
}

export async function getLiveUniverse(options?: { max?: number; force?: boolean }): Promise<{
  rows: UniverseRow[];
  total: number;
  fetchedAt: string;
  withQuotes: number;
  sync: UniverseSyncStatus;
}> {

  const { isWarmupGated } = await import("./warmup-gate");
  const gated = isWarmupGated();
  let autoFetchOn = true;
  if (!gated) {
    const { autoFetchEnabled } = await import("../auto-fetch-control");
    autoFetchOn = options?.force ? true : await autoFetchEnabled();
  }
  if (!gated && autoFetchOn) {

    await ensureUniverse(options?.force ? { force: true } : undefined);
    await syncTickertapeQuotes(options?.force);
  } else if (!gated && store().entries.length === 0) {

    await ensureUniverse({ localOnly: true });
  }
  const s = store();

  if (!gated && autoFetchOn) {

    if (!s.extendedLoading && !s.extendedAt) {
      void ensureExtendedUniverse().catch(() => undefined);
    }

    if (!s.yahooInFlight && Date.now() - s.lastYahooSyncAt > YAHOO_REFRESH_MS) {
      void syncYahooEnrichment().catch(() => undefined);
    }
  }

  const subset = options?.max ? s.entries.slice(0, options.max) : s.entries;
  const rows = subset.map(mergeRow);

  if (
    !gated &&
    autoFetchOn &&
    !s.sectorInFlight &&
    Date.now() - (s.lastSectorKickAt || 0) > 60_000 &&
    s.entries.some((e) => e.sector === "Unclassified")
  ) {
    s.lastSectorKickAt = Date.now();
    void enrichSectors(120).catch(() => undefined);
  }

  return {
    rows,
    total: rows.length,
    fetchedAt: s.ttQuotesAt ? new Date(s.ttQuotesAt).toISOString() : new Date().toISOString(),
    withQuotes: rows.filter((r) => r.price != null).length,
    sync: getSyncStatus(),
  };
}

export function getUniverseEntries(): UniverseEntry[] {
  return store().entries;
}

export function getUniverseSectors(): string[] {
  return [...new Set(store().entries.map((e) => e.sector))].sort();
}

export function symbolFor(ticker: string, exchange: "NSE" | "BSE" = "NSE"): string {
  const y = store().yahoo.get(ticker.toUpperCase());
  if (y) return y.yahooSymbol;
  return `${ticker.toUpperCase()}.${exchange === "NSE" ? "NS" : "BO"}`;
}

export function sectorPeers(ticker: string, limit = 10): UniverseEntry[] {
  const s = store();
  const entry = s.byTicker.get(ticker.toUpperCase());
  if (!entry || entry.sector === "Unclassified" || entry.sector === "BSE Listed (No Feed)") return [];
  return s.entries
    .filter((e) => !e.noFeed && e.sector === entry.sector && e.ticker !== entry.ticker)
    .slice(0, limit);
}

export function mcapBucket(mcapCr: number | null): "LARGE" | "MID" | "SMALL" | null {
  if (mcapCr == null) return null;
  if (mcapCr >= 100_000) return "LARGE";
  if (mcapCr >= 25_000) return "MID";
  return "SMALL";
}

export async function warmLiveMarket(options?: { manual?: boolean }): Promise<void> {

  if (!options?.manual) {
    const { autoFetchEnabled } = await import("../auto-fetch-control");
    if (!(await autoFetchEnabled())) {
      console.log("[universe] warmup skipped — auto-fetching is OFF (owner's standing order 2026-10-03); fetch buttons still work");
      return;
    }
  }

  const { isWarmupGated } = await import("./warmup-gate");
  if (isWarmupGated()) {
    console.log("[universe] warmup skipped — all data was deleted (Settings → Data → DELETE ALL DATA); press FETCH ALL DATA to re-download");
    return;
  }
  const s = store();
  await ensureUniverse();
  if (isWarmupGated()) return;
  await syncTickertapeQuotes(true);
  if (isWarmupGated()) return;
  void syncYahooEnrichment().catch(() => undefined);

  void ensureExtendedUniverse().catch(() => undefined);
  if (s.intervalsArmed) return;
  s.intervalsArmed = true;

  setInterval(() => {
    void (async () => {
      if (isWarmupGated()) return;
      const { autoFetchEnabled } = await import("../auto-fetch-control");
      if (!(await autoFetchEnabled())) return;
      void syncTickertapeQuotes().catch(() => undefined);
    })();
  }, TTL.quote);
  setInterval(() => {
    void (async () => {
      if (isWarmupGated()) return;
      const { autoFetchEnabled } = await import("../auto-fetch-control");
      if (!(await autoFetchEnabled())) return;
      void syncYahooEnrichment().catch(() => undefined);
    })();
  }, YAHOO_REFRESH_MS);
  setInterval(() => {
    void (async () => {
      if (isWarmupGated()) return;
      const { autoFetchEnabled } = await import("../auto-fetch-control");
      if (!(await autoFetchEnabled())) return;
      void enrichSectors(120).catch(() => undefined);
    })();
  }, 90_000);
  setInterval(() => {
    void (async () => {
      if (isWarmupGated()) return;
      const { autoFetchEnabled } = await import("../auto-fetch-control");
      if (!(await autoFetchEnabled())) return;
      void ensureExtendedUniverse().catch(() => undefined);
    })();
  }, EXTENDED_TTL_MS);

  setTimeout(() => {
    void (async () => {
      if (isWarmupGated()) return;
      const { autoFetchEnabled } = await import("../auto-fetch-control");
      if (!(await autoFetchEnabled())) return;
      void enrichSectors(120).catch(() => undefined);
    })();
  }, 15_000);
}
