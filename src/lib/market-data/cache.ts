interface Entry<T> {
  value: T;
  expiresAt: number;
  fetchedAt: number;

  approxBytes: number;
}

const MAX_ENTRIES = 60_000;

const MAX_APPROX_BYTES = (() => {
  const envMb = Number.parseInt(process.env.MARKET_DATA_CACHE_MAX_MB ?? "", 10);
  if (Number.isFinite(envMb) && envMb >= 8) return envMb * 1024 * 1024;
  return 500 * 1024 * 1024;
})();

let totalApproxBytes = 0;

function approxSize(value: unknown): number {
  try {
    const s = typeof value === "string" ? value : JSON.stringify(value);
    return s ? s.length * 2 : 64;
  } catch {
    return 64 * 1024;
  }
}

const store = new Map<string, Entry<unknown>>();

const IF_GLOBAL = globalThis as typeof globalThis & { __ccCacheInFlight?: Map<string, Promise<unknown>> };
IF_GLOBAL.__ccCacheInFlight ??= new Map();
const inFlight = IF_GLOBAL.__ccCacheInFlight;

function sweepExpired(now = Date.now()): number {
  let n = 0;
  for (const [k, e] of store) {

    if (now > e.expiresAt + Math.max(e.expiresAt - e.fetchedAt, 60_000)) {
      store.delete(k);
      totalApproxBytes -= e.approxBytes;
      n++;
    }
  }
  return n;
}

function evictIfNeeded(): void {
  if (store.size <= MAX_ENTRIES && totalApproxBytes <= MAX_APPROX_BYTES) return;
  sweepExpired();
  while (store.size > MAX_ENTRIES || totalApproxBytes > MAX_APPROX_BYTES) {
    const oldest = store.keys().next();
    if (oldest.done) break;
    const e = store.get(oldest.value);
    store.delete(oldest.value);
    if (e) totalApproxBytes -= e.approxBytes;
  }
}

export function cacheGet<T>(key: string): { value: T; fetchedAt: number; stale: boolean } | null {
  const e = store.get(key) as Entry<T> | undefined;
  if (!e) return null;
  const stale = Date.now() > e.expiresAt;
  return { value: e.value, fetchedAt: e.fetchedAt, stale };
}

export function cacheSet<T>(key: string, value: T, ttlMs: number): void {

  const prev = store.get(key);
  if (prev) totalApproxBytes -= prev.approxBytes;
  const approxBytes = approxSize(value);
  store.delete(key);
  store.set(key, { value, expiresAt: Date.now() + ttlMs, fetchedAt: Date.now(), approxBytes });
  totalApproxBytes += approxBytes;
  evictIfNeeded();
}

export async function cached<T>(
  key: string,
  ttlMs: number,
  loader: () => Promise<T>,
): Promise<{ value: T; fetchedAt: number; fromCache: boolean }> {
  const hit = cacheGet<T>(key);
  if (hit && !hit.stale) return { value: hit.value, fetchedAt: hit.fetchedAt, fromCache: true };

  const existing = inFlight.get(key) as Promise<{ value: T; fetchedAt: number; fromCache: boolean }> | undefined;
  if (existing) return existing;
  const run = Promise.resolve()
    .then(async (): Promise<{ value: T; fetchedAt: number; fromCache: boolean }> => {
      try {
        const value = await loader();
        cacheSet(key, value, ttlMs);
        return { value, fetchedAt: Date.now(), fromCache: false };
      } catch (err) {
        const staleHit = cacheGet<T>(key);
        if (staleHit) return { value: staleHit.value, fetchedAt: staleHit.fetchedAt, fromCache: true };
        throw err;
      } finally {
        inFlight.delete(key);
      }
    });
  inFlight.set(key, run);
  return run;
}

export function cacheClear(prefix?: string): number {
  let n = 0;
  for (const k of store.keys()) {
    if (!prefix || k.startsWith(prefix)) {

      const e = store.get(k);
      store.delete(k);
      if (e) totalApproxBytes -= e.approxBytes;
      n++;
    }
  }
  return n;
}

export function cacheDelete(key: string): boolean {
  const e = store.get(key);
  if (!e) return false;
  store.delete(key);
  totalApproxBytes -= e.approxBytes;
  return true;
}

export function cacheStats(): { entries: number; fresh: number; stale: number } {
  let fresh = 0;
  let stale = 0;
  for (const e of store.values()) {
    if (Date.now() > e.expiresAt) stale++;
    else fresh++;
  }
  return { entries: store.size, fresh, stale };
}

export function cacheApproxBytes(): number {
  return totalApproxBytes;
}

export const TTL = {
  quote: 60_000,
  quoteBatch: 45_000,
  fundamentals: 6 * 3600_000,
  profile: 24 * 3600_000,
  news: 30 * 60_000,
  search: 10 * 60_000,
  chart: 15 * 60_000,
  universe: 5 * 60_000,
} as const;
