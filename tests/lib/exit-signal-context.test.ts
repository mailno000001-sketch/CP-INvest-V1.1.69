import { describe, expect, test } from "bun:test";
import type { ThesisStatusForExit } from "@/lib/engine/exit-signals";
import {
  ALERTS_ACTIVE_WINDOW_DAYS,
  THESIS_STATUSES,
  validThesisStatus,
} from "@/lib/exit-signal-context";

describe("validThesisStatus — the review-status whitelist", () => {
  test("every THESIS_STATUSES member narrows through unchanged", () => {

    expect([...THESIS_STATUSES].sort()).toEqual([
      "INSUFFICIENT DATA",
      "THESIS BROKEN",
      "THESIS STRENGTHENED",
      "THESIS UNCHANGED",
      "THESIS WEAKENING",
    ]);
    for (const status of THESIS_STATUSES) {

      const known = status as ThesisStatusForExit;
      expect(validThesisStatus(known)).toBe(known);
    }
  });

  test("unknown free-text statuses are treated as no review (null, never a guess)", () => {
    expect(validThesisStatus("thesis broken")).toBeNull();
    expect(validThesisStatus("BROKEN")).toBeNull();
    expect(validThesisStatus("THESIS BROKEN ")).toBeNull();
    expect(validThesisStatus("")).toBeNull();
    expect(validThesisStatus("BULLISH")).toBeNull();
  });

  test("a missing status (null / undefined) is an honest gap, not a status", () => {
    expect(validThesisStatus(null)).toBeNull();
    expect(validThesisStatus(undefined)).toBeNull();
  });
});

describe("ALERTS_ACTIVE_WINDOW_DAYS — the active-alerts window", () => {
  test("the exit signal counts alerts from the last 7 days", () => {
    expect(ALERTS_ACTIVE_WINDOW_DAYS).toBe(7);
  });
});
