
import { db } from "@/lib/db";
import { istDateKey } from "./market-indicators";
import { fetchBhavcopyArchive } from "./bhavcopy-archive";
import { fetchYahooScreenerUniverse, universeCaptureAt, type YsCompany } from "./yahoo-screener";
import { runFetchCircle, type CircleOutcome } from "./fetch-circle";

const MIN_UNIVERSE_ROWS = 200;
const YAHOO_STALE_HOURS = 6;

function emptyCompany(base: string, name: string): YsCompany {
  return {
    base,
    symbol: base,
    name,
    exchange: "NSE",
    sme: false,
    price: null,
    change: null,
    changePct: null,
    prevClose: null,
    dayHigh: null,
    dayLow: null,
    volume: null,
    marketCapCr: null,
    pe: null,
    week52High: null,
    week52Low: null,
    divYieldPct: null,
    marketState: null,
    time: null,
  };
}

async function yahooScreenerLeg(): Promise<YsCompany[]> {
  const rows = await fetchYahooScreenerUniverse(true);
  const ageH = rows.length ? (Date.now() - universeCaptureAt()) / 3600_000 : Infinity;
  if (!rows.length || ageH > YAHOO_STALE_HOURS) {
    throw new Error(rows.length
      ? `Yahoo served a saved list ${Math.round(ageH)}h old (rate-limit fallback)`
      : "Yahoo screener returned no rows");
  }
  return rows;
}

interface LiveExtras {
  name?: string;
  pe?: number | null;
  marketCapCr?: number | null;
  week52High?: number | null;
  week52Low?: number | null;
  exchange?: string | null;
}

async function liveExtrasByTicker(): Promise<Map<string, LiveExtras>> {
  const rows = await db.liveStock.findMany({
    select: { ticker: true, name: true, pe: true, marketCapCr: true, week52High: true, week52Low: true, exchange: true },
    where: { type: "stock" },
  });
  const map = new Map<string, LiveExtras>();
  for (const r of rows) map.set(r.ticker, r);
  return map;
}

async function bhavcopyLeg(): Promise<YsCompany[]> {
  const today = istDateKey(new Date());
  let fetchNote = "";
  try {
    const res = await fetchBhavcopyArchive(today);
    fetchNote = res.note;
  } catch (e) {
    fetchNote = (e as Error).message ?? String(e);
  }

  const archivedDays = await db.bhavcopyArchiveRow.findMany({
    distinct: ["dateKey"],
    select: { dateKey: true },
    orderBy: { dateKey: "desc" },
    take: 5,
  });
  let rows: Array<{
    symbol: string; series: string; dateKey: string; prevClose: number | null;
    high: number | null; low: number | null; close: number | null; totalTradedQty: bigint | null;
  }> = [];
  let servedKey = "";
  for (const day of archivedDays) {
    const dayRows = await db.bhavcopyArchiveRow.findMany({
      where: { dateKey: day.dateKey, series: { in: ["EQ", "BE", "BZ"] } },
      select: { symbol: true, series: true, dateKey: true, prevClose: true, high: true, low: true, close: true, totalTradedQty: true },
    });
    if (dayRows.length >= MIN_UNIVERSE_ROWS) {
      rows = dayRows;
      servedKey = day.dateKey;
      break;
    }
  }
  if (!rows.length) {
    throw new Error(`bhavcopy has no full day archived (today: ${fetchNote.slice(0, 120)})`);
  }

  const extras = await liveExtrasByTicker();
  const out: YsCompany[] = [];
  for (const r of rows) {
    const ex = extras.get(r.symbol);
    const c = emptyCompany(r.symbol, ex?.name ?? r.symbol);
    c.price = r.close;
    c.prevClose = r.prevClose;
    c.dayHigh = r.high;
    c.dayLow = r.low;
    c.volume = r.totalTradedQty != null ? Number(r.totalTradedQty) : null;
    if (r.prevClose != null && r.prevClose > 0 && r.close != null) {
      c.change = r.close - r.prevClose;
      c.changePct = (r.close / r.prevClose - 1) * 100;
    }
    c.pe = ex?.pe ?? null;
    c.marketCapCr = ex?.marketCapCr ?? null;
    c.week52High = ex?.week52High ?? null;
    c.week52Low = ex?.week52Low ?? null;
    c.exchange = ex?.exchange === "BSE" ? "BSE" : "NSE";
    c.time = servedKey;
    out.push(c);
  }
  return out;
}

async function liveStockLeg(): Promise<YsCompany[]> {
  const rows = await db.liveStock.findMany({
    where: { type: "stock" },
    select: { ticker: true, name: true, price: true, pe: true, marketCapCr: true, week52High: true, week52Low: true, volume: true, exchange: true, updatedAt: true },
  });
  const out: YsCompany[] = [];
  for (const r of rows) {
    if (r.price == null) continue;
    const c = emptyCompany(r.ticker, r.name);
    c.price = r.price;
    c.pe = r.pe;
    c.marketCapCr = r.marketCapCr;
    c.week52High = r.week52High;
    c.week52Low = r.week52Low;
    c.volume = r.volume != null ? Number(r.volume) : null;
    c.exchange = r.exchange === "BSE" ? "BSE" : "NSE";
    c.time = r.updatedAt ? r.updatedAt.toISOString() : null;
    out.push(c);
  }
  if (out.length < MIN_UNIVERSE_ROWS) {
    throw new Error(`only ${out.length} stored live rows — not enough to run the diff`);
  }
  return out;
}

export interface UniverseCircleResult {
  companies: YsCompany[];
  sourceId: string;
  label: string;
  note: string;
}

export async function fetchUniverseViaCircle(): Promise<UniverseCircleResult> {
  const outcome: CircleOutcome<YsCompany[]> = await runFetchCircle<YsCompany[]>("universe", [
    {
      sourceId: "yahoo-screener",
      label: "Yahoo screener",
      fetch: yahooScreenerLeg,
      validate: (rows) => Array.isArray(rows) && rows.length >= MIN_UNIVERSE_ROWS,
    },
    {
      sourceId: "nse-bhavcopy",
      label: "NSE bhavcopy (EOD prices)",
      fetch: bhavcopyLeg,
      validate: (rows) => Array.isArray(rows) && rows.length >= MIN_UNIVERSE_ROWS,
    },
    {
      sourceId: "live-stock-rows",
      label: "stored live rows (last known prices)",
      fetch: liveStockLeg,
      validate: (rows) => Array.isArray(rows) && rows.length >= MIN_UNIVERSE_ROWS,
    },
  ]);

  const served = outcome.attempts.filter((a) => a.ok).map((a) => a.label).join(", ");
  const shifted = outcome.attempts.some((a) => !a.ok && !a.skippedCooling);
  const note = shifted
    ? `circle served by ${served} after shifting past the failed site(s)`
    : `circle served by ${served}`;
  return { companies: outcome.result, sourceId: outcome.sourceId, label: outcome.label, note };
}
