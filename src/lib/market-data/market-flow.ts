import { db } from "../db";
import { cached } from "./cache";
import { httpFetch, readBodyBounded } from "./http";

const MC_URL = "https://www.moneycontrol.com/markets/fii-dii-data/";

export const MARKET_FLOW_WINDOW_DAYS = 365;
const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/133.0.0.0 Safari/537.36";
const FETCH_TIMEOUT_MS = 15_000;

const PAGE_CACHE_TTL_MS = 6 * 3600_000;

export interface MarketFlowParseRow {
  dateKey: string;
  fiiNetCr: number | null;
  diiNetCr: number | null;
  fiiIdxFutCr: number | null;
  fiiIdxOptCr: number | null;
  fiiStkFutCr: number | null;
  fiiStkOptCr: number | null;
  niftyClose: number | null;
  niftyChangePct: number | null;
}

export interface MarketFlowParseResult {
  rows: MarketFlowParseRow[];
  skipped: number;
  note: string;
}

export function parseMcAmount(v: unknown): number | null {
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  if (typeof v !== "string") return null;
  const cleaned = v.replace(/,/g, "").trim();
  if (!cleaned) return null;
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : null;
}

export function isValidDateKey(s: unknown): s is string {
  if (typeof s !== "string") return false;
  const m = s.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return false;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  if (y < 1990 || y > 2100 || mo < 1 || mo > 12 || d < 1) return false;
  const leap = (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
  const daysInMonth = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  return d <= daysInMonth[mo - 1];
}

export function parseMoneycontrolFlows(html: string): MarketFlowParseResult {
  const empty: MarketFlowParseResult = { rows: [], skipped: 0, note: "" };
  const m = html.match(/<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/);
  if (!m) return { ...empty, note: "no __NEXT_DATA__ script in the page" };
  let parsed: unknown;
  try {
    parsed = JSON.parse(m[1]);
  } catch {
    return { ...empty, note: "__NEXT_DATA__ blob is not valid JSON" };
  }
  const arr = (parsed as { props?: { pageProps?: { FiiDiiData?: { fiiDiiData?: unknown } } } })
    ?.props?.pageProps?.FiiDiiData?.fiiDiiData;
  if (!Array.isArray(arr) || !arr.length) {
    return { ...empty, note: "fiiDiiData array missing/empty in NEXT_DATA" };
  }
  const rows: MarketFlowParseRow[] = [];
  let skipped = 0;
  for (const raw of arr) {
    if (raw == null || typeof raw !== "object") {
      skipped++;
      continue;
    }
    const r = raw as Record<string, unknown>;
    if (!isValidDateKey(r.date)) {
      skipped++;
      continue;
    }
    rows.push({
      dateKey: r.date,
      fiiNetCr: parseMcAmount(r.fiiCM),
      diiNetCr: parseMcAmount(r.diiCM),
      fiiIdxFutCr: parseMcAmount(r.fiiIdxFut),
      fiiIdxOptCr: parseMcAmount(r.fiiIdxOpt),
      fiiStkFutCr: parseMcAmount(r.fiiStkFut),
      fiiStkOptCr: parseMcAmount(r.fiiStkOpt),
      niftyClose: parseMcAmount(r.niftyClose),
      niftyChangePct: parseMcAmount(r.niftyChangePer),
    });
  }
  return {
    rows,
    skipped,
    note: rows.length ? "" : "no dated rows in the source array",
  };
}

export interface MarketFlowSweepResult {
  ok: boolean;
  rowsSeen: number;
  rowsWritten: number;
  skipped: number;
  note: string;

  windowDays: number;
}

async function fetchMcPage(): Promise<string> {
  const res = await httpFetch(MC_URL, {
    timeoutMs: FETCH_TIMEOUT_MS,
    headers: {
      "User-Agent": UA,
      Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
      "Accept-Language": "en-US,en;q=0.9",
    },
  });
  if (!res.ok) throw new Error(`Moneycontrol HTTP ${res.status}`);
  return await readBodyBounded(res, FETCH_TIMEOUT_MS);
}

export async function sweepMarketFlows(): Promise<MarketFlowSweepResult> {
  try {
    const page = await cached("market-flow:mc:page", PAGE_CACHE_TTL_MS, fetchMcPage);
    const parsed = parseMoneycontrolFlows(page.value);
    if (!parsed.rows.length) {
      return {
        ok: false,
        rowsSeen: 0,
        rowsWritten: 0,
        skipped: parsed.skipped,
        note: parsed.note || "no flow rows parsed",
        windowDays: MARKET_FLOW_WINDOW_DAYS,
      };
    }
    let written = 0;
    for (const r of parsed.rows) {
      try {
        await db.marketFlowDay.upsert({
          where: { dateKey: r.dateKey },
          create: {
            dateKey: r.dateKey,
            fiiNetCr: r.fiiNetCr,
            diiNetCr: r.diiNetCr,
            fiiIdxFutCr: r.fiiIdxFutCr,
            fiiIdxOptCr: r.fiiIdxOptCr,
            fiiStkFutCr: r.fiiStkFutCr,
            fiiStkOptCr: r.fiiStkOptCr,
            niftyClose: r.niftyClose,
            niftyChangePct: r.niftyChangePct,
          },
          update: {
            fiiNetCr: r.fiiNetCr,
            diiNetCr: r.diiNetCr,
            fiiIdxFutCr: r.fiiIdxFutCr,
            fiiIdxOptCr: r.fiiIdxOptCr,
            fiiStkFutCr: r.fiiStkFutCr,
            fiiStkOptCr: r.fiiStkOptCr,
            niftyClose: r.niftyClose,
            niftyChangePct: r.niftyChangePct,
          },
        });
        written++;
      } catch (err) {
        console.debug("market-flow row skip:", err);
      }
    }
    if (written < parsed.rows.length) {
      parsed.skipped += parsed.rows.length - written;
    }
    if (written > 0) {
      console.log(
        `[market-flow] ${written}/${parsed.rows.length} FII/DII days upserted` +
          (parsed.skipped ? ` (${parsed.skipped} skipped)` : ""),
      );
    }
    return {
      ok: written > 0,
      rowsSeen: parsed.rows.length,
      rowsWritten: written,
      skipped: parsed.skipped,
      note: written ? "" : "every row failed the MarketFlowDay upsert",
      windowDays: MARKET_FLOW_WINDOW_DAYS,
    };
  } catch (err) {
    const note = (err as Error).message?.slice(0, 160) ?? "unknown error";
    console.warn("[market-flow] sweep failed:", note);
    return { ok: false, rowsSeen: 0, rowsWritten: 0, skipped: 0, note, windowDays: MARKET_FLOW_WINDOW_DAYS };
  }
}
