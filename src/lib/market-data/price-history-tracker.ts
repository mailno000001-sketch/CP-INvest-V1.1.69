import { Prisma } from "@prisma/client";
import { db } from "../db";

import { istDateKey } from "./market-indicators";

const RECORD_MIN_INTERVAL_MS = 10 * 60 * 1000;

const CHUNK_SIZE = 60;

const QUOTE_FRESH_MS = 36 * 60 * 60 * 1000;

const BAND = 1.2;

export const MAX_PLAUSIBLE_PRICE = 200_000;

export function saneTrackedClose(price: number, week52Low: number | null, week52High: number | null): boolean {
  if (!Number.isFinite(price) || price <= 0 || price > MAX_PLAUSIBLE_PRICE) return false;
  if (week52Low != null && week52Low > 0 && price < week52Low / BAND) return false;
  if (week52High != null && week52High > 0 && price > week52High * BAND) return false;
  return true;
}

interface PriceHistoryGlobalState {
  lastRunAt: number | null;
  inFlight: Promise<{ recorded: number; pruned: number }> | null;
  lastSweepDay: string | null;
}
const PH_GLOBAL = globalThis as typeof globalThis & { __ccPriceHistory?: PriceHistoryGlobalState };

function phGlobal(): PriceHistoryGlobalState {
  return (PH_GLOBAL.__ccPriceHistory ??= {
    lastRunAt: null,
    inFlight: null,
    lastSweepDay: null,
  });
}

export function recordDailyPrices(): Promise<{ recorded: number; pruned: number } | null> {
  const g = phGlobal();
  if (g.inFlight) return g.inFlight;
  if (g.lastRunAt !== null && Date.now() - g.lastRunAt < RECORD_MIN_INTERVAL_MS) {
    return Promise.resolve(null);
  }
  g.lastRunAt = Date.now();
  const run = (async (): Promise<{ recorded: number; pruned: number }> => {
    let recorded = 0;
    let pruned = 0;

    try {
      const dateKey = istDateKey(new Date());
      const now = new Date();

      const freshCutoff = new Date(now.getTime() - QUOTE_FRESH_MS);
      const rows = await db.liveStock.findMany({
        where: { price: { not: null }, lastYahooAt: { gte: freshCutoff } },
        select: { ticker: true, price: true, week52High: true, week52Low: true, volume: true },
      });

      const sane = rows.filter((r) => saneTrackedClose(r.price as number, r.week52Low, r.week52High));
      const skipped = rows.length - sane.length;
      if (skipped > 0) {
        console.warn(`[price-history] skipped ${skipped} quote(s) failing the freshness/sanity gate for ${dateKey}`);
      }
      for (let i = 0; i < sane.length; i += CHUNK_SIZE) {
        const chunk = sane.slice(i, i + CHUNK_SIZE);
        const values = chunk.map(
          (r) =>
            Prisma.sql`(lower(hex(randomblob(16))), ${r.ticker}, ${dateKey}, ${r.price}, ${r.volume}, ${now})`,
        );
        try {
          recorded += await db.$executeRaw`
            INSERT INTO StockPricePoint (id, ticker, dateKey, close, volume, createdAt)
            VALUES ${Prisma.join(values)}
            ON CONFLICT(ticker, dateKey) DO UPDATE SET close = excluded.close, source = 'tracked', volume = COALESCE(excluded.volume, StockPricePoint.volume)`;

        } catch (err) {
          console.warn("[price-history] chunk insert failed:", (err as Error).message?.slice(0, 160));
        }
      }
      if (sane.length > 0) {
        console.log(`[price-history] ${recorded}/${sane.length} fresh closes recorded for ${dateKey} (IST)`);
      }
    } catch (err) {
      console.warn("[price-history] daily record pass failed:", (err as Error).message?.slice(0, 160));
    }

    try {
      const today = istDateKey(new Date());
      if (phGlobal().lastSweepDay !== today) {
        const junk = await db.$executeRaw`DELETE FROM StockPricePoint WHERE close <= 0 OR close > ${MAX_PLAUSIBLE_PRICE}`;
        pruned += junk;
        if (junk > 0) {
          console.warn(`[price-history] deleted ${junk} junk-magnitude tracked close(s) (outside the plausible ₹1–2,00,000 band)`);
        }
        phGlobal().lastSweepDay = today;
      }
    } catch (err) {
      console.warn("[price-history] junk sweep failed:", (err as Error).message?.slice(0, 160));
    }

    return { recorded, pruned };
  })();
  g.inFlight = run.finally(() => {
    phGlobal().inFlight = null;
  });
  return g.inFlight;
}
