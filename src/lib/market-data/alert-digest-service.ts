import { db } from "@/lib/db";
import { istDateKey } from "@/lib/engine/order-tracking";
import { autoFetchEnabled } from "@/lib/auto-fetch-control";
import { bootGraceRemainingMs, bootDeferNote, BOOT_STAGGER_MS } from "@/lib/boot-grace";
import { buildMonthlyPredictionReview, isMonthlyReviewDay } from "./monthly-review";
import {
  buildDailyDigest,
  type DailyDigest,
  type DigestAlertEventRow,
  type DigestCounts,
  type DigestExitSignalRow,
  type DigestPriceSnapshotRow,
  type PreviousDigestSummary,
} from "@/lib/engine/alert-digest";

const SCHED_TICK_MS = 15 * 60_000;

const DIGEST_FALLBACK_IST_MINUTES = 21 * 60 + 15;
const IST_OFFSET_MS = 5.5 * 3600_000;

const FIRST_DIGEST_ALERT_WINDOW_MS = 2 * 86_400_000;

const MAX_ALERT_ROWS = 80;

interface DigestServiceState {
  running: boolean;
  inFlight: Promise<DailyDigest> | null;
  timerArmed: boolean;
  timer: ReturnType<typeof setTimeout> | null;
  nextRunAt: number | null;

  bootDeferLogged?: boolean;
}

const g = globalThis as unknown as { __alertDigest?: DigestServiceState };
const state: DigestServiceState = (g.__alertDigest ??= {
  running: false,
  inFlight: null,
  timerArmed: false,
  timer: null,
  nextRunAt: null,
});

function istMinutes(ms: number): number {
  const d = new Date(ms + IST_OFFSET_MS);
  return d.getUTCHours() * 60 + d.getUTCMinutes();
}

async function gatherExitSignalRows(): Promise<DigestExitSignalRow[]> {
  const { GET } = await import("@/app/api/exit-signals/route");
  const res = await GET();
  const data = (await res.json()) as {
    items?: Array<{
      ticker: string;
      name: string;
      signal: DigestExitSignalRow["signal"];
      reasons?: string[];
      plainEnglish?: string;
    }>;
    error?: string;
  };
  if (!res.ok) {
    throw new Error(`exit-signals assembly failed: ${data?.error ?? res.status}`);
  }
  return (data.items ?? []).map((it) => ({
    ticker: it.ticker,
    name: it.name,
    signal: it.signal,
    reason: (it.reasons && it.reasons.length > 0 ? it.reasons[0] : it.plainEnglish) ?? "",
  }));
}

async function loadPreviousSummary(todayKey: string): Promise<PreviousDigestSummary | null> {
  let row: { summaryJson: string } | null = null;
  try {
    row = await db.dailyDigest.findFirst({
      where: { digestDate: { lt: todayKey } },
      orderBy: { digestDate: "desc" },
      select: { summaryJson: true },
    });
  } catch {
    return null;
  }
  if (!row) return null;
  try {
    const parsed = JSON.parse(row.summaryJson) as DailyDigest | null;
    if (parsed == null || typeof parsed !== "object") return null;
    const c = parsed.summary?.counts;
    const isNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
    if (
      !parsed.summary ||
      typeof parsed.summary.date !== "string" ||
      !c ||
      !isNum(c.exitReview) ||
      !isNum(c.reviewSoon) ||
      !isNum(c.hold) ||
      !isNum(c.holdAndAccumulate) ||
      !isNum(c.urgentAlerts) ||
      !isNum(c.watchAlerts)
    ) {
      return null;
    }
    return { date: parsed.summary.date, counts: c as DigestCounts };
  } catch {
    return null;
  }
}

async function gatherNewAlerts(prevDate: string | null): Promise<DigestAlertEventRow[]> {
  const sinceKey = prevDate ?? istDateKey(Date.now() - FIRST_DIGEST_ALERT_WINDOW_MS);
  const rows = await db.alertEvent.findMany({
    where: { dateKey: { gt: sinceKey } },
    orderBy: [{ dateKey: "desc" }, { createdAt: "desc" }],
    take: MAX_ALERT_ROWS,
  });
  return rows.map((r) => ({
    type: r.key,
    ticker: r.ticker,
    title: r.title,
    severity:
      r.severity === "URGENT" || r.severity === "WATCH" ? r.severity : ("INFO" as const),
  }));
}

async function gatherWatchlistMoves(): Promise<DigestPriceSnapshotRow[]> {
  const watch = await db.watchlistItem.findMany({
    where: { kind: "STOCK" },
    select: { ticker: true },
  });
  if (watch.length === 0) return [];
  const research = await db.researchResult.findMany({
    where: { ticker: { in: watch.map((w) => w.ticker) } },
    select: { ticker: true, changePct: true },
  });
  return research.map((r) => ({ ticker: r.ticker, changePct: r.changePct ?? null }));
}

export function generateDailyDigest(reason: string): Promise<DailyDigest> {
  if (state.inFlight) return state.inFlight;
  state.running = true;
  state.inFlight = (async (): Promise<DailyDigest> => {
    const dateKey = istDateKey(Date.now());

    const previous = await loadPreviousSummary(dateKey);
    const [exitSignalRows, alertRows, snapshotRows] = await Promise.all([
      gatherExitSignalRows(),
      gatherNewAlerts(previous?.date ?? null),
      gatherWatchlistMoves(),
    ]);

    const digest = buildDailyDigest({
      date: dateKey,
      exitSignals: exitSignalRows,
      alertEvents: alertRows,
      priceSnapshots: snapshotRows,
      previous,
    });

    const monthlyReview: { generatedAt: string; lines: string[]; note: string } | null = isMonthlyReviewDay(dateKey)
      ? await buildMonthlyPredictionReview().catch((e: unknown) => ({
          generatedAt: new Date().toISOString(),
          lines: [`monthly prediction review unavailable: ${e instanceof Error ? e.message.slice(0, 80) : "read failure"}`],
          note: "degraded — the digest still goes out",
        }))
      : null;

    const summaryJson = JSON.stringify({
      ...digest,
      ...(monthlyReview !== null ? { monthlyReview } : {}),
      generatedAt: new Date().toISOString(),
      generatedBy: reason,
    });
    await db.dailyDigest.upsert({
      where: { digestDate: dateKey },
      update: { summaryJson },
      create: { digestDate: dateKey, summaryJson },
    });

    console.log(
      `[alert-digest] ${dateKey} (${reason}): ${digest.headline.exitReview} EXIT REVIEW · ${digest.headline.reviewSoon} REVIEW SOON · ` +
        `${digest.headline.hold} HOLD · ${digest.headline.holdAndAccumulate} HOLD & ACC · ${digest.headline.newAlerts} new alerts · ` +
        `${digest.headline.bigMovers} big movers${previous ? ` (vs ${previous.date})` : " (first digest)"}`,
    );
    return digest;
  })().finally(() => {
    state.running = false;
    state.inFlight = null;
  });
  return state.inFlight;
}

export async function getStoredDigest(
  dateKey?: string,
): Promise<{ digest: DailyDigest & { generatedAt?: string; generatedBy?: string }; createdAt: string } | null> {
  const key = dateKey ?? istDateKey(Date.now());
  const row = await db.dailyDigest.findUnique({ where: { digestDate: key } });
  if (!row) return null;
  try {
    const digest = JSON.parse(row.summaryJson) as DailyDigest & {
      generatedAt?: string;
      generatedBy?: string;
    };
    if (digest == null || typeof digest !== "object" || digest.date !== key) {
      return null;
    }
    return { digest, createdAt: row.createdAt.toISOString() };
  } catch {
    return null;
  }
}

export async function digestAutoTick(): Promise<{ ran: boolean; note: string }> {
  try {
    if (!state.timerArmed) return { ran: false, note: "not armed" };
    if (!(await autoFetchEnabled())) return { ran: false, note: "auto-fetch master switch off" };

    const graceLeft = bootGraceRemainingMs(BOOT_STAGGER_MS.alertDigest);
    if (graceLeft > 0) {
      if (!state.bootDeferLogged) {
        state.bootDeferLogged = true;
        bootDeferNote("alert digest engine", graceLeft);
      }
      return { ran: false, note: "boot-stagger grace window" };
    }

    const now = Date.now();
    const dateKey = istDateKey(now);
    const existing = await db.dailyDigest.findUnique({
      where: { digestDate: dateKey },
      select: { digestDate: true },
    });
    if (existing) return { ran: false, note: "today's digest already stored" };

    if (await digestDueNow(now, dateKey)) {
      await generateDailyDigest("scheduled");
      return { ran: true, note: "digest generated" };
    }
    return { ran: false, note: "not due yet (waiting for the 18:45 IST master pass)" };
  } catch (err) {
    console.error("[alert-digest] auto tick failed (re-arming anyway):", (err as Error).message);
    return { ran: false, note: `error: ${(err as Error).message.slice(0, 120)}` };
  } finally {
    if (state.timerArmed) scheduleNext(SCHED_TICK_MS);
  }
}

async function digestDueNow(now: number, dateKey: string): Promise<boolean> {
  try {
    const day = await db.researchDay.findUnique({
      where: { dateKey },
      select: { status: true },
    });
    if (day?.status === "done") return true;
  } catch {
  }
  return istMinutes(now) >= DIGEST_FALLBACK_IST_MINUTES;
}

function scheduleNext(ms: number): void {
  if (state.timer != null) return;
  state.nextRunAt = Date.now() + ms;
  state.timer = setTimeout(() => {
    state.timer = null;
    void digestAutoTick();
  }, ms);
}

export function ensureAlertDigestScheduler(): void {
  state.timerArmed = true;
  if (state.timer != null) return;
  scheduleNext(90_000);
}

export function isDigestRunning(): boolean {
  return state.running === true;
}
