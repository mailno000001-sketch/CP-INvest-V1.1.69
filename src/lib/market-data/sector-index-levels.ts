import { db } from "@/lib/db";
import { istDateKey, persistIndicatorPoints } from "./market-indicators";
import { splitCsvLine } from "./csv-line";

import { httpFetch, readBodyBounded } from "./http";
import { toIsoDateKey as sharedToIsoDateKey } from "./nse-csv-dates";

import {
  NIFTY_PE_NAME,
  NIFTY_PB_NAME,
  NIFTY_DY_NAME,
  NIFTY_PE_BAND,
  NIFTY_PB_BAND,
  NIFTY_DY_BAND,
} from "./index-valuation";

const FETCH_TIMEOUT_MS = 20_000;
const USER_AGENT = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/133.0.0.0 Safari/537.36";

const BACKFILL_GAP_MS = 1_500;

export interface SectorIndexAllowEntry {

  name: string;

  key: string;
}

export const SECTOR_INDEX_ALLOWLIST: readonly SectorIndexAllowEntry[] = [

  { name: "Nifty 50", key: "nifty-50" },
  { name: "Nifty Next 50", key: "nifty-next-50" },
  { name: "Nifty 100", key: "nifty-100" },
  { name: "Nifty 200", key: "nifty-200" },
  { name: "Nifty 500", key: "nifty-500" },
  { name: "Nifty Midcap 150", key: "nifty-midcap-150" },
  { name: "Nifty Smallcap 250", key: "nifty-smallcap-250" },
  { name: "Nifty Midsmall 400", key: "nifty-midsmall-400" },
  { name: "India VIX", key: "india-vix" },

  { name: "Nifty IT", key: "nifty-it" },
  { name: "Nifty Bank", key: "nifty-bank" },
  { name: "Nifty Financial Services", key: "nifty-financial-services" },
  { name: "Nifty Private Bank", key: "nifty-private-bank" },
  { name: "Nifty PSU Bank", key: "nifty-psu-bank" },
  { name: "Nifty Auto", key: "nifty-auto" },
  { name: "Nifty FMCG", key: "nifty-fmcg" },
  { name: "Nifty Consumer Durables", key: "nifty-consumer-durables" },
  { name: "Nifty Pharma", key: "nifty-pharma" },
  { name: "Nifty Healthcare Index", key: "nifty-healthcare-index" },
  { name: "Nifty Metal", key: "nifty-metal" },
  { name: "Nifty Energy", key: "nifty-energy" },
  { name: "Nifty Oil & Gas", key: "nifty-oil-gas" },
  { name: "Nifty Realty", key: "nifty-realty" },
  { name: "Nifty Media", key: "nifty-media" },
  { name: "Nifty Services Sector", key: "nifty-services-sector" },
  { name: "Nifty Commodities", key: "nifty-commodities" },
  { name: "Nifty Infrastructure", key: "nifty-infrastructure" },
  { name: "Nifty Consumption", key: "nifty-consumption" },
  { name: "Nifty Dividend Opportunities 50", key: "nifty-dividend-opportunities-50" },

  { name: "Nifty Corporate Bond Index", key: "nifty-corporate-bond" },
  { name: "Nifty 10 Yr Benchmark G-Sec", key: "nifty-10yr-benchmark-gsec" },
];

const ALLOW_BY_NORM_NAME = new Map<string, SectorIndexAllowEntry>(
  SECTOR_INDEX_ALLOWLIST.map((e) => [normIndexName(e.name), e]),
);

function normIndexName(raw: string): string {
  return raw.trim().toLowerCase().replace(/\s+/g, " ");
}

export function indCloseAllUrlFor(dateKey: string): string {
  const d = new Date(`${dateKey}T00:00:00Z`);
  const day = String(d.getUTCDate()).padStart(2, "0");
  const mon = String(d.getUTCMonth() + 1).padStart(2, "0");
  const yr = d.getUTCFullYear();
  return `https://archives.nseindia.com/content/indices/ind_close_all_${day}${mon}${yr}.csv`;
}

const toIsoDateKey = sharedToIsoDateKey;

function toFloat(v: string | undefined): number | null {
  if (v === undefined) return null;
  const t = v.trim();
  if (t === "" || t === "-") return null;
  const n = Number.parseFloat(t.replace(/,/g, ""));
  return Number.isFinite(n) ? n : null;
}

function toCount(v: string | undefined): bigint | null {
  if (v === undefined) return null;
  const t = v.trim();
  if (t === "" || t === "-") return null;
  const n = Number.parseInt(t.replace(/,/g, ""), 10);
  return Number.isFinite(n) && n >= 0 ? BigInt(n) : null;
}

function normCell(c: string): string {
  return c.toUpperCase().replace(/[^A-Z0-9]/g, "");
}

function headerIndex(header: string[], aliases: string[]): number {
  for (const a of aliases) {
    const i = header.indexOf(a);
    if (i >= 0) return i;
  }
  return -1;
}

export interface ParsedSectorIndexRow {
  indexKey: string;

  indexName: string;

  dateKey: string | null;
  open: number | null;
  high: number | null;
  low: number | null;
  close: number;
  volume: bigint | null;
  turnoverCrore: number | null;

  pe: number | null;

  pb: number | null;

  divYield: number | null;
}

export interface SectorIndexParseResult {
  rows: ParsedSectorIndexRow[];

  rowsSeen: number;

  missing: string[];
  note: string;
}

export function parseSectorIndexCsv(csv: string): SectorIndexParseResult {
  const refuse = (note: string): SectorIndexParseResult => ({ rows: [], rowsSeen: 0, missing: [], note });
  const lines = csv.split(/\r?\n/).filter((l) => l.trim().length > 0);
  if (lines.length < 2) return refuse("the file had no data rows");
  const header = splitCsvLine(lines[0]!, true).map(normCell);
  const iName = headerIndex(header, ["INDEXNAME", "INDEX"]);
  const iDate = headerIndex(header, ["INDEXDATE", "DATE"]);
  const iOpen = headerIndex(header, ["OPEN", "OPENPRICE"]);
  const iHigh = headerIndex(header, ["HIGH", "HIGHPRICE"]);
  const iLow = headerIndex(header, ["LOW", "LOWPRICE"]);
  const iClose = headerIndex(header, ["CLOSE", "CLOSEPRICE", "CLOSINGPRICE"]);
  const iVol = headerIndex(header, ["VOLUME", "VOL"]);
  const iTurn = headerIndex(header, ["TURNOVER", "TURNOVERCR", "TURNOVERRSCR"]);

  const iPe = headerIndex(header, ["PE", "PERATIO", "PRICEEARNINGS"]);
  const iPb = headerIndex(header, ["PB", "PBRATIO", "PRICEBOOK"]);
  const iDy = headerIndex(header, ["DIVYIELD", "DIVYLD", "DIVIDENDYIELD"]);
  if (iName < 0 || iClose < 0) {
    return refuse("the CSV header did not match the documented ind_close_all format — parse refused rather than mis-stored");
  }
  const maxIdx = Math.max(iName, iDate, iOpen, iHigh, iLow, iClose, iVol, iTurn, iPe, iPb, iDy);
  const rows: ParsedSectorIndexRow[] = [];
  const seen = new Set<string>();
  let rowsSeen = 0;
  for (let i = 1; i < lines.length; i++) {
    const cols = splitCsvLine(lines[i]!, true);
    if (cols.length <= maxIdx) continue;
    const entry = ALLOW_BY_NORM_NAME.get(normIndexName(cols[iName]!));
    if (!entry) continue;
    rowsSeen++;
    if (seen.has(entry.key)) continue;
    const close = toFloat(cols[iClose]);
    if (close === null || !(close > 0)) continue;
    seen.add(entry.key);
    rows.push({
      indexKey: entry.key,
      indexName: cols[iName]!.trim(),
      dateKey: iDate >= 0 ? toIsoDateKey(cols[iDate]) : null,
      open: iOpen >= 0 ? toFloat(cols[iOpen]) : null,
      high: iHigh >= 0 ? toFloat(cols[iHigh]) : null,
      low: iLow >= 0 ? toFloat(cols[iLow]) : null,
      close,
      volume: iVol >= 0 ? toCount(cols[iVol]) : null,
      turnoverCrore: iTurn >= 0 ? toFloat(cols[iTurn]) : null,
      pe: iPe >= 0 ? toFloat(cols[iPe]) : null,
      pb: iPb >= 0 ? toFloat(cols[iPb]) : null,
      divYield: iDy >= 0 ? toFloat(cols[iDy]) : null,
    });
  }
  const missing = SECTOR_INDEX_ALLOWLIST.filter((e) => !seen.has(e.key)).map((e) => e.key);
  if (rows.length === 0) {
    return { rows, rowsSeen, missing, note: `no allow-listed index rows parsed (${rowsSeen} allow-listed rows seen failed the gates) — parse refused rather than mis-stored` };
  }
  return { rows, rowsSeen, missing, note: "" };
}

export interface SectorIndexFetchResult {
  ok: boolean;

  dateKey: string;

  storedDateKey: string | null;
  rowsSeen: number;
  rowsWritten: number;

  missing: string[];
  note: string;
}

export async function fetchSectorIndexLevels(dateKey?: string): Promise<SectorIndexFetchResult> {
  const key = dateKey ?? istDateKey(new Date());
  const fail = (note: string): SectorIndexFetchResult => ({ ok: false, dateKey: key, storedDateKey: null, rowsSeen: 0, rowsWritten: 0, missing: [], note });
  try {
    const res = await httpFetch(indCloseAllUrlFor(key), {
      headers: {
        "User-Agent": USER_AGENT,
        Accept: "text/csv,*/*",
        "Accept-Language": "en-US,en;q=0.9",
        Referer: "https://www.nseindia.com/",
      },
      timeoutMs: FETCH_TIMEOUT_MS,
    });
    if (res.status === 403 || res.status === 401) {
      return fail(`NSE archives refused the request (HTTP ${res.status}) — the Akamai datacenter wall every NSE leg reports honestly (live-probe 2026-11-03); the desktop build fetches this leg; the day stays honestly absent`);
    }
    if (res.status === 404) {
      return fail("no index-close file for this date (a weekend/holiday or ahead of publication) — nothing stored, nothing guessed");
    }
    if (!res.ok) {
      return fail(`NSE archives returned HTTP ${res.status}`);
    }
    const csv = await readBodyBounded(res, FETCH_TIMEOUT_MS);
    const parsed = parseSectorIndexCsv(csv);
    if (parsed.rows.length === 0) {
      return fail(parsed.note);
    }

    const fileDateKey = parsed.rows.find((r) => r.dateKey !== null)?.dateKey ?? null;
    const stamped = fileDateKey === null;
    const storeKey = fileDateKey ?? key;
    let rowsWritten = 0;
    for (const r of parsed.rows) {
      await db.sectorIndexPoint.upsert({
        where: { indexKey_dateKey: { indexKey: r.indexKey, dateKey: r.dateKey ?? storeKey } },
        create: {
          indexKey: r.indexKey,
          indexName: r.indexName,
          dateKey: r.dateKey ?? storeKey,
          open: r.open,
          high: r.high,
          low: r.low,
          close: r.close,
          volume: r.volume,
          turnoverCrore: r.turnoverCrore,
          source: "nse-ind-close-all",
        },
        update: {
          indexName: r.indexName,
          open: r.open,
          high: r.high,
          low: r.low,
          close: r.close,
          volume: r.volume,
          turnoverCrore: r.turnoverCrore,
        },
      });
      rowsWritten++;
    }

    let valuationStored = 0;
    try {
      const niftyRow = parsed.rows.find((r) => r.indexKey === "nifty-50");
      if (niftyRow) {
        const toStore: Array<{ name: string; value: number | null; source?: string }> = [];
        if (niftyRow.pe != null && niftyRow.pe >= NIFTY_PE_BAND.min && niftyRow.pe <= NIFTY_PE_BAND.max) {
          toStore.push({ name: NIFTY_PE_NAME, value: niftyRow.pe, source: "nse-ind-close-all" });
        }
        if (niftyRow.pb != null && niftyRow.pb >= NIFTY_PB_BAND.min && niftyRow.pb <= NIFTY_PB_BAND.max) {
          toStore.push({ name: NIFTY_PB_NAME, value: niftyRow.pb, source: "nse-ind-close-all" });
        }
        if (niftyRow.divYield != null && niftyRow.divYield >= NIFTY_DY_BAND.min && niftyRow.divYield <= NIFTY_DY_BAND.max) {
          toStore.push({ name: NIFTY_DY_NAME, value: niftyRow.divYield, source: "nse-ind-close-all" });
        }
        if (toStore.length) {
          const persisted = await persistIndicatorPoints(toStore);
          valuationStored = persisted.filter((p) => p.ok).length;
        }
      }
    } catch {
    }
    const missingNote = parsed.missing.length > 0 ? `; ${parsed.missing.length} allow-listed index(es) absent from the file (${parsed.missing.slice(0, 5).join(", ")}${parsed.missing.length > 5 ? "…" : ""}) — surfaced, never guessed` : "";
    return {
      ok: true,
      dateKey: key,
      storedDateKey: storeKey,
      rowsSeen: parsed.rowsSeen,
      rowsWritten,
      missing: parsed.missing,
      note: `${rowsWritten} allow-listed index close(s) stored for ${storeKey}${stamped ? " (the file carried no parsable date — the requested date stamped and labelled)" : " (the file's own date)"}${valuationStored > 0 ? `; ${valuationStored} NIFTY 50 valuation point(s) stored (deterministic nse-ind-close-all lane)` : ""}${missingNote}`,
    };
  } catch (e) {
    return fail(`sector-index levels fetch failed: ${(e as Error)?.message ?? "unknown error"}`);
  }
}

export async function backfillSectorIndexLevels(days = 3): Promise<SectorIndexFetchResult[]> {
  const out: SectorIndexFetchResult[] = [];
  const today = new Date();
  for (let i = 0; i < days; i++) {
    const d = new Date(today.getTime() - i * 86_400_000);
    const key = d.toISOString().slice(0, 10);
    const dow = d.getUTCDay();
    if (dow === 0 || dow === 6) continue;
    out.push(await fetchSectorIndexLevels(key));
    if (i < days - 1) await new Promise((r) => setTimeout(r, BACKFILL_GAP_MS));
  }
  return out;
}
