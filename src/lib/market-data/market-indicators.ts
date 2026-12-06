import { Prisma } from "@prisma/client";
import { db } from "../db";
import { withSqliteBusyRetry } from "../sqlite-busy-retry";
import { cached } from "./cache";
import { httpFetch, readBodyBounded } from "./http";

const TE_URL = "https://tradingeconomics.com/india/government-bond-yield";

const FETCH_TIMEOUT_MS = 15_000;

const PAGE_CACHE_TTL_MS = 6 * 3600_000;

export const GSEC_10Y_NAME = "GSEC_10Y";

export const GSEC_2Y_NAME = "GSEC_2Y";
const TE_2Y_URL = "https://tradingeconomics.com/india/2-year-note-yield";

export const GSEC_SOURCE = "tradingeconomics";

export const GSEC_WINDOW_DAYS = 730;

export const GSEC_YIELD_MIN = 0;
export const GSEC_YIELD_MAX = 25;

export function parseTradingEconomics10Y(html: string): number | null {
  const m = html.match(/TEChartsMeta\s*=\s*(\[[\s\S]*?\])\s*;/);
  if (!m) return null;
  let arr: unknown;
  try {

    arr = JSON.parse(m[1]);
  } catch {
    return null;
  }
  if (!Array.isArray(arr)) return null;

  const entry = arr.find(
    (e) => e != null && typeof e === "object" && (e as { symbol?: unknown }).symbol === "GIND10YR:IND",
  ) ?? arr.find(
    (e) => e != null && typeof e === "object" && (e as { name?: unknown }).name === "India 10Y",
  );
  if (!entry) return null;
  const e = entry as { last?: unknown; value?: unknown; converted_value?: unknown };
  for (const v of [e.last, e.value, e.converted_value]) {
    const n = typeof v === "number" ? v : typeof v === "string" && v.trim() ? Number(v) : NaN;
    if (Number.isFinite(n) && n > GSEC_YIELD_MIN && n < GSEC_YIELD_MAX) {
      return n;
    }
  }
  return null;
}

export const REPO_RATE_NAME = "REPO_RATE";
export const CPI_YOY_NAME = "CPI_YOY";
export const BRENT_CRUDE_NAME = "BRENT_CRUDE";
export const USDINR_NAME = "USDINR";

export const US_10Y_NAME = "US_10Y";
export const SPX_NAME = "SPX";
export const GOLD_NAME = "GOLD";
export const WTI_CRUDE_NAME = "WTI_CRUDE";
export const DXY_NAME = "DXY";

export const IIP_YOY_NAME = "IIP_YOY";
export const GDP_GROWTH_NAME = "GDP_GROWTH";

export const HANG_SENG_NAME = "HANG_SENG";

export const NIKKEI_225_NAME = "NIKKEI_225";

export const EM_PROXY_NAME = "EM_PROXY";

export interface TeSeriesDef {

  name: string;

  label: string;

  url: string;

  symbol: string | null;

  metaNames: string[];

  descPatterns: RegExp[];

  descNegateVerbs?: RegExp;

  min: number;
  max: number;
}

export const MACRO_SERIES: TeSeriesDef[] = [
  {
    name: REPO_RATE_NAME,
    label: "India repo rate",
    url: "https://tradingeconomics.com/india/interest-rate",
    symbol: null,
    metaNames: ["India Interest Rate"],
    descPatterns: [
      /interest rate in india was last recorded at ([0-9]+(?:\.[0-9]+)?) percent/i,
      /interest rate in india (?:increased|decreased|rose|fell) to ([0-9]+(?:\.[0-9]+)?) percent/i,
    ],
    min: 0,
    max: 15,
  },
  {
    name: CPI_YOY_NAME,
    label: "India CPI inflation YoY",
    url: "https://tradingeconomics.com/india/inflation-cpi",
    symbol: null,
    metaNames: ["India Inflation Rate"],
    descPatterns: [
      /inflation rate in india (?:increased|decreased|rose|fell) to ([0-9]+(?:\.[0-9]+)?) percent/i,
      /inflation rate in india was last recorded at ([0-9]+(?:\.[0-9]+)?) percent/i,
    ],
    min: 0,
    max: 25,
  },
  {
    name: BRENT_CRUDE_NAME,
    label: "Brent crude oil",
    url: "https://tradingeconomics.com/commodity/brent-crude-oil",
    symbol: "CO1:COM",
    metaNames: ["Brent", "Brent Oil"],
    descPatterns: [
      /brent (?:fell|rose|increased|decreased) to ([0-9]+(?:\.[0-9]+)?) (?:usd)?\/?bbl/i,
      /brent (?:fell|rose|increased|decreased) to ([0-9]+(?:\.[0-9]+)?)/i,
    ],
    min: 10,
    max: 300,
  },
  {
    name: USDINR_NAME,
    label: "USD/INR exchange rate",
    url: "https://tradingeconomics.com/india/currency",
    symbol: "USDINR:CUR",
    metaNames: ["USDINR", "US Dollar Indian Rupee"],
    descPatterns: [
      /usd\/inr exchange rate (?:fell|rose|increased|decreased) to ([0-9]+(?:\.[0-9]+)?)/i,
      /usd\/inr exchange rate was last recorded at ([0-9]+(?:\.[0-9]+)?)/i,
    ],
    min: 30,
    max: 150,
  },

  {
    name: US_10Y_NAME,
    label: "US 10Y Treasury yield",
    url: "https://tradingeconomics.com/united-states/government-bond-yield",
    symbol: "USGG10YR:IND",
    metaNames: ["US 10Y", "United States 10-Year"],
    descPatterns: [
      /united states government bond yield[^.]{0,80}?([0-9]+(?:\.[0-9]+)?) percent/i,
    ],
    min: 0,
    max: 20,
  },
  {
    name: SPX_NAME,
    label: "S&P 500 index",
    url: "https://tradingeconomics.com/united-states/stock-market",
    symbol: "SPX:IND",
    metaNames: ["US500"],
    descPatterns: [],
    min: 100,
    max: 100000,
  },
  {
    name: GOLD_NAME,
    label: "Gold spot",
    url: "https://tradingeconomics.com/commodity/gold",
    symbol: "XAUUSD:CUR",
    metaNames: ["Gold"],
    descPatterns: [],
    min: 200,
    max: 20000,
  },
  {
    name: WTI_CRUDE_NAME,
    label: "WTI crude oil",
    url: "https://tradingeconomics.com/commodity/crude-oil",
    symbol: "CL1:COM",
    metaNames: ["Crude Oil", "WTI Crude Oil"],
    descPatterns: [],
    min: 5,
    max: 300,
  },
  {
    name: DXY_NAME,
    label: "US Dollar Index",
    url: "https://tradingeconomics.com/united-states/currency",
    symbol: "DXY:CUR",
    metaNames: ["Dollar Index", "US Dollar Index"],
    descPatterns: [],
    min: 50,
    max: 200,
  },

  {
    name: IIP_YOY_NAME,
    label: "India industrial production YoY",
    url: "https://tradingeconomics.com/india/industrial-production",
    symbol: null,
    metaNames: ["India Industrial Production"],
    descPatterns: [
      /industrial production in india (?:increased|decreased|rose|fell) ([0-9]+(?:\.[0-9]+)?) percent/i,
      /industrial production in india (?:increased|decreased|rose|fell) to ([0-9]+(?:\.[0-9]+)?) percent/i,
    ],
    descNegateVerbs: /(?:decreased|fell)/i,
    min: -30,
    max: 30,
  },
  {
    name: GDP_GROWTH_NAME,
    label: "India GDP growth annual",
    url: "https://tradingeconomics.com/india/gdp-growth-annual",
    symbol: null,
    metaNames: ["India GDP Annual Growth Rate"],
    descPatterns: [
      /gross domestic product \(gdp\) in india (?:expanded|contracted|increased|decreased|rose|fell) ([0-9]+(?:\.[0-9]+)?) percent/i,
      /gross domestic product \(gdp\) in india (?:expanded|contracted|increased|decreased|rose|fell) to ([0-9]+(?:\.[0-9]+)?) percent/i,
    ],
    descNegateVerbs: /(?:contracted|decreased|fell)/i,
    min: -12,
    max: 15,
  },
];

export function parseTeSeriesValue(html: string, def: TeSeriesDef): number | null {

  const bandOk = (n: number): boolean => (def.min === 0 ? n >= 0 && n < def.max : n > def.min && n < def.max);

  if (def.symbol || def.metaNames.length > 0) {
    const m = html.match(/TEChartsMeta\s*=\s*(\[[\s\S]*?\])\s*;/);
    if (m) {
      try {
        const arr = JSON.parse(m[1]);
        if (Array.isArray(arr)) {
          const entry =
            (def.symbol
              ? arr.find(
                  (e) => e != null && typeof e === "object" && (e as { symbol?: unknown }).symbol === def.symbol,
                )
              : undefined) ??
            arr.find((e) => {
              if (e == null || typeof e !== "object") return false;
              const o = e as { name?: unknown; full_name?: unknown };
              return (
                (typeof o.name === "string" && def.metaNames.includes(o.name)) ||
                (typeof o.full_name === "string" && def.metaNames.includes(o.full_name))
              );
            });
          if (entry) {
            const e = entry as { last?: unknown; value?: unknown; converted_value?: unknown };
            for (const v of [e.last, e.value, e.converted_value]) {
              const n = typeof v === "number" ? v : typeof v === "string" && v.trim() ? Number(v) : NaN;
              if (Number.isFinite(n) && bandOk(n)) return n;
            }
          }
        }
      } catch (err) {
        console.debug("market-indicators meta skip:", err);
      }
    }
  }

  for (const re of def.descPatterns) {
    const m = html.match(re);
    if (m && m[1]) {

      const captured = Number(m[1]);
      const n = def.descNegateVerbs != null && def.descNegateVerbs.test(m[0]) ? -captured : captured;
      if (Number.isFinite(n) && bandOk(n)) return n;
    }
  }
  return null;
}

export interface MacroSeriesSweepResult {
  name: string;
  ok: boolean;
  dateKey: string;
  value: number | null;
  written: number;
  note: string;
}

const MACRO_PAGE_GAP_MS = 750;

async function fetchTePageAt(url: string): Promise<string> {

  try {
    const res = await httpFetch(url, {
      timeoutMs: FETCH_TIMEOUT_MS,
      headers: {
        Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
        "Accept-Language": "en-US,en;q=0.9",
      },
    });
    if (!res.ok) throw new Error(`TradingEconomics HTTP ${res.status}`);
    return await readBodyBounded(res, FETCH_TIMEOUT_MS);
  } catch (err) {
    if (err instanceof Error && err.name === "AbortError") {
      throw new Error(`TradingEconomics page timeout (> ${FETCH_TIMEOUT_MS}ms): ${url}`);
    }
    throw err;
  }
}

async function sweepOneMacroSeries(def: TeSeriesDef, dateKey: string): Promise<MacroSeriesSweepResult> {
  const base = { name: def.name, dateKey, written: 0 };
  try {
    const existing = await db.marketIndicatorPoint.findUnique({
      where: { name_dateKey: { name: def.name, dateKey } },
      select: { value: true },
    });
    if (existing) {
      return { ...base, ok: true, value: existing.value, note: "already recorded today (first observation of the day wins)" };
    }
    const page = await cached(`market-indicators:te:${def.name.toLowerCase()}`, PAGE_CACHE_TTL_MS, () =>
      fetchTePageAt(def.url),
    );
    const value = parseTeSeriesValue(page.value, def);
    if (value == null) {
      return { ...base, ok: false, value: null, note: `could not parse ${def.label} from the TradingEconomics page` };
    }

    const [res] = await persistIndicatorPoints([{ name: def.name, value }]);
    if (!res || !res.ok) {
      return { ...base, ok: false, value: null, note: res?.note.slice(0, 160) || `could not store today's ${def.name} point` };
    }
    if (res.action === "created") {
      console.log(`[market-indicators] ${def.name} ${dateKey}: ${value} recorded`);
      return { ...base, ok: true, value, written: 1, note: "" };
    }
    console.log(`[market-indicators] ${def.name} ${dateKey}: ${value} already recorded (concurrent sweep won the race)`);
    return {
      ...base,
      ok: true,
      value,
      written: res.written,
      note:
        res.action === "refreshed"
          ? `today's ${def.name} point refreshed (a re-run may update today's row only)`
          : "already recorded today (concurrent sweep won the race)",
    };
  } catch (err) {
    const note = (err as Error).message?.slice(0, 160) ?? "unknown error";
    console.warn(`[market-indicators] ${def.name} sweep failed:`, note);
    return { ...base, ok: false, value: null, note };
  }
}

export async function sweepMacroSeries(): Promise<MacroSeriesSweepResult[]> {
  const dateKey = istDateKey(new Date());
  const out: MacroSeriesSweepResult[] = [];
  for (let i = 0; i < MACRO_SERIES.length; i++) {
    if (i > 0) await new Promise((r) => setTimeout(r, MACRO_PAGE_GAP_MS));
    out.push(await sweepOneMacroSeries(MACRO_SERIES[i]!, dateKey));
  }
  return out;
}

export const GSEC_2Y_DEF: TeSeriesDef = {
  name: GSEC_2Y_NAME,
  label: "India 2Y G-sec yield",
  url: TE_2Y_URL,
  symbol: "GIND2Y:IND",
  metaNames: ["India 2Y", "India 2 Year Bond Yield"],
  descPatterns: [
    /yield on india 2 year bond yield (?:rose|fell|increased|decreased) to ([0-9]+(?:\.[0-9]+)?)/i,
  ],
  min: GSEC_YIELD_MIN,
  max: GSEC_YIELD_MAX,
};

export interface GsecSweepResult {
  ok: boolean;
  dateKey: string;
  yieldPct: number | null;
  written: number;
  note: string;

  windowDays: number;
}

export function istDateKey(now: Date): string {
  const istMs = now.getTime() + (5 * 60 + 30) * 60 * 1000;
  const d = new Date(istMs);
  const y = d.getUTCFullYear();
  const mo = String(d.getUTCMonth() + 1).padStart(2, "0");
  const day = String(d.getUTCDate()).padStart(2, "0");
  return `${y}-${mo}-${day}`;
}

export interface IndicatorPointValue {

  name: string;

  value: number | null;

  source?: string;
}

export interface IndicatorPointPersistResult {
  name: string;

  dateKey: string;
  ok: boolean;
  value: number | null;

  written: number;
  action: "created" | "refreshed" | "unchanged" | "skipped" | "failed";
  note: string;
}

export async function persistIndicatorPoints(values: IndicatorPointValue[]): Promise<IndicatorPointPersistResult[]> {
  const dateKey = istDateKey(new Date());
  const out: IndicatorPointPersistResult[] = [];
  for (const v of values) {
    const base = { dateKey, value: null as number | null, written: 0 };
    if (v == null || typeof v !== "object" || typeof v.name !== "string" || !v.name) {
      out.push({ ...base, name: "?", ok: false, action: "skipped", note: "no series name — nothing stored" });
      continue;
    }
    if (typeof v.value !== "number" || !Number.isFinite(v.value)) {
      out.push({
        ...base,
        name: v.name,
        ok: false,
        action: "skipped",
        note: "no finite value — nothing stored (never a guessed number)",
      });
      continue;
    }
    try {
      const prev = await db.marketIndicatorPoint.findUnique({
        where: { name_dateKey: { name: v.name, dateKey } },
        select: { value: true },
      });

      await db.marketIndicatorPoint.upsert({
        where: { name_dateKey: { name: v.name, dateKey } },
        create: { name: v.name, dateKey, value: v.value, source: v.source ?? GSEC_SOURCE },
        update: { value: v.value, source: v.source ?? GSEC_SOURCE },
      });
      const action: IndicatorPointPersistResult["action"] =
        prev == null ? "created" : prev.value === v.value ? "unchanged" : "refreshed";
      out.push({
        name: v.name,
        dateKey,
        ok: true,
        value: v.value,
        written: action === "created" || action === "refreshed" ? 1 : 0,
        action,
        note:
          action === "created"
            ? ""
            : action === "refreshed"
              ? "today's value refreshed (a re-run may update today's row only)"
              : "today's point already recorded with the same value",
      });
    } catch (err) {
      const note = (err as Error).message?.slice(0, 160) ?? "unknown error";
      console.warn(`[market-indicators] persist ${v.name} ${dateKey} failed:`, note);
      out.push({ ...base, name: v.name, ok: false, action: "failed", note });
    }
  }
  return out;
}

export async function sweepGsecYield(): Promise<GsecSweepResult> {
  const dateKey = istDateKey(new Date());
  try {
    const existing = await db.marketIndicatorPoint.findUnique({
      where: { name_dateKey: { name: GSEC_10Y_NAME, dateKey } },
      select: { value: true },
    });
    if (existing) {
      return {
        ok: true,
        dateKey,
        yieldPct: existing.value,
        written: 0,
        note: "today's GSEC_10Y point already recorded (first observation of the day wins)",
        windowDays: GSEC_WINDOW_DAYS,
      };
    }

    const page = await cached("market-indicators:te:gsec10y", PAGE_CACHE_TTL_MS, () => fetchTePageAt(TE_URL));
    const yieldPct = parseTradingEconomics10Y(page.value);
    if (yieldPct == null) {
      return {
        ok: false,
        dateKey,
        yieldPct: null,
        written: 0,
        note: "could not parse the India 10Y yield from the TradingEconomics page",
        windowDays: GSEC_WINDOW_DAYS,
      };
    }

    const [res] = await persistIndicatorPoints([{ name: GSEC_10Y_NAME, value: yieldPct }]);
    if (!res || !res.ok) {
      return {
        ok: false,
        dateKey,
        yieldPct: null,
        written: 0,
        note: res?.note.slice(0, 160) || "could not store today's GSEC_10Y point",
        windowDays: GSEC_WINDOW_DAYS,
      };
    }
    if (res.action === "created") {
      console.log(`[market-indicators] GSEC_10Y ${dateKey}: ${yieldPct.toFixed(3)}% recorded`);
      return { ok: true, dateKey, yieldPct, written: 1, note: "", windowDays: GSEC_WINDOW_DAYS };
    }
    console.log(`[market-indicators] GSEC_10Y ${dateKey}: already recorded (concurrent sweep won the race)`);
    return {
      ok: true,
      dateKey,
      yieldPct,
      written: res.written,
      note:
        res.action === "refreshed"
          ? "today's GSEC_10Y point refreshed (a re-run may update today's row only)"
          : "today's GSEC_10Y point already recorded (concurrent sweep won the race — first observation of the day wins)",
      windowDays: GSEC_WINDOW_DAYS,
    };
  } catch (err) {
    const note = (err as Error).message?.slice(0, 160) ?? "unknown error";
    console.warn("[market-indicators] G-sec sweep failed:", note);
    return { ok: false, dateKey, yieldPct: null, written: 0, note, windowDays: GSEC_WINDOW_DAYS };
  }
}

export const INDIA_VIX_NAME = "INDIA_VIX";
const INDIA_VIX_SYMBOL = "^INDIAVIX";
const INDIA_VIX_RANGE = "5y" as const;

const VIX_MIN = 3;
const VIX_MAX = 150;

export interface IndiaVixSweepResult {
  ok: boolean;
  pointsWritten: number;
  pointsStored: number;
  firstDate: string | null;
  lastDate: string | null;
  latestValue: number | null;
  note: string;
}

export async function getIndiaVixSeries(limitDays = 1825): Promise<Array<{ dateKey: string; value: number }>> {
  try {
    const rows = await db.marketIndicatorPoint.findMany({
      where: { name: INDIA_VIX_NAME },
      orderBy: { dateKey: "desc" },
      take: limitDays,
      select: { dateKey: true, value: true },
    });
    return rows.map((r) => ({ dateKey: r.dateKey, value: r.value })).reverse();
  } catch {
    return [];
  }
}

export async function sweepIndiaVix(): Promise<IndiaVixSweepResult> {
  const { getChart } = await import("./yahoo");
  const { istDateKeyFromChartIso } = await import("./benchmark-index");
  try {
    const points = await getChart(INDIA_VIX_SYMBOL, INDIA_VIX_RANGE, "1d");
    const rows: Array<{ dateKey: string; value: number }> = [];
    for (const p of points) {
      if (typeof p.close !== "number" || !Number.isFinite(p.close) || p.close < VIX_MIN || p.close > VIX_MAX) continue;
      const dateKey = istDateKeyFromChartIso(p.date);
      if (!dateKey) continue;
      rows.push({ dateKey, value: p.close });
    }
    if (!rows.length) {
      return { ok: false, pointsWritten: 0, pointsStored: 0, firstDate: null, lastDate: null, latestValue: null, note: "Yahoo chart returned no usable India VIX bars" };
    }
    const byDate = new Map<string, number>();
    for (const r of rows) byDate.set(r.dateKey, r.value);
    let pointsWritten = 0;
    for (const [dateKey, value] of byDate) {
      await db.marketIndicatorPoint.upsert({
        where: { name_dateKey: { name: INDIA_VIX_NAME, dateKey } },
        create: { name: INDIA_VIX_NAME, dateKey, value, source: "yahoo-chart" },
        update: { value },
      });
      pointsWritten++;
    }
    const stored = await db.marketIndicatorPoint.count({ where: { name: INDIA_VIX_NAME } });
    const sorted = [...byDate.keys()].sort();
    return {
      ok: true,
      pointsWritten,
      pointsStored: stored,
      firstDate: sorted[0] ?? null,
      lastDate: sorted[sorted.length - 1] ?? null,
      latestValue: byDate.get(sorted[sorted.length - 1]!) ?? null,
      note: `India VIX series upserted (${byDate.size} dates, ${sorted[0]} → ${sorted[sorted.length - 1]})`,
    };
  } catch (e) {
    return { ok: false, pointsWritten: 0, pointsStored: 0, firstDate: null, lastDate: null, latestValue: null, note: `India VIX sweep failed: ${(e as Error)?.message ?? "unknown error"}` };
  }
}

export async function sweepGsec2yYield(): Promise<GsecSweepResult> {
  const dateKey = istDateKey(new Date());
  try {
    const existing = await db.marketIndicatorPoint.findUnique({
      where: { name_dateKey: { name: GSEC_2Y_NAME, dateKey } },
      select: { value: true },
    });
    if (existing) {
      return {
        ok: true,
        dateKey,
        yieldPct: existing.value,
        written: 0,
        note: "today's GSEC_2Y point already recorded (first observation of the day wins)",
        windowDays: GSEC_WINDOW_DAYS,
      };
    }
    const page = await cached("market-indicators:te:gsec2y", PAGE_CACHE_TTL_MS, () => fetchTePageAt(TE_2Y_URL));
    const yieldPct = parseTeSeriesValue(page.value, GSEC_2Y_DEF);
    if (yieldPct == null) {
      return {
        ok: false,
        dateKey,
        yieldPct: null,
        written: 0,
        note: "could not parse the India 2Y yield from the TradingEconomics page",
        windowDays: GSEC_WINDOW_DAYS,
      };
    }
    const [res] = await persistIndicatorPoints([{ name: GSEC_2Y_NAME, value: yieldPct }]);
    if (!res || !res.ok) {
      return {
        ok: false,
        dateKey,
        yieldPct: null,
        written: 0,
        note: res?.note.slice(0, 160) || "could not store today's GSEC_2Y point",
        windowDays: GSEC_WINDOW_DAYS,
      };
    }
    if (res.action === "created") {
      console.log(`[market-indicators] GSEC_2Y ${dateKey}: ${yieldPct.toFixed(3)}% recorded`);
      return { ok: true, dateKey, yieldPct, written: 1, note: "", windowDays: GSEC_WINDOW_DAYS };
    }
    return {
      ok: true,
      dateKey,
      yieldPct,
      written: res.written,
      note: "today's GSEC_2Y point already recorded (concurrent sweep won the race — first observation of the day wins)",
      windowDays: GSEC_WINDOW_DAYS,
    };
  } catch (err) {
    const note = (err as Error).message?.slice(0, 160) ?? "unknown error";
    console.warn("[market-indicators] G-sec 2Y sweep failed:", note);
    return { ok: false, dateKey, yieldPct: null, written: 0, note, windowDays: GSEC_WINDOW_DAYS };
  }
}

export async function gsecCurveSpreadPct(): Promise<{ spreadPct: number | null; tenYearPct: number | null; twoYearPct: number | null; asOfKey: string | null }> {
  try {
    const tenYear = await db.marketIndicatorPoint.findFirst({
      where: { name: GSEC_10Y_NAME },
      orderBy: { dateKey: "desc" },
      select: { value: true, dateKey: true },
    });
    const twoYear = await db.marketIndicatorPoint.findFirst({
      where: { name: GSEC_2Y_NAME },
      orderBy: { dateKey: "desc" },
      select: { value: true, dateKey: true },
    });
    if (!tenYear || !twoYear) {
      return { spreadPct: null, tenYearPct: tenYear?.value ?? null, twoYearPct: twoYear?.value ?? null, asOfKey: null };
    }
    const asOfKey = tenYear.dateKey > twoYear.dateKey ? tenYear.dateKey : twoYear.dateKey;
    return { spreadPct: Math.round((tenYear.value - twoYear.value) * 1000) / 1000, tenYearPct: tenYear.value, twoYearPct: twoYear.value, asOfKey };
  } catch {
    return { spreadPct: null, tenYearPct: null, twoYearPct: null, asOfKey: null };
  }
}

export interface CrossAssetHistoryDef {
  symbol: string;
  name: string;
  min: number;
  max: number;
}

export const CROSS_ASSET_HISTORY: readonly CrossAssetHistoryDef[] = [
  { symbol: "^GSPC", name: SPX_NAME, min: 300, max: 200000 },
  { symbol: "INR=X", name: USDINR_NAME, min: 30, max: 120 },
  { symbol: "BZ=F", name: BRENT_CRUDE_NAME, min: 5, max: 400 },
  { symbol: INDIA_VIX_SYMBOL, name: INDIA_VIX_NAME, min: VIX_MIN, max: VIX_MAX },

  { symbol: "^HSI", name: HANG_SENG_NAME, min: 5000, max: 45000 },
  { symbol: "^N225", name: NIKKEI_225_NAME, min: 5000, max: 90000 },
  { symbol: "EEMA", name: EM_PROXY_NAME, min: 10, max: 200 },
];

export const CROSS_ASSET_HISTORY_PERIOD1_SEC = Math.floor(Date.UTC(2007, 10, 1) / 1000);

export interface CrossAssetHistorySweepResult {
  ok: boolean;
  symbol: string;
  name: string;
  pointsWritten: number;
  pointsStored: number;
  firstDate: string | null;
  lastDate: string | null;
  note: string;
}

export async function sweepCrossAssetHistory(): Promise<CrossAssetHistorySweepResult[]> {
  const { getChartPeriod } = await import("./yahoo");
  const { istDateKeyFromChartIso } = await import("./benchmark-index");
  const out: CrossAssetHistorySweepResult[] = [];
  for (const def of CROSS_ASSET_HISTORY) {
    const fail = (note: string): CrossAssetHistorySweepResult => ({
      ok: false, symbol: def.symbol, name: def.name, pointsWritten: 0, pointsStored: 0, firstDate: null, lastDate: null, note,
    });
    try {
      const points = await getChartPeriod(def.symbol, CROSS_ASSET_HISTORY_PERIOD1_SEC, "1d");
      const byDate = new Map<string, number>();
      for (const p of points) {
        if (typeof p.close !== "number" || !Number.isFinite(p.close) || p.close < def.min || p.close > def.max) continue;
        const dateKey = istDateKeyFromChartIso(p.date);
        if (!dateKey) continue;
        byDate.set(dateKey, p.close);
      }
      if (byDate.size === 0) {
        out.push(fail("Yahoo chart returned no usable bars"));
        continue;
      }

      const existing = await db.marketIndicatorPoint.findMany({
        where: { name: def.name },
        select: { dateKey: true },
      });
      const known = new Set(existing.map((r) => r.dateKey));
      const missing = [...byDate.entries()].filter(([dateKey]) => !known.has(dateKey));
      if (missing.length > 0) {

        try {
          await db.marketIndicatorPoint.createMany({
            data: missing.map(([dateKey, value]) => ({ name: def.name, dateKey, value, source: "yahoo-chart-history" })),
          });
        } catch {
          const storedAfter = await db.marketIndicatorPoint.count({ where: { name: def.name } });
          const sorted2 = [...byDate.keys()].sort();
          out.push({
            ok: true,
            symbol: def.symbol,
            name: def.name,
            pointsWritten: Math.max(0, storedAfter - existing.length),
            pointsStored: storedAfter,
            firstDate: sorted2[0] ?? null,
            lastDate: sorted2[sorted2.length - 1] ?? null,
            note: `${def.name}: partial batch (a concurrent sweep won part of the race — the next sweep writes the remainder)`,
          });
          continue;
        }
      }
      const stored = await db.marketIndicatorPoint.count({ where: { name: def.name } });
      const sorted = [...byDate.keys()].sort();
      out.push({
        ok: true,
        symbol: def.symbol,
        name: def.name,
        pointsWritten: missing.length,
        pointsStored: stored,
        firstDate: sorted[0] ?? null,
        lastDate: sorted[sorted.length - 1] ?? null,
        note: `${def.name}: ${missing.length} new bar(s), ${stored} stored (${sorted[0]} → ${sorted[sorted.length - 1]})`,
      });
    } catch (e) {
      out.push(fail(`${def.symbol} history sweep failed: ${(e as Error)?.message?.slice(0, 120) ?? "unknown error"}`));
    }
  }
  return out;
}

export const FRED_HISTORY_SOURCE = "fred-graph-csv";

const FRED_CSV_URL_BASE = "https://fred.stlouisfed.org/graph/fredgraph.csv?id=";

const FRED_FETCH_TIMEOUT_MS = 8_000;

const BACKFILL_CHUNK_SIZE = 60;

const FRED_CSV_GAP_MS = 750;

export function parseFredCsv(text: string): Array<{ dateKey: string; value: number }> {
  const out: Array<{ dateKey: string; value: number }> = [];
  if (typeof text !== "string") return out;
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    const fields = line.split(",");
    if (fields.length < 2) continue;
    const dateKey = fields[0]!.trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dateKey)) continue;
    const year = Number(dateKey.slice(0, 4));
    if (!Number.isFinite(year) || year < 1900 || year > 2100) continue;
    const rawValue = fields[1]!.trim();
    if (rawValue === "" || rawValue === ".") continue;
    const value = Number(rawValue);
    if (!Number.isFinite(value)) continue;
    out.push({ dateKey, value });
  }
  return out;
}

export interface FredSeriesDef {

  name: string;

  fredId: string;

  label: string;

  min: number;
  max: number;

  caveat: string;
}

export const FRED_HISTORY_SERIES: readonly FredSeriesDef[] = [
  {
    name: BRENT_CRUDE_NAME,
    fredId: "DCOILBRENTEU",
    label: "Brent crude oil",
    min: 10,
    max: 300,
    caveat: "",
  },
  {
    name: WTI_CRUDE_NAME,

    fredId: "DCOILWTICO",
    label: "WTI crude oil",
    min: 10,
    max: 300,
    caveat: "fetched as DCOILWTICO — FRED discontinued the DCOILWTI id (live-probed 404, 2026-10-24)",
  },
  {
    name: US_10Y_NAME,
    fredId: "DGS10",
    label: "US 10Y Treasury yield",
    min: 0,
    max: 20,
    caveat: "",
  },
  {
    name: DXY_NAME,
    fredId: "DTWEXBGS",
    label: "US Dollar Index",
    min: 60,
    max: 160,
    caveat:
      "DTWEXBGS is the Fed's broad trade-weighted dollar index (served from 2006-01-02), not the ICE DXY basket the daily TE snapshot quotes",
  },
  {
    name: SPX_NAME,
    fredId: "SP500",
    label: "S&P 500 index",
    min: 200,
    max: 10000,
    caveat:
      "FRED's SP500 series serves a rolling 10-year licensing window (2016-10-24 onward as live-probed 2026-10-24; 2013 in earlier years) — shallower than the Yahoo ^GSPC leg's 2007 start",
  },
];

export interface MacroHistoryBackfillResult {

  name: string;
  ok: boolean;

  rowsWritten: number;

  firstDateKey: string | null;
  lastDateKey: string | null;
  note: string;
}

async function fetchFredCsvAt(url: string): Promise<string> {
  const res = await httpFetch(url, { timeoutMs: FRED_FETCH_TIMEOUT_MS, bare: true });
  if (!res.ok) throw new Error(`FRED HTTP ${res.status}`);
  return await readBodyBounded(res, FRED_FETCH_TIMEOUT_MS);
}

async function chunkedUpsertIndicatorHistory(
  name: string,
  rows: Array<{ dateKey: string; value: number }>,
  source: string,
): Promise<number> {
  let written = 0;
  const now = new Date();
  for (let i = 0; i < rows.length; i += BACKFILL_CHUNK_SIZE) {
    const chunk = rows.slice(i, i + BACKFILL_CHUNK_SIZE);
    const values: Array<ReturnType<typeof Prisma.sql>> = [];
    for (const r of chunk) {
      values.push(
        Prisma.sql`(lower(hex(randomblob(16))), ${name}, ${r.dateKey}, ${r.value}, ${source}, ${now})`,
      );
    }

    const res = await withSqliteBusyRetry(() => db.$executeRaw`
      INSERT INTO MarketIndicatorPoint (id, name, dateKey, value, source, createdAt)
      VALUES ${Prisma.join(values)}
      ON CONFLICT(name, dateKey) DO UPDATE SET
        value = excluded.value,
        source = excluded.source
      WHERE MarketIndicatorPoint.value != excluded.value`);
    written += res;
  }
  return written;
}

export async function backfillMacroHistoryFromFred(): Promise<MacroHistoryBackfillResult[]> {
  const out: MacroHistoryBackfillResult[] = [];
  for (let i = 0; i < FRED_HISTORY_SERIES.length; i++) {
    const def = FRED_HISTORY_SERIES[i]!;
    if (i > 0) await new Promise((r) => setTimeout(r, FRED_CSV_GAP_MS));
    const fail = (note: string): MacroHistoryBackfillResult => ({
      name: def.name, ok: false, rowsWritten: 0, firstDateKey: null, lastDateKey: null, note,
    });
    try {
      const csv = await fetchFredCsvAt(FRED_CSV_URL_BASE + def.fredId);
      const parsed = parseFredCsv(csv);
      if (parsed.length === 0) {
        out.push(fail(`FRED ${def.fredId} served no usable rows (empty or malformed CSV)`));
        continue;
      }

      const usable: Array<{ dateKey: string; value: number }> = [];
      let outOfBand = 0;
      for (const p of parsed) {
        if (p.value >= def.min && p.value <= def.max) usable.push(p);
        else outOfBand++;
      }
      if (usable.length === 0) {
        out.push(
          fail(
            `FRED ${def.fredId}: all ${parsed.length} served row(s) fell outside the ${def.min}–${def.max} sanity band — a wrong-series serve, stored never`,
          ),
        );
        continue;
      }
      usable.sort((a, b) => (a.dateKey < b.dateKey ? -1 : a.dateKey > b.dateKey ? 1 : 0));
      const rowsWritten = await chunkedUpsertIndicatorHistory(def.name, usable, FRED_HISTORY_SOURCE);
      const firstDateKey = usable[0]!.dateKey;
      const lastDateKey = usable[usable.length - 1]!.dateKey;
      const note =
        `FRED ${def.fredId}: ${usable.length} usable row(s) ${firstDateKey} → ${lastDateKey}, ${rowsWritten} new/revised` +
        (outOfBand > 0 ? `, ${outOfBand} outside the ${def.min}–${def.max} band skipped honestly` : "") +
        (def.caveat ? ` — ${def.caveat}` : "");
      console.log(
        `[market-indicators] ${def.name} ← FRED ${def.fredId}: ${rowsWritten} new/revised (${usable.length} rows ${firstDateKey} → ${lastDateKey})`,
      );
      out.push({ name: def.name, ok: true, rowsWritten, firstDateKey, lastDateKey, note });
    } catch (err) {
      const note = (err as Error).message?.slice(0, 160) ?? "unknown error";
      console.warn(`[market-indicators] FRED ${def.fredId} backfill failed:`, note);
      out.push(fail(note));
    }
  }
  return out;
}

export const GOLD_YAHOO_SYMBOL = "GC=F";
export const GOLD_YAHOO_RANGE = "10y" as const;

export const GOLD_USD_MIN = 100;
export const GOLD_USD_MAX = 5000;

export async function backfillGoldHistoryFromYahoo(): Promise<MacroHistoryBackfillResult> {
  const fail = (note: string): MacroHistoryBackfillResult => ({
    name: GOLD_NAME, ok: false, rowsWritten: 0, firstDateKey: null, lastDateKey: null, note,
  });
  try {
    const { getChart } = await import("./yahoo");
    const { istDateKeyFromChartIso } = await import("./benchmark-index");
    const points = await getChart(GOLD_YAHOO_SYMBOL, GOLD_YAHOO_RANGE, "1d");
    const byDate = new Map<string, number>();
    for (const p of points) {
      if (
        typeof p.close !== "number" ||
        !Number.isFinite(p.close) ||
        p.close < GOLD_USD_MIN ||
        p.close > GOLD_USD_MAX
      ) {
        continue;
      }
      const dateKey = istDateKeyFromChartIso(p.date);
      if (!dateKey) continue;
      byDate.set(dateKey, p.close);
    }
    if (byDate.size === 0) {
      return fail("Yahoo chart returned no usable gold bars");
    }
    const rows = [...byDate.entries()].map(([dateKey, value]) => ({ dateKey, value }));
    rows.sort((a, b) => (a.dateKey < b.dateKey ? -1 : a.dateKey > b.dateKey ? 1 : 0));
    const rowsWritten = await chunkedUpsertIndicatorHistory(GOLD_NAME, rows, "yahoo-chart");
    const firstDateKey = rows[0]!.dateKey;
    const lastDateKey = rows[rows.length - 1]!.dateKey;
    console.log(
      `[market-indicators] GOLD ← Yahoo ${GOLD_YAHOO_SYMBOL}: ${rowsWritten} new/revised (${rows.length} bars ${firstDateKey} → ${lastDateKey})`,
    );
    return {
      name: GOLD_NAME,
      ok: true,
      rowsWritten,
      firstDateKey,
      lastDateKey,
      note: `Yahoo ${GOLD_YAHOO_SYMBOL}: ${rows.length} usable bar(s) ${firstDateKey} → ${lastDateKey}, ${rowsWritten} new/revised`,
    };
  } catch (err) {
    const note = (err as Error).message?.slice(0, 160) ?? "unknown error";
    console.warn("[market-indicators] gold history backfill failed:", note);
    return fail(note);
  }
}
