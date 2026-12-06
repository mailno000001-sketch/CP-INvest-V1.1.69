import { db } from "@/lib/db";

export const AUTO_FETCH_SETTING_KEY = "autoFetchEnabled";

interface AutoFetchCache {
  enabled: boolean;
  loadedAt: number;
}

const G = globalThis as typeof globalThis & { __ccAutoFetchCache?: AutoFetchCache };

const CACHE_TTL_MS = 5_000;

export async function autoFetchEnabled(): Promise<boolean> {
  const cached = G.__ccAutoFetchCache;
  if (cached && Date.now() - cached.loadedAt < CACHE_TTL_MS) return cached.enabled;

  let enabled = true;
  try {
    const row = await db.appSetting.findUnique({ where: { key: AUTO_FETCH_SETTING_KEY } });
    if (row) enabled = row.value === "true";
  } catch (err) {
    if (cached) return cached.enabled;
    console.error("[auto-fetch-control] read failed, defaulting ON:", (err as Error).message);
  }
  G.__ccAutoFetchCache = { enabled, loadedAt: Date.now() };
  return enabled;
}

export async function setAutoFetchEnabled(enabled: boolean): Promise<void> {
  await db.appSetting.upsert({
    where: { key: AUTO_FETCH_SETTING_KEY },
    update: { value: enabled ? "true" : "false" },
    create: { key: AUTO_FETCH_SETTING_KEY, value: enabled ? "true" : "false" },
  });
  G.__ccAutoFetchCache = undefined;
}

export function invalidateAutoFetchCache(): void {
  G.__ccAutoFetchCache = undefined;
}

const COORDINATOR_LIVENESS_TTL_MS = 5 * 60_000;

interface CoordinatorLiveness {
  armed: boolean;
  lastBeatAt: number | null;
}

const L = globalThis as typeof globalThis & { __ccContinuousSweepCoordinator?: CoordinatorLiveness };

function coordinatorState(): CoordinatorLiveness {
  return (L.__ccContinuousSweepCoordinator ??= { armed: false, lastBeatAt: null });
}

export function armContinuousSweepCoordinator(): void {
  coordinatorState().armed = true;
}

export function markContinuousSweepBeat(nowMs?: number): void {
  const s = coordinatorState();
  s.armed = true;
  s.lastBeatAt = nowMs ?? Date.now();
}

export function continuousSweepCoordinatorAlive(nowMs?: number): boolean {
  const s = coordinatorState();
  if (!s.armed || s.lastBeatAt == null) return false;
  return (nowMs ?? Date.now()) - s.lastBeatAt < COORDINATOR_LIVENESS_TTL_MS;
}

export function resetContinuousSweepCoordinatorForTests(): void {
  delete L.__ccContinuousSweepCoordinator;
}
