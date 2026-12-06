import { db } from "@/lib/db";
import { autoFetchEnabled, continuousSweepCoordinatorAlive } from "@/lib/auto-fetch-control";
import { bootGraceRemainingMs, bootDeferNote, BOOT_STAGGER_MS } from "@/lib/boot-grace";

const USER_LIST_TICK_MS = 2 * 3600_000;

export const MAX_REFRESHES_PER_PASS = 10_000;

export const PER_TICKER_REFRESH_MS = 24 * 3600_000;

const REFRESH_GAP_MS = 2_000;

const MIN_PASS_INTERVAL_MS = 15 * 60_000;

export function __resetUserListResearchStateForTests(): void {
  const g = ulrGlobal();
  g.lastPassAtMs = null;
  g.sweepInFlight = null;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

interface UlrGlobalState {
  autoTimer: ReturnType<typeof setTimeout> | null;
  autoArmed: boolean;
  sweepInFlight: Promise<UserListSweepResult> | null;
  lastPassAtMs: number | null;
  nextRunAtMs: number | null;

  bootDeferLogged?: boolean;
}
const ULR_GLOBAL = globalThis as typeof globalThis & { __ccUserListResearch?: UlrGlobalState };

function ulrGlobal(): UlrGlobalState {
  return (ULR_GLOBAL.__ccUserListResearch ??= {
    autoTimer: null,
    autoArmed: false,
    sweepInFlight: null,
    lastPassAtMs: null,
    nextRunAtMs: null,
  });
}

export interface UserListSweepResult {
  ok: boolean;
  error: string | null;

  tickers: number;

  refreshed: number;

  alreadyFresh: number;

  remaining: number;

  refreshes: Array<{ ticker: string; mode: string; degraded: string | null }>;
  startedAt: string;
  finishedAt: string;
}

export async function collectUserListTickers(): Promise<string[]> {
  const [holdingRows, watchRows] = await Promise.all([
    db.holding.findMany({ select: { company: { select: { ticker: true } } } }),
    db.watchlistItem.findMany({ where: { kind: "STOCK" }, select: { ticker: true } }),
  ]);
  const set = new Set<string>();
  for (const h of holdingRows) if (h.company?.ticker) set.add(h.company.ticker);
  for (const w of watchRows) if (w.ticker) set.add(w.ticker);
  return [...set].sort();
}

export async function countUserListResearchPending(): Promise<number> {
  const tickers = await collectUserListTickers();
  if (tickers.length === 0) return 0;
  const rows = await db.deepResearchRow.findMany({
    where: { ticker: { in: tickers } },
    select: { ticker: true, refreshedAt: true },
  });
  const cutoff = Date.now() - PER_TICKER_REFRESH_MS;
  const fresh = new Set(rows.filter((r) => r.refreshedAt.getTime() > cutoff).map((r) => r.ticker));
  return tickers.filter((t) => !fresh.has(t)).length;
}

export function sweepUserListResearch(opts?: {
  force?: boolean;

  gapMs?: number;
}): Promise<UserListSweepResult> {
  const g = ulrGlobal();
  if (g.sweepInFlight) return g.sweepInFlight;
  if (!opts?.force && g.lastPassAtMs != null && Date.now() - g.lastPassAtMs < MIN_PASS_INTERVAL_MS) {

    return Promise.resolve({
      ok: true,
      error: null,
      tickers: 0,
      refreshed: 0,
      alreadyFresh: 0,
      remaining: 0,
      refreshes: [],
      startedAt: new Date(g.lastPassAtMs).toISOString(),
      finishedAt: new Date().toISOString(),
    });
  }
  g.sweepInFlight = (async (): Promise<UserListSweepResult> => {
    const startedAt = new Date();
    let tickers: string[] = [];
    try {
      tickers = await collectUserListTickers();
    } catch (e) {
      const res: UserListSweepResult = {
        ok: false,
        error: (e as Error).message?.slice(0, 160) ?? "ticker collection failed",
        tickers: 0,
        refreshed: 0,
        alreadyFresh: 0,
        remaining: 0,
        refreshes: [],
        startedAt: startedAt.toISOString(),
        finishedAt: new Date().toISOString(),
      };
      ulrGlobal().lastPassAtMs = Date.now();
      return res;
    }
    if (tickers.length === 0) {
      const res: UserListSweepResult = {
        ok: true,
        error: null,
        tickers: 0,
        refreshed: 0,
        alreadyFresh: 0,
        remaining: 0,
        refreshes: [],
        startedAt: startedAt.toISOString(),
        finishedAt: new Date().toISOString(),
      };
      ulrGlobal().lastPassAtMs = Date.now();
      return res;
    }

    const cutoff = Date.now() - PER_TICKER_REFRESH_MS;
    let fresh = new Set<string>();
    try {
      const rows = await db.deepResearchRow.findMany({
        where: { ticker: { in: tickers } },
        select: { ticker: true, refreshedAt: true },
      });
      fresh = new Set(rows.filter((r) => r.refreshedAt.getTime() > cutoff).map((r) => r.ticker));
    } catch {
    }
    const due = tickers.filter((t) => !fresh.has(t));
    const alreadyFresh = tickers.length - due.length;
    const batch = due.slice(0, MAX_REFRESHES_PER_PASS);
    const remaining = due.length - batch.length;

    const refreshes: Array<{ ticker: string; mode: string; degraded: string | null }> = [];
    const { getDeepResearch } = await import("@/lib/market-data/ai-deep-research");
    const gap = Math.max(0, opts?.gapMs ?? REFRESH_GAP_MS);
    for (let i = 0; i < batch.length; i++) {
      const ticker = batch[i];
      if (i > 0) await sleep(gap);
      try {
        const research = await getDeepResearch(ticker);
        refreshes.push({
          ticker,
          mode: research.refresh?.mode ?? "unknown",
          degraded: research.degraded ?? null,
        });
      } catch (e) {
        refreshes.push({
          ticker,
          mode: "error",
          degraded: (e as Error).message?.slice(0, 160) ?? "refresh failed",
        });
      }
    }

    ulrGlobal().lastPassAtMs = Date.now();
    const refreshed = refreshes.length;
    if (refreshed > 0 || remaining > 0) {
      console.log(
        `[user-list-research] pass: ${tickers.length} tickers · ${refreshed} refreshed · ${alreadyFresh} already fresh · ${remaining} remaining for later passes`,
      );
    } else if (tickers.length > 0) {
      console.log(`[user-list-research] pass: ${tickers.length} tickers all fresh — zero tokens spent`);
    }
    return {
      ok: true,
      error: null,
      tickers: tickers.length,
      refreshed,
      alreadyFresh,
      remaining,
      refreshes,
      startedAt: startedAt.toISOString(),
      finishedAt: new Date().toISOString(),
    };
  })().finally(() => {
    ulrGlobal().sweepInFlight = null;
  });
  return g.sweepInFlight as Promise<UserListSweepResult>;
}

export async function userListAutoTick(): Promise<void> {
  try {
    if (!ulrGlobal().autoArmed) return;
    if (!(await autoFetchEnabled())) return;

    if (continuousSweepCoordinatorAlive()) return;

    const graceLeft = bootGraceRemainingMs(BOOT_STAGGER_MS.userListResearch);
    if (graceLeft > 0) {
      if (!ulrGlobal().bootDeferLogged) {
        ulrGlobal().bootDeferLogged = true;
        bootDeferNote("user-list research", graceLeft);
      }
      return;
    }
    await sweepUserListResearch();
  } catch (err) {
    console.error("[user-list-research] auto tick failed (re-arming anyway):", (err as Error).message);
  } finally {
    if (ulrGlobal().autoArmed) autoSchedule(USER_LIST_TICK_MS);
  }
}

const autoTick = userListAutoTick;

function autoSchedule(ms: number): void {
  const g = ulrGlobal();
  if (g.autoTimer != null) return;
  g.nextRunAtMs = Date.now() + ms;
  g.autoTimer = setTimeout(() => {
    ulrGlobal().autoTimer = null;
    void autoTick();
  }, ms);
}

export interface UserListResearchSchedule {
  armed: boolean;
  intervalHours: number;
  maxRefreshesPerPass: number;
  perTickerRefreshHours: number;
  nextRunAt: string | null;
  lastPassAt: string | null;
  pending: number;
}

export function ensureUserListResearchScheduler(): void {
  const g = ulrGlobal();
  g.autoArmed = true;
  if (g.autoTimer != null) return;
  autoSchedule(2_000);
}

export async function getUserListResearchSchedule(): Promise<UserListResearchSchedule> {
  let pending = 0;
  try {
    pending = await countUserListResearchPending();
  } catch {
  }
  return {
    armed: ulrGlobal().autoArmed,
    intervalHours: USER_LIST_TICK_MS / 3600_000,
    maxRefreshesPerPass: MAX_REFRESHES_PER_PASS,
    perTickerRefreshHours: PER_TICKER_REFRESH_MS / 3600_000,
    nextRunAt: ulrGlobal().autoArmed && ulrGlobal().nextRunAtMs != null ? new Date(ulrGlobal().nextRunAtMs as number).toISOString() : null,
    lastPassAt: ulrGlobal().lastPassAtMs != null ? new Date(ulrGlobal().lastPassAtMs as number).toISOString() : null,
    pending,
  };
}
