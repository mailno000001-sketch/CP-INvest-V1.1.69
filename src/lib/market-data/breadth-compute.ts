import { db } from "@/lib/db";
import { istDateKey } from "./market-indicators";
import { buildBreadthAtlas, type BreadthAtlas, type BreadthTickerFacts } from "@/lib/engine/market-breadth";

const BREADTH_AD_WINDOW_DAYS = 20;

const BREADTH_52W_MIN_POINTS = 253;

const EXCLUDED_TICKERS = new Set(["NIFTYBEES"]);

const READ_WINDOW_DAYS = 400;

export interface BreadthComputeResult {
  ok: boolean;
  asOfKey: string;
  atlas: BreadthAtlas | null;
  persisted: boolean;
  note: string;
}

export async function computeMarketBreadth(now: Date = new Date()): Promise<BreadthComputeResult> {
  const asOfKey = istDateKey(now);
  try {
    const sinceKey = new Date(now.getTime() - READ_WINDOW_DAYS * 86_400_000).toISOString().slice(0, 10);
    const rows = await db.stockPricePoint.findMany({
      where: { dateKey: { gte: sinceKey } },
      orderBy: { dateKey: "asc" },
      select: { ticker: true, dateKey: true, close: true, adjustedClose: true },
    });

    const byTicker = new Map<string, Array<{ dateKey: string; close: number }>>();
    for (const r of rows) {
      if (EXCLUDED_TICKERS.has(r.ticker)) continue;
      const close = r.adjustedClose ?? r.close;
      if (typeof close !== "number" || !Number.isFinite(close) || close <= 0) continue;
      let arr = byTicker.get(r.ticker);
      if (!arr) {
        arr = [];
        byTicker.set(r.ticker, arr);
      }
      arr.push({ dateKey: r.dateKey, close });
    }
    const facts: BreadthTickerFacts[] = [];
    for (const [ticker, pts] of byTicker) {
      if (pts.length < BREADTH_AD_WINDOW_DAYS + 1) continue;
      const last = pts[pts.length - 1]!;

      const anchor = pts[pts.length - 1 - BREADTH_AD_WINDOW_DAYS]!;
      const advancing = last.close > anchor.close;

      const above50Dma = pts.length >= 50 ? last.close > meanOf(pts.slice(-50)) : null;
      const above200Dma = pts.length >= 200 ? last.close > meanOf(pts.slice(-200)) : null;

      let at52wHigh = false;
      let at52wLow = false;
      if (pts.length >= BREADTH_52W_MIN_POINTS) {
        const win = pts.slice(-BREADTH_52W_MIN_POINTS);
        let hi = -Infinity;
        let lo = Infinity;
        for (const p of win) {
          if (p.close > hi) hi = p.close;
          if (p.close < lo) lo = p.close;
        }
        at52wHigh = last.close >= hi * 0.98;
        at52wLow = last.close <= lo * 1.02;
      }
      facts.push({ ticker, advancing, above50Dma, above200Dma, at52wHigh, at52wLow });
    }
    const atlas = buildBreadthAtlas(facts);
    if (atlas.universeCount === 0) {
      return { ok: false, asOfKey, atlas, persisted: false, note: "no tickers with enough stored price history — run the price-history backfill first (the atlas abstains, never guesses)" };
    }

    const existing = await db.marketBreadthRow.findUnique({ where: { asOfKey } });
    let persisted = false;
    if (!existing) {
      await db.marketBreadthRow.create({
        data: {
          asOfKey,
          universeCount: atlas.universeCount,
          advancing: atlas.advancing,
          declining: atlas.declining,
          pctAbove50Dma: atlas.pctAbove50Dma,
          pctAbove200Dma: atlas.pctAbove200Dma,
          newHighs52w: atlas.newHighs52w,
          newLows52w: atlas.newLows52w,
          compositePct: atlas.compositePct ?? 0,
          zone: atlas.zone,
          source: "stored-prices",
        },
      });
      persisted = true;
    }
    return {
      ok: true,
      asOfKey,
      atlas,
      persisted,
      note: `breadth atlas over ${atlas.universeCount} priced names — composite ${atlas.compositePct ?? "n/a"}/100 (${atlas.zone})${persisted ? "" : " (today's row already persisted — first-wins)"}`,
    };
  } catch (e) {
    return { ok: false, asOfKey, atlas: null, persisted: false, note: `breadth compute failed: ${(e as Error)?.message ?? "unknown error"}` };
  }
}

function meanOf(pts: Array<{ close: number }>): number {
  let s = 0;
  for (const p of pts) s += p.close;
  return s / pts.length;
}

export async function getLatestBreadth(): Promise<{
  asOfKey: string;
  universeCount: number;
  advancing: number;
  declining: number;
  pctAbove50Dma: number | null;
  pctAbove200Dma: number | null;
  newHighs52w: number;
  newLows52w: number;
  compositePct: number | null;
  zone: string;
  source: string;
} | null> {
  try {
    const row = await db.marketBreadthRow.findFirst({ orderBy: { asOfKey: "desc" } });
    if (!row) return null;
    return {
      asOfKey: row.asOfKey,
      universeCount: row.universeCount,
      advancing: row.advancing,
      declining: row.declining,
      pctAbove50Dma: row.pctAbove50Dma,
      pctAbove200Dma: row.pctAbove200Dma,
      newHighs52w: row.newHighs52w,
      newLows52w: row.newLows52w,
      compositePct: row.compositePct,
      zone: row.zone,
      source: row.source,
    };
  } catch {
    return null;
  }
}

export async function breadthHistory(limit = 90): Promise<Array<{ asOfKey: string; compositePct: number | null; zone: string }>> {
  try {
    const rows = await db.marketBreadthRow.findMany({ orderBy: { asOfKey: "desc" }, take: Math.min(365, Math.max(1, limit)) });
    return rows.map((r) => ({ asOfKey: r.asOfKey, compositePct: r.compositePct, zone: r.zone }));
  } catch {
    return [];
  }
}
