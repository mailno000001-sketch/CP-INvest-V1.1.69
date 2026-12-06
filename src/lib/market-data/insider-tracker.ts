import { aiClient, sdkWebSearch, type SearchHit } from "@/lib/ai/universal";
import { Prisma } from "@prisma/client";
import { db } from "@/lib/db";

import { resolveCompanies, type ResolvedCompany } from "@/lib/market-data/company-resolver";
import { parseTransactionValueCr } from "./order-tracker";
import { istDateKey, extractOrderDateMs } from "@/lib/engine/order-tracking";
import { parseFeedDateMs } from "@/lib/market-data/exchange-feeds";
import { guardInsiderPersonCompany, validateReportedCompany } from "@/lib/engine/company-name-guard";
import { valueAppearsInText } from "@/lib/engine/data-verification";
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
import { logVerification, logVerificationBatch, type VerificationEntry } from "@/lib/market-data/verification-service";
import {
  classifyInsiderSignificance,
  computeInsiderStats,
  insiderNetScore,
  insiderSeniorityScore,
  looksLikeInsiderTrade,
  parseInsiderPerson,
  parseInsiderType,
  parseSharesLakh,
  extractInsiderCompany,
  type InsiderRole,
  type InsiderStats,
} from "@/lib/engine/insider-tracking";
import { dedupeInsertAnnouncements } from "@/lib/market-data/announcement-mirror";

export const INSIDER_SWEEP_MIN_INTERVAL_MS = 20 * 60_000;
export const SEARCH_GAP_MS = 120;
const SEARCH_NUM = 10;

const LLM_CHUNK_SIZE = 80;

const MAX_AGE_DAYS = 1095;

export const INSIDER_WINDOW_DAYS = MAX_AGE_DAYS;
const RECENCY_DAYS = 90;
const RECENCY_BACKFILL_DAYS = 1095;
const LLM_PAYLOAD_CAP = 16_000;

const SWEEP_QUERIES: string[] = [

  "site:nseindia.com insider trading disclosure SAST",
  "site:bseindia.com SAST insider disclosure promoter",

  "site:trendlyne.com insider trading India",
  "site:stockedge.com promoter buying FII DII",

  '"bulk deal" NSE India shares crore',
  '"block deal" BSE India crore',

  "promoter pledge shares India disclosure",
  "promoter stake pledge release India",

  "promoter buys shares SAST disclosure India",
  '"insider buying" NSE listed company shares crore',
  '"promoter stake increase" disclosure India NSE',
  "promoter sells shares India disclosure crore",
  '"director buys shares" company India NSE BSE',

  '"shareholding pattern" promoter increase India quarterly',

  "KMP key managerial personnel buys shares India disclosure",
  '"designated person" share purchase India SEBI',

  "promoter buys open market India shares crore",
  '"promoter buying" India stock week',

  "site:moneycontrol.com insider trading bulk deals",
  "site:economictimes.indiatimes.com promoter buying stake",
  "site:business-standard.com insider trading India",
  "site:livemint.com promoter stake",
  "site:cnbctv18.com insider buying India",

  "site:goindiastocks.com promoter stake",
  "site:alphastreet.com insider promoter buy",

  "site:nsdl.co.in promoter pledge lock-in demat",
];

const CORE_QUERIES: string[] = SWEEP_QUERIES.filter((q) => !q.includes("site:"));

export const BACKFILL_TEMPLATES: readonly string[] = [
  'India promoter insider buying selling shares {month} {year}',
  'India SAST disclosure promoter stake deal {month} {year}',
];

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function zai() {
  return aiClient();
}

const webSearch = (query: string, num = 8, recencyDays?: number): Promise<SearchHit[]> =>
  sdkWebSearch(query, num, recencyDays, { tag: "[insider-sweep]", propagateNotConfigured: false });

const ROLES: ReadonlySet<string> = new Set(["Promoter", "Director", "Officer", "Other"]);

interface ExtractedTrade {
  idx: number;
  company: string;
  person: string;
  role: InsiderRole;
  type: "BUY" | "SELL";
  valueCrore: number | null;
  sharesLakh: number | null;
}

async function llmExtract(candidates: Array<{ name: string; snippet: string }>): Promise<ExtractedTrade[] | null> {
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
            "You extract insider/SAST trading facts from Indian stock-market news headlines and exchange disclosures. " +
            "Use ONLY the provided text — never invent names, roles or numbers. Respond with STRICT JSON only, no markdown fences.",
        },
        {
          role: "user",
          content:
            `Items (JSON):\n${payload}\n\n` +
            "For EACH item reporting a promoter / director / KMP / insider BUYING or SELLING shares of a listed company, return " +
            '{"idx": <item idx>, "company": "<company whose shares were dealt in, as written>", "person": "<person who dealt>", "role": "Promoter"|"Director"|"Officer"|"Other", "type": "BUY"|"SELL", "valueCrore": <number or null>, "sharesLakh": <number or null>}.\n' +
            "Rules: company MUST be the company whose SHARES were dealt in — NEVER the person, NEVER the exchange, NEVER a generic description; if the item does not name the company, skip it.\n" +
            "person MUST be a HUMAN name as written (never the company name itself, never 'promoter'/'director'/'KMP' alone, never the exchange) — if no human is named, skip the item.\n" +
            'valueCrore is the dealing value in ₹ crore when stated ("Rs 2.5 crore" → 2.5; "million" → value*0.1; "bn"/billion → value*100; USD amounts → null).\n' +
            'sharesLakh is the number of shares in LAKH when stated ("12.5 lakh shares" → 12.5; "1,00,000 shares" → 1; "10 lakh" → 10).\n' +
            'role: "Promoter" when the person is described as promoter / promoter group; "Director" for chairman / MD / whole-time / executive / independent directors; "Officer" for CEO / CFO / COO / company secretary / KMP; "Other" otherwise.\n' +
            "person as written, WITHOUT honorifics (Mr./Ms./Dr./Shri/Smt.).\n" +
            "Skip items that are NOT insider dealings (order wins, results, buybacks are NOT insider trades) and items with no named person. Output: a JSON array, possibly empty.",
        },
      ],
      temperature: 0.1,
      thinking: { type: "disabled" },
    });
    const raw = completion.choices[0]?.message?.content ?? "";
    const arrMatch = raw.match(/\[[\s\S]*\]/);
    if (!arrMatch) return null;
    const parsed = JSON.parse(arrMatch[0]) as ExtractedTrade[];
    const valid = parsed.filter(
      (x) =>
        x &&
        Number.isInteger(x.idx) &&
        x.idx >= 0 &&
        x.idx < candidates.length &&
        typeof x.company === "string" &&
        x.company.trim().length >= 2 &&
        typeof x.person === "string" &&
        x.person.trim().length >= 2,
    );
    return valid.map((x) => ({
      idx: x.idx,
      company: x.company.trim().slice(0, 120),
      person: x.person.trim().slice(0, 80),
      role: (typeof x.role === "string" && ROLES.has(x.role) ? x.role : "Other") as InsiderRole,
      type: x.type === "SELL" ? "SELL" : "BUY",
      valueCrore:
        typeof x.valueCrore === "number" && Number.isFinite(x.valueCrore) && x.valueCrore > 0 ? x.valueCrore : null,
      sharesLakh:
        typeof x.sharesLakh === "number" && Number.isFinite(x.sharesLakh) && x.sharesLakh > 0 && x.sharesLakh < 1_000_000
          ? x.sharesLakh
          : null,
    }));
  } catch (err) {
    console.error("[insider-sweep] LLM extraction failed:", (err as Error).message?.slice(0, 120));
    return null;
  }
}

function regexExtract(candidates: Array<SearchHit & { text: string }>): ExtractedTrade[] {
  const out: ExtractedTrade[] = [];
  candidates.forEach((c, idx) => {
    const person = parseInsiderPerson(c.name);
    const type = parseInsiderType(c.text);
    const company = extractInsiderCompany(c.name) ?? extractInsiderCompany(c.snippet ?? "");
    if (person.person == null || type == null) return;
    out.push({
      idx,
      company: (company ?? "").slice(0, 120),
      person: person.person,
      role: person.role,
      type,
      valueCrore: parseTransactionValueCr(c.text),
      sharesLakh: parseSharesLakh(c.text),
    });
  });
  return out.filter((x) => x.company.length >= 2);
}

async function persistSastTrades(rows: Prisma.SastTradeCreateManyInput[]): Promise<number> {
  if (rows.length === 0) return 0;
  const names = [...new Set(rows.map((r) => r.companyName))];
  const keys = [...new Set(rows.map((r) => r.dateKey))];
  const existing = await db.sastTrade.findMany({
    where: { companyName: { in: names }, dateKey: { in: keys } },
    select: { companyName: true, dateKey: true, person: true, type: true, title: true },
  });
  const seen = new Set(existing.map((e) => `${e.companyName}|${e.dateKey}|${e.person}|${e.type}|${e.title}`));
  const fresh = rows.filter((r) => {
    const k = `${r.companyName}|${r.dateKey}|${r.person}|${r.type}|${r.title}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
  if (fresh.length === 0) return 0;
  return (await db.sastTrade.createMany({ data: fresh })).count;
}

async function mirrorAnnouncements(rows: Prisma.SastTradeCreateManyInput[]): Promise<number> {
  const withTicker = rows.filter(
    (r): r is Prisma.SastTradeCreateManyInput & { ticker: string } => typeof r.ticker === "string" && !!r.ticker,
  );
  if (withTicker.length === 0) return 0;
  const annRows: Prisma.AnnouncementCreateManyInput[] = withTicker.map((r) => ({
    ticker: r.ticker,
    companyName: r.companyName,
    dateKey: r.dateKey,
    occurredAt: r.occurredAt,
    category: "insider",
    title: (r.title ?? "").slice(0, 240),
    snippet: `${r.person} (${r.role}) ${r.type === "BUY" ? "bought" : "sold"}${r.valueCr != null ? ` ₹${r.valueCr} cr worth of` : ""} shares${r.sharesLakh != null ? ` (${r.sharesLakh} lakh)` : ""}`.slice(0, 400),
    url: r.sourceUrl ?? null,
    source: "insider/SAST sweep (z-ai web search)",
    sourceRef: r.valueCr != null ? `value:${r.valueCr}` : null,
  }));

  return dedupeInsertAnnouncements("insider", annRows);
}

export interface InsiderSweepResult {
  ok: boolean;
  searches: number;
  hits: number;
  candidates: number;
  persisted: number;
  announcements: number;
  unresolved: number;

  rejected: number;
  llm: "used" | "fallback" | "skipped";

  backfill?: { months: number; searches: number; hits: number } | null;

  structuredCorpus?: number;

  bseCategory?: { rows: number; persisted: number; note: string } | null;
  error?: string;
}

const INSIDER_SWEEP_GLOBAL = globalThis as typeof globalThis & { __ccInsiderSweepInFlight?: Promise<InsiderSweepResult> | null };

const INSIDER_CLOCK_GLOBAL = globalThis as typeof globalThis & { __ccInsiderSweepClock?: number };

export function getLastSweepMs(): number {
  return INSIDER_CLOCK_GLOBAL.__ccInsiderSweepClock ?? 0;
}

export function sweepInsiderTrades(options?: { force?: boolean; backfill?: boolean }): Promise<InsiderSweepResult> {
  const force = options?.force === true;
  const backfill = options?.backfill === true;
  if (INSIDER_SWEEP_GLOBAL.__ccInsiderSweepInFlight) return INSIDER_SWEEP_GLOBAL.__ccInsiderSweepInFlight;
  if (!force && Date.now() - getLastSweepMs() < INSIDER_SWEEP_MIN_INTERVAL_MS) {
    return Promise.resolve({
      ok: true, searches: 0, hits: 0, candidates: 0, persisted: 0, announcements: 0, unresolved: 0, rejected: 0,
      llm: "skipped", backfill: null, error: "rate-limited (swept recently)",
    });
  }
  INSIDER_SWEEP_GLOBAL.__ccInsiderSweepInFlight = (async (): Promise<InsiderSweepResult> => {
    const now = Date.now();
    const allHits: SearchHit[] = [];
    let searches = 0;

    let poolHasSearchHits = false;

    let bseCategory: InsiderSweepResult["bseCategory"] = null;
    let directAnswered = false;
    try {
      const { fetchBseSastDirect } = await import("./bse-deterministic-lanes");
      const direct = await fetchBseSastDirect();
      directAnswered = direct.ok;
      bseCategory = { rows: direct.rowsSeen, persisted: direct.rowsWritten, note: direct.note };
      console.log(`[insider-sweep] BSE SAST category leg: ${direct.rowsWritten} row(s) persisted (${direct.ok ? "ok" : "degraded"})${direct.ok ? " — the AI search battery is SKIPPED (the exchange corpus is the sweep)" : ""}`);
    } catch (e) {
      bseCategory = { rows: 0, persisted: 0, note: `BSE SAST category leg failed: ${(e as Error).message?.slice(0, 120)}` };
    }

    let backfillInfo: InsiderSweepResult["backfill"] = null;
    if (backfill) {
      try {
        const buckets = await pendingHistoryBuckets(BACKFILL_STORE_KEYS.insider, INSIDER_WINDOW_DAYS);
        if (buckets.length > 0) {
          let bfSearches = 0;
          let bfHits = 0;
          const perBucketHits: Record<string, number> = {};
          console.log(`[insider-sweep] history backfill leg: ${buckets.length} month(s), ${buckets[0].label} → ${buckets[buckets.length - 1].label}`);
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
          await markHistoryBucketsSwept(BACKFILL_STORE_KEYS.insider, buckets.map((b) => b.key), { searches: bfSearches, hits: bfHits }, 0, perBucketHits);
          backfillInfo = { months: buckets.length, searches: bfSearches, hits: bfHits };
          console.log(`[insider-sweep] history backfill leg done: ${bfSearches} searches · ${bfHits} hits`);
        }
      } catch (e) {
        console.warn("[insider-sweep] history backfill leg failed (continuing):", (e as Error).message?.slice(0, 120));
      }
    }
    const totalPlanned = SWEEP_QUERIES.length + CORE_QUERIES.length;
    if (directAnswered) {

      console.log(`[insider-sweep] deterministic-first: skipping the ${totalPlanned}-query search battery (the exchange SAST corpus is the sweep)`);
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

    let structuredRows = 0;
    try {
      const { tryExchangeAnnouncements } = await import("./exchange-feeds");
      const feed = await tryExchangeAnnouncements();
      if (feed.bse && feed.bse.length) {
        for (const a of feed.bse) {
          const text = `${a.title} ${a.category ?? ""}`;
          if (!looksLikeInsiderTrade(text)) continue;
          structuredRows++;
          allHits.push({
            url: a.url ?? `bse-ann:${a.scripCode ?? ""}:${a.date ?? ""}:${a.title.slice(0, 80)}`,
            name: a.title,
            snippet: a.title,
            host_name: "bseindia.com",
            date: a.date ?? "",
          });
        }
      }
    } catch (e) {
      console.warn("[insider-sweep] structured corpus leg failed (continuing):", (e as Error).message?.slice(0, 120));
    }

    const seenUrl = new Set<string>();
    const candidates: Array<SearchHit & { text: string }> = [];
    for (const h of allHits) {
      const key = h.url || `${h.name}|${h.date}`;
      if (!key || seenUrl.has(key)) continue;
      seenUrl.add(key);
      const text = `${h.name} ${h.snippet}`;
      if (!looksLikeInsiderTrade(text)) continue;
      candidates.push({ ...h, text });
    }

    const batch = candidates;

    let llm: InsiderSweepResult["llm"] = "fallback";
    const extracted: ExtractedTrade[] = [];
    let start = 0;
    const regexOnly = directAnswered && !poolHasSearchHits;
    for (const chunk of chunkByPayloadBudget(batch, LLM_PAYLOAD_CAP, LLM_CHUNK_SIZE)) {
      let chunkEx: ExtractedTrade[] | null = regexOnly ? null : await llmExtract(chunk);
      if (chunkEx != null) {
        llm = "used";
      } else {
        chunkEx = regexExtract(chunk);
      }
      extracted.push(...chunkEx.map((e) => ({ ...e, idx: e.idx + start })));
      start += chunk.length;
    }

    const rows: Prisma.SastTradeCreateManyInput[] = [];
    let rejected = 0;
    const guardedNames: string[] = [];
    for (const ex of extracted) {
      if (!ex.company) continue;
      const g = guardInsiderPersonCompany(ex.person, ex.company);
      if (g.note) console.warn(`[insider-sweep] quality guard: ${g.note}`);
      if (g.person == null) {
        rejected++;
        continue;
      }
      const companyCheck = validateReportedCompany(g.company);
      if (!companyCheck.ok) {
        rejected++;
        console.warn(`[insider-sweep] dropped candidate: ${companyCheck.reason}`);
        continue;
      }

      const personWords = g.person.trim().split(/\s+/).filter(Boolean).length;
      if (personWords < 2) {
        rejected++;
        console.warn(`[insider-sweep] dropped candidate: single-word person "${g.person.slice(0, 40)}" — not a person attribution`);
        continue;
      }

      if (g.person.trim().toLowerCase() === companyCheck.name.trim().toLowerCase()) {
        rejected++;
        console.warn(`[insider-sweep] dropped candidate: person === company ("${g.person.slice(0, 40)}") — no honest attribution`);
        continue;
      }
      guardedNames.push(companyCheck.name);
      const hit = batch[ex.idx];
      if (!hit) continue;

      const rawText = `${hit.name ?? ""} ${hit.snippet ?? ""}`;
      const valueCheck = valueAppearsInText(ex.valueCrore, rawText);
      if (!valueCheck.pass) {
        rejected++;
        console.warn(`[insider-sweep] value gate: ${valueCheck.detail}`);
        void logVerification({
          entityKind: "insider",
          entityKey: `${companyCheck.name} | ${g.person.slice(0, 40)}`,
          verdict: "REJECTED",
          field: "valueCr",
          reason: `${valueCheck.detail} — the LLM-extracted value was NOT implemented (the trade row is kept; its stored value, if any, comes only from the text-parsed figure)`,
          values: { extracted: ex.valueCrore },
        });
      }
      rows.push({
        ticker: null,
        companyName: companyCheck.name,
        person: g.person.slice(0, 80),
        role: g.swapped ? "Other" : ex.role,
        type: ex.type,
        valueCr: valueCheck.pass ? ex.valueCrore : null,
        sharesLakh: ex.sharesLakh,
        dateKey: "",
        occurredAt: new Date(0),
        title: (hit.name || "Insider dealing").slice(0, 240),
        sourceUrl: hit.url || null,
        source: `z-ai web search (${hit.host_name || "news"})`,
        sector: null,
        marketCapCr: null,
        __idx: ex.idx,
      } as Prisma.SastTradeCreateManyInput & { __idx: number });
    }
    let unresolved = 0;
    let dateRejected = 0;
    const rejectedLogsDate: VerificationEntry[] = [];
    let resolutions: Map<string, ResolvedCompany | null> = new Map();
    try {

      const personNames = rows.map((r) => r.person).filter((p): p is string => typeof p === "string" && !!p);
      resolutions = await resolveCompanies([...new Set([...guardedNames, ...personNames])]);
    } catch (e) {
      console.error("[insider-sweep] name resolution failed:", (e as Error).message?.slice(0, 120));
    }
    const keptRows: Array<Prisma.SastTradeCreateManyInput & { __idx?: number }> = [];
    for (const row of rows as Array<Prisma.SastTradeCreateManyInput & { __idx?: number }>) {
      const idx = row.__idx ?? -1;
      delete row.__idx;
      const hit = idx >= 0 ? batch[idx] : undefined;
      let at: number | null = null;
      if (hit?.date) {

        const d = parseFeedDateMs(hit.date);
        if (d != null) {
          const ageDays = (now - d) / 86_400_000;
          if (ageDays >= -1 && ageDays <= MAX_AGE_DAYS) {
            at = d;
          }
        }
      }
      if (at == null && hit != null) {

        const d = extractOrderDateMs(`${hit.name ?? ""} ${hit.snippet ?? ""}`, now);
        if (d != null) {
          const ageDays = (now - d) / 86_400_000;
          if (ageDays >= -1 && ageDays <= MAX_AGE_DAYS) {
            at = d;
          }
        }
      }
      if (at == null) {

        dateRejected++;
        rejectedLogsDate.push({
          entityKind: "insider",
          entityKey: `${row.companyName} | ${row.person}`,
          verdict: "REJECTED",
          field: "dateKey",
          reason: "no parseable trade date (hit date and text date both absent/out-of-window) — row WITHHELD rather than stamped with the import date (a wrong date is wrong data)",
          values: { person: row.person, type: row.type, valueCr: row.valueCr ?? null },
        });
        continue;
      }
      const atFinal: number = at;
      const res0 = resolutions.get(row.companyName) ?? null;
      let res = res0;

      if (!res && typeof row.person === "string" && row.person) {
        const personRes = resolutions.get(row.person) ?? null;
        if (personRes) {
          console.warn(
            `[insider-sweep] post-resolution swap: "company" "${String(row.companyName).slice(0, 40)}" is unresolvable while "person" "${String(row.person).slice(0, 40)}" resolves to ${personRes.ticker} — fields swapped`,
          );
          const oldCompany = row.companyName;
          row.companyName = row.person;
          row.person = oldCompany;
          res = personRes;
          row.role = parseInsiderPerson(hit?.text ?? "").role;
        }
      }
      if (!res) unresolved++;
      const valueCr = row.valueCr ?? (hit ? parseTransactionValueCr(hit.text) : null);
      row.ticker = res?.ticker ?? null;
      row.valueCr = valueCr;
      row.sector = res?.sector ?? null;
      row.marketCapCr = res?.marketCapCr ?? null;
      row.dateKey = istDateKey(atFinal);
      row.occurredAt = new Date(atFinal);
      if (row.valueCr == null && hit != null) row.sharesLakh = row.sharesLakh ?? parseSharesLakh(hit.text);
      keptRows.push(row);
    }

    if (dateRejected > 0) {
      console.warn(
        `[insider-sweep] ${dateRejected} undated candidate(s) withheld — never stamped with the import date (see VerificationLog)`,
      );
      try {
        await logVerificationBatch(rejectedLogsDate);
      } catch {
      }
    }

    const persistableRows = keptRows;

    let persisted = 0;
    let announcements = 0;
    try {
      persisted = await persistSastTrades(persistableRows);
      announcements = await mirrorAnnouncements(persistableRows);
    } catch (e) {
      console.error("[insider-sweep] persist failed:", (e as Error).message?.slice(0, 160));
      INSIDER_CLOCK_GLOBAL.__ccInsiderSweepClock = now;
      return {
        ok: false, searches, hits: allHits.length, candidates: batch.length, persisted, announcements,
        unresolved, rejected, llm, backfill: backfillInfo, structuredCorpus: structuredRows, bseCategory, error: (e as Error).message?.slice(0, 160) ?? "persist failed",
      };
    }

    if (backfillInfo) {
      try {
        await markHistoryBucketsSwept(BACKFILL_STORE_KEYS.insider, [], { searches: 0, hits: 0 }, persisted);
      } catch {
      }
    }

    try {
      const healedTrades = await reResolveUnresolvedSastTrades();
      if (healedTrades > 0) console.log(`[insider-sweep] re-resolved ${healedTrades} stored trade(s) that had no ticker`);
    } catch {
    }
    INSIDER_CLOCK_GLOBAL.__ccInsiderSweepClock = Date.now();
    console.log(
      `[insider-sweep] done: ${searches} searches · ${allHits.length} hits · ${batch.length} candidates · ${persisted} trades persisted · ${unresolved} unresolved · ${rejected} rejected (quality guards) · llm=${llm}` +
        (structuredRows ? ` · ${structuredRows} structured BSE disclosures` : ""),
    );
    return { ok: true, searches, hits: allHits.length, candidates: batch.length, persisted, announcements, unresolved, rejected, llm, backfill: backfillInfo, structuredCorpus: structuredRows, bseCategory };
  })().finally(() => {
    INSIDER_SWEEP_GLOBAL.__ccInsiderSweepInFlight = null;
  });
  return INSIDER_SWEEP_GLOBAL.__ccInsiderSweepInFlight as Promise<InsiderSweepResult>;
}

export async function reResolveUnresolvedSastTrades(limit = 500): Promise<number> {
  try {
    const stale = await db.sastTrade.findMany({
      where: { ticker: null },
      take: limit,
      select: { id: true, companyName: true, dateKey: true, occurredAt: true, person: true, role: true, type: true, valueCr: true, sharesLakh: true, title: true, sourceUrl: true, source: true },
    });
    if (stale.length === 0) return 0;
    const names = [...new Set(stale.map((s) => s.companyName).filter((n): n is string => typeof n === "string" && !!n))];
    if (names.length === 0) return 0;
    const res = await resolveCompanies(names);
    const healedRows: Prisma.SastTradeCreateManyInput[] = [];
    let healed = 0;
    for (const s of stale) {
      const r = s.companyName ? (res.get(s.companyName) ?? null) : null;
      if (!r) continue;
      await db.sastTrade.update({
        where: { id: s.id },
        data: { ticker: r.ticker, sector: r.sector, marketCapCr: r.marketCapCr },
      });
      healed++;
      healedRows.push({
        ticker: r.ticker,
        companyName: s.companyName,
        person: s.person,
        role: s.role,
        type: s.type,
        valueCr: s.valueCr,
        sharesLakh: s.sharesLakh,
        dateKey: s.dateKey,
        occurredAt: s.occurredAt,
        title: s.title,
        sourceUrl: s.sourceUrl,
        source: s.source,
      });
    }
    if (healedRows.length > 0) {
      try {
        const mirrored = await mirrorAnnouncements(healedRows);
        if (mirrored > 0) console.log(`[insider-sweep] heal mirrored ${mirrored} newly-resolved trade(s) into the announcements feed`);
      } catch {
      }
    }
    return healed;
  } catch (e) {
    console.error("[insider-sweep] re-resolve failed:", (e as Error).message?.slice(0, 120));
    return 0;
  }
}

export interface InsiderTradeRow {
  id: string;
  ticker: string | null;
  companyName: string;
  person: string;
  role: string;
  type: "BUY" | "SELL";
  valueCr: number | null;
  sharesLakh: number | null;
  dateKey: string;
  occurredAt: string;
  title: string;
  sourceUrl: string | null;
  source: string;
  sector: string | null;
  marketCapCr: number | null;
  significance: "MATERIAL" | "NOTABLE" | "MINOR" | "UNKNOWN";
}

export interface InsiderNetScoreRow {
  ticker: string;
  companyName: string;
  trades: number;
  buys: number;
  sells: number;
  score: number;
  label: string;
  why: string;

  seniorityScore: number;
  seniorityLabel: string;
  seniorityWhy: string;
}

export interface InsiderQuery {
  days: number;
  ticker: string | null;
  type: "BUY" | "SELL" | null;
  search: string | null;
  sort: "date" | "value";
  limit: number;
}

export async function getSastInsiderSummary12m(
  ticker: string
): Promise<{ total: number; buys: number; sells: number; netValueCr: number | null } | null> {
  try {
    const since = new Date(Date.now() - 365 * 86_400_000);
    const rows = await db.sastTrade.findMany({
      where: { ticker, occurredAt: { gte: since } },
      select: {
        id: true, ticker: true, companyName: true, person: true, role: true,
        type: true, valueCr: true, sharesLakh: true, occurredAt: true, sourceUrl: true,
      },
    });
    if (rows.length === 0) return null;
    const stats = computeInsiderStats(rows.map(toEngineTrade), Date.now());
    return { total: stats.total, buys: stats.buys, sells: stats.sells, netValueCr: stats.netValueCr };
  } catch {
    return null;
  }
}

function toEngineTrade(r: {
  id: string;
  ticker: string | null;
  companyName: string;
  person: string;
  role: string;
  type: string;
  valueCr: number | null;
  sharesLakh: number | null;
  occurredAt: Date;
  sourceUrl: string | null;
}): { id: string; ticker: string | null; companyName: string; person: string; role: InsiderRole; type: "BUY" | "SELL"; valueCr: number | null; dateMs: number; sharesLakh: number | null; sourceUrl: string } {
  return {
    id: r.id,
    ticker: r.ticker,
    companyName: r.companyName,
    person: r.person,
    role: (r.role === "Promoter" || r.role === "Director" || r.role === "Officer" ? r.role : "Other") as InsiderRole,
    type: r.type === "SELL" ? "SELL" : "BUY",
    valueCr: r.valueCr,
    dateMs: r.occurredAt.getTime(),
    sharesLakh: r.sharesLakh,
    sourceUrl: r.sourceUrl ?? "",
  };
}

function daysAgoDateKey(days: number): string {
  return istDateKey(Date.now() - days * 86_400_000);
}

export async function getInsiderState(q: InsiderQuery): Promise<{
  trades: InsiderTradeRow[];
  stats: InsiderStats;
  netScores: InsiderNetScoreRow[];
  lastSweepAt: string | null;
  sweepStale: boolean;
  backfill: BackfillStatus;
}> {
  const now = Date.now();
  const backfill = await sharedBackfillStatus(BACKFILL_STORE_KEYS.insider, INSIDER_WINDOW_DAYS);
  const cutoffKey = daysAgoDateKey(q.days);
  const where: Prisma.SastTradeWhereInput = {
    dateKey: { gte: cutoffKey },
    ...(q.ticker ? { ticker: q.ticker } : {}),
    ...(q.type ? { type: q.type } : {}),
    ...(q.search
      ? {
          OR: [
            { companyName: { contains: q.search } },
            { person: { contains: q.search } },
            { title: { contains: q.search } },
            ...(q.search.match(/^[A-Z0-9\-&.]{2,}$/) ? [{ ticker: { contains: q.search } }] : []),
          ],
        }
      : {}),
  };

  const [dbRows, lastTrade] = await Promise.all([
    db.sastTrade.findMany({
      where,
      orderBy: [{ dateKey: "desc" }, { occurredAt: "desc" }],
      take: Math.min(500, Math.max(20, q.limit)),
    }),
    db.sastTrade.findFirst({ orderBy: { createdAt: "desc" }, select: { createdAt: true } }),
  ]);

  const trades: InsiderTradeRow[] = dbRows.map((r) => ({
    id: r.id,
    ticker: r.ticker,
    companyName: r.companyName,
    person: r.person,
    role: r.role,
    type: r.type === "SELL" ? "SELL" : "BUY",
    valueCr: r.valueCr,
    sharesLakh: r.sharesLakh,
    dateKey: r.dateKey,
    occurredAt: r.occurredAt.toISOString(),
    title: r.title,
    sourceUrl: r.sourceUrl,
    source: r.source,
    sector: r.sector,
    marketCapCr: r.marketCapCr,
    significance: classifyInsiderSignificance(r.valueCr, r.marketCapCr),
  }));

  if (q.sort === "value") {
    trades.sort((a, b) => {
      if (a.valueCr == null && b.valueCr == null) return 0;
      if (a.valueCr == null) return 1;
      if (b.valueCr == null) return -1;
      return b.valueCr - a.valueCr;
    });
  }

  const windowRows = await db.sastTrade.findMany({
    where,
    select: {
      id: true, ticker: true, companyName: true, person: true, role: true, type: true,
      valueCr: true, sharesLakh: true, occurredAt: true, sourceUrl: true,
    },
    orderBy: { dateKey: "desc" },
  });
  const engineTrades = windowRows.map(toEngineTrade);
  const stats = computeInsiderStats(engineTrades, now);

  const byCompany = new Map<string, { ticker: string; companyName: string; trades: typeof engineTrades }>();
  for (const t of engineTrades) {
    if (!t.ticker) continue;
    const entry = byCompany.get(t.ticker) ?? { ticker: t.ticker, companyName: t.companyName, trades: [] };
    entry.trades.push(t);
    byCompany.set(t.ticker, entry);
  }
  const netScores: InsiderNetScoreRow[] = [...byCompany.values()]
    .map((e) => {
      const ns = insiderNetScore(e.trades, now);

      const ss = insiderSeniorityScore(e.trades, now);
      return {
        ticker: e.ticker,
        companyName: e.companyName,
        trades: e.trades.length,
        buys: e.trades.filter((t) => t.type === "BUY").length,
        sells: e.trades.filter((t) => t.type === "SELL").length,
        score: ns.score,
        label: ns.label,
        why: ns.why,
        seniorityScore: ss.score,
        seniorityLabel: ss.label,
        seniorityWhy: ss.why,
      };
    })
    .sort((a, b) => Math.abs(b.score) - Math.abs(a.score) || a.ticker.localeCompare(b.ticker))
    .slice(0, 20);

  const lastSweepAt = lastTrade?.createdAt?.toISOString() ?? null;
  const sweepStale = lastTrade?.createdAt == null || Date.now() - lastTrade.createdAt.getTime() > 12 * 3600_000;
  return { trades, stats, netScores, lastSweepAt, sweepStale, backfill };
}

export function getInsiderSchedule(): {
  dailyPass: string;
  rateLimitMs: number;
  lastSweepAt: string | null;
  nextEligibleAt: string;
  inFlight: boolean;
} {
  return {
    dailyPass: "18:45 IST daily (master pass phase 4e) + stale-GET background refresh",
    rateLimitMs: INSIDER_SWEEP_MIN_INTERVAL_MS,
    lastSweepAt: getLastSweepMs() > 0 ? new Date(getLastSweepMs()).toISOString() : null,
    nextEligibleAt: new Date(Math.max(Date.now(), getLastSweepMs() + INSIDER_SWEEP_MIN_INTERVAL_MS)).toISOString(),
    inFlight: INSIDER_SWEEP_GLOBAL.__ccInsiderSweepInFlight != null,
  };
}
