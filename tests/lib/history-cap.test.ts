import { beforeEach, describe, expect, mock, test } from "bun:test";

const appSettingRows = new Map<string, { key: string; value: string }>();
const deleteManyCalls: Array<{ where: Record<string, unknown> }> = [];

const makeModel = (name: string) => ({
  deleteMany: async (args: { where: Record<string, unknown> }) => {
    deleteManyCalls.push({ where: { ...args.where, __model: name } });
    return { count: 1 };
  },
});

const db = {
  appSetting: {
    findUnique: async ({ where }: { where: { key: string } }) => appSettingRows.get(where.key) ?? null,
    upsert: async ({ where, update, create }: { where: { key: string }; update: { value: string }; create: { key: string; value: string } }) => {
      appSettingRows.set(where.key, { key: where.key, value: update ? update.value : create.value });
      return appSettingRows.get(where.key);
    },
  },
  stockPricePoint: makeModel("stockPricePoint"),
  fundNavPoint: makeModel("fundNavPoint"),
  sectorIndexPoint: makeModel("sectorIndexPoint"),
  marketIndicatorPoint: makeModel("marketIndicatorPoint"),
  marketFlowDay: makeModel("marketFlowDay"),
  benchmarkRow: makeModel("benchmarkRow"),
  deliveryStatRow: makeModel("deliveryStatRow"),
  bhavcopyArchiveRow: makeModel("bhavcopyArchiveRow"),
  foBhavcopyRow: makeModel("foBhavcopyRow"),
  slbBhavcopyRow: makeModel("slbBhavcopyRow"),
  bseBhavcopyRow: makeModel("bseBhavcopyRow"),
  bseDeliveryRow: makeModel("bseDeliveryRow"),
  fpiSectorFlowDay: makeModel("fpiSectorFlowDay"),
  googleTrendRow: makeModel("googleTrendRow"),
  shortInterestRow: makeModel("shortInterestRow"),
  participantOiRow: makeModel("participantOiRow"),
  bulkBlockDeal: makeModel("bulkBlockDeal"),
  fnoBanRow: makeModel("fnoBanRow"),
  analystEstimateSnapshot: makeModel("analystEstimateSnapshot"),
  predictionSnapshot: makeModel("predictionSnapshot"),
  sentimentSnapshot: makeModel("sentimentSnapshot"),
  orderWin: makeModel("orderWin"),
  sastTrade: makeModel("sastTrade"),
  corporateActionRow: makeModel("corporateActionRow"),
  announcement: makeModel("announcement"),
  dividendEvent: makeModel("dividendEvent"),
  mfDividendEvent: makeModel("mfDividendEvent"),
  surveillanceFlagHistory: makeModel("surveillanceFlagHistory"),
};

mock.module("@/lib/db", () => ({ db }));
mock.module(require.resolve("@/lib/db"), () => ({ db }));

const {
  HISTORY_CAP_YEARS,
  MF_HISTORY_CAP_YEARS,
  HISTORY_CAP_PRUNE_COOLDOWN_MS,
  historyCapDateKey,
  historyCapDate,
  historyCapYearFloor,
  clampFetchStartToCap,
  clampDateKeyToCap,
  pruneHistoryOlderThanCap,
} = await import(require.resolve("../../src/lib/market-data/history-cap") + "?iso=history-cap-test");

describe("the 12-year rolling window — constants", () => {
  test("the cap is 12 years for stocks AND funds (no rule needs more than 10 — 12 is the safety margin)", () => {
    expect(HISTORY_CAP_YEARS).toBe(12);
    expect(MF_HISTORY_CAP_YEARS).toBe(12);
    expect(HISTORY_CAP_PRUNE_COOLDOWN_MS).toBe(12 * 60 * 60_000);
  });
});

describe("historyCapDateKey / historyCapDate / historyCapYearFloor", () => {
  test("the cutoff key is exactly 12 years before a fixed now", () => {
    const now = new Date("2026-12-05T10:30:00.000Z");
    expect(historyCapDateKey(now)).toBe("2014-12-05");
    const cap = historyCapDate(now);
    expect(cap.getUTCFullYear()).toBe(2014);
    expect(historyCapYearFloor(now)).toBe(2014);
  });
});

describe("clampFetchStartToCap — the fetch-side law", () => {
  test("a start inside the window is kept untouched", () => {
    const now = new Date("2026-12-05T10:30:00.000Z");
    const start = new Date("2020-01-01T00:00:00.000Z");
    const res = clampFetchStartToCap(start, now);
    expect(res.clamped).toBe(false);
    expect(res.start.getTime()).toBe(start.getTime());
  });

  test("a start older than 12 years is pulled up to the cap", () => {
    const now = new Date("2026-12-05T10:30:00.000Z");
    const start = new Date("1995-06-15T00:00:00.000Z");
    const res = clampFetchStartToCap(start, now);
    expect(res.clamped).toBe(true);
    expect(res.start.getTime()).toBe(historyCapDate(now).getTime());
  });

  test("null / invalid starts resolve to the cap itself (unclamped)", () => {
    const now = new Date("2026-12-05T10:30:00.000Z");
    expect(clampFetchStartToCap(null, now).start.getTime()).toBe(historyCapDate(now).getTime());
    expect(clampFetchStartToCap("not-a-date", now).start.getTime()).toBe(historyCapDate(now).getTime());
    expect(clampFetchStartToCap(0, now).clamped).toBe(true);
  });
});

describe("clampDateKeyToCap — the dateKey variant", () => {
  test("an old key is raised to the cap; a fresh key is kept", () => {
    const now = new Date("2026-12-05T10:30:00.000Z");
    expect(clampDateKeyToCap("2001-02-03", now)).toBe("2014-12-05");
    expect(clampDateKeyToCap("2026-01-01", now)).toBe("2026-01-01");
    expect(clampDateKeyToCap(null, now)).toBe("2014-12-05");
  });
});

describe("pruneHistoryOlderThanCap — the rolling delete", () => {
  beforeEach(() => {
    appSettingRows.clear();
    deleteManyCalls.length = 0;
  });

  test("a fresh run prunes every registered table by its own date field and stamps the memo", async () => {
    const res = await pruneHistoryOlderThanCap({ force: true, now: new Date("2026-12-05T10:30:00.000Z") });
    expect(res.skipped).toBe(false);
    expect(res.cutoffKey).toBe("2014-12-05");
    expect(res.totalDeleted).toBeGreaterThan(0);
    expect(res.failed).toHaveLength(0);
    const stockCall = deleteManyCalls.find((c) => c.where.__model === "stockPricePoint");
    expect(stockCall).toBeDefined();
    expect((stockCall!.where as { dateKey?: { lt?: string } }).dateKey!.lt).toBe("2014-12-05");
    const orderCall = deleteManyCalls.find((c) => c.where.__model === "orderWin");
    expect((orderCall!.where as { occurredAt?: unknown }).occurredAt).toBeDefined();
    const survCall = deleteManyCalls.find((c) => c.where.__model === "surveillanceFlagHistory");
    expect((survCall!.where as { lastSeenKey?: { lt?: string } }).lastSeenKey!.lt).toBe("2014-12-05");
    expect(appSettingRows.get("historyCapLastPruneAt")).toBeDefined();
  });

  test("user records are NEVER in the prune set (no holdings, watchlist, paper orders, journal, sales)", async () => {
    await pruneHistoryOlderThanCap({ force: true, now: new Date("2026-12-05T10:30:00.000Z") });
    const models = deleteManyCalls.map((c) => c.where.__model);
    for (const forbidden of ["holding", "watchlistItem", "paperOrder", "paperAccount", "decisionJournalEntry", "saleRecord", "fundLot", "fundSale", "tradeLot", "portfolio"]) {
      expect(models).not.toContain(forbidden);
    }
  });

  test("the 12h cooldown holds: a second run inside the window skips", async () => {
    const now = new Date("2026-12-05T10:30:00.000Z");
    const first = await pruneHistoryOlderThanCap({ force: true, now });
    expect(first.skipped).toBe(false);
    const second = await pruneHistoryOlderThanCap({ now: new Date(now.getTime() + 60 * 60_000) });
    expect(second.skipped).toBe(true);
    expect(second.skipReason).toContain("cooldown");
    const afterCooldown = await pruneHistoryOlderThanCap({ now: new Date(now.getTime() + 13 * 60 * 60_000) });
    expect(afterCooldown.skipped).toBe(false);
  });

  test("a table failure is reported honestly, never thrown", async () => {
    const orig = db.stockPricePoint.deleteMany;
    (db.stockPricePoint as { deleteMany: unknown }).deleteMany = async () => {
      throw new Error("disk exploded");
    };
    const res = await pruneHistoryOlderThanCap({ force: true, now: new Date("2026-12-05T10:30:00.000Z") });
    (db.stockPricePoint as { deleteMany: unknown }).deleteMany = orig;
    expect(res.failed.some((f: string) => f.startsWith("stockPricePoint"))).toBe(true);
    expect(res.failed.some((f: string) => f.includes("disk exploded"))).toBe(true);
  });
});
