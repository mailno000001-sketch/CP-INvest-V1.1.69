import { describe, expect, test } from "bun:test";
import {
  REBUILD_STAGES,
  REBUILD_WIPE_TABLES,
  REBUILD_KEEP_TABLES,
  planProtectedDeletes,
  isRebuildConfirmValid,
  REBUILD_CONFIRM_WORD,
  REBUILD_KEEP_NOTE,
} from "../../src/lib/engine/rebuild-plan";

const WIPE = new Set<string>(REBUILD_WIPE_TABLES);
const KEEP = new Set<string>(REBUILD_KEEP_TABLES);

describe("stage plan — the owner's v4.13 spec (no backup stage, no deep research)", () => {
  test("the FIRST stage is the wipe — no backup stage exists (backups are manual)", () => {
    expect(REBUILD_STAGES[0].id).toBe("wipe");

    expect(REBUILD_STAGES.some((s) => (s.id as string) === "backup")).toBe(false);
  });

  test("full order: wipe → universe → funds → fundamentals → history → verify", () => {
    expect(REBUILD_STAGES.map((s) => s.id)).toEqual([
      "wipe",
      "universe",
      "funds",
      "fundamentals",
      "history",
      "verify",
    ]);
  });

  test("v4.13: no stage ever triggers deep research (plain fetch/import engines only)", () => {
    for (const s of REBUILD_STAGES) {
      expect(s.action.toLowerCase()).not.toContain("deep research");
    }
  });

  test("every stage explains itself in plain English", () => {
    for (const s of REBUILD_STAGES) {
      expect(s.label.length).toBeGreaterThan(3);
      expect(s.action.length).toBeGreaterThan(40);
    }
  });

  test("the verify stage runs the self-heal engine (the auto-improve loop)", () => {
    const verify = REBUILD_STAGES.find((s) => s.id === "verify");
    expect(verify?.action.toLowerCase()).toContain("self-heal");
  });
});

describe("table plan — wipe fetched, keep the owner's", () => {
  test("all market/fetched tables are wiped", () => {
    for (const t of [
      "LiveStock",
      "Company",
      "FinancialYear",
      "CompanyOrder",
      "OrderBookYear",
      "ResearchResult",
      "ResearchDay",
      "DeepResearchRow",
      "MutualFund",
      "FundNavPoint",
      "FundHolding",
      "FundProjection",
      "StockPricePoint",
      "ScoreSnapshotRow",
      "Announcement",
      "OrderWin",
      "SastTrade",
      "CorporateActionRow",
      "IpoEvent",
      "AlertEvent",
      "DataSourceFlag",
      "VerificationLog",
      "ProblemLog",
    ]) {
      expect(WIPE.has(t)).toBe(true);
    }
  });

  test("the owner's own rows are NEVER wiped", () => {
    for (const t of ["WatchlistItem", "Portfolio", "Holding", "ThesisReview", "AppSetting", "HealAction"]) {
      expect(WIPE.has(t)).toBe(false);
      expect(KEEP.has(t)).toBe(true);
    }
  });

  test("wipe and keep lists are disjoint", () => {
    for (const t of REBUILD_WIPE_TABLES) expect(KEEP.has(t)).toBe(false);
    for (const t of REBUILD_KEEP_TABLES) expect(WIPE.has(t)).toBe(false);
  });

  test("the keep note names what survives (plain-English honesty)", () => {
    expect(REBUILD_KEEP_NOTE).toContain("watchlist");
    expect(REBUILD_KEEP_NOTE).toContain("verification");

    expect(REBUILD_KEEP_NOTE).toContain("No automatic backup");
    expect(REBUILD_KEEP_NOTE).toContain("no AI deep research");
  });
});

describe("planProtectedDeletes", () => {
  test("companies referenced by holdings are protected", () => {
    const { deleteIds, protectedIds } = planProtectedDeletes(["a", "b", "c", "d"], ["b", "d"]);
    expect(protectedIds).toEqual(["b", "d"]);
    expect(deleteIds).toEqual(["a", "c"]);
  });

  test("no holdings → every company is deletable", () => {
    const { deleteIds, protectedIds } = planProtectedDeletes(["a", "b"], []);
    expect(protectedIds).toEqual([]);
    expect(deleteIds).toEqual(["a", "b"]);
  });

  test("holding referencing an unknown id protects nothing extra", () => {
    const { protectedIds } = planProtectedDeletes(["a"], ["zzz"]);
    expect(protectedIds).toEqual([]);
  });
});

describe("confirm guard", () => {
  test("the exact word passes", () => {
    expect(isRebuildConfirmValid(REBUILD_CONFIRM_WORD)).toBe(true);
    expect(REBUILD_CONFIRM_WORD).toBe("WIPE-AND-REFETCH");
  });

  test("anything else is refused — a wipe can never start by accident", () => {
    for (const bad of ["", "wipe", "WIPE", "confirm", "WIPE-AND-REFETCH ", undefined, null, 1, true]) {
      expect(isRebuildConfirmValid(bad)).toBe(false);
    }
  });
});
