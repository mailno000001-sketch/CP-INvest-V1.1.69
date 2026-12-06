import { roundTo } from "./math";
import { COMPOSITE_FIT_MIN_ROWS, COMPOSITE_FIT_SHRINK_K } from "./composite-weight-fit";
import { selfCheckRow } from "./goal-math";

export interface AchievableIrInput {

  ic: number | null;

  icN: number | null;

  breadthPerYear: number | null;
}

export interface AchievableIrResult {

  ir: number | null;

  shrunkIc: number | null;
  note: string;
}

const isNum = (x: number | null | undefined): x is number => typeof x === "number" && Number.isFinite(x);

export function achievableIr(input: AchievableIrInput): AchievableIrResult {
  const rawIc = input?.ic ?? null;
  const rawN = input?.icN ?? null;
  const rawBreadth = input?.breadthPerYear ?? null;
  const ic = isNum(rawIc) ? rawIc : null;
  const n = isNum(rawN) ? rawN : null;
  const breadth = isNum(rawBreadth) ? rawBreadth : null;
  if (ic === null || n === null || breadth === null) {
    return { ir: null, shrunkIc: null, note: "not measured yet — the alpha budget needs a measured IC, the cross-sections behind it, and a measured annual breadth" };
  }
  if (n < COMPOSITE_FIT_MIN_ROWS) {

    return { ir: null, shrunkIc: null, note: `not measured yet — the league needs ≥${COMPOSITE_FIT_MIN_ROWS} matured cross-sections (have ${n})` };
  }
  if (breadth <= 0) {
    return { ir: null, shrunkIc: null, note: "not measured yet — the annual breadth is zero/invalid (distinct stocks scored × cross-sections per year)" };
  }
  const shrink = n / (n + COMPOSITE_FIT_SHRINK_K);
  const shrunkRaw = ic * shrink;
  const shrunkIc = roundTo(shrunkRaw, 4);
  const ir = roundTo(shrunkRaw * Math.sqrt(breadth), 4);
  if (shrunkIc === null || ir === null) {
    return { ir: null, shrunkIc: null, note: "not measured yet — the budget arithmetic degenerated on the given inputs" };
  }
  return {
    ir,
    shrunkIc,
    note:
      `IC ${shrunkIc.toFixed(4)} (EB-shrunk from ${ic.toFixed(4)} by n/(n+${COMPOSITE_FIT_SHRINK_K}) = ${shrink.toFixed(3)} over ${n} cross-sections) × √breadth ${breadth.toFixed(1)}/yr → ` +
      `an achievable IR of ≈${ir.toFixed(2)} — IR ≈ IC × √breadth (Grinold): a budget, not a promise`,
  };
}

export function edgeOverBenchmarkPct(ir: number | null, benchmarkVolPct: number | null): number | null {
  const fIr = isNum(ir) ? ir : null;
  const fVol = isNum(benchmarkVolPct) ? benchmarkVolPct : null;
  if (fIr === null || fVol === null || fVol <= 0) return null;
  return roundTo(fIr * fVol, 2);
}

export interface AlphaBudgetCheck {
  id: string;
  formula: string;
  note: string;
  expected: number | null;
  actual: number | null;
  tol: number;
  pass: boolean;
}

export interface AlphaBudgetSelfTestResult {
  checks: AlphaBudgetCheck[];
  allPass: boolean;
}

export function alphaBudgetSelfTest(): AlphaBudgetSelfTestResult {
  const checks: AlphaBudgetCheck[] = [];

  const check = (id: string, formula: string, note: string, expected: number | null, actual: number | null, tol = 0.02): void => {
    const row = selfCheckRow(id, formula, note, expected, actual, tol);
    checks.push({ id: row.fn, formula: row.formula, note: row.input, expected: row.expected, actual: row.actual, tol, pass: row.pass });
  };

  const r1 = achievableIr({ ic: 0.05, icN: 100, breadthPerYear: 100 });
  check("achievableIr-shrunkIc-0.05-100", "shrunkIc = ic × n/(n+10)", "IC 0.05, n 100 → 0.05 × 10/11 = 0.0455", 0.0455, r1.shrunkIc, 0.00005);

  check("achievableIr-0.05-100", "IR = shrunkIc × √breadth", "IC 0.05, n 100, breadth 100 → 0.4545", 0.4545, r1.ir, 0.0005);

  const r2 = achievableIr({ ic: 0.03, icN: 500, breadthPerYear: 500 });
  check("achievableIr-shrunkIc-0.03-500", "shrunkIc = ic × n/(n+10)", "IC 0.03, n 500 → 0.03 × 500/510 = 0.0294", 0.0294, r2.shrunkIc, 0.00005);
  check("achievableIr-0.03-500", "IR = shrunkIc × √breadth", "IC 0.03, n 500, breadth 500 → 0.6577", 0.6577, r2.ir, 0.0005);

  const r3 = achievableIr({ ic: 0.05, icN: 100, breadthPerYear: 10 });
  check("achievableIr-sqrt-breadth-law", "breadth ÷ 10 ⇒ IR ÷ √10", "IC 0.05, n 100, breadth 10 → 0.1437", 0.1437, r3.ir, 0.0005);

  const r4 = achievableIr({ ic: 0.1, icN: 20, breadthPerYear: 100 });
  check("achievableIr-floor-n20", "n < 30 ⇒ null (the fit floor)", "IC 0.10, n 20 → not measured yet", null, r4.ir, 0.001);

  check("achievableIr-null-ic", "absent IC ⇒ null", "ic null", null, achievableIr({ ic: null, icN: 100, breadthPerYear: 100 }).ir, 0.001);
  check("achievableIr-null-n", "absent n ⇒ null", "icN null", null, achievableIr({ ic: 0.05, icN: null, breadthPerYear: 100 }).ir, 0.001);
  check("achievableIr-null-breadth", "absent breadth ⇒ null", "breadth null", null, achievableIr({ ic: 0.05, icN: 100, breadthPerYear: null }).ir, 0.001);
  check("achievableIr-zero-breadth", "breadth ≤ 0 ⇒ null", "breadth 0", null, achievableIr({ ic: 0.05, icN: 100, breadthPerYear: 0 }).ir, 0.001);

  check("edge-0.5-13", "edge_pp = IR × benchmark vol %", "IR 0.5, vol 13% → 6.5pp", 6.5, edgeOverBenchmarkPct(0.5, 13), 0.001);

  check("edge-negative-ir", "the sign is honest — a negative budget stays negative", "IR −0.25, vol 12% → −3pp", -3, edgeOverBenchmarkPct(-0.25, 12), 0.001);
  check("edge-null-ir", "absent IR ⇒ null", "ir null", null, edgeOverBenchmarkPct(null, 13), 0.001);
  check("edge-null-vol", "absent benchmark vol ⇒ null", "vol null", null, edgeOverBenchmarkPct(0.5, null), 0.001);
  check("edge-zero-vol", "a 0%-vol benchmark is not a measurement ⇒ null", "vol 0", null, edgeOverBenchmarkPct(0.5, 0), 0.001);

  const passed = checks.filter((c) => c.pass).length;
  return { checks, allPass: passed === checks.length };
}
