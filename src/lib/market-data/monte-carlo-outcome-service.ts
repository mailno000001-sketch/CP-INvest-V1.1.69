import { db } from "@/lib/db";
import { bootDeferNote, bootGraceRemainingMs, BOOT_STAGGER_MS } from "@/lib/boot-grace";
import { istDateKey } from "@/lib/market-data/market-indicators";
import { buildStockInput } from "@/lib/prediction-inputs";
import { predictForward } from "@/lib/engine/forward-prediction";
import { simulateForwardPaths } from "@/lib/engine/monte-carlo-bands";

import { getActiveGoalProfile } from "@/lib/goal-service";
import { requiredCagrLumpsum } from "@/lib/engine/goal-math";
import { errBrief } from "./problem-log";

const SCHED_TICK_MS = 30 * 60_000;
const FIRST_TICK_DELAY_MS = 2 * 60_000;
const IST_OFFSET_MS = 5.5 * 3600_000;

const DAILY_DUE_MINUTES = 21 * 60 + 30;

const MAX_TICKERS_PER_PASS = 300;

export const MC_OUTCOME_COMPLETED_DATE_SETTING = "monteCarloOutcome.completedDate";

export const MONTE_CARLO_METHOD = "student-t";

const DATE_KEY_RE = /^\d{4}-\d{2}-\d{2}$/;

export interface MonteCarloOutcomeReport {
  asOfKey: string;

  scopeTickers: number;
  rowsWritten: number;

  abstained: number;
  errors: number;

  capped: boolean;
}

interface McOutcomeState {
  running: boolean;
  inFlight: Promise<MonteCarloOutcomeReport> | null;
  timerArmed: boolean;
  timer: ReturnType<typeof setTimeout> | null;
  nextRunAt: number | null;

  bootDeferLogged?: boolean;
}

const g = globalThis as unknown as { __mcOutcome?: McOutcomeState };
const state: McOutcomeState = (g.__mcOutcome ??= {
  running: false,
  inFlight: null,
  timerArmed: false,
  timer: null,
  nextRunAt: null,
});

export function probTotalReturnAtOrAbove(opts: {
  driftAnnualPct: number;
  volAnnualPct: number;
  seed: number;
  paths: number;
  thresholdPct: number;

  months?: number;

  dof?: number;
}): number | null {
  const t = 1 + opts.thresholdPct / 100;
  if (!(t > 0)) return null;
  const shiftedDrift = (100 + opts.driftAnnualPct) / t - 100;
  const mc = simulateForwardPaths({
    driftAnnualPct: shiftedDrift,
    volAnnualPct: opts.volAnnualPct,
    months: opts.months ?? 12,
    paths: opts.paths,
    dof: opts.dof ?? 5,
    jumps: null,
    seed: opts.seed,
  });
  if (mc === null) return null;
  return (1 - mc.pLoss) * 100;
}

async function goalRequiredPacePct(): Promise<number | null> {
  try {
    const profile = await getActiveGoalProfile();
    if (!profile) return null;
    const pace = requiredCagrLumpsum(profile.targetCorpus, profile.startCapital, profile.horizonYears);
    return pace !== null && Number.isFinite(pace) && pace > 0 ? pace : null;
  } catch {
    return null;
  }
}

export async function collectMonteCarloOutcomeScope(): Promise<{
  watchTickers: string[];
  holdingTickers: string[];
  researchedTickers: string[];
}> {
  let scopeErrors = 0;
  const [watchRows, holdingRows, researchRows] = await Promise.all([
    db.watchlistItem
      .findMany({ where: { kind: "STOCK" }, select: { ticker: true }, orderBy: { addedAt: "asc" } })
      .catch(() => {
        scopeErrors++;
        return [] as Array<{ ticker: string }>;
      }),
    db.holding
      .findMany({ select: { company: { select: { ticker: true } } } })
      .catch(() => {
        scopeErrors++;
        return [] as Array<{ company: { ticker: string | null } | null }>;
      }),
    db.researchResult
      .findMany({ select: { ticker: true }, orderBy: { ticker: "asc" } })
      .catch(() => {
        scopeErrors++;
        return [] as Array<{ ticker: string }>;
      }),
  ]);

  const watchTickers = watchRows.map((w) => w.ticker).filter((t): t is string => Boolean(t));
  const holdingTickers = holdingRows
    .map((h) => h.company?.ticker ?? null)
    .filter((t): t is string => Boolean(t));
  const researchedTickers = researchRows.map((r) => r.ticker).filter((t): t is string => Boolean(t));
  if (
    scopeErrors > 0 &&
    watchTickers.length + holdingTickers.length + researchedTickers.length === 0
  ) {
    throw new Error(
      "scope queries failed and every scope list is empty — database unavailable, the pass is NOT marked done (next heartbeat retries)",
    );
  }
  return { watchTickers, holdingTickers, researchedTickers };
}

export function runMonteCarloOutcomePass(asOfKey?: string): Promise<MonteCarloOutcomeReport> {

  const key = asOfKey ?? istDateKey(new Date());
  if (!DATE_KEY_RE.test(key)) {
    const err = new Error(`mc-outcome: asOfKey must be an IST dateKey "YYYY-MM-DD" (got ${JSON.stringify(key)})`);
    console.error("[mc-outcome] pass refused:", err.message);
    return Promise.reject(err);
  }
  if (state.inFlight) return state.inFlight;
  state.running = true;
  state.inFlight = (async (): Promise<MonteCarloOutcomeReport> => {
    try {
      const startedAt = Date.now();
      const { watchTickers, holdingTickers, researchedTickers } = await collectMonteCarloOutcomeScope();

      const ordered: string[] = [];
      const seen = new Set<string>();
      for (const t of [...watchTickers, ...holdingTickers, ...researchedTickers]) {
        const upper = t.toUpperCase();
        if (!seen.has(upper)) {
          seen.add(upper);
          ordered.push(upper);
        }
      }
      const capped = ordered.length > MAX_TICKERS_PER_PASS;
      const scope = capped ? ordered.slice(0, MAX_TICKERS_PER_PASS) : ordered;

      let rowsWritten = 0;
      let abstained = 0;
      let errors = 0;

      const requiredPacePct = await goalRequiredPacePct();
      if (requiredPacePct === null) {
        console.log(
          `[mc-outcome] ${key}: no goal-required pace for prob43Pct this pass — no active goal profile (or degenerate/read-failed); the column is honestly null`,
        );
      }
      for (const ticker of scope) {
        try {

          const input = await buildStockInput(ticker);
          const prediction = predictForward({ ...input, monteCarloEnabled: true });
          const mc = prediction.monteCarlo ?? null;
          if (!prediction.usable || mc === null) {

            abstained++;
            console.log(
              `[mc-outcome] ${ticker}: no distribution persisted — ${
                prediction.usable
                  ? "the Monte Carlo engine refused the drift/vol inputs (out of guard band)"
                  : prediction.insufficientReason ?? "not enough stored data"
              }`,
            );
            continue;
          }

          const prob15 = probTotalReturnAtOrAbove({
            driftAnnualPct: mc.driftAnnualPct,
            volAnnualPct: mc.volPct,
            seed: mc.seed,
            paths: mc.paths,
            thresholdPct: 15,
          });
          const prob25 = probTotalReturnAtOrAbove({
            driftAnnualPct: mc.driftAnnualPct,
            volAnnualPct: mc.volPct,
            seed: mc.seed,
            paths: mc.paths,
            thresholdPct: 25,
          });
          const prob43 = requiredPacePct === null ? null : probTotalReturnAtOrAbove({
            driftAnnualPct: mc.driftAnnualPct,
            volAnnualPct: mc.volPct,
            seed: mc.seed,
            paths: mc.paths,
            thresholdPct: requiredPacePct,
          });
          const row = {
            ticker,
            asOfKey: key,
            horizonMonths: mc.months,

            baseAnnualPct: mc.driftAnnualPct,
            p10AnnualPct: mc.p10Pct,
            p50AnnualPct: mc.p50Pct,
            p90AnnualPct: mc.p90Pct,
            lossProbPct: mc.pLoss * 100,
            prob15Pct: prob15,
            prob25Pct: prob25,
            prob43Pct: prob43,
            paths: mc.paths,
            method: MONTE_CARLO_METHOD,
          };
          await db.monteCarloOutcome.upsert({
            where: {
              ticker_asOfKey_horizonMonths: {
                ticker: row.ticker,
                asOfKey: row.asOfKey,
                horizonMonths: row.horizonMonths,
              },
            },
            create: row,
            update: { ...row, createdAt: new Date() },
          });
          rowsWritten++;
        } catch (e) {
          errors++;
          console.error(`[mc-outcome] ${ticker} failed:`, errBrief(e, 160));
        }
      }

      const report: MonteCarloOutcomeReport = {
        asOfKey: key,
        scopeTickers: scope.length,
        rowsWritten,
        abstained,
        errors,
        capped,
      };
      console.log(
        `[mc-outcome] pass (${key}): ${report.scopeTickers} tickers — ${rowsWritten} distributions persisted · ${abstained} abstained (not enough data — honest) · ${errors} errors${
          capped ? ` · scope capped at ${MAX_TICKERS_PER_PASS} of ${ordered.length} (the rest ride the next day's pass)` : ""
        } · ${Date.now() - startedAt}ms`,
      );
      return report;
    } catch (err: unknown) {
      console.error("[mc-outcome] pass failed:", (err as Error)?.message ?? err);
      throw err;
    } finally {
      state.running = false;
      state.inFlight = null;
    }
  })();
  return state.inFlight;
}

export interface MonteCarloOutcomeRead {
  ticker: string;
  asOfKey: string;
  horizonMonths: number;
  baseAnnualPct: number;
  p10AnnualPct: number | null;
  p50AnnualPct: number | null;
  p90AnnualPct: number | null;
  lossProbPct: number | null;
  prob15Pct: number | null;
  prob25Pct: number | null;
  prob43Pct: number | null;
  paths: number;
  method: string;
  createdAt: string;
}

export async function getLatestMonteCarloOutcome(
  ticker: string,
  horizonMonths = 12,
): Promise<MonteCarloOutcomeRead | null> {
  const key = ticker.trim().toUpperCase();
  if (!key) return null;
  try {
    const row = await db.monteCarloOutcome.findFirst({
      where: { ticker: key, horizonMonths },
      orderBy: [{ asOfKey: "desc" }, { createdAt: "desc" }],
    });
    if (!row) return null;
    return {
      ticker: row.ticker,
      asOfKey: row.asOfKey,
      horizonMonths: row.horizonMonths,
      baseAnnualPct: row.baseAnnualPct,
      p10AnnualPct: row.p10AnnualPct,
      p50AnnualPct: row.p50AnnualPct,
      p90AnnualPct: row.p90AnnualPct,
      lossProbPct: row.lossProbPct,
      prob15Pct: row.prob15Pct,
      prob25Pct: row.prob25Pct,
      prob43Pct: row.prob43Pct,
      paths: row.paths,
      method: row.method,
      createdAt: row.createdAt instanceof Date ? row.createdAt.toISOString() : String(row.createdAt),
    };
  } catch (e) {
    console.error("[mc-outcome] latest-read failed:", errBrief(e, 160));
    return null;
  }
}

export function istMinutesSinceMidnightIST(now: Date = new Date()): number {
  const ist = new Date(now.getTime() + IST_OFFSET_MS);
  return ist.getUTCHours() * 60 + ist.getUTCMinutes();
}

export function isMonteCarloOutcomeDue(now: Date = new Date()): boolean {
  return istMinutesSinceMidnightIST(now) >= DAILY_DUE_MINUTES;
}

export async function getMcOutcomeCompletedDate(): Promise<string | null> {
  const row = await db.appSetting.findUnique({ where: { key: MC_OUTCOME_COMPLETED_DATE_SETTING } });
  return row?.value ?? null;
}

async function setCompletedDate(dateKey: string): Promise<void> {
  await db.appSetting.upsert({
    where: { key: MC_OUTCOME_COMPLETED_DATE_SETTING },
    create: { key: MC_OUTCOME_COMPLETED_DATE_SETTING, value: dateKey },
    update: { value: dateKey },
  });
}

export async function monteCarloOutcomeSchedTick(now: Date = new Date()): Promise<void> {
  try {

    const graceLeft = bootGraceRemainingMs(BOOT_STAGGER_MS.engineRefresh);
    if (graceLeft > 0) {
      if (!state.bootDeferLogged) {
        state.bootDeferLogged = true;
        bootDeferNote("monte-carlo outcome pass", graceLeft);
      }
      state.nextRunAt = Date.now() + graceLeft;
      return;
    }
    const key = istDateKey(now);
    const completed = await getMcOutcomeCompletedDate();
    if (completed !== key && isMonteCarloOutcomeDue(now)) {
      const report = await runMonteCarloOutcomePass();

      if (report.rowsWritten > 0) await setCompletedDate(key);
    }
  } catch (err: unknown) {
    console.error("[mc-outcome] scheduler tick error:", (err as Error)?.message ?? err);
  } finally {

    if (state.timerArmed) armTimer(SCHED_TICK_MS);
  }
}

function armTimer(delayMs: number): void {
  if (state.timer) clearTimeout(state.timer);
  state.nextRunAt = Date.now() + delayMs;
  state.timer = setTimeout(() => void monteCarloOutcomeSchedTick(), delayMs);
  state.timerArmed = true;
}

const DAILY_DUE_LABEL = `${Math.floor(DAILY_DUE_MINUTES / 60)}:${String(DAILY_DUE_MINUTES % 60).padStart(2, "0")}`;

export function ensureMonteCarloOutcomeScheduler(): void {
  if (state.timerArmed) return;
  console.log(
    `[mc-outcome] daily outcome scheduler armed (${DAILY_DUE_LABEL} IST + catch-up heartbeats every ${SCHED_TICK_MS / 60_000} min · local compute, not fetch-gated)`,
  );
  setTimeout(() => void monteCarloOutcomeSchedTick(), FIRST_TICK_DELAY_MS);
  state.timerArmed = true;
}

export function isMonteCarloOutcomeRunning(): boolean {
  return state.running;
}
