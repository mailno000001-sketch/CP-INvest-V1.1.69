import { db } from "@/lib/db";
import { splitCsvLine } from "./csv-line";

import { httpFetch, readBodyBounded } from "./http";
import { istDateKey } from "./market-indicators";
import { isoDateKeyOf } from "./nse-corp-actions";

const BSE_BHAVCOPY_URL_STEM =
  "https://www.bseindia.com/download/BhavCopy/Equity/BhavCopy_BSE_CM_0_0_0_";
const FETCH_TIMEOUT_MS = 30_000;
const USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/133.0.0.0 Safari/537.36";

export const BACKFILL_GAP_MS = 1_500;

const BSE_BHAVCOPY_BACKFILL_DAYS = 3;

export interface BseBhavcopyRowParsed {
  scripCode: string;
  series: string;
  dateKey: string;
  isin: string | null;
  ticker: string | null;
  securityName: string | null;
  prevClose: number | null;
  open: number | null;
  high: number | null;
  low: number | null;
  close: number | null;
  lastPrice: number | null;
  totalTradedQty: bigint | null;
  totalTradedValue: number | null;
  totalTrades: bigint | null;
}

export interface BseBhavcopyParseResult {
  rows: BseBhavcopyRowParsed[];

  lines: number;

  nonEquity: number;

  skipped: number;
  note: string;
}

export interface BseBhavcopyFetchResult {
  ok: boolean;
  dateKey: string;
  rowsSeen: number;
  rowsWritten: number;
  note: string;
}

function canon(name: string): string {
  return name.trim().toLowerCase().replace(/[\s_]+/g, " ").replace(/[^a-z0-9 ]/g, "").trim();
}

const COLUMN_ALIASES: Record<string, string[]> = {
  tradDt: ["traddt", "trade date", "trading date"],
  segment: ["sgmt", "segment"],
  instrType: ["fininstrmtp", "instrument type", "fin instrument type"],
  scripCode: ["fininstrmid", "scrip code", "fin instrm id", "security code"],
  series: ["sctysrs", "series", "security series"],
  isin: ["isin"],
  ticker: ["tckrsymb", "ticker symbol", "symbol"],
  securityName: ["fininstrmnm", "instrument name", "security name", "scrip name"],
  prevClose: ["prvsclsgpric", "prev close", "previous close", "prvsclsgprc"],
  open: ["opnpric", "open price", "open", "opnprc"],
  high: ["hghpric", "high price", "high", "hghprc"],
  low: ["lwpric", "low price", "low", "lwprc"],
  close: ["clspric", "close price", "close", "clsprc"],
  lastPrice: ["lastpric", "last price", "last", "lastprc"],
  totalTradedQty: ["ttltradgvol", "total traded volume", "total traded qty", "ttltradgvol"],
  totalTradedValue: ["ttltrfval", "total traded value", "turnover", "ttltrfval"],
  totalTrades: ["ttlnboftxsxctd", "ttlnboftxsexctd", "total trades", "total number of trades"],
};

function toPrice(v: string): number | null {
  if (v === "" || v === "-") return null;
  const n = Number.parseFloat(v.replace(/,/g, ""));
  return Number.isFinite(n) && n > 0 ? n : null;
}

function toCount(v: string): bigint | null {
  if (v === "" || v === "-") return null;
  const n = Number.parseInt(v.replace(/,/g, ""), 10);
  return Number.isFinite(n) && n >= 0 ? BigInt(n) : null;
}

function toIsoDateKey(raw: string): string | null {
  const v = (raw ?? "").trim();
  if (v === "") return null;

  const months: Record<string, number> = {
    jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6,
    jul: 7, aug: 8, sep: 9, sept: 9, oct: 10, nov: 11, dec: 12,
  };
  let m = /^(\d{1,2})[- /]([A-Za-z]{3,4})[- /](\d{4})$/.exec(v);
  if (m) {
    const mon = months[m[2]!.toLowerCase()];
    if (mon == null) return null;
    return isoDateKeyOf(Number(m[3]), mon, Number(m[1]));
  }
  m = /^(\d{4})-(\d{2})-(\d{2})/.exec(v);
  if (m) return isoDateKeyOf(Number(m[1]), Number(m[2]), Number(m[3]));
  m = /^(\d{1,2})[- /](\d{1,2})[- /](\d{4})$/.exec(v);
  if (m) return isoDateKeyOf(Number(m[3]), Number(m[2]), Number(m[1]));
  return null;
}

export function parseBseBhavcopyCsv(csvText: string): BseBhavcopyParseResult {
  const out: BseBhavcopyRowParsed[] = [];
  const text = typeof csvText === "string" ? csvText : "";
  if (text.trim() === "") {
    return { rows: [], lines: 0, nonEquity: 0, skipped: 0, note: "empty CSV text — nothing to parse (honest)" };
  }
  const lines = text.split(/\r?\n/);
  let headerIdx = -1;
  let colIdx: Record<string, number> = {};
  for (let i = 0; i < Math.min(lines.length, 10); i++) {
    const cells = splitCsvLine(lines[i]!, true).map(canon);
    const idx: Record<string, number> = {};
    for (const [field, aliases] of Object.entries(COLUMN_ALIASES)) {
      const at = cells.findIndex((c) => aliases.includes(c));
      if (at >= 0) idx[field] = at;
    }

    if (idx.scripCode != null && idx.close != null && idx.tradDt != null && idx.series != null) {
      headerIdx = i;
      colIdx = idx;
      break;
    }
  }
  if (headerIdx === -1) {
    return { rows: [], lines: 0, nonEquity: 0, skipped: 0, note: "no recognizable header (SCRIP-CODE + CLOSE + SctySrs columns not found) — honest empties, never guessed" };
  }
  let lines_ = 0;
  let nonEquity = 0;
  let skipped = 0;
  for (let i = headerIdx + 1; i < lines.length; i++) {
    const raw = lines[i]!;
    if (raw.trim() === "") continue;
    lines_++;
    const cells = splitCsvLine(raw, true);
    const at = (field: string): string => (colIdx[field] != null ? (cells[colIdx[field]] ?? "").trim() : "");

    const seg = at("segment").toUpperCase();
    const itp = at("instrType").toUpperCase();
    if ((seg !== "" && seg !== "CM") || (itp !== "" && itp !== "STK")) {
      nonEquity++;
      continue;
    }
    const scripCode = at("scripCode");
    const series = at("series");
    const dateKey = toIsoDateKey(at("tradDt"));

    if (series === "") {
      skipped++;
      continue;
    }
    if (scripCode === "" || dateKey === null) {
      skipped++;
      continue;
    }
    out.push({
      scripCode,
      series: series.toUpperCase(),
      dateKey,
      isin: at("isin") || null,
      ticker: at("ticker") || null,
      securityName: at("securityName") || null,
      prevClose: toPrice(at("prevClose")),
      open: toPrice(at("open")),
      high: toPrice(at("high")),
      low: toPrice(at("low")),
      close: toPrice(at("close")),
      lastPrice: toPrice(at("lastPrice")),
      totalTradedQty: toCount(at("totalTradedQty")),
      totalTradedValue: toPrice(at("totalTradedValue")),
      totalTrades: toCount(at("totalTrades")),
    });
  }
  return {
    rows: out,
    lines: lines_,
    nonEquity,
    skipped,
    note: `${lines_} data line(s): ${out.length} equity-cash row(s), ${nonEquity} non-equity segment line(s) skipped, ${skipped} skipped (missing scrip code or date)`,
  };
}

export function bseBhavcopyUrlFor(dateKey: string): string {
  return `${BSE_BHAVCOPY_URL_STEM}${dateKey.replace(/-/g, "")}_F_0000.CSV`;
}

export async function fetchBseBhavcopy(dateKey?: string): Promise<BseBhavcopyFetchResult> {
  const key = dateKey ?? istDateKey(new Date());
  try {
    const res = await httpFetch(bseBhavcopyUrlFor(key), {
      headers: { "User-Agent": USER_AGENT, Accept: "text/csv,*/*" },
      timeoutMs: FETCH_TIMEOUT_MS,
      cache: "no-store",
    });
    if (res.status === 403 || res.status === 401) {
      return {
        ok: false,
        dateKey: key,
        rowsSeen: 0,
        rowsWritten: 0,
        note: `BSE refused the bhavcopy request (HTTP ${res.status} — Akamai blocks datacenter IPs; the owner's desktop build fetches it directly; the day stays honestly absent)`,
      };
    }
    if (res.status === 404) {
      return {
        ok: false,
        dateKey: key,
        rowsSeen: 0,
        rowsWritten: 0,
        note: "no BSE bhavcopy for this date (a holiday or ahead of publication) — nothing archived, nothing guessed",
      };
    }
    if (!res.ok) {
      return {
        ok: false,
        dateKey: key,
        rowsSeen: 0,
        rowsWritten: 0,
        note: `BSE bhavcopy fetch failed: HTTP ${res.status}`,
      };
    }
    const csv = await readBodyBounded(res, FETCH_TIMEOUT_MS);
    const parsed = parseBseBhavcopyCsv(csv);
    if (parsed.rows.length === 0) {

      return { ok: false, dateKey: key, rowsSeen: 0, rowsWritten: 0, note: `BSE bhavcopy: ${parsed.note}` };
    }
    let written = 0;

    const BATCH = 500;
    for (let i = 0; i < parsed.rows.length; i += BATCH) {
      const batch = parsed.rows.slice(i, i + BATCH);
      try {

        await db.$transaction(
          async (tx) => {
            for (const r of batch) {
              await tx.bseBhavcopyRow.upsert({
                where: { scripCode_series_dateKey: { scripCode: r.scripCode, series: r.series, dateKey: r.dateKey } },
                create: {
                  scripCode: r.scripCode,
                  series: r.series,
                  dateKey: r.dateKey,
                  isin: r.isin,
                  ticker: r.ticker,
                  securityName: r.securityName,
                  prevClose: r.prevClose,
                  open: r.open,
                  high: r.high,
                  low: r.low,
                  close: r.close,
                  lastPrice: r.lastPrice,
                  totalTradedQty: r.totalTradedQty,
                  totalTradedValue: r.totalTradedValue,
                  totalTrades: r.totalTrades,
                  source: "bse-bhavcopy-udiff",
                },
                update: {
                  isin: r.isin,
                  ticker: r.ticker,
                  securityName: r.securityName,
                  prevClose: r.prevClose,
                  open: r.open,
                  high: r.high,
                  low: r.low,
                  close: r.close,
                  lastPrice: r.lastPrice,
                  totalTradedQty: r.totalTradedQty,
                  totalTradedValue: r.totalTradedValue,
                  totalTrades: r.totalTrades,
                },
              });
            }
          },
          { timeout: 30_000 },
        );
        written += batch.length;
      } catch (e) {
        return {
          ok: false,
          dateKey: key,
          rowsSeen: parsed.rows.length,
          rowsWritten: written,
          note: `BSE bhavcopy parsed ${parsed.rows.length} row(s) but the persist failed at batch ${Math.floor(i / BATCH) + 1}: ${(e as Error).message?.slice(0, 120)}`,
        };
      }
    }
    return {
      ok: true,
      dateKey: key,
      rowsSeen: parsed.rows.length,
      rowsWritten: written,
      note: `BSE bhavcopy (UDiFF, deterministic, zero-AI): ${parsed.rows.length} equity-cash row(s) upserted for ${key} · ${parsed.note}`,
    };
  } catch (e) {
    return {
      ok: false,
      dateKey: key,
      rowsSeen: 0,
      rowsWritten: 0,
      note: `BSE bhavcopy fetch failed: ${(e as Error).message?.slice(0, 120)} (the day stays honestly absent)`,
    };
  }
}

function isWeekend(dateKey: string): boolean {
  const d = new Date(`${dateKey}T00:00:00Z`);
  const day = d.getUTCDay();
  return day === 0 || day === 6;
}

export async function backfillBseBhavcopy(days: number = BSE_BHAVCOPY_BACKFILL_DAYS): Promise<{
  ok: boolean;
  daysTried: number;
  rowsWritten: number;
  note: string;
}> {
  const out = { ok: false, daysTried: 0, rowsWritten: 0, note: "" };
  try {
    const d = new Date();
    let tried = 0;
    let calendarDaysWalked = 0;
    let total = 0;
    const notes: string[] = [];

    while (tried < days && calendarDaysWalked < 14) {
      const key = istDateKey(d);
      if (!isWeekend(key)) {
        tried++;
        const r = await fetchBseBhavcopy(key);
        out.daysTried = tried;
        total += r.rowsWritten;
        if (!r.ok) notes.push(`${key}: ${r.note}`);
        if (tried < days) await new Promise((res) => setTimeout(res, BACKFILL_GAP_MS));
      }
      d.setUTCDate(d.getUTCDate() - 1);
      calendarDaysWalked++;
    }
    out.rowsWritten = total;
    out.ok = total > 0;
    out.note = out.ok
      ? `BSE bhavcopy backfill: ${total} row(s) across ${tried} weekday(s)${notes.length ? ` · degrades: ${notes.slice(0, 2).join(" | ")}` : ""}`
      : notes.length
        ? `BSE bhavcopy backfill degraded: ${notes[0]}`
        : "BSE bhavcopy backfill: no days attempted";
    return out;
  } catch (e) {
    out.note = `BSE bhavcopy backfill failed: ${(e as Error).message?.slice(0, 120)}`;
    return out;
  }
}

export async function getBseBhavcopyStatus(): Promise<{
  rows: number;
  days: number;
  scrips: number;
  firstDay: string | null;
  lastDay: string | null;
  note: string;
}> {
  try {
    const rows = await db.bseBhavcopyRow.count();
    if (rows === 0) {
      return { rows: 0, days: 0, scrips: 0, firstDay: null, lastDay: null, note: "the BSE bhavcopy archive is empty — the lane runs from FETCH ALL's market stage / the 21:00 pass (datacenter IPs are Akamai-walled; the desktop build fetches)" };
    }
    const agg = await db.bseBhavcopyRow.aggregate({ _min: { dateKey: true }, _max: { dateKey: true } });
    const days = await db.bseBhavcopyRow.groupBy({ by: ["dateKey"] }).then((g) => g.length);
    const scrips = await db.bseBhavcopyRow.groupBy({ by: ["scripCode"] }).then((g) => g.length);
    return {
      rows,
      days,
      scrips,
      firstDay: agg._min.dateKey,
      lastDay: agg._max.dateKey,
      note: `BSE bhavcopy archive: ${rows} row(s) across ${days} day(s) and ${scrips} scrip(s), ${agg._min.dateKey} → ${agg._max.dateKey}`,
    };
  } catch (e) {
    return { rows: 0, days: 0, scrips: 0, firstDay: null, lastDay: null, note: `status read failed: ${(e as Error).message?.slice(0, 120)}` };
  }
}
