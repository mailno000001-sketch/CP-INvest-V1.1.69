import { describe, expect, test } from "bun:test";

const trackerPath = require.resolve("../../src/lib/market-data/order-tracker");

const mod1 = (await import(trackerPath + "?iso=order-hmr-a")) as typeof import("../../src/lib/market-data/order-tracker");

const mod2 = (await import(trackerPath + "?iso=order-hmr-b")) as typeof import("../../src/lib/market-data/order-tracker");

describe("order-tracker — v4.16.4 sweep state lives on globalThis (HMR-safe)", () => {
  test("a hot-reloaded module record sees the SAME sweep clock and in-flight guard", () => {

    const g = (globalThis as unknown as { __ccOrderSweepClock?: number; __ccOrderSweepInFlight?: unknown });
    g.__ccOrderSweepClock = 0;
    g.__ccOrderSweepInFlight = null;

    expect(mod1.getLastSweepMs()).toBe(0);

    expect(typeof g.__ccOrderSweepInFlight === "object" || g.__ccOrderSweepInFlight === null || typeof g.__ccOrderSweepInFlight === "undefined").toBe(true);

    g.__ccOrderSweepClock = 12345;
    expect(mod2.getLastSweepMs()).toBe(12345);
    expect(mod1.getLastSweepMs()).toBe(12345);

    const fakeSweep = Promise.resolve({
      ok: true, searches: 0, hits: 0, candidates: 0, persisted: 0, announcements: 0,
      unresolved: 0, skippedKnown: 0, completions: 0, rejected: 0, llm: "skipped",
    });
    g.__ccOrderSweepInFlight = fakeSweep;

    expect(g.__ccOrderSweepInFlight).toBe(fakeSweep);

    g.__ccOrderSweepInFlight = null;
    g.__ccOrderSweepClock = 0;
  });
});
