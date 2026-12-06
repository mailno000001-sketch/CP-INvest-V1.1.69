import { describe, expect, test, mock } from "bun:test";

const fakeDb = new Proxy({}, {
  get: (_t, prop: string) => {
    void prop;
    return { findMany: async () => [], findFirst: async () => null, count: async () => 0 };
  },
});
mock.module("@/lib/db", () => ({ db: fakeDb }));
mock.module(require.resolve("@/lib/db"), () => ({ db: fakeDb }));

const SUT_PATH = require.resolve("../../src/lib/brain-service");
const SUT_FRESH = SUT_PATH + "?iso=week-delivery-test";
if (require.cache[SUT_PATH]) delete require.cache[SUT_PATH];
const { weekDeliveryPct } = (await import(SUT_FRESH)) as typeof import("../../src/lib/brain-service");

describe("W1 — weekDeliveryPct: the weekly delivery-% aggregation", () => {
  test("averages ONLY the week's own days (Mon inclusive → the following Mon exclusive)", () => {
    const m = new Map<string, number>([
      ["2026-11-02", 40],
      ["2026-11-04", 60],
      ["2026-11-06", 20],
      ["2026-11-01", 99],
      ["2026-11-09", 99],
    ]);

    expect(weekDeliveryPct("2026-11-02", m)).toBeCloseTo(40, 10);
  });

  test("a week with no stored delivery rows → null (an empty week is an honest abstain, never a guessed average)", () => {
    const m = new Map<string, number>([["2026-11-10", 55]]);
    expect(weekDeliveryPct("2026-11-02", m)).toBeNull();
  });

  test("an empty map → null; a malformed weekStartKey → null (never a thrown or guessed value)", () => {
    expect(weekDeliveryPct("2026-11-02", new Map())).toBeNull();
    expect(weekDeliveryPct("not-a-date", new Map([["2026-11-02", 50]]))).toBeNull();
  });

  test("a single-day week still averages honestly (the day's own pct, no fabrication)", () => {
    const m = new Map<string, number>([["2026-11-03", 37.5]]);
    expect(weekDeliveryPct("2026-11-02", m)).toBeCloseTo(37.5, 10);
  });

  test("the Sunday edge of the week belongs to ITS week (ISO Monday-start, 7 full days)", () => {
    const m = new Map<string, number>([
      ["2026-11-08", 30],
    ]);
    expect(weekDeliveryPct("2026-11-02", m)).toBeCloseTo(30, 10);
  });
});
