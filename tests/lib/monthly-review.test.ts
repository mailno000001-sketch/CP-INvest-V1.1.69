import { afterAll, beforeEach, describe, expect, mock, test } from "bun:test";
import type { MasterEvidenceStoredBlock } from "../../src/lib/market-data/master-evidence-store";

interface SnapRow {
  ticker: string;
  createdAt: Date;
  dateKey: string;
  priceAtPrediction: number | null;
  horizonMonths: number;
  basePct: number | null;
  bearPct: number | null;
  bullPct: number | null;
  confidence: string;
  method: string;
  driversJson: string;
}

const snapRows: SnapRow[] = [];
const priceRows: Array<{ ticker: string; dateKey: string; close: number }> = [];
const settingRows: Array<{ key: string; value: string; updatedAt: Date }> = [];

let failSettingReads = false;

let evidenceBlock: MasterEvidenceStoredBlock = {
  store: {},
  updatedAt: null,
  factors: [],
  note: "stubbed by the harness",
};

const db = {
  predictionSnapshot: {

    findMany: async (args?: { orderBy?: unknown; take?: number }) => {
      const rows = [...snapRows].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
      return (args?.take != null ? rows.slice(0, args.take) : rows).map((r) => ({ ...r }));
    },
  },
  stockPricePoint: {

    findMany: async (args?: { where?: { ticker?: string }; orderBy?: unknown; select?: unknown }) => {
      const ticker = args?.where?.ticker;
      const rows = priceRows
        .filter((p) => (ticker != null ? p.ticker === ticker : true))
        .sort((a, b) => (a.dateKey < b.dateKey ? -1 : a.dateKey > b.dateKey ? 1 : 0));
      return rows.map((p) => ({ ...p }));
    },
  },
  appSetting: {

    findUnique: async (args?: { where?: { key?: string } }) => {
      if (failSettingReads) throw new Error("appSetting table unreadable");
      const key = args?.where?.key;
      const row = settingRows.find((r) => r.key === key);
      return row ? { ...row } : null;
    },
  },
};

mock.module("@/lib/db", () => ({ db }));

mock.module(require.resolve("@/lib/db"), () => ({ db }));

const realMes = await import("../../src/lib/market-data/master-evidence-store");

const evidenceStub = async (): Promise<MasterEvidenceStoredBlock> => ({
  store: { ...evidenceBlock.store },
  updatedAt: evidenceBlock.updatedAt,
  factors: evidenceBlock.factors.map((f) => ({ ...f })),
  note: evidenceBlock.note,
});
const mesMockFactory = () => ({
  ...realMes,
  readMasterEvidenceStore: evidenceStub,
});
mock.module("@/lib/market-data/master-evidence-store", mesMockFactory);
mock.module(require.resolve("@/lib/market-data/master-evidence-store"), mesMockFactory);

const SUT_PATH = require.resolve("../../src/lib/market-data/monthly-review");
if (require.cache[SUT_PATH]) delete require.cache[SUT_PATH];
const { isMonthlyReviewDay, buildMonthlyPredictionReview } = (await import(
  SUT_PATH + "?iso=monthly-review-test"
)) as typeof import("../../src/lib/market-data/monthly-review");

const NOW_MS = Date.parse("2026-06-01T00:00:00Z");

const seedMaturedCall = (): void => {
  snapRows.push({
    ticker: "ITC",
    createdAt: new Date("2025-01-01T00:00:00Z"),
    dateKey: "2025-01-01",
    priceAtPrediction: 100,
    horizonMonths: 12,
    basePct: 10,
    bearPct: -5,
    bullPct: 25,
    confidence: "HIGH",
    method: "forward-prediction",
    driversJson: "{}",
  });
  priceRows.push(

    { ticker: "ITC", dateKey: "2025-01-10", close: 100 },

    { ticker: "ITC", dateKey: "2025-03-20", close: 110 },
    { ticker: "ITC", dateKey: "2025-04-05", close: 115 },

    { ticker: "ITC", dateKey: "2025-06-30", close: 130 },

    { ticker: "ITC", dateKey: "2025-12-15", close: 140 },
  );
};

beforeEach(() => {
  snapRows.length = 0;
  priceRows.length = 0;
  settingRows.length = 0;
  failSettingReads = false;
  evidenceBlock = { store: {}, updatedAt: null, factors: [], note: "stubbed by the harness" };
});

afterAll(() => {
  mock.restore();
});

describe("isMonthlyReviewDay — the 1st-of-the-month truth table", () => {
  test("true only on the 1st (slice(8,10) === '01'): Jan 1st and Dec 1st pass", () => {
    expect(isMonthlyReviewDay("2026-01-01")).toBe(true);
    expect(isMonthlyReviewDay("2026-12-01")).toBe(true);
  });

  test("every other day of the month fails: the 2nd, mid-month, the last day", () => {
    expect(isMonthlyReviewDay("2026-01-02")).toBe(false);
    expect(isMonthlyReviewDay("2026-02-15")).toBe(false);
    expect(isMonthlyReviewDay("2026-12-31")).toBe(false);
  });
});

describe("buildMonthlyPredictionReview — the empty ledger", () => {
  test("an empty prediction store renders the honest 'no number is invented' page, never a silence", async () => {
    const review = await buildMonthlyPredictionReview(NOW_MS);
    const joined = review.lines.join("\n");

    expect(review.lines[0]).toBe("MONTHLY PREDICTION REVIEW — the terminal's own measured record, one honest page.");

    expect(joined).toContain("The prediction ledger is empty or unreadable — no stored calls have matured yet.");
    expect(joined).toContain("no number is invented to fill this page.");

    expect(joined).not.toContain("-month checkpoint:");

    expect(joined).toContain("LEARNED WEIGHTS: none learned yet — the engine runs unweighted");
    expect(joined).toContain("BIAS CORRECTIONS: none measured yet — no bucket has cleared the 10-sample floor.");

    expect(joined).toContain("MASTER EVIDENCE: no master has cleared the 5-row honesty floor yet");

    expect(joined).toContain("RITUAL NOTE: this page regenerates on the 1st of every month");

    expect(review.generatedAt).toBe("2026-06-01T00:00:00.000Z");
    expect(review.note).toContain("one honest page on the 1st of each month");
  });
});

describe("buildMonthlyPredictionReview — one matured call renders the ledger", () => {
  test("the 3/6/12-month checkpoint lines render in the exact h/n format; the pending 24-month rung renders nothing", async () => {
    seedMaturedCall();
    const review = await buildMonthlyPredictionReview(NOW_MS);
    const joined = review.lines.join("\n");

    expect(joined).toContain("3-month checkpoint: 1/1 direction hits (100.0% ± 98.0pp coin band)");
    expect(joined).toContain("6-month checkpoint: 1/1 direction hits (100.0% ± 98.0pp coin band)");
    expect(joined).toContain("12-month checkpoint: 1/1 direction hits (100.0% ± 98.0pp coin band)");

    expect(joined).not.toContain("24-month checkpoint:");

    expect(joined).not.toContain("The prediction ledger is empty or unreadable");

    expect(joined).toContain("VERDICT: 12-month checks: direction called correctly in 100.0% of 1 matured case (a coin flip is 50%)");

    expect(joined).toContain("BRIER SKILL: Brier skill score 0.889 over 3 matured banded calls");

    expect(joined).toContain("METHOD LEAGUE: 12-month engine call 100.0% of 1");
  });

  test("the master-evidence consumption: a measured store renders the 'N of 5 masters' line with the factor list", async () => {
    seedMaturedCall();
    evidenceBlock = {
      store: {
        "coffee-can": { hitRate: 0.75, n: 20 },
        "peter-lynch": { hitRate: 0.7, n: 10 },
      },
      updatedAt: "2026-05-01T00:00:00.000Z",
      factors: [
        { ruleId: "coffee-can", hitRate: 0.75, n: 20, factor: 1.5 },
        { ruleId: "peter-lynch", hitRate: 0.7, n: 10, factor: 1.2 },
      ],
      note: "the store the consensus weights actually read (2 masters with measured evidence)",
    };
    const review = await buildMonthlyPredictionReview(NOW_MS);
    const joined = review.lines.join("\n");
    expect(joined).toContain("MASTER EVIDENCE: 2 of 5 masters evidence-weighted in the consensus");
    expect(joined).toContain("coffee-can ×1.50");
    expect(joined).toContain("peter-lynch ×1.20");

    expect(joined).not.toContain("no master has cleared the 8-row honesty floor yet");
  });
});

describe("buildMonthlyPredictionReview — the learned surfaces degrade honestly", () => {
  test("appSetting reads throwing → the 'store unreadable' notes; the ledger and the ritual note still render", async () => {
    seedMaturedCall();
    failSettingReads = true;
    const review = await buildMonthlyPredictionReview(NOW_MS);
    const joined = review.lines.join("\n");

    expect(joined).toContain("LEARNED WEIGHTS: store unreadable — reported as none this month (never guessed).");
    expect(joined).toContain("BIAS CORRECTIONS: store unreadable — reported as none this month (never guessed).");

    expect(joined).toContain("12-month checkpoint: 1/1 direction hits");

    expect(joined).toContain("MASTER EVIDENCE: no master has cleared the 5-row honesty floor yet");
    expect(joined).not.toContain("MASTER EVIDENCE: store unreadable");

    expect(joined).toContain("RITUAL NOTE: this page regenerates on the 1st of every month");
  });
});
