import { beforeEach, describe, expect, mock, test } from "bun:test";
import { queryRows, type Row, type Seed } from "../helpers/fake-prisma-db";

let seed: Seed = {};

function fakeDbOf(): Record<string, unknown> {
  return {
    mutualFund: {
      findMany: async (q?: { where?: Row; orderBy?: unknown; take?: number; select?: unknown }) =>
        queryRows(seed.mutualFund ?? [], q).map((r) => ({ ...r })),
    },
  } as unknown as Record<string, unknown>;
}

mock.module("@/lib/db", () => ({ db: fakeDbOf() }));
mock.module(require.resolve("@/lib/db"), () => ({ db: fakeDbOf() }));

const REAL = await import("../../src/lib/market-data/mutual-fund-tracker" + "?iso=mf-risk-peer-medians-test");
const { loadRiskPeerMediansFromDb } = REAL as typeof import("../../src/lib/market-data/mutual-fund-tracker");

beforeEach(() => {
  seed = {};
});

const RISK = (vol: number, sharpe: number, sortino: number, alpha: number, beta: number) =>
  ({ volPct: vol, sharpe, sortino, alphaPct: alpha, betaPct: beta, trackingErrorPct: 0.1 });

function fundRow(id: string, risk: unknown, category = "Flexi Cap"): Row {
  return { id, category, analysisJson: JSON.stringify({ riskMetrics: risk }) };
}

describe("loadRiskPeerMediansFromDb — the Halan risk-peer medians loader", () => {
  test("computes per-category medians across funds with persisted risk metrics, excluding the fund under test", async () => {
    seed.mutualFund = [
      fundRow("self", RISK(20, 0.2, 0.3, 0, 120)),
      fundRow("a", RISK(10, 1.0, 1.2, 1.0, 90)),
      fundRow("b", RISK(14, 0.8, 0.9, 1.5, 100)),
      fundRow("c", RISK(18, 1.2, 1.4, 2.0, 110)),
      fundRow("d", fundRow("x", null, "Debt") ? null : null),
    ];
    const med = await loadRiskPeerMediansFromDb("Flexi Cap", "self");
    expect(med).not.toBeNull();
    expect(med!.volPct).toBe(14);
    expect(med!.sharpe).toBe(1.0);
    expect(med!.sortino).toBe(1.2);
    expect(med!.alphaPct).toBe(1.5);
    expect(med!.betaPct).toBe(100);
  });

  test("fewer than 3 peers per metric → that leg's median is null (never a 2-point median)", async () => {
    seed.mutualFund = [
      fundRow("self", RISK(20, 0.2, 0.3, 0, 120)),
      fundRow("a", RISK(10, 1.0, 1.2, 1.0, 90)),
      fundRow("b", RISK(14, 0.8, 0.9, 1.5, 100)),
    ];
    const med = await loadRiskPeerMediansFromDb("Flexi Cap", "self");
    expect(med).not.toBeNull();
    expect(med!.volPct).toBeNull();
    expect(med!.sharpe).toBeNull();
  });

  test("no funds with risk metrics → null (the risk legs abstain, never guess)", async () => {
    seed.mutualFund = [
      { id: "x", category: "Flexi Cap", analysisJson: JSON.stringify({ riskMetrics: null }) },
      { id: "y", category: "Flexi Cap", analysisJson: null },
    ];
    expect(await loadRiskPeerMediansFromDb("Flexi Cap", "self")).toBeNull();
  });

  test("malformed analysisJson rows are skipped, not fatal", async () => {
    seed.mutualFund = [
      { id: "bad", category: "Flexi Cap", analysisJson: "{{{" },
      fundRow("a", RISK(10, 1.0, 1.2, 1.0, 90)),
      fundRow("b", RISK(14, 0.8, 0.9, 1.5, 100)),
      fundRow("c", RISK(18, 1.2, 1.4, 2.0, 110)),
    ];
    const med = await loadRiskPeerMediansFromDb("Flexi Cap", "self");
    expect(med).not.toBeNull();
    expect(med!.volPct).toBe(14);
  });

  test("empty category → null with zero guesses", async () => {
    seed.mutualFund = [];
    expect(await loadRiskPeerMediansFromDb("Nothing", "self")).toBeNull();
  });
});
