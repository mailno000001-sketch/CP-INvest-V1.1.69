import { describe, expect, test } from "bun:test";
import { subsidiaryStress } from "../../src/lib/engine/subsidiary-stress";

function approx(actual: number | null, expected: number, tol: number): boolean {
  return actual !== null && Number.isFinite(actual) && Math.abs(actual - expected) <= tol;
}

describe("SUBSIDIARY STRESS — core contracts (hand-derived)", () => {
  test("(a) PAT 100, Sub A −30 (rev 40), Sub B +10 → lossPct 30 → stress 1; revenueShare 40 adds nothing", () => {
    const r = subsidiaryStress(
      { pat: 100, revenue: 100 },
      [

        { subsidiaryName: "Sub A", patCr: -30, revenueCr: 40, ownershipPct: 100 },
        { subsidiaryName: "Sub B", patCr: 10, revenueCr: 50, ownershipPct: 26 },
      ],
    );
    expect(r.stressScore).toBe(1);
    expect(approx(r.lossPct, 30, 1e-9)).toBe(true);
    expect(approx(r.revenueShare, 40, 1e-9)).toBe(true);
    expect(r.lossMakers).toEqual(["Sub A"]);
    expect(r.note).toBe("Loss-makers (1): Sub A");
  });

  test("(b) loss 60% of PAT with revenueShare 60 → 2 + 1 capped at stress 2", () => {
    const r = subsidiaryStress(
      { pat: 100, revenue: 100 },
      [{ subsidiaryName: "Heavy Loss Co", patCr: -60, revenueCr: 60 }],
    );
    expect(approx(r.lossPct, 60, 1e-9)).toBe(true);
    expect(approx(r.revenueShare, 60, 1e-9)).toBe(true);
    expect(r.stressScore).toBe(2);
    expect(r.lossMakers).toEqual(["Heavy Loss Co"]);
  });

  test("(c) no loss-makers → clean zero, not an abstain", () => {
    const r = subsidiaryStress(
      { pat: 100, revenue: 100 },
      [
        { subsidiaryName: "Earn A", patCr: 10, revenueCr: 20 },
        { subsidiaryName: "Earn B", patCr: 5, revenueCr: 30 },
      ],
    );
    expect(r.stressScore).toBe(0);
    expect(r.lossPct).toBe(0);
    expect(r.revenueShare).toBe(0);
    expect(r.lossMakers).toEqual([]);
    expect(r.note).toBe("NO_LOSS_MAKING_SUBSIDIARIES");
  });

  test("(d) consolidated PAT null / zero / negative → honest abstain, exact note", () => {
    for (const bad of [null, 0, -5]) {
      const r = subsidiaryStress(
        { pat: bad, revenue: 100 },
        [{ subsidiaryName: "Sub A", patCr: -30, revenueCr: 40 }],
      );
      expect(r.stressScore).toBeNull();
      expect(r.lossPct).toBeNull();
      expect(r.revenueShare).toBeNull();
      expect(r.lossMakers).toEqual([]);
      expect(r.note).toBe("CONSOLIDATED PAT MISSING/NON_POSITIVE — cannot scale");
    }
  });

  test("(e) empty subsidiary list — or every row both-null — → NO_SUBSIDIARY_DATA", () => {
    const empty = subsidiaryStress({ pat: 100, revenue: 100 }, []);
    expect(empty.stressScore).toBeNull();
    expect(empty.lossPct).toBeNull();
    expect(empty.lossMakers).toEqual([]);
    expect(empty.note).toBe("NO_SUBSIDIARY_DATA");

    const allBlank = subsidiaryStress(
      { pat: 100, revenue: 100 },
      [
        { subsidiaryName: "Ghost Co", patCr: null, revenueCr: null },
        { subsidiaryName: "Shell Co", patCr: null, revenueCr: null },
      ],
    );
    expect(allBlank.stressScore).toBeNull();
    expect(allBlank.note).toBe("NO_SUBSIDIARY_DATA");
  });

  test("(f) losses 5000% of consolidated PAT → lossPct capped at 999, cap named in the note", () => {
    const r = subsidiaryStress(
      { pat: 0.1, revenue: 100 },
      [{ subsidiaryName: "Capital Eater", patCr: -5, revenueCr: 10 }],
    );

    expect(r.lossPct).toBe(999);
    expect(r.note).toContain("LOSS_PCT_CAPPED_AT_999");
    expect(r.stressScore).toBe(2);
  });
});

describe("SUBSIDIARY STRESS — honesty edges", () => {
  test("(g) ownership note caps at 3 names then '+N more'; lossMakers carries the FULL list", () => {
    const subs = ["Sub A", "Sub B", "Sub C", "Sub D", "Sub E"].map((n) => ({
      subsidiaryName: n,
      patCr: -1,
      revenueCr: 10,
    }));
    const r = subsidiaryStress({ pat: 100, revenue: 1000 }, subs);
    expect(r.lossMakers).toEqual(["Sub A", "Sub B", "Sub C", "Sub D", "Sub E"]);
    expect(r.note).toContain("Loss-makers (5): Sub A, Sub B, Sub C +2 more");
    expect(approx(r.lossPct, 5, 1e-9)).toBe(true);
    expect(r.stressScore).toBe(0);
  });

  test("(h) consolidated revenue missing → revenueShare null, revenue leg skipped, gap named", () => {
    const r = subsidiaryStress(
      { pat: 100, revenue: null },
      [{ subsidiaryName: "Loss Co", patCr: -30, revenueCr: 50 }],
    );
    expect(approx(r.lossPct, 30, 1e-9)).toBe(true);
    expect(r.revenueShare).toBeNull();
    expect(r.stressScore).toBe(1);
    expect(r.note).toContain("REVENUE_SHARE_UNAVAILABLE");
  });

  test("(i) unclassifiable rows (PAT null) and null loss-maker revenue are named, never guessed", () => {
    const r = subsidiaryStress(
      { pat: 100, revenue: 100 },
      [
        { subsidiaryName: "Opaque Co", patCr: null, revenueCr: 30 },
        { subsidiaryName: "Loss Co", patCr: -20, revenueCr: null },
      ],
    );
    expect(r.lossMakers).toEqual(["Loss Co"]);
    expect(approx(r.lossPct, 20, 1e-9)).toBe(true);
    expect(r.revenueShare).toBe(0);
    expect(r.stressScore).toBe(0);
    expect(r.note).toContain("PAT_NULL_ROWS(1)");
    expect(r.note).toContain("LOSS_MAKER_REVENUE_NULL(1)");
  });
});
