import { afterAll, beforeEach, describe, expect, mock, test } from "bun:test";
import { fakeTable, type Row } from "../helpers/fake-prisma-table";

const funds: Row[] = [
  { id: "fund-1", amfiCode: "123456", schemeName: "Scheme One" },
  { id: "fund-2", amfiCode: "654321", schemeName: "Scheme Two" },
];

let outcomesFixture: Record<string, unknown> = {};
let resolvedIds: Array<string | null> = [];
let outcomesThrows = false;

const db = {
  mutualFund: fakeTable(funds),
};

const realScenarioService = await import("../../src/lib/market-data/fund-scenario-service");
const realScenarioServiceSnapshot = { ...realScenarioService };
const scenarioService = () => ({
  ...realScenarioService,
  getFundScenarioOutcomes: async (fundId: string) => {
    resolvedIds.push(fundId);
    if (outcomesThrows) throw new Error("scenario engine blew up");
    return { ...outcomesFixture, fundId };
  },
});

const realDbModule = await import("../../src/lib/db");
const realDbModuleSnapshot = { ...realDbModule };
mock.module("@/lib/db", () => ({ db }));
mock.module(require.resolve("@/lib/db"), () => ({ db }));
mock.module("@/lib/market-data/fund-scenario-service", scenarioService);
mock.module(require.resolve("@/lib/market-data/fund-scenario-service"), scenarioService);

const { GET } = await import("../../src/app/api/mutual-funds/[id]/scenarios/route");
afterAll(() => {
  mock.module("@/lib/market-data/fund-scenario-service", () => ({ ...realScenarioServiceSnapshot }));
  mock.module(require.resolve("@/lib/market-data/fund-scenario-service"), () => ({ ...realScenarioServiceSnapshot }));
  mock.module("@/lib/db", () => ({ ...realDbModuleSnapshot }));
  mock.module(require.resolve("@/lib/db"), () => ({ ...realDbModuleSnapshot }));
});


const req = (): Request => new Request("http://localhost/api/mutual-funds/fund-1/scenarios");
const ctx = (id: string): { params: Promise<{ id: string }> } => ({ params: Promise.resolve({ id }) });

beforeEach(() => {
  outcomesFixture = { scenarios: [{ label: "bear", navPath: [10, 9, 11] }], horizonYears: 3 };
  resolvedIds = [];
  outcomesThrows = false;
});

describe("GET /api/mutual-funds/[id]/scenarios", () => {
  test("fund id resolves → scenario outcomes relayed verbatim", async () => {
    const res = await GET(req(), ctx("fund-1"));
    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body).toEqual({ ...outcomesFixture, fundId: "fund-1" });
    expect(resolvedIds).toEqual(["fund-1"]);
  });

  test("AMFI code resolves to the same fund before the service runs", async () => {
    const res = await GET(req(), ctx("123456"));
    expect(res.status).toBe(200);
    expect(resolvedIds).toEqual(["fund-1"]);
  });

  test("unknown fund id → honest 404", async () => {
    const res = await GET(req(), ctx("nope"));
    expect(res.status).toBe(404);
    const body = (await res.json()) as { ok: boolean; error: string };
    expect(body.ok).toBe(false);
    expect(body.error).toBe("Fund not found");
    expect(resolvedIds).toHaveLength(0);
  });

  test("service failure → honest 500", async () => {
    outcomesThrows = true;
    const res = await GET(req(), ctx("fund-2"));
    expect(res.status).toBe(500);
    const body = (await res.json()) as { ok: boolean; error: string };
    expect(body.ok).toBe(false);
    expect(body.error).toBe("Scenario outcomes read failed");
  });
});

