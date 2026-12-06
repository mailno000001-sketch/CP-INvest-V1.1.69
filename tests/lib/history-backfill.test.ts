import { beforeEach, describe, expect, mock, test } from "bun:test";

import type { HistoryBucket } from "../../src/lib/market-data/history-backfill";

let settings: Map<string, string> = new Map();

const db = {
  appSetting: {
    findUnique: async ({ where }: { where: { key: string } }) =>
      settings.has(where.key) ? { key: where.key, value: settings.get(where.key) } : null,
    upsert: async ({ where, create }: { where: { key: string }; create: { key: string; value: string } }) => {
      settings.set(where.key, create.value);
      return { key: where.key, value: create.value };
    },
  },
};

mock.module("@/lib/db", () => ({ db }));
mock.module(require.resolve("../../src/lib/db"), () => ({ db }));

const HB_PATH = require.resolve("../../src/lib/market-data/history-backfill");
const hb = await import(HB_PATH + "?iso=history-backfill-test");
mock.module(HB_PATH, () => hb);
if (require.cache[HB_PATH]) delete require.cache[HB_PATH];

const {
  monthBuckets,
  renderDatedQueries,
  pendingHistoryBuckets,
  markHistoryBucketsSwept,
  loadBackfillProgress,
  backfillStatus,
  BACKFILL_STORE_KEYS,
  EVENT_HISTORY_WINDOW_DAYS,
} = hb;

const _DAY = 86_400_000;

const NOW = Date.parse("2026-10-12T06:00:00Z");

beforeEach(() => {
  settings = new Map();
});

describe("history-backfill — monthBuckets (the calendar-month window)", () => {
  test("a 3-year window → the last 36 months, oldest first, current month excluded (the partial oldest month included whole)", () => {
    const buckets = monthBuckets(1095, NOW);

    expect(buckets).toHaveLength(36);
    expect(buckets[0]).toMatchObject({ key: "2023-10", label: "October 2023", month: 10, year: 2023 });
    expect(buckets[buckets.length - 1]).toMatchObject({ key: "2026-09", label: "September 2026" });

    const keys = buckets.map((b: HistoryBucket) => b.key);
    expect(new Set(keys).size).toBe(keys.length);
    expect([...keys].sort()).toEqual(keys);
  });

  test("year rollovers walk correctly (Jan → Dec of the previous year)", () => {
    const buckets = monthBuckets(90, NOW);
    const keys = buckets.map((b: HistoryBucket) => b.key);

    expect(keys).toEqual(["2026-07", "2026-08", "2026-09"]);

    const jan = monthBuckets(62, Date.parse("2026-01-15T06:00:00Z"));
    expect(jan.map((b: HistoryBucket) => b.key)).toEqual(["2025-11", "2025-12"]);
  });

  test("degenerate windows → empty (never a fabricated bucket)", () => {
    expect(monthBuckets(0, NOW)).toEqual([]);
    expect(monthBuckets(-30, NOW)).toEqual([]);
  });
});

describe("history-backfill — renderDatedQueries (the date anchors)", () => {
  test("{month} and {year} placeholders are replaced with the bucket's real month name + year", () => {
    const queries = renderDatedQueries(
      ['India listed company order wins crore {month} {year}'],
      { key: "2025-03", label: "March 2025", month: 3, year: 2025 },
    );
    expect(queries).toEqual(["India listed company order wins crore March 2025"]);
  });

  test("every template renders (the battery per bucket)", () => {
    const queries = renderDatedQueries(["a {month} {year}", "b {year} {month}"], {
      key: "2024-12",
      label: "December 2024",
      month: 12,
      year: 2024,
    });
    expect(queries).toEqual(["a December 2024", "b 2024 December"]);
  });
});

describe("history-backfill — the progress store", () => {
  test("a fresh store → the whole window is pending", async () => {
    const pending = await pendingHistoryBuckets(BACKFILL_STORE_KEYS.orders, 1095, NOW);
    expect(pending).toHaveLength(36);
    expect(pending[0].label).toBe("October 2023");
  });

  test("markHistoryBucketsSwept → the marked months leave the pending list (searched once, never repeated)", async () => {
    const pending = await pendingHistoryBuckets(BACKFILL_STORE_KEYS.orders, 1095, NOW);
    await markHistoryBucketsSwept(BACKFILL_STORE_KEYS.orders, [pending[0].key, pending[1].key], { searches: 4, hits: 31 }, 0);
    const after = await pendingHistoryBuckets(BACKFILL_STORE_KEYS.orders, 1095, NOW);
    expect(after).toHaveLength(34);
    expect(after.map((b: HistoryBucket) => b.key)).not.toContain(pending[0].key);

    const p = await loadBackfillProgress(BACKFILL_STORE_KEYS.orders);
    expect(p.done).toHaveLength(2);
    expect(p.lastResult).toEqual({ searches: 4, hits: 31 });
    expect(p.persistedTotal).toBe(0);
    expect(typeof p.lastRunAt).toBe("string");
  });

  test("persistedTotal accumulates across runs (the advisory counter)", async () => {
    await markHistoryBucketsSwept(BACKFILL_STORE_KEYS.insider, ["2025-01"], { searches: 2, hits: 10 }, 5);
    await markHistoryBucketsSwept(BACKFILL_STORE_KEYS.insider, [], { searches: 0, hits: 0 }, 7);
    const p = await loadBackfillProgress(BACKFILL_STORE_KEYS.insider);
    expect(p.persistedTotal).toBe(12);
  });

  test("backfillStatus — the owner-facing summary (done vs pending span)", async () => {
    const st0 = await backfillStatus(BACKFILL_STORE_KEYS.corporateActions, 1095, NOW);
    expect(st0.pendingMonths).toBe(36);
    expect(st0.doneMonths).toBe(0);
    expect(st0.oldestPending).toBe("October 2023");
    expect(st0.newestPending).toBe("September 2026");

    await markHistoryBucketsSwept(BACKFILL_STORE_KEYS.corporateActions, ["2023-10", "2023-11"], { searches: 4, hits: 9 }, 3);
    const st1 = await backfillStatus(BACKFILL_STORE_KEYS.corporateActions, 1095, NOW);
    expect(st1.doneMonths).toBe(2);
    expect(st1.pendingMonths).toBe(34);
    expect(st1.oldestPending).toBe("December 2023");
    expect(st1.persistedTotal).toBe(3);
  });

  test("trackers get SEPARATE progress stores (one tracker's backfill never marks another's)", async () => {
    await markHistoryBucketsSwept(BACKFILL_STORE_KEYS.orders, ["2025-01"], { searches: 2, hits: 5 }, 0);
    const insiderPending = await pendingHistoryBuckets(BACKFILL_STORE_KEYS.insider, 1095, NOW);
    expect(insiderPending.map((b: HistoryBucket) => b.key)).toContain("2025-01");
  });

  test("the window constant is the owner's 3-year order (2026-10-12)", () => {
    expect(EVENT_HISTORY_WINDOW_DAYS).toBe(1095);
  });
});
