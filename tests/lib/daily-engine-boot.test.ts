import { describe, expect, mock, test } from "bun:test";

const db = {
  researchDay: {
    findFirst: async (): Promise<null> => {
      throw new Error("database is locked (simulated boot contention)");
    },
  },
};

mock.module("@/lib/db", () => ({ db }));
mock.module(require.resolve("@/lib/db"), () => ({ db }));

for (const poisoned of [require.resolve("../../src/lib/research/daily-engine")]) {
  if (require.cache[poisoned]) delete require.cache[poisoned];
}

const { ensureResearchScheduler } = (await import(
  require.resolve("../../src/lib/research/daily-engine") + "?iso=daily-engine-boot-test"
)) as typeof import("../../src/lib/research/daily-engine");

describe("ensureResearchScheduler — v4.16.2 boot-recovery guard", () => {
  test("a failing boot-recovery DB read RESOLVES (never an unhandled rejection) and arms the engine anyway", async () => {

    const GH = globalThis as unknown as {
      __ccDailyResearch?: { timer: ReturnType<typeof setTimeout> | null } | null;
      __ccUserListResearch?: { autoTimer: ReturnType<typeof setTimeout> | null } | null;
    };
    if (GH.__ccDailyResearch?.timer != null) clearTimeout(GH.__ccDailyResearch.timer);
    if (GH.__ccUserListResearch?.autoTimer != null) clearTimeout(GH.__ccUserListResearch.autoTimer);
    GH.__ccDailyResearch = null;
    GH.__ccUserListResearch = null;

    await expect(ensureResearchScheduler()).resolves.toBeUndefined();

    const g = (globalThis as unknown as {
      __ccDailyResearch?: { timer: ReturnType<typeof setTimeout> | null; armed: boolean; lastRunDateKey: string | null };
    }).__ccDailyResearch;
    expect(g?.armed).toBe(true);
    expect(g?.lastRunDateKey).toBeNull();

    if (g?.timer != null) clearTimeout(g.timer);
    if (g) {
      g.timer = null;
      g.armed = false;
    }
    const ulr = (globalThis as unknown as {
      __ccUserListResearch?: { autoTimer: ReturnType<typeof setTimeout> | null; autoArmed: boolean };
    }).__ccUserListResearch;
    if (ulr?.autoTimer != null) clearTimeout(ulr.autoTimer);
    if (ulr) {
      ulr.autoTimer = null;
      ulr.autoArmed = false;
    }
  });
});
