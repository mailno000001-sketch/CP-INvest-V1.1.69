const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/133.0.0.0 Safari/537.36";
const BASE = "https://screener.in";

import { httpFetch, readBodyBounded } from "./http";

export interface TableRow {
  label: string;
  values: (number | null)[];
}
export interface TableData {
  headers: string[];
  rows: TableRow[];
}

export interface ScreenerRatios {
  marketCapCr: number | null;
  currentPrice: number | null;
  high52: number | null;
  low52: number | null;
  stockPE: number | null;
  bookValue: number | null;
  dividendYieldPct: number | null;
  rocePct: number | null;
  roePct: number | null;
  faceValue: number | null;
}

export interface ShareholdingSeries {
  periods: string[];
  promoter: (number | null)[];
  fii: (number | null)[];
  dii: (number | null)[];

  mutualFunds?: (number | null)[];
  publicPct: (number | null)[];
  government: (number | null)[];

  shareholdersCount?: (number | null)[];

  pledge?: (number | null)[];
}

export interface ScreenerData {
  ticker: string;
  name: string;
  url: string;

  variant: "consolidated" | "standalone";

  companyId: number | null;
  about: string | null;
  website: string | null;
  nseCode: string | null;
  bseCode: string | null;
  ratios: ScreenerRatios;
  quarterly: TableData;
  profitLoss: TableData;
  balanceSheet: TableData;
  cashFlow: TableData;
  ratiosTable: TableData;
  shareholding: ShareholdingSeries | null;
  peers: { ticker: string; name: string }[];
  documents: { title: string; url: string }[];
  fetchedAt: string;
}

export interface ScheduleSeries {

  label: string;

  values: Map<string, number>;
}

export interface ScreenerSchedules {
  ticker: string;
  companyId: number;

  expenses: ScheduleSeries[];

  otherIncome: ScheduleSeries[];

  fixedAssets: ScheduleSeries[];

  otherAssets: ScheduleSeries[];

  otherLiabilities: ScheduleSeries[];

  borrowings: ScheduleSeries[];

  notes: string[];
  fetchedAt: string;
}

const cookieJar = new Map<string, string>();
let cookieAt = 0;
const COOKIE_REFRESH_MS = 10 * 60_000;

let cookieWarmInFlight: Promise<void> | null = null;
let cookieWarmFailedAt = 0;
const COOKIE_WARM_FAIL_COOLDOWN_MS = 5 * 60_000;

function cookieHeader(): string {
  return [...cookieJar.entries()].map(([k, v]) => `${k}=${v}`).join("; ");
}

async function warmupCookies(): Promise<void> {
  if (cookieJar.size && Date.now() - cookieAt < COOKIE_REFRESH_MS) return;
  if (Date.now() - cookieWarmFailedAt < COOKIE_WARM_FAIL_COOLDOWN_MS) return;
  if (cookieWarmInFlight) return cookieWarmInFlight;
  const p = (async () => {

    try {
      const res = await httpFetch(`${BASE}/`, {
        redirect: "follow",
        timeoutMs: 15_000,
        noCircuit: true,
        headers: {
          "User-Agent": UA,
          Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8",
          "Accept-Language": "en-US,en;q=0.9",
        },
      });
      const anyRes = res as Response & { getSetCookie?: () => string[] };
      const rawCookies: string[] = [];
      if (typeof anyRes.getSetCookie === "function") {
        rawCookies.push(...anyRes.getSetCookie());
      } else {
        res.headers.forEach((_v, k) => {
          if (k.toLowerCase() === "set-cookie") {
            const raw = res.headers.get(k);
            if (raw) rawCookies.push(...raw.split(/\n/));
          }
        });
      }
      for (const c of rawCookies) {
        const pair = c.split(";")[0];
        const eq = pair.indexOf("=");
        if (eq > 0) cookieJar.set(pair.slice(0, eq).trim(), pair.slice(eq + 1).trim());
      }
      cookieAt = Date.now();
    } catch {
      cookieWarmFailedAt = Date.now();
    }
  })();
  cookieWarmInFlight = p;
  try {
    return await p;
  } finally {
    cookieWarmInFlight = null;
  }
}

export class ScreenerRateLimitedError extends Error {
  constructor(msg: string) {
    super(msg);
    this.name = "ScreenerRateLimitedError";
  }
}

export class ScreenerNetworkError extends Error {
  constructor(msg: string) {
    super(msg);
    this.name = "ScreenerNetworkError";
  }
}

async function fetchHtml(ticker: string, standalone = false): Promise<string> {
  const t = encodeURIComponent(ticker.trim().toUpperCase().replace(/\.(NS|BO)$/i, ""));
  await warmupCookies();
  const headers: Record<string, string> = {
    "User-Agent": UA,
    Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8",
    "Accept-Language": "en-US,en;q=0.9",
    Referer: `${BASE}/`,
    "Sec-Fetch-Dest": "document",
    "Sec-Fetch-Mode": "navigate",
    "Sec-Fetch-Site": "same-origin",
    "Upgrade-Insecure-Requests": "1",
    ...(cookieJar.size ? { Cookie: cookieHeader() } : {}),
  };
  const attempt = async (url: string): Promise<string | null> => {
    try {
      const res = await httpFetch(url, { redirect: "follow", timeoutMs: 15_000, headers });

      if (res.status === 403 || res.status === 429) {
        throw new ScreenerRateLimitedError(`HTTP ${res.status} from screener.in`);
      }

      if (res.status >= 500) {
        throw new ScreenerRateLimitedError(`HTTP ${res.status} from screener.in (transient server error)`);
      }
      if (!res.ok) return null;
      return await readBodyBounded(res, 15_000);
    } catch (e) {
      if (e instanceof ScreenerRateLimitedError) throw e;

      throw new ScreenerNetworkError(e instanceof Error ? e.message : "connection failed");
    }
  };

  const html = standalone
    ? (await attempt(`${BASE}/company/${t}/`))
    : (await attempt(`${BASE}/company/${t}/consolidated/`)) ??
      (await attempt(`${BASE}/company/${t}/`));
  if (!html) throw new Error(`screener.in page unavailable for ${t}`);
  return html;
}

const cleanText = (s: string): string =>
  s
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&#39;|&rsquo;/g, "'")
    .replace(/&quot;|&ldquo;|&rdquo;/g, '"')
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();

const toNumber = (s: string): number | null => {
  const t = cleanText(s)
    .replace(/[₹,%]/g, "")
    .replace(/,/g, "")
    .trim();
  if (!t || t === "-" || t === "–" || t === "—") return null;
  const neg = /^\(.*\)$/.test(t);
  const body = neg ? t.slice(1, -1) : t;
  const n = Number(body);
  if (!Number.isFinite(n)) return null;
  return neg ? -n : n;
};

function extractSection(html: string, id: string): string | null {
  const m = html.match(new RegExp(`<section[^>]*id="${id}"[^>]*>([\\s\\S]*?)</section>`, "i"));
  return m ? m[1] : null;
}

function parseTable(html: string): TableData {
  const headers: string[] = [];
  const rows: TableRow[] = [];
  const trs = html.match(/<tr[^>]*>[\s\S]*?<\/tr>/gi) ?? [];
  for (const tr of trs) {
    const cells = tr.match(/<(th|td)[^>]*>[\s\S]*?<\/\1>/gi) ?? [];
    if (!cells.length) continue;
    const firstRaw = cells[0] ?? "";
    const first = cleanText(firstRaw);
    const rest = cells.slice(1);

    const isHeader = /^<th[\s>]/i.test(firstRaw);
    if (isHeader) {
      if (!headers.length) {
        for (const c of rest) headers.push(cleanText(c));
      }
      continue;
    }
    const values = rest.map((c) => toNumber(c));
    if (first) rows.push({ label: first.replace(/\s*\+\s*$/, ""), values });
  }
  return { headers, rows };
}

export function parseTopRatios(html: string): ScreenerRatios {
  const out: ScreenerRatios = {
    marketCapCr: null,
    currentPrice: null,
    high52: null,
    low52: null,
    stockPE: null,
    bookValue: null,
    dividendYieldPct: null,
    rocePct: null,
    roePct: null,
    faceValue: null,
  };
  const m = html.match(/<ul id="top-ratios">([\s\S]*?)<\/ul>/i);
  if (!m) return out;
  const items = m[1].match(/<li[^>]*>[\s\S]*?<\/li>/gi) ?? [];
  for (const li of items) {
    const nameM = li.match(/<span[^>]*class="name"[^>]*>([\s\S]*?)<\/span>/i);
    const name = nameM ? cleanText(nameM[1]) : "";

    const valuePart = nameM ? li.replace(nameM[0], "") : li;
    const stripped = valuePart.replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ");
    const numTokens = stripped.match(/[-+]?[0-9][0-9,]*(?:\.[0-9]+)?/g) ?? [];
    const vals = numTokens
      .map((t) => Number(t.replace(/,/g, "")))

      .filter((n) => Number.isFinite(n));
    if (!vals.length) continue;
    if (name.startsWith("Market Cap")) out.marketCapCr = vals[0];
    else if (name.startsWith("Current Price")) out.currentPrice = vals[0];
    else if (name.startsWith("High / Low")) {
      out.high52 = vals[0] ?? null;
      out.low52 = vals[1] ?? null;
    } else if (name.startsWith("Stock P/E")) out.stockPE = vals[0];
    else if (name.startsWith("Book Value")) out.bookValue = vals[0];
    else if (name.startsWith("Dividend Yield")) out.dividendYieldPct = vals[0];
    else if (name === "ROCE") out.rocePct = vals[0];
    else if (name === "ROE") out.roePct = vals[0];
    else if (name.startsWith("Face Value")) out.faceValue = vals[0];
  }
  return out;
}

export function parseShareholding(html: string): ShareholdingSeries | null {
  const sec = extractSection(html, "shareholding");
  if (!sec) return null;

  const tables = sec.match(/<table[^>]*class="data-table[^"]*"[^>]*>[\s\S]*?<\/table>/gi) ?? [];
  if (!tables.length) return null;
  const series: ShareholdingSeries = {
    periods: [],
    promoter: [],
    fii: [],
    dii: [],
    mutualFunds: [],
    publicPct: [],
    government: [],
    shareholdersCount: [],
    pledge: [],
  };
  const fillTo = (arr: (number | null)[], len: number) => {
    while (arr.length < len) arr.push(null);
  };
  const mergeRow = (target: (number | null)[], vals: (number | null)[]) => {
    fillTo(target, vals.length);
    for (let i = 0; i < vals.length; i++) target[i] = target[i] ?? vals[i] ?? null;
  };
  for (const tb of tables) {
    const trs = tb.match(/<tr[^>]*>[\s\S]*?<\/tr>/gi) ?? [];
    let headerDone = false;
    for (const tr of trs) {
      const cells = tr.match(/<(th|td)[^>]*>[\s\S]*?<\/\1>/gi) ?? [];
      if (!cells.length) continue;
      const first = cleanText(cells[0] ?? "");

      if (/pledge/i.test(first) && headerDone) {

        mergeRow(series.pledge!, cells.slice(1).map((c) => toNumber(c)));
      } else if (/^(Promoters?|Foreign Promoter)/i.test(first) && headerDone) {
        mergeRow(series.promoter, cells.slice(1).map((c) => toNumber(c)));
      } else if (/^Foreign Institutions|^FIIs?/i.test(first) && headerDone) {
        mergeRow(series.fii, cells.slice(1).map((c) => toNumber(c)));
      } else if (/^Mutual Funds?/i.test(first) && headerDone) {

        mergeRow(series.mutualFunds!, cells.slice(1).map((c) => toNumber(c)));
      } else if (/^Domestic Institutions|^DIIs?|^Central Government|^State Government|^Government/i.test(first) && headerDone) {

        const vals = cells.slice(1).map((c) => toNumber(c));
        const isGov = /Government/i.test(first);
        mergeRow(isGov ? series.government : series.dii, vals);
      } else if (/^Public|^Retail/i.test(first) && headerDone) {
        mergeRow(series.publicPct, cells.slice(1).map((c) => toNumber(c)));
      } else if (/^No\.?\s*of\s*Shareholders?$/i.test(first) && headerDone) {

        mergeRow(series.shareholdersCount!, cells.slice(1).map((c) => toNumber(c)));
      } else if (!headerDone && cells.length > 2) {

        const periods = cells.slice(1).map((c) => cleanText(c)).filter((p) => /\d{2}/.test(p));
        if (periods.length) {
          series.periods = periods;
          headerDone = true;
        }
      }
    }
    if (series.periods.length) break;
  }
  if (!series.periods.length) return null;

  for (const arr of [series.promoter, series.fii, series.dii, series.mutualFunds!, series.publicPct, series.government, series.shareholdersCount!, series.pledge!]) {
    fillTo(arr, series.periods.length);
  }
  return series;
}

function parsePeers(_html: string): { ticker: string; name: string }[] {

  void _html;
  return [];
}

function parseDocuments(html: string): { title: string; url: string }[] {
  const sec = extractSection(html, "documents");
  if (!sec) return [];
  const links = sec.match(/<a[^>]*href="(https?:\/\/[^"]+)"[^>]*>([\s\S]*?)<\/a>/gi) ?? [];
  const out: { title: string; url: string }[] = [];
  for (const a of links) {
    const m = a.match(/href="(https?:\/\/[^"]+)"/);
    const title = cleanText(a);
    if (m && title) out.push({ title, url: m[1] });
  }
  return out.slice(0, 20);
}

function parseCompanyInfo(html: string): { about: string | null; website: string | null; nse: string | null; bse: string | null } {
  const aboutM = html.match(/<div[^>]*class="[^"]*company-about[^"]*"[^>]*>[\s\S]*?<\/div>\s*<div[^>]*class="[^"]*sub[^"]*">([\s\S]*?)<\/div>/i)
    ?? html.match(/<div[^>]*class="[^"]*company-about[^"]*"[^>]*>([\s\S]{40,4000}?)<\/div>/i);
  const about = aboutM ? cleanText(aboutM[1]).slice(0, 1500) : null;
  const siteM = html.match(/<a[^>]*rel="nofollow"[^>]*href="(https?:\/\/(?!www\.screener\.in)[^"]+)"[^>]*>/i);
  const website = siteM ? siteM[1] : null;
  const nseM =
    html.match(/NSE:\s*(?:&nbsp;|\s|<\/?[^>]*>)*([A-Z0-9&-]+)/i) ??
    html.match(/"nse":"([A-Z0-9&-]+)"/i);
  const bseM =
    html.match(/BSE:\s*(?:&nbsp;|\s|<\/?[^>]*>)*\s*(\d{6})/i) ??
    html.match(/"bse":"(\d{6})"/i);

  const nse = nseM ? nseM[1].replace(/&nbsp$/i, "").trim() || null : null;
  return { about, website, nse, bse: bseM ? bseM[1] : null };
}

function statementsHaveYearColumns(html: string): boolean {
  const sec = extractSection(html, "profit-loss");
  if (!sec) return false;
  const table = sec.match(/<table[^>]*class="data-table[^"]*"[^>]*>[\s\S]*?<\/table>/i);
  if (!table) return false;
  const yearColumns = (table[0].match(/<th[^>]*data-date-key="\d{4}-\d{2}-\d{2}"/gi) ?? []).length;
  return yearColumns >= 2;
}

function statementColumnsAreStandaloneMarked(html: string): boolean {
  const sec = extractSection(html, "profit-loss");
  if (!sec) return false;
  const table = sec.match(/<table[^>]*class="data-table[^"]*"[^>]*>[\s\S]*?<\/table>/i);
  if (!table) return false;
  const headers = [...table[0].matchAll(/<th[^>]*>([\s\S]*?)<\/th>/gi)].map((m) => cleanText(m[1]));
  const periodHeaders = headers.filter((h) => /^[A-Za-z]{3}[\s-]*\d{4}/.test(h));
  if (periodHeaders.length < 2) return false;
  const marked = periodHeaders.filter((h) => /\(\s*S\s*\)\s*$/i.test(h));
  return marked.length === periodHeaders.length;
}

export async function getScreenerData(ticker: string): Promise<ScreenerData> {
  const t = ticker.trim().toUpperCase().replace(/\.(NS|BO)$/i, "");
  let html = await fetchHtml(t);
  let variant: "consolidated" | "standalone" = "consolidated";

  if (!statementsHaveYearColumns(html) || statementColumnsAreStandaloneMarked(html)) {
    try {
      const standaloneHtml = await fetchHtml(t, true);
      if (statementsHaveYearColumns(standaloneHtml)) {
        html = standaloneHtml;
        variant = "standalone";
      }
    } catch {
    }
  }
  const nameM = html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i);
  const info = parseCompanyInfo(html);

  const companyIdM = html.match(/data-company-id="(\d+)"/);

  const sectionTable = (id: string): TableData => {
    const sec = extractSection(html, id);
    if (!sec) return { headers: [], rows: [] };
    const table = sec.match(/<table[^>]*class="data-table[^"]*"[^>]*>[\s\S]*?<\/table>/i);
    return table ? parseTable(table[0]) : { headers: [], rows: [] };
  };

  return {
    ticker: t,
    name: nameM ? cleanText(nameM[1]) : t,
    url: `${BASE}/company/${t}/`,
    variant,
    companyId: companyIdM ? Number(companyIdM[1]) : null,
    about: info.about,
    website: info.website,
    nseCode: info.nse ?? t,
    bseCode: info.bse,
    ratios: parseTopRatios(html),
    quarterly: sectionTable("quarters"),
    profitLoss: sectionTable("profit-loss"),
    balanceSheet: sectionTable("balance-sheet"),
    cashFlow: sectionTable("cash-flow"),
    ratiosTable: sectionTable("ratios"),
    shareholding: parseShareholding(html),
    peers: parsePeers(html),
    documents: parseDocuments(html),
    fetchedAt: new Date().toISOString(),
  };
}

export interface ScreenerSearchHit {
  ticker: string;
  name: string;
  url: string;
}

export interface ParsedShareholdingSnapshot {

  quarterLabel: string;
  promoterPct: number | null;
  fiiPct: number | null;
  diiPct: number | null;

  mutualFundsPct: number | null;
  govtPct: number | null;
  publicPct: number | null;

  pledgePct: number | null;
  shareholdersCount: number | null;
}

export function buildShareholdingSnapshots(series: ShareholdingSeries): ParsedShareholdingSnapshot[] {
  const out: ParsedShareholdingSnapshot[] = [];
  for (let i = 0; i < series.periods.length; i++) {
    out.push({
      quarterLabel: series.periods[i]!.trim(),
      promoterPct: series.promoter[i] ?? null,
      fiiPct: series.fii[i] ?? null,

      diiPct: series.dii[i] ?? null,
      mutualFundsPct: series.mutualFunds?.[i] ?? null,
      govtPct: series.government[i] ?? null,
      publicPct: series.publicPct[i] ?? null,
      pledgePct: series.pledge?.[i] ?? null,
      shareholdersCount: series.shareholdersCount?.[i] ?? null,
    });
  }
  return out;
}

export interface ShareholdingPersistResult {
  ok: boolean;

  written: number;

  updated: number;

  unchanged: number;

  promoterPledgeApplied: number | null;
}

const SH_MONTH_NUM: Record<string, number> = {
  jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6,
  jul: 7, aug: 8, sep: 9, sept: 9, oct: 10, nov: 11, dec: 12,
};

function quarterFy(quarterLabel: string): number | null {
  const m = quarterLabel.trim().match(/^([A-Za-z]{3,4})[\s'’]*(\d{4})$/);
  if (!m) return null;
  const month = SH_MONTH_NUM[m[1]!.toLowerCase()];
  if (!month) return null;
  const year = Number(m[2]);
  return month >= 1 && month <= 3 ? year : year + 1;
}

export async function persistShareholdingSnapshots(
  ticker: string,
  series: ShareholdingSeries,
  sourceUrl: string | null,
): Promise<ShareholdingPersistResult> {
  const out: ShareholdingPersistResult = { ok: true, written: 0, updated: 0, unchanged: 0, promoterPledgeApplied: null };
  const rows = buildShareholdingSnapshots(series);
  if (!rows.length) return out;
  try {
    const { db } = await import("@/lib/db");
    const t = ticker.trim().toUpperCase();
    const existing = await db.shareholdingSnapshot.findMany({ where: { ticker: t } });
    const byKey = new Map(existing.map((r) => [r.quarterLabel, r]));

    for (const q of rows) {
      const prior = byKey.get(q.quarterLabel);
      const data: Record<string, unknown> = {};
      const cells: Array<[keyof ParsedShareholdingSnapshot, number | null]> = [
        ["promoterPct", q.promoterPct],
        ["fiiPct", q.fiiPct],
        ["diiPct", q.diiPct],
        ["mutualFundsPct", q.mutualFundsPct],
        ["govtPct", q.govtPct],
        ["publicPct", q.publicPct],
        ["pledgePct", q.pledgePct],
        ["shareholdersCount", q.shareholdersCount],
      ];
      for (const [field, val] of cells) {
        if (val == null) continue;
        const stored = prior ? (prior[field as keyof typeof prior] as number | null) : null;
        if (stored == null || Math.abs(val - stored) > 0.005) data[field] = val;
      }

      if (!prior) {
        await db.shareholdingSnapshot.upsert({
          where: { ticker_quarterLabel: { ticker: t, quarterLabel: q.quarterLabel } },
          create: {
            ticker: t,
            quarterLabel: q.quarterLabel,
            promoterPct: q.promoterPct,
            fiiPct: q.fiiPct,
            diiPct: q.diiPct,
            mutualFundsPct: q.mutualFundsPct,
            govtPct: q.govtPct,
            publicPct: q.publicPct,
            pledgePct: q.pledgePct,
            shareholdersCount: q.shareholdersCount,
            sourceUrl,
          },
          update: {},
        });
        out.written++;
      } else if (Object.keys(data).length > 0) {
        await db.shareholdingSnapshot.update({ where: { id: prior.id }, data });
        out.updated++;
      } else {
        out.unchanged++;
      }
    }

    const pledged = rows.filter((r) => r.pledgePct != null);
    if (pledged.length) {
      const company = await db.company.findFirst({ where: { ticker: t }, select: { id: true } });
      if (company) {
        for (const r of pledged) {
          const fy = quarterFy(r.quarterLabel);
          if (fy == null) continue;
          await db.financialYear.updateMany({
            where: { companyId: company.id, year: fy, OR: [{ promoterPledge: null }, { promoterPledge: { not: r.pledgePct! } }] },
            data: { promoterPledge: r.pledgePct! },
          });
        }
        out.promoterPledgeApplied = pledged[pledged.length - 1]!.pledgePct ?? null;
      }
    }

    if (out.written || out.updated) {
      console.log(
        `[shareholding] ${t}: ${out.written} written, ${out.updated} updated across ${rows.length} quarters (screener shareholding pattern)`,
      );
    }
  } catch (err) {
    console.warn(
      `[shareholding] persist failed for ${ticker} (non-fatal):`,
      (err as Error).message?.slice(0, 120),
    );
    return { ...out, ok: false };
  }
  return out;
}

export function parseSchedulesPayload(
  json: Record<string, Record<string, number | string | null>>,
): ScheduleSeries[] {
  const out: ScheduleSeries[] = [];
  for (const [label, cols] of Object.entries(json)) {
    if (!label || typeof cols !== "object" || cols === null) continue;
    const values = new Map<string, number>();
    for (const [col, raw] of Object.entries(cols)) {

      if (!/^[A-Za-z]{3}[\s-]*\d{4}(?:\s*\(\s*[A-Za-z0-9]{1,4}\s*\))?\s*$/.test(col)) continue;
      if (typeof raw === "number") {
        if (Number.isFinite(raw)) values.set(col, raw);
        continue;
      }
      if (typeof raw !== "string") continue;
      const t = raw.replace(/[₹,%]/g, "").replace(/,/g, "").trim();
      if (!t || t === "-" || t === "–" || t === "—") continue;
      const neg = /^\(.*\)$/.test(t);
      const body = neg ? t.slice(1, -1) : t;
      const n = Number(body);
      if (!Number.isFinite(n)) continue;
      values.set(col, neg ? -n : n);
    }
    if (values.size) out.push({ label, values });
  }
  return out;
}

const SCHEDULE_SPECS = [
  { key: "expenses", parent: "Expenses", section: "profit-loss" },
  { key: "otherIncome", parent: "Other Income", section: "profit-loss" },
  { key: "fixedAssets", parent: "Fixed Assets", section: "balance-sheet" },
  { key: "otherAssets", parent: "Other Assets", section: "balance-sheet" },
  { key: "otherLiabilities", parent: "Other Liabilities", section: "balance-sheet" },
  { key: "borrowings", parent: "Borrowings", section: "balance-sheet" },
] as const;

const SCHEDULE_GAP_MS = 300;

export interface GetScreenerSchedulesOpts {
  ticker: string;
  companyId: number;

  standalone?: boolean;
}

export async function getScreenerSchedules(
  opts: GetScreenerSchedulesOpts,
): Promise<ScreenerSchedules | null> {
  const { ticker, companyId, standalone = false } = opts;
  if (!Number.isInteger(companyId) || companyId <= 0) return null;
  const t = ticker.trim().toUpperCase().replace(/\.(NS|BO)$/i, "");

  const referer = `${BASE}/company/${encodeURIComponent(t)}/${standalone ? "" : "consolidated/"}`;
  await warmupCookies();
  const headers: Record<string, string> = {
    "User-Agent": UA,
    Accept: "application/json, text/javascript, */*; q=0.01",
    "Accept-Language": "en-US,en;q=0.9",
    Referer: referer,
    "X-Requested-With": "XMLHttpRequest",
    "Sec-Fetch-Dest": "empty",
    "Sec-Fetch-Mode": "cors",
    "Sec-Fetch-Site": "same-origin",
    ...(cookieJar.size ? { Cookie: cookieHeader() } : {}),
  };

  const out: ScreenerSchedules = {
    ticker: t,
    companyId,
    expenses: [],
    otherIncome: [],
    fixedAssets: [],
    otherAssets: [],
    otherLiabilities: [],
    borrowings: [],
    notes: [],
    fetchedAt: new Date().toISOString(),
  };
  let served = 0;
  for (let i = 0; i < SCHEDULE_SPECS.length; i++) {
    if (i > 0) await new Promise((r) => setTimeout(r, SCHEDULE_GAP_MS));
    const spec = SCHEDULE_SPECS[i];

    const url =
      `${BASE}/api/company/${companyId}/schedules/?parent=${encodeURIComponent(spec.parent)}` +
      `&section=${spec.section}` +
      (standalone ? "" : "&consolidated=");

    try {
      const res = await httpFetch(url, { redirect: "follow", timeoutMs: 15_000, headers });
      if (res.status === 403 || res.status === 429) {
        throw new ScreenerRateLimitedError(`HTTP ${res.status} from screener.in schedules API`);
      }
      if (!res.ok) {
        out.notes.push(`${spec.parent} schedule unavailable (HTTP ${res.status})`);
        continue;
      }
      const json = JSON.parse(await readBodyBounded(res, 15_000)) as Record<string, Record<string, number | string | null>>;
      const rows = parseSchedulesPayload(json);
      out[spec.key] = rows;
      if (rows.length) served++;
    } catch (e) {
      if (e instanceof ScreenerRateLimitedError) throw e;

      out.notes.push(
        `${spec.parent} schedule failed (${e instanceof Error ? e.message.slice(0, 80) : "error"})`,
      );
    }
  }
  if (served === 0) return null;
  return out;
}

export async function searchScreener(query: string, limit = 10): Promise<ScreenerSearchHit[]> {
  const q = query.trim();
  if (!q) return [];
  try {

    const res = await httpFetch(`${BASE}/api/company/search/?q=${encodeURIComponent(q)}`, {
      redirect: "follow",
      timeoutMs: 10_000,
      headers: { "User-Agent": UA, Accept: "application/json", Referer: "https://screener.in/" },
    });

    if (res.status === 403 || res.status === 429) {
      throw new ScreenerRateLimitedError(`HTTP ${res.status} from screener.in search`);
    }
    if (res.status >= 500) {
      throw new ScreenerRateLimitedError(`HTTP ${res.status} from screener.in search (transient server error)`);
    }
    if (!res.ok) return [];
    const json = JSON.parse(await readBodyBounded(res, 10_000)) as { id: number; name: string; url: string }[];
    return (Array.isArray(json) ? json : [])
      .map((h) => ({ ticker: h.url.split("/company/")[1]?.split("/")[0] ?? "", name: h.name, url: BASE + h.url }))
      .filter((h) => h.ticker)
      .slice(0, limit);
  } catch (e) {
    if (e instanceof ScreenerRateLimitedError) throw e;
    if (e instanceof TypeError || (e as { name?: string } | null)?.name === "AbortError") {
      throw new ScreenerNetworkError(e instanceof Error ? e.message : "connection failed");
    }
    return [];
  }
}
