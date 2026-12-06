import { db } from "@/lib/db";

export interface HistoryBucket {

  key: string;

  label: string;

  month: number;
  year: number;
}

const MONTH_NAMES = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
] as const;

const IST_OFFSET_MS = 5.5 * 3_600_000;

export function istNow(nowMs: number = Date.now()): { year: number; month: number } {
  const d = new Date(nowMs + IST_OFFSET_MS);
  return { year: d.getUTCFullYear(), month: d.getUTCMonth() + 1 };
}

export function monthBuckets(windowDays: number, nowMs: number = Date.now()): HistoryBucket[] {
  if (!Number.isFinite(windowDays) || windowDays < 28) return [];
  const { year: cy, month: cm } = istNow(nowMs);
  const out: HistoryBucket[] = [];

  const monthsBack = Math.round(windowDays / 30.4375);
  for (let i = monthsBack; i >= 1; i--) {

    let m = cm - i;
    let y = cy;
    while (m <= 0) {
      m += 12;
      y -= 1;
    }
    out.push({ key: `${y}-${String(m).padStart(2, "0")}`, label: `${MONTH_NAMES[m - 1]} ${y}`, month: m, year: y });
  }
  return out;
}

export function renderDatedQueries(templates: readonly string[], bucket: HistoryBucket): string[] {
  return templates.map((t) =>
    t.replaceAll("{month}", MONTH_NAMES[bucket.month - 1]).replaceAll("{year}", String(bucket.year)),
  );
}

export interface BackfillRunResult {
  searches: number;
  hits: number;
}

export interface BackfillProgress {

  done: string[];

  lastRunAt: string;

  lastResult: BackfillRunResult | null;

  persistedTotal: number;

  zeroHitSweeps?: Record<string, number>;
}

const EMPTY_PROGRESS: BackfillProgress = { done: [], lastRunAt: "", lastResult: null, persistedTotal: 0 };

const ZERO_HIT_RETRY_MAX = 2;

export async function loadBackfillProgress(storeKey: string): Promise<BackfillProgress> {
  try {
    const row = await db.appSetting.findUnique({ where: { key: storeKey } });
    if (!row?.value) return { ...EMPTY_PROGRESS };
    const parsed = JSON.parse(row.value) as Partial<BackfillProgress>;
    return {
      done: Array.isArray(parsed.done) ? parsed.done.filter((k) => typeof k === "string") : [],
      lastRunAt: typeof parsed.lastRunAt === "string" ? parsed.lastRunAt : "",
      lastResult: parsed.lastResult ?? null,
      persistedTotal: Number.isFinite(parsed.persistedTotal) ? Number(parsed.persistedTotal) : 0,
      zeroHitSweeps:
        parsed.zeroHitSweeps && typeof parsed.zeroHitSweeps === "object"
          ? Object.fromEntries(
              Object.entries(parsed.zeroHitSweeps)
                .filter(([k, v]) => typeof k === "string" && Number.isFinite(v))
                .map(([k, v]) => [k, Math.max(0, Math.floor(Number(v)))]),
            )
          : {},
    };
  } catch {
    return { ...EMPTY_PROGRESS };
  }
}

export async function pendingHistoryBuckets(
  storeKey: string,
  windowDays: number,
  nowMs: number = Date.now(),
): Promise<HistoryBucket[]> {
  const progress = await loadBackfillProgress(storeKey);
  const done = new Set(progress.done);

  const retryable = new Set(
    Object.entries(progress.zeroHitSweeps ?? {})
      .filter(([, n]) => n < ZERO_HIT_RETRY_MAX)
      .map(([k]) => k),
  );
  return monthBuckets(windowDays, nowMs).filter((b) => !done.has(b.key) || retryable.has(b.key));
}

export async function markHistoryBucketsSwept(
  storeKey: string,
  keys: readonly string[],
  result: BackfillRunResult,
  persistedDelta: number,
  perBucketHits?: Record<string, number>,
): Promise<void> {
  try {
    const prev = await loadBackfillProgress(storeKey);
    const zeroHitSweeps = { ...(prev.zeroHitSweeps ?? {}) };

    let done = prev.done;
    const newlyDone: string[] = [];
    for (const k of keys) {
      const hits = perBucketHits?.[k];
      if (hits != null && hits > 0) {
        newlyDone.push(k);
        delete zeroHitSweeps[k];
      } else if (hits != null && hits === 0) {

        const n = (zeroHitSweeps[k] ?? 0) + 1;
        zeroHitSweeps[k] = n;
        if (n >= ZERO_HIT_RETRY_MAX) newlyDone.push(k);
      } else {

        newlyDone.push(k);
      }
    }
    done = [...new Set([...done, ...newlyDone])];
    const next: BackfillProgress = {
      done,
      lastRunAt: new Date().toISOString(),
      lastResult: result,
      persistedTotal: prev.persistedTotal + Math.max(0, persistedDelta),
      zeroHitSweeps,
    };
    await db.appSetting.upsert({
      where: { key: storeKey },
      create: { key: storeKey, value: JSON.stringify(next) },
      update: { value: JSON.stringify(next) },
    });
  } catch (e) {
    console.warn(`[history-backfill] progress save failed (${storeKey}):`, (e as Error).message?.slice(0, 80));
  }
}

export interface BackfillStatus {

  doneMonths: number;

  pendingMonths: number;

  oldestPending: string | null;

  newestPending: string | null;
  lastRunAt: string;
  persistedTotal: number;
}

export async function backfillStatus(storeKey: string, windowDays: number, nowMs: number = Date.now()): Promise<BackfillStatus> {
  const [progress, pending] = await Promise.all([
    loadBackfillProgress(storeKey),
    pendingHistoryBuckets(storeKey, windowDays, nowMs),
  ]);
  return {
    doneMonths: progress.done.length,
    pendingMonths: pending.length,
    oldestPending: pending.length > 0 ? pending[0].label : null,
    newestPending: pending.length > 0 ? pending[pending.length - 1].label : null,
    lastRunAt: progress.lastRunAt,
    persistedTotal: progress.persistedTotal,
  };
}

export const BACKFILL_STORE_KEYS = {
  orders: "order-backfill-progress",
  insider: "insider-backfill-progress",
  corporateActions: "ca-backfill-progress",
} as const;

export const EVENT_HISTORY_WINDOW_DAYS = 1095;

export const BACKFILL_SEARCH_GAP_MS = 500;

export const BACKFILL_SEARCH_NUM = 8;
