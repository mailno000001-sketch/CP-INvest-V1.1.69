import { describe, expect, test, beforeEach, afterEach } from "bun:test";
import {
  appBootAtMs,
  bootGraceRemainingMs,
  resetBootClockForTests,
  resetMemoryGovernorForTests,
  memoryPressureDeferMs,
  MEMORY_PRESSURE_DEFER_MS,
  MEMORY_PRESSURE_HIGH_RSS_BYTES,
  BOOT_STAGGER_MS,
} from "@/lib/boot-grace";

describe("boot-grace — the boot-stagger gate", () => {
  beforeEach(() => {
    resetBootClockForTests();
    resetMemoryGovernorForTests();
  });

  test("boot clock captures once and never moves for later callers", () => {
    const first = appBootAtMs(1_000);
    expect(first).toBe(1_000);

    expect(appBootAtMs(99_999)).toBe(1_000);
    expect(appBootAtMs()).toBe(1_000);
  });

  test("grace remaining = full window at boot, floors at 0, hits 0 exactly at the window edge", () => {

    expect(bootGraceRemainingMs(60_000, 10_000)).toBe(60_000);
    expect(bootGraceRemainingMs(60_000, 10_000 + 30_000)).toBe(30_000);
    expect(bootGraceRemainingMs(60_000, 10_000 + 60_000)).toBe(0);
    expect(bootGraceRemainingMs(60_000, 10_000 + 120_000)).toBe(0);
  });

  test("zero grace is always runnable (engines with no stagger never defer)", () => {
    resetBootClockForTests();
    expect(bootGraceRemainingMs(0, 5_000)).toBe(0);
  });

  test("the stagger table is sane and ordered light → heavy", () => {
    const all = Object.values(BOOT_STAGGER_MS);
    expect(all.length).toBeGreaterThan(0);
    for (const v of all) {
      expect(v).toBeGreaterThanOrEqual(0);
      expect(Number.isInteger(v)).toBe(true);
    }

    expect(BOOT_STAGGER_MS.researchPass).toBeLessThanOrEqual(BOOT_STAGGER_MS.importPilot);

    expect(BOOT_STAGGER_MS.peerBenchmark).toBeGreaterThanOrEqual(BOOT_STAGGER_MS.importPilot);
    expect(BOOT_STAGGER_MS.engineRefresh).toBeGreaterThanOrEqual(BOOT_STAGGER_MS.peerBenchmark);

    for (const v of all) expect(v).toBeLessThanOrEqual(15 * 60_000);
  });

  test("same-process repeated queries stay consistent (no clock reset mid-boot)", () => {
    resetBootClockForTests();
    const a = bootGraceRemainingMs(120_000, 1_000);
    const b = bootGraceRemainingMs(120_000, 1_000 + 40_000);
    expect(a).toBe(120_000);
    expect(b).toBe(80_000);

    expect(appBootAtMs()).toBe(1_000);
  });
});

describe("boot-grace — the memory-pressure governor (2026-11-04)", () => {
  const realMemoryUsage = process.memoryUsage;
  const realRunner = process.env.CC_TEST_RUNNER;

  afterEach(() => {
    process.memoryUsage = realMemoryUsage;
    if (realRunner === undefined) delete process.env.CC_TEST_RUNNER;
    else process.env.CC_TEST_RUNNER = realRunner;
    resetMemoryGovernorForTests();
  });

  test("an injected clock never samples live memory (deterministic unit-test math)", () => {
    resetBootClockForTests();

    process.memoryUsage = (() => ({ rss: 99e9 })) as typeof process.memoryUsage;
    expect(bootGraceRemainingMs(60_000, 10_000)).toBe(60_000);
    expect(memoryPressureDeferMs(10_000)).toBe(0);
  });

  test("the test runner is always ungated (scheduler-heartbeat tests expect real work)", () => {
    process.env.CC_TEST_RUNNER = "1";
    resetMemoryGovernorForTests();
    process.memoryUsage = (() => ({ rss: 99e9 })) as typeof process.memoryUsage;
    expect(memoryPressureDeferMs()).toBe(0);
    expect(bootGraceRemainingMs(0)).toBe(0);
  });

  test("a high-RSS process defers scheduled work by the governor window", () => {
    delete process.env.CC_TEST_RUNNER;
    resetMemoryGovernorForTests();
    process.memoryUsage = (() => ({
      rss: MEMORY_PRESSURE_HIGH_RSS_BYTES + 1,
      heapTotal: 0,
      heapUsed: 0,
      external: 0,
      arrayBuffers: 0,
    })) as typeof process.memoryUsage;
    expect(memoryPressureDeferMs()).toBe(MEMORY_PRESSURE_DEFER_MS);

    resetBootClockForTests();
    appBootAtMs(1);
    expect(bootGraceRemainingMs(60_000)).toBe(MEMORY_PRESSURE_DEFER_MS);
  });

  test("a healthy process does not defer (the governor stays quiet)", () => {
    delete process.env.CC_TEST_RUNNER;
    resetMemoryGovernorForTests();
    process.memoryUsage = (() => ({
      rss: 500_000_000,
      heapTotal: 0,
      heapUsed: 0,
      external: 0,
      arrayBuffers: 0,
    })) as typeof process.memoryUsage;
    expect(memoryPressureDeferMs()).toBe(0);

    resetBootClockForTests();
    appBootAtMs(1);
    expect(bootGraceRemainingMs(60_000)).toBe(0);
  });
});
