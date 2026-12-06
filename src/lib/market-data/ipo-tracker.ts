import { aiClient, sdkWebSearch, type SearchHit } from "@/lib/ai/universal";
import { logFetchFailure } from "./http";
import { Prisma, type IpoEvent } from "@prisma/client";
import { db } from "@/lib/db";
import { autoFetchEnabled, continuousSweepCoordinatorAlive } from "@/lib/auto-fetch-control";
import { bootGraceRemainingMs, bootDeferNote, BOOT_STAGGER_MS } from "@/lib/boot-grace";
import { istDateKey } from "@/lib/engine/order-tracking";
import { parseFeedDateMs, tryBseAnnouncements, type ExchangeAnnouncement } from "@/lib/market-data/exchange-feeds";
import { fetchGoogleNewsQueryItems } from "@/lib/market-data/google-news-rss";
import {
  IPO_PRELISTING_STATUSES,
  IPO_STATUS_LISTED,
  mergeIpoStatus,
  scoreIpo,
  computeIpoStats,
  sortIpoEvents,
  ipoRankList,
  ipoLifecycle,
  type IpoEventLite,
  type IpoScorePillar,
  type IpoLifecycle,
  type IpoStats,
  type IpoSort,
  type SortDir,
} from "@/lib/engine/ipo-tracking";
import { resolveCompanies, normalizeCompanyName, type ResolvedCompany } from "./company-resolver";
import { parseTransactionValueCr } from "./order-tracker";
import { valueAppearsInText } from "@/lib/engine/data-verification";
import { logVerification } from "./verification-service";
import { chunkByPayloadBudget } from "./payload-chunk";

export const IPO_SWEEP_MIN_INTERVAL_MS = 60 * 60_000;
export const SEARCH_GAP_MS = 400;

const LLM_CHUNK_SIZE = 24;
const LLM_PAYLOAD_CAP = 8_000;
const MAX_AGE_DAYS = 31;

export const IPO_WINDOW_DAYS = MAX_AGE_DAYS;

const SWEEP_QUERIES: Array<{ q: string; recencyDays?: number }> = [

  { q: 'site:chittorgarh.com IPO subscription' },
  { q: 'IPO grey market premium GMP India today', recencyDays: 3 },

  { q: '"IPO opens" subscription India NSE', recencyDays: 10 },
  { q: 'mainboard IPO subscription final day India', recencyDays: 7 },
  { q: 'SME IPO opens subscription NSE India', recencyDays: 14 },
  { q: '"IPO listing" gain NSE India stock', recencyDays: 10 },
  { q: '"IPO allotment" date India NSE BSE', recencyDays: 14 },

  { q: '"upcoming IPO" NSE BSE India mainboard' },
  { q: '"IPO to list" NSE BSE listing date', recencyDays: 14 },
];

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function zai() {
  return aiClient();
}

const webSearch = (query: string, num = 8, recencyDays?: number): Promise<SearchHit[]> =>
  sdkWebSearch(query, num, recencyDays, { tag: "[ipo-sweep]", propagateNotConfigured: false });

const IPO_GOOGLE_NEWS_QUERY = "India IPO NSE BSE";

export interface DeterministicIpoLegs {
  hits: SearchHit[];
  bse: "unreachable" | "rows";
  bseFilings: number;
  googleNews: "unreachable" | "rows";
  googleNewsItems: number;
  note: string;
}

export function bseAnnouncementToIpoCandidate(a: ExchangeAnnouncement): SearchHit {
  const ms = parseFeedDateMs(a.date ?? "");
  return {
    url: a.url ?? "",
    name: a.title.slice(0, 200),
    snippet: (a.category ?? "").slice(0, 300),
    host_name: "bseindia.com",
    date: ms != null ? new Date(ms).toISOString() : "",
  };
}

export async function deterministicIpoCandidateLegs(): Promise<DeterministicIpoLegs> {
  const hits: SearchHit[] = [];
  let bse: DeterministicIpoLegs["bse"] = "unreachable";
  let bseFilings = 0;
  let googleNews: DeterministicIpoLegs["googleNews"] = "unreachable";
  let googleNewsItems = 0;

  try {
    const feed = await tryBseAnnouncements(12_000);
    if (feed != null) {
      bse = "rows";
      bseFilings = feed.length;
      for (const a of feed) {
        const text = `${a.title} ${a.category ?? ""}`;
        if (!looksLikeIpoText(text)) continue;
        hits.push(bseAnnouncementToIpoCandidate(a));
      }
    }
  } catch {
    bse = "unreachable";
  }

  try {
    const outcome = await fetchGoogleNewsQueryItems(IPO_GOOGLE_NEWS_QUERY, 20);
    if (outcome.ok) {
      googleNews = "rows";
      googleNewsItems = outcome.items.length;
      for (const it of outcome.items) {
        if (!looksLikeIpoText(it.title)) continue;
        hits.push({
          url: it.link ?? "",
          name: it.title.slice(0, 200),
          snippet: "",
          host_name: it.source ?? "news.google.com",
          date: it.pubDateKey ?? "",
        });
      }
    }
  } catch {
    googleNews = "unreachable";
  }

  const parts: string[] = [];
  parts.push(
    bse === "rows"
      ? `BSE announcements feed (deterministic, zero-AI): ${bseFilings} filing(s) → ${hits.filter((h) => h.host_name === "bseindia.com").length} IPO-classified`
      : "BSE announcements feed unreachable (Akamai-blocked from datacenter IPs — the desktop build fetches it directly)",
  );
  parts.push(
    googleNews === "rows"
      ? `Google News RSS query lane (keyless, zero-AI): ${googleNewsItems} item(s) → ${hits.filter((h) => h.host_name !== "bseindia.com").length} IPO-classified`
      : "Google News RSS query lane unreachable",
  );

  return { hits, bse, bseFilings, googleNews, googleNewsItems, note: parts.join(" · ") };
}

const IPO_WORD = /\b(IPO|initial public offer(?:ing)?|public issue)\b/i;

function looksLikeIpoText(text: string): boolean {
  if (!text) return false;
  return IPO_WORD.test(text);
}

const IPO_NOISE_PREFIX =
  /^(?:ipo|mainboard|sme|upcoming|new|today'?s?|market)\s+(?:ipo\s+)?(?:news|update|alert|watch|calendar|list)s?\s*[:\-–—]\s*/i;

const JUNK_IPO_SUBJECTS = new Set([
  "ipo", "mainboard", "sme", "upcoming", "new", "india", "nse", "bse",
  "company", "stock", "share", "issue", "public", "offer",
]);

function cleanIpoSubject(subject: string): string | null {
  const s = subject
    .replace(/^[\s\-–—:,."']+/g, "")
    .replace(/^(?:the|a|an)\s+/i, "")
    .replace(/'s\b/gi, "")
    .replace(/\s*\(.*?\)\s*/g, " ")
    .replace(/[,;:.\-–—]+$/g, "")
    .replace(/\b(ltd\.?|limited|pvt\.?|private)\b\.?$/i, "")
    .replace(/\s+/g, " ")
    .trim();
  if (s.length < 2 || s.length > 80) return null;
  if (!/[A-Za-z]/.test(s)) return null;
  if (JUNK_IPO_SUBJECTS.has(s.toLowerCase())) return null;
  return s;
}

function extractIpoCompany(title: string): string | null {
  if (!title) return null;
  const t = title.replace(IPO_NOISE_PREFIX, "").trim();

  const lead = t.match(/^([A-Z0-9][A-Za-z0-9&.\-']+(?:\s+[A-Z0-9][A-Za-z0-9&.\-']+){0,5})\s+'?s?\s*IPO\b/);
  if (lead) {
    const name = cleanIpoSubject(lead[1]);
    if (name) return name;
  }

  const of = t.match(/\bIPO\s+of\s+([A-Z0-9][A-Za-z0-9&.\-']+(?:\s+[A-Z0-9][A-Za-z0-9&.\-']+){0,5})\b/);
  if (of) {
    const name = cleanIpoSubject(of[1]);
    if (name) return name;
  }

  const drhp = t.match(/^([A-Z0-9][A-Za-z0-9&.\-']+(?:\s+[A-Z0-9][A-Za-z0-9&.\-']+){0,5})\s+(?:files?|filed|drhp|public\s+issue)\b/i);
  if (drhp) {
    const name = cleanIpoSubject(drhp[1]);
    if (name) return name;
  }
  return null;
}

const MONTHS: Record<string, number> = {
  jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6,
  jul: 7, aug: 8, sep: 9, sept: 9, oct: 10, nov: 11, dec: 12,
};
const MONTH_RE = "jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec";
const DAY_MONTH_YEAR_RE = new RegExp(`\\b(\\d{1,2})\\s+(${MONTH_RE})[a-z]*\\.?,?\\s+(\\d{4})?\\b`, "i");
const MONTH_DAY_YEAR_RE = new RegExp(`\\b(${MONTH_RE})[a-z]*\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?\\s*,?\\s*(\\d{4})?\\b`, "i");
const ISO_DATE_RE = /\b(\d{4})-(\d{2})-(\d{2})\b/;

interface DateToken {
  key: string;

  context: string;
}

function extractDateTokens(text: string, hitYear: number): DateToken[] {
  const out: DateToken[] = [];
  const push = (y: number, m: number, d: number, idx: number, matched: string) => {
    if (m < 1 || m > 12 || d < 1 || d > 31) return;
    if (y < 2015 || y > 2035) return;
    const key = `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
    out.push({ key, context: text.slice(Math.max(0, idx - 40), idx + matched.length + 40) });
  };
  let m: RegExpExecArray | null;
  const iso = new RegExp(ISO_DATE_RE.source, "g");
  while ((m = iso.exec(text)) !== null) {
    push(Number(m[1]), Number(m[2]), Number(m[3]), m.index, m[0]);
  }
  const dmy = new RegExp(DAY_MONTH_YEAR_RE.source, "g");
  while ((m = dmy.exec(text)) !== null) {
    push(m[3] ? Number(m[3]) : hitYear, MONTHS[m[2].toLowerCase()] ?? 0, Number(m[1]), m.index, m[0]);
  }
  const mdy = new RegExp(MONTH_DAY_YEAR_RE.source, "g");
  while ((m = mdy.exec(text)) !== null) {
    push(m[3] ? Number(m[3]) : hitYear, MONTHS[m[1].toLowerCase()] ?? 0, Number(m[2]), m.index, m[0]);
  }
  return out;
}

const num = (v: unknown): number | null =>
  typeof v === "number" && Number.isFinite(v) ? v : null;

function regexExtractIpo(c: { name: string; snippet?: string | null; date?: string | null }): {
  company: string;
  ticker: string | null;
  status: "announced" | "open" | "closed" | "listed" | "withdrawn";
  openDate: string | null;
  closeDate: string | null;
  listingDate: string | null;
  allotmentDate: string | null;
  issueSizeCr: number | null;
  freshIssueCr: number | null;
  priceBandLow: number | null;
  priceBandHigh: number | null;
  lotSize: number | null;
  subscriptionX: number | null;
  gmpRs: number | null;
  listingGainPct: number | null;
  cutoffPrice: number | null;
  listingClose: number | null;
  exchange: string | null;
  category: string | null;
  notes: string | null;
} | null {
  const text = `${c.name ?? ""} ${c.snippet ?? ""}`;
  if (!looksLikeIpoText(text)) return null;
  const company = extractIpoCompany(c.name ?? "") ?? extractIpoCompany(c.snippet ?? "");
  if (!company) return null;

  const hitYear = c.date ? new Date(c.date).getUTCFullYear() : new Date().getUTCFullYear();
  const safeYear = Number.isFinite(hitYear) ? hitYear : new Date().getUTCFullYear();
  let openDate: string | null = null;
  let closeDate: string | null = null;
  let listingDate: string | null = null;
  let allotmentDate: string | null = null;
  for (const tk of extractDateTokens(text, safeYear)) {
    const ctx = tk.context.toLowerCase();
    if (/\bopens?\b|\bopening\b/.test(ctx) && openDate == null) openDate = tk.key;
    else if (/\bcloses?\b|\bclosing\b|\blast day\b/.test(ctx) && closeDate == null) closeDate = tk.key;
    else if (/\blist(s|ed|ing)?\b|\blisting\b|\bdebut/.test(ctx) && listingDate == null) listingDate = tk.key;
    else if (/allot/.test(ctx) && allotmentDate == null) allotmentDate = tk.key;
  }

  let status: "announced" | "open" | "closed" | "listed" | "withdrawn" = "announced";
  if (/\bwithdraw/i.test(text)) status = "withdrawn";
  else if (/\b(listed|lists|listing gain|listing day)\b/i.test(text)) status = "listed";
  else if (allotmentDate != null || /\ballotment\b/i.test(text)) status = "closed";
  else if (openDate != null && /\bopens?\b/i.test(text)) status = "open";

  const sub = text.match(/(?:subscrib\w*|subscription)[^.\d]{0,25}([\d,]+(?:\.\d+)?)\s*(?:times|X|x)\b/i);
  const gmp = text.match(/\bGMP\b[^.\d₹]{0,15}(?:is|of|:)?\s*₹?\s*(\d+(?:\.\d+)?)/i);
  const gain = text.match(/(?:listing|listed|listing-day)[^.\d%]{0,30}(?:gain|gain of|pop|at)?[^.\d%]{0,15}([+-]?\d+(?:\.\d+)?)\s*%/i);
  const fresh = text.match(/fresh\s+(?:issue|capital|portion)[^₹\d]{0,20}₹?\s*([\d,]+(?:\.\d+)?)\s*(?:crore|cr)\b/i);
  const cutoff = text.match(/cutoff[^₹\d]{0,20}₹?\s*([\d,]+(?:\.\d+)?)/i);
  const lot = text.match(/(?:lot\s+size|one\s+lot|market\s+lot)[^.\d]{0,15}(\d{1,6})\s*(?:shares?)?/i);
  const ticker = text.match(/\b(?:lists?|listing)\s+(?:as|on)\s+([A-Z][A-Z0-9&-]{1,14})\b/);
  let band: { low: number; high: number } | null = null;
  const bandA = text.match(/(?:price\s*band|band)[^₹\d]{0,12}₹?\s*([\d,]+(?:\.\d+)?)\s*[-–—~\s]*to\s*[₹]?\s*([\d,]+(?:\.\d+)?)/i);
  const bandB = text.match(/₹\s*([\d,]+(?:\.\d+)?)\s*[-–—]\s*([\d,]+(?:\.\d+)?)[^.]{0,35}band/i);
  const b = bandA ?? bandB;
  if (b) {
    const low = Number(b[1].replace(/,/g, ""));
    const high = Number(b[2].replace(/,/g, ""));
    if (low > 0 && high >= low) band = { low, high };
  }
  const exchange =
    /\bNSE\b/i.test(text) && /\bBSE\b/i.test(text) ? "NSE+BSE" : /\bNSE\b/i.test(text) ? "NSE" : /\bBSE\b/i.test(text) ? "BSE" : null;
  const category = /\bSME\b/i.test(text) ? "sme" : /\bmain\s?board\b/i.test(text) ? "mainboard" : null;

  return {
    company,
    ticker: ticker ? ticker[1] : null,
    status,
    openDate,
    closeDate,
    listingDate,
    allotmentDate,
    issueSizeCr: parseTransactionValueCr(text),
    freshIssueCr: fresh ? num(Number(fresh[1].replace(/,/g, ""))) : null,
    priceBandLow: band ? band.low : null,
    priceBandHigh: band ? band.high : null,
    lotSize: lot ? Math.round(Number(lot[1])) : null,
    subscriptionX: sub ? num(Number(sub[1].replace(/,/g, ""))) : null,
    gmpRs: gmp ? num(Number(gmp[1])) : null,
    listingGainPct: gain ? num(Number(gain[1])) : null,
    cutoffPrice: cutoff ? num(Number(cutoff[1].replace(/,/g, ""))) : null,
    listingClose: null,
    exchange,
    category,
    notes: (c.snippet ?? "").slice(0, 200) || null,
  };
}

const STATUS_VALUES: ReadonlySet<string> = new Set(["announced", "open", "closed", "listed", "withdrawn"]);
const TICKER_RE = /^[A-Z0-9&-]{2,15}$/;

interface ExtractedIpo {
  idx: number;
  company: string;
  ticker: string | null;
  status: "announced" | "open" | "closed" | "listed" | "withdrawn";
  openDate: string | null;
  closeDate: string | null;
  listingDate: string | null;
  allotmentDate: string | null;
  issueSizeCr: number | null;
  freshIssueCr: number | null;
  priceBandLow: number | null;
  priceBandHigh: number | null;
  lotSize: number | null;
  subscriptionX: number | null;
  gmpRs: number | null;
  listingGainPct: number | null;
  cutoffPrice: number | null;
  listingClose: number | null;
  exchange: string | null;
  category: string | null;
  notes: string | null;
}

const ISO_KEY_OK = (v: unknown): v is string => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v);

function numOrNull(v: unknown, min: number, max: number): number | null {
  if (typeof v !== "number" || !Number.isFinite(v)) return null;
  return v >= min && v <= max ? v : null;
}

async function llmExtract(candidates: Array<{ name: string; snippet: string }>): Promise<ExtractedIpo[] | null> {
  if (candidates.length === 0) return null;
  const payload = JSON.stringify(
    candidates.map((c, i) => ({ idx: i, title: (c.name ?? "").slice(0, 200), snippet: (c.snippet ?? "")?.slice(0, 200) })),
  );

  try {
    const client = await zai();
    const completion = await client.chat.completions.create({
      messages: [
        {
          role: "system",
          content:
            "You extract IPO facts from Indian stock-market news headlines and exchange announcements. " +
            "Use ONLY the provided text — never invent companies, tickers, numbers or dates. Respond with STRICT JSON only, no markdown fences.",
        },
        {
          role: "user",
          content:
            `Items (JSON):\n${payload}\n\n` +
            "For EACH item that reports an IPO (initial public offer — mainboard or SME) of a company, return one object:\n" +
            '{"idx": <item idx>, "company": "<company name as written>", "ticker": "<exchange symbol if stated, else null>", ' +
            '"status": "announced"|"open"|"closed"|"listed"|"withdrawn", ' +
            '"openDate": "YYYY-MM-DD"|null, "closeDate": "YYYY-MM-DD"|null, "listingDate": "YYYY-MM-DD"|null, "allotmentDate": "YYYY-MM-DD"|null, ' +
            '"issueSizeCr": <total issue size in ₹ crore or null>, "freshIssueCr": <fresh issue portion ₹ crore or null>, ' +
            '"priceBandLow": <₹ per share or null>, "priceBandHigh": <₹ per share or null>, "lotSize": <shares per lot or null>, ' +
            '"subscriptionX": <total subscription in times, e.g. 34.2, or null>, "gmpRs": <grey market premium ₹ per share or null>, ' +
            '"listingGainPct": <listing day gain % vs issue price or null>, "cutoffPrice": <final issue price after price discovery or null>, ' +
            '"listingClose": <listing-day close price ₹ or null>, ' +
            '"exchange": "NSE"|"BSE"|null, "category": "mainboard"|"sme"|null, "notes": "<short context from the item, ≤200 chars>"}\n' +
            "Rules: ONLY stated facts — NEVER guess; every unknown field is null; dates as ISO YYYY-MM-DD when stated, else null; " +
            "amounts: \"₹1,200 crore\" → 1200; \"million\" → value*0.1; \"bn\" → value*100; USD → null; " +
            "company MUST be the specific company name as written — NEVER a generic description, NEVER the exchange; if the item does not name the company, skip the item entirely; " +
            "status: announced = filed/planned/DRHP; open = subscription open; closed = subscription closed/allotment; listed = listing happened or listing-day results; withdrawn = called off. " +
            "Skip items that are NOT about an IPO. Output: a JSON array, possibly empty.",
        },
      ],
      temperature: 0.1,
      thinking: { type: "disabled" },
    });
    const raw = completion.choices[0]?.message?.content ?? "";
    const arrMatch = raw.match(/\[[\s\S]*\]/);
    if (!arrMatch) return null;
    const parsed = JSON.parse(arrMatch[0]) as Array<Record<string, unknown>>;

    const valid = parsed.filter(
      (x) =>
        x &&
        Number.isInteger(x.idx) &&
        (x.idx as number) >= 0 &&
        (x.idx as number) < candidates.length &&
        typeof x.company === "string" &&
        cleanIpoSubject(x.company) != null,
    );
    return valid.map((x) => {
      const tickerRaw = typeof x.ticker === "string" ? x.ticker.trim().toUpperCase() : "";
      const exchangeRaw = typeof x.exchange === "string" ? x.exchange.trim().toUpperCase() : "";
      const categoryRaw = typeof x.category === "string" ? x.category.trim().toLowerCase() : "";
      return {
        idx: x.idx as number,
        company: cleanIpoSubject(x.company as string) as string,
        ticker: TICKER_RE.test(tickerRaw) ? tickerRaw : null,
        status: (STATUS_VALUES.has(x.status as string) ? x.status : "announced") as ExtractedIpo["status"],
        openDate: ISO_KEY_OK(x.openDate) ? x.openDate : null,
        closeDate: ISO_KEY_OK(x.closeDate) ? x.closeDate : null,
        listingDate: ISO_KEY_OK(x.listingDate) ? x.listingDate : null,
        allotmentDate: ISO_KEY_OK(x.allotmentDate) ? x.allotmentDate : null,
        issueSizeCr: numOrNull(x.issueSizeCr, 1, 500_000),
        freshIssueCr: numOrNull(x.freshIssueCr, 0, 500_000),
        priceBandLow: numOrNull(x.priceBandLow, 1, 100_000),
        priceBandHigh: numOrNull(x.priceBandHigh, 1, 100_000),
        lotSize: numOrNull(x.lotSize, 1, 100_000),
        subscriptionX: numOrNull(x.subscriptionX, 0.01, 10_000),
        gmpRs: numOrNull(x.gmpRs, -10_000, 10_000),
        listingGainPct: numOrNull(x.listingGainPct, -100, 1_000),
        cutoffPrice: numOrNull(x.cutoffPrice, 1, 100_000),
        listingClose: numOrNull(x.listingClose, 1, 100_000),
        exchange: exchangeRaw === "NSE" || exchangeRaw === "BSE" || exchangeRaw === "NSE+BSE" ? exchangeRaw : null,
        category: categoryRaw === "mainboard" || categoryRaw === "sme" ? categoryRaw : null,
        notes: typeof x.notes === "string" ? x.notes.trim().slice(0, 200) || null : null,
      };
    });
  } catch (err) {
    console.error("[ipo-sweep] LLM extraction failed:", (err as Error).message?.slice(0, 120));
    return null;
  }
}

function mergeExtracted(base: ExtractedIpo, extra: ExtractedIpo): ExtractedIpo {
  return {
    ...base,
    ticker: base.ticker ?? extra.ticker,
    status: mergeIpoStatus(base.status, extra.status) as ExtractedIpo["status"],
    openDate: base.openDate ?? extra.openDate,
    closeDate: base.closeDate ?? extra.closeDate,
    listingDate: base.listingDate ?? extra.listingDate,
    allotmentDate: base.allotmentDate ?? extra.allotmentDate,
    issueSizeCr: base.issueSizeCr ?? extra.issueSizeCr,
    freshIssueCr: base.freshIssueCr ?? extra.freshIssueCr,
    priceBandLow: base.priceBandLow ?? extra.priceBandLow,
    priceBandHigh: base.priceBandHigh ?? extra.priceBandHigh,
    lotSize: base.lotSize ?? extra.lotSize,
    subscriptionX: base.subscriptionX ?? extra.subscriptionX,
    gmpRs: base.gmpRs ?? extra.gmpRs,
    listingGainPct: base.listingGainPct ?? extra.listingGainPct,
    cutoffPrice: base.cutoffPrice ?? extra.cutoffPrice,
    listingClose: base.listingClose ?? extra.listingClose,
    exchange: base.exchange ?? extra.exchange,
    category: base.category ?? extra.category,
    notes: base.notes ?? extra.notes,
  };
}

function dedupeBatch(items: ExtractedIpo[]): ExtractedIpo[] {
  const byCompany = new Map<string, ExtractedIpo>();
  for (const it of items) {
    const key = normalizeCompanyName(it.company) || it.company.toLowerCase();
    const prev = byCompany.get(key);
    byCompany.set(key, prev ? mergeExtracted(prev, it) : it);
  }
  return [...byCompany.values()];
}

type IpoRow = IpoEvent;

function matchIpoRow(item: ExtractedIpo, rows: IpoRow[]): IpoRow | null {
  const norm = normalizeCompanyName(item.company);
  if (!norm) {

    const exact = rows.find(
      (r) => r.companyName === item.company && item.listingDate != null && r.listingDateKey === item.listingDate,
    );
    return exact ?? null;
  }
  const candidates = rows.filter((r) => {

    if (r.companyName === item.company && item.listingDate != null && r.listingDateKey === item.listingDate) {
      return true;
    }
    if (item.ticker && r.ticker === item.ticker && item.listingDate != null && r.listingDateKey === item.listingDate) {
      return true;
    }
    if (normalizeCompanyName(r.companyName) !== norm) return false;
    if (item.closeDate != null && r.closeDateKey === item.closeDate) return true;
    if (IPO_PRELISTING_STATUSES.includes(r.status)) return true;
    if (r.status === IPO_STATUS_LISTED && item.status === IPO_STATUS_LISTED) return true;
    return item.listingDate != null && r.listingDateKey === item.listingDate;
  });
  if (candidates.length === 0) return null;

  const score = (r: IpoRow): number =>
    (r.companyName === item.company && item.listingDate != null && r.listingDateKey === item.listingDate ? 8 : 0) +
    (item.closeDate != null && r.closeDateKey === item.closeDate ? 4 : 0) +
    (item.ticker != null && r.ticker === item.ticker ? 2 : 0) +
    (IPO_PRELISTING_STATUSES.includes(r.status) ? 1 : 0);
  return candidates.sort(
    (a, b) => score(b) - score(a) || (b.updatedAt?.getTime() ?? 0) - (a.updatedAt?.getTime() ?? 0),
  )[0];
}

function mergedLite(row: IpoRow | null, item: ExtractedIpo, ticker: string | null): IpoEventLite {
  const g = <T>(a: T | null | undefined, b: T | null | undefined): T | null => (a ?? null) ?? (b ?? null);
  return {
    id: row?.id ?? "new",
    companyName: row?.companyName ?? item.company,
    ticker,
    status: row ? mergeIpoStatus(row.status, item.status) : item.status,
    announcedDateKey: row?.announcedDateKey ?? null,
    openDateKey: g(item.openDate, row?.openDateKey),
    closeDateKey: g(item.closeDate, row?.closeDateKey),
    listingDateKey: g(item.listingDate, row?.listingDateKey),
    allotmentDateKey: g(item.allotmentDate, row?.allotmentDateKey),
    issueSizeCr: g(item.issueSizeCr, row?.issueSizeCr),
    freshIssueCr: g(item.freshIssueCr, row?.freshIssueCr),
    priceBandLow: g(item.priceBandLow, row?.priceBandLow),
    priceBandHigh: g(item.priceBandHigh, row?.priceBandHigh),
    lotSize: g(item.lotSize, row?.lotSize),
    subscriptionX: g(item.subscriptionX, row?.subscriptionX),
    gmpRs: g(item.gmpRs, row?.gmpRs),
    listingGainPct: g(item.listingGainPct, row?.listingGainPct),
    cutoffPrice: g(item.cutoffPrice, row?.cutoffPrice),
    listingClose: g(item.listingClose, row?.listingClose),
    ipoScore: row?.ipoScore ?? null,
    category: g(item.category, row?.category),
    sector: row?.sector ?? null,
    exchange: g(item.exchange, row?.exchange),
    notes: g(item.notes, row?.notes),
    source: row?.source ?? "",
    sourceUrl: row?.sourceUrl ?? null,
    deepQueued: row?.deepQueued ?? false,
  };
}

async function queueForDeepResearch(ticker: string, companyName: string, exchange: string | null): Promise<boolean> {
  try {
    await db.researchResult.upsert({
      where: { ticker },
      create: {
        ticker,
        name: companyName.slice(0, 190),
        exchange: exchange ?? "NSE",
        depth: "snapshot",
        status: "ok",
        verdict: "New IPO listing — deep research queued",
        needsDeepRefresh: true,
        lastCheckedAt: new Date(),
      },
      update: { needsDeepRefresh: true },
    });
    try {
      const { ensureAutoImportScheduler } = await import("./live-import");
      ensureAutoImportScheduler();
    } catch (e) {
      console.warn("[ipo-sweep] auto-import pilot not armed (master pass will pick it up):", (e as Error).message?.slice(0, 80));
    }
    return true;
  } catch (e) {
    console.error("[ipo-sweep] deep-research queue failed:", (e as Error).message?.slice(0, 120));
    return false;
  }
}

function announcementTitle(companyName: string, status: string): string {
  const c = companyName.slice(0, 180);
  switch (status) {
    case "open":
      return `IPO opens · ${c}`;
    case "closed":
      return `IPO subscription closes · ${c}`;
    case "listed":
      return `IPO lists · ${c}`;
    case "withdrawn":
      return `IPO withdrawn · ${c}`;
    default:
      return `IPO announced · ${c}`;
  }
}

function announcementDateKey(m: IpoEventLite, nowMs: number): string {
  const stage =
    m.status === "listed" ? m.listingDateKey :
    m.status === "open" ? m.openDateKey :
    m.status === "closed" ? m.closeDateKey :
    m.status === "withdrawn" ? null : m.announcedDateKey;
  return stage ?? m.listingDateKey ?? m.closeDateKey ?? m.openDateKey ?? m.announcedDateKey ?? istDateKey(nowMs);
}

function announcementSnippet(m: IpoEventLite): string {
  const bits: string[] = [];
  if (m.issueSizeCr != null) bits.push(`issue ₹${m.issueSizeCr.toLocaleString("en-IN")} cr`);
  if (m.freshIssueCr != null) bits.push(`fresh ₹${m.freshIssueCr.toLocaleString("en-IN")} cr`);
  if (m.priceBandLow != null && m.priceBandHigh != null) bits.push(`band ₹${m.priceBandLow}-${m.priceBandHigh}`);
  if (m.lotSize != null) bits.push(`lot ${m.lotSize}`);
  if (m.subscriptionX != null) bits.push(`sub ${m.subscriptionX}X`);
  if (m.gmpRs != null) bits.push(`GMP ₹${m.gmpRs}`);
  if (m.listingGainPct != null) bits.push(`listing ${m.listingGainPct}%`);
  if (m.listingDateKey != null) bits.push(`lists ${m.listingDateKey}`);
  if (m.openDateKey != null) bits.push(`opens ${m.openDateKey}`);
  if (m.closeDateKey != null) bits.push(`closes ${m.closeDateKey}`);
  if (m.notes) bits.push(m.notes);
  return (bits.length > 0 ? bits.join(" · ") : "IPO event (facts as disclosed in the source)").slice(0, 400);
}

async function mirrorIpoAnnouncement(
  ticker: string,
  companyName: string,
  m: IpoEventLite,
  sourceUrl: string | null,
  rowId: string,
  nowMs: number,
): Promise<boolean> {
  const dateKey = announcementDateKey(m, nowMs);
  const title = announcementTitle(companyName, m.status).slice(0, 240);
  const occurredAt = new Date(Math.min(nowMs, Date.parse(`${dateKey}T06:00:00Z`) || nowMs));
  try {

    await db.announcement.upsert({
      where: { ticker_dateKey_category_title: { ticker, dateKey, category: "ipo", title } },
      create: {
        ticker,
        companyName,
        dateKey,
        occurredAt: Number.isFinite(occurredAt.getTime()) ? occurredAt : new Date(nowMs),
        category: "ipo",
        title,
        snippet: announcementSnippet(m),
        url: sourceUrl ?? null,
        source: "ipo sweep (z-ai web search)",
        sourceRef: rowId,
      },
      update: {
        snippet: announcementSnippet(m),
        url: sourceUrl ?? null,
        sourceRef: rowId,
      },
    });
    return true;
  } catch (e) {
    const msg = (e as Error).message ?? "";
    if (!/unique/i.test(msg)) {
      console.warn("[ipo-sweep] announcement mirror skipped:", msg.slice(0, 80));
    }
    return false;
  }
}

export interface IpoSweepResult {
  ok: boolean;
  searches: number;
  hits: number;
  candidates: number;
  created: number;
  updated: number;

  listedToday: number;

  deepQueued: number;
  announcements: number;
  llm: "used" | "fallback" | "skipped";

  deterministicCandidates: number;

  deterministicNote: string;
  error?: string;
}

export function getLastIpoSweepMs(): number {
  return sweepGlobal().lastSweepAtMs;
}

export function sweepIpos(options?: { force?: boolean }): Promise<IpoSweepResult> {
  const force = options?.force === true;
  const g = sweepGlobal();
  if (g.sweepInFlight) return g.sweepInFlight;
  if (!force && Date.now() - g.lastSweepAtMs < IPO_SWEEP_MIN_INTERVAL_MS) {
    return Promise.resolve({
      ok: true, searches: 0, hits: 0, candidates: 0, created: 0, updated: 0, listedToday: 0,
      deepQueued: 0, announcements: 0, llm: "skipped", deterministicCandidates: 0, deterministicNote: "",
      error: "rate-limited (swept recently)",
    });
  }
  g.sweepInFlight = (async (): Promise<IpoSweepResult> => {
    const now = Date.now();
    const result: IpoSweepResult = {
      ok: true, searches: 0, hits: 0, candidates: 0, created: 0, updated: 0, listedToday: 0,
      deepQueued: 0, announcements: 0, llm: "fallback", deterministicCandidates: 0, deterministicNote: "",
    };

    try {

      let deterministicHits: SearchHit[] = [];
      try {
        const legs = await deterministicIpoCandidateLegs();
        deterministicHits = legs.hits;
        result.deterministicCandidates = legs.hits.length;
        result.deterministicNote = legs.note;
      } catch {
        result.deterministicNote = "deterministic discovery legs failed (degraded honestly)";
      }
      const allHits: SearchHit[] = [...deterministicHits];

      if (deterministicHits.length === 0) {
        for (const { q, recencyDays } of SWEEP_QUERIES) {
          const hits = await webSearch(q, 8, recencyDays);
          result.searches++;
          allHits.push(...hits);
          await sleep(SEARCH_GAP_MS);
        }
      }
      result.hits = allHits.length;

      const seenUrl = new Set<string>();
      const candidates: Array<SearchHit & { text: string }> = [];
      for (const h of allHits) {
        const key = h.url || `${h.name}|${h.date}`;
        if (!key || seenUrl.has(key)) continue;
        seenUrl.add(key);
        const text = `${h.name} ${h.snippet}`;
        if (!looksLikeIpoText(text)) continue;
        candidates.push({ ...h, text });
      }

      const batch = candidates;
      result.candidates = batch.length;

      const extracted: ExtractedIpo[] = [];
      let start = 0;
      for (const chunk of chunkByPayloadBudget(batch, LLM_PAYLOAD_CAP, LLM_CHUNK_SIZE)) {
        let chunkEx: ExtractedIpo[] | null = await llmExtract(chunk);
        if (chunkEx != null) {
          result.llm = "used";
        } else {
          chunkEx = chunk
            .map((c, idx) => {
              const r = regexExtractIpo({ name: c.name, snippet: c.snippet, date: c.date });
              return r ? ({ ...r, idx } as ExtractedIpo) : null;
            })
            .filter((x): x is ExtractedIpo => x != null);
        }
        extracted.push(...chunkEx.map((e) => ({ ...e, idx: e.idx + start })));
        start += chunk.length;
      }

      const items = dedupeBatch(extracted);

      let resolutions: Map<string, ResolvedCompany | null> = new Map();
      try {
        resolutions = await resolveCompanies(items.map((i) => i.company));
      } catch (e) {
        console.error("[ipo-sweep] name resolution failed:", (e as Error).message?.slice(0, 120));
      }

      const allRows = await db.ipoEvent.findMany({ orderBy: { updatedAt: "desc" } });
      const touched: Array<{ row: IpoRow | null; merged: IpoEventLite; hit: SearchHit | null; resTicker: string | null }> = [];

      const hitDateMs = (hit: SearchHit | null): number => {
        if (hit?.date) {

          const d = parseFeedDateMs(hit.date);
          if (d != null) {
            const ageDays = (now - d) / 86_400_000;
            if (ageDays >= -1 && ageDays <= MAX_AGE_DAYS) return d;
          }
        }
        return now;
      };

      for (const item of items) {
       try {
        const hit = batch[item.idx] ?? null;

        const ipoText = `${hit?.name ?? ""} ${hit?.snippet ?? ""}`;
        const gatedIpoFields: Array<{ field: string; value: number }> = [];
        for (const fld of ["issueSizeCr", "freshIssueCr"] as const) {
          const v = item[fld];
          if (v == null) continue;
          const chk = valueAppearsInText(v, ipoText);
          if (!chk.pass) {
            gatedIpoFields.push({ field: fld, value: v });
            (item as unknown as Record<string, unknown>)[fld] = null;
          }
        }
        if (gatedIpoFields.length > 0) {
          console.warn(`[ipo-sweep] value gate: ${gatedIpoFields.map((g) => `${g.field} ₹${g.value} cr not in text`).join("; ")}`);
          void logVerification({
            entityKind: "ipo",
            entityKey: item.company,
            verdict: "REJECTED",
            field: gatedIpoFields.map((g) => g.field).join(", "),
            reason: `${gatedIpoFields.map((g) => `₹${g.value} crore (${g.field}) does not match any figure written in the source text`).join("; ")} — the value(s) were NOT implemented (event kept, stored value survives)`,
            values: Object.fromEntries(gatedIpoFields.map((g) => [g.field, g.value])),
          });
        }
        const res = resolutions.get(item.company) ?? null;
        const resolvedTicker = res?.ticker ?? null;

        const row = matchIpoRow(item, allRows);
        const ticker = row?.ticker ?? resolvedTicker ?? item.ticker ?? null;
        const m = mergedLite(row, item, ticker);

        if (ipoLifecycle(m, now).status === "LISTED") {
          m.status = IPO_STATUS_LISTED;
        }
        const { score } = scoreIpo(m);

        const wasListed = row != null && row.status === IPO_STATUS_LISTED;
        const isListed = m.status === IPO_STATUS_LISTED;
        const listingBecameKnown = isListed && !wasListed;
        const shouldQueue = isListed && ticker != null && (row == null || !row.deepQueued);
        let queuedOk = false;
        if (shouldQueue) {
          queuedOk = await queueForDeepResearch(ticker as string, m.companyName, m.exchange);
          if (queuedOk) result.deepQueued++;
        }
        if (listingBecameKnown) result.listedToday++;

        if (row == null) {
          const created = await db.ipoEvent.create({
            data: {
              companyName: item.company,
              ticker,
              status: m.status,
              announcedDateKey: item.status === "announced" ? istDateKey(hitDateMs(hit)) : null,
              openDateKey: m.openDateKey,
              closeDateKey: m.closeDateKey,
              listingDateKey: m.listingDateKey,
              allotmentDateKey: m.allotmentDateKey,
              issueSizeCr: m.issueSizeCr,
              freshIssueCr: m.freshIssueCr,
              priceBandLow: m.priceBandLow,
              priceBandHigh: m.priceBandHigh,
              lotSize: m.lotSize,
              subscriptionX: m.subscriptionX,
              gmpRs: m.gmpRs,
              listingGainPct: m.listingGainPct,
              cutoffPrice: m.cutoffPrice,
              listingClose: m.listingClose,
              ipoScore: score,
              category: m.category,
              sector: res?.sector ?? null,
              exchange: m.exchange,
              notes: m.notes,
              source: `z-ai web search (${hit?.host_name || "news"})`,
              sourceUrl: hit?.url || null,
              deepQueued: queuedOk,
              lastSweptAt: new Date(now),
            },
          });
          result.created++;
          allRows.push(created);
          touched.push({ row: created, merged: { ...m, id: created.id, ipoScore: score }, hit, resTicker: resolvedTicker });
        } else {
          const data: Prisma.IpoEventUpdateInput = { lastSweptAt: new Date(now) };
          if (ticker != null && row.ticker !== ticker) data.ticker = ticker;
          if (m.status !== row.status) data.status = m.status;
          if (m.announcedDateKey !== row.announcedDateKey) data.announcedDateKey = m.announcedDateKey;
          if (m.openDateKey !== row.openDateKey) data.openDateKey = m.openDateKey;
          if (m.closeDateKey !== row.closeDateKey) data.closeDateKey = m.closeDateKey;
          if (m.listingDateKey !== row.listingDateKey) data.listingDateKey = m.listingDateKey;
          if (m.allotmentDateKey !== row.allotmentDateKey) data.allotmentDateKey = m.allotmentDateKey;
          if (m.issueSizeCr !== row.issueSizeCr) data.issueSizeCr = m.issueSizeCr;
          if (m.freshIssueCr !== row.freshIssueCr) data.freshIssueCr = m.freshIssueCr;
          if (m.priceBandLow !== row.priceBandLow) data.priceBandLow = m.priceBandLow;
          if (m.priceBandHigh !== row.priceBandHigh) data.priceBandHigh = m.priceBandHigh;
          if (m.lotSize !== row.lotSize) data.lotSize = m.lotSize;
          if (m.subscriptionX !== row.subscriptionX) data.subscriptionX = m.subscriptionX;
          if (m.gmpRs !== row.gmpRs) data.gmpRs = m.gmpRs;
          if (m.listingGainPct !== row.listingGainPct) data.listingGainPct = m.listingGainPct;
          if (m.cutoffPrice !== row.cutoffPrice) data.cutoffPrice = m.cutoffPrice;
          if (m.listingClose !== row.listingClose) data.listingClose = m.listingClose;
          if (score !== row.ipoScore) data.ipoScore = score;
          if (m.category != null && m.category !== row.category) data.category = m.category;
          if (res?.sector != null && res.sector !== row.sector) data.sector = res.sector;
          if (m.exchange != null && m.exchange !== row.exchange) data.exchange = m.exchange;
          if (m.notes != null && m.notes !== row.notes) data.notes = m.notes;
          if (hit?.url && hit.url !== row.sourceUrl) data.sourceUrl = hit.url;
          if (queuedOk && !row.deepQueued) data.deepQueued = true;

          const updated = await db.ipoEvent.update({ where: { id: row.id }, data });
          result.updated++;
          const idx = allRows.findIndex((r) => r.id === row.id);
          if (idx >= 0) allRows[idx] = updated;
          touched.push({ row: updated, merged: { ...m, ipoScore: score }, hit, resTicker: resolvedTicker });
        }
       } catch (e) {
        console.error(
          `[ipo-sweep] upsert failed for ${item.company.slice(0, 50)}:`,
          (e as Error).message?.slice(0, 120),
        );
       }
      }

      for (const t of touched) {
        const annTicker = t.resTicker ?? t.merged.ticker;
        if (annTicker == null) continue;
        const ok = await mirrorIpoAnnouncement(
          annTicker,
          t.merged.companyName,
          t.merged,
          t.hit?.url ?? null,
          t.row?.id ?? "new",
          now,
        );
        if (ok) result.announcements++;
      }

      sweepGlobal().lastSweepAtMs = Date.now();
      console.log(
        `[ipo-sweep] done: ${result.deterministicCandidates} deterministic candidate(s) [${result.deterministicNote}] · ${result.searches} searches · ${result.hits} hits · ${result.candidates} candidates · ${result.created} created · ${result.updated} updated · ${result.listedToday} newly listed · ${result.deepQueued} deep-queued · ${result.announcements} announcements (${result.llm})`,
      );
      return result;
    } catch (e) {
      const msg = (e as Error).message?.slice(0, 160) ?? "ipo sweep failed";
      logFetchFailure("[ipo-sweep] failed", msg);
      sweepGlobal().lastSweepAtMs = now;
      return { ...result, ok: false, error: msg };
    }
  })().finally(() => {
    sweepGlobal().sweepInFlight = null;
  });
  return g.sweepInFlight;
}

export interface IpoQuery {

  status: string | null;
  category: string | null;
  search: string | null;
  ticker: string | null;
  sort: IpoSort;
  dir: SortDir;
  limit: number;
}

export interface IpoRowOut {
  id: string;
  rank: number;
  companyName: string;
  ticker: string | null;
  status: string;
  lifecycle: IpoLifecycle;
  score: number | null;
  pillars: IpoScorePillar[];
  announcedDateKey: string | null;
  openDateKey: string | null;
  closeDateKey: string | null;
  listingDateKey: string | null;
  allotmentDateKey: string | null;
  issueSizeCr: number | null;
  freshIssueCr: number | null;
  priceBandLow: number | null;
  priceBandHigh: number | null;
  lotSize: number | null;
  subscriptionX: number | null;
  gmpRs: number | null;
  listingGainPct: number | null;
  cutoffPrice: number | null;
  listingClose: number | null;
  ipoScore: number | null;
  category: string | null;
  sector: string | null;
  exchange: string | null;
  notes: string | null;
  source: string;
  sourceUrl: string | null;
  deepQueued: boolean;
  lastSweptAt: string | null;
}

const LIFECYCLE_FILTERS: Record<string, string> = {
  upcoming: "UPCOMING",
  open: "OPEN",
  closed: "CLOSED·AWAITING LISTING",
  listed: "LISTED",
  unknown: "UNKNOWN",
};

function rowToLite(r: IpoRow): IpoEventLite {
  return {
    id: r.id,
    companyName: r.companyName,
    ticker: r.ticker ?? null,
    status: r.status,
    announcedDateKey: r.announcedDateKey ?? null,
    openDateKey: r.openDateKey ?? null,
    closeDateKey: r.closeDateKey ?? null,
    listingDateKey: r.listingDateKey ?? null,
    allotmentDateKey: r.allotmentDateKey ?? null,
    issueSizeCr: r.issueSizeCr ?? null,
    freshIssueCr: r.freshIssueCr ?? null,
    priceBandLow: r.priceBandLow ?? null,
    priceBandHigh: r.priceBandHigh ?? null,
    lotSize: r.lotSize ?? null,
    subscriptionX: r.subscriptionX ?? null,
    gmpRs: r.gmpRs ?? null,
    listingGainPct: r.listingGainPct ?? null,
    cutoffPrice: r.cutoffPrice ?? null,
    listingClose: r.listingClose ?? null,
    ipoScore: r.ipoScore ?? null,
    category: r.category ?? null,
    sector: r.sector ?? null,
    exchange: r.exchange ?? null,
    notes: r.notes ?? null,
    source: r.source,
    sourceUrl: r.sourceUrl ?? null,
    deepQueued: r.deepQueued ?? false,
  };
}

const IPO_SWEEP_STALE_MS = 26 * 3600_000;

async function loadAllIpoRows(): Promise<IpoRow[]> {
  return db.ipoEvent.findMany({ orderBy: [{ listingDateKey: "desc" }, { updatedAt: "desc" }], take: 2000 });
}

function lastSweepIso(rows: IpoRow[]): string | null {
  let maxMs: number | null = null;
  for (const r of rows) {
    const ms = Math.max(r.lastSweptAt?.getTime() ?? 0, r.createdAt?.getTime() ?? 0);
    if (Number.isFinite(ms) && (maxMs == null || ms > maxMs)) maxMs = ms;
  }
  return maxMs != null ? new Date(maxMs).toISOString() : null;
}

export async function getIpoState(q: IpoQuery): Promise<{
  rows: IpoRowOut[];
  stats: IpoStats;
  lastSweepAt: string | null;
  sweepStale: boolean;
}> {
  const now = Date.now();
  const all = await loadAllIpoRows();
  const allLite = all.map(rowToLite);

  const stats = computeIpoStats(allLite, now);
  const rankById = new Map(ipoRankList(allLite, now).map((r) => [r.id, r.rank] as const));

  const statusFilter = q.status ? LIFECYCLE_FILTERS[q.status.toLowerCase()] ?? null : null;
  const searchLower = q.search?.toLowerCase() ?? null;
  const categoryFilter = q.category?.toLowerCase() ?? null;
  let filtered = allLite.filter((e) => {
    if (q.ticker && e.ticker !== q.ticker) return false;
    if (categoryFilter && (e.category ?? "unknown") !== categoryFilter) return false;
    if (statusFilter) {
      const lc = ipoLifecycle(e, now);
      if (lc.status !== statusFilter) return false;
    }
    if (searchLower) {
      const hay = `${e.companyName} ${e.notes ?? ""} ${e.ticker ?? ""} ${e.sector ?? ""}`.toLowerCase();
      if (!hay.includes(searchLower)) return false;
    }
    return true;
  });

  filtered = sortIpoEvents(filtered, q.sort, q.dir).slice(0, Math.min(500, Math.max(10, q.limit)));

  const rows: IpoRowOut[] = filtered.map((e) => {
    const row = all.find((r) => r.id === e.id);
    const { score, pillars } = scoreIpo(e);
    return {
      id: e.id,
      rank: rankById.get(e.id) ?? filtered.length,
      companyName: e.companyName,
      ticker: e.ticker,
      status: e.status,
      lifecycle: ipoLifecycle(e, now),
      score,
      pillars,
      announcedDateKey: e.announcedDateKey,
      openDateKey: e.openDateKey,
      closeDateKey: e.closeDateKey,
      listingDateKey: e.listingDateKey,
      allotmentDateKey: e.allotmentDateKey,
      issueSizeCr: e.issueSizeCr,
      freshIssueCr: e.freshIssueCr,
      priceBandLow: e.priceBandLow,
      priceBandHigh: e.priceBandHigh,
      lotSize: e.lotSize,
      subscriptionX: e.subscriptionX,
      gmpRs: e.gmpRs,
      listingGainPct: e.listingGainPct,
      cutoffPrice: e.cutoffPrice,
      listingClose: e.listingClose,
      ipoScore: e.ipoScore,
      category: e.category,
      sector: e.sector,
      exchange: e.exchange,
      notes: e.notes,
      source: e.source,
      sourceUrl: e.sourceUrl,
      deepQueued: e.deepQueued,
      lastSweptAt: row?.lastSweptAt?.toISOString() ?? row?.createdAt?.toISOString() ?? null,
    };
  });

  const iso = lastSweepIso(all);
  const sweepStale = iso == null || Date.now() - Date.parse(iso) > IPO_SWEEP_STALE_MS;
  return { rows, stats, lastSweepAt: iso, sweepStale };
}

const IPO_SWEEP_SLOTS_IST: readonly string[] = ["20:00 IST"];
const SLOT_MINUTES_IST = 20 * 60;
const SLOT_WINDOW_MIN = 120;
const AUTO_TICK_MS = 10 * 60_000;

interface IpoSweepGlobalState {
  timer: ReturnType<typeof setTimeout> | null;
  armed: boolean;
  lastSlotKey: string | null;
  lastAutoSweepAtMs: number | null;

  sweepInFlight: Promise<IpoSweepResult> | null;
  lastSweepAtMs: number;

  bootDeferLogged?: boolean;
}

const SWEEP_GLOBAL = globalThis as typeof globalThis & { __ccIpoSweep?: IpoSweepGlobalState };

function sweepGlobal(): IpoSweepGlobalState {
  return (SWEEP_GLOBAL.__ccIpoSweep ??= {
    timer: null,
    armed: false,
    lastSlotKey: null,
    lastAutoSweepAtMs: null,
    sweepInFlight: null,
    lastSweepAtMs: 0,
  });
}

function istMinutes(now: number): number {
  const d = new Date(now + 5.5 * 3600_000);
  return d.getUTCHours() * 60 + d.getUTCMinutes();
}

async function autoTick(): Promise<void> {
  const g = sweepGlobal();
  try {
    if (!g.armed) return;

    if (!(await autoFetchEnabled())) return;

    if (continuousSweepCoordinatorAlive()) return;

    const graceLeft = bootGraceRemainingMs(BOOT_STAGGER_MS.ipoSweep);
    if (graceLeft > 0) {
      if (!g.bootDeferLogged) {
        g.bootDeferLogged = true;
        bootDeferNote("IPO tracker", graceLeft);
      }
      return;
    }
    const now = Date.now();
    const key = istDateKey(now);
    const mins = istMinutes(now);
    const slotKey = `${key}#${SLOT_MINUTES_IST}`;
    if (mins >= SLOT_MINUTES_IST && mins < SLOT_MINUTES_IST + SLOT_WINDOW_MIN && g.lastSlotKey !== slotKey) {
      console.log("[ipo-sweep] daily auto slot 20:00 IST — sweeping the live IPO news flow…");
      const res = await sweepIpos({ force: true });
      g.lastAutoSweepAtMs = Date.now();
      console.log(
        `[ipo-sweep] auto sweep done: ${res.created} new · ${res.updated} updated · ${res.listedToday} newly listed · ${res.deepQueued} deep-queued · llm=${res.llm}${res.error ? ` · ${res.error}` : ""}`,
      );

      if (res.ok) g.lastSlotKey = slotKey;
    }
  } catch (err) {
    console.error("[ipo-sweep] auto tick failed (re-arming anyway):", (err as Error).message);
  } finally {
    const g2 = sweepGlobal();
    if (g2.armed) autoSchedule(AUTO_TICK_MS);
  }
}

function autoSchedule(ms: number): void {
  const g = sweepGlobal();
  if (g.timer != null) return;
  g.timer = setTimeout(() => {
    sweepGlobal().timer = null;
    void autoTick();
  }, ms);
}

export function ensureIpoSweepScheduler(): void {
  const g = sweepGlobal();
  g.armed = true;
  if (g.timer != null) return;
  autoSchedule(2_000);
}

export interface IpoSweepSchedule {
  armed: boolean;
  slots: readonly string[];
  nextRunAt: string | null;
  lastAutoSweepAt: string | null;
  rateLimitMs: number;
  inFlight: boolean;
}

export function getIpoSchedule(): IpoSweepSchedule {
  const g = sweepGlobal();
  const now = Date.now();
  const mins = istMinutes(now);
  const msToNext =
    mins < SLOT_MINUTES_IST
      ? (SLOT_MINUTES_IST - mins) * 60_000
      : (24 * 60 - mins + SLOT_MINUTES_IST) * 60_000;
  return {
    armed: g.armed,
    slots: IPO_SWEEP_SLOTS_IST,
    nextRunAt: g.armed ? new Date(now + msToNext).toISOString() : null,
    lastAutoSweepAt: g.lastAutoSweepAtMs != null ? new Date(g.lastAutoSweepAtMs).toISOString() : null,
    rateLimitMs: IPO_SWEEP_MIN_INTERVAL_MS,
    inFlight: sweepGlobal().sweepInFlight != null,
  };
}
