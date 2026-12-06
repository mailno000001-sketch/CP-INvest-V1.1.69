import { describe, expect, test } from "bun:test";
import { assessValuation, type SectorMedians } from "../../src/lib/engine/valuation";
import { compounder, compounderProfile, bankYears, bankProfile, cyclicalYears, cyclicalProfile, lossMakerYears, fy, profile } from "./fixtures";

const NO_MEDIANS: SectorMedians = {};

describe("assessValuation — data refusals", () => {
  test("no financials or no market cap → Cannot assess with refusal message", () => {
    const r = assessValuation(compounderProfile({ marketCapCr: null, price: null }), compounder(), NO_MEDIANS);
    expect(r.verdict).toBe("Cannot assess");
    expect(r.marginOfSafetyPct).toBeNull();
    expect(r.intrinsicValuePerShare).toBeNull();
    expect(r.multiples).toHaveLength(0);
    expect(r.why).toContain("no valuation is attempted");
  });
  test("empty financials array → Cannot assess", () => {
    const r = assessValuation(compounderProfile(), [], NO_MEDIANS);
    expect(r.verdict).toBe("Cannot assess");
  });
  test("industry notes are still provided even when valuation is refused", () => {
    const r = assessValuation(compounderProfile({ marketCapCr: null }), [], NO_MEDIANS);
    expect(r.industryNotes.length).toBeGreaterThan(0);
  });
});

describe("assessValuation — multiples", () => {
  test("industrial: P/E, EV/EBITDA, P/FCF, FCF yield with sector medians", () => {
    const latest = fy({
      fiscalYear: "FY2025", year: 2025,
      revenue: 1000, ebitda: 250, ebit: 200, pat: 150, equity: 800,
      fcf: 120, totalDebt: 300, cash: 100, shares: 10,
    });
    const r = assessValuation(profile({ marketCapCr: 3000, price: 300 }), [latest], { pe: 22, evEbitda: 14 });
    const names = r.multiples.map((m) => m.name);
    expect(names).toEqual(["P/E", "EV/EBITDA", "P/FCF", "FCF yield"]);
    const pe = r.multiples[0];
    expect(pe.value).toBeCloseTo(20, 4);
    expect(pe.sectorMedian).toBe(22);

    expect(r.multiples[1].value).toBeCloseTo(12.8, 4);
    expect(r.multiples[1].sectorMedian).toBe(14);
    expect(r.multiples[2].value).toBeCloseTo(25, 4);
    expect(r.multiples[3].value).toBeCloseTo(4, 4);
  });
  test("negative FCF → P/FCF null with reason; FCF yield still reported (negative is information)", () => {
    const latest = fy({ revenue: 1000, ebitda: 250, ebit: 200, pat: 150, equity: 800, fcf: -40, totalDebt: 100, cash: 50 });
    const r = assessValuation(profile({ marketCapCr: 2000, price: 200 }), [latest], NO_MEDIANS);
    const pFcf = r.multiples.find((m) => m.name === "P/FCF");
    expect(pFcf?.value).toBeNull();
    expect(pFcf?.unavailableReason).toContain("negative");
    const fcfY = r.multiples.find((m) => m.name === "FCF yield");
    expect(fcfY?.value).toBeCloseTo(-2, 4);
  });
  test("financial: P/B and ROE multiples; NO EV/EBITDA or P/FCF", () => {
    const fys = bankYears({ years: 3 });
    const r = assessValuation(bankProfile({ marketCapCr: 500 }), fys, { pb: 2.5 });
    const names = r.multiples.map((m) => m.name);
    expect(names).toEqual(["P/E", "P/B", "ROE"]);
    const pb = r.multiples.find((m) => m.name === "P/B");

    expect(pb?.value).toBeCloseTo(3.82, 1);
    expect(pb?.sectorMedian).toBe(2.5);
    expect(r.multiples.find((m) => m.name === "ROE")?.value).not.toBeNull();
  });
  test("cyclical: P/E uses 3-yr average PAT (normalised), not the peak year", () => {
    const fys = cyclicalYears();
    const r = assessValuation(cyclicalProfile({ marketCapCr: 1500, price: 150 }), fys, NO_MEDIANS);
    const last3 = fys.slice(-3);
    const pats = last3.map((f) => f.pat as number);
    const avgPat = pats.reduce((a, b) => a + b, 0) / 3;
    const pe = r.multiples[0];
    expect(pe.value).toBeCloseTo(1500 / avgPat, 1);
    expect(pe.interpretation).toContain("NORMALISED");
  });
  test("cyclical: 3-yr normalisation INCLUDES loss years (the trough is the point)", () => {

    const fys = [
      fy({ fiscalYear: "FY2022", year: 2022, revenue: 500, pat: 100 }),
      fy({ fiscalYear: "FY2023", year: 2023, revenue: 400, pat: -50 }),
      fy({ fiscalYear: "FY2024", year: 2024, revenue: 450, pat: 100 }),
    ];
    const r = assessValuation(cyclicalProfile({ marketCapCr: 500, price: 50 }), fys, NO_MEDIANS);
    const pe = r.multiples.find((m) => m.name === "P/E");
    expect(pe?.value).toBeCloseTo(500 / 50, 1);
  });
  test("P/E null when earnings are negative, with an explicit reason", () => {
    const r = assessValuation(profile({ marketCapCr: 500, price: 50 }), lossMakerYears(), NO_MEDIANS);
    const pe = r.multiples.find((m) => m.name === "P/E");
    expect(pe?.value).toBeNull();
    expect(pe?.unavailableReason).toBeDefined();
  });
});

describe("assessValuation — intrinsic value (industrial Gordon)", () => {
  test("IV = ownerEarnings × (1+g)/(r−g) with g = min(half of 10-yr CAGR, 7%)", () => {
    const fys = compounder();
    const fcf3 = (fys.slice(-3).map((f) => f.fcf as number).reduce((a, b) => a + b, 0)) / 3;
    const expectedIV = (fcf3 * 1.07) / ((12.5 - 7) / 100);
    const r = assessValuation(compounderProfile({ marketCapCr: 1000, price: 100 }), fys, NO_MEDIANS);

    expect(r.marginOfSafetyPct).not.toBeNull();
    const mos = r.marginOfSafetyPct as number;
    const impliedIV = 1000 / (1 - mos / 100);
    expect(impliedIV).toBeCloseTo(expectedIV, 0);
    expect(r.method).toContain("Gordon-style");
  });
  test("loss-maker with no positive owner earnings → IV null, method documents the refusal", () => {
    const r = assessValuation(profile({ marketCapCr: 500, price: 50 }), lossMakerYears(), NO_MEDIANS);
    expect(r.intrinsicValuePerShare).toBeNull();
    expect(r.marginOfSafetyPct).toBeNull();
    expect(r.verdict).toBe("Cannot assess");
    expect(r.method).toContain("not applicable");
  });
  test("fallback: FCF negative/unavailable → 3-yr average PAT used as owner earnings", () => {
    const fys = [
      fy({ fiscalYear: "FY2023", year: 2023, revenue: 100, pat: 10, fcf: null, shares: 10, equity: 50, totalDebt: 0, cash: 5 }),
      fy({ fiscalYear: "FY2024", year: 2024, revenue: 110, pat: 11, fcf: -5, shares: 10, equity: 55, totalDebt: 0, cash: 5 }),
      fy({ fiscalYear: "FY2025", year: 2025, revenue: 120, pat: 12, fcf: null, shares: 10, equity: 60, totalDebt: 0, cash: 5 }),
    ];
    const r = assessValuation(profile({ marketCapCr: 100, price: 10 }), fys, NO_MEDIANS);
    expect(r.method).toContain("3-yr average PAT");

    const expectedIV = (11 * 1.04) / 0.085;
    const mos = r.marginOfSafetyPct as number;
    const impliedIV = 100 / (1 - mos / 100);
    expect(impliedIV).toBeCloseTo(expectedIV, 0);
    expect(r.verdict).toBe("Potentially undervalued");
  });
});

describe("assessValuation — intrinsic value (lender justified P/B)", () => {
  test("justified P/B = max((ROE₅ − g)/(r − g), 0.5), floored and applied to net worth", () => {
    const fys = bankYears();
    const mcap = 250;
    const r = assessValuation(bankProfile({ marketCapCr: mcap, price: 25 }), fys, NO_MEDIANS);
    expect(r.method).toContain("Justified P/B");

    expect(r.verdict).toBe("Potentially undervalued");
    const mos = r.marginOfSafetyPct as number;
    expect(mos).toBeGreaterThan(40);
    expect(mos).toBeLessThanOrEqual(80);
  });
  test("justified P/B floored at 0.5× when ROE below growth+hurdle", () => {

    const fys = bankYears({ roePct: 4, years: 6 });
    const r = assessValuation(bankProfile({ marketCapCr: 200, price: 20 }), fys, NO_MEDIANS);
    expect(r.method).toContain("Justified P/B");
    expect(r.method).toContain("0.50×");

    expect(r.marginOfSafetyPct).toBe(-80);
    expect(r.verdict).toBe("Richly valued");
  });
  test("lender with no ROE history → falls back to book-value lens", () => {
    const fys = [fy({ fiscalYear: "FY2025", year: 2025, equity: 100, shares: 10, pat: 10, revenue: 50, tax: 3 })];
    const r = assessValuation(bankProfile({ marketCapCr: 150, price: 15 }), fys, NO_MEDIANS);
    expect(r.method).toContain("Book-value lens");

    expect(r.marginOfSafetyPct).toBeCloseTo(-50, 1);
  });
});

describe("assessValuation — margin of safety & verdicts", () => {
  const mkValuation = (mcap: number) =>
    assessValuation(compounderProfile({ marketCapCr: mcap, price: mcap / 10 }), compounder(), NO_MEDIANS);

  test("verdict thresholds: ≥25 undervalued / ≥−10 reasonable / else rich", () => {

    const cheap = mkValuation(400);
    expect(cheap.marginOfSafetyPct ?? 0).toBeGreaterThanOrEqual(25);
    expect(cheap.verdict).toBe("Potentially undervalued");
    const mid = mkValuation(550);
    const mosMid = mid.marginOfSafetyPct ?? 0;
    expect(mosMid).toBeGreaterThanOrEqual(-10);
    expect(mosMid).toBeLessThan(25);
    expect(mid.verdict).toBe("Reasonably valued");
    const rich = mkValuation(800);
    expect(rich.marginOfSafetyPct ?? 0).toBeLessThan(-10);
    expect(rich.verdict).toBe("Richly valued");
  });
  test("display cap: MOS never reported beyond ±80", () => {
    const absurd = assessValuation(
      compounderProfile({ marketCapCr: 1, price: 0.1 }),
      compounder(),
      NO_MEDIANS,
    );
    expect(absurd.marginOfSafetyPct).toBe(80);
    const hopeless = assessValuation(
      profile({ marketCapCr: 1000000, price: 100000 }),
      [
        fy({ fiscalYear: "FY2025", year: 2025, revenue: 1000, pat: 100, fcf: 80, equity: 500, shares: 10, totalDebt: 0, cash: 0 }),
      ],
      NO_MEDIANS,
    );
    expect(hopeless.marginOfSafetyPct).toBe(-80);
  });
  test("IV per share and ±20% range derived from shares outstanding", () => {
    const r = mkValuation(1000);
    expect(r.intrinsicValuePerShare).not.toBeNull();
    const ivps = r.intrinsicValuePerShare as number;
    expect(r.intrinsicValuePerShareRange).toEqual([ivps * 0.8, ivps * 1.2]);
    expect(r.assumptions.join(" ")).toContain("±20%");
  });
});
