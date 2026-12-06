import { db } from "@/lib/db";
import { autoFetchEnabled, continuousSweepCoordinatorAlive } from "@/lib/auto-fetch-control";
import { bootGraceRemainingMs, bootDeferNote, BOOT_STAGGER_MS } from "@/lib/boot-grace";
import type { Prisma } from "@prisma/client";
import { fetchUniverseViaCircle } from "@/lib/market-data/universe-circle";
import type { YsCompany } from "@/lib/market-data/yahoo-screener";
import { crumbCooldownLeftMs } from "@/lib/market-data/yahoo";
import { getScreenerRows } from "@/lib/analytics-service";
import { errBrief } from "@/lib/market-data/problem-log";

const RUN_UTC_HOUR = 13;
const RUN_UTC_MIN = 15;
const IST_OFFSET_MS = 5.5 * 3600_000;

const SCHED_TICK_MS = 10 * 60_000;
const EPS_SHIFT_THRESHOLD = 0.04;
const MCAP_JUMP_THRESHOLD = 0.10;
const PRICE_MOVE_THRESHOLD = 0.05;
const DEEP_SAFETY_DAYS = 30;
const WRITE_CHUNK = 250;

export interface AutoPhaseStatus {
  id: string;
  name: string;
  lastRunAt: string | null;
  lastCount: number;
  lastError: string | null;
}

export interface ResearchEngineStatus {
  enabled: boolean;
  running: boolean;
  phase: string;
  progress: string | null;
  lastRunAt: string | null;
  lastRunDateKey: string | null;
  nextRunAt: string | null;
  nextRunLocalTime: string;
  universeCount: number;
  deepCount: number;
  snapshotCount: number;

  deepPending: number;

  deepCoveragePct: number;
  changedToday: number;
  newToday: number;
  earningsToday: number;
  deepQueued: number;

  newTodayDeep: number;

  newTodayQueued: number;

  announcementsToday: number;

  watchlistCount: number;

  phases?: AutoPhaseStatus[];
  lastError: string | null;
}

interface EngineState {
  timer: ReturnType<typeof setTimeout> | null;
  busy: boolean;
  armed: boolean;
  phase: string;
  progress: string | null;
  lastRunAt: number | null;
  lastRunDateKey: string | null;
  lastError: string | null;

  failStreak: number;

  lastAttemptAt: number | null;
  nextRunAt: number | null;

  autoPhases: Map<string, { lastRunAt: number; lastCount: number; lastError: string | null }>;

  bootDeferLogged?: boolean;
}

const G = globalThis as unknown as { __ccDailyResearch?: EngineState };

function state(): EngineState {
  return (G.__ccDailyResearch ??= {
    timer: null,
    busy: false,
    armed: false,
    phase: "idle",
    progress: null,
    lastRunAt: null,
    lastRunDateKey: null,
    lastError: null,
    failStreak: 0,
    lastAttemptAt: null,
    nextRunAt: null,
    autoPhases: new Map(),
  });
}

const AUTO_PHASE_DEFS: ReadonlyArray<{ id: string; name: string; countLabel: string }> = [
  { id: "4d-order-sweep", name: "Order win sweep (+ completions)", countLabel: "wins persisted" },
  { id: "4e-insider-sweep", name: "Insider / SAST sweep", countLabel: "trades persisted" },
  { id: "4f-ca-sweep", name: "Corporate actions sweep", countLabel: "actions persisted" },
  { id: "4g-alerts", name: "Watchlist alerts evaluation", countLabel: "alerts persisted" },
  { id: "4h-score-snapshots", name: "Daily score snapshots", countLabel: "companies snapshotted" },
  { id: "4i-pdf-reports", name: "Watchlist PDF reports", countLabel: "reports written" },
  { id: "4j-ipo-sweep", name: "IPO launch sweep (+ listings → deep research)", countLabel: "IPOs persisted" },
  { id: "4k-mf-sweep", name: "Mutual fund AMFI import + fund deep sweep", countLabel: "funds updated" },
  { id: "4l-self-heal", name: "Self-heal sweep (detect → auto-repair → log changes)", countLabel: "problems fixed" },
  { id: "4m-user-list-research", name: "Portfolio + watchlist deep-research sweep (user list)", countLabel: "dossiers refreshed" },
  { id: "4n-app-improvement", name: "Self app improvement sweep (probe → suggest → auto-apply)", countLabel: "suggestions" },
];

function recordPhase(id: string, count: number, error?: string | null): void {
  try {
    state().autoPhases.set(id, { lastRunAt: Date.now(), lastCount: count, lastError: error ?? null });
    if (error) {
      void import("@/lib/market-data/problem-log")
        .then(({ logProblem }) =>
          logProblem({
            kind: "engine-error",
            where: `daily-engine/phase:${id}`,
            detail: `daily pass phase failed: ${error}`,
            severity: "warn",
          }),
        )
        .catch(() => undefined);
    } else {

      void import("@/lib/market-data/problem-log")
        .then(({ markProblemsFixed }) => markProblemsFixed(`daily-engine/phase:${id}`, `daily-engine/${id}`))
        .catch(() => undefined);
    }
  } catch {
  }
}

export function phaseRanToday(id: string): boolean {
  const st = state().autoPhases.get(id);
  return st != null && st.lastError == null && st.lastRunAt > 0 && istDateKey(st.lastRunAt) === istDateKey();
}

export function phaseCountToday(id: string): number {
  return state().autoPhases.get(id)?.lastCount ?? 0;
}

const PHASES_SETTING_KEY = "researchAutoPhases";

async function persistPhaseState(dateKey: string): Promise<void> {
  try {
    const s = state();
    const phases = [...s.autoPhases.entries()].map(([id, st]) => ({
      id,
      lastRunAt: st.lastRunAt,
      lastCount: st.lastCount,
      lastError: st.lastError,
    }));
    if (phases.length === 0) return;
    const value = JSON.stringify({ dateKey, phases });
    await db.appSetting.upsert({
      where: { key: PHASES_SETTING_KEY },
      update: { value },
      create: { key: PHASES_SETTING_KEY, value },
    });
  } catch {
  }
}

function istDateKey(now = Date.now()): string {
  return new Date(now + IST_OFFSET_MS).toISOString().slice(0, 10);
}

function nextScheduledRun(now = Date.now()): number {
  const d = new Date(now);
  const target = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), RUN_UTC_HOUR, RUN_UTC_MIN);
  return target > now ? target : target + 86_400_000;
}

function todaysScheduledRun(now = Date.now()): number {
  const ist = new Date(now + IST_OFFSET_MS);
  return Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), ist.getUTCDate(), RUN_UTC_HOUR, RUN_UTC_MIN);
}

export function snapshotVerdict(m: {
  pe: number | null;
  divYieldPct: number | null;
  week52PosPct: number | null;
  marketCapCr: number | null;
}): string {
  const parts: string[] = [];
  if (m.pe == null) parts.push("no earnings data");
  else if (m.pe <= 0) parts.push("loss-making (P/E ≤ 0)");
  else if (m.pe <= 8) parts.push("deep value band (P/E ≤ 8)");
  else if (m.pe <= 15) parts.push("moderate valuation band");
  else if (m.pe <= 25) parts.push("full valuation band");
  else if (m.pe <= 50) parts.push("rich valuation band");
  else parts.push("very rich valuation band");
  if (m.divYieldPct != null && m.divYieldPct >= 3) parts.push(`income (DY ${m.divYieldPct.toFixed(1)}%)`);
  if (m.week52PosPct != null) {
    if (m.week52PosPct <= 25) parts.push("near 52w low");
    else if (m.week52PosPct >= 90) parts.push("near 52w high");
  }
  if (m.marketCapCr != null && m.marketCapCr < 500) parts.push("small/micro cap");
  return parts.join(" · ");
}

export interface ChangeFlags {
  flags: string[];
  epsChangePct: number | null;
  priceChangePct: number | null;
  mcapChangePct: number | null;
}

function diffCompany(
  now: { price: number | null; pe: number | null; marketCapCr: number | null; week52PosPct: number | null },
  prev: { price: number | null; pe: number | null; marketCapCr: number | null },
  isNew: boolean,
): ChangeFlags {
  const flags: string[] = [];
  let epsChangePct: number | null = null;
  let priceChangePct: number | null = null;
  let mcapChangePct: number | null = null;

  if (isNew) {
    flags.push("NEW");
    return { flags, epsChangePct, priceChangePct, mcapChangePct };
  }

  if (now.price != null && prev.price != null && prev.price > 0) {
    priceChangePct = (now.price / prev.price - 1) * 100;
    if (Math.abs(priceChangePct) >= PRICE_MOVE_THRESHOLD * 100) flags.push(priceChangePct > 0 ? "PRICE▲" : "PRICE▼");
  }

  if (
    now.pe != null && prev.pe != null &&
    now.pe > 0 && prev.pe > 0 && now.pe < 500 && prev.pe < 500 &&
    now.price != null && prev.price != null && now.price > 0 && prev.price > 0
  ) {
    const epsRatio = (now.price * prev.pe) / (now.pe * prev.price);
    epsChangePct = (epsRatio - 1) * 100;
    if (Math.abs(epsRatio - 1) > EPS_SHIFT_THRESHOLD) flags.push(epsRatio > 1 ? "EARNINGS▲" : "EARNINGS▼");
  }

  const wasProfit = prev.pe != null && prev.pe > 0;
  const isProfit = now.pe != null && now.pe > 0;
  if (wasProfit !== isProfit && prev.pe != null && now.pe != null) {
    flags.push(isProfit ? "LOSS→PROFIT" : "PROFIT→LOSS");
  }

  if (now.marketCapCr != null && prev.marketCapCr != null && prev.marketCapCr > 0) {
    mcapChangePct = (now.marketCapCr / prev.marketCapCr - 1) * 100;
    if (Math.abs(mcapChangePct) >= MCAP_JUMP_THRESHOLD * 100) flags.push(mcapChangePct > 0 ? "MCAP▲" : "MCAP▼");
  }

  if (now.week52PosPct != null) {
    if (now.week52PosPct <= 0.5) flags.push("52W-LOW");
    else if (now.week52PosPct >= 99.5) flags.push("52W-HIGH");
  }
  return { flags, epsChangePct, priceChangePct, mcapChangePct };
}

export function computeNeedsDeep(args: {
  isNew: boolean;
  fundamentalFlag: boolean;
  prevNeedsDeepRefresh: boolean;
  deep: boolean;
  parked: boolean;
  safetyStale: boolean;
  prevStatus: string;
}): boolean {
  return (
    args.isNew ||
    args.fundamentalFlag ||
    args.prevNeedsDeepRefresh ||
    (args.deep && !args.parked && (args.safetyStale || args.prevStatus === "provisional"))
  );
}

export function isIpoQueuedToday(
  prev: { needsDeepRefresh: boolean; verdict: string | null } | null | undefined,
): boolean {
  return prev?.needsDeepRefresh === true && (prev.verdict ?? "").includes("New IPO listing");
}

export interface DeepSnapshot {
  v: 1;
  classification: string | null;
  longTermScore: number | null;
  iiScore: number | null;
  bqScore: number | null;
  compounderScore: number | null;
  coffeeCan: string | null;
  coffeeCanYearsPassed: number | null;
  coffeeCanYearsTested: number | null;
  redFlagHigh: number | null;
  redFlagTotal: number | null;
  hardGateCount: number | null;
  defensiveVerdict: string | null;
  valuationVerdict: string | null;
  valuationStage: string | null;
  marginOfSafetyPct: number | null;
  peVs5yPct: number | null;
  roe: number | null;
  roce: number | null;
  revenueCagr5y: number | null;
  patCagr5y: number | null;
  ebitdaMargin: number | null;
  cfoToPat: number | null;
  debtToEquity: number | null;
  promoterHolding: number | null;
  promoterPledge: number | null;
  historyYears: number | null;
  sectorEngine: { key: string; title: string; verdict: string } | null;
  computedAt: string;
}

function buildDeepSnapshot(r: {
  classification?: string | null;
  longTermScore?: number | null;
  iiScore: number | null;
  bqScore: number | null;
  compounderScore?: number | null;
  coffeeCan: string;
  coffeeCanYearsPassed: number | null;
  coffeeCanYearsTested: number | null;
  redFlagHigh: number;
  redFlagTotal: number;
  hardGateCount?: number;
  defensiveVerdict?: string | null;
  valuationVerdict?: string | null;
  valuationStage?: string | null;
  marginOfSafetyPct?: number | null;
  peVs5yPct?: number | null;
  roe?: number | null;
  roce?: number | null;
  revenueCagr5y?: number | null;
  patCagr5y?: number | null;
  ebitdaMargin?: number | null;
  cfoToPat?: number | null;
  debtToEquity?: number | null;
  promoterHolding?: number | null;
  promoterPledge?: number | null;
  historyYears?: number | null;
  sectorEngine?: { key: string; title: string; verdict: string } | null;
}): DeepSnapshot {
  const n = (x: number | null | undefined) => (typeof x === "number" && Number.isFinite(x) ? Math.round(x * 100) / 100 : null);
  return {
    v: 1,
    classification: r.classification ?? null,
    longTermScore: r.longTermScore ?? null,
    iiScore: r.iiScore ?? null,
    bqScore: r.bqScore ?? null,
    compounderScore: r.compounderScore ?? null,
    coffeeCan: r.coffeeCan ?? null,
    coffeeCanYearsPassed: r.coffeeCanYearsPassed ?? null,
    coffeeCanYearsTested: r.coffeeCanYearsTested ?? null,
    redFlagHigh: r.redFlagHigh ?? null,
    redFlagTotal: r.redFlagTotal ?? null,
    hardGateCount: r.hardGateCount ?? null,
    defensiveVerdict: r.defensiveVerdict ?? null,
    valuationVerdict: r.valuationVerdict ?? null,
    valuationStage: r.valuationStage ?? null,
    marginOfSafetyPct: n(r.marginOfSafetyPct),
    peVs5yPct: n(r.peVs5yPct),
    roe: n(r.roe),
    roce: n(r.roce),
    revenueCagr5y: n(r.revenueCagr5y),
    patCagr5y: n(r.patCagr5y),
    ebitdaMargin: n(r.ebitdaMargin),
    cfoToPat: n(r.cfoToPat),
    debtToEquity: n(r.debtToEquity),
    promoterHolding: n(r.promoterHolding),
    promoterPledge: n(r.promoterPledge),
    historyYears: r.historyYears ?? null,
    sectorEngine: r.sectorEngine ?? null,
    computedAt: new Date().toISOString(),
  };
}

export function parseDeepSnapshot(json: string | null | undefined): DeepSnapshot | null {
  if (!json) return null;
  try {
    const s = JSON.parse(json) as DeepSnapshot;
    return s && s.v === 1 ? s : null;
  } catch {
    return null;
  }
}

function parseJsonTolerant<T>(json: string | null | undefined, fallback: T): T {
  if (!json) return fallback;
  try {
    return JSON.parse(json) as T;
  } catch {
    return fallback;
  }
}

export interface MoverRec {
  ticker: string;
  name: string;
  depth: string;
  price: number | null;
  prevPrice: number | null;
  changePct: number | null;
  pe: number | null;
  prevPe: number | null;
  epsChangePct: number | null;
  verdict: string | null;
  prevVerdict: string | null;
  marketCapCr: number | null;
  priceChangePct: number | null;
  flags: string[];

  freshFlags: string[];

  queued: boolean;
}

interface WriteRec {
  ticker: string; name: string; exchange: string; sector: string | null;
  depth: string; status: string;
  price: number | null; marketCapCr: number | null; pe: number | null;
  divYieldPct: number | null; week52PosPct: number | null; changePct: number | null;
  prevDayPrice: number | null; prevDayPe: number | null; prevDayMarketCapCr: number | null; prevDayVerdict: string | null;
  verdict: string; score: number | null;
  flagsJson: string | null; needsDeepRefresh: boolean;
  lastCheckedAt: Date; lastChangedAt: Date | null; lastDeepImportAt: Date | null;
}

const DELTA_SOURCE = "daily-engine delta (screener.in + Yahoo snapshot diff)";

function deltaAnnouncements(m: MoverRec): {
  category: string; title: string; snippet: string | null; sourceRef: string;
}[] {
  const out: { category: string; title: string; snippet: string | null; sourceRef: string }[] = [];
  const pe = m.pe != null && m.pe > 0 ? m.pe.toFixed(1) : m.pe != null ? "neg" : "—";
  const prevPe = m.prevPe != null && m.prevPe > 0 ? m.prevPe.toFixed(1) : m.prevPe != null ? "neg" : "—";
  for (const f of m.freshFlags) {
    if (f === "NEW") {
      out.push({
        category: "ipo",
        title: "New listing detected — auto deep-research queued",
        snippet: `First appearance in the research universe (m-cap ${m.marketCapCr != null ? `₹${m.marketCapCr.toFixed(0)} cr` : "unknown"}). The engine deep-researches it the day it lists.`,
        sourceRef: "NEW",
      });
    } else if (f.startsWith("EARNINGS")) {
      const up = f === "EARNINGS▲";
      out.push({
        category: "result",
        title: `Implied EPS ${up ? "up" : "down"} ${m.epsChangePct != null ? Math.abs(m.epsChangePct).toFixed(1) : "?"}% — results posted`,
        snippet: `Trailing P/E re-based ${prevPe} → ${pe} at ₹${m.price?.toFixed(1) ?? "—"} (the price-neutral "results posted" detector). Deep re-read queued.`,
        sourceRef: f,
      });
    } else if (f === "LOSS→PROFIT") {
      out.push({ category: "result", title: "Turned profitable (trailing P/E turned positive)", snippet: `P/E ${prevPe} → ${pe} at ₹${m.price?.toFixed(1) ?? "—"}.`, sourceRef: f });
    } else if (f === "PROFIT→LOSS") {
      out.push({ category: "result", title: "Slipped to a loss (trailing P/E turned negative)", snippet: `P/E ${prevPe} → ${pe} at ₹${m.price?.toFixed(1) ?? "—"}.`, sourceRef: f });
    } else if (f === "MCAP▲" || f === "MCAP▼") {
      out.push({
        category: "move",
        title: `Market cap ${f === "MCAP▲" ? "jumped" : "dropped"} >10% day-over-day`,
        snippet: `Day-over-day m-cap move above the 10% corporate-action/big-re-rating threshold. Current m-cap ${m.marketCapCr != null ? `₹${m.marketCapCr.toFixed(0)} cr` : "unknown"}.`,
        sourceRef: f,
      });
    } else if (f === "52W-HIGH") {
      out.push({ category: "52w", title: "At a 52-week high", snippet: `Price ₹${m.price?.toFixed(1) ?? "—"} sits at the top of its 52-week range.`, sourceRef: f });
    } else if (f === "52W-LOW") {
      out.push({ category: "52w", title: "At a 52-week low", snippet: `Price ₹${m.price?.toFixed(1) ?? "—"} sits at the bottom of its 52-week range.`, sourceRef: f });
    }
  }
  return out;
}

async function createManyAnnouncements(rows: Prisma.AnnouncementCreateManyInput[]): Promise<number> {
  if (rows.length === 0) return 0;
  const tickers = [...new Set(rows.map((r) => r.ticker))];
  const existing = await db.announcement.findMany({
    where: { ticker: { in: tickers } },
    select: { ticker: true, dateKey: true, category: true, title: true },
  });
  const seen = new Set(existing.map((e) => `${e.ticker}|${e.dateKey}|${e.category}|${e.title}`));
  const fresh = rows.filter((r) => {
    const key = `${r.ticker}|${r.dateKey}|${r.category}|${r.title}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  if (fresh.length === 0) return 0;
  return (await db.announcement.createMany({ data: fresh })).count;
}

export async function persistDeltaAnnouncements(
  movers: MoverRec[],
  dateKey: string,
  occurredAt: Date,
  seedDay: boolean,
): Promise<number> {
  const rows: Prisma.AnnouncementCreateManyInput[] = [];
  for (const m of movers) {
    for (const a of deltaAnnouncements(m)) {
      if (seedDay && a.category === "ipo") continue;
      rows.push({
        ticker: m.ticker,
        companyName: m.name,
        dateKey,
        occurredAt,
        category: a.category,
        title: a.title,
        snippet: a.snippet,
        url: null,
        source: DELTA_SOURCE,
        sourceRef: a.sourceRef,
      });
    }
  }
  if (rows.length === 0) return 0;
  try {
    return await createManyAnnouncements(rows);
  } catch (e) {
    console.error("[daily-research] announcement persist failed:", (e as Error).message);
    return 0;
  }
}

async function refreshWatchlistNews(dateKey: string, occurredAt: Date): Promise<number> {
  const items = await db.watchlistItem.findMany({ where: { kind: "STOCK" }, orderBy: { addedAt: "asc" } });
  if (items.length === 0) return 0;
  const { getCompanyIntelligence } = await import("@/lib/market-data/intelligence");

  const { syncGoogleNewsForCompany } = await import("@/lib/market-data/google-news-rss");
  let persisted = 0;
  for (const it of items) {
    try {
      await syncGoogleNewsForCompany(it.name, it.ticker).catch(() => null);
      const intel = await getCompanyIntelligence(it.ticker, it.name);
      const news = [
        ...intel.orders.items.slice(0, 4),
        ...intel.plans.items.slice(0, 3),
        ...intel.latestNews.slice(0, 4),
      ];
      const rows: Prisma.AnnouncementCreateManyInput[] = news.map((n) => {
        const at = n.date ? new Date(n.date) : occurredAt;
        const atValid = !Number.isNaN(at.getTime()) ? at : occurredAt;
        return {
          ticker: it.ticker,
          companyName: it.name,
          dateKey: istDateKey(atValid.getTime()),
          occurredAt: atValid,
          category: n.category === "outlook" ? "news" : n.category,
          title: (n.title || "Live intelligence item").slice(0, 240),
          snippet: (n.snippet || "").slice(0, 400) || null,
          url: n.url,
          source: `z-ai web search (${n.source || "news"})`,
          sourceRef: null,
        };
      });
      if (rows.length > 0) persisted += await createManyAnnouncements(rows);
    } catch (e) {
      console.error(`[daily-research] watchlist news ${it.ticker} failed:`, (e as Error).message.slice(0, 100));
    }
  }
  return persisted;
}

export async function sweepWatchlistNews(): Promise<number> {
  return refreshWatchlistNews(istDateKey(), new Date());
}

export async function runDailyResearch(force = false): Promise<ResearchEngineStatus> {
  const s = state();
  if (s.busy) return getResearchStatus();
  const dateKey = istDateKey();
  if (!force && s.lastRunDateKey === dateKey) return getResearchStatus();

  s.busy = true;
  s.lastAttemptAt = Date.now();
  s.phase = "snapshot";
  s.progress = "reading the whole listed universe…";
  const startedAt = new Date();

  try {
    const existingCount = await db.researchResult.count();
    const priorDay = await db.researchDay.findUnique({ where: { dateKey } });
    const firstRun = priorDay == null && existingCount === 0;

    const seedDay = firstRun || priorDay?.firstRun === true;
    if (!priorDay) {
      await db.researchDay.create({ data: { dateKey, startedAt, status: "running", firstRun } });
    } else {
      await db.researchDay.update({ where: { dateKey }, data: { status: "running", startedAt, lastError: null } });
    }

    let universe: YsCompany[] = [];
    let universeError: string | null = null;
    let universeServedBy: string | null = null;
    try {
      const circle = await fetchUniverseViaCircle();
      universe = circle.companies;
      universeServedBy = `${circle.label} (${circle.note})`;
      s.progress = `${universe.length} companies read via ${circle.label}`;
    } catch (e) {
      universeError = errBrief(e, 300);
      console.error(
        "[daily-research] universe circle failed on every site — running the tracker sweeps without the price diff (heartbeat will retry):",
        universeError,
      );
      s.progress = "universe unavailable — running the tracker sweeps…";
    }
    s.phase = "diff";

    const liveStocks = await db.liveStock.findMany({ select: { ticker: true, sector: true, type: true } });
    const sectorByTicker = new Map<string, string>();
    const etfTickers = new Set<string>();
    for (const ls of liveStocks) {
      if (ls.sector) sectorByTicker.set(ls.ticker, ls.sector);
      if (ls.type === "etf") etfTickers.add(ls.ticker);
    }
    const isEtf = (c: YsCompany) =>
      etfTickers.has(c.base) ||
      /\b(ETF|BEES|NIFTY|LIQUID|GILT|INDEX)\b/i.test(c.name) ||
      /^NIFTY/i.test(c.base);

    const existing = await db.researchResult.findMany({
      select: {
        ticker: true,
        price: true,
        pe: true,
        marketCapCr: true,
        divYieldPct: true,
        week52PosPct: true,
        prevDayPrice: true,
        prevDayPe: true,
        prevDayMarketCapCr: true,
        prevDayVerdict: true,
        verdict: true,
        score: true,
        status: true,
        flagsJson: true,
        lastCheckedAt: true,
        lastChangedAt: true,
        lastDeepImportAt: true,
        needsDeepRefresh: true,
        sector: true,
      },
    });
    const byTicker = new Map(existing.map((r) => [r.ticker, r]));

    const companies = await db.company.findMany({ select: { ticker: true, dataProvenance: true } });
    const companyByTicker = new Map(companies.map((c) => [c.ticker, c]));
    s.progress = "reading engine verdicts…";
    let deepRows: Map<string, { classification: string | null; longTermScore: number | null }> = new Map();
    try {
      const screenRows = await getScreenerRows();
      deepRows = new Map(
        screenRows.map((r) => [r.ticker, { classification: r.classification ?? null, longTermScore: r.longTermScore ?? null }]),
      );
    } catch (e) {
      console.error("[daily-research] deep verdict load failed:", (e as Error).message);
    }

    const safetyMs = DEEP_SAFETY_DAYS * 24 * 3600_000;
    const writes: WriteRec[] = [];
    const movers: MoverRec[] = [];
    let checked = 0, changed = 0, newCount = 0, earningsShifts = 0, verdictChanges = 0, deepQueued = 0;

    for (const c of universe) {
      if (isEtf(c)) continue;
      checked++;
      const prev = byTicker.get(c.base);
      const isNew = prev == null;
      const week52Pos =
        c.week52High != null && c.week52Low != null && c.price != null && c.week52High > c.week52Low
          ? ((c.price - c.week52Low) / (c.week52High - c.week52Low)) * 100
          : null;

      const firstPassToday = prev == null || prev.lastCheckedAt == null || istDateKey(prev.lastCheckedAt.getTime()) !== dateKey;
      const prevDayPrice = firstPassToday ? (prev?.price ?? null) : prev!.prevDayPrice;
      const prevDayPe = firstPassToday ? (prev?.pe ?? null) : prev!.prevDayPe;
      const prevDayMarketCapCr = firstPassToday ? (prev?.marketCapCr ?? null) : prev!.prevDayMarketCapCr;
      const prevDayVerdict = firstPassToday ? (prev?.verdict ?? null) : prev!.prevDayVerdict;

      const metrics = { price: c.price, pe: c.pe, marketCapCr: c.marketCapCr, week52PosPct: week52Pos };
      const baseline = { price: prevDayPrice, pe: prevDayPe, marketCapCr: prevDayMarketCapCr };
      const { flags, epsChangePct, priceChangePct } = diffCompany(metrics, baseline, isNew);

      let dayFlags = flags;
      const prevFlagToday =
        !firstPassToday && prev?.flagsJson != null && prev.lastChangedAt != null && istDateKey(prev.lastChangedAt.getTime()) === dateKey;
      if (prevFlagToday) {
        try {
          const earlier = JSON.parse(prev!.flagsJson as string) as string[];
          const merged = new Set(earlier);
          for (const f of flags) merged.add(f);
          dayFlags = [...merged];
        } catch {
        }
      }

      if (isIpoQueuedToday(prev) && !dayFlags.includes("NEW")) dayFlags.push("NEW");

      const company = companyByTicker.get(c.base);
      const deep = company != null;
      let verdict: string;
      let score: number | null = null;
      if (deep) {
        const deepRow = deepRows.get(c.base);
        verdict = deepRow?.classification ?? "Engine company — verdict computing";
        score = deepRow?.longTermScore ?? null;
      } else {
        verdict = snapshotVerdict({
          pe: c.pe,
          divYieldPct: c.divYieldPct,
          week52PosPct: week52Pos,
          marketCapCr: c.marketCapCr,
        });
      }

      const prov = (company?.dataProvenance ?? {}) as { asOf?: string; confidence?: string };
      const asOfMs = prov.asOf ? Date.parse(prov.asOf) : NaN;
      const safetyStale = !Number.isFinite(asOfMs) || Date.now() - asOfMs > safetyMs;
      const parked = (prev?.status ?? "ok") === "parked";
      const fundamentalFlag = dayFlags.some(
        (f) => f.startsWith("EARNINGS") || f === "MCAP▲" || f === "MCAP▼" || f === "LOSS→PROFIT" || f === "PROFIT→LOSS",
      );

      const needsDeep = computeNeedsDeep({
        isNew,
        fundamentalFlag,
        prevNeedsDeepRefresh: prev?.needsDeepRefresh ?? false,
        deep,
        parked,
        safetyStale,
        prevStatus: prev?.status ?? "ok",
      });

      if (dayFlags.length > 0) {
        changed++;
        if (dayFlags.includes("NEW")) newCount++;
        if (dayFlags.some((f) => f.startsWith("EARNINGS") || f === "LOSS→PROFIT" || f === "PROFIT→LOSS")) earningsShifts++;
        if (prev?.verdict != null && prev.verdict !== verdict) verdictChanges++;
        movers.push({
          ticker: c.base, name: c.name, depth: deep ? "deep" : "snapshot",
          price: c.price, prevPrice: prevDayPrice, changePct: priceChangePct,
          pe: c.pe, prevPe: prevDayPe, epsChangePct,
          verdict, prevVerdict: prevDayVerdict,
          marketCapCr: c.marketCapCr, flags: dayFlags,
          freshFlags: flags,
          priceChangePct,
          queued: needsDeep,
        });
      }
      if (needsDeep) deepQueued++;

      writes.push({
        ticker: c.base,
        name: c.name,
        exchange: c.exchange,
        sector: sectorByTicker.get(c.base) ?? null,
        depth: deep ? "deep" : "snapshot",
        status: prev?.status ?? "ok",
        price: c.price,
        marketCapCr: c.marketCapCr,
        pe: c.pe,
        divYieldPct: c.divYieldPct,
        week52PosPct: week52Pos,
        changePct: c.changePct,
        prevDayPrice, prevDayPe, prevDayMarketCapCr, prevDayVerdict,
        verdict, score,
        flagsJson: dayFlags.length ? JSON.stringify(dayFlags) : null,
        needsDeepRefresh: needsDeep,
        lastCheckedAt: startedAt,
        lastChangedAt: dayFlags.length ? (prevFlagToday ? (prev?.lastChangedAt ?? startedAt) : startedAt) : (prev?.lastChangedAt ?? null),
        lastDeepImportAt: Number.isFinite(asOfMs) ? new Date(asOfMs) : (prev?.lastDeepImportAt ?? null),
      });
    }

    s.phase = "persist";
    s.progress = `saving ${writes.length} research rows…`;
    for (let i = 0; i < writes.length; i += WRITE_CHUNK) {
      const chunk = writes.slice(i, i + WRITE_CHUNK);

      await db.$transaction(
        async (tx) => {
          for (const w of chunk) {
            await tx.researchResult.upsert({ where: { ticker: w.ticker }, create: w, update: w });
          }
        },
        { timeout: 30_000 },
      );
    }

    let missingSnapshots = 0;
    try {
      missingSnapshots = await db.researchResult.count({
        where: { depth: "deep", OR: [{ deepJson: null }, { deepComputedAt: null }] },
      });
    } catch (e) {
      console.warn("[daily-engine] deep-snapshot count failed (non-fatal, backfill skipped):", (e as Error).message?.slice(0, 120));
    }
    if (missingSnapshots > 0) {
      s.phase = "deep-snapshots";
      s.progress = `saving ${missingSnapshots} deep research snapshots…`;
      await syncDeepVerdicts();
    }

    s.phase = "announcements";
    s.progress = "persisting today's announcements…";
    const occurredAt = new Date();
    const annDelta = await persistDeltaAnnouncements(movers, dateKey, occurredAt, seedDay);
    let annNews = 0;
    if (!force && phaseRanToday("4c-announcements")) {

      annNews = phaseCountToday("4c-announcements");
    } else {
      try {
        annNews = await refreshWatchlistNews(dateKey, occurredAt);
        recordPhase("4c-announcements", annNews, null);
      } catch (e) {
        recordPhase("4c-announcements", 0, errBrief(e, 300));
        console.error("[daily-research] watchlist news step failed:", errBrief(e, 300));
      }
    }
    const announcements = annDelta + annNews;

    s.progress = "sweeping market-wide order wins…";
    let orderWins = 0;
    if (!force && phaseRanToday("4d-order-sweep")) {
      orderWins = phaseCountToday("4d-order-sweep");
    } else {
      try {
        const { sweepOrderWins } = await import("@/lib/market-data/order-tracker");
        const sweep = await sweepOrderWins({ force: true });
        orderWins = sweep.persisted;
        recordPhase("4d-order-sweep", sweep.persisted, sweep.ok ? null : sweep.error ?? null);
        console.log(
          `[daily-research] order sweep: ${sweep.searches} searches · ${sweep.candidates} candidates · ${orderWins} wins persisted · ${sweep.completions ?? 0} completions matched (${sweep.llm})`,
        );
      } catch (e) {
        recordPhase("4d-order-sweep", 0, errBrief(e, 300));
        console.error("[daily-research] order sweep failed:", errBrief(e, 300));
      }
    }

    s.progress = "sweeping insider/SAST disclosures…";
    let insiderTrades = 0;
    if (!force && phaseRanToday("4e-insider-sweep")) {
      insiderTrades = phaseCountToday("4e-insider-sweep");
    } else {
      try {
        const { sweepInsiderTrades } = await import("@/lib/market-data/insider-tracker");
        const sweep = await sweepInsiderTrades({ force: true });
        insiderTrades = sweep.persisted;
        recordPhase("4e-insider-sweep", sweep.persisted, sweep.ok ? null : sweep.error ?? null);
        console.log(`[daily-research] insider sweep: ${sweep.searches} searches · ${insiderTrades} trades persisted (${sweep.llm})`);
      } catch (e) {
        recordPhase("4e-insider-sweep", 0, errBrief(e, 300));
        console.error("[daily-research] insider sweep failed:", errBrief(e, 300));
      }
    }

    s.progress = "sweeping corporate actions…";
    let caRows = 0;
    if (!force && phaseRanToday("4f-ca-sweep")) {
      caRows = phaseCountToday("4f-ca-sweep");
    } else {
      try {
        const { sweepCorporateActions } = await import("@/lib/market-data/corporate-actions-tracker");
        const sweep = await sweepCorporateActions({ force: true });
        caRows = sweep.persisted;
        recordPhase("4f-ca-sweep", sweep.persisted, sweep.ok ? null : sweep.error ?? null);
        console.log(`[daily-research] corporate-actions sweep: ${sweep.searches} searches · ${caRows} actions persisted (${sweep.llm})`);
      } catch (e) {
        recordPhase("4f-ca-sweep", 0, errBrief(e, 300));
        console.error("[daily-research] corporate-actions sweep failed:", errBrief(e, 300));
      }
    }

    s.progress = "evaluating watchlist alerts…";
    let alertsPersisted = 0;
    if (!force && phaseRanToday("4g-alerts")) {
      alertsPersisted = phaseCountToday("4g-alerts");
    } else {
      try {
        const { evaluateAndPersistAlerts } = await import("@/lib/market-data/alerts-service");
        alertsPersisted = await evaluateAndPersistAlerts();
        recordPhase("4g-alerts", alertsPersisted, null);
      } catch (e) {
        recordPhase("4g-alerts", 0, errBrief(e, 300));
        console.error("[daily-research] alerts evaluation failed:", errBrief(e, 300));
      }
    }

    s.progress = "snapshotting daily scores…";
    let scoreSnapshots = 0;
    if (!force && phaseRanToday("4h-score-snapshots")) {
      scoreSnapshots = phaseCountToday("4h-score-snapshots");
    } else {
      try {
        const { snapshotScoreHistory } = await import("@/lib/market-data/alerts-service");
        scoreSnapshots = await snapshotScoreHistory();
        recordPhase("4h-score-snapshots", scoreSnapshots, null);
      } catch (e) {
        recordPhase("4h-score-snapshots", 0, errBrief(e, 300));
        console.error("[daily-research] score snapshots failed:", errBrief(e, 300));
      }
    }

    s.progress = "writing watchlist PDF reports…";
    let pdfReports = 0;
    if (!force && phaseRanToday("4i-pdf-reports")) {
      pdfReports = phaseCountToday("4i-pdf-reports");
    } else {
      try {
        const { generateWatchlistReports } = await import("@/lib/reports/pdf-reports");
        const res = await generateWatchlistReports();
        pdfReports = res.written.length;
        recordPhase("4i-pdf-reports", pdfReports, res.errors.length ? `${res.errors.length} failed` : null);
      } catch (e) {
        recordPhase("4i-pdf-reports", 0, errBrief(e, 300));
        console.error("[daily-research] PDF reports failed:", errBrief(e, 300));
      }
    }

    s.progress = "sweeping new IPO launches…";
    let ipoRows = 0;
    if (!force && phaseRanToday("4j-ipo-sweep")) {
      ipoRows = phaseCountToday("4j-ipo-sweep");
    } else {
      try {
        const { sweepIpos } = await import("@/lib/market-data/ipo-tracker");
        const sweep = await sweepIpos({ force: true });
        ipoRows = sweep.created + sweep.updated;
        recordPhase("4j-ipo-sweep", ipoRows, sweep.ok ? null : sweep.error ?? null);
        console.log(
          `[daily-research] ipo sweep: ${sweep.searches} searches · ${sweep.created} created · ${sweep.updated} updated · ${sweep.deepQueued ?? 0} queued for deep research (${sweep.llm})`,
        );
      } catch (e) {
        recordPhase("4j-ipo-sweep", 0, errBrief(e, 300));
        console.error("[daily-research] ipo sweep failed:", errBrief(e, 300));
      }
    }

    s.progress = "sweeping mutual funds…";
    let mfTouched = 0;
    if (!force && phaseRanToday("4k-mf-sweep")) {
      mfTouched = phaseCountToday("4k-mf-sweep");
    } else {
      try {
        const { importAmfiMasterList, sweepFundDeepDive, deepSweepAutoPlan, countDeepSweepPending } = await import(
          "@/lib/market-data/mutual-fund-tracker"
        );
        const amfi = await importAmfiMasterList({ force: true });

        const pending = await countDeepSweepPending().catch(() => null);
        const plan = deepSweepAutoPlan(pending?.total ?? null);
        const deep = await sweepFundDeepDive({ force: true, ...plan });
        mfTouched = (amfi.upserted ?? 0) + (deep.deepened ?? 0);
        const phaseError = !deep.ok && deep.error ? deep.error : amfi.error && !amfi.fetched ? amfi.error : null;
        recordPhase("4k-mf-sweep", mfTouched, phaseError ? phaseError.slice(0, 120) : null);
        console.log(
          `[daily-research] mf sweep: AMFI ${amfi.parsed ?? 0} parsed · ${amfi.upserted ?? 0} upserted · deep ${deep.deepened ?? 0} analysed · ${deep.holdingsPersisted ?? 0} holdings (${deep.llm ?? "-"})`,
        );
      } catch (e) {
        recordPhase("4k-mf-sweep", 0, errBrief(e, 300));
        console.error("[daily-research] mutual fund sweep failed:", errBrief(e, 300));
      }
    }

    s.progress = "self-heal sweep…";
    if (force || !phaseRanToday("4l-self-heal")) {
      try {
        const { runHealPass } = await import("@/lib/market-data/self-heal-service");
        const heal = await runHealPass("daily");
        recordPhase(
          "4l-self-heal",
          heal.fixed,
          heal.repairs.some((r) => r.outcome === "error")
            ? heal.repairs
                .filter((r) => r.outcome === "error")
                .map((r) => `${r.routine}: ${r.note}`)
                .join(" | ")
                .slice(0, 120)
            : null,
        );
        console.log(
          `[daily-research] self-heal: score ${heal.scoreBefore}→${heal.scoreAfter} · ${heal.found} found · ${heal.fixed} fixed · ${heal.openAfter} open`,
        );
      } catch (e) {
        recordPhase("4l-self-heal", 0, errBrief(e, 300));
        console.error("[daily-research] self-heal sweep failed:", errBrief(e, 300));
      }
    }

    s.progress = "refreshing portfolio + watchlist deep research…";
    if (force || !phaseRanToday("4m-user-list-research")) {
      try {
        const { sweepUserListResearch } = await import("@/lib/market-data/user-list-research");
        const sweep = await sweepUserListResearch();
        recordPhase(
          "4m-user-list-research",
          sweep.refreshed,
          sweep.ok ? null : (sweep.error ?? "sweep failed").slice(0, 120),
        );
        if (sweep.tickers > 0) {
          console.log(
            `[daily-research] user-list research: ${sweep.tickers} tickers · ${sweep.refreshed} refreshed · ${sweep.remaining} remaining for the 2-hourly scheduler`,
          );
        }
      } catch (e) {
        recordPhase("4m-user-list-research", 0, errBrief(e, 300));
        console.error("[daily-research] user-list research sweep failed:", errBrief(e, 300));
      }
    }

    s.progress = "running the self app improvement sweep…";
    if (force || !phaseRanToday("4n-app-improvement")) {
      try {
        const { runImprovementPass } = await import("@/lib/market-data/app-improvement-service");
        const pass = await runImprovementPass({ reason: "scheduled" });
        recordPhase("4n-app-improvement", pass.suggestionsOpen, null);
        console.log(
          `[daily-research] app improvement sweep: ${pass.suggestionsNew} new suggestion(s) · ${pass.suggestionsOpen} open · ${pass.autoApplied} auto-applied`,
        );
      } catch (e) {
        recordPhase("4n-app-improvement", 0, errBrief(e, 300));
        console.error("[daily-research] app improvement sweep failed:", errBrief(e, 300));
      }
    }

    s.phase = "report";
    const abs = (x: number | null) => (x == null ? 0 : Math.abs(x));
    const byMove = [...movers].sort((a, b) => abs(b.priceChangePct) - abs(a.priceChangePct));
    const report = {

      ...(universeServedBy ? { universeServedBy } : {}),
      ...(universeError ? { universeError } : {}),
      topMovers: byMove.slice(0, 15),
      earningsShifts: movers
        .filter((m) => m.flags.some((f) => f.startsWith("EARNINGS") || f === "LOSS→PROFIT" || f === "PROFIT→LOSS"))
        .sort((a, b) => abs(b.epsChangePct) - abs(a.epsChangePct))
        .slice(0, 15),
      newListings: movers.filter((m) => m.flags.includes("NEW")).slice(0, 20),
      verdictChanges: movers.filter((m) => m.prevVerdict && m.prevVerdict !== m.verdict).slice(0, 15),
      topGainers: byMove.filter((m) => (m.priceChangePct ?? 0) > 0).slice(0, 10),
      topLosers: byMove.filter((m) => (m.priceChangePct ?? 0) < 0).slice(0, 10),
    };

    await db.researchDay.update({
      where: { dateKey },
      data: {
        finishedAt: new Date(),

        status: universeError ? "degraded" : "done",
        lastError: universeError,
        companiesChecked: checked,
        companiesChanged: changed,
        newCompanies: newCount,
        earningsShifts,
        deepReimportsQueued: deepQueued,
        verdictChanges,
        firstRun,
        reportJson: JSON.stringify(report),
      },
    });

    s.lastRunAt = Date.now();
    if (universeError) {
      const etaMin = Math.max(1, Math.ceil(crumbCooldownLeftMs() / 60_000));
      s.lastError = `universe snapshot failed: ${universeError} — tracker sweeps ran; the source circle retries automatically (~${etaMin} min)`;
      s.failStreak++;
    } else {
      s.lastRunDateKey = dateKey;
      s.lastError = null;
      s.failStreak = 0;
    }
    s.phase = "done";
    s.progress = null;
    console.log(
      `[daily-research] ${dateKey}${universeError ? " (DEGRADED — universe unavailable)" : ""}: ${checked} checked · ${changed} changed · ${newCount} new · ${earningsShifts} earnings shifts · ${deepQueued} deep queued · ${announcements} announcements · ${orderWins} order wins · ${insiderTrades} insider trades · ${caRows} corporate actions · ${alertsPersisted} alerts · ${scoreSnapshots} score snapshots · ${pdfReports} PDF reports · ${ipoRows} IPO rows · ${mfTouched} fund rows`,
    );
    if (universeError) {
      console.error(`[daily-research] ${dateKey}: universe diff SKIPPED (${universeError}) — the heartbeat will retry it; tracker sweeps completed normally`);
    }
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    s.lastError = msg;
    s.failStreak++;
    s.phase = "error";
    console.error("[daily-research] run failed:", msg);
    await db.researchDay
      .update({ where: { dateKey }, data: { status: "failed", lastError: msg, finishedAt: new Date() } })
      .catch(() => {});
  } finally {
    s.busy = false;

    await persistPhaseState(dateKey);
    scheduleTick(SCHED_TICK_MS);
  }
  return getResearchStatus();
}

export async function ensureResearchScheduler(): Promise<void> {
  const s = state();
  s.armed = true;
  if (s.timer != null || s.busy) return;

  if (s.lastRunDateKey == null) {
    try {
      const last = await db.researchDay.findFirst({
        where: { status: "done" },
        orderBy: { startedAt: "desc" },
        select: { dateKey: true },
      });
      if (last) s.lastRunDateKey = last.dateKey;
    } catch (e) {
      console.warn("[research-engine] boot-recovery read failed (will retry on next heartbeat):", (e as Error).message?.slice(0, 140));
    }
  }

  try {
    const { ensureUserListResearchScheduler } = await import("@/lib/market-data/user-list-research");
    ensureUserListResearchScheduler();
  } catch (e) {
    console.error("[research-engine] failed to arm user-list research scheduler:", (e as Error).message);
  }

  scheduleTick(500);
}

function scheduleTick(ms: number): void {
  const s = state();
  if (s.timer != null) return;
  s.nextRunAt = nextScheduledRun();
  s.timer = setTimeout(() => {
    s.timer = null;
    void tick();
  }, ms);
}

async function tick(): Promise<void> {
  const s = state();
  try {
    if (!s.armed || s.busy) {
      scheduleTick(SCHED_TICK_MS);
      return;
    }

    if (!(await autoFetchEnabled())) return;

    if (continuousSweepCoordinatorAlive()) return;

    const graceLeft = bootGraceRemainingMs(BOOT_STAGGER_MS.researchPass);
    if (graceLeft > 0) {
      if (!s.bootDeferLogged) {
        s.bootDeferLogged = true;
        bootDeferNote("daily research engine", graceLeft);
      }
      return;
    }
    const now = Date.now();
    const key = istDateKey(now);

    const neverRan = s.lastRunDateKey == null && (await db.researchDay.count()) === 0;
    const ranToday = s.lastRunDateKey === key;
    const dueNow = now >= todaysScheduledRun(now);

    if (!ranToday && (neverRan || dueNow)) {

      const backoffMs = Math.min(30_000 * 2 ** s.failStreak, 2 * 3600_000);
      if (s.failStreak > 0 && Date.now() - (s.lastAttemptAt ?? 0) < backoffMs) return;
      await runDailyResearch();
    }
  } catch (err) {
    console.error("[research-engine] tick failed (re-arming anyway):", (err as Error).message);
  } finally {
    scheduleTick(SCHED_TICK_MS);
  }
}

export async function getResearchStatus(): Promise<ResearchEngineStatus> {
  const s = state();
  const dateKey = istDateKey();
  const [universeCount, deepCount, deepQueued, newTodayDeep, newTodayQueued, announcementsToday, watchlistCount] = await Promise.all([
    db.researchResult.count(),
    db.researchResult.count({ where: { depth: "deep" } }),
    db.researchResult.count({ where: { needsDeepRefresh: true } }),
    db.researchResult.count({ where: { flagsJson: { contains: "NEW" }, depth: "deep" } }),
    db.researchResult.count({ where: { flagsJson: { contains: "NEW" }, needsDeepRefresh: true } }),
    db.announcement.count({ where: { dateKey } }),
    db.watchlistItem.count(),
  ]);
  const today = await db.researchDay.findUnique({ where: { dateKey } });

  let persistedPhases: Map<string, { lastRunAt: number; lastCount: number; lastError: string | null }> = new Map();
  try {
    const row = await db.appSetting.findUnique({ where: { key: PHASES_SETTING_KEY } });
    if (row) {
      const parsed = parseJsonTolerant<{
        dateKey: string;
        phases: { id: string; lastRunAt: number; lastCount: number; lastError: string | null }[];
      } | null>(row.value, null);
      if (parsed && parsed.dateKey === dateKey && Array.isArray(parsed.phases)) {
        persistedPhases = new Map(
          parsed.phases.map((p) => [p.id, { lastRunAt: p.lastRunAt, lastCount: p.lastCount, lastError: p.lastError ?? null }]),
        );
      }
    }
  } catch {
  }
  const deepPending = Math.max(0, universeCount - deepCount);
  return {
    enabled: s.armed,
    running: s.busy,
    phase: s.phase,
    progress: s.progress,
    lastRunAt: s.lastRunAt ? new Date(s.lastRunAt).toISOString() : (today?.finishedAt?.toISOString() ?? null),
    lastRunDateKey: s.lastRunDateKey ?? (today?.dateKey ?? null),
    nextRunAt: new Date(nextScheduledRun()).toISOString(),
    nextRunLocalTime: "18:45 IST daily",
    universeCount,
    deepCount,
    snapshotCount: universeCount - deepCount,
    deepPending,
    deepCoveragePct: universeCount > 0 ? Math.round((deepCount / universeCount) * 100) : 0,
    changedToday: today?.companiesChanged ?? 0,
    newToday: today?.newCompanies ?? 0,
    earningsToday: today?.earningsShifts ?? 0,
    deepQueued,
    newTodayDeep,
    newTodayQueued,
    announcementsToday,
    watchlistCount,

    phases: AUTO_PHASE_DEFS.map((d) => {
      const st = s.autoPhases.get(d.id) ?? persistedPhases.get(d.id);
      return {
        id: d.id,
        name: d.name,
        lastRunAt: st ? new Date(st.lastRunAt).toISOString() : null,
        lastCount: st?.lastCount ?? 0,
        lastError: st?.lastError ?? null,
      };
    }),
    lastError: s.lastError ?? (today?.lastError ?? null),
  };
}

export interface ResearchDaySummary {
  dateKey: string;
  startedAt: string;
  finishedAt: string | null;
  status: string;
  companiesChecked: number;
  companiesChanged: number;
  newCompanies: number;
  earningsShifts: number;
  deepReimportsQueued: number;
  verdictChanges: number;
  firstRun: boolean;
  lastError: string | null;
  report: {
    topMovers?: MoverRec[];
    earningsShifts?: MoverRec[];
    newListings?: MoverRec[];
    verdictChanges?: MoverRec[];
    topGainers?: MoverRec[];
    topLosers?: MoverRec[];
  } | null;
}

export async function getResearchDays(limit = 10): Promise<ResearchDaySummary[]> {
  const days = await db.researchDay.findMany({
    orderBy: { dateKey: "desc" },
    take: Math.max(1, Math.min(30, limit)),
  });
  return days.map((d) => ({
    dateKey: d.dateKey,
    startedAt: d.startedAt.toISOString(),
    finishedAt: d.finishedAt?.toISOString() ?? null,
    status: d.status,
    companiesChecked: d.companiesChecked,
    companiesChanged: d.companiesChanged,
    newCompanies: d.newCompanies,
    earningsShifts: d.earningsShifts,
    deepReimportsQueued: d.deepReimportsQueued,
    verdictChanges: d.verdictChanges,
    firstRun: d.firstRun,
    lastError: d.lastError,
    report: parseJsonTolerant<ResearchDaySummary["report"]>(d.reportJson, null),
  }));
}

export interface ResearchRowLite {
  ticker: string;
  name: string;
  exchange: string;
  sector: string | null;
  depth: string;
  price: number | null;
  marketCapCr: number | null;
  pe: number | null;
  divYieldPct: number | null;
  week52PosPct: number | null;
  changePct: number | null;
  verdict: string | null;
  score: number | null;
  flags: string[];
  lastCheckedAt: string | null;
  lastChangedAt: string | null;
  prevDayPrice: number | null;

  deep: DeepSnapshot | null;
}

export interface ResearchRowsQuery {
  page?: number;
  pageSize?: number;
  search?: string;
  depth?: "deep" | "snapshot";
  sector?: string;
  changedOnly?: boolean;
  flags?: string;

  sort?: "mcap" | "changed" | "pe" | "dy" | "name" | "price" | "score" | "verdict" | "change" | "w52";
  dir?: "asc" | "desc";
}

export async function getResearchRows(q: ResearchRowsQuery): Promise<{ rows: ResearchRowLite[]; total: number; page: number; pageSize: number }> {
  const page = Math.max(1, q.page ?? 1);
  const pageSize = Math.max(1, Math.min(500, q.pageSize ?? 50));
  const where: Record<string, unknown> = {};
  if (q.search) {
    const s = q.search.trim();
    if (s) where.OR = [{ ticker: { contains: s } }, { name: { contains: s } }];
  }
  if (q.depth) where.depth = q.depth;
  if (q.sector) where.sector = q.sector;
  if (q.changedOnly) where.flagsJson = { not: null };
  if (q.flags) where.flagsJson = { contains: q.flags };

  const natural: Record<string, "asc" | "desc"> = {
    mcap: "desc", changed: "desc", pe: "asc", dy: "desc", name: "asc",
    price: "desc", score: "desc", verdict: "asc", change: "desc", w52: "desc",
  };
  const key = q.sort ?? "mcap";
  const dir = q.dir ?? natural[key] ?? "desc";
  const colOf: Record<string, string> = {
    mcap: "marketCapCr", changed: "lastChangedAt", pe: "pe", dy: "divYieldPct", name: "ticker",
    price: "price", score: "score", verdict: "verdict", change: "changePct", w52: "week52PosPct",
  };
  const col = colOf[key] ?? "marketCapCr";
  const nullsLast = col !== "ticker" && col !== "verdict" && col !== "lastChangedAt";
  const orderBy: Record<string, unknown> = nullsLast
    ? { [col]: { sort: dir, nulls: "last" } }
    : { [col]: dir };

  const [total, rows] = await Promise.all([
    db.researchResult.count({ where }),
    db.researchResult.findMany({ where, orderBy, skip: (page - 1) * pageSize, take: pageSize }),
  ]);
  return {
    rows: rows.map((r) => ({
      ticker: r.ticker,
      name: r.name,
      exchange: r.exchange,
      sector: r.sector,
      depth: r.depth,
      price: r.price,
      marketCapCr: r.marketCapCr,
      pe: r.pe,
      divYieldPct: r.divYieldPct,
      week52PosPct: r.week52PosPct,
      changePct: r.changePct,
      verdict: r.verdict,
      score: r.score,
      flags: parseJsonTolerant<string[]>(r.flagsJson, []),
      lastCheckedAt: r.lastCheckedAt?.toISOString() ?? null,
      lastChangedAt: r.lastChangedAt?.toISOString() ?? null,
      prevDayPrice: r.prevDayPrice,
      deep: parseDeepSnapshot(r.deepJson),
    })),
    total,
    page,
    pageSize,
  };
}

export async function getResearchSectors(): Promise<string[]> {
  const rows = await db.researchResult.findMany({
    where: { sector: { not: null } },
    distinct: ["sector"],
    select: { sector: true },
    orderBy: { sector: "asc" },
  });
  return rows.map((r) => r.sector as string);
}

export async function getResearchCompany(ticker: string): Promise<(ResearchRowLite & { lastDeepImportAt: string | null; needsDeepRefresh: boolean }) | null> {
  const t = ticker.trim().toUpperCase();
  const r = await db.researchResult.findUnique({ where: { ticker: t } });
  if (!r) return null;
  return {
    ticker: r.ticker,
    name: r.name,
    exchange: r.exchange,
    sector: r.sector,
    depth: r.depth,
    price: r.price,
    marketCapCr: r.marketCapCr,
    pe: r.pe,
    divYieldPct: r.divYieldPct,
    week52PosPct: r.week52PosPct,
    changePct: r.changePct,
    verdict: r.verdict,
    score: r.score,
    flags: parseJsonTolerant<string[]>(r.flagsJson, []),
    lastCheckedAt: r.lastCheckedAt?.toISOString() ?? null,
    lastChangedAt: r.lastChangedAt?.toISOString() ?? null,
    prevDayPrice: r.prevDayPrice,
    deep: parseDeepSnapshot(r.deepJson),
    lastDeepImportAt: r.lastDeepImportAt?.toISOString() ?? null,
    needsDeepRefresh: r.needsDeepRefresh,
  };
}

export async function syncDeepVerdicts(tickers?: string[]): Promise<void> {
  try {
    const deepRows = await getScreenerRows();
    const byTicker = new Map(deepRows.map((r) => [r.ticker, r]));
    const list = tickers ?? [...byTicker.keys()];
    for (const t of list) {
      const r = byTicker.get(t);
      if (!r) continue;
      const snapshot = buildDeepSnapshot(r);
      await db.researchResult
        .updateMany({
          where: { ticker: t },
          data: {
            depth: "deep",
            verdict: r.classification ?? "Engine company — verdict computing",
            score: r.longTermScore ?? null,
            deepJson: JSON.stringify(snapshot),
            deepComputedAt: new Date(),
            needsDeepRefresh: false,
            status: "ok",
            lastDeepImportAt: new Date(),
          },
        })
        .catch(() => {});
    }
  } catch (e) {
    console.error("[daily-research] deep verdict sync failed:", (e as Error).message);
  }
}

export async function parkResearchRow(ticker: string, reason: string): Promise<void> {
  try {
    await db.researchResult.updateMany({
      where: { ticker, status: { not: "parked" } },
      data: {
        status: "parked",
        needsDeepRefresh: false,
        verdict: `Deep research unavailable — ${reason} (snapshot metrics below)`,
      },
    });
  } catch (e) {
    console.error("[daily-research] park row failed:", (e as Error).message);
  }
}

export async function getDeepRefreshQueue(): Promise<string[]> {
  const rows = await db.researchResult.findMany({
    where: { needsDeepRefresh: true, status: { not: "parked" } },
    select: { ticker: true },
  });
  return rows.map((r) => r.ticker);
}
