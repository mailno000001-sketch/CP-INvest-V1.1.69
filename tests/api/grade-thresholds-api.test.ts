import { afterAll, beforeEach, describe, expect, mock, test } from "bun:test";

const GRADE_THRESHOLDS = { A: 85, B: 70, C: 55, D: 40 };

let readFixture: { rows: Array<{ ii: number | null; realized12mPct: number | null }>; rowsRead: number; distinctTickers: number; rowsRealized: number; note: string } = {
  rows: [],
  rowsRead: 0,
  distinctTickers: 0,
  rowsRealized: 0,
  note: "",
};
let evidenceFixture: Record<string, unknown> = {};
let evidenceCalls: Array<{ rows: Array<{ score: number | null; realizedForwardPct: number | null }> }> = [];
let readThrows = false;

const realScoringRowsModule = await import("../../src/lib/market-data/scoring-outcome-rows");
const realScoringRowsModuleSnapshot = { ...realScoringRowsModule };
const scoringRowsModule = () => ({
  ...realScoringRowsModule,
  readScoringOutcomeRows: async () => {
    if (readThrows) throw new Error("snapshot table locked");
    return { ...readFixture, rows: [...readFixture.rows] };
  },
});

const realGradeThresholdsModule = await import("../../src/lib/engine/grade-thresholds");
const realGradeThresholdsModuleSnapshot = { ...realGradeThresholdsModule };
const gradeThresholdsModule = () => ({
  ...realGradeThresholdsModule,
  GRADE_THRESHOLDS,
  gradeThresholdsEvidence: (input: { rows: Array<{ score: number | null; realizedForwardPct: number | null }> }) => {
    evidenceCalls.push(input);
    return { ...evidenceFixture };
  },
});

mock.module("@/lib/market-data/scoring-outcome-rows", scoringRowsModule);
mock.module(require.resolve("@/lib/market-data/scoring-outcome-rows"), scoringRowsModule);
mock.module("@/lib/engine/grade-thresholds", gradeThresholdsModule);
mock.module(require.resolve("@/lib/engine/grade-thresholds"), gradeThresholdsModule);

const { GET } = await import("../../src/app/api/grade-thresholds/route");
afterAll(() => {
  mock.module("@/lib/market-data/scoring-outcome-rows", () => ({ ...realScoringRowsModuleSnapshot }));
  mock.module(require.resolve("@/lib/market-data/scoring-outcome-rows"), () => ({ ...realScoringRowsModuleSnapshot }));
  mock.module("@/lib/engine/grade-thresholds", () => ({ ...realGradeThresholdsModuleSnapshot }));
  mock.module(require.resolve("@/lib/engine/grade-thresholds"), () => ({ ...realGradeThresholdsModuleSnapshot }));
});


beforeEach(() => {
  readFixture = {
    rows: [
      { ii: 72, realized12mPct: 14.5 },
      { ii: 51, realized12mPct: -3.2 },
    ],
    rowsRead: 2,
    distinctTickers: 2,
    rowsRealized: 2,
    note: "read the stored snapshots",
  };
  evidenceFixture = { bins: 4, monotonic: true };
  evidenceCalls = [];
  readThrows = false;
});

describe("GET /api/grade-thresholds — the evidence panel", () => {
  test("rows mapped to score/realized pairs, thresholds + read stats relayed", async () => {
    const res = await GET();
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      evidence: Record<string, unknown>;
      GRADE_THRESHOLDS: Record<string, number>;
      rowsRead: number;
      read: { rowsRead: number; distinctTickers: number; rowsRealized: number; note: string };
      note: string;
    };
    expect(body.evidence).toEqual(evidenceFixture);
    expect(body.GRADE_THRESHOLDS).toEqual(GRADE_THRESHOLDS);
    expect(body.rowsRead).toBe(2);
    expect(body.read).toEqual({ rowsRead: 2, distinctTickers: 2, rowsRealized: 2, note: "read the stored snapshots" });
    expect(body.note).toContain("measured on the Defensive Strength score column");
    expect(body.note).toContain("hand-set and stand");
    expect(evidenceCalls).toEqual([{ rows: [{ score: 72, realizedForwardPct: 14.5 }, { score: 51, realizedForwardPct: -3.2 }] }]);
  });

  test("read failure → honest 500 with the panel's own copy", async () => {
    readThrows = true;
    const res = await GET();
    expect(res.status).toBe(500);
    const body = (await res.json()) as { ok: boolean; error: string };
    expect(body.ok).toBe(false);
    expect(body.error).toBe("The grade-thresholds evidence study failed — could not read the stored snapshots. Try again in a moment.");
  });
});

