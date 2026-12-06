import { db } from "@/lib/db";
import { aiClient, sdkWebSearch, type SearchHit } from "@/lib/ai/universal";
import { FUND_EQUITY_CATEGORIES } from "@/lib/engine/mutual-fund";
import { fundTitleOverlap, mfFetch, pickSchemeHit } from "./mf-sources";
import { httpFetch, readBodyBounded } from "./http";
import { cached } from "./cache";
import { errBrief, logProblem } from "./problem-log";
import { istTodayKey } from "./mfapi";

const AMFI_DIVIDEND_PAGE = "https://www.amfiindia.com/dividend-history";

const GROWW_SEARCH_URL = "https://groww.in/v1/api/search/v1/entity";

const MFAPI_SCHEME_URL = "https://api.mfapi.in/mf";

const MF_DIVIDEND_PAGE_TTL_MS = 12 * 3600_000;

const MF_DIVIDEND_SOURCE_GAP_MS = 500;

const MF_DIVIDEND_DEFAULT_LIMIT = 40;

const MF_DIVIDEND_PER_UNIT_BAND = { min: 0, max: 500, label: "dividend ₹/unit" } as const;

const MF_IDCW_PCT_BAND = { min: 0, max: 5000, label: "IDCW % of face value" } as const;

const MF_IDCW_CATEGORIES: readonly string[] = [...FUND_EQUITY_CATEGORIES, "Hybrid"];

const DESKTOP_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/133.0.0.0 Safari/537.36";

const HTTP_ATTEMPTS = 2;
const HTTP_RETRY_SLEEP_MS = 800;

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

export interface MfDividendEventRow {
  amfiCode: string;

  schemeName: string | null;

  exDateKey: string;

  dividendPerUnit: number;
  faceValue: number | null;
  idcwPct: number | null;
  sourceUrl: string | null;
  sourceName: string;

  note: string | null;
}

export interface MfSchemeTarget {
  amfiCode: string;
  schemeName: string;
  category: string | null;
}

export interface MfDividendFailure {
  source: string;
  code: string;
  detail: string;
  hard: boolean;
}

export interface MfDividendSchemeResult {
  amfiCode: string;
  schemeName: string;
  ok: boolean;
  rowsSeen: number;
  rowsWritten: number;
  sourceUsed: string | null;

  sourcesTried: string[];
  mfapiServed: boolean;
  failures: MfDividendFailure[];
  note: string;
}

export interface MfDividendHistoryResult {

  fetched: number;
  schemesSeen: number;
  sourcesTried: string[];
  failures: string[];
}

export interface AiDividendRow {
  exDate: string;
  dividendPerUnit: number;
  sourceUrl: string | null;
}

export interface AiDividendExtraction {
  rows: AiDividendRow[];

  rejected: number;
}

export interface DividendNavPoint {
  dateKey: string;
  nav: number;
}

export interface DividendAdjustmentPoint {
  dateKey: string;
  factor: number;
}

const MONTH_NUM: Record<string, number> = {
  jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6,
  jul: 7, aug: 8, sep: 9, sept: 9, oct: 10, nov: 11, dec: 12,
  january: 1, february: 2, march: 3, april: 4, june: 6,
  july: 7, august: 8, september: 9, october: 10, november: 11, december: 12,
};

const PAYOUT_YEAR_MIN = 1990;
const PAYOUT_YEAR_MAX = 2100;

function buildDateKey(day: number, month: number, year: number): string | null {
  if (!Number.isFinite(day) || !Number.isFinite(month) || !Number.isFinite(year)) return null;
  if (year < PAYOUT_YEAR_MIN || year > PAYOUT_YEAR_MAX) return null;
  if (month < 1 || month > 12) return null;
  if (day < 1 || day > 31) return null;
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

export function parseMfDividendDate(raw: string): string | null {
  if (typeof raw !== "string") return null;
  const t = raw.trim().replace(/\s+/g, " ");
  if (!t) return null;
  const iso = t.match(/^(\d{4})-(\d{1,2})-(\d{1,2})(?:[ T]\S+)?$/);
  if (iso) return buildDateKey(Number(iso[3]), Number(iso[2]), Number(iso[1]));
  const numeric = t.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/);
  if (numeric) return buildDateKey(Number(numeric[1]), Number(numeric[2]), Number(numeric[3]));
  const monthName = t.match(/^(\d{1,2})[-/. ]+([A-Za-z]{3,9})[-/, ]*\s*(\d{4})$/);
  if (monthName) {
    const m = MONTH_NUM[monthName[2].toLowerCase()];
    return m ? buildDateKey(Number(monthName[1]), m, Number(monthName[3])) : null;
  }
  const us = t.match(/^([A-Za-z]{3,9})[-/. ]+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})$/);
  if (us) {
    const m = MONTH_NUM[us[1].toLowerCase()];
    if (m) return buildDateKey(Number(us[2]), m, Number(us[3]));
  }
  return null;
}

function epochToDateKey(v: number): string | null {
  if (!Number.isFinite(v) || v <= 0) return null;
  const ms = v > 1e11 ? v : v * 1000;
  const d = new Date(ms);
  if (Number.isNaN(d.getTime())) return null;
  return d.toISOString().slice(0, 10);
}

export function parseMoneyCell(raw: string): number | null {
  if (typeof raw !== "string") return null;
  const t = raw
    .replace(/\u00a0/g, " ")
    .replace(/₹|rs\.?|re\.?|%|per\s*unit/gi, "")
    .replace(/,/g, "")
    .trim();
  if (!t) return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
}

export function validDividendPerUnit(v: unknown): number | null {
  const n = typeof v === "number" ? v : typeof v === "string" ? parseMoneyCell(v) : null;
  if (n == null || !Number.isFinite(n)) return null;
  return n > MF_DIVIDEND_PER_UNIT_BAND.min && n <= MF_DIVIDEND_PER_UNIT_BAND.max ? n : null;
}

function validIdcwPct(v: unknown): number | null {
  const n = typeof v === "number" ? v : typeof v === "string" ? parseMoneyCell(v) : null;
  if (n == null || !Number.isFinite(n)) return null;
  return n > MF_IDCW_PCT_BAND.min && n <= MF_IDCW_PCT_BAND.max ? n : null;
}

const HTML_ENTITIES: Record<string, string> = {
  nbsp: " ", amp: "&", lt: "<", gt: ">", quot: '"', apos: "'",
  rsquo: "'", lsquo: "'", rdquo: '"', ldquo: '"', mdash: "-", ndash: "-",
  hellip: "...", bull: "*", middot: " ",
};
function safeCodePoint(code: number): string {
  try {
    return String.fromCodePoint(code);
  } catch {
    return " ";
  }
}
function decodeEntities(s: string): string {
  return s
    .replace(/&#(\d+);/g, (_m: string, digits: string): string => {
      const code = Number(digits);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? safeCodePoint(code) : " ";
    })
    .replace(/&([a-zA-Z]+);/g, (m: string, name: string): string => HTML_ENTITIES[name.toLowerCase()] ?? m);
}

function cellText(html: string): string {
  return decodeEntities(html.replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim();
}

interface HtmlTable {

  index: number;
  header: string[] | null;
  rows: string[][];
}

function splitHtmlTables(html: string): HtmlTable[] {
  const out: HtmlTable[] = [];
  const tableMatches = [...html.matchAll(/<table\b[\s\S]*?<\/table\s*>/gi)];
  for (const tm of tableMatches) {
    const table = tm[0];
    const rowMatches = [...table.matchAll(/<tr\b[\s\S]*?<\/tr\s*>/gi)];
    const parsed: Array<{ isHeader: boolean; cells: string[] }> = [];
    for (const rm of rowMatches) {
      const isHeader = /<th\b/i.test(rm[0]);
      const cells = [...rm[0].matchAll(/<t[dh]\b[^>]*>([\s\S]*?)<\/t[dh]\s*>/gi)].map((cm) => cellText(cm[1] ?? ""));
      if (cells.length > 0) parsed.push({ isHeader, cells });
    }
    const first = parsed[0];
    if (!first) continue;
    const header = first.isHeader ? first.cells : null;
    const rows = (header ? parsed.slice(1) : parsed).map((r) => r.cells);
    out.push({ index: tm.index ?? 0, header, rows });
  }
  return out;
}

function baseSchemeLabel(name: string): string {
  return name
    .replace(/\s+/g, " ")
    .trim()
    .replace(/[-–]\s*(direct|regular)\s*(plan)?\s*/gi, " ")
    .replace(/[-–]?\s*(idcw|growth|bonus|dividend|reinvestment|payout)\s*(option|plan|idcw)?\s*$/i, "")
    .replace(/\s*[-–]\s*$/, "")
    .replace(/\s{2,}/g, " ")
    .trim();
}

interface AmfiColumnMap {
  exDate: number;
  recordDate: number;
  rate: number;
  pct: number;
  scheme: number;
}

function amfiColumnMap(header: string[]): AmfiColumnMap | null {
  let exDate = -1;
  let recordDate = -1;
  let rate = -1;
  let pct = -1;
  let scheme = -1;
  header.forEach((label, i) => {
    const l = label.toLowerCase();
    if (exDate < 0 && /ex[\s-]*date/.test(l)) exDate = i;
    else if (recordDate < 0 && /record\s*date/.test(l)) recordDate = i;
    if (rate < 0 && /(rate|per\s*unit|amount)/.test(l) && !/%|face|type|cumulative|nav/.test(l)) rate = i;
    if (pct < 0 && /(%|face\s*value)/.test(l) && !/type/.test(l)) pct = i;
    if (scheme < 0 && /(scheme|fund)\s*name/.test(l)) scheme = i;
  });
  if (rate < 0 || (exDate < 0 && recordDate < 0)) return null;
  return { exDate, recordDate, rate, pct, scheme };
}

export function parseAmfiDividendTable(html: string, opts: { amfiCode: string; sourceUrl: string | null }): MfDividendEventRow[] {
  const out: MfDividendEventRow[] = [];
  for (const table of splitHtmlTables(html)) {
    const map = table.header ? amfiColumnMap(table.header) : null;
    if (!map) continue;
    for (const cells of table.rows) {
      const cell = (i: number): string => (i >= 0 && i < cells.length ? cells[i] ?? "" : "");
      const exRaw = cell(map.exDate);
      const recRaw = cell(map.recordDate);
      const exDateKey = parseMfDividendDate(exRaw) ?? parseMfDividendDate(recRaw);
      const rateRaw = cell(map.rate);
      const dividendPerUnit = validDividendPerUnit(rateRaw);
      if (!exDateKey || dividendPerUnit == null) continue;
      const pct = validIdcwPct(cell(map.pct));
      const printedName = cell(map.scheme);
      out.push({
        amfiCode: opts.amfiCode,
        schemeName: printedName.length >= 2 ? printedName.slice(0, 240) : null,
        exDateKey,
        dividendPerUnit,
        faceValue: null,
        idcwPct: pct,
        sourceUrl: opts.sourceUrl,
        sourceName: "amfi",
        note:
          `AMFI dividend-history row as printed: record "${recRaw || "—"}", ex "${exRaw || "—"}", ` +
          `rate "${rateRaw}" ₹/unit${pct != null ? `, ${cell(map.pct)} % of face value` : ""}`.slice(0, 400),
      });
    }
  }
  return out;
}

function jsonElementDate(rec: Record<string, unknown>): string | null {
  for (const [k, v] of Object.entries(rec)) {
    if (!/^(ex[\s_-]?date|record[\s_-]?date|date|declaration[\s_-]?date|payout[\s_-]?date)$/i.test(k)) continue;
    if (typeof v === "number") {
      const d = epochToDateKey(v);
      if (d) return d;
      continue;
    }
    const d = parseMfDividendDate(String(v ?? ""));
    if (d) return d;
  }
  return null;
}

function jsonElementAmount(rec: Record<string, unknown>): number | null {
  for (const [k, v] of Object.entries(rec)) {
    if (!/(dividend|amount|rate|idcw|payout)/i.test(k)) continue;
    if (v == null) continue;
    const n = typeof v === "number" ? v : parseMoneyCell(String(v));
    if (n == null) continue;
    const banded = validDividendPerUnit(n);
    if (banded != null) return banded;
  }
  return null;
}

function dividendRowsFromJsonArray(
  arr: unknown[],
  opts: { amfiCode: string; sourceUrl: string | null; sourceName: string; notePrefix: string; schemeName?: string | null },
): MfDividendEventRow[] {
  const out: MfDividendEventRow[] = [];
  for (const el of arr) {
    if (!el || typeof el !== "object") continue;
    const rec = el as Record<string, unknown>;
    const exDateKey = jsonElementDate(rec);
    const dividendPerUnit = jsonElementAmount(rec);
    if (!exDateKey || dividendPerUnit == null) continue;
    out.push({
      amfiCode: opts.amfiCode,
      schemeName: typeof opts.schemeName === "string" && opts.schemeName.trim().length >= 2 ? opts.schemeName.slice(0, 240) : null,
      exDateKey,
      dividendPerUnit,
      faceValue: null,
      idcwPct: validIdcwPct(rec.idcwPct ?? rec.dividendPct ?? rec.percent),
      sourceUrl: opts.sourceUrl,
      sourceName: opts.sourceName,
      note: `${opts.notePrefix}: {${Object.keys(rec).slice(0, 6).join(", ")}} as served (date + ₹/unit traced to the JSON fields)`.slice(0, 400),
    });
  }
  return out;
}

function growwFundName(html: string): string | null {
  const scriptMatch = html.match(/<script\b[^>]*id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script\s*>/i);
  if (!scriptMatch) return null;
  try {
    const parsed = JSON.parse(scriptMatch[1]) as { props?: { pageProps?: { mfServerSideData?: { fund_name?: unknown } } } } | null;
    const name = parsed?.props?.pageProps?.mfServerSideData?.fund_name;
    return typeof name === "string" && name.trim().length >= 2 ? name.trim() : null;
  } catch {
    return null;
  }
}

function growwNextDataRows(html: string, opts: { amfiCode: string; sourceUrl: string | null }): MfDividendEventRow[] {
  const scriptMatch = html.match(/<script\b[^>]*id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script\s*>/i);
  if (!scriptMatch) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(scriptMatch[1]) as unknown;
  } catch {
    return [];
  }
  const root = parsed as { props?: { pageProps?: unknown } } | null;
  const pageProps = root?.props?.pageProps;
  if (!pageProps || typeof pageProps !== "object") return [];
  const schemeName = growwFundName(html);
  const out: MfDividendEventRow[] = [];
  const scan = (container: unknown, depth: number): void => {
    if (!container || typeof container !== "object" || depth > 3) return;
    for (const [key, value] of Object.entries(container as Record<string, unknown>)) {
      if (/dividend|idcw|payout/i.test(key) && Array.isArray(value)) {
        out.push(
          ...dividendRowsFromJsonArray(value, {
            amfiCode: opts.amfiCode,
            sourceUrl: opts.sourceUrl,
            sourceName: "groww",
            notePrefix: `Groww __NEXT_DATA__ key "${key}"`,
            schemeName,
          }),
        );
      } else if (value && typeof value === "object" && !Array.isArray(value)) {
        scan(value, depth + 1);
      }
    }
  };
  scan(pageProps, 1);
  return out;
}

function growwTableQualifies(table: HtmlTable, html: string): boolean {

  if (table.header) {
    const labels = table.header.map((h) => h.toLowerCase());
    const hasDate = labels.some((l) => /(^|\W)(ex[\s-]*date|record[\s-]*date|date|payout[\s-]*date|declaration[\s-]*date)(\W|$)/.test(l));
    const hasDividend = labels.some((l) => /(dividend|idcw|payout|per\s*unit)/.test(l));
    const hasNav = labels.some((l) => /nav/.test(l));
    if (hasDate && hasDividend && !hasNav) return true;
  }

  const headings = [...html.matchAll(/<h[1-6]\b[^>]*>([\s\S]{0,140}?)<\/h[1-6]\s*>/gi)];
  let nearest: { end: number; text: string } | null = null;
  for (const h of headings) {
    const end = (h.index ?? 0) + h[0].length;
    if (end <= table.index && (nearest === null || end > nearest.end)) {
      nearest = { end, text: cellText(h[1] ?? "").toLowerCase() };
    }
  }
  if (nearest !== null && table.index - nearest.end <= 400) {
    if (/(idcw|dividend)/.test(nearest.text) && /(history|payout|record|detail)/.test(nearest.text)) return true;
  }
  return false;
}

export function parseGrowwIdcwTable(html: string, opts: { amfiCode: string; sourceUrl: string | null }): MfDividendEventRow[] {
  const out: MfDividendEventRow[] = [];
  try {
    out.push(...growwNextDataRows(html, opts));
  } catch {
  }
  try {
    const fundName = growwFundName(html);
    for (const table of splitHtmlTables(html)) {
      if (!growwTableQualifies(table, html)) continue;
      let dateIdx = -1;
      let amountIdx = -1;
      let pctIdx = -1;
      if (table.header) {
        table.header.forEach((label, i) => {
          const l = label.toLowerCase();
          if (dateIdx < 0 && /(^|\W)(ex[\s-]*date|record[\s-]*date|date|payout[\s-]*date)(\W|$)/.test(l)) dateIdx = i;
          if (amountIdx < 0 && /(dividend|idcw|payout|per\s*unit|rate|amount)/.test(l) && !/date/.test(l)) amountIdx = i;
          if (pctIdx < 0 && /(%|face\s*value)/.test(l) && !/date/.test(l)) pctIdx = i;
        });
      }
      for (const cells of table.rows) {
        const cell = (i: number): string => (i >= 0 && i < cells.length ? cells[i] ?? "" : "");
        let exDateKey: string | null = null;
        let dividendPerUnit: number | null = null;
        let rawDate = "";
        let rawAmount = "";
        if (dateIdx >= 0 && amountIdx >= 0) {
          rawDate = cell(dateIdx);
          rawAmount = cell(amountIdx);
          exDateKey = parseMfDividendDate(rawDate);
          dividendPerUnit = validDividendPerUnit(rawAmount);
        } else {

          for (const c of cells) {
            if (!exDateKey) {
              const d = parseMfDividendDate(c);
              if (d) {
                exDateKey = d;
                rawDate = c;
                continue;
              }
            }
            if (dividendPerUnit == null) {
              const v = validDividendPerUnit(c);
              if (v != null) {
                dividendPerUnit = v;
                rawAmount = c;
              }
            }
          }
        }
        if (!exDateKey || dividendPerUnit == null) continue;
        out.push({
          amfiCode: opts.amfiCode,
          schemeName: fundName,
          exDateKey,
          dividendPerUnit,
          faceValue: null,
          idcwPct: validIdcwPct(cell(pctIdx)),
          sourceUrl: opts.sourceUrl,
          sourceName: "groww",
          note: `Groww IDCW history row as printed: date "${rawDate}", dividend "${rawAmount}" ₹/unit`.slice(0, 400),
        });
      }
    }
  } catch {
  }
  return out;
}

export function parseMfapiDividendMeta(json: unknown, opts: { amfiCode: string }): MfDividendEventRow[] {
  const body = json as { meta?: unknown } | null;
  const meta = body?.meta;
  if (!meta || typeof meta !== "object") return [];
  const schemeNameRaw = (meta as Record<string, unknown>).scheme_name;
  const schemeName = typeof schemeNameRaw === "string" ? schemeNameRaw : null;
  const out: MfDividendEventRow[] = [];
  for (const [key, value] of Object.entries(meta as Record<string, unknown>)) {
    if (!/dividend|idcw|payout/i.test(key) || !Array.isArray(value)) continue;
    out.push(
      ...dividendRowsFromJsonArray(value, {
        amfiCode: opts.amfiCode,
        sourceUrl: `${MFAPI_SCHEME_URL}/${opts.amfiCode}`,
        sourceName: "mfapi",
        notePrefix: `MFAPI meta.${key}`,
        schemeName,
      }),
    );
  }
  return out;
}

export function parseAiDividendAnswer(raw: string): AiDividendExtraction | null {
  if (!raw) return null;
  const objMatch = raw.match(/\{[\s\S]*\}/);
  if (!objMatch) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(objMatch[0]) as unknown;
  } catch {
    return null;
  }
  const list = Array.isArray(parsed)
    ? parsed
    : parsed && typeof parsed === "object" && Array.isArray((parsed as Record<string, unknown>).rows)
      ? ((parsed as Record<string, unknown>).rows as unknown[])
      : null;
  if (!list) return null;
  const rows: AiDividendRow[] = [];
  let rejected = 0;
  for (const el of list) {
    if (!el || typeof el !== "object") {
      rejected++;
      continue;
    }
    const rec = el as Record<string, unknown>;
    const exDate = typeof rec.exDate === "string" ? parseMfDividendDate(rec.exDate) : null;
    const dividendPerUnit = validDividendPerUnit(rec.dividendPerUnit);
    if (!exDate || dividendPerUnit == null) {
      rejected++;
      continue;
    }
    const url =
      typeof rec.sourceUrl === "string" && /^https?:\/\//i.test(rec.sourceUrl.trim())
        ? rec.sourceUrl.trim().slice(0, 500)
        : null;
    rows.push({ exDate, dividendPerUnit, sourceUrl: url });
  }
  return { rows, rejected };
}

function mfDividendSearchQuery(schemeName: string): string {
  return `${baseSchemeLabel(schemeName)} mutual fund IDCW dividend payout history per unit`;
}

async function llmExtractMfDividends(
  schemeName: string,
  hits: SearchHit[],
  logTag = "[mf-dividend]",
): Promise<AiDividendExtraction | null> {
  if (hits.length === 0) return null;
  const payload = JSON.stringify(
    hits.slice(0, 8).map((h) => ({
      title: (h.name ?? "").slice(0, 200),
      snippet: (h.snippet ?? "").slice(0, 300),
      url: h.url ?? "",
    })),
  );
  try {
    const client = await aiClient();
    const completion = await client.chat.completions.create({
      messages: [
        {
          role: "system",
          content:
            "You extract Indian mutual fund IDCW (dividend) payout history from search-result headlines and snippets. " +
            "Use ONLY the provided text — never invent dates or numbers. Payouts not stated in the text are OMITTED — never guessed, never computed, never returned as 0. " +
            "dividendPerUnit is the payout in RUPEES PER UNIT — never a % of face value, never a cumulative value, never the NAV. " +
            'Respond with STRICT JSON only, no markdown fences: {"rows": [{"exDate": "YYYY-MM-DD", "dividendPerUnit": number, "sourceUrl": string|null}]}.',
        },
        {
          role: "user",
          content:
            `Scheme: ${schemeName}\nSearch results (JSON):\n${payload}\n\n` +
            "Extract every IDCW/dividend payout these results state:\n" +
            "exDate — the ex-date or record date as printed, converted to YYYY-MM-DD (only full dates; omit a payout whose date is not fully stated).\n" +
            "dividendPerUnit — the payout in ₹ per unit as stated.\n" +
            "sourceUrl — the URL of the result the payout was read from (null when the snippet carries no URL attribution).\n",
        },
      ],
      temperature: 0.1,
      thinking: { type: "disabled" },
    });
    const raw = completion.choices[0]?.message?.content ?? "";
    return parseAiDividendAnswer(raw);
  } catch (err) {
    console.error(`${logTag} LLM extraction failed:`, (err as Error).message?.slice(0, 120));
    return null;
  }
}

interface AmfiFormProbe {
  ok: boolean;
  reason: string;
  actionUrl: string | null;
  method: "post" | "get";

  schemeControl: string | null;

  options: Array<{ value: string; label: string }>;

  hidden: Record<string, string>;
  dateFrom: { name: string; value: string } | null;
  dateTo: { name: string; value: string } | null;
}

function attrOf(attrs: string, name: string): string | null {
  const m = attrs.match(new RegExp(`${name}\\s*=\\s*("([^"]*)"|'([^']*)'|([^\\s>]+))`, "i"));
  if (!m) return null;
  return (m[2] ?? m[3] ?? m[4] ?? "").trim() || null;
}

const MONTH_ABBR = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
function ddMmmYyyy(dateKey: string): string {
  const [y, m, d] = dateKey.split("-");
  const mi = Number(m) - 1;
  return `${d}-${MONTH_ABBR[mi] ?? "Jan"}-${y}`;
}

async function probeAmfiDividendForm(): Promise<AmfiFormProbe> {
  const fail = (reason: string): AmfiFormProbe => ({
    ok: false,
    reason,
    actionUrl: null,
    method: "post",
    schemeControl: null,
    options: [],
    hidden: {},
    dateFrom: null,
    dateTo: null,
  });
  const res = await mfFetch(AMFI_DIVIDEND_PAGE, "html");
  if (!res) {
    return fail(
      `search page unreachable (network timeout/refused — www.amfiindia.com is datacenter-walled, the known AMFI wall; the leg works from residential IPs like the owner's desktop)`,
    );
  }
  const html = await readBodyBounded(res, 15_000);
  const forms = [...html.matchAll(/<form\b([^>]*)>([\s\S]*?)<\/form\s*>/gi)];
  for (const fm of forms) {
    const attrs = fm[1] ?? "";
    const inner = fm[2] ?? "";

    let schemeControl: string | null = null;
    let options: Array<{ value: string; label: string }> = [];
    for (const sm of inner.matchAll(/<select\b([^>]*)>([\s\S]*?)<\/select\s*>/gi)) {
      const name = attrOf(sm[1] ?? "", "name");
      if (!name) continue;
      if (schemeControl != null && !/scheme|fund/i.test(name)) continue;
      const opts = [...(sm[2] ?? "").matchAll(/<option\b([^>]*)>([\s\S]*?)<\/option\s*>/gi)].map((om) => ({
        value: attrOf(om[1] ?? "", "value") ?? cellText(om[2] ?? ""),
        label: cellText(om[2] ?? ""),
      }));
      schemeControl = name;
      options = opts;
    }
    if (!schemeControl) {
      for (const im of inner.matchAll(/<input\b([^>]*)>/gi)) {
        const name = attrOf(im[1] ?? "", "name");
        if (name && /scheme|fund/i.test(name) && (attrOf(im[1] ?? "", "type") ?? "text").toLowerCase() === "text") {
          schemeControl = name;
          break;
        }
      }
    }
    if (!schemeControl) continue;
    const hidden: Record<string, string> = {};
    for (const im of inner.matchAll(/<input\b([^>]*)>/gi)) {
      const ia = im[1] ?? "";
      const name = attrOf(ia, "name");
      const type = (attrOf(ia, "type") ?? "").toLowerCase();
      if (!name || (type && type !== "hidden")) continue;
      const value = attrOf(ia, "value");
      if (value != null) hidden[name] = value;
    }
    let dateFrom: { name: string; value: string } | null = null;
    let dateTo: { name: string; value: string } | null = null;
    for (const im of inner.matchAll(/<input\b([^>]*)>/gi)) {
      const ia = im[1] ?? "";
      const name = attrOf(ia, "name");
      if (!name) continue;
      const type = (attrOf(ia, "type") ?? "").toLowerCase();
      const placeholder = (attrOf(ia, "placeholder") ?? "").toLowerCase();
      const isFrom = /^(from|from_?date|start|start_?date|date_?from)$/i.test(name);
      const isTo = /^(to|to_?date|end|end_?date|date_?to)$/i.test(name);
      if (!isFrom && !isTo) continue;
      const target: { name: string; value: string } | null = (() => {
        if (type === "date") return { name, value: isFrom ? "1990-01-01" : istTodayKey() };
        if (/mmm|mon/.test(placeholder)) return { name, value: isFrom ? "01-Jan-1990" : ddMmmYyyy(istTodayKey()) };
        if (/dd.{0,3}mm.{0,3}yyyy/.test(placeholder)) {
          return { name, value: isFrom ? "01-01-1990" : istTodayKey().split("-").reverse().join("-") };
        }
        return null;
      })();
      if (isFrom) dateFrom = target;
      else dateTo = target;
    }
    const actionRaw = attrOf(attrs, "action");
    let actionUrl: string | null = null;
    try {
      actionUrl = new URL(actionRaw ?? "", AMFI_DIVIDEND_PAGE).toString();
    } catch {
      actionUrl = AMFI_DIVIDEND_PAGE;
    }
    const method = /post/i.test(attrOf(attrs, "method") ?? "") ? "post" : "get";
    return { ok: true, reason: "", actionUrl, method, schemeControl, options, hidden, dateFrom, dateTo };
  }
  return fail("no scheme search form found on the dividend-history page (page shape changed?)");
}

async function amfiFormSubmit(url: string, method: "post" | "get", body: Record<string, string>): Promise<string | null> {
  for (let attempt = 1; attempt <= HTTP_ATTEMPTS; attempt++) {
    try {
      const res =
        method === "post"
          ? await httpFetch(url, {
              method: "POST",
              timeoutMs: 15_000,
              cache: "no-store",
              headers: {
                "User-Agent": DESKTOP_UA,
                "Content-Type": "application/x-www-form-urlencoded",
                Accept: "text/html,application/xhtml+xml",
                "Accept-Language": "en-IN,en;q=0.9",
                Referer: AMFI_DIVIDEND_PAGE,
              },
              body: new URLSearchParams(body).toString(),
            })
          : await mfFetch(`${url}?${new URLSearchParams(body).toString()}`, "html").then((r) => r ?? null);
      if (res == null) return null;
      if (res.ok) return await readBodyBounded(res, 15_000);
      if (res.status >= 500 && attempt === 1) {
        await sleep(HTTP_RETRY_SLEEP_MS);
        continue;
      }
      return null;
    } catch {
      if (attempt === HTTP_ATTEMPTS) return null;
      await sleep(HTTP_RETRY_SLEEP_MS);
    }
  }
  return null;
}

function pickAmfiSchemeOption(
  probe: AmfiFormProbe,
  schemeName: string,
): { value: string; matchedLabel: string | null } {
  const base = baseSchemeLabel(schemeName);
  let best: { value: string; score: number; label: string } | null = null;
  for (const opt of probe.options) {
    if (!opt.value || opt.value === opt.label) continue;
    const norm = (s: string): string => s.toLowerCase().replace(/[^a-z0-9]/g, "");
    if (norm(opt.label) === norm(schemeName) || norm(opt.label) === norm(base)) {
      return { value: opt.value, matchedLabel: opt.label };
    }
    const score = Math.max(fundTitleOverlap(schemeName, opt.label), fundTitleOverlap(base, opt.label));
    if (score >= 0.55 && (best == null || score > best.score)) best = { value: opt.value, score, label: opt.label };
  }
  if (best) return { value: best.value, matchedLabel: best.label };

  return { value: schemeName, matchedLabel: null };
}

async function amfiDividendRowsFor(
  scheme: MfSchemeTarget,
  probe: AmfiFormProbe,
): Promise<{ rows: MfDividendEventRow[]; failures: MfDividendFailure[] }> {
  const failures: MfDividendFailure[] = [];
  if (!probe.ok || !probe.actionUrl || !probe.schemeControl) {
    failures.push({ source: "amfi", code: "page-unreachable", detail: probe.reason, hard: true });
    return { rows: [], failures };
  }
  const picked = pickAmfiSchemeOption(probe, scheme.schemeName);
  const body: Record<string, string> = {
    ...probe.hidden,
    [probe.schemeControl]: picked.value,
  };
  if (probe.dateFrom) body[probe.dateFrom.name] = probe.dateFrom.value;
  if (probe.dateTo) body[probe.dateTo.name] = probe.dateTo.value;
  try {
    const { value } = await cached<MfDividendEventRow[]>(`mf-div:amfi:${scheme.amfiCode}`, MF_DIVIDEND_PAGE_TTL_MS, async () => {
      const html = await amfiFormSubmit(probe.actionUrl as string, probe.method, body);
      if (html == null) throw new Error("amfi-submit-failed");
      const rows = parseAmfiDividendTable(html, { amfiCode: scheme.amfiCode, sourceUrl: probe.actionUrl });
      if (rows.length === 0) throw new Error("amfi-no-rows");
      return rows;
    });
    return { rows: value, failures };
  } catch (err) {
    const msg = (err as Error).message ?? "";
    if (msg.includes("amfi-no-rows")) {
      failures.push({
        source: "amfi",
        code: "no-rows",
        detail: `form submitted${picked.matchedLabel ? ` (option "${picked.matchedLabel.slice(0, 60)}")` : " (raw scheme name)"} but the response carried no parseable payout rows (param shape may differ on this mirror)`,
        hard: false,
      });
    } else {
      failures.push({
        source: "amfi",
        code: "submit-failed",
        detail: `form submission failed (${picked.matchedLabel ? `option "${picked.matchedLabel.slice(0, 40)}"` : "raw scheme name"}): ${msg.slice(0, 160)}`,
        hard: true,
      });
    }
    return { rows: [], failures };
  }
}

interface GrowwSchemeHit {
  slug: string;
  code: string | null;
  title: string;
}

async function growwSchemeSearch(query: string): Promise<GrowwSchemeHit[]> {
  const url = `${GROWW_SEARCH_URL}?q=${encodeURIComponent(query)}&page=0&size=10&type=scheme`;
  const res = await mfFetch(url, "json");
  if (!res) return [];
  try {
    const data = JSON.parse(await readBodyBounded(res, 15_000)) as { content?: Array<{ id?: unknown; scheme_code?: unknown; title?: unknown }> };
    if (!Array.isArray(data?.content)) return [];
    const out: GrowwSchemeHit[] = [];
    for (const c of data.content) {
      const id = typeof c?.id === "string" ? c.id.trim() : "";
      if (!id || id.startsWith("nfo-")) continue;
      out.push({
        slug: id,
        code: typeof c?.scheme_code === "string" && c.scheme_code.trim() !== "" ? c.scheme_code.trim() : null,
        title: typeof c?.title === "string" ? c.title.trim() : "",
      });
    }
    return out;
  } catch {
    return [];
  }
}

function idcwSlugCandidates(slug: string): string[] {
  const base = slug.replace(/-growth$/i, "");
  const out = [`${base}-idcw`];
  if (/-direct$/i.test(base)) out.push(`${base.replace(/-direct$/i, "")}-idcw`);
  return [...new Set(out)].slice(0, 3);
}

async function growwDividendRowsFor(
  scheme: MfSchemeTarget,
  gapMs: number,
): Promise<{ rows: MfDividendEventRow[]; failures: MfDividendFailure[] }> {
  const failures: MfDividendFailure[] = [];
  const base = baseSchemeLabel(scheme.schemeName);
  try {
    const { value } = await cached<MfDividendEventRow[]>(`mf-div:groww:${scheme.amfiCode}`, MF_DIVIDEND_PAGE_TTL_MS, async () => {
      if (gapMs > 0) await sleep(gapMs);
      const hits = await growwSchemeSearch(base);
      if (hits.length === 0) throw new Error("groww-search-empty");
      const hit = pickSchemeHit(hits, scheme.amfiCode, base, (h) => h.code);
      if (!hit) throw new Error("groww-no-trusted-hit");
      for (const slug of idcwSlugCandidates(hit.slug)) {
        if (gapMs > 0) await sleep(gapMs);
        const url = `https://groww.in/mutual-funds/${slug}`;
        const res = await mfFetch(url, "html");
        if (!res) continue;
        const rows = parseGrowwIdcwTable(await readBodyBounded(res, 15_000), { amfiCode: scheme.amfiCode, sourceUrl: url });
        if (rows.length > 0) return rows;
      }
      throw new Error("groww-no-idcw-rows");
    });
    return { rows: value, failures };
  } catch (err) {
    const msg = (err as Error).message ?? "";
    if (msg.includes("groww-search-empty")) {
      failures.push({ source: "groww", code: "search-empty", detail: "scheme search returned no hits (Groww search API unreachable or nothing indexed)", hard: true });
    } else if (msg.includes("groww-no-trusted-hit")) {
      failures.push({ source: "groww", code: "no-trusted-hit", detail: `no trustworthy hit for "${base.slice(0, 60)}" (no exact AMFI code, no title overlap >= 0.55)`, hard: false });
    } else {

      failures.push({ source: "groww", code: "no-idcw-rows", detail: "IDCW plan page(s) fetched but no payout table/history served (Groww does not publish IDCW history server-side today)", hard: false });
    }
    return { rows: [], failures };
  }
}

async function aiDividendRowsFor(scheme: MfSchemeTarget): Promise<{ rows: MfDividendEventRow[]; failures: MfDividendFailure[] }> {
  const failures: MfDividendFailure[] = [];
  const hits = await sdkWebSearch(mfDividendSearchQuery(scheme.schemeName), 8, undefined, { tag: "[mf-dividend]" });
  if (hits.length === 0) {
    failures.push({ source: "ai-web", code: "no-results", detail: "web search returned no results (AI key missing or nothing indexed)", hard: true });
    return { rows: [], failures };
  }
  const extraction = await llmExtractMfDividends(scheme.schemeName, hits);
  if (!extraction) {
    failures.push({ source: "ai-web", code: "unparseable", detail: "LLM extraction failed or unparseable (see server log)", hard: true });
    return { rows: [], failures };
  }
  const rows: MfDividendEventRow[] = extraction.rows.map((r) => ({
    amfiCode: scheme.amfiCode,
    schemeName: null,
    exDateKey: r.exDate,
    dividendPerUnit: r.dividendPerUnit,
    faceValue: null,
    idcwPct: null,

    sourceUrl: r.sourceUrl ?? hits[0]?.url ?? null,
    sourceName: "ai-web",
    note:
      (
        `AI web-search extraction from search coverage${r.sourceUrl ? "" : " (row-level URL absent — attributed to the top search hit)"}; ` +
        `sanity band (0, ${MF_DIVIDEND_PER_UNIT_BAND.max}] ₹/unit passed` +
        (extraction.rejected > 0 ? `, ${extraction.rejected} value(s) rejected` : "") +
        " (single source — UNVERIFIED)"
      ).slice(0, 400),
  }));
  if (rows.length === 0) {
    failures.push({ source: "ai-web", code: "no-valid-rows", detail: `extraction returned no in-band rows (${extraction.rejected} rejected by the sanity band / date gate)`, hard: false });
  }
  return { rows, failures };
}

async function mfapiDividendRowsFor(scheme: MfSchemeTarget, gapMs: number): Promise<MfDividendEventRow[]> {
  try {
    const { value } = await cached<MfDividendEventRow[]>(`mf-div:mfapi:${scheme.amfiCode}`, MF_DIVIDEND_PAGE_TTL_MS, async () => {
      if (gapMs > 0) await sleep(gapMs);
      const res = await mfFetch(`${MFAPI_SCHEME_URL}/${scheme.amfiCode}`, "json");
      if (!res) return [];
      try {
        return parseMfapiDividendMeta(JSON.parse(await readBodyBounded(res, 15_000)) as unknown, { amfiCode: scheme.amfiCode });
      } catch {
        return [];
      }
    });
    return value;
  } catch {
    return [];
  }
}

export interface MfDividendWriteResult {
  inserted: number;
  error: string | null;
}

async function writeMfDividendRows(rows: MfDividendEventRow[]): Promise<MfDividendWriteResult> {
  try {
    const unique = new Map<string, MfDividendEventRow>();
    for (const r of rows) {
      if (typeof r.amfiCode !== "string" || !r.amfiCode.trim()) continue;
      if (typeof r.exDateKey !== "string" || r.exDateKey.length !== 10) continue;
      if (!Number.isFinite(r.dividendPerUnit)) continue;
      const key = `${r.amfiCode}|${r.exDateKey}|${r.dividendPerUnit}`;
      if (!unique.has(key)) unique.set(key, r);
    }
    const clean = [...unique.values()];
    if (clean.length === 0) return { inserted: 0, error: null };
    const existing = await db.mfDividendEvent.findMany({
      where: {
        amfiCode: { in: [...new Set(clean.map((r) => r.amfiCode))] },
        exDateKey: { in: [...new Set(clean.map((r) => r.exDateKey))] },
      },
      select: { amfiCode: true, exDateKey: true, dividendPerUnit: true },
    });
    const seen = new Set(existing.map((e) => `${e.amfiCode}|${e.exDateKey}|${e.dividendPerUnit}`));
    const fresh = clean.filter((r) => {
      const key = `${r.amfiCode}|${r.exDateKey}|${r.dividendPerUnit}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
    if (fresh.length === 0) return { inserted: 0, error: null };
    const res = await db.mfDividendEvent.createMany({
      data: fresh.map((r) => ({
        amfiCode: r.amfiCode,
        schemeName: r.schemeName != null ? r.schemeName.slice(0, 240) : null,
        exDateKey: r.exDateKey,
        dividendPerUnit: r.dividendPerUnit,
        faceValue: r.faceValue,
        idcwPct: r.idcwPct,
        sourceUrl: r.sourceUrl != null ? r.sourceUrl.slice(0, 500) : null,
        sourceName: r.sourceName,
        note: r.note != null ? r.note.slice(0, 400) : null,
      })),
    });
    return { inserted: res.count, error: null };
  } catch (err) {
    return { inserted: 0, error: `mfDividendEvent write failed: ${errBrief(err)}` };
  }
}

async function cascadeMfDividendScheme(
  scheme: MfSchemeTarget,
  gapMs: number,
  amfiForm: AmfiFormProbe,
): Promise<MfDividendSchemeResult> {
  const failures: MfDividendFailure[] = [];
  const sourcesTried: string[] = [];
  let rows: MfDividendEventRow[] = [];
  let sourceUsed: string | null = null;

  sourcesTried.push("amfi");
  if (amfiForm.ok) {
    if (gapMs > 0) await sleep(gapMs);
    const amfi = await amfiDividendRowsFor(scheme, amfiForm);
    failures.push(...amfi.failures);
    if (amfi.rows.length > 0) {
      rows = amfi.rows;
      sourceUsed = "amfi";
    }
  } else {
    failures.push({ source: "amfi", code: "page-unreachable", detail: amfiForm.reason, hard: true });
  }

  if (rows.length === 0) {
    sourcesTried.push("groww");
    if (gapMs > 0) await sleep(gapMs);
    const groww = await growwDividendRowsFor(scheme, gapMs);
    failures.push(...groww.failures);
    if (groww.rows.length > 0) {
      rows = groww.rows;
      sourceUsed = "groww";
    }
  }

  if (rows.length === 0) {
    sourcesTried.push("ai-web");
    const ai = await aiDividendRowsFor(scheme);
    failures.push(...ai.failures);
    if (ai.rows.length > 0) {
      rows = ai.rows;
      sourceUsed = "ai-web";
    }
  }

  let mfapiServed = false;
  if (rows.length === 0) {

    const mfapiRows = await mfapiDividendRowsFor(scheme, gapMs);
    if (mfapiRows.length > 0) {
      rows = mfapiRows;
      sourceUsed = "mfapi";
      mfapiServed = true;
    }
  }

  const write = await writeMfDividendRows(rows);
  if (write.error != null) {
    failures.push({ source: "db", code: "write-failed", detail: write.error, hard: true });
  }
  const ok = write.error == null && (rows.length > 0 || !failures.some((f) => f.hard));
  const note =
    rows.length > 0
      ? `${rows.length} payout row(s) from ${sourceUsed} — ${write.inserted} new, ${rows.length - write.inserted} already stored (dedupe on amfiCode|exDateKey|dividendPerUnit)`
      : `no payout row(s) from any source — ${
          failures.length > 0 ? failures.map((f) => `${f.source}/${f.code}`).join(", ") : "sources reachable but empty"
        }`;
  return {
    amfiCode: scheme.amfiCode,
    schemeName: scheme.schemeName,
    ok,
    rowsSeen: rows.length,
    rowsWritten: write.inserted,
    sourceUsed,
    sourcesTried,
    mfapiServed,
    failures,
    note,
  };
}

export async function fetchMfDividendHistory(
  opts?: {
    amfiCodes?: string[];
    limit?: number;
    delayMs?: number;
    fetchOneScheme?: (scheme: MfSchemeTarget) => Promise<MfDividendSchemeResult>;
  },
): Promise<MfDividendHistoryResult> {
  const gapMs = opts?.delayMs != null && Number.isFinite(opts.delayMs) && opts.delayMs >= 0 ? Math.floor(opts.delayMs) : MF_DIVIDEND_SOURCE_GAP_MS;
  const limit =
    opts?.limit != null && Number.isFinite(opts.limit) && opts.limit > 0 ? Math.floor(opts.limit) : MF_DIVIDEND_DEFAULT_LIMIT;
  const out: MfDividendHistoryResult = { fetched: 0, schemesSeen: 0, sourcesTried: [], failures: [] };

  let pool: MfSchemeTarget[] = [];
  try {
    const wanted =
      opts?.amfiCodes != null && opts.amfiCodes.length > 0
        ? [...new Set(opts.amfiCodes.map((c) => String(c).trim()).filter(Boolean))]
        : null;
    const rows = await db.mutualFund.findMany({
      where: wanted
        ? { amfiCode: { in: wanted } }
        : { amfiCode: { not: null }, category: { in: [...MF_IDCW_CATEGORIES] } },
      select: { amfiCode: true, schemeName: true, category: true, aumCr: true },
    });
    const aumByCode = new Map<string, number | null>();
    const seen = new Set<string>();
    pool = rows
      .filter((r) => typeof r.amfiCode === "string" && r.amfiCode.trim() !== "")
      .filter((r) => {
        const key = r.amfiCode as string;
        if (seen.has(key)) return false;
        seen.add(key);
        aumByCode.set(key, r.aumCr);
        return true;
      })
      .map((r) => ({ amfiCode: (r.amfiCode as string).trim(), schemeName: r.schemeName, category: r.category }))
      .sort((a, b) => {
        const aumA = aumByCode.get(a.amfiCode) ?? -1;
        const aumB = aumByCode.get(b.amfiCode) ?? -1;
        if (aumA !== aumB) return aumB - aumA;
        return a.schemeName < b.schemeName ? -1 : 1;
      });
  } catch (err) {
    out.failures.push(`pool: mutualFund read failed — ${errBrief(err)}`);
    return out;
  }
  if (pool.length === 0) {
    out.failures.push(
      "pool: no eligible equity/hybrid MutualFund rows with an AMFI code — nothing to fetch (import the AMFI master list first)",
    );
    return out;
  }
  const capped = pool.slice(0, limit);
  const remaining = pool.length - capped.length;

  const fetchOne = opts?.fetchOneScheme ?? defaultSchemeLeg(gapMs);

  const perScheme: MfDividendSchemeResult[] = [];
  for (let i = 0; i < capped.length; i++) {
    const scheme = capped[i];
    if (!scheme) continue;
    if (i > 0 && gapMs > 0) await sleep(gapMs);
    perScheme.push(await fetchOne(scheme));
  }

  out.schemesSeen = perScheme.length;
  out.fetched = perScheme.reduce((sum, r) => sum + r.rowsWritten, 0);
  const tried = new Set<string>();
  for (const r of perScheme) for (const s of r.sourcesTried) tried.add(s);
  if (perScheme.some((r) => r.mfapiServed)) tried.add("mfapi");
  out.sourcesTried = [...tried];

  const buckets = new Map<string, { source: string; code: string; detail: string; hard: boolean; count: number; codes: string[] }>();
  for (const r of perScheme) {
    for (const f of r.failures) {
      const key = `${f.source}|${f.code}`;
      const bucket = buckets.get(key);
      if (bucket) {
        bucket.count++;
        if (bucket.codes.length < 3) bucket.codes.push(r.amfiCode);
      } else {
        buckets.set(key, { source: f.source, code: f.code, detail: f.detail, hard: f.hard, count: 1, codes: [r.amfiCode] });
      }
    }
  }
  for (const b of buckets.values()) {
    out.failures.push(
      `${b.source}: ${b.code} — ${b.detail} (${b.count} scheme(s): ${b.codes.join(", ")}${b.count > b.codes.length ? ", …" : ""})`,
    );
    if (b.hard) {

      void logProblem({
        kind: "fetch-failure",
        where: `mf-dividend-history/${b.source}:${b.code}`,
        detail: `${b.detail} — ${b.count} scheme(s) affected this run`,
        severity: "warn",
      }).catch(() => undefined);
    }
  }

  console.log(
    `[mf-dividend] ${out.schemesSeen} scheme(s) processed — ${out.fetched} payout row(s) written, ` +
      `${out.failures.length} failure bucket(s)` +
      (remaining > 0 ? `, ${remaining} scheme(s) left for the next run (pacing only — nothing dropped)` : ""),
  );
  return out;
}

function defaultSchemeLeg(gapMs: number): (scheme: MfSchemeTarget) => Promise<MfDividendSchemeResult> {
  let formProbe: Promise<AmfiFormProbe> | null = null;
  return async (scheme: MfSchemeTarget): Promise<MfDividendSchemeResult> => {
    formProbe ??= probeAmfiDividendForm();
    return cascadeMfDividendScheme(scheme, gapMs, await formProbe);
  };
}

interface AdjustmentCore {
  series: DividendAdjustmentPoint[];
  skipped: string[];
}

function buildAdjustment(rows: MfDividendEventRow[], navPoints: DividendNavPoint[]): AdjustmentCore {
  const skipped: string[] = [];

  const navByDate = new Map<string, number>();
  let malformedNavDates = 0;
  for (const p of navPoints) {
    if (typeof p.dateKey !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(p.dateKey)) {
      malformedNavDates++;
      continue;
    }
    if (typeof p.nav !== "number" || !Number.isFinite(p.nav) || p.nav <= 0) {
      skipped.push(`nav point ${p.dateKey} dropped — NAV ${String(p.nav)} is not finite/positive (div0/NaN guard)`);
      continue;
    }
    navByDate.set(p.dateKey, p.nav);
  }
  if (malformedNavDates > 0) {
    skipped.push(`${malformedNavDates} malformed nav dateKey(s) dropped — not dates, never anchored`);
  }
  const navDates = [...navByDate.keys()].sort();

  const payoutMap = new Map<string, { amfiCode: string; exDateKey: string; dividendPerUnit: number }>();
  for (const r of rows) {
    if (typeof r.exDateKey !== "string" || r.exDateKey.length !== 10) continue;
    if (typeof r.dividendPerUnit !== "number" || !Number.isFinite(r.dividendPerUnit)) continue;
    const key = `${r.amfiCode}|${r.exDateKey}|${r.dividendPerUnit}`;
    if (!payoutMap.has(key)) {
      payoutMap.set(key, { amfiCode: typeof r.amfiCode === "string" ? r.amfiCode : "", exDateKey: r.exDateKey, dividendPerUnit: r.dividendPerUnit });
    }
  }
  const payouts = [...payoutMap.values()].sort((a, b) => (a.exDateKey < b.exDateKey ? -1 : a.exDateKey > b.exDateKey ? 1 : 0));

  const resolved: Array<{ exDateKey: string; term: number }> = [];
  for (const p of payouts) {
    let navKey: string | null = null;
    for (const d of navDates) {
      if (d <= p.exDateKey) navKey = d;
      else break;
    }
    const nav = navKey != null ? navByDate.get(navKey) : undefined;
    if (navKey == null || nav == null) {
      skipped.push(`payout ${p.amfiCode} ${p.exDateKey} ₹${p.dividendPerUnit}/unit skipped — no NAV point on/before the ex-date`);
      continue;
    }
    const term = 1 + p.dividendPerUnit / nav;
    if (!Number.isFinite(term) || term <= 0) {
      skipped.push(`payout ${p.amfiCode} ${p.exDateKey} ₹${p.dividendPerUnit}/unit skipped — dividend/NAV term not finite (guard)`);
      continue;
    }
    resolved.push({ exDateKey: p.exDateKey, term });
  }

  const series: DividendAdjustmentPoint[] = [];
  let factor = 1;
  let i = 0;
  for (const d of navDates) {
    while (i < resolved.length) {
      const r = resolved[i];
      if (!r || r.exDateKey > d) break;
      factor *= r.term;
      i++;
    }
    if (!Number.isFinite(factor)) break;
    series.push({ dateKey: d, factor });
  }
  return { series, skipped };
}

export function dividendAdjustmentSeries(
  rows: MfDividendEventRow[],
  navPoints: DividendNavPoint[],
): DividendAdjustmentPoint[] {
  const core = buildAdjustment(rows, navPoints);
  if (core.skipped.length > 0) {
    console.warn(`[mf-dividend] dividendAdjustmentSeries — ${core.skipped.length} honest skip(s): ${core.skipped.join("; ").slice(0, 400)}`);
  }
  return core.series;
}

export function dividendAdjustmentSkipNotes(rows: MfDividendEventRow[], navPoints: DividendNavPoint[]): string[] {
  return buildAdjustment(rows, navPoints).skipped;
}

export async function loadIdcwPayoutsForAmfiCode(
  amfiCode: string,
): Promise<Array<{ dateKey: string; amountPerUnit: number }>> {
  if (typeof amfiCode !== "string" || !amfiCode) return [];
  try {
    const rows = await db.mfDividendEvent.findMany({
      where: { amfiCode },
      orderBy: { exDateKey: "asc" },
      select: { exDateKey: true, dividendPerUnit: true },
    });
    return rows
      .filter((r) => Number.isFinite(r.dividendPerUnit) && r.dividendPerUnit > 0)
      .map((r) => ({ dateKey: r.exDateKey, amountPerUnit: r.dividendPerUnit }));
  } catch {
    return [];
  }
}
