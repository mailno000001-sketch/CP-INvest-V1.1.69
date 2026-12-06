import { describe, expect, test } from "bun:test";
import { dividendConsistency } from "../../src/lib/engine/dividend-consistency";
import {
  fy,
  profile,
  compounder,
  compounderProfile,
  lossMakerYears,
} from "./fixtures";

function dpsSeries(values: (number | null)[], startYear = 2016): ReturnType<typeof fy>[] {
  return values.map((d, i) =>
    fy({
      fiscalYear: `FY${startYear + i}`,
      year: startYear + i,
      dividendPerShare: d,
      eps: d != null && d > 0 ? d * 4 : 4,
      shares: 10,
    })
  );
}

describe("DIVIDEND CONSISTENCY — core contracts", () => {
  test("10 paid years, always growing → Dividend Compounder, full score", () => {
    const rows = dpsSeries([1, 1.1, 1.2, 1.3, 1.4, 1.5, 1.6, 1.7, 1.8, 2]);
    const r = dividendConsistency(profile({ marketCapCr: 500, price: 50 }), rows);
    expect(r.id).toBe("dividend-consistency");
    expect(r.score).toBe(100);
    expect(r.max).toBe(100);
    expect(r.label?.startsWith("DIVIDEND COMPOUNDER")).toBe(true);
    expect(r.verdict).toContain("Dividend Compounder");
    expect(r.dataAvailability).toBe("FULL");
    expect(r.components).toHaveLength(5);
  });

  test("non-payer → score 0, honest verdict", () => {
    const rows = dpsSeries([0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
    const r = dividendConsistency(profile({ marketCapCr: 500, price: 50 }), rows);
    expect(r.score).toBe(0);
    expect(r.label?.startsWith("NON-PAYER")).toBe(true);
    expect(r.verdict).toContain("Non-payer");
  });

  test("irregular payer with a deep cut → cut counted, verdict Irregular", () => {

    const rows = dpsSeries([1, 1.2, 1.4, 1.6, 1.8, 2.0, 2.2, 2.4, 1.0, 1.1]);
    const r = dividendConsistency(profile({ marketCapCr: 500, price: 50 }), rows);
    const cuts = r.components.find((c) => c.name.startsWith("Cuts"));
    expect(cuts?.value).toContain("1 total");
    expect(r.label?.startsWith("IRREGULAR")).toBe(true);

    expect(r.score).toBe(69);
  });

  test("transparent weights: alternating 0/1 payer (each 1→0 is a cut)", () => {
    const rows = dpsSeries([0, 1, 0, 1, 0, 1, 0, 1, 0, 1]);
    const r = dividendConsistency(profile({ marketCapCr: 500, price: 50 }), rows);

    expect(r.score).toBe(38);
    expect(r.why).toContain("50 × years-paid ratio");
  });
});

describe("DIVIDEND CONSISTENCY — null honesty", () => {
  test("null DPS years are excluded from every ratio (never counted as unpaid)", () => {

    const rows = dpsSeries([1, 1.2, null, 1.4, 1.6, null, 1.8, 2.0, 2.2, 2.4]);
    const r = dividendConsistency(profile({ marketCapCr: 500, price: 50 }), rows);
    const yearsPaid = r.components.find((c) => c.name.startsWith("Years paid"));
    expect(yearsPaid?.value).toBe("8/8");
    expect(r.dataAvailability).toBe("PARTIAL");
    expect(r.why).toContain("PARTIAL");
  });

  test("payout ratio null when EPS missing", () => {
    const rows = dpsSeries([1, 1.1]).map((r) => ({ ...r, eps: null }));
    const r = dividendConsistency(profile({ marketCapCr: 500, price: 50 }), rows);
    const payout = r.components.find((c) => c.name.startsWith("Payout"));
    expect(payout?.value).toBeNull();
    expect(payout?.detail).toContain("left null");
  });

  test("yield uses DPS × shares ÷ market cap", () => {
    const rows = dpsSeries([1, 1.1, 1.2, 1.3, 1.4, 1.5, 1.6, 1.7, 1.8, 2]);
    const r = dividendConsistency(profile({ marketCapCr: 500, price: 50 }), rows);
    const y = r.components.find((c) => c.name === "Current yield");

    expect(y?.value).toBe("4.00%");
  });

  test("no DPS data at all → INSUFFICIENT, score null", () => {
    const r = dividendConsistency(profile({ marketCapCr: 500, price: 50 }), [
      fy({ fiscalYear: "FY2024", year: 2024, eps: 5 }),
      fy({ fiscalYear: "FY2025", year: 2025, eps: 5 }),
    ]);
    expect(r.score).toBeNull();
    expect(r.dataAvailability).toBe("INSUFFICIENT");
    expect(r.why).toContain("refuses to guess");
  });
});

describe("DIVIDEND CONSISTENCY — fixture integration", () => {
  test("compounder fixture: growing 30% payout → compounder verdict", () => {
    const r = dividendConsistency(compounderProfile(), compounder());
    expect(r.score).not.toBeNull();
    expect((r.score as number) >= 80).toBe(true);
    expect(r.label?.startsWith("DIVIDEND COMPOUNDER")).toBe(true);
    const streak = r.components.find((c) => c.name.startsWith("Consecutive"));
    expect(Number((streak?.value ?? "0").split(" ")[0])).toBeGreaterThanOrEqual(8);
  });

  test("loss-maker fixture: DPS 0 every year → Non-payer", () => {
    const r = dividendConsistency(profile({ marketCapCr: 200, price: 20 }), lossMakerYears());
    expect(r.score).toBe(0);
    expect(r.label?.startsWith("NON-PAYER")).toBe(true);
  });

  test("score is always within [0, 100]", () => {
    const rows = dpsSeries([5, 0.1, 5, 0.1, 5, 0.1, 5, 0.1, 5, 0.1]);
    const r = dividendConsistency(profile({ marketCapCr: 500, price: 50 }), rows);
    expect(r.score as number).toBeGreaterThanOrEqual(0);
    expect(r.score as number).toBeLessThanOrEqual(100);

    expect(r.label?.startsWith("DIVIDEND COMPOUNDER")).toBe(false);
  });

  test("regression: a multi-year reporting GAP is not a growth year (fiscal adjacency guard)", () => {

    const rows = [
      ...dpsSeries([1, null, null, null, 2], 2020),
      fy({ fiscalYear: "FY2025", year: 2025, dividendPerShare: 2.2, eps: 8, shares: 10 }),
    ];
    const r = dividendConsistency(profile({ marketCapCr: 500, price: 50 }), rows);
    const growth = r.components.find((c) => c.name === "Consecutive growth years");

    expect(growth?.value).toContain("1 yrs");
  });

  test("regression: a cut is only a cut between adjacent fiscal years", () => {

    const rows = dpsSeries([5, null, null, null, 0.1], 2020);
    const r = dividendConsistency(profile({ marketCapCr: 500, price: 50 }), rows);
    const cuts = r.components.find((c) => c.name.includes("Cuts"));
    expect(cuts?.value).toContain("0 total");
  });
});
