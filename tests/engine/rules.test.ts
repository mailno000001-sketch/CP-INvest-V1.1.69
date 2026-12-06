import { describe, expect, test } from "bun:test";
import {
  buildRuleReport,
  RULE_ENGINE_VERSION,
  DEFAULT_RULE_CONFIG,
} from "../../src/lib/engine/rules";
import { buildRuleFacts } from "../../src/lib/engine/rules/facts";
import { saurabhMukherjeaTest } from "../../src/lib/engine/saurabh-mukherjea";
import type { RuleReport, RuleStatus, RuleResult, RuleGroup } from "../../src/lib/engine/types";
import {
  compounder,
  compounderProfile,
  bankYears,
  bankProfile,
  cyclicalYears,
  cyclicalProfile,
  lossMakerYears,
  gapperYears,
  profile,
  fy,
  approx,
} from "./fixtures";

const num = (v: number | null | undefined): number => v as number;
const localCagr = (start: number, end: number, years: number): number =>
  (Math.pow(end / start, 1 / years) - 1) * 100;

function ruleOf(report: RuleReport, groupKey: string, ruleId: string): RuleResult {
  const g = report.groups.find((x) => x.key === groupKey);
  if (!g) throw new Error(`group ${groupKey} missing`);
  const r = g.rules.find((x) => x.ruleId === ruleId);
  if (!r) throw new Error(`rule ${ruleId} missing from group ${groupKey}`);
  return r;
}

function statusOf(report: RuleReport, groupKey: string, ruleId: string): RuleStatus {
  return ruleOf(report, groupKey, ruleId).status;
}

function groupOf(report: RuleReport, groupKey: string): RuleGroup {
  const g = report.groups.find((x) => x.key === groupKey);
  if (!g) throw new Error(`group ${groupKey} missing`);
  return g;
}

const STATUSES: RuleStatus[] = ["PASS", "FAIL", "NOT APPLICABLE", "DATA UNAVAILABLE"];

const EXPECTED_GROUP_KEYS = [
  "coffee-can",
  "financial-strength",
  "earnings-quality",
  "growth",
  "profitability",
  "cash-flow",
  "management",
  "competitive-advantage",
  "valuation",
  "margin-of-safety",
  "risk",
  "compounder",
  "sector-engine",
];

const GROUP_VERDICTS: Record<string, string[]> = {
  "coffee-can": ["SAURABH MUKHERJEA PASS", "NEAR PASS", "FAIL", "INSUFFICIENT DATA"],
  "financial-strength": ["STRONG", "ADEQUATE", "WEAK", "NOT ASSESSABLE (FINANCIAL)"],
  "earnings-quality": ["HIGH", "ACCEPTABLE", "LOW", "NOT ASSESSABLE"],
  growth: ["STRONG", "ADEQUATE", "WEAK", "NOT ASSESSABLE"],
  profitability: ["STRONG", "ADEQUATE", "WEAK", "NOT ASSESSABLE"],
  "cash-flow": ["STRONG", "ADEQUATE", "WEAK", "NOT ASSESSABLE"],
  management: ["STRONG", "ACCEPTABLE", "WEAK", "NOT ASSESSABLE"],
  "competitive-advantage": ["WIDE", "NARROW", "ERODING", "NOT ASSESSABLE"],
  valuation: ["REASONABLE", "STRETCHED", "EXPENSIVE", "NOT ASSESSABLE"],
  "margin-of-safety": ["WIDE", "ADEQUATE", "NONE", "NOT ASSESSABLE"],
  risk: ["LOW", "ELEVATED", "HIGH", "CRITICAL", "NOT ASSESSABLE"],
  compounder: ["COMPOUNDER PROFILE", "PARTIAL PROFILE", "NOT A COMPOUNDER", "INSUFFICIENT DATA"],
  "sector-engine": [
    "STRONG FOR SECTOR",
    "ADEQUATE FOR SECTOR",
    "WEAK FOR SECTOR",
    "NOT ASSESSABLE",
    "NOT ASSESSABLE (NO INSURERS IN DATASET)",
  ],
};

const BUY_SELL = /\bBUY\b|\bSELL\b/;

function allText(report: RuleReport): string[] {
  const out: string[] = [
    report.determinismNote,
    report.summary.banner,
  ];
  for (const g of report.groups) {
    out.push(g.verdict, g.verdictWhy, g.methodology, g.title);
    for (const r of g.rules) {
      out.push(r.reason, r.formula, r.actual, r.ruleName);
      out.push(...r.inputs);
    }
  }
  for (const c of report.summary.categories) out.push(c.verdict);
  return out;
}

function assertInvariants(report: RuleReport): void {

  expect(report.groups).toHaveLength(EXPECTED_GROUP_KEYS.length);
  const keys = report.groups.map((g) => g.key);
  expect(new Set(keys).size).toBe(keys.length);
  for (const k of EXPECTED_GROUP_KEYS) expect(keys).toContain(k);

  for (const g of report.groups) {

    expect(g.engine.length).toBeGreaterThan(0);
    expect(g.title.length).toBeGreaterThan(0);
    expect(g.methodology.length).toBeGreaterThan(20);
    expect(g.verdictWhy.length).toBeGreaterThan(0);
    expect(g.rules.length).toBeGreaterThan(0);

    const allowed = GROUP_VERDICTS[g.key];
    if (allowed) expect(allowed).toContain(g.verdict);

    const t = {
      passed: g.rules.filter((r) => r.status === "PASS").length,
      failed: g.rules.filter((r) => r.status === "FAIL").length,
      notApplicable: g.rules.filter((r) => r.status === "NOT APPLICABLE").length,
      dataUnavailable: g.rules.filter((r) => r.status === "DATA UNAVAILABLE").length,
    };
    expect(g.counts).toEqual(t);

    for (const r of g.rules) {

      expect(r.ruleId.length).toBeGreaterThan(0);
      expect(r.ruleName.length).toBeGreaterThan(0);
      expect(r.engine.length).toBeGreaterThan(0);
      expect(r.formula.length).toBeGreaterThan(0);
      expect(r.inputs.length).toBeGreaterThan(0);
      expect(r.threshold.length).toBeGreaterThan(0);
      expect(r.actual.length).toBeGreaterThan(0);
      expect(r.reason.length).toBeGreaterThan(0);
      expect(r.dataPeriod.length).toBeGreaterThan(0);
      expect(r.dataSource.length).toBeGreaterThan(0);
      expect(STATUSES).toContain(r.status);
      expect(BUY_SELL.test(r.reason)).toBe(false);
    }
    expect(BUY_SELL.test(g.verdict)).toBe(false);
    expect(BUY_SELL.test(g.verdictWhy)).toBe(false);
  }

  for (const txt of allText(report)) expect(BUY_SELL.test(txt)).toBe(false);

  const all = report.groups.flatMap((g) => g.rules);
  const s = report.summary;
  expect(s.totalRules).toBe(all.length);
  expect(s.passed).toBe(all.filter((r) => r.status === "PASS").length);
  expect(s.failed).toBe(all.filter((r) => r.status === "FAIL").length);
  expect(s.notApplicable).toBe(all.filter((r) => r.status === "NOT APPLICABLE").length);
  expect(s.dataUnavailable).toBe(all.filter((r) => r.status === "DATA UNAVAILABLE").length);
  expect(s.passed + s.failed + s.notApplicable + s.dataUnavailable).toBe(s.totalRules);

  expect(["SAURABH MUKHERJEA PASS", "NEAR PASS", "FAIL", "INSUFFICIENT DATA"]).toContain(s.coffeeCan);
  expect(["COMPOUNDER PROFILE", "PARTIAL PROFILE", "NOT A COMPOUNDER", "INSUFFICIENT DATA"]).toContain(s.compounderProfile);
  expect(["STRONG", "ADEQUATE", "WEAK", "NOT ASSESSABLE (FINANCIAL)"]).toContain(s.financialStrength);
  expect(["HIGH", "ACCEPTABLE", "LOW", "NOT ASSESSABLE"]).toContain(s.earningsQuality);
  expect(["STRONG", "ACCEPTABLE", "WEAK", "NOT ASSESSABLE"]).toContain(s.management);
  expect(["WIDE", "NARROW", "ERODING", "NOT ASSESSABLE"]).toContain(s.competitiveAdvantage);
  expect(["STRONG", "ADEQUATE", "WEAK", "NOT ASSESSABLE"]).toContain(s.cashFlow);
  expect(["WIDE", "ADEQUATE", "NONE", "NOT ASSESSABLE"]).toContain(s.marginOfSafety);
  expect(["LOW", "ELEVATED", "HIGH", "CRITICAL", "NOT ASSESSABLE"]).toContain(s.risk);

  expect(s.categories).toHaveLength(11);
  expect(s.categories.map((c) => c.letter)).toEqual(
    ["A", "B", "C", "D", "E", "F", "G", "H", "I", "J", "K"],
  );
  for (const c of s.categories) {
    const g = report.groups.find((x) => x.key === c.key);
    expect(g).toBeDefined();
    const testable = (g as RuleGroup).counts.passed + (g as RuleGroup).counts.failed;
    expect(c.testable).toBe(testable);
    expect(c.passed).toBe((g as RuleGroup).counts.passed);
    expect(c.failed).toBe((g as RuleGroup).counts.failed);
    expect(c.passPct).toBe(testable > 0 ? Math.round(((g as RuleGroup).counts.passed / testable) * 100) : null);
    expect(c.verdict).toBe((g as RuleGroup).verdict);
  }

  const sectorGroup = report.groups.find((g) => g.key === "sector-engine") as RuleGroup;
  expect(s.sectorEngine?.verdict).toBe(sectorGroup.verdict);
  expect(["bank", "nbfc", "insurance", "it", "consumer", "manufacturing"]).toContain(s.sectorEngine?.key ?? "");

  expect(s.banner).toContain(RULE_ENGINE_VERSION);
}

const cRows = compounder();
const cL = cRows[cRows.length - 1];
const cP = cRows[cRows.length - 2];
const MCAP = 5000;
const _PRICE = 500;

const exp = {
  pe: MCAP / num(cL.pat),
  pb: MCAP / num(cL.equity),
  cr: num(cL.currentAssets) / num(cL.currentLiabilities),
  de: num(cL.totalDebt) / num(cL.equity),
  nwc: num(cL.currentAssets) - num(cL.currentLiabilities),
  ev: MCAP + num(cL.totalDebt) - num(cL.cash),
  evEbitda: (MCAP + num(cL.totalDebt) - num(cL.cash)) / num(cL.ebitda),
  evEbit: (MCAP + num(cL.totalDebt) - num(cL.cash)) / num(cL.ebit),
  pFcf: MCAP / num(cL.fcf),
  fcfYield: (num(cL.fcf) / MCAP) * 100,
  earningsYield: (num(cL.pat) / MCAP) * 100,
  epsCagr10: localCagr(num(cRows[0].eps), num(cL.eps), 10),
  patCagr10: localCagr(num(cRows[0].pat), num(cL.pat), 10),
  revCagr10: localCagr(num(cRows[0].revenue), num(cL.revenue), 10),
  fcfCagr5: localCagr(num(cRows[5].fcf), num(cL.fcf), 5),
  roce:
    (num(cL.ebit) / ((num(cL.equity) + num(cL.totalDebt) + num(cP.equity) + num(cP.totalDebt)) / 2)) * 100,

  roic:
    (num(cL.ebit) * 0.75 /
      ((num(cL.equity) + num(cL.totalDebt) - num(cL.cash) +
        num(cP.equity) + num(cP.totalDebt) - num(cP.cash)) / 2)) * 100,
  roe: (num(cL.pat) / ((num(cL.equity) + num(cP.equity)) / 2)) * 100,
  interestCoverage: num(cL.ebit) / num(cL.interestExpense),
  payout: (num(cL.dividendPerShare) / num(cL.eps)) * 100,

  peAvg3: MCAP / ((num(cRows[cRows.length - 3].pat) + num(cRows[cRows.length - 2].pat) + num(cL.pat)) / 3),
};

const compounderBundle = buildRuleReport({
  profile: compounderProfile(),
  financials: cRows,
  sector: { pe: 40, peers: [{ name: "P1", ticker: "P1", pe: 30 }, { name: "P2", ticker: "P2", pe: 40 }, { name: "P3", ticker: "P3", pe: 60 }] },
});
const bankBundle = buildRuleReport({ profile: bankProfile(), financials: bankYears() });
const cyclicalBundle = buildRuleReport({ profile: cyclicalProfile(), financials: cyclicalYears() });
const lossBundle = buildRuleReport({ profile: profile(), financials: lossMakerYears() });
const gapperBundle = buildRuleReport({ profile: profile(), financials: gapperYears() });
const emptyBundle = buildRuleReport({ profile: profile(), financials: [] });
const nullRows = [fy(), fy(), fy()];
const nullBundle = buildRuleReport({ profile: profile(), financials: nullRows });

describe("buildRuleReport — shape, transparency & determinism", () => {
  const report = compounderBundle.report;

  test("report header: version, determinism note, serialized config", () => {
    expect(report.version).toBe(RULE_ENGINE_VERSION);
    expect(report.determinismNote).toContain("identical results");
    expect(report.determinismNote).toContain("DATA UNAVAILABLE");
    expect(report.configUsed).toEqual(DEFAULT_RULE_CONFIG as unknown as Record<string, unknown>);
  });

  test("invariants hold for a full-data company", () => {
    assertInvariants(report);
  });

  test("determinism: identical (data, config) ⇒ byte-identical report", () => {
    const again = buildRuleReport({
      profile: compounderProfile(),
      financials: cRows,
      sector: { pe: 40, peers: [{ name: "P1", ticker: "P1", pe: 30 }, { name: "P2", ticker: "P2", pe: 40 }, { name: "P3", ticker: "P3", pe: 60 }] },
    });
    expect(JSON.stringify(again.report)).toBe(JSON.stringify(report));
    expect(JSON.stringify(again.facts)).toBe(JSON.stringify(compounderBundle.facts));
  });

  test("banner states engine count and tally", () => {
    const s = report.summary;
    expect(s.banner).toContain(`${report.groups.length} engines`);
    expect(s.banner).toContain("11 A–K categories");
    expect(s.banner).toContain(`${s.passed} rules passed`);
    expect(s.banner).toContain(`${s.failed} failed`);
    expect(s.banner).toContain(`${s.dataUnavailable} data unavailable`);
  });

  test("bundle exposes the facts and coffee-can result that fed the rules", () => {
    expect(compounderBundle.facts).toEqual(
      buildRuleFacts(compounderProfile(), cRows, {
        pe: 40,
        peers: [{ name: "P1", ticker: "P1", pe: 30 }, { name: "P2", ticker: "P2", pe: 40 }, { name: "P3", ticker: "P3", pe: 60 }],
      }),
    );
    expect(compounderBundle.coffeeCan).toEqual(saurabhMukherjeaTest(compounderProfile(), cRows));
  });

  test("config overrides merge onto the versioned defaults and change outcomes", () => {
    const raised = buildRuleReport({
      profile: compounderProfile(),
      financials: cRows,
      overrides: { financialStrength: { minCurrentRatio: 5 } },
    });

    expect(statusOf(raised.report, "financial-strength", "FS-1")).toBe("FAIL");
    expect(ruleOf(raised.report, "financial-strength", "FS-1").threshold).toBe("≥ 5.00×");

    expect(ruleOf(raised.report, "financial-strength", "FS-1").thresholdValue).toBe(5);

    expect((raised.report.configUsed as unknown as { financialStrength: { minCurrentRatio: number } }).financialStrength.minCurrentRatio).toBe(5);

    const ignored = buildRuleReport({
      profile: compounderProfile(),
      financials: cRows,
      overrides: { financialStrength: { minCurrentRatio: "five" } },
    });
    expect(ruleOf(ignored.report, "financial-strength", "FS-1").thresholdValue).toBe(1.5);
  });
});

describe("buildRuleReport — quality compounder (full data)", () => {
  const report = compounderBundle.report;
  const f = compounderBundle.facts;

  test("facts carry the documented, independently recomputed numbers", () => {
    expect(approx(f.pe, exp.pe, 0.01)).toBe(true);
    expect(approx(f.pb, exp.pb, 0.01)).toBe(true);
    expect(approx(f.currentRatio, exp.cr, 0.001)).toBe(true);
    expect(approx(f.debtToEquity, exp.de, 0.001)).toBe(true);
    expect(approx(f.workingCapitalCr, exp.nwc, 0.01)).toBe(true);
    expect(approx(f.evEbitda, exp.evEbitda, 0.01)).toBe(true);
    expect(approx(f.evEbit, exp.evEbit, 0.01)).toBe(true);
    expect(approx(f.pFcf, exp.pFcf, 0.01)).toBe(true);
    expect(approx(f.fcfYieldPct, exp.fcfYield, 0.001)).toBe(true);
    expect(approx(f.earningsYieldPct, exp.earningsYield, 0.001)).toBe(true);
    expect(approx(f.epsCagr10y, exp.epsCagr10, 0.01)).toBe(true);
    expect(approx(f.patCagr10y, exp.patCagr10, 0.01)).toBe(true);
    expect(approx(f.revenueCagr10y, exp.revCagr10, 0.01)).toBe(true);
    expect(approx(f.fcfCagr5y, exp.fcfCagr5, 0.01)).toBe(true);
    expect(approx(f.rocePct, exp.roce, 0.02)).toBe(true);
    expect(approx(f.roicPct, exp.roic, 0.02)).toBe(true);
    expect(approx(f.roePct, exp.roe, 0.02)).toBe(true);
    expect(approx(f.interestCoverage, exp.interestCoverage, 0.01)).toBe(true);
    expect(f.peerMedianPe).toBe(40);
    expect(f.sectorMedianPe).toBe(40);
  });

  test("Saurabh Mukherjea group mirrors the year-by-year engine verdict", () => {
    const ccGroup = groupOf(report, "coffee-can");
    expect(ccGroup.verdict).toBe("SAURABH MUKHERJEA PASS");
    expect(report.summary.coffeeCan).toBe("SAURABH MUKHERJEA PASS");

    const yearRows = ccGroup.rules.filter((r) => r.ruleId.startsWith("CC-20"));
    expect(yearRows).toHaveLength(11);
    expect(statusOf(report, "coffee-can", "CC-2015")).toBe("DATA UNAVAILABLE");
    expect(ruleOf(report, "coffee-can", "CC-2015").reason).toContain("First year");
    expect(statusOf(report, "coffee-can", "CC-2016")).toBe("PASS");
    expect(statusOf(report, "coffee-can", "CC-2025")).toBe("PASS");

    expect(statusOf(report, "coffee-can", "CC-S1")).toBe("NOT APPLICABLE");
    expect(ruleOf(report, "coffee-can", "CC-S1").actual).toContain("10 passed");
    expect(ruleOf(report, "coffee-can", "CC-S2").reason).toContain("never allows");
  });

  test("valuation group: every lens prices this compounder expensively", () => {
    const v = groupOf(report, "valuation");
    expect(v.verdict).toBe("EXPENSIVE");
    expect(approx(ruleOf(report, "valuation", "V-1").actualValue, exp.pe, 0.01)).toBe(true);

    expect(statusOf(report, "valuation", "V-2")).toBe("DATA UNAVAILABLE");
    expect(ruleOf(report, "valuation", "V-2").reason).toContain("fabricated");

    const v4 = ruleOf(report, "valuation", "V-4");
    expect(v4.status).toBe("FAIL");
    expect(approx(v4.actualValue, ((exp.pe - 40) / 40) * 100, 0.1)).toBe(true);
    expect(approx(ruleOf(report, "valuation", "V-6").actualValue, exp.evEbitda, 0.01)).toBe(true);
    expect(approx(ruleOf(report, "valuation", "V-9").actualValue, exp.fcfYield, 0.001)).toBe(true);
    expect(approx(ruleOf(report, "valuation", "V-10").actualValue, exp.earningsYield, 0.001)).toBe(true);
  });

  test("strong groups verdicts for the clean compounder", () => {
    expect(groupOf(report, "financial-strength").verdict).toBe("STRONG");
    expect(groupOf(report, "earnings-quality").verdict).toBe("HIGH");
    expect(groupOf(report, "growth").verdict).toBe("STRONG");
    expect(groupOf(report, "cash-flow").verdict).toBe("STRONG");
    expect(groupOf(report, "management").verdict).toBe("STRONG");
    expect(groupOf(report, "competitive-advantage").verdict).toBe("WIDE");
    expect(groupOf(report, "compounder").verdict).toBe("COMPOUNDER PROFILE");
    expect(report.summary.compounderProfile).toBe("COMPOUNDER PROFILE");
    expect(groupOf(report, "risk").verdict).toBe("LOW");

    expect(report.summary.sectorEngine?.key).toBe("it");
    expect(report.summary.sectorEngine?.title).toBe("Information Technology");
  });

  test("margin-of-safety rules read the valuation pipeline's MoS facts", () => {
    const withMos = buildRuleReport({
      profile: compounderProfile(),
      financials: cRows,
      mos: { mosBasePct: 25, mosConservativePct: 10, mosRefused: false },
    });
    expect(statusOf(withMos.report, "margin-of-safety", "MS-1")).toBe("PASS");
    expect(statusOf(withMos.report, "margin-of-safety", "MS-2")).toBe("PASS");

    const refused = buildRuleReport({
      profile: compounderProfile(),
      financials: cRows,
      mos: { mosBasePct: null, mosConservativePct: null, mosRefused: true },
    });
    expect(statusOf(refused.report, "margin-of-safety", "MS-1")).toBe("DATA UNAVAILABLE");
    expect(statusOf(refused.report, "margin-of-safety", "MS-2")).toBe("DATA UNAVAILABLE");
    expect(ruleOf(refused.report, "margin-of-safety", "MS-1").inputs[0]).toContain("REFUSED");

    expect(statusOf(report, "margin-of-safety", "MS-1")).toBe("DATA UNAVAILABLE");

    const ms3 = ruleOf(report, "margin-of-safety", "MS-3");
    expect(ms3.status).toBe("FAIL");
    expect(ms3.thresholdValue).toBe(1.5 * 7.1);
    expect(approx(ms3.actualValue, exp.earningsYield, 0.01)).toBe(true);
  });
});

describe("buildRuleReport — bank (financial company adjustments)", () => {
  const report = bankBundle.report;
  const bRows = bankYears();
  const bL = bRows[bRows.length - 1];
  const bP = bRows[bRows.length - 2];
  const BPE = 3000 / num(bL.pat);
  const _BPB = 3000 / num(bL.equity);
  const BROE = (num(bL.pat) / ((num(bL.equity) + num(bP.equity)) / 2)) * 100;

  test("invariants hold for a lender too", () => {
    assertInvariants(report);
  });

  test("exactly one sector engine runs — the Banks engine", () => {
    expect(report.summary.sectorEngine?.key).toBe("bank");
    expect(report.summary.sectorEngine?.title).toBe("Banks");
    const sector = groupOf(report, "sector-engine");
    expect(sector.engine).toBe("Sector Engine — Banks");
    expect(sector.rules.map((r) => r.ruleId)).toEqual(
      ["BK-1", "BK-2", "BK-3", "BK-4", "BK-5", "BK-6", "BK-7", "BK-8", "BK-9", "BK-10", "BK-11", "BK-12"],
    );
  });

  test("all 12 bank rules PASS for the 18% ROE fixture (computed independently)", () => {
    const sector = groupOf(report, "sector-engine");
    for (const r of sector.rules) expect(r.status).toBe("PASS");
    expect(approx(ruleOf(report, "sector-engine", "BK-1").actualValue, num(bL.pat) / num(bL.totalAssets) * 100, 0.001)).toBe(true);
    expect(approx(ruleOf(report, "sector-engine", "BK-2").actualValue, BROE, 0.01)).toBe(true);
    expect(ruleOf(report, "sector-engine", "BK-3").actualValue).toBe(4.2);
    expect(ruleOf(report, "sector-engine", "BK-7").actualValue).toBe(16);
    expect(ruleOf(report, "sector-engine", "BK-10").actualValue).toBe(45);
    expect(ruleOf(report, "sector-engine", "BK-12").actualValue).toBe(0);
    expect(sector.verdict).toBe("STRONG FOR SECTOR");
  });

  test("industrial-only metrics are NOT APPLICABLE, with the reason stated", () => {
    const industrialOnly = [
      ["financial-strength", "FS-1"], ["financial-strength", "FS-2"], ["financial-strength", "FS-3"],
      ["financial-strength", "FS-4"], ["financial-strength", "FS-5"], ["financial-strength", "FS-6"],
      ["financial-strength", "FS-7"],
      ["earnings-quality", "EQ-2"], ["earnings-quality", "EQ-4"], ["earnings-quality", "EQ-6"],
      ["valuation", "V-6"], ["valuation", "V-7"], ["valuation", "V-8"], ["valuation", "V-9"],
      ["cash-flow", "CF-1"], ["cash-flow", "CF-2"], ["cash-flow", "CF-3"], ["cash-flow", "CF-5"], ["cash-flow", "CF-6"],
      ["compounder", "CP-2c"], ["compounder", "CP-4a"], ["compounder", "CP-4b"], ["compounder", "CP-5a"], ["compounder", "CP-6a"],
      ["management", "MG-8"],
      ["risk", "RS-2"], ["risk", "RS-4"], ["risk", "RS-5"], ["risk", "RS-6"], ["risk", "RS-10"],
      ["profitability", "PR-3"], ["profitability", "PR-5"], ["profitability", "PR-6"], ["profitability", "PR-7"], ["profitability", "PR-9"],
      ["competitive-advantage", "CA-4"], ["competitive-advantage", "CA-5"],
    ] as const;
    for (const [g, id] of industrialOnly) {
      const r = ruleOf(report, g, id);
      expect(r.status).toBe("NOT APPLICABLE");
      expect(r.reason.length).toBeGreaterThan(20);
    }

    expect(ruleOf(report, "financial-strength", "FS-4").reason).toContain("lenders");
    expect(ruleOf(report, "valuation", "V-6").reason).toContain("lenders");
  });

  test("financial-strength and cash-flow abstain as documented for lenders", () => {
    expect(groupOf(report, "financial-strength").verdict).toBe("NOT ASSESSABLE (FINANCIAL)");
    expect(report.summary.financialStrength).toBe("NOT ASSESSABLE (FINANCIAL)");
    expect(groupOf(report, "cash-flow").verdict).toBe("NOT ASSESSABLE");
    expect(report.summary.cashFlow).toBe("NOT ASSESSABLE");
  });

  test("FIX-A-1: PR-4 judges the bank at the lender ROA floor — Profitability reaches STRONG", () => {

    const pr4 = ruleOf(report, "profitability", "PR-4");
    expect(pr4.status).toBe("PASS");
    expect(approx(pr4.actualValue, (num(bL.pat) / num(bL.totalAssets)) * 100, 0.001)).toBe(true);
    expect(pr4.threshold).toBe("≥ 1.0%");
    expect(pr4.formula).toContain("lender lens");

    const prof = groupOf(report, "profitability");
    expect(prof.counts).toEqual({ passed: 4, failed: 0, notApplicable: 5, dataUnavailable: 0 });
    expect(prof.verdict).toBe("STRONG");
    expect(report.summary.categories.find((x) => x.key === "profitability")?.passPct).toBe(100);
  });

  test("general engines that DO apply to banks still run (ROE lens)", () => {

    expect(approx(ruleOf(report, "profitability", "PR-1").actualValue, BROE, 0.01)).toBe(true);
    expect(statusOf(report, "profitability", "PR-1")).toBe("PASS");
  });

  test("bank facts: EBITDA and FCF-based valuation facts are null, ROE is the lens", () => {
    const f = bankBundle.facts;
    expect(f.financial).toBe(true);
    expect(f.evEbitda).toBeNull();
    expect(f.pFcf).toBeNull();
    expect(f.fcfYieldPct).toBeNull();
    expect(approx(f.roePct, BROE, 0.01)).toBe(true);
    expect(approx(f.roaPct, (num(bL.pat) / num(bL.totalAssets)) * 100, 0.001)).toBe(true);
    expect(approx(f.pe, BPE, 0.01)).toBe(true);
  });

  test("an empty bank record refuses rather than guessing bank metrics", () => {
    const emptyBank = buildRuleReport({ profile: bankProfile(), financials: [] });
    expect(emptyBank.report.summary.sectorEngine?.key).toBe("bank");
    const sector = groupOf(emptyBank.report, "sector-engine");
    for (const r of sector.rules) expect(r.status).toBe("DATA UNAVAILABLE");
    expect(sector.verdict).toBe("NOT ASSESSABLE");
  });
});

describe("buildRuleReport — perennial loss-maker", () => {
  const report = lossBundle.report;

  test("invariants hold on a loss-making record", () => {
    assertInvariants(report);
  });

  test("risk engine fires and compounder profile is withdrawn", () => {
    expect(["ELEVATED", "HIGH", "CRITICAL"]).toContain(groupOf(report, "risk").verdict);
    expect(groupOf(report, "compounder").verdict).toBe("NOT A COMPOUNDER");
    expect(groupOf(report, "management").verdict).toBe("WEAK");
    expect(groupOf(report, "growth").verdict).toBe("WEAK");
    expect(groupOf(report, "coffee-can").verdict).toBe("FAIL");
  });

  test("the 40% promoter pledge is surfaced as a governance risk, with evidence", () => {
    const rs7 = ruleOf(report, "risk", "RS-7");
    expect(rs7.status).toBe("FAIL");
    expect(rs7.actualValue).toBe(40);
    expect(rs7.reason).toContain("stress");
    const mg2 = ruleOf(report, "management", "MG-2");
    expect(mg2.status).toBe("FAIL");
    expect(mg2.actualValue).toBe(40);
  });
});

describe("buildRuleReport — cyclical (alternating +25%/+5% growth)", () => {
  const report = cyclicalBundle.report;

  test("invariants hold on a cyclical record", () => {
    assertInvariants(report);
  });

  test("Saurabh Mukherjea FAILs: 7 of 10 testable years miss a hurdle", () => {
    const cc = cyclicalBundle.coffeeCan;
    expect(cc.status).toBe("FAIL");
    expect(groupOf(report, "coffee-can").verdict).toBe("FAIL");
    expect(cc.yearsFailed).toBe(7);
    expect(cc.yearsPassed).toBe(3);

    const y2019 = ruleOf(report, "coffee-can", "CC-2019");
    expect(y2019.status).toBe("FAIL");
    expect(y2019.reason).toContain("below the 10% bar");
    const y2016 = ruleOf(report, "coffee-can", "CC-2016");
    expect(y2016.status).toBe("FAIL");
    expect(y2016.reason).toContain("below the 15% bar");
  });

  test("growth-consistency counts POSITIVE years (5% growth is still growth; the Saurabh Mukherjea bar is separate)", () => {
    const gr6 = ruleOf(report, "growth", "GR-6");
    expect(approx(gr6.actualValue, 100, 0.01)).toBe(true);
    expect(gr6.status).toBe("PASS");

    expect(statusOf(report, "growth", "GR-2")).toBe("FAIL");
    expect(groupOf(report, "growth").verdict).toBe("WEAK");
  });

  test("manufacturing sector engine judges the steel company", () => {
    expect(report.summary.sectorEngine?.key).toBe("manufacturing");
    expect(report.summary.sectorEngine?.title).toBe("Manufacturing & Asset-Based");
  });
});

describe("buildRuleReport — gapper (scattered null fields)", () => {
  const report = gapperBundle.report;
  const f = gapperBundle.facts;

  test("invariants hold on a gappy record", () => {
    assertInvariants(report);
  });

  test("sparse CAGRs are refused, not extrapolated", () => {

    expect(f.revenueCagr10y).toBeNull();
    expect(f.epsCagr10y).toBeNull();
    expect(f.patCagr10y).toBeNull();
    expect(f.ebitdaCagr5y).toBeNull();
    expect(statusOf(report, "growth", "GR-1")).toBe("DATA UNAVAILABLE");
    expect(statusOf(report, "growth", "GR-3")).toBe("DATA UNAVAILABLE");
  });

  test("computable facts still compute from the available years", () => {
    expect(approx(f.pe, 5000 / 14, 0.01)).toBe(true);
    expect(approx(f.debtToEquity, 16 / 80, 0.001)).toBe(true);

    expect(approx(f.revenueGrowthConsistencyPct, 100, 0.01)).toBe(true);
    expect(statusOf(report, "growth", "GR-6")).toBe("PASS");

    expect(approx(f.cfoPatAvg5y, (11 / 12 + 13 / 14) / 2, 0.001)).toBe(true);
    expect(statusOf(report, "earnings-quality", "EQ-1")).toBe("PASS");
  });

  test("structural nulls produce DATA UNAVAILABLE rules, never zeros", () => {

    expect(f.currentRatio).toBeNull();
    expect(statusOf(report, "financial-strength", "FS-1")).toBe("DATA UNAVAILABLE");
    expect(ruleOf(report, "financial-strength", "FS-1").actual).toBe("Data unavailable");

    expect(groupOf(report, "financial-strength").verdict).toBe("NOT ASSESSABLE (FINANCIAL)");
  });

  test("Saurabh Mukherjea reads INSUFFICIENT DATA (4 testable years < 5 minimum)", () => {
    expect(gapperBundle.coffeeCan.status).toBe("INSUFFICIENT DATA");
    expect(groupOf(report, "coffee-can").verdict).toBe("INSUFFICIENT DATA");
    expect(ruleOf(report, "coffee-can", "CC-S1").reason).toContain("INSUFFICIENT DATA");
  });
});

describe("buildRuleReport — empty & all-null records", () => {
  test("zero rows: the full pipeline still produces a complete, honest report", () => {
    const report = emptyBundle.report;
    expect(report.groups).toHaveLength(13);
    assertInvariants(report);
    expect(emptyBundle.facts.yearsCount).toBe(0);
    expect(emptyBundle.facts.latest).toBeNull();
    expect(report.summary.coffeeCan).toBe("INSUFFICIENT DATA");
    expect(groupOf(report, "coffee-can").verdict).toBe("INSUFFICIENT DATA");

    expect(statusOf(report, "management", "MG-4")).toBe("FAIL");
    expect(ruleOf(report, "management", "MG-4").actualValue).toBe(0);

    const du = report.groups.flatMap((g) => g.rules).filter((r) => r.status === "DATA UNAVAILABLE").length;
    expect(du).toBeGreaterThan(80);
  });

  test("three all-null FY rows: no crash, honest gaps", () => {
    const report = nullBundle.report;
    expect(report.groups).toHaveLength(13);
    assertInvariants(report);
    expect(nullBundle.facts.yearsCount).toBe(3);
    expect(nullBundle.facts.pe).toBeNull();
    expect(groupOf(report, "valuation").verdict).toBe("NOT ASSESSABLE");

    expect(statusOf(report, "cash-flow", "CF-1")).toBe("NOT APPLICABLE");
    expect(ruleOf(report, "cash-flow", "CF-1").reason).toContain("never disclosed");
    expect(ruleOf(report, "cash-flow", "CF-1").actual).toBe("—");
  });
});
