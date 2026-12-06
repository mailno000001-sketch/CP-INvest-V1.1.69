import { describe, expect, test } from "bun:test";
import { achievableIr, edgeOverBenchmarkPct, alphaBudgetSelfTest, type AchievableIrInput } from "../../src/lib/engine/alpha-budget";
import { COMPOSITE_FIT_MIN_ROWS, COMPOSITE_FIT_SHRINK_K } from "../../src/lib/engine/composite-weight-fit";

describe("achievableIr — the Grinold fundamental-law reading", () => {
  test("the constants ride the composite-fit's own ONE definitions (never copied)", () => {

    expect(COMPOSITE_FIT_MIN_ROWS).toBe(30);
    expect(COMPOSITE_FIT_SHRINK_K).toBe(10);
  });

  test("IC 0.05 / n 100 / breadth 100 → shrunk 0.0455, IR 0.4545 (hand-derived)", () => {

    const r = achievableIr({ ic: 0.05, icN: 100, breadthPerYear: 100 });
    expect(r.ir).not.toBeNull();
    expect(r.shrunkIc).not.toBeNull();
    expect(r.shrunkIc!).toBeCloseTo(0.0455, 5);
    expect(r.ir!).toBeCloseTo(0.4545, 4);
    expect(r.note).toContain("IC × √breadth");
    expect(r.note).toContain("budget, not a promise");
  });

  test("IC 0.03 / n 500 / breadth 500 → shrunk 0.0294, IR 0.6577 (hand-derived)", () => {

    const r = achievableIr({ ic: 0.03, icN: 500, breadthPerYear: 500 });
    expect(r.ir).not.toBeNull();
    expect(r.shrunkIc!).toBeCloseTo(0.0294, 5);
    expect(r.ir!).toBeCloseTo(0.6577, 4);
  });

  test("the √breadth law: one-tenth the breadth ⇒ IR ÷ √10 (hand-derived)", () => {

    const r10 = achievableIr({ ic: 0.05, icN: 100, breadthPerYear: 10 });
    const r100 = achievableIr({ ic: 0.05, icN: 100, breadthPerYear: 100 });
    expect(r10.ir!).toBeCloseTo(0.1437, 4);

    expect(r100.ir!).toBeCloseTo(r10.ir! * Math.sqrt(10), 3);
  });

  test("the EB shrink never exceeds the raw IC — humility is monotone (hand-derived)", () => {

    const r = achievableIr({ ic: 0.08, icN: 10 + COMPOSITE_FIT_MIN_ROWS, breadthPerYear: 100 });
    expect(r.shrunkIc!).toBeLessThan(0.08);

    expect(r.shrunkIc!).toBeCloseTo(0.064, 5);
  });

  test("the fit floor: n < 30 abstains — all nulls, the note says not measured yet", () => {

    const r = achievableIr({ ic: 0.1, icN: 20, breadthPerYear: 100 });
    expect(r.ir).toBeNull();
    expect(r.shrunkIc).toBeNull();
    expect(r.note).toContain("not measured yet");
    expect(r.note).toContain("30");
  });

  test("null-honesty: any absent input ⇒ all nulls, never a fabricated budget", () => {
    const cases: AchievableIrInput[] = [
      { ic: null, icN: 100, breadthPerYear: 100 },
      { ic: 0.05, icN: null, breadthPerYear: 100 },
      { ic: 0.05, icN: 100, breadthPerYear: null },
      { ic: 0.05, icN: 100, breadthPerYear: 0 },
    ];
    for (const input of cases) {
      const r = achievableIr(input);
      expect(r.ir).toBeNull();
      expect(r.shrunkIc).toBeNull();
      expect(r.note).toContain("not measured yet");
    }
  });

  test("byte-identity discipline: absent optional semantics are exact — a present input with n ≥ floor and breadth > 0 always computes (no hidden defaults)", () => {

    const r = achievableIr({ ic: 0, icN: COMPOSITE_FIT_MIN_ROWS, breadthPerYear: 100 });
    expect(r.ir).not.toBeNull();
    expect(r.ir!).toBe(0);
    expect(r.shrunkIc).toBe(0);
  });
});

describe("edgeOverBenchmarkPct — the IR × benchmark-vol reading", () => {
  test("IR 0.5 over a 13%-vol benchmark → 6.5pp (hand-derived)", () => {

    expect(edgeOverBenchmarkPct(0.5, 13)).toBeCloseTo(6.5, 3);
  });

  test("a negative IC budgets NEGATIVE edge — the sign is honest (hand-derived)", () => {

    expect(edgeOverBenchmarkPct(-0.25, 12)).toBeCloseTo(-3, 3);
  });

  test("null-honesty: absent IR, absent vol, or a 0%-vol benchmark ⇒ null", () => {

    expect(edgeOverBenchmarkPct(null, 13)).toBeNull();
    expect(edgeOverBenchmarkPct(0.5, null)).toBeNull();
    expect(edgeOverBenchmarkPct(0.5, 0)).toBeNull();
  });
});

describe("alphaBudgetSelfTest — the engine's own hand-derived audit", () => {
  test("every vector passes (the same discipline the formula audit runs on demand)", () => {
    const r = alphaBudgetSelfTest();
    expect(r.allPass).toBe(true);
    for (const c of r.checks) {
      expect(c.pass).toBe(true);
    }

    expect(r.checks.length).toBeGreaterThanOrEqual(15);
  });
});
