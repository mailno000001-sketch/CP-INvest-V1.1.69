import { describe, expect, test } from "bun:test";
import {
  looksLikeCompletion,
  buildClientConcentration,
  parseExecutionMonths,
  orderTimeline,
  buildBeforeSnapshot,
  buildOrderImpact,
  type ImpactFinancialYear,
} from "../../src/lib/engine/order-impact";

describe("parseExecutionMonths — disclosed period extraction", () => {
  test("plain months form", () => {
    expect(parseExecutionMonths("to be completed in 18 months")).toBe(18);
  });
  test("within N months", () => {
    expect(parseExecutionMonths("execution within 24 months from LoA")).toBe(24);
  });
  test("execution period of N months", () => {
    expect(parseExecutionMonths("execution period of 30 months")).toBe(30);
  });
  test("years → months", () => {
    expect(parseExecutionMonths("over a period of 3 years")).toBe(36);
  });
  test("decimal years → rounded months", () => {
    expect(parseExecutionMonths("spread across 2.5 years")).toBe(30);
  });
  test("the next N months form", () => {
    expect(parseExecutionMonths("deliverable in the next 15 months")).toBe(15);
  });
  test("no period disclosed → null (never guessed)", () => {
    expect(parseExecutionMonths("bags ₹1,200 crore order from Railways")).toBeNull();
  });
  test("empty input → null", () => {
    expect(parseExecutionMonths("")).toBeNull();
  });
  test("zero months → null (guard)", () => {
    expect(parseExecutionMonths("completed in 0 months")).toBeNull();
  });
  test("absurd magnitude → null (guard)", () => {
    expect(parseExecutionMonths("within 300 months")).toBeNull();
  });
});

describe("orderTimeline — honest lifecycle", () => {
  const DAY = 86_400_000;
  const now = Date.UTC(2026, 2, 30);

  test("period undisclosed → PERIOD UNDISCLOSED with a null due date", () => {
    const t = orderTimeline(now, null, now);
    expect(t.status).toBe("PERIOD UNDISCLOSED");
    expect(t.dueOn).toBeNull();
    expect(t.monthsTotal).toBeNull();
    expect(t.statusWhy).toContain("never guessed");
  });

  test("fresh order, long window → EXECUTING", () => {
    const t = orderTimeline(now, 18, now + 2 * 30.44 * DAY);
    expect(t.status).toBe("EXECUTING");
    expect(t.monthsTotal).toBe(18);
    expect(t.monthsElapsed).toBeGreaterThanOrEqual(1.9);
    expect(t.monthsRemaining).toBeLessThanOrEqual(16.1);

    expect(t.dueOn).toBe("2027-09-29");
  });

  test("regression: received/due labels use IST calendar dates (never UTC off-by-one)", () => {

    const t = orderTimeline(Date.UTC(2026, 2, 30, 23, 0), 6, Date.UTC(2026, 2, 30, 23, 30));
    expect(t.receivedOn).toBe("2026-03-31");
    expect(new Date(Date.UTC(2026, 2, 30, 23, 0)).toISOString().slice(0, 10)).toBe("2026-03-30");
  });

  test("deadline within 90 days → DUE SOON", () => {
    const t = orderTimeline(now, 12, now + 11.5 * 30.44 * DAY);
    expect(t.status).toBe("DUE SOON");
    expect(t.statusWhy).toContain("left");
  });

  test("past deadline → OVERDUE, never assumed completed", () => {
    const t = orderTimeline(now, 12, now + 14 * 30.44 * DAY);
    expect(t.status).toBe("OVERDUE");
    expect(t.monthsRemaining).toBe(0);
    expect(t.statusWhy).toContain("past due");
    expect(t.statusWhy).toContain("does not assume");
  });

  test("elapsed clamps to the total window", () => {
    const t = orderTimeline(now, 6, now + 3 * 365 * DAY);
    expect(t.monthsElapsed).toBe(6);
  });
});

describe("buildBeforeSnapshot — the company BEFORE the order", () => {
  const mk = (year: number, revenue?: number, pat?: number, ebitda?: number, ebit?: number): ImpactFinancialYear => ({
    fiscalYear: `FY${year}`,
    year,
    revenue: revenue ?? null,
    pat: pat ?? null,
    ebitda: ebitda ?? null,
    ebit: ebit ?? null,
    interestExpense: null,
    equity: null,
    totalDebt: null,
    receivables: null,
    shares: null,
  });

  test("no filed years → null (never fabricated)", () => {
    expect(buildBeforeSnapshot([])).toBeNull();
  });

  test("computes the core pre-order economics", () => {
    const fs: ImpactFinancialYear[] = [];
    for (let y = 2019; y <= 2024; y++) {
      fs.push(mk(y, 1000 * Math.pow(1.1, y - 2019), 80 * Math.pow(1.1, y - 2019), 160 * Math.pow(1.1, y - 2019)));
    }
    const b = buildBeforeSnapshot(fs);
    expect(b).not.toBeNull();
    expect(b?.latestFiscalYear).toBe("FY2024");
    expect(b?.revenueLatestCr).toBeCloseTo(1610.5, 0);
    expect(b?.netMarginPct).toBeCloseTo(8, 0);
    expect(b?.revenueCagr3yPct).toBeCloseTo(10, 0);
    expect(b?.growthTrend).toBe("STEADY");
    expect(b?.ebitdaMargin5yPct).toBeCloseTo(16, 0);
  });

  test("ROCE falls back to PAT + interest when EBIT is absent", () => {
    const fs = [mk(2023, 1000, 80), { ...mk(2024, 1200, 100, 200), interestExpense: 40, equity: 500, totalDebt: 500 } as ImpactFinancialYear];
    const b = buildBeforeSnapshot(fs);
    expect(b?.roceLatestPct).toBeCloseTo(14, 0);
    expect(b?.debtEquity).toBeCloseTo(1, 1);
  });

  test("growth trend SLOWING when recent CAGR drops vs prior 3y", () => {
    const fs: ImpactFinancialYear[] = [];
    for (let y = 2018; y <= 2021; y++) fs.push(mk(y, 100 * Math.pow(1.2, y - 2018)));
    for (let y = 2022; y <= 2024; y++) fs.push(mk(y, fs[fs.length - 1]!.revenue! * 1.05));
    const b = buildBeforeSnapshot(fs);
    expect(b?.growthTrend).toBe("SLOWING");
    expect(b?.growthTrendWhy).toContain("slowing");
  });
});

describe("buildOrderImpact — the full dossier", () => {
  const NOW = Date.UTC(2026, 2, 30);
  const DAY = 86_400_000;

  const financials: ImpactFinancialYear[] = [
    { fiscalYear: "FY2021", year: 2021, revenue: 800, pat: 60, ebitda: 120, ebit: 100, interestExpense: 10, equity: 500, totalDebt: 200, receivables: 150, shares: 10 },
    { fiscalYear: "FY2022", year: 2022, revenue: 900, pat: 70, ebitda: 135, ebit: 112, interestExpense: 10, equity: 530, totalDebt: 210, receivables: 160, shares: 10 },
    { fiscalYear: "FY2023", year: 2023, revenue: 1000, pat: 80, ebitda: 150, ebit: 125, interestExpense: 10, equity: 560, totalDebt: 220, receivables: 170, shares: 10 },
    { fiscalYear: "FY2024", year: 2024, revenue: 1100, pat: 90, ebitda: 165, ebit: 137, interestExpense: 10, equity: 590, totalDebt: 230, receivables: 180, shares: 10 },
  ];

  const baseInput = {
    companyName: "KPIT Technologies",
    ticker: "KPIT",
    orderValueCr: 500,
    receivedMs: NOW,
    executionMonths: 12,
    marketCapCr: 5000,
    financials,
    clientName: "Bosch",
    nowMs: NOW + 2 * 30.44 * DAY,
  };

  test("size: order ÷ revenue and ÷ mcap with the significance band", () => {
    const r = buildOrderImpact(baseInput);

    expect(r.size.orderToRevenuePct).toBeCloseTo(45.5, 1);
    expect(r.size.orderToMcapPct).toBeCloseTo(10, 1);
    expect(r.size.significance).toBe("VERY SIGNIFICANT");
  });

  test("impact: even recognition + own-margin PAT estimate (all ESTIMATE)", () => {
    const r = buildOrderImpact(baseInput);
    expect(r.impact.executionYears).toBe(1);
    expect(r.impact.annualRevenueFromOrderCr).toBe(500);
    expect(r.impact.annualRevenueUpliftPct).toBeCloseTo(45.5, 1);

    expect(r.impact.estimatedAnnualPatCr).toBeCloseTo(41, 0);
    expect(r.impact.estimatedPatUpliftPct).toBeCloseTo(45.6, 1);
    expect(r.impact.cumulativePatCr).toBeCloseTo(41, 0);
    expect(r.impact.note).toContain("ESTIMATE");
    expect(r.impact.note).toContain("OWN latest net margin");
  });

  test("growth: BASE scenario is transparent arithmetic (elapsed-aware)", () => {
    const r = buildOrderImpact(baseInput);

    expect(r.growth.baseCagrPct).toBeCloseTo(11.2, 1);
    const base = r.growth.scenarios.find((s) => s.name === "BASE");
    expect(base).toBeDefined();
    const y1 = base?.years[0];

    expect(y1?.revenueWithoutOrderCr).toBeCloseTo(1223, -1);
    expect(y1?.revenueWithOrderCr).toBeCloseTo(1223 + 500 * (10 / 12), -1);
    expect(y1?.upliftPct).toBeCloseTo((500 * (10 / 12)) / 1223 * 100, 0);

    const y3 = base?.years[2];
    expect(y3?.upliftPct).toBeCloseTo(0, 0);
  });

  test("growth: all three scenarios present with documented assumptions", () => {
    const r = buildOrderImpact(baseInput);
    expect(r.growth.scenarios.map((s) => s.name)).toEqual(["BEAR", "BASE", "BULL"]);
    for (const s of r.growth.scenarios) {
      expect(s.assumptions.length).toBeGreaterThanOrEqual(3);
      expect(s.years).toHaveLength(3);
    }
    const bull = r.growth.scenarios.find((s) => s.name === "BULL");
    expect(bull?.assumptions.join(" ")).toContain("ASSUMPTION");
  });

  test("growth: BULL adds the order ONCE (year-1 step) and compounds on the boosted base — hand-recomputed (REV-D D-3)", () => {
    const r = buildOrderImpact(baseInput);
    const bull = r.growth.scenarios.find((s) => s.name === "BULL")!;
    const base = r.growth.scenarios.find((s) => s.name === "BASE")!;

    const g = Math.pow(1100 / 800, 1 / 3);
    const y1With = 1100 * g + 500 * (10 / 12);
    expect(bull.years[0].revenueWithOrderCr).toBeCloseTo(y1With, -1);
    expect(bull.years[1].revenueWithOrderCr).toBeCloseTo(y1With * g, -1);
    expect(bull.years[2].revenueWithOrderCr).toBeCloseTo(y1With * g * g, -1);

    expect(bull.years[0].revenueWithoutOrderCr).toBeCloseTo(1100 * g, -1);
    expect(bull.years[1].revenueWithoutOrderCr).toBeCloseTo(1100 * g * g, -1);
    expect(bull.years[2].revenueWithoutOrderCr).toBeCloseTo(1100 * g * g * g, -1);

    const steadyUplift = ((500 * (10 / 12)) / (1100 * g)) * 100;
    expect(bull.years[0].upliftPct).toBeCloseTo(steadyUplift, 1);
    expect(bull.years[1].upliftPct).toBeCloseTo(steadyUplift, 1);
    expect(bull.years[2].upliftPct).toBeCloseTo(steadyUplift, 1);

    expect(bull.years[1].revenueWithOrderCr!).toBeGreaterThan(base.years[1].revenueWithOrderCr!);
    expect(bull.years[2].revenueWithOrderCr!).toBeGreaterThan(base.years[2].revenueWithOrderCr!);

    expect(bull.assumptions.join(" ")).toContain("ONCE");
    expect(bull.assumptions.join(" ")).toContain("no fresh same-size order is re-won each year");
  });

  test("honesty: undisclosed value → size/impact stay null, never guessed", () => {
    const r = buildOrderImpact({ ...baseInput, orderValueCr: null });
    expect(r.size.orderValueCr).toBeNull();
    expect(r.size.orderToRevenuePct).toBeNull();
    expect(r.size.significance).toBe("DATA UNAVAILABLE");
    expect(r.impact.annualRevenueFromOrderCr).toBeNull();
    expect(r.impact.note).toContain("undisclosed");
    expect(r.honestyNotes.some((h) => h.includes("never guessed"))).toBe(true);
  });

  test("honesty: undisclosed execution period → annual pacing unavailable", () => {
    const r = buildOrderImpact({ ...baseInput, executionMonths: null });
    expect(r.timeline.status).toBe("PERIOD UNDISCLOSED");
    expect(r.impact.annualRevenueUpliftPct).toBeNull();
    expect(r.impact.estimatedAnnualPatCr).toBeNull();

    expect(r.impact.cumulativePatCr).toBeCloseTo(41, 0);
    expect(r.impact.note).toContain("cumulative");
  });

  test("honesty: no fundamentals → before null, scenarios empty, verdict honest", () => {
    const r = buildOrderImpact({ ...baseInput, financials: [] });
    expect(r.before).toBeNull();
    expect(r.size.orderToRevenuePct).toBeNull();
    expect(r.growth.scenarios).toHaveLength(0);
    expect(r.verdict).toContain("never guessed");
    expect(r.beforeWhy).toContain("No filed fundamentals");
  });

  test("timeline flows into the dossier", () => {
    const r = buildOrderImpact({ ...baseInput, nowMs: NOW + 14 * 30.44 * DAY });
    expect(r.timeline.status).toBe("OVERDUE");
  });

  test("risk notes appear only where the data supports them", () => {
    const r = buildOrderImpact({ ...baseInput, executionMonths: 30 });
    expect(r.riskNotes.some((n) => n.includes("long-dated"))).toBe(true);
    expect(r.riskNotes.some((n) => n.includes("Bosch"))).toBe(true);
    const lean = buildOrderImpact({ ...baseInput, financials: [], executionMonths: null, clientName: null });
    expect(lean.riskNotes.some((n) => n.includes("undisclosed"))).toBe(true);
  });

  test("verdict strings the full story together", () => {
    const r = buildOrderImpact(baseInput);
    expect(r.verdict).toContain("KPIT Technologies");
    expect(r.verdict).toContain("2026-03-30");
    expect(r.verdict).toContain("VERY SIGNIFICANT");
    expect(r.verdict).toContain("ESTIMATE");
  });

  test("unresolved company (null ticker) still analyses honestly", () => {
    const r = buildOrderImpact({ ...baseInput, ticker: null, marketCapCr: null });
    expect(r.ticker).toBeNull();
    expect(r.size.orderToMcapPct).toBeNull();

    expect(r.size.orderToRevenuePct).toBeCloseTo(45.5, 1);
  });
});

describe("order-tracker lifecycle join (winLifecycle math)", () => {
  test("orderTimeline month math is stable across month boundaries", () => {
    const received = Date.UTC(2026, 0, 31);
    const t = orderTimeline(received, 1, Date.UTC(2026, 1, 27));
    expect(t.monthsTotal).toBe(1);
    expect(t.monthsElapsed).toBeGreaterThan(0.8);
    expect(t.status).toBe("DUE SOON");
  });
});

describe("looksLikeCompletion — order/project completion detector (#11)", () => {
  test("commissioned + plant → true", () => {
    expect(looksLikeCompletion("Texmaco Rail commissions ₹500-crore wagon plant")).toBe(true);
  });
  test("completed + project → true", () => {
    expect(looksLikeCompletion("KEC International completes transmission project ahead of schedule")).toBe(true);
  });
  test("delivered + order → true", () => {
    expect(looksLikeCompletion("Company delivers defense order to Indian Navy")).toBe(true);
  });
  test("executed + contract → true", () => {
    expect(looksLikeCompletion("BGR Energy executed the EPC contract")).toBe(true);
  });
  test("completion verb WITHOUT order context → false", () => {
    expect(looksLikeCompletion("Students completed their exams today")).toBe(false);
  });
  test("order context WITHOUT completion verb → false (it's a win, not a completion)", () => {
    expect(looksLikeCompletion("Company bags ₹250 crore order from Railways")).toBe(false);
  });
  test("empty → false", () => {
    expect(looksLikeCompletion("")).toBe(false);
  });
});

describe("buildClientConcentration — client mix + HHI (#13)", () => {
  test("no wins → honest empty with the note saying so", () => {
    const c = buildClientConcentration([]);
    expect(c.topClients).toEqual([]);
    expect(c.hhi).toBeNull();
    expect(c.note).toContain("No order wins");
  });
  test("one client with all the value → 100% share, HHI 10000", () => {
    const c = buildClientConcentration([
      { clientName: "Bosch", valueCr: 300 },
      { clientName: "Bosch", valueCr: 200 },
    ]);
    expect(c.topClients).toEqual([{ name: "Bosch", share: 100 }]);
    expect(c.hhi).toBe(10000);
    expect(c.note).toContain("one client");
  });
  test("shares over named+valued wins only; unnamed wins counted in the note", () => {
    const c = buildClientConcentration([
      { clientName: "Bosch", valueCr: 500 },
      { clientName: "Indian Railways", valueCr: 300 },
      { clientName: "Bosch", valueCr: 200 },
      { clientName: null, valueCr: 100 },
    ]);
    expect(c.topClients[0]).toMatchObject({ name: "Bosch", share: 70 });
    expect(c.topClients[1]).toMatchObject({ name: "Indian Railways", share: 30 });
    expect(c.hhi).toBe(5800);
    expect(c.note).toContain("3 of 4");
  });
  test("named clients but no ₹ values → shares refuse to fabricate weights", () => {
    const c = buildClientConcentration([
      { clientName: "Bosch", valueCr: null },
      { clientName: "Railways", valueCr: null },
    ]);
    expect(c.topClients).toEqual([]);
    expect(c.hhi).toBeNull();
    expect(c.note).toContain("none of the named ones disclose");
  });
  test("top clients capped at 5", () => {
    const wins = ["A", "B", "C", "D", "E", "F", "G"].map((n) => ({ clientName: n, valueCr: 10 }));
    const c = buildClientConcentration(wins);
    expect(c.topClients).toHaveLength(5);
    expect(c.hhi).not.toBeNull();
  });
  test("concentration wording bands by HHI", () => {
    const high = buildClientConcentration([{ clientName: "X", valueCr: 100 }]);
    expect(high.note).toContain("highly concentrated");
    const spread = buildClientConcentration(
      ["A", "B", "C", "D", "E", "F", "G", "H", "I", "J"].map((n) => ({ clientName: n, valueCr: 10 })),
    );
    expect(spread.note).toContain("well spread");
  });
});
