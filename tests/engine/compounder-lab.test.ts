import { describe, expect, test } from "bun:test";
import { runCompounderLab, decomposeReturn, buildAutoLabInputs } from "../../src/lib/engine/compounder-lab";
import type { LabInputs, LabScenarioResult } from "../../src/lib/engine/types";

const BASE_INPUTS: LabInputs = {
  investmentAmount: 100000,
  epsCagrPct: 15,
  revenueCagrPct: 15,
  fcfCagrPct: 12,
  terminalPe: 20,
  dividendYieldPct: 1,
  holdingYears: 10,
};

function labMath(
  eps0: number,
  price0: number,
  gPct: number,
  pe: number,
  dyPct: number,
  n: number,
  invest: number,
) {
  const g = gPct / 100;
  const dy = dyPct / 100;
  const entryPe = price0 / eps0;
  let cumDiv = 0;
  const rows: { year: number; eps: number; priceAtPe: number; dps: number; cum: number }[] = [];
  for (let t = 1; t <= n; t++) {
    const prevEps = eps0 * Math.pow(1 + g, t - 1);
    const prevPrice = Math.max(prevEps * entryPe, 0.05 * price0);
    const eps = Math.max(eps0 * Math.pow(1 + g, t), 0.05);
    const dps = dy * prevPrice;
    cumDiv += dps;
    rows.push({ year: t, eps, priceAtPe: eps * pe, dps, cum: cumDiv });
  }
  const futureEps = rows[rows.length - 1].eps;
  const futurePrice = futureEps * pe;
  const shares = invest / price0;
  const finalValue = futurePrice * shares + cumDiv * shares;
  const multiple = finalValue / invest;
  return {
    futureEps,
    futurePrice,
    dividendsTotal: cumDiv * shares,
    finalValue,
    multiple,
    cagr: (Math.pow(multiple, 1 / n) - 1) * 100,
    rows,
  };
}

const REFUSED = (s: LabScenarioResult) =>
  s.futureEps === null &&
  s.futureEstimatedPrice === null &&
  s.dividendsTotal === null &&
  s.finalValue === null &&
  s.multiple === null &&
  s.cagrPct === null &&
  s.rows.length === 0;

describe("runCompounderLab — base-case math (documented formulas)", () => {
  const r = runCompounderLab(BASE_INPUTS, 10, 200);
  const base = r.scenarios.find((s) => s.label === "Base case")!;
  const exp = labMath(10, 200, 15, 20, 1, 10, 100000);

  test("three scenarios in Bear/Base/Bull order; base echoes the inputs untouched", () => {
    expect(r.scenarios.map((s) => s.label)).toEqual(["Bear case", "Base case", "Bull case"]);
    expect(base.inputs).toEqual(BASE_INPUTS);
  });

  test("entry P/E = price / EPS", () => {
    expect(r.currentPe).toBe(20);
    expect(r.currentEps).toBe(10);
    expect(r.currentPrice).toBe(200);
  });

  test("future EPS = EPS_0 × (1+g)^N and future price = EPS_N × terminal P/E", () => {
    expect(base.futureEps).toBeCloseTo(exp.futureEps, 6);
    expect(base.futureEps).toBeCloseTo(40.4556, 3);
    expect(base.futureEstimatedPrice).toBeCloseTo(exp.futurePrice, 6);
    expect(base.rows).toHaveLength(10);
  });

  test("dividends = yield on prior-year value, accumulated as cash (not reinvested)", () => {
    for (let i = 0; i < 10; i++) {
      expect(base.rows[i].year).toBe(i + 1);
      expect(base.rows[i].eps).toBeCloseTo(exp.rows[i].eps, 6);
      expect(base.rows[i].priceAtPe).toBeCloseTo(exp.rows[i].priceAtPe, 6);
      expect(base.rows[i].dividendPerShare).toBeCloseTo(exp.rows[i].dps, 6);
      expect(base.rows[i].cumulativeDividendPerShare).toBeCloseTo(exp.rows[i].cum, 6);
    }

    expect(base.rows[0].dividendPerShare).toBeCloseTo(2, 6);
    expect(base.rows[0].cumulativeDividendPerShare).toBeCloseTo(2, 6);
    expect(base.dividendsTotal).toBeCloseTo(exp.dividendsTotal, 4);
  });

  test("final value = exit price + cumulative dividends on the shares bought; CAGR follows", () => {
    expect(base.finalValue).toBeCloseTo(exp.finalValue, 4);
    expect(base.multiple).toBeCloseTo(exp.multiple, 8);
    expect(base.cagrPct).toBeCloseTo(exp.cagr, 4);
    expect(base.cagrPct).toBeCloseTo(15.565, 2);
  });

  test("revenue/FCF CAGR inputs are context only — they cannot move the math", () => {
    const r2 = runCompounderLab({ ...BASE_INPUTS, revenueCagrPct: 50, fcfCagrPct: -30 }, 10, 200);
    const base2 = r2.scenarios.find((s) => s.label === "Base case")!;
    expect(base2.futureEps).toBe(base.futureEps);
    expect(base2.futureEstimatedPrice).toBe(base.futureEstimatedPrice);
    expect(base2.dividendsTotal).toBe(base.dividendsTotal);
    expect(base2.finalValue).toBe(base.finalValue);
    expect(base2.multiple).toBe(base.multiple);
    expect(base2.cagrPct).toBe(base.cagrPct);
    expect(base2.rows).toEqual(base.rows);
    expect(r2.sensitivity).toEqual(r.sensitivity);
  });
});

describe("runCompounderLab — Bear / Base / Bull construction and clamps", () => {
  test("bear = growth −5pp & exit P/E ×0.8; bull = +5pp & ×1.2 (dividend yield preserved)", () => {
    const r = runCompounderLab(BASE_INPUTS, 10, 200);
    const bear = r.scenarios[0];
    const bull = r.scenarios[2];
    expect(bear.inputs.epsCagrPct).toBe(10);
    expect(bear.inputs.terminalPe).toBeCloseTo(16, 6);
    expect(bear.inputs.dividendYieldPct).toBe(1);
    expect(bull.inputs.epsCagrPct).toBe(20);
    expect(bull.inputs.terminalPe).toBeCloseTo(24, 6);
    expect(bull.inputs.dividendYieldPct).toBe(1);
    const bearExp = labMath(10, 200, 10, 16, 1, 10, 100000);
    const bullExp = labMath(10, 200, 20, 24, 1, 10, 100000);
    expect(bear.cagrPct).toBeCloseTo(bearExp.cagr, 4);
    expect(bull.cagrPct).toBeCloseTo(bullExp.cagr, 4);
    expect(bear.cagrPct!).toBeLessThan(bull.cagrPct!);
  });

  test("growth clamps to [−10, +30] and exit P/E clamps to [3, 120]/[3, 150]", () => {
    const hot = runCompounderLab({ ...BASE_INPUTS, epsCagrPct: 40, terminalPe: 200 }, 10, 200);
    expect(hot.scenarios[0].inputs.epsCagrPct).toBe(30);
    expect(hot.scenarios[2].inputs.epsCagrPct).toBe(30);
    expect(hot.scenarios[0].inputs.terminalPe).toBe(120);
    expect(hot.scenarios[2].inputs.terminalPe).toBe(150);
    const cold = runCompounderLab({ ...BASE_INPUTS, epsCagrPct: -50, terminalPe: 2 }, 10, 200);
    expect(cold.scenarios[0].inputs.epsCagrPct).toBe(-10);
    expect(cold.scenarios[2].inputs.epsCagrPct).toBe(-10);
    expect(cold.scenarios[0].inputs.terminalPe).toBe(3);
    expect(cold.scenarios[2].inputs.terminalPe).toBe(3);
  });

  test("holding period clamps to 1–30 years and rounds fractional years", () => {
    expect(runCompounderLab({ ...BASE_INPUTS, holdingYears: 0 }, 10, 200).scenarios[1].rows).toHaveLength(1);
    expect(runCompounderLab({ ...BASE_INPUTS, holdingYears: 100 }, 10, 200).scenarios[1].rows).toHaveLength(30);
    expect(runCompounderLab({ ...BASE_INPUTS, holdingYears: 2.6 }, 10, 200).scenarios[1].rows).toHaveLength(3);
  });

  test("zero dividend yield → final value is the exit price alone", () => {
    const r = runCompounderLab({ ...BASE_INPUTS, dividendYieldPct: 0 }, 10, 200);
    const s = r.scenarios[1];
    expect(s.dividendsTotal).toBeCloseTo(0, 9);
    expect(s.finalValue).toBeCloseTo(s.futureEstimatedPrice! * (100000 / 200), 6);
    expect(s.multiple).toBeCloseTo((10 * Math.pow(1.15, 10) * 20) / 200, 6);
  });
});

describe("runCompounderLab — refusal paths (never NaN, never fabricated)", () => {
  test("missing or non-positive EPS → every scenario refuses", () => {
    for (const eps of [null, 0, -5] as (number | null)[]) {
      const r = runCompounderLab(BASE_INPUTS, eps, 200);
      expect(r.currentPe).toBeNull();
      for (const s of r.scenarios) expect(REFUSED(s)).toBe(true);
    }
  });

  test("missing or non-positive price → every scenario refuses", () => {
    for (const price of [null, 0, -1] as (number | null)[]) {
      const r = runCompounderLab(BASE_INPUTS, 10, price);
      expect(r.currentPe).toBeNull();
      for (const s of r.scenarios) expect(REFUSED(s)).toBe(true);
    }
  });

  test("non-positive investment amount refuses instead of emitting NaN (regression)", () => {

    for (const invest of [0, -1000]) {
      const r = runCompounderLab({ ...BASE_INPUTS, investmentAmount: invest }, 10, 200);
      for (const s of r.scenarios) expect(REFUSED(s)).toBe(true);
      for (const row of r.sensitivity.cagr) {
        for (const cell of row) {
          expect(Number.isFinite(cell)).toBe(true);
          expect(cell).toBe(0);
        }
      }
    }
  });

  test("deep collapse in EPS never yields NaN — the ₹0.05 EPS floor holds", () => {
    const r = runCompounderLab({ ...BASE_INPUTS, epsCagrPct: -95 }, 1, 1);
    const s = r.scenarios[1];
    expect(s.futureEps).toBeCloseTo(0.05, 9);
    for (const row of s.rows) expect(row.eps).toBeGreaterThanOrEqual(0.05);
    expect(Number.isFinite(s.multiple)).toBe(true);
    expect(Number.isFinite(s.cagrPct)).toBe(true);

    const z = runCompounderLab({ ...BASE_INPUTS, epsCagrPct: -100 }, 10, 200).scenarios[1];
    expect(z.futureEps).toBeCloseTo(0.05, 9);
    expect(Number.isFinite(z.multiple)).toBe(true);
    expect(Number.isFinite(z.cagrPct)).toBe(true);
  });
});

describe("runCompounderLab — sensitivity grid (normalised rate math)", () => {
  test("grid axes: base growth ±10pp..±25pp (≤7 rows) and exit P/E ×0.6..×1.4", () => {
    const r = runCompounderLab({ ...BASE_INPUTS, epsCagrPct: 15 }, 10, 200);
    expect(r.sensitivity.epsCagrValues).toEqual([5, 10, 15, 20, 25, 30, 35]);
    expect(r.sensitivity.terminalPeValues).toEqual([12, 16, 20, 24, 28]);
    expect(r.sensitivity.cagr).toHaveLength(7);
    for (const row of r.sensitivity.cagr) expect(row).toHaveLength(5);
    expect(r.sensitivity.note).toContain("sensitivity");
  });

  test("every cell matches the documented normalised formula (EPS = 1, price = 1)", () => {
    const inputs: LabInputs = { ...BASE_INPUTS, epsCagrPct: 10, holdingYears: 10 };
    const r = runCompounderLab(inputs, 10, 200);
    const { epsCagrValues, terminalPeValues, cagr } = r.sensitivity;
    for (let i = 0; i < epsCagrValues.length; i++) {
      for (let j = 0; j < terminalPeValues.length; j++) {
        const exp = labMath(1, 1, epsCagrValues[i], terminalPeValues[j], 1, 10, 100000);
        expect(cagr[i][j]).toBeCloseTo(exp.cagr, 4);
      }
    }
  });

  test("the g = 0 row is pure exit-multiple arithmetic: (pe + dy×N)^(1/N) − 1", () => {
    const inputs: LabInputs = { ...BASE_INPUTS, epsCagrPct: 10 };
    const r = runCompounderLab(inputs, 10, 200);
    const { terminalPeValues, cagr } = r.sensitivity;
    expect(r.sensitivity.epsCagrValues[0]).toBe(0);
    for (let j = 0; j < terminalPeValues.length; j++) {
      const expected = (Math.pow(terminalPeValues[j] + 0.01 * 10, 1 / 10) - 1) * 100;
      expect(cagr[0][j]).toBeCloseTo(expected, 4);
    }
  });

  test("more growth or a richer exit multiple always raises the cell CAGR", () => {
    const r = runCompounderLab({ ...BASE_INPUTS, epsCagrPct: 10 }, 10, 200);
    const { cagr } = r.sensitivity;
    for (let i = 0; i < cagr.length; i++) {
      for (let j = 0; j + 1 < cagr[i].length; j++) {
        expect(cagr[i][j]).toBeLessThan(cagr[i][j + 1]);
      }
    }
    for (let j = 0; j < cagr[0].length; j++) {
      for (let i = 0; i + 1 < cagr.length; i++) {
        expect(cagr[i][j]).toBeLessThan(cagr[i + 1][j]);
      }
    }
  });

  test("disclaimers: scenario-not-prediction, un-reinvested dividends, exit-multiple warning", () => {
    const r = runCompounderLab(BASE_INPUTS, 10, 200);
    expect(r.disclaimers).toHaveLength(4);
    expect(r.disclaimers[0]).toContain("SCENARIO ANALYSIS — NOT A PREDICTION");
    expect(r.disclaimers[1]).toContain("NOT reinvested");
    expect(r.disclaimers.join(" ")).toContain("exit multiple");
  });
});

describe("decomposeReturn — multiplicative identity reported additively", () => {
  test("(1+total)^N = (1+g)^N × (1+dy)^N × (PE_N/PE_0); parts sum exactly", () => {
    const d = decomposeReturn({ epsCagrPct: 15, dividendYieldPct: 1, currentPe: 20, terminalPe: 20, holdingYears: 10 });
    const totalMultiple = Math.pow(1.15, 10) * Math.pow(1.01, 10) * 1;
    const totalCagr = (Math.pow(totalMultiple, 1 / 10) - 1) * 100;
    expect(d.earningsGrowthComponentPct).toBe(15);
    expect(d.dividendComponentPct).toBe(1);
    expect(d.valuationComponentPct).toBeCloseTo(0, 9);
    expect(d.totalScenarioReturnCagrPct).toBeCloseTo(totalCagr, 6);
    const sum =
      d.earningsGrowthComponentPct + d.dividendComponentPct + d.valuationComponentPct + d.interactionPct;
    expect(sum).toBeCloseTo(d.totalScenarioReturnCagrPct, 9);
    expect(Math.abs(d.interactionPct)).toBeLessThan(1);
  });

  test("P/E contraction is a negative valuation component", () => {
    const d = decomposeReturn({ epsCagrPct: 15, dividendYieldPct: 1, currentPe: 20, terminalPe: 10, holdingYears: 10 });
    expect(d.valuationComponentPct).toBeCloseTo((Math.pow(0.5, 1 / 10) - 1) * 100, 6);
    expect(d.valuationComponentPct).toBeLessThan(0);
    expect(d.totalScenarioReturnCagrPct).toBeCloseTo(
      (Math.pow(Math.pow(1.15, 10) * Math.pow(1.01, 10) * 0.5, 1 / 10) - 1) * 100,
      6,
    );
  });

  test("P/E expansion shows how much of a 'growth story' is just re-rating", () => {
    const d = decomposeReturn({ epsCagrPct: 15, dividendYieldPct: 0, currentPe: 20, terminalPe: 40, holdingYears: 10 });
    expect(d.valuationComponentPct).toBeCloseTo((Math.pow(2, 1 / 10) - 1) * 100, 6);
    expect(d.totalScenarioReturnCagrPct).toBeCloseTo((Math.pow(Math.pow(1.15, 10) * 2, 1 / 10) - 1) * 100, 6);
    expect(d.note).toContain("re-rating");
  });

  test("null inputs default to zero growth / zero yield / no re-rating — never NaN", () => {
    const d = decomposeReturn({
      epsCagrPct: null,
      dividendYieldPct: null,
      currentPe: null,
      terminalPe: null,
      holdingYears: 10,
    });
    expect(d.earningsGrowthComponentPct).toBe(0);
    expect(d.dividendComponentPct).toBe(0);
    expect(d.valuationComponentPct).toBe(0);
    expect(d.interactionPct).toBe(0);
    expect(d.totalScenarioReturnCagrPct).toBe(0);
    expect(d.currentPe).toBeNull();
    expect(d.terminalPe).toBeNull();
    expect(Number.isFinite(d.totalScenarioReturnCagrPct)).toBe(true);
  });

  test("holding years clamp 1–30 (0 falls back to the documented 10)", () => {
    expect(decomposeReturn({ epsCagrPct: 10, dividendYieldPct: 0, currentPe: 20, terminalPe: 20, holdingYears: 0 }).holdingYears).toBe(10);
    expect(decomposeReturn({ epsCagrPct: 10, dividendYieldPct: 0, currentPe: 20, terminalPe: 20, holdingYears: 100 }).holdingYears).toBe(30);
    expect(decomposeReturn({ epsCagrPct: 10, dividendYieldPct: 0, currentPe: 20, terminalPe: 20, holdingYears: 2.6 }).holdingYears).toBe(3);
  });
});

describe("buildAutoLabInputs — anchor selection", () => {
  test("growthBasePct wins over revenue/EPS CAGR (first available)", () => {
    const r = buildAutoLabInputs({ growthBasePct: 9.5, revenueCagrPct: 20, epsCagrPct: 18, currentPe: 30, dividendYieldPct: 1.2 });
    expect(r.inputs.epsCagrPct).toBe(9.5);
    expect(r.anchors.some((a) => a.includes("the provided growth base"))).toBe(true);
  });

  test("revenue CAGR is the fallback anchor, EPS CAGR the last resort", () => {
    const rev = buildAutoLabInputs({ revenueCagrPct: 14, epsCagrPct: 18, currentPe: 30 });
    expect(rev.inputs.epsCagrPct).toBe(14);
    expect(rev.anchors.some((a) => a.includes("the 5-year revenue CAGR"))).toBe(true);
    const eps = buildAutoLabInputs({ epsCagrPct: 18, currentPe: 30 });
    expect(eps.inputs.epsCagrPct).toBe(18);
    expect(eps.anchors.some((a) => a.includes("the 5-year EPS CAGR"))).toBe(true);
  });

  test("growth clamped to 0–20 with the raw value named in the anchor", () => {
    const hot = buildAutoLabInputs({ revenueCagrPct: 35, currentPe: 30 });
    expect(hot.inputs.epsCagrPct).toBe(20);
    expect(hot.anchors.some((a) => a.includes("raw 35.0%") && a.includes("clamped to 0–20"))).toBe(true);
    const cold = buildAutoLabInputs({ revenueCagrPct: -8, currentPe: 30 });
    expect(cold.inputs.epsCagrPct).toBe(0);
  });

  test("terminal P/E: current P/E preferred, 5y median fallback, clamp 5–60", () => {
    const cur = buildAutoLabInputs({ revenueCagrPct: 10, currentPe: 28.4, medianPe5y: 15 });
    expect(cur.inputs.terminalPe).toBe(28.4);
    expect(cur.anchors.some((a) => a.includes("current price ÷ latest EPS"))).toBe(true);
    const med = buildAutoLabInputs({ revenueCagrPct: 10, medianPe5y: 15 });
    expect(med.inputs.terminalPe).toBe(15);
    expect(med.anchors.some((a) => a.includes("5-year median historical P/E"))).toBe(true);
    const clamped = buildAutoLabInputs({ revenueCagrPct: 10, currentPe: 150 });
    expect(clamped.inputs.terminalPe).toBe(60);
    expect(clamped.anchors.some((a) => a.includes("clamped to 5–60"))).toBe(true);
  });

  test("dividend yield passes through; absent → 0 with an honest missing note", () => {
    const withDiv = buildAutoLabInputs({ revenueCagrPct: 10, currentPe: 30, dividendYieldPct: 0.75 });
    expect(withDiv.inputs.dividendYieldPct).toBe(0.8);
    expect(withDiv.anchors.some((a) => a.includes("dividend yield 0.8%"))).toBe(true);
    const noDiv = buildAutoLabInputs({ revenueCagrPct: 10, currentPe: 30 });
    expect(noDiv.inputs.dividendYieldPct).toBe(0);
    expect(noDiv.missing.some((m) => m.includes("dividend yield"))).toBe(true);
  });

  test("investmentAmount default 100000, years default 10 (pass-through when given)", () => {
    const def = buildAutoLabInputs({ revenueCagrPct: 10, currentPe: 30 });
    expect(def.inputs.investmentAmount).toBe(100000);
    expect(def.inputs.holdingYears).toBe(10);
    const given = buildAutoLabInputs({ revenueCagrPct: 10, currentPe: 30, investmentAmount: 250000, years: 15 });
    expect(given.inputs.investmentAmount).toBe(250000);
    expect(given.inputs.holdingYears).toBe(15);
  });

  test("empty data → documented defaults, everything named in missing, nothing guessed", () => {
    const r = buildAutoLabInputs({});
    expect(r.inputs).toEqual({
      investmentAmount: 100000,
      epsCagrPct: 12,
      revenueCagrPct: 12,
      fcfCagrPct: 12,
      terminalPe: 25,
      dividendYieldPct: 0,
      holdingYears: 10,
    });
    expect(r.anchors).toEqual([]);
    expect(r.missing.length).toBeGreaterThanOrEqual(4);
    expect(r.missing.some((m) => m.includes("growth anchor"))).toBe(true);
    expect(r.missing.some((m) => m.includes("terminal P/E"))).toBe(true);
  });

  test("full data → complete anchors list, zero growth/P/E gaps in missing", () => {
    const r = buildAutoLabInputs({ revenueCagrPct: 12.3, epsCagrPct: 15, currentPe: 24, dividendYieldPct: 0.6, fcfCagrPct: 11 });
    expect(r.inputs.epsCagrPct).toBe(12.3);
    expect(r.inputs.revenueCagrPct).toBe(12.3);
    expect(r.inputs.fcfCagrPct).toBe(11);
    expect(r.inputs.terminalPe).toBe(24);
    expect(r.anchors.length).toBeGreaterThanOrEqual(4);
    expect(r.missing.some((m) => m.includes("growth anchor"))).toBe(false);
    expect(r.missing.some((m) => m.includes("terminal P/E"))).toBe(false);

    expect(r.missing.some((m) => m.includes("FCF CAGR context"))).toBe(false);
    const noFcf = buildAutoLabInputs({ revenueCagrPct: 12.3, currentPe: 24 });
    expect(noFcf.missing.some((m) => m.includes("FCF CAGR context"))).toBe(true);
  });
});
