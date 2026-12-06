import { describe, expect, test } from "bun:test";
import {
  classifyLynchCategory,
  peterLynchRules,
  softBandedScore,
  type InvestorPrinciple,
  type InvestorRuleCheck,
  type LynchCtx,
} from "../../src/lib/engine/peter-lynch";
import type { RuleFacts } from "../../src/lib/engine/rules/facts";
import { LYNCH_CANON } from "../../src/lib/engine/masters-canon";
import { LYNCH_BOOKS_CANON } from "../../src/lib/engine/lt-books-canon";
import { fy, makeFacts } from "./fixtures";

const CHECK_IDS = [
  "98", "100", "102", "105", "115", "122", "123", "130",
  "156", "157", "158", "159", "161", "166", "167", "168",
  "170", "171", "172", "173", "174", "176", "177", "178",
  "179", "181", "183", "215", "218", "220",
  "240", "241", "242", "243",
];

const CANON_LT_IDS = LYNCH_CANON.filter((p) => p.category === "LT").map((p) => p.id);
const BOOKS_LT_IDS = LYNCH_BOOKS_CANON.map((p) => p.id);

function check(facts: RuleFacts, id: string, ctx?: LynchCtx): InvestorRuleCheck {
  const found = peterLynchRules(facts, ctx).checks.find((c) => c.id === id);
  if (!found) throw new Error(`engine did not emit ${id}`);
  return found;
}

function principle(id: string): InvestorPrinciple {
  const found = peterLynchRules(makeFacts()).principles.find((p) => p.id === id);
  if (!found) throw new Error(`engine did not emit principle ${id}`);
  return found;
}

const cyclicalFacts = makeFacts({
  marginSeriesPct: { gross: [], ebitda: [], net: [12, 4, 12, 4], fcf: [] },
  netMarginPct: 4, epsCagr10y: 2, revenueCagr10y: 3,
});

const turnaroundFacts = makeFacts({
  marginSeriesPct: { gross: [], ebitda: [], net: [-2, -1, 8], fcf: [] },
  netMarginPct: 8, epsCagr10y: 4, revenueCagr10y: 4,
});

const assetPlayFacts = makeFacts({ priceToTangibleBook: 0.7, revenueCagr10y: 6, epsCagr10y: 3 });

const richFacts = makeFacts({
  epsCagr10y: 20, pe: 10, earningsYieldPct: 5, dividendPayoutLatestPct: 60,
  netDebtCr: -100, debtToEquity: 0.3, workingCapitalCr: 120,
  dividendPayoutAvgPct: 50, dividendRaiseStreakYears: 6, profitableYearsPct: 100,
  priceToTangibleBook: 0.9, revenueCagr10y: 12, dividendYearsPaid: 11, dividendYearsTotal: 11,
  pCfo: 8, inventoryGrowthExcessPp: -2, netMarginPct: 12, netMarginAvg10y: 12,
  sharesCagr10y: 0.4, clientTopPct: 20, fcfMarginPct: 8, grossMarginTrendPp: 1,
  peVs5yPct: -5, sectorMedianPe: 12, promoterHoldingFirst: 50, promoterHoldingLatest: 52,
  price: 100, marketCapCr: 5000,
  latest: fy({ fiscalYear: "FY2025", year: 2025, goodwill: 5, totalAssets: 200, shares: 10, eps: 2 }),
});
const richCtx: LynchCtx = { institutionalSharePct: 8 };

describe("classifyLynchCategory — the doc's own category boundaries", () => {
  test("the doc's own bands: 2–4 slow grower · 10–12 stalwart · 20–25 fast grower", () => {
    expect(classifyLynchCategory(makeFacts({ epsCagr10y: 2 }))).toBe("SLOW GROWER (2–4% growth)");
    expect(classifyLynchCategory(makeFacts({ epsCagr10y: 4 }))).toBe("SLOW GROWER (2–4% growth)");
    expect(classifyLynchCategory(makeFacts({ epsCagr10y: 10 }))).toBe("STALWART (10–12% growth)");
    expect(classifyLynchCategory(makeFacts({ epsCagr10y: 12 }))).toBe("STALWART (10–12% growth)");
    expect(classifyLynchCategory(makeFacts({ epsCagr10y: 20 }))).toBe("FAST GROWER (20–25% growth)");
    expect(classifyLynchCategory(makeFacts({ epsCagr10y: 25 }))).toBe("FAST GROWER (20–25% growth)");
  });

  test("the unspecified inter-band gaps partition at the band midpoints: 7 and 16", () => {
    expect(classifyLynchCategory(makeFacts({ epsCagr10y: 6.9 }))).toBe("SLOW GROWER (2–4% growth)");
    expect(classifyLynchCategory(makeFacts({ epsCagr10y: 7 }))).toBe("STALWART (10–12% growth)");
    expect(classifyLynchCategory(makeFacts({ epsCagr10y: 15.9 }))).toBe("STALWART (10–12% growth)");
    expect(classifyLynchCategory(makeFacts({ epsCagr10y: 16 }))).toBe("FAST GROWER (20–25% growth)");
  });

  test("no growth record → UNCLASSIFIED, never guessed", () => {
    expect(classifyLynchCategory(makeFacts())).toBe("UNCLASSIFIED (insufficient growth data)");
  });

  test("falls back through 5Y, then 3Y, then the revenue record when the longer EPS series is missing", () => {
    expect(classifyLynchCategory(makeFacts({ epsCagr5y: 17 }))).toBe("FAST GROWER (20–25% growth)");
    expect(classifyLynchCategory(makeFacts({ epsCagr3y: 4 }))).toBe("SLOW GROWER (2–4% growth)");
    expect(classifyLynchCategory(makeFacts({ revenueCagr10y: 5 }))).toBe("SLOW GROWER (2–4% growth)");
    expect(classifyLynchCategory(makeFacts({ revenueCagr5y: 18 }))).toBe("FAST GROWER (20–25% growth)");
  });

  test("2+ loss years on a ≥ 3-year record ⇒ CYCLICAL; a 2-year record is too short to trigger", () => {
    expect(classifyLynchCategory(makeFacts({ epsCagr10y: 11, lossYears: 2, yearsCount: 3 }))).toBe("CYCLICAL (oscillating earnings)");
    expect(classifyLynchCategory(makeFacts({ epsCagr10y: 11, lossYears: 2, yearsCount: 2 }))).toBe("STALWART (10–12% growth)");
  });

  test("EPS-decline distress leg: a 2-year streak with depth below 0.8 ⇒ CYCLICAL; depth 0.8 does not fire", () => {
    expect(classifyLynchCategory(makeFacts({ epsCagr10y: 11, epsDeclineStreakYears: 2, epsDepthRatio: 0.79 }))).toBe("CYCLICAL (oscillating earnings)");
    expect(classifyLynchCategory(makeFacts({ epsCagr10y: 11, epsDeclineStreakYears: 2, epsDepthRatio: 0.8 }))).toBe("STALWART (10–12% growth)");
  });

  test("cyclical signature — high/low margin alternation on stable sales ⇒ CYCLICAL, not TURNAROUND", () => {
    expect(classifyLynchCategory(cyclicalFacts)).toBe("CYCLICAL (oscillating earnings)");
    expect(classifyLynchCategory(cyclicalFacts)).not.toBe("TURNAROUND (recent recovery to solid profit)");
  });

  test("turnaround signature — −2% → +8% net-margin recovery ⇒ TURNAROUND (not CYCLICAL)", () => {
    expect(classifyLynchCategory(turnaroundFacts)).toBe("TURNAROUND (recent recovery to solid profit)");
    expect(classifyLynchCategory(turnaroundFacts)).not.toBe("CYCLICAL (oscillating earnings)");
  });

  test("recovery trumps oscillation — both signatures match ⇒ TURNAROUND", () => {
    const both = makeFacts({
      marginSeriesPct: { gross: [], ebitda: [], net: [3, -2, -1, 8], fcf: [] },
      netMarginPct: 8, revenueCagr10y: 4, lossYears: 2, yearsCount: 4, epsDeclineStreakYears: 0,
    });
    expect(classifyLynchCategory(both)).toBe("TURNAROUND (recent recovery to solid profit)");
  });

  test("asset play — below tangible book with < 10% revenue growth; 10 exactly, above book, or distress fall through", () => {
    expect(classifyLynchCategory(assetPlayFacts)).toBe("ASSET PLAY (price below tangible book, slow growth)");
    expect(classifyLynchCategory(makeFacts({ priceToTangibleBook: 0.7, revenueCagr10y: 10, epsCagr10y: 3 }))).toBe("SLOW GROWER (2–4% growth)");
    expect(classifyLynchCategory(makeFacts({ priceToTangibleBook: 1.0, revenueCagr10y: 6, epsCagr10y: 3 }))).toBe("SLOW GROWER (2–4% growth)");
    expect(classifyLynchCategory(makeFacts({ priceToTangibleBook: 0.7, revenueCagr10y: 6, epsCagr10y: 3, lossYears: 2, yearsCount: 3 }))).toBe("CYCLICAL (oscillating earnings)");
  });

  test("the six category strings carry the doc's own growth-rate boundaries", () => {
    expect("SLOW GROWER (2–4% growth)").toContain("2–4");
    expect("STALWART (10–12% growth)").toContain("10–12");
    expect("FAST GROWER (20–25% growth)").toContain("20–25");
  });
});

describe("structure — the 193-item Long-term JSON slice inventory", () => {
  test("34 JSON-scored checks in engine order, unique ids, cite mirrors the id (plain-integer ids, never prefixed)", () => {
    const r = peterLynchRules(makeFacts());
    expect(r.investor).toBe("Peter Lynch");
    expect(r.checks.map((c) => c.id)).toEqual(CHECK_IDS);
    expect(new Set(r.checks.map((c) => c.id)).size).toBe(34);
    for (const c of r.checks) {
      expect(c.cite).toBe(c.id);
      expect(/^\d+$/.test(c.id)).toBe(true);
    }
  });

  test("203 canon principles (159 legacy + 44 two-book merge); checks + principles = the complete 237-item two-source Long-term canon, every id unique", () => {
    const r = peterLynchRules(makeFacts());
    expect(r.principles).toHaveLength(203);
    expect(r.checks.length + r.principles.length).toBe(237);
    const all = [...r.checks.map((c) => c.id), ...r.principles.map((p) => p.id)];
    expect(new Set(all).size).toBe(237);
  });

  test("the invariant: checks + principles = 237 AND every id unique AND every legacy canon LT id (60..253 minus the removed 92) AND every books item appears exactly once", () => {
    const r = peterLynchRules(makeFacts());
    expect(r.checks.length + r.principles.length).toBe(237);
    const all = [...r.checks.map((c) => c.id), ...r.principles.map((p) => p.id)];
    expect(new Set(all).size).toBe(237);
    expect(CANON_LT_IDS).toHaveLength(193);
    expect(BOOKS_LT_IDS).toHaveLength(44);
    for (const id of [...CANON_LT_IDS, ...BOOKS_LT_IDS]) {
      expect(all.filter((x) => x === id)).toHaveLength(1);
    }
  });

  test("every Long-term JSON item appears EXACTLY ONCE — the verbatim 60..253 inventory plus the 44 PLB books items, nothing extra", () => {
    const r = peterLynchRules(makeFacts());
    const all = [...r.checks.map((c) => c.id), ...r.principles.map((p) => p.id)];
    const numeric = all.filter((x) => /^\d+$/.test(x)).sort((a, b) => Number(a) - Number(b));
    expect(numeric).toEqual([...CANON_LT_IDS].sort((a, b) => Number(a) - Number(b)));
    const books = all.filter((x) => x.startsWith("PLB-"));
    expect(books).toHaveLength(44);
    expect(new Set(books).size).toBe(44);
  });

  test("principles are emitted in source order (the legacy Long-term slice minus the measured ids, then the two-book merge in file order)", () => {
    const ids = peterLynchRules(makeFacts()).principles.map((p) => p.id);
    const expectedLegacy = CANON_LT_IDS.filter((id) => !CHECK_IDS.includes(id));
    expect(ids.slice(0, expectedLegacy.length)).toEqual(expectedLegacy);
    expect(ids.slice(expectedLegacy.length)).toEqual(BOOKS_LT_IDS);
  });

  test("every principle carries its source line (legacy AI_Structured or the two-book merge) and real canon text", () => {
    for (const p of peterLynchRules(makeFacts()).principles) {
      if (p.id.startsWith("PLB-")) {
        expect(p.source.startsWith("Peter Lynch LONG TERM INVEST AI.json")).toBe(true);
        expect(p.source).toContain("crosscheck 2026-12-06: added-new");
      } else {
        expect(p.source.startsWith("Peter Lynch AI_Structured.json — Long-term investing [")).toBe(true);
      }
      expect(p.text.length).toBeGreaterThan(40);
    }
  });

  test("every check carries a non-empty name, actual, threshold and note", () => {
    for (const c of peterLynchRules(makeFacts()).checks) {
      expect(c.name.length).toBeGreaterThan(10);
      expect(c.actual.length).toBeGreaterThan(5);
      expect(c.threshold.length).toBeGreaterThan(20);
      expect(c.note.length).toBeGreaterThan(40);
    }
  });

  test("deterministic: two runs are deep-equal (checks, principles, score, verdict)", () => {
    const a = peterLynchRules(richFacts, richCtx);
    const b = peterLynchRules(richFacts, richCtx);
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
    const c = peterLynchRules(makeFacts());
    expect(JSON.stringify(c)).toBe(JSON.stringify(peterLynchRules(makeFacts())));
  });
});

describe("the famous formulas — 158 fair-value P/E and 159 composite", () => {
  test("158: P/E ≤ growth passes AT the line (12 vs 12) and fails just above (12.5 vs 12)", () => {
    const pass = check(makeFacts({ pe: 12, epsCagr10y: 12 }), "158");
    expect(pass.pass).toBe(true);
    expect(pass.actual).toBe("P/E 12.0× vs growth 12.0%/yr → P/E ÷ growth 1.00 (at the growth rate — fairly priced)");
    const fail = check(makeFacts({ pe: 12.5, epsCagr10y: 12 }), "158");
    expect(fail.pass).toBe(false);
    expect(fail.actual).toBe("P/E 12.5× vs growth 12.0%/yr → P/E ÷ growth 1.04 (above the growth rate — unattractive)");
  });

  test("158 tier wording: half the growth rate is very positive, twice is very negative", () => {
    expect(check(makeFacts({ pe: 6, epsCagr10y: 12 }), "158").actual).toContain("P/E ÷ growth 0.50 (half the growth rate — very positive)");
    expect(check(makeFacts({ pe: 24, epsCagr10y: 12 }), "158").actual).toContain("P/E ÷ growth 2.00 (twice the growth rate — very negative");
  });

  test("158 abstains without a P/E or a positive growth rate", () => {
    expect(check(makeFacts({ pe: 12 }), "158").pass).toBeNull();
    expect(check(makeFacts({ pe: 12, epsCagr10y: 0 }), "158").pass).toBeNull();
    expect(check(makeFacts({ pe: 12 }), "158").actual).toContain("DATA GAP");
  });

  test("159: (15 + 3) ÷ 9 = 2.00 passes AT the line — the 3.0 yield leg is payout 60% × earnings yield 5%", () => {
    const pass = check(makeFacts({ pe: 9, epsCagr10y: 15, dividendPayoutLatestPct: 60, earningsYieldPct: 5 }), "159");
    expect(pass.pass).toBe(true);
    expect(pass.actual).toBe("(15.0 + 3.00) ÷ 9.0 = 2.00 — 2 or better — what you're really looking for");
  });

  test("159: the same composite at P/E 9.5 = 1.89 fails", () => {
    const fail = check(makeFacts({ pe: 9.5, epsCagr10y: 15, dividendPayoutLatestPct: 60, earningsYieldPct: 5 }), "159");
    expect(fail.pass).toBe(false);
    expect(fail.actual).toBe("(15.0 + 3.00) ÷ 9.5 = 1.89 — 1.5 — okay");
  });

  test("159 doc worked examples: (12 + 3) ÷ 10 = 1.5 okay; 15% growth + 3% dividend at P/E 6 = a fabulous 3", () => {
    expect(check(makeFacts({ pe: 10, epsCagr10y: 12, dividendPayoutLatestPct: 30, earningsYieldPct: 10 }), "159").actual)
      .toBe("(12.0 + 3.00) ÷ 10.0 = 1.50 — 1.5 — okay");
    expect(check(makeFacts({ pe: 6, epsCagr10y: 15, dividendPayoutLatestPct: 60, earningsYieldPct: 5 }), "159").actual)
      .toBe("(15.0 + 3.00) ÷ 6.0 = 3.00 — a fabulous 3");
  });

  test("159 abstains when the payout or earnings-yield inputs are missing", () => {
    const gap = check(makeFacts({ pe: 9, epsCagr10y: 15 }), "159");
    expect(gap.pass).toBeNull();
    expect(gap.actual).toContain("DATA GAP — P/E, growth or payout/yield inputs unavailable");
  });

  test("the doc's formula arithmetic pins exactly (the quick-reference appendix numbers)", () => {
    expect((12 + 3) / 10).toBeCloseTo(1.5, 10);
    expect((15 + 3) / 6).toBeCloseTo(3, 10);
    expect(Math.pow(1.2, 10)).toBeCloseTo(6.19, 2);
    expect(6.19 * 20).toBeCloseTo(123.8, 6);
    expect(6.19 * 15).toBeCloseTo(92.85, 6);
    expect(Math.pow(1.25, 10)).toBeCloseTo(9.31, 2);
    expect(9.31 * 15).toBeCloseTo(139.65, 6);
    expect(72 / 25).toBeLessThan(3);
    expect(72 / 15).toBeLessThan(5);
    expect(100e9 / 40).toBeCloseTo(2.5e9, 6);
    expect(Math.pow(1.3, 6)).toBeGreaterThan(4);
    expect(Math.pow(1.25, 6)).toBeCloseTo(3.81, 1);
  });
});

describe("valuation checks — doc boundaries and category norms", () => {
  test("98/156 are informational: classified and positive-P/E records measure as pass; losses abstain", () => {
    const lt35 = check(makeFacts({ epsCagr10y: 11 }), "98");
    expect(lt35.pass).toBe(true);
    expect(lt35.actual).toContain("Classified STALWART (10–12% growth) (EPS growth 11.0%/yr)");
    expect(check(makeFacts({ revenueCagr10y: 5 }), "98").actual).toContain("(growth read from the revenue record)");
    expect(check(makeFacts(), "98").pass).toBeNull();
    expect(check(makeFacts(), "98").actual).toContain("DATA GAP — no growth history");

    const lt84 = check(makeFacts({ pe: 10 }), "156");
    expect(lt84.pass).toBe(true);
    expect(lt84.actual).toContain("P/E 10.0× — 10.0 years to earn back the price at constant earnings");
    expect(check(makeFacts({ pe: -5 }), "156").pass).toBeNull();
    expect(check(makeFacts({ pe: -5 }), "156").actual).toContain("DATA GAP — no positive earnings");
  });

  test("157 category band tops are inclusive: 9 slow-grower · 14 stalwart · 20 fast-grower (doc ranges)", () => {
    expect(check(makeFacts({ epsCagr10y: 3, pe: 9 }), "157").pass).toBe(true);
    expect(check(makeFacts({ epsCagr10y: 3, pe: 9.1 }), "157").pass).toBe(false);
    expect(check(makeFacts({ epsCagr10y: 3, pe: 9 }), "157").actual).toContain("utility/slow-grower norm 7–9×");
    expect(check(makeFacts({ epsCagr10y: 11, pe: 14 }), "157").pass).toBe(true);
    expect(check(makeFacts({ epsCagr10y: 11, pe: 14.1 }), "157").pass).toBe(false);
    expect(check(makeFacts({ epsCagr10y: 11, pe: 14 }), "157").actual).toContain("stalwart norm 10–14×");
    expect(check(makeFacts({ epsCagr10y: 16, pe: 20 }), "157").pass).toBe(true);
    expect(check(makeFacts({ epsCagr10y: 16, pe: 20.1 }), "157").pass).toBe(false);
    expect(check(makeFacts({ epsCagr10y: 16, pe: 20 }), "157").actual).toContain("fast-grower norm 14–20×");
  });

  test("157 abstains for the pattern categories — 'cyclicals vacillate in between'", () => {
    const cyc = check(makeFacts({ ...cyclicalFacts, pe: 15 }), "157");
    expect(cyc.pass).toBeNull();
    expect(cyc.actual).toContain("N/A — classified CYCLICAL (oscillating earnings)");
    expect(check(makeFacts({ ...turnaroundFacts, pe: 15 }), "157").pass).toBeNull();
    expect(check(makeFacts({ ...assetPlayFacts, pe: 15 }), "157").pass).toBeNull();
  });

  test("161 growth ceiling: 25 passes AT the line, 25.1 fails; 20–25 is the favorite band", () => {
    expect(check(makeFacts({ epsCagr10y: 25 }), "161").pass).toBe(true);
    expect(check(makeFacts({ epsCagr10y: 25.1 }), "161").pass).toBe(false);
    expect(check(makeFacts({ epsCagr10y: 22 }), "161").actual).toContain("inside the doc's 20–25% favorite range");
    expect(check(makeFacts({ epsCagr10y: 60 }), "161").actual).toContain("50–100% suspicious");
    expect(check(makeFacts(), "161").pass).toBeNull();
  });

  test("166 required-earnings capacity: P/E 40 passes AT the line, 40.1 fails; renders the cap ÷ 40 arithmetic", () => {
    expect(check(makeFacts({ pe: 40 }), "166").pass).toBe(true);
    expect(check(makeFacts({ pe: 40.1 }), "166").pass).toBe(false);
    const actual = check(makeFacts({ pe: 10, marketCapCr: 4000 }), "166").actual;
    expect(actual).toContain("a ₹4000 Cr market cap at a 40 P/E requires ₹100 Cr of earnings");
    expect(actual).toContain("the company delivers ₹400 Cr");
  });

  test("167 net cash floor: net cash passes, net debt fails; renders per-share and effective price", () => {
    expect(check(makeFacts({ netDebtCr: -100 }), "167").pass).toBe(true);
    expect(check(makeFacts({ netDebtCr: 100 }), "167").pass).toBe(false);
    expect(check(makeFacts({ netDebtCr: 100 }), "167").actual).toContain("no net-cash floor under the price");
    const ford = check(makeFacts({ netDebtCr: -163, price: 38, latest: fy({ shares: 10 }) }), "167");
    expect(ford.actual).toContain("₹16/share");
    expect(ford.actual).toContain("effective price ₹22");
    expect(check(makeFacts(), "167").pass).toBeNull();
  });

  test("168 balance-sheet standard: D/E 0.33 passes AT the line (75/25), 0.34 fails", () => {
    expect(check(makeFacts({ debtToEquity: 0.33 }), "168").pass).toBe(true);
    expect(check(makeFacts({ debtToEquity: 0.34 }), "168").pass).toBe(false);
    expect(check(makeFacts({ debtToEquity: 0.75 }), "168").actual).toContain("43% debt on the right side of the balance sheet");
  });

  test("170 cash-flow ratio: P/CFO 10 passes AT the line (10-to-1 standard), 10.1 fails; the doc's tiers render", () => {
    expect(check(makeFacts({ pCfo: 10 }), "170").pass).toBe(true);
    expect(check(makeFacts({ pCfo: 10.1 }), "170").pass).toBe(false);
    expect(check(makeFacts({ pCfo: 2 }), "170").actual).toContain("the 'mortgage your house' zone");
    expect(check(makeFacts({ pCfo: 5 }), "170").actual).toContain("terrific");
    expect(check(makeFacts({ pCfo: 8 }), "170").actual).toContain("the 10% standard");
    expect(check(makeFacts(), "170").pass).toBeNull();
  });

  test("171 free cash flow: positive FCF margin passes; negative fails; missing abstains", () => {
    expect(check(makeFacts({ fcfMarginPct: 7 }), "171").pass).toBe(true);
    expect(check(makeFacts({ fcfMarginPct: -3 }), "171").pass).toBe(false);
    expect(check(makeFacts(), "171").pass).toBeNull();
    expect(check(makeFacts(), "171").actual).toContain("DATA GAP");
  });

  test("172 inventory rule: ≤ 0 passes; the doc's sales +10 / inventories +30 example renders", () => {
    expect(check(makeFacts({ inventoryGrowthExcessPp: 0 }), "172").pass).toBe(true);
    expect(check(makeFacts({ inventoryGrowthExcessPp: 20 }), "172").pass).toBe(false);
    expect(check(makeFacts({ inventoryGrowthExcessPp: 20 }), "172").actual).toContain("sales up 10 percent with inventories up 30 percent");
    expect(check(makeFacts(), "172").pass).toBeNull();
  });

  test("173 margin by category: troubled wants recovery room; holdings want ≥ 90% of own average", () => {
    expect(check(makeFacts({ ...cyclicalFacts, netMarginPct: 4, netMarginAvg10y: 8 }), "173").pass).toBe(true);
    expect(check(makeFacts({ ...cyclicalFacts, netMarginPct: 8, netMarginAvg10y: 8 }), "173").pass).toBe(false);
    expect(check(makeFacts({ epsCagr10y: 20, netMarginPct: 9, netMarginAvg10y: 10 }), "173").pass).toBe(true);
    expect(check(makeFacts({ epsCagr10y: 20, netMarginPct: 8.9, netMarginAvg10y: 10 }), "173").pass).toBe(false);
    expect(check(makeFacts({ ...cyclicalFacts, netMarginPct: 4, netMarginAvg10y: 8 }), "173").actual).toContain("CYCLICAL: net margin 4.0%");
    expect(check(makeFacts(), "173").pass).toBeNull();
    expect(check(makeFacts(), "173").actual).toContain("DATA GAP");
  });

  test("176 hidden assets: price below tangible book passes (the asset-play trigger)", () => {
    expect(check(makeFacts({ priceToTangibleBook: 0.99 }), "176").pass).toBe(true);
    expect(check(makeFacts({ priceToTangibleBook: 1.0 }), "176").pass).toBe(false);
    expect(check(makeFacts(), "176").pass).toBeNull();
  });

  test("177 pricing power: gross-margin trend ≥ 0 passes; contraction fails", () => {
    expect(check(makeFacts({ grossMarginTrendPp: 0 }), "177").pass).toBe(true);
    expect(check(makeFacts({ grossMarginTrendPp: -0.1 }), "177").pass).toBe(false);
    expect(check(makeFacts(), "177").pass).toBeNull();
  });

  test("178 earnings line: P/E at/below the 5-yr median passes, above fails", () => {
    expect(check(makeFacts({ peVs5yPct: 0 }), "178").pass).toBe(true);
    expect(check(makeFacts({ peVs5yPct: 1 }), "178").pass).toBe(false);
    expect(check(makeFacts({ peVs5yPct: 6 }), "178").actual).toContain("in the danger zone above the earnings line");
    expect(check(makeFacts(), "178").pass).toBeNull();
  });

  test("179 market-wide P/E warning: below twice the collective multiple passes, at/above twice fails", () => {
    expect(check(makeFacts({ pe: 19.9, sectorMedianPe: 10 }), "179").pass).toBe(true);
    expect(check(makeFacts({ pe: 20, sectorMedianPe: 10 }), "179").pass).toBe(false);
    expect(check(makeFacts({ pe: 20, sectorMedianPe: 10 }), "179").actual).toContain("more than TWICE the collective multiple for the same earnings");
    expect(check(makeFacts({ pe: 15 }), "179").pass).toBeNull();
    expect(check(makeFacts({ pe: 15 }), "179").actual).toContain("DATA GAP — sector-median P/E unavailable");
  });
});

describe("dividend checks", () => {
  test("174 yield-and-payout formula row: latest payout ≤ 60% inclusive; non-payers are out of scope", () => {
    expect(check(makeFacts({ dividendYearsTotal: 11, dividendPayoutLatestPct: 60, dividendPayoutAvgPct: 50 }), "174").pass).toBe(true);
    expect(check(makeFacts({ dividendYearsTotal: 11, dividendPayoutLatestPct: 61, dividendPayoutAvgPct: 50 }), "174").pass).toBe(false);
    const noDiv = check(makeFacts({ dividendYearsTotal: 0, dividendPayoutLatestPct: 50 }), "174");
    expect(noDiv.pass).toBeNull();
    expect(check(makeFacts({ dividendYearsTotal: 0, dividendPayoutLatestPct: 50 }), "174").actual).toContain("N/A — no dividend on record");
    expect(check(makeFacts({ dividendYearsTotal: 11 }), "174").actual).toContain("DATA GAP — payout history unavailable");
    expect(
      check(makeFacts({ dividendYearsTotal: 11, dividendPayoutLatestPct: 50, earningsYieldPct: 4, pe: 20 }), "174").actual
    ).toContain("dividend yield 2.00%");
  });

  test("181 Dividend-Achiever streak: ≥ 5 raises inclusive; a < 4-year record is too short to judge", () => {
    expect(check(makeFacts({ dividendRaiseStreakYears: 5, dividendYearsTotal: 11 }), "181").pass).toBe(true);
    expect(check(makeFacts({ dividendRaiseStreakYears: 4, dividendYearsTotal: 11 }), "181").pass).toBe(false);
    const short = check(makeFacts({ dividendRaiseStreakYears: 6, dividendYearsTotal: 3 }), "181");
    expect(short.pass).toBeNull();
    expect(short.actual).toContain("Only 3 years on record — too short to judge the raise discipline");
    expect(check(makeFacts({ dividendYearsTotal: 11 }), "181").actual).toContain("DATA GAP — dividend-per-share history unavailable");
  });

  test("183 payout-ratio check: average payout ≤ 60% inclusive; non-payers out of scope", () => {
    expect(check(makeFacts({ dividendYearsTotal: 11, dividendPayoutAvgPct: 60 }), "183").pass).toBe(true);
    expect(check(makeFacts({ dividendYearsTotal: 11, dividendPayoutAvgPct: 61 }), "183").pass).toBe(false);
    const noDiv = check(makeFacts({ dividendYearsTotal: 0, dividendPayoutAvgPct: 50 }), "183");
    expect(noDiv.pass).toBeNull();
    expect(noDiv.actual).toContain("No dividend on record — the recession-payability test applies to dividend payers");
    expect(check(makeFacts({ dividendYearsTotal: 11 }), "183").actual).toContain("DATA GAP — payout history unavailable");
  });

  test("100 slow-grower regularity: paid in ≥ 80% of stored years; other categories N/A", () => {
    expect(check(makeFacts({ epsCagr10y: 3, dividendYearsPaid: 9, dividendYearsTotal: 11 }), "100").pass).toBe(true);
    expect(check(makeFacts({ epsCagr10y: 3, dividendYearsPaid: 8, dividendYearsTotal: 11 }), "100").pass).toBe(false);
    const fast = check(makeFacts({ epsCagr10y: 22, dividendYearsPaid: 11, dividendYearsTotal: 11 }), "100");
    expect(fast.pass).toBeNull();
    expect(fast.actual).toContain("N/A");
    expect(check(makeFacts({ epsCagr10y: 3 }), "100").actual).toContain("Dividend paid in 0 of 11 stored years (0%)");
  });
});

describe("category-conditional checks", () => {
  test("102 fast grower: normal balance sheet + profitable record; other categories N/A", () => {
    expect(check(makeFacts({ epsCagr10y: 22, debtToEquity: 0.33, profitableYearsPct: 80 }), "102").pass).toBe(true);
    expect(check(makeFacts({ epsCagr10y: 22, debtToEquity: 0.34, profitableYearsPct: 80 }), "102").pass).toBe(false);
    expect(check(makeFacts({ epsCagr10y: 22, debtToEquity: 0.33, profitableYearsPct: 79 }), "102").pass).toBe(false);
    const slow = check(makeFacts({ epsCagr10y: 3, debtToEquity: 0.2, profitableYearsPct: 100 }), "102");
    expect(slow.pass).toBeNull();
    expect(slow.actual).toContain("N/A");
  });

  test("105 turnaround creditor survival: net cash or net debt/EBITDA ≤ 2 inclusive; others N/A", () => {
    expect(check(makeFacts({ ...turnaroundFacts, netDebtCr: -50 }), "105").pass).toBe(true);
    expect(check(makeFacts({ ...turnaroundFacts, netDebtCr: 100, netDebtToEbitda: 2 }), "105").pass).toBe(true);
    expect(check(makeFacts({ ...turnaroundFacts, netDebtCr: 100, netDebtToEbitda: 2.1 }), "105").pass).toBe(false);
    expect(check(makeFacts({ ...turnaroundFacts, netDebtCr: 100 }), "105").pass).toBeNull();
    const stalwart = check(makeFacts({ epsCagr10y: 11, netDebtToEbitda: 5 }), "105");
    expect(stalwart.pass).toBeNull();
    expect(stalwart.actual).toContain("N/A");
  });

  test("215 recession test: profitable in ≥ 90% of stored years; turnarounds exempt", () => {
    expect(check(makeFacts({ profitableYearsPct: 90 }), "215").pass).toBe(true);
    expect(check(makeFacts({ profitableYearsPct: 89 }), "215").pass).toBe(false);
    expect(check(turnaroundFacts, "215").pass).toBeNull();
    expect(check(turnaroundFacts, "215").actual).toContain("N/A");
    expect(check(makeFacts(), "215").pass).toBeNull();
  });

  test("218 S&L scorecard (lenders): E/A ≥ 7.5 inclusive, nonperformers < 2% and falling, P/E ≤ 8 inclusive", () => {
    const lender = { sectorEngineKey: "bank" as const };
    const pass = check(makeFacts({ ...lender, crarPct: 7.5, gnpaPct: 1.5, gnpaTrendPp: -0.3, pe: 8 }), "218");
    expect(pass.pass).toBe(true);
    expect(pass.actual).toContain("E/A proxy CRAR 7.5% (bar ≥ 7.5)");
    expect(pass.actual).toContain("gross NPA 1.5% (bar < 2, falling)");
    expect(check(makeFacts({ ...lender, crarPct: 7.4, gnpaPct: 1.5, gnpaTrendPp: -0.3, pe: 8 }), "218").pass).toBe(false);
    expect(check(makeFacts({ ...lender, crarPct: 7.5, gnpaPct: 2, gnpaTrendPp: -0.3, pe: 8 }), "218").pass).toBe(false);
    expect(check(makeFacts({ ...lender, crarPct: 7.5, gnpaPct: 1.5, gnpaTrendPp: 0.5, pe: 8 }), "218").pass).toBe(false);
    expect(check(makeFacts({ ...lender, crarPct: 7.5, gnpaPct: 1.5, gnpaTrendPp: -0.3, pe: 8.1 }), "218").pass).toBe(false);
    const nonLender = check(makeFacts({ crarPct: 7.5, gnpaPct: 1.5, pe: 8 }), "218");
    expect(nonLender.pass).toBeNull();
    expect(nonLender.actual).toContain("N/A — manufacturing profile");
  });

  test("220 book-value drill: equity ≥ 2× debt inclusive AND goodwill < half of assets", () => {
    expect(check(makeFacts({ debtToEquity: 0.5, latest: fy({ goodwill: 49, totalAssets: 100 }) }), "220").pass).toBe(true);
    expect(check(makeFacts({ debtToEquity: 0.51, latest: fy({ goodwill: 10, totalAssets: 100 }) }), "220").pass).toBe(false);
    expect(check(makeFacts({ debtToEquity: 0.5, latest: fy({ goodwill: 50, totalAssets: 100 }) }), "220").pass).toBe(false);
    expect(check(makeFacts({ debtToEquity: 0.4 }), "220").actual).toContain("goodwill share of assets unavailable");
  });

  test("240 sell-slow-growers yield warning: ≥ 4% inclusive; other categories N/A", () => {
    expect(check(makeFacts({ epsCagr10y: 3, dividendPayoutLatestPct: 80, earningsYieldPct: 5 }), "240").pass).toBe(true);
    expect(check(makeFacts({ epsCagr10y: 3, dividendPayoutLatestPct: 79, earningsYieldPct: 5 }), "240").pass).toBe(false);
    expect(check(makeFacts({ epsCagr10y: 3, dividendPayoutLatestPct: 79, earningsYieldPct: 5 }), "240").actual)
      .toContain("the dividend yield will not be high enough to attract investors");
    const fast = check(makeFacts({ epsCagr10y: 22, dividendPayoutLatestPct: 80, earningsYieldPct: 5 }), "240");
    expect(fast.pass).toBeNull();
    expect(fast.actual).toContain("N/A");
  });

  test("241 sell-stalwarts: P/E ≤ the similar-quality median inclusive; other categories N/A", () => {
    expect(check(makeFacts({ epsCagr10y: 11, pe: 12, sectorMedianPe: 12 }), "241").pass).toBe(true);
    expect(check(makeFacts({ epsCagr10y: 11, pe: 12.1, sectorMedianPe: 12 }), "241").pass).toBe(false);
    expect(check(makeFacts({ epsCagr10y: 11, pe: 15, sectorMedianPe: 11.5 }), "241").actual).toContain("the doc's case: a P/E of 15 while similar-quality companies sell at 11-12");
    expect(check(makeFacts({ epsCagr10y: 11, pe: 12 }), "241").actual).toContain("no sector or peer median stored");
    const fast = check(makeFacts({ epsCagr10y: 22, pe: 12, sectorMedianPe: 12 }), "241");
    expect(fast.pass).toBeNull();
    expect(fast.actual).toContain("N/A");
  });

  test("242 sell-cyclicals: no inventory buildup AND P/E above the own 5-yr median (the inverted trap)", () => {
    expect(check(makeFacts({ ...cyclicalFacts, inventoryGrowthExcessPp: 0, peVs5yPct: 6 }), "242").pass).toBe(true);
    expect(check(makeFacts({ ...cyclicalFacts, inventoryGrowthExcessPp: 1, peVs5yPct: 6 }), "242").pass).toBe(false);
    expect(check(makeFacts({ ...cyclicalFacts, inventoryGrowthExcessPp: 0, peVs5yPct: -5 }), "242").pass).toBe(false);
    expect(check(makeFacts({ ...cyclicalFacts, inventoryGrowthExcessPp: 0, peVs5yPct: -5 }), "242").actual)
      .toContain("a proven method for losing half your money");
    const stalwart = check(makeFacts({ epsCagr10y: 11, inventoryGrowthExcessPp: 1, peVs5yPct: 6 }), "242");
    expect(stalwart.pass).toBeNull();
    expect(stalwart.actual).toContain("N/A");
  });

  test("243 sell-fast-growers trigger: P/E ≥ 30 with growth ≤ 20 fires; either leg escaping avoids it", () => {
    expect(check(makeFacts({ epsCagr10y: 20, pe: 30 }), "243").pass).toBe(false);
    expect(check(makeFacts({ epsCagr10y: 20, pe: 29.9 }), "243").pass).toBe(true);
    expect(check(makeFacts({ epsCagr10y: 20.1, pe: 30 }), "243").pass).toBe(true);
    expect(check(makeFacts({ epsCagr10y: 20, pe: 30 }), "243").actual)
      .toContain("selling at a p/e of 30, while the most optimistic projections of earnings growth are 15-20 percent");
    const slow = check(makeFacts({ epsCagr10y: 3, pe: 40 }), "243");
    expect(slow.pass).toBeNull();
    expect(slow.actual).toContain("N/A");
  });
});

describe("insider, ownership and buyback legs", () => {
  test("122 insider buying: net positive SAST dealings pass, net negative fail; a rising promoter stake proxies", () => {
    expect(check(makeFacts({}), "122", { insiderNetValueCr12m: 5, insiderDeals12m: 3 }).pass).toBe(true);
    expect(check(makeFacts({}), "122", { insiderNetValueCr12m: 5, insiderDeals12m: 3 }).actual).toContain("net insider dealings +₹5.0 cr");
    expect(check(makeFacts({}), "122", { insiderNetValueCr12m: -5, insiderDeals12m: 3 }).pass).toBe(false);
    expect(check(makeFacts({ promoterHoldingFirst: 50, promoterHoldingLatest: 54 }), "122").pass).toBe(true);
    expect(check(makeFacts({ promoterHoldingFirst: 54, promoterHoldingLatest: 50 }), "122").pass).toBe(false);
  });

  test("122 abstains with no context: zero SAST disclosures is no signal, not a zero net", () => {
    const gap = check(makeFacts({}), "122");
    expect(gap.pass).toBeNull();
    expect(gap.actual).toContain("DATA GAP — no insider-dealings context");
    const zero = check(makeFacts({}), "122", { insiderNetValueCr12m: 0, insiderDeals12m: 0 });
    expect(zero.pass).toBeNull();
    expect(zero.actual).toContain("zero SAST disclosures over the trailing 12 months");
  });

  test("115 institutional ownership: below the doc's 50% pile-in line passes; 50 and above fail", () => {
    expect(check(makeFacts({}), "115", { institutionalSharePct: 49.9 }).pass).toBe(true);
    expect(check(makeFacts({}), "115", { institutionalSharePct: 50 }).pass).toBe(false);
    expect(check(makeFacts({}), "115", { institutionalSharePct: 8 }).actual).toContain("little or no institutional ownership, the neglect edge zone");
    expect(check(makeFacts({}), "115", { institutionalSharePct: 60 }).actual).toContain("the easy gains are gone");
    const gap = check(makeFacts({}), "115");
    expect(gap.pass).toBeNull();
    expect(gap.actual).toContain("DATA GAP — institutional-share context not supplied by the caller");
  });

  test("123 share count: ≤ 0.5%/yr passes AT the line; dilution fails", () => {
    expect(check(makeFacts({ sharesCagr10y: 0.5 }), "123").pass).toBe(true);
    expect(check(makeFacts({ sharesCagr10y: 0.6 }), "123").pass).toBe(false);
    expect(check(makeFacts({ sharesCagr10y: -1 }), "123").actual).toContain("falling, the balance-sheet evidence of buybacks");
    expect(check(makeFacts({ sharesCagr10y: 3 }), "123").actual).toContain("dilution");
    expect(check(makeFacts(), "123").pass).toBeNull();
  });

  test("130 big-customer dependence: ≤ 25% passes AT the doc's band edge; 25.1 fails", () => {
    expect(check(makeFacts({ clientTopPct: 25 }), "130").pass).toBe(true);
    expect(check(makeFacts({ clientTopPct: 25.1 }), "130").pass).toBe(false);
    expect(check(makeFacts({ clientTopPct: 40 }), "130").actual).toContain("25–50% precarious band");
    expect(check(makeFacts(), "130").pass).toBeNull();
    expect(check(makeFacts(), "130").actual).toContain("DATA GAP — client concentration not disclosed");
  });
});

describe("doc canon — the principle texts preserve the JSON's numbers", () => {
  test("the long-term return record keeps the JSON's own figures", () => {
    const text = principle("62").text;
    expect(text).toContain("11 percent");
    expect(text).toContain("10.3 percent");
    expect(text).toContain("4.8 percent");
    expect(text).toContain("9.8 percent");
    expect(text).toContain("6.8 percent");
    expect(principle("64").text).toContain("$25.5 million");
    expect(principle("64").text).toContain("$1.6 million");
    expect(principle("65").text).toContain("$373,584");
    expect(principle("65").text).toContain("$5,459,720");
  });

  test("the mirror test (three personal questions) and the house math survive intact", () => {
    expect(principle("88").text).toContain("(1) Do I own a house?");
    expect(principle("88").text).toContain("(2) Do I need the money?");
    expect(principle("88").text).toContain("(3) Do I have the personal qualities");
    expect(principle("89").text).toContain("20 percent down");
    expect(principle("89").text).toContain("25 percent return");
    expect(principle("89").text).toContain("87 percent");
  });

  test("the category definitions carry the JSON's growth boundaries and risks", () => {
    expect(principle("99").text).toContain("Big companies have small moves");
    expect(principle("103").text).toContain("P/E of 30 down to a stalwart's 12");
    expect(principle("104").text).toContain("lose 80 percent");
    expect(principle("107").text).toContain("tax-loss carryforwards");
  });

  test("the compound-growth comparison and the Rule of 72 keep their arithmetic", () => {
    const text = principle("160").text;
    expect(text).toContain("$6.19");
    expect(text).toContain("$123.80");
    expect(text).toContain("$92.85");
    expect(text).toContain("$9.31");
    expect(text).toContain("$139");
    expect(principle("162").text).toContain("72 ÷");
    expect(principle("162").text).toContain("less than 3 years");
    expect(principle("162").text).toContain("less than 5");
  });

  test("the thrift-conversion strategy keeps its book-value math and documented results", () => {
    const text = principle("217").text;
    expect(text).toContain("$20 of book for $10");
    expect(text).toContain("285 percent");
    expect(text).toContain("31 percent");
  });

  test("the cash-floor and winners-run arithmetic keeps its documented figures", () => {
    expect(principle("226").text).toContain("$4.50");
    expect(principle("226").text).toContain("$1.50");
    expect(principle("246").text).toContain("$10,000 into $50,000");
    expect(principle("246").text).toContain("$250,000");
    expect(principle("252").text).toContain("$42 apiece");
    expect(principle("252").text).toContain("$150 a share");
  });

  test("the Ford worked example of the net-cash formula is preserved in the 167 note", () => {
    const note = check(makeFacts({}), "167").note;
    expect(note).toContain("$38 with $16.30 of net cash");
    expect(note).toContain("$21.70");
    expect(note).toContain("3.1");
    expect(note).toContain("5.4");
  });
});

describe("honesty — thin facts abstain and the verdict is withheld", () => {
  test("null facts → nothing measurable, score withheld, INSUFFICIENT DATA verdict", () => {
    const r = peterLynchRules(makeFacts({ yearsCount: 1 }));
    expect(r.applicable).toBe(0);
    expect(r.score).toBeNull();
    expect(r.verdict).toBe("LYNCH VERDICT: INSUFFICIENT DATA");
    expect(r.verdictKind).toBe("neutral");
    expect(r.why).toContain("Only 0 of 34 Lynch rules measurable on 1 year of data");
    expect(r.why).toContain("the verdict is withheld rather than guessed");
  });

  test("default sparse facts stay under the scoring floor even over 11 years", () => {
    const r = peterLynchRules(makeFacts());
    expect(r.applicable).toBeLessThan(17);
    expect(r.score).toBeNull();
    expect(r.verdict).toBe("LYNCH VERDICT: INSUFFICIENT DATA");
  });

  test("abstaining checks render DATA GAP or a structural N/A, never a silent fail", () => {
    const thin = makeFacts({ yearsCount: 1 });
    for (const c of peterLynchRules(thin).checks) {
      expect(c.pass).toBeNull();
      expect(c.actual.includes("DATA GAP") || c.actual.includes("N/A")).toBe(true);
    }
  });

  test("score identity: r.score is exactly softBandedScore(r.checks) — non-null on rich facts, null on thin", () => {
    const r = peterLynchRules(richFacts, richCtx);
    expect(r.score).toBe(softBandedScore(r.checks));
    expect(r.score).not.toBeNull();
    const thin = peterLynchRules(makeFacts({ yearsCount: 1 }));
    expect(thin.score).toBe(softBandedScore(thin.checks));
    expect(thin.score).toBeNull();
  });

  test("tallies are exact: applicable + dataGap = 34; passed ≤ applicable", () => {
    for (const r of [peterLynchRules(richFacts, richCtx), peterLynchRules(makeFacts()), peterLynchRules(cyclicalFacts)]) {
      expect(r.applicable + r.dataGap).toBe(34);
      expect(r.passed).toBeLessThanOrEqual(r.applicable);
    }
  });
});

describe("shared types — softBandedScore and the check/principle shapes (regression)", () => {
  test("softBandedScore floor: fewer than ceil(34/2) = 17 applicable checks withholds the score", () => {
    const sixteen = Array.from({ length: 34 }, (_, i) => ({ pass: i < 16 ? (true as const) : null }));
    expect(softBandedScore(sixteen)).toBeNull();
    const seventeen = Array.from({ length: 34 }, (_, i) => ({
      pass: i < 16 ? (true as const) : i === 16 ? true : null,
      soft: i === 16 ? 0.5 : undefined,
    }));
    expect(softBandedScore(seventeen)).toBe(97);
    expect(softBandedScore(Array.from({ length: 34 }, () => ({ pass: null })))).toBeNull();
    expect(softBandedScore(Array.from({ length: 34 }, () => ({ pass: true })))).toBe(100);
  });

  test("softBandedScore weighting: soft beats binary; missing soft falls back to the binary pass", () => {
    const withSoft = Array.from({ length: 4 }, () => ({ pass: true, soft: 0.25 }));
    expect(softBandedScore(withSoft, { minApplicable: 1 })).toBe(25);
    const fallback = Array.from({ length: 4 }, (_, i) => ({ pass: i < 2, soft: null }));
    expect(softBandedScore(fallback, { minApplicable: 1 })).toBe(50);
    const mixed = [
      { pass: true, soft: 0 },
      { pass: false, soft: 1 },
      { pass: true },
      { pass: null },
    ];
    expect(softBandedScore(mixed, { minApplicable: 1 })).toBe(67);
  });

  test("softBandedScore minApplicable override and the zero-applicable abstain", () => {
    expect(softBandedScore([{ pass: true }], { minApplicable: 2 })).toBeNull();
    expect(softBandedScore([{ pass: true }], { minApplicable: 1 })).toBe(100);
    expect(softBandedScore([])).toBeNull();
  });

  test("InvestorRuleCheck / InvestorPrinciple shapes: the emitted objects satisfy the interfaces", () => {
    const r = peterLynchRules(richFacts, richCtx);
    const c: InvestorRuleCheck = r.checks[0];
    expect(typeof c.id).toBe("string");
    expect(typeof c.name).toBe("string");
    expect(["boolean", "object"]).toContain(typeof c.pass);
    expect(typeof c.actual).toBe("string");
    expect(typeof c.threshold).toBe("string");
    expect(typeof c.note).toBe("string");
    const p: InvestorPrinciple = r.principles[0];
    expect(typeof p.id).toBe("string");
    expect(typeof p.text).toBe("string");
    expect(typeof p.source).toBe("string");
  });
});

describe("verdict bands and the why string", () => {
  test("a clean fast grower lands the top band — LYNCH-SOURCED PASS with the score in the string", () => {
    const r = peterLynchRules(richFacts, richCtx);
    expect(r.applicable).toBe(28);
    expect(r.passed).toBe(28);
    expect(r.dataGap).toBe(6);
    expect(r.score).toBe(96);
    expect(r.verdict).toBe("LYNCH-SOURCED PASS (96/100)");
    expect(r.verdictKind).toBe("good");
    expect(r.verdict).toContain("LYNCH");
    expect(r.category).toBe("FAST GROWER (20–25% growth)");
  });

  test("a half-broken record lands the middle band — LYNCH MIXED", () => {
    const r = peterLynchRules(
      makeFacts({
        ...richFacts,
        pe: 25, netDebtCr: 300, debtToEquity: 0.5, dividendPayoutAvgPct: 75, pCfo: 15,
        inventoryGrowthExcessPp: 5, sharesCagr10y: 2, clientTopPct: 35, peVs5yPct: 10,
      }),
      richCtx,
    );
    expect(r.score).toBeGreaterThanOrEqual(50);
    expect(r.score).toBeLessThan(70);
    expect(r.verdict).toBe(`LYNCH MIXED (${r.score}/100)`);
    expect(r.verdictKind).toBe("warn");
  });

  test("an expensive, indebted, dilutive record lands the fail band — LYNCH FAIL", () => {
    const r = peterLynchRules(
      makeFacts({
        ...richFacts,
        pe: 90, netDebtCr: 500, debtToEquity: 0.9, workingCapitalCr: -50,
        dividendPayoutAvgPct: 90, dividendRaiseStreakYears: 2, pCfo: 25,
        inventoryGrowthExcessPp: 10, netMarginPct: 2, profitableYearsPct: 60,
        revenueGrowthConsistencyPct: 40, lossYears: 3, fcfMarginPct: -2, grossMarginTrendPp: -3,
        sharesCagr10y: 3, clientTopPct: 40, peVs5yPct: 20, priceToTangibleBook: 3,
        promoterHoldingFirst: 54, promoterHoldingLatest: 50, price: 500,
        latest: fy({ fiscalYear: "FY2025", year: 2025, goodwill: 90, totalAssets: 100 }),
      }),
      { institutionalSharePct: 60 },
    );
    expect(r.applicable).toBeGreaterThanOrEqual(17);
    expect(r.score).toBeLessThan(50);
    expect(r.verdict).toBe(`LYNCH FAIL (${r.score}/100)`);
    expect(r.verdictKind).toBe("bad");
  });

  test("the why string reports the counts, the PEG, the JSON slice and the principle canon", () => {
    const r = peterLynchRules(richFacts, richCtx);
    expect(r.why).toContain("28 of 28 measurable Lynch rules pass (6 abstain on data gaps)");
    expect(r.why).toContain("Classified FAST GROWER (20–25% growth)");
    expect(r.why).toContain("PEG 0.50");
    expect(r.why).toContain("the score renormalises over measurable rules only");
    expect(r.why).toContain("203 unmeasured canon items");
    expect(r.why).toContain("193-item Long-term slice of Peter Lynch AI_Structured.json");
    expect(r.why).toContain("44-item two-book canon merge");
    expect(r.why).toContain("ids 60–253");
    expect(r.why).toContain("wisdom is never scored");
  });
});
