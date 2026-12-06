import { db } from "../db";
import { istDateKey } from "./market-indicators";
import { rowCells, readWithRetry } from "./surveillance";

export const NSE_HOLIDAYS_URL = "https://www.nseindia.com/resources/exchange-communication-holidays";

const TRADING_HOLIDAYS_SWEPT_AT_KEY = "trading-holidays-swept-at";

export interface HolidayParseRow {
  dateKey: string;
  occasion: string;
}

export interface HolidayParseResult {

  year: number;
  rows: HolidayParseRow[];

  skipped: number;
  note: string;
}

const MONTHS: Record<string, number> = {
  jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6,
  jul: 7, aug: 8, sep: 9, sept: 9, oct: 10, nov: 11, dec: 12,
};

export function parseNseHolidayDate(cell: string): string | null {
  const m = cell.trim().match(/^(\d{1,2})-([A-Za-z]{3,4})-(\d{4})$/);
  if (!m) return null;
  const day = Number(m[1]);
  const month = MONTHS[m[2].toLowerCase()];
  const year = Number(m[3]);
  if (!month || !(year >= 2015 && year <= 2035)) return null;
  if (!(day >= 1 && day <= 31)) return null;

  const ms = Date.UTC(year, month - 1, day);
  const d = new Date(ms);
  if (d.getUTCFullYear() !== year || d.getUTCMonth() !== month - 1 || d.getUTCDate() !== day) return null;
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

function isHolidayTable(trHtml: string): boolean {
  const cells = rowCells(trHtml);
  const up = cells.map((c) => c.toUpperCase().trim());
  return up.includes("DATE") && up.includes("DAY") && up.includes("DESCRIPTION");
}

export function parseNseHolidayHtml(html: string): HolidayParseResult | null {

  type Ev = { pos: number; kind: "h" | "t"; year?: number; trs?: string[] };
  const events: Ev[] = [];
  for (const m of html.matchAll(/<h[1-6][^>]*>([\s\S]*?)<\/h[1-6]>/gi)) {
    const text = rowCells(`<tr><td>${m[1]}</td></tr>`)[0] ?? "";
    const hm = text.match(/holidays?\s+for\s+the\s+calendar\s+year\s+(\d{4})\s*[-–:]\s*equit/i);
    if (hm) events.push({ pos: m.index ?? 0, kind: "h", year: Number(hm[1]) });
  }
  for (const m of html.matchAll(/<table[^>]*>([\s\S]*?)<\/table>/gi)) {
    const trs = [...m[1].matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/gi)].map((x) => x[1]);
    if (trs.length > 0 && isHolidayTable(trs[0]!)) events.push({ pos: m.index ?? 0, kind: "t", trs });
  }
  events.sort((a, b) => a.pos - b.pos);

  let best: { year: number; trs: string[] } | null = null;
  for (let i = 0; i < events.length; i++) {
    const ev = events[i]!;
    if (ev.kind !== "h") continue;
    for (let j = i + 1; j < events.length; j++) {
      const nxt = events[j]!;
      if (nxt.kind === "h") break;
      if (nxt.kind === "t" && nxt.trs) {
        if (best === null || ev.year! > best.year) best = { year: ev.year!, trs: nxt.trs };
        break;
      }
    }
  }
  if (best === null) return null;

  const header = rowCells(best.trs[0]!).map((c) => c.toUpperCase().trim());
  const dateIdx = header.indexOf("DATE");
  const descIdx = header.indexOf("DESCRIPTION");
  const rows: HolidayParseRow[] = [];
  let skipped = 0;
  for (let r = 1; r < best.trs.length; r++) {
    const cells = rowCells(best.trs[r]!);
    const dateKey = parseNseHolidayDate(cells[dateIdx] ?? "");
    const occasion = (cells[descIdx] ?? "").trim();
    if (!dateKey || !occasion) {
      skipped++;
      continue;
    }
    rows.push({ dateKey, occasion });
  }
  if (rows.length === 0) return null;
  return {
    year: best.year,
    rows,
    skipped,
    note: `NSE equities trading holidays for ${best.year}: ${rows.length} day(s) parsed${skipped ? `, ${skipped} malformed row(s) skipped` : ""}`,
  };
}

export interface TradingHolidaySweepResult {
  ok: boolean;

  written: number;

  stored: number;
  year: number | null;
  firstDate: string | null;
  lastDate: string | null;
  note: string;
}

export async function sweepTradingHolidays(): Promise<TradingHolidaySweepResult> {
  const todayKey = istDateKey(new Date());
  const base = { written: 0, stored: 0, year: null as number | null, firstDate: null as string | null, lastDate: null as string | null };
  try {

    try {
      const marker = await db.appSetting.findUnique({ where: { key: TRADING_HOLIDAYS_SWEPT_AT_KEY } });
      if (marker?.value === todayKey) {
        const stored = await db.tradingHoliday.count();
        return {
          ...base,
          ok: true,
          stored,
          note: `already swept today (${todayKey}) — the calendar changes ~once a year, one fetch a day is plenty`,
        };
      }
    } catch {
    }

    const html = await readWithRetry(NSE_HOLIDAYS_URL);
    if (!html) {
      return { ...base, ok: false, note: `the NSE holiday page failed after 5 direct-fetch attempts (the datacenter Akamai wall degrades honestly; the desktop build fetches it) — the stored calendar stands (never a silent wipe)` };
    }
    const parsed = parseNseHolidayHtml(html);
    if (!parsed) {
      return { ...base, ok: false, note: "the NSE holiday page rendered but no equities holiday table parsed — the stored calendar stands (never a silent wipe)" };
    }

    let written = 0;
    for (const row of parsed.rows) {
      try {
        const existing = await db.tradingHoliday.findUnique({ where: { dateKey: row.dateKey } });
        await db.tradingHoliday.upsert({
          where: { dateKey: row.dateKey },
          create: { dateKey: row.dateKey, occasion: row.occasion, year: parsed.year },
          update: { occasion: row.occasion, year: parsed.year },
        });
        if (!existing) written++;
      } catch (err) {
        console.warn("trading-holidays row skip:", err);
      }
    }
    const stored = await db.tradingHoliday.count();
    const sorted = [...parsed.rows].map((r) => r.dateKey).sort();
    try {
      await db.appSetting.upsert({
        where: { key: TRADING_HOLIDAYS_SWEPT_AT_KEY },
        update: { value: todayKey },
        create: { key: TRADING_HOLIDAYS_SWEPT_AT_KEY, value: todayKey },
      });
    } catch {
    }
    console.log(`[trading-holidays] ${parsed.year} calendar: ${written} new day(s), ${stored} stored in total (${sorted[0]} → ${sorted[sorted.length - 1]})`);
    return {
      ok: true,
      written,
      stored,
      year: parsed.year,
      firstDate: sorted[0] ?? null,
      lastDate: sorted[sorted.length - 1] ?? null,
      note: parsed.note,
    };
  } catch (err) {
    const note = (err as Error).message?.slice(0, 160) ?? "unknown error";
    console.warn("[trading-holidays] sweep failed:", note);
    return { ...base, ok: false, note };
  }
}

export async function getStoredHolidayKeys(): Promise<Set<string>> {
  try {
    const rows = await db.tradingHoliday.findMany({ select: { dateKey: true } });
    return new Set(rows.map((r) => r.dateKey));
  } catch {
    return new Set();
  }
}

