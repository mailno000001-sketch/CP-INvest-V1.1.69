import { db } from "@/lib/db";
import { istDateKey } from "./market-indicators";
import { splitCsvLine } from "./csv-line";

import { httpFetch, readBodyBoundedAsBytes } from "./http";
import { toIsoDateKey as sharedToIsoDateKey } from "./nse-csv-dates";

import { unzipSync, strFromU8 } from "fflate";

const FETCH_TIMEOUT_MS = 20_000;
const USER_AGENT = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/133.0.0.0 Safari/537.36";

const BACKFILL_GAP_MS = 1_500;

const KEEP_INSTRUMENTS = new Set(["FUTIDX", "FUTSTK", "OPTIDX", "OPTSTK"]);

const STORED_INSTRUMENTS = new Set(["FUTIDX", "FUTSTK"]);

const FUT_SENTINEL_STRIKE = 0;
const FUT_SENTINEL_OPTTYPE = "";

export interface FoFetchResult {
  ok: boolean;
  dateKey: string;
  rowsSeen: number;
  rowsWritten: number;

  rowsSkippedOptions?: number;
  note: string;
}

export function foCsvUrlFor(dateKey: string): string {
  const d = new Date(`${dateKey}T00:00:00Z`);
  const day = String(d.getUTCDate()).padStart(2, "0");
  const mon = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"][d.getUTCMonth()]!;
  const yr = d.getUTCFullYear();
  return `https://archives.nseindia.com/content/historical/DERIVATIVES/${yr}/${mon}/fo${day}${mon}${yr}bhav.csv.zip`;
}

function toFloat(v: string | undefined): number | null {
  if (v === undefined || v === "-" || v === "") return null;
  const n = Number.parseFloat(v);
  return Number.isFinite(n) && n >= 0 ? n : null;
}

function toInt(v: string | undefined): bigint | null {
  if (v === undefined || v === "-" || v === "") return null;
  const n = Number.parseInt(v.replace(/,/g, ""), 10);
  return Number.isFinite(n) && n >= 0 ? BigInt(n) : null;
}

function toIntSigned(v: string | undefined): bigint | null {
  if (v === undefined || v === "-" || v === "") return null;
  const n = Number.parseInt(v.replace(/,/g, ""), 10);
  return Number.isFinite(n) ? BigInt(n) : null;
}

const toIsoDateKey = sharedToIsoDateKey;

export interface ParsedFoRow {
  symbol: string;
  instrument: string;
  expiryDateKey: string;

  strikePrice: number;
  optionType: string;
  openPrice: number | null;
  highPrice: number | null;
  lowPrice: number | null;
  closePrice: number | null;
  settlePrice: number | null;
  openInterest: bigint | null;
  changeInOi: bigint | null;
  contractValue: number | null;
  lotSize: number | null;
  openInterestValue: number | null;
}

export function mapFoRow(cols: string[], idx: Record<string, number>): ParsedFoRow | null {
  const at = (name: string): string | undefined => {
    const i = idx[name];
    return i !== undefined && i >= 0 && i < cols.length ? cols[i] : undefined;
  };
  const symbol = (at("SYMBOL") ?? "").toUpperCase();
  const instrument = (at("INSTRUMENT") ?? "").toUpperCase();
  if (!/^[A-Z0-9.\-_&]{1,32}$/.test(symbol)) return null;
  if (!KEEP_INSTRUMENTS.has(instrument)) return null;
  const expiryDateKey = toIsoDateKey(at("EXPIRY_DT"));
  if (!expiryDateKey) return null;

  const optTypeRaw = (at("OPTION_TYPE") ?? "").trim().toUpperCase();
  const strikeRaw = toFloat(at("STRIKE_PR"));
  const isOpt = instrument === "OPTIDX" || instrument === "OPTSTK";
  if (isOpt && (optTypeRaw !== "CE" && optTypeRaw !== "PE")) return null;
  if (isOpt && (strikeRaw === null || strikeRaw <= 0)) return null;
  return {
    symbol,
    instrument,
    expiryDateKey,

    strikePrice: isOpt ? strikeRaw ?? FUT_SENTINEL_STRIKE : FUT_SENTINEL_STRIKE,
    optionType: isOpt ? optTypeRaw : FUT_SENTINEL_OPTTYPE,
    openPrice: toFloat(at("OPEN_PRICE")),
    highPrice: toFloat(at("HIGH_PRICE")),
    lowPrice: toFloat(at("LOW_PRICE")),
    closePrice: toFloat(at("CLOSE_PRICE")),
    settlePrice: toFloat(at("SETTLE_PRICE")),
    openInterest: toInt(at("OPEN_INT")),
    changeInOi: toIntSigned(at("CHNG_IN_OI")),
    contractValue: toFloat(at("CONTRACTS")),

    lotSize: idx["LOT_SIZE"] !== undefined && idx["LOT_SIZE"] >= 0 ? (() => { const n = Number.parseInt(at("LOT_SIZE") ?? "-", 10); return Number.isFinite(n) && n > 0 ? n : null; })() : null,

    openInterestValue: idx["OPEN_INT_VALUE"] !== undefined && idx["OPEN_INT_VALUE"] >= 0 ? toFloat(at("OPEN_INT_VALUE")) : null,
  };
}

export async function fetchBhavcopyFo(dateKey?: string): Promise<FoFetchResult> {
  const key = dateKey ?? istDateKey(new Date());
  try {
    const res = await httpFetch(foCsvUrlFor(key), {
      headers: { "User-Agent": USER_AGENT, Accept: "application/zip,*/*" },
      timeoutMs: FETCH_TIMEOUT_MS,
    });
    if (res.status === 403 || res.status === 401) {
      return { ok: false, dateKey: key, rowsSeen: 0, rowsWritten: 0, note: `NSE derivatives archives refused the request (HTTP ${res.status}) — retry later (live-probe from the owner's desktop per the module header); the day stays honestly absent` };
    }
    if (res.status === 404) {
      return { ok: false, dateKey: key, rowsSeen: 0, rowsWritten: 0, note: "no F&O bhavcopy for this date (a holiday or ahead of publication) — nothing stored, nothing guessed" };
    }
    if (!res.ok) {
      return { ok: false, dateKey: key, rowsSeen: 0, rowsWritten: 0, note: `NSE derivatives archives returned HTTP ${res.status}` };
    }

    const buf = new Uint8Array(await readBodyBoundedAsBytes(res, FETCH_TIMEOUT_MS));
    let files: Record<string, Uint8Array>;
    try {
      files = unzipSync(buf);
    } catch {
      return { ok: false, dateKey: key, rowsSeen: 0, rowsWritten: 0, note: "the response was not a readable ZIP — parse refused rather than mis-stored" };
    }
    const csvEntry = Object.keys(files).find((n) => n.toLowerCase().endsWith(".csv")) ?? Object.keys(files)[0];
    if (!csvEntry) {
      return { ok: false, dateKey: key, rowsSeen: 0, rowsWritten: 0, note: "the ZIP carried no CSV entry — parse refused rather than mis-stored" };
    }
    const csv = strFromU8(files[csvEntry]!);
    const lines = csv.split(/\r?\n/).filter((l) => l.trim().length > 0);
    if (lines.length < 2) {
      return { ok: false, dateKey: key, rowsSeen: 0, rowsWritten: 0, note: "the F&O bhavcopy response had no data rows" };
    }
    const header = splitCsvLine(lines[0]!, true).map((h) => h.toUpperCase());
    const idx: Record<string, number> = {};
    for (const name of ["INSTRUMENT", "SYMBOL", "EXPIRY_DT", "STRIKE_PR", "OPTION_TYPE", "OPEN_PRICE", "HIGH_PRICE", "LOW_PRICE", "CLOSE_PRICE", "SETTLE_PRICE", "OPEN_INT", "CHNG_IN_OI", "CONTRACTS", "LOT_SIZE", "OPEN_INT_VALUE"]) {
      idx[name] = header.indexOf(name);
    }
    if (idx["INSTRUMENT"]! < 0 || idx["SYMBOL"]! < 0 || idx["EXPIRY_DT"]! < 0) {
      return { ok: false, dateKey: key, rowsSeen: 0, rowsWritten: 0, note: "the CSV header did not match the documented F&O bhavcopy format — parse refused rather than mis-stored" };
    }
    let rowsSeen = 0;
    let rowsWritten = 0;
    let rowsSkippedOptions = 0;
    for (let i = 1; i < lines.length; i++) {
      const cols = splitCsvLine(lines[i]!, true);
      const row = mapFoRow(cols, idx);
      if (!row) continue;
      rowsSeen++;

      if (!STORED_INSTRUMENTS.has(row.instrument)) {
        rowsSkippedOptions++;
        continue;
      }

      await db.foBhavcopyRow.upsert({
        where: {
          symbol_instrument_expiryDateKey_strikePrice_optionType_dateKey: {
            symbol: row.symbol,
            instrument: row.instrument,
            expiryDateKey: row.expiryDateKey,
            strikePrice: row.strikePrice,
            optionType: row.optionType,
            dateKey: key,
          },
        },
        create: { ...row, dateKey: key, source: "nse-fo-bhavcopy" },
        update: {
          openPrice: row.openPrice,
          highPrice: row.highPrice,
          lowPrice: row.lowPrice,
          closePrice: row.closePrice,
          settlePrice: row.settlePrice,
          openInterest: row.openInterest,
          changeInOi: row.changeInOi,
          contractValue: row.contractValue,
          lotSize: row.lotSize,
          openInterestValue: row.openInterestValue,
        },
      });
      rowsWritten++;
    }
    if (rowsWritten === 0 && rowsSkippedOptions === 0) {
      return { ok: false, dateKey: key, rowsSeen, rowsWritten: 0, note: `parsed ${rowsSeen} rows but stored none (instrument/expiry guards) — the documented format may have shifted; parse refused rather than mis-stored` };
    }
    if (rowsWritten === 0 && rowsSkippedOptions > 0) {
      return { ok: false, dateKey: key, rowsSeen, rowsWritten: 0, rowsSkippedOptions, note: `parsed ${rowsSeen} rows — all per-strike option contracts, which are no longer stored (zero consumers — the audit's D-A decision); no futures rows on this file` };
    }
    return { ok: true, dateKey: key, rowsSeen, rowsWritten, rowsSkippedOptions, note: `${rowsWritten} futures contract row(s) stored (of ${rowsSeen} parsed${rowsSkippedOptions > 0 ? `; ${rowsSkippedOptions} per-strike option row(s) counted but NOT stored — zero consumers, per the audit's D-A decision` : ""})` };
  } catch (e) {
    return { ok: false, dateKey: key, rowsSeen: 0, rowsWritten: 0, note: `F&O bhavcopy fetch failed: ${(e as Error)?.message ?? "unknown error"}` };
  }
}

export async function backfillBhavcopyFo(days = 3): Promise<FoFetchResult[]> {
  const out: FoFetchResult[] = [];
  const d = new Date();
  let tried = 0;
  let calendarDaysWalked = 0;

  while (tried < days && calendarDaysWalked < 14) {
    const key = istDateKey(d);

    const keyDow = new Date(`${key}T00:00:00Z`).getUTCDay();
    if (keyDow !== 0 && keyDow !== 6) {
      tried++;
      out.push(await fetchBhavcopyFo(key));
      if (tried < days) await new Promise((r) => setTimeout(r, BACKFILL_GAP_MS));
    }
    d.setTime(d.getTime() - 86_400_000);
    calendarDaysWalked++;
  }
  return out;
}

export interface FoBasisRow {
  symbol: string;
  instrument: string;
  expiryDateKey: string;

  futPrice: number | null;

  spotClose: number | null;

  basisPct: number | null;

  openInterest: number | null;
}

export interface FoBasisRead {
  asOfKey: string | null;
  rows: FoBasisRow[];
  note: string;
}

export async function getFoBasisRead(): Promise<FoBasisRead> {
  try {
    const latest = await db.foBhavcopyRow.findMany({
      orderBy: { dateKey: "desc" },
      take: 1,
      select: { dateKey: true },
    });
    const asOfKey = latest[0]?.dateKey ?? null;
    if (!asOfKey) {
      return { asOfKey: null, rows: [], note: "no F&O bhavcopy days stored yet — run FETCH ALL (the market stage's F&O leg)" };
    }
    const futures = await db.foBhavcopyRow.findMany({
      where: { dateKey: asOfKey, instrument: { in: ["FUTIDX", "FUTSTK"] } },
      select: { symbol: true, instrument: true, expiryDateKey: true, settlePrice: true, closePrice: true, openInterest: true },
    });
    if (futures.length === 0) {
      return { asOfKey, rows: [], note: `no futures rows on ${asOfKey} — the basis read abstains` };
    }

    const spotRows = await db.bhavcopyArchiveRow.findMany({
      where: { dateKey: asOfKey, series: "EQ" },
      select: { symbol: true, close: true },
    });
    const spot = new Map(spotRows.map((r) => [r.symbol, r.close]));

    const near = new Map<string, (typeof futures)[number]>();
    for (const f of futures) {
      const cur = near.get(f.symbol);
      if (!cur || f.expiryDateKey < cur.expiryDateKey) near.set(f.symbol, f);
    }
    const rows: FoBasisRow[] = [];
    for (const f of near.values()) {
      const futPrice = f.settlePrice ?? f.closePrice ?? null;
      const spotClose = spot.get(f.symbol) ?? null;
      const basisPct = futPrice !== null && spotClose !== null && spotClose > 0 ? ((futPrice - spotClose) / spotClose) * 100 : null;
      rows.push({ symbol: f.symbol, instrument: f.instrument, expiryDateKey: f.expiryDateKey, futPrice, spotClose, basisPct, openInterest: f.openInterest == null ? null : Number(f.openInterest) });
    }
    rows.sort((a, b) => (b.basisPct ?? -Infinity) - (a.basisPct ?? -Infinity));
    return { asOfKey, rows, note: `${rows.length} symbol(s): the near-expiry futures settle vs the same-day spot close (EQ-series join; index futures carry no spot — basis honestly null)` };
  } catch {
    return { asOfKey: null, rows: [], note: "the F&O basis read failed — honest empties, never guesses" };
  }
}

export interface FoRolloverRow {
  symbol: string;
  asOfKey: string;
  nearExpiryKey: string;
  nextExpiryKey: string | null;
  nearOi: number | null;
  nextOi: number | null;

  nextSharePct: number | null;

  inExpiryWeek: boolean;
}

export interface FoRolloverRead {
  asOfKey: string | null;
  rows: FoRolloverRow[];
  note: string;
}

export async function getFoRolloverRead(): Promise<FoRolloverRead> {
  try {
    const latest = await db.foBhavcopyRow.findMany({
      orderBy: { dateKey: "desc" },
      take: 1,
      select: { dateKey: true },
    });
    const asOfKey = latest[0]?.dateKey ?? null;
    if (!asOfKey) {
      return { asOfKey: null, rows: [], note: "no F&O bhavcopy days stored yet — run FETCH ALL (the market stage's F&O leg)" };
    }
    const futures = await db.foBhavcopyRow.findMany({
      where: { dateKey: asOfKey, instrument: { in: ["FUTIDX", "FUTSTK"] } },
      select: { symbol: true, expiryDateKey: true, openInterest: true },
    });
    if (futures.length === 0) {
      return { asOfKey, rows: [], note: `no futures rows on ${asOfKey} — the rollover read abstains` };
    }
    const bySymbol = new Map<string, Array<{ expiryDateKey: string; openInterest: bigint | null }>>();
    for (const f of futures) {
      const arr = bySymbol.get(f.symbol) ?? [];
      arr.push({ expiryDateKey: f.expiryDateKey, openInterest: f.openInterest });
      bySymbol.set(f.symbol, arr);
    }
    const rows: FoRolloverRow[] = [];
    for (const [symbol, arr] of bySymbol) {
      arr.sort((a, b) => (a.expiryDateKey < b.expiryDateKey ? -1 : 1));
      const near = arr[0]!;
      const next = arr[1] ?? null;
      const nearOi = near.openInterest == null ? null : Number(near.openInterest);
      const nextOi = next == null || next.openInterest == null ? null : Number(next.openInterest);
      const combined = nearOi != null && nextOi != null ? nearOi + nextOi : null;
      const nextSharePct = combined !== null && combined > 0 ? (nextOi! / combined) * 100 : null;
      const daysToExpiry = Math.round((Date.parse(`${near.expiryDateKey}T00:00:00Z`) - Date.parse(`${asOfKey}T00:00:00Z`)) / 86_400_000);
      rows.push({
        symbol,
        asOfKey,
        nearExpiryKey: near.expiryDateKey,
        nextExpiryKey: next?.expiryDateKey ?? null,
        nearOi,
        nextOi,
        nextSharePct,
        inExpiryWeek: daysToExpiry >= 0 && daysToExpiry <= 7,
      });
    }
    rows.sort((a, b) => (b.nextSharePct ?? -Infinity) - (a.nextSharePct ?? -Infinity));
    return { asOfKey, rows, note: `${rows.length} symbol(s): the next-expiry share of the front-two futures OI (the rollover migration; expiry-week rows flagged)` };
  } catch {
    return { asOfKey: null, rows: [], note: "the F&O rollover read failed — honest empties, never guesses" };
  }
}
