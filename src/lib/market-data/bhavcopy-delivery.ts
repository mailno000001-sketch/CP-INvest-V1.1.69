import { db } from "@/lib/db";

import { httpFetch, readBodyBounded } from "./http";
import { istDateKey } from "./market-indicators";
import { deliveryReading, type DeliveryReading } from "@/lib/engine/delivery-analysis";

const BHAVCOPY_URL = "https://archives.nseindia.com/products/content/sec_bhavdata_full_";
const FETCH_TIMEOUT_MS = 20_000;
const USER_AGENT = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/133.0.0.0 Safari/537.36";

const KEEP_SERIES = new Set(["EQ", "BE", "BZ"]);

const BACKFILL_GAP_MS = 1_200;

export interface BhavcopyFetchResult {
  ok: boolean;
  dateKey: string;
  rowsSeen: number;
  rowsWritten: number;
  note: string;
}

export function csvUrlFor(dateKey: string): string {
  const d = new Date(`${dateKey}T00:00:00Z`);
  const day = String(d.getUTCDate()).padStart(2, "0");
  const monthNames = ["JANUARY", "FEBRUARY", "MARCH", "APRIL", "MAY", "JUNE", "JULY", "AUGUST", "SEPTEMBER", "OCTOBER", "NOVEMBER", "DECEMBER"];
  return `${BHAVCOPY_URL}${day}${monthNames[d.getUTCMonth()]!}${d.getUTCFullYear()}.csv`;
}

function parseCsvLine(line: string): string[] {
  const out: string[] = [];
  let cur = "";
  let inQuotes = false;
  for (const ch of line) {
    if (ch === '"') inQuotes = !inQuotes;
    else if (ch === "," && !inQuotes) {
      out.push(cur.trim());
      cur = "";
    } else cur += ch;
  }
  out.push(cur.trim());
  return out;
}

export async function fetchBhavcopyDelivery(dateKey?: string): Promise<BhavcopyFetchResult> {
  const key = dateKey ?? istDateKey(new Date());
  try {
    const res = await httpFetch(csvUrlFor(key), {
      headers: { "User-Agent": USER_AGENT, Accept: "text/csv,*/*" },
      timeoutMs: FETCH_TIMEOUT_MS,
    });
    if (res.status === 403 || res.status === 401) {
      return { ok: false, dateKey: key, rowsSeen: 0, rowsWritten: 0, note: `NSE archives refused the request (HTTP ${res.status}) — the exchange blocks non-browser clients at times; retry later (the legs stay honestly absent)` };
    }
    if (res.status === 404) {
      return { ok: false, dateKey: key, rowsSeen: 0, rowsWritten: 0, note: "no bhavcopy for this date (a holiday or ahead of publication) — nothing stored, nothing guessed" };
    }
    if (!res.ok) {
      return { ok: false, dateKey: key, rowsSeen: 0, rowsWritten: 0, note: `NSE archives returned HTTP ${res.status}` };
    }
    const csv = await readBodyBounded(res, FETCH_TIMEOUT_MS);
    const lines = csv.split(/\r?\n/).filter((l) => l.trim().length > 0);
    if (lines.length < 2) {
      return { ok: false, dateKey: key, rowsSeen: 0, rowsWritten: 0, note: "the bhavcopy response had no data rows" };
    }
    const header = parseCsvLine(lines[0]!).map((h) => h.toUpperCase());
    const idx = (name: string) => header.indexOf(name);
    const iSym = idx("SYMBOL") >= 0 ? idx("SYMBOL") : idx("SYM");
    const iSer = idx("SER");
    const iAvg = idx("AVGPRIC");
    const iDelivQty = idx("DELIVQTY");
    const iDelivPct = idx("DELIVPER");
    const iTotQty = idx("TOTTRDQTY");
    if (iSym < 0 || iDelivQty < 0 || iDelivPct < 0 || iTotQty < 0) {
      return { ok: false, dateKey: key, rowsSeen: 0, rowsWritten: 0, note: "the CSV header did not match the documented bhavcopy format — parse refused rather than mis-stored" };
    }
    let rowsSeen = 0;
    let rowsWritten = 0;
    for (let i = 1; i < lines.length; i++) {
      const cols = parseCsvLine(lines[i]!);
      if (cols.length <= Math.max(iSym, iDelivQty, iDelivPct, iTotQty)) continue;
      if (iSer >= 0 && !KEEP_SERIES.has(cols[iSer]!.toUpperCase())) continue;
      const ticker = cols[iSym]!.toUpperCase();
      if (!/^[A-Z0-9.\-_&]{1,32}$/.test(ticker)) continue;
      const delivQty = toInt(cols[iDelivQty]);
      const totQty = toInt(cols[iTotQty]);
      const delivPctRaw = cols[iDelivPct]!;

      const delivPct = delivPctRaw !== "-" && delivPctRaw !== "" ? Number.parseFloat(delivPctRaw) : null;
      if (delivPct !== null && (!Number.isFinite(delivPct) || delivPct < 0 || delivPct > 100)) continue;
      const avgPrice = iAvg >= 0 ? Number.parseFloat(cols[iAvg]!) : Number.NaN;
      rowsSeen++;
      await db.deliveryStatRow.upsert({
        where: { ticker_dateKey: { ticker, dateKey: key } },
        create: {
          ticker,
          dateKey: key,
          deliveryPct: delivPct,
          deliveryQty: delivQty !== null ? BigInt(delivQty) : null,
          totalTradedQty: totQty !== null ? BigInt(totQty) : null,
          avgPrice: Number.isFinite(avgPrice) && avgPrice > 0 ? avgPrice : null,
          source: "nse-bhavcopy",
        },
        update: {
          deliveryPct: delivPct,
          deliveryQty: delivQty !== null ? BigInt(delivQty) : null,
          totalTradedQty: totQty !== null ? BigInt(totQty) : null,
          avgPrice: Number.isFinite(avgPrice) && avgPrice > 0 ? avgPrice : null,
        },
      });
      rowsWritten++;
    }
    if (rowsWritten === 0) {
      return { ok: false, dateKey: key, rowsSeen, rowsWritten: 0, note: `parsed ${rowsSeen} rows but wrote none (series filter or symbol guards)` };
    }
    return { ok: true, dateKey: key, rowsSeen, rowsWritten, note: `${rowsWritten} delivery legs stored (of ${rowsSeen} parsed, EQ/BE/BZ series)` };
  } catch (e) {
    return { ok: false, dateKey: key, rowsSeen: 0, rowsWritten: 0, note: `bhavcopy fetch failed: ${(e as Error)?.message ?? "unknown error"}` };
  }
}

function toInt(v: string): number | null {
  if (v === "-" || v === "") return null;
  const n = Number.parseInt(v, 10);
  return Number.isFinite(n) && n >= 0 ? n : null;
}

export async function backfillBhavcopyDelivery(days = 5): Promise<BhavcopyFetchResult[]> {
  const out: BhavcopyFetchResult[] = [];
  const d = new Date();
  let tried = 0;
  let calendarDaysWalked = 0;

  while (tried < days && calendarDaysWalked < 14) {
    const key = istDateKey(d);

    const keyDow = new Date(`${key}T00:00:00Z`).getUTCDay();
    if (keyDow !== 0 && keyDow !== 6) {
      tried++;
      out.push(await fetchBhavcopyDelivery(key));
      if (tried < days) await new Promise((r) => setTimeout(r, BACKFILL_GAP_MS));
    }
    d.setTime(d.getTime() - 86_400_000);
    calendarDaysWalked++;
  }
  return out;
}

export interface UniverseDeliveryRead {
  asOfKey: string | null;
  universeCount: number;

  universeMedianPercentilePct: number | null;

  medianDeliveryPct: number | null;

  notable: Array<{ ticker: string; reading: DeliveryReading }>;
  note: string;
}

export async function getUniverseDeliveryRead(dateKey?: string): Promise<UniverseDeliveryRead> {
  try {
    let key = dateKey ?? null;
    if (key === null) {
      const latest = await db.deliveryStatRow.findFirst({ orderBy: { dateKey: "desc" }, select: { dateKey: true } });
      key = latest?.dateKey ?? null;
    }
    if (key === null) {
      return { asOfKey: null, universeCount: 0, universeMedianPercentilePct: null, medianDeliveryPct: null, notable: [], note: "no delivery legs stored yet — run FETCH ALL (the bhavcopy leg) first; the reading abstains, never guesses" };
    }
    const dayRows = await db.deliveryStatRow.findMany({
      where: { dateKey: key, deliveryPct: { not: null } },
      orderBy: { ticker: "asc" },
      select: { ticker: true, deliveryPct: true },
    });
    if (dayRows.length === 0) {
      return { asOfKey: key, universeCount: 0, universeMedianPercentilePct: null, medianDeliveryPct: null, notable: [], note: `no non-blank delivery percentages stored for ${key}` };
    }
    const tickers = dayRows.map((r) => r.ticker);
    const history = await db.deliveryStatRow.findMany({
      where: { ticker: { in: tickers }, deliveryPct: { not: null } },
      orderBy: { dateKey: "asc" },
      select: { ticker: true, deliveryPct: true },
    });
    const histByTicker = new Map<string, number[]>();
    for (const h of history) {
      let arr = histByTicker.get(h.ticker);
      if (!arr) {
        arr = [];
        histByTicker.set(h.ticker, arr);
      }
      arr.push(h.deliveryPct as number);
    }
    const percentiles: number[] = [];
    const readings: Array<{ ticker: string; reading: DeliveryReading }> = [];
    for (const r of dayRows) {
      const reading = deliveryReading({ latestPct: r.deliveryPct, history: histByTicker.get(r.ticker) ?? [], priceChangePct: null });
      readings.push({ ticker: r.ticker, reading });
      if (reading.percentilePct !== null) percentiles.push(reading.percentilePct);
    }
    percentiles.sort((a, b) => a - b);
    const medianPct = percentiles.length ? percentiles[Math.floor(percentiles.length / 2)]! : null;
    const raws = dayRows.map((r) => r.deliveryPct as number).sort((a, b) => a - b);
    const notable = [...readings]
      .sort((a, b) => (b.reading.percentilePct ?? -1) - (a.reading.percentilePct ?? -1))
      .slice(0, 5);
    return {
      asOfKey: key,
      universeCount: dayRows.length,
      universeMedianPercentilePct: medianPct,
      medianDeliveryPct: raws[Math.floor(raws.length / 2)] ?? null,
      notable,
      note: `${dayRows.length} scrips read on ${key}${percentiles.length ? ` · ${percentiles.length} with ≥ 10 own-history observations` : " · too little own-history for percentiles (the tilt leg abstains)"}`,
    };
  } catch {
    return { asOfKey: null, universeCount: 0, universeMedianPercentilePct: null, medianDeliveryPct: null, notable: [], note: "the delivery read failed — the reading abstains" };
  }
}

export interface DeliverySeriesRow {
  dateKey: string;
  deliveryPct: number | null;

  lane: "nse" | "nse-archive" | "bse";
}

export async function loadDeliveryPctSeries(ticker: string, take = 90): Promise<DeliverySeriesRow[]> {
  const t = ticker.trim().toUpperCase();
  const nseRows: Array<{ dateKey: string; deliveryPct: number | null }> = [];
  try {
    nseRows.push(
      ...(await db.deliveryStatRow.findMany({
        where: { ticker: t },
        orderBy: { dateKey: "desc" },
        take,
        select: { dateKey: true, deliveryPct: true },
      })),
    );
  } catch {
  }
  const out: DeliverySeriesRow[] = nseRows.map((r) => ({ dateKey: r.dateKey, deliveryPct: r.deliveryPct, lane: "nse" }));
  if (out.length < take) {
    try {
      const nseDates = new Set(out.map((r) => r.dateKey));
      const archiveRows = await db.bhavcopyArchiveRow.findMany({
        where: { symbol: t, series: { in: ["EQ", "BE", "BZ"] }, dateKey: { notIn: [...nseDates] } },
        orderBy: { dateKey: "desc" },
        take: take - out.length,
        select: { dateKey: true, deliveryPct: true },
      });
      for (const r of archiveRows) {
        if (r.deliveryPct == null || !Number.isFinite(r.deliveryPct)) continue;
        out.push({ dateKey: r.dateKey, deliveryPct: r.deliveryPct, lane: "nse-archive" });
      }
    } catch {
    }
  }
  if (out.length >= take) return out;

  try {
    const nseDates = new Set(out.map((r) => r.dateKey));
    const scripRows = await db.bseBhavcopyRow.findMany({
      where: { ticker: t },
      distinct: ["scripCode"],
      take: 4,
      select: { scripCode: true },
    });
    const codes = scripRows.map((r) => r.scripCode).filter(Boolean);
    if (codes.length) {
      const bseRows = await db.bseDeliveryRow.findMany({
        where: { scripCode: { in: codes }, dateKey: { notIn: [...nseDates] } },
        orderBy: { dateKey: "desc" },
        take: take - out.length,
        select: { dateKey: true, deliveryPct: true },
      });
      for (const r of bseRows) {
        if (r.deliveryPct == null || !Number.isFinite(r.deliveryPct)) continue;
        out.push({ dateKey: r.dateKey, deliveryPct: r.deliveryPct, lane: "bse" });
      }
    }
  } catch {
  }
  out.sort((a, b) => (a.dateKey < b.dateKey ? 1 : a.dateKey > b.dateKey ? -1 : 0));
  return out.slice(0, take);
}
