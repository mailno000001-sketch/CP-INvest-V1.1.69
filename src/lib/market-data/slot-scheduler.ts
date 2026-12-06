import { autoFetchEnabled, continuousSweepCoordinatorAlive } from "@/lib/auto-fetch-control";
import { bootGraceRemainingMs, bootDeferNote } from "@/lib/boot-grace";
import { istDateKey } from "@/lib/engine/order-tracking";

const IST_OFFSET_MIN = 330;

interface SlotGlobalState {
  timer?: ReturnType<typeof setTimeout> | null;
  armed?: boolean;
  lastSlotKey?: string | null;
  lastRunAt?: number | null;
  inFlight?: boolean;
  deferLogged?: boolean;
}

function istMinutes(nowMs: number): number {
  const d = new Date(nowMs + IST_OFFSET_MIN * 60_000);
  return d.getUTCHours() * 60 + d.getUTCMinutes();
}

export function istWeekday(nowMs: number): number {
  return new Date(nowMs + IST_OFFSET_MIN * 60_000).getUTCDay();
}

export interface SlotSchedulerSpec {

  label: string;

  slotMinutesIst: number;

  windowMinutes?: number;

  tickMs?: number;

  bootGraceMs?: number;

  weekdays?: readonly number[];

  job: () => Promise<{ ok: boolean; summary: string }>;
}

const SLOT_GLOBALS = globalThis as unknown as { __slotSchedulers?: Map<string, SlotGlobalState> };

function stateFor(label: string): SlotGlobalState {
  if (!SLOT_GLOBALS.__slotSchedulers) SLOT_GLOBALS.__slotSchedulers = new Map<string, SlotGlobalState>();
  let s = SLOT_GLOBALS.__slotSchedulers.get(label);
  if (!s) {
    s = {};
    SLOT_GLOBALS.__slotSchedulers.set(label, s);
  }
  return s;
}

function scheduleTick(spec: SlotSchedulerSpec, ms: number): void {
  const s = stateFor(spec.label);
  if (s.timer != null) return;
  s.timer = setTimeout(() => {
    s.timer = null;
    void autoTick(spec);
  }, ms);
}

async function autoTick(spec: SlotSchedulerSpec): Promise<void> {
  const s = stateFor(spec.label);
  try {
    if (!s.armed) return;

    if (!(await autoFetchEnabled())) return;

    if (continuousSweepCoordinatorAlive()) return;

    const graceLeft = bootGraceRemainingMs(spec.bootGraceMs ?? 240_000);
    if (graceLeft > 0) {
      if (!s.deferLogged) {
        s.deferLogged = true;
        bootDeferNote(spec.label, graceLeft);
      }
      return;
    }
    const now = Date.now();
    const slot = spec.slotMinutesIst;
    const windowMin = spec.windowMinutes ?? 120;
    const key = `${istDateKey(now)}#${slot}`;
    const mins = istMinutes(now);
    const weekdayOk = !spec.weekdays || spec.weekdays.includes(istWeekday(now));
    if (
      weekdayOk &&
      mins >= slot &&
      mins < slot + windowMin &&
      s.lastSlotKey !== key &&
      s.inFlight !== true
    ) {
      s.inFlight = true;
      console.log(`[${spec.label}] auto slot ${Math.floor(slot / 60)}:${String(slot % 60).padStart(2, "0")} IST — running…`);
      let ok = false;
      let summary = "";
      try {
        const res = await spec.job();
        ok = res.ok;
        summary = res.summary;
      } catch (err) {
        ok = false;
        summary = (err as Error)?.message?.slice(0, 240) ?? "unknown error";
      } finally {
        s.inFlight = false;
      }
      s.lastRunAt = Date.now();
      if (ok) {
        s.lastSlotKey = key;
        console.log(`[${spec.label}] auto slot done: ${summary}`);

        void import("@/lib/market-data/problem-log")
          .then(({ markProblemsFixed }) => markProblemsFixed(`${spec.label}/autoTick`, `${spec.label}/autoTick`))
          .catch(() => undefined);
      } else {
        console.error(`[${spec.label}] auto slot FAILED (slot stays catchable this window): ${summary}`);
        void import("@/lib/market-data/problem-log")
          .then(({ logProblem }) =>
            logProblem({
              kind: "engine-error",
              where: `${spec.label}/autoTick`,
              detail: `auto slot failed (heartbeat re-armed, slot stays catchable): ${summary}`,
              severity: "warn",
            }),
          )
          .catch(() => undefined);
      }
    }
  } catch (err) {
    console.error(`[${spec.label}] auto tick failed (re-arming anyway):`, (err as Error).message);
    void import("@/lib/market-data/problem-log")
      .then(({ logProblem }) =>
        logProblem({
          kind: "engine-error",
          where: `${spec.label}/autoTick`,
          detail: `auto tick failed (heartbeat re-armed): ${(err as Error).message.slice(0, 240)}`,
          severity: "warn",
        }),
      )
      .catch(() => undefined);
  } finally {
    if (s.armed) scheduleTick(spec, spec.tickMs ?? 10 * 60_000);
  }
}

export function armSlotScheduler(spec: SlotSchedulerSpec): void {
  const s = stateFor(spec.label);
  s.armed = true;
  if (s.timer != null) return;
  scheduleTick(spec, 2_000);
}

export function slotSchedulerInfo(spec: SlotSchedulerSpec): {
  dailyPass: string;
  inFlight: boolean;
  lastRunAt: string | null;
} {
  const s = stateFor(spec.label);
  const slot = spec.slotMinutesIst;
  const hh = Math.floor(slot / 60);
  const mm = String(slot % 60).padStart(2, "0");
  const when = spec.weekdays
    ? `${spec.weekdays.map((d) => ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][d]).join("/")} ${hh}:${mm} IST`
    : `daily ${hh}:${mm} IST`;
  return {
    dailyPass: `${when} (auto-fetch gated; manual runs are never deferred)`,
    inFlight: s.inFlight === true,
    lastRunAt: s.lastRunAt ? new Date(s.lastRunAt).toISOString() : null,
  };
}
