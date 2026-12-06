import { describe, expect, test } from "bun:test";
import {
  buildPriceAnalysis,
  deriveScenarioDefaults,
  scenarioPoint,
  runPriceScenarios,
  buildPriceScenarios,
} from "../../src/lib/engine/scenarios";
import {
  fy,
  profile,
  compounder,
  compounderProfile,
  bankYears,
  bankProfile,
  lossMakerYears,
} from "./fixtures";
import type { YearlyFinancials, ScenarioAssumptions } from "../../src/lib/engine/types";

const A: ScenarioAssumptions = { epsGrowthPct: 8, peBear: 10, peBase: 20, peBull: 40 };

const rows = (n: number, f: (i: number) => Partial<YearlyFinancials>): YearlyFinancials[] =>
  Array.from({ length: n }, (_, i) => fy({ fiscalYear: `FY${2020 + i}`, year: 2020 + i, ...f(i) }));

const LABEL = "MODEL SCENARIO — NOT A PREDICTION";

describe("scenarios: scenarioPoint (Expected EPS × Assumed P/E)", () => {
  test("3-month horizon compounds EPS for a quarter and prices every band", () => {
    const p = scenarioPoint("Bear", 100, 10, A, 0.25);
    const expectedEps = 10 * Math.pow(1.08, 0.25);
    expect(expectedEps).toBeCloseTo(10.1943, 3);
    expect(p.assumedEps).toBeCloseTo(expectedEps, 1);
    expect(p.assumedPe).toBe(10);
    expect(p.price).toBeCloseTo(expectedEps * 10, 0);
    expect(p.price).toBe(101.9);
    expect(p.changePct).toBeCloseTo(((expectedEps * 10) / 100 - 1) * 100, 1);
    expect(p.epsGrowthPct).toBe(8);
    expect(p.formulaNote).toContain("Expected EPS ₹10.19");
    expect(p.formulaNote).toContain("(₹10.00 × (1 + 8.0%)^0.25yr)");
    expect(p.formulaNote).toContain("Assumed P/E 10.0×");
  });

  test("label selects the assumed P/E: Bear/Base/Bull", () => {
    for (const [label, pe] of [["Bear", 10], ["Base", 20], ["Bull", 40]] as const) {
      const p = scenarioPoint(label, 100, 10, A, 0.25);
      expect(p.assumedPe).toBe(pe);
      expect(p.label).toBe(label);
    }
  });

  test("6-month horizon uses half a year of growth (larger move than 3-month)", () => {
    const p3 = scenarioPoint("Base", 100, 10, A, 0.25);
    const p6 = scenarioPoint("Base", 100, 10, A, 0.5);
    expect(p6.assumedEps).toBeCloseTo(10 * Math.pow(1.08, 0.5), 1);
    expect(p6.price).toBeCloseTo(p3.price! * Math.pow(1.08, 0.25), 0);
    expect(p6.price!).toBeGreaterThan(p3.price!);
    expect(p6.changePct!).toBeGreaterThan(p3.changePct!);
  });

  test("negative growth shrinks the expected EPS (price tracks the formula, no floor)", () => {

    const p = scenarioPoint("Base", 100, 10, { epsGrowthPct: -50, peBear: 8, peBase: 10, peBull: 40 }, 0.5);
    expect(p.assumedEps).toBeCloseTo(10 * Math.pow(0.5, 0.5), 1);
    expect(p.price).toBeCloseTo(10 * Math.pow(0.5, 0.5) * 10, 0);
    expect(p.changePct!).toBeLessThan(0);
    expect(p.changePct).toBeCloseTo((Math.pow(0.5, 0.5) - 1) * 100, 1);
  });

  test("refusal point: null price, null EPS and non-positive EPS never fabricate", () => {
    for (const [price, eps] of [[null, 10], [100, null], [100, 0], [100, -5]] as const) {
      const p = scenarioPoint("Base", price, eps, A, 0.25);
      expect(p.price).toBeNull();
      expect(p.changePct).toBeNull();
      expect(p.assumedEps).toBeNull();
      expect(p.assumedPe).toBeNull();
      expect(p.epsGrowthPct).toBeNull();
      expect(p.formulaNote).toBe("Not computable — missing price or positive EPS.");
    }
  });

  test("hostile: zero price does not crash (price is still computed)", () => {
    const p = scenarioPoint("Base", 0, 10, A, 0.25);
    expect(Number.isFinite(p.price!)).toBe(true);
    expect(typeof p.formulaNote).toBe("string");
  });
});

describe("scenarios: runPriceScenarios", () => {
  test("returns Bear/Base/Bull in order for the 3-month horizon", () => {
    const h = runPriceScenarios(100, 10, A, "3-MONTH");
    expect(h.horizon).toBe("3-MONTH");
    expect(h.points.map((p) => p.label)).toEqual(["Bear", "Base", "Bull"]);
    expect(h.points[0].price!).toBeLessThan(h.points[1].price!);
    expect(h.points[1].price!).toBeLessThan(h.points[2].price!);
  });

  test("6-month horizon compounds the same assumptions for half a year", () => {
    const h = runPriceScenarios(100, 10, A, "6-MONTH");
    expect(h.horizon).toBe("6-MONTH");
    expect(h.points[0].assumedEps).toBeCloseTo(10 * Math.pow(1.08, 0.5), 1);
  });

  test("refusal propagates to all three points of both horizons", () => {
    for (const horizon of ["3-MONTH", "6-MONTH"] as const) {
      const h = runPriceScenarios(null, 10, A, horizon);
      expect(h.points).toHaveLength(3);
      for (const p of h.points) {
        expect(p.price).toBeNull();
        expect(p.formulaNote).toContain("Not computable");
      }
    }
  });
});

describe("scenarios: deriveScenarioDefaults refusals (never fabricated)", () => {
  const good = rows(5, () => ({ eps: 10, revenue: 100 }));

  test("no price on record ⇒ CANNOT ASSESS", () => {
    const d = deriveScenarioDefaults(good, profile({ price: null as unknown as number }));
    expect(d.refusal).toBe("CANNOT ASSESS — no price on record for this company.");
    expect(d.assumptions).toEqual({ epsGrowthPct: 0, peBear: 0, peBase: 0, peBull: 0 });
    expect(d.currentEps).toBe(10);
    expect(d.basis).toBe("");
  });

  test("no EPS on record ⇒ CANNOT ASSESS", () => {
    const d = deriveScenarioDefaults(rows(5, () => ({ eps: null })), profile({ price: 100 }));
    expect(d.refusal).toBe("CANNOT ASSESS — no EPS on record for the latest year.");
    expect(d.currentEps).toBeNull();
  });

  test("loss in the latest year ⇒ CANNOT ASSESS — loss-makers are refused, not modelled", () => {
    const lossRows = lossMakerYears();
    const d = deriveScenarioDefaults(lossRows, profile({ price: 50 }));
    expect(d.refusal).toContain("CANNOT ASSESS — the company made a loss in the latest year");
    expect(d.refusal).toContain("refused rather than fabricated");
    expect(d.currentEps).toBe(lossRows[lossRows.length - 1].eps ?? null);
    expect(d.currentEps!).toBeLessThan(0);
  });

  test("empty financials ⇒ no-EPS refusal, no crash", () => {
    const d = deriveScenarioDefaults([], profile({ price: 100 }));
    expect(d.refusal).toBe("CANNOT ASSESS — no EPS on record for the latest year.");
  });
});

describe("scenarios: deriveScenarioDefaults growth assumption", () => {
  const hist = (eps: number[], revenue: number[]) =>
    eps.map((e, i) => fy({ fiscalYear: `FY${2020 + i}`, year: 2020 + i, eps: e, revenue: revenue[i] }));

  test("5-year EPS CAGR is the primary growth base", () => {
    const eps = [10, 11, 12.1, 13.31, 14.64, 16.11];
    const r = deriveScenarioDefaults(hist(eps, [100, 103, 106, 109, 112, 115]), profile({ price: 200 }));
    const expected = Math.round(((Math.pow(16.11 / 10, 1 / 5) - 1) * 100) * 10) / 10;
    expect(expected).toBe(10);
    expect(r.assumptions.epsGrowthPct).toBe(10);
    expect(r.basis).toContain("the company's own 5-year EPS CAGR (per-share, net of dilution)");
  });

  test("falls back to the 5-year revenue CAGR when EPS history is unusable", () => {

    const eps = [-5, 2, 3, 4, 5, 6];
    const revenue = [100, 110, 120, 131, 143, 160];
    const r = deriveScenarioDefaults(hist(eps, revenue), profile({ price: 100 }));
    const expected = Math.round(((Math.pow(160 / 100, 1 / 5) - 1) * 100) * 10) / 10;
    expect(expected).toBe(9.9);
    expect(r.assumptions.epsGrowthPct).toBe(9.9);
    expect(r.basis).toContain("the 5-year revenue CAGR (EPS history unusable — losses/gaps at window start)");
  });

  test("flat earnings assumed when neither CAGR is computable", () => {

    const r = deriveScenarioDefaults(
      rows(3, (i) => ({ eps: i === 0 ? null : 10 + i, revenue: i === 0 ? null : 100 })),
      profile({ price: 100 }),
    );
    expect(r.assumptions.epsGrowthPct).toBe(0);
    expect(r.basis).toContain("flat earnings assumed");
  });

  test("sparse FY rows: the CAGR exponent is the ACTUAL year span, not the row count (v4.16.8 pin)", () => {

    const sparse = [
      fy({ fiscalYear: "FY2020", year: 2020, eps: 100, revenue: 1000 }),
      fy({ fiscalYear: "FY2022", year: 2022, eps: 110, revenue: 1100 }),
      fy({ fiscalYear: "FY2024", year: 2024, eps: 121, revenue: 1210 }),
    ];
    const r = deriveScenarioDefaults(sparse, profile({ price: 200 }));
    const expected = Math.round(((Math.pow(121 / 100, 1 / 4) - 1) * 100) * 10) / 10;
    expect(expected).toBe(4.9);
    expect(r.assumptions.epsGrowthPct).toBe(4.9);
    expect(r.basis).toContain("the company's own 5-year EPS CAGR");
  });

  test("duplicate year labels: no honest time base ⇒ CAGR null, flat earnings assumed (v4.16.8)", () => {

    const dup = [
      fy({ fiscalYear: "FY2024", year: 2024, eps: 10, revenue: 100 }),
      fy({ fiscalYear: "FY2024", year: 2024, eps: 11, revenue: 110 }),
      fy({ fiscalYear: "FY2024", year: 2024, eps: 12, revenue: 121 }),
    ];
    const r = deriveScenarioDefaults(dup, profile({ price: 200 }));
    expect(r.assumptions.epsGrowthPct).toBe(0);
    expect(r.basis).toContain("flat earnings assumed");
  });
});

describe("scenarios: deriveScenarioDefaults multiple band", () => {
  const bandRows = (histPe: (number | null)[]) =>
    histPe.map((p, i) => fy({ fiscalYear: `FY${2021 + i}`, year: 2021 + i, eps: 10 + i, histPe: p }));

  test("Bear = band low, Base = band median, Bull = band high (capped at 2× median)", () => {
    const r = deriveScenarioDefaults(bandRows([12, 18, 20, 22, 45]), profile({ price: 200 }));
    expect(r.refusal).toBeNull();
    expect(r.assumptions.peBear).toBe(12);
    expect(r.assumptions.peBase).toBe(20);
    expect(r.assumptions.peBull).toBe(40);
    expect(r.basis).toContain("Bear = band low (12.0×)");
    expect(r.basis).toContain("Base = band median (20.0×)");
    expect(r.basis).toContain("capped at 2× median");
  });

  test("uncapped bull when the band high is below 2× the median", () => {
    const r = deriveScenarioDefaults(bandRows([12, 18, 20, 22, 35]), profile({ price: 200 }));
    expect(r.assumptions.peBull).toBe(35);
    expect(r.basis).not.toContain("capped");
  });

  test("exactly 3 usable years is enough for the band (median = middle value)", () => {
    const r = deriveScenarioDefaults(bandRows([30, 10, 20]), profile({ price: 200 }));
    expect(r.assumptions.peBear).toBe(10);
    expect(r.assumptions.peBase).toBe(20);
    expect(r.assumptions.peBull).toBe(30);
  });

  test("junk historical P/Es (null/zero/negative) are filtered out", () => {
    const r = deriveScenarioDefaults(bandRows([null, 0, -5, 20, 30]), profile({ price: 200 }));

    expect(r.basis).toContain("documented fallback");
  });

  test("fewer than 3 usable years ⇒ fallback band = current P/E ± 25%", () => {
    const r = deriveScenarioDefaults(bandRows([null, null, null, null, null]), profile({ price: 120 }));
    const currentPe = 120 / 14;
    expect(r.assumptions.peBase).toBe(Math.round(currentPe * 10) / 10);
    expect(r.assumptions.peBear).toBe(Math.round(Math.max(1, currentPe * 0.75) * 10) / 10);
    expect(r.assumptions.peBull).toBe(Math.round(currentPe * 1.25 * 10) / 10);
    expect(r.basis).toContain("documented fallback");
    expect(r.basis).toContain("± 25%");
  });

  test("fallback bear multiple never drops below 1×", () => {

    const r = deriveScenarioDefaults(bandRows([null, null, null]), profile({ price: 24 }));
    expect(r.assumptions.peBase).toBe(2);
    expect(r.assumptions.peBear).toBe(1.5);
  });

  test("empty financials with a price and… no EPS ⇒ refusal (no band fabricated)", () => {
    const r = deriveScenarioDefaults([], profile({ price: 100 }));
    expect(r.refusal).not.toBeNull();
    expect(r.assumptions).toEqual({ epsGrowthPct: 0, peBear: 0, peBase: 0, peBull: 0 });
  });
});

describe("scenarios: buildPriceScenarios", () => {
  test("compounder: fallback band, labelled MODEL SCENARIO — NOT A PREDICTION", () => {
    const fys = compounder();
    const last = fys[fys.length - 1];
    const p = buildPriceScenarios(compounderProfile(), fys);
    expect(p.label).toBe(LABEL);
    expect(p.disclaimer).toContain("MODEL SCENARIOS, not predictions");
    expect(p.refusal).toBeNull();
    expect(p.currentPrice).toBe(500);
    expect(p.currentEps).toBe(last.eps ?? null);

    const first = fys[fys.length - 6];
    const epsCagr = (Math.pow(last.eps! / first.eps!, 1 / 5) - 1) * 100;
    expect(p.defaults.epsGrowthPct).toBe(Math.round(epsCagr * 10) / 10);
    expect(p.defaults.epsGrowthPct).toBe(15.6);

    const currentPe = 500 / last.eps!;
    expect(p.defaults.peBase).toBe(Math.round(currentPe * 10) / 10);
    expect(p.defaults.peBear).toBe(Math.round(Math.max(1, currentPe * 0.75) * 10) / 10);
    expect(p.defaults.peBull).toBe(Math.round(currentPe * 1.25 * 10) / 10);
  });

  test("compounder: both horizons price exactly Expected EPS × Assumed P/E", () => {
    const p = buildPriceScenarios(compounderProfile(), compounder());
    for (const [horizon, years] of [["threeMonth", 0.25], ["sixMonth", 0.5]] as const) {
      const h = p[horizon];
      for (const point of h.points) {
        const expectedEps = p.currentEps! * Math.pow(1 + p.defaults.epsGrowthPct / 100, years);
        const pe = point.label === "Bear" ? p.defaults.peBear : point.label === "Base" ? p.defaults.peBase : p.defaults.peBull;
        expect(point.assumedPe).toBe(pe);
        expect(point.assumedEps).toBeCloseTo(expectedEps, 1);
        expect(point.price).toBeCloseTo(expectedEps * pe, 0);
        expect(point.changePct).toBeCloseTo(((expectedEps * pe) / p.currentPrice! - 1) * 100, 0);
      }
    }

    expect(p.sixMonth.points[1].assumedEps!).toBeGreaterThan(p.threeMonth.points[1].assumedEps!);
  });

  test("loss-maker: refused rather than fabricated — every point null in both horizons", () => {
    const p = buildPriceScenarios(profile({ id: "loss", price: 50 }), lossMakerYears());
    expect(p.refusal).toContain("made a loss in the latest year");
    expect(p.currentEps).toBeLessThan(0);
    for (const h of [p.threeMonth, p.sixMonth]) {
      expect(h.points).toHaveLength(3);
      for (const point of h.points) {
        expect(point.price).toBeNull();
        expect(point.changePct).toBeNull();
        expect(point.assumedEps).toBeNull();
      }
    }
    expect(p.label).toBe(LABEL);
  });

  test("no price ⇒ refusal names the missing input", () => {
    const p = buildPriceScenarios(profile({ price: null as unknown as number }), compounder());
    expect(p.refusal).toBe("CANNOT ASSESS — no price on record for this company.");
    expect(p.currentPrice).toBeNull();
  });

  test("52-week range and position are surfaced (0 at the low, 100 at the high)", () => {
    const p = buildPriceScenarios(profile({ price: 500, w52High: 600, w52Low: 300 }), compounder());
    expect(p.w52.high).toBe(600);
    expect(p.w52.low).toBe(300);
    expect(p.w52.positionPct).toBeCloseTo((500 - 300) / (600 - 300) * 100, 1);
    expect(p.w52.positionPct).toBeCloseTo(66.67, 1);
  });

  test("bank fixture: histPe absent ⇒ documented fallback band (scenario works for lenders)", () => {
    const p = buildPriceScenarios(bankProfile(), bankYears());
    expect(p.refusal).toBeNull();
    expect(p.currentEps).toBeGreaterThan(0);
    expect(p.basis).toContain("documented fallback");
  });

  test("no BUY/SELL language anywhere in the block", () => {
    const p = buildPriceScenarios(compounderProfile(), compounder());
    const text = [p.label, p.disclaimer, p.basis, p.refusal ?? ""].join(" ");
    expect(/\b(BUY|SELL)\b/.test(text)).toBe(false);
    expect(text).toContain("NOT A PREDICTION");
  });
});

describe("scenarios: buildPriceAnalysis", () => {
  const latest = fy({
    fiscalYear: "FY2025", year: 2025,
    revenue: 200, ebitda: 80, ebit: 60, pat: 50, tax: 15,
    fcf: 20, equity: 200, totalDebt: 40, cash: 10,
    histPe: 22,
  });
  const pa = buildPriceAnalysis(
    profile({ marketCapCr: 1000, price: 500, w52High: 600, w52Low: 300 }),
    [latest],
    25,
  );

  test("multiples match the documented formulas (independently computed)", () => {
    expect(pa.currentPrice).toBe(500);
    expect(pa.marketCapCr).toBe(1000);

    expect(pa.pe).toBe(1000 / 50);

    expect(pa.pb).toBe(1000 / 200);

    expect(pa.evEbitda).toBeCloseTo(1030 / 80, 6);
    expect(pa.pFcf).toBe(1000 / 20);
    expect(pa.fcfYieldPct).toBeCloseTo((20 / 1000) * 100, 6);
    expect(pa.earningsYieldPct).toBeCloseTo((1 / 20) * 100, 6);
  });

  test("52-week position, historical medians and the vs-history delta", () => {
    expect(pa.w52High).toBe(600);
    expect(pa.w52Low).toBe(300);
    expect(pa.positionIn52wkPct).toBeCloseTo((500 - 300) / 300 * 100, 6);
    expect(pa.histPe5yMedian).toBe(22);
    expect(pa.histPe10yMedian).toBe(22);
    expect(pa.peVs5yPct).toBeCloseTo((20 / 22 - 1) * 100, 6);
    expect(pa.sourceNote).toContain("illustrative");

    expect(pa.sourceNote).toContain("as of 2025-03-31");
    expect(pa.sourceNote).toContain("latest filed financials");
  });

  test("historical medians: odd count picks the middle; even count averages the two middle values (kernel convention — 10-c audit)", () => {
    const mk = (histPe: (number | null)[]) =>
      histPe.map((h, i) => fy({ fiscalYear: `FY${2016 + i}`, year: 2016 + i, eps: 10, histPe: h }));
    const odd = buildPriceAnalysis(profile(), mk([30, 10, 20, 25, 15]), null);
    expect(odd.histPe5yMedian).toBe(20);

    const even = buildPriceAnalysis(profile(), mk([null, 10, 30, 25, 20]), null);
    expect(even.histPe5yMedian).toBe(22.5);
    const ten = buildPriceAnalysis(
      profile(),
      mk([10, 12, 15, 18, 20, 22, 25, 30, 45, 50].map((x) => x)),
      null,
    );
    expect(ten.histPe10yMedian).toBe(21);
  });

  test("52-week position clamps into [0, 100] and nulls when the range is unusable", () => {
    const above = buildPriceAnalysis(profile({ price: 700, w52High: 600, w52Low: 300 }), [latest], null);
    expect(above.positionIn52wkPct).toBe(100);
    const below = buildPriceAnalysis(profile({ price: 100, w52High: 600, w52Low: 300 }), [latest], null);
    expect(below.positionIn52wkPct).toBe(0);
    const flat = buildPriceAnalysis(profile({ price: 500, w52High: 300, w52Low: 300 }), [latest], null);
    expect(flat.positionIn52wkPct).toBeNull();
    const noRange = buildPriceAnalysis(profile({ price: 500, w52High: null, w52Low: null }), [latest], null);
    expect(noRange.positionIn52wkPct).toBeNull();
  });

  test("loss-maker: negative P/E is refused as null, earnings yield null (never a negative multiple)", () => {
    const fys = lossMakerYears();
    const last = fys[fys.length - 1];
    const lpa = buildPriceAnalysis(profile({ marketCapCr: 500, price: 20 }), fys, null);
    expect(last.pat!).toBeLessThan(0);
    expect(lpa.pe).toBeNull();
    expect(lpa.earningsYieldPct).toBeNull();
    expect(lpa.pb).toBe(500 / last.equity!);

    expect(last.fcf!).toBeLessThan(0);
    expect(lpa.pFcf).toBeNull();
    expect(lpa.fcfYieldPct).toBeCloseTo((last.fcf! / 500) * 100, 6);
  });

  test("bank: EBITDA/FCF multiples stay null for lenders; P/E and P/B are computed", () => {
    const fys = bankYears();
    const last = fys[fys.length - 1];
    const bpa = buildPriceAnalysis(bankProfile(), fys, null);
    expect(last.ebitda).toBeNull();
    expect(last.fcf).toBeNull();
    expect(bpa.evEbitda).toBeNull();
    expect(bpa.pFcf).toBeNull();
    expect(bpa.fcfYieldPct).toBeNull();
    expect(bpa.pe).toBeCloseTo(3000 / last.pat!, 6);
    expect(bpa.pb).toBeCloseTo(3000 / last.equity!, 6);
  });

  test("empty financials: everything computable stays null, no crash", () => {
    const e = buildPriceAnalysis(profile({ price: null as unknown as number }), [], null);
    expect(e.currentPrice).toBeNull();
    expect(e.pe).toBeNull();
    expect(e.pb).toBeNull();
    expect(e.evEbitda).toBeNull();
    expect(e.earningsYieldPct).toBeNull();
    expect(e.histPe5yMedian).toBeNull();
    expect(e.histPe10yMedian).toBeNull();
    expect(e.peVs5yPct).toBeNull();
    expect(e.positionIn52wkPct).toBeNull();
  });

  test("all-null rows: no crash, multiples null", () => {
    const e = buildPriceAnalysis(profile(), [fy(), fy()], null);
    expect(e.pe).toBeNull();
    expect(e.peVs5yPct).toBeNull();
  });
});
