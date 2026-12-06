import { describe, expect, mock, test } from "bun:test";

mock.module("@/lib/db", () => ({
  db: {
    mutualFund: { count: async () => 0, findMany: async () => [], findFirst: async () => null, update: async () => ({}), upsert: async () => ({}) },
    fundHolding: { deleteMany: async () => ({ count: 0 }), createMany: async () => ({ count: 0 }) },
    fundNavPoint: { count: async () => 0 },
    appSetting: { findMany: async () => [] },
    company: { findMany: async () => [] },
    liveStock: { findMany: async () => [] },
    $queryRawUnsafe: async () => [],
  },
}));
mock.module(require.resolve("@/lib/db"), () => ({
  db: {
    mutualFund: { count: async () => 0, findMany: async () => [], findFirst: async () => null, update: async () => ({}), upsert: async () => ({}) },
    fundHolding: { deleteMany: async () => ({ count: 0 }), createMany: async () => ({ count: 0 }) },
    fundNavPoint: { count: async () => 0 },
    appSetting: { findMany: async () => [] },
    company: { findMany: async () => [] },
    liveStock: { findMany: async () => [] },
    $queryRawUnsafe: async () => [],
  },
}));

const TRACKER_PATH = require.resolve("../../src/lib/market-data/mutual-fund-tracker");
if (require.cache[TRACKER_PATH]) delete require.cache[TRACKER_PATH];
const { deepSweepAutoPlan } = (await import(
  TRACKER_PATH + "?iso=mf-deep-sweep-plan-test"
)) as typeof import("../../src/lib/market-data/mutual-fund-tracker");

describe("deepSweepAutoPlan — v4.16.6 automatic + unlimited deep-sweep sizing", () => {
  test("the live pending total sizes the pass: ALL pending funds in ONE automatic sweep (no 4k/day cap)", () => {

    expect(deepSweepAutoPlan(4_600)).toEqual({ batches: 10, limit: 500 });

    expect(deepSweepAutoPlan(14_000)).toEqual({ batches: 28, limit: 500 });

    expect(deepSweepAutoPlan(350)).toEqual({ batches: 1, limit: 500 });
    expect(deepSweepAutoPlan(500)).toEqual({ batches: 1, limit: 500 });
    expect(deepSweepAutoPlan(501)).toEqual({ batches: 2, limit: 500 });
  });

  test("zero pending → 1 honest batch (the tracker reports 'no equity candidates')", () => {
    expect(deepSweepAutoPlan(0)).toEqual({ batches: 1, limit: 500 });
  });

  test("the 400-batch runaway-guard ceiling holds at absurd totals (fat-finger/loop protection, NEVER a truncation)", () => {

    expect(deepSweepAutoPlan(200_000)).toEqual({ batches: 400, limit: 500 });
    expect(deepSweepAutoPlan(900_000)).toEqual({ batches: 400, limit: 500 });
  });

  test("unreadable pending total (null — transient DB lock) → one big honest 20 × 500 pass (early-breaks on an exhausted pool)", () => {
    expect(deepSweepAutoPlan(null)).toEqual({ batches: 20, limit: 500 });
  });
});
