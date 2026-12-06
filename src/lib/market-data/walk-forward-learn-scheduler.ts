import { db } from "@/lib/db";
import { istDateKey } from "@/lib/market-data/market-indicators";

import { istMinutesSinceMidnightIST } from "@/lib/market-data/master-evidence-store";
import { isMonthlyReviewDay } from "@/lib/market-data/monthly-review";
import { bootDeferNote, bootGraceRemainingMs, BOOT_STAGGER_MS } from "@/lib/boot-grace";

import { DEFAULT_MONTHS, runWalkForwardReconstruct, type WalkForwardReconstructOutcome } from "@/lib/market-data/walk-forward-service";
import {
  runPredictionLearn,
  runScoreEvidenceLearn,
  type PredictionLearnOutcome,
  type ScoreEvidenceLearnOutcome,
} from "@/lib/market-data/prediction-learn-service";

const SCHED_TICK_MS = 30 * 60_000;
const FIRST_TICK_DELAY_MS = 2 * 60_000;

const MONTHLY_DUE_MINUTES = 22 * 60 + 30;

export const WALK_FORWARD_LEARN_COMPLETED_MONTH_SETTING = "walkForwardLearn.completedMonth";

interface WalkForwardLearnSchedState {
  running: boolean;
  inFlight: Promise<WalkForwardLearnRitualResult> | null;
  timerArmed: boolean;
  timer: ReturnType<typeof setTimeout> | null;
  nextRunAt: number | null;

  bootDeferLogged?: boolean;
}

const g = globalThis as unknown as { __walkForwardLearn?: WalkForwardLearnSchedState };
const state: WalkForwardLearnSchedState = (g.__walkForwardLearn ??= {
  running: false,
  inFlight: null,
  timerArmed: false,
  timer: null,
  nextRunAt: null,
});

export function isWalkForwardLearnDue(now: Date = new Date()): boolean {

  return isMonthlyReviewDay(istDateKey(now)) && istMinutesSinceMidnightIST(now) >= MONTHLY_DUE_MINUTES;
}

export async function getWalkForwardLearnCompletedMonth(): Promise<string | null> {
  const row = await db.appSetting.findUnique({ where: { key: WALK_FORWARD_LEARN_COMPLETED_MONTH_SETTING } });
  return row?.value ?? null;
}

async function setCompletedMonth(monthKey: string): Promise<void> {
  await db.appSetting.upsert({
    where: { key: WALK_FORWARD_LEARN_COMPLETED_MONTH_SETTING },
    create: { key: WALK_FORWARD_LEARN_COMPLETED_MONTH_SETTING, value: monthKey },
    update: { value: monthKey },
  });
}

export interface WalkForwardLearnLegResult {
  leg: string;
  ok: boolean;
  verdict: string;
}

export interface WalkForwardLearnRitualResult {
  ok: boolean;
  legs: WalkForwardLearnLegResult[];
  note: string;
}

function reconstructVerdict(o: WalkForwardReconstructOutcome): string {
  const b = o.body;
  if ("progressLine" in b) {
    return `${b.rowsWritten} snapshot(s) written, ${b.skipped} skipped — ${b.progressLine}`;
  }
  return `0 written — ${b.honestReason}`;
}

function predictionLearnVerdict(o: PredictionLearnOutcome): string {
  if (o.body.learned === false) {
    const reason = typeof o.body.reason === "string" ? o.body.reason : "no lesson";
    return `learned: false — ${reason}`;
  }
  const promoted = o.body.promoted === true;
  const from = typeof o.body.fromVersion === "number" ? o.body.fromVersion : null;
  const to = typeof o.body.toVersion === "number" ? o.body.toVersion : null;
  const winner = typeof o.body.winner === "string" ? o.body.winner : null;
  return `learned: true — ${promoted ? `PROMOTED (${winner ?? "the winning challenger"}) v${from} → v${to}` : `held (the live store is untouched; v${from} stands)`} · the WeightLearnLog row (trigger "scheduled") carries the full trial`;
}

function scoreEvidenceLearnVerdict(o: ScoreEvidenceLearnOutcome): string {
  if (o.body.learned === false) {
    const reason = typeof o.body.reason === "string" ? o.body.reason : "no lesson";
    return `learned: false — ${reason}`;
  }
  const written = typeof o.body.mastersWritten === "number" ? o.body.mastersWritten : null;
  const total = typeof o.body.mastersTotal === "number" ? o.body.mastersTotal : null;
  return `learned: true — ${written} of ${total} masters written to the master-evidence store · the WeightLearnLog row (trigger "scheduled") carries what changed`;
}

export function runWalkForwardLearnRitual(): Promise<WalkForwardLearnRitualResult> {
  if (state.inFlight) return state.inFlight;
  state.running = true;
  state.inFlight = (async (): Promise<WalkForwardLearnRitualResult> => {
    const legs: WalkForwardLearnLegResult[] = [];

    try {
      const r = await runWalkForwardReconstruct(DEFAULT_MONTHS);
      const verdict = reconstructVerdict(r);
      legs.push({ leg: "walk-forward reconstruct", ok: true, verdict });
      console.log(`[walk-forward-learn] monthly ritual · walk-forward reconstruct: ${verdict}`);
    } catch (err: unknown) {
      const verdict = `FAILED — ${(err as Error)?.message ?? err}`;
      legs.push({ leg: "walk-forward reconstruct", ok: false, verdict });
      console.error(`[walk-forward-learn] monthly ritual · walk-forward reconstruct ${verdict} (the other legs still run):`, err);
    }

    try {
      const r = await runPredictionLearn("learn", { trigger: "scheduled" });
      const verdict = r.ok ? predictionLearnVerdict(r) : `FAILED — the pass answered the nothing-was-half-applied body (${typeof r.body.reason === "string" ? r.body.reason : "store write failed"})`;
      legs.push({ leg: "prediction learn", ok: r.ok, verdict });
      console.log(`[walk-forward-learn] monthly ritual · prediction learn: ${verdict}`);
    } catch (err: unknown) {
      const verdict = `FAILED — ${(err as Error)?.message ?? err}`;
      legs.push({ leg: "prediction learn", ok: false, verdict });
      console.error(`[walk-forward-learn] monthly ritual · prediction learn ${verdict} (the other legs still run):`, err);
    }

    try {
      const r = await runScoreEvidenceLearn({ trigger: "scheduled" });
      const verdict = r.ok ? scoreEvidenceLearnVerdict(r) : `FAILED — the pass answered the nothing-was-half-applied body (${typeof r.body.reason === "string" ? r.body.reason : "store write failed"})`;
      legs.push({ leg: "master-evidence learn", ok: r.ok, verdict });
      console.log(`[walk-forward-learn] monthly ritual · master-evidence learn: ${verdict}`);
    } catch (err: unknown) {
      const verdict = `FAILED — ${(err as Error)?.message ?? err}`;
      legs.push({ leg: "master-evidence learn", ok: false, verdict });
      console.error(`[walk-forward-learn] monthly ritual · master-evidence learn ${verdict} (the other legs still run):`, err);
    }

    try {
      const r = await runPredictionLearn("learn-bias", { trigger: "scheduled" });
      const verdict = r.ok ? predictionLearnVerdict(r) : `FAILED — the pass answered the nothing-was-half-applied body (${typeof r.body.reason === "string" ? r.body.reason : "store write failed"})`;
      legs.push({ leg: "bias learn", ok: r.ok, verdict });
      console.log(`[walk-forward-learn] monthly ritual · bias learn: ${verdict}`);
    } catch (err: unknown) {
      const verdict = `FAILED — ${(err as Error)?.message ?? err}`;
      legs.push({ leg: "bias learn", ok: false, verdict });
      console.error(`[walk-forward-learn] monthly ritual · bias learn ${verdict} (the other legs still run):`, err);
    }

    try {
      const r = await runPredictionLearn("learn-bands", { trigger: "scheduled" });
      const verdict = r.ok ? predictionLearnVerdict(r) : `FAILED — the pass answered the nothing-was-half-applied body (${typeof r.body.reason === "string" ? r.body.reason : "store write failed"})`;
      legs.push({ leg: "band-calibration learn", ok: r.ok, verdict });
      console.log(`[walk-forward-learn] monthly ritual · band-calibration learn: ${verdict}`);
    } catch (err: unknown) {
      const verdict = `FAILED — ${(err as Error)?.message ?? err}`;
      legs.push({ leg: "band-calibration learn", ok: false, verdict });
      console.error(`[walk-forward-learn] monthly ritual · band-calibration learn ${verdict} (the other legs still run):`, err);
    }

    const failed = legs.filter((l) => !l.ok);
    const note =
      failed.length === 0
        ? `all ${legs.length} legs completed — ${legs.map((l) => l.verdict).join(" · ")}`
        : `${failed.length} of ${legs.length} leg(s) FAILED (${failed.map((l) => l.leg).join(", ")}) — the completion marker stays unset and the next heartbeat retries (the legs are idempotent)`;
    return { ok: failed.length === 0, legs, note };
  })().finally(() => {
    state.running = false;
    state.inFlight = null;
  });
  return state.inFlight;
}

export async function walkForwardLearnSchedTick(now: Date = new Date()): Promise<{ ran: boolean; note: string }> {
  try {

    const graceLeft = bootGraceRemainingMs(BOOT_STAGGER_MS.engineRefresh);
    if (graceLeft > 0) {
      if (!state.bootDeferLogged) {
        state.bootDeferLogged = true;
        bootDeferNote("walk-forward-learn monthly ritual", graceLeft);
      }
      state.nextRunAt = Date.now() + graceLeft;
      return { ran: false, note: `deferred at boot — ${Math.round(graceLeft / 1000)}s of the boot-stagger grace window left (the owner's buttons are never deferred)` };
    }
    const monthKey = istDateKey(now).slice(0, 7);
    const completed = await getWalkForwardLearnCompletedMonth();
    if (completed !== monthKey && isWalkForwardLearnDue(now)) {
      const result = await runWalkForwardLearnRitual();
      if (result.ok) {

        await setCompletedMonth(monthKey);
        console.log(`[walk-forward-learn] monthly ritual (${monthKey}) COMPLETED — ${result.note}`);
      } else {

        console.error(`[walk-forward-learn] monthly ritual (${monthKey}) PARTIAL — ${result.note}`);
      }
      return { ran: true, note: result.note };
    }
    return {
      ran: false,
      note:
        completed === monthKey
          ? `already completed this month (${monthKey}) — idempotent`
          : "not due — the monthly slot is the 1st of the month from 22:30 IST (after the 22:00 master-evidence slot)",
    };
  } catch (err: unknown) {
    console.error("[walk-forward-learn] scheduler tick error:", (err as Error)?.message ?? err);
    return { ran: false, note: `tick error — ${(err as Error)?.message ?? "logged; the next heartbeat retries"}` };
  } finally {

    if (state.timerArmed) armTimer(SCHED_TICK_MS);
  }
}

function armTimer(delayMs: number): void {
  if (state.timer) clearTimeout(state.timer);
  state.nextRunAt = Date.now() + delayMs;
  state.timer = setTimeout(() => void walkForwardLearnSchedTick(), delayMs);
  state.timerArmed = true;
}

const MONTHLY_DUE_LABEL = `${Math.floor(MONTHLY_DUE_MINUTES / 60)}:${String(MONTHLY_DUE_MINUTES % 60).padStart(2, "0")}`;

export function ensureWalkForwardLearnScheduler(): void {
  if (state.timerArmed) return;
  console.log(
    `[walk-forward-learn] monthly walk-forward + learn scheduler armed (1st of the month ${MONTHLY_DUE_LABEL} IST + catch-up heartbeats every ${SCHED_TICK_MS / 60_000} min · local compute, not fetch-gated · never applies composite multipliers)`,
  );
  setTimeout(() => void walkForwardLearnSchedTick(), FIRST_TICK_DELAY_MS);
  state.timerArmed = true;
}
