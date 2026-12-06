import { describe, expect, test } from "bun:test";
import { buildThesisReview } from "../../src/lib/engine/thesis-review";
import type { StockDetail, ComputedYearMetrics, ThesisReviewResult, ThesisDirection } from "../../src/lib/engine/types";
import { bankProfile, compounderProfile, fy } from "./fixtures";

function cy(over: Partial<ComputedYearMetrics> = {}): ComputedYearMetrics {
  return {
    fiscalYear: "FY2025",
    year: 2025,
    revenueGrowthPct: 10,
    epsGrowthPct: 7,
    rocePct: 16,
    roePct: 16,
    ebitMarginPct: 12,
    netMarginPct: 12,
    cfoToPat: 0.75,
    fcf: 10,
    debtToEquity: 0.5,
    interestCoverage: 5,
    ...over,
  };
}

function rows(n: number, last?: Partial<ComputedYearMetrics>, prev?: Partial<ComputedYearMetrics>): ComputedYearMetrics[] {
  return Array.from({ length: n }, (_, i) => {
    const year = 2020 + i;
    const r = cy({ fiscalYear: `FY${year}`, year });
    if (i === n - 2 && prev) Object.assign(r, prev);
    if (i === n - 1 && last) Object.assign(r, last);
    return r;
  });
}

type DetailOverrides = {
  computed?: ComputedYearMetrics[];
  financials?: ReturnType<typeof fy>[];
  financial?: boolean;
  growth?: Record<string, number | null>;
  management?: Record<string, number | string | null>;
};

function detail(over: DetailOverrides = {}): StockDetail {
  const financial = over.financial ?? false;
  return {
    profile: financial ? bankProfile() : compounderProfile(),
    financials: over.financials ?? Array.from({ length: 6 }, (_, i) => fy({ fiscalYear: `FY${2020 + i}`, year: 2020 + i, revenue: 100 })),
    computed: over.computed ?? rows(6),
    dataCoverage: {
      yearsWithStatements: 6,
      firstFy: "FY2020",
      lastFy: "FY2025",
      firstYear: 2020,
      lastYear: 2025,
      label: "6 fiscal years (FY2020–FY2025)",
      note: "test fixture",
      shortHistory: true,
    },
    growth: {
      revenueCagr3y: 10,
      revenueCagr5y: 10,
      revenueCagr10y: 10,
      epsCagr5y: 10,
      epsCagr10y: 10,
      latestRevenue: 100,
      latestPat: 10,
      latestFcf: 10,
      profitableYears: 6,
      totalYears: 6,
      notes: [],
      ...(over.growth as object),
    },
    coffeeCan: {
      status: "NEAR PASS",
      yearsTested: 10,
      yearsPassed: 8,
      yearsFailed: 2,
      yearsMissing: 0,
      strictYearByYear: true,
      revenueGrowthThresholdPct: 10,
      roceThresholdPct: 15,
      years: [],
      summary: "test",
      methodology: "test",
    },
    intelligentInvestor: { total: 60, grade: "Good", summary: "s", components: [], missingData: [] },
    businessQuality: { total: 70, grade: "Good", summary: "s", components: [], missingData: [] },
    redFlags: { flags: [], highCount: 0, mediumCount: 0, lowCount: 0, cleanCount: 0, checkedRules: 0, insufficientCount: 0 },
    valuation: { multiples: [], method: "test", assumptions: [], industryNotes: "test", verdict: "Cannot assess", why: "test" },
    management: {
      promoterHoldingLatest: 55,
      promoterHoldingChange5y: 1,
      pledgeLatest: 0,
      dilutionCagr5y: 1,
      dividendYears: 6,
      dividendPayoutAvg: 0.4,
      auditorLatest: "Test & Co",
      auditorQualificationLatest: null,
      notes: [],
      ...(over.management as object),
    },

    factorScores: [],
    pead: null,

    lynchRules: { investor: "Peter Lynch", score: null, verdict: "LYNCH VERDICT: INSUFFICIENT DATA", verdictKind: "neutral", checks: [], principles: [], applicable: 0, passed: 0, dataGap: 43, category: "UNCLASSIFIED (insufficient growth data)", why: "fixture" },
    investorRules: { rows: [], combinedScore: null, combinedScoreRaw: null, combinedVerdict: "CONSENSUS UNAVAILABLE (too few scored masters)", combinedKind: "neutral", investorsScored: 0, consensusWeights: null, precisionWeighted: false, consensusPrior: null, effectiveMasters: null, consensusBootstrap: null, why: "fixture", disclaimer: "fixture" },

    mukherjeaRules: { investor: "Saurabh Mukherjea", score: null, verdict: "MUKHERJEA VERDICT: INSUFFICIENT DATA", verdictKind: "neutral", checks: [], principles: [], applicable: 0, passed: 0, dataGap: 12, coffeeCan: null, maxEntryPe: null, why: "fixture" },
    greenblattRules: { investor: "Joel Greenblatt", score: null, verdict: "GREENBLATT VERDICT: INSUFFICIENT DATA", verdictKind: "neutral", checks: [], principles: [], applicable: 0, passed: 0, dataGap: 8, excluded: false, earningsYieldPct: null, returnOnCapitalPct: null, why: "fixture" },
  };
}

function review(over: DetailOverrides = {}): ThesisReviewResult {
  return buildThesisReview(detail(over));
}

function dirOf(r: ThesisReviewResult, label: string): ThesisDirection | undefined {
  return r.factors.find((f) => f.label === label)?.direction;
}

const LABELS = [
  "Revenue growth",
  "EPS growth",
  "Free cash flow",
  "ROCE",
  "Debt",
  "Dilution",
  "Margins",
  "Competitive advantage",
  "Management & ownership",
  "Capital allocation",
];

describe("buildThesisReview — insufficient data refusals (outputs, not errors)", () => {
  test("fewer than 5 fiscal years → INSUFFICIENT DATA with the honest count", () => {
    const r = review({ financials: Array.from({ length: 4 }, (_, i) => fy({ year: 2020 + i })), computed: rows(4) });
    expect(r.status).toBe("INSUFFICIENT DATA");
    expect(r.factors).toEqual([]);
    expect(r.strengthened).toBe(0);
    expect(r.weakened).toBe(0);
    expect(r.broken).toBe(0);
    expect(r.summary).toContain("Only 4 fiscal years on record");
    expect(r.priceNote).toContain("Price movement is deliberately NOT an input");
  });

  test("no computed rows → INSUFFICIENT DATA even with 6 years of financials", () => {
    const r = review({ computed: [] });
    expect(r.status).toBe("INSUFFICIENT DATA");
    expect(r.summary).toContain("6 fiscal years");
  });
});

describe("buildThesisReview — aggregate statuses", () => {
  test("neutral baseline → THESIS UNCHANGED with all ten factors", () => {
    const r = review();
    expect(r.status).toBe("THESIS UNCHANGED");
    expect(r.factors.map((f) => f.label)).toEqual(LABELS);
    expect(r.strengthened).toBe(1);
    expect(r.weakened).toBe(0);
    expect(r.broken).toBe(0);
    expect(r.summary).toContain("Fundamentals are broadly unchanged");
  });

  test("counts always equal the factor tallies", () => {
    const r = review();
    expect(r.strengthened).toBe(r.factors.filter((f) => f.direction === "strengthened").length);
    expect(r.weakened).toBe(r.factors.filter((f) => f.direction === "weakened").length);
    expect(r.broken).toBe(r.factors.filter((f) => f.direction === "broken").length);
  });

  test("every factor carries label, evidence value and rationale", () => {
    for (const f of review().factors) {
      expect(f.label.length).toBeGreaterThan(0);
      expect(f.value.length).toBeGreaterThan(0);
      expect(f.why.length).toBeGreaterThan(20);
      expect(["strengthened", "unchanged", "weakened", "broken", "unavailable"]).toContain(f.direction);
    }
  });

  test("golden annual review → THESIS STRENGTHENED", () => {
    const mid = { cfoToPat: 0.95, fcf: 10 };
    const computed = [
      ...rows(3, undefined, undefined).map((r) => Object.assign(r, { ...mid, rocePct: 14, ebitMarginPct: 12, debtToEquity: 0.4 })),
      cy({ fiscalYear: "FY2023", year: 2023, ...mid, debtToEquity: 0.3, rocePct: 20, ebitMarginPct: 12 }),
      cy({ fiscalYear: "FY2024", year: 2024, ...mid, debtToEquity: 0.3, rocePct: 20, ebitMarginPct: 12 }),
      cy({
        fiscalYear: "FY2025",
        year: 2025,
        ...mid,
        revenueGrowthPct: 15,
        epsGrowthPct: 15,
        debtToEquity: 0.2,
        rocePct: 22,
        ebitMarginPct: 14,
      }),
    ];
    const r = review({ computed, management: { dilutionCagr5y: 0.2, dividendPayoutAvg: 0.4 } });
    expect(r.status).toBe("THESIS STRENGTHENED");
    expect(r.strengthened).toBe(10);
    expect(r.weakened).toBe(0);
    expect(r.summary).toContain("STRENGTHENED since the thesis was formed");
    expect(dirOf(r, "Revenue growth")).toBe("strengthened");
    expect(dirOf(r, "Competitive advantage")).toBe("strengthened");
    expect(r.factors.find((f) => f.label === "ROCE")?.value).toContain("Latest 22.0% · prior year 20.0%");
  });

  test("two or more broken factors → THESIS BROKEN with the broken pillars named", () => {
    const computed = [
      ...rows(5, undefined, undefined).map((r) => Object.assign(r, { rocePct: 20, ebitMarginPct: 12 })),
      cy({ revenueGrowthPct: 1, epsGrowthPct: -5, rocePct: 8, ebitMarginPct: 7, debtToEquity: 2, cfoToPat: 0.4, fcf: -5 }),
    ];
    const r = review({ computed, growth: { latestFcf: -5 }, management: { dilutionCagr5y: 5, pledgeLatest: 30 } });
    expect(r.status).toBe("THESIS BROKEN");
    expect(r.broken).toBeGreaterThanOrEqual(2);
    expect(r.summary).toContain("broken on the fundamentals");
    expect(r.summary).toContain("Revenue growth");

    expect(r.summary).toContain("not to automate the decision");
  });

  test("exactly one broken factor (rest neutral) → THESIS WEAKENING", () => {
    const r = review({ computed: rows(6, { revenueGrowthPct: 1 }) });
    expect(dirOf(r, "Revenue growth")).toBe("broken");
    expect(r.status).toBe("THESIS WEAKENING");
  });

  test("three weakened factors → THESIS WEAKENING", () => {

    const computed = rows(6, { revenueGrowthPct: 5 }).map((r, i) => Object.assign(r, { rocePct: [16, 16, 16, 12, 12, 16][i] }));
    const r = review({ computed, management: { dilutionCagr5y: 3 } });
    expect(dirOf(r, "Revenue growth")).toBe("weakened");
    expect(dirOf(r, "Dilution")).toBe("weakened");
    expect(dirOf(r, "Competitive advantage")).toBe("weakened");
    expect(dirOf(r, "ROCE")).toBe("unchanged");
    expect(r.status).toBe("THESIS WEAKENING");
    expect(r.summary).toContain("Fundamentals are weakening");
  });
});

describe("buildThesisReview — price is not an input", () => {
  test("priceNote states the design rule verbatim", () => {
    expect(review().priceNote).toContain("Price movement is deliberately NOT an input to this review");
    expect(review().priceNote).toContain("The market's quote is not evidence about the business");
  });

  test("no factor label, evidence or rationale mentions price", () => {
    for (const f of review().factors) {
      expect(f.label).not.toMatch(/price/i);
      expect(f.value).not.toMatch(/price/i);
      expect(f.why).not.toMatch(/price/i);
    }
  });
});

describe("buildThesisReview — lender lens", () => {
  const r = review({
    financial: true,
    computed: [
      ...rows(3, undefined, undefined).map((row) => Object.assign(row, { roePct: 16, netMarginPct: 12 })),
      cy({ fiscalYear: "FY2023", year: 2023, roePct: 16, netMarginPct: 12 }),
      cy({ fiscalYear: "FY2024", year: 2024, roePct: 16, netMarginPct: 12 }),
      cy({ fiscalYear: "FY2025", year: 2025, roePct: 18, netMarginPct: 14 }),
    ],
  });

  test("FCF and Debt are honest 'unavailable' for lenders", () => {
    const fcf = r.factors.find((f) => f.label === "Free cash flow");
    expect(fcf?.direction).toBe("unavailable");
    expect(fcf?.value).toBe("n/a for lenders");
    expect(fcf?.why).toContain("FCF is not meaningful for banks/NBFCs");
    const debt = r.factors.find((f) => f.label === "Debt");
    expect(debt?.direction).toBe("unavailable");
    expect(debt?.value).toBe("lender lens — see ROE");
    expect(debt?.why).toContain("deposits/borrowings are inputs to the spread business");
  });

  test("the return factor is labelled ROE and margins are net margins", () => {
    expect(r.factors.map((f) => f.label)).toEqual(LABELS.map((l) => (l === "ROCE" ? "ROE" : l)));
    const roe = r.factors.find((f) => f.label === "ROE");
    expect(roe?.value).toContain("Latest 18.0% · prior year 16.0%");
    const margins = r.factors.find((f) => f.label === "Margins");
    expect(margins?.value).toContain("Net margin latest 14.0% · prior 12.0%");
    expect(margins?.direction).toBe("strengthened");
  });
});

describe("factor ladders — revenue growth", () => {
  const cases: [number | null, number | null, ThesisDirection][] = [
    [null, 10, "unavailable"],
    [1, 10, "broken"],
    [5, 10, "weakened"],
    [9, 10, "unchanged"],
    [15, 10, "strengthened"],
    [15, 5, "unchanged"],
    [15, null, "unchanged"],
  ];
  for (const [latest, c3, expected] of cases) {
    test(`latest ${latest} / 3Y CAGR ${c3} → ${expected}`, () => {
      const r = review({ computed: rows(6, { revenueGrowthPct: latest }), growth: { revenueCagr3y: c3 } });
      expect(dirOf(r, "Revenue growth")).toBe(expected);
    });
  }
});

describe("factor ladders — EPS growth", () => {
  const cases: [number | null, number | null, ThesisDirection][] = [
    [null, 10, "unavailable"],
    [-3, 10, "broken"],
    [2, 10, "weakened"],
    [7, 10, "unchanged"],
    [13, 10, "strengthened"],
    [13, null, "unchanged"],
  ];
  for (const [latest, c5, expected] of cases) {
    test(`latest ${latest} / 5Y CAGR ${c5} → ${expected}`, () => {
      const r = review({ computed: rows(6, { epsGrowthPct: latest }), growth: { epsCagr5y: c5 } });
      expect(dirOf(r, "EPS growth")).toBe(expected);
    });
  }
});

describe("factor ladders — free cash flow (industrial)", () => {
  const conv = (cfoToPat: number | null) => rows(6, { cfoToPat }, { cfoToPat }).map((r) => Object.assign(r, { cfoToPat }));

  test("FCF unavailable this year → unavailable", () => {
    expect(dirOf(review({ growth: { latestFcf: null } }), "Free cash flow")).toBe("unavailable");
  });

  test("negative FCF → broken (growth funded by balance sheet)", () => {
    const r = review({ growth: { latestFcf: -5 }, computed: conv(0.95) });
    expect(dirOf(r, "Free cash flow")).toBe("broken");
  });

  test("positive FCF with weak conversion → weakened", () => {
    const r = review({ growth: { latestFcf: 5 }, computed: conv(0.5) });
    expect(dirOf(r, "Free cash flow")).toBe("weakened");
  });

  test("positive FCF with acceptable conversion → unchanged", () => {
    const r = review({ growth: { latestFcf: 5 }, computed: conv(0.75) });
    expect(dirOf(r, "Free cash flow")).toBe("unchanged");
  });

  test("strong conversion + positive prior-year FCF → strengthened", () => {
    const r = review({ growth: { latestFcf: 10 }, computed: conv(0.95) });
    expect(dirOf(r, "Free cash flow")).toBe("strengthened");
    expect(r.factors.find((f) => f.label === "Free cash flow")?.value).toContain("CFO/PAT 5Y 0.95×");
  });

  test("strong conversion but negative prior-year FCF → only unchanged", () => {
    const computed = conv(0.95).map((r, i) => (i === 4 ? { ...r, fcf: -2 } : r));
    const r = review({ growth: { latestFcf: 10 }, computed });
    expect(dirOf(r, "Free cash flow")).toBe("unchanged");
  });
});

describe("factor ladders — ROCE", () => {
  const cases: [number | null, number | null, ThesisDirection][] = [
    [null, null, "unavailable"],
    [8, 12, "broken"],
    [12, 14, "weakened"],
    [16, 16, "unchanged"],
    [22, 20, "strengthened"],
    [22, 25, "unchanged"],
  ];
  for (const [latest, prev, expected] of cases) {
    test(`latest ${latest} / prior ${prev} → ${expected}`, () => {
      const r = review({ computed: rows(6, { rocePct: latest }, { rocePct: prev }) });
      expect(dirOf(r, "ROCE")).toBe(expected);
    });
  }
});

describe("factor ladders — debt", () => {
  const cases: [number | null, number | null, ThesisDirection][] = [
    [null, null, "unavailable"],
    [2, 2, "broken"],
    [1.2, 1.1, "weakened"],
    [0.5, 0.5, "unchanged"],
    [0.2, 0.3, "strengthened"],
  ];
  for (const [latest, prev, expected] of cases) {
    test(`D/E ${latest} / prior ${prev} → ${expected}`, () => {
      const r = review({ computed: rows(6, { debtToEquity: latest }, { debtToEquity: prev }) });
      expect(dirOf(r, "Debt")).toBe(expected);
    });
  }

  test("value cites D/E, prior year and coverage", () => {
    const r = review({ computed: rows(6, { debtToEquity: 0.5 }, { debtToEquity: 0.3 }) });
    expect(r.factors.find((f) => f.label === "Debt")?.value).toBe("D/E 0.50× (prior 0.30×) · coverage 5.0×");
  });
});

describe("factor ladders — dilution", () => {
  const cases: [number | null, ThesisDirection][] = [
    [null, "unavailable"],
    [5, "broken"],
    [3, "weakened"],
    [1, "unchanged"],
    [0.2, "strengthened"],
  ];
  for (const [dil, expected] of cases) {
    test(`share CAGR ${dil}% → ${expected}`, () => {
      const r = review({ management: { dilutionCagr5y: dil } });
      expect(dirOf(r, "Dilution")).toBe(expected);
    });
  }
});

describe("factor ladders — margins", () => {
  const cases: [number | null, number | null, ThesisDirection][] = [
    [12, null, "unavailable"],
    [null, 12, "unavailable"],
    [7, 12, "broken"],
    [10, 12, "weakened"],
    [12, 12, "unchanged"],
    [14, 12, "strengthened"],
  ];
  for (const [latest, prev, expected] of cases) {
    test(`EBIT margin ${latest} vs prior ${prev} → ${expected}`, () => {
      const r = review({ computed: rows(6, { ebitMarginPct: latest }, { ebitMarginPct: prev }) });
      expect(dirOf(r, "Margins")).toBe(expected);
    });
  }
});

describe("factor ladders — competitive advantage (returns drift)", () => {
  function series(prior: number | null, recent: number | null): ComputedYearMetrics[] {
    return [
      ...rows(3, undefined, undefined).map((r) => Object.assign(r, { rocePct: prior })),
      ...rows(3, undefined, undefined).map((r) => Object.assign(r, { rocePct: recent })),
    ];
  }
  const cases: [number | null, number | null, ThesisDirection][] = [
    [null, 20, "unavailable"],
    [20, null, "unavailable"],
    [16, 19, "strengthened"],
    [16, 15, "unchanged"],
    [16, 12, "weakened"],
    [20, 9, "broken"],
  ];
  for (const [prior, recent, expected] of cases) {
    test(`recent 3Y ${recent}% vs earlier ${prior}% → ${expected}`, () => {
      const r = review({ computed: series(prior, recent) });
      expect(dirOf(r, "Competitive advantage")).toBe(expected);
    });
  }

  test("value quotes the drift and the documented moat score", () => {
    const r = review({ computed: series(16, 19) });
    const v = r.factors.find((f) => f.label === "Competitive advantage")?.value ?? "";
    expect(v).toContain("recent 3Y avg 19.0% vs earlier 16.0%");
    expect(v).toContain("documented moat 6/10");
  });
});

describe("factor ladders — management & ownership", () => {
  test("auditor qualification → broken, read-the-audit-first rationale", () => {
    const r = review({ management: { auditorQualificationLatest: "Qualified opinion — going concern" } });
    expect(dirOf(r, "Management & ownership")).toBe("broken");
    expect(r.factors.find((f) => f.label === "Management & ownership")?.why).toContain("audit carries a qualification");
  });

  test("pledge above 20% → broken", () => {
    expect(dirOf(review({ management: { pledgeLatest: 30 } }), "Management & ownership")).toBe("broken");
  });

  test("pledge above 5% → weakened; promoter selling also weakens", () => {
    expect(dirOf(review({ management: { pledgeLatest: 10 } }), "Management & ownership")).toBe("weakened");
    expect(dirOf(review({ management: { promoterHoldingChange5y: -6 } }), "Management & ownership")).toBe("weakened");
  });

  test("zero pledge and non-negative holding change → strengthened", () => {
    expect(dirOf(review({ management: { pledgeLatest: 0, promoterHoldingChange5y: 2 } }), "Management & ownership")).toBe("strengthened");
  });

  test("UNKNOWN pledge is never read as zero-pledge evidence (falls to unchanged)", () => {
    const r = review({ management: { pledgeLatest: null, promoterHoldingChange5y: 2 } });
    expect(dirOf(r, "Management & ownership")).toBe("unchanged");
    expect(r.factors.find((f) => f.label === "Management & ownership")?.value).toContain("Pledge —");
  });
});

describe("factor ladders — capital allocation", () => {
  const cases: [number | null, number | null, ThesisDirection][] = [
    [null, 0.4, "unavailable"],
    [20, 0.4, "strengthened"],
    [20, 0.5, "unchanged"],
    [16, 0.4, "unchanged"],
    [12, 0.7, "unchanged"],
    [12, 0.2, "weakened"],
  ];
  for (const [ret, payout, expected] of cases) {
    test(`returns ${ret}% / payout ${payout} → ${expected}`, () => {
      const r = review({ computed: rows(6, { rocePct: ret }), management: { dividendPayoutAvg: payout } });
      expect(dirOf(r, "Capital allocation")).toBe(expected);
    });
  }
});

describe("buildThesisReview — hostile inputs never crash", () => {
  test("single computed row (no prior year) evaluates without throwing", () => {
    const r = review({ computed: [cy({ fiscalYear: "FY2025", year: 2025 })] });
    expect(["THESIS STRENGTHENED", "THESIS UNCHANGED", "THESIS WEAKENING", "THESIS BROKEN", "INSUFFICIENT DATA"]).toContain(r.status);
    expect(dirOf(r, "Margins")).toBe("unavailable");
    expect(dirOf(r, "Debt")).toBe("unchanged");
  });

  test("all-null computed rows → honest 'unavailable' factors, not guesses", () => {
    const nullRow: Partial<ComputedYearMetrics> = {
      revenueGrowthPct: null,
      epsGrowthPct: null,
      rocePct: null,
      roePct: null,
      ebitMarginPct: null,
      netMarginPct: null,
      cfoToPat: null,
      fcf: null,
      debtToEquity: null,
      interestCoverage: null,
    };
    const r = review({
      computed: rows(6, nullRow, nullRow).map((row) => Object.assign(row, nullRow)),
      growth: { latestFcf: null, revenueCagr3y: null, epsCagr5y: null },
      management: { pledgeLatest: null, promoterHoldingChange5y: null, dilutionCagr5y: null, dividendPayoutAvg: null },
    });
    expect(r.factors.filter((f) => f.direction === "unavailable").length).toBe(9);
    expect(dirOf(r, "Management & ownership")).toBe("unchanged");
    expect(r.status).toBe("THESIS UNCHANGED");
  });
});
