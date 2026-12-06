import { describe, expect, test } from "bun:test";
import {
  COST_OF_DEBT_MAX_PCT,
  COST_OF_DEBT_MIN_PCT,
  STABLE_BAND_PP,
  costOfDebtReading,
  effectiveInterestRatePct,
} from "../../src/lib/engine/cost-of-debt";
import type { YearlyFinancials } from "../../src/lib/engine/types";

function fy(year: number, over: Partial<YearlyFinancials>): YearlyFinancials {
  return { fiscalYear: `FY${year}`, year, ...over } as YearlyFinancials;
}

describe("effectiveInterestRatePct — the ONE per-FY calculator", () => {
  test("avg-debt basis: interest ÷ ((prior debt + current debt) / 2) — hand-derived 300/((4,000+5,000)/2) = 6.67%", () => {
    const r = effectiveInterestRatePct(
      fy(2026, { interestExpense: 300, totalDebt: 5_000 }),
      fy(2025, { totalDebt: 4_000 }),
    );
    expect(r.pct).toBeCloseTo(6.6667, 3);
    expect(r.basis).toBe("AVG_DEBT");
    expect(r.note).toContain("average debt");
  });

  test("closing-debt fallback (no prior debt disclosed): basis named, never silent", () => {
    const r = effectiveInterestRatePct(fy(2026, { interestExpense: 300, totalDebt: 5_000 }));
    expect(r.pct).toBe(6);
    expect(r.basis).toBe("CLOSING_DEBT");
    expect(r.note).toContain("closing debt");
    expect(r.note).toContain("named");
  });

  test("the band: an out-of-band rate is REJECTED with its band, never clamped", () => {

    const r = effectiveInterestRatePct(
      fy(2026, { interestExpense: 1_400, totalDebt: 600 }),
      fy(2025, { totalDebt: 400 }),
    );
    expect(r.pct).toBeNull();
    expect(r.note).toContain("sanity band");
    expect(COST_OF_DEBT_MIN_PCT).toBe(0);
    expect(COST_OF_DEBT_MAX_PCT).toBe(25);
  });

  test("debt-free names: an undefined rate is NOT a zero — null with the debt-free note", () => {
    const r = effectiveInterestRatePct(fy(2026, { interestExpense: null, totalDebt: null }));
    expect(r.pct).toBeNull();
    expect(r.note).toContain("debt-free");
    const zeroInterest = effectiveInterestRatePct(fy(2026, { interestExpense: 0, totalDebt: 0 }));
    expect(zeroInterest.pct).toBeNull();
  });

  test("interest paid with debt UNDISCLOSED → the DATA GAP, never a guessed denominator", () => {
    const r = effectiveInterestRatePct(fy(2026, { interestExpense: 300, totalDebt: null }));
    expect(r.pct).toBeNull();
    expect(r.note).toContain("DATA GAP");
  });
});

describe("costOfDebtReading — the multi-year reading + the credit-cycle direction", () => {
  const series: YearlyFinancials[] = [
    fy(2023, { interestExpense: 280, totalDebt: 4_000 }),
    fy(2024, { interestExpense: 300, totalDebt: 4_600 }),
    fy(2025, { interestExpense: 320, totalDebt: 5_200 }),
    fy(2026, { interestExpense: 340, totalDebt: 5_800 }),
  ];

  test("any input order — sorted chronologically internally; the latest rate leads", () => {
    const reading = costOfDebtReading([...series].reverse());
    expect(reading.costOfDebtPct).toBeCloseTo(6.18, 2);
    expect(reading.priorPct).toBeCloseTo(6.53, 2);
    expect(reading.direction).toBe("FALLING");
    expect(reading.basis).toBe("AVG_DEBT");
  });

  test("the ±30bp stable band: a 20bp drift reads STABLE", () => {
    expect(STABLE_BAND_PP).toBe(0.3);
    const slow: YearlyFinancials[] = [
      fy(2025, { interestExpense: 100, totalDebt: 2_000 }),
      fy(2026, { interestExpense: 105, totalDebt: 2_050 }),
    ];

    const reading = costOfDebtReading(slow);
    expect(reading.direction).toBe("STABLE");
  });

  test("a single computed year reads ONE-YEAR (a missing year is a missing comparison, never bridged)", () => {
    const reading = costOfDebtReading([fy(2026, { interestExpense: 300, totalDebt: 5_000 })]);
    expect(reading.costOfDebtPct).toBe(6);
    expect(reading.direction).toBe("ONE-YEAR");
    expect(reading.priorPct).toBeNull();
    expect(reading.deltaPp).toBeNull();
  });

  test("a debt-free series abstains honestly — null with the note, never a 0", () => {
    const reading = costOfDebtReading([fy(2026, { interestExpense: null, totalDebt: null })]);
    expect(reading.costOfDebtPct).toBeNull();
    expect(reading.note).toContain("debt-free");
    expect(reading.direction).toBeNull();
  });

  test("RISING: a climbing rate names the credit-cycle direction", () => {
    const rising: YearlyFinancials[] = [
      fy(2024, { interestExpense: 200, totalDebt: 4_000 }),
      fy(2025, { interestExpense: 240, totalDebt: 4_200 }),
      fy(2026, { interestExpense: 280, totalDebt: 4_400 }),
    ];

    const reading = costOfDebtReading(rising);
    expect(reading.direction).toBe("RISING");
    expect(reading.deltaPp).toBeGreaterThan(STABLE_BAND_PP);
  });

  test("empty series → the honest abstention", () => {
    const reading = costOfDebtReading([]);
    expect(reading.costOfDebtPct).toBeNull();
    expect(reading.note).toContain("no financial years");
  });
});
