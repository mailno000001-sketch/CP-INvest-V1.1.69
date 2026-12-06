import { beforeEach, describe, expect, mock, test } from "bun:test";

let pragmaCalls: string[] = [];

let nextOutcome: Array<Record<string, unknown>> | Error = [{ busy: 0, log: 12, checkpointed: 12 }];

const fakeDb = {
  $queryRawUnsafe: async (q: string): Promise<Array<Record<string, unknown>>> => {
    pragmaCalls.push(q);
    if (nextOutcome instanceof Error) throw nextOutcome;
    return nextOutcome;
  },
};

mock.module("@/lib/db", () => ({ db: fakeDb }));
mock.module(require.resolve("@/lib/db"), () => ({ db: fakeDb }));

const WC_PATH = require.resolve("../../src/lib/market-data/wal-checkpoint");
if (require.cache[WC_PATH]) delete require.cache[WC_PATH];
const { runWalCheckpoint, walCheckpointStatus, ensureWalCheckpointScheduler } = (await import(
  WC_PATH + "?iso=t86-wal-checkpoint" as string
)) as typeof import("../../src/lib/market-data/wal-checkpoint");

beforeEach(() => {
  pragmaCalls = [];
  nextOutcome = [{ busy: 0, log: 12, checkpointed: 12 }];
});

describe("runWalCheckpoint — the service contract", () => {
  test("a clean checkpoint runs the ONE pragma and reports the folded-page triple", async () => {
    const r = await runWalCheckpoint();
    expect(pragmaCalls).toEqual(["PRAGMA wal_checkpoint(TRUNCATE)"]);
    expect(r.ok).toBe(true);
    expect(r.busy).toBe(0);
    expect(r.logPages).toBe(12);
    expect(r.checkpointedPages).toBe(12);
    expect(r.note).toContain("12 pages folded");
  });

  test("busy=1 is an HONEST failure (the reader held the lock) — ok:false, no throw", async () => {
    nextOutcome = [{ busy: 1, log: 40, checkpointed: 7 }];
    const r = await runWalCheckpoint();
    expect(r.ok).toBe(false);
    expect(r.busy).toBe(1);
    expect(r.note).toContain("busy");
  });

  test("a database error NEVER throws — it returns ok:false with the reason", async () => {
    nextOutcome = new Error("database is locked");
    const r = await runWalCheckpoint();
    expect(r.ok).toBe(false);
    expect(r.note).toContain("database is locked");
  });

  test("the single-flight guard: a concurrent second call skips (one pragma total)", async () => {

    let release!: () => void;
    const gate = new Promise<void>((res) => (release = res));
    const originalQuery = fakeDb.$queryRawUnsafe;
    (fakeDb as { $queryRawUnsafe: unknown }).$queryRawUnsafe = async (q: string) => {
      pragmaCalls.push(q);
      await gate;
      if (nextOutcome instanceof Error) throw nextOutcome;
      return nextOutcome;
    };
    const first = runWalCheckpoint();
    const second = await runWalCheckpoint();
    expect(second.ok).toBe(false);
    expect(second.note).toContain("already running");
    release();
    const done = await first;
    expect(done.ok).toBe(true);
    (fakeDb as { $queryRawUnsafe: unknown }).$queryRawUnsafe = originalQuery;
    expect(pragmaCalls).toHaveLength(1);
  });
});

describe("ensureWalCheckpointScheduler + walCheckpointStatus", () => {
  test("arming is idempotent and the status reports armed honestly", () => {
    const before = walCheckpointStatus();
    if (!before.armed) {
      ensureWalCheckpointScheduler();
      const after = walCheckpointStatus();
      expect(after.armed).toBe(true);
      expect(after.nextRunAt).toBeGreaterThan(0);

      const nextAt = after.nextRunAt;
      ensureWalCheckpointScheduler();
      expect(walCheckpointStatus().nextRunAt).toBe(nextAt);
    } else {

      const nextAt = before.nextRunAt;
      ensureWalCheckpointScheduler();
      expect(walCheckpointStatus().nextRunAt).toBe(nextAt);
    }
  });
});
