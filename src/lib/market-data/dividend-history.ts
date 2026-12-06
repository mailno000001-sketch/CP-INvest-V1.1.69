import { db } from "@/lib/db";
import { getChartWithDividends, parseChartDividendEvents, type ChartDividend } from "./yahoo";
import { resolveYahooSymbol } from "./universe";
import { cached } from "./cache";

const DIVIDEND_HISTORY_RANGE = "5y" as const;

const DIVIDEND_HISTORY_INTERVAL = "1mo" as const;

const FETCH_CACHE_TTL_MS = 12 * 3600_000;

const TICKER_GAP_MS = 350;

const INTER_CHUNK_PAUSE_MS = 750;

export const MAX_TICKERS_PER_SWEEP = 50;

export function parseDividendHistoryChartJson(json: unknown): ChartDividend[] {
  if (!json || typeof json !== "object") return [];
  const chart = (json as { chart?: unknown }).chart;
  if (!chart || typeof chart !== "object") return [];
  const result = (chart as { result?: unknown }).result;
  if (!Array.isArray(result) || result.length === 0) return [];
  const r = result[0];
  if (!r || typeof r !== "object") return [];
  const events = (r as { events?: unknown }).events;
  if (!events || typeof events !== "object") return [];
  try {
    return parseChartDividendEvents((events as { dividends?: unknown }).dividends);
  } catch {
    return [];
  }
}

export interface DividendHistoryTickerResult {
  ticker: string;
  ok: boolean;

  eventsSeen: number;

  eventsWritten: number;
  note: string;
}

export async function fetchDividendHistoryForTicker(ticker: string): Promise<DividendHistoryTickerResult> {
  const t = ticker.trim().toUpperCase();
  const fail = (note: string): DividendHistoryTickerResult => ({ ticker: t, ok: false, eventsSeen: 0, eventsWritten: 0, note });
  try {
    const resolution = await resolveYahooSymbol(t);

    const sym = resolution?.yahooSymbol ?? null;
    if (!sym) return fail("no Yahoo symbol for this ticker");
    const chart = await cached(`div-history:${sym}:${DIVIDEND_HISTORY_RANGE}`, FETCH_CACHE_TTL_MS, () =>
      getChartWithDividends(sym, DIVIDEND_HISTORY_RANGE, DIVIDEND_HISTORY_INTERVAL),
    );
    const dividends = chart.value?.dividends ?? [];
    if (!dividends.length) {
      return { ticker: t, ok: true, eventsSeen: 0, eventsWritten: 0, note: `no declared dividends in the ${DIVIDEND_HISTORY_RANGE} window (${sym})` };
    }
    let eventsWritten = 0;
    for (const d of dividends) {

      await db.dividendEvent.upsert({
        where: { ticker_exDateKey_amount: { ticker: t, exDateKey: d.dateKey, amount: d.amount } },
        create: { ticker: t, exDateKey: d.dateKey, amount: d.amount, source: "yahoo-chart" },
        update: {},
      });
      eventsWritten++;
    }
    return {
      ticker: t,
      ok: true,
      eventsSeen: dividends.length,
      eventsWritten,
      note: `${dividends.length} declared dividend(s) upserted (${sym}, ${DIVIDEND_HISTORY_RANGE} window)`,
    };
  } catch (e) {
    return fail(`dividend-history fetch failed: ${(e as Error)?.message ?? "unknown error"}`);
  }
}

export interface DividendHistorySweepResult {
  ok: boolean;

  processed: number;

  tickersOk: number;

  eventsWritten: number;

  results: DividendHistoryTickerResult[];

  chunks: number;

  remainingUnswept: number;
  note: string;
}

export async function sweepDividendHistory(
  tickers: string[],
  opts?: {
    tickerPauseMs?: number;
    chunkPauseMs?: number;
    fetchOne?: (ticker: string) => Promise<DividendHistoryTickerResult>;

    maxFresh?: number;
  },
): Promise<DividendHistorySweepResult> {
  const fetchOne = opts?.fetchOne ?? fetchDividendHistoryForTicker;
  const tickerPause = opts?.tickerPauseMs ?? TICKER_GAP_MS;
  const chunkPause = opts?.chunkPauseMs ?? INTER_CHUNK_PAUSE_MS;
  const maxFresh =
    opts?.maxFresh != null && Number.isFinite(opts.maxFresh) && opts.maxFresh > 0 ? Math.floor(opts.maxFresh) : null;
  const clean = [...new Set(tickers.map((t) => t.trim().toUpperCase()).filter(Boolean))];
  const out: DividendHistorySweepResult = {
    ok: false,
    processed: 0,
    tickersOk: 0,
    eventsWritten: 0,
    results: [],
    chunks: 0,
    remainingUnswept: 0,
    note: "",
  };
  if (!clean.length) {
    out.note = "no tickers to sweep";
    return out;
  }
  let fetched = 0;
  let stoppedAtCap = false;
  for (let i = 0; i < clean.length; i += MAX_TICKERS_PER_SWEEP) {
    if (maxFresh != null && fetched >= maxFresh) {
      stoppedAtCap = true;
      break;
    }
    const chunk = clean.slice(i, i + MAX_TICKERS_PER_SWEEP);
    out.chunks++;
    for (let j = 0; j < chunk.length; j++) {
      if (maxFresh != null && fetched >= maxFresh) {

        stoppedAtCap = true;
        break;
      }
      if (j > 0 && tickerPause > 0) await new Promise((r) => setTimeout(r, tickerPause));
      const res = await fetchOne(chunk[j]!);
      out.results.push(res);
      out.processed++;
      if (res.ok) out.tickersOk++;
      out.eventsWritten += res.eventsWritten;
      fetched++;
    }
    if (i + MAX_TICKERS_PER_SWEEP < clean.length && chunkPause > 0) {
      await new Promise((r) => setTimeout(r, chunkPause));
    }
  }
  out.remainingUnswept = stoppedAtCap ? clean.length - out.processed : 0;
  const noDividend = out.results.filter((r) => r.ok && r.eventsSeen === 0).length;
  const failures = out.processed - out.tickersOk;
  out.ok = out.tickersOk > 0;
  out.note =
    `${out.processed} ticker(s) swept across ${out.chunks} chunk(s) of ${MAX_TICKERS_PER_SWEEP} — ` +
    `${out.eventsWritten} dividend event(s) upserted, ${noDividend} no-dividend skip(s), ${failures} failure(s)` +
    (out.remainingUnswept > 0
      ? ` — per-run batch cap reached: ${out.remainingUnswept} ticker(s) left for the next run (nothing dropped — re-run FETCH ALL DATA to continue from here)`
      : "");
  if (out.eventsWritten > 0) {
    console.log(`[dividend-history] sweep: ${out.eventsWritten} event(s) upserted across ${out.processed} ticker(s)`);
  }
  return out;
}

export async function collectDividendUniverse(): Promise<string[]> {
  try {
    const [watchRows, holdingRows, topRows] = await Promise.all([
      db.watchlistItem.findMany({ where: { kind: "STOCK" }, select: { ticker: true }, orderBy: { addedAt: "asc" } }).catch(() => [] as Array<{ ticker: string }>),
      db.holding.findMany({ select: { company: { select: { ticker: true } } } }).catch(() => [] as Array<{ company: { ticker: string | null } | null }>),
      db.company.findMany({ where: { marketCapCr: { not: null } }, orderBy: { marketCapCr: "desc" }, take: 200, select: { ticker: true } }).catch(() => [] as Array<{ ticker: string }>),
    ]);
    const out: string[] = [];
    const seen = new Set<string>();
    for (const t of [
      ...watchRows.map((w) => w.ticker),
      ...holdingRows.map((h) => h.company?.ticker ?? null),
      ...topRows.map((r) => r.ticker),
    ]) {
      if (typeof t !== "string" || !t) continue;
      const key = t.toUpperCase();
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(key);
    }
    return out;
  } catch {
    return [];
  }
}
