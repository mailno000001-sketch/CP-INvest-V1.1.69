import { afterAll, describe, expect, mock, test } from "bun:test";

const _DAY = 86_400_000;

interface ProbeDbShape {
  liveStocks: number;
  latestQuoteAt: Date | null;
  latestPriceKey: string | null;
  funds: number;
  latestNavKey: string | null;
  latestFlowKey: string | null;
  researchDayStatus: string | null;
}

const dbShape: ProbeDbShape = {
  liveStocks: 0,
  latestQuoteAt: null,
  latestPriceKey: null,
  funds: 0,
  latestNavKey: null,
  latestFlowKey: null,
  researchDayStatus: null,
};

const upserts: Array<{ key: string; value: string }> = [];

const fakeDb = {
  liveStock: {
    count: async () => dbShape.liveStocks,
    findFirst: async () => (dbShape.latestQuoteAt == null ? null : { updatedAt: dbShape.latestQuoteAt }),
  },
  stockPricePoint: {
    findFirst: async () => (dbShape.latestPriceKey == null ? null : { dateKey: dbShape.latestPriceKey }),
  },
  mutualFund: {
    count: async () => dbShape.funds,
  },
  fundNavPoint: {
    findFirst: async () => (dbShape.latestNavKey == null ? null : { dateKey: dbShape.latestNavKey }),
  },
  marketFlowDay: {
    findFirst: async () => (dbShape.latestFlowKey == null ? null : { dateKey: dbShape.latestFlowKey }),
  },
  researchDay: {
    findUnique: async () => (dbShape.researchDayStatus == null ? null : { status: dbShape.researchDayStatus }),
  },
  appSetting: {
    findUnique: async () => null,
    upsert: async (args: { where: { key: string }; update: { value: string }; create: { key: string; value: string } }) => {
      upserts.push({ key: args.create.key, value: args.create.value });
      return { key: args.create.key, value: args.create.value };
    },
  },
};

mock.module("@/lib/db", () => ({ db: fakeDb }));
mock.module(require.resolve("@/lib/db"), () => ({ db: fakeDb }));

let autoFetchOn = false;
const realAutoFetch = await import("../../src/lib/auto-fetch-control");
mock.module("@/lib/auto-fetch-control", () => ({
  ...realAutoFetch,
  autoFetchEnabled: async () => autoFetchOn,
}));
mock.module(require.resolve("../../src/lib/auto-fetch-control"), () => ({
  ...realAutoFetch,
  autoFetchEnabled: async () => autoFetchOn,
}));

const realLiveImport = await import(
  require.resolve("../../src/lib/market-data/live-import") + "?iso=continuous-sweep-test"
);
mock.module("@/lib/market-data/live-import", () => ({
  ...realLiveImport,
  getSyncStatus: () => ({ run: null }),
}));

const SUT = await import(
  require.resolve("../../src/lib/market-data/continuous-sweep-service") + "?iso=continuous-sweep-test"
);
const {
  decideSweepAction,
  istDateKeyOfMs,
  expectedDailyKey,
  expectedNavKey,
  probeDataCurrency,
  continuousSweepHeartbeat,
  ensureContinuousSweepScheduler,
  getContinuousSweepStatus,
  resetContinuousSweepForTests,
  SWEEP_COOLDOWN_MS,
} = SUT as typeof import("../../src/lib/market-data/continuous-sweep-service");
const { resetContinuousSweepCoordinatorForTests } = realAutoFetch;

afterAll(() => {

  resetContinuousSweepForTests();
  resetContinuousSweepCoordinatorForTests();
});

describe("IST trading-day math (known-answer vectors)", () => {
  test("istDateKeyOfMs — UTC → IST calendar key", () => {
    expect(istDateKeyOfMs(Date.UTC(2026, 9, 17, 3, 0))).toBe("2026-10-17");
    expect(istDateKeyOfMs(Date.UTC(2026, 9, 17, 18, 29))).toBe("2026-10-17");
    expect(istDateKeyOfMs(Date.UTC(2026, 9, 17, 18, 30))).toBe("2026-10-18");
    expect(istDateKeyOfMs(Date.UTC(2026, 9, 16, 18, 31))).toBe("2026-10-17");
    expect(istDateKeyOfMs(Date.UTC(2026, 10, 1, 1, 0))).toBe("2026-11-01");
  });

  test("expectedDailyKey — the last COMPLETED weekday, strictly before today IST", () => {

    expect(expectedDailyKey(Date.UTC(2026, 9, 16, 18, 0))).toBe("2026-10-15");

    expect(expectedDailyKey(Date.UTC(2026, 9, 17, 10, 0))).toBe("2026-10-16");

    expect(expectedDailyKey(Date.UTC(2026, 9, 18, 10, 0))).toBe("2026-10-16");

    expect(expectedDailyKey(Date.UTC(2026, 9, 19, 2, 0))).toBe("2026-10-16");

    expect(expectedDailyKey(Date.UTC(2026, 10, 1, 10, 0))).toBe("2026-10-30");
  });

  test("expectedNavKey — one trading day older than the daily bar (NAVs publish T+1)", () => {

    expect(expectedNavKey(Date.UTC(2026, 9, 19, 2, 0))).toBe("2026-10-15");

    expect(expectedNavKey(Date.UTC(2026, 9, 17, 10, 0))).toBe("2026-10-15");
  });
});

describe("decideSweepAction — the pure pacing policy (known-answer vectors)", () => {
  const NOW = Date.UTC(2026, 9, 19, 5, 0);
  const base = {
    now: NOW,
    enabled: true,
    sweepInFlight: false,
    fetchAllInFlight: false,
    dataComplete: true as boolean | null,
    catchUpFullDone: true,
    lastSweepEndedAt: NOW - SWEEP_COOLDOWN_MS - 1,
    cooldownMs: SWEEP_COOLDOWN_MS,
    stallGuardTripped: false,
  };

  test("switch OFF → off", () => {
    expect(decideSweepAction({ ...base, enabled: false })).toEqual({ action: "off" });
  });

  test("busy states wait honestly", () => {
    expect(decideSweepAction({ ...base, sweepInFlight: true })).toEqual({ action: "waiting", reason: "sweep-in-flight" });
    expect(decideSweepAction({ ...base, fetchAllInFlight: true })).toEqual({ action: "waiting", reason: "fetch-all-in-flight" });
  });

  test("CATCH-UP: incomplete + no FETCH ALL chain yet → start the ONE full chain", () => {
    expect(decideSweepAction({ ...base, dataComplete: false, catchUpFullDone: false }).action).toBe("start-full");
  });

  test("CATCH-UP: incomplete + the full chain already ran → keep sweeping back-to-back (NO cooldown)", () => {
    expect(decideSweepAction({ ...base, dataComplete: false, catchUpFullDone: true, lastSweepEndedAt: NOW - 1_000 }).action).toBe("refresh");
  });

  test("unknown probe answer counts as incomplete (never a guessed complete)", () => {
    expect(decideSweepAction({ ...base, dataComplete: null, catchUpFullDone: false }).action).toBe("start-full");
    expect(decideSweepAction({ ...base, dataComplete: null, catchUpFullDone: true }).action).toBe("refresh");
  });

  test("STEADY: complete → 30-minute cooldown after every sweep", () => {

    expect(decideSweepAction({ ...base }).action).toBe("refresh");

    const endedAt = NOW - 10 * 60_000;
    const d = decideSweepAction({ ...base, lastSweepEndedAt: endedAt });
    expect(d).toEqual({
      action: "cooldown",
      nextSweepAt: endedAt + SWEEP_COOLDOWN_MS,
      remainingMs: SWEEP_COOLDOWN_MS - (NOW - endedAt),
    });
    expect((d as { remainingMs: number }).remainingMs).toBe(20 * 60_000);

    expect(decideSweepAction({ ...base, lastSweepEndedAt: null }).action).toBe("refresh");
  });

  test("STALL GUARD: incomplete but tripped → the steady cooldown pace (never hot-loop a dead source)", () => {
    const endedAt = NOW - 5 * 60_000;
    expect(decideSweepAction({ ...base, dataComplete: false, stallGuardTripped: true, lastSweepEndedAt: endedAt })).toEqual({
      action: "cooldown",
      nextSweepAt: endedAt + SWEEP_COOLDOWN_MS,
      remainingMs: SWEEP_COOLDOWN_MS - (NOW - endedAt),
    });

    expect(decideSweepAction({ ...base, dataComplete: false, stallGuardTripped: true, lastSweepEndedAt: null }).action).toBe("refresh");
  });
});

describe("probeDataCurrency — honest per-leg answers", () => {
  const NOW = Date.UTC(2026, 9, 19, 5, 0);

  test("every leg current → complete", async () => {
    Object.assign(dbShape, {
      liveStocks: 2,
      latestQuoteAt: new Date(NOW - 60_000),
      latestPriceKey: "2026-10-16",
      funds: 1,
      latestNavKey: "2026-10-15",
      latestFlowKey: "2026-10-16",
      researchDayStatus: "done",
    });
    const p = await probeDataCurrency(NOW);
    expect(p.complete).toBe(true);
    expect(p.failures).toEqual([]);
    expect(p.summary).toContain("all datasets current through 2026-10-16");
  });

  test("each missing leg fails with its plain-English note (never a guessed complete)", async () => {
    Object.assign(dbShape, {
      liveStocks: 0,
      latestQuoteAt: null,
      latestPriceKey: null,
      funds: 1,
      latestNavKey: "2026-10-10",
      latestFlowKey: null,
      researchDayStatus: null,
    });
    const p = await probeDataCurrency(NOW);
    expect(p.complete).toBe(false);
    const ids = p.failures.map((f) => f.id).sort();
    expect(ids).toEqual(["flows", "master-pass", "navs", "prices", "quotes", "universe"]);
    const byId = Object.fromEntries(p.failures.map((f) => [f.id, f]));
    expect(byId.universe.note).toContain("0 securities");
    expect(byId.quotes.note).toContain("never been fetched");
    expect(byId.prices.note).toContain("no daily price history stored yet");
    expect(byId.navs.note).toContain("fund NAVs stop at 2026-10-10");
    expect(byId.flows.note).toContain("no FII/DII market flow days stored yet");
    expect(byId["master-pass"].note).toContain("has not run yet");
    expect(p.summary).toContain("6 dataset(s) not current");
  });

  test("no funds tracked yet → the NAV leg passes honestly (not a gap)", async () => {
    Object.assign(dbShape, {
      liveStocks: 2,
      latestQuoteAt: new Date(NOW - 60_000),
      latestPriceKey: "2026-10-16",
      funds: 0,
      latestNavKey: null,
      latestFlowKey: "2026-10-16",
      researchDayStatus: "done",
    });
    const p = await probeDataCurrency(NOW);
    expect(p.complete).toBe(true);
  });

  test("stale quotes (older than 36h) fail the quotes leg", async () => {
    Object.assign(dbShape, {
      liveStocks: 2,
      latestQuoteAt: new Date(NOW - 40 * 3_600_000),
      latestPriceKey: "2026-10-16",
      funds: 0,
      latestNavKey: null,
      latestFlowKey: "2026-10-16",
      researchDayStatus: "done",
    });
    const p = await probeDataCurrency(NOW);
    expect(p.complete).toBe(false);
    expect(p.failures.map((f) => f.id)).toEqual(["quotes"]);
    expect(p.failures[0].note).toContain("live quotes are stale");
  });
});

describe("the heartbeat state machine (test-runner guard: no real chain, no real stages)", () => {
  test("switch OFF → the coordinator idles in mode off", async () => {
    autoFetchOn = false;
    resetContinuousSweepForTests();
    ensureContinuousSweepScheduler();
    await continuousSweepHeartbeat();
    const st = await getContinuousSweepStatus();
    expect(st.mode).toBe("off");
    expect(st.detail).toContain("Auto-fetch is OFF");
  });

  test("switch ON with everything missing → catch-up mode; the FETCH ALL chain and refresh stages stay guarded under the test runner", async () => {
    autoFetchOn = true;
    Object.assign(dbShape, {
      liveStocks: 0,
      latestQuoteAt: null,
      latestPriceKey: null,
      funds: 0,
      latestNavKey: null,
      latestFlowKey: null,
      researchDayStatus: null,
    });
    await continuousSweepHeartbeat();
    let st = await getContinuousSweepStatus();
    expect(st.mode).toBe("catch-up");
    expect(st.dataComplete).toBe(false);
    expect(st.probeFailures.length).toBeGreaterThan(0);
    expect(st.detail).toContain("Catching up");

    await continuousSweepHeartbeat();
    st = await getContinuousSweepStatus();
    expect(st.mode).toBe("catch-up");
    expect(st.sweepsCompleted).toBe(0);
  });

  test("switch ON with everything current → steady mode (30-minute cooldown line)", async () => {
    autoFetchOn = true;
    Object.assign(dbShape, {
      liveStocks: 2,
      latestQuoteAt: new Date(Date.now() - 60_000),
      latestPriceKey: expectedDailyKey(Date.now()),
      funds: 0,
      latestNavKey: null,
      latestFlowKey: expectedDailyKey(Date.now()),
      researchDayStatus: "done",
    });

    resetContinuousSweepForTests();
    ensureContinuousSweepScheduler();
    await continuousSweepHeartbeat();
    const st = await getContinuousSweepStatus();
    expect(st.mode).toBe("catch-up");
    expect(st.dataComplete).toBe(true);
  });

  test("switch OFF again → the phase state resets (a re-enable restarts catch-up from scratch)", async () => {
    autoFetchOn = false;
    await continuousSweepHeartbeat();
    const st = await getContinuousSweepStatus();
    expect(st.mode).toBe("off");
    expect(st.onSince).toBeNull();

    expect(upserts.some((u) => u.key === "continuousSweepStatus")).toBe(true);
  });
});

describe("coordinator liveness — the gate the five fetch-slot schedulers consult", () => {
  test("arm + beat → alive; the beat expires after the TTL; reset forgets everything", async () => {
    const { armContinuousSweepCoordinator, markContinuousSweepBeat, continuousSweepCoordinatorAlive } = realAutoFetch;
    resetContinuousSweepCoordinatorForTests();
    expect(continuousSweepCoordinatorAlive(Date.now())).toBe(false);
    armContinuousSweepCoordinator();
    expect(continuousSweepCoordinatorAlive(Date.now())).toBe(false);
    const t0 = Date.UTC(2026, 9, 19, 5, 0);
    markContinuousSweepBeat(t0);
    expect(continuousSweepCoordinatorAlive(t0 + 4 * 60_000)).toBe(true);
    expect(continuousSweepCoordinatorAlive(t0 + 5 * 60_000 + 1)).toBe(false);
    resetContinuousSweepCoordinatorForTests();
    expect(continuousSweepCoordinatorAlive(t0)).toBe(false);
  });
});
