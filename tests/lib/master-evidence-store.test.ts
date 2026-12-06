import { afterAll, beforeEach, describe, expect, mock, test } from "bun:test";

interface AppSettingRow {
  key: string;
  value: string;
  updatedAt: Date;
}

interface SnapshotRow {
  ticker: string;
  dateKey: string;
  lynchScore: number | null;
  mukherjeaScore: number | null;
  mastersConsensus: number | null;
}

const appSettingRows: AppSettingRow[] = [];

const appSettingUpserts: Array<{ key: string; value: string }> = [];
const scoreSnapshotRows: SnapshotRow[] = [];
const stockPriceRows: Array<{ ticker: string; dateKey: string; close: number }> = [];

const db = {
  appSetting: {
    findUnique: async (args?: { where?: { key?: string } }) => {
      const key = args?.where?.key;
      const row = appSettingRows.find((r) => r.key === key);
      return row ? { ...row } : null;
    },
    upsert: async (args: {
      where: { key: string };
      create: { key: string; value: string };
      update: { value: string };
    }) => {
      appSettingUpserts.push({ key: args.where.key, value: args.update.value });
      const existing = appSettingRows.find((r) => r.key === args.where.key);
      if (existing) existing.value = args.update.value;
      else appSettingRows.push({ key: args.create.key, value: args.create.value, updatedAt: new Date(0) });
      return {};
    },
  },
  scoreSnapshotRow: {

    findMany: async (args?: { where?: { dateKey?: { lte?: string; gt?: string } }; orderBy?: unknown; take?: number }) => {
      const cond = args?.where?.dateKey ?? {};
      let rows = scoreSnapshotRows.filter((r) => {
        if (cond.lte !== undefined && !(r.dateKey <= cond.lte)) return false;
        if (cond.gt !== undefined && !(r.dateKey > cond.gt)) return false;
        return true;
      });

      rows = [...rows].sort((a, b) =>
        a.dateKey < b.dateKey ? 1 : a.dateKey > b.dateKey ? -1 : a.ticker < b.ticker ? -1 : 1,
      );
      if (args?.take != null) rows = rows.slice(0, args.take);
      return rows.map((r) => ({ ...r }));
    },
  },
  stockPricePoint: {

    findMany: async (args?: { where?: { ticker?: string; dateKey?: { gte?: string } }; orderBy?: unknown; select?: unknown }) => {
      const ticker = args?.where?.ticker;
      const gte = args?.where?.dateKey?.gte;
      const rows = stockPriceRows
        .filter((p) => (ticker != null ? p.ticker === ticker : true))
        .filter((p) => (gte !== undefined ? p.dateKey >= gte : true))
        .sort((a, b) => (a.dateKey < b.dateKey ? -1 : 1));
      return rows.map((p) => ({ ...p }));
    },
  },
};

mock.module("@/lib/db", () => ({ db }));

mock.module(require.resolve("@/lib/db"), () => ({ db }));

const SUT_PATH = require.resolve("../../src/lib/market-data/master-evidence-store");
if (require.cache[SUT_PATH]) delete require.cache[SUT_PATH];
const {
  resolveForwardReturn,
  buildScoreEvidenceByHorizon,
  readMasterEvidenceStore,
  writeMasterEvidenceStore,
} = (await import(SUT_PATH + "?iso=master-evidence-store-test")) as typeof import("../../src/lib/market-data/master-evidence-store");

beforeEach(() => {
  appSettingRows.length = 0;
  appSettingUpserts.length = 0;
  scoreSnapshotRows.length = 0;
  stockPriceRows.length = 0;
});

afterAll(() => {
  mock.restore();
});

describe("resolveForwardReturn — the ONE nearest-close rule (45-day tolerance on both legs)", () => {
  test("a base close older than 45 days before the snapshot is too stale → null (never a guessed base)", () => {

    const closes = [
      { dateKey: "2025-04-16", close: 100 },
      { dateKey: "2025-12-02", close: 110 },
    ];
    expect(resolveForwardReturn(closes, "2025-06-01", 6)).toBeNull();
  });

  test("the first close at/after the target (within 45d) over the last close at/behind the snapshot → the pct move", () => {

    const closes = [
      { dateKey: "2025-06-01", close: 100 },
      { dateKey: "2025-11-20", close: 105 },
      { dateKey: "2025-12-02", close: 110 },
    ];
    expect(resolveForwardReturn(closes, "2025-06-01", 6)).toBeCloseTo(10, 12);
  });

  test("the first close past the 45-day window is too late → null (never guessed)", () => {
    const closes = [
      { dateKey: "2025-06-01", close: 100 },
      { dateKey: "2026-03-01", close: 120 },
    ];
    expect(resolveForwardReturn(closes, "2025-06-01", 6)).toBeNull();
  });

  test("a non-positive base → null (a zero close carries no return)", () => {
    const closes = [{ dateKey: "2025-06-01", close: 0 }];
    expect(resolveForwardReturn(closes, "2025-06-01", 6)).toBeNull();
  });

  test("the 12-month window rides the same 30.44-day execution month (target 2026-06-01 from 2025-06-01)", () => {

    const closes = [
      { dateKey: "2025-06-01", close: 100 },
      { dateKey: "2026-06-02", close: 130 },
    ];
    expect(resolveForwardReturn(closes, "2025-06-01", 12)).toBeCloseTo(30, 12);
  });
});

describe("buildScoreEvidenceByHorizon — the ONE per-horizon evidence builder", () => {

  const rows: Array<{ ticker: string; dateKey: string; lynchScore: number | null }> =
    Array.from({ length: 8 }, (_, i) => ({
      ticker: `T${i + 1}`,
      dateKey: "2025-01-01",
      lynchScore: (i + 1) * 10,
    }));
  const fwd6m = new Map<string, number | null>(rows.map((r, i) => [`${r.ticker}|${r.dateKey}`, i + 1]));

  const fwd12m = new Map<string, number | null>(rows.map((r, i) => [`${r.ticker}|${r.dateKey}`, i === 7 ? null : i + 1]));

  test("8 usable rows → the hand-computed decile spread, AUC and Spearman IC, one entry per horizon label", () => {
    const out = buildScoreEvidenceByHorizon(
      rows,
      new Map<string, ReadonlyMap<string, number | null>>([
        ["6m", fwd6m],
        ["12m", fwd12m],
      ]),
      [{ label: "6m" }, { label: "12m" }],
      "lynchScore",
    );

    expect(Object.keys(out)).toEqual(["6m", "12m"]);
    const six = out["6m"];

    expect(six).not.toBeNull();
    expect(six?.n).toBe(8);
    expect(six?.bottomDecileMedianPct).toBe(1);
    expect(six?.topDecileMedianPct).toBe(8);
    expect(six?.decileSpreadPct).toBe(7);

    expect(six?.topVsBottomWinRate).toBe(1);

    expect(six?.rankIc).toBe(1);

    expect(six?.note).toContain("top decile median 8% vs bottom 1% (spread 7pp)");
  });

  test("below the 8-row honesty floor (one unresolvable forward) → null — never a correlation from seven points", () => {
    const out = buildScoreEvidenceByHorizon(
      rows,
      new Map<string, ReadonlyMap<string, number | null>>([
        ["6m", fwd6m],
        ["12m", fwd12m],
      ]),
      [{ label: "6m" }, { label: "12m" }],
      "lynchScore",
    );

    expect(out["12m"]).toBeNull();
  });

  test("a row the master did NOT score (null cell) is never counted → the floor is not met → null", () => {
    const withOneUnscored: Array<{ ticker: string; dateKey: string; lynchScore: number | null }> = rows.map((r) =>
      r.ticker === "T4" ? { ...r, lynchScore: null } : r,
    );
    const out = buildScoreEvidenceByHorizon(
      withOneUnscored,
      new Map<string, ReadonlyMap<string, number | null>>([["6m", fwd6m]]),
      [{ label: "6m" }],
      "lynchScore",
    );

    expect(out["6m"]).toBeNull();
  });
});

describe("readMasterEvidenceStore — the tolerant AppSetting read", () => {
  test("an absent row reads as the honest EMPTY store (factor 1 for every master)", async () => {
    const block = await readMasterEvidenceStore();
    expect(block.store).toEqual({});
    expect(block.factors).toEqual([]);
    expect(block.updatedAt).toBeNull();
    expect(block.note).toContain("the master-evidence store is empty — the consensus weights ride the rule counts alone");
  });

  test("corrupted JSON reads as absent — the unreadable note, never a throw", async () => {
    appSettingRows.push({
      key: "master-evidence",
      value: "{damaged json — never parseable",
      updatedAt: new Date("2026-11-01T00:00:00Z"),
    });
    const block = await readMasterEvidenceStore();
    expect(block.store).toEqual({});
    expect(block.factors).toEqual([]);
    expect(block.updatedAt).toBeNull();
    expect(block.note).toBe("the master-evidence store was unreadable — treated as empty, never a guess");
  });

  test("a valid-but-partial store: 2 measured masters kept, the junk record dropped, factors computed by the reader", async () => {
    appSettingRows.push({
      key: "master-evidence",
      value: JSON.stringify({
        "coffee-can": { hitRate: 0.75, n: 20 },
        "peter-lynch": { hitRate: 0.7, n: 10 },
        "junk-master": { hitRate: "x", n: 5 },
      }),
      updatedAt: new Date("2026-11-01T00:00:00Z"),
    });
    const block = await readMasterEvidenceStore();
    expect(Object.keys(block.store)).toEqual(["coffee-can", "peter-lynch"]);

    expect(block.store["coffee-can"]).toEqual({ hitRate: 0.75, n: 20, rankIc: 0, decileSpreadPct: 0, horizonMonths: 12 });

    expect(block.factors.find((f) => f.ruleId === "coffee-can")?.factor).toBe(1.5);
    expect(block.factors.find((f) => f.ruleId === "peter-lynch")?.factor).toBe(1.2);
    expect(block.factors.find((f) => f.ruleId === "peter-lynch")?.hitRate).toBe(0.7);
    expect(block.factors.find((f) => f.ruleId === "coffee-can")?.n).toBe(20);

    expect(block.updatedAt).toBe("2026-11-01T00:00:00.000Z");
    expect(block.note).toContain("the store the consensus weights actually read (2 masters with measured evidence)");
  });
});

describe("writeMasterEvidenceStore — an empty ledger writes NOTHING", () => {
  test("an empty score-snapshot table → written:false, the ≥ 8-row honesty-floor reason, no upsert issued", async () => {
    const result = await writeMasterEvidenceStore();
    expect(result.written).toBe(false);
    expect(result.mastersWritten).toBe(0);
    expect(result.store).toEqual({});
    expect(result.factors).toEqual([]);
    expect(result.updatedAt).toBeNull();

    expect(result.reason).toContain("no master cleared the ≥ 8-row honesty floor on either horizon yet");
    expect(result.reason).toContain("nothing was written");
    expect(result.reason).toContain("the consensus keeps factor 1 for every master, honestly");

    expect(result.study.read.rowsRead).toBe(0);
    expect(result.study.read.capped).toBe(false);

    expect(appSettingUpserts).toHaveLength(0);
    expect(appSettingRows).toHaveLength(0);
  });
});
