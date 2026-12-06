import os from "node:os";

const g = globalThis as unknown as { __appBootAtMs?: number };

export function appBootAtMs(nowMs?: number): number {
  if (g.__appBootAtMs == null) {
    g.__appBootAtMs = nowMs ?? Date.now();
  }
  return g.__appBootAtMs;
}

export function resetBootClockForTests(): void {
  delete g.__appBootAtMs;
}

export function bootGraceRemainingMs(minGraceMs: number, nowMs?: number): number {
  if (nowMs == null && process.env.CC_TEST_RUNNER === "1") return 0;
  const now = nowMs ?? Date.now();
  const elapsed = now - appBootAtMs(now);

  return Math.max(0, minGraceMs - elapsed, memoryPressureDeferMs(nowMs));
}

export const MEMORY_PRESSURE_HIGH_RSS_BYTES = 2_600_000_000;

const MEMORY_PRESSURE_FREE_FLOOR_BYTES = 350_000_000;

const MEMORY_PRESSURE_SAMPLE_MS = 30_000;

export const MEMORY_PRESSURE_DEFER_MS = 60_000;

const MEMORY_PRESSURE_LOG_GAP_MS = 5 * 60_000;

interface MemoryGovernorSample {
  sampledAt: number;
  high: boolean;
  rssBytes: number;
  freeBytes: number;
  lastLoggedAt: number;
  gcTriedAt: number;
}

const MG = globalThis as unknown as { __ccMemoryGovernor?: MemoryGovernorSample };

function sampleMemoryPressure(now: number): MemoryGovernorSample {
  let s = MG.__ccMemoryGovernor;
  if (!s) {
    s = { sampledAt: 0, high: false, rssBytes: 0, freeBytes: 0, lastLoggedAt: 0, gcTriedAt: 0 };
    MG.__ccMemoryGovernor = s;
  }
  if (s.sampledAt === 0 || now - s.sampledAt >= MEMORY_PRESSURE_SAMPLE_MS) {
    s.sampledAt = now;
    try {
      s.rssBytes = process.memoryUsage().rss;
      s.freeBytes = os.freemem();
      s.high =
        s.rssBytes >= MEMORY_PRESSURE_HIGH_RSS_BYTES || s.freeBytes <= MEMORY_PRESSURE_FREE_FLOOR_BYTES;
    } catch {
      s.high = false;
    }
    if (s.high) {

      const gc = (globalThis as { gc?: () => void }).gc;
      if (typeof gc === "function" && now - s.gcTriedAt >= MEMORY_PRESSURE_LOG_GAP_MS) {
        s.gcTriedAt = now;
        try {
          gc();
        } catch {
        }
      }
      if (now - s.lastLoggedAt >= MEMORY_PRESSURE_LOG_GAP_MS) {
        s.lastLoggedAt = now;
        console.warn(
          `[memory-governor] high memory pressure — rss ${(s.rssBytes / 1e9).toFixed(2)} GB, host free ${(
            s.freeBytes / 1e9
          ).toFixed(2)} GB: scheduled engine work defers up to ${
            MEMORY_PRESSURE_DEFER_MS / 1000
          }s until it clears; manual runs are never deferred`,
        );
      }
    }
  }
  return s;
}

export function memoryPressureDeferMs(nowMs?: number): number {
  if (nowMs != null) return 0;
  if (process.env.CC_TEST_RUNNER === "1") return 0;
  return sampleMemoryPressure(Date.now()).high ? MEMORY_PRESSURE_DEFER_MS : 0;
}

export function resetMemoryGovernorForTests(): void {
  delete MG.__ccMemoryGovernor;
}

export const BOOT_STAGGER_MS = {

  researchPass: 120_000,

  orderSweep: 120_000,

  ipoSweep: 240_000,

  priceBackfill: 300_000,

  importPilot: 300_000,

  alertDigest: 300_000,

  navBackfill: 360_000,

  deepHistory: 420_000,

  mfEngine: 480_000,

  selfHeal: 480_000,

  improvement: 540_000,

  peerBenchmark: 600_000,

  engineRefresh: 720_000,

  userListResearch: 150_000,

  continuousSweep: 360_000,

  capexProjects: 150_000,

  subsidiaryFinancials: 540_000,
} as const;

export function bootDeferNote(engine: string, remainingMs: number): void {
  console.log(
    `[boot-stagger] ${engine}: deferring first scheduled run ${Math.round(remainingMs / 1000)}s (boot-storm guard — manual runs are never deferred)`,
  );
}
