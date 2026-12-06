import { afterAll, beforeEach, describe, expect, mock, test } from "bun:test";

let mathFixture: Record<string, unknown> = {};
let mathCalls: Array<Record<string, unknown>> = [];
let mathThrows = false;

const realFundSwitchEngine = await import("../../src/lib/engine/fund-switch");
const realFundSwitchEngineSnapshot = { ...realFundSwitchEngine };
const fundSwitchEngine = () => ({
  ...realFundSwitchEngine,
  fundSwitchMath: (input: Record<string, unknown>) => {
    mathCalls.push(input);
    if (mathThrows) throw new Error("kernel divide by zero");
    return { ...mathFixture };
  },
});

mock.module("@/lib/engine/fund-switch", fundSwitchEngine);
mock.module(require.resolve("@/lib/engine/fund-switch"), fundSwitchEngine);

const { POST } = await import("../../src/app/api/fund-switch/route");
afterAll(() => {
  mock.module("@/lib/engine/fund-switch", () => ({ ...realFundSwitchEngineSnapshot }));
  mock.module(require.resolve("@/lib/engine/fund-switch"), () => ({ ...realFundSwitchEngineSnapshot }));
});


const post = (body: unknown): Request =>
  new Request("http://localhost/api/fund-switch", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });

beforeEach(() => {
  mathFixture = { breakevenMonths: 14, netBenefitRupees: 9500, verdict: "SWITCH" };
  mathCalls = [];
  mathThrows = false;
});

describe("POST /api/fund-switch — the switch arithmetic relay", () => {
  test("valid body → defaults filled, engine output relayed verbatim", async () => {
    const res = await POST(
      post({
        currentValueRupees: 200000,
        costRupees: 150000,
        holdingMonths: 20,
        currentExpensePct: 1.2,
        targetExpensePct: 0.4,
        expectedReturnDeltaPct: 0.5,
        exitLoadPct: 1,
      }),
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body).toEqual(mathFixture);
    expect(mathCalls).toEqual([
      {
        currentValueRupees: 200000,
        costRupees: 150000,
        holdingMonths: 20,
        currentExpensePct: 1.2,
        targetExpensePct: 0.4,
        expectedReturnDeltaPct: 0.5,
        exitLoadPct: 1,
        todayKey: undefined,
        ltcgHeadroomRupees: undefined,
      },
    ]);
  });

  test("non-numeric currentValueRupees → the positive guard fires (400, nothing guessed)", async () => {
    const res = await POST(post({ currentValueRupees: "50000" }));
    expect(res.status).toBe(400);
    const body = (await res.json()) as { ok: boolean; error: string };
    expect(body.ok).toBe(false);
    expect(body.error).toBe("currentValueRupees must be positive and costRupees non-negative");
    expect(mathCalls).toHaveLength(0);
  });

  test("string todayKey and ltcg headroom pass through on a valid body", async () => {
    const res = await POST(post({ currentValueRupees: 50000, todayKey: "2026-12-04", ltcgHeadroomRupees: 125000 }));
    expect(res.status).toBe(200);
    expect(mathCalls[0]).toMatchObject({ currentValueRupees: 50000, todayKey: "2026-12-04", ltcgHeadroomRupees: 125000 });
  });

  test("non-positive value → honest 400 naming both guards", async () => {
    const res = await POST(post({ currentValueRupees: 0, costRupees: -1 }));
    expect(res.status).toBe(400);
    const body = (await res.json()) as { ok: boolean; error: string };
    expect(body.ok).toBe(false);
    expect(body.error).toBe("currentValueRupees must be positive and costRupees non-negative");
    expect(mathCalls).toHaveLength(0);
  });

  test("empty body → the 400 guard (nothing guessed)", async () => {
    const res = await POST(post({}));
    expect(res.status).toBe(400);
    expect(mathCalls).toHaveLength(0);
  });

  test("engine failure → honest 500", async () => {
    mathThrows = true;
    const res = await POST(post({ currentValueRupees: 100 }));
    expect(res.status).toBe(500);
    const body = (await res.json()) as { ok: boolean; error: string };
    expect(body.ok).toBe(false);
    expect(body.error).toBe("Failed to run the switch arithmetic");
  });
});

