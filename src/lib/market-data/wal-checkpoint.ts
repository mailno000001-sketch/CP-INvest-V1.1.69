import { db } from "@/lib/db";

interface WalCheckpointResult {
  ok: boolean;

  busy: number | null;
  logPages: number | null;
  checkpointedPages: number | null;
  note: string;
}

let running = false;

export async function runWalCheckpoint(): Promise<WalCheckpointResult> {
  if (running) {
    return { ok: false, busy: null, logPages: null, checkpointedPages: null, note: "a checkpoint is already running — skipped" };
  }
  running = true;
  try {

    const rows = (await db.$queryRawUnsafe("PRAGMA wal_checkpoint(TRUNCATE)")) as Array<Record<string, unknown>>;
    const first = rows?.[0];
    const busy = typeof first?.busy === "number" ? (first.busy as number) : null;
    const logPages = typeof first?.log === "number" ? (first.log as number) : null;
    const checkpointedPages = typeof first?.checkpointed === "number" ? (first.checkpointed as number) : null;
    const ok = busy === 0;
    return {
      ok,
      busy,
      logPages,
      checkpointedPages,
      note: ok
        ? `WAL checkpointed (${checkpointedPages ?? 0} pages folded, sidecar truncated)`
        : "the database was busy (a reader held the lock) — the WAL stays as-is and the next pass folds it",
    };
  } catch (err) {
    return {
      ok: false,
      busy: null,
      logPages: null,
      checkpointedPages: null,
      note: `checkpoint failed (non-fatal): ${err instanceof Error ? err.message.slice(0, 160) : String(err)}`,
    };
  } finally {
    running = false;
  }
}

const DAILY_DUE_MINUTES = 2 * 60 + 30;

const SCHED_TICK_MS = 45 * 60 * 1000;

const FIRST_TICK_DELAY_MS = 3 * 60 * 1000;

interface WalCheckpointState {
  timer: ReturnType<typeof setTimeout> | null;
  nextRunAt: number;
  timerArmed: boolean;
  lastRunDateKey: string | null;
  lastResult: WalCheckpointResult | null;
}
const G = globalThis as typeof globalThis & { __walCheckpointState?: WalCheckpointState };
const state: WalCheckpointState = (G.__walCheckpointState ??= {
  timer: null,
  nextRunAt: 0,
  timerArmed: false,
  lastRunDateKey: null,
  lastResult: null,
});

function istDateKey(ms: number): string {
  return new Date(ms + 5.5 * 3_600_000).toISOString().slice(0, 10);
}

function istMinutesOfDay(ms: number): number {
  const d = new Date(ms + 5.5 * 3_600_000);
  return d.getUTCHours() * 60 + d.getUTCMinutes();
}

async function walCheckpointSchedTick(): Promise<void> {
  try {
    const now = Date.now();
    const todayKey = istDateKey(now);
    if (state.lastRunDateKey === todayKey) return;
    if (istMinutesOfDay(now) < DAILY_DUE_MINUTES) return;
    const result = await runWalCheckpoint();
    state.lastRunDateKey = todayKey;
    state.lastResult = result;
    console.log(`[wal-checkpoint] daily ${DAILY_DUE_LABEL} IST pass: ${result.note}`);
  } catch (err) {
    console.warn("[wal-checkpoint] tick failed (non-fatal):", err instanceof Error ? err.message.slice(0, 120) : err);
  } finally {

    if (state.timerArmed) armTimer(SCHED_TICK_MS);
  }
}

function armTimer(delayMs: number): void {
  if (state.timer) clearTimeout(state.timer);
  state.nextRunAt = Date.now() + delayMs;
  state.timer = setTimeout(() => void walCheckpointSchedTick(), delayMs);
  state.timerArmed = true;
}

const DAILY_DUE_LABEL = `${Math.floor(DAILY_DUE_MINUTES / 60)}:${String(DAILY_DUE_MINUTES % 60).padStart(2, "0")}`;

export function ensureWalCheckpointScheduler(): void {
  if (state.timerArmed) return;
  console.log(
    `[wal-checkpoint] scheduler armed (${DAILY_DUE_LABEL} IST + catch-up heartbeats every ${SCHED_TICK_MS / 60_000} min · local pragma, not fetch-gated)`,
  );
  state.nextRunAt = Date.now() + FIRST_TICK_DELAY_MS;
  state.timer = setTimeout(() => void walCheckpointSchedTick(), FIRST_TICK_DELAY_MS);
  state.timerArmed = true;
}

export function walCheckpointStatus(): { armed: boolean; nextRunAt: number | null; lastRunDateKey: string | null; lastResult: WalCheckpointResult | null } {
  return {
    armed: state.timerArmed,
    nextRunAt: state.timerArmed ? state.nextRunAt : null,
    lastRunDateKey: state.lastRunDateKey,
    lastResult: state.lastResult,
  };
}
