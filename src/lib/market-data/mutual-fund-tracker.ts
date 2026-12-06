import { aiClient, sdkWebSearch, type SearchHit } from "@/lib/ai/universal";
import { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { autoFetchEnabled, continuousSweepCoordinatorAlive } from "@/lib/auto-fetch-control";
import { bootGraceRemainingMs, bootDeferNote, BOOT_STAGGER_MS } from "@/lib/boot-grace";
import { crosscheckNumericField } from "@/lib/engine/data-verification";
import { logVerification } from "./verification-service";
import { errBrief } from "./problem-log";
import { httpFetch, readBodyBounded, logFetchFailure } from "./http";
import { resolveCompanies } from "./company-resolver";
import { backfillFundNavHistory, NAV_LAZY_MIN } from "./mf-nav-backfill";
import { getGrowwFundHoldings, growwStockTicker, GROWW_TICKER_LOOKUP_CAP, type GrowwFundData } from "./groww-funds";
import { MF_STRUCTURED_ADAPTERS, servedFieldsOf, parseFundLaunchDate, type SourcedFundFacts } from "./mf-sources";
import {
  MF_DEEP_FIELDS,
  MF_SOURCE_CATALOG,
  getEntitiesFlags,
  getEntityFlags,
  nextFlagStates,
  persistFlagUpdates,
  planMultiSourceFetch,
  sourceIdForUrlKind,
  type FetchPlan,
  type FlagUpdatePlan,
  type SourceFlagLite,
  type SourceOutcome,
} from "./source-registry";
import { getScreenerRows } from "@/lib/analytics-service";
import { parseDeepSnapshot } from "@/lib/research/daily-engine";
import { istDateKey } from "@/lib/engine/order-tracking";
import { totalReturnSeries } from "@/lib/engine/fund-rolling";
import { loadIdcwPayoutsForAmfiCode } from "@/lib/market-data/mf-dividend-history";
import {
  FUND_EQUITY_CATEGORIES,
  amfiSchemeCategory,
  computeFundStats,
  navHistoryStats,
  parseAmfiNavList,
  predictFundOutlook,
  rankMutualFund,
  sortMutualFunds,
  type FundAnalysis,
  type FundLite,
  type FundSort,
  type FundStats,
  type HoldingLite,
  type NavHistoryStats,
  type NavPointLite,
  type StockAnalysisLite,
} from "@/lib/engine/mutual-fund";
import { dedupeHoldingRows } from "./holding-dedupe";
import { buildMfInvestorScores, type MfInvestorRiskMetrics, type MfInvestorRiskPeerMedians } from "@/lib/engine/mf-investor-scores";
import { median as mathMedian } from "@/lib/engine/math";

import { computeFundRiskMetrics } from "@/lib/engine/fund-risk-metrics";
import { mapFundBenchmark, MF_MARKET_SERIES } from "@/lib/market-data/benchmark-broader";

import { assessFundStyleDrift, buildStyleFacts, type FundStyleSnapshotLite, type FundStyleFacts, type FundStyleWatch } from "@/lib/engine/fund-style-drift";

export const MF_SWEEP_MIN_INTERVAL_MS = 15 * 60_000;
export const AMFI_IMPORT_MIN_INTERVAL_MS = 5 * 60_000;
const AMFI_URLS = [

  "https://portal.amfiindia.com/spages/NAVAll.txt",
  "https://www.amfiindia.com/spages/NAVAll.txt",
];
const AMFI_FETCH_TIMEOUT_MS = 15_000;
const AMFI_FETCH_RETRIES = 2;
const WRITE_CHUNK = 500;
const DEFAULT_SWEEP_LIMIT = 200;
const SWEEP_GAP_MS = 400;

const MF_DEEP_RESWEEP_MS = 30 * 24 * 3600_000;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function zai() {
  return aiClient();
}

function istMinutes(now: number): number {
  const d = new Date(now + 5.5 * 3600_000);
  return d.getUTCHours() * 60 + d.getUTCMinutes();
}

export interface AmfiImportResult {
  fetched: boolean;
  parsed: number;
  upserted: number;
  created: number;
  updated: number;
  skippedDuplicates: number;
  navPointsRecorded: number;
  error?: string;
}

const MF_CLOCK_GLOBAL = globalThis as typeof globalThis & {
  __ccMfClock?: {
    amfiInFlight: Promise<AmfiImportResult> | null;
    lastAmfiImportAt: number;
    sweepInFlight: Promise<FundSweepResult> | null;
    lastSweepAt: number;
  };
};
function mfClock(): NonNullable<typeof MF_CLOCK_GLOBAL.__ccMfClock> {
  return (MF_CLOCK_GLOBAL.__ccMfClock ??= { amfiInFlight: null, lastAmfiImportAt: 0, sweepInFlight: null, lastSweepAt: 0 });
}

function composeSchemeName(base: string, plan: string | null, option: string | null): string {
  const extra = [plan, option].filter((p): p is string => p != null && p.length > 0);
  return extra.length > 0 ? `${base} · ${extra.join(" · ")}` : base;
}

function baseSchemeName(schemeName: string): string {
  return schemeName.split(" · ")[0].trim();
}

async function fetchAmfiText(): Promise<string | null> {
  for (const url of AMFI_URLS) {
    for (let attempt = 1; attempt <= 1 + AMFI_FETCH_RETRIES; attempt++) {
      try {
        const res = await httpFetch(url, { timeoutMs: AMFI_FETCH_TIMEOUT_MS, cache: "no-store" });
        if (res.ok) {
          const text = await readBodyBounded(res, AMFI_FETCH_TIMEOUT_MS);
          if (text.includes("Scheme Code")) return text;
        }
        logFetchFailure(`[mf-amfi] ${new URL(url).host} HTTP ${res.status} (attempt ${attempt})`, `HTTP ${res.status}`);
      } catch (err) {
        const msg = (err as Error).message ?? "";
        logFetchFailure(`[mf-amfi] ${new URL(url).host} fetch failed (attempt ${attempt})`, msg);
      }
      if (attempt <= AMFI_FETCH_RETRIES) await sleep(1200 * attempt);
    }
  }
  return null;
}

export function importAmfiMasterList(options?: { force?: boolean }): Promise<AmfiImportResult> {
  const force = options?.force === true;
  const runningAmfi = mfClock().amfiInFlight;
  if (runningAmfi) return runningAmfi;
  if (!force && Date.now() - mfClock().lastAmfiImportAt < AMFI_IMPORT_MIN_INTERVAL_MS) {
    return Promise.resolve({
      fetched: false, parsed: 0, upserted: 0, created: 0, updated: 0, skippedDuplicates: 0, navPointsRecorded: 0,
      error: "rate-limited (imported recently)",
    });
  }
  mfClock().amfiInFlight = (async (): Promise<AmfiImportResult> => {
    const started = Date.now();
    const text = await fetchAmfiText();
    if (!text) {
      mfClock().lastAmfiImportAt = Date.now();
      return {
        fetched: false, parsed: 0, upserted: 0, created: 0, updated: 0, skippedDuplicates: 0, navPointsRecorded: 0,
        error: "AMFI NAVAll.txt unreachable (network blocked from this host) — no data fabricated",
      };
    }
    const parsed = parseAmfiNavList(text);
    if (parsed.length === 0) {
      mfClock().lastAmfiImportAt = Date.now();
      return { fetched: true, parsed: 0, upserted: 0, created: 0, updated: 0, skippedDuplicates: 0, navPointsRecorded: 0, error: "AMFI file fetched but no scheme rows parsed" };
    }

    const byCode = new Map<string, { row: (typeof parsed)[number]; category: string }>();
    let skippedDuplicates = 0;
    for (const row of parsed) {
      if (byCode.has(row.schemeCode)) {
        skippedDuplicates++;
        continue;
      }
      byCode.set(row.schemeCode, { row, category: amfiSchemeCategory(row.schemeName, row.fundHouse ?? null) });
    }

    const existing = await db.mutualFund.findMany({
      select: { id: true, amfiCode: true, nav: true, navDate: true, schemeName: true },
    });
    const existingByCode = new Map(existing.map((e) => [e.amfiCode ?? "", e]));

    const creates: Prisma.MutualFundCreateManyInput[] = [];
    const updates: Array<{ id: string; nav: number; navDate: string }> = [];

    const navObservations: Array<{ fundId: string; dateKey: string; nav: number }> = [];

    const idByCode = new Map<string, string>();
    for (const e of existing) if (e.amfiCode != null) idByCode.set(e.amfiCode, e.id);

    for (const [code, entry] of byCode) {
      const display = composeSchemeName(entry.row.schemeName, entry.row.plan ?? null, entry.row.option ?? null);
      const prior = existingByCode.get(code);
      if (!prior) {
        creates.push({
          schemeName: display,
          amfiCode: code,
          fundHouse: entry.row.fundHouse ?? null,
          category: entry.category,
          tier: "listed",
          nav: entry.row.nav,
          navDate: entry.row.navDate,
          source: "AMFI NAV list",
        });
      } else {
        idByCode.set(code, prior.id);
        if (prior.nav !== entry.row.nav || prior.navDate !== entry.row.navDate) {
          updates.push({ id: prior.id, nav: entry.row.nav, navDate: entry.row.navDate });
        }
      }
    }

    let created = 0;
    for (let i = 0; i < creates.length; i += WRITE_CHUNK) {
      const chunk = creates.slice(i, i + WRITE_CHUNK);
      created += (await db.mutualFund.createMany({ data: chunk })).count;
      if (creates.length > WRITE_CHUNK) {
        console.log(`[mf-amfi] created ${Math.min(i + WRITE_CHUNK, creates.length)}/${creates.length} schemes…`);
      }
    }

    if (created > 0) {
      const newCodes = creates.map((c) => c.amfiCode as string);
      for (let i = 0; i < newCodes.length; i += WRITE_CHUNK) {
        const chunkCodes = newCodes.slice(i, i + WRITE_CHUNK);
        const rows = await db.mutualFund.findMany({
          where: { amfiCode: { in: chunkCodes } },
          select: { id: true, amfiCode: true },
        });
        for (const r of rows) idByCode.set(r.amfiCode as string, r.id);
      }
    }

    let updated = 0;
    for (let i = 0; i < updates.length; i += WRITE_CHUNK) {
      const chunk = updates.slice(i, i + WRITE_CHUNK);

      await db.$transaction(
        async (tx) => {
          for (const u of chunk) {
            await tx.mutualFund.updateMany({ where: { id: u.id }, data: { nav: u.nav, navDate: u.navDate } });
          }
        },
        { timeout: 30_000 },
      );
      updated += chunk.length;
      console.log(`[mf-amfi] NAV updated ${Math.min(i + WRITE_CHUNK, updates.length)}/${updates.length} schemes…`);
    }

    let navPointsRecorded = 0;
    for (const [code, entry] of byCode) {
      const fundId = idByCode.get(code);
      if (fundId) navObservations.push({ fundId, dateKey: entry.row.navDate, nav: entry.row.nav });
    }
    if (navObservations.length > 0) {

      const dateKeys = [...new Set(navObservations.map((o) => o.dateKey))];
      const already = await db.fundNavPoint.findMany({
        where: { dateKey: { in: dateKeys } },
        select: { fundId: true, dateKey: true, nav: true },
      });
      const seen = new Map(already.map((p) => [`${p.fundId}|${p.dateKey}`, p.nav]));
      const inserts: Array<{ fundId: string; dateKey: string; nav: number }> = [];
      let corrected = 0;
      for (const o of navObservations) {
        const key = `${o.fundId}|${o.dateKey}`;
        const priorNav = seen.get(key);
        if (priorNav === undefined) {
          inserts.push(o);
          seen.set(key, o.nav);
        } else if (priorNav !== o.nav) {

          await db.fundNavPoint.updateMany({ where: { fundId: o.fundId, dateKey: o.dateKey }, data: { nav: o.nav } });
          corrected++;
        }
      }
      for (let i = 0; i < inserts.length; i += WRITE_CHUNK) {
        const chunk = inserts.slice(i, i + WRITE_CHUNK);
        navPointsRecorded += (await db.fundNavPoint.createMany({ data: chunk })).count;
      }
      if (corrected > 0) console.log(`[mf-amfi] ${corrected} NAV corrections applied (republished values)`);
    }

    mfClock().lastAmfiImportAt = Date.now();

    let universeAdded = 0;
    let universeRemoved = 0;
    if (existing.length > 0) {
      try {
        const todayKey = istDateKey(Date.now());
        const todayCodes = new Set(byCode.keys());
        const changes: Array<{ dateKey: string; change: "ADDED" | "REMOVED"; schemeName: string; amfiCode: string | null }> = [];
        for (const c of creates) {
          changes.push({ dateKey: todayKey, change: "ADDED", schemeName: c.schemeName.slice(0, 200), amfiCode: (c.amfiCode as string | null) ?? null });
        }
        for (const e of existing) {
          if (e.amfiCode != null && e.amfiCode !== "" && !todayCodes.has(e.amfiCode)) {
            changes.push({ dateKey: todayKey, change: "REMOVED", schemeName: e.schemeName.slice(0, 200), amfiCode: e.amfiCode });
          }
        }

        if (changes.length > 0) {
          const alreadyLogged = await db.fundUniverseChange.findMany({
            where: { dateKey: todayKey },
            select: { change: true, schemeName: true },
          });
          const seen = new Set(alreadyLogged.map((r) => `${r.change}|${r.schemeName}`));
          const fresh = changes.filter((c) => !seen.has(`${c.change}|${c.schemeName}`));
          if (fresh.length > 0) {
            for (let i = 0; i < fresh.length; i += WRITE_CHUNK) {
              await db.fundUniverseChange.createMany({ data: fresh.slice(i, i + WRITE_CHUNK) });
            }
            universeAdded = fresh.filter((c) => c.change === "ADDED").length;
            universeRemoved = fresh.filter((c) => c.change === "REMOVED").length;
            console.log(
              `[mf-amfi] universe diff ${todayKey}: ${universeAdded} added · ${universeRemoved} removed (a removed scheme's stored NAV is now frozen — check for a merged successor)`,
            );
          }
        }
      } catch (err) {
        console.warn(
          "[mf-amfi] universe diff failed (import unaffected):",
          (err as Error).message?.slice(0, 120),
        );
      }
    }

    console.log(
      `[mf-amfi] done in ${Math.round((Date.now() - started) / 1000)}s: ${parsed.length} parsed · ${byCode.size} unique codes · ${created} created · ${updated} NAV-updated · ${navPointsRecorded} nav-points recorded · ${skippedDuplicates} code dupes skipped`,
    );
    return { fetched: true, parsed: parsed.length, upserted: created + updated, created, updated, skippedDuplicates, navPointsRecorded };
  })().finally(() => {
    mfClock().amfiInFlight = null;
  });
  return mfClock().amfiInFlight!;
}

async function buildStockAnalysisMap(): Promise<Map<string, StockAnalysisLite>> {
  const map = new Map<string, StockAnalysisLite>();
  try {
    const rows = await getScreenerRows();
    for (const r of rows) {
      map.set(r.ticker, {
        ticker: r.ticker,
        companyName: r.name,
        iiScore: r.iiScore ?? null,
        compounderScore: r.compounderScore ?? null,
        growthPotentialScore: r.growthPotential ?? null,
        verdict: r.classification ?? null,
        valuationVerdict: r.valuationVerdict ?? null,
      });
    }
  } catch (err) {
    console.error("[mf-sweep] screener rows unavailable:", (err as Error).message?.slice(0, 120));
  }
  try {
    const deepRows = await db.researchResult.findMany({
      where: { deepJson: { not: null } },
      select: { ticker: true, name: true, deepJson: true },
    });
    for (const d of deepRows) {
      const snap = parseDeepSnapshot(d.deepJson);
      if (!snap) continue;
      const existing = map.get(d.ticker);
      if (existing) {

        existing.iiScore ??= snap.iiScore;
        existing.compounderScore ??= snap.compounderScore;
        existing.verdict ??= snap.classification;
        existing.valuationVerdict ??= snap.valuationVerdict;
      } else {
        map.set(d.ticker, {
          ticker: d.ticker,
          companyName: d.name,
          iiScore: snap.iiScore,
          compounderScore: snap.compounderScore,
          growthPotentialScore: null,
          verdict: snap.classification,
          valuationVerdict: snap.valuationVerdict,
        });
      }
    }
  } catch (err) {
    console.error("[mf-sweep] researchResult deepJson overlay failed:", (err as Error).message?.slice(0, 120));
  }
  return map;
}

let mediansMemo: { at: number; map: Map<string, { return3y: number | null; return5y: number | null }> } | null = null;
const MEDIANS_TTL_MS = 60_000;
export async function categoryMediansFromDb(): Promise<Map<string, { return3y: number | null; return5y: number | null }>> {
  if (mediansMemo && Date.now() - mediansMemo.at < MEDIANS_TTL_MS) return mediansMemo.map;
  const rows = await db.mutualFund.findMany({
    where: { tier: "deep" },
    select: { category: true, return3yCagrPct: true, return5yCagrPct: true },
  });
  const byCat = new Map<string, { r3: number[]; r5: number[] }>();
  for (const r of rows) {
    if (!r.category) continue;
    const entry = byCat.get(r.category) ?? { r3: [], r5: [] };
    if (r.return3yCagrPct != null) entry.r3.push(r.return3yCagrPct);
    if (r.return5yCagrPct != null) entry.r5.push(r.return5yCagrPct);
    byCat.set(r.category, entry);
  }

  const median = (v: number[]): number | null => {
    if (v.length === 0) return null;
    const s = [...v].sort((a, b) => a - b);
    const mid = Math.floor(s.length / 2);
    const m = s.length % 2 === 1 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
    return Math.round(m * 10) / 10;
  };
  const out = new Map<string, { return3y: number | null; return5y: number | null }>();
  for (const [cat, e] of byCat) out.set(cat, { return3y: median(e.r3), return5y: median(e.r5) });
  mediansMemo = { at: Date.now(), map: out };
  return out;
}

interface FundFacts {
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
  holdings: Array<{ stockName: string; weightPct: number }>;
  sourceUrls: string[];
}

const RISK_LEVELS = new Set(["Low", "Moderately Low", "Moderate", "Moderately High", "High", "Very High"]);

const webSearch = (query: string, num = 8, recencyDays?: number): Promise<SearchHit[]> =>
  sdkWebSearch(query, num, recencyDays, { tag: "[mf-sweep]", propagateNotConfigured: false });

const numOrNull = (v: unknown, min: number, max: number): number | null =>
  typeof v === "number" && Number.isFinite(v) && v >= min && v <= max ? v : null;

async function llmExtractFundFacts(
  schemeBase: string,
  fundHouse: string | null,
  hits: SearchHit[],
  onlyFields?: string[],
): Promise<FundFacts | null> {
  const payload = JSON.stringify(
    hits.slice(0, 14).map((h) => ({ title: (h.name ?? "").slice(0, 160), snippet: (h.snippet ?? "").slice(0, 240) })),
  ).slice(0, 16_000);
  if (payload.length < 20) return null;
  const wanted = onlyFields != null && onlyFields.length > 0 ? onlyFields : [...FIELD_QUERY_TERMS_KEYS];
  const fieldSpec = wanted
    .map((f) =>
      f === "holdings"
        ? '"holdings": [{"stockName": "<stock name as written>", "weightPct": <portfolio weight %>}], '
        : f === "riskLevel"
          ? '"riskLevel": "Low"|"Moderately Low"|"Moderate"|"Moderately High"|"High"|"Very High"|null, '
          : f === "fundManager"
            ? '"fundManager": "<name(s) as written or null>", '
            : f === "inceptionDateKey" || f === "inceptionDate"
              ? '"inceptionDate": "<launch date as written or null>", '
              : `"${f}": <${FIELD_QUERY_TERMS[f] ?? f} as a plain number or null>, `,
    )
    .join("");
  try {
    const client = await zai();
    const completion = await client.chat.completions.create({
      messages: [
        {
          role: "system",
          content:
            "You extract Indian mutual fund facts from fund pages and search results. " +
            "Use ONLY the provided text — never invent numbers, names or dates. Respond with STRICT JSON only, no markdown fences.",
        },
        {
          role: "user",
          content:
            `Fund: "${schemeBase}"${fundHouse ? ` (fund house: ${fundHouse})` : ""}\n` +
            `Search results (JSON):\n${payload}\n\n` +
            "Return ONE JSON object with ONLY these fields, as stated in the text:\n" +
            "{" + fieldSpec + '"sourceUrls": ["<urls that stated the facts>"]}\n' +
            "Rules:\n" +
            "- Prefer the DIRECT plan's expense ratio when both plans appear.\n" +
            '- returns are plain numbers ("18.4%" → 18.4); aumCr in ₹ crore ("₹42,000 crore" → 42000).\n' +
            "- holdings: EVERY stock actually listed in the text with its stated weight (largest first, keep ALL of them — never only the top few). Stocks not mentioned → do not include them.\n" +
            "- ANY field not stated in the text → null (never guess). Output the JSON object only.",
        },
      ],
      temperature: 0.1,
      thinking: { type: "disabled" },
    });
    const raw = completion.choices[0]?.message?.content ?? "";
    const objMatch = raw.match(/\{[\s\S]*\}/);
    if (!objMatch) return null;
    const parsed = JSON.parse(objMatch[0]) as Record<string, unknown>;

    const holdingsRaw = Array.isArray(parsed.holdings) ? (parsed.holdings as Array<Record<string, unknown>>) : [];
    const holdings = holdingsRaw
      .map((h) => ({
        stockName: typeof h.stockName === "string" ? h.stockName.trim().slice(0, 120) : "",
        weightPct: numOrNull(h.weightPct, 0.01, 100),
      }))
      .filter((h): h is { stockName: string; weightPct: number } => h.stockName.length >= 2 && h.weightPct != null)
      .sort((a, b) => b.weightPct - a.weightPct)
      .slice(0, 2_000);

    const urls = (Array.isArray(parsed.sourceUrls) ? (parsed.sourceUrls as unknown[]) : [])
      .filter((u): u is string => typeof u === "string" && u.startsWith("http"))
      .slice(0, 5);

    const riskLevel = typeof parsed.riskLevel === "string" && RISK_LEVELS.has(parsed.riskLevel) ? parsed.riskLevel : null;

    return {
      aumCr: numOrNull(parsed.aumCr, 1, 1_000_000),
      expenseRatioPct: numOrNull(parsed.expenseRatioPct, 0.01, 5),
      portfolioTurnoverPct: numOrNull(parsed.portfolioTurnoverPct, 0, 1000),
      return1yPct: numOrNull(parsed.return1yPct, -95, 500),
      return3yCagrPct: numOrNull(parsed.return3yCagrPct, -95, 200),
      return5yCagrPct: numOrNull(parsed.return5yCagrPct, -95, 200),
      returnSiP5yXirrPct: numOrNull(parsed.returnSiP5yXirrPct, -95, 200),
      riskLevel,
      fundManager: typeof parsed.fundManager === "string" && parsed.fundManager.trim().length >= 2 ? parsed.fundManager.trim().slice(0, 120) : null,
      inceptionDateKey: parseFundLaunchDate(typeof parsed.inceptionDate === "string" ? parsed.inceptionDate : null),
      holdings,
      sourceUrls: urls,
    };
  } catch (err) {
    console.error(`[mf-sweep] LLM extraction failed (${schemeBase.slice(0, 40)}):`, (err as Error).message?.slice(0, 120));
    return null;
  }
}

const FIELD_QUERY_TERMS_KEYS = [
  "aumCr",
  "expenseRatioPct",
  "return1yPct",
  "return3yCagrPct",
  "return5yCagrPct",
  "returnSiP5yXirrPct",
  "riskLevel",
  "fundManager",
  "inceptionDateKey",
  "holdings",
] as const;

export interface FundSweepResult {
  ok: boolean;
  candidates: number;
  deepened: number;
  holdingsPersisted: number;
  holdingsUnresolved: number;
  searches: number;
  llm: "used" | "skipped" | "failed";

  growwSourced: number;
  llmSourced: number;
  error?: string;

  aiSearches: number;

  aiLlmCalls: number;

  searchesSaved: number;

  fetchesSkipped: number;

  completeFlags: number;

  fundsWithGaps: number;

  sourcesServed: Array<{ sourceId: string; funds: number }>;
}

interface SweepCandidate {
  id: string;
  schemeName: string;
  fundHouse: string | null;
  amfiCode: string | null;

  mode: "gap-fill" | "refresh";
}

function fundEntityKey(amfiCode: string | null, baseName: string): string {
  return amfiCode != null && amfiCode.trim() !== ""
    ? amfiCode.trim()
    : `name:${baseName.toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 80)}`;
}

async function pickCandidates(limit: number): Promise<SweepCandidate[]> {
  const deepRows = await db.mutualFund.findMany({
    where: { tier: "deep" },
    select: { schemeName: true },
  });
  const sweptBases = new Set(deepRows.map((d) => baseSchemeName(d.schemeName)));

  const pool = await db.mutualFund.findMany({
    where: { tier: "listed", category: { in: [...FUND_EQUITY_CATEGORIES] } },
    orderBy: [{ lastSweptAt: "asc" }, { aumCr: "desc" }, { schemeName: "asc" }],
    select: { id: true, schemeName: true, fundHouse: true, amfiCode: true },
  });

  const byBase = new Map<string, SweepCandidate>();
  for (const row of pool) {
    const base = baseSchemeName(row.schemeName);
    if (sweptBases.has(base)) continue;
    const prior = byBase.get(base);
    if (!prior) {
      byBase.set(base, { ...row, mode: "gap-fill" });
      continue;
    }

    const score = (n: string): number => (/direct/i.test(n) ? 2 : 0) + (/growth/i.test(n) ? 1 : 0);
    if (score(row.schemeName) > score(prior.schemeName)) byBase.set(base, { ...row, mode: "gap-fill" });
  }
  const listed = [...byBase.values()].slice(0, limit);
  if (listed.length < limit) {

    const staleDeep = await db.mutualFund.findMany({
      where: {
        tier: "deep",
        category: { in: [...FUND_EQUITY_CATEGORIES] },
        lastSweptAt: { lt: new Date(Date.now() - MF_DEEP_RESWEEP_MS) },
      },
      orderBy: [{ lastSweptAt: "asc" }],
      take: limit - listed.length,
      select: { id: true, schemeName: true, fundHouse: true, amfiCode: true },
    });
    listed.push(...staleDeep.map((row) => ({ ...row, mode: "refresh" as const })));
  }
  return listed;
}

export function deepSweepAutoPlan(pending: number | null): { batches: number; limit: number } {
  if (pending == null) return { batches: 20, limit: 500 };
  return { batches: Math.min(400, Math.max(1, Math.ceil(pending / 500))), limit: 500 };
}

export async function countDeepSweepPending(): Promise<{
  gapFill: number;
  refresh: number;
  total: number;
}> {
  const deepRows = await db.mutualFund.findMany({
    where: { tier: "deep" },
    select: { schemeName: true },
  });
  const sweptBases = new Set(deepRows.map((d) => baseSchemeName(d.schemeName)));
  const pool = await db.mutualFund.findMany({
    where: { tier: "listed", category: { in: [...FUND_EQUITY_CATEGORIES] } },
    select: { schemeName: true },
  });
  const unsweptBases = new Set<string>();
  for (const row of pool) {
    const base = baseSchemeName(row.schemeName);
    if (!sweptBases.has(base)) unsweptBases.add(base);
  }
  const refresh = await db.mutualFund.count({
    where: {
      tier: "deep",
      category: { in: [...FUND_EQUITY_CATEGORIES] },
      lastSweptAt: { lt: new Date(Date.now() - MF_DEEP_RESWEEP_MS) },
    },
  });
  return { gapFill: unsweptBases.size, refresh, total: unsweptBases.size + refresh };
}

interface DeepDiveResult {
  deepened: 0 | 1;
  holdingsPersisted: number;
  holdingsUnresolved: number;
  searches: number;
  llm: "used" | "failed" | "skipped";

  source: string;

  growwTickerResolves: number;
  score: number | null;
  predictionLabel: string;
  error?: string;

  sourcesTried: string[];
  sourcesServed: string[];

  completeSource: string | null;

  stillMissing: string[];
  fetchesSkipped: number;
  searchesSaved: number;
}

function growwToFacts(groww: GrowwFundData): SourcedFundFacts {
  return {
    sourceId: "groww",
    schemeName: groww.schemeName,
    aumCr: groww.aumCr,
    expenseRatioPct: groww.expenseRatioPct,
    portfolioTurnoverPct: groww.portfolioTurnoverPct,
    return1yPct: groww.return1yPct,
    return3yCagrPct: groww.return3yCagrPct,
    return5yCagrPct: groww.return5yCagrPct,
    returnSiP5yXirrPct: groww.returnSiP5yXirrPct,
    riskLevel: groww.riskLevel,
    fundManager: groww.fundManager,
    inceptionDateKey: groww.inceptionDateKey,

    benchmarkName: groww.benchmarkName ?? null,
    holdings: groww.holdings.map((h) => ({ stockName: h.stockName, weightPct: h.weightPct, tickerHint: null })),
    portfolioDateKey: groww.portfolioDateKey,
    sourceUrl: groww.sourceUrl,
  };
}

const STRUCTURED_FETCHERS: ReadonlyMap<string, (amfiCode: string | null, fundName: string) => Promise<SourcedFundFacts | null>> = new Map([
  [
    "groww",
    async (amfiCode, fundName) => {
      const g = await getGrowwFundHoldings(amfiCode, fundName);
      return g != null ? growwToFacts(g) : null;
    },
  ],
  ...MF_STRUCTURED_ADAPTERS.map((a) => [a.sourceId, a.fetch] as const),
]);

const FIELD_QUERY_TERMS: Record<string, string> = {
  aumCr: "AUM assets under management",
  expenseRatioPct: "expense ratio",
  portfolioTurnoverPct: "portfolio turnover",
  return1yPct: "1 year return",
  return3yCagrPct: "3 year CAGR return",
  return5yCagrPct: "5 year CAGR return",
  returnSiP5yXirrPct: "SIP XIRR 5 year",
  riskLevel: "risk level riskometer",
  fundManager: "fund manager name",
  inceptionDateKey: "launch date inception",
  holdings: "top holdings portfolio stocks weights",
};

interface MultiSourceGather {

  facts: Omit<FundFacts, "holdings" | "sourceUrls">;

  holdings: Array<{ stockName: string; weightPct: number; stockSearchId?: string | null; tickerHint: string | null }>;
  holdingsSource: string;
  portfolioDateKey: string | null;
  sourceUrls: string[];
  plan: FetchPlan;
  outcomes: SourceOutcome[];
  completeSource: string | null;
  stillMissing: string[];
  searches: number;
  llm: "used" | "failed" | "skipped";

  benchmarkName: string | null;
  skippedEntirely: boolean;
  error?: string;
}

const HOLDINGS_WEIGHT_TOLERANCE_PP = 0.75;

export function normalizeHoldingName(name: string): string {
  return name
    .toLowerCase()
    .replace(/\(md\)|\(td\)|\(.*? subsidiary.*?\)/g, " ")
    .replace(/\b(ltd|ltd\.|limited|inc|inc\.|plc|co\.|corp|corp\.|company)\b/g, " ")
    .replace(/[^a-z0-9& ]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export interface HoldingsCrosscheckReading {
  verdict: "confirmed" | "partial" | "differ" | "unreadable";
  weightMatchedPct: number | null;
  countA: number;
  countB: number;
  note: string;
}

export function compareHoldingsReadings(
  a: Array<{ stockName: string; weightPct: number }>,
  b: Array<{ stockName: string; weightPct: number }>
): HoldingsCrosscheckReading {
  if (b.length < 3) {
    return { verdict: "unreadable", weightMatchedPct: null, countA: a.length, countB: b.length, note: "second reading under 3 rows — too thin to judge (never a fake verdict)" };
  }
  const bMap = new Map<string, number[]>();
  for (const h of b) {
    const k = normalizeHoldingName(h.stockName);
    if (!k) continue;
    const arr = bMap.get(k) ?? [];
    arr.push(h.weightPct);
    bMap.set(k, arr);
  }
  let matchedWeight = 0;
  let totalWeight = 0;
  let matchedCount = 0;
  for (const h of a) {
    totalWeight += h.weightPct;
    const k = normalizeHoldingName(h.stockName);
    if (!k) continue;
    const weights = bMap.get(k);
    if (!weights || !weights.length) continue;
    if (weights.some((w) => Math.abs(w - h.weightPct) <= HOLDINGS_WEIGHT_TOLERANCE_PP)) {
      matchedWeight += h.weightPct;
      matchedCount++;
    }
  }
  const weightMatchedPct = totalWeight > 0 ? Number(((matchedWeight / totalWeight) * 100).toFixed(2)) : null;
  const verdict: HoldingsCrosscheckReading["verdict"] =
    weightMatchedPct == null ? "unreadable" : weightMatchedPct >= 80 ? "confirmed" : weightMatchedPct >= 50 ? "partial" : "differ";
  return {
    verdict,
    weightMatchedPct,
    countA: a.length,
    countB: b.length,
    note: `${matchedCount}/${a.length} holding(s) matched by name within ±${HOLDINGS_WEIGHT_TOLERANCE_PP}pp — ${weightMatchedPct == null ? "no weight to match" : weightMatchedPct + "% of portfolio weight confirmed"} (different snapshot dates make exact equality impossible; this is the honest reading)`,
  };
}

async function runHoldingsCrosscheck(
  fundId: string,
  holdingsSource: string,
  winner: Array<{ stockName: string; weightPct: number }>,
  factsBySource: Map<string, SourcedFundFacts>
): Promise<void> {
  try {
    const second = [...factsBySource.values()].find(
      (s) => s.sourceId !== holdingsSource && s.holdings.length >= 3
    );
    if (!second) return;
    const reading = compareHoldingsReadings(winner, second.holdings);
    await db.fundHoldingsCheck.create({
      data: {
        fundId,
        sourceName: `${second.sourceId}-portfolio`,
        sourceUrl: second.sourceUrl ?? null,
        holdingsAsOfKey: second.portfolioDateKey,
        holdingsCountA: reading.countA,
        holdingsCountB: reading.countB,
        weightMatchedPct: reading.weightMatchedPct,
        verdict: reading.verdict,
        note: reading.note.slice(0, 500),
      },
    });
  } catch (err) {
    console.debug("mf holdings crosscheck skip:", err);
  }
}

async function gatherMultiSourceFacts(
  cand: SweepCandidate,
  fundRow: {
    aumCr: number | null; expenseRatioPct: number | null; return1yPct: number | null; return3yCagrPct: number | null;
    return5yCagrPct: number | null; returnSiP5yXirrPct: number | null; riskLevel: string | null; fundManager: string | null;
    inceptionDateKey: string | null;
  },
  holdingsInDb: number,
): Promise<MultiSourceGather> {
  const base = baseSchemeName(cand.schemeName);
  const entityKey = fundEntityKey(cand.amfiCode, base);
  const nowMs = Date.now();

  let flags: SourceFlagLite[] = [];
  try {
    flags = await getEntityFlags("mf", entityKey);
  } catch (err) {
    console.error("[mf-sweep] flag load failed (planning without flags):", (err as Error).message?.slice(0, 100));
  }
  const dbHas = MF_DEEP_FIELDS.filter((f) =>
    f === "holdings" ? holdingsInDb > 0 : fundRow[f as keyof typeof fundRow] != null,
  );

  const plan = planMultiSourceFetch({
    kind: "mf",
    entityKey,
    requiredFields: MF_DEEP_FIELDS,
    flags,
    dbHas,
    nowMs,
    mode: cand.mode,
  });

  const emptyFacts: Omit<FundFacts, "holdings" | "sourceUrls"> = {
    aumCr: null, expenseRatioPct: null, portfolioTurnoverPct: null, return1yPct: null, return3yCagrPct: null, return5yCagrPct: null,
    returnSiP5yXirrPct: null, riskLevel: null, fundManager: null, inceptionDateKey: null,
  };

  if (plan.skipEntirely) {

    console.log(`[mf-sweep] ${base}: source-registry R1 skip — ${plan.reasons[0]}`);
    return {
      facts: emptyFacts,
      holdings: [],
      holdingsSource: "(registry: complete — no fetch needed)",
      portfolioDateKey: null,
      sourceUrls: [],
      plan,
      outcomes: [],
      completeSource: flags.find((f) => f.complete)?.sourceId ?? null,
      stillMissing: [],
      searches: 0,
      llm: "skipped",
      benchmarkName: null,
      skippedEntirely: true,
    };
  }

  const outcomes: SourceOutcome[] = [];
  const factsBySource = new Map<string, SourcedFundFacts>();
  const sourceOrder: Array<{ sourceId: string }> =
    plan.singleSource != null ? [{ sourceId: plan.singleSource }] : plan.sourcesToTry;

  const targetSet = new Set(plan.targetFields);
  const covered = new Set<string>();
  for (const step of sourceOrder) {
    const fetcher = STRUCTURED_FETCHERS.get(step.sourceId);
    if (fetcher == null) continue;
    let facts: SourcedFundFacts | null = null;
    try {
      facts = await fetcher(cand.amfiCode, base);
    } catch {
      facts = null;
    }
    const served = facts != null ? servedFieldsOf(facts) : [];
    outcomes.push({
      sourceId: step.sourceId,
      ok: facts != null && served.length > 0,
      servedFields: served,
      sourceUrl: facts?.sourceUrl ?? null,
    });
    if (facts != null) {
      factsBySource.set(step.sourceId, facts);
      for (const f of served) covered.add(f);
    }

    const remaining = [...targetSet].filter((f) => !covered.has(f));
    if (remaining.length === 0) break;
    await sleep(SWEEP_GAP_MS);
  }

  const stillMissingAfterStructured = [...targetSet].filter((f) => !covered.has(f));
  let searches = 0;
  let llm: "used" | "failed" | "skipped" = "skipped";
  let llmFacts: FundFacts | null = null;
  if (stillMissingAfterStructured.length > 0) {
    const terms = stillMissingAfterStructured.map((f) => FIELD_QUERY_TERMS[f] ?? f).join(" ");
    const hits = await webSearch(`"${base}" mutual fund ${terms}`, 8);
    searches = 1;
    if (hits.length > 0) {
      llmFacts = await llmExtractFundFacts(base, cand.fundHouse, hits, stillMissingAfterStructured);
      llm = llmFacts != null ? "used" : "failed";
    } else {
      llm = "failed";
    }

    if (llmFacts != null) {
      const aiServed = MF_DEEP_FIELDS.filter((f) => (llmFacts as unknown as Record<string, unknown>)[f] != null);
      if (aiServed.length > 0) {
        outcomes.push({
          sourceId: "ai-web",
          ok: true,
          servedFields: aiServed,
          sourceUrl: llmFacts.sourceUrls[0] ?? null,
        });
        for (const url of llmFacts.sourceUrls) {
          const sid = sourceIdForUrlKind(url, "mf");
          if (sid == null || sid === "ai-web") continue;
          const idx = outcomes.findIndex((o) => o.sourceId === sid);
          if (idx < 0) {
            outcomes.push({ sourceId: sid, ok: true, servedFields: aiServed, sourceUrl: url });
          } else if (!outcomes[idx].ok) {

            outcomes[idx] = { sourceId: sid, ok: true, servedFields: aiServed, sourceUrl: url };
          }

        }
        for (const f of aiServed) covered.add(f);
      }
    }
  }

  let completeSource: string | null = null;
  let stillMissing: string[] = [];
  try {
    const update: FlagUpdatePlan = nextFlagStates({
      requiredFields: MF_DEEP_FIELDS,
      flags,
      outcomes,
      plan,
      nowMs,
      aiSearchesUsed: searches,
      aiLlmCallsUsed: llm === "used" ? 1 : 0,
    });
    await persistFlagUpdates({ kind: "mf", entityKey, entityName: cand.schemeName, update });
    completeSource = update.upserts.find((u) => u.complete)?.sourceId ?? null;
    stillMissing = update.stillMissing;
    if (update.evictedFields.length > 0) {
      console.log(
        `[mf-sweep] ${base}: R4 evicted ${update.evictedFields.map((e) => `${e.field}←${e.sourceId}`).join(", ")} — will re-find on other sources`,
      );
    }
  } catch (err) {
    console.error("[mf-sweep] flag write-back failed (data still persisted):", (err as Error).message?.slice(0, 100));
  }

  const NUMERIC_MF_FIELDS = ["aumCr", "expenseRatioPct", "return1yPct", "return3yCagrPct", "return5yCagrPct", "returnSiP5yXirrPct"] as const;
  const conflictedFields = new Set<string>();
  for (const field of NUMERIC_MF_FIELDS) {
    const values: Array<{ source: string; value: number }> = [];
    for (const step of sourceOrder) {
      const src = factsBySource.get(step.sourceId);
      if (src == null) continue;
      const v = src[field] as number | null | undefined;
      if (v != null && Number.isFinite(v)) values.push({ source: step.sourceId, value: v as number });
    }
    if (values.length >= 2) {
      const cc = crosscheckNumericField(values, 25);
      if (cc.verdict === "CONFLICT") {
        conflictedFields.add(field);
        console.warn(
          `[mf-sweep] ${base}: V5 verification REJECTED field "${field}" — ${values.map((v) => `${v.source}=${v.value}`).join(" vs ")} (split ${cc.spreadPct?.toFixed(1)}%, no majority) — stored value kept`,
        );
        void logVerification({
          entityKind: "mf-facts",
          entityKey: `${cand.schemeName.slice(0, 120)}`,
          field,
          verdict: "REJECTED",
          reason: `${values.map((v) => `${v.source}: ${v.value}`).join(" vs ")} — genuinely split beyond 25% with no majority; the conflicting value was NOT implemented (stored value kept)`,
          values: Object.fromEntries(values.map((v) => [v.source, v.value])),
        });
      } else if (cc.verdict === "AGREE" && cc.dissent && cc.dissent.length > 0) {

        void logVerification({
          entityKind: "mf-facts",
          entityKey: `${cand.schemeName.slice(0, 120)}`,
          field,
          verdict: "VERIFIED",
          reason: `majority consensus ${cc.consensus} from ${cc.sources - cc.dissent.length}/${cc.sources} sources — dissent: ${cc.dissent.join(", ")} (named, not vetoed)`,
          values: Object.fromEntries(values.map((v) => [v.source, v.value])),
        });
      }
    }
  }

  const facts: Omit<FundFacts, "holdings" | "sourceUrls"> = { ...emptyFacts };
  const mergedUrls: string[] = [];
  for (const step of sourceOrder) {
    const src = factsBySource.get(step.sourceId);
    if (src == null) continue;
    for (const field of MF_DEEP_FIELDS) {
      if (field === "holdings") continue;
      if (conflictedFields.has(field)) continue;
      if ((facts as Record<string, unknown>)[field] == null) {
        const v = src[field as keyof SourcedFundFacts] as string | number | null;
        if (v != null) (facts as Record<string, unknown>)[field] = v;
      }
    }
    if (!mergedUrls.includes(src.sourceUrl)) mergedUrls.push(src.sourceUrl);
  }
  if (llmFacts != null) {
    for (const field of MF_DEEP_FIELDS) {
      if (field === "holdings") continue;
      if (conflictedFields.has(field)) continue;
      if ((facts as Record<string, unknown>)[field] == null) {
        const v = (llmFacts as unknown as Record<string, unknown>)[field] as string | number | null;
        if (v != null) (facts as Record<string, unknown>)[field] = v;
      }
    }
  }

  let holdings: MultiSourceGather["holdings"] = [];
  let holdingsSource = "";
  let portfolioDateKey: string | null = null;
  for (const step of sourceOrder) {
    const src = factsBySource.get(step.sourceId);
    if (src == null || src.holdings.length < 3) continue;
    if (step.sourceId === "groww") {

      const g = await getGrowwFundHoldings(cand.amfiCode, base);
      if (g != null) {
        holdings = g.holdings.map((h) => ({
          stockName: h.stockName,
          weightPct: h.weightPct,
          tickerHint: null,
          stockSearchId: h.stockSearchId,
        }));
      } else {
        holdings = src.holdings.map((h) => ({ stockName: h.stockName, weightPct: h.weightPct, tickerHint: h.tickerHint, stockSearchId: null }));
      }
    } else {
      holdings = src.holdings.map((h) => ({ stockName: h.stockName, weightPct: h.weightPct, tickerHint: h.tickerHint, stockSearchId: null }));
    }
    holdingsSource = step.sourceId;
    portfolioDateKey = src.portfolioDateKey;
    break;
  }
  if (holdings.length === 0 && llmFacts != null && llmFacts.holdings.length > 0) {
    holdings = llmFacts.holdings.map((h) => ({ stockName: h.stockName, weightPct: h.weightPct, tickerHint: null }));
    holdingsSource = "ai-web";
  }
  if (holdings.length === 0) {
    for (const step of sourceOrder) {
      const src = factsBySource.get(step.sourceId);
      if (src == null || src.holdings.length === 0) continue;
      holdings = src.holdings.map((h) => ({ stockName: h.stockName, weightPct: h.weightPct, tickerHint: h.tickerHint, stockSearchId: null }));
      holdingsSource = step.sourceId;
      portfolioDateKey = src.portfolioDateKey;
      break;
    }
  }

  await runHoldingsCrosscheck(cand.id, holdingsSource, holdings, factsBySource);

  const sourceUrls = [...mergedUrls, ...(llmFacts?.sourceUrls ?? [])]
    .filter((u): u is string => u != null)
    .slice(0, 5);

  const noData = outcomes.length === 0 || outcomes.every((o) => !o.ok);

  let benchmarkName: string | null = null;
  for (const step of sourceOrder) {
    const src = factsBySource.get(step.sourceId);
    const b = src?.benchmarkName ?? null;
    if (typeof b === "string" && b.trim().length > 0) {
      benchmarkName = b.trim().slice(0, 120);
      break;
    }
  }
  return {
    facts,
    holdings,
    holdingsSource,
    portfolioDateKey,
    sourceUrls,
    plan,
    outcomes,
    completeSource,
    stillMissing,
    searches,
    llm,
    benchmarkName,
    skippedEntirely: false,
    error: noData ? "No facts extracted from ANY source (structured sources + AI unavailable — nothing fabricated)" : undefined,
  };
}

interface HoldingRow {
  stockName: string;
  ticker: string | null;
  weightPct: number;
  stockSearchId?: string | null;
}

async function loadHalanRiskMetrics(
  fundId: string,
  benchmarkLabel: string | null,
  category: string | null,
  amfiCode: string | null,
): Promise<MfInvestorRiskMetrics | null> {
  try {
    const mapped = mapFundBenchmark(benchmarkLabel, category);
    const [navRows, benchRows, gsec] = await Promise.all([
      db.fundNavPoint.findMany({ where: { fundId }, orderBy: { dateKey: "asc" }, select: { dateKey: true, nav: true } }),
      db.benchmarkRow.findMany({ where: { symbol: mapped.symbol }, orderBy: { dateKey: "asc" }, select: { dateKey: true, close: true } }),
      db.marketIndicatorPoint.findFirst({ where: { name: "GSEC_10Y" }, orderBy: { dateKey: "desc" }, select: { value: true } }),
    ]);

    if (navRows.length < 250) return null;
    const navPoints = navRows.map((r) => ({ dateKey: r.dateKey, nav: r.nav }));
    const payouts = amfiCode != null ? await loadIdcwPayoutsForAmfiCode(amfiCode) : [];
    const tr = totalReturnSeries(navPoints, payouts);
    const fundNavInput =
      tr.reinvestedPayouts > 0 && tr.series.length >= 2
        ? tr.series.map((p) => ({ dateKey: p.dateKey, nav: p.valuePerUnit }))
        : navPoints;
    const riskFreePct = gsec != null && Number.isFinite(gsec.value) ? gsec.value : null;
    let metrics = computeFundRiskMetrics({
      fundNav: fundNavInput,
      bench: benchRows.map((r) => ({ dateKey: r.dateKey, close: r.close })),
      riskFreePct,
    });

    if (mapped.matched && mapped.symbol !== MF_MARKET_SERIES && metrics.coverage.commonPoints < 250) {
      const marketRows = await db.benchmarkRow.findMany({
        where: { symbol: MF_MARKET_SERIES },
        orderBy: { dateKey: "asc" },
        select: { dateKey: true, close: true },
      });
      const marketMetrics = computeFundRiskMetrics({
        fundNav: fundNavInput,
        bench: marketRows.map((r) => ({ dateKey: r.dateKey, close: r.close })),
        riskFreePct,
      });
      if (marketMetrics.coverage.commonPoints > metrics.coverage.commonPoints) {
        metrics = marketMetrics;
      }
    }
    return {
      volPct: metrics.volPct,
      sharpe: metrics.sharpe,
      sortino: metrics.sortino,
      alphaPct: metrics.alphaPct,
      betaPct: metrics.betaPct,
      trackingErrorPct: metrics.trackingErrorPct,
    };
  } catch (err) {
    console.warn(
      `[mf-sweep] Halan risk-metrics load skipped (the risk legs abstain): ${(err as Error).message?.slice(0, 80)}`,
    );
    return null;
  }
}

export async function loadRiskPeerMediansFromDb(
  category: string,
  excludeFundId?: string,
): Promise<MfInvestorRiskPeerMedians | null> {
  try {
    const rows = await db.mutualFund.findMany({
      where: { category, analysisJson: { not: null } },
      select: { id: true, analysisJson: true },
      take: 400,
    });
    const vols: number[] = [];
    const sharpes: number[] = [];
    const sortinos: number[] = [];
    const alphas: number[] = [];
    const betas: number[] = [];
    for (const r of rows) {
      if (r.id === excludeFundId || !r.analysisJson) continue;
      try {
        const parsed = JSON.parse(r.analysisJson) as { riskMetrics?: MfInvestorRiskMetrics | null };
        const m = parsed?.riskMetrics;
        if (!m) continue;
        if (typeof m.volPct === "number" && Number.isFinite(m.volPct)) vols.push(m.volPct);
        if (typeof m.sharpe === "number" && Number.isFinite(m.sharpe)) sharpes.push(m.sharpe);
        if (typeof m.sortino === "number" && Number.isFinite(m.sortino)) sortinos.push(m.sortino);
        if (typeof m.alphaPct === "number" && Number.isFinite(m.alphaPct)) alphas.push(m.alphaPct);
        if (typeof m.betaPct === "number" && Number.isFinite(m.betaPct)) betas.push(m.betaPct);
      } catch {
        continue;
      }
    }
    if (vols.length + sharpes.length + sortinos.length + alphas.length + betas.length === 0) return null;
    const med = (xs: number[]): number | null => (xs.length >= 3 ? mathMedian(xs) : null);
    return {
      volPct: med(vols),
      sharpe: med(sharpes),
      sortino: med(sortinos),
      alphaPct: med(alphas),
      betaPct: med(betas),
    };
  } catch {
    return null;
  }
}

async function deepDiveOneFund(
  cand: SweepCandidate,
  stockMap: Map<string, StockAnalysisLite>,
  opts?: { withRiskMetrics?: boolean },
): Promise<DeepDiveResult> {

  if (cand.amfiCode != null) {
    void db.fundNavPoint
      .count({ where: { fundId: cand.id } })
      .then((c) => (c < NAV_LAZY_MIN ? backfillFundNavHistory({ id: cand.id, amfiCode: cand.amfiCode }) : null))
      .catch(() => null);
  }

  const existingRow = await db.mutualFund.findUnique({
    where: { id: cand.id },
    select: {
      aumCr: true, expenseRatioPct: true, return1yPct: true, return3yCagrPct: true, return5yCagrPct: true,
      returnSiP5yXirrPct: true, riskLevel: true, fundManager: true, inceptionDateKey: true,

      benchmarkLabel: true,
    },
  });
  const holdingsInDb = await db.fundHolding.count({ where: { fundId: cand.id } });

  const gather = await gatherMultiSourceFacts(
    cand,
    existingRow ?? {
      aumCr: null, expenseRatioPct: null, return1yPct: null, return3yCagrPct: null, return5yCagrPct: null,
      returnSiP5yXirrPct: null, riskLevel: null, fundManager: null, inceptionDateKey: null, benchmarkLabel: null,
    },
    holdingsInDb,
  );

  const facts = gather.facts;
  const sourceUrls = gather.sourceUrls;
  const sourcesServed = gather.outcomes.filter((o) => o.ok).map((o) => o.sourceId);
  const sourcesTried = gather.outcomes.map((o) => o.sourceId);

  let holdingRows: HoldingRow[] = gather.holdings.map((h) => ({
    stockName: h.stockName,
    ticker: h.tickerHint,
    weightPct: h.weightPct,
    stockSearchId: h.stockSearchId ?? null,
  }));
  const dedupe = dedupeHoldingRows(holdingRows);
  if (dedupe.dropped > 0) {
    holdingRows = dedupe.rows;
    console.warn(
      `[mf-sweep] ${cand.schemeName}: dropped ${dedupe.dropped} duplicate/blank holding row(s) (${dedupe.duplicateNames.slice(0, 4).join(" · ") || "blank names"}) — the (fundId, stockName) unique key would have rejected the whole snapshot`,
    );
  }
  const asOfKey = gather.portfolioDateKey ?? istDateKey(Date.now());

  const names = [...new Set(holdingRows.map((h) => h.stockName))];
  const resolutions = new Map<string, string | null>();
  try {
    const res = await resolveCompanies(names);
    for (const [k, v] of res) resolutions.set(k, v?.ticker ?? null);
  } catch (err) {
    console.error("[mf-sweep] holdings resolution failed:", (err as Error).message?.slice(0, 120));
  }

  for (const h of holdingRows) {
    if (h.ticker != null && (resolutions.get(h.stockName) ?? null) == null) {
      resolutions.set(h.stockName, h.ticker);
    }
  }

  let growwTickerResolves = 0;
  if (gather.holdingsSource === "groww") {
    const unresolved = holdingRows.filter(
      (h) => h.stockSearchId != null && (resolutions.get(h.stockName) ?? null) == null,
    );
    for (const h of unresolved.slice(0, GROWW_TICKER_LOOKUP_CAP)) {
      const ticker = await growwStockTicker(h.stockName, h.stockSearchId as string);
      if (ticker) {
        resolutions.set(h.stockName, ticker);
        growwTickerResolves++;
      }
    }
  }

  for (const h of holdingRows) h.ticker = resolutions.get(h.stockName) ?? null;
  const holdingsUnresolved = holdingRows.filter((h) => h.ticker == null).length;

  const now = new Date();
  const data: Prisma.MutualFundUpdateInput = {
    tier: "deep",
    lastSweptAt: now,
    source: gather.skippedEntirely
      ? "AMFI NAV + source-registry (complete — no re-fetch needed)"
      : `AMFI NAV + multi-source (${sourcesServed.join(", ") || "no source served"})`,
  };
  if (facts.aumCr != null) data.aumCr = facts.aumCr;
  if (facts.expenseRatioPct != null) data.expenseRatioPct = facts.expenseRatioPct;
  if (facts.portfolioTurnoverPct != null) data.portfolioTurnoverPct = facts.portfolioTurnoverPct;
  if (facts.return1yPct != null) data.return1yPct = facts.return1yPct;
  if (facts.return3yCagrPct != null) data.return3yCagrPct = facts.return3yCagrPct;
  if (facts.return5yCagrPct != null) data.return5yCagrPct = facts.return5yCagrPct;
  if (facts.returnSiP5yXirrPct != null) data.returnSiP5yXirrPct = facts.returnSiP5yXirrPct;
  if (facts.riskLevel != null) data.riskLevel = facts.riskLevel;
  if (facts.fundManager != null) data.fundManager = facts.fundManager;
  if (facts.inceptionDateKey != null) data.inceptionDateKey = facts.inceptionDateKey;

  if (gather.benchmarkName != null && existingRow?.benchmarkLabel == null) {
    data.benchmarkLabel = gather.benchmarkName;
  }
  const fundRow = await db.mutualFund.update({ where: { id: cand.id }, data });

  let holdingsPersisted: number;
  if (!gather.skippedEntirely && gather.holdingsSource !== "") {
    if (holdingRows.length > 0) {

      await db.$transaction(
        async (tx) => {
          await tx.fundHolding.deleteMany({ where: { fundId: cand.id } });
          await tx.fundHolding.createMany({
            data: holdingRows.map((h) => ({ fundId: cand.id, stockName: h.stockName, ticker: h.ticker, weightPct: h.weightPct, asOfKey })),
          });
        },
        { timeout: 30_000 },
      );
    } else {
      await db.fundHolding.deleteMany({ where: { fundId: cand.id } });
    }
    holdingsPersisted = holdingRows.length;
  } else {

    const keepReason = gather.skippedEntirely
      ? "registry skip — nothing re-disclosed"
      : "total source failure — stored holdings kept (Rule 11: a failed fetch never deletes stored data)";
    if (!gather.skippedEntirely) {
      console.warn(`[mf-sweep] ${cand.schemeName.slice(0, 60)}: ${keepReason}`);
    }
    const existing = await db.fundHolding.findMany({
      where: { fundId: cand.id },
      orderBy: { weightPct: "desc" },
      select: { stockName: true, ticker: true, weightPct: true },
    });
    holdingRows = existing.map((h) => ({ stockName: h.stockName, ticker: h.ticker, weightPct: h.weightPct }));
    holdingsPersisted = existing.length;
  }

  try {
    const styleAsOfKey = istDateKey(Date.now());
    const snapshotTickers = [...new Set(holdingRows.filter((h) => h.ticker != null).map((h) => h.ticker as string))];
    const companies = snapshotTickers.length > 0
      ? await db.company.findMany({
          where: { ticker: { in: snapshotTickers } },
          select: { ticker: true, sector: true, marketCapCr: true },
        })
      : [];
    const companiesByTicker = new Map(companies.map((c) => [c.ticker, { sector: c.sector, marketCapCr: c.marketCapCr }]));
    const styleFacts = buildStyleFacts(
      holdingRows.map((h) => ({ ticker: h.ticker, weightPct: h.weightPct })),
      companiesByTicker,
    );
    await db.fundStyleSnapshot.upsert({
      where: { fundId_asOfKey: { fundId: cand.id, asOfKey: styleAsOfKey } },
      create: {
        fundId: cand.id,
        asOfKey: styleAsOfKey,
        managerName: fundRow.fundManager,
        category: fundRow.category,
        styleJson: JSON.stringify(styleFacts),
      },
      update: {
        managerName: fundRow.fundManager,
        category: fundRow.category,
        styleJson: JSON.stringify(styleFacts),
      },
    });
  } catch (err) {
    console.warn(
      `[mf-sweep] ${cand.schemeName.slice(0, 60)}: style snapshot write skipped — ${(err as Error).message?.slice(0, 80)}`,
    );
  }

  const fundLite: FundLite = {
    schemeName: fundRow.schemeName,
    amfiCode: fundRow.amfiCode,
    fundHouse: fundRow.fundHouse,
    category: fundRow.category,
    tier: fundRow.tier,
    nav: fundRow.nav,
    navDate: fundRow.navDate,
    aumCr: fundRow.aumCr,
    expenseRatioPct: fundRow.expenseRatioPct,

    portfolioTurnoverPct: fundRow.portfolioTurnoverPct ?? null,
    return1yPct: fundRow.return1yPct,
    return3yCagrPct: fundRow.return3yCagrPct,
    return5yCagrPct: fundRow.return5yCagrPct,
    returnSiP5yXirrPct: fundRow.returnSiP5yXirrPct,
    riskLevel: fundRow.riskLevel,
    fundManager: fundRow.fundManager,
    inceptionDateKey: fundRow.inceptionDateKey,
    fundScore: null,
  };
  const holdingsLite: HoldingLite[] = holdingRows.map((h) => ({ stockName: h.stockName, ticker: h.ticker, weightPct: h.weightPct }));
  const medians = await categoryMediansFromDb();
  const catMed = medians.get(fundRow.category ?? "") ?? { return3y: null, return5y: null };
  let riskMetrics: MfInvestorRiskMetrics | null = null;
  if (opts?.withRiskMetrics === true) {
    riskMetrics = await loadHalanRiskMetrics(cand.id, fundRow.benchmarkLabel, fundRow.category, fundRow.amfiCode);
  }
  const ranked = rankMutualFund(fundLite, holdingsLite, stockMap, catMed, riskMetrics);

  const riskPeerMedians = fundRow.category != null ? await loadRiskPeerMediansFromDb(fundRow.category, cand.id) : null;
  const investorScores = buildMfInvestorScores({ fund: fundLite, holdings: holdingsLite, categoryMedians: catMed, riskMetrics, riskPeerMedians });
  const prediction = predictFundOutlook(fundLite, holdingsLite, stockMap, investorScores.combinedScore, investorScores.investorsScored);
  const analysis: FundAnalysis & { sourceUrls: string[]; scoreCoverage: number; riskMetrics?: MfInvestorRiskMetrics | null; riskPeerMedians?: MfInvestorRiskPeerMedians | null } = {
    pillars: ranked.pillars,
    holdingsQuality: ranked.holdingsQuality,
    prediction,
    investorScores,
    sourceUrls,
    scoreCoverage: ranked.scoreCoverage,
    riskMetrics,
    riskPeerMedians,
  };
  await db.mutualFund.update({
    where: { id: cand.id },
    data: { fundScore: ranked.score, analysisJson: JSON.stringify(analysis), analysisAt: now },
  });

  const MASTER_INITIALS: Record<string, string> = {
    "monika-halan": "H",
  };
  const mastersNote = ` · masters ${investorScores.rows.map((r) => `${MASTER_INITIALS[r.id] ?? "?"}${r.score ?? "—"}`).join("·")}/consensus ${investorScores.combinedScore ?? "—"}`;
  console.log(
    `[mf-sweep] deepened "${fundRow.schemeName}" [${gather.holdingsSource}]: score ${ranked.score ?? `— (coverage ${ranked.scoreCoverage}/100 below MIN_SCORE_COVERAGE)`} · ${holdingRows.length} holdings (${holdingsUnresolved} unresolved${growwTickerResolves > 0 ? `, ${growwTickerResolves} via groww stock search` : ""}) · prediction ${prediction.label}${mastersNote}${sourcesServed.length > 0 ? ` · sources: ${sourcesServed.join(",")}` : ""}${gather.stillMissing.length > 0 ? ` · missing: ${gather.stillMissing.join(",")}` : ""}${gather.searches === 0 ? " · 0 AI searches (structured sources sufficed)" : ""}`,
  );
  return {
    deepened: 1,
    holdingsPersisted,
    holdingsUnresolved,
    searches: gather.searches,
    llm: gather.llm,
    source: gather.holdingsSource,
    growwTickerResolves,
    score: ranked.score,
    predictionLabel: prediction.label,
    sourcesTried,
    sourcesServed,
    completeSource: gather.completeSource,
    stillMissing: gather.stillMissing,
    fetchesSkipped: gather.plan.fetchesSkipped,
    searchesSaved: gather.plan.skipEntirely ? 2 : Math.max(0, 2 - gather.searches),
  };
}

const EMPTY_MS_STATS = {
  aiSearches: 0,
  aiLlmCalls: 0,
  searchesSaved: 0,
  fetchesSkipped: 0,
  completeFlags: 0,
  fundsWithGaps: 0,
  sourcesServed: [] as Array<{ sourceId: string; funds: number }>,
} as const;

function aggregateSweepStats(results: DeepDiveResult[]): Pick<FundSweepResult, "aiSearches" | "aiLlmCalls" | "searchesSaved" | "fetchesSkipped" | "completeFlags" | "fundsWithGaps" | "sourcesServed"> {
  let aiSearches = 0;
  let aiLlmCalls = 0;
  let searchesSaved = 0;
  let fetchesSkipped = 0;
  let completeFlags = 0;
  let fundsWithGaps = 0;
  const servedCounter = new Map<string, number>();
  for (const r of results) {
    aiSearches += r.searches;
    if (r.llm === "used") aiLlmCalls++;
    searchesSaved += r.searchesSaved;
    fetchesSkipped += r.fetchesSkipped;
    if (r.completeSource != null) completeFlags++;
    if (r.stillMissing.length > 0) fundsWithGaps++;
    for (const s of r.sourcesServed) servedCounter.set(s, (servedCounter.get(s) ?? 0) + 1);
  }
  return {
    aiSearches,
    aiLlmCalls,
    searchesSaved,
    fetchesSkipped,
    completeFlags,
    fundsWithGaps,
    sourcesServed: [...servedCounter.entries()].map(([sourceId, funds]) => ({ sourceId, funds })).sort((a, b) => b.funds - a.funds),
  };
}

export interface FundSweepByIdResult extends FundSweepResult {
  fundName: string | null;
  fundScore: number | null;
  predictionLabel: string;
  stillMissing: string[];
  sourcesTriedIds: string[];
  sourcesServedIds: string[];

  busy?: boolean;
}

export function sweepFundById(id: string): Promise<FundSweepByIdResult> {

  if (mfClock().sweepInFlight) {
    return Promise.resolve({
      ok: false, candidates: 0, deepened: 0, holdingsPersisted: 0, holdingsUnresolved: 0, searches: 0,
      llm: "skipped", growwSourced: 0, llmSourced: 0, ...EMPTY_MS_STATS,
      fundName: null, fundScore: null, predictionLabel: "—", stillMissing: [], sourcesTriedIds: [], sourcesServedIds: [],
      busy: true,
      error: "a batch sweep is running right now — try again in a few minutes (this fund is not lost; the batch sweep continues where it stopped)",
    });
  }
  mfClock().sweepInFlight = (async (): Promise<FundSweepByIdResult> => {

    let key = id;
    try {
      key = decodeURIComponent(id);
    } catch (err) {
      console.debug("mf sweep decode skip:", err);
    }
    const row = await db.mutualFund.findFirst({
      where: /^[a-z0-9]{20,}$/i.test(key) ? { id: key } : { OR: [{ id: key }, { amfiCode: key }, { schemeName: key }] },
      select: { id: true, schemeName: true, fundHouse: true, amfiCode: true },
    });
    if (!row) {
      mfClock().lastSweepAt = Date.now();
      return {
        ok: false, candidates: 0, deepened: 0, holdingsPersisted: 0, holdingsUnresolved: 0, searches: 0, llm: "skipped",
        growwSourced: 0, llmSourced: 0,
        ...EMPTY_MS_STATS,
        fundName: null, fundScore: null, predictionLabel: "—", stillMissing: [], sourcesTriedIds: [], sourcesServedIds: [],
        error: "fund not found",
      };
    }
    const stockMap = await buildStockAnalysisMap();

    const res = await deepDiveOneFund({ ...row, mode: "refresh" }, stockMap, { withRiskMetrics: true });
    await sleep(SWEEP_GAP_MS);
    mfClock().lastSweepAt = Date.now();
    const stats = aggregateSweepStats([res]);
    return {
      ok: true, candidates: 1, deepened: res.deepened, holdingsPersisted: res.holdingsPersisted,
      holdingsUnresolved: res.holdingsUnresolved, searches: res.searches, llm: res.llm,
      growwSourced: res.source === "groww" ? 1 : 0, llmSourced: res.source === "ai-web" ? 1 : 0,
      ...stats,
      fundName: row.schemeName, fundScore: res.score, predictionLabel: res.predictionLabel,
      stillMissing: res.stillMissing, sourcesTriedIds: res.sourcesTried, sourcesServedIds: res.sourcesServed,
      error: res.error,
    };
  })().finally(() => {
    mfClock().sweepInFlight = null;
  });
  return mfClock().sweepInFlight as Promise<FundSweepByIdResult>;
}

export function sweepFundDeepDive(options?: {
  force?: boolean;
  limit?: number;
  batches?: number;
}): Promise<FundSweepResult> {
  const force = options?.force === true;

  const limit = Math.min(1_000, Math.max(1, options?.limit ?? DEFAULT_SWEEP_LIMIT));
  const batches = Math.min(400, Math.max(1, options?.batches ?? 1));
  const runningSweep = mfClock().sweepInFlight;
  if (runningSweep) return runningSweep;
  if (!force && Date.now() - mfClock().lastSweepAt < MF_SWEEP_MIN_INTERVAL_MS) {
    return Promise.resolve({
      ok: true, candidates: 0, deepened: 0, holdingsPersisted: 0, holdingsUnresolved: 0, searches: 0,
      llm: "skipped", growwSourced: 0, llmSourced: 0, ...EMPTY_MS_STATS, error: "rate-limited (swept recently)",
    });
  }
  mfClock().sweepInFlight = (async (): Promise<FundSweepResult> => {

    let stockMap: Map<string, StockAnalysisLite> = new Map();
    try {
      stockMap = await buildStockAnalysisMap();
    } catch (e) {
      console.warn("[mf-sweep] stock-analysis map build failed (continuing with an empty map):", (e as Error).message?.slice(0, 160));
    }

    let totalCandidates = 0;
    let searches = 0;
    let deepened = 0;
    let holdingsPersisted = 0;
    let holdingsUnresolved = 0;
    let llmUsed = 0;
    let llmFailed = 0;
    let growwSourced = 0;
    let llmSourced = 0;
    const perFund: DeepDiveResult[] = [];

    for (let b = 0; b < batches; b++) {

      let candidates: SweepCandidate[];
      try {
        candidates = await pickCandidates(limit);
      } catch (e) {
        console.warn(`[mf-sweep] batch ${b} candidate pick failed (stopping batch):`, (e as Error).message?.slice(0, 160));
        break;
      }
      if (candidates.length === 0) {
        if (b === 0) {
          mfClock().lastSweepAt = Date.now();
          return {
            ok: true, candidates: 0, deepened: 0, holdingsPersisted: 0, holdingsUnresolved: 0, searches: 0, llm: "skipped",
            growwSourced: 0, llmSourced: 0, ...EMPTY_MS_STATS,
            error: "no equity candidates — run the AMFI import first (all listed schemes may already be deep-swept)",
          };
        }
        break;
      }
      totalCandidates += candidates.length;

      for (const cand of candidates) {

        let res: DeepDiveResult;
        try {
          res = await deepDiveOneFund(cand, stockMap, { withRiskMetrics: true });
        } catch (e) {
          res = {
            deepened: 0,
            holdingsPersisted: 0,
            holdingsUnresolved: 0,
            searches: 0,
            llm: "failed",
            source: "none",
            growwTickerResolves: 0,
            score: null,
            predictionLabel: "",
            error: errBrief(e, 160),
            sourcesTried: [],
            sourcesServed: [],
            completeSource: null,
            stillMissing: [],
            fetchesSkipped: 0,
            searchesSaved: 0,
          };
          console.warn(`[mf-sweep] fund ${cand.amfiCode ?? cand.schemeName} failed (isolated, sweep continues):`, res.error);
        }
        perFund.push(res);
        searches += res.searches;
        holdingsPersisted += res.holdingsPersisted;
        holdingsUnresolved += res.holdingsUnresolved;
        if (res.deepened === 1) {
          deepened++;
          if (res.source === "groww") growwSourced++;
          else if (res.source === "ai-web") llmSourced++;
        }
        if (res.llm === "used") llmUsed++;
        else if (res.llm === "failed") llmFailed++;
        await sleep(SWEEP_GAP_MS);
      }
      if (b < batches - 1) await sleep(2_000);
    }

    mfClock().lastSweepAt = Date.now();
    const llm: FundSweepResult["llm"] = llmUsed > 0 ? "used" : llmFailed > 0 ? "failed" : "skipped";
    const stats = aggregateSweepStats(perFund);
    console.log(
      `[mf-sweep] done: ${totalCandidates} candidates · ${deepened} deepened (${growwSourced} groww / ${llmSourced} ai) · ${holdingsPersisted} holdings (${holdingsUnresolved} unresolved) · ${searches} AI searches (saved ${stats.searchesSaved}) · ${stats.completeFlags} complete flags · sources: ${stats.sourcesServed.map((s) => `${s.sourceId}×${s.funds}`).join(", ") || "none"} · llm=${llm}`,
    );
    return { ok: true, candidates: totalCandidates, deepened, holdingsPersisted, holdingsUnresolved, searches, llm, growwSourced, llmSourced, ...stats };
  })().finally(() => {
    mfClock().sweepInFlight = null;
  });
  return mfClock().sweepInFlight as Promise<FundSweepResult>;
}

export interface MutualFundQuery {
  category: string | null;
  search: string | null;
  tier: "all" | "deep" | "listed";
  sort: FundSort;
  dir: "asc" | "desc";
  limit: number;
  offset: number;

  aumMinCr?: number | null;
  aumMaxCr?: number | null;
  expenseMaxPct?: number | null;
  return3yMinPct?: number | null;
  riskLevel?: string | null;
}

export interface FundHoldingRow extends HoldingLite {
  stockAnalysis: StockAnalysisLite | null;
}

export interface FundSourceSummary {
  sourceId: string;
  label: string;
  fields: number;
  complete: boolean;
  lastServedAt: string;
  lastFailedAt: string | null;
  evictions: number;
  missing: string[];
}

export interface FundStateRow extends FundLite {
  id: string;
  analysisAt: string | null;
  lastSweptAt: string | null;
  analysis: FundAnalysis | null;
  holdings: HoldingLite[] | null;

  sources: FundSourceSummary[] | null;
}

const FUND_SELECT = {
  id: true,
  schemeName: true, amfiCode: true, fundHouse: true, category: true, tier: true,
  nav: true, navDate: true, aumCr: true, expenseRatioPct: true, portfolioTurnoverPct: true,
  return1yPct: true, return3yCagrPct: true, return5yCagrPct: true, returnSiP5yXirrPct: true,
  riskLevel: true, fundManager: true, inceptionDateKey: true, fundScore: true,
  analysisJson: true, analysisAt: true, lastSweptAt: true,
} satisfies Prisma.MutualFundSelect;

const FUND_LIST_SELECT = {
  id: true,
  schemeName: true, amfiCode: true, fundHouse: true, category: true, tier: true,
  nav: true, navDate: true, aumCr: true, expenseRatioPct: true,

  portfolioTurnoverPct: true,
  return1yPct: true, return3yCagrPct: true, return5yCagrPct: true, returnSiP5yXirrPct: true,
  riskLevel: true, fundManager: true, inceptionDateKey: true, fundScore: true,
  lastSweptAt: true,
} satisfies Prisma.MutualFundSelect;

type DbFundRow = Prisma.MutualFundGetPayload<{ select: typeof FUND_SELECT }>;

function parseAnalysisJson(json: string | null): (FundAnalysis & { sourceUrls?: string[]; scoreCoverage?: number }) | null {
  if (!json) return null;
  try {
    const a = JSON.parse(json) as FundAnalysis;
    return a && Array.isArray(a.pillars) && a.holdingsQuality && a.prediction ? a : null;
  } catch {
    return null;
  }
}

export interface FundSourceDetail {
  sourceId: string;
  label: string;
  fields: string[];
  missing: string[];
  complete: boolean;
  sourceUrl: string | null;
  lastServedAt: string;
  lastFailedAt: string | null;
  failCount: number;
  evictions: number;
}

async function tierCountsFor(whereMinusTier: Prisma.MutualFundWhereInput): Promise<{ all: number; deep: number; listed: number }> {
  const grouped = await db.mutualFund.groupBy({
    by: ["tier"],
    _count: { _all: true },
    where: whereMinusTier,
  });
  let deep = 0;
  let listed = 0;
  for (const g of grouped) {
    if (g.tier === "deep") deep = g._count._all;
    else listed += g._count._all;
  }
  return { all: deep + listed, deep, listed };
}

export async function getMutualFundState(q: MutualFundQuery): Promise<{
  rows: FundStateRow[];
  stats: FundStats;
  total: number;
  categories: string[];
  categoryCounts: Array<{ category: string; count: number }>;
  tierCounts: { all: number; deep: number; listed: number };
  median3yDeep: number | null;
  lastSweepAt: string | null;
}> {

  const searchOr: Prisma.MutualFundWhereInput["OR"] = q.search
    ? [{ schemeName: { contains: q.search } }, { fundHouse: { contains: q.search } }, { amfiCode: { contains: q.search } }]
    : undefined;

  const numeric: Prisma.MutualFundWhereInput = {
    ...(q.aumMinCr != null || q.aumMaxCr != null
      ? { aumCr: { ...(q.aumMinCr != null ? { gte: q.aumMinCr } : {}), ...(q.aumMaxCr != null ? { lte: q.aumMaxCr } : {}) } }
      : {}),
    ...(q.expenseMaxPct != null ? { expenseRatioPct: { lte: q.expenseMaxPct } } : {}),
    ...(q.return3yMinPct != null ? { return3yCagrPct: { gte: q.return3yMinPct } } : {}),
    ...(q.riskLevel ? { riskLevel: q.riskLevel } : {}),
  };
  const where: Prisma.MutualFundWhereInput = {
    ...(q.category ? { category: q.category } : {}),
    ...(q.tier !== "all" ? { tier: q.tier } : {}),
    ...(q.search ? { OR: searchOr } : {}),
    ...numeric,
  };

  const whereMinusTier: Prisma.MutualFundWhereInput = {
    ...(q.category ? { category: q.category } : {}),
    ...(q.search ? { OR: searchOr } : {}),
    ...numeric,
  };

  const [dbRows, total, tierCounts, catGrouped] = await Promise.all([
    db.mutualFund.findMany({ where, select: FUND_LIST_SELECT }),
    db.mutualFund.count({ where }),
    tierCountsFor(whereMinusTier),
    db.mutualFund.groupBy({
      by: ["category"],
      _count: { _all: true },
      where: whereMinusTier,
    }),
  ]);

  const dbById = new Map(dbRows.map((r) => [r.id, r]));
  const fundLites: FundLite[] = dbRows.map((r) => ({
    schemeName: r.schemeName,
    amfiCode: r.amfiCode,
    fundHouse: r.fundHouse,
    category: r.category,
    tier: r.tier,
    nav: r.nav,
    navDate: r.navDate,
    aumCr: r.aumCr,
    expenseRatioPct: r.expenseRatioPct,

    portfolioTurnoverPct: r.portfolioTurnoverPct ?? null,
    return1yPct: r.return1yPct,
    return3yCagrPct: r.return3yCagrPct,
    return5yCagrPct: r.return5yCagrPct,
    returnSiP5yXirrPct: r.returnSiP5yXirrPct,
    riskLevel: r.riskLevel,
    fundManager: r.fundManager,
    inceptionDateKey: r.inceptionDateKey,
    fundScore: r.fundScore,
  }));
  const litesWithIds: Array<FundLite & { id: string }> = fundLites.map((f, i) => ({ ...f, id: dbRows[i].id }));

  const sorted = sortMutualFunds(litesWithIds, q.sort, q.dir) as Array<FundLite & { id: string }>;
  const pageRows = sorted.slice(q.offset, q.offset + q.limit);

  const pageDeepIds = pageRows.filter((f) => f.tier === "deep").map((f) => f.id);
  const analysisById = new Map<string, DbFundRow>();
  if (pageDeepIds.length > 0) {
    const deepRows = await db.mutualFund.findMany({
      where: { id: { in: pageDeepIds } },
      select: { id: true, analysisJson: true, analysisAt: true },
    });
    for (const d of deepRows) analysisById.set(d.id, d as DbFundRow);
  }
  const holdingsByFundId = new Map<string, HoldingLite[]>();
  if (pageDeepIds.length > 0) {
    const holdings = await db.fundHolding.findMany({
      where: { fundId: { in: pageDeepIds } },
      orderBy: { weightPct: "desc" },
      select: { fundId: true, stockName: true, ticker: true, weightPct: true },
    });
    for (const h of holdings) {
      const list = holdingsByFundId.get(h.fundId) ?? [];
      list.push({ stockName: h.stockName, ticker: h.ticker, weightPct: h.weightPct });
      holdingsByFundId.set(h.fundId, list);
    }
  }

  const sourcesByFundId = new Map<string, FundSourceSummary[]>();
  if (pageDeepIds.length > 0) {
    try {
      const pageDeep = pageRows.filter((f) => f.tier === "deep");
      const entityKeys = pageDeep.map((f) => fundEntityKey(f.amfiCode, baseSchemeName(f.schemeName)));
      const flagsByKey = await getEntitiesFlags("mf", entityKeys);
      const keyById = new Map(pageDeep.map((f) => [f.id, fundEntityKey(f.amfiCode, baseSchemeName(f.schemeName))]));
      const catalogLabels = new Map(MF_SOURCE_CATALOG.map((s) => [s.id, s.label]));
      for (const [fundId, key] of keyById) {
        const flags = flagsByKey.get(key) ?? [];
        if (flags.length === 0) continue;
        sourcesByFundId.set(
          fundId,
          flags
            .map((fl) => ({
              sourceId: fl.sourceId,
              label: catalogLabels.get(fl.sourceId) ?? fl.sourceId,
              fields: fl.fields.length,
              complete: fl.complete,
              lastServedAt: new Date(fl.lastServedMs).toISOString(),
              lastFailedAt: fl.lastFailedMs != null ? new Date(fl.lastFailedMs).toISOString() : null,
              evictions: fl.evictions,
              missing: fl.missing,
            }))
            .sort((a, b) => b.fields - a.fields),
        );
      }
    } catch (err) {
      console.error("[mf-read] source flags for the page failed (degraded):", (err as Error).message?.slice(0, 100));
    }
  }

  const rows: FundStateRow[] = pageRows.map((f) => {
    const analysisRow = analysisById.get(f.id);
    return {
      schemeName: f.schemeName,
      amfiCode: f.amfiCode,
      fundHouse: f.fundHouse,
      category: f.category,
      tier: f.tier,
      nav: f.nav,
      navDate: f.navDate,
      aumCr: f.aumCr,
      expenseRatioPct: f.expenseRatioPct,
      return1yPct: f.return1yPct,
      return3yCagrPct: f.return3yCagrPct,
      return5yCagrPct: f.return5yCagrPct,
      returnSiP5yXirrPct: f.returnSiP5yXirrPct,
      riskLevel: f.riskLevel,
      fundManager: f.fundManager,
      inceptionDateKey: f.inceptionDateKey,
      fundScore: f.fundScore,
      id: f.id,
      analysisAt: analysisRow?.analysisAt?.toISOString() ?? null,
      lastSweptAt: dbById.get(f.id)?.lastSweptAt?.toISOString() ?? null,
      analysis: f.tier === "deep" ? parseAnalysisJson(analysisRow?.analysisJson ?? null) : null,
      holdings: f.tier === "deep" ? holdingsByFundId.get(f.id) ?? [] : null,
      sources: f.tier === "deep" ? sourcesByFundId.get(f.id) ?? null : null,
    };
  });

  const stats = computeFundStats(fundLites);
  const deep3y = fundLites
    .filter((f) => f.tier === "deep" && f.return3yCagrPct != null)
    .map((f) => f.return3yCagrPct as number)
    .sort((a, b) => a - b);
  const median3yDeep =
    deep3y.length === 0
      ? null
      : Math.round((deep3y.length % 2 === 1 ? deep3y[Math.floor(deep3y.length / 2)] : (deep3y[deep3y.length / 2 - 1] + deep3y[deep3y.length / 2]) / 2) * 10) / 10;

  const lastSwept = dbRows.length > 0
    ? dbRows.reduce((m, r) => (r.lastSweptAt && r.lastSweptAt.getTime() > m ? r.lastSweptAt.getTime() : m), 0)
    : 0;

  let lastSweepMs = lastSwept;
  if (q.tier === "listed") {
    const freshest = await db.mutualFund.findFirst({ where: { tier: "deep" }, orderBy: { lastSweptAt: "desc" }, select: { lastSweptAt: true } });
    lastSweepMs = freshest?.lastSweptAt?.getTime() ?? 0;
  }

  return {
    rows,
    stats,
    total,
    categories: catGrouped.map((c) => c.category).filter((c): c is string => c != null).sort(),
    categoryCounts: catGrouped
      .filter((c): c is { category: string; _count: { _all: number } } => c.category != null)
      .map((c) => ({ category: c.category, count: c._count._all }))
      .sort((a, b) => b.count - a.count || a.category.localeCompare(b.category)),
    tierCounts,
    median3yDeep,
    lastSweepAt: lastSweepMs > 0 ? new Date(lastSweepMs).toISOString() : null,
  };
}

function parseStyleJson(styleJson: string): FundStyleFacts {
  try {
    const raw = JSON.parse(styleJson) as Partial<FundStyleFacts>;
    return {
      medianHoldingMcapCr: raw.medianHoldingMcapCr ?? null,
      top10WeightPct: raw.top10WeightPct ?? null,
      resolvedWeightPct: raw.resolvedWeightPct ?? null,
      topSectors: Array.isArray(raw.topSectors)
        ? raw.topSectors
            .filter((s) => s != null && typeof s.sector === "string")
            .map((s) => ({ sector: s.sector as string, weightPct: Number(s.weightPct) || 0 }))
        : [],
    };
  } catch {
    return { medianHoldingMcapCr: null, top10WeightPct: null, resolvedWeightPct: null, topSectors: [] };
  }
}

export async function fundStyleSnapshotHistory(fundId: string): Promise<FundStyleSnapshotLite[] | null> {
  try {
    const rows = await db.fundStyleSnapshot.findMany({
      where: { fundId },
      orderBy: { asOfKey: "asc" },
      select: { asOfKey: true, managerName: true, category: true, styleJson: true },
    });
    return rows.map((r) => ({
      asOfKey: r.asOfKey,
      managerName: r.managerName,
      category: r.category,
      style: parseStyleJson(r.styleJson),
    }));
  } catch {
    return null;
  }
}

export async function getFundDetail(idOrName: string): Promise<{
  fund: FundStateRow;
  holdings: FundHoldingRow[];
  navHistory: NavPointLite[];
  navStats: NavHistoryStats;

  returnBasis: { basis: "total-return" | "raw-nav"; reinvestedPayouts: number; note: string };
  categoryMedian: { category: string | null; return3y: number | null; return5y: number | null; deepCount: number } | null;
  sourceFlags: FundSourceDetail[];

  styleHistory: FundStyleSnapshotLite[];

  styleWatch: FundStyleWatch | null;
} | null> {
  let id = idOrName.trim();
  try {
    id = decodeURIComponent(id);
  } catch (err) {
    console.debug("mf detail decode skip:", err);
  }
  const row = await db.mutualFund.findFirst({
    where: /^[a-z0-9]{20,}$/i.test(id) ? { id } : { OR: [{ id }, { amfiCode: id }, { schemeName: id }] },
    select: FUND_SELECT,
  });
  if (!row) return null;

  const navCountNow = await db.fundNavPoint.count({ where: { fundId: row.id } });
  if (navCountNow < NAV_LAZY_MIN && row.amfiCode != null) {
    const res = await backfillFundNavHistory({ id: row.id, amfiCode: row.amfiCode }).catch(() => null);
    if (res && res.written > 0) {
      console.log(`[mf-nav] lazy backfill: ${row.schemeName} +${res.written} real AMFI NAV points (MFAPI)`);
    }
  }

  const [holdings, navPointsDesc, catMedianRow] = await Promise.all([
    db.fundHolding.findMany({
      where: { fundId: row.id },
      orderBy: { weightPct: "desc" },
      select: { stockName: true, ticker: true, weightPct: true, asOfKey: true },
    }),
    db.fundNavPoint.findMany({
      where: { fundId: row.id },
      orderBy: { dateKey: "desc" },
      take: 1825,
      select: { dateKey: true, nav: true },
    }),
    row.category != null
      ? db.mutualFund.findMany({
          where: { tier: "deep", category: row.category },
          select: { return3yCagrPct: true, return5yCagrPct: true },
        })
      : Promise.resolve([] as Array<{ return3yCagrPct: number | null; return5yCagrPct: number | null }>),
  ]);

  const navHistory: NavPointLite[] = [...navPointsDesc].reverse().map((p) => ({ dateKey: p.dateKey, nav: p.nav }));

  let navStats = navHistoryStats(navHistory);
  let returnBasis: { basis: "total-return" | "raw-nav"; reinvestedPayouts: number; note: string } = {
    basis: "raw-nav",
    reinvestedPayouts: 0,
    note: "no stored payout rows — the NAV ladder IS the total return (growth schemes have nothing to reinvest)",
  };
  try {
    const payouts = row.amfiCode != null ? await loadIdcwPayoutsForAmfiCode(row.amfiCode) : [];
    if (payouts.length > 0) {
      const tr = totalReturnSeries(navHistory, payouts);
      if (tr.reinvestedPayouts > 0 && tr.series.length >= 2) {
        navStats = navHistoryStats(tr.series.map((p) => ({ dateKey: p.dateKey, nav: p.valuePerUnit })));
        returnBasis = {
          basis: "total-return",
          reinvestedPayouts: tr.reinvestedPayouts,
          note: `IDCW total return: ${tr.reinvestedPayouts} payout(s) reinvested at the ex-date NAV — the stats (CAGR/returns) ride the reinvested ladder; the chart shows the raw NAV ladder (${tr.skippedPayouts} payout(s) before the stored history, skipped honestly)`,
        };
      } else if (tr.skippedPayouts > 0) {
        returnBasis = {
          basis: "raw-nav",
          reinvestedPayouts: 0,
          note: `payout rows exist but none reinvest inside the stored NAV window — raw NAV stands, named`,
        };
      }
    }
  } catch {
  }

  const med = (vals: number[]): number | null => {
    if (vals.length === 0) return null;
    const s = [...vals].sort((a, b) => a - b);
    const mid = Math.floor(s.length / 2);
    return Math.round((s.length % 2 === 1 ? s[mid] : (s[mid - 1] + s[mid]) / 2) * 10) / 10;
  };
  const categoryMedian = row.category != null
    ? {
        category: row.category,
        return3y: med(catMedianRow.map((r) => r.return3yCagrPct).filter((v): v is number => v != null)),
        return5y: med(catMedianRow.map((r) => r.return5yCagrPct).filter((v): v is number => v != null)),
        deepCount: catMedianRow.length,
      }
    : null;

  let stockMap: Map<string, StockAnalysisLite> = new Map();
  if (holdings.some((h) => h.ticker != null)) {
    stockMap = await buildStockAnalysisMap();
  }

  const entityKey = fundEntityKey(row.amfiCode, baseSchemeName(row.schemeName));
  let sourceFlags: FundSourceDetail[] = [];
  try {
    const flags = await getEntityFlags("mf", entityKey);
    const catalogLabels = new Map(MF_SOURCE_CATALOG.map((s) => [s.id, s.label]));
    sourceFlags = flags
      .map((fl) => ({
        sourceId: fl.sourceId,
        label: catalogLabels.get(fl.sourceId) ?? fl.sourceId,
        fields: fl.fields,
        missing: fl.missing,
        complete: fl.complete,
        sourceUrl: fl.sourceUrl,
        lastServedAt: new Date(fl.lastServedMs).toISOString(),
        lastFailedAt: fl.lastFailedMs != null ? new Date(fl.lastFailedMs).toISOString() : null,
        failCount: fl.failCount,
        evictions: fl.evictions,
      }))
      .sort((a, b) => b.fields.length - a.fields.length);
  } catch (err) {
    console.error("[mf-read] fund source flags failed (degraded):", (err as Error).message?.slice(0, 100));
  }

  const fund: FundStateRow = {
    schemeName: row.schemeName,
    amfiCode: row.amfiCode,
    fundHouse: row.fundHouse,
    category: row.category,
    tier: row.tier,
    nav: row.nav,
    navDate: row.navDate,
    aumCr: row.aumCr,
    expenseRatioPct: row.expenseRatioPct,
    return1yPct: row.return1yPct,
    return3yCagrPct: row.return3yCagrPct,
    return5yCagrPct: row.return5yCagrPct,
    returnSiP5yXirrPct: row.returnSiP5yXirrPct,
    riskLevel: row.riskLevel,
    fundManager: row.fundManager,
    inceptionDateKey: row.inceptionDateKey,
    fundScore: row.fundScore,
    id: row.id,
    analysisAt: row.analysisAt?.toISOString() ?? null,
    lastSweptAt: row.lastSweptAt?.toISOString() ?? null,
    analysis: parseAnalysisJson(row.analysisJson),
    holdings: holdings.map((h) => ({ stockName: h.stockName, ticker: h.ticker, weightPct: h.weightPct })),
    sources: sourceFlags.length > 0
      ? sourceFlags.map((fl) => ({
          sourceId: fl.sourceId,
          label: fl.label,
          fields: fl.fields.length,
          complete: fl.complete,
          lastServedAt: fl.lastServedAt,
          lastFailedAt: fl.lastFailedAt,
          evictions: fl.evictions,
          missing: fl.missing,
        }))
      : null,
  };

  const styleHistory = await fundStyleSnapshotHistory(row.id);
  const styleWatch: FundStyleWatch | null =
    styleHistory == null ? null : assessFundStyleDrift(styleHistory, Date.now());

  return {
    fund,
    holdings: holdings.map((h) => ({
      stockName: h.stockName,
      ticker: h.ticker,
      weightPct: h.weightPct,
      stockAnalysis: h.ticker != null ? stockMap.get(h.ticker) ?? null : null,
    })),
    navHistory,
    navStats,
    returnBasis,
    categoryMedian,
    sourceFlags,
    styleHistory: styleHistory ?? [],
    styleWatch,
  };
}

const MF_SLOT_MINUTES_IST = 20 * 60 + 30;
const MF_SLOT_WINDOW_MIN = 120;
const MF_AUTO_TICK_MS = 10 * 60_000;

const G = globalThis as unknown as {
  __mfSweepTimer?: ReturnType<typeof setTimeout> | null;
  __mfSweepArmed?: boolean;
  __mfSweepLastSlotKey?: string | null;
  __mfSweepLastAutoAt?: number | null;
  __mfBootDeferLogged?: boolean;
};

async function autoTick(): Promise<void> {
  try {
    if (!G.__mfSweepArmed) return;

    if (!(await autoFetchEnabled())) return;

    if (continuousSweepCoordinatorAlive()) return;

    const mfGraceLeft = bootGraceRemainingMs(BOOT_STAGGER_MS.mfEngine);
    if (mfGraceLeft > 0) {
      if (!G.__mfBootDeferLogged) {
        G.__mfBootDeferLogged = true;
        bootDeferNote("mutual-fund engine", mfGraceLeft);
      }
      return;
    }
    const now = Date.now();
    const key = istDateKey(now);
    const mins = istMinutes(now);
    const slotKey = `${key}#${MF_SLOT_MINUTES_IST}`;
    if (mins >= MF_SLOT_MINUTES_IST && mins < MF_SLOT_MINUTES_IST + MF_SLOT_WINDOW_MIN && G.__mfSweepLastSlotKey !== slotKey) {
      console.log("[mf-sweep] daily auto slot 20:30 IST — importing the AMFI master list, then deep-diving ALL pending equity funds (v4.16.6: sized from the live pending total — no per-day cap)…");
      const imp = await importAmfiMasterList({ force: true });
      console.log(`[mf-sweep] AMFI import: fetched=${imp.fetched} · ${imp.created} created · ${imp.updated} NAV-updated${imp.error ? ` · ${imp.error}` : ""}`);

      const pending = await countDeepSweepPending().catch(() => null);
      const plan = deepSweepAutoPlan(pending?.total ?? null);
      if (pending != null) {
        console.log(`[mf-sweep] auto plan: ${pending.total.toLocaleString("en-IN")} pending equity fund(s) → ${plan.batches} batch(es) × ${plan.limit}`);
      }
      const res = await sweepFundDeepDive({ force: true, ...plan });
      G.__mfSweepLastAutoAt = Date.now();
      console.log(
        `[mf-sweep] auto sweep done: ${res.deepened} deepened · ${res.holdingsPersisted} holdings (${res.holdingsUnresolved} unresolved) · llm=${res.llm}${res.error ? ` · ${res.error}` : ""}`,
      );

      if (res.ok) G.__mfSweepLastSlotKey = slotKey;

      if (G.__mfSweepLastSlotKey === slotKey) {
        void import("@/lib/market-data/problem-log")
          .then(({ markProblemsFixed }) => markProblemsFixed("mutual-fund-tracker/autoTick", "mutual-fund-tracker/autoTick"))
          .catch(() => undefined);
      }
    }
  } catch (err) {
    console.error("[mf-sweep] auto tick failed (re-arming anyway):", (err as Error).message);

    void import("@/lib/market-data/problem-log")
      .then(({ logProblem }) =>
        logProblem({
          kind: "engine-error",
          where: "mutual-fund-tracker/autoTick",
          detail: `fund sweep auto tick failed (heartbeat re-armed): ${(err as Error).message.slice(0, 240)}`,
          severity: "warn",
        }),
      )
      .catch(() => undefined);
  } finally {
    if (G.__mfSweepArmed) scheduleTick(MF_AUTO_TICK_MS);
  }
}

function scheduleTick(ms: number): void {
  if (G.__mfSweepTimer != null) return;
  G.__mfSweepTimer = setTimeout(() => {
    G.__mfSweepTimer = null;
    void autoTick();
  }, ms);
}

export function ensureMutualFundScheduler(): void {
  G.__mfSweepArmed = true;
  if (G.__mfSweepTimer != null) return;
  scheduleTick(2_000);
}

export function getMutualFundSchedule(): {
  dailyPass: string;
  rateLimitMs: number;
  lastSweepAt: string | null;
  nextEligibleAt: string;
  inFlight: boolean;
  amfiImportInFlight: boolean;
} {
  return {
    dailyPass: "20:30 IST daily (AMFI import → equity deep dive sized from the LIVE pending total — ALL pending funds per pass, no cap; manual sweep = the same all-pending one-click)",
    rateLimitMs: MF_SWEEP_MIN_INTERVAL_MS,
    lastSweepAt: mfClock().lastSweepAt > 0 ? new Date(mfClock().lastSweepAt).toISOString() : null,
    nextEligibleAt: new Date(Math.max(Date.now(), mfClock().lastSweepAt + MF_SWEEP_MIN_INTERVAL_MS)).toISOString(),
    inFlight: mfClock().sweepInFlight != null,
    amfiImportInFlight: mfClock().amfiInFlight != null,
  };
}
