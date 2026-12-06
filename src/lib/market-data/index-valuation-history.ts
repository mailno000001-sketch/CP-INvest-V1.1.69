import { db } from "../db";
import { NIFTY_PE_NAME, NIFTY_PB_NAME, NIFTY_DY_NAME, NIFTY_PE_BAND, NIFTY_PB_BAND, NIFTY_DY_BAND } from "./index-valuation";
import { persistIndicatorPoints } from "./market-indicators";
import { httpFetch, readBodyBounded } from "./http";

const NIFTYINDICES_URL = "https://www.niftyindices.com/Backpage.aspx/getHistoricaldatatabletoString";
const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/133.0.0.0 Safari/537.36";
const FETCH_TIMEOUT_MS = 20_000;

const CHUNK_GAP_MS = 1_500;

const VALUATION_HISTORY_YEARS_PER_PASS = 3;

const VALUATION_HISTORY_WINDOW_YEARS = 12;

const MARKET_MEDIAN_PE_NAME = "MARKET_MEDIAN_PE";

export interface ValuationHistoryRow {
  dateKey: string;
  pe: number | null;
  pb: number | null;
  dy: number | null;
}

function num(v: unknown): number | null {
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  if (typeof v !== "string") return null;
  const cleaned = v.replace(/,/g, "").trim();
  if (!cleaned || !/^-?\d+(\.\d+)?$/.test(cleaned)) return null;
  return Number(cleaned);
}

function toIsoDateKey(raw: unknown): string | null {
  if (typeof raw !== "string") return null;

  const iso = raw.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (iso) return iso[0];
  const m = raw.match(/^(\d{1,2})[-\s/]([A-Za-z]{3})[-\s/](\d{4})/);
  if (m) {
    const months = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
    const mi = months.indexOf(m[2].toLowerCase());
    if (mi >= 0) return `${m[3]}-${String(mi + 1).padStart(2, "0")}-${m[1].padStart(2, "0")}`;
  }
  const m2 = raw.match(/^([A-Za-z]{3})[-\s/](\d{1,2}),?\s*(\d{4})/);
  if (m2) {
    const months = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
    const mi = months.indexOf(m2[1].toLowerCase());
    if (mi >= 0) return `${m3(m2[3])}-${String(mi + 1).padStart(2, "0")}-${m2[2].padStart(2, "0")}`;
  }
  return null;
}

function m3(y: string): string {
  return String(Number(y));
}

export function parseNiftyValuationHistory(payload: unknown): { rows: ValuationHistoryRow[]; note: string } {
  const rows: ValuationHistoryRow[] = [];
  let note = "";
  let arr: unknown = null;
  if (payload != null && typeof payload === "object" && "d" in (payload as Record<string, unknown>)) {
    const d = (payload as Record<string, unknown>).d;
    if (typeof d === "string") {
      try {
        arr = JSON.parse(d);
      } catch {
        note = "the service's d field is not valid JSON";
      }
    }
  } else if (Array.isArray(payload)) {
    arr = payload;
  }
  if (note) return { rows, note };
  if (!Array.isArray(arr)) return { rows, note: "payload carries no history array" };
  for (const raw of arr) {
    if (raw == null || typeof raw !== "object") continue;
    const r = raw as Record<string, unknown>;
    const dk = toIsoDateKey(r.Date ?? r.DATE ?? r.date ?? r.indexDate ?? r["Index Date"]);
    if (!dk) continue;
    const pe = num(r["P/E"] ?? r.PE ?? r.pe ?? r.historicalPE ?? r.HISTORICAL_PE);
    const pb = num(r["P/B"] ?? r.PB ?? r.pb ?? r.historicalPB ?? r.HISTORICAL_PB);
    const dy = num(r["Div Yield"] ?? r.DY ?? r.dy ?? r.divYield ?? r.DIV_YIELD);
    if (pe == null && pb == null && dy == null) continue;
    rows.push({ dateKey: dk, pe, pb, dy });
  }
  if (!rows.length && !note) note = "no dated valuation rows in the payload";
  return { rows, note };
}

function inBand(v: number | null, band: { min: number; max: number }): boolean {
  return v != null && v >= band.min && v <= band.max;
}

export interface ValuationHistorySweepResult {
  ok: boolean;
  chunksTried: number;
  rowsWritten: number;
  rowsSkippedOutOfBand: number;
  firstDateKey: string | null;
  lastDateKey: string | null;
  note: string;
}

async function fetchYearChunk(indexName: string, start: string, end: string): Promise<unknown | null> {
  try {
    const res = await httpFetch(NIFTYINDICES_URL, {
      method: "POST",
      timeoutMs: FETCH_TIMEOUT_MS,
      headers: {
        "User-Agent": UA,
        "Content-Type": "application/json; charset=UTF-8",
        Accept: "application/json, text/javascript, */*; q=0.01",
        Referer: "https://www.niftyindices.com/reports/historical-data",
        Origin: "https://www.niftyindices.com",
      },
      body: JSON.stringify({
        cinfo: JSON.stringify({
          name: indexName,
          startDate: start,
          endDate: end,
          indexName,
          info: "PE_PB_DIV_DATA",
        }),
      }),
      cache: "no-store",
    });
    if (!res.ok) {
      console.warn(
        `[index-valuation-history] niftyindices historical service → HTTP ${res.status} (Akamai-blocked from datacenter IPs; the owner's residential desktop typically reaches it)`,
      );
      return null;
    }
    const txt = await readBodyBounded(res, FETCH_TIMEOUT_MS);
    return JSON.parse(txt) as unknown;
  } catch {
    return null;
  }
}

async function upsertHistoryRow(name: string, row: { dateKey: string; value: number }): Promise<void> {
  try {
    await db.marketIndicatorPoint.upsert({
      where: { name_dateKey: { name, dateKey: row.dateKey } },
      create: { name, dateKey: row.dateKey, value: row.value, source: "niftyindices-historical" },
      update: { value: row.value, source: "niftyindices-historical" },
    });
  } catch (err) {
    console.debug("index-valuation row skip:", err);
  }
}

export async function sweepIndexValuationHistory(): Promise<ValuationHistorySweepResult> {
  const out: ValuationHistorySweepResult = {
    ok: false,
    chunksTried: 0,
    rowsWritten: 0,
    rowsSkippedOutOfBand: 0,
    firstDateKey: null,
    lastDateKey: null,
    note: "",
  };
  try {
    const thisYear = new Date().getUTCFullYear();

    const years: number[] = [];
    for (let y = thisYear - VALUATION_HISTORY_WINDOW_YEARS + 1; y <= thisYear; y++) years.push(y);
    let oldestPending = thisYear;
    for (const y of years) {
      const fromKey = `${y}-01-01`;
      const toKey = `${y}-12-31`;
      const cnt = await db.marketIndicatorPoint.count({
        where: { name: NIFTY_PE_NAME, dateKey: { gte: fromKey, lte: toKey } },
      });
      if (cnt === 0) {
        oldestPending = y;
        break;
      }
    }

    const chunkYears: number[] = [];
    for (let i = 0; i < VALUATION_HISTORY_YEARS_PER_PASS; i++) {
      const y = oldestPending + i;
      if (y > thisYear) break;
      chunkYears.push(y);
    }
    const fmt = (y: number, which: "start" | "end") =>
      which === "start" ? `01-Jan-${y}` : `31-Dec-${y}`;
    for (let i = 0; i < chunkYears.length; i++) {
      const y = chunkYears[i]!;
      const payload = await fetchYearChunk("NIFTY 50", fmt(y, "start"), fmt(y, "end"));
      out.chunksTried++;
      if (payload == null) {
        out.note = "niftyindices historical service unreachable from this network (Akamai 403) — the OWN market-median PE compute leg still runs; this depth leg fills on the owner's desktop";
        break;
      }
      const parsed = parseNiftyValuationHistory(payload);
      let chunkWritten = 0;
      for (const r of parsed.rows) {
        if (inBand(r.pe, NIFTY_PE_BAND)) {
          await upsertHistoryRow(NIFTY_PE_NAME, { dateKey: r.dateKey, value: r.pe! });
          chunkWritten++;
        } else if (r.pe != null) out.rowsSkippedOutOfBand++;
        if (inBand(r.pb, NIFTY_PB_BAND)) {
          await upsertHistoryRow(NIFTY_PB_NAME, { dateKey: r.dateKey, value: r.pb! });
          chunkWritten++;
        } else if (r.pb != null) out.rowsSkippedOutOfBand++;
        if (inBand(r.dy, NIFTY_DY_BAND)) {
          await upsertHistoryRow(NIFTY_DY_NAME, { dateKey: r.dateKey, value: r.dy! });
          chunkWritten++;
        } else if (r.dy != null) out.rowsSkippedOutOfBand++;
        if (!out.firstDateKey || r.dateKey < out.firstDateKey) out.firstDateKey = r.dateKey;
        if (!out.lastDateKey || r.dateKey > out.lastDateKey) out.lastDateKey = r.dateKey;
      }
      out.rowsWritten += chunkWritten;
      if (i < chunkYears.length - 1) await new Promise((res) => setTimeout(res, CHUNK_GAP_MS));
    }
    out.ok = out.rowsWritten > 0;
    if (out.ok) {
      out.note = `${out.rowsWritten} valuation point(s) stored ${out.firstDateKey} → ${out.lastDateKey} (${out.chunksTried} year-chunk(s))`;
      console.log(`[index-valuation-history] ${out.note}`);
    } else if (!out.note) {
      out.note = "no valuation history rows could be stored from this network";
    }
    return out;
  } catch (err) {
    out.note = (err as Error).message?.slice(0, 160) ?? "unknown error";
    console.warn("[index-valuation-history] sweep failed:", out.note);
    return out;
  }
}

export interface AllIndicesValuationSpec {

  indexName: string;

  seriesStem: string;
  peBand: { min: number; max: number };
  pbBand: { min: number; max: number };
  dyBand: { min: number; max: number };
}

const ALL_INDICES_VALUATION_SPECS: ReadonlyArray<AllIndicesValuationSpec> = [
  {
    indexName: "NIFTY NEXT 50",
    seriesStem: "NIFTYNEXT50",
    peBand: { min: 5, max: 90 },
    pbBand: { min: 0.5, max: 18 },
    dyBand: { min: 0, max: 8 },
  },
  {
    indexName: "NIFTY 500",
    seriesStem: "NIFTY500",
    peBand: { min: 5, max: 90 },
    pbBand: { min: 0.5, max: 18 },
    dyBand: { min: 0, max: 8 },
  },
  {
    indexName: "NIFTY MIDCAP 150",
    seriesStem: "NIFTYMIDCAP150",
    peBand: { min: 5, max: 120 },
    pbBand: { min: 0.5, max: 25 },
    dyBand: { min: 0, max: 8 },
  },
  {
    indexName: "NIFTY SMALLCAP 250",
    seriesStem: "NIFTYSMALLCAP250",
    peBand: { min: 5, max: 150 },
    pbBand: { min: 0.5, max: 30 },
    dyBand: { min: 0, max: 8 },
  },
];

export async function sweepAllIndicesValuationHistory(): Promise<ValuationHistorySweepResult> {
  const out: ValuationHistorySweepResult = {
    ok: false,
    chunksTried: 0,
    rowsWritten: 0,
    rowsSkippedOutOfBand: 0,
    firstDateKey: null,
    lastDateKey: null,
    note: "",
  };
  try {
    const thisYear = new Date().getUTCFullYear();
    const fmt = (y: number, which: "start" | "end") =>
      which === "start" ? `01-Jan-${y}` : `31-Dec-${y}`;
    for (const spec of ALL_INDICES_VALUATION_SPECS) {

      let oldestPending: number | null = null;
      for (let y = thisYear - VALUATION_HISTORY_WINDOW_YEARS + 1; y <= thisYear; y++) {
        const cnt = await db.marketIndicatorPoint.count({
          where: { name: `${spec.seriesStem}_PE`, dateKey: { gte: `${y}-01-01`, lte: `${y}-12-31` } },
        });
        if (cnt === 0) {
          oldestPending = y;
          break;
        }
      }
      if (oldestPending == null) continue;
      const payload = await fetchYearChunk(spec.indexName, fmt(oldestPending, "start"), fmt(oldestPending, "end"));
      out.chunksTried++;
      if (payload == null) {
        out.note = "niftyindices historical service unreachable from this network (Akamai 403) — the all-indices depth fills on the owner's desktop";
        break;
      }
      const parsed = parseNiftyValuationHistory(payload);
      let chunkWritten = 0;
      for (const r of parsed.rows) {
        if (inBand(r.pe, spec.peBand)) {
          await upsertHistoryRow(`${spec.seriesStem}_PE`, { dateKey: r.dateKey, value: r.pe! });
          chunkWritten++;
        } else if (r.pe != null) out.rowsSkippedOutOfBand++;
        if (inBand(r.pb, spec.pbBand)) {
          await upsertHistoryRow(`${spec.seriesStem}_PB`, { dateKey: r.dateKey, value: r.pb! });
          chunkWritten++;
        } else if (r.pb != null) out.rowsSkippedOutOfBand++;
        if (inBand(r.dy, spec.dyBand)) {
          await upsertHistoryRow(`${spec.seriesStem}_DY`, { dateKey: r.dateKey, value: r.dy! });
          chunkWritten++;
        } else if (r.dy != null) out.rowsSkippedOutOfBand++;
        if (!out.firstDateKey || r.dateKey < out.firstDateKey) out.firstDateKey = r.dateKey;
        if (!out.lastDateKey || r.dateKey > out.lastDateKey) out.lastDateKey = r.dateKey;
      }
      out.rowsWritten += chunkWritten;
      await new Promise((res) => setTimeout(res, CHUNK_GAP_MS));
    }
    out.ok = out.rowsWritten > 0;
    if (out.ok) {
      out.note = `${out.rowsWritten} all-indices valuation point(s) stored ${out.firstDateKey} → ${out.lastDateKey} (${out.chunksTried} year-chunk(s), rotation law)`;
      console.log(`[index-valuation-history] ${out.note}`);
    } else if (!out.note) {
      out.note = "no all-indices history rows could be stored from this network";
    }
    return out;
  } catch (err) {
    out.note = (err as Error).message?.slice(0, 160) ?? "unknown error";
    console.warn("[index-valuation-history] all-indices sweep failed:", out.note);
    return out;
  }
}

export interface MarketMedianPeResult {
  ok: boolean;
  companiesPriced: number;
  medianPe: number | null;
  stored: boolean;
  note: string;
}

export function medianOf(values: number[]): number | null {
  const vals = values.filter((v) => Number.isFinite(v)).slice().sort((a, b) => a - b);
  if (!vals.length) return null;
  const mid = Math.floor(vals.length / 2);
  return vals.length % 2 === 1 ? vals[mid]! : Number(((vals[mid - 1]! + vals[mid]!) / 2).toFixed(2));
}

export async function computeMarketMedianPe(): Promise<MarketMedianPeResult> {
  const out: MarketMedianPeResult = { ok: false, companiesPriced: 0, medianPe: null, stored: false, note: "" };
  try {
    const stocks = await db.liveStock.findMany({
      where: { type: "stock", pe: { gt: 0 } },
      select: { pe: true },
    });
    const pes = stocks.map((s) => s.pe).filter((p): p is number => p != null && Number.isFinite(p) && p > 0 && p < 1000);
    out.companiesPriced = pes.length;
    const median = medianOf(pes);
    out.medianPe = median;
    if (median == null) {
      out.note = "no priced stocks with a P/E in the stored universe yet — the reading appears after the universe/quote sweeps land";
      return out;
    }
    const persisted = await persistIndicatorPoints([
      { name: MARKET_MEDIAN_PE_NAME, value: median, source: "own-compute" },
    ]);
    out.stored = persisted[0]?.ok ?? false;
    out.ok = out.stored;
    out.note = out.stored
      ? `market-median PE ${median} across ${pes.length} priced companies stored`
      : "median computed but the store failed";
    if (out.ok) console.log(`[index-valuation-history] ${out.note}`);
    return out;
  } catch (err) {
    out.note = (err as Error).message?.slice(0, 160) ?? "unknown error";
    console.warn("[index-valuation-history] market-median compute failed:", out.note);
    return out;
  }
}
