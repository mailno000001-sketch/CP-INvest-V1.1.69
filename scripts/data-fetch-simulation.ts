import { writeFileSync } from "node:fs";

import { getQuotes, getQuoteSummary, getChart, getBalanceSheet, searchSymbols } from "../src/lib/market-data/yahoo";
import { getQuotesReliable } from "../src/lib/market-data/quote-fallback";
import { tradingViewQuotes } from "../src/lib/market-data/tradingview";
import { googleFinanceQuote } from "../src/lib/market-data/google-finance";
import { getScreenerData, searchScreener } from "../src/lib/market-data/screener";
import { getGrowwProfile } from "../src/lib/market-data/groww";
import { fetchTickertapeQuotes, searchTickertape } from "../src/lib/market-data/tickertape";
import { fetchYahooScreenerUniverse } from "../src/lib/market-data/yahoo-screener";
import { fetchKiteNamedScrips } from "../src/lib/market-data/kite";
import { fetchMfapiNavHistory } from "../src/lib/market-data/mfapi";
import { getGrowwFundHoldings } from "../src/lib/market-data/groww-funds";
import {
  getTickertapeMfFacts,
  getEtMoneyFundFacts,
  getAdvisorkhojFundFacts,
  getPaisabazaarFundFacts,
} from "../src/lib/market-data/mf-sources";
import { fetchMoneycontrolNews } from "../src/lib/market-data/moneycontrol-news";
import { searchValuepickr } from "../src/lib/market-data/valuepickr";
import { tryBseAnnouncements } from "../src/lib/market-data/exchange-feeds";
import { cacheDelete } from "../src/lib/market-data/cache";

const args = process.argv.slice(2);
const argOf = (name: string): string | undefined => {
  const hit = args.find((a) => a.startsWith(`--${name}=`));
  return hit ? hit.slice(name.length + 3) : undefined;
};
const ITERATIONS = Math.max(1, Number(argOf("iterations") ?? 10) || 10);
const ONLY = argOf("only")?.toLowerCase();
const PART = (argOf("part") ?? "all").toLowerCase();
const BASE = process.env.SIM_BASE_URL ?? "http://localhost:3000";

interface HttpObs {
  host: string;
  status: number | null;
  ms: number;
  err?: string;
}
const httpLog: HttpObs[] = [];
const realFetch = globalThis.fetch.bind(globalThis);
globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const url =
    typeof input === "string" ? input : input instanceof URL ? input.href : (input as Request).url;
  let host = "?";
  try {
    host = new URL(url).host;
  } catch {

  }
  const t0 = Date.now();
  try {
    const res = await realFetch(input as RequestInfo, init);
    httpLog.push({ host, status: res.status, ms: Date.now() - t0 });
    return res;
  } catch (e) {
    httpLog.push({ host, status: null, ms: Date.now() - t0, err: String(e).slice(0, 90) });
    throw e;
  }
}) as typeof fetch;

const BLOCK_STATUSES = new Set([401, 403, 404, 429, 503]);

type IterKind = "ok" | "invalid" | "empty" | "error" | "blocked";
interface Iteration {
  i: number;
  kind: IterKind;
  ms: number;
  rows: number;
  errs: string[];
  blockedStatuses: number[];
}
interface CaseOutcome {
  name: string;
  group: string;
  part: "A" | "B";
  iterations: Iteration[];
  notes: string[];
  skipped?: string;
}
interface CaseDef {
  name: string;
  group: string;
  gapMs?: number;
  prep?: () => void;
  loader: (i: number) => Promise<unknown>;

  validate: (data: unknown) => string[];
  count?: (data: unknown) => number;
  isEmpty?: (data: unknown) => boolean;

  metric?: (data: unknown) => unknown;
  consistency?: (metrics: unknown[]) => string[];
}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

function classifyBlocked(slice: HttpObs[]): number[] {
  return [...new Set(slice.filter((h) => h.status != null && BLOCK_STATUSES.has(h.status)).map((h) => h.status!))];
}

async function runCase(def: CaseDef): Promise<CaseOutcome> {
  const out: CaseOutcome = { name: def.name, group: def.group, part: /route/i.test(def.group) ? "B" : "A", iterations: [], notes: [] };
  const metrics: unknown[] = [];
  for (let i = 1; i <= ITERATIONS; i++) {
    try {
      def.prep?.();
    } catch (e) {
      out.iterations.push({ i, kind: "error", ms: 0, rows: 0, errs: [`prep failed: ${String(e).slice(0, 90)}`], blockedStatuses: [] });
      continue;
    }
    const mark = httpLog.length;
    const t0 = Date.now();
    let data: unknown = null;
    let kind: IterKind = "ok";
    let errs: string[] = [];
    let rows = 0;
    try {
      data = await def.loader(i);
      errs = def.validate(data);
      rows = def.count?.(data) ?? (Array.isArray(data) ? data.length : 0);
    } catch (e) {
      kind = "error";
      errs = [String(e).slice(0, 140)];
    }
    const blocked = classifyBlocked(httpLog.slice(mark));
    const emptyFlag = (() => {
      try {
        return def.isEmpty?.(data) ?? (Array.isArray(data) && data.length === 0);
      } catch {
        return false;
      }
    })();

    if (kind === "error") {
      if (blocked.length > 0) kind = "blocked";
    } else if (emptyFlag && blocked.length > 0) {
      kind = "blocked";
    } else if (emptyFlag) {
      kind = "empty";
    } else if (errs.length > 0) {
      kind = "invalid";
    }
    out.iterations.push({ i, kind, ms: Date.now() - t0, rows, errs, blockedStatuses: blocked });
    if (def.metric) metrics.push(def.metric(data));
    await sleep(def.gapMs ?? 350);
  }
  if (def.consistency) out.notes.push(...def.consistency(metrics));
  const counts = tally(out.iterations);
  const ms = out.iterations.map((x) => x.ms).sort((a, b) => a - b);
  const p50 = ms.length ? ms[Math.floor(ms.length / 2)] : 0;
  const firstErr = out.iterations.find((x) => x.errs.length > 0)?.errs[0];
  console.log(
    `[${pad(counts.ok)}/${ITERATIONS} ok] ${def.name}` +
      (counts.invalid ? ` · INVALID=${counts.invalid}` : "") +
      (counts.empty ? ` · EMPTY=${counts.empty}` : "") +
      (counts.blocked ? ` · BLOCKED=${counts.blocked}(${[...new Set(out.iterations.flatMap((x) => x.blockedStatuses))].join(",")})` : "") +
      (counts.error ? ` · ERROR=${counts.error}` : "") +
      ` · p50 ${p50}ms` +
      (firstErr ? ` · first: ${firstErr}` : ""),
  );
  out.notes.filter((n) => n).forEach((n) => console.log(`    ↳ ${n}`));
  return out;
}

function tally(iters: Iteration[]): Record<IterKind, number> {
  const t: Record<IterKind, number> = { ok: 0, invalid: 0, empty: 0, error: 0, blocked: 0 };
  iters.forEach((x) => t[x.kind]++);
  return t;
}
function pad(n: number): string {
  return n === ITERATIONS ? `${n}` : `${n}`.padStart(String(ITERATIONS).length, " ");
}

interface SimQuote {
  symbol: string;
  price: number | null;
  prevClose: number | null;
  name: string | null;
  changePct?: number | null;
  marketCapCr?: number | null;

  sourceTier?: string;
}
interface SimNavPoint { dateKey: string; nav: number; }
interface SimFundHolding { stockName: string; weightPct: number; }
interface SimQuoteSummary {
  fundamentals?: Record<string, unknown> | null;
  analyst?: { targetMean?: number | null } | null;
  balanceSheet?: unknown[] | null;
}
interface SimScreenerTable { rows?: unknown[] | null; }
interface SimScreenerData {
  name?: string | null;
  ratios?: { marketCapCr?: number | null } | null;
  quarterly?: SimScreenerTable | null;
  profitLoss?: SimScreenerTable | null;
  balanceSheet?: SimScreenerTable | null;
}
interface SimGrowwProfile {
  degraded?: boolean;
  growwId?: string | null;
  about?: string | null;
  sector?: string | null;
}
interface SimSymbolHit { symbol?: string | null; }
interface SimVpThread { url?: string | null; title?: string | null; }
interface SimChartPoint { date: string; close: number | null; volume?: number | null; }
interface SimUniverseRow { symbol: string; marketCapCr: number | null; }
interface SimKiteScrip { ticker: string; }
interface SimTtSecurity { sid: string; ticker: string; }
interface SimAnnouncement { title?: string | null; url?: string | null; category?: string | null; }
interface SimNewsItem { title?: string | null; link?: string | null; pubDate?: string | null; }
interface SimFundData {
  holdings?: SimFundHolding[] | null;
  facts?: { aumCr?: number | null } | null;
}
interface SimMfFacts {
  schemeName?: string | null;
  holdings?: SimFundHolding[] | null;
}

interface SimIdRow {
  id?: string | number | null;
  winId?: string | number | null;
  marketCapCr?: number | null;
}

const isArr = (x: unknown): x is unknown[] => Array.isArray(x);

function quoteErrs(q: SimQuote): string[] {
  const errs: string[] = [];
  if (!q || typeof q !== "object") return ["quote is not an object"];
  if (!(Number(q.price) > 0)) errs.push(`price=${q.price}`);
  if (!(Number(q.prevClose) > 0)) errs.push(`prevClose=${q.prevClose}`);
  if (typeof q.name !== "string" || !q.name.trim()) errs.push("name empty");
  if (q.changePct != null && Math.abs(Number(q.changePct)) > 25) errs.push(`changePct=${q.changePct} (±25% band)`);
  if (q.marketCapCr != null && !(Number(q.marketCapCr) > 0)) errs.push(`marketCapCr=${q.marketCapCr}`);
  return errs;
}

function navErrs(pts: SimNavPoint[]): string[] {
  const errs: string[] = [];
  if (pts.length < 100) errs.push(`only ${pts.length} NAV points`);
  let prevKey = "";
  for (const p of pts) {
    if (!(Number(p.nav) > 0)) {
      errs.push(`nav=${p.nav} at ${p.dateKey}`);
      break;
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(p.dateKey))) {
      errs.push(`bad dateKey ${p.dateKey}`);
      break;
    }
    if (p.dateKey <= prevKey) {
      errs.push(`dates not ascending at ${p.dateKey}`);
      break;
    }
    prevKey = p.dateKey;
  }
  const last = pts[pts.length - 1];
  if (last) {
    const ageDays = (Date.now() - Date.parse(`${last.dateKey}T00:00:00Z`)) / 86_400_000;
    if (ageDays > 10) errs.push(`last NAV ${last.dateKey} is ${Math.round(ageDays)}d old`);
  }
  return errs;
}

function holdingErrs(rows: SimFundHolding[]): string[] {
  const errs: string[] = [];
  let sum = 0;
  for (const h of rows) {
    const w = Number(h.weightPct);
    if (!(w > 0 && w <= 100)) {
      errs.push(`weightPct=${h.weightPct} on ${String(h.stockName).slice(0, 24)}`);
      break;
    }
    sum += w;
  }
  if (sum > 105) errs.push(`weights sum ${sum.toFixed(1)}% > 105%`);
  return errs;
}

function spreadOf(nums: number[]): number | null {
  const valid = nums.filter((n) => Number.isFinite(n) && n > 0);
  if (valid.length < 2) return null;
  const mean = valid.reduce((a, b) => a + b, 0) / valid.length;
  const min = Math.min(...valid);
  const max = Math.max(...valid);
  return ((max - min) / mean) * 100;
}

function priceConsistency(metrics: unknown[], label: string): string[] {
  const maps = metrics.filter((m): m is Record<string, number> => !!m && typeof m === "object");
  if (maps.length < 2) return [];
  const symbols = Object.keys(maps[0]);
  const notes: string[] = [];
  for (const s of symbols) {
    const spread = spreadOf(maps.map((m) => m[s]));
    if (spread != null && spread > 25) notes.push(`${label}: ${s} price spread ${spread.toFixed(1)}% across runs (±25% band)`);
  }
  return notes;
}

const AMFI = "122639";
const FUND_NAME = "Testhouse Flexi Cap Fund";
const AMFI2 = "147946";

const fetcherCases: CaseDef[] = [
  {
    name: "yahoo getQuotes (5 large caps)",
    group: "stock-quotes",
    loader: () => getQuotes(["RELIANCE.NS", "TCS.NS", "INFY.NS", "HDFCBANK.NS", "ICICIBANK.NS"]),
    validate: (d) => {
      if (!isArr(d) || d.length !== 5) return [`expected 5 quotes, got ${isArr(d) ? d.length : typeof d}`];
      return d.flatMap((q) => quoteErrs(q as SimQuote).map((e) => `${(q as SimQuote).symbol}: ${e}`));
    },
    metric: (d) => Object.fromEntries(((isArr(d) ? d : []) as SimQuote[]).map((q) => [q.symbol, q.price])),
    consistency: (m) => priceConsistency(m, "getQuotes"),
  },
  {
    name: "quote-fallback getQuotesReliable (3-tier chain)",
    group: "stock-quotes",
    loader: () => getQuotesReliable(["RELIANCE.NS", "TCS.BO", "DIXON.NS"]),
    validate: (d) => {
      if (!isArr(d)) return ["not an array"];
      if (d.length !== 3) return [`expected 3 quotes, got ${d.length}`];
      const errs = d.flatMap((q) => quoteErrs(q as SimQuote).map((e) => `${(q as SimQuote).symbol}: ${e}`));
      for (const q of d as SimQuote[]) if (!q.sourceTier) errs.push(`${q.symbol}: no sourceTier attribution`);
      return errs;
    },
    metric: (d) => Object.fromEntries(((isArr(d) ? d : []) as SimQuote[]).map((q) => [q.symbol, q.price])),
    consistency: (m) => priceConsistency(m, "getQuotesReliable"),
  },
  {
    name: "tradingview tradingViewQuotes (tier-2)",
    group: "stock-quotes",
    loader: () => tradingViewQuotes(["TCS", "RELIANCE", "INFY"]),
    validate: (d) => {
      if (!isArr(d) || d.length < 3) return [`expected ≥3 legs (NSE+BSE), got ${isArr(d) ? d.length : typeof d}`];

      return d.flatMap((q) => quoteErrs(q as SimQuote).filter((e) => !e.startsWith("prevClose=")).map((e) => `${(q as SimQuote).symbol}: ${e}`));
    },
    metric: (d) => Object.fromEntries(((isArr(d) ? d : []) as SimQuote[]).map((q) => [q.symbol, q.price])),
    consistency: (m) => priceConsistency(m, "tradingViewQuotes"),
  },
  {
    name: "google-finance googleFinanceQuote (tier-3)",
    group: "stock-quotes",
    loader: () => googleFinanceQuote("TCS", "NSE"),

    validate: (d) => (d ? quoteErrs(d as SimQuote).map((e) => `TCS.NSE: ${e}`) : []),
    isEmpty: (d) => !d,
    metric: (d) => ({ TCS: (d as SimQuote | null)?.price }),
    consistency: (m) => priceConsistency(m, "googleFinance"),
  },
  {
    name: "yahoo getQuoteSummary (fundamentals+analyst+profile)",
    group: "stock-deep",
    gapMs: 600,
    loader: () => getQuoteSummary("TCS.NS"),
    validate: (d) => {
      const errs: string[] = [];
      const f = (d as SimQuoteSummary)?.fundamentals;
      if (!f || typeof f !== "object") return ["no fundamentals object"];
      const nums = Object.values(f).filter((v) => typeof v === "number" && Number.isFinite(v));
      if (nums.length < 5) errs.push(`only ${nums.length} numeric fundamentals fields`);
      const a = (d as SimQuoteSummary)?.analyst;
      if (a && a.targetMean != null && !(Number(a.targetMean) > 0)) errs.push(`analyst.targetMean=${a.targetMean}`);
      const bs = (d as SimQuoteSummary)?.balanceSheet;
      if (isArr(bs) && bs.length < 2) errs.push(`balanceSheet years=${bs.length}`);
      return errs;
    },
  },
  {
    name: "yahoo getChart TCS 1y daily",
    group: "stock-deep",
    loader: () => getChart("TCS.NS", "1y", "1d"),
    validate: (d) => {
      if (!isArr(d)) return ["not an array"];
      if (d.length < 180) return [`only ${d.length} points for 1y`];
      let prev = "";
      for (const p of d as SimChartPoint[]) {
        if (!(Number(p.close) > 0)) return [`close=${p.close} at ${p.date}`];
        if (p.volume != null && !(Number(p.volume) >= 0)) return [`volume=${p.volume} at ${p.date}`];
        if (String(p.date) <= prev) return [`dates not ascending at ${p.date}`];
        prev = String(p.date);
      }
      return [];
    },
    metric: (d) => (isArr(d) ? d.length : 0),
    consistency: (m) => {
      const lens = m.filter((x) => typeof x === "number") as number[];
      const spread = spreadOf(lens);
      return spread != null && spread > 10 ? [`chart point count varies ${spread.toFixed(0)}% across runs`] : [];
    },
  },
  {
    name: "yahoo getBalanceSheet TCS",
    group: "stock-deep",
    loader: () => getBalanceSheet("TCS.NS"),
    validate: (d) => {
      if (!isArr(d)) return ["not an array"];
      if (d.length < 2) return [`only ${d.length} balance-sheet years`];
      return [];
    },
  },
  {
    name: "screener.in getScreenerData (deep statements)",
    group: "stock-deep",
    gapMs: 800,
    loader: () => getScreenerData("TCS"),
    validate: (d) => {
      const errs: string[] = [];
      const sd = d as SimScreenerData;
      if (!sd || typeof sd !== "object") return ["no ScreenerData"];
      if (typeof sd.name !== "string" || !sd.name.trim()) errs.push("name empty");
      const r = sd.ratios;
      if (!r || !(Number(r.marketCapCr) > 0)) errs.push(`ratios.marketCapCr=${r?.marketCapCr}`);
      const tables: Array<[string, SimScreenerTable | null | undefined]> = [
        ["quarterly", sd.quarterly],
        ["profitLoss", sd.profitLoss],
        ["balanceSheet", sd.balanceSheet],
      ];
      for (const [label, t] of tables) {
        if (!t || !isArr(t.rows) || t.rows.length < 2) errs.push(`${label} rows=${t?.rows?.length ?? 0}`);
      }
      return errs;
    },
  },
  {
    name: "groww getGrowwProfile TCS",
    group: "stock-deep",
    prep: () => cacheDelete("groww:TCS"),
    loader: () => getGrowwProfile("TCS"),
    validate: (d) => {
      const p = d as SimGrowwProfile;
      if (!p) return ["null profile"];
      const errs: string[] = [];
      if (p.degraded) return [];
      if (typeof p.growwId !== "string" || !p.growwId.trim()) errs.push("growwId empty");
      if (!p.about && !p.sector) errs.push("neither about nor sector");
      return errs;
    },
    isEmpty: (d) => !!(d as SimGrowwProfile | null)?.degraded,
  },
  {
    name: "yahoo searchSymbols TCS",
    group: "search",
    loader: () => searchSymbols("TCS"),
    validate: (d) => {
      if (!isArr(d) || d.length === 0) return ["no hits"];
      const bad = (d as SimSymbolHit[]).filter((h) => !String(h.symbol ?? "").match(/\.(NS|BO)$/));
      return bad.length === d.length ? ["no .NS/.BO hits"] : [];
    },
  },
  {
    name: "screener searchScreener TCS",
    group: "search",
    gapMs: 800,
    loader: () => searchScreener("TCS"),
    validate: (d) => (isArr(d) && d.length > 0 ? [] : ["no hits"]),
  },
  {
    name: "tickertape searchTickertape TCS",
    group: "search",
    loader: () => searchTickertape("TCS"),
    validate: (d) => (isArr(d) && d.length > 0 ? [] : ["no hits"]),
  },
  {
    name: "valuepickr searchValuepickr Dixon",
    group: "search",
    prep: () => cacheDelete("vp:dixon"),
    loader: () => searchValuepickr("Dixon"),
    validate: (d) => {
      if (!isArr(d) || d.length === 0) return ["no threads"];
      return (d as SimVpThread[]).some((t) => !t.url || !t.title) ? ["thread missing url/title"] : [];
    },
  },
  {
    name: "yahoo-screener universe (force)",
    group: "universe",
    gapMs: 600,
    loader: () => fetchYahooScreenerUniverse(true),
    validate: (d) => {
      if (!isArr(d)) return ["not an array"];
      const rows = d as SimUniverseRow[];
      if (rows.length < 5000) return [`only ${rows.length} companies`];
      const errs: string[] = [];
      const top10 = rows.slice(0, 10).map((r) => r.symbol);
      if (!top10.includes("RELIANCE") || !top10.includes("TCS")) errs.push(`top-10 missing RELIANCE/TCS: ${top10.join(",")}`);
      for (let k = 0; k < 100; k++) {
        if (!(Number(rows[k].marketCapCr) > 0)) {
          errs.push(`row ${k} marketCapCr=${rows[k].marketCapCr}`);
          break;
        }
      }
      for (let k = 1; k < 50; k++) {
        if (Number(rows[k - 1].marketCapCr) < Number(rows[k].marketCapCr)) {
          errs.push(`mcap sort broken at row ${k}`);
          break;
        }
      }
      return errs;
    },
    metric: (d) => (isArr(d) ? d.length : 0),
    consistency: (m) => {
      const lens = m.filter((x) => typeof x === "number") as number[];
      if (lens.length < 2) return [];
      const spread = spreadOf(lens.map((n) => n + 1));
      return spread != null && spread > 5 ? [`universe count varies ${spread.toFixed(1)}% across runs`] : [];
    },
  },
  {
    name: "kite fetchKiteNamedScrips (force, BSE master)",
    group: "universe",
    gapMs: 600,
    loader: () => fetchKiteNamedScrips(true),
    validate: (d) => {
      if (!isArr(d)) return ["not an array"];
      const rows = d as SimKiteScrip[];
      if (rows.length < 4000) return [`only ${rows.length} scrips`];
      return rows.some((r) => !r.ticker) ? ["scrip with empty ticker"] : [];
    },
    metric: (d) => (isArr(d) ? d.length : 0),
    consistency: (m) => {
      const lens = m.filter((x) => typeof x === "number") as number[];
      if (lens.length < 2) return [];
      const spread = spreadOf(lens.map((n) => n + 1));
      return spread != null && spread > 5 ? [`kite count varies ${spread.toFixed(1)}% across runs`] : [];
    },
  },
  {
    name: "tickertape fetchTickertapeUniverse (fresh module per run)",
    group: "universe",
    gapMs: 600,
    loader: async (i) => {

      const modSpec = `../src/lib/market-data/tickertape.ts?sim=${i}`;
      const mod = await import(modSpec);
      return mod.fetchTickertapeUniverse();
    },
    validate: (d) => {
      if (!isArr(d)) return ["not an array"];
      const rows = d as SimTtSecurity[];
      if (rows.length < 5000) return [`only ${rows.length} securities`];
      return rows.some((r) => !r.sid || !r.ticker) ? ["security missing sid/ticker"] : [];
    },
    metric: (d) => (isArr(d) ? d.length : 0),
    consistency: (m) => {
      const lens = m.filter((x) => typeof x === "number") as number[];
      if (lens.length < 2) return [];
      const spread = spreadOf(lens.map((n) => n + 1));
      return spread != null && spread > 5 ? [`tickertape count varies ${spread.toFixed(1)}% across runs`] : [];
    },
  },
  {
    name: "tickertape fetchTickertapeQuotes (5 sids)",
    group: "universe",
    loader: async () => {

      const quotesSpec = `../src/lib/market-data/tickertape.ts?sim=quotes`;
      const mod = await import(quotesSpec);
      const uni = await mod.fetchTickertapeUniverse();
      const want = ["RELIANCE", "TCS", "INFY", "HDFCBANK", "ICICIBANK"];
      const sids = want.map((t) => uni.find((s: SimTtSecurity) => s.ticker === t)?.sid).filter(Boolean) as string[];
      const map = await fetchTickertapeQuotes(sids);
      return { sids, map };
    },
    validate: (d) => {
      const { sids, map } = d as { sids: string[]; map: Map<string, { price: number | null }> };
      if (!sids.length) return ["no sids resolved"];
      const got = sids.filter((s: string) => map.has(s));
      if (got.length < Math.ceil(sids.length / 2)) return [`only ${got.length}/${sids.length} quotes`];
      const errs: string[] = [];
      for (const s of got) {
        const q = map.get(s)!;
        if (!(Number(q.price) > 0)) errs.push(`${s}: price=${q.price}`);
      }
      return errs;
    },
  },
  {
    name: "BSE tryBseAnnouncements (direct feed)",
    group: "announcements",
    loader: () => tryBseAnnouncements(),
    validate: (d) => {
      if (!isArr(d)) return [];
      return (d as SimAnnouncement[]).some((a) => !a.title || !a.url || !a.category) ? ["announcement missing title/url/category"] : [];
    },
    isEmpty: (d) => d === null,
  },
  {
    name: `mfapi fetchMfapiNavHistory ${AMFI} (PPFC)`,
    group: "funds",
    loader: () => fetchMfapiNavHistory(AMFI),
    validate: (d) => (isArr(d) ? navErrs(d as SimNavPoint[]) : ["not an array"]),
    metric: (d) => {
      const pts = isArr(d) ? (d as SimNavPoint[]) : [];
      const last = pts[pts.length - 1];
      return last ? `${last.dateKey}:${last.nav}` : "none";
    },
    consistency: (m) => {
      const vals = [...new Set(m.filter((x) => typeof x === "string"))];
      return vals.length > 1 ? [`last NAV differs across runs: ${vals.join(" vs ")}`] : [];
    },
  },
  {
    name: `mfapi fetchMfapiNavHistory ${AMFI2} (2nd fund)`,
    group: "funds",
    loader: () => fetchMfapiNavHistory(AMFI2),
    validate: (d) => (isArr(d) ? navErrs(d as SimNavPoint[]) : ["not an array"]),
  },
  {
    name: "groww getGrowwFundHoldings (PPFC full portfolio)",
    group: "funds",
    prep: () => cacheDelete(`groww:mf:${AMFI}`),
    loader: () => getGrowwFundHoldings(AMFI, FUND_NAME),
    validate: (d) => {
      const g = d as SimFundData;
      if (!g) return ["null fund data"];
      const errs: string[] = [];
      if (!isArr(g.holdings) || g.holdings.length < 10) errs.push(`holdings=${g.holdings?.length}`);
      else errs.push(...holdingErrs(g.holdings));
      if (g.facts && !(Number(g.facts.aumCr) > 0)) errs.push(`aumCr=${g.facts.aumCr}`);
      return errs;
    },
    metric: (d) => {
      const h = (d as SimFundData | null)?.holdings;
      return isArr(h) ? h.length : 0;
    },
    consistency: (m) => {
      const lens = m.filter((x) => typeof x === "number") as number[];
      if (lens.length < 2) return [];
      const spread = spreadOf(lens.map((n) => n + 1));
      return spread != null && spread > 10 ? [`holdings count varies ${spread.toFixed(0)}% across runs`] : [];
    },
  },
  {
    name: "mf-sources getTickertapeMfFacts",
    group: "funds-adapters",
    prep: () => cacheDelete(`tt-mf:${AMFI}`),
    loader: () => getTickertapeMfFacts(AMFI, FUND_NAME),
    validate: (d) => {
      if (!d) return ["null — adapter lookup failed"];
      const errs: string[] = [];
      const f = d as SimMfFacts;
      if (typeof f.schemeName !== "string" || !f.schemeName.trim()) errs.push("schemeName empty");
      if (isArr(f.holdings) && f.holdings.length >= 5) errs.push(...holdingErrs(f.holdings));
      return errs;
    },
    isEmpty: (d) => !d,
  },
  {
    name: "mf-sources getEtMoneyFundFacts",
    group: "funds-adapters",
    prep: () => cacheDelete(`et-mf:${AMFI}`),
    loader: () => getEtMoneyFundFacts(AMFI, FUND_NAME),
    validate: (d) => {
      if (!d) return ["null — adapter lookup failed"];
      const errs: string[] = [];
      const f = d as SimMfFacts;
      if (typeof f.schemeName !== "string" || !f.schemeName.trim()) errs.push("schemeName empty");
      if (isArr(f.holdings) && f.holdings.length >= 5) errs.push(...holdingErrs(f.holdings));
      return errs;
    },
    isEmpty: (d) => !d,
  },
  {
    name: "mf-sources getAdvisorkhojFundFacts",
    group: "funds-adapters",
    prep: () => cacheDelete(`ak-mf:${AMFI}`),
    loader: () => getAdvisorkhojFundFacts(AMFI, FUND_NAME),
    validate: (d) => {
      if (!d) return ["null — adapter lookup failed"];
      const errs: string[] = [];
      const f = d as SimMfFacts;
      if (typeof f.schemeName !== "string" || !f.schemeName.trim()) errs.push("schemeName empty");
      if (isArr(f.holdings) && f.holdings.length >= 5) errs.push(...holdingErrs(f.holdings));
      return errs;
    },
    isEmpty: (d) => !d,
  },
  {
    name: "mf-sources getPaisabazaarFundFacts",
    group: "funds-adapters",
    prep: () => cacheDelete(`pb-mf:${AMFI}`),
    loader: () => getPaisabazaarFundFacts(AMFI, FUND_NAME),
    validate: (d) => {
      if (!d) return ["null — adapter lookup failed"];
      const errs: string[] = [];
      const f = d as SimMfFacts;
      if (typeof f.schemeName !== "string" || !f.schemeName.trim()) errs.push("schemeName empty");
      if (isArr(f.holdings) && f.holdings.length >= 5) errs.push(...holdingErrs(f.holdings));
      return errs;
    },
    isEmpty: (d) => !d,
  },
  {
    name: "moneycontrol fetchMoneycontrolNews (RSS)",
    group: "news",
    prep: () => {
      (globalThis as typeof globalThis & {
        __ccMcNews?: { at: number; items: unknown[]; inFlight: Promise<unknown[]> | null };
      }).__ccMcNews = { at: 0, items: [], inFlight: null };
    },
    loader: () => fetchMoneycontrolNews(25),
    validate: (d) => {
      if (!isArr(d) || d.length < 5) return [`only ${isArr(d) ? d.length : 0} items`];
      const errs: string[] = [];
      for (const n of d as SimNewsItem[]) {
        if (!n.title || !String(n.link).startsWith("http")) {
          errs.push("item missing title/link");
          break;
        }
        if (n.pubDate && Number.isNaN(Date.parse(n.pubDate))) {
          errs.push(`bad pubDate ${n.pubDate}`);
          break;
        }
      }
      return errs;
    },
  },
];

interface RouteDef {
  name: string;
  url: string;
  post?: boolean;
  body?: unknown;
  check?: (j: RouteJson) => string[];
}

interface RouteJson {
  ok?: boolean;
  rows?: unknown[];
  items?: unknown[];
  alerts?: unknown[];
  checks?: unknown[];
  dossier?: { name?: string; quote?: unknown } | null;
  holdings?: unknown[];
  portfolio?: { holdings?: unknown[] } | null;
  portfolios?: unknown[];
  [key: string]: unknown;
}

interface RouteResp {
  status: number;
  j: RouteJson | null;
  text: string;
}

async function jsonOf(url: string, post?: boolean, body?: unknown): Promise<RouteResp> {
  const res = await realFetch(`${BASE}${url}`, {
    ...(post ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body ?? {}) } : {}),
  });
  const text = await res.text();
  let j: RouteJson | null = null;
  try {
    j = JSON.parse(text);
  } catch {

  }
  return { status: res.status, j, text };
}

function routeCase(rd: RouteDef): CaseDef {
  return {
    name: rd.name,
    group: "api-route",
    gapMs: 120,
    loader: () => jsonOf(rd.url, rd.post, rd.body),
    validate: (d) => {
      const { status, j, text } = d as RouteResp;
      if (status !== 200) return [`HTTP ${status}: ${String(text).slice(0, 80)}`];
      if (j === null || typeof j !== "object") return ["response is not JSON"];
      const errs = rd.check ? rd.check(j) : [];
      if (!rd.check) {

        const ARRAY_KEYS = ["rows", "items", "companies", "portfolios", "brokers", "alerts", "funds", "watchlist", "types", "engines", "categories", "holdings", "metrics", "fundRows"];
        const arrayKeys = ARRAY_KEYS.filter((k) => isArr(j[k]));
        const hasPayload = arrayKeys.length > 0 || j.data != null || j.status != null || "ok" in j || Object.keys(j).length >= 2;
        if (!hasPayload) errs.push(`no recognized payload (${Object.keys(j).join(",")})`);
      }
      return errs;
    },
    count: (d) => {
      const j = (d as RouteResp | null)?.j;
      if (j && isArr(j.rows)) return j.rows.length;
      if (j && isArr(j.items)) return j.items.length;
      if (j && isArr(j.alerts)) return j.alerts.length;
      return 1;
    },
    isEmpty: (d) => {
      const j = (d as RouteResp | null)?.j;
      const ARRAY_KEYS = ["rows", "items", "companies", "portfolios", "brokers", "fundRows"];
      const present = ARRAY_KEYS.filter((k) => isArr(j?.[k]));

      return present.length > 0 && present.every((k) => (j?.[k] as unknown[]).length === 0);
    },
  };
}

async function resolveIds(): Promise<Record<string, string>> {
  const ids: Record<string, string> = {};
  try {
    const comp = await jsonOf("/api/companies?limit=100");
    const rows = (comp.j?.companies ?? comp.j?.rows ?? (isArr(comp.j) ? comp.j : [])) as SimIdRow[];

    const row = rows.find((r) => r?.id && Number(r.marketCapCr) > 0) ?? rows[0];
    if (row?.id) ids.company = String(row.id);
  } catch {  }
  try {
    const mf = await jsonOf("/api/mutual-funds?limit=5");
    const row = mf.j?.rows?.[0] as SimIdRow | undefined;
    if (row?.id) ids.fund = String(row.id);
  } catch {  }
  try {
    const pf = await jsonOf("/api/portfolios");
    const row = (pf.j?.rows?.[0] ?? (isArr(pf.j) ? pf.j[0] : null) ?? pf.j?.portfolios?.[0]) as SimIdRow | null | undefined;
    if (row?.id) ids.portfolio = String(row.id);
  } catch {  }
  try {
    const or = await jsonOf("/api/orders?days=365&limit=100");
    const rows = (or.j?.rows ?? (isArr(or.j) ? or.j : [])) as SimIdRow[];
    const win = rows.find((r) => r.winId ?? r.id);
    if (win) ids.win = String(win.winId ?? win.id);
  } catch {  }
  try {
    if (ids.portfolio) {
      const det = await jsonOf(`/api/portfolios/${ids.portfolio}`);
      const h = (det.j?.holdings?.[0] ?? det.j?.portfolio?.holdings?.[0]) as SimIdRow | undefined;
      if (h?.id) ids.holding = String(h.id);
    }
  } catch {  }
  return ids;
}

async function buildRouteCases(): Promise<{ cases: CaseDef[]; skipped: string[] }> {
  const ids = await resolveIds();
  const skipped: string[] = [];
  const defs: RouteDef[] = [
    { name: "route /api/meta", url: "/api/meta", check: (j) => (Number(j.companyCount) > 1000 ? [] : [`companyCount=${j.companyCount}`]) },
    {
      name: "route /api/math-audit",
      url: "/api/math-audit",
      check: (j) => {
        const total = Number(j.formulas ?? j.total ?? j.checks?.length ?? j.count);
        const passed = Number(j.passed ?? j.green);
        if (total >= 250 && passed === total) return [];
        return [`audit ${passed}/${total}`];
      },
    },
    { name: "route /api/methodology", url: "/api/methodology" },
    { name: "route /api/engines", url: "/api/engines" },
    { name: "route /api/data-sources", url: "/api/data-sources", check: (j) => (Number(j.count ?? j.total ?? (isArr(j.rows) ? j.rows.length : 0)) >= 60 ? [] : ["source directory < 60"]) },
    { name: "route /api/settings", url: "/api/settings" },
    {
      name: "route /api/live/universe stock",
      url: "/api/live/universe?type=stock&sort=mcap&dir=desc&limit=60&offset=0",
      check: (j) => (j.ok === true && isArr(j.rows) && j.rows.length >= 10 ? [] : [`rows=${j.rows?.length}`]),
    },
    { name: "route /api/live/universe fund", url: "/api/live/universe?type=fund&limit=20" },
    { name: "route /api/live/stock TCS", url: "/api/live/stock?ticker=TCS", check: (j) => (j.ok === true && (j.dossier?.name || j.dossier?.quote) ? [] : ["no dossier name/quote"]) },
    { name: "route /api/live/analysis TCS", url: "/api/live/analysis?ticker=TCS" },
    { name: "route /api/live/sync status", url: "/api/live/sync" },
    { name: "route /api/companies", url: "/api/companies?limit=20" },
    { name: "route /api/research status", url: "/api/research?view=status" },
    { name: "route /api/mutual-funds", url: "/api/mutual-funds?limit=10", check: (j) => (isArr(j.rows) && j.rows.length > 0 ? [] : ["no funds"]) },
    { name: "route /api/mutual-funds/nav-backfill status", url: "/api/mutual-funds/nav-backfill" },
    { name: "route /api/best-stocks", url: "/api/best-stocks" },
    { name: "route /api/exit-signals", url: "/api/exit-signals" },
    { name: "route /api/alerts", url: "/api/alerts" },
    { name: "route /api/alert-digest", url: "/api/alert-digest" },
    { name: "route /api/announcements", url: "/api/announcements" },
    { name: "route /api/orders", url: "/api/orders?days=30" },
    { name: "route /api/insider", url: "/api/insider?days=365" },
    { name: "route /api/ipo", url: "/api/ipo?limit=20" },
    { name: "route /api/corporate-actions", url: "/api/corporate-actions?days=365" },
    { name: "route /api/watchlist", url: "/api/watchlist" },
    { name: "route /api/portfolios", url: "/api/portfolios" },
    { name: "route /api/verification", url: "/api/verification" },
    { name: "route /api/self-heal", url: "/api/self-heal" },
    { name: "route /api/app-improvement", url: "/api/app-improvement" },
    { name: "route /api/rebuild", url: "/api/rebuild" },
    { name: "route /api/score-history TCS", url: "/api/score-history?ticker=TCS" },
    { name: "route /api/risk TCS", url: "/api/risk?ticker=TCS" },
    { name: "route /api/peer-benchmark TCS", url: "/api/peer-benchmark?ticker=TCS" },
    { name: "route /api/peer-benchmark/history TCS", url: "/api/peer-benchmark/history?ticker=TCS" },
    { name: "route /api/backtest coffeecan 10y", url: "/api/backtest?strategy=coffeecan&years=10" },
    { name: "route /api/prediction TCS", url: "/api/prediction?ticker=TCS" },
    { name: "route /api/deep-research TCS (18h cache)", url: "/api/deep-research?ticker=TCS" },
    { name: "route /api/groww TCS", url: "/api/groww?ticker=TCS" },
    { name: "route /api/code-links", url: "/api/code-links" },

    { name: "route /api/custom-screen", url: "/api/custom-screen" },
    { name: "route /api/reports", url: "/api/reports" },
    { name: "route /api/screen (whole market)", url: "/api/screen", check: (j) => (isArr(j.rows) && j.rows.length > 1000 ? [] : [`rows=${j.rows?.length}`]) },
  ];

  if (ids.company) defs.push({ name: "route /api/companies/{id}", url: `/api/companies/${encodeURIComponent(ids.company)}` });
  else skipped.push("companies/{id}: no company row in list");
  if (ids.fund) defs.push({ name: "route /api/mutual-funds/{id}", url: `/api/mutual-funds/${encodeURIComponent(ids.fund)}` });
  else skipped.push("mutual-funds/{id}: no fund row in list");
  if (ids.portfolio) defs.push({ name: "route /api/portfolios/{id}", url: `/api/portfolios/${encodeURIComponent(ids.portfolio)}` });
  else skipped.push("portfolios/{id}: no portfolio");
  if (ids.holding) defs.push({ name: "route /api/holdings/{id}/thesis-review", url: `/api/holdings/${encodeURIComponent(ids.holding)}/thesis-review` });
  else skipped.push("holdings/{id}/thesis-review: no holding");
  if (ids.win) defs.push({ name: "route /api/orders/impact", url: `/api/orders/impact?id=${encodeURIComponent(ids.win)}` });
  else skipped.push("orders/impact: no win id");

  try {
    const comp = await jsonOf("/api/companies?limit=100");
    const rows = (comp.j?.companies ?? []) as SimIdRow[];
    const real = rows.filter((r) => r?.id && Number(r.marketCapCr) > 0).slice(0, 2);
    if (real.length === 2) {
      defs.push({
        name: "route POST /api/compare (2 distinct ids, compute-only)",
        url: "/api/compare",
        post: true,
        body: { ids: real.map((r) => r.id) },
      });
    } else skipped.push("compare: fewer than 2 real companies");
  } catch {
    skipped.push("compare: companies list unreachable");
  }
  return { cases: defs.map(routeCase), skipped };
}

async function main(): Promise<void> {
  const startedAt = new Date().toISOString();
  console.log(`\n=== DATA FETCH SIMULATION · ${ITERATIONS} iterations per fetcher · part=${PART} ===`);
  console.log(`    base=${BASE} · only=${ONLY ?? "-"} · started ${startedAt}\n`);

  const outcomes: CaseOutcome[] = [];

  if (PART === "all" || PART === "fetchers") {
    console.log("--- PART A: external data fetchers (in-process, real HTTP) ---");
    for (const def of fetcherCases) {
      if (ONLY && !def.name.toLowerCase().includes(ONLY)) continue;
      outcomes.push(await runCase(def));
    }
  }

  if (PART === "all" || PART === "routes") {
    console.log("\n--- PART B: read-only API routes (against the dev server) ---");
    const { cases, skipped } = await buildRouteCases();
    skipped.forEach((s) => console.log(`[skip] ${s}`));
    for (const def of cases) {
      if (ONLY && !def.name.toLowerCase().includes(ONLY)) continue;
      outcomes.push(await runCase(def));
    }
  }

  const summary = { ok: 0, invalid: 0, empty: 0, blocked: 0, error: 0, iterations: 0, cases: outcomes.length };
  for (const o of outcomes) {
    const t = tally(o.iterations);
    summary.ok += t.ok;
    summary.invalid += t.invalid;
    summary.empty += t.empty;
    summary.blocked += t.blocked;
    summary.error += t.error;
    summary.iterations += o.iterations.length;
  }
  const hostStats: Record<string, { requests: number; ok: number; blocked: number; failed: number; p50ms: number }> = {};
  for (const h of httpLog) {
    const s = (hostStats[h.host] ??= { requests: 0, ok: 0, blocked: 0, failed: 0, p50ms: 0 });
    s.requests++;
    if (h.status != null && h.status >= 200 && h.status < 300) s.ok++;
    else if (h.status != null && BLOCK_STATUSES.has(h.status)) s.blocked++;
    else s.failed++;
  }
  for (const [host, s] of Object.entries(hostStats)) {
    const lat = httpLog.filter((h) => h.host === host).map((h) => h.ms).sort((a, b) => a - b);
    s.p50ms = lat.length ? lat[Math.floor(lat.length / 2)] : 0;
  }

  const report = {
    startedAt,
    finishedAt: new Date().toISOString(),
    iterationsPerFetcher: ITERATIONS,
    summary,
    hostStats,
    outcomes,
    excludedFromSimulation: [
      "POST /api/nl-screener — LLM interpretation call (AI cost, not a data fetcher)",
      "POST /api/valuation/dcf — pure calculator on stored data (no fetching)",
      "GET /api/backup — the one-click full-DB download (~254 MB VACUUM INTO, ~21s/call); firing it 10× starved the sandbox and killed the server in round 1 (lesson learned)",
      "All mutating POSTs (import/sync/rebuild/settings/backup-restore/watchlist/holdings/alerts/sweeps) — firing them 10× would mutate the owner's data",
      "Action params (sweep=now, force=1, refresh=1) omitted — read paths tested",
    ],
  };
  const stamp = startedAt.replace(/[:.]/g, "-");
  writeFileSync(`${import.meta.dir}/data-fetch-simulation-report-${stamp}.json`, JSON.stringify(report, null, 2));

  console.log(`\n=== SUMMARY (${summary.iterations} total iterations across ${summary.cases} cases) ===`);
  console.log(`  ok: ${summary.ok} · invalid: ${summary.invalid} · empty: ${summary.empty} · blocked: ${summary.blocked} · error: ${summary.error}`);
  console.log(`\n  Per-source HTTP stats (observed ${httpLog.length} requests):`);
  for (const [host, s] of Object.entries(hostStats).sort((a, b) => b[1].requests - a[1].requests)) {
    console.log(
      `    ${host.padEnd(42)} ${String(s.requests).padStart(4)} req · ${String(s.ok).padStart(4)} ok · ${String(s.blocked).padStart(3)} blocked · ${String(s.failed).padStart(3)} failed · p50 ${s.p50ms}ms`,
    );
  }
  console.log(`\n  Full JSON report: scripts/data-fetch-simulation-report-${stamp}.json`);
}

main().catch((e) => {
  console.error("simulation crashed:", e);
  process.exit(1);
});
