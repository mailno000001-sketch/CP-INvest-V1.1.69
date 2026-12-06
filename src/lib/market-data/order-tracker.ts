import { aiClient, sdkWebSearch, type SearchHit } from "@/lib/ai/universal";
import { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { dedupeAndCreateMany, dedupeWhere } from "./persist-dedupe";
import { autoFetchEnabled, continuousSweepCoordinatorAlive } from "@/lib/auto-fetch-control";
import { bootGraceRemainingMs, bootDeferNote, BOOT_STAGGER_MS } from "@/lib/boot-grace";
import { parseExecutionMonths, orderTimeline, looksLikeCompletion, type OrderStatus } from "@/lib/engine/order-impact";
import { parseFeedDateMs } from "@/lib/market-data/exchange-feeds";
import { validateOrderRecord } from "@/lib/engine/data-verification";
import { logVerificationBatch, pruneVerificationLogs, type VerificationEntry } from "@/lib/market-data/verification-service";
import { chunkByPayloadBudget } from "./payload-chunk";
import {
  BACKFILL_SEARCH_GAP_MS,
  BACKFILL_SEARCH_NUM,
  BACKFILL_STORE_KEYS,
  markHistoryBucketsSwept,
  pendingHistoryBuckets,
  renderDatedQueries,
  backfillStatus as sharedBackfillStatus,
  type BackfillStatus,
} from "./history-backfill";
import {
  buildTrackedOrder,
  buildCompanyOrderTimeline,
  computeSweepPlan,
  computeTrackerStats,
  extractOrderDateMs,
  istDateKey,
  sortOrderWins,
  trackingStatus,
  ORDER_MONTH_MS,
  SWEEP_SLOTS_IST,
  SWEEP_SLOT_MINUTES_IST,
  SWEEP_CATCHUP_WINDOW_MIN,
  type CompanyOrderTimeline,
  type OrderSortDir,
  type OrderSortKey,
} from "@/lib/engine/order-tracking";

export { istDateKey, winLifecycle } from "@/lib/engine/order-tracking";

export { looksLikeCompletion } from "@/lib/engine/order-impact";

const VALUE_RE =
  /(?:₹|(?<![a-z0-9])rs\.?|(?<![a-z0-9])inr(?![a-z]))\s*([\d,]+(?:\.\d+)?)\s*(?:-?\s*)?(crore|cr\.?|crores)\b/gi;

export function parseOrderValueCr(text: string): number | null {
  if (!text) return null;
  const usable = collectCroreFigures(text).filter((f) => !f.mcapAnchored);
  if (usable.length === 0) return null;
  return usable.reduce((best, f) => (f.n > best.n ? f : best)).n;
}

const TXN_ANCHOR_RE =
  /\b(sold|sells?|bought|buys?|buy|purchase[ds]?|acquires?d?|acquisition|deal[ss]?|transaction|stake|shares?|order[ds]?|contract[ds]?|wins?|won|bags?|bagged|secures?d?|issue size|raise[ds]?|raising|invests?ed?|dividend|buyback|offer(?:ing)?)\b/i;

const MCAP_AFTER_RE =
  /^[\s,-]{0,4}(?:the\s+|a\s+|an\s+)?(?:company|companies|firm|conglomerate|behemoth|giant|enterprise|group|player|majors|listed)\b/i;

const MCAP_BEFORE_RE = /\b(market cap(?:itali[sz]ation)?|m[\s-]?cap|market value|enterprise value|valued at)\b\s*(?:of\s*)?$/i;

export type CroreFigure = { n: number; start: number; end: number; mcapAnchored: boolean };

export function collectCroreFigures(text: string): CroreFigure[] {
  const re = new RegExp(VALUE_RE.source, "gi");
  const raw: Array<{ n: number; start: number; end: number }> = [];
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    const n = Number(m[1].replace(/,/g, ""));
    if (Number.isFinite(n) && n > 0 && n < 1_000_000) {
      raw.push({ n, start: m.index, end: m.index + m[0].length });
    }
  }
  return raw.map((f, i) => {
    const prevEnd = i > 0 ? raw[i - 1].end : 0;
    const nextStart = i < raw.length - 1 ? raw[i + 1].start : text.length;
    const afterSeg = text.slice(f.end, Math.min(f.end + 48, nextStart));
    const beforeSeg = text.slice(Math.max(prevEnd, f.start - 48), f.start);
    const mcapAnchored = MCAP_AFTER_RE.test(afterSeg) || MCAP_BEFORE_RE.test(beforeSeg);
    return { ...f, mcapAnchored };
  });
}

export function parseTransactionValueCr(text: string): number | null {
  if (!text) return null;
  const scored = collectCroreFigures(text).map((f) => {
    const window = text.slice(Math.max(0, f.start - 80), Math.min(text.length, f.end + 80));
    return { ...f, txnAnchored: TXN_ANCHOR_RE.test(window) };
  });
  if (scored.length === 0) return null;
  const usable = scored.filter((f) => !f.mcapAnchored);
  if (usable.length === 0) return null;
  const txn = usable.filter((f) => f.txnAnchored);
  const pool = txn.length > 0 ? txn : usable;
  return pool.reduce((best, f) => (f.n > best.n ? f : best)).n;
}

const WIN_KEYWORDS =
  /\b(order|orders|contract|contracts|LoA|letter of intent|purchase order|work order|project|EPC|turnkey)\b/i;
const WIN_VERBS =
  /\b(wins?|won|bags?|bagged|secures?|secured|receives?|received|gets?|got|awarded?|lands?|landed|clinches?|clinched|snaps?|emerges?|garners?)\b/i;

export function looksLikeOrderWin(text: string): boolean {
  if (!text) return false;
  return WIN_KEYWORDS.test(text) && WIN_VERBS.test(text);
}

const NOISE_PREFIXES =
  /^(?:stock\s+(?:radar|highlights?|in\s+focus|watch)|market\s+watch|result\s+update|corporate\s+action|buzzing\s+stocks?|top\s+(?:gainers|losers|buzzers)|stock\s+to\s+(?:watch|focus|buy))\s*[:\-–—]\s*/i;

const ORDER_WIN_PREFIX =
  /^(?:order\s+wins?|order\s+updates?|order\s+news|order\s+book)\s*[:\-–—]\s*/i;

const JUNK_SUBJECTS = new Set([
  "order", "orders", "win", "wins", "contract", "contracts", "company",
  "stock", "stocks", "share", "shares", "update", "updates", "news",
]);

export function extractCompanyFromTitle(title: string): string | null {
  if (!title) return null;
  let t = title.replace(NOISE_PREFIXES, "").replace(ORDER_WIN_PREFIX, "").trim();

  const verbMatch = t.match(WIN_VERBS);
  let subject = verbMatch ? t.slice(0, verbMatch.index ?? 0) : "";
  if (!subject.trim() || JUNK_SUBJECTS.has(subject.trim().toLowerCase())) {
    const colon = t.match(/(?:order win|order\s+updates?|order\s+news)\s*[:\-–—]\s*(.+)/i);
    if (colon) {
      t = colon[1];
      const vm = t.match(WIN_VERBS);
      subject = vm ? t.slice(0, vm.index ?? 0) : t;
    }
  }
  return cleanSubject(subject);
}

function cleanSubject(subject: string): string | null {

  subject = subject
    .replace(/^[\s\-–—:,."']+/g, "")
    .replace(/^(?:the|a|an)\s+/i, "")
    .replace(/^(?:shares?|stocks?)\s+(?:of|from)\s+/i, "")
    .replace(/\s*\(.*?\)\s*/g, " ")
    .replace(/[,;:.\-–—]+$/, "")
    .replace(/\s+/g, " ")
    .trim();

  if (subject.length < 3 || subject.length > 80) return null;

  if (!/[a-z]/i.test(subject)) return null;
  return subject;
}

const COMPLETION_SPLIT =
  /\b(commissions?|commissioned|commissioning|completes?|completed|completion of|delivers?|delivered|delivery of|executes?|executed|finishes?|finished|hands over|handed over)\b/i;

export function extractCompanyFromCompletionTitle(title: string): string | null {
  if (!title) return null;
  const t = title.replace(NOISE_PREFIXES, "").trim();
  const vm = t.match(COMPLETION_SPLIT);
  if (!vm) return null;
  const subject = t.slice(0, vm.index ?? 0);
  return cleanSubject(subject);
}

const STOP_CLIENT_WORDS = new Set(["the", "a", "an", "its", "their", "various", "unnamed"]);

export function extractClientFromTitle(title: string): string | null {
  if (!title) return null;
  const m = title.match(/\b(?:from|for)\s+([A-Z0-9][A-Za-z0-9&.\-' ]{2,70}?)(?=[,;:)]|\s+(?:₹|rs\.?|inr|under|worth|via|for|with)\b|$)/);
  let name = m?.[1]?.trim() ?? null;
  if (name) {
    name = name.replace(/\s+/g, " ").trim();
    const first = name.split(" ")[0]?.toLowerCase() ?? "";
    if (STOP_CLIENT_WORDS.has(first)) name = null;
    if (name && (name.length < 3 || name.length > 80)) name = null;

    if (name) {
      if (/(?:^|\s)(?:₹|rs\.?|inr|usd|\$)\s*[\d.,]+/i.test(name)) name = null;
      else if (/\b(?:crore|crores|cr|lakh|lakhs|lac|lacs|million|billion|mn|bn|mn\.|bn\.)\b/i.test(name)) name = null;
      else if (name.replace(/[^0-9]/g, "").length / name.length > 0.5) name = null;
    }
  }
  return name;
}

export {
  resolveCompanies,
  normalizeCompanyName,
  nameMatchScore,
  isGenericDescriptor,
  type ResolvedCompany,
} from "./company-resolver";

import { resolveCompanies, nameMatchScore, type ResolvedCompany } from "./company-resolver";
import { dedupeInsertAnnouncements } from "./announcement-mirror";

export interface SweepResult {
  ok: boolean;
  searches: number;
  hits: number;
  candidates: number;
  persisted: number;
  announcements: number;
  unresolved: number;

  skippedKnown: number;

  completions: number;

  rejected: number;
  llm: "used" | "fallback" | "skipped";

  backfill?: { months: number; searches: number; hits: number } | null;
  error?: string;
}

export const SWEEP_MIN_INTERVAL_MS = 20 * 60_000;

const LLM_CHUNK_SIZE = 24;
const LLM_PAYLOAD_CAP = 8_000;

const MAX_AGE_DAYS = 1095;

export const ORDER_WINDOW_DAYS = MAX_AGE_DAYS;

export const ORDER_SWEEP_RECENCY_DAYS = 90;

export const SWEEP_QUERIES: string[] = [
  '"order win" crore India NSE stock',
  '"wins order worth" crore India stock',
  '"bags order" crore India listed company',
  '"secures order" crore NSE BSE announcement',
  '"receives order" crore NSE BSE stock',
  '"order worth Rs" crore stock India',
  '"bags contract" crore NSE BSE listed company',
  '"work order" crore NSE BSE exchange filing India',

  '"order completed" commissioned India company NSE',
  '"project commissioned" India stock listed company',
  'site:bseindia.com commissioning completed project announcement',

  'site:gem.gov.in order awarded company',
  'site:eprocure.gov.in tender awarded India',
  '"GeM order" listed company crore India',
  '"tender win" defence railway highway crore India',
  '"LOA awarded" crore India company project',

  'site:ipindiaservices.gov.in patent granted company',
];

export const BACKFILL_TEMPLATES: readonly string[] = [
  'India listed company order wins crore {month} {year}',
  'India company order project commissioned completed {month} {year}',
];

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function zai() {
  return aiClient();
}

const webSearch = (query: string, num = 8, recencyDays?: number): Promise<SearchHit[]> =>
  sdkWebSearch(query, num, recencyDays, { tag: "[order-sweep]", propagateNotConfigured: false });

interface ExtractedWin {
  idx: number;
  company: string;
  valueCrore: number | null;
  client: string | null;
  executionMonths: number | null;

  announcedDate?: string | null;

  completed?: boolean;
}

async function llmExtract(candidates: Array<{ name: string; snippet: string }>): Promise<ExtractedWin[] | null> {
  if (candidates.length === 0) return null;
  const payload = JSON.stringify(
    candidates.map((c, i) => ({ idx: i, title: (c.name ?? "").slice(0, 200), snippet: (c.snippet ?? "").slice(0, 200) })),
  );

  try {
    const client = await zai();
    const completion = await client.chat.completions.create({
      messages: [
        {
          role: "system",
          content:
            "You extract order-win facts from Indian stock-market news headlines and exchange-filing announcements. " +
            "Use ONLY the provided text — never invent numbers or names. Respond with STRICT JSON only, no markdown fences.",
        },
        {
          role: "user",
          content:
            `Items (JSON):\n${payload}\n\n` +
            "For EACH item that reports a company winning/receiving/securing an order or contract, return " +
            '{"idx": <item idx>, "company": "<winning company name as written>", "valueCrore": <number or null>, "client": "<customer name or null>", "executionMonths": <number or null>, "announcedDate": <ISO date "YYYY-MM-DD" of the order announcement when stated in the item, else null — never guess>, "completed": false}.\n' +
            "For EACH item that instead reports an EXISTING order/project being COMPLETED / COMMISSIONED / DELIVERED / EXECUTED (not newly won), return " +
            '{"idx": <item idx>, "company": "<company name as written>", "completed": true, "valueCrore": <order value if mentioned or null>, "client": null, "executionMonths": null, "announcedDate": null}.\n' +
            "Rules: valueCrore is the order value in ₹ crore when stated (\"Rs 1,200 crore\" → 1200; \"million\" → value*0.1; \"bn\"/billion → value*100; USD amounts → null). NEVER the company's market cap / m-cap / market value figure — when the item carries both, valueCrore is the ORDER value only.\n" +
            "executionMonths is the DISCLOSED period to complete the order — \"to be completed in 18 months\" → 18; \"within 2 years\" → 24; \"by March 2027\" → months from the item's date; NOT stated → null (never guess).\n" +
            "announcedDate is the date the order was announced/won as WRITTEN in the item text (\"on January 5, 2026\" → \"2026-01-05\"); NOT stated → null — never guess.\n" +
            "company MUST be the specific company name as written (e.g. \"Texmaco Rail & Engineering\") — NEVER a generic description like \"civil construction company\"; if the item does not name the company, skip the item.\n" +
            "Skip items that are NEITHER order wins NOR order completions entirely. Output: a JSON array, possibly empty.",
        },
      ],
      temperature: 0.1,
      thinking: { type: "disabled" },
    });
    const raw = completion.choices[0]?.message?.content ?? "";
    const arrMatch = raw.match(/\[[\s\S]*\]/);
    if (!arrMatch) return null;
    const parsed = JSON.parse(arrMatch[0]) as ExtractedWin[];
    const valid = parsed.filter(
      (x) =>
        x &&
        Number.isInteger(x.idx) &&
        x.idx >= 0 &&
        x.idx < candidates.length &&
        typeof x.company === "string" &&
        x.company.trim().length >= 2,
    );
    return valid.map((x) => ({
      idx: x.idx,
      company: x.company.trim().slice(0, 120),
      valueCrore: typeof x.valueCrore === "number" && Number.isFinite(x.valueCrore) && x.valueCrore > 0 ? x.valueCrore : null,
      client: typeof x.client === "string" && x.client.trim().length >= 2 ? x.client.trim().slice(0, 80) : null,
      announcedDate:
        typeof (x as { announcedDate?: unknown }).announcedDate === "string" &&
        /^\d{4}-\d{2}-\d{2}$/.test((x as { announcedDate: string }).announcedDate)
          ? (x as { announcedDate: string }).announcedDate
          : null,
      executionMonths:
        typeof (x as { executionMonths?: unknown }).executionMonths === "number" &&
        Number.isFinite((x as { executionMonths: number }).executionMonths) &&
        (x as { executionMonths: number }).executionMonths > 0 &&
        (x as { executionMonths: number }).executionMonths <= 120
          ? (x as { executionMonths: number }).executionMonths
          : null,
      completed: x.completed === true,
    }));
  } catch (err) {
    console.error("[order-sweep] LLM extraction failed:", (err as Error).message?.slice(0, 120));
    return null;
  }
}

async function persistOrderWins(rows: Prisma.OrderWinCreateManyInput[]): Promise<number> {
  return dedupeAndCreateMany(rows, {
    findExisting: () => db.orderWin.findMany(dedupeWhere(rows)),
    createMany: (fresh) => db.orderWin.createMany({ data: fresh }).then((r) => r.count),
  });
}

async function mirrorAnnouncements(rows: Prisma.OrderWinCreateManyInput[]): Promise<number> {
  const withTicker = rows.filter((r): r is Prisma.OrderWinCreateManyInput & { ticker: string } => typeof r.ticker === "string" && !!r.ticker);
  if (withTicker.length === 0) return 0;
  const annRows: Prisma.AnnouncementCreateManyInput[] = withTicker.map((r) => ({
    ticker: r.ticker,
    companyName: r.companyName,
    dateKey: r.dateKey,
    occurredAt: r.occurredAt,
    category: "order",
    title: (r.title ?? "").slice(0, 240),
    snippet: (r.snippet ?? "")?.slice(0, 400) || null,
    url: r.url ?? null,

    source: r.source,
    sourceRef: r.valueCr != null ? `value:${r.valueCr}` : null,
  }));

  return dedupeInsertAnnouncements("order", annRows);
}

export async function reResolveUnresolvedOrderWins(limit = 500): Promise<number> {
  try {
    const stale = await db.orderWin.findMany({
      where: { ticker: null },
      take: limit,
      select: { id: true, companyName: true, valueCr: true, dateKey: true, occurredAt: true, title: true, snippet: true, url: true, source: true },
    });
    if (stale.length === 0) return 0;
    const names = [...new Set(stale.map((s) => s.companyName).filter((n): n is string => typeof n === "string" && !!n))];
    if (names.length === 0) return 0;
    const res = await resolveCompanies(names);
    const healedRows: Prisma.OrderWinCreateManyInput[] = [];
    let healed = 0;
    for (const s of stale) {
      const r = s.companyName ? (res.get(s.companyName) ?? null) : null;
      if (!r) continue;
      const valueToMcapPct =
        s.valueCr != null && r.marketCapCr != null && r.marketCapCr > 0 ? (s.valueCr / r.marketCapCr) * 100 : null;
      await db.orderWin.update({
        where: { id: s.id },
        data: { ticker: r.ticker, sector: r.sector, marketCapCr: r.marketCapCr, valueToMcapPct },
      });
      healed++;
      healedRows.push({
        ticker: r.ticker,
        companyName: s.companyName,
        dateKey: s.dateKey,
        occurredAt: s.occurredAt,
        title: s.title,
        snippet: s.snippet,
        url: s.url,
        source: s.source,
      });
    }
    if (healedRows.length > 0) {
      try {
        const mirrored = await mirrorAnnouncements(healedRows);
        if (mirrored > 0) console.log(`[order-sweep] heal mirrored ${mirrored} newly-resolved win(s) into the announcements feed`);
      } catch {
      }
    }
    return healed;
  } catch (e) {
    console.error("[order-sweep] re-resolve failed:", (e as Error).message?.slice(0, 120));
    return 0;
  }
}

const ORDER_GUARD_GLOBAL = globalThis as typeof globalThis & {
  __ccOrderSweepClock?: number;
  __ccOrderSweepInFlight?: Promise<SweepResult> | null;
};

export function getLastSweepMs(): number {
  return ORDER_GUARD_GLOBAL.__ccOrderSweepClock ?? 0;
}

function normalizeTitleKey(title: string): string {
  return title
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 80);
}

async function loadKnownTitles(): Promise<Set<string>> {
  const since = new Date(Date.now() - 30 * 86_400_000);
  try {
    const [winRows, annRows] = await Promise.all([
      db.orderWin.findMany({
        where: { importedAt: { gte: since } },
        select: { title: true },
        take: 2000,
      }),
      db.announcement.findMany({
        where: { category: "order", occurredAt: { gte: since }, title: { startsWith: "COMPLETED:" } },
        select: { title: true },
        take: 1000,
      }),
    ]);
    const known = new Set<string>(winRows.map((r) => normalizeTitleKey(r.title)));
    for (const a of annRows) known.add(normalizeTitleKey(a.title.replace(/^COMPLETED:\s*/i, "")));
    return known;
  } catch (e) {
    console.warn("[order-sweep] known-title prefilter failed (continuing without it):", (e as Error).message?.slice(0, 80));
    return new Set();
  }
}

export function sweepOrderWins(options?: { force?: boolean; backfill?: boolean }): Promise<SweepResult> {
  const force = options?.force === true;
  const backfill = options?.backfill === true;
  if (ORDER_GUARD_GLOBAL.__ccOrderSweepInFlight) return ORDER_GUARD_GLOBAL.__ccOrderSweepInFlight;
  if (!force && Date.now() - getLastSweepMs() < SWEEP_MIN_INTERVAL_MS) {
    return Promise.resolve({
      ok: true, searches: 0, hits: 0, candidates: 0, persisted: 0, announcements: 0, unresolved: 0,
      skippedKnown: 0, completions: 0, rejected: 0, llm: "skipped", backfill: null, error: "rate-limited (swept recently)",
    });
  }
  ORDER_GUARD_GLOBAL.__ccOrderSweepInFlight = (async (): Promise<SweepResult> => {
    const now = Date.now();

    const allHits: SearchHit[] = [];

    const liveFeedUrls = new Set<string>();

    const scripByFeedKey = new Map<string, string>();
    let exchangeFeedNote: string | null = null;
    try {
      const { tryExchangeAnnouncements } = await import("./exchange-feeds");
      const feed = await tryExchangeAnnouncements();
      exchangeFeedNote = feed.note;
      if (feed.bse && feed.bse.length > 0) {
        for (const a of feed.bse) {

          const text = `${a.title} ${a.category ?? ""}`;
          if (!looksLikeOrderWin(text) && !looksLikeCompletion(text)) continue;

          const url = a.url ?? "";
          const feedKey = url || `${a.title}|${a.date}`;
          liveFeedUrls.add(feedKey);
          if (a.scripCode && a.scripCode.trim() !== "") scripByFeedKey.set(feedKey, a.scripCode.trim());
          allHits.push({
            url,
            name: a.title,
            snippet: a.category ?? "",
            host_name: "bseindia.com",
            date: a.date ?? "",
          });
        }
      }
    } catch {
      exchangeFeedNote = "BSE direct feed unavailable — search-only sweep";
    }
    if (exchangeFeedNote) console.log(`[order-sweep] live leg: ${exchangeFeedNote}`);

    let backfillInfo: SweepResult["backfill"] = null;
    if (backfill) {
      try {
        const buckets = await pendingHistoryBuckets(BACKFILL_STORE_KEYS.orders, ORDER_WINDOW_DAYS);
        if (buckets.length > 0) {
          let bfSearches = 0;
          let bfHits = 0;
          const perBucketHits: Record<string, number> = {};
          console.log(`[order-sweep] history backfill leg: ${buckets.length} month(s), ${buckets[0].label} → ${buckets[buckets.length - 1].label}`);
          for (const b of buckets) {
            let bucketHits = 0;
            for (const q of renderDatedQueries(BACKFILL_TEMPLATES, b)) {
              const hits = await webSearch(q, BACKFILL_SEARCH_NUM);
              bfSearches++;
              bfHits += hits.length;
              bucketHits += hits.length;
              allHits.push(...hits);
              await sleep(BACKFILL_SEARCH_GAP_MS);
            }
            perBucketHits[b.key] = bucketHits;
          }
          await markHistoryBucketsSwept(BACKFILL_STORE_KEYS.orders, buckets.map((b) => b.key), { searches: bfSearches, hits: bfHits }, 0, perBucketHits);
          backfillInfo = { months: buckets.length, searches: bfSearches, hits: bfHits };
          console.log(`[order-sweep] history backfill leg done: ${bfSearches} searches · ${bfHits} hits`);
        }
      } catch (e) {
        console.warn("[order-sweep] history backfill leg failed (continuing):", (e as Error).message?.slice(0, 120));
      }
    }

    let searches = 0;
    for (const q of SWEEP_QUERIES) {
      const hits = await webSearch(q, 8, ORDER_SWEEP_RECENCY_DAYS);
      searches++;
      allHits.push(...hits);
      await sleep(400);
    }

    const seenUrl = new Set<string>();
    const candidates: Array<SearchHit & { text: string }> = [];
    for (const h of allHits) {
      const key = h.url || `${h.name}|${h.date}`;
      if (!key || seenUrl.has(key)) continue;
      seenUrl.add(key);
      const text = `${h.name} ${h.snippet}`;
      if (!looksLikeOrderWin(text) && !looksLikeCompletion(text)) continue;
      candidates.push({ ...h, text });
    }

    const knownTitles = await loadKnownTitles();
    let skippedKnown = 0;
    const freshCandidates = candidates.filter((c) => {
      if (knownTitles.has(normalizeTitleKey(c.name))) {
        skippedKnown++;
        return false;
      }
      return true;
    });
    if (skippedKnown > 0) {
      console.log(`[order-sweep] ${skippedKnown} known item(s) skipped before LLM (already captured within 30 days)`);
    }

    const batch = freshCandidates;

    const isFeedHit = (h: SearchHit): boolean => liveFeedUrls.has(h.url || `${h.name}|${h.date}`);
    const pureMap = (c: { name: string; text: string }, idx: number): ExtractedWin => {

      const isWin = looksLikeOrderWin(c.text);
      const company = isWin ? extractCompanyFromTitle(c.name) : extractCompanyFromCompletionTitle(c.name);
      return {
        idx,
        company: company ?? "",
        valueCrore: parseOrderValueCr(c.text),
        client: isWin ? extractClientFromTitle(c.name) : null,
        executionMonths: parseExecutionMonths(c.text),
        completed: !isWin,
      };
    };
    let llm: SweepResult["llm"] = "fallback";
    const extracted: ExtractedWin[] = [];

    const feedCands = batch.filter((c) => isFeedHit(c));
    for (let i = 0; i < feedCands.length; i++) {
      const mapped = pureMap(feedCands[i]!, batch.indexOf(feedCands[i]!));
      if (mapped.company.length > 0) extracted.push(mapped);
    }
    if (feedCands.length > 0) {
      console.log(`[order-sweep] ${feedCands.length} exchange-feed row(s) extracted with the PURE parsers (zero tokens)`);
    }

    const searchCands = batch
      .map((c, i) => ({ c, i }))
      .filter(({ c }) => !isFeedHit(c));
    let start = 0;
    for (const chunk of chunkByPayloadBudget(searchCands.map(({ c }) => c), LLM_PAYLOAD_CAP, LLM_CHUNK_SIZE)) {
      let chunkEx: ExtractedWin[] | null = await llmExtract(chunk);
      if (chunkEx != null) {
        llm = "used";
      } else {
        chunkEx = chunk.map((c, idx) => pureMap(c, idx)).filter((x) => x.company.length > 0);
      }
      for (const e of chunkEx) {
        const origIdx = searchCands[start + e.idx]?.i;
        if (origIdx == null) continue;
        extracted.push({ ...e, idx: origIdx });
      }
      start += chunk.length;
    }

    const wins = extracted.filter((e) => !e.completed);
    const completions = extracted.filter((e) => e.completed === true);
    const rows: Prisma.OrderWinCreateManyInput[] = [];
    const rejectedLogsDate: VerificationEntry[] = [];
    let dateRejected = 0;
    const names = wins.map((e) => e.company).filter((n) => n.length > 0);
    let unresolved = 0;
    let resolutions: Map<string, ResolvedCompany | null> = new Map();
    try {
      resolutions = await resolveCompanies([...new Set([...names, ...completions.map((c) => c.company)])]);
    } catch (e) {
      console.error("[order-sweep] name resolution failed:", (e as Error).message?.slice(0, 120));
    }

    const scripResolutionByCompany = new Map<string, ResolvedCompany>();
    if (scripByFeedKey.size > 0) {
      try {
        const { loadBseCodeIndex } = await import("./bse-deterministic-lanes");
        const bseIndex = await loadBseCodeIndex();
        for (const code of new Set(scripByFeedKey.values())) {
          const hit = bseIndex.get(code);
          if (hit) scripResolutionByCompany.set(code, { ticker: hit.ticker, sector: hit.sector, marketCapCr: hit.marketCapCr, score: 1 });
        }
        console.log(`[order-sweep] scrip-code index: ${scripResolutionByCompany.size} feed code(s) resolved deterministically`);
      } catch (e) {
        console.warn("[order-sweep] scrip-code resolution unavailable (falling back to name resolution):", (e as Error).message?.slice(0, 120));
      }
    }

    const feedKeyOfHit = (h: SearchHit): string | null => {
      const key = h.url || `${h.name}|${h.date}`;
      return scripByFeedKey.has(key) ? scripByFeedKey.get(key)! : null;
    };
    for (const ex of wins) {
      if (!ex.company) continue;
      const hit = batch[ex.idx];
      if (!hit) continue;

      let at = now;
      let dateResolved = false;
      if (ex.announcedDate) {
        const d = parseFeedDateMs(ex.announcedDate);
        if (d != null) {
          const ageDays = (now - d) / 86_400_000;
          if (ageDays >= -2 && ageDays <= MAX_AGE_DAYS) {
            at = d;
            dateResolved = true;
          }
        }
      }
      if (!dateResolved && hit.date) {

        const d = parseFeedDateMs(hit.date);
        if (d != null) {
          const ageDays = (now - d) / 86_400_000;
          if (ageDays >= -1 && ageDays <= MAX_AGE_DAYS) {
            at = d;
            dateResolved = true;
          }
        }
      }
      if (!dateResolved) {
        const textMs = extractOrderDateMs(`${hit.name} ${hit.snippet ?? ""}`, now);
        if (textMs != null) {
          at = textMs;
          dateResolved = true;
        }
      }
      if (!dateResolved) {

        dateRejected++;
        rejectedLogsDate.push({
          entityKind: "order",
          entityKey: `${ex.company} | ${(hit.name || "Order win").slice(0, 120)}`,
          verdict: "REJECTED",
          reason: "no parseable announcement date (LLM date, hit date and text date all absent/out-of-window) — row WITHHELD rather than stamped with the import date (a wrong date is wrong data)",
          values: { candidateDateKey: null, valueCr: ex.valueCrore ?? null },
        });
        continue;
      }

      const importedAt = new Date();

      const feedCode = feedKeyOfHit(hit);
      const res = (feedCode != null ? scripResolutionByCompany.get(feedCode) : undefined) ?? resolutions.get(ex.company) ?? null;
      if (!res) unresolved++;
      const valueCr = ex.valueCrore ?? parseOrderValueCr(hit.text);
      const valueToMcapPct =
        valueCr != null && res?.marketCapCr != null && res.marketCapCr > 0 ? (valueCr / res.marketCapCr) * 100 : null;

      const executionMonths =
        ex.executionMonths != null
          ? ex.executionMonths
          : parseExecutionMonths(`${hit.name} ${hit.snippet ?? ""}`);
      const dueDateKey =
        executionMonths != null && executionMonths > 0
          ? istDateKey(at + executionMonths * ORDER_MONTH_MS)
          : null;
      rows.push({
        ticker: res?.ticker ?? null,
        companyName: ex.company,
        dateKey: istDateKey(at),
        occurredAt: new Date(at),
        importedAt,
        valueCr: valueCr,
        clientName: ex.client,
        title: (hit.name || "Order win").slice(0, 240),
        snippet: (hit.snippet || "").slice(0, 400) || null,
        url: hit.url || null,

        source: liveFeedUrls.has(hit.url || `${hit.name}|${hit.date}`)
          ? "BSE announcements (live feed)"
          : `z-ai web search (${hit.host_name || "news"})`,
        sector: res?.sector ?? null,
        marketCapCr: res?.marketCapCr ?? null,
        valueToMcapPct: valueToMcapPct != null ? Number(valueToMcapPct.toFixed(2)) : null,
        executionMonths: executionMonths,
        dueDateKey: dueDateKey,
      });
    }

    const rejectedLogs: VerificationEntry[] = [];
    const validRows: Prisma.OrderWinCreateManyInput[] = [];
    for (const r of rows) {
      const v = validateOrderRecord({
        title: (r.title as string) ?? "",
        snippet: (r.snippet as string) ?? null,
        companyName: r.companyName,
        valueCr: r.valueCr ?? null,
        occurredMs: new Date(r.occurredAt as Date).getTime(),
        marketCapCr: r.marketCapCr ?? null,
        clientName: r.clientName ?? null,
        clientFromTitle: extractClientFromTitle((r.title as string) ?? ""),
        nowMs: now,
      });
      if (v.verdict === "REJECTED") {
        rejectedLogs.push({
          entityKind: "order",
          entityKey: `${r.companyName} | ${(r.title as string) ?? ""}`,
          verdict: "REJECTED",
          reason: v.rejectReason,
          values: { valueCr: r.valueCr ?? null, dateKey: r.dateKey, client: r.clientName ?? null },
        });
      } else {
        validRows.push(r);
      }
    }
    const rejected = rejectedLogs.length + dateRejected;
    if (rejected > 0) {
      console.warn(
        `[order-sweep] data verification rejected ${rejected}/${rows.length + dateRejected} rows (${dateRejected} undated — withheld, never stamped with the import date; see VerificationLog)`,
      );
    }
    if (rows.length > 0 || rejectedLogsDate.length > 0) {

      await logVerificationBatch([
        ...rejectedLogs,
        ...rejectedLogsDate,
        {
          entityKind: "order",
          entityKey: `sweep ${new Date(now).toISOString().slice(0, 10)}`,
          verdict: validRows.length > 0 ? "VERIFIED" : "UNVERIFIED",
          reason:
            validRows.length > 0
              ? `${validRows.length} order record(s) crosschecked value/date/client against the raw text and implemented; ${rejected} rejected (${dateRejected} undated)`
              : `0 order records implemented — every candidate (${rejected}) was blocked by the raw-text/date crosschecks (nothing written)`,
          values: { candidates: rows.length + dateRejected, implemented: validRows.length, rejected, dateRejected },
        },
      ]);
      void pruneVerificationLogs();
    }

    let persisted = 0;
    let announcements = 0;
    let completedUpdates = 0;
    let completionAnns = 0;
    try {
      persisted = await persistOrderWins(validRows);
      announcements = await mirrorAnnouncements(validRows);
      ({ updated: completedUpdates, announcements: completionAnns } = await applyCompletions(completions, resolutions, batch, liveFeedUrls));
    } catch (e) {
      console.error("[order-sweep] persist failed:", (e as Error).message?.slice(0, 160));
      ORDER_GUARD_GLOBAL.__ccOrderSweepClock = now;
      return {
        ok: false, searches, hits: allHits.length, candidates: batch.length, persisted, announcements,
        skippedKnown, completions: 0, unresolved, rejected, llm, backfill: backfillInfo, error: (e as Error).message?.slice(0, 160) ?? "persist failed",
      };
    }

    if (backfillInfo) {
      try {
        await markHistoryBucketsSwept(BACKFILL_STORE_KEYS.orders, [], { searches: 0, hits: 0 }, persisted);
      } catch {
      }
    }
    ORDER_GUARD_GLOBAL.__ccOrderSweepClock = Date.now();

    try {
      const healedWins = await reResolveUnresolvedOrderWins();
      if (healedWins > 0) console.log(`[order-sweep] re-resolved ${healedWins} stored win(s) that had no ticker`);
    } catch {
    }
    return {
      ok: true, searches, hits: allHits.length, candidates: batch.length, persisted,
      skippedKnown, announcements: announcements + completionAnns, unresolved, rejected,
      completions: completedUpdates, llm, backfill: backfillInfo,
    };
  })().finally(() => {
    ORDER_GUARD_GLOBAL.__ccOrderSweepInFlight = null;
  });
  return ORDER_GUARD_GLOBAL.__ccOrderSweepInFlight!;
}

const COMPLETION_MATCH_WINDOW_MONTHS = 18;

async function applyCompletions(
  completions: ExtractedWin[],
  resolutions: Map<string, ResolvedCompany | null>,
  batch: Array<SearchHit & { text: string }>,
  liveKeys: Set<string>,
): Promise<{ updated: number; announcements: number }> {
  if (completions.length === 0) return { updated: 0, announcements: 0 };
  const now = Date.now();
  const windowMs = COMPLETION_MATCH_WINDOW_MONTHS * ORDER_MONTH_MS;

  const forwardToleranceMs = 7 * 86_400_000;
  let updated = 0;
  let announcementCount = 0;

  for (const c of completions) {
    const hit = batch[c.idx];
    if (!hit) continue;

    let completionMs = now;
    let completionDateResolved = false;
    if (c.announcedDate) {
      const d = parseFeedDateMs(c.announcedDate);
      if (d != null && d <= now + 86_400_000) {
        completionMs = d;
        completionDateResolved = true;
      }
    }
    if (!completionDateResolved && hit.date) {
      const d = parseFeedDateMs(hit.date);
      if (d != null && d <= now + 86_400_000) {
        completionMs = d;
        completionDateResolved = true;
      }
    }
    const res = resolutions.get(c.company) ?? null;
    if (!res?.ticker) continue;
    const openWins = await db.orderWin.findMany({
      where: {
        ticker: res.ticker,
        completedAt: null,

        occurredAt: {
          gte: new Date(completionMs - windowMs),
          lte: new Date(completionMs + forwardToleranceMs),
        },
      },
      orderBy: { occurredAt: "desc" },
    });
    if (openWins.length === 0) continue;

    const completionTitle = hit.name || "";
    let best: (typeof openWins)[number] | null = null;
    let bestScore = -1;
    for (const w of openWins) {
      const sim = nameMatchScore(completionTitle, w.title);
      const tieBreak = (w.valueCr ?? 0) * 0.000001;
      const score = sim + tieBreak;
      if (score > bestScore) {
        bestScore = score;
        best = w;
      }
    }
    if (!best) continue;

    const completionNote =
      (hit.name || "Order completion disclosed").slice(0, 300);
    await db.orderWin.update({
      where: { id: best.id },
      data: {

        completedAt: new Date(completionMs),
        completionNote,
        completionSourceUrl: hit.url || null,
      },
    });
    updated++;

    try {
      const annTitle = `COMPLETED: ${completionNote}`.slice(0, 240);
      const annSnippet =
        `Order win of ${(best.valueCr != null ? `₹${best.valueCr} cr ` : "")}received ${best.dateKey} is now marked completed per this disclosure.`.slice(0, 400);
      await db.announcement.create({
        data: {
          ticker: res.ticker,
          companyName: best.companyName,

          dateKey: istDateKey(completionMs),
          occurredAt: new Date(completionMs),
          category: "order",
          title: annTitle,
          snippet: annSnippet,
          url: hit.url || null,

          source: liveKeys.has(hit.url || `${hit.name}|${hit.date}`)
            ? "BSE announcements (live feed)"
            : `z-ai web search (${hit.host_name || "news"})`,
          sourceRef: best.id,
        },
      });
      announcementCount++;
    } catch (e) {
      console.warn("[order-sweep] completion announcement mirror skipped:", (e as Error).message?.slice(0, 80));
    }
  }
  return { updated, announcements: announcementCount };
}

export interface OrderWinRow {
  id: string;
  ticker: string | null;
  companyName: string;
  dateKey: string;
  occurredAt: string;

  importedAt: string;
  valueCr: number | null;
  clientName: string | null;
  title: string;
  snippet: string | null;
  url: string | null;
  source: string;
  sector: string | null;
  marketCapCr: number | null;
  valueToMcapPct: number | null;

  executionMonths: number | null;
  dueOn: string | null;
  monthsRemaining: number | null;
  status: OrderStatus;

  completedAt: string | null;
  completionNote: string | null;
  completionSourceUrl: string | null;
}

export interface TopCompany {
  ticker: string | null;
  companyName: string;
  sector: string | null;
  marketCapCr: number | null;
  totalValueCr: number;
  count: number;
  lastDateKey: string;
  totalVsMcapPct: number | null;
}

export interface OrderTrackerStats {
  count: number;
  totalValueCr: number;
  todayCount: number;
  largestCr: number | null;
  largestTitle: string | null;
  unresolvedCount: number;
  byDay: Array<{ dateKey: string; totalCr: number; count: number }>;
  topCompanies: TopCompany[];
  topSectors: Array<{ sector: string; totalValueCr: number; count: number }>;

  statusCounts: { completed: number; executing: number; dueSoon: number; overdue: number; periodUnknown: number };
}

export interface OrderTrackerQuery {
  days: number;
  minCr: number | null;
  sector: string | null;
  search: string | null;
  ticker: string | null;

  sort: OrderSortKey;

  dir: OrderSortDir;
  limit: number;
}

function daysAgoDateKey(days: number): string {
  return istDateKey(Date.now() - days * 86_400_000);
}

export async function getOrderTrackerState(q: OrderTrackerQuery): Promise<{
  rows: OrderWinRow[];
  stats: OrderTrackerStats;
  lastSweepAt: string | null;
  sweepStale: boolean;
  backfill: BackfillStatus;
}> {
  const now = Date.now();
  const [backfillState] = await Promise.all([sharedBackfillStatus(BACKFILL_STORE_KEYS.orders, ORDER_WINDOW_DAYS)]);
  const cutoffKey = daysAgoDateKey(q.days);
  const where: Prisma.OrderWinWhereInput = {
    dateKey: { gte: cutoffKey },
    ...(q.minCr != null ? { valueCr: { gte: q.minCr } } : {}),
    ...(q.sector ? { sector: q.sector } : {}),
    ...(q.ticker ? { ticker: q.ticker } : {}),
    ...(q.search
      ? {
          OR: [
            { companyName: { contains: q.search } },
            { title: { contains: q.search } },
            { clientName: { contains: q.search } },
            ...(q.search.match(/^[A-Z0-9\-&.]{2,}$/) ? [{ ticker: { contains: q.search } }] : []),
          ],
        }
      : {}),
  };

  const [dbRows, lastWin] = await Promise.all([
    db.orderWin.findMany({
      where,
      orderBy: [{ dateKey: "desc" }, { occurredAt: "desc" }],
      take: Math.min(500, Math.max(20, q.limit)),
    }),
    db.orderWin.findFirst({ orderBy: { createdAt: "desc" }, select: { createdAt: true } }),
  ]);

  const rows: OrderWinRow[] = dbRows.map((r) => {
    const tracked = buildTrackedOrder(r);
    const st = trackingStatus(tracked, now);
    const tl = orderTimeline(r.occurredAt.getTime(), r.executionMonths);
    return {
      id: r.id,
      ticker: r.ticker,
      companyName: r.companyName,
      dateKey: r.dateKey,
      occurredAt: r.occurredAt.toISOString(),
      importedAt: r.importedAt.toISOString(),
      valueCr: r.valueCr,
      clientName: r.clientName,
      title: r.title,
      snippet: r.snippet,
      url: r.url,
      source: r.source,
      sector: r.sector,
      marketCapCr: r.marketCapCr,
      valueToMcapPct: r.valueToMcapPct,
      executionMonths: r.executionMonths,
      dueOn: r.dueDateKey ?? tl.dueOn,
      monthsRemaining: st.monthsRemaining,
      status: st.status,
      completedAt: r.completedAt?.toISOString() ?? null,
      completionNote: r.completionNote ?? null,
      completionSourceUrl: r.completionSourceUrl ?? null,
    };
  });

  const windowRows = await db.orderWin.findMany({
    where,
    select: {
      id: true, dateKey: true, ticker: true, companyName: true, sector: true, marketCapCr: true,
      valueCr: true, valueToMcapPct: true, title: true, clientName: true, url: true,
      occurredAt: true, executionMonths: true, completedAt: true, completionNote: true, completionSourceUrl: true,
    },
    orderBy: { dateKey: "desc" },
  });

  const st = computeTrackerStats(windowRows.map((r) => buildTrackedOrder(r)), now);

  const byDay = new Map<string, { totalCr: number; count: number }>();
  for (const r of windowRows) {
    const day = byDay.get(r.dateKey) ?? { totalCr: 0, count: 0 };
    if (r.valueCr != null) day.totalCr += r.valueCr;
    day.count += 1;
    byDay.set(r.dateKey, day);
  }

  const stats: OrderTrackerStats = {
    count: st.totalWins,
    totalValueCr: st.totalValueCr,
    todayCount: st.todayCount,
    largestCr: st.largestWin != null ? st.largestWin.orderValueCr : null,
    largestTitle: st.largestWin != null ? st.largestWin.title : null,
    unresolvedCount: st.unresolvedCount,
    statusCounts: {
      completed: st.completedCount,
      executing: st.executingCount,
      dueSoon: st.dueSoonCount,
      overdue: st.overdueCount,
      periodUnknown: st.periodUnknownCount,
    },
    byDay: [...byDay.entries()]
      .map(([dateKey, v]) => ({ dateKey, totalCr: Number(v.totalCr.toFixed(1)), count: v.count }))
      .sort((a, b) => (a.dateKey < b.dateKey ? -1 : 1))
      .slice(-30),
    topCompanies: st.topCompanies,
    topSectors: st.topSectors.map((s) => ({ sector: s.sector, totalValueCr: s.valueCr, count: s.count })),
  };

  const lastSweepAt = lastWin?.createdAt?.toISOString() ?? null;

  const sweepStale = computeSweepPlan(now, lastWin?.createdAt?.getTime() ?? null).stale;

  const rowsById = new Map(rows.map((r) => [r.id, r] as const));
  const sorted: OrderWinRow[] = sortOrderWins(
    rows.map((r) => buildTrackedOrder(r)),
    q.sort,
    q.dir,
    now,
  ).flatMap((t) => {
    const r = rowsById.get(t.id);
    return r ? [r] : [];
  });

  return { rows: sorted, stats, lastSweepAt, sweepStale, backfill: backfillState };
}

export async function getCompanyOrderHistory(ticker: string): Promise<CompanyOrderTimeline> {
  const rows = await db.orderWin.findMany({
    where: { ticker },
    select: {
      id: true, dateKey: true, occurredAt: true, valueCr: true,
      clientName: true, completedAt: true, completionNote: true,
    },
    orderBy: { occurredAt: "desc" },
  });
  return buildCompanyOrderTimeline(
    rows.map((r) => ({
      id: r.id,
      dateKey: r.dateKey,
      occurredMs: r.occurredAt.getTime(),
      valueCr: r.valueCr,
      clientName: r.clientName,
      completedAtMs: r.completedAt?.getTime() ?? null,
      completionNote: r.completionNote,
    })),
  );
}

export async function getOrderSectors(): Promise<string[]> {
  const grouped = await db.orderWin.groupBy({ by: ["sector"], _count: { _all: true } });
  return grouped
    .filter((g) => g.sector)
    .map((g) => g.sector as string)
    .sort();
}

const ORDER_SWEEP_SLOTS_IST = SWEEP_SLOTS_IST;
const SLOT_MINUTES_IST = SWEEP_SLOT_MINUTES_IST;
const SLOT_WINDOW_MIN = SWEEP_CATCHUP_WINDOW_MIN;
const AUTO_TICK_MS = 10 * 60_000;

interface OrderSweepGlobalState {
  timer: ReturnType<typeof setTimeout> | null;
  armed: boolean;
  lastSlotKey: string | null;
  lastAutoSweepAtMs: number | null;
  bootDeferLogged: boolean;
}
const ORDER_SWEEP_GLOBAL = globalThis as typeof globalThis & { __ccOrderSweep?: OrderSweepGlobalState };

function orderSweepGlobal(): OrderSweepGlobalState {
  return (ORDER_SWEEP_GLOBAL.__ccOrderSweep ??= {
    timer: null,
    armed: false,
    lastSlotKey: null,
    lastAutoSweepAtMs: null,
    bootDeferLogged: false,
  });
}

function istMinutes(now: number): number {
  const d = new Date(now + 5.5 * 3600_000);
  return d.getUTCHours() * 60 + d.getUTCMinutes();
}

async function autoTick(): Promise<void> {
  try {
    const g = orderSweepGlobal();
    if (!g.armed) return;

    if (!(await autoFetchEnabled())) return;

    if (continuousSweepCoordinatorAlive()) return;

    const graceLeft = bootGraceRemainingMs(BOOT_STAGGER_MS.orderSweep);
    if (graceLeft > 0) {
      if (!g.bootDeferLogged) {
        g.bootDeferLogged = true;
        bootDeferNote("order-win tracker", graceLeft);
      }
      return;
    }
    const now = Date.now();
    const key = istDateKey(now);
    const mins = istMinutes(now);
    for (const slot of SLOT_MINUTES_IST) {
      const slotKey = `${key}#${slot}`;
      if (mins >= slot && mins < slot + SLOT_WINDOW_MIN && g.lastSlotKey !== slotKey) {
        console.log(
          `[order-sweep] daily auto slot ${String(Math.floor(slot / 60)).padStart(2, "0")}:${String(slot % 60).padStart(2, "0")} IST — sweeping the order-win news flow…`,
        );
        const res = await sweepOrderWins({ force: true });
        g.lastAutoSweepAtMs = Date.now();
        console.log(
          `[order-sweep] auto sweep done: ${res.searches} searches · ${res.persisted} new wins · ${res.skippedKnown} known skipped · ${res.unresolved} unresolved · llm=${res.llm}${res.error ? ` · ${res.error}` : ""}`,
        );

        if (res.ok) g.lastSlotKey = slotKey;
        break;
      }
    }
  } catch (err) {
    console.error("[order-sweep] auto tick failed (re-arming anyway):", (err as Error).message);
  } finally {
    if (orderSweepGlobal().armed) autoSchedule(AUTO_TICK_MS);
  }
}

function autoSchedule(ms: number): void {
  const g = orderSweepGlobal();
  if (g.timer != null) return;
  g.timer = setTimeout(() => {
    orderSweepGlobal().timer = null;
    void autoTick();
  }, ms);
}

export interface OrderSweepSchedule {
  armed: boolean;
  slots: readonly string[];
  nextRunAt: string | null;
  lastAutoSweepAt: string | null;
}

export function ensureOrderSweepScheduler(): void {
  const g = orderSweepGlobal();
  g.armed = true;
  if (g.timer != null) return;
  autoSchedule(2_000);
}

export function getOrderSweepSchedule(): OrderSweepSchedule {
  const g = orderSweepGlobal();
  const plan = computeSweepPlan(Date.now(), g.lastAutoSweepAtMs);
  return {
    armed: g.armed,
    slots: ORDER_SWEEP_SLOTS_IST,
    nextRunAt: g.armed ? new Date(plan.nextRunAtMs).toISOString() : null,
    lastAutoSweepAt: g.lastAutoSweepAtMs != null ? new Date(g.lastAutoSweepAtMs).toISOString() : null,
  };
}

export function fyOfDateKey(dateKey: string): { year: number; fiscalYear: string } {
  const m = /^(\d{4})-(\d{2})/.exec(dateKey ?? "");
  const calendarYear = m ? Number(m[1]) : 1970;
  const month = m ? Number(m[2]) : 1;
  const fyEndYear = month >= 4 ? calendarYear + 1 : calendarYear;
  return { year: fyEndYear, fiscalYear: `FY${fyEndYear}` };
}

const GOV_CUSTOMER_RE =
  /\b(ministry|government|govt|railways?|department|municipal|panchayat|navy|army|air\s+force|police)\b/i;

const PSU_CUSTOMER_RE =
  /\b(psu|navratna|maharatna|miniratna|nigam)\b|public\s+sector|authority\s+of\s+india|electricity\s+board/i;

const EXPORT_CUSTOMER_RE =
  /\b(export|exports|overseas|international|abroad|europe|european|germany|german|france|french|italy|uk|usa|britain|america|africa|dubai|singapore|australia|japan|china|bangladesh|nepal)\b|united states|united kingdom|middle east|sri lanka/i;

export function classifyCustomerType(
  clientName: string | null,
  title: string,
): "government" | "PSU" | "private" | "export" {
  const text = `${clientName ?? ""} ${title ?? ""}`;
  if (GOV_CUSTOMER_RE.test(text)) return "government";
  if (PSU_CUSTOMER_RE.test(text)) return "PSU";
  if (EXPORT_CUSTOMER_RE.test(text)) return "export";
  return "private";
}

const EPC_ORDER_RE = /\bepc\b|turn\s*key|engineering[,\s-]+procurement/i;

const MAINTENANCE_ORDER_RE = /\bmaintenance\b|\bamc\b|servicing|service\s+contract/i;

export function classifyOrderType(title: string): string {
  const t = title ?? "";
  if (EPC_ORDER_RE.test(t)) return "EPC / turnkey";
  if (MAINTENANCE_ORDER_RE.test(t)) return "Maintenance";
  return "Supply contract";
}

export function roundExecutionMonthsHalfAwayFromZero(months: number | null): number | null {
  if (months == null || !Number.isFinite(months)) return null;
  return months < 0 ? -Math.round(-months) : Math.round(months);
}

export interface OrderWinBridgeResult {

  resolved: number;

  written: number;

  skippedExisting: number;

  skippedUnresolved: number;

  skippedNoValue: number;

  error: string | null;
}

const ORDER_BRIDGE_SOURCE = "order-tracker bridge";
const ORDER_INTAKE_SOURCE = "order-tracker bridge (news-announced intake)";
const orderWinSourceRef = (orderWinId: string) => `orderwin:${orderWinId}`;

export async function bridgeOrderWinsToCompanyOrders(): Promise<OrderWinBridgeResult> {
  const result: OrderWinBridgeResult = {
    resolved: 0,
    written: 0,
    skippedExisting: 0,
    skippedUnresolved: 0,
    skippedNoValue: 0,
    error: null,
  };
  try {

    const wins = await db.orderWin.findMany({
      where: { ticker: { not: null } },
      orderBy: { occurredAt: "asc" },
    });

    const companyByTicker = new Map<string, { id: string } | null>();
    for (const w of wins) {
      const value = w.valueCr;
      if (value == null || !Number.isFinite(value) || value <= 0) {
        result.skippedNoValue++;
        continue;
      }
      const ticker = w.ticker;
      if (!ticker) {

        result.skippedUnresolved++;
        continue;
      }
      let company = companyByTicker.get(ticker);
      if (company === undefined) {
        company = await db.company.findUnique({ where: { ticker } });
        companyByTicker.set(ticker, company);
      }
      if (!company) {

        result.skippedUnresolved++;
        continue;
      }
      result.resolved++;
      const sourceRef = orderWinSourceRef(w.id);
      const existing = await db.companyOrder.findFirst({ where: { sourceRef } });
      if (existing) {
        result.skippedExisting++;
        continue;
      }
      await db.companyOrder.create({
        data: {
          companyId: company.id,

          announcedOn: w.dateKey,
          orderValueCr: value,
          customer: w.clientName?.trim() || "Undisclosed",
          customerType: classifyCustomerType(w.clientName, w.title),
          orderType: classifyOrderType(w.title),
          executionMonths: roundExecutionMonthsHalfAwayFromZero(w.executionMonths),
          expectedCompletion: w.dueDateKey ?? null,
          source: ORDER_BRIDGE_SOURCE,
          sourceRef,
          note: (w.title ?? "").slice(0, 300),
          flaggedEstimate: false,
        },
      });
      result.written++;
    }
    return result;
  } catch (e) {
    result.error = (e as Error).message?.slice(0, 160) ?? "bridge failed";
    return result;
  }
}

export interface OrderBookIntakeRebuildResult {

  companies: number;

  yearsUpserted: number;

  error: string | null;
}

export async function rebuildOrderBookIntakeYears(): Promise<OrderBookIntakeRebuildResult> {
  const result: OrderBookIntakeRebuildResult = { companies: 0, yearsUpserted: 0, error: null };
  try {
    const rows = await db.companyOrder.findMany({
      select: { companyId: true, announcedOn: true, orderValueCr: true },
    });

    const buckets = new Map<string, { companyId: string; year: number; fiscalYear: string; sum: number }>();
    for (const r of rows) {
      const fy = fyOfDateKey(r.announcedOn);
      const key = `${r.companyId}#${fy.year}`;
      const bucket = buckets.get(key);
      if (bucket) {
        bucket.sum += r.orderValueCr;
      } else {
        buckets.set(key, { companyId: r.companyId, year: fy.year, fiscalYear: fy.fiscalYear, sum: r.orderValueCr });
      }
    }
    const companies = new Set<string>();
    for (const b of buckets.values()) {

      const intakeCr = Number(b.sum.toFixed(2));
      await db.orderBookYear.upsert({
        where: { companyId_year: { companyId: b.companyId, year: b.year } },
        create: {
          companyId: b.companyId,
          year: b.year,
          fiscalYear: b.fiscalYear,

          orderBookCr: null,
          orderIntakeCr: intakeCr,
          source: ORDER_INTAKE_SOURCE,
        },

        update: { orderIntakeCr: intakeCr },
      });
      companies.add(b.companyId);
      result.yearsUpserted++;
    }
    result.companies = companies.size;
    return result;
  } catch (e) {
    result.error = (e as Error).message?.slice(0, 160) ?? "intake rebuild failed";
    return result;
  }
}
