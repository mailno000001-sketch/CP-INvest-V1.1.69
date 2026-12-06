import { db } from "@/lib/db";
import { autoFetchEnabled } from "@/lib/auto-fetch-control";
import { bootGraceRemainingMs, bootDeferNote, BOOT_STAGGER_MS } from "@/lib/boot-grace";
import type { CompanyBundle } from "@/lib/engine";
import type { YearlyFinancials, DataProvenance } from "@/lib/engine/types";
import { applyQuoteRefresh } from "./quote-refresh-gate";
import { getScreenerData, getScreenerSchedules, searchScreener, persistShareholdingSnapshots, ScreenerRateLimitedError, ScreenerNetworkError, type ScreenerData, type ScreenerSchedules } from "./screener";
import { getQuotes, getQuoteSummary, getBalanceSheet, getChartWithMeta, type ChartPoint, type YahooBalanceSheetYear } from "./yahoo";
import { mapScreenerToFinancials, mergeWithSeed, deriveGrossProfitCr } from "./live-fundamentals";
import { parseQuarterlyResults, persistQuarterlyResults } from "./quarterly-results";
import { cached, cacheClear, cacheDelete, TTL } from "./cache";
import { resolveYahooSymbol, ensureUniverse, UNIVERSE_BY_TICKER } from "./universe";
import { invalidateCache } from "@/lib/analytics-service";
import { diffFinancialRows, planDeltaAction } from "@/lib/engine/delta";
import { crosscheckQuote, crosscheckScreenerRatios } from "@/lib/engine/data-verification";
import { logFetchFailure } from "./http";
import { logVerification, logVerificationBatchForKind } from "./verification-service";
import { recordStockImportSources } from "./stock-source-flags";

export class PermanentImportError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PermanentImportError";
  }
}

export interface SyncCompanyResult {
  ticker: string;

  resolvedAs?: string;
  latestFy?: string;
  years?: number;
  ok: boolean;
  error?: string;

  rateLimited?: boolean;

  permanent?: boolean;

  skipped?: boolean;

  rowsUnchanged?: number;

  rowsUpdated?: number;

  rowsAdded?: number;

  skippedWrite?: boolean;
}

export interface SyncStatus {
  running: boolean;
  phase: "idle" | "importing" | "ratelimited" | "done" | "halted" | "error";
  total: number;
  done: number;
  current: string | null;
  startedAt: string | null;
  finishedAt: string | null;
  results: SyncCompanyResult[];
  lastError: string | null;

  retryAt: string | null;
  cooldownRound: number;
  imported: number;
  skipped: number;
  failed: number;

  expanded: number;

  autoRun?: boolean;
}

const G = globalThis as unknown as { __ccSyncStatus?: SyncStatus; __ccAutoImport?: AutoState };

const status: SyncStatus = (G.__ccSyncStatus ??= {
  running: false,
  phase: "idle",
  total: 0,
  done: 0,
  current: null,
  startedAt: null,
  finishedAt: null,
  results: [],
  lastError: null,
  retryAt: null,
  cooldownRound: 0,
  imported: 0,
  skipped: 0,
  failed: 0,
  expanded: 0,
  autoRun: false,
});

export function getSyncStatus(): SyncStatus {
  return {
    ...status,
    results: status.results.slice(-200),
    imported: status.results.filter((r) => r.ok && !r.skipped).length,
    skipped: status.results.filter((r) => r.skipped).length,

    failed: status.results.filter((r) => !r.ok && !r.skipped && !(r as SyncCompanyResult).rateLimited && !(r as SyncCompanyResult).permanent).length,
    expanded: status.expanded,
  };
}

const STALE_MS = 12 * 60 * 60 * 1000;

const ENGINE_SECTOR_ALIASES: Array<[string, string[]]> = [
  ["Financials", ["financial services", "financial", "banking", "banks", "insurance", "investment banking & brokerage", "investment banking and brokerage", "capital markets", "diversified financials", "finance"]],
  ["IT", ["technology", "information technology", "it", "software", "software & services", "it services & consulting", "software services", "internet retail", "online services", "e-commerce"]],
  ["Consumer", ["consumer cyclical", "consumer defensive", "consumer staples", "consumer", "consumer discretionary", "apparel & accessories", "precious metals, jewellery & watches", "retailing", "specialty retail", "household appliances", "household products", "personal products", "footwear", "hotel, resort & restaurants", "restaurants", "travel & hospitality", "media", "entertainment", "gaming"]],
  ["Industrials", ["industrial", "industrials", "aerospace & defense", "aerospace and defence", "conglomerates", "construction & engineering", "construction and engineering", "industrial machinery", "electrical components & equipments", "electrical equipment", "engineering", "commercial services & supplies", "trading", "printing & stationery", "packaging"]],
  ["Energy", ["energy", "oil & gas", "oil and gas", "oil gas & consumable fuels", "gas transmission", "oil exploration & production", "coal"]],
  ["Materials", ["basic materials", "materials", "metals & mining", "construction materials", "cement & cement products", "cement", "paper & paper products", "glass", "timber & wood products", "plastic products"]],
  ["Metals", ["metals", "steel", "iron & steel", "iron and steel", "iron & steel products", "non-ferrous metals", "aluminium", "precious metals"]],
  ["Pharma", ["pharmaceuticals", "pharma", "healthcare", "health care", "biotechnology", "life sciences", "hospitals & diagnostic centres", "hospitals & diagnostics", "medical services"]],
  ["Automobiles", ["auto", "automobile", "automotive", "automobiles & components", "auto parts", "auto components", "two wheelers", "passenger cars", "commercial vehicles", "tyres & rubber", "batteries"]],
  ["Power", ["utilities", "power", "independent power producers", "utilities & renewable", "power generation", "power transmission", "power distribution", "renewable energy", "solar"]],
  ["Telecom", ["telecom", "telecommunication", "communication services", "telecommunication services", "telecom - equipment", "media & communication"]],
  ["Chemicals", ["chemicals", "specialty chemicals", "fertilizers & agrochemicals", "fertilizers & agro chemicals", "pesticides & agrochemicals", "commodity chemicals", "paints", "dyes & pigments"]],
  ["Railways", ["railways", "railroad", "rail equipment"]],
  ["Aviation", ["airlines", "aviation", "transportation infrastructure", "airport & airport services"]],
  ["Logistics", ["logistics", "transportation", "transport", "shipping", "port & port services", "courier services", "marine transportation"]],
  ["Real Estate", ["real estate", "realty", "real estate & construction"]],
  ["Defence", ["defence", "defense & aerospace", "aerospace & defence"]],
];

export function engineSectorFor(rawSector: string | null | undefined): string | null {
  if (!rawSector) return null;
  const n = rawSector.trim().toLowerCase();
  if (!n || n === "unclassified" || n === "bse listed (no feed)" || n === "unknown") return null;
  for (const [seed, aliases] of ENGINE_SECTOR_ALIASES) {
    if (aliases.includes(n)) return seed;
  }
  return rawSector.trim();
}

async function ensureCompanyRow(ls: {
  ticker: string;
  name: string;
  sector: string | null;
  exchange?: string | null;
  price?: number | null;
  marketCapCr?: number | null;
}): Promise<string> {
  const existing = await db.company.findUnique({
    where: { ticker: ls.ticker },
    select: { id: true },
  });
  if (existing) return existing.id;
  const sector = engineSectorFor(ls.sector) ?? "Unknown";

  const industry = ls.sector && ls.sector !== "Unclassified" ? ls.sector : "Unknown";
  const companyType = sector === "Financials" ? "financial" : "industrial";

  const snap = await db.liveStock.findUnique({
    where: { ticker: ls.ticker },
    select: { week52High: true, week52Low: true },
  });
  const created = await db.company.create({
    data: {
      ticker: ls.ticker,
      name: ls.name,
      exchanges: ls.exchange === "BSE" ? "BSE" : ls.exchange === "NSE,BSE" ? "NSE,BSE" : "NSE",
      sector,
      industry,
      companyType,
      listingYear: null,
      marketCapCr: ls.marketCapCr ?? null,
      price: ls.price ?? null,
      description: `${ls.name} — live-imported company (universe expansion)`,
      businessOverview: "",
      moatNotes: "No qualitative moat dossier yet — judge structure from the live statements below.",
      managementNotes:
        "No qualitative management dossier yet — see governance metrics (promoter holding trend) in the live data.",
      riskNotes: "Standard company-specific risks are not yet documented for this live listing — review red-flag output and filings.",
      moatScore: null,
      w52High: snap?.week52High ?? null,
      w52Low: snap?.week52Low ?? null,
      dataProvenance: {
        source: "Universe expansion — awaiting live import",
        asOf: new Date(0).toISOString(),
        methodology: "Provisional row created from the live universe directory; financials not yet imported.",
        confidence: "unverified",
        rowRef: "universe directory (tickertape/Yahoo)",
      } as object,
    },
    select: { id: true },
  });
  return created.id;
}

async function expansionCandidates(n: number, excludeTickers: string[]): Promise<
  Array<{ ticker: string; name: string; sector: string | null; exchange: string | null; price: number | null; marketCapCr: number | null }>
> {
  const excl = new Set(excludeTickers);
  const rows = await db.researchResult.findMany({
    where: { status: { not: "parked" } },
    orderBy: { marketCapCr: "desc" },
    take: n + excludeTickers.length,
    select: { ticker: true, name: true, sector: true, exchange: true, price: true, marketCapCr: true },
  });
  let filtered: Array<{ ticker: string; name: string; sector: string | null; exchange: string | null; price: number | null; marketCapCr: number | null }> =
    rows.filter((r) => !excl.has(r.ticker)).slice(0, n);

  if (filtered.length === 0) {
    const live = await db.liveStock.findMany({
      where: { type: "stock" },
      orderBy: [{ marketCapCr: "desc" }, { ticker: "asc" }],
      take: n + excludeTickers.length,
      select: { ticker: true, name: true, sector: true, exchange: true, price: true, marketCapCr: true },
    });
    filtered = live
      .filter((r) => !excl.has(r.ticker) && (r.marketCapCr ?? 0) > 0)
      .slice(0, n)
      .map((r) => ({ ...r, exchange: r.exchange ?? null, price: r.price ?? null, marketCapCr: r.marketCapCr ?? null }));

    if (filtered.length === 0) {
      const named = await db.liveStock.findMany({
        where: { type: "stock" },
        orderBy: [{ ticker: "asc" }],
        take: n + excludeTickers.length,
        select: { ticker: true, name: true, sector: true, exchange: true, price: true, marketCapCr: true },
      });
      filtered = named
        .filter((r) => !excl.has(r.ticker) && (r.name ?? "").trim().length > 0)
        .slice(0, n)
        .map((r) => ({ ...r, exchange: r.exchange ?? null, price: r.price ?? null, marketCapCr: r.marketCapCr ?? null }));
    }
  }
  return filtered;
}

const AUTO_BATCH = 300;
const AUTO_GIVE_UP_AFTER = 5;
const AUTO_CYCLE_ACTIVE_MS = 60_000;
const AUTO_CYCLE_IDLE_MS = 10 * 60_000;
const AUTO_DEEP_SAFETY_MS = 30 * 24 * 60 * 60 * 1000;

export interface AutoImportStatus {
  enabled: boolean;
  mode: "idle" | "expanding" | "refreshing" | "boot-deferred";
  batch: number;
  cycles: number;
  lastCycleAt: string | null;
  nextCycleAt: string | null;
  companyCount: number;
  verifiedCount: number;
  staleCount: number;
  remainingCandidates: number;
  universeTarget: number;
  run: {
    running: boolean;
    autoRun: boolean;
    done: number;
    total: number;
    current: string | null;
    phase: SyncStatus["phase"];
    retryAt: string | null;
  } | null;
  givenUp: Array<{ ticker: string; error: string; attempts: number }>;
}

interface AutoState {
  timer: ReturnType<typeof setTimeout> | null;
  busy: boolean;
  cycles: number;
  mode: AutoImportStatus["mode"];
  lastCycleAt: number | null;
  nextCycleAt: number | null;
  lastHarvestedFinish: string | null;
  failures: Map<string, { count: number; error: string }>;
  stats: { companyCount: number; verifiedCount: number; staleCount: number; remainingCandidates: number } | null;
}

function autoState(): AutoState {
  return (G.__ccAutoImport ??= {
    timer: null,
    busy: false,
    cycles: 0,
    mode: "idle",
    lastCycleAt: null,
    nextCycleAt: null,
    lastHarvestedFinish: null,
    failures: new Map(),
    stats: null,
  });
}

export function ensureAutoImportScheduler(): void {
  const s = autoState();
  if (s.timer != null || s.busy) return;
  void autoCycle(s);
}

async function autoCycle(s: AutoState): Promise<void> {
  s.busy = true;
  s.timer = null;
  s.lastCycleAt = Date.now();
  s.cycles++;
  try {

    const graceLeft = bootGraceRemainingMs(BOOT_STAGGER_MS.importPilot);
    if (graceLeft > 0) {
      if (s.cycles <= 3) bootDeferNote("auto-import pilot", graceLeft);
      s.mode = "boot-deferred";
      return;
    }

    if (!(await autoFetchEnabled())) {
      s.mode = "idle";
      return;
    }
    if (status.running) {

      if (status.autoRun) s.mode = status.expanded > 0 ? "expanding" : "refreshing";
      return;
    }
    autoHarvest(s);

    const companies = await db.company.findMany({
      select: { ticker: true, dataProvenance: true, marketCapCr: true },
    });
    const now = Date.now();

    let flagged: string[] = [];
    try {
      const { getDeepRefreshQueue } = await import("@/lib/research/daily-engine");
      flagged = await getDeepRefreshQueue();
    } catch {
    }

    const companyTickers = new Set(companies.map((c) => c.ticker));
    const orphans = flagged.filter((t) => !companyTickers.has(t));
    if (orphans.length > 0) {
      const rows = await db.researchResult.findMany({
        where: { ticker: { in: orphans } },
        select: { ticker: true, name: true, sector: true, exchange: true, price: true, marketCapCr: true },
      });
      for (const r of rows) {
        await ensureCompanyRow(r);
        companies.push({
          ticker: r.ticker,
          dataProvenance: { asOf: new Date(0).toISOString(), confidence: "unverified" },
          marketCapCr: r.marketCapCr ?? null,
        });
      }
    }
    const flagSet = new Set(flagged);
    let verified = 0;
    const queueDue: string[] = [];
    for (const c of companies) {
      const prov = (c.dataProvenance ?? {}) as { asOf?: string; confidence?: string };
      const asOf = prov.asOf ? Date.parse(prov.asOf) : NaN;
      const isVerified = prov.confidence === "verified" && Number.isFinite(asOf);
      const safetyDue = !isVerified || now - asOf > AUTO_DEEP_SAFETY_MS;
      if (flagSet.has(c.ticker) || safetyDue) queueDue.push(c.ticker);
      else if (isVerified) verified++;
    }
    const givenUp = new Set(
      [...s.failures.entries()].filter(([, f]) => f.count >= AUTO_GIVE_UP_AFTER).map(([t]) => t),
    );

    const parkedTickers = new Set(
      (await db.researchResult.findMany({ where: { status: "parked" }, select: { ticker: true } })).map((r) => r.ticker),
    );
    const queueStale = queueDue.filter((t) => !givenUp.has(t) && !parkedTickers.has(t));

    const mcapByTicker = new Map(companies.map((c) => [c.ticker, c.marketCapCr ?? null]));
    const mcapOf = (t: string): number => {
      const m = mcapByTicker.get(t);
      return typeof m === "number" && Number.isFinite(m) && m > 0 ? m : -Infinity;
    };
    queueStale.sort((a, b) => {
      const fa = flagSet.has(a) ? 0 : 1;
      const fb = flagSet.has(b) ? 0 : 1;
      if (fa !== fb) return fa - fb;
      return mcapOf(b) - mcapOf(a);
    });
    const remaining = await countRemainingCandidates(companies.map((c) => c.ticker));
    s.stats = {
      companyCount: companies.length,
      verifiedCount: verified,
      staleCount: queueStale.length,
      remainingCandidates: remaining,
    };

    if (queueStale.length > 0) {
      s.mode = "refreshing";

      const batch = queueStale.slice(0, AUTO_BATCH);
      await startLiveImport({ tickers: batch, skipTickers: [...givenUp], auto: true });
    } else if (remaining > 0) {
      s.mode = "expanding";
      await startLiveImport({ expand: Math.min(AUTO_BATCH, remaining), skipTickers: [...givenUp, ...parkedTickers], auto: true });
    } else {
      s.mode = "idle";
    }
  } catch (e) {
    logFetchFailure("[auto-import] cycle error", e instanceof Error ? e.message : String(e));
  } finally {
    s.busy = false;
    scheduleAutoCycle(
      s,
      status.running ? AUTO_CYCLE_ACTIVE_MS : s.mode === "idle" ? AUTO_CYCLE_IDLE_MS : AUTO_CYCLE_ACTIVE_MS,
    );
  }
}

function scheduleAutoCycle(s: AutoState, ms: number): void {
  if (s.timer != null) return;
  s.nextCycleAt = Date.now() + ms;
  s.timer = setTimeout(() => {
    void autoCycle(s);
  }, ms);
}

function autoHarvest(s: AutoState): void {
  const finished = status.finishedAt;
  if (!finished || finished === s.lastHarvestedFinish) return;
  s.lastHarvestedFinish = finished;
  let importedOk = 0;
  const okTickers: string[] = [];
  const newlyParked: string[] = [];
  for (const r of status.results) {
    if (r.skipped) continue;
    if (r.ok) {
      s.failures.delete(r.ticker);
      importedOk++;
      okTickers.push(r.ticker);
    } else if (!r.rateLimited && !r.permanent) {

      const prev = s.failures.get(r.ticker);
      const count = (prev?.count ?? 0) + 1;
      s.failures.set(r.ticker, { count, error: r.error ?? "unknown error" });
      if (count >= AUTO_GIVE_UP_AFTER) newlyParked.push(r.ticker);
    }
  }
  if (importedOk > 0) {
    void (async () => {
      try {
        const { syncDeepVerdicts } = await import("@/lib/research/daily-engine");
        await syncDeepVerdicts(okTickers);
      } catch {
      }
    })();
  }
  if (newlyParked.length > 0) {

    void (async () => {
      try {
        const { parkResearchRow } = await import("@/lib/research/daily-engine");
        for (const t of newlyParked) await parkResearchRow(t, "pilot gave up after 5 auto attempts");
      } catch {
      }
    })();

    void import("@/lib/market-data/problem-log")
      .then(({ logProblem }) =>
        logProblem({
          kind: "import-parked",
          where: "live-import/autoHarvest",
          detail: `${newlyParked.length} company import(s) parked after 5 failed auto attempts: ${newlyParked.slice(0, 10).join(", ")}${newlyParked.length > 10 ? "…" : ""} — the self-heal engine re-queues them for fresh retry windows`,
          severity: "warn",
        }),
      )
      .catch(() => undefined);
  }
}

async function countRemainingCandidates(existing: string[]): Promise<number> {
  const excl = new Set(existing);
  const rows = await db.researchResult.findMany({
    where: { status: { not: "parked" } },
    select: { ticker: true },
  });
  return rows.filter((r) => !excl.has(r.ticker)).length;
}

export function getAutoImportStatus(): AutoImportStatus {
  const s = G.__ccAutoImport;
  const stats = s?.stats ?? { companyCount: 0, verifiedCount: 0, staleCount: 0, remainingCandidates: 0 };
  const givenUp = s
    ? [...s.failures.entries()]
        .filter(([, f]) => f.count >= AUTO_GIVE_UP_AFTER)
        .map(([ticker, f]) => ({ ticker, error: f.error, attempts: f.count }))
    : [];
  return {
    enabled: s != null,
    mode: s?.mode ?? "idle",
    batch: AUTO_BATCH,
    cycles: s?.cycles ?? 0,
    lastCycleAt: s?.lastCycleAt ? new Date(s.lastCycleAt).toISOString() : null,
    nextCycleAt: s?.nextCycleAt ? new Date(s.nextCycleAt).toISOString() : null,
    companyCount: stats.companyCount,
    verifiedCount: stats.verifiedCount,
    staleCount: stats.staleCount,
    remainingCandidates: stats.remainingCandidates,
    universeTarget: stats.companyCount + stats.remainingCandidates,
    run: status.running
      ? {
          running: true,
          autoRun: status.autoRun ?? false,
          done: status.done,
          total: status.total,
          current: status.current,
          phase: status.phase,
          retryAt: status.retryAt,
        }
      : null,
    givenUp,
  };
}

export async function maybeAutoSync(): Promise<boolean> {
  ensureAutoImportScheduler();
  return status.running;
}

export async function autoRunHaltRequested(isAutoRun: boolean): Promise<boolean> {
  if (!isAutoRun) return false;
  return !(await autoFetchEnabled());
}

export async function startLiveImport(opts?: {
  force?: boolean;
  expand?: number;
  tickers?: string[];
  skipTickers?: string[];
  auto?: boolean;
}): Promise<SyncStatus> {

  if (status.running) return getSyncStatus();
  status.running = true;
  let queue: string[] = [];
  let expanded = 0;
  try {

  if (opts?.force) {
    cacheClear("scrimp:");
    cacheClear("scrsched:");
    cacheClear("sum:");
    cacheClear("chart:");
  } else if (opts?.tickers?.length && opts.auto) {

    for (const t of opts.tickers) {
      cacheDelete(`scrimp:${t}`);
      cacheDelete(`scrsched:${t}`);
      cacheDelete(`sum:${t}`);
    }
  }
  const companies = await db.company.findMany({
    orderBy: { ticker: "asc" },
    select: { ticker: true, dataProvenance: true, marketCapCr: true, price: true },
  });

  const fresh = new Set<string>();
  if (!opts?.force) {
    for (const c of companies) {
      if (opts?.tickers && opts.tickers.includes(c.ticker)) continue;
      const prov = (c.dataProvenance ?? {}) as { asOf?: string; confidence?: string };
      const asOf = prov.asOf ? Date.parse(prov.asOf) : NaN;
      if (prov.confidence === "verified" && Number.isFinite(asOf) && Date.now() - asOf < STALE_MS) {
        fresh.add(c.ticker);
      }
    }
  }
  const skipSet = new Set(opts?.skipTickers ?? []);

  if (!opts?.force) {
    const parked = await db.researchResult.findMany({ where: { status: "parked" }, select: { ticker: true } });
    for (const p of parked) skipSet.add(p.ticker);
  }
  if (opts?.tickers) {
    const set = new Set(opts.tickers);
    queue = companies.map((c) => c.ticker).filter((t) => set.has(t) && !skipSet.has(t));
  } else {
    queue = companies.map((c) => c.ticker).filter((t) => !fresh.has(t) && !skipSet.has(t));
  }

  if (opts?.expand && opts.expand > 0) {
    try {
      await ensureUniverse();
      const candidates = await expansionCandidates(opts.expand, companies.map((c) => c.ticker));
      for (const c of candidates) await ensureCompanyRow(c);
      queue = [...queue, ...candidates.map((c) => c.ticker)];
      expanded = candidates.length;
    } catch (e) {
      console.error("[live-import] expansion candidate selection failed:", (e as Error).message);
    }
  }

  Object.assign(status, {
    running: true,
    phase: "importing",
    total: queue.length,
    done: 0,
    current: null,
    startedAt: new Date().toISOString(),
    finishedAt: null,
    results: [],
    lastError: null,
    retryAt: null,
    cooldownRound: 0,
    imported: 0,
    skipped: 0,
    failed: 0,
    expanded,
    autoRun: Boolean(opts?.auto),
  });
  } catch (err) {
    Object.assign(status, {
      running: false,
      phase: "idle",
      lastError: (err as Error).message,
      finishedAt: new Date().toISOString(),
    });
    throw err;
  }

  const detachedRun: Promise<void> = (async () => {
    const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

    const COOLDOWNS = [60_000, 120_000, 300_000, 600_000, 900_000, 1_800_000, 1_800_000, 1_800_000, 1_800_000, 1_800_000, 1_800_000, 1_800_000, 1_800_000, 1_800_000];
    let consecutiveRateLimited = 0;
    let cooldownRound = 0;

    const WORKERS = (() => {
      const v = Number(process.env.CC_IMPORT_WORKERS);
      return Number.isFinite(v) && v >= 1 && v <= 4 ? Math.floor(v) : 2;
    })();
    const basePaceMs = () => 1_200 + Math.floor(Math.random() * 1_300);
    const paceMs = () => (WORKERS > 1 ? Math.round(basePaceMs() * WORKERS) : basePaceMs());
    let cursor = 0;
    let halted = false;
    let ladderExhausted = false;
    let sharedCooldownUntilMs = 0;
    const waitSharedCooldown = async () => {
      const left = sharedCooldownUntilMs - Date.now();
      if (left > 0) await sleep(left);
    };
    await ensureUniverse();
    const worker = async (): Promise<void> => {
      for (;;) {
        if (halted) return;
        if (await autoRunHaltRequested(Boolean(opts?.auto))) {
          status.phase = "halted";
          status.lastError = null;
          halted = true;
          return;
        }
        const i = cursor++;
        if (i >= queue.length) return;
        await waitSharedCooldown();
        const t = queue[i];
        status.current = t;
        status.phase = "importing";
        let r = await importOneCompany(t).catch((e: unknown) => ({
          ticker: t,
          ok: false,
          error: e instanceof Error ? e.message : String(e),
        }));

        while ((r as SyncCompanyResult).rateLimited && cooldownRound < COOLDOWNS.length) {

          if (await autoRunHaltRequested(Boolean(opts?.auto))) { halted = true; return; }
          consecutiveRateLimited++;

          if (consecutiveRateLimited < 3) {
            sharedCooldownUntilMs = Math.max(sharedCooldownUntilMs, Date.now() + 20_000);
            await waitSharedCooldown();
            r = await importOneCompany(t).catch((e: unknown) => ({
              ticker: t,
              ok: false,
              error: e instanceof Error ? e.message : String(e),
            }));
            if (!(r as SyncCompanyResult).rateLimited) break;
            continue;
          }
          const cooldown = COOLDOWNS[cooldownRound];
          cooldownRound++;
          status.cooldownRound = cooldownRound;
          status.phase = "ratelimited";
          status.retryAt = new Date(Date.now() + cooldown).toISOString();

          sharedCooldownUntilMs = Math.max(sharedCooldownUntilMs, Date.now() + cooldown);
          await waitSharedCooldown();
          status.retryAt = null;
          r = await importOneCompany(t).catch((e: unknown) => ({
            ticker: t,
            ok: false,
            error: e instanceof Error ? e.message : String(e),
          }));
        }
        if ((r as SyncCompanyResult).rateLimited) {

          status.results.push(r);
          status.done = status.results.length;

          if (cooldownRound >= COOLDOWNS.length) {
            status.phase = "ratelimited";
            ladderExhausted = true;
            halted = true;
            return;
          }
          await sleep(paceMs());
          continue;
        }

        consecutiveRateLimited = 0;
        cooldownRound = 0;
        status.cooldownRound = 0;

        status.results.push(r);
        status.done = status.results.length;

        await sleep(paceMs());
      }
    };
    if (WORKERS > 1 && queue.length > 1) {
      console.log(`[live-import] parallel lane: ${WORKERS} import worker(s) over ${queue.length} company(ies) — politeness sleep scaled ×${WORKERS}, network latency overlapped`);
    }
    await Promise.all(Array.from({ length: WORKERS }, () => worker()));

    if (status.phase !== "halted" && status.phase !== "ratelimited") status.phase = "done";
    if (ladderExhausted) status.phase = "ratelimited";
  })();
  void (async () => {
    try {
      await detachedRun;
    } catch (e: unknown) {
      status.phase = "error";
      status.lastError = e instanceof Error ? e.message : String(e);
    } finally {
      status.running = false;
      status.finishedAt = new Date().toISOString();
      status.current = null;
      status.retryAt = null;
      invalidateCache();

      const okTickers = status.results.filter((r) => r.ok && !r.skipped).map((r) => r.ticker);
      if (okTickers.length > 0) {
        void (async () => {
          try {
            const { syncDeepVerdicts } = await import("@/lib/research/daily-engine");
            await syncDeepVerdicts(okTickers);
          } catch {
          }
        })();
      }
    }
  })();

  return getSyncStatus();
}

async function screenerForTicker(
  ticker: string,
  companyName?: string,
): Promise<{ data: ScreenerData; resolvedAs?: string }> {
  try {
    return { data: await getScreenerData(ticker) };
  } catch (e) {
    if (e instanceof ScreenerRateLimitedError) throw e;
    if (e instanceof ScreenerNetworkError) throw e;

  }
  for (const q of [ticker, ...(companyName ? [companyName.split(/\s+/).slice(0, 2).join(" ")] : [])]) {

    const hits = await searchScreener(q, 3).catch((e: unknown) => {
      if (e instanceof ScreenerRateLimitedError) throw e;
      if (e instanceof ScreenerNetworkError) throw e;
      return [];
    });
    if (hits.length) {
      try {
        return { data: await getScreenerData(hits[0].ticker), resolvedAs: hits[0].ticker };
      } catch (e) {
        if (e instanceof ScreenerRateLimitedError) throw e;
        if (e instanceof ScreenerNetworkError) throw e;

      }
    }
  }
  throw new Error(`screener.in page unavailable for ${ticker}`);
}

export interface FyEndPricePoint {
  close: number;
  dateKey: string;
  adjustedClose: number | null;
}

function fyEndPricePoints(points: ChartPoint[]): Map<number, FyEndPricePoint> {
  const best = new Map<number, { point: FyEndPricePoint; dist: number }>();
  for (const p of points) {
    const d = new Date(p.date);
    const year = d.getFullYear();

    const monthEnd = new Date(year, d.getMonth() + 1, 0);
    const target = new Date(year, 2, 31);
    const dist = Math.abs(monthEnd.getTime() - target.getTime());
    const cur = best.get(year);
    if (!cur || dist < cur.dist)
      best.set(year, {
        point: {
          close: p.close,
          dateKey: monthEnd.toISOString().slice(0, 10),
          adjustedClose: p.adjustedClose ?? null,
        },
        dist,
      });
  }
  const out = new Map<number, FyEndPricePoint>();
  for (const [year, v] of best) {
    if (v.dist <= 100 * 24 * 60 * 60 * 1000) out.set(year, v.point);
  }
  return out;
}

export function fyEndPrices(points: ChartPoint[]): Map<number, number> {
  const pts = fyEndPricePoints(points);
  return new Map([...pts].map(([y, v]) => [y, v.close] as const));
}

async function persistFyEndCloses(ticker: string, points: Map<number, FyEndPricePoint>): Promise<number> {
  const t = ticker.trim().toUpperCase();
  const rows = [...points.values()]
    .filter((v) => Number.isFinite(v.close) && v.close > 0)
    .map((v) => ({
      ticker: t,
      dateKey: v.dateKey,
      close: v.close,
      adjustedClose: v.adjustedClose,
      volume: null,
      open: null,
      high: null,
      low: null,
      source: "fy-end-close",
    }));
  if (!rows.length) return 0;
  try {
    const existing = await db.stockPricePoint.findMany({
      where: { ticker: t, dateKey: { in: rows.map((r) => r.dateKey) } },
      select: { dateKey: true },
    });
    const have = new Set(existing.map((e) => e.dateKey));
    const fresh = rows.filter((r) => !have.has(r.dateKey));
    if (!fresh.length) return 0;
    await db.stockPricePoint.createMany({ data: fresh });
    return fresh.length;
  } catch {
    return 0;
  }
}

function numDiffers(a: number | null | undefined, b: number | null | undefined): boolean {
  const aAbsent = a == null || Number.isNaN(a);
  const bAbsent = b == null || Number.isNaN(b);
  if (aAbsent && bAbsent) return false;
  if (aAbsent !== bAbsent) return true;
  return Math.abs((a as number) - (b as number)) > 1e-6;
}

export type BsFillField = "currentAssets" | "currentLiabilities" | "inventory" | "cash" | "goodwill";

export interface BalanceSheetFillResult {

  rows: YearlyFinancials[];

  filledYears: number[];

  fieldsFilled: { currentAssets: number; currentLiabilities: number; inventory: number; cash: number; goodwill: number };

  caClFilledYears: number[];

  cashFilledYears: number[];

  goodwillFilledYears: number[];
}

export function fillBalanceSheetGaps(
  rows: YearlyFinancials[],
  bs: YahooBalanceSheetYear[],
  only?: BsFillField[],
): BalanceSheetFillResult {
  const fieldsFilled: BalanceSheetFillResult["fieldsFilled"] = {
    currentAssets: 0,
    currentLiabilities: 0,
    inventory: 0,
    cash: 0,
    goodwill: 0,
  };
  const filledYears = new Set<number>();
  const caClYears = new Set<number>();
  const cashYears = new Set<number>();
  const goodwillYears = new Set<number>();
  const scope = only ? new Set<BsFillField>(only) : null;

  if (!bs || !bs.length) {
    return {
      rows,
      filledYears: [],
      fieldsFilled,
      caClFilledYears: [],
      cashFilledYears: [],
      goodwillFilledYears: [],
    };
  }
  const byYear = new Map<number, YahooBalanceSheetYear>();
  for (const b of bs) byYear.set(b.year, b);

  const out = rows.map((f) => {
    const y = byYear.get(f.year);
    if (!y) return f;
    let copy: YearlyFinancials | null = null;
    const fill = (field: BsFillField, value: number | null | undefined, from: "cacl" | "cash" | "goodwill") => {
      if (scope && !scope.has(field)) return;
      if (value == null) return;
      if (f[field] != null) return;
      (copy ??= { ...f })[field] = value;
      fieldsFilled[field]++;
      filledYears.add(f.year);
      if (from === "cacl") caClYears.add(f.year);
      else if (from === "cash") cashYears.add(f.year);
      else goodwillYears.add(f.year);
    };
    fill("currentAssets", y.currentAssetsCr, "cacl");
    fill("currentLiabilities", y.currentLiabilitiesCr, "cacl");
    fill("inventory", y.inventoryCr, "cacl");
    fill("cash", y.cashCr, "cash");
    fill("goodwill", y.goodwillCr, "goodwill");
    return copy ?? f;
  });
  return {
    rows: out,
    filledYears: [...filledYears].sort((a, b) => a - b),
    fieldsFilled,
    caClFilledYears: [...caClYears].sort((a, b) => a - b),
    cashFilledYears: [...cashYears].sort((a, b) => a - b),
    goodwillFilledYears: [...goodwillYears].sort((a, b) => a - b),
  };
}

function alternateYahooSymbol(sym: string): string | null {
  if (sym.endsWith(".NS")) {
    const base = sym.slice(0, -3);
    return `${base.endsWith("-SM") ? base.slice(0, -3) : base}.BO`;
  }
  if (sym.endsWith(".BO")) return `${sym.slice(0, -3)}.NS`;
  return null;
}

async function parkCompanyPermanently(ticker: string, reason: string): Promise<void> {
  try {
    const { parkResearchRow } = await import("@/lib/research/daily-engine");
    await parkResearchRow(ticker, reason.slice(0, 160));
  } catch {
  }
  try {
    const c = await db.company.findUnique({ where: { ticker }, select: { id: true, dataProvenance: true } });
    if (c) {
      const prov = { ...((c.dataProvenance ?? {}) as Record<string, unknown>) };
      prov.source = `Parked — ${reason.slice(0, 140)}`;
      prov.confidence = "unverifiable";
      prov.asOf = new Date().toISOString();
      await db.company.update({ where: { id: c.id }, data: { dataProvenance: prov as unknown as object } });
    }
  } catch {
  }
  try {
    const { markProblemsFixed } = await import("@/lib/market-data/problem-log");
    await markProblemsFixed(`live-import/importOneCompany:${ticker}`, `permanent-park:${ticker}`);
  } catch {
  }
}

export async function importOneCompany(ticker: string): Promise<SyncCompanyResult> {
  const company = await db.company.findUnique({
    where: { ticker },
    include: { financials: true },
  });
  if (!company) return { ticker, ok: false, error: "not in DB" };

  const isNew = company.financials.length === 0;

  try {
    await ensureUniverse();

    const { data: sd, resolvedAs } = await cached(`scrimp:${ticker}`, TTL.fundamentals, () =>
      screenerForTicker(ticker, company.name),
    ).then((r) => ({ data: r.value.data, resolvedAs: r.value.resolvedAs }));

    const yahooTicker = resolvedAs ?? ticker;
    const resolution = await resolveYahooSymbol(yahooTicker).catch(() => null);
    const sym = resolution?.yahooSymbol ?? null;
    let price = company.price ?? null;
    let mcap = company.marketCapCr ?? null;
    let w52H: number | null = null;
    let w52L: number | null = null;
    let latestCashCr: number | null = null;
    let yahooBs: YahooBalanceSheetYear[] = [];
    let yahooQuoteOk = false;

    let quoteTier: "yahoo" | "tradingview" | "google-finance" = "yahoo";
    let yProfile: { sector: string | null; industry: string | null; description: string | null } = {
      sector: null,
      industry: null,
      description: null,
    };
    if (sym) {
      const [quote, summary] = await Promise.allSettled([

        cached(`q:${sym}`, TTL.quote, () =>
          import("./quote-fallback").then((m) => m.getQuotesReliable([sym])),
        ),
        cached(`sum:${sym}`, TTL.fundamentals, () => getQuoteSummary(sym)),
      ]);
      if (quote.status === "fulfilled") {
        const q = quote.value.value[0] ?? null;
        if (q) {

          const tierLabel =
            q.sourceTier === "tradingview" ? "TradingView" : q.sourceTier === "google-finance" ? "Google Finance" : "Yahoo";

          const screenerFields = {
            price: sd.ratios.currentPrice ?? company.price ?? null,
            marketCapCr: sd.ratios.marketCapCr ?? company.marketCapCr ?? null,
            week52High: sd.ratios.high52 ?? null,
            week52Low: sd.ratios.low52 ?? null,
          };
          const yahooFields = {
            price: q.price ?? null,
            marketCapCr: q.marketCapCr ?? null,
            week52High: q.week52High ?? null,
            week52Low: q.week52Low ?? null,
          };
          let xc = crosscheckQuote(screenerFields, yahooFields);
          let crossNote = "";

          let legsChecked = false;

          if (xc.verdict === "CONFLICT" && xc.conflicts.includes("price")) {
            legsChecked = true;
            const altLegs: Array<{ label: string; fields: { price: number | null; marketCapCr: number | null; week52High: number | null; week52Low: number | null } }> = [];

            const altSym = alternateYahooSymbol(sym);
            if (altSym) {
              try {
                const altRes = await cached(`q:${altSym}`, TTL.quote, () => getQuotes([altSym]));
                const altQ = altRes.value[0] ?? null;
                if (altQ && (altQ.price != null || altQ.marketCapCr != null)) {
                  altLegs.push({
                    label: `Yahoo's alternate exchange listing ${altSym}`,
                    fields: {
                      price: altQ.price ?? null,
                      marketCapCr: altQ.marketCapCr ?? null,
                      week52High: altQ.week52High ?? null,
                      week52Low: altQ.week52Low ?? null,
                    },
                  });
                }
              } catch {
              }
            }

            const tvKey = resolvedAs ?? ticker;
            try {
              const tv = await cached(`tvq:${tvKey}`, 10 * 60_000, () =>
                import("./tradingview").then((m) => m.tradingViewQuotes([tvKey])),
              );
              for (const q of tv.value) {
                if (q.price != null || q.marketCapCr != null) {
                  altLegs.push({
                    label: `TradingView ${q.exchange} listing`,
                    fields: {
                      price: q.price ?? null,
                      marketCapCr: q.marketCapCr ?? null,
                      week52High: q.week52High ?? null,
                      week52Low: q.week52Low ?? null,
                    },
                  });
                }
              }
            } catch {
            }

            try {
              const gf = await cached(`gfq:${tvKey}`, 6 * 3600_000, () =>
                import("./google-finance").then((m) => m.googleFinanceQuote(tvKey, "NSE")),
              );
              if (gf.value && gf.value.price != null) {
                altLegs.push({
                  label: "Google Finance NSE page",
                  fields: { price: gf.value.price, marketCapCr: null, week52High: null, week52Low: null },
                });
              }
            } catch {
            }
            for (const leg of altLegs) {
              const legXc = crosscheckQuote(screenerFields, leg.fields);

              const legPrice = legXc.fields.find((f) => f.field === "price");
              if (legXc.verdict !== "CONFLICT" && legPrice?.verdict === "MATCH") {
                crossNote = `resolved via ${leg.label} (the primary ${sym} Yahoo quote carries a stale/illiquid price — a common NSE/BSE divergence for small caps, not a data error)`;
                xc = legXc;
                break;
              }
            }
          }

          price = xc.accepted.price ?? price;
          mcap = xc.accepted.marketCapCr ?? mcap;
          w52H = xc.accepted.week52High ?? null;
          w52L = xc.accepted.week52Low ?? null;

          const priceField = xc.fields.find((f) => f.field === "price");
          const priceDelta = priceField?.diffPct == null ? null : Number(priceField.diffPct.toFixed(2));
          const singleSource = xc.fields
            .filter((f) => f.verdict === "UNVERIFIED")
            .map((f) => f.field)
            .join(", ");
          void logVerification({
            entityKind: "stock-quote",
            entityKey: ticker,
            verdict:
              xc.verdict === "CONFLICT"
                ? "REJECTED"
                : xc.verdict === "VERIFIED"
                  ? "VERIFIED"
                  : xc.verdict === "PARTIAL"
                    ? "PARTIAL"
                    : "UNVERIFIED",
            field: xc.conflicts.join(", ") || (xc.lagging.length ? `${xc.lagging.join(", ")} (source lag)` : null),
            reason:
              xc.verdict === "CONFLICT"
                ? `screener.in vs ${tierLabel} disagree beyond tolerance on ${xc.conflicts.join(", ")}${legsChecked ? " (checked the NSE + BSE Yahoo listings, TradingView's both legs and Google Finance — ALL disagree)" : " (the price could not be cross-verified, so the exchange-leg retry did not run)"} — the conflicting value was NOT implemented (screener/stored value kept)`
                : crossNote
                  ? `independent sources agree within tolerance — ${crossNote}`
                  : xc.verdict === "VERIFIED"
                    ? `screener.in and ${tierLabel} agree within tolerance — value implemented (crosscheck passed)`
                    : xc.lagging.length > 0
                      ? `price cross-verified between the independent sources (Δ ${priceDelta}%)${singleSource ? `; single-source fields applied: ${singleSource}` : ""}; ${xc.lagging.join(", ")} kept from screener — the sources' share-count / 52-week-window vintages differ (a known screener-vs-Yahoo lag for Indian scrips, not a data error; the disagreeing value was never written)`
                      : singleSource
                        ? `screener.in and ${tierLabel} agree on the compared fields; single-source fields applied: ${singleSource}`
                        : "nothing could be compared between the sources (single-source values applied)",
            values: Object.fromEntries(

              xc.fields.map((f) => [f.field, { screener: f.primary, [q.sourceTier ?? "yahoo"]: f.secondary, diffPct: f.diffPct == null ? null : Number(f.diffPct.toFixed(2)) }]),
            ),
          });
          if (q.price != null || q.marketCapCr != null) yahooQuoteOk = true;
          if (q.sourceTier) quoteTier = q.sourceTier;
        }
      }
      if (summary.status === "fulfilled") {
        latestCashCr = summary.value.value.fundamentals.totalCashCr ?? null;

        yahooBs = summary.value.value.balanceSheet ?? [];
        yProfile = {
          sector: summary.value.value.profile.sector ?? null,
          industry: summary.value.value.profile.industry ?? null,
          description: summary.value.value.profile.description ?? null,
        };

        try {
          const ratioRows = crosscheckScreenerRatios({
            ticker: sym ?? ticker,
            screener: {
              stockPE: sd.ratios.stockPE ?? null,
              currentPrice: sd.ratios.currentPrice ?? null,
              bookValue: sd.ratios.bookValue ?? null,
              dividendYieldPct: sd.ratios.dividendYieldPct ?? null,
            },
            yahoo: {
              trailingPE: summary.value.value.fundamentals.trailingPE ?? null,
              priceToBook: summary.value.value.fundamentals.priceToBook ?? null,
              dividendYieldPct: summary.value.value.fundamentals.dividendYieldPct ?? null,
            },
          });
          if (ratioRows.length > 0) {
            await logVerificationBatchForKind("stock-ratios", ratioRows, "live-import");
          }
        } catch {
        }
      }
    }

    let priceMap: Map<number, number> | null = null;
    let chartFirstTradeYear: number | null = null;
    if (sym) {
      const chart = await cached(`chart:${sym}:max:1mo`, TTL.chart, () =>
        getChartWithMeta(sym, "max", "1mo"),
      ).catch(() => null);
      if (chart && chart.value && chart.value.points.length) {
        const fyPts = fyEndPricePoints(chart.value.points);
        priceMap = new Map([...fyPts].map(([y, v]) => [y, v.close] as const));
        const persisted = await persistFyEndCloses(ticker, fyPts);
        if (persisted > 0) {
          console.log(
            `[live-import] ${ticker}: +${persisted} FY-end close row(s) persisted from the Yahoo max chart — the stored price history now spans the full statement decade`,
          );
        }
      }
      if (chart && chart.value) chartFirstTradeYear = chart.value.firstTradeYear ?? null;
    }

    let schedules: ScreenerSchedules | null = null;
    let schedulesThrottled = false;
    if (sd.companyId != null) {
      const companyId = sd.companyId;
      try {
        schedules = (
          await cached(`scrsched:${resolvedAs ?? ticker}`, TTL.fundamentals, () =>
            getScreenerSchedules({
              ticker: resolvedAs ?? ticker,
              companyId,
              standalone: sd.variant === "standalone",
            }),
          )
        ).value;
      } catch (e) {
        schedulesThrottled = e instanceof ScreenerRateLimitedError;
      }
    }

    const mapped = mapScreenerToFinancials(sd, {
      fyEndPrice: priceMap ? (y) => priceMap!.get(y) ?? null : undefined,
      latestCashCr,
      schedules,
    });
    if (!mapped.financials.length || mapped.financials.every((f) => f.revenue == null && f.pat == null)) {

      cacheDelete(`scrimp:${ticker}`);

      const nameLc = (sd.name ?? "").toLowerCase();
      const isInstrument =
        /partly\s*paid|rights\s*entitlement|rights\s*issue|premium\s*received/.test(nameLc) ||
        /^(?:.*[^A-Z])?PP$/.test(ticker);

      const realPage = (sd.name ?? "").trim().length > 2 && sd.name !== ticker && (sd.ratios.currentPrice != null || sd.peers.length > 0);
      const pageEvidence =
        `variant=${sd.variant} name="${sd.name.slice(0, 60)}" plRows=${sd.profitLoss.rows.length} bsRows=${sd.balanceSheet.rows.length} ` +
        `cfRows=${sd.cashFlow.rows.length} plCols=${sd.profitLoss.headers.length} peers=${sd.peers.length} price=${sd.ratios.currentPrice ?? "null"}`;
      if (isInstrument || realPage) {
        throw new PermanentImportError(
          isInstrument
            ? `pre-delivery instrument (${sd.name || ticker}) — partly paid / rights entitlement scrips carry no financial statements`
            : `screener.in page for ${ticker} has no statement tables (delisted shell or merged away)`,
        );
      }
      throw new Error(
        `no usable statements parsed for ${ticker} — the fetched page yielded nothing mappable (${pageEvidence}); ` +
          `the cached copy was dropped so the next pass refetches it fresh (a soft-throttled or challenge page recovers on retry)`,
      );
    }

    const seedFin = company.financials
      .slice()
      .sort((a, b) => a.year - b.year)
      .map((f) => f as unknown as YearlyFinancials);
    const merged = mergeWithSeed(mapped.financials, seedFin);
    const firstLiveYear = mapped.firstLiveYear ?? merged[0]?.year ?? 0;

    const bsFill = fillBalanceSheetGaps(merged.filter((m) => m.year >= firstLiveYear), yahooBs);
    const liveRows = bsFill.rows;
    const bsCaClYears = new Set(bsFill.caClFilledYears);
    const bsCashYears = new Set(bsFill.cashFilledYears);
    const bsGwYears = new Set(bsFill.goodwillFilledYears);
    if (bsFill.filledYears.length) {

      if (bsFill.caClFilledYears.length) {
        console.log(
          `[live-import] ${ticker}: Yahoo balance-sheet fill — CA/CL/inv on FY${bsFill.caClFilledYears.join(",FY")}`,
        );
      }
      if (bsFill.cashFilledYears.length) {
        console.log(
          `[live-import] ${ticker}: Yahoo balance-sheet fill — cash on FY${bsFill.cashFilledYears.join(",FY")}`,
        );
      }
      if (bsFill.goodwillFilledYears.length) {
        console.log(
          `[live-import] ${ticker}: Yahoo balance-sheet fill — goodwill on FY${bsFill.goodwillFilledYears.join(",FY")}`,
        );
      }
    }

    if (schedules && mapped.scheduleYears.length) {
      console.log(
        `[live-import] ${ticker}: screener schedules merged — deep-fundamental fields on ${mapped.scheduleYears.length} year(s)`,
      );
    } else if (schedulesThrottled) {
      console.log(
        `[live-import] ${ticker}: schedules fetch throttled — deep-fundamental fields left null this pass (main tables unaffected)`,
      );
    }
    const schedYears = new Set(mapped.scheduleYears);

    const yahooServedFields = [
      ...(yahooQuoteOk ? ["quote"] : []),
      ...(yahooBs.length > 0 ? ["fundamentals"] : []),
      ...(yProfile.sector != null || yProfile.industry != null || yProfile.description != null ? ["profile"] : []),
    ];
    const recordImportFlags = () => {

      void import("@/lib/market-data/problem-log")
        .then(({ markProblemsFixed }) => {

          void markProblemsFixed("live-import/importOneCompany:rate-limited", "cooldown-recovered");
          return markProblemsFixed(`live-import/importOneCompany:${ticker}`, `import-ok:${ticker}`);
        })
        .catch(() => undefined);
      void recordStockImportSources({
        ticker,
        companyName: company.name,
        screenerOk: true,
        screenerUrl: `https://www.screener.in/company/${resolvedAs ?? ticker}/`,
        yahooServedFields,
        yahooUrl: sym ? `https://finance.yahoo.com/quote/${sym}` : null,
        quoteSourceId: quoteTier,
      });
    };

    const now = new Date();
    const variantLabel = sd.variant === "standalone" ? "standalone" : "consolidated";
    const provenance: DataProvenance = {
      source: `Live import — Screener.in ${variantLabel}${resolvedAs ? ` (listed as ${resolvedAs})` : ""} + Yahoo Finance live quote`,
      asOf: now.toISOString(),
      methodology:
        `10-year statements scraped live from screener.in (${variantLabel}) and mapped to the engine contract; ` +
        "price/market-cap/52-week from the Yahoo live quote; historical P/E & P/B from Yahoo's full-listing monthly closes at each FY end; tax = PBT − PAT; capex = CFO − FCF (or Δ(Fixed Assets+CWIP) + Depreciation); shares = PAT/EPS; DPS = payout% × EPS; receivables = Debtor-Days × revenue/365; gross profit = revenue × (1 − material% − manufacturing%) derived from the schedules' COGS legs where the page publishes no GP row (a reported Yahoo figure wins where present); TTM columns excluded. " +
        (isNew
          ? "Universe-expanded company — every row in this dataset is live-imported; qualitative fields (moat/management notes) are honest placeholders until curated."
          : "Seed-only enrichment (bank §6 metrics, auditor, pledge, current-asset split) fills per-year gaps where live data is silent. Rows before FY" +
            firstLiveYear +
            " remain the labelled sandbox reconstruction."),
      confidence: "verified",
      rowRef: `screener.in/company/${resolvedAs ?? ticker}${variantLabel === "standalone" ? "" : "/consolidated"} (fetched ${now.toISOString().slice(0, 10)})`,
    };
    if (bsFill.caClFilledYears.length) {

      provenance.methodology +=
        ` Current-asset/liability/inventory split (CA/CL) for FY${bsFill.caClFilledYears.join(", FY")} filled from Yahoo Finance balance-sheet history where screener.in is silent; screener values stay primary.`;
    }

    if (bsFill.cashFilledYears.length) {
      provenance.methodology +=
        ` Cash & cash equivalents for FY${bsFill.cashFilledYears.join(", FY")} filled per year from Yahoo Finance balance-sheet history (the reported cash-and-equivalents line) where screener.in/schedules are silent; screener/schedules values stay primary.`;
    }
    if (bsFill.goodwillFilledYears.length) {
      provenance.methodology +=
        ` Goodwill for FY${bsFill.goodwillFilledYears.join(", FY")} filled per year from Yahoo Finance balance-sheet history where the sources are silent; stored values stay primary.`;
    }
    if (schedules && mapped.scheduleYears.length) {

      provenance.methodology +=
        ` Screener.in schedules API contributed the deep-fundamental fields (employee/material/manufacturing/other cost % of sales, gross block, accumulated depreciation, borrowings long/short-term split, trade payables, exact trade receivables / inventories / cash equivalents) on FY${mapped.scheduleYears.join(", FY")}.`;
    } else if (schedulesThrottled) {
      provenance.methodology +=
        " Screener.in schedules fetch was throttled this pass — the deep-fundamental fields (expense-cost %, gross block, borrowings split, exact receivables) are null until the next refresh.";
    }

    const existingLive = seedFin.filter((f) => f.year >= firstLiveYear);
    const diff = diffFinancialRows(existingLive, liveRows);
    const action = planDeltaAction(diff);
    const deltaStats = {
      rowsUnchanged: diff.unchangedYears.length,
      rowsUpdated: diff.changed.length,
      rowsAdded: diff.added.length,
    };
    console.log(
      `[live-import] ${ticker}: Δ ${deltaStats.rowsAdded}A ${deltaStats.rowsUpdated}C ${deltaStats.rowsUnchanged}U skipped=${action === "skip"}`,
    );

    try {
      await persistQuarterlyResults(ticker, parseQuarterlyResults(sd.quarterly));
    } catch (err) {
      console.warn(
        `[live-import] ${ticker}: quarterly-results persist failed (non-fatal):`,
        (err as Error).message?.slice(0, 120),
      );
    }

    try {
      const { parseQuarterlyBalanceSheet, persistQuarterlyBalanceSheet } = await import("./quarterly-balancesheet");
      await persistQuarterlyBalanceSheet(ticker, parseQuarterlyBalanceSheet(sd.balanceSheet, sd.cashFlow));
    } catch (err) {
      console.warn(
        `[live-import] ${ticker}: quarterly-balancesheet persist failed (non-fatal):`,
        (err as Error).message?.slice(0, 120),
      );
    }

    if (sd.shareholding) {
      try {
        await persistShareholdingSnapshots(ticker, sd.shareholding, sd.url);
      } catch (err) {
        console.warn(
          `[live-import] ${ticker}: shareholding persist failed (non-fatal):`,
          (err as Error).message?.slice(0, 120),
        );
      }
    }

    const rowFor = (f: YearlyFinancials) => ({
      companyId: company.id,
      fiscalYear: f.fiscalYear,
      year: f.year,
      reportingDate: f.reportingDate ?? `${f.year}-03-31`,
      revenue: f.revenue ?? null,
      ebitda: f.ebitda ?? null,
      ebit: f.ebit ?? null,
      otherIncome: f.otherIncome ?? null,
      exceptionalItems: f.exceptionalItems ?? null,
      interestExpense: f.interestExpense ?? null,
      tax: f.tax ?? null,
      pat: f.pat ?? null,
      eps: f.eps ?? null,
      cfo: f.cfo ?? null,
      capex: f.capex ?? null,
      fcf: f.fcf ?? null,
      equity: f.equity ?? null,
      totalDebt: f.totalDebt ?? null,
      cash: f.cash ?? null,
      shares: f.shares ?? null,
      receivables: f.receivables ?? null,
      inventory: f.inventory ?? null,
      goodwill: f.goodwill ?? null,
      currentAssets: f.currentAssets ?? null,
      currentLiabilities: f.currentLiabilities ?? null,
      totalAssets: f.totalAssets ?? null,

      grossProfit: f.grossProfit ?? deriveGrossProfitCr(f.revenue ?? null, f.materialCostPct ?? null, f.manufacturingCostPct ?? null),

      researchSpend: f.researchSpend ?? null,
      promoterHolding: f.promoterHolding ?? null,
      promoterPledge: f.promoterPledge ?? null,
      dividendPerShare: f.dividendPerShare ?? null,
      auditor: f.auditor ?? null,
      auditorQualification: f.auditorQualification ?? null,
      relatedPartyShare: f.relatedPartyShare ?? null,
      sourceRef:
        f.year >= (mapped.firstLiveYear ?? firstLiveYear)
          ? `Live import — screener.in ${variantLabel}, ${now.toISOString().slice(0, 10)}` +
            (bsCaClYears.has(f.year) ? " + Yahoo balance sheet (CA/CL/inventory)" : "") +
            (bsCashYears.has(f.year) ? " + Yahoo balance-sheet cash" : "") +
            (bsGwYears.has(f.year) ? " + Yahoo balance-sheet goodwill" : "") +
            (schedYears.has(f.year) ? " + schedules" : "")
          : null,
      histPe: f.histPe ?? null,
      histPb: f.histPb ?? null,
      nimPct: f.nimPct ?? null,
      gnpaPct: f.gnpaPct ?? null,
      nnpaPct: f.nnpaPct ?? null,
      creditCostPct: f.creditCostPct ?? null,
      crarPct: f.crarPct ?? null,
      casaPct: f.casaPct ?? null,
      provisionCoveragePct: f.provisionCoveragePct ?? null,
      loanBook: f.loanBook ?? null,
      deposits: f.deposits ?? null,
      costOfFundsPct: f.costOfFundsPct ?? null,
      employeeCostPct: f.employeeCostPct ?? null,
      clientTopPct: f.clientTopPct ?? null,

      depreciation: f.depreciation ?? null,
      fixedAssets: f.fixedAssets ?? null,
      grossBlock: f.grossBlock ?? null,
      accumulatedDepreciation: f.accumulatedDepreciation ?? null,
      totalLiabilities: f.totalLiabilities ?? null,
      otherCostPct: f.otherCostPct ?? null,
      materialCostPct: f.materialCostPct ?? null,
      manufacturingCostPct: f.manufacturingCostPct ?? null,
      tradePayables: f.tradePayables ?? null,
      shortTermDebt: f.shortTermDebt ?? null,
      longTermDebt: f.longTermDebt ?? null,

      cwip: f.cwip ?? null,
    });

    const companyData = () => ({
      price: price ?? undefined,
      marketCapCr: mcap ?? undefined,
      w52High: w52H ?? undefined,
      w52Low: w52L ?? undefined,
      ...(company.listingYear == null && chartFirstTradeYear != null
        ? { listingYear: chartFirstTradeYear }
        : {}),
      dataProvenance: provenance as unknown as object,

      ...(isNew
        ? {
            companyType: mapped.bankLike ? "financial" : "industrial",
            industry: yProfile.industry ?? company.industry,
            ...(company.sector === "Unknown" && engineSectorFor(yProfile.sector)
              ? { sector: engineSectorFor(yProfile.sector) as string }
              : {}),
            description: sd.about
              ? sd.about.slice(0, 200)
              : yProfile.description
                ? yProfile.description.slice(0, 200)
                : undefined,
            businessOverview: sd.about ?? yProfile.description ?? "",
          }
        : {}),
    });

    if (action === "skip") {

      const profileChanged = [
        [company.price, price],
        [company.marketCapCr, mcap],
        [company.w52High, w52H],
        [company.w52Low, w52L],
      ].some(([a, b]) => numDiffers(a, b)) || (company.listingYear == null && chartFirstTradeYear != null);
      if (profileChanged) {
        await db.company.update({
          where: { id: company.id },
          data: {
            price: price ?? undefined,
            marketCapCr: mcap ?? undefined,
            w52High: w52H ?? undefined,
            w52Low: w52L ?? undefined,
            ...(company.listingYear == null && chartFirstTradeYear != null
              ? { listingYear: chartFirstTradeYear }
              : {}),
            dataProvenance: provenance as unknown as object,
          },
        });
      }
      recordImportFlags();
      return {
        ticker,
        resolvedAs,
        latestFy: mapped.latestFy ?? undefined,
        years: liveRows.length,
        ok: true,
        ...deltaStats,
        skippedWrite: true,
      };
    }

    if (action === "partial") {

      const rewriteRows = [...diff.changed, ...diff.added];
      const rewriteYears = rewriteRows.map((f) => f.year);

      await db.$transaction(
        async (tx) => {
          await tx.financialYear.deleteMany({
            where: { companyId: company.id, year: { in: rewriteYears } },
          });
          await tx.financialYear.createMany({ data: rewriteRows.map(rowFor) });
          await tx.company.update({ where: { id: company.id }, data: companyData() });
        },
        { timeout: 30_000, maxWait: 15_000 },
      );
      recordImportFlags();
      return {
        ticker,
        resolvedAs,
        latestFy: mapped.latestFy ?? undefined,
        years: liveRows.length,
        ok: true,
        ...deltaStats,
        skippedWrite: false,
      };
    }

    await db.$transaction(
      async (tx) => {
        await tx.financialYear.deleteMany({
          where: { companyId: company.id, year: { gte: firstLiveYear } },
        });
        await tx.financialYear.createMany({
          data: liveRows.map(rowFor),
        });
        await tx.company.update({ where: { id: company.id }, data: companyData() });
      },
      { timeout: 30_000, maxWait: 15_000 },
    );
    recordImportFlags();

    return {
      ticker,
      resolvedAs,
      latestFy: mapped.latestFy ?? undefined,
      years: liveRows.length,
      ok: true,
      ...deltaStats,
      skippedWrite: false,
    };
  } catch (e) {
    if (e instanceof ScreenerRateLimitedError) {
      return { ticker, ok: false, rateLimited: true, error: e.message };
    }

    const permanent =
      e instanceof PermanentImportError || /screener\.in page unavailable for /i.test(e instanceof Error ? e.message : "");
    if (permanent) {
      const reason = e instanceof Error ? e.message : String(e);
      await parkCompanyPermanently(ticker, reason).catch(() => undefined);
      return { ticker, ok: false, permanent: true, error: reason };
    }

    void import("./deep-history")
      .then(({ extendCompanyHistoryFromYahoo }) => extendCompanyHistoryFromYahoo(ticker))
      .then((res) => {
        if (res.ok && res.addedYears.length > 0) {
          console.log(
            `[live-import] screener failed for ${ticker} — deep-history fallback filled ${res.addedYears.length} missing year(s) from Yahoo (create-only, screener stays primary)`,
          );
        }
      })
      .catch(() => undefined);
    void import("@/lib/market-data/problem-log")
      .then(({ logProblem }) =>
        logProblem({
          kind: "fetch-failure",
          where: `live-import/importOneCompany:${ticker}`,
          detail: `company import failed: ${e instanceof Error ? e.message.slice(0, 200) : String(e)}`,
          severity: "warn",
        }),
      )
      .catch(() => undefined);
    return { ticker, ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

export async function buildLiveEngineBundle(ticker: string): Promise<CompanyBundle | null> {
  const t = ticker.trim().toUpperCase().replace(/\.(NS|BO)$/i, "");
  await ensureUniverse();
  const seedCompany = await db.company.findUnique({
    where: { ticker: t },
    include: { financials: true, orders: true, orderBookYears: true },
  });

  if (seedCompany) {
    const prov = (seedCompany.dataProvenance ?? {}) as {
      asOf?: string;
      confidence?: string;
      source?: string;
      methodology?: string;
      rowRef?: string;
    };
    const asOfMs = prov.asOf ? Date.parse(prov.asOf) : NaN;
    const fresh =
      prov.confidence === "verified" && Number.isFinite(asOfMs) && Date.now() - asOfMs < STALE_MS;
    if (fresh && seedCompany.financials.length) {
      const resolution = await resolveYahooSymbol(t).catch(() => null);
      const sym = resolution?.yahooSymbol ?? null;
      let price = seedCompany.price ?? null;
      let mcap = seedCompany.marketCapCr ?? null;
      let w52H = seedCompany.w52High ?? null;
      let w52L = seedCompany.w52Low ?? null;
      if (sym) {

        const quoteRes = await Promise.allSettled([
          cached(`q:${sym}`, TTL.quote, () =>
            import("./quote-fallback").then((m) => m.getQuotesReliable([sym])),
          ),
        ]);
        if (quoteRes[0].status === "fulfilled") {
          const q = quoteRes[0].value.value[0] ?? null;
          if (q) {
            const tierLabel =
              q.sourceTier === "tradingview" ? "TradingView" : q.sourceTier === "google-finance" ? "Google Finance" : "Yahoo";

            const drift =
              price != null && q.price != null && price > 0 ? Math.abs(q.price - price) / price : 0;
            if (drift > 0.05) {
              void logVerification({
                entityKind: "stock-quote",
                entityKey: t,
                verdict: "REJECTED",
                field: "price",
                reason: `fast-path refresh: ${tierLabel} live quote Δ${(drift * 100).toFixed(2)}% beyond the 5% drift band vs the stored (verified) price — the fresh value was NOT applied (stored kept); the next full import re-verifies through the exchange-leg chain`,
                values: { stored: price, fresh: q.price },
              });
            } else {

              const refreshed = applyQuoteRefresh(
                { price, mcap, w52H, w52L },
                {
                  price: q.price,
                  marketCapCr: q.marketCapCr,
                  week52High: q.week52High,
                  week52Low: q.week52Low,
                  sourceTier: q.sourceTier ?? null,
                },
              );
              price = refreshed.price;
              mcap = refreshed.mcap;
              w52H = refreshed.w52H;
              w52L = refreshed.w52L;
            }
          }
        }
      }

      let financials: YearlyFinancials[] = seedCompany.financials
        .slice()
        .sort((a, b) => a.year - b.year)
        .map((f) => ({ ...(f as unknown as YearlyFinancials) }))
        .map((f) => ({
          ...f,
          grossProfit:
            (f.grossProfit ?? null) ?? deriveGrossProfitCr(f.revenue ?? null, f.materialCostPct ?? null, f.manufacturingCostPct ?? null),
        }));

      let bsFillNote = "";
      if (sym && financials.some((f) => f.cash == null || f.goodwill == null)) {
        const bsRes = await cached(`ybs:${sym}`, TTL.fundamentals, () => getBalanceSheet(sym)).catch(() => null);
        if (bsRes && bsRes.value && bsRes.value.length) {
          const fill = fillBalanceSheetGaps(financials, bsRes.value, ["cash", "goodwill"]);
          financials = fill.rows;
          const parts: string[] = [];
          if (fill.cashFilledYears.length) {
            parts.push(`cash & cash equivalents on FY${fill.cashFilledYears.join(", FY")}`);
          }
          if (fill.goodwillFilledYears.length) {
            parts.push(`goodwill on FY${fill.goodwillFilledYears.join(", FY")}`);
          }
          if (parts.length) {

            const joined = parts.join(" and ");
            bsFillNote = ` ${joined[0].toUpperCase()}${joined.slice(1)} filled per year from Yahoo Finance balance-sheet history where the stored rows are silent; stored values stay primary.`;
          }
        }
      }
      const bundle: CompanyBundle = {
        profile: {
          id: seedCompany.id,
          ticker: seedCompany.ticker,
          name: seedCompany.name,
          exchanges: seedCompany.exchanges,
          sector: seedCompany.sector,
          industry: seedCompany.industry,
          companyType: seedCompany.companyType === "financial" ? "financial" : "industrial",
          listingYear: seedCompany.listingYear,
          marketCapCr: mcap,
          price,
          description: seedCompany.description,
          businessOverview: seedCompany.businessOverview,
          moatNotes: seedCompany.moatNotes,
          managementNotes: seedCompany.managementNotes,
          riskNotes: seedCompany.riskNotes,
          moatScore: seedCompany.moatScore,
          w52High: w52H,
          w52Low: w52L,
          dataProvenance: {
            source: prov.source ?? "Live import",
            asOf: prov.asOf ?? "",

            methodology: (prov.methodology ?? "") + bsFillNote,
            confidence: "verified",
            rowRef: prov.rowRef,
          },
        },
        financials,
      };
      if (seedCompany.orders?.length) {
        bundle.orders = seedCompany.orders as unknown as CompanyBundle["orders"];
        bundle.orderBookYears = seedCompany.orderBookYears as unknown as CompanyBundle["orderBookYears"];
      }
      return bundle;
    }
  }

  const cachedScreener = await cached(`scrb:${t}`, TTL.fundamentals, () =>
    screenerForTicker(t, seedCompany?.name ?? undefined)
  );
  const rawValue = cachedScreener.value as unknown;
  const wrapped =
    rawValue && typeof rawValue === "object" && "data" in (rawValue as Record<string, unknown>)
      ? (rawValue as { data: ScreenerData | null; resolvedAs?: string })
      : { data: (rawValue as ScreenerData | null) ?? null, resolvedAs: undefined };
  const sd = wrapped.data;
  const resolvedAs = wrapped.resolvedAs;
  if (!sd) {
    throw new Error(`screener.in statements unavailable for ${t}`);
  }
  const yahooTicker = resolvedAs ?? t;
  const resolution = await resolveYahooSymbol(yahooTicker).catch(() => null);
  const sym = resolution?.yahooSymbol ?? null;

  let price: number | null = null;
  let mcap: number | null = null;
  let w52H: number | null = null;
  let w52L: number | null = null;
  let latestCashCr: number | null = null;
  let sector: string | null = null;
  let industry: string | null = null;
  let yahooBs: YahooBalanceSheetYear[] = [];
  let about: string | null = sd.about;
  if (sym) {

    const [quoteRes, sumRes] = await Promise.allSettled([
      cached(`q:${sym}`, TTL.quote, () =>
        import("./quote-fallback").then((m) => m.getQuotesReliable([sym]))),
      cached(`sum:${sym}`, TTL.fundamentals, () => getQuoteSummary(sym)),
    ]);
    if (quoteRes.status === "fulfilled") {
      const q = quoteRes.value.value[0] ?? null;
      if (q && q.price != null && q.price > 0) {
        price = q.price;
        mcap = q.marketCapCr ?? mcap;
        w52H = q.week52High ?? w52H;
        w52L = q.week52Low ?? w52L;
      }
    }
    if (sumRes.status === "fulfilled") {
      latestCashCr = sumRes.value.value.fundamentals.totalCashCr ?? null;
      sector = sumRes.value.value.profile.sector ?? null;
      industry = sumRes.value.value.profile.industry ?? null;
      about = about ?? sumRes.value.value.profile.description ?? null;

      yahooBs = sumRes.value.value.balanceSheet ?? [];
    }
  }

  let priceMap: Map<number, number> | null = null;
  let chartFirstTradeYear: number | null = null;
  if (sym) {
    const chart = await cached(`chart:${sym}:max:1mo`, TTL.chart, () =>
      getChartWithMeta(sym, "max", "1mo"),
    ).catch(() => null);
    if (chart && chart.value && chart.value.points.length) {
      const fyPts = fyEndPricePoints(chart.value.points);
      priceMap = new Map([...fyPts].map(([y, v]) => [y, v.close] as const));
      await persistFyEndCloses(t, fyPts);
    }
    if (chart && chart.value) chartFirstTradeYear = chart.value.firstTradeYear ?? null;
  }

  let schedules: ScreenerSchedules | null = null;
  if (sd.companyId != null) {
    const companyId = sd.companyId;
    schedules = await cached(`scrsched:${t}`, TTL.fundamentals, () =>
      getScreenerSchedules({ ticker: t, companyId, standalone: sd.variant === "standalone" }),
    )
      .then((r) => r.value)
      .catch(() => null);
  }

  const mapped = mapScreenerToFinancials(sd, {
    fyEndPrice: priceMap ? (y) => priceMap!.get(y) ?? null : undefined,
    latestCashCr,
    schedules,
  });
  if (!mapped.financials.length) return null;

  let financials = mapped.financials;
  if (seedCompany) {
    const seedFin = (seedCompany.financials as unknown as YearlyFinancials[])
      .slice()
      .sort((a, b) => a.year - b.year);
    financials = mergeWithSeed(mapped.financials, seedFin);
  }

  const bsFill = fillBalanceSheetGaps(financials, yahooBs);
  financials = bsFill.rows;
  const bsFillParts: string[] = [];
  if (bsFill.caClFilledYears.length) {
    bsFillParts.push(
      `Current-asset/liability/inventory split (CA/CL) for FY${bsFill.caClFilledYears.join(", FY")} filled from Yahoo Finance balance-sheet history where screener.in is silent`,
    );
  }
  if (bsFill.cashFilledYears.length) {
    bsFillParts.push(
      `cash & cash equivalents for FY${bsFill.cashFilledYears.join(", FY")} filled per year from the same Yahoo balance-sheet history (the reported cash-and-equivalents line)`,
    );
  }
  if (bsFill.goodwillFilledYears.length) {
    bsFillParts.push(
      `goodwill for FY${bsFill.goodwillFilledYears.join(", FY")} filled per year from the same Yahoo balance-sheet history`,
    );
  }
  const bsFillNote = bsFillParts.length
    ? ` ${bsFillParts.join("; ")}; screener/stored values stay primary.`
    : "";

  financials = financials.map((f) => ({
    ...f,
    grossProfit:
      (f.grossProfit ?? null) ?? deriveGrossProfitCr(f.revenue ?? null, f.materialCostPct ?? null, f.manufacturingCostPct ?? null),
  }));

  const universeEntry = UNIVERSE_BY_TICKER.get(t);
  const now = new Date().toISOString();
  const companyType = seedCompany
    ? seedCompany.companyType === "financial"
      ? "financial"
      : "industrial"
    : mapped.bankLike
      ? "financial"
      : "industrial";

  const profile = {
    id: seedCompany?.id ?? `LIVE:${t}`,
    ticker: t,
    name: seedCompany?.name ?? sd.name,
    exchanges: seedCompany?.exchanges ?? (resolution?.exchange === "BSE" ? "BSE" : "NSE"),
    sector: seedCompany?.sector ?? sector ?? universeEntry?.sector ?? "Unknown",
    industry: seedCompany?.industry ?? industry ?? "Unknown",
    companyType: companyType as "industrial" | "financial",
    listingYear: seedCompany?.listingYear ?? chartFirstTradeYear ?? null,
    marketCapCr: mcap ?? seedCompany?.marketCapCr ?? null,
    price: price ?? seedCompany?.price ?? null,
    description: seedCompany?.description ?? (about ? about.slice(0, 200) : `${sd.name} — live-imported company`),
    businessOverview: seedCompany?.businessOverview ?? about ?? "",
    moatNotes: seedCompany?.moatNotes ?? "No qualitative moat dossier yet — judge structure from the live statements below.",
    managementNotes:
      seedCompany?.managementNotes ?? "No qualitative management dossier yet — see governance metrics (promoter holding trend) in the live data.",
    riskNotes: seedCompany?.riskNotes ?? "Standard company-specific risks are not yet documented for this live listing — review red-flag output and filings.",
    moatScore: seedCompany?.moatScore ?? null,
    w52High: w52H ?? seedCompany?.w52High ?? null,
    w52Low: w52L ?? seedCompany?.w52Low ?? null,
    dataProvenance: {
      source: `Live import — Screener.in ${sd.variant === "standalone" ? "standalone" : "consolidated"}${resolvedAs ? ` (listed as ${resolvedAs})` : ""} + Yahoo Finance live quote`,
      asOf: now,
      methodology:
        `Statements scraped live from screener.in (${sd.variant === "standalone" ? "standalone" : "consolidated"}) and mapped to the engine contract; price/mcap from the Yahoo live quote; histPe/histPb from Yahoo's full-listing monthly closes at FY ends; tax = PBT − PAT; capex = CFO − FCF (or Δ(FA+CWIP)+Dep); shares = PAT/EPS; DPS = payout% × EPS; gross profit = revenue × (1 − material% − manufacturing%) from the schedules' COGS legs where no GP row is published; TTM excluded.` +
        bsFillNote,
      confidence: "verified" as const,
      rowRef: `screener.in/company/${resolvedAs ?? t}${sd.variant === "standalone" ? "" : "/consolidated"}`,
    },
  };

  const bundle: CompanyBundle = { profile, financials };
  if (seedCompany?.orders?.length) {
    bundle.orders = seedCompany.orders as unknown as CompanyBundle["orders"];
    bundle.orderBookYears = seedCompany.orderBookYears as unknown as CompanyBundle["orderBookYears"];
  }
  return bundle;
}
