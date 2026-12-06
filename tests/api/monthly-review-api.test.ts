import { afterAll, beforeEach, describe, expect, mock, test } from "bun:test";
import { fakeTable, type Row } from "../helpers/fake-prisma-table";

let reviewFixture: Record<string, unknown> = {};
let goalStateFixture: Record<string, unknown> = {};
let evidenceFixture: Record<string, unknown> = {};
let createdDiary: Array<Record<string, unknown>> = [];
let reviewCalls = 0;
let goalCalls = 0;
let dbThrows = false;

const diaryRows: Array<Row & { monthKey: string }> = [];

const db = {
  monthlyDiaryRow: {
    findUnique: async (q: { where: Row }) => {
      if (dbThrows) throw new Error("diary locked");
      const hit = diaryRows.find((r) => r.monthKey === q.where.monthKey);
      return hit ? { ...hit } : null;
    },
    create: async (q: { data: Record<string, unknown> }) => {
      createdDiary.push({ ...q.data });
      return { id: "diary-1" };
    },
  },
  predictionSnapshot: fakeTable([]),
  stockPricePoint: fakeTable([]),
  weightLearnLog: fakeTable([
    { createdAt: new Date("2026-11-20T10:00:00Z"), summary: "learn attempt [challenge] DM+DSR gate passed · champion kept" },
    { createdAt: new Date("2026-10-05T10:00:00Z"), summary: "learn attempt plain" },
  ]),
};

const realMonthlyModule = await import("../../src/lib/market-data/monthly-review");
const realMonthlyModuleSnapshot = { ...realMonthlyModule };
const monthlyModule = () => ({
  ...realMonthlyModule,
  buildMonthlyPredictionReview: async () => {
    reviewCalls++;
    return JSON.parse(JSON.stringify(reviewFixture));
  },
});

const realGoalService = await import("../../src/lib/goal-service");
const realGoalServiceSnapshot = { ...realGoalService };
const goalService = () => ({
  ...realGoalService,
  computeGoalState: async () => {
    goalCalls++;
    return JSON.parse(JSON.stringify(goalStateFixture));
  },
});

const realPillarEngine = await import("../../src/lib/engine/pillar-evidence");
const realPillarEngineSnapshot = { ...realPillarEngine };
const pillarEngine = () => ({
  ...realPillarEngine,
  buildPillarEvidence: (rows: Array<Record<string, unknown>>, misses: Array<Record<string, unknown>>) => ({
    categories: rows.length,
    misses: misses.length,
    ...evidenceFixture,
  }),
});

const realTaxonomyEngine = await import("../../src/lib/engine/error-taxonomy");
const realTaxonomyEngineSnapshot = { ...realTaxonomyEngine };
const taxonomyEngine = () => ({
  ...realTaxonomyEngine,
  classifyMaturedPrediction: (_input: Record<string, unknown>) => ({ tag: "sign-flip" }),
});

const realAccuracyEngine = await import("../../src/lib/engine/prediction-accuracy");
const realAccuracyEngineSnapshot = { ...realAccuracyEngine };
const accuracyEngine = () => ({
  ...realAccuracyEngine,
  checkpointDate: (createdAt: Date, months: number) => new Date(createdAt.getTime() + months * 30 * 86_400_000),
  resolveNearestCloseMove: (input: { points: Array<Record<string, unknown>> }) => (input.points.length ? 12.5 : null),
});

const realDbModule = await import("../../src/lib/db");
const realDbModuleSnapshot = { ...realDbModule };
mock.module("@/lib/db", () => ({ db }));
mock.module(require.resolve("@/lib/db"), () => ({ db }));
mock.module("@/lib/market-data/monthly-review", monthlyModule);
mock.module(require.resolve("@/lib/market-data/monthly-review"), monthlyModule);
mock.module("@/lib/goal-service", goalService);
mock.module(require.resolve("@/lib/goal-service"), goalService);
mock.module("@/lib/engine/pillar-evidence", pillarEngine);
mock.module(require.resolve("@/lib/engine/pillar-evidence"), pillarEngine);
mock.module("@/lib/engine/error-taxonomy", taxonomyEngine);
mock.module(require.resolve("@/lib/engine/error-taxonomy"), taxonomyEngine);
mock.module("@/lib/engine/prediction-accuracy", accuracyEngine);
mock.module(require.resolve("@/lib/engine/prediction-accuracy"), accuracyEngine);

const monthKeyNow = (): string => new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 7);

const { GET } = await import("../../src/app/api/monthly-review/route");
afterAll(() => {
  mock.module("@/lib/market-data/monthly-review", () => ({ ...realMonthlyModuleSnapshot }));
  mock.module(require.resolve("@/lib/market-data/monthly-review"), () => ({ ...realMonthlyModuleSnapshot }));
  mock.module("@/lib/goal-service", () => ({ ...realGoalServiceSnapshot }));
  mock.module(require.resolve("@/lib/goal-service"), () => ({ ...realGoalServiceSnapshot }));
  mock.module("@/lib/engine/pillar-evidence", () => ({ ...realPillarEngineSnapshot }));
  mock.module(require.resolve("@/lib/engine/pillar-evidence"), () => ({ ...realPillarEngineSnapshot }));
  mock.module("@/lib/engine/error-taxonomy", () => ({ ...realTaxonomyEngineSnapshot }));
  mock.module(require.resolve("@/lib/engine/error-taxonomy"), () => ({ ...realTaxonomyEngineSnapshot }));
  mock.module("@/lib/engine/prediction-accuracy", () => ({ ...realAccuracyEngineSnapshot }));
  mock.module(require.resolve("@/lib/engine/prediction-accuracy"), () => ({ ...realAccuracyEngineSnapshot }));
  mock.module("@/lib/db", () => ({ ...realDbModuleSnapshot }));
  mock.module(require.resolve("@/lib/db"), () => ({ ...realDbModuleSnapshot }));
});


beforeEach(() => {
  reviewFixture = { rows: [{ section: "calls" }], verdict: "mixed month" };
  goalStateFixture = {
    asOfKey: "2026-12-04",
    valuation: { corpus: 1750000, invested: 1500000 },
    requiredCagrNowPct: 14.2,
    pathPercentile: 48,
    pGoalPct: 61,
    pGoalPrimaryPct: 58,
    pGoalPrimaryBasis: "monte-carlo",
    pGoalPrimaryNote: "primary basis note",
    xirrOverallPct: 9.1,
    xirrExcess3yPct: 2.3,
    phaseLabel: "ACCUMULATION",
    alertFlags: [],
    levers: [],
  };
  evidenceFixture = { pillars: [] };
  createdDiary = [];
  reviewCalls = 0;
  goalCalls = 0;
  dbThrows = false;
  diaryRows.length = 0;
});

describe("GET /api/monthly-review — the 40-year diary entry", () => {
  test("fresh month → review built, goal leg attached, diary row persisted once", async () => {
    const res = await GET();
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      monthKey: string;
      persisted: boolean;
      generatedAtKey: string;
      review: Record<string, unknown>;
      goal: Record<string, unknown> | null;
      evidence: Record<string, unknown> | null;
      challenge: { attempts: number; lastLogLine: string | null; note: string };
      note: string;
    };
    expect(body.monthKey).toBe(monthKeyNow());
    expect(body.persisted).toBe(true);
    expect(body.review).toEqual(reviewFixture);
    expect(body.goal).toMatchObject({ corpus: 1750000, invested: 1500000, phaseLabel: "ACCUMULATION" });
    expect(body.challenge.attempts).toBe(2);
    expect(body.challenge.lastLogLine).toContain("[challenge]");
    expect(body.note).toContain("written once");
    expect(createdDiary).toHaveLength(1);
    expect(createdDiary[0].monthKey).toBe(body.monthKey);
    expect(reviewCalls).toBe(1);
    expect(goalCalls).toBe(1);
  });

  test("already-written month → the stored page replayed, nothing rebuilt", async () => {
    const key = monthKeyNow();
    diaryRows.push({
      monthKey: key,
      generatedAtKey: "2026-12-01",
      reviewJson: JSON.stringify({ verdict: "stored verdict" }),
      goalJson: JSON.stringify({ corpus: 99 }),
      evidenceJson: JSON.stringify({ stored: true }),
      challengeJson: JSON.stringify({ attempts: 1, lastLogLine: null, note: "stored note" }),
    });
    const res = await GET();
    expect(res.status).toBe(200);
    const body = (await res.json()) as { monthKey: string; persisted: boolean; generatedAtKey: string; review: Record<string, unknown>; goal: Record<string, unknown>; evidence: Record<string, unknown>; note: string };
    expect(body.persisted).toBe(true);
    expect(body.generatedAtKey).toBe("2026-12-01");
    expect(body.review).toEqual({ verdict: "stored verdict" });
    expect(body.goal).toEqual({ corpus: 99 });
    expect(body.evidence).toEqual({ stored: true });
    expect(body.note).toContain("first-observation-wins");
    expect(reviewCalls).toBe(0);
    expect(goalCalls).toBe(0);
    expect(createdDiary).toHaveLength(0);
  });

  test("empty matured snapshot set → evidence stays the empty-panel honest shape", async () => {
    const res = await GET();
    expect(res.status).toBe(200);
    const body = (await res.json()) as { evidence: Record<string, unknown> | null };
    expect(body.evidence).toMatchObject({ categories: 0, misses: 0, pillars: [] });
  });

  test("review build failure → honest 500", async () => {
    dbThrows = true;
    const res = await GET();
    expect(res.status).toBe(500);
    expect((await res.json() as { ok: boolean; error: string }).error).toBe("Failed to build the monthly review");
  });
});

