import { db } from "@/lib/db";
import { bootDeferNote, bootGraceRemainingMs, BOOT_STAGGER_MS } from "@/lib/boot-grace";
import { istDateKey } from "@/lib/market-data/market-indicators";
import { isoWeekKey } from "@/lib/engine/peer-benchmark-history";

const SCHED_TICK_MS = 30 * 60_000;
const FIRST_TICK_DELAY_MS = 2 * 60_000;
const IST_OFFSET_MS = 5.5 * 3600_000;

const WEEKLY_DUE_MINUTES = 20 * 60 + 30;

const WRITE_CHUNK = 500;

const TX_TIMEOUT_MS = 30_000;
const DATE_KEY_RE = /^\d{4}-\d{2}-\d{2}$/;

export const PIT_COMPLETED_WEEK_SETTING = "pitUniverse.completedWeek";

export interface PitFreezeReport {
  asOfKey: string;
  rowsWritten: number;
  withConsensus: number;
}

interface PitFreezeState {
  running: boolean;
  inFlight: Promise<PitFreezeReport> | null;
  timerArmed: boolean;
  timer: ReturnType<typeof setTimeout> | null;
  nextRunAt: number | null;

  bootDeferLogged?: boolean;
}

const g = globalThis as unknown as { __pitFreeze?: PitFreezeState };
const state: PitFreezeState = (g.__pitFreeze ??= {
  running: false,
  inFlight: null,
  timerArmed: false,
  timer: null,
  nextRunAt: null,
});

function finiteOrNull(v: number | null): number | null {
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}

function consensusToInt(v: number | null | undefined): number | null {
  if (v == null || !Number.isFinite(v)) return null;
  return Math.round(v);
}

export function istMinutesSinceWeekStart(now: Date = new Date()): number {
  const ist = new Date(now.getTime() + IST_OFFSET_MS);
  const isoWeekday = (ist.getUTCDay() + 6) % 7 + 1;
  return (isoWeekday - 1) * 1440 + ist.getUTCHours() * 60 + ist.getUTCMinutes();
}

export function isPitFreezeDue(now: Date = new Date()): boolean {
  return istMinutesSinceWeekStart(now) >= WEEKLY_DUE_MINUTES;
}

export async function getPitCompletedWeek(): Promise<string | null> {
  const row = await db.appSetting.findUnique({ where: { key: PIT_COMPLETED_WEEK_SETTING } });
  return row?.value ?? null;
}

async function setCompletedWeek(weekKey: string): Promise<void> {
  await db.appSetting.upsert({
    where: { key: PIT_COMPLETED_WEEK_SETTING },
    create: { key: PIT_COMPLETED_WEEK_SETTING, value: weekKey },
    update: { value: weekKey },
  });
}

export function freezePitUniverse(asOfKey?: string): Promise<PitFreezeReport> {

  const key = asOfKey ?? istDateKey(new Date());
  if (!DATE_KEY_RE.test(key)) {
    const err = new Error(`pit-freeze: asOfKey must be an IST dateKey "YYYY-MM-DD" (got ${JSON.stringify(key)})`);
    console.error("[pit-freeze] universe freeze refused:", err.message);
    return Promise.reject(err);
  }
  if (state.inFlight) return state.inFlight;
  state.running = true;
  state.inFlight = (async (): Promise<PitFreezeReport> => {
    try {
      const ranAt = new Date().toISOString();

      const companies = await db.company.findMany({
        select: { ticker: true, name: true, sector: true, price: true, marketCapCr: true },
        orderBy: { ticker: "asc" },
      });

      const snaps = await db.scoreSnapshotRow.findMany({
        where: { dateKey: { lte: key } },
        select: { ticker: true, mastersConsensus: true },
        orderBy: { dateKey: "asc" },
      });
      const consensusByTicker = new Map<string, number | null>();
      for (const s of snaps) consensusByTicker.set(s.ticker, s.mastersConsensus);

      const rows = companies.map((c) => ({
        asOfKey: key,
        ticker: c.ticker,
        companyName: c.name,
        sector: c.sector,
        listed: true,
        price: finiteOrNull(c.price),
        marketCapCr: finiteOrNull(c.marketCapCr),
        consensus: consensusToInt(consensusByTicker.get(c.ticker)),
      }));
      const withConsensus = rows.filter((r) => r.consensus != null).length;

      let written = 0;
      for (let i = 0; i < rows.length; i += WRITE_CHUNK) {
        const chunk = rows.slice(i, i + WRITE_CHUNK);
        await db.$transaction(
          async (tx) => {
            for (const r of chunk) {
              await tx.pITUniverseRow.upsert({
                where: { asOfKey_ticker: { asOfKey: r.asOfKey, ticker: r.ticker } },
                create: r,
                update: {
                  companyName: r.companyName,
                  sector: r.sector,
                  listed: r.listed,
                  price: r.price,
                  marketCapCr: r.marketCapCr,
                  consensus: r.consensus,
                },
              });
            }
          },
          { timeout: TX_TIMEOUT_MS },
        );
        written += chunk.length;
      }

      const report: PitFreezeReport = { asOfKey: key, rowsWritten: written, withConsensus };
      console.log(
        `[pit-freeze] universe freeze: asOf ${key} — ${written} companies frozen · ${withConsensus} with consensus · ${snaps.length} snapshots consulted · ${ranAt}`,
      );
      return report;
    } catch (err: unknown) {
      console.error("[pit-freeze] universe freeze failed:", (err as Error)?.message ?? err);
      throw err;
    } finally {
      state.running = false;
      state.inFlight = null;
    }
  })();
  return state.inFlight;
}

export async function pitFreezeSchedTick(now: Date = new Date()): Promise<void> {
  try {

    const graceLeft = bootGraceRemainingMs(BOOT_STAGGER_MS.peerBenchmark);
    if (graceLeft > 0) {
      if (!state.bootDeferLogged) {
        state.bootDeferLogged = true;
        bootDeferNote("pit-freeze weekly universe freeze", graceLeft);
      }
      state.nextRunAt = Date.now() + graceLeft;
      return;
    }
    const weekKey = isoWeekKey(now);
    const completed = await getPitCompletedWeek();
    if (completed !== weekKey && isPitFreezeDue(now)) {
      const report = await freezePitUniverse();

      if (report.rowsWritten > 0) await setCompletedWeek(weekKey);
    }
  } catch (err: unknown) {
    console.error("[pit-freeze] scheduler tick error:", (err as Error)?.message ?? err);
  } finally {

    if (state.timerArmed) armTimer(SCHED_TICK_MS);
  }
}

function armTimer(delayMs: number): void {
  if (state.timer) clearTimeout(state.timer);
  state.nextRunAt = Date.now() + delayMs;
  state.timer = setTimeout(() => void pitFreezeSchedTick(), delayMs);
  state.timerArmed = true;
}

const WEEKLY_DUE_LABEL = `${Math.floor(WEEKLY_DUE_MINUTES / 60)}:${String(WEEKLY_DUE_MINUTES % 60).padStart(2, "0")}`;

export function ensurePitFreezeScheduler(): void {
  if (state.timerArmed) return;
  console.log(
    `[pit-freeze] weekly universe-freeze scheduler armed (Monday ${WEEKLY_DUE_LABEL} IST + catch-up heartbeats every ${SCHED_TICK_MS / 60_000} min · local compute, not fetch-gated)`,
  );
  setTimeout(() => void pitFreezeSchedTick(), FIRST_TICK_DELAY_MS);
  state.timerArmed = true;
}

export function isPitFreezeRunning(): boolean {
  return state.running;
}
