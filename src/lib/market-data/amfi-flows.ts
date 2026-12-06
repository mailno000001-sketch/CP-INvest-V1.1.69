import { httpFetch, readBodyBounded, readBodyBoundedAsBytes } from "./http";
import { upsertRegulatorSeries, type RegulatorSeriesRow } from "./regulator-series-writer";
import {
  decodeEntities,
  isLegacyXls,
  normalizeNumericDate,
  visibleText,
  workbookGrid,
} from "./official-parse-helpers";

const AMFI_DATA_URL = "https://www.amfiindia.com/research-information/other-data";

const AMFI_PRESS_URL = "https://www.amfiindia.com/press-release";
const AMFI_BASE = "https://www.amfiindia.com/";
const TIMEOUT_MS = 15_000;

const LEG_GAP_MS = 2_000;

const MAX_PRESS_CANDIDATES = 2;
const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/133.0.0.0 Safari/537.36";

const SIP_BAND: [number, number] = [8000, 60000];

const NETFLOW_BAND: [number, number] = [-200000, 200000];
const SOURCE_NAME = "amfiindia.com";
const UNREACHABLE_NOTE = "amfiindia.com unreachable from this datacenter — runs on the owner's machine";

export interface AmfiFlowRow {
  periodLabel: string;
  sipCr: number | null;
  netFlowCr: number | null;
  sourceUrl: string | null;
}

function textOf(markup: string): string {
  return decodeEntities(markup.replace(/<[^>]+>/g, " "))
    .replace(/\s+/g, " ")
    .trim();
}

const MONTH_ALT =
  "jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?";
const MONTH_INDEX: Record<string, number> = {
  jan: 1, january: 1, feb: 2, february: 2, mar: 3, march: 3, apr: 4, april: 4, may: 5,
  jun: 6, june: 6, jul: 7, july: 7, aug: 8, august: 8, sep: 9, sept: 9, september: 9,
  oct: 10, october: 10, nov: 11, november: 11, dec: 12, december: 12,
};

const MONTH_YEAR_4 = new RegExp(`\\b(${MONTH_ALT})[\\s,\\u2013\\u2014-]*(\\d{4})\\b`, "gi");

const MONTH_YEAR_2 = new RegExp(`\\b(${MONTH_ALT})[\\-/'\\u2019](\\d{2})\\b`, "gi");

function monthYearIn(text: string): { year: number; month: number } | null {
  if (!text || typeof text !== "string") return null;
  let m: RegExpExecArray | null;
  MONTH_YEAR_4.lastIndex = 0;
  while ((m = MONTH_YEAR_4.exec(text)) !== null) {
    const month = MONTH_INDEX[m[1]!.toLowerCase()];
    const year = Number(m[2]);
    if (month !== undefined && year >= 2000 && year < 2100) return { year, month };
  }
  MONTH_YEAR_2.lastIndex = 0;
  while ((m = MONTH_YEAR_2.exec(text)) !== null) {
    const month = MONTH_INDEX[m[1]!.toLowerCase()];
    const year = 2000 + Number(m[2]);
    if (month !== undefined && year >= 2000 && year < 2100) return { year, month };
  }
  return null;
}

function bestDateKeyIn(text: string): string | null {
  const my = monthYearIn(text);
  if (my) return `${my.year}-${String(my.month).padStart(2, "0")}`;
  const m = text.match(/\b\d{1,2}[.\-/]\d{1,2}[.\-/]\d{4}\b/);
  return m ? normalizeNumericDate(m[0]) : null;
}

function figureInCell(cell: string): number | null {
  if (typeof cell !== "string") return null;
  let s = cell.trim();
  if (!s) return null;
  let neg = false;
  if (/^\([^)]*\)$/.test(s)) {
    neg = true;
    s = s.slice(1, -1).trim();
  } else if (/^\(\s*[-−]\s*\)/.test(s)) {
    neg = true;
    s = s.replace(/^\(\s*[-−]\s*\)/, "").trim();
  }
  for (let i = 0; i < 3; i++) {
    const before = s;
    s = s.replace(/^\s*(?:₹|rs\.?|inr)\s*/i, "");
    if (/^[-−]/.test(s)) {
      neg = !neg;
      s = s.replace(/^\s*[-−]\s*/, "");
    }
    if (s === before) break;
  }
  s = s
    .replace(/\s*(?:crores?|cr)\s*$/i, "")
    .trim();
  if (!/^\d[\d,]*(?:\.\d+)?$/.test(s)) return null;
  const n = Number(s.replace(/,/g, ""));
  if (!Number.isFinite(n)) return null;
  return neg ? -n : n;
}

function absoluteAmfi(href: string): string | null {
  try {
    let h = href.trim();
    if (/^[\w.-]*amfiindia\.com\//i.test(h)) h = `https://${h}`;
    const u = new URL(h, AMFI_BASE);
    if (u.protocol !== "http:" && u.protocol !== "https:") return null;
    const host = u.hostname.toLowerCase();
    if (host !== "amfiindia.com" && !host.endsWith(".amfiindia.com")) return null;
    return u.toString();
  } catch {
    return null;
  }
}

export function parseAmfiMonthlyLinks(html: string): Array<{ url: string; year: number; month: number }> {
  try {
    if (!html || typeof html !== "string") return [];
    const out: Array<{ url: string; year: number; month: number }> = [];
    const seen = new Set<string>();
    const add = (rawHref: string, anchorText: string): void => {
      const href = decodeEntities(rawHref).trim();
      if (!href) return;

      if (!/\.xlsx?(?=[?#&]|$)/i.test(href)) return;
      const abs = absoluteAmfi(href);
      if (!abs || seen.has(abs)) return;

      const my = monthYearIn(href) ?? monthYearIn(anchorText);
      if (!my) return;
      seen.add(abs);
      out.push({ url: abs, year: my.year, month: my.month });
    };
    let m: RegExpExecArray | null;
    const aRe = /<a\b([^>]*)>([\s\S]*?)<\/a\s*>/gi;
    while ((m = aRe.exec(html)) !== null) {
      const href = m[1]!.match(/href\s*=\s*["']([^"']*)["']/i)?.[1];
      if (href) add(href, textOf(m[2] ?? ""));
    }

    const bareRe = /href\s*=\s*["']([^"']*)["']/gi;
    while ((m = bareRe.exec(html)) !== null) add(m[1]!, "");
    return out;
  } catch {
    return [];
  }
}

function rowTextOf(row: string[]): string {
  return row.map((c) => (typeof c === "string" ? c : "")).join(" ");
}

function sipFigureInSheet(rows: string[][]): number | null {
  for (const row of rows) {
    if (!Array.isArray(row)) continue;
    if (!/\bs\.?\s*i\.?\s*p\.?\s*contribution\b/i.test(rowTextOf(row))) continue;
    for (const cell of row) {
      const n = figureInCell(cell);
      if (n !== null && n >= SIP_BAND[0] && n <= SIP_BAND[1]) return n;
    }
  }
  return null;
}

function netFlowFigureInSheet(rows: string[][]): number | null {
  const inBand = (n: number | null): n is number => n !== null && n >= NETFLOW_BAND[0] && n <= NETFLOW_BAND[1];

  let netCol = -1;
  for (const row of rows) {
    if (!Array.isArray(row)) continue;
    const t = rowTextOf(row);
    if (/grand\s*total/i.test(t) || /\btotal\b/i.test(t)) continue;
    for (let c = 0; c < row.length; c++) {
      if (typeof row[c] === "string" && /net\s*flows?\b/i.test(row[c])) {
        netCol = c;
        break;
      }
    }
    if (netCol >= 0) break;
  }
  const grandNet: string[][] = [];
  const totalNet: string[][] = [];
  const grand: string[][] = [];
  const total: string[][] = [];
  const plainNet: string[][] = [];
  for (const row of rows) {
    if (!Array.isArray(row)) continue;
    const t = rowTextOf(row);
    const isNet = /net\s*flows?\b/i.test(t);
    const isGrand = /grand\s*total/i.test(t);
    const isTotal = /\btotal\b/i.test(t);
    if (!isNet && !isGrand && !isTotal) continue;
    if (isNet && isGrand) grandNet.push(row);
    else if (isNet && isTotal) totalNet.push(row);
    else if (isGrand) grand.push(row);
    else if (isTotal) total.push(row);
    else plainNet.push(row);
  }
  const figureFrom = (row: string[]): number | null => {
    if (netCol >= 0 && netCol < row.length) {
      const n = figureInCell(row[netCol]);
      if (inBand(n)) return n;
    }
    for (const cell of row) {
      const n = figureInCell(cell);
      if (inBand(n)) return n;
    }
    return null;
  };
  for (const row of [...grandNet, ...totalNet, ...grand, ...total, ...plainNet]) {
    const n = figureFrom(row);
    if (n !== null) return n;
  }
  return null;
}

export function parseAmfiFlowSheet(rows: string[][], sourceYear: number, sourceMonth: number): AmfiFlowRow[] {
  try {
    if (!Array.isArray(rows)) return [];
    if (!Number.isFinite(sourceYear) || sourceYear < 2000 || sourceYear > 2100) return [];
    if (!Number.isFinite(sourceMonth) || sourceMonth < 1 || sourceMonth > 12) return [];
    const periodLabel = `${sourceYear}-${String(sourceMonth).padStart(2, "0")}`;
    const sipCr = sipFigureInSheet(rows);
    const netFlowCr = netFlowFigureInSheet(rows);
    if (sipCr === null && netFlowCr === null) return [];
    return [{ periodLabel, sipCr, netFlowCr, sourceUrl: null }];
  } catch {
    return [];
  }
}

const SIP_SENTENCE_RE =
  /\bsip\s+(?:contribution|investment)\b[^.]*?(?:₹|rs\.?|inr)?\s*([\d,]+(?:\.\d+)?)\s*(?:crores?|cr)\b/gi;

export function parseAmfiPressRelease(html: string): AmfiFlowRow | null {
  try {
    if (!html || typeof html !== "string") return null;
    const text = visibleText(html);
    if (!text) return null;
    SIP_SENTENCE_RE.lastIndex = 0;
    for (const m of text.matchAll(SIP_SENTENCE_RE)) {
      const figureRaw = m[1] ?? "";
      if (!figureRaw) continue;
      const value = Number(figureRaw.replace(/,/g, ""));
      if (!Number.isFinite(value)) continue;
      const matchStart = m.index ?? 0;
      const matchEnd = matchStart + m[0].length;

      const prefix = text.slice(0, matchStart);
      let start = 0;
      let bm: RegExpExecArray | null;
      const bRe = /[.!?]\s/g;
      while ((bm = bRe.exec(prefix)) !== null) start = bm.index + bm[0].length;
      const tail = text.slice(matchEnd);
      const tm = tail.match(/[.!?](?:\s|$)/);
      const sentence = text.slice(start, matchEnd + (tm?.index ?? tail.length)).trim();

      const digits = figureRaw.replace(/,/g, "");
      if (!digits || !sentence.replace(/,/g, "").includes(digits)) continue;

      if (value < SIP_BAND[0] || value > SIP_BAND[1]) continue;

      const my = monthYearIn(sentence);
      if (!my) continue;
      return {
        periodLabel: `${my.year}-${String(my.month).padStart(2, "0")}`,
        sipCr: value,
        netFlowCr: null,
        sourceUrl: null,
      };
    }
    return null;
  } catch {
    return null;
  }
}

export interface AmfiSyncResult {
  ok: boolean;
  note: string;
  rowsWritten: number;
  rejected?: number;
}

async function fetchText(url: string): Promise<string | null> {
  try {
    const res = await httpFetch(url, {
      timeoutMs: TIMEOUT_MS,
      headers: { "User-Agent": UA, Accept: "text/html,application/xhtml+xml,*/*" },
    });
    if (!res.ok) return null;
    return await readBodyBounded(res, TIMEOUT_MS);
  } catch {
    return null;
  }
}

async function fetchBytes(url: string): Promise<ArrayBuffer | null> {
  try {
    const res = await httpFetch(url, {
      timeoutMs: TIMEOUT_MS,
      headers: {
        "User-Agent": UA,
        Accept: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet, application/vnd.ms-excel, */*",
      },
    });
    if (!res.ok) return null;
    return await readBodyBoundedAsBytes(res, TIMEOUT_MS);
  } catch {
    return null;
  }
}

interface PressLink {
  url: string;
  dateKey: string | null;
  pos: number;
}

function collectMonthlyPressLinks(html: string): PressLink[] {
  const out: PressLink[] = [];
  const seen = new Set<string>();
  const add = (rawHref: string, anchorText: string): void => {
    const href = decodeEntities(rawHref).trim();
    if (!href) return;
    const abs = absoluteAmfi(href);
    if (!abs || seen.has(abs)) return;
    const hay = `${href} ${anchorText}`;
    if (!/month|\bsip\b|flow|\bdata\b/i.test(hay)) return;
    seen.add(abs);
    out.push({ url: abs, dateKey: bestDateKeyIn(hay), pos: out.length });
  };
  let m: RegExpExecArray | null;
  const aRe = /<a\b([^>]*)>([\s\S]*?)<\/a\s*>/gi;
  while ((m = aRe.exec(html)) !== null) {
    const href = m[1]!.match(/href\s*=\s*["']([^"']*)["']/i)?.[1];
    if (href) add(href, textOf(m[2] ?? ""));
  }
  const bareRe = /href\s*=\s*["']([^"']*)["']/gi;
  while ((m = bareRe.exec(html)) !== null) add(m[1]!, "");
  const dated = out.filter((l) => l.dateKey !== null);
  const undated = out.filter((l) => l.dateKey === null);
  dated.sort((a, b) => (a.dateKey! < b.dateKey! ? 1 : a.dateKey! > b.dateKey! ? -1 : a.pos - b.pos));
  return [...dated, ...undated];
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

interface CollectedRow {
  row: AmfiFlowRow;
  origin: string;
}

async function syncAmfiFlowsUncached(): Promise<AmfiSyncResult> {
  let anyContact = false;
  const collected: CollectedRow[] = [];
  const origins: string[] = [];

  const page = await fetchText(AMFI_DATA_URL);
  if (page === null) {
    origins.push(`leg A: monthly-data page unreachable (${AMFI_DATA_URL})`);
  } else {
    anyContact = true;
    const links = parseAmfiMonthlyLinks(page);
    const newest = links.length
      ? links.reduce((a, b) => (b.year * 12 + b.month > a.year * 12 + a.month ? b : a))
      : null;
    if (!newest) {
      origins.push("leg A: no dated monthly-data XLS(X) link on the page");
    } else {
      const file = await fetchBytes(newest.url);
      if (!file) {
        origins.push(`leg A: monthly-data file unreachable (${newest.url})`);
      } else if (isLegacyXls(file)) {

        origins.push(`leg A: monthly-data file is the legacy .xls format, exceljs reads XLSX only (${newest.url})`);
      } else {
        const grid = await workbookGrid(file);
        const rows = grid ? parseAmfiFlowSheet(grid, newest.year, newest.month) : [];
        if (rows.length) {
          for (const r of rows) collected.push({ row: { ...r, sourceUrl: newest.url }, origin: "monthly-data workbook" });
          origins.push(`leg A: workbook ${newest.url} → ${rows[0]!.periodLabel}`);
        } else {
          origins.push(`leg A: no SIP/net-flow figures parsed from the workbook (${newest.url})`);
        }
      }
    }
  }

  await sleep(LEG_GAP_MS);

  const listing = await fetchText(AMFI_PRESS_URL);
  if (listing === null) {
    origins.push(`leg B: press-release listing unreachable (${AMFI_PRESS_URL})`);
  } else {
    anyContact = true;
    const candidates = collectMonthlyPressLinks(listing).slice(0, MAX_PRESS_CANDIDATES);
    let pressRow: AmfiFlowRow | null = null;
    for (const c of candidates) {
      const release = await fetchText(c.url);
      if (!release) continue;
      const row = parseAmfiPressRelease(release);
      if (row) {
        pressRow = { ...row, sourceUrl: c.url };
        break;
      }
    }
    if (pressRow) {
      collected.push({ row: pressRow, origin: "monthly press release" });
      origins.push(`leg B: press release ${pressRow.sourceUrl} → SIP ${pressRow.periodLabel}`);
    } else {
      origins.push(`leg B: no SIP sentence parsed from the ${candidates.length} newest monthly release candidates`);
    }
  }

  if (!collected.length) {
    return {
      ok: false,
      note: anyContact
        ? `no monthly SIP/net-flow figures parsed (${origins.join("; ")})`
        : UNREACHABLE_NOTE,
      rowsWritten: 0,
    };
  }

  const seriesRows: RegulatorSeriesRow[] = [];
  const seenMetrics = new Set<string>();
  for (const { row, origin } of collected) {
    if (row.sipCr !== null) {
      const key = `MONTHLY_SIP_CR|${row.periodLabel}`;
      if (!seenMetrics.has(key)) {
        seenMetrics.add(key);
        seriesRows.push({
          regulator: "AMFI",
          metricKey: "MONTHLY_SIP_CR",
          periodLabel: row.periodLabel,
          value: row.sipCr,
          unit: "Cr",
          band: SIP_BAND,
          sourceUrl: row.sourceUrl,
          sourceName: SOURCE_NAME,
          note: `AMFI monthly SIP contribution, ₹ crore (${origin})`,
        });
      }
    }
    if (row.netFlowCr !== null) {
      const key = `MONTHLY_NETFLOW_CR|${row.periodLabel}`;
      if (!seenMetrics.has(key)) {
        seenMetrics.add(key);
        seriesRows.push({
          regulator: "AMFI",
          metricKey: "MONTHLY_NETFLOW_CR",
          periodLabel: row.periodLabel,
          value: row.netFlowCr,
          unit: "Cr",
          band: NETFLOW_BAND,
          sourceUrl: row.sourceUrl,
          sourceName: SOURCE_NAME,
          note: `AMFI monthly net flows, industry total, ₹ crore (${origin})`,
        });
      }
    }
  }
  const res = await upsertRegulatorSeries(seriesRows);
  if (res.written === 0) {
    return {
      ok: false,
      note: `all ${res.rejected.length} rows rejected (${res.rejected[0]?.reason ?? "unspecified"})`,
      rowsWritten: 0,
      rejected: res.rejected.length,
    };
  }
  return {
    ok: true,
    note: `AMFI monthly flows: ${res.written} written, ${res.rejected.length} rejected (${origins.join("; ")})`,
    rowsWritten: res.written,
    rejected: res.rejected.length,
  };
}

const AMFI_CACHE_MS = 5 * 60_000;
const AMFI_GLOBAL = globalThis as typeof globalThis & {
  __ccAmfiFlows?: { at: number; result: AmfiSyncResult | null; inFlight: Promise<AmfiSyncResult> | null };
};

export async function syncAmfiFlows(): Promise<AmfiSyncResult> {
  const g = (AMFI_GLOBAL.__ccAmfiFlows ??= { at: 0, result: null, inFlight: null });
  if (g.result && Date.now() - g.at < AMFI_CACHE_MS) return g.result;
  if (g.inFlight) return g.inFlight;
  const run = (async (): Promise<AmfiSyncResult> => {
    try {
      return await syncAmfiFlowsUncached();
    } catch (err) {
      return {
        ok: false,
        note: `amfi flows sync failed: ${(err instanceof Error ? err.message : String(err)).slice(0, 160)}`,
        rowsWritten: 0,
      };
    }
  })();
  g.inFlight = run;
  try {
    const res = await run;
    if (res.ok && res.rowsWritten > 0) {
      g.result = res;
      g.at = Date.now();
    }
    return res;
  } finally {
    g.inFlight = null;
  }
}
