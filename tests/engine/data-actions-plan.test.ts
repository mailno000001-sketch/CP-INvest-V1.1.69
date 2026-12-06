import { describe, expect, test } from "bun:test";
import {
  DELETE_ALL_CONFIRM_WORD,
  isDeleteAllConfirmValid,
  DELETE_ALL_NOTE,
  FETCH_ALL_STAGES,
  FETCH_ALL_NOTE,
  isFetchAllStageId,
  DATA_DELETE_STATUS_KEY,
  DATA_FETCH_ALL_STATUS_KEY,
  DATA_WIPED_AT_KEY,
  type FetchAllStageId,
} from "../../src/lib/engine/data-actions-plan";

describe("DELETE ALL DATA — confirm guard (a wipe never starts by accident)", () => {
  test("only the exact DELETE-ALL-DATA word is valid", () => {
    expect(DELETE_ALL_CONFIRM_WORD).toBe("DELETE-ALL-DATA");
    expect(isDeleteAllConfirmValid("DELETE-ALL-DATA")).toBe(true);
    for (const bad of ["", "delete", "DELETE ALL DATA", "delete-all-data ", "WIPE-AND-REFETCH", 42, null, undefined]) {

      expect(isDeleteAllConfirmValid(bad as unknown as string)).toBe(false);
    }
  });
});

describe("FETCH ALL DATA — the 15-stage plan", () => {
  const ids = FETCH_ALL_STAGES.map((s) => s.id);

  test("exactly 15 stages, every id unique", () => {
    expect(FETCH_ALL_STAGES.length).toBe(15);
    expect(new Set(ids).size).toBe(15);
  });

  test("the 2026-10-24 deep-layers stage sits between corporate and ipo", () => {
    expect(ids).toContain("deep-layers");
    expect(ids.indexOf("corporate")).toBeLessThan(ids.indexOf("deep-layers"));
    expect(ids.indexOf("deep-layers")).toBeLessThan(ids.indexOf("ipo"));
  });

  test("dependency order: universe first, verify last, funds before history", () => {
    expect(ids[0]).toBe("universe");
    expect(ids[ids.length - 1]).toBe("verify");
    expect(ids.indexOf("funds")).toBeLessThan(ids.indexOf("history"));
    expect(ids.indexOf("universe")).toBeLessThan(ids.indexOf("fundamentals"));
  });

  test("every engine the owner named by hand is its own stage", () => {

    for (const id of ["fundamentals", "deep-research", "announcements", "orders", "insider", "corporate", "ipo"] as FetchAllStageId[]) {
      expect(ids).toContain(id);
    }

    for (const id of ["universe", "funds", "history", "mf-deep", "master-pass", "verify"] as FetchAllStageId[]) {
      expect(ids).toContain(id);
    }
  });

  test("every stage has a plain-English label + action sentence (UI + heal log)", () => {
    for (const s of FETCH_ALL_STAGES) {
      expect(s.label.length).toBeGreaterThan(3);
      expect(s.action.length).toBeGreaterThan(20);
      expect(s.action).toMatch(/[a-z]/);
    }
  });

  test("isFetchAllStageId guards the id union", () => {
    expect(isFetchAllStageId("universe")).toBe(true);
    expect(isFetchAllStageId("nope")).toBe(false);
    expect(isFetchAllStageId("")).toBe(false);
  });
});

describe("honest UI notes (what the owner is told before pressing)", () => {
  test("DELETE ALL NOTE: nothing re-fetches automatically + auto-fetch switches OFF + space freed", () => {
    expect(DELETE_ALL_NOTE).toContain("NOTHING is re-fetched");
    expect(DELETE_ALL_NOTE).toContain("auto-fetch master switch is switched OFF");
    expect(DELETE_ALL_NOTE).toContain("boot-time universe warmup stays off");
    expect(DELETE_ALL_NOTE).toContain("compacts the database file");
    expect(DELETE_ALL_NOTE).toContain("Kept");
  });

  test("FETCH ALL NOTE: everything list + works with auto-fetch off + background + honest token cost", () => {
    expect(FETCH_ALL_NOTE).toContain("EVERYTHING");
    expect(FETCH_ALL_NOTE).toContain("deep sweep");
    expect(FETCH_ALL_NOTE).toContain("deep research");
    expect(FETCH_ALL_NOTE).toContain("announcements");
    expect(FETCH_ALL_NOTE).toContain("order tracker");
    expect(FETCH_ALL_NOTE).toContain("insider");
    expect(FETCH_ALL_NOTE).toContain("corporate actions");
    expect(FETCH_ALL_NOTE).toContain("IPO");
    expect(FETCH_ALL_NOTE).toContain("ON or OFF");
    expect(FETCH_ALL_NOTE).toContain("web searches");
    expect(FETCH_ALL_NOTE).toContain("AI key");
  });
});

describe("AppSetting keys (status rows + the boot-warmup gate)", () => {
  test("stable, distinct strings", () => {
    expect(DATA_DELETE_STATUS_KEY).toBe("dataDeleteStatus");
    expect(DATA_FETCH_ALL_STATUS_KEY).toBe("dataFetchAllStatus");
    expect(DATA_WIPED_AT_KEY).toBe("dataWipedAt");
    expect(new Set([DATA_DELETE_STATUS_KEY, DATA_FETCH_ALL_STATUS_KEY, DATA_WIPED_AT_KEY]).size).toBe(3);
  });
});
