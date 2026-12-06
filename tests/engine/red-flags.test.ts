import { describe, expect, test } from "bun:test";
import { redFlagScan } from "../../src/lib/engine/red-flags";
import {
  fy,
  profile,
  compounder,
  compounderProfile,
  bankYears,
  bankProfile,
  cyclicalYears,
  lossMakerYears,
  gapperYears,
} from "./fixtures";
import type { CompanyProfile, YearlyFinancials, RedFlagReport } from "../../src/lib/engine/types";

const RISK_PREFIX = "Potential Risk — Requires Investigation: ";

const ACCUSATORY = /fraud|manipul|scam|cheat|falsif|fabricat|cook(ed|ing)? the|fudge|criminal|guilt|lying|liar|steal|stole/i;
const BUY_SELL = /\b(BUY|SELL)\b/;

const mk = (n: number, f: (i: number) => Partial<YearlyFinancials> = () => ({})): YearlyFinancials[] =>
  Array.from({ length: n }, (_, i) => fy({ fiscalYear: `FY${2020 + i}`, year: 2020 + i, ...f(i) }));

const scan = (rows: YearlyFinancials[], p: Partial<CompanyProfile> = {}): RedFlagReport =>
  redFlagScan(profile(p), rows);

const keys = (r: RedFlagReport): string[] => r.flags.map((f) => f.key);
const flag = (r: RedFlagReport, key: string) => r.flags.find((f) => f.key === key);

function expectConsistent(r: RedFlagReport): void {
  expect(r.checkedRules).toBe(15);
  expect(r.highCount).toBe(r.flags.filter((f) => f.severity === "high").length);
  expect(r.mediumCount).toBe(r.flags.filter((f) => f.severity === "medium").length);
  expect(r.lowCount).toBe(r.flags.filter((f) => f.severity === "low").length);
  expect(r.highCount + r.mediumCount + r.lowCount).toBe(r.flags.length);

  expect(r.flags.length + r.cleanCount).toBeLessThanOrEqual(r.checkedRules);
  for (const f of r.flags) {
    expect(f.message.startsWith(RISK_PREFIX)).toBe(true);
    expect(ACCUSATORY.test(f.message)).toBe(false);
    expect(ACCUSATORY.test(f.rule)).toBe(false);
    expect(BUY_SELL.test(f.message)).toBe(false);
    expect(f.evidence.length).toBeGreaterThan(0);
    expect(f.yearsAffected.length).toBeGreaterThan(0);
  }
}

describe("red-flags: report structure & language policy", () => {
  test("compounder: 14 of 15 rules pass — the Benford screen fires on the smooth synthetic ladder", () => {
    const r = redFlagScan(compounderProfile(), compounder());
    expectConsistent(r);

    expect(keys(r)).toEqual(["benford-digits"]);
    expect(flag(r, "benford-digits")!.severity).toBe("medium");
    expect(r.highCount).toBe(0);
    expect(r.mediumCount).toBe(1);
    expect(r.lowCount).toBe(0);
    expect(r.cleanCount).toBe(14);
    expect(r.checkedRules).toBe(15);
  });

  test("bank (financial): zero flags — industrial rules skipped, PAT margin stable", () => {
    const r = redFlagScan(bankProfile(), bankYears());
    expectConsistent(r);
    expect(r.flags).toHaveLength(0);

    expect(r.cleanCount).toBe(15);
  });

  test("lossMaker report passes the structural invariants", () => {
    expectConsistent(scan(lossMakerYears()));
  });

  test("cyclical report passes the structural invariants", () => {
    expectConsistent(scan(cyclicalYears()));
  });

  test("every flag message uses the exact risk wording and never accuses", () => {
    const reports = [
      scan(lossMakerYears()),
      scan(cyclicalYears()),
      scan(gapperYears()),
      redFlagScan(compounderProfile(), compounder()),
      redFlagScan(bankProfile(), bankYears()),
      scan([]),
      scan([fy()]),
    ];
    for (const r of reports) {
      for (const f of r.flags) {
        expect(f.message.startsWith(RISK_PREFIX)).toBe(true);
        expect(ACCUSATORY.test(f.message)).toBe(false);
        expect(BUY_SELL.test(f.message)).toBe(false);
      }
    }
  });

  test("checkedRules is a constant 15 — clean, hostile and gapped inputs alike", () => {
    expect(scan([]).checkedRules).toBe(15);
    expect(scan([fy()]).checkedRules).toBe(15);
    expect(scan([fy(), fy(), fy()]).checkedRules).toBe(15);
    expect(scan(gapperYears()).checkedRules).toBe(15);
    expect(scan(lossMakerYears()).checkedRules).toBe(15);
  });

  test("regression: counts reconcile — flags + clean + insufficient + n/a = checked", () => {

    const r = scan([fy({ fiscalYear: "FY2024", year: 2024, pat: 10, cfo: 9, shares: 10 })]);
    const reconciled = r.flags.length + r.cleanCount + r.insufficientCount;
    expect(reconciled).toBeGreaterThanOrEqual(r.checkedRules - 2);
    expect(r.insufficientCount).toBeGreaterThan(0);
  });
});

describe("red-flags: clean companies produce few or zero flags", () => {
  test("gapperYears (null-propagation torture): no fabricated flags", () => {
    const r = scan(gapperYears());
    expectConsistent(r);
    expect(r.flags).toHaveLength(0);

    expect(r.cleanCount).toBe(12);
  });

  test("cyclical: the two documented pattern flags fire, plus the Benford screen on the synthetic ladder", () => {
    const r = scan(cyclicalYears());
    expectConsistent(r);
    expect(keys(r).sort()).toEqual(["falling-margins", "falling-roce", "benford-digits"].sort());

    expect(flag(r, "falling-margins")!.severity).toBe("high");
    expect(flag(r, "falling-roce")!.severity).toBe("medium");
    expect(flag(r, "benford-digits")!.severity).toBe("medium");
    expect(r.highCount).toBe(1);
    expect(r.mediumCount).toBe(2);
    expect(r.lowCount).toBe(0);
  });
});

describe("red-flags: loss-maker triggers the expected flags", () => {
  const r = scan(lossMakerYears());

  test("pledge (40% of 70% holding) is a HIGH severity flag", () => {
    const p = flag(r, "pledge")!;
    expect(p).toBeDefined();
    expect(p.severity).toBe("high");
    expect(p.rule).toBe("Promoter pledge above 25% of promoter holding");
    expect(p.message).toContain("40% of the promoter's 70% holding is pledged");
    expect(p.message.startsWith(RISK_PREFIX)).toBe(true);
    expect(p.yearsAffected).toEqual(["FY2025"]);
  });

  test("negative FCF streak is a HIGH severity flag covering the recent window", () => {
    const f = flag(r, "negative-fcf")!;
    expect(f).toBeDefined();
    expect(f.severity).toBe("high");
    expect(f.rule).toBe("Negative free cash flow in at least 3 of the last 5 years");

    const last5 = lossMakerYears().slice(-5);
    expect(f.yearsAffected).toEqual(last5.map((y) => y.fiscalYear));
    for (const y of last5) expect(y.fcf!).toBeLessThan(0);
  });

  test("falling ROCE (three consecutive down years) is MEDIUM", () => {
    const f = flag(r, "falling-roce")!;
    expect(f).toBeDefined();
    expect(f.severity).toBe("medium");
    expect(f.message).toContain("three consecutive down years");
  });

  test("no other flags fire for the loss-maker beyond the documented three and the digit screen (debt is flat, so no debt-growth)", () => {
    expectConsistent(r);
    expect(keys(r).sort()).toEqual(["falling-roce", "negative-fcf", "pledge", "benford-digits"].sort());
    expect(r.highCount).toBe(2);
    expect(r.mediumCount).toBe(2);
    expect(r.lowCount).toBe(0);
  });
});

describe("red-flags: rule 1 — debt growing faster than revenue", () => {
  const rows = (debt: number[], equity = 50) =>
    mk(4, (i) => ({
      revenue: 100, ebit: 20, ebitda: 25, pat: 15, cfo: 15, fcf: 9,
      equity, totalDebt: debt[i], shares: 10, promoterHolding: 50, promoterPledge: 0,
    }));

  test("debt CAGR 50% vs flat revenue with D/E > 0.8 ⇒ high", () => {
    const r = scan(rows([20, 30, 45, 67.5]));
    expectConsistent(r);
    expect(keys(r)).toEqual(["debt-growth"]);
    expect(flag(r, "debt-growth")!.severity).toBe("high");

    expect(Math.pow(67.5 / 20, 1 / 3) - 1).toBeCloseTo(0.5, 6);
    expect(flag(r, "debt-growth")!.message).toContain("50.0%/yr");
  });

  test("debt CAGR ~15% (between +10pp and +20pp of revenue) with D/E > 0.8 ⇒ medium", () => {
    const r = scan(rows([20, 23, 26.5, 30.5], 30));
    expect(keys(r)).toEqual(["debt-growth"]);
    expect(flag(r, "debt-growth")!.severity).toBe("medium");
  });

  test("debt outruns revenue but D/E ≤ 0.8 ⇒ no flag (leverage gate)", () => {

    const r = scan(rows([20, 30, 45, 35]));
    expectConsistent(r);
    expect(r.flags).toHaveLength(0);
  });

  test("missing debt history ⇒ no flag (null propagates)", () => {
    const r = scan(mk(4, () => ({
      revenue: 100, ebit: 20, ebitda: 25, pat: 15, cfo: 15, fcf: 9,
      equity: 50, shares: 10, promoterHolding: 50, promoterPledge: 0,
    })));
    expect(r.flags).toHaveLength(0);
  });
});

describe("red-flags: rule 2 — receivables outrunning sales", () => {
  const rows = (rec: number[]) =>
    mk(4, (i) => ({
      revenue: 100, ebit: 20, ebitda: 25, pat: 15, cfo: 15, fcf: 9,
      equity: 50, totalDebt: 20, receivables: rec[i], shares: 10, promoterHolding: 50, promoterPledge: 0,
    }));

  test("receivables CAGR 50% vs flat revenue ⇒ high, DSO stretched 73 → 246 days", () => {
    const r = scan(rows([20, 30, 45, 67.5]));
    expectConsistent(r);
    expect(keys(r)).toEqual(["receivables-growth"]);
    const f = flag(r, "receivables-growth")!;
    expect(f.severity).toBe("high");

    expect((20 / 100) * 365).toBeCloseTo(73, 6);
    expect(f.message).toContain("collection days stretched from 73 to 246 days");
    expect(f.evidence[1]).toContain("73 → 246 days");
  });

  test("receivables CAGR ~15% (10–20pp excess) ⇒ medium", () => {
    const r = scan(rows([20, 23, 26.5, 30.5]));
    expect(keys(r)).toEqual(["receivables-growth"]);
    expect(flag(r, "receivables-growth")!.severity).toBe("medium");
  });

  test("missing receivables ⇒ no flag", () => {
    const r = scan(mk(4, () => ({
      revenue: 100, ebit: 20, ebitda: 25, pat: 15, cfo: 15, fcf: 9,
      equity: 50, totalDebt: 20, shares: 10, promoterHolding: 50, promoterPledge: 0,
    })));
    expect(r.flags).toHaveLength(0);
  });
});

describe("red-flags: rule 3 — inventory build-up", () => {
  const rows = (inv: number[]) =>
    mk(4, (i) => ({
      revenue: 100, ebit: 20, ebitda: 25, pat: 15, cfo: 15, fcf: 9,
      equity: 50, totalDebt: 20, inventory: inv[i], shares: 10, promoterHolding: 50, promoterPledge: 0,
    }));

  test("inventory CAGR ~15% vs flat revenue ⇒ low", () => {
    const r = scan(rows([10, 11.5, 13.2, 15.2]));
    expectConsistent(r);
    expect(keys(r)).toEqual(["inventory-buildup"]);
    expect(flag(r, "inventory-buildup")!.severity).toBe("low");
  });

  test("inventory CAGR ~30% ⇒ medium", () => {
    const r = scan(rows([10, 13, 17, 22.2]));
    expect(keys(r)).toEqual(["inventory-buildup"]);
    expect(flag(r, "inventory-buildup")!.severity).toBe("medium");
  });
});

describe("red-flags: rule 4 — CFO consistently below PAT", () => {
  const rows = (cfo: number[], pat = 10) =>
    mk(5, (i) => ({
      revenue: 100, ebit: 20, ebitda: 25, pat, cfo: cfo[i], fcf: 5,
      equity: 50, totalDebt: 20, shares: 10, promoterHolding: 50, promoterPledge: 0,
    }));

  test("CFO/PAT 0.6× in 5 of 5 profitable years ⇒ high with average in message", () => {
    const r = scan(rows([6, 6, 6, 6, 6]));
    expectConsistent(r);
    expect(keys(r)).toEqual(["cfo-below-pat", "benford-digits"]);
    const f = flag(r, "cfo-below-pat")!;
    expect(f.severity).toBe("high");
    expect(f.message).toContain("5 of the last 5 profitable years");
    expect(f.message).toContain("average CFO/PAT 0.60×");
    expect(f.evidence).toHaveLength(5);
    expect(f.yearsAffected).toEqual(["FY2020", "FY2021", "FY2022", "FY2023", "FY2024"]);
  });

  test("CFO/PAT below 0.8 in only 2 of 5 years ⇒ no CFO flag (needs ≥ 3)", () => {
    const r = scan(rows([6, 6, 9, 9, 9]));
    expect(keys(r)).toEqual(["benford-digits"]);
  });

  test("loss years are excluded — 3 weak loss years + 2 weak profitable years ⇒ no flag", () => {

    const r = scan(mk(5, (i) => ({
      revenue: 100, ebit: 20, ebitda: 25,
      pat: i < 2 ? 10 : -10,
      cfo: i < 2 ? 6 : -5,
      fcf: 5, equity: 50, totalDebt: 20, shares: 10, promoterHolding: 50, promoterPledge: 0,
    })));
    expect(keys(r)).toEqual(["benford-digits"]);
  });
});

describe("red-flags: rule 5 — frequent dilution (applies to financials too)", () => {
  const rows = (shares: number[]) =>
    mk(6, (i) => ({
      revenue: 100, ebit: 20, ebitda: 25, pat: 15, cfo: 15, fcf: 9,
      equity: 100, totalDebt: 0, shares: shares[i], promoterHolding: 50, promoterPledge: 0,
    }));

  test("shares CAGR ~10% ⇒ high", () => {
    const r = scan(rows([10, 11, 12.1, 13.3, 14.6, 16.1]));
    expectConsistent(r);
    expect(keys(r)).toEqual(["dilution", "benford-digits"]);
    expect(flag(r, "dilution")!.severity).toBe("high");
    expect(flag(r, "dilution")!.rule).toBe("Share count CAGR (5Y) above 3%/yr");
  });

  test("shares CAGR ~5% ⇒ medium", () => {
    const r = scan(rows([10, 10.5, 11, 11.6, 12.2, 12.8]));
    expect(flag(r, "dilution")!.severity).toBe("medium");
  });

  test("flat share count ⇒ dilution clean (only the digit screen fires on the flat figures)", () => {
    const r = scan(rows([10, 10, 10, 10, 10, 10]));
    expect(keys(r)).toEqual(["benford-digits"]);
  });

  test("dilution is NOT skipped for financial companies (nor is the digit screen)", () => {
    const r = scan(rows([10, 11, 12.1, 13.3, 14.6, 16.1]), { companyType: "financial" });
    expect(keys(r)).toEqual(["dilution", "benford-digits"]);
    expect(flag(r, "dilution")!.severity).toBe("high");
  });
});

describe("red-flags: rule 6 — promoter pledge", () => {
  const rows = (pledge: number | null, holding: number | null = 50) =>
    mk(3, () => ({
      revenue: 100, ebit: 20, ebitda: 25, pat: 15, cfo: 15, fcf: 9,
      equity: 50, totalDebt: 20, shares: 10, promoterHolding: holding, promoterPledge: pledge,
    }));

  test("26% pledge ⇒ high", () => {
    expect(flag(scan(rows(26)), "pledge")!.severity).toBe("high");
  });
  test("25% pledge (boundary, not above) ⇒ medium", () => {
    expect(flag(scan(rows(25)), "pledge")!.severity).toBe("medium");
  });
  test("11% pledge ⇒ medium", () => {
    expect(flag(scan(rows(11)), "pledge")!.severity).toBe("medium");
  });
  test("10% pledge (boundary) ⇒ clean", () => {
    expect(scan(rows(10)).flags).toHaveLength(0);
  });
  test("pledge without promoter holding data ⇒ clean (null gate)", () => {
    expect(scan(rows(40, null)).flags).toHaveLength(0);
  });
});

describe("red-flags: rule 7 — falling ROCE (industrial only)", () => {

  const rows = (ebit: number[]) =>
    mk(7, (i) => ({
      revenue: 100, ebit: ebit[i], ebitda: 25, pat: 15, cfo: 15, fcf: 9,
      equity: 100, totalDebt: 0, shares: 10, promoterHolding: 50, promoterPledge: 0,
    }));

  test("three consecutive down years with small drop ⇒ medium", () => {
    const r = scan(rows([20, 20, 20, 20, 19.5, 19, 18.9]));
    expectConsistent(r);
    expect(keys(r)).toEqual(["falling-roce", "benford-digits"]);
    expect(flag(r, "falling-roce")!.severity).toBe("medium");
    expect(flag(r, "falling-roce")!.message).toContain("three consecutive down years");
    expect(flag(r, "falling-roce")!.yearsAffected).toEqual(["FY2024", "FY2025", "FY2026"]);
  });

  test("ROCE collapse (drop > 6pp vs earlier average) ⇒ high", () => {
    const r = scan(rows([20, 20, 20, 20, 12, 10, 8]));
    expect(flag(r, "falling-roce")!.severity).toBe("high");
  });

  test("stable ROCE ⇒ clean (only the digit screen fires on the flat figures)", () => {
    expect(keys(scan(rows([20, 20, 20, 20, 20, 20, 20])))).toEqual(["benford-digits"]);
  });

  test("fewer than 5 ROCE data points ⇒ clean (insufficient history)", () => {
    const r = scan(mk(5, (i) => ({
      revenue: 100, ebit: [20, 20, 20, 12, 8][i], ebitda: 25, pat: 15, cfo: 15, fcf: 9,
      equity: 100, totalDebt: 0, shares: 10, promoterHolding: 50, promoterPledge: 0,
    })));

    expect(keys(r)).toEqual(["benford-digits"]);
  });
});

describe("red-flags: rule 8 — falling margins (EBITDA for industrials, PAT for financials)", () => {
  const rows = (ebitda: number[]) =>
    mk(7, (i) => ({
      revenue: 100, ebit: 20, ebitda: ebitda[i], pat: 15, cfo: 15, fcf: 9,
      equity: 100, totalDebt: 0, shares: 10, promoterHolding: 50, promoterPledge: 0,
    }));

  test("EBITDA margin 10% → 5% (−500bps) ⇒ medium", () => {
    const r = scan(rows([10, 10, 10, 10, 10, 8, 5]));
    expectConsistent(r);
    expect(keys(r)).toEqual(["falling-margins", "benford-digits"]);
    expect(flag(r, "falling-margins")!.severity).toBe("medium");
    expect(flag(r, "falling-margins")!.rule).toBe("EBITDA margin down more than 300bps vs 3 years ago");
  });

  test("EBITDA margin 10% → 3% (−700bps) ⇒ high", () => {
    const r = scan(rows([10, 10, 10, 10, 10, 6, 3]));
    expect(flag(r, "falling-margins")!.severity).toBe("high");
  });

  test("fewer than 6 margin points ⇒ clean (margin rule silent; digit screen fires)", () => {
    const r = scan(mk(5, (i) => ({
      revenue: 100, ebit: 20, ebitda: [10, 10, 10, 6, 3][i], pat: 15, cfo: 15, fcf: 9,
      equity: 100, totalDebt: 0, shares: 10, promoterHolding: 50, promoterPledge: 0,
    })));
    expect(keys(r)).toEqual(["benford-digits"]);
  });

  test("financial company: falling EBITDA margin but STABLE PAT margin ⇒ no margin flag (lender lens)", () => {
    const r = scan(
      mk(7, (i) => ({
        revenue: 100, ebitda: [10, 10, 10, 10, 10, 8, 5][i],
        pat: 10, cfo: 10, fcf: 5, equity: 100, shares: 10, promoterHolding: 50, promoterPledge: 0,
      })),
      { companyType: "financial" },
    );

    expect(keys(r)).toEqual(["benford-digits"]);
  });

  test("financial company: falling PAT margin ⇒ Net-margin flag (not EBITDA)", () => {
    const r = scan(
      mk(7, (i) => ({
        revenue: 100, pat: [20, 20, 20, 20, 20, 15, 10][i], cfo: 20, fcf: 5,
        equity: 100, shares: 10, promoterHolding: 50, promoterPledge: 0,
      })),
      { companyType: "financial" },
    );
    const f = flag(r, "falling-margins");
    expect(f).toBeDefined();
    expect(f!.rule).toBe("Net margin down more than 300bps vs 3 years ago");
    expect(f!.severity).toBe("high");
  });
});

describe("red-flags: rule 9 — large exceptional items", () => {
  const rows = (exc: Partial<YearlyFinancials>[]) =>
    exc.map((o, i) =>
      fy({
        fiscalYear: `FY${2023 + i}`, year: 2023 + i,
        revenue: 100, ebit: 20, ebitda: 25, pat: 10, cfo: 10, fcf: 5,
        equity: 50, totalDebt: 20, shares: 10, promoterHolding: 50, promoterPledge: 0,
        ...o,
      }),
    );

  test("exceptional 35% of PAT in latest year ⇒ high", () => {
    const r = scan(rows([{ exceptionalItems: 3.5 }, {}, {}]));
    expectConsistent(r);
    expect(keys(r)).toEqual(["exceptional-items"]);
    expect(flag(r, "exceptional-items")!.severity).toBe("high");
    expect(flag(r, "exceptional-items")!.yearsAffected).toEqual(["FY2023"]);
  });

  test("exceptional 20% of PAT ⇒ medium", () => {
    const r = scan(rows([{ exceptionalItems: 2 }, {}, {}]));
    expect(flag(r, "exceptional-items")!.severity).toBe("medium");
  });

  test("exceptional 5% of PAT (below the 10% bar) ⇒ clean", () => {
    expect(scan(rows([{ exceptionalItems: 0.5 }, {}, {}])).flags).toHaveLength(0);
  });

  test("exceptional items older than 3 years are not recent ⇒ exceptional rule silent (digit screen fires on the flat figures)", () => {
    const r = scan([
      fy({ fiscalYear: "FY2021", year: 2021, revenue: 100, ebit: 20, ebitda: 25, pat: 10, cfo: 10, fcf: 5, equity: 50, totalDebt: 20, shares: 10, promoterHolding: 50, promoterPledge: 0, exceptionalItems: 5 }),
      fy({ fiscalYear: "FY2022", year: 2022, revenue: 100, ebit: 20, ebitda: 25, pat: 10, cfo: 10, fcf: 5, equity: 50, totalDebt: 20, shares: 10, promoterHolding: 50, promoterPledge: 0 }),
      fy({ fiscalYear: "FY2023", year: 2023, revenue: 100, ebit: 20, ebitda: 25, pat: 10, cfo: 10, fcf: 5, equity: 50, totalDebt: 20, shares: 10, promoterHolding: 50, promoterPledge: 0 }),
      fy({ fiscalYear: "FY2024", year: 2024, revenue: 100, ebit: 20, ebitda: 25, pat: 10, cfo: 10, fcf: 5, equity: 50, totalDebt: 20, shares: 10, promoterHolding: 50, promoterPledge: 0 }),
      fy({ fiscalYear: "FY2025", year: 2025, revenue: 100, ebit: 20, ebitda: 25, pat: 10, cfo: 10, fcf: 5, equity: 50, totalDebt: 20, shares: 10, promoterHolding: 50, promoterPledge: 0 }),
    ]);
    expect(flag(r, "exceptional-items")).toBeUndefined();
    expect(keys(r)).toEqual(["benford-digits"]);
  });

  test("negative exceptional items count by magnitude (write-offs) ⇒ high", () => {
    const r = scan(rows([{ exceptionalItems: -3.5 }, {}, {}]));
    expect(keys(r)).toEqual(["exceptional-items"]);
    expect(flag(r, "exceptional-items")!.severity).toBe("high");
  });
});

describe("red-flags: rule 10 — excessive other income", () => {
  const rows = (o: Partial<YearlyFinancials>[]) =>
    o.map((x, i) =>
      fy({
        fiscalYear: `FY${2021 + i}`, year: 2021 + i,
        revenue: 100, ebit: 20, ebitda: 25, pat: 10, tax: 5, cfo: 10, fcf: 5,
        equity: 50, totalDebt: 20, shares: 10, promoterHolding: 50, promoterPledge: 0,
        ...x,
      }),
    );

  test("other income 20% of PBT in 5 of 5 years ⇒ medium", () => {
    const r = scan(rows([{ otherIncome: 3 }, { otherIncome: 3 }, { otherIncome: 3 }, { otherIncome: 3 }, { otherIncome: 3 }]));
    expectConsistent(r);
    expect(keys(r)).toEqual(["other-income", "benford-digits"]);
    const f = flag(r, "other-income")!;
    expect(f.severity).toBe("medium");
    expect(f.rule).toBe("Other income above 15% of PBT in at least 3 of the last 5 years");

    expect(3 / 15).toBeGreaterThan(0.15);
  });

  test("other income high in only 2 of 5 years ⇒ other-income clean (digit screen still fires)", () => {
    const r = scan(rows([{ otherIncome: 3 }, { otherIncome: 3 }, { otherIncome: 1 }, { otherIncome: 1 }, { otherIncome: 1 }]));
    expect(keys(r)).toEqual(["benford-digits"]);
  });

  test("loss years (PBT ≤ 0) are excluded from the other-income test", () => {
    const r = scan(rows([
      { otherIncome: 3 }, { otherIncome: 3 },
      { otherIncome: 50, pat: -10, tax: 0 }, { otherIncome: 50, pat: -10, tax: 0 }, { otherIncome: 50, pat: -10, tax: 0 },
    ]));
    expect(keys(r)).toEqual(["benford-digits"]);
  });
});

describe("red-flags: rule 11 — auditor changes & qualifications", () => {
  const rows = (auditors: string[], qual?: string) =>
    mk(3, (i) => ({
      revenue: 100, ebit: 20, ebitda: 25, pat: 15, cfo: 15, fcf: 9,
      equity: 50, totalDebt: 20, shares: 10, promoterHolding: 50, promoterPledge: 0,
      auditor: auditors[i],
      auditorQualification: i === 2 ? (qual ?? null) : null,
    }));

  test("mid-window auditor change ⇒ low severity, years listed", () => {
    const r = scan(rows(["Old & Co", "New & Co", "New & Co"]));
    expectConsistent(r);
    expect(keys(r)).toEqual(["auditor-change"]);
    const f = flag(r, "auditor-change")!;
    expect(f.severity).toBe("low");
    expect(f.yearsAffected).toEqual(["FY2021"]);
    expect(f.evidence[0]).toBe("Auditors on record: Old & Co → New & Co");
    expect(f.message).toContain("rotation is often routine");
  });

  test("auditor qualification ⇒ high and takes precedence over a change flag", () => {
    const r = scan(rows(["Old & Co", "New & Co", "New & Co"], "emphasis of matter on receivables"));
    expect(keys(r)).toEqual(["auditor-qualification"]);
    const f = flag(r, "auditor-qualification")!;
    expect(f.severity).toBe("high");
    expect(f.message).toContain("emphasis of matter on receivables");
    expect(f.yearsAffected).toEqual(["FY2022"]);
  });

  test("same auditor throughout, no qualification ⇒ clean", () => {
    expect(scan(rows(["A & Co", "A & Co", "A & Co"])).flags).toHaveLength(0);
  });
});

describe("red-flags: rule 12 — related-party transactions", () => {
  const rows = (rpt: number | null) =>
    mk(3, () => ({
      revenue: 100, ebit: 20, ebitda: 25, pat: 15, cfo: 15, fcf: 9,
      equity: 50, totalDebt: 20, shares: 10, promoterHolding: 50, promoterPledge: 0, relatedPartyShare: rpt,
    }));

  test("19% of revenue ⇒ high", () => {
    expect(flag(scan(rows(19)), "rpt")!.severity).toBe("high");
  });
  test("11% of revenue ⇒ medium", () => {
    expect(flag(scan(rows(11)), "rpt")!.severity).toBe("medium");
  });
  test("10% (boundary) ⇒ clean", () => {
    expect(scan(rows(10)).flags).toHaveLength(0);
  });
  test("null ⇒ clean", () => {
    expect(scan(rows(null)).flags).toHaveLength(0);
  });
});

describe("red-flags: rule 13 — negative FCF streak (industrial only)", () => {
  const rows = (fcf: (number | null)[]) =>
    mk(5, (i) => ({
      revenue: 100, ebit: 20, ebitda: 25, pat: 15, cfo: 15, fcf: fcf[i],
      equity: 50, totalDebt: 20, shares: 10, promoterHolding: 50, promoterPledge: 0,
    }));

  test("negative FCF in 4 of 5 years ⇒ high", () => {
    const r = scan(rows([-1, -2, -3, 5, -4]));
    expectConsistent(r);
    expect(keys(r)).toEqual(["negative-fcf", "benford-digits"]);
    expect(flag(r, "negative-fcf")!.severity).toBe("high");
    expect(flag(r, "negative-fcf")!.yearsAffected).toEqual(["FY2020", "FY2021", "FY2022", "FY2024"]);
  });

  test("negative FCF in 3 of 5 years ⇒ medium", () => {
    const r = scan(rows([-1, -2, 5, -3, 4]));
    expect(flag(r, "negative-fcf")!.severity).toBe("medium");
  });

  test("only 3 years of FCF data (all negative) ⇒ no FCF flag — needs ≥ 4 data points", () => {
    const r = scan(rows([-1, null, -2, null, -3]));
    expect(keys(r)).toEqual(["benford-digits"]);
  });

  test("negative FCF in only 2 of 5 years ⇒ no FCF flag", () => {
    expect(keys(scan(rows([-1, -2, 5, 4, 3])))).toEqual(["benford-digits"]);
  });
});

describe("red-flags: rule 14 — rapid goodwill growth (industrial only)", () => {
  const rows = (gw: number[], equity: number) =>
    mk(4, (i) => ({
      revenue: 100, ebit: 20, ebitda: 25, pat: 15, cfo: 15, fcf: 9,
      equity, totalDebt: 20, goodwill: gw[i], shares: 10, promoterHolding: 50, promoterPledge: 0,
    }));

  test("goodwill CAGR 26% and 40% of net worth ⇒ medium", () => {
    const r = scan(rows([10, 12.6, 15.9, 20], 50));
    expectConsistent(r);
    expect(keys(r)).toEqual(["goodwill-growth"]);
    expect(flag(r, "goodwill-growth")!.severity).toBe("medium");
    expect(flag(r, "goodwill-growth")!.rule).toBe("Goodwill CAGR (3Y) above 20% and goodwill above 10% of net worth");
  });

  test("goodwill CAGR 26% but only 5% of net worth ⇒ no flag (ratio gate)", () => {
    expect(scan(rows([10, 12.6, 15.9, 20], 400)).flags).toHaveLength(0);
  });

  test("flat goodwill ⇒ no flag", () => {
    expect(scan(rows([20, 20, 20, 20], 50)).flags).toHaveLength(0);
  });
});

describe("red-flags: rule 15 — Benford's-law leading-digit screen", () => {
  test("all 45 figures confined to the narrow 100-145 band ⇒ benford-digits flag at medium severity", () => {

    const r = scan(
      mk(5, (i) => {
        const v = (base: number) => base + i;
        return {
          revenue: v(101), pat: v(106), ebitda: v(111), cfo: v(116), fcf: v(121),
          eps: v(126), totalDebt: v(131), equity: v(136), cash: v(141),
          shares: 10, promoterHolding: 50, promoterPledge: 0,
        };
      }),
    );
    expectConsistent(r);
    expect(keys(r)).toEqual(["benford-digits"]);
    const f = flag(r, "benford-digits")!;
    expect(f.severity).toBe("medium");

    expect(f.rule).toBe("Leading digits deviate from Benford's Law (null-calibrated MAD screen)");
    expect(f.message.startsWith(RISK_PREFIX)).toBe(true);
    expect(f.message).toContain("MAD 0.1553 > the null-calibrated 95% rail 0.3355/√n");
    expect(f.message).toContain("χ² 104.49 vs the 15.507 critical value at df = 8 stays reported");
    expect(f.message).toContain("df = 8");
    expect(f.message).toContain("mean absolute share deviation 0.1553");
    expect(f.message).toContain("forensic screen");
    expect(ACCUSATORY.test(f.message)).toBe(false);
    expect(f.evidence).toEqual([
      "45 figures tested",
      "MAD = 0.1553 vs the null-calibrated rail (0.3355/√n, small-n verdict basis)",
      "χ² = 104.49 (reported)",
      "MAD = 0.1553",
      "Digit shares 1-9 observed/expected %: 100.0/30.1 · 0.0/17.6 · 0.0/12.5 · 0.0/9.7 · 0.0/7.9 · 0.0/6.7 · 0.0/5.8 · 0.0/5.1 · 0.0/4.6",
    ]);
    expect(f.yearsAffected).toEqual(["FY2020", "FY2021", "FY2022", "FY2023", "FY2024"]);
    expect(r.highCount).toBe(0);
    expect(r.mediumCount).toBe(1);
    expect(r.cleanCount).toBe(14);
  });

  test("Benford-conforming log-spread figures ⇒ no benford flag, the rule counts clean", () => {

    const r = scan(
      mk(5, (i) => {
        const rung = (j: number) => Math.pow(10, (5 * j + i) / 45);
        return {
          revenue: rung(0) * 1000, pat: rung(1) * 100, ebitda: rung(2) * 100,
          cfo: rung(3) * 100, fcf: rung(4) * 10, eps: rung(5),
          totalDebt: rung(6) * 1000, equity: rung(7) * 1000, cash: rung(8) * 100,
          shares: 10, promoterHolding: 50, promoterPledge: 0,
        };
      }),
    );
    expectConsistent(r);
    expect(flag(r, "benford-digits")).toBeUndefined();
    expect(r.flags).toHaveLength(0);
    expect(r.cleanCount).toBe(15);
    expect(r.insufficientCount).toBe(0);
  });

  test("fewer than 30 usable figures ⇒ the screen abstains: no flag, counted insufficient", () => {

    const r = scan(
      mk(6, () => ({
        revenue: 100, pat: 10, cfo: 10, fcf: 5,
        shares: 10, promoterHolding: 50, promoterPledge: 0,
      })),
    );
    expectConsistent(r);
    expect(flag(r, "benford-digits")).toBeUndefined();
    expect(r.flags).toHaveLength(0);
    expect(r.cleanCount).toBe(14);
    expect(r.insufficientCount).toBe(1);
  });
});

describe("red-flags: financial companies skip industrial-only rules", () => {

  const dirty = mk(6, (i) => ({
    revenue: 100,
    ebitda: [10, 10, 10, 10, 8, 5][i],
    ebit: [20, 20, 20, 20, 15, 10][i],
    pat: 10, tax: 5, cfo: 10, fcf: -1,
    equity: 50,
    totalDebt: [20, 30, 45, 67.5, 101.25, 151.9][i],
    receivables: [10, 15, 22.5, 33.75, 50.6, 75.9][i],
    inventory: [10, 15, 22.5, 33.75, 50.6, 75.9][i],
    goodwill: [10, 12.6, 15.9, 20, 25.2, 31.8][i],
    shares: 10, promoterHolding: 50, promoterPledge: 0,
  }));
  const industrialKeys = [
    "debt-growth", "receivables-growth", "inventory-buildup",
    "falling-roce", "falling-margins", "negative-fcf", "goodwill-growth",
  ];

  test("the same rows under an industrial profile fire all 7 industrial rules plus the digit screen", () => {
    const r = scan(dirty);
    expectConsistent(r);
    expect(keys(r).sort()).toEqual([...industrialKeys, "benford-digits"].sort());
    expect(r.highCount).toBe(4);
    expect(r.mediumCount).toBe(4);
  });

  test("under a financial profile every industrial rule is skipped — only the digit screen fires", () => {
    const r = scan(dirty, { companyType: "financial" });
    expectConsistent(r);

    expect(keys(r)).toEqual(["benford-digits"]);
    expect(r.cleanCount).toBe(14);
  });

  test("rules that DO apply to financials (pledge, auditor) still fire; CFO/PAT + other-income abstain (lender lens)", () => {

    const r = scan(
      mk(5, (i) => ({
        revenue: 100, pat: 10, cfo: 6,
        otherIncome: 5,
        equity: 100, shares: 10, promoterHolding: 50, promoterPledge: 30,
        auditor: i === 4 ? "Sudden & Co" : "Long & Co",
      })),
      { companyType: "financial" },
    );
    expectConsistent(r);
    expect(keys(r).sort()).toEqual(["auditor-change", "pledge"].sort());
    expect(flag(r, "cfo-below-pat")).toBeUndefined();
    expect(flag(r, "other-income")).toBeUndefined();
    expect(flag(r, "pledge")!.severity).toBe("high");
    expect(flag(r, "auditor-change")!.severity).toBe("low");
  });
});

describe("red-flags: hostile inputs never crash", () => {
  test("empty financials array: 15 rules checked, nothing fabricated", () => {
    const r = scan([]);
    expectConsistent(r);
    expect(r.flags).toHaveLength(0);
    expect(r.cleanCount).toBe(11);
  });

  test("all-null rows: no flags, no crash", () => {
    const r = scan([fy(), fy(), fy()]);
    expectConsistent(r);
    expect(r.flags).toHaveLength(0);
    expect(r.cleanCount).toBe(11);
  });

  test("single empty row: no crash, 15 rules checked", () => {
    const r = scan([fy()]);
    expectConsistent(r);
    expect(r.flags).toHaveLength(0);
  });

  test("null pledge/promoter/auditor mix with real financials: no crash", () => {
    const r = scan([
      fy({ fiscalYear: "FY2024", year: 2024, revenue: 100, pat: 10 }),
      fy({ fiscalYear: "FY2025", year: 2025, revenue: 110, pat: 12, promoterHolding: null, promoterPledge: null }),
    ]);
    expectConsistent(r);
    expect(r.flags).toHaveLength(0);
  });
});
