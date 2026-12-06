import { beforeEach, describe, expect, mock, test } from "bun:test";

let scoreSnapshotRows: Array<Record<string, unknown>> = [];
let stockPricePointRows: Array<{ ticker: string; dateKey: string; close: number }> = [];
let appSettingRows = new Map<string, string>();
let weightLearnLogRows: Array<{ fromVersion: number; toVersion: number; changesJson: string; summary: string; trigger: string }> = [];
let invalidateCalls = 0;

const db = {
  scoreSnapshotRow: {
    findMany: async () => scoreSnapshotRows,
  },
  stockPricePoint: {
    findMany: async () => stockPricePointRows,
  },
  appSetting: {
    findUnique: async (args: { where: { key: string } }) =>
      appSettingRows.has(args.where.key) ? { key: args.where.key, value: appSettingRows.get(args.where.key)! } : null,
    upsert: async (args: { where: { key: string }; create: { key: string; value: string }; update: { value: string } }) => {
      appSettingRows.set(args.where.key, args.create.value ?? args.update.value);
      return { key: args.where.key, value: appSettingRows.get(args.where.key)! };
    },
  },
  weightLearnLog: {
    count: async (args?: { where?: { trigger?: string } }) =>
      weightLearnLogRows.filter((r) => !args?.where?.trigger || r.trigger === args.where.trigger).length,
    create: async (args: { data: { fromVersion: number; toVersion: number; changesJson: string; summary: string; trigger: string } }) => {
      weightLearnLogRows.push(args.data);
      return { id: `wll${weightLearnLogRows.length}`, ...args.data };
    },
  },
};

mock.module("@/lib/db", () => ({ db }));
mock.module(require.resolve("@/lib/db"), () => ({ db }));

const realAnalytics = await import(require.resolve("../../src/lib/analytics-service") + "?iso=composite-fit-api-test");
const analyticsFactory = () => ({
  ...realAnalytics,
  invalidateCache: () => {
    invalidateCalls++;
  },
});
mock.module("@/lib/analytics-service", analyticsFactory);
mock.module(require.resolve("@/lib/analytics-service"), analyticsFactory);

import { GET, POST } from "../../src/app/api/composite-fit/route";
import { COMPOSITE_MULTIPLIERS_SETTING_KEY } from "../../src/lib/engine/composite-weight-fit";

const VALID_MULTIPLIERS = [
  { component: "II", multiplier: 1.05 },
  { component: "BQ", multiplier: 0.95 },
  { component: "Compounder", multiplier: 1.1 },
  { component: "LTS", multiplier: 1 },
];

function resetTables(): void {
  scoreSnapshotRows = [];
  stockPricePointRows = [];
  appSettingRows = new Map();
  weightLearnLogRows = [];
  invalidateCalls = 0;
}

beforeEach(() => {
  resetTables();
});

function postJson(body: unknown): Request {
  return new Request("http://localhost/api/composite-fit", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

describe("GET /api/composite-fit — the honest echo of the apply state", () => {
  test("an empty evidence store: the fit abstains, the promotion rides, appliedMultipliers is honestly null", async () => {
    const res = await GET();
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      fit: { rowsComplete: number; usable: boolean };
      promotion: { verdict: string };
      appliedMultipliers: unknown;
      rowsRead: number;
    };
    expect(body.rowsRead).toBe(0);
    expect(body.fit.rowsComplete).toBe(0);
    expect(body.fit.usable).toBe(false);
    expect(body.promotion).not.toBeNull();
    expect(body.appliedMultipliers).toBeNull();
  });
});

describe("POST /api/composite-fit — the owner-ordered apply bridge", () => {
  test("a valid payload applies: ONE AppSetting row + ONE WeightLearnLog row (trigger composite-promotion) + the cache bust", async () => {
    const res = await POST(postJson({ action: "apply", multipliers: VALID_MULTIPLIERS, reason: "the evidence separated" }));
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      applied: boolean;
      alreadyApplied: boolean;
      appliedMultipliers: { ii: number; quality: number; compounder: number; ltis: number; appliedAtKey: string; reason: string };
      note: string;
    };
    expect(body.applied).toBe(true);
    expect(body.alreadyApplied).toBe(false);

    expect(body.appliedMultipliers.ii).toBe(1.05);
    expect(body.appliedMultipliers.quality).toBe(0.95);
    expect(body.appliedMultipliers.compounder).toBe(1.1);
    expect(body.appliedMultipliers.ltis).toBe(1);
    expect(body.appliedMultipliers.reason).toBe("the evidence separated");

    expect(appSettingRows.size).toBe(1);
    expect(appSettingRows.has(COMPOSITE_MULTIPLIERS_SETTING_KEY)).toBe(true);

    expect(weightLearnLogRows.length).toBe(1);
    expect(weightLearnLogRows[0]!.trigger).toBe("composite-promotion");
    expect(weightLearnLogRows[0]!.fromVersion).toBe(0);
    expect(weightLearnLogRows[0]!.toVersion).toBe(1);
    expect(weightLearnLogRows[0]!.changesJson).toContain('"II"');
    expect(weightLearnLogRows[0]!.summary).toContain("×1.050");

    expect(invalidateCalls).toBe(1);
  });

  test("re-applying the SAME four values is a no-op: alreadyApplied, no second write", async () => {
    await POST(postJson({ action: "apply", multipliers: VALID_MULTIPLIERS }));
    const res = await POST(postJson({ action: "apply", multipliers: VALID_MULTIPLIERS }));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { applied: boolean; alreadyApplied: boolean; note: string };
    expect(body.applied).toBe(false);
    expect(body.alreadyApplied).toBe(true);
    expect(body.note).toContain("already applied");

    expect(weightLearnLogRows.length).toBe(1);
    expect(invalidateCalls).toBe(1);
  });

  test("a DIFFERENT payload re-applies: a second write, the version counter advances", async () => {
    await POST(postJson({ action: "apply", multipliers: VALID_MULTIPLIERS }));
    const res = await POST(
      postJson({
        action: "apply",
        multipliers: [
          { component: "II", multiplier: 1.02 },
          { component: "BQ", multiplier: 1 },
          { component: "Compounder", multiplier: 0.98 },
          { component: "LTS", multiplier: 1.07 },
        ],
      }),
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as { applied: boolean; appliedMultipliers: { ii: number } };
    expect(body.applied).toBe(true);
    expect(body.appliedMultipliers.ii).toBe(1.02);
    expect(weightLearnLogRows.length).toBe(2);
    expect(weightLearnLogRows[1]!.fromVersion).toBe(1);
    expect(weightLearnLogRows[1]!.toVersion).toBe(2);
  });

  test("the 400 refusals: bad JSON, unknown action, out-of-band multiplier, missing member — NOTHING is written", async () => {

    const badJson = await POST(postJson("{not json"));
    expect(badJson.status).toBe(400);

    const badAction = await POST(postJson({ action: "promote", multipliers: VALID_MULTIPLIERS }));
    expect(badAction.status).toBe(400);

    const outOfBand = await POST(
      postJson({ action: "apply", multipliers: VALID_MULTIPLIERS.map((m, i) => (i === 0 ? { ...m, multiplier: 1.6 } : m)) }),
    );
    expect(outOfBand.status).toBe(400);
    const outOfBandBody = (await outOfBand.json()) as { error: string };
    expect(outOfBandBody.error).toContain("refused");

    const partial = await POST(postJson({ action: "apply", multipliers: VALID_MULTIPLIERS.slice(0, 3) }));
    expect(partial.status).toBe(400);

    expect(appSettingRows.size).toBe(0);
    expect(weightLearnLogRows.length).toBe(0);
    expect(invalidateCalls).toBe(0);
  });

  test("after an apply, GET echoes the stored apply state (the read-back round-trip)", async () => {
    await POST(postJson({ action: "apply", multipliers: VALID_MULTIPLIERS }));
    const res = await GET();
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      appliedMultipliers: { ii: number; quality: number; compounder: number; ltis: number } | null;
      note: string;
    };
    expect(body.appliedMultipliers).not.toBeNull();
    expect(body.appliedMultipliers!.ii).toBe(1.05);
    expect(body.appliedMultipliers!.quality).toBe(0.95);
    expect(body.appliedMultipliers!.compounder).toBe(1.1);
    expect(body.appliedMultipliers!.ltis).toBe(1);
    expect(body.note).toContain("APPLIED");
  });
});
