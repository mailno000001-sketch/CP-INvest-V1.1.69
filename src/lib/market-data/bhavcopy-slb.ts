import { db } from "@/lib/db";

import { httpFetch, readBodyBounded } from "./http";
import { istDateKey } from "./market-indicators";
import { splitCsvLine } from "./csv-line";

const FETCH_TIMEOUT_MS = 20_000;
const USER_AGENT = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/133.0.0.0 Safari/537.36";

const BACKFILL_GAP_MS = 1_200;

const SLB_URL = "https://archives.nseindia.com/content/ncr/slb_";

export interface SlbFetchResult {
  ok: boolean;
  dateKey: string;
  rowsSeen: number;
  rowsWritten: number;
  note: string;
}

export function slbCsvUrlFor(dateKey: string): string {
  const d = new Date(`${dateKey}T00:00:00Z`);
  const day = String(d.getUTCDate()).padStart(2, "0");
  const mon = String(d.getUTCMonth() + 1).padStart(2, "0");
  return `${SLB_URL}${day}${mon}${d.getUTCFullYear()}.csv`;
}

function toInt(v: string | undefined): bigint | null {
  if (v === undefined || v === "-" || v === "") return null;
  const n = Number.parseInt(v.replace(/,/g, ""), 10);
  return Number.isFinite(n) && n >= 0 ? BigInt(n) : null;
}

function toFloat(v: string | undefined): number | null {
  if (v === undefined || v === "-" || v === "") return null;
  const n = Number.parseFloat(v);
  return Number.isFinite(n) && n >= 0 ? n : null;
}

export interface ParsedSlbRow {
  symbol: string;
  lendableQty: bigint | null;
  borrowedQty: bigint | null;
  demandQty: bigint | null;
  lendingFeePct: number | null;
}

export function mapSlbRow(cols: string[], idx: { symbol: number; lendable: number; borrowed: number; demand: number; fee: number }): ParsedSlbRow | null {
  const at = (i: number): string | undefined => (i >= 0 && i < cols.length ? cols[i] : undefined);
  const symbol = (at(idx.symbol) ?? "").toUpperCase();
  if (!/^[A-Z0-9.\-_&]{1,32}$/.test(symbol)) return null;
  return {
    symbol,
    lendableQty: toInt(at(idx.lendable)),
    borrowedQty: toInt(at(idx.borrowed)),
    demandQty: toInt(at(idx.demand)),
    lendingFeePct: toFloat(at(idx.fee)),
  };
}

export async function fetchBhavcopySlb(dateKey?: string): Promise<SlbFetchResult> {
  const key = dateKey ?? istDateKey(new Date());
  try {
    const res = await httpFetch(slbCsvUrlFor(key), {
      headers: { "User-Agent": USER_AGENT, Accept: "text/csv,*/*" },
      timeoutMs: FETCH_TIMEOUT_MS,
    });
    if (res.status === 403 || res.status === 401) {
      return { ok: false, dateKey: key, rowsSeen: 0, rowsWritten: 0, note: `NSE archives refused the request (HTTP ${res.status}) — retry later; the session stays honestly absent` };
    }
    if (res.status === 404) {

      return { ok: false, dateKey: key, rowsSeen: 0, rowsWritten: 0, note: "no SLB file at the candidate URL (a holiday, ahead of publication, or the filename candidate not yet confirmed by the owner's desktop live-probe) — nothing stored, nothing guessed" };
    }
    if (!res.ok) {
      return { ok: false, dateKey: key, rowsSeen: 0, rowsWritten: 0, note: `NSE archives returned HTTP ${res.status}` };
    }
    const csv = await readBodyBounded(res, FETCH_TIMEOUT_MS);
    const lines = csv.split(/\r?\n/).filter((l) => l.trim().length > 0);
    if (lines.length < 2) {
      return { ok: false, dateKey: key, rowsSeen: 0, rowsWritten: 0, note: "the SLB response had no data rows" };
    }
    const header = splitCsvLine(lines[0]!, true).map((h) => h.toUpperCase());

    const idx = {
      symbol: header.findIndex((h) => h === "SYMBOL" || h === "SYM" || h.endsWith("SYMBOL")),
      lendable: header.findIndex((h) => h.includes("LENDABLE")),
      borrowed: header.findIndex((h) => h.includes("BORROWED") || h.includes("BORROW")),
      demand: header.findIndex((h) => h.includes("DEMAND")),
      fee: header.findIndex((h) => h.includes("FEE") || h.includes("RATE")),
    };
    if (idx.symbol < 0 || (idx.lendable < 0 && idx.borrowed < 0 && idx.demand < 0)) {
      return { ok: false, dateKey: key, rowsSeen: 0, rowsWritten: 0, note: "the CSV header did not match the documented SLB session format — parse refused rather than mis-stored" };
    }
    let rowsSeen = 0;
    let rowsWritten = 0;
    for (let i = 1; i < lines.length; i++) {
      const cols = splitCsvLine(lines[i]!, true);
      const row = mapSlbRow(cols, idx);
      if (!row) continue;
      rowsSeen++;
      await db.slbBhavcopyRow.upsert({
        where: { symbol_dateKey: { symbol: row.symbol, dateKey: key } },
        create: { ...row, dateKey: key, source: "nse-slb-bhavcopy" },
        update: {
          lendableQty: row.lendableQty,
          borrowedQty: row.borrowedQty,
          demandQty: row.demandQty,
          lendingFeePct: row.lendingFeePct,
        },
      });
      rowsWritten++;
    }
    if (rowsWritten === 0) {
      return { ok: false, dateKey: key, rowsSeen, rowsWritten: 0, note: `parsed ${rowsSeen} rows but stored none (symbol guards)` };
    }
    return { ok: true, dateKey: key, rowsSeen, rowsWritten, note: `${rowsWritten} SLB session row(s) stored (of ${rowsSeen} parsed)` };
  } catch (e) {
    return { ok: false, dateKey: key, rowsSeen: 0, rowsWritten: 0, note: `SLB bhavcopy fetch failed: ${(e as Error)?.message ?? "unknown error"}` };
  }
}

export async function backfillBhavcopySlb(days = 3): Promise<SlbFetchResult[]> {
  const out: SlbFetchResult[] = [];
  const d = new Date();
  let tried = 0;
  let calendarDaysWalked = 0;

  while (tried < days && calendarDaysWalked < 14) {
    const key = istDateKey(d);

    const keyDow = new Date(`${key}T00:00:00Z`).getUTCDay();
    if (keyDow !== 0 && keyDow !== 6) {
      tried++;
      out.push(await fetchBhavcopySlb(key));
      if (tried < days) await new Promise((r) => setTimeout(r, BACKFILL_GAP_MS));
    }
    d.setTime(d.getTime() - 86_400_000);
    calendarDaysWalked++;
  }
  return out;
}

export interface SlbReadRow {
  symbol: string;
  lendableQty: bigint | null;
  borrowedQty: bigint | null;
  demandQty: bigint | null;
  lendingFeePct: number | null;
}

export interface SlbRead {
  asOfKey: string | null;

  topBorrowed: SlbReadRow[];

  topFees: SlbReadRow[];
  note: string;
}

export async function getSlbRead(): Promise<SlbRead> {
  try {
    const latest = await db.slbBhavcopyRow.findMany({
      orderBy: { dateKey: "desc" },
      take: 1,
      select: { dateKey: true },
    });
    const asOfKey = latest[0]?.dateKey ?? null;
    if (!asOfKey) {
      return { asOfKey: null, topBorrowed: [], topFees: [], note: "no SLB sessions stored yet — run FETCH ALL (the market stage's SLB leg); until the owner's desktop live-probe confirms the URL, the read stays honestly empty" };
    }
    const [topBorrowed, topFees] = await Promise.all([
      db.slbBhavcopyRow.findMany({
        where: { dateKey: asOfKey, borrowedQty: { not: null } },
        orderBy: { borrowedQty: "desc" },
        take: 10,
        select: { symbol: true, lendableQty: true, borrowedQty: true, demandQty: true, lendingFeePct: true },
      }),
      db.slbBhavcopyRow.findMany({
        where: { dateKey: asOfKey, lendingFeePct: { not: null } },
        orderBy: { lendingFeePct: "desc" },
        take: 10,
        select: { symbol: true, lendableQty: true, borrowedQty: true, demandQty: true, lendingFeePct: true },
      }),
    ]);
    return {
      asOfKey,
      topBorrowed,
      topFees,
      note: topBorrowed.length === 0 && topFees.length === 0
        ? `the ${asOfKey} session stored rows but none carry borrowed quantity or fee — the read abstains`
        : `session ${asOfKey}: top borrowed + top fee rows (the short-financing tape)`,
    };
  } catch {
    return { asOfKey: null, topBorrowed: [], topFees: [], note: "the SLB read failed — honest empties, never guesses" };
  }
}
