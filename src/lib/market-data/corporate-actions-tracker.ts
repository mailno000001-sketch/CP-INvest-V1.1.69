import { aiClient, sdkWebSearch, type SearchHit } from "@/lib/ai/universal";
import { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { dedupeAndCreateMany, dedupeWhere } from "./persist-dedupe";

import { resolveCompanies, type ResolvedCompany } from "./company-resolver";
import { parseTransactionValueCr } from "./order-tracker";
import { istDateKey, extractOrderDateMs } from "@/lib/engine/order-tracking";
import { parseFeedDateMs } from "@/lib/market-data/exchange-feeds";
import { validateReportedCompany } from "@/lib/engine/company-name-guard";
import { valueAppearsInText } from "@/lib/engine/data-verification";

import { logVerification, logVerificationBatch, type VerificationEntry } from "@/lib/market-data/verification-service";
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
  actionImpactNote,
  classifyActionKind,
  computeActionStats,
  extractCompanyFromActionTitle,
  looksLikeCorporateAction,
  parseActionRatio,
  sanitizeActionRatio,
  CORPORATE_ACTION_KINDS,
  type CorporateActionKind,
  type CorporateActionStats,
  type ActionImpactNote,
} from "@/lib/engine/corporate-actions";
import { dedupeInsertAnnouncements } from "./announcement-mirror";

export const CA_SWEEP_MIN_INTERVAL_MS = 20 * 60_000;
export const SEARCH_GAP_MS = 120;
const SEARCH_NUM = 10;

const LLM_CHUNK_SIZE = 80;

const MAX_AGE_DAYS = 1095;

export const CA_WINDOW_DAYS = MAX_AGE_DAYS;
const RECENCY_DAYS = 90;
const RECENCY_BACKFILL_DAYS = 1095;
const LLM_PAYLOAD_CAP = 16_000;

export const SWEEP_QUERIES: string[] = [

  "site:bseindia.com corporate action announcement buyback",
  "site:nseindia.com corporate actions dividend bonus split",

  "site:nseindia.com corporate action buyback bonus split dividend",
  "site:bseindia.com corporate action announcement",

  "site:moneycontrol.com corporate action buyback dividend",
  "site:economictimes.indiatimes.com buyback rights issue India",

  '"company buyback" offer India NSE announced',
  '"board approves buyback" crore India stock',
  '"bonus issue" announced India stock NSE',
  '"stock split" announced India board approves',
  '"rights issue" announced India company crore',
  '"dividend declared" board India NSE BSE',

  '"record date" dividend India NSE BSE',
  "buyback record date India NSE announced",
  '"stock split" record date India board approved',
  '"bonus shares" record date India company',
  '"rights issue" record date India announced crore',

  "delisting company India SEBI announcement",
  "company name change India NSE BSE announcement",
  "AGM EGM board meeting India company notice",
  "interim dividend declared India company crore",
  "divestment acquisition India company board approves",

  "site:trendlyne.com corporate actions",
  "site:alphastreet.com corporate action buyback dividend",
  "site:goindiastocks.com corporate action announcement",
];

const CORE_QUERIES: string[] = SWEEP_QUERIES.filter((q) => !q.includes("site:"));

export const BACKFILL_TEMPLATES: readonly string[] = [
  'India company corporate action bonus split buyback {month} {year}',
  'India company dividend rights issue record date {month} {year}',
];

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function zai() {
  return aiClient();
}

const webSearch = (query: string, num = 8, recencyDays?: number): Promise<SearchHit[]> =>
  sdkWebSearch(query, num, recencyDays, { tag: "[ca-sweep]", propagateNotConfigured: false });

const KINDS: ReadonlySet<string> = new Set<string>(CORPORATE_ACTION_KINDS);

interface ExtractedAction {
  idx: number;
  company: string;
  kind: CorporateActionKind;
  valueCrore: number | null;
  ratio: string | null;
}

async function llmExtract(candidates: Array<{ name: string; snippet: string }>): Promise<ExtractedAction[] | null> {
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
            "You extract corporate-action facts from Indian stock-market news headlines and exchange announcements. " +
            "Use ONLY the provided text — never invent companies, numbers or ratios. Respond with STRICT JSON only, no markdown fences.",
        },
        {
          role: "user",
          content:
            `Items (JSON):\n${payload}\n\n` +
            "For EACH item announcing a BUYBACK / BONUS ISSUE / STOCK SPLIT / DIVIDEND / RIGHTS ISSUE / DELISTING / NAME CHANGE / AGM-EGM-BOARD-MEETING / ACQUISITION / DIVESTMENT by a listed company, return " +
            '{"idx": <item idx>, "company": "<company name as written>", "kind": "BUYBACK"|"BONUS"|"SPLIT"|"DIVIDEND"|"RIGHTS"|"DELISTING"|"NAME-CHANGE"|"AGM"|"ACQUISITION"|"DIVESTMENT", "valueCrore": <number or null>, "ratio": "<string or null>}.\n' +
            "Rules: company MUST be the specific company name as written — NEVER a generic description, NEVER the exchange, NEVER a headline fragment like \"The\" or a news-tail such as \"… Share Price Jumps After\"; if the item does not name the company, skip it.\n" +
            'valueCrore: buyback size / dividend payout / rights issue size / M&A deal size in ₹ crore when stated ("₹16,000-crore buyback" → 16000; "million" → value*0.1; "bn" → value*100; USD → null; per-share dividends → null).\n' +
            'ratio: bonus/split/rights ratio AS WRITTEN ("1:2", "2:1", "1:5") — null when not stated; NEVER a time ("10:36").\n' +
            "kind: BUYBACK = share repurchase; BONUS = bonus shares issued; SPLIT = face-value sub-division; DIVIDEND = dividend declared; RIGHTS = rights issue; DELISTING = exchange exit/delisting; NAME-CHANGE = company renaming; AGM = AGM/EGM/board-meeting notice; ACQUISITION = company acquiring/taking over another business; DIVESTMENT = company selling a business/division/subsidiary. Announcements of results, order wins or insider trades are NOT corporate actions — skip them.\n" +
            "Output: a JSON array, possibly empty.",
        },
      ],
      temperature: 0.1,
      thinking: { type: "disabled" },
    });
    const raw = completion.choices[0]?.message?.content ?? "";
    const arrMatch = raw.match(/\[[\s\S]*\]/);
    if (!arrMatch) return null;
    const parsed = JSON.parse(arrMatch[0]) as ExtractedAction[];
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
      kind: (typeof x.kind === "string" && KINDS.has(x.kind) ? x.kind : classifyActionKind(candidates[x.idx]?.name ?? "") ?? "DIVIDEND") as CorporateActionKind,
      valueCrore:
        typeof x.valueCrore === "number" && Number.isFinite(x.valueCrore) && x.valueCrore > 0 ? x.valueCrore : null,
      ratio: typeof x.ratio === "string" && /^\d+:\d+$/.test(x.ratio) ? x.ratio : null,
    }));
  } catch (err) {
    console.error("[ca-sweep] LLM extraction failed:", (err as Error).message?.slice(0, 120));
    return null;
  }
}

export const BUYBACK_FINAL_SIZE_MAX_CR = 1_000_000;
const BUYBACK_FINAL_PRICE_MAX_RUPEES = 10_000_000;

export interface BuybackFacts {

  isCompletionMention: boolean;
  recordDateKey: string | null;
  exDateKey: string | null;

  finalSizeCr: number | null;

  finalPriceRupees: number | null;

  tenderedPct: number | null;
}

const BB_MONTH_NUM: Record<string, number> = {
  jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8,
  sept: 9, sep: 9, oct: 10, nov: 11, dec: 12,
};
for (const [full, abbr] of [
  ["january", "jan"], ["february", "feb"], ["march", "mar"], ["april", "apr"],
  ["june", "jun"], ["july", "jul"], ["august", "aug"], ["september", "sept"],
  ["october", "oct"], ["november", "nov"], ["december", "dec"],
] as const) {
  BB_MONTH_NUM[full] = BB_MONTH_NUM[abbr];
}

const pad2 = (n: number): string => String(n).padStart(2, "0");

export function parseBuybackDateKey(text: string): string | null {
  if (!text) return null;
  const maxYear = new Date().getUTCFullYear() + 2;
  const months =
    "(january|february|march|april|may|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sept|sep|oct|nov|dec)";

  let m = text.match(new RegExp(`\\b${months}\\.?,?\\s+(\\d{1,2})(?:st|nd|rd|th)?,?\\s+(\\d{4})\\b`, "i"));
  if (m) {
    const mo = BB_MONTH_NUM[m[1].toLowerCase()];
    const d = Number(m[2]);
    const y = Number(m[3]);
    if (mo && d >= 1 && d <= 31 && y >= 1990 && y <= maxYear) return `${y}-${pad2(mo)}-${pad2(d)}`;
  }

  m = text.match(new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?\\s+${months}\\.?,?\\s+(\\d{4})\\b`, "i"));
  if (m) {
    const mo = BB_MONTH_NUM[m[2].toLowerCase()];
    const d = Number(m[1]);
    const y = Number(m[3]);
    if (mo && d >= 1 && d <= 31 && y >= 1990 && y <= maxYear) return `${y}-${pad2(mo)}-${pad2(d)}`;
  }

  m = text.match(/\b(\d{1,2})[/\-.](\d{1,2})[/\-.](\d{4})\b/);
  if (m) {
    const d = Number(m[1]);
    const mo = Number(m[2]);
    const y = Number(m[3]);
    if (mo >= 1 && mo <= 12 && d >= 1 && d <= 31 && y >= 1990 && y <= maxYear) return `${y}-${pad2(mo)}-${pad2(d)}`;
  }

  m = text.match(/\b(\d{4})-(\d{2})-(\d{2})\b/);
  if (m) {
    const y = Number(m[1]);
    const mo = Number(m[2]);
    const d = Number(m[3]);
    if (mo >= 1 && mo <= 12 && d >= 1 && d <= 31 && y >= 1990 && y <= maxYear) return `${y}-${pad2(mo)}-${pad2(d)}`;
  }
  return null;
}

function dateNearLabel(text: string, labelRe: RegExp): string | null {
  const m = labelRe.exec(text);
  if (!m) return null;
  return parseBuybackDateKey(text.slice(m.index + m[0].length, m.index + m[0].length + 90));
}

function isBuybackCompletionMention(text: string): boolean {
  const bb = "(?:buyback|buy-back|buy back|repurchase)";
  const done = "(?:complet\\w+|conclud\\w+|clos(?:e|es|ed|ing)|finish\\w+|end(?:s|ed|ing)?)";
  return (
    new RegExp(`\\b${bb}\\b[^.\\n]{0,140}\\b${done}\\b`, "i").test(text) ||
    new RegExp(`\\b${done}\\b[^.\\n]{0,140}\\b${bb}\\b`, "i").test(text)
  );
}

function parseBuybackFinalSizeCr(text: string): number | null {
  const verbRe = /\b(?:bought\s+back|repurchased|purchased|acquired|bought)\b/gi;
  for (const m of text.matchAll(verbRe)) {
    const idx = m.index ?? 0;
    const win = text.slice(Math.max(0, idx - 40), Math.min(text.length, idx + m[0].length + 90));
    const fig = win.match(/(?:₹|rs\.?\s*|inr\s*)\s*([\d,]+(?:\.\d+)?)\s*(?:crore|crores|cr)\b/i);
    if (fig) {
      const n = Number(fig[1].replace(/,/g, ""));
      if (Number.isFinite(n)) return n;
    }
  }
  return null;
}

function parseBuybackFinalPriceRupees(text: string): number | null {
  const m = text.match(
    /\b(?:final|discovered|average)\s+(?:buyback\s+)?price\b[^.\n]{0,50}?(?:₹|rs\.?\s*|inr\s*)\s*([\d,]+(?:\.\d+)?)\s*(?:per\s+share|\/\s*share|each\s+share)/i,
  );
  if (!m) return null;
  const n = Number(m[1].replace(/,/g, ""));
  return Number.isFinite(n) ? n : null;
}

function parseBuybackTenderedPct(text: string): number | null {
  let m = text.match(/([\d,]+(?:\.\d+)?)\s*%[^.\n]{0,60}?\b(?:tendered|accepted)\b/i);
  if (!m) m = text.match(/\b(?:tendered|acceptance)\b[^.\n]{0,60}?([\d,]+(?:\.\d+)?)\s*%/i);
  if (!m) return null;
  const n = Number(m[1].replace(/,/g, ""));
  return Number.isFinite(n) ? n : null;
}

export function parseBuybackFactsFromText(text: string): BuybackFacts {
  const t = text ?? "";
  const isCompletionMention = isBuybackCompletionMention(t);
  return {
    isCompletionMention,
    recordDateKey: dateNearLabel(t, /\brecord\s+dates?\b/i),
    exDateKey: dateNearLabel(t, /\bex[-\s]?dates?\b/i),
    finalSizeCr: isCompletionMention ? parseBuybackFinalSizeCr(t) : null,
    finalPriceRupees: isCompletionMention ? parseBuybackFinalPriceRupees(t) : null,
    tenderedPct: isCompletionMention ? parseBuybackTenderedPct(t) : null,
  };
}

export interface BuybackFactReject {
  field: "finalSizeCr" | "finalPriceRupees" | "tenderedPct";
  value: number;
  reason: string;
}

export function sanitizeBuybackFacts(f: BuybackFacts): { facts: BuybackFacts; rejects: BuybackFactReject[] } {
  const out: BuybackFacts = { ...f };
  const rejects: BuybackFactReject[] = [];
  if (out.finalSizeCr != null && !(out.finalSizeCr >= 0 && out.finalSizeCr < BUYBACK_FINAL_SIZE_MAX_CR)) {
    rejects.push({
      field: "finalSizeCr",
      value: out.finalSizeCr,
      reason: `final bought-back size ₹${out.finalSizeCr} cr outside the sanity band [0, ${BUYBACK_FINAL_SIZE_MAX_CR}) — NOT implemented`,
    });
    out.finalSizeCr = null;
  }
  if (out.finalPriceRupees != null && !(out.finalPriceRupees > 0 && out.finalPriceRupees < BUYBACK_FINAL_PRICE_MAX_RUPEES)) {
    rejects.push({
      field: "finalPriceRupees",
      value: out.finalPriceRupees,
      reason: `final price ₹${out.finalPriceRupees} per share outside the sanity band (0, ${BUYBACK_FINAL_PRICE_MAX_RUPEES}) — NOT implemented`,
    });
    out.finalPriceRupees = null;
  }
  if (out.tenderedPct != null && !(out.tenderedPct >= 0 && out.tenderedPct <= 100)) {
    rejects.push({
      field: "tenderedPct",
      value: out.tenderedPct,
      reason: `tendered/acceptance ${out.tenderedPct}% outside the sanity band [0, 100] — NOT implemented`,
    });
    out.tenderedPct = null;
  }
  return { facts: out, rejects };
}

export interface BuybackTargetRow {
  id: string;
  ticker: string | null;
  kind: string;
  dateKey: string;
  occurredAt: Date;
  createdAt: Date;
  valueCr: number | null;
  recordDateKey: string | null;
  exDateKey: string | null;
  finalSizeCr: number | null;
  finalPriceRupees: number | null;
  tenderedPct: number | null;
  title: string;
  snippet: string | null;
}

export function matchBuybackCompletionTarget(
  mention: { ticker: string; dateKey: string },
  candidates: BuybackTargetRow[],
): BuybackTargetRow | null {
  const pool = candidates.filter(
    (r) =>
      r.ticker === mention.ticker &&
      r.kind === "BUYBACK" &&
      r.dateKey < mention.dateKey &&
      r.finalSizeCr == null &&
      r.finalPriceRupees == null &&
      r.tenderedPct == null &&
      !isBuybackCompletionMention(`${r.title} ${r.snippet ?? ""}`),
  );
  if (pool.length === 0) return null;
  const withSize = pool.filter((r) => r.valueCr != null);
  const ranked = (withSize.length > 0 ? withSize : pool).slice().sort(
    (a, b) =>
      b.dateKey.localeCompare(a.dateKey) ||
      b.occurredAt.getTime() - a.occurredAt.getTime() ||
      b.createdAt.getTime() - a.createdAt.getTime(),
  );
  return ranked[0] ?? null;
}

interface BuybackMention {
  ticker: string;
  dateKey: string;
  facts: BuybackFacts;
}

function collectBuybackMentions(
  rows: Array<{ ticker: string | null; dateKey: string; title: string; snippet: string | null }>,
): BuybackMention[] {
  const out: BuybackMention[] = [];
  for (const r of rows) {
    if (!r.ticker) continue;
    const facts = parseBuybackFactsFromText(`${r.title} ${r.snippet ?? ""}`);
    if (
      !facts.isCompletionMention &&
      facts.recordDateKey == null &&
      facts.exDateKey == null &&
      facts.finalSizeCr == null &&
      facts.finalPriceRupees == null &&
      facts.tenderedPct == null
    ) {
      continue;
    }
    out.push({ ticker: r.ticker, dateKey: r.dateKey, facts });
  }
  return out;
}

async function applyBuybackCompletions(mentions: BuybackMention[]): Promise<number> {
  let applied = 0;
  for (const m of mentions) {
    const hasFinalFacts =
      m.facts.finalSizeCr != null || m.facts.finalPriceRupees != null || m.facts.tenderedPct != null;
    if (!hasFinalFacts && m.facts.recordDateKey == null && m.facts.exDateKey == null) continue;
    let candidates: BuybackTargetRow[] = [];
    try {
      candidates = (await db.corporateActionRow.findMany({
        where: { ticker: m.ticker, kind: "BUYBACK", dateKey: { lt: m.dateKey } },
        orderBy: [{ dateKey: "desc" }, { occurredAt: "desc" }],
      })) as BuybackTargetRow[];
    } catch (e) {
      console.warn("[ca-sweep] T7.6 candidate read failed:", (e as Error).message?.slice(0, 120));
      continue;
    }
    const target = matchBuybackCompletionTarget(m, candidates);
    if (!target) {

      const alreadyApplied = candidates.some(
        (r) =>
          (m.facts.finalSizeCr != null && r.finalSizeCr === m.facts.finalSizeCr) ||
          (m.facts.finalPriceRupees != null && r.finalPriceRupees === m.facts.finalPriceRupees) ||
          (m.facts.tenderedPct != null && r.tenderedPct === m.facts.tenderedPct),
      );
      if (hasFinalFacts && !alreadyApplied) {
        console.warn(
          `[ca-sweep] T7.6: buyback completion mention for ${m.ticker} on ${m.dateKey} matched no open buyback row — nothing stored (honest abstain)`,
        );
        void logVerification({
          entityKind: "corporate-action",
          entityKey: `${m.ticker} | BUYBACK completion ${m.dateKey}`,
          verdict: "UNVERIFIED",
          reason:
            "completion mention matched no open BUYBACK row for the ticker (rule: same ticker + BUYBACK + strictly earlier + still open + not itself a completion) — the final facts were NOT stored; no match is ever guessed",
          values: {
            finalSizeCr: m.facts.finalSizeCr,
            finalPriceRupees: m.facts.finalPriceRupees,
            tenderedPct: m.facts.tenderedPct,
          },
        });
      }
      continue;
    }
    const { facts, rejects } = sanitizeBuybackFacts(m.facts);
    for (const r of rejects) {
      console.warn(`[ca-sweep] T7.6 band: ${r.reason}`);
      void logVerification({
        entityKind: "corporate-action",
        entityKey: `${m.ticker} | BUYBACK ${target.dateKey}`,
        verdict: "REJECTED",
        field: r.field,
        reason: r.reason,
        values: { value: r.value },
      });
    }
    const data: Prisma.CorporateActionRowUpdateInput = {};
    if (facts.recordDateKey != null && facts.recordDateKey !== target.recordDateKey) data.recordDateKey = facts.recordDateKey;
    if (facts.exDateKey != null && facts.exDateKey !== target.exDateKey) data.exDateKey = facts.exDateKey;
    if (facts.finalSizeCr != null && facts.finalSizeCr !== target.finalSizeCr) data.finalSizeCr = facts.finalSizeCr;
    if (facts.finalPriceRupees != null && facts.finalPriceRupees !== target.finalPriceRupees) {
      data.finalPriceRupees = facts.finalPriceRupees;
    }
    if (facts.tenderedPct != null && facts.tenderedPct !== target.tenderedPct) data.tenderedPct = facts.tenderedPct;
    if (Object.keys(data).length === 0) continue;
    try {
      await db.corporateActionRow.update({ where: { id: target.id }, data });
      applied++;
      console.log(
        `[ca-sweep] T7.6: buyback completion facts applied to the ${m.ticker} buyback announced ${target.dateKey} (${Object.keys(data).join(", ")})`,
      );
    } catch (e) {
      console.warn("[ca-sweep] T7.6 completion update failed:", (e as Error).message?.slice(0, 120));
    }
  }
  return applied;
}

function regexExtract(candidates: Array<SearchHit & { text: string }>): ExtractedAction[] {
  const out: ExtractedAction[] = [];
  candidates.forEach((c, idx) => {
    const kind = classifyActionKind(c.text);
    if (kind == null) return;
    const company = extractCompanyFromActionTitle(c.name) ?? extractCompanyFromActionTitle(c.snippet ?? "");
    if (!company) return;
    out.push({
      idx,
      company: company.slice(0, 120),
      kind,
      valueCrore: kind === "BONUS" || kind === "SPLIT" ? null : parseTransactionValueCr(c.text),
      ratio: parseActionRatio(c.text),
    });
  });
  return out;
}

async function persistActions(rows: Prisma.CorporateActionRowCreateManyInput[]): Promise<number> {
  return dedupeAndCreateMany(rows, {
    findExisting: () => db.corporateActionRow.findMany(dedupeWhere(rows)),
    createMany: (fresh) => db.corporateActionRow.createMany({ data: fresh }).then((r) => r.count),
  });
}

async function mirrorAnnouncements(rows: Prisma.CorporateActionRowCreateManyInput[]): Promise<number> {
  const withTicker = rows.filter(
    (r): r is Prisma.CorporateActionRowCreateManyInput & { ticker: string } => typeof r.ticker === "string" && !!r.ticker,
  );
  if (withTicker.length === 0) return 0;
  const annRows: Prisma.AnnouncementCreateManyInput[] = withTicker.map((r) => ({
    ticker: r.ticker,
    companyName: r.companyName,
    dateKey: r.dateKey,
    occurredAt: r.occurredAt,
    category: "corporate-action",
    title: (r.title ?? "").slice(0, 240),
    snippet: `${r.kind}${r.valueCr != null ? ` ₹${r.valueCr} cr` : ""}${r.ratio != null ? ` (ratio ${r.ratio})` : ""}`.slice(0, 400),
    url: r.sourceUrl ?? null,

    source: r.source,
    sourceRef: r.valueCr != null ? `value:${r.valueCr}` : null,
  }));

  return dedupeInsertAnnouncements("corporate-action", annRows);
}

export interface CorporateActionSweepResult {
  ok: boolean;
  searches: number;
  hits: number;
  candidates: number;
  persisted: number;
  announcements: number;
  unresolved: number;

  rejected: number;

  exchangeFeed: string | null;

  nseCsv?: { rows: number; persisted: number; note: string } | null;
  llm: "used" | "fallback" | "skipped";

  backfill?: { months: number; searches: number; hits: number } | null;

  buybackCompletions?: number;
  error?: string;
}

const CA_SWEEP_GLOBAL = globalThis as typeof globalThis & {
  __ccCaSweepClock?: number;
  __ccCaSweepInFlight?: Promise<CorporateActionSweepResult> | null;
};
const caSweepLastAt = (): number => CA_SWEEP_GLOBAL.__ccCaSweepClock ?? 0;
const caSweepSetLastAt = (ms: number): void => {
  CA_SWEEP_GLOBAL.__ccCaSweepClock = ms;
};
const caSweepInFlight = (): Promise<CorporateActionSweepResult> | null =>
  CA_SWEEP_GLOBAL.__ccCaSweepInFlight ?? null;
const caSweepSetInFlight = (p: Promise<CorporateActionSweepResult> | null): void => {
  CA_SWEEP_GLOBAL.__ccCaSweepInFlight = p;
};

export function getLastSweepMs(): number {
  return caSweepLastAt();
}

export function sweepCorporateActions(options?: { force?: boolean; backfill?: boolean }): Promise<CorporateActionSweepResult> {
  const force = options?.force === true;
  const backfill = options?.backfill === true;
  const inflight = caSweepInFlight();
  if (inflight) return inflight;
  if (!force && Date.now() - caSweepLastAt() < CA_SWEEP_MIN_INTERVAL_MS) {
    return Promise.resolve({
      ok: true, searches: 0, hits: 0, candidates: 0, persisted: 0, announcements: 0, unresolved: 0, rejected: 0,
      exchangeFeed: null, llm: "skipped", backfill: null, error: "rate-limited (swept recently)",
    });
  }
  const sweepPromise = (async (): Promise<CorporateActionSweepResult> => {
    const now = Date.now();
    const allHits: SearchHit[] = [];
    let searches = 0;

    let poolHasSearchHits = false;

    let nseCsv: CorporateActionSweepResult["nseCsv"] = null;
    let directAnswered = false;
    try {
      const { fetchNseCorpActionsDirect } = await import("./nse-corp-actions");
      const direct = await fetchNseCorpActionsDirect();
      directAnswered = direct.ok;
      nseCsv = { rows: direct.rowsSeen, persisted: direct.rowsWritten, note: direct.note };
      console.log(`[ca-sweep] NSE corp-actions CSV leg: ${direct.rowsWritten} row(s) persisted (${direct.ok ? "ok" : "degraded"})${direct.ok ? " — the AI search battery is SKIPPED (the exchange calendar is the sweep)" : ""}`);
    } catch (e) {
      nseCsv = { rows: 0, persisted: 0, note: `NSE corp-actions CSV leg failed: ${(e as Error).message?.slice(0, 120)}` };
    }

    let backfillInfo: CorporateActionSweepResult["backfill"] = null;
    if (backfill) {
      try {
        const buckets = await pendingHistoryBuckets(BACKFILL_STORE_KEYS.corporateActions, CA_WINDOW_DAYS);
        if (buckets.length > 0) {
          let bfSearches = 0;
          let bfHits = 0;
          const perBucketHits: Record<string, number> = {};
          console.log(`[ca-sweep] history backfill leg: ${buckets.length} month(s), ${buckets[0].label} → ${buckets[buckets.length - 1].label}`);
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
          if (bfHits > 0) poolHasSearchHits = true;
          await markHistoryBucketsSwept(BACKFILL_STORE_KEYS.corporateActions, buckets.map((b) => b.key), { searches: bfSearches, hits: bfHits }, 0, perBucketHits);
          backfillInfo = { months: buckets.length, searches: bfSearches, hits: bfHits };
          console.log(`[ca-sweep] history backfill leg done: ${bfSearches} searches · ${bfHits} hits`);
        }
      } catch (e) {
        console.warn("[ca-sweep] history backfill leg failed (continuing):", (e as Error).message?.slice(0, 120));
      }
    }

    let exchangeFeedNote: string | null = null;

    const liveFeedUrls = new Set<string>();
    try {
      const { tryExchangeAnnouncements } = await import("./exchange-feeds");
      const feed = await tryExchangeAnnouncements();
      exchangeFeedNote = feed.note;
      if (feed.bse && feed.bse.length > 0) {
        for (const a of feed.bse) {

          const url = a.url ?? "";
          liveFeedUrls.add(url || `${a.title}|${a.date}`);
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
      exchangeFeedNote = "BSE direct feed unavailable (import/fetch failed) — search-only sweep";
    }

    const totalPlanned = SWEEP_QUERIES.length + CORE_QUERIES.length;
    if (directAnswered) {

      console.log(`[ca-sweep] deterministic-first: skipping the ${totalPlanned}-query search battery (the NSE calendar corpus is the sweep)`);
    } else {
    for (const q of SWEEP_QUERIES) {
      const hits = await webSearch(q, SEARCH_NUM, RECENCY_DAYS);
      searches++;
      if (hits.length > 0) poolHasSearchHits = true;
      allHits.push(...hits);

      if (searches < totalPlanned && hits.length > 0) await sleep(SEARCH_GAP_MS);
    }

    for (const q of CORE_QUERIES) {
      const hits = await webSearch(q, SEARCH_NUM, RECENCY_BACKFILL_DAYS);
      searches++;
      if (hits.length > 0) poolHasSearchHits = true;
      allHits.push(...hits);
      if (searches < totalPlanned && hits.length > 0) await sleep(SEARCH_GAP_MS);
    }
    }

    const seenUrl = new Set<string>();
    const candidates: Array<SearchHit & { text: string }> = [];
    for (const h of allHits) {
      const key = h.url || `${h.name}|${h.date}`;
      if (!key || seenUrl.has(key)) continue;
      seenUrl.add(key);
      const text = `${h.name} ${h.snippet}`;
      if (!looksLikeCorporateAction(text)) continue;
      candidates.push({ ...h, text });
    }

    const batch = candidates;

    let llm: CorporateActionSweepResult["llm"] = "fallback";
    const extracted: ExtractedAction[] = [];
    let start = 0;

    const regexOnly = directAnswered && !poolHasSearchHits;
    for (const chunk of chunkByPayloadBudget(batch, LLM_PAYLOAD_CAP, LLM_CHUNK_SIZE)) {
      let chunkEx: ExtractedAction[] | null = regexOnly ? null : await llmExtract(chunk);
      if (chunkEx != null) {
        llm = "used";
      } else {
        chunkEx = regexExtract(chunk);
      }
      extracted.push(...chunkEx.map((e) => ({ ...e, idx: e.idx + start })));
      start += chunk.length;
    }

    const rows: Prisma.CorporateActionRowCreateManyInput[] = [];
    let rejected = 0;
    const validatedNames: string[] = [];

    const bbFactsByRow = new Map<Prisma.CorporateActionRowCreateManyInput, BuybackFacts>();
    const buybackMentions: BuybackMention[] = [];
    for (const ex of extracted) {
      if (!ex.company) continue;
      const companyCheck = validateReportedCompany(ex.company);
      if (!companyCheck.ok) {
        rejected++;
        console.warn(`[ca-sweep] dropped candidate: ${companyCheck.reason}`);
        continue;
      }
      validatedNames.push(companyCheck.name);
      const hit = batch[ex.idx];
      if (!hit) continue;

      const rawText = `${hit.name ?? ""} ${hit.snippet ?? ""}`;

      const bbFacts = ex.kind === "BUYBACK" ? parseBuybackFactsFromText(rawText) : null;

      const effectiveValueCrore = bbFacts?.isCompletionMention ? null : ex.valueCrore;
      const valueCheck = valueAppearsInText(effectiveValueCrore, rawText);
      if (!valueCheck.pass) {
        rejected++;
        console.warn(`[ca-sweep] value gate: ${valueCheck.detail}`);
        void logVerification({
          entityKind: "corporate-action",
          entityKey: `${companyCheck.name} | ${ex.kind}`,
          verdict: "REJECTED",
          field: "valueCr",
          reason: `${valueCheck.detail} — the LLM-extracted value was NOT implemented (the action row is kept; its stored value, if any, comes only from the text-parsed figure)`,
          values: { extracted: effectiveValueCrore },
        });
      }
      const row: Prisma.CorporateActionRowCreateManyInput & { __idx: number } = {
        ticker: null,
        companyName: companyCheck.name,
        kind: ex.kind,
        dateKey: "",
        occurredAt: new Date(0),
        valueCr: valueCheck.pass ? effectiveValueCrore : null,
        ratio: ex.ratio,

        recordDateKey: bbFacts && !bbFacts.isCompletionMention ? bbFacts.recordDateKey : null,
        exDateKey: bbFacts && !bbFacts.isCompletionMention ? bbFacts.exDateKey : null,
        title: (hit.name || "Corporate action").slice(0, 240),
        snippet: (hit.snippet || "").slice(0, 400) || null,
        sourceUrl: hit.url || null,

        source: liveFeedUrls.has(hit.url || `${hit.name}|${hit.date}`)
          ? "BSE announcements (live feed)"
          : `z-ai web search (${hit.host_name || "news"})`,
        sector: null,
        marketCapCr: null,
        __idx: ex.idx,
      };
      rows.push(row);
      if (bbFacts) bbFactsByRow.set(row, bbFacts);
    }
    let unresolved = 0;
    let dateRejected = 0;
    const rejectedLogsDate: VerificationEntry[] = [];
    let resolutions: Map<string, ResolvedCompany | null> = new Map();
    try {
      resolutions = await resolveCompanies(validatedNames);
    } catch (e) {
      console.error("[ca-sweep] name resolution failed:", (e as Error).message?.slice(0, 120));
    }
    const keptRows: Array<Prisma.CorporateActionRowCreateManyInput & { __idx?: number }> = [];
    for (const row of rows as Array<Prisma.CorporateActionRowCreateManyInput & { __idx?: number }>) {
      const idx = row.__idx ?? -1;
      delete row.__idx;
      const hit = idx >= 0 ? batch[idx] : undefined;
      let at: number | null = null;
      if (hit?.date) {

        const d = parseFeedDateMs(hit.date);
        if (d != null) {
          const ageDays = (now - d) / 86_400_000;
          if (ageDays >= -1 && ageDays <= MAX_AGE_DAYS) at = d;
        }
      }
      if (at == null && hit != null) {

        const d = extractOrderDateMs(`${hit.name ?? ""} ${hit.snippet ?? ""}`, now);
        if (d != null) {
          const ageDays = (now - d) / 86_400_000;
          if (ageDays >= -1 && ageDays <= MAX_AGE_DAYS) at = d;
        }
      }
      if (at == null) {

        dateRejected++;
        rejectedLogsDate.push({
          entityKind: "corporate-action",
          entityKey: `${row.companyName} | ${row.kind}`,
          verdict: "REJECTED",
          field: "dateKey",
          reason: "no parseable action date (hit date and text date both absent/out-of-window) — row WITHHELD rather than stamped with the import date (a wrong date is wrong data)",
          values: { kind: row.kind, valueCr: row.valueCr ?? null, title: (row.title as string | null)?.slice(0, 120) ?? null },
        });
        continue;
      }
      const atFinal: number = at;
      const res = resolutions.get(row.companyName) ?? null;
      if (!res) unresolved++;
      const kind = row.kind as CorporateActionKind;
      row.ticker = res?.ticker ?? null;
      row.sector = res?.sector ?? null;
      row.marketCapCr = res?.marketCapCr ?? null;
      row.dateKey = istDateKey(atFinal);
      row.occurredAt = new Date(atFinal);

      const bb = kind === "BUYBACK" ? bbFactsByRow.get(row) : undefined;
      if (
        bb &&
        row.ticker &&
        (bb.isCompletionMention ||
          bb.recordDateKey != null ||
          bb.exDateKey != null ||
          bb.finalSizeCr != null ||
          bb.finalPriceRupees != null ||
          bb.tenderedPct != null)
      ) {
        buybackMentions.push({ ticker: row.ticker, dateKey: istDateKey(atFinal), facts: bb });
      }

      row.valueCr =
        kind === "BONUS" || kind === "SPLIT" || bb?.isCompletionMention === true
          ? null
          : row.valueCr ?? (hit ? parseTransactionValueCr(hit.text) : null);

      const ratioKind = kind === "BONUS" || kind === "SPLIT" || kind === "RIGHTS";
      const rawRatio = row.ratio ?? (ratioKind && hit ? parseActionRatio(hit.text) : null);
      row.ratio = sanitizeActionRatio(rawRatio, hit?.text ?? "");
      keptRows.push(row);
    }

    if (dateRejected > 0) {
      console.warn(
        `[ca-sweep] ${dateRejected} undated candidate(s) withheld — never stamped with the import date (see VerificationLog)`,
      );
      try {
        await logVerificationBatch(rejectedLogsDate);
      } catch {
      }
    }

    let persisted = 0;
    let announcements = 0;
    try {
      persisted = await persistActions(keptRows);
      announcements = await mirrorAnnouncements(keptRows);
    } catch (e) {
      console.error("[ca-sweep] persist failed:", (e as Error).message?.slice(0, 160));
      caSweepSetLastAt(now);
      return {
        ok: false, searches, hits: allHits.length, candidates: batch.length, persisted, announcements,
        unresolved, rejected, exchangeFeed: exchangeFeedNote, nseCsv, llm, backfill: backfillInfo, buybackCompletions: 0, error: (e as Error).message?.slice(0, 160) ?? "persist failed",
      };
    }

    let buybackCompletions = 0;
    try {
      buybackCompletions = await applyBuybackCompletions(buybackMentions);
    } catch (e) {
      console.warn("[ca-sweep] T7.6 buyback-completion pass failed (continuing):", (e as Error).message?.slice(0, 120));
    }

    if (backfillInfo) {
      try {
        await markHistoryBucketsSwept(BACKFILL_STORE_KEYS.corporateActions, [], { searches: 0, hits: 0 }, persisted);
      } catch {
      }
    }
    caSweepSetLastAt(Date.now());
    console.log(
      `[ca-sweep] done: ${searches} searches · ${allHits.length} hits · ${batch.length} candidates · ${persisted} actions persisted · ${unresolved} unresolved · ${rejected} rejected (quality guards) · ${buybackCompletions} buyback-completion update(s) · llm=${llm} · ${exchangeFeedNote ?? "no exchange-feed note"}`,
    );
    return { ok: true, searches, hits: allHits.length, candidates: batch.length, persisted, announcements, unresolved, rejected, exchangeFeed: exchangeFeedNote, nseCsv, llm, backfill: backfillInfo, buybackCompletions };
  })().finally(() => {
    caSweepSetInFlight(null);
  });
  caSweepSetInFlight(sweepPromise);
  return sweepPromise;
}

export interface CorporateActionRowOut {
  id: string;
  ticker: string | null;
  companyName: string;
  kind: CorporateActionKind;
  dateKey: string;
  occurredAt: string;
  valueCr: number | null;
  ratio: string | null;

  recordDateKey: string | null;
  exDateKey: string | null;
  finalSizeCr: number | null;
  finalPriceRupees: number | null;
  tenderedPct: number | null;
  title: string;
  snippet: string | null;
  sourceUrl: string | null;
  source: string;
  sector: string | null;
  marketCapCr: number | null;
  impact: ActionImpactNote;
}

export interface CorporateActionQuery {
  days: number;
  kind: CorporateActionKind | null;
  ticker: string | null;
  search: string | null;
  limit: number;
}

function daysAgoDateKey(days: number): string {
  return istDateKey(Date.now() - days * 86_400_000);
}

export async function getCorporateActionsState(q: CorporateActionQuery): Promise<{
  actions: CorporateActionRowOut[];
  stats: CorporateActionStats;
  lastSweepAt: string | null;
  sweepStale: boolean;
  backfill: BackfillStatus;
}> {
  const now = Date.now();
  const backfill = await sharedBackfillStatus(BACKFILL_STORE_KEYS.corporateActions, CA_WINDOW_DAYS);
  const cutoffKey = daysAgoDateKey(q.days);
  const where: Prisma.CorporateActionRowWhereInput = {
    dateKey: { gte: cutoffKey },
    ...(q.kind ? { kind: q.kind } : {}),
    ...(q.ticker ? { ticker: q.ticker } : {}),
    ...(q.search
      ? {
          OR: [
            { companyName: { contains: q.search } },
            { title: { contains: q.search } },
            { snippet: { contains: q.search } },
            ...(q.search.match(/^[A-Z0-9\-&.]{2,}$/) ? [{ ticker: { contains: q.search } }] : []),
          ],
        }
      : {}),
  };

  const [dbRows, lastAction] = await Promise.all([
    db.corporateActionRow.findMany({
      where,
      orderBy: [{ dateKey: "desc" }, { occurredAt: "desc" }],
      take: Math.min(500, Math.max(20, q.limit)),
    }),
    db.corporateActionRow.findFirst({ orderBy: { createdAt: "desc" }, select: { createdAt: true } }),
  ]);

  const liveTickers = [...new Set(dbRows.map((r) => r.ticker).filter((t): t is string => t != null))];
  const liveRows = liveTickers.length
    ? await db.liveStock.findMany({ where: { ticker: { in: liveTickers } }, select: { ticker: true, marketCapCr: true } })
    : [];
  const liveMcap = new Map(liveRows.map((l) => [l.ticker, l.marketCapCr]));

  const actions: CorporateActionRowOut[] = dbRows.map((r) => {
    const kind = (KINDS.has(r.kind) ? r.kind : "DIVIDEND") as CorporateActionKind;
    const mcap = liveMcap.get(r.ticker ?? "") ?? r.marketCapCr ?? null;
    const engineAction = {
      id: r.id,
      ticker: r.ticker,
      companyName: r.companyName,
      kind,
      dateMs: r.occurredAt.getTime(),
      valueCr: r.valueCr,
      ratio: r.ratio,
      title: r.title,
      sourceUrl: r.sourceUrl ?? "",
    };
    return {
      id: r.id,
      ticker: r.ticker,
      companyName: r.companyName,
      kind,
      dateKey: r.dateKey,
      occurredAt: r.occurredAt.toISOString(),
      valueCr: r.valueCr,
      ratio: r.ratio,
      recordDateKey: r.recordDateKey,
      exDateKey: r.exDateKey,
      finalSizeCr: r.finalSizeCr,
      finalPriceRupees: r.finalPriceRupees,
      tenderedPct: r.tenderedPct,
      title: r.title,
      snippet: r.snippet,
      sourceUrl: r.sourceUrl,
      source: r.source,
      sector: r.sector,
      marketCapCr: mcap,
      impact: actionImpactNote(engineAction, mcap),
    };
  });

  const windowRows = await db.corporateActionRow.findMany({
    where,
    select: { id: true, ticker: true, companyName: true, kind: true, dateKey: true, occurredAt: true, valueCr: true, ratio: true, title: true, sourceUrl: true },
    orderBy: { dateKey: "desc" },
  });
  const stats = computeActionStats(
    windowRows.map((r) => ({
      id: r.id,
      ticker: r.ticker,
      companyName: r.companyName,
      kind: (KINDS.has(r.kind) ? r.kind : "DIVIDEND") as CorporateActionKind,
      dateMs: r.occurredAt.getTime(),
      valueCr: r.valueCr,
      ratio: r.ratio,
      title: r.title,
      sourceUrl: r.sourceUrl ?? "",
    })),
    now,
  );

  const lastSweepAt = lastAction?.createdAt?.toISOString() ?? null;
  const sweepStale = lastAction?.createdAt == null || Date.now() - lastAction.createdAt.getTime() > 12 * 3600_000;
  return { actions, stats, lastSweepAt, sweepStale, backfill };
}

export async function runBuybackCompletionCatchUp(): Promise<{
  ok: boolean;
  scanned: number;
  mentions: number;
  applied: number;
  error?: string;
}> {
  try {
    const rows = await db.corporateActionRow.findMany({
      where: { kind: "BUYBACK" },
      orderBy: [{ dateKey: "desc" }, { occurredAt: "desc" }],
      select: { ticker: true, dateKey: true, title: true, snippet: true },
    });
    const mentions = collectBuybackMentions(rows);
    const applied = await applyBuybackCompletions(mentions);
    console.log(
      `[ca-sweep] T7.6 catch-up: ${rows.length} stored buyback row(s) scanned · ${mentions.length} completion/update mention(s) · ${applied} row(s) updated`,
    );
    return { ok: true, scanned: rows.length, mentions: mentions.length, applied };
  } catch (e) {
    console.warn("[ca-sweep] T7.6 catch-up failed:", (e as Error).message?.slice(0, 160));
    return { ok: false, scanned: 0, mentions: 0, applied: 0, error: (e as Error).message?.slice(0, 160) ?? "catch-up failed" };
  }
}

export function getCorporateActionsSchedule(): {
  dailyPass: string;
  rateLimitMs: number;
  lastSweepAt: string | null;
  nextEligibleAt: string;
  inFlight: boolean;
} {
  return {
    dailyPass: "18:45 IST daily (master pass phase 4f) + stale-GET background refresh",
    rateLimitMs: CA_SWEEP_MIN_INTERVAL_MS,
    lastSweepAt: caSweepLastAt() > 0 ? new Date(caSweepLastAt()).toISOString() : null,
    nextEligibleAt: new Date(Math.max(Date.now(), caSweepLastAt() + CA_SWEEP_MIN_INTERVAL_MS)).toISOString(),
    inFlight: caSweepInFlight() != null,
  };
}
