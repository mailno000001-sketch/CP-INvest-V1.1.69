import { cached } from "./cache";
import { httpFetch, logFetchFailure, readBodyBounded } from "./http";

const BROWSER_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/133.0.0.0 Safari/537.36";

const MF_TTL_MS = 12 * 3600_000;

const INDEX_TTL_MS = 24 * 3600_000;
const MF_TIMEOUT_MS = 15_000;

const MAX_ET_AMC_PAGES = 200;

const MAX_PLAN_CANDIDATES = 4;

const TICKERTAPE_SITEMAP = "https://www.tickertape.in/sitemaps/mutualfunds/sitemap.xml";
const ET_BASE = "https://economictimes.indiatimes.com";
const ET_AMC_DIRECTORY = `${ET_BASE}/amc/mutual_funds_search`;
const PAISABAZAAR_BASE = "https://www.paisabazaar.com";
const PAISABAZAAR_SITEMAP = `${PAISABAZAAR_BASE}/wp-sitemap-posts-mf_fund_page-1.xml`;
const ADVISORKHOJ_BASE = "https://www.advisorkhoj.com";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export interface SourcedHolding {
  stockName: string;
  weightPct: number;

  tickerHint: string | null;
}

export interface SourcedFundFacts {
  sourceId: string;
  schemeName: string | null;
  aumCr: number | null;
  expenseRatioPct: number | null;
  portfolioTurnoverPct: number | null;
  return1yPct: number | null;
  return3yCagrPct: number | null;
  return5yCagrPct: number | null;
  returnSiP5yXirrPct: number | null;
  riskLevel: string | null;
  fundManager: string | null;
  inceptionDateKey: string | null;
  holdings: SourcedHolding[];
  portfolioDateKey: string | null;
  sourceUrl: string;

  benchmarkName?: string | null;
}

export interface SchemeHit {

  title: string;

  url: string;

  code: string | null;
}

const numOrNull = (v: unknown, min: number, max: number): number | null => {
  const n = typeof v === "number" ? v : typeof v === "string" && v.trim() !== "" ? Number(v) : NaN;
  return Number.isFinite(n) && n >= min && n <= max ? n : null;
};

const strOrNull = (v: unknown, max = 160): string | null =>
  typeof v === "string" && v.trim().length >= 2 ? v.trim().slice(0, max) : null;

const RISK_LEVELS = new Set(["Low", "Moderately Low", "Moderate", "Moderately High", "High", "Very High"]);

export function parseRiskLevelLabel(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  let t = raw.trim();
  t = t.replace(/\.(png|jpe?g|gif|svg)\s*$/i, "");
  t = t.replace(/[_-]+/g, " ");
  t = t.replace(/\s*riskometer\s*$/i, "").replace(/\s*risk\s*$/i, "").trim();
  t = t.replace(/\s+/g, " ");
  return RISK_LEVELS.has(t) ? t : null;
}

export function parseFundLaunchDate(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const t = raw.trim();
  let m = t.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (m) return `${m[1]}-${m[2].padStart(2, "0")}-${m[3].padStart(2, "0")}`;
  m = t.match(/^(\d{1,2})[-/ ]([A-Za-z]{3,9})[-/ ](\d{4})$/);
  if (m) {
    const months: Record<string, number> = {
      jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, sept: 9, oct: 10, nov: 11, dec: 12,
    };
    const mon = months[m[2].toLowerCase().slice(0, 4)] ?? months[m[2].toLowerCase().slice(0, 3)];
    if (mon) return `${m[3]}-${String(mon).padStart(2, "0")}-${String(Number(m[1])).padStart(2, "0")}`;
  }
  m = t.match(/^([A-Za-z]{3,9})\s+(\d{1,2}),?\s+(\d{4})$/);
  if (m) {
    const months: Record<string, number> = {
      jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, sept: 9, oct: 10, nov: 11, dec: 12,
    };
    const mon = months[m[1].toLowerCase().slice(0, 4)] ?? months[m[1].toLowerCase().slice(0, 3)];
    if (mon) return `${m[3]}-${String(mon).padStart(2, "0")}-${String(Number(m[2])).padStart(2, "0")}`;
  }
  m = t.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})$/);

  if (m && Number(m[2]) >= 1 && Number(m[2]) <= 12 && Number(m[1]) >= 1 && Number(m[1]) <= 31) {
    return `${m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}`;
  }
  const year = t.match(/\b(19[89]\d|20[0-2]\d)\b/);
  if (year) return `${year[1]}-01-01`;
  return null;
}

function titleTokens(name: string): string[] {
  return name.toLowerCase().replace(/[^a-z0-9\s]/g, " ").split(/\s+/).filter(Boolean);
}

export function fundTitleOverlap(fundName: string, title: string): number {
  const a = titleTokens(fundName);
  const b = titleTokens(title);
  if (a.length === 0 || b.length === 0) return 0;
  const setB = new Set(b);
  let hit = 0;
  for (const t of a) if (setB.has(t)) hit++;
  const coverage = hit / a.length;
  const lengthPenalty = Math.abs(a.length - b.length) / Math.max(a.length, b.length);
  return Math.max(0, coverage - 0.5 * lengthPenalty);
}

export function pickSchemeHit<T extends { title: string; code?: string | null }>(
  hits: T[],
  amfiCode: string | null,
  fundName: string,
  codeOf?: (h: T) => string | null,
): T | null {
  const codeOfHit = codeOf ?? ((h: T) => h.code ?? null);
  if (amfiCode != null && amfiCode.trim() !== "") {
    const exact = hits.find((h) => {
      const c = codeOfHit(h);
      return c != null && c.trim() === amfiCode.trim();
    });
    if (exact) return exact;
  }
  let best: { hit: T; score: number } | null = null;
  for (const h of hits) {
    const score = fundTitleOverlap(fundName, h.title);
    if (score >= 0.55 && (best == null || score > best.score)) best = { hit: h, score };
  }
  return best?.hit ?? null;
}

export function buildHoldings(rows: Array<{ stockName: unknown; weightPct: unknown; tickerHint?: unknown }>): SourcedHolding[] {
  const out: SourcedHolding[] = [];
  for (const r of rows) {
    const name = typeof r.stockName === "string" ? r.stockName.trim() : "";
    if (name.length < 2 || name.length > 120) continue;
    const w = numOrNull(r.weightPct, 0.000001, 100);
    if (w == null) continue;
    const ticker = strOrNull(r.tickerHint, 24);
    out.push({ stockName: name, weightPct: w, tickerHint: ticker != null ? ticker.toUpperCase() : null });
  }
  out.sort((a, b) => b.weightPct - a.weightPct);

  return out;
}

function epochToDateKey(v: unknown): string | null {
  const n = numOrNull(v, 0, 4.2e12);
  if (n == null) return null;
  const ms = n > 1e11 ? n : n * 1000;
  const d = new Date(ms);
  if (Number.isNaN(d.getTime())) return null;
  return d.toISOString().slice(0, 10);
}

function ddmmyyyyToDateKey(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const m = raw.trim().match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/);
  if (!m) return null;
  const dd = Number(m[1]);
  const mm = Number(m[2]);
  if (dd < 1 || dd > 31 || mm < 1 || mm > 12) return null;
  return `${m[3]}-${String(mm).padStart(2, "0")}-${String(dd).padStart(2, "0")}`;
}

function htmlToText(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&rsaquo;/gi, ">")
    .replace(/&rsquo;/gi, "'")
    .replace(/\s+/g, " ")
    .trim();
}

function servesAnything(f: SourcedFundFacts): boolean {
  return (
    f.holdings.length > 0 ||
    f.aumCr != null ||
    f.expenseRatioPct != null ||
    f.portfolioTurnoverPct != null ||
    f.return1yPct != null ||
    f.return3yCagrPct != null ||
    f.return5yCagrPct != null ||
    f.returnSiP5yXirrPct != null ||
    f.riskLevel != null ||
    f.fundManager != null ||
    f.inceptionDateKey != null
  );
}

export function servedFieldsOf(facts: SourcedFundFacts): string[] {
  const out: string[] = [];
  if (facts.aumCr != null) out.push("aumCr");
  if (facts.expenseRatioPct != null) out.push("expenseRatioPct");
  if (facts.portfolioTurnoverPct != null) out.push("portfolioTurnoverPct");
  if (facts.return1yPct != null) out.push("return1yPct");
  if (facts.return3yCagrPct != null) out.push("return3yCagrPct");
  if (facts.return5yCagrPct != null) out.push("return5yCagrPct");
  if (facts.returnSiP5yXirrPct != null) out.push("returnSiP5yXirrPct");
  if (facts.riskLevel != null) out.push("riskLevel");
  if (facts.fundManager != null) out.push("fundManager");
  if (facts.inceptionDateKey != null) out.push("inceptionDateKey");
  if (facts.holdings.length > 0) out.push("holdings");
  return out;
}

export async function mfFetch(url: string, accept: "json" | "html"): Promise<Response | null> {
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      const res = await httpFetch(url, {
        timeoutMs: MF_TIMEOUT_MS,
        headers: {
          "User-Agent": BROWSER_UA,
          Accept: accept === "json" ? "application/json" : "text/html,application/xhtml+xml",
          "Accept-Language": "en-IN,en;q=0.9",
        },
      });
      if (res.ok) return res;
      if (res.status >= 500 && attempt === 1) {
        await sleep(800);
        continue;
      }
      logFetchFailure(`[mf-sources] ${url.slice(0, 100)} HTTP ${res.status}`, `HTTP ${res.status}`);
      return null;
    } catch (err) {
      if (attempt === 1) {
        await sleep(800);
        continue;
      }
      logFetchFailure(`[mf-sources] ${url.slice(0, 100)} failed`, (err as Error).message);
      return null;
    }
  }
  return null;
}

async function mfPost(url: string, body: Record<string, string>, referer: string): Promise<Response | null> {
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      const res = await httpFetch(url, {
        method: "POST",
        timeoutMs: MF_TIMEOUT_MS,
        headers: {
          "User-Agent": BROWSER_UA,
          "Content-Type": "application/x-www-form-urlencoded",
          Accept: "application/json, text/plain, */*",
          Referer: referer,
        },
        body: new URLSearchParams(body).toString(),
      });
      if (res.ok) return res;
      if (res.status >= 500 && attempt === 1) {
        await sleep(800);
        continue;
      }
      logFetchFailure(`[mf-sources] POST ${url.slice(0, 100)} HTTP ${res.status}`, `HTTP ${res.status}`);
      return null;
    } catch (err) {
      if (attempt === 1) {
        await sleep(800);
        continue;
      }
      logFetchFailure(`[mf-sources] POST ${url.slice(0, 100)} failed`, (err as Error).message);
      return null;
    }
  }
  return null;
}

async function cachedFacts<T extends SourcedFundFacts>(
  key: string,
  loader: () => Promise<T | null>,
): Promise<T | null> {
  try {
    const { value } = await cached<T>(key, MF_TTL_MS, async () => {
      const v = await loader();
      if (v == null) throw new Error(`mf-sources lookup failed for ${key} (not cached — retried next sweep)`);
      return v;
    });
    return value;
  } catch {
    return null;
  }
}

const cacheKey = (prefix: string, amfiCode: string | null, fundName: string): string =>
  `${prefix}:${amfiCode != null && amfiCode.trim() !== "" ? amfiCode.trim() : `name:${fundName.toLowerCase()}`}`;

export function slugToFundTitle(slug: string): string {
  let t = slug.replace(/-M_[A-Z0-9]+$/i, "");
  t = t.replace(/[\s-]*(?:mfd|wp)$/i, "");
  t = t.replace(/(fund|plan|growth|option)(m|w|dd)?-?idcw(-payout)?$/i, "$1");
  t = t.replace(/[\s-]*(idcw|payout|m|w|dd)$/i, "");
  t = t.replace(/[\s-]*(direct|regular)[- ]?(plan|growth|idcw)*$/i, "");
  t = t.replace(/[-_]+/g, " ").replace(/\s+/g, " ").trim();
  return t;
}

function urlToSlug(url: string): string {
  const m = url.match(/\/mutualfunds\/([^/?#]+)/i) ?? url.match(/\/funds\/(\d+)\/([^/?#]+)/i) ?? url.match(/\/mutual-funds\/([^/?#]+)/i);
  if (!m) return "";
  return m.length === 3 ? m[2] : m[1];
}

export interface SitemapCandidate {
  url: string;
  title: string;

  isIdcw: boolean;
}

export function toSitemapCandidates(urls: string[]): SitemapCandidate[] {
  const out: SitemapCandidate[] = [];
  for (const u of urls) {
    if (typeof u !== "string" || u.length < 10) continue;
    const slug = urlToSlug(u);
    if (slug.length < 4) continue;
    const isIdcw = /idcw/i.test(u);
    out.push({ url: u, title: slugToFundTitle(slug), isIdcw });
  }
  return out;
}

export function pickTickertapeSitemapHit(urls: string[], fundName: string): SitemapCandidate | null {
  const cands = toSitemapCandidates(urls).filter((c) => c.title.length > 2);
  let best: { c: SitemapCandidate; score: number } | null = null;
  for (const c of cands) {
    const score = fundTitleOverlap(fundName, c.title);
    if (score < 0.55) continue;
    if (
      best == null ||
      score > best.score ||
      (score === best.score && !c.isIdcw && best.c.isIdcw)
    ) {
      best = { c, score };
    }
  }
  return best?.c ?? null;
}

function extractNextData(html: string): unknown | null {
  const m = html.match(/<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/);
  if (!m) return null;
  try {
    return JSON.parse(m[1]) as unknown;
  } catch {
    return null;
  }
}

export function parseTickertapeMfPage(html: string, sourceUrl: string): SourcedFundFacts | null {
  if (typeof html !== "string" || html.length < 500) return null;
  const next = extractNextData(html);
  if (next == null) return null;
  const props = (next as { props?: { pageProps?: unknown } })?.props?.pageProps;
  if (props == null || typeof props !== "object") return null;
  const pp = props as Record<string, unknown>;
  const summary = pp.securitySummary != null && typeof pp.securitySummary === "object" ? (pp.securitySummary as Record<string, unknown>) : {};
  const meta = summary.meta != null && typeof summary.meta === "object" ? (summary.meta as Record<string, unknown>) : {};
  const faq = pp.mfPageFaq != null && typeof pp.mfPageFaq === "object" ? (pp.mfPageFaq as Record<string, unknown>) : {};
  const ratios = faq.ratios != null && typeof faq.ratios === "object" ? (faq.ratios as Record<string, unknown>) : {};
  const holdingsGraph =
    pp.holdingsGraph != null && typeof pp.holdingsGraph === "object" ? (pp.holdingsGraph as Record<string, unknown>) : {};

  const returnsMap: Record<string, number> = {};
  if (Array.isArray(faq.returns)) {
    for (const r of faq.returns) {
      if (r == null || typeof r !== "object") continue;
      const rr = r as Record<string, unknown>;
      const key = strOrNull(rr.duration, 8);
      const val = numOrNull(rr.value, -95, 500);
      if (key != null && val != null) returnsMap[key.replace(/[^0-9y]/g, "")] = val;
    }
  }

  const equityRows: Array<{ stockName: unknown; weightPct: unknown; tickerHint: unknown }> = [];
  if (Array.isArray(holdingsGraph.currentAllocation)) {
    for (const r of holdingsGraph.currentAllocation) {
      if (r == null || typeof r !== "object") continue;
      const row = r as Record<string, unknown>;
      const type = typeof row.type === "string" ? row.type.trim().toLowerCase() : "";
      const rating = typeof row.rating === "string" ? row.rating.trim().toLowerCase() : "";
      if (type !== "equity" || rating !== "equity") continue;
      equityRows.push({ stockName: row.title, weightPct: row.latest, tickerHint: row.ticker });
    }
  }

  let portfolioDateKey: string | null = null;
  if (Array.isArray(holdingsGraph.assetAllocationHistory) && holdingsGraph.assetAllocationHistory.length > 0) {
    const last = holdingsGraph.assetAllocationHistory[holdingsGraph.assetAllocationHistory.length - 1];
    if (last != null && typeof last === "object") {
      portfolioDateKey = epochToDateKey((last as Record<string, unknown>).date);
    }
  }

  const managers = Array.isArray(pp.fundManagers)
    ? (pp.fundManagers as Array<Record<string, unknown>>)
        .map((fm) => strOrNull(fm.name, 80))
        .filter((n): n is string => n != null)
    : [];

  const faqLaunch = strOrNull(faq.launchDate, 40);
  const facts: SourcedFundFacts = {
    sourceId: "tickertape-mf",
    schemeName: strOrNull(meta.name) ?? strOrNull(meta.fullName),
    aumCr: numOrNull(ratios.aum, 1, 10_000_000),
    expenseRatioPct: numOrNull(ratios.expRatio, 0.01, 5),
    portfolioTurnoverPct: null,
    return1yPct: numOrNull(ratios.ret1y, -95, 500) ?? (returnsMap["1y"] != null ? returnsMap["1y"] : null),
    return3yCagrPct: returnsMap["3y"] != null ? returnsMap["3y"] : null,
    return5yCagrPct: returnsMap["5y"] != null ? returnsMap["5y"] : null,
    returnSiP5yXirrPct: null,
    riskLevel: parseRiskLevelLabel(meta.riskClassification),
    fundManager: managers.length > 0 ? managers.join(", ").slice(0, 160) : null,
    inceptionDateKey: parseFundLaunchDate(faqLaunch) ?? epochToDateKey(meta.inceptionDate),
    holdings: buildHoldings(equityRows),
    portfolioDateKey,
    sourceUrl,
  };
  return servesAnything(facts) ? facts : null;
}

async function loadTickertapeSitemap(): Promise<string[]> {
  const { value } = await cached<string[]>("tt-mf:sitemap", INDEX_TTL_MS, async () => {
    const res = await mfFetch(TICKERTAPE_SITEMAP, "html");
    if (!res) throw new Error("tickertape sitemap unreachable");
    const xml = await readBodyBounded(res, 15_000);
    const urls = [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1].trim()).filter((u) => u.length > 10);
    if (urls.length < 100) throw new Error(`tickertape sitemap too small: ${urls.length}`);
    return urls;
  });
  return value;
}

export async function getTickertapeMfFacts(amfiCode: string | null, fundName: string): Promise<SourcedFundFacts | null> {
  const name = fundName.trim();
  if (name.length < 3) return null;
  return cachedFacts(cacheKey("tt-mf", amfiCode, name), async () => {
    let urls: string[];
    try {
      urls = await loadTickertapeSitemap();
    } catch {
      return null;
    }
    const hit = pickTickertapeSitemapHit(urls, name);
    if (hit == null) return null;

    const tried: string[] = [];
    const res = await mfFetch(hit.url, "html");
    tried.push(hit.url);
    if (res) {
      const html = await readBodyBounded(res, 15_000);
      const facts = parseTickertapeMfPage(html, hit.url);
      if (facts != null) {
        const plan = facts.schemeName?.toLowerCase() ?? "";
        const directOk = !/regular/.test(plan);
        if (directOk) return facts;

        const alt = pickTickertapeSitemapHit(
          urls.filter((u) => !tried.includes(u) && slugToFundTitle(urlToSlug(u)) === hit.title),
          name,
        );
        if (alt != null && tried.length < MAX_PLAN_CANDIDATES) {
          tried.push(alt.url);
          const res2 = await mfFetch(alt.url, "html");
          if (res2) {
            const facts2 = parseTickertapeMfPage(await readBodyBounded(res2, 15_000), alt.url);
            if (facts2 != null && !/regular/.test(facts2.schemeName?.toLowerCase() ?? "")) return facts2;
          }
        }
        return facts;
      }
    }
    return null;
  });
}

export function parseEtAmcDirectory(html: string): Array<{ name: string; url: string }> {
  if (typeof html !== "string") return [];
  const out: Array<{ name: string; url: string }> = [];
  for (const m of html.matchAll(/<a[^>]+href="([^"]*amcid-\d+\.cms)"[^>]*>(?:<[^>]+>)*\s*<h3[^>]*>([^<]{2,80})<\/h3>/gi)) {
    const url = m[1].startsWith("http") ? m[1] : `${ET_BASE}${m[1].startsWith("/") ? "" : "/"}${m[1]}`;
    const name = m[2].replace(/&amp;/g, "&").trim();
    if (name.length >= 3) out.push({ name, url });
  }
  return out;
}

export function parseEtAmcFundList(html: string): Array<{ name: string; url: string }> {
  if (typeof html !== "string") return [];
  const out: Array<{ name: string; url: string }> = [];
  for (const m of html.matchAll(/<a[^>]+href="([^"]*mffactsheet\/schemeid-\d+\.cms)"[^>]*>([^<]{3,140})<\/a>/gi)) {
    const url = m[1].startsWith("http") ? m[1] : `${ET_BASE}${m[1].startsWith("/") ? "" : "/"}${m[1]}`;
    const name = m[2].replace(/&amp;/g, "&").trim();
    if (name.length >= 3) out.push({ name, url });
  }
  return out;
}

function etSchemeTitle(name: string): string {
  return name
    .replace(/\s*-\s*(direct|regular)\s*(-)?\s*(growth|idcw( monthly)?|payout)?\s*$/i, "")
    .replace(/\s*-\s*(growth|idcw( monthly)?)\s*$/i, "")
    .replace(/\s*\(.*?\)\s*$/, "")
    .trim();
}

export function pickEtSchemeHit(schemes: Array<{ name: string; url: string }>, fundName: string): { name: string; url: string } | null {
  let best: { s: { name: string; url: string }; score: number; pref: number } | null = null;
  for (const s of schemes) {
    const score = fundTitleOverlap(fundName, etSchemeTitle(s.name));
    if (score < 0.55) continue;

    const slug = s.url.toLowerCase();
    const pref = /direct-growth/.test(slug) ? 2 : /direct/.test(slug) ? 1 : 0;
    if (best == null || score > best.score || (score === best.score && pref > best.pref)) {
      best = { s, score, pref };
    }
  }
  return best?.s ?? null;
}

function etSchemeIdFromUrl(url: string): string | null {
  const m = url.match(/schemeid-(\d+)\.cms/i);
  return m ? m[1] : null;
}

export function parseEtMoneyFactsheet(html: string, sourceUrl: string): SourcedFundFacts | null {
  if (typeof html !== "string" || html.length < 500) return null;
  const titleMatch =
    html.match(/<title>([^<]{6,200})<\/title>/i)?.[1] ?? "";
  const schemeName = titleMatch.split(" - ")[0].replace(/\s*\(\s*₹\s*[\d.,]+\s*\)\s*$/i, "").trim() || null;
  const text = htmlToText(html);

  const aum = text.match(/Assets\s+under\s+Management\s+worth\s+of\s+Rs\.?\s*([\d,.]+)\s*(?:crore|Cr)\s*(?:as\s+on\s+([A-Za-z]{3,9}\s+\d{1,2},\s*\d{4}))?/i);
  const aumAsOn = aum?.[2] ?? null;
  const er = text.match(/expense\s+ratio\s+of\s+the\s+fund\s+is\s*([\d.]+)%/i);
  const launch = text.match(/Launch\s+Date\s*:?\s*([A-Za-z]{3,9}\s+\d{1,2},\s*\d{4})/i);
  const risk = text.match(/Riskometer\s*(Very High|High|Moderately High|Moderate|Moderately Low|Low)/i);

  const holdings: Array<{ stockName: unknown; weightPct: unknown; tickerHint: unknown }> = [];
  const idx = html.indexOf("Top Stock Holdings");
  if (idx >= 0) {
    const seg = html.slice(idx, idx + 6000);
    const table = seg.match(/<table[^>]*>[\s\S]*?<\/table>/i)?.[0] ?? "";
    for (const rowHtml of table.matchAll(/<tr>(?:(?!<\/tr>)[\s\S])*<\/tr>/gi)) {
      const cells = [...rowHtml[0].matchAll(/<td[^>]*>([\s\S]*?)<\/td>/gi)].map((c) => c[1]);
      if (cells.length < 3) continue;
      const name = htmlToText(cells[0]);
      const weight = cells[2].replace(/[^0-9.-]/g, "");
      if (name.length < 2) continue;
      holdings.push({ stockName: name, weightPct: weight, tickerHint: null });
    }
  }

  const facts: SourcedFundFacts = {
    sourceId: "et-money",
    schemeName: strOrNull(schemeName),
    aumCr: aum ? numOrNull(aum[1].replace(/,/g, ""), 1, 10_000_000) : null,
    expenseRatioPct: er ? numOrNull(er[1], 0.01, 5) : null,
    portfolioTurnoverPct: null,
    return1yPct: null,
    return3yCagrPct: null,
    return5yCagrPct: null,
    returnSiP5yXirrPct: null,
    riskLevel: parseRiskLevelLabel(risk?.[1] ?? null),
    fundManager: null,
    inceptionDateKey: parseFundLaunchDate(launch?.[1] ?? null),
    holdings: buildHoldings(holdings),
    portfolioDateKey: parseFundLaunchDate(aumAsOn) ? parseFundLaunchDate(aumAsOn)!.slice(0, 10) : null,
    sourceUrl,
  };
  return servesAnything(facts) ? facts : null;
}

export function parseEtTrailingReturnsWidget(html: string): { return1yPct: number | null; return3yCagrPct: number | null; return5yCagrPct: number | null } | null {
  if (typeof html !== "string") return null;
  const text = htmlToText(html);
  const m = text.match(/Annualized\s+Returns\s*((?:-?[\d.]+\s*){6})/i) ?? text.match(/Annualised\s+Returns\s*((?:-?[\d.]+\s*){6})/i);
  if (!m) return null;
  const vals = m[1].trim().split(/\s+/).map(Number);
  if (vals.length < 6 || vals.some((v) => !Number.isFinite(v))) return null;
  return {
    return1yPct: numOrNull(vals[3], -95, 500),
    return3yCagrPct: numOrNull(vals[4], -95, 200),
    return5yCagrPct: numOrNull(vals[5], -95, 200),
  };
}

export function parseEtFundManagerWidget(html: string): string | null {
  if (typeof html !== "string") return null;
  const text = htmlToText(html);
  const names: string[] = [];
  for (const m of text.matchAll(/(?:^|\s)(?:[A-Z]\.\s?[A-Z]\.?)\s+([A-Z][A-Za-z.]+(?:\s+[A-Z][A-Za-z.]+)*)\s+Since\s+\w+\s+\d{4}/g)) {
    const name = m[1].trim();
    if (name.length >= 3 && !names.includes(name)) names.push(name);
  }
  return names.length > 0 ? names.join(", ").slice(0, 160) : null;
}

async function loadEtSchemeIndex(): Promise<Array<{ name: string; url: string }>> {
  const { value } = await cached<Array<{ name: string; url: string }>>("et-mf:index", INDEX_TTL_MS, async () => {
    const dirRes = await mfFetch(ET_AMC_DIRECTORY, "html");
    if (!dirRes) throw new Error("ET AMC directory unreachable");
    const amcs = parseEtAmcDirectory(await readBodyBounded(dirRes, 15_000));
    if (amcs.length === 0) throw new Error("ET AMC directory parsed empty");
    const all: Array<{ name: string; url: string }> = [];
    for (const amc of amcs.slice(0, MAX_ET_AMC_PAGES)) {
      const res = await mfFetch(amc.url, "html");
      if (!res) continue;
      all.push(...parseEtAmcFundList(await readBodyBounded(res, 15_000)));
    }
    if (all.length < 100) throw new Error(`ET scheme index too small: ${all.length}`);
    return all;
  });
  return value;
}

export async function getEtMoneyFundFacts(amfiCode: string | null, fundName: string): Promise<SourcedFundFacts | null> {
  const name = fundName.trim();
  if (name.length < 3) return null;
  return cachedFacts(cacheKey("et-mf", amfiCode, name), async () => {
    let schemes: Array<{ name: string; url: string }>;
    try {
      schemes = await loadEtSchemeIndex();
    } catch {
      return null;
    }
    const hit = pickEtSchemeHit(schemes, name);
    if (hit == null) return null;
    const pageRes = await mfFetch(hit.url, "html");
    if (!pageRes) return null;
    const facts = parseEtMoneyFactsheet(await readBodyBounded(pageRes, 15_000), hit.url);
    if (facts == null) return null;

    const schemeId = etSchemeIdFromUrl(hit.url);
    if (schemeId != null) {
      const trRes = await mfFetch(`${ET_BASE}/mf_trailing_returns.cms?schemeid=${schemeId}&seoname=plan`, "html");
      if (trRes) {
        const tr = parseEtTrailingReturnsWidget(await readBodyBounded(trRes, 15_000));
        if (tr != null) {
          facts.return1yPct = tr.return1yPct;
          facts.return3yCagrPct = tr.return3yCagrPct;
          facts.return5yCagrPct = tr.return5yCagrPct;
        }
      }
      const fmRes = await mfFetch(`${ET_BASE}/mf_fund_manager.cms?schemeid=${schemeId}`, "html");
      if (fmRes) facts.fundManager = parseEtFundManagerWidget(await readBodyBounded(fmRes, 15_000));
    }
    return facts;
  });
}

export function pickAdvisorkhojScheme(names: string[], fundName: string): string | null {
  let best: { name: string; score: number; pref: number } | null = null;
  for (const raw of names) {
    if (typeof raw !== "string" || raw.length < 4) continue;
    const base = raw
      .replace(/\s*-\s*(direct|regular)\s*(plan)?\s*-\s*(growth|idcw( monthly)?|payout)?\s*$/i, "")
      .replace(/\s*-\s*(growth|idcw( monthly)?)\s*$/i, "")
      .trim();
    const score = fundTitleOverlap(fundName, base);
    if (score < 0.55) continue;
    const pref = /direct/i.test(raw) && /growth/i.test(raw) ? 2 : /direct/i.test(raw) ? 1 : 0;
    if (best == null || score > best.score || (score === best.score && pref > best.pref)) best = { name: raw, score, pref };
  }
  return best?.name ?? null;
}

function advisorkhojSlug(schemeName: string): string {
  return schemeName
    .trim()
    .replace(/\s*-\s*/g, "-")
    .replace(/\s+/g, "-");
}

export function parseAdvisorkhojFundPage(html: string, sourceUrl: string): SourcedFundFacts | null {
  if (typeof html !== "string" || html.length < 500) return null;
  const title = html.match(/<h1[^>]*>([^<]{4,140})<\/h1>/i)?.[1]?.trim() ?? null;
  const text = htmlToText(html);

  const launch = text.match(/Launch\s+Date\s*:?\s*(\d{1,2}[-/]\d{1,2}[-/]\d{4})/i);
  const ter = text.match(/TER\s*:?\s*([\d.]+)%/i);
  const aum = text.match(/Total\s+Assets\s*:?\s*(?:Rs\.?\s*)?([\d,.]+)\s*(?:Cr|crore)/i);
  const riskImg = html.match(/Riskometer-([A-Za-z-]+)\.png/i)?.[1] ?? null;

  const ret1y = html.match(/scheme_1yr_returns\s*=\s*['"](-?[\d.]+)['"]/)?.[1];
  const ret3y = html.match(/scheme_3yr_returns\s*=\s*['"](-?[\d.]+)['"]/)?.[1];
  const ret5y = html.match(/scheme_5yr_returns\s*=\s*['"](-?[\d.]+)['"]/)?.[1];

  const facts: SourcedFundFacts = {
    sourceId: "advisorkhoj",
    schemeName: strOrNull(title),
    aumCr: aum ? numOrNull(aum[1].replace(/,/g, ""), 1, 10_000_000) : null,
    expenseRatioPct: ter ? numOrNull(ter[1], 0.01, 5) : null,
    portfolioTurnoverPct: null,
    return1yPct: ret1y ? numOrNull(ret1y, -95, 500) : null,
    return3yCagrPct: ret3y ? numOrNull(ret3y, -95, 200) : null,
    return5yCagrPct: ret5y ? numOrNull(ret5y, -95, 200) : null,
    returnSiP5yXirrPct: null,
    riskLevel: parseRiskLevelLabel(riskImg),
    fundManager: null,
    inceptionDateKey: parseFundLaunchDate(launch?.[1] ?? null),
    holdings: [],
    portfolioDateKey: null,
    sourceUrl,
  };
  return servesAnything(facts) ? facts : null;
}

export function parseAdvisorkhojPortfolioJson(json: unknown, sourceUrl: string): SourcedFundFacts | null {
  if (json == null || typeof json !== "object") return null;
  const root = json as Record<string, unknown>;
  const wrap = root.schemePortfolioAnalysisResponse != null && typeof root.schemePortfolioAnalysisResponse === "object"
    ? (root.schemePortfolioAnalysisResponse as Record<string, unknown>)
    : root;
  const list = Array.isArray(wrap.schemePortfolioList) ? (wrap.schemePortfolioList as Array<Record<string, unknown>>) : [];
  if (list.length === 0) return null;

  const first = list[0];
  const equityRows: Array<{ stockName: unknown; weightPct: unknown; tickerHint: unknown }> = [];
  for (const row of list) {
    const assetClass = typeof row.asset_class === "string" ? row.asset_class.trim().toLowerCase() : "";
    const assetSubclass = typeof row.asset_subclass === "string" ? row.asset_subclass.trim().toLowerCase() : "";
    const instrument = typeof row.instrument === "string" ? row.instrument : "";
    if (assetClass !== "equity" || (assetSubclass !== "equity" && assetSubclass !== "")) continue;
    if (/fut/i.test(instrument)) continue;
    equityRows.push({ stockName: row.issuer_name ?? row.instrument, weightPct: row.holdings, tickerHint: null });
  }

  const facts: SourcedFundFacts = {
    sourceId: "advisorkhoj",
    schemeName: strOrNull(first.scheme_name),
    aumCr: null,
    expenseRatioPct: null,
    portfolioTurnoverPct: null,
    return1yPct: null,
    return3yCagrPct: null,
    return5yCagrPct: null,
    returnSiP5yXirrPct: null,
    riskLevel: null,
    fundManager: null,
    inceptionDateKey: null,
    holdings: buildHoldings(equityRows),
    portfolioDateKey: ddmmyyyyToDateKey(first.portfolio_date),
    sourceUrl,
  };
  if (!servesAnything(facts)) return null;

  (facts as SourcedFundFacts & { __schemeCode?: string | null }).__schemeCode =
    strOrNull(first.scheme_code, 20);
  return facts;
}

export async function getAdvisorkhojFundFacts(amfiCode: string | null, fundName: string): Promise<SourcedFundFacts | null> {
  const name = fundName.trim();
  if (name.length < 3) return null;
  return cachedFacts(cacheKey("ak-mf", amfiCode, name), async () => {

    const suggestRes = await mfPost(
      `${ADVISORKHOJ_BASE}/mutual-funds-research/autoSuggestAllMfSchemesInSchemeDetailsPage`,
      { query: name },
      `${ADVISORKHOJ_BASE}/mutual-funds-research`,
    );
    if (!suggestRes) return null;
    let names: string[] = [];
    try {
      const parsed = JSON.parse(await readBodyBounded(suggestRes, 15_000)) as unknown;
      if (Array.isArray(parsed)) names = parsed.filter((n): n is string => typeof n === "string");
    } catch {
      return null;
    }
    const scheme = pickAdvisorkhojScheme(names, name);
    if (scheme == null) return null;

    const pageUrl = `${ADVISORKHOJ_BASE}/mutual-funds-research/${advisorkhojSlug(scheme)}`;

    const pageRes = await mfFetch(pageUrl, "html");
    let pageFacts: SourcedFundFacts | null = null;
    if (pageRes) pageFacts = parseAdvisorkhojFundPage(await readBodyBounded(pageRes, 15_000), pageUrl);

    const portfolioRes = await mfPost(
      `${ADVISORKHOJ_BASE}/mutual-funds-research/getPortfolioAnalysis`,
      { scheme_amfi: advisorkhojSlug(scheme) },
      pageUrl,
    );
    let portfolioFacts: SourcedFundFacts | null = null;
    if (portfolioRes) {
      try {
        portfolioFacts = parseAdvisorkhojPortfolioJson(JSON.parse(await readBodyBounded(portfolioRes, 15_000)) as unknown, pageUrl);
      } catch {
        portfolioFacts = null;
      }
    }

    if (pageFacts == null && portfolioFacts == null) return null;

    const respCode = (portfolioFacts as (SourcedFundFacts & { __schemeCode?: string | null }) | null)?.__schemeCode ?? null;
    if (portfolioFacts != null && amfiCode != null && respCode != null && respCode !== amfiCode.trim()) {
      const respName = portfolioFacts.schemeName ?? "";
      const base = respName.replace(/\s*-\s*(direct|regular)\s*(plan)?\s*-\s*(growth|idcw)?\s*$/i, "").trim();
      if (fundTitleOverlap(name, base) < 0.55) return null;
    }
    if (portfolioFacts != null) delete (portfolioFacts as SourcedFundFacts & { __schemeCode?: string | null }).__schemeCode;

    const base = pageFacts ?? portfolioFacts!;
    const fill = portfolioFacts ?? pageFacts!;
    const merged: SourcedFundFacts = {
      sourceId: "advisorkhoj",
      schemeName: base.schemeName ?? fill.schemeName ?? scheme,
      aumCr: base.aumCr ?? fill.aumCr,
      expenseRatioPct: base.expenseRatioPct ?? fill.expenseRatioPct,
      portfolioTurnoverPct: base.portfolioTurnoverPct ?? fill.portfolioTurnoverPct,
      return1yPct: base.return1yPct ?? fill.return1yPct,
      return3yCagrPct: base.return3yCagrPct ?? fill.return3yCagrPct,
      return5yCagrPct: base.return5yCagrPct ?? fill.return5yCagrPct,
      returnSiP5yXirrPct: base.returnSiP5yXirrPct ?? fill.returnSiP5yXirrPct,
      riskLevel: base.riskLevel ?? fill.riskLevel,
      fundManager: base.fundManager ?? fill.fundManager,
      inceptionDateKey: base.inceptionDateKey ?? fill.inceptionDateKey,
      holdings: fill.holdings.length > 0 ? fill.holdings : base.holdings,
      portfolioDateKey: fill.portfolioDateKey ?? base.portfolioDateKey,
      sourceUrl: pageUrl,
    };
    return servesAnything(merged) ? merged : null;
  });
}

const PB_NOISE_TOKENS = new Set(["fund", "plan", "growth", "regular", "direct", "idcw", "option", "scheme"]);

function stripNoiseTokens(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter((t) => t.length > 0 && !PB_NOISE_TOKENS.has(t))
    .join(" ");
}

export function paisabazaarOverlap(fundName: string, title: string): number {
  const a = stripNoiseTokens(fundName);
  const b = stripNoiseTokens(title);
  if (a.length === 0 || b.length === 0) return 0;
  return fundTitleOverlap(a, b);
}

export function parsePaisabazaarFundPage(html: string, sourceUrl: string): SourcedFundFacts | null {
  if (typeof html !== "string" || html.length < 500) return null;
  const text = html
    .replace(/\\"/g, '"')
    .replace(/\\u([0-9a-fA-F]{4})/g, (_m, h) => String.fromCharCode(parseInt(h, 16)));
  const fundName = text.match(/"fundName":"([^"]{3,160})"/)?.[1] ?? null;
  const aumRaw = text.match(/"aum":"(\d+(?:\.\d+)?)"/)?.[1] ?? null;
  const inception = text.match(/"inceptionDate":"(\d{4}-\d{2}-\d{2})"/)?.[1] ?? null;
  const riskRaw = text.match(/"riskLevel":"(Very High|High|Moderately High|Moderate|Moderately Low|Low)(?: Risk)?"/)?.[1] ?? null;
  const er = text.match(/expense ratio\s*([\d.]+)%/i)?.[1] ?? null;
  const managers = [...text.matchAll(/"managerName":"([A-Za-z .,]{3,80})"/g)]
    .map((m) => m[1].replace(/\s+/g, " ").trim())
    .filter((n) => n.length > 2);
  const holdings: Array<{ stockName: unknown; weightPct: unknown; tickerHint: unknown }> = [];
  for (const m of text.matchAll(/"name":"([^"]{3,80})","sector":"[^"]*","value":"[^"]*","weighting":"([\d.]+)%"/g)) {
    holdings.push({ stockName: m[1], weightPct: m[2], tickerHint: null });
  }
  const facts: SourcedFundFacts = {
    sourceId: "paisabazaar-mf",
    schemeName: strOrNull(fundName),
    aumCr: aumRaw != null ? numOrNull(Number(aumRaw) / 1e7, 1, 10_000_000) : null,
    expenseRatioPct: er != null ? numOrNull(er, 0.01, 5) : null,
    portfolioTurnoverPct: null,
    return1yPct: null,
    return3yCagrPct: null,
    return5yCagrPct: null,
    returnSiP5yXirrPct: null,
    riskLevel: parseRiskLevelLabel(riskRaw),
    fundManager: managers.length > 0 ? [...new Set(managers)].slice(0, 3).join(", ").slice(0, 160) : null,
    inceptionDateKey: inception,
    holdings: buildHoldings(holdings),
    portfolioDateKey: null,
    sourceUrl,
  };
  return servesAnything(facts) ? facts : null;
}

export function pickPaisabazaarSitemapHit(urls: string[], fundName: string): SitemapCandidate | null {
  const cands = toSitemapCandidates(urls).filter((c) => c.title.length > 2);
  let best: { c: SitemapCandidate; score: number; pref: number } | null = null;
  for (const c of cands) {
    const score = paisabazaarOverlap(fundName, c.title);
    if (score < 0.85) continue;
    const pref = /direct/i.test(c.url) ? 1 : 0;
    if (best == null || score > best.score || (score === best.score && pref > best.pref)) best = { c, score, pref };
  }
  return best?.c ?? null;
}

async function loadPaisabazaarSitemap(): Promise<string[]> {
  const { value } = await cached<string[]>("pb-mf:sitemap", INDEX_TTL_MS, async () => {
    let xml = "";
    try {
      const res = await httpFetch(PAISABAZAAR_SITEMAP, {
        timeoutMs: MF_TIMEOUT_MS,
        headers: {
          "User-Agent": BROWSER_UA,
          Accept: "text/html,application/xml",
          "Accept-Language": "en-IN,en;q=0.9",
        },
      });
      xml = await readBodyBounded(res, 15_000);
    } catch {
      throw new Error("paisabazaar fund sitemap unreachable");
    }
    const slugs = [...xml.matchAll(/mf_fund_page=([^<&\s"]+)/g)]
      .map((m) => m[1].trim())
      .filter((s) => s.length > 4);
    if (slugs.length < 200) throw new Error(`paisabazaar fund sitemap too small: ${slugs.length}`);
    return slugs.map((s) => `${PAISABAZAAR_BASE}/mutual-funds/${s}/`);
  });
  return value;
}

export async function getPaisabazaarFundFacts(amfiCode: string | null, fundName: string): Promise<SourcedFundFacts | null> {
  const name = fundName.trim();
  if (name.length < 3) return null;
  return cachedFacts(cacheKey("pb-mf", amfiCode, name), async () => {
    let urls: string[];
    try {
      urls = await loadPaisabazaarSitemap();
    } catch {
      return null;
    }
    const hit = pickPaisabazaarSitemapHit(urls, name);
    if (hit == null) return null;
    const res = await mfFetch(hit.url, "html");
    if (!res) return null;
    return parsePaisabazaarFundPage(await readBodyBounded(res, 15_000), hit.url);
  });
}

export const MF_STRUCTURED_ADAPTERS: Array<{
  sourceId: string;
  fetch: (amfiCode: string | null, fundName: string) => Promise<SourcedFundFacts | null>;
}> = [
  { sourceId: "tickertape-mf", fetch: getTickertapeMfFacts },
  { sourceId: "et-money", fetch: getEtMoneyFundFacts },
  { sourceId: "advisorkhoj", fetch: getAdvisorkhojFundFacts },
  { sourceId: "paisabazaar-mf", fetch: getPaisabazaarFundFacts },
];
