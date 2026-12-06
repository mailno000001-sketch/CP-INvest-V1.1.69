import { afterAll, beforeEach, describe, expect, mock, test } from "bun:test";

let appSettingRows: Array<{ key: string; value: string }> = [];

const db = {
  appSetting: {
    findUnique: async ({ where }: { where: { key: string } }) => appSettingRows.find((r) => r.key === where.key) ?? null,
    upsert: async ({ where, create }: { where: { key: string }; create: { key: string; value: string } }) => {
      const existing = appSettingRows.find((r) => r.key === where.key);
      if (existing) existing.value = create.value;
      else appSettingRows.push({ key: create.key, value: create.value });
      return create;
    },
  },
};

mock.module("@/lib/db", () => ({ db }));

mock.module(require.resolve("@/lib/db"), () => ({ db }));

let legCalls: string[] = [];

const HAPPY_RECONSTRUCT = {
  ok: true,
  status: 200,
  body: {
    ran: true,
    months: 24,
    monthEnds: ["2026-10-31", "2026-11-30"],
    rowsWritten: 2,
    skipped: 0,
    skipReasons: { belowFyFloor: 0, belowClosesFloor: 0, refused: 0 },
    progress: { lastRunAt: "2026-12-01T17:00:00.000Z", monthsDone: ["2026-10-31", "2026-11-30"], rowsWritten: 2, skipped: 0 },
    caveats: [],
    note: "2 reconstruction snapshot(s) written over 2 month-end(s)",
    progressLine: "2 month-end(s) reconstructed so far · 2 snapshot(s) this pass · 0 skipped (thin data or honest refusals, counted never forced)",
  },
};

const HAPPY_LEARN = {
  ok: true,
  status: 200,
  body: {
    learned: true,
    promoted: false,
    winner: null,
    fromVersion: 0,
    toVersion: 0,
  },
};

const HAPPY_EVIDENCE = {
  ok: true,
  status: 200,
  body: {
    learned: true,
    mastersWritten: 3,
    mastersTotal: 5,
  },
};

let reconstructImpl: () => Promise<unknown> = async () => HAPPY_RECONSTRUCT;
let learnImpl: () => Promise<unknown> = async () => HAPPY_LEARN;
let evidenceImpl: () => Promise<unknown> = async () => HAPPY_EVIDENCE;

let legDelayMs = 0;

const delay = async (): Promise<void> => {
  if (legDelayMs > 0) await new Promise((r) => setTimeout(r, legDelayMs));
};

mock.module("@/lib/market-data/walk-forward-service", () => ({
  DEFAULT_MONTHS: 24,
  runWalkForwardReconstruct: async (months: number) => {
    legCalls.push(`reconstruct:${months}`);
    await delay();
    return reconstructImpl();
  },
}));
mock.module(require.resolve("@/lib/market-data/walk-forward-service"), () => ({
  DEFAULT_MONTHS: 24,
  runWalkForwardReconstruct: async (months: number) => {
    legCalls.push(`reconstruct:${months}`);
    await delay();
    return reconstructImpl();
  },
}));
mock.module("@/lib/market-data/prediction-learn-service", () => ({
  runPredictionLearn: async (action: string, opts?: { trigger?: string }) => {
    legCalls.push(`learn:${action}:${opts?.trigger ?? "default"}`);
    await delay();
    return learnImpl();
  },
  runScoreEvidenceLearn: async (opts?: { trigger?: string }) => {
    legCalls.push(`evidence:${opts?.trigger ?? "default"}`);
    await delay();
    return evidenceImpl();
  },
}));
mock.module(require.resolve("@/lib/market-data/prediction-learn-service"), () => ({
  runPredictionLearn: async (action: string, opts?: { trigger?: string }) => {
    legCalls.push(`learn:${action}:${opts?.trigger ?? "default"}`);
    await delay();
    return learnImpl();
  },
  runScoreEvidenceLearn: async (opts?: { trigger?: string }) => {
    legCalls.push(`evidence:${opts?.trigger ?? "default"}`);
    await delay();
    return evidenceImpl();
  },
}));

const SCHED_PATH = "../../src/lib/market-data/walk-forward-learn-scheduler";
const SCHED_FRESH = SCHED_PATH + "?iso=walk-forward-learn-scheduler-test";
if (require.cache[SCHED_FRESH]) delete require.cache[SCHED_FRESH];

const {
  walkForwardLearnSchedTick,
  ensureWalkForwardLearnScheduler,
  isWalkForwardLearnDue,
  runWalkForwardLearnRitual,
  getWalkForwardLearnCompletedMonth,
  WALK_FORWARD_LEARN_COMPLETED_MONTH_SETTING,
} = (await import(SCHED_FRESH)) as typeof import("../../src/lib/market-data/walk-forward-learn-scheduler");

const realLog = console.log;
const realError = console.error;
let logLines: string[] = [];
let errorLines: string[] = [];

beforeEach(() => {
  appSettingRows = [];
  legCalls = [];
  reconstructImpl = async () => HAPPY_RECONSTRUCT;
  learnImpl = async () => HAPPY_LEARN;
  evidenceImpl = async () => HAPPY_EVIDENCE;
  legDelayMs = 0;
  logLines = [];
  errorLines = [];
  console.log = (...args: unknown[]) => {
    logLines.push(args.map((a) => (typeof a === "string" ? a : String(a))).join(" "));
  };
  console.error = (...args: unknown[]) => {
    errorLines.push(args.map((a) => (typeof a === "string" ? a : String(a))).join(" "));
  };
});

afterAll(() => {
  console.log = realLog;
  console.error = realError;

  const s = (globalThis as unknown as { __walkForwardLearn?: { timer: ReturnType<typeof setTimeout> | null; timerArmed: boolean } }).__walkForwardLearn;
  if (s) {
    if (s.timer != null) clearTimeout(s.timer);
    s.timer = null;
    s.timerArmed = false;
  }
});

const dueClock = (utcDate: string): Date => new Date(`${utcDate}T17:00:00Z`);

const beforeSlotClock = (utcDate: string): Date => new Date(`${utcDate}T16:59:00Z`);

describe("walk-forward-learn monthly scheduler (Wave K5)", () => {
  test("isWalkForwardLearnDue: only the 1st of the IST month from 22:30 IST", () => {
    expect(isWalkForwardLearnDue(dueClock("2026-11-01"))).toBe(true);
    expect(isWalkForwardLearnDue(new Date("2026-11-01T17:01:00Z"))).toBe(true);
    expect(isWalkForwardLearnDue(beforeSlotClock("2026-11-01"))).toBe(false);
    expect(isWalkForwardLearnDue(dueClock("2026-11-02"))).toBe(false);
  });

  test("not-due clocks answer { ran: false }, run nothing, touch no marker", async () => {
    const beforeSlot = await walkForwardLearnSchedTick(beforeSlotClock("2026-11-01"));
    expect(beforeSlot.ran).toBe(false);
    const nonFirst = await walkForwardLearnSchedTick(dueClock("2026-11-02"));
    expect(nonFirst.ran).toBe(false);
    expect(legCalls).toEqual([]);
    expect(await getWalkForwardLearnCompletedMonth()).toBeNull();
  });

  test("due 1st ≥ 22:30 IST with the marker unset → the three legs run IN ORDER with the scheduled triggers, each logs its line, and the YYYY-MM marker is written", async () => {
    const res = await walkForwardLearnSchedTick(dueClock("2026-11-01"));
    expect(res.ran).toBe(true);

    expect(legCalls).toEqual([
      "reconstruct:24",
      "learn:learn:scheduled",
      "evidence:scheduled",
      "learn:learn-bias:scheduled",
      "learn:learn-bands:scheduled",
    ]);

    expect(logLines.some((l) => l.includes("[walk-forward-learn] monthly ritual · walk-forward reconstruct: 2 snapshot(s) written"))).toBe(true);
    expect(logLines.some((l) => l.includes("[walk-forward-learn] monthly ritual · prediction learn:"))).toBe(true);
    expect(logLines.some((l) => l.includes("[walk-forward-learn] monthly ritual · master-evidence learn:"))).toBe(true);

    expect(logLines.some((l) => l.includes("monthly ritual (2026-11) COMPLETED"))).toBe(true);

    expect(await getWalkForwardLearnCompletedMonth()).toBe("2026-11");
    const markerRow = appSettingRows.find((r) => r.key === WALK_FORWARD_LEARN_COMPLETED_MONTH_SETTING);
    expect(markerRow?.value).toBe("2026-11");

    expect(res.note).toContain("all 5 legs completed");
  });

  test("marker already set for the month → { ran: false } idempotent, nothing runs", async () => {
    appSettingRows = [{ key: WALK_FORWARD_LEARN_COMPLETED_MONTH_SETTING, value: "2026-11" }];
    const res = await walkForwardLearnSchedTick(dueClock("2026-11-01"));
    expect(res.ran).toBe(false);
    expect(res.note).toContain("already completed this month");
    expect(legCalls).toEqual([]);

    expect(await getWalkForwardLearnCompletedMonth()).toBe("2026-11");
  });

  test("a failing leg NEVER blocks the others — the honest partial note answers, the marker stays UNSET for the heartbeat retry", async () => {
    learnImpl = async () => {
      throw new Error("ledger read exploded");
    };
    const res = await walkForwardLearnSchedTick(dueClock("2026-12-01"));
    expect(res.ran).toBe(true);

    expect(legCalls).toEqual(["reconstruct:24", "learn:learn:scheduled", "evidence:scheduled", "learn:learn-bias:scheduled", "learn:learn-bands:scheduled"]);
    expect(res.note).toContain("3 of 5 leg(s) FAILED (prediction learn, bias learn, band-calibration learn)");
    expect(res.note).toContain("marker stays unset");

    expect(errorLines.some((l) => l.includes("prediction learn FAILED") || l.includes("prediction learn FAILED — ledger read exploded"))).toBe(true);
    expect(logLines.some((l) => l.includes("COMPLETED"))).toBe(false);
    expect(errorLines.some((l) => l.includes("PARTIAL"))).toBe(true);

    expect(await getWalkForwardLearnCompletedMonth()).toBeNull();
  });

  test("a leg answering the nothing-was-half-applied 500 body is ALSO a failed leg (marker unset)", async () => {
    learnImpl = async () => ({ ok: false, status: 500, body: { learned: false, reason: "the lesson was computed but the store write failed — nothing was half-applied; try again in a moment" } });
    const res = await walkForwardLearnSchedTick(dueClock("2027-01-01"));
    expect(res.ran).toBe(true);
    expect(legCalls).toEqual(["reconstruct:24", "learn:learn:scheduled", "evidence:scheduled", "learn:learn-bias:scheduled", "learn:learn-bands:scheduled"]);
    expect(res.note).toContain("3 of 5 leg(s) FAILED (prediction learn, bias learn, band-calibration learn)");
    expect(await getWalkForwardLearnCompletedMonth()).toBeNull();
  });

  test("single-flight: two concurrent due ticks → the ritual's legs run ONCE (the second tick joins the in-flight ritual)", async () => {
    legDelayMs = 20;
    const [a, b] = await Promise.all([
      walkForwardLearnSchedTick(dueClock("2026-11-01")),
      walkForwardLearnSchedTick(dueClock("2026-11-01")),
    ]);
    expect(a.ran).toBe(true);
    expect(b.ran).toBe(true);

    expect(legCalls).toEqual(["reconstruct:24", "learn:learn:scheduled", "evidence:scheduled", "learn:learn-bias:scheduled", "learn:learn-bands:scheduled"]);
    expect(await getWalkForwardLearnCompletedMonth()).toBe("2026-11");
  });

  test("runWalkForwardLearnRitual is single-flight on its own and never throws when a leg throws", async () => {
    reconstructImpl = async () => {
      throw new Error("boom");
    };
    legDelayMs = 20;
    const [r1, r2] = await Promise.all([runWalkForwardLearnRitual(), runWalkForwardLearnRitual()]);
    expect(legCalls).toEqual(["reconstruct:24", "learn:learn:scheduled", "evidence:scheduled", "learn:learn-bias:scheduled", "learn:learn-bands:scheduled"]);
    expect(r1.ok).toBe(false);
    expect(r2.ok).toBe(false);
    expect(r1.note).toContain("1 of 5 leg(s) FAILED (walk-forward reconstruct)");
  });

  test("arming is idempotent (one arm line, the globalThis latch) — the direct tick calls above never left a stray timer", async () => {
    ensureWalkForwardLearnScheduler();
    const armedLines = logLines.filter((l) => l.includes("scheduler armed (1st of the month 22:30 IST"));
    expect(armedLines).toHaveLength(1);
    ensureWalkForwardLearnScheduler();
    expect(logLines.filter((l) => l.includes("scheduler armed (1st of the month 22:30 IST"))).toHaveLength(1);
  });
});

describe("LEARNABLE_METHODS — the starved-ledger cure (Wave 3.1)", () => {
  test("live + reconstructed are learnable; refusals and strangers are not", async () => {

    const REAL_PATH = require.resolve("../../src/lib/market-data/prediction-learn-service");
    const REAL_FRESH = REAL_PATH + "?iso=learnable-methods-pin";
    const real = (await import(REAL_FRESH)) as typeof import("../../src/lib/market-data/prediction-learn-service");
    const LEARNABLE_METHODS = real.LEARNABLE_METHODS;
    expect(LEARNABLE_METHODS.has("forward-prediction")).toBe(true);
    expect(LEARNABLE_METHODS.has("reconstructed")).toBe(true);
    expect(LEARNABLE_METHODS.has("forward-prediction-refused")).toBe(false);
    expect(LEARNABLE_METHODS.has("fund-projection")).toBe(false);
    expect(LEARNABLE_METHODS.size).toBe(2);
  });
});
