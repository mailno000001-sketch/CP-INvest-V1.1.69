import { Prisma } from "@prisma/client";
import { db } from "../db";
import { getChartWithDividends, type ChartDividend } from "./yahoo";
import { cached } from "./cache";
import { autoFetchEnabled } from "../auto-fetch-control";
import { bootGraceRemainingMs, bootDeferNote, BOOT_STAGGER_MS } from "../boot-grace";
import { resolveYahooSymbol, ensureUniverse } from "./universe";
import { numbersAgree } from "@/lib/engine/data-verification";

export const MIN_POINTS_FOR_RISK = 30;

const BACKFILL_RANGE = "5y" as const;

export const PRICE_BACKFILL_WINDOW_DAYS = 1825;

const CHUNK_SIZE = 60;

const COUNTS_CACHE_TTL_MS = 15 * 60_000;
const PILOT_IDLE_BACKOFF_MS = 60 * 60_000;

const D1_CLOSE_CROSSCHECK_TOL_PCT = 0.5;

const BENCHMARK_TICKER = "NIFTYBEES";

const G = globalThis as typeof globalThis & {
  __ccPriceBackfill?: {
    lastAutoRunAt: number | null;
    inFlight: Promise<PriceBackfillBatchResult> | null;
    schedulerArmed: boolean;

    attempted: Set<string>;

    bootDeferLogged?: boolean;

    queue?: string[];

    waiters?: Array<{ tickers: string[]; resolve: (r: PriceBackfillBatchResult) => void }>;

    countsCache?: { at: number; counts: Map<string, number> };
    lastIdlePassAt: number | null;
  };
};
G.__ccPriceBackfill ??= {
  lastAutoRunAt: null,
  inFlight: null,
  schedulerArmed: false,
  attempted: new Set(),
  queue: [],
  waiters: [],
  countsCache: undefined,
  lastIdlePassAt: null,
};

G.__ccPriceBackfill.queue ??= [];
G.__ccPriceBackfill.waiters ??= [];
const S = G.__ccPriceBackfill;

function istDateKeyFromIso(iso: string): string | null {
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return null;
  const istMs = t + (5 * 60 + 30) * 60 * 1000;
  const d = new Date(istMs);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, "0");
  const day = String(d.getUTCDate()).padStart(2, "0");
  if (y < 1990 || y > 2100) return null;
  return `${y}-${m}-${day}`;
}

export interface PriceBackfillTickerResult {
  ticker: string;
  ok: boolean;
  pointsWritten: number;

  adjustedRefreshed?: number;

  dividendsWritten?: number;

  dpsFilledYears?: number;

  ohlcFilled?: number;

  ohlcCrossRejected?: number;
  note?: string;
}

export interface PriceBackfillBatchResult {
  processed: number;
  pointsWritten: number;

  adjustedRefreshed?: number;

  ohlcFilled?: number;
  ohlcCrossRejected?: number;
  results: PriceBackfillTickerResult[];
}

export async function backfillTickerPriceHistory(ticker: string): Promise<PriceBackfillTickerResult> {
  const t = ticker.trim().toUpperCase();
  const attemptedNote = S.attempted.has(t) ? " (already attempted this process)" : "";
  try {
    await ensureUniverse();
    const resolution = await resolveYahooSymbol(t);

    const sym = resolution?.yahooSymbol ?? null;
    if (!sym) {
      return { ticker: t, ok: false, pointsWritten: 0, note: "no Yahoo symbol for this ticker" + attemptedNote };
    }

    const chart = await cached(`bf:${sym}:5y`, 12 * 3600_000, () => getChartWithDividends(sym, BACKFILL_RANGE, "1d"));
    const pts = chart.value?.points ?? [];
    const dividends = chart.value?.dividends ?? [];
    if (!pts.length) {
      S.attempted.add(t);
      return { ticker: t, ok: false, pointsWritten: 0, note: "Yahoo chart returned no points" + attemptedNote };
    }
    let written = 0;
    let adjustedRefreshed = 0;

    let ohlcFilled = 0;
    let ohlcCrossRejected = 0;
    const serveHasOhlc = pts.some((p) => p.open != null || p.high != null || p.low != null);
    let bhavCloseByDate = new Map<string, number>();
    if (serveHasOhlc) {
      try {
        const bhavRows = await db.bhavcopyArchiveRow.findMany({
          where: { symbol: t, series: "EQ" },
          orderBy: { dateKey: "desc" },
          take: 1300,
          select: { dateKey: true, close: true },
        });
        for (const b of bhavRows) {
          if (typeof b.close === "number" && Number.isFinite(b.close) && b.close > 0) {
            bhavCloseByDate.set(b.dateKey, b.close);
          }
        }
      } catch {
        bhavCloseByDate = new Map();
      }
    }
    const ohlcCrossOk = (p: { close: number }, dateKey: string): boolean => {
      const bhavClose = bhavCloseByDate.get(dateKey);
      if (bhavClose == null) return true;
      return numbersAgree(p.close, bhavClose, D1_CLOSE_CROSSCHECK_TOL_PCT);
    };
    const loggedRejections = new Set<string>();
    const now = new Date();
    for (let i = 0; i < pts.length; i += CHUNK_SIZE) {
      const chunk = pts.slice(i, i + CHUNK_SIZE);
      const values: Array<ReturnType<typeof Prisma.sql>> = [];

      const refreshValues: Array<ReturnType<typeof Prisma.sql>> = [];

      const ohlcValues: Array<ReturnType<typeof Prisma.sql>> = [];
      for (const p of chunk) {
        if (typeof p.close !== "number" || !Number.isFinite(p.close) || p.close <= 0) continue;
        const dateKey = istDateKeyFromIso(p.date);
        if (!dateKey) continue;

        const adjusted =
          typeof p.adjustedClose === "number" && Number.isFinite(p.adjustedClose) && p.adjustedClose > 0
            ? p.adjustedClose
            : p.close;
        values.push(
          Prisma.sql`(lower(hex(randomblob(16))), ${t}, ${dateKey}, ${p.close}, ${adjusted}, ${p.volume != null ? BigInt(Math.round(p.volume)) : null}, 'backfill', ${now})`,
        );
        refreshValues.push(
          Prisma.sql`(lower(hex(randomblob(16))), ${t}, ${dateKey}, ${p.close}, ${adjusted}, 'backfill', ${now})`,
        );

        if (serveHasOhlc && (p.open != null || p.high != null || p.low != null)) {
          if (ohlcCrossOk(p, dateKey)) {

            ohlcValues.push(
              Prisma.sql`(lower(hex(randomblob(16))), ${t}, ${dateKey}, ${p.close}, ${p.open ?? null}, ${p.high ?? null}, ${p.low ?? null}, 'backfill', ${now})`,
            );
          } else {
            ohlcCrossRejected++;
            if (!loggedRejections.has(dateKey)) {
              loggedRejections.add(dateKey);
              try {
                const already = await db.verificationLog.findFirst({
                  where: { entityKind: "stock-ohlc", entityKey: t, field: dateKey, verdict: "REJECTED" },
                  select: { id: true },
                });
                if (already == null) {
                  await db.verificationLog.create({
                    data: {
                      entityKind: "stock-ohlc",
                      entityKey: t,
                      field: dateKey,
                      verdict: "REJECTED",
                      reason: `D1 bhavcopy crosscheck: Yahoo close ${p.close} vs NSE EQ close ${bhavCloseByDate.get(dateKey)} disagree beyond ${D1_CLOSE_CROSSCHECK_TOL_PCT}% — the day's OHLC legs stay unwritten (the close lane itself is untouched)`,
                      valuesJson: JSON.stringify({ yahooClose: p.close, bhavClose: bhavCloseByDate.get(dateKey), yahooOpen: p.open ?? null, yahooHigh: p.high ?? null, yahooLow: p.low ?? null }),
                    },
                  });
                }
              } catch {
              }
            }
          }
        }
      }
      if (!values.length) continue;
      const res = await db.$executeRaw`
        INSERT INTO StockPricePoint (id, ticker, dateKey, close, adjustedClose, volume, source, createdAt)
        VALUES ${Prisma.join(values)}
        ON CONFLICT(ticker, dateKey) DO UPDATE SET volume = excluded.volume WHERE StockPricePoint.volume IS NULL`;

      written += res;

      const refreshed = await db.$executeRaw`
        INSERT INTO StockPricePoint (id, ticker, dateKey, close, adjustedClose, source, createdAt)
        VALUES ${Prisma.join(refreshValues)}
        ON CONFLICT(ticker, dateKey) DO UPDATE SET adjustedClose = excluded.adjustedClose
        WHERE StockPricePoint.adjustedClose IS NULL OR StockPricePoint.adjustedClose != excluded.adjustedClose`;
      adjustedRefreshed += refreshed;

      if (ohlcValues.length > 0) {
        try {
          const filled = await db.$executeRaw`
            INSERT INTO StockPricePoint (id, ticker, dateKey, close, open, high, low, source, createdAt)
            VALUES ${Prisma.join(ohlcValues)}
            ON CONFLICT(ticker, dateKey) DO UPDATE SET
              open = COALESCE(StockPricePoint.open, excluded.open),
              high = COALESCE(StockPricePoint.high, excluded.high),
              low = COALESCE(StockPricePoint.low, excluded.low)
            WHERE (StockPricePoint.open IS NULL AND excluded.open IS NOT NULL)
               OR (StockPricePoint.high IS NULL AND excluded.high IS NOT NULL)
               OR (StockPricePoint.low IS NULL AND excluded.low IS NOT NULL)`;
          ohlcFilled += filled;
        } catch (err) {
          console.warn(`[price-backfill] OHLC fill failed for ${t}:`, (err as Error).message?.slice(0, 160));
        }
      }
    }

    let dividendsWritten = 0;
    try {
      if (dividends.length) dividendsWritten = await persistDividendEvents(t, dividends, now);
    } catch (err) {
      console.warn(`[price-backfill] dividend persist failed for ${t}:`, (err as Error).message?.slice(0, 160));
    }

    let dpsFilledYears = 0;
    try {
      dpsFilledYears = await fillDpsFromDividendHistory(t);
    } catch (err) {
      console.warn(`[price-backfill] DPS fill failed for ${t}:`, (err as Error).message?.slice(0, 160));
    }

    return { ticker: t, ok: true, pointsWritten: written, adjustedRefreshed, dividendsWritten, dpsFilledYears, ohlcFilled, ohlcCrossRejected };
  } catch (err) {
    S.attempted.add(t);
    return { ticker: t, ok: false, pointsWritten: 0, note: (err as Error).message?.slice(0, 120) };
  }
}

async function persistDividendEvents(ticker: string, dividends: ChartDividend[], now: Date): Promise<number> {
  const seen = new Set<string>();
  const rows: Array<[string, number]> = [];
  for (const d of dividends) {
    if (!Number.isFinite(d.amount) || d.amount <= 0) continue;
    const key = `${d.dateKey}|${d.amount}`;
    if (seen.has(key)) continue;
    seen.add(key);
    rows.push([d.dateKey, d.amount]);
  }
  let written = 0;
  for (let i = 0; i < rows.length; i += CHUNK_SIZE) {
    const chunk = rows.slice(i, i + CHUNK_SIZE);
    const values = chunk.map(
      ([exDateKey, amount]) =>
        Prisma.sql`(lower(hex(randomblob(16))), ${ticker}, ${exDateKey}, ${amount}, 'yahoo-chart', ${now})`,
    );
    if (!values.length) continue;
    written += await db.$executeRaw`
      INSERT INTO DividendEvent (id, ticker, exDateKey, amount, source, createdAt)
      VALUES ${Prisma.join(values)}
      ON CONFLICT(ticker, exDateKey, amount) DO NOTHING`;
  }
  return written;
}

async function fillDpsFromDividendHistory(ticker: string): Promise<number> {

  const company = await db.company.findFirst({ where: { ticker }, select: { id: true } });
  if (!company) return 0;
  const [fys, events] = await Promise.all([
    db.financialYear.findMany({
      where: { companyId: company.id, dividendPerShare: null },
      select: { id: true, year: true, sourceRef: true },
    }),
    db.dividendEvent.findMany({ where: { ticker }, select: { exDateKey: true, amount: true } }),
  ]);
  if (!fys.length || !events.length) return 0;
  let filled = 0;
  for (const fy of fys) {

    const startKey = `${fy.year - 1}-04-01`;
    const endKey = `${fy.year}-03-31`;
    let sum = 0;
    for (const e of events) {
      if (e.exDateKey >= startKey && e.exDateKey <= endKey) sum += e.amount;
    }
    if (sum <= 0) continue;
    const dps = Math.round(sum * 100) / 100;
    await db.financialYear.update({
      where: { id: fy.id },
      data: {
        dividendPerShare: dps,
        ...(typeof fy.sourceRef === "string" && fy.sourceRef.length
          ? { sourceRef: `${fy.sourceRef} + Yahoo dividend history` }
          : {}),
      },
    });
    filled++;
  }
  return filled;
}

export async function backfillBenchmark(): Promise<PriceBackfillTickerResult> {
  return backfillTickerPriceHistory(BENCHMARK_TICKER);
}

export function backfillBatch(tickers: string[]): Promise<PriceBackfillBatchResult> {
  const clean = [...new Set(tickers.map((t) => t.trim().toUpperCase()).filter(Boolean))];
  const myResult = new Promise<PriceBackfillBatchResult>((resolve) => {
    if (!clean.length) {
      resolve({ processed: 0, pointsWritten: 0, results: [] });
      return;
    }
    S.waiters!.push({ tickers: clean, resolve });
    S.queue!.push(...clean);
  });
  if (!S.inFlight && clean.length) startBackfillLoop();
  return myResult;
}

function startBackfillLoop(): void {
  if (S.inFlight) return;
  const run = (async (): Promise<PriceBackfillBatchResult> => {
    const resultsByTicker = new Map<string, PriceBackfillTickerResult>();
    let pointsWritten = 0;
    let adjustedRefreshed = 0;
    let ohlcFilled = 0;
    let ohlcCrossRejected = 0;
    const settleWaiters = () => {
      for (let i = S.waiters!.length - 1; i >= 0; i--) {
        const w = S.waiters![i];
        if (w.tickers.every((t) => resultsByTicker.has(t))) {
          S.waiters!.splice(i, 1);
          const results = w.tickers.map((t) => resultsByTicker.get(t)!);
          w.resolve({
            processed: results.length,
            pointsWritten: results.reduce((sum, r) => sum + r.pointsWritten, 0),
            adjustedRefreshed: results.reduce((sum, r) => sum + (r.adjustedRefreshed ?? 0), 0),
            ohlcFilled: results.reduce((sum, r) => sum + (r.ohlcFilled ?? 0), 0),
            ohlcCrossRejected: results.reduce((sum, r) => sum + (r.ohlcCrossRejected ?? 0), 0),
            results,
          });
        }
      }
    };
    while (S.queue!.length) {
      const t = S.queue!.shift()!;
      const r = await backfillTickerPriceHistory(t);
      resultsByTicker.set(t, r);
      pointsWritten += r.pointsWritten;
      adjustedRefreshed += r.adjustedRefreshed ?? 0;
      ohlcFilled += r.ohlcFilled ?? 0;
      ohlcCrossRejected += r.ohlcCrossRejected ?? 0;
      settleWaiters();
    }

    settleWaiters();
    return { processed: resultsByTicker.size, pointsWritten, adjustedRefreshed, ohlcFilled, ohlcCrossRejected, results: [...resultsByTicker.values()] };
  })();
  S.inFlight = run.finally(() => {
    S.inFlight = null;

    if (S.queue!.length) startBackfillLoop();
  });
}

export async function pickBackfillScope(
  limit: number,
  attempted?: Set<string>,
  opts?: { cachedCounts?: boolean },
): Promise<string[]> {
  try {
    const dead = attempted ?? new Set<string>();
    let counts: Map<string, number>;
    const cached = opts?.cachedCounts ? S.countsCache : undefined;
    if (cached && Date.now() - cached.at < COUNTS_CACHE_TTL_MS) {
      counts = cached.counts;
    } else {
      const pointsByTicker = await db.stockPricePoint.groupBy({ by: ["ticker"], _count: { _all: true } });
      counts = new Map(pointsByTicker.map((p) => [p.ticker, p._count._all]));
      if (opts?.cachedCounts) S.countsCache = { at: Date.now(), counts };
    }
    const watch = await db.watchlistItem.findMany({ where: { kind: "STOCK" }, select: { ticker: true } });
    const pick = new Set<string>();

    pick.add(BENCHMARK_TICKER);

    for (const w of watch) if ((counts.get(w.ticker) ?? 0) < MIN_POINTS_FOR_RISK && !dead.has(w.ticker)) pick.add(w.ticker);
    if (pick.size < limit) {
      const big = await db.liveStock.findMany({
        where: { type: "stock", marketCapCr: { not: null }, price: { not: null } },
        orderBy: { marketCapCr: "desc" },
        select: { ticker: true },
        take: limit * 3,
      });
      for (const b of big) {
        if (pick.size >= limit) break;
        if ((counts.get(b.ticker) ?? 0) < MIN_POINTS_FOR_RISK && !dead.has(b.ticker)) pick.add(b.ticker);
      }
    }

    if (pick.size < limit) {
      const named = await db.liveStock.findMany({
        where: { type: "stock" },
        orderBy: { ticker: "asc" },
        select: { ticker: true },
        take: limit * 3,
      });
      for (const nm of named) {
        if (pick.size >= limit) break;
        if ((counts.get(nm.ticker) ?? 0) < MIN_POINTS_FOR_RISK && !dead.has(nm.ticker)) pick.add(nm.ticker);
      }
    }
    return [...pick].slice(0, Math.max(limit, 1));
  } catch {
    return [BENCHMARK_TICKER];
  }
}

async function pilotPass(): Promise<PriceBackfillBatchResult | null> {
  if (!(await autoFetchEnabled())) return null;

  const graceLeft = bootGraceRemainingMs(BOOT_STAGGER_MS.priceBackfill);
  if (graceLeft > 0) {
    if (!S.bootDeferLogged) {
      S.bootDeferLogged = true;
      bootDeferNote("price-backfill pilot", graceLeft);
    }
    return null;
  }
  if (S.lastIdlePassAt != null && Date.now() - S.lastIdlePassAt < PILOT_IDLE_BACKOFF_MS) return null;
  const tickers = await pickBackfillScope(25, S.attempted, { cachedCounts: true });
  if (!tickers.length) {
    S.lastIdlePassAt = Date.now();
    return null;
  }
  const res = await backfillBatch(tickers);
  const idle =
    res.pointsWritten === 0 && (res.adjustedRefreshed ?? 0) === 0 && (res.ohlcFilled ?? 0) === 0;
  S.lastIdlePassAt = idle ? Date.now() : null;
  console.log(
    `[price-backfill] pilot pass: ${res.processed} tickers · ${res.pointsWritten} historical closes written` +
      (idle ? " · idle (backing off for 60 min)" : ""),
  );
  return res;
}

export function ensurePriceBackfillScheduler(): void {
  if (S.schedulerArmed) return;
  S.schedulerArmed = true;
  const TICK_MS = 10 * 60 * 1000;
  const timer = setInterval(() => {
    void pilotPass().catch((err: unknown) => {
      console.warn("[price-backfill] pilot pass failed:", (err as Error).message?.slice(0, 160));
    });
  }, TICK_MS);

  if (typeof timer.unref === "function") timer.unref();

  setTimeout(() => {
    void pilotPass().catch(() => {});
  }, 90_000).unref?.();
}

export interface PriceBackfillStatus {
  totalPoints: number;
  backfilledPoints: number;
  trackedPoints: number;
  tickersWithHistory: number;
  tickersReadyForRisk: number;
  benchmarkPoints: number;
  lastAutoRunAt: string | null;
}

export async function getPriceBackfillStatus(): Promise<PriceBackfillStatus> {
  try {
    const rows = await db.$queryRaw<Array<{ source: string; n: bigint }>>`
      SELECT source, COUNT(*) AS n FROM StockPricePoint GROUP BY source`;
    let backfilledPoints = 0;
    let trackedPoints = 0;
    for (const r of rows) {
      if (r.source === "backfill") backfilledPoints = Number(r.n);
      else trackedPoints = Number(r.n);
    }
    const perTicker = await db.stockPricePoint.groupBy({ by: ["ticker"], _count: { _all: true } });
    const counts = perTicker.map((p) => ({ ticker: p.ticker, n: p._count._all }));
    const benchmarkPoints = counts.find((c) => c.ticker === BENCHMARK_TICKER)?.n ?? 0;
    return {
      totalPoints: backfilledPoints + trackedPoints,
      backfilledPoints,
      trackedPoints,
      tickersWithHistory: counts.length,
      tickersReadyForRisk: counts.filter((c) => c.n >= MIN_POINTS_FOR_RISK).length,
      benchmarkPoints,
      lastAutoRunAt: S.lastAutoRunAt ? new Date(S.lastAutoRunAt).toISOString() : null,
    };
  } catch {
    return {
      totalPoints: 0,
      backfilledPoints: 0,
      trackedPoints: 0,
      tickersWithHistory: 0,
      tickersReadyForRisk: 0,
      benchmarkPoints: 0,
      lastAutoRunAt: null,
    };
  }
}

export function markAutoRun(): void {
  S.lastAutoRunAt = Date.now();
}
