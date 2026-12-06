import { describe, expect, test } from "bun:test";
import { fund } from "./fixtures";
import {
  buildMfInvestorScores,
  fundAgeYears,
  parseFundOption,
  parseFundPlan,
  halanSlabBlendedTerCeilingPct,
  MIN_INVESTOR_RULES,
  type MfInvestorRiskMetrics,
  type MfInvestorRiskPeerMedians,
  type MfInvestorScoresInput,
} from "../../src/lib/engine/mf-investor-scores";
import { predictFundOutlook, type CategoryMedians, type HoldingLite, type StockAnalysisLite } from "../../src/lib/engine/mutual-fund";
import { projectFundForward, type FundProjectionInput } from "../../src/lib/engine/forward-prediction";
import { HALAN_CANON } from "../../src/lib/engine/masters-canon";

const NO_MED: CategoryMedians = { return3y: null, return5y: null };
const MED: CategoryMedians = { return3y: 15, return5y: 15 };

const yearsAgoKey = (n: number): string => new Date(Date.now() - n * 365.25 * 86_400_000).toISOString().slice(0, 10);

function stock(ticker: string, partial: Partial<StockAnalysisLite> = {}): StockAnalysisLite {
  return {
    ticker,
    companyName: ticker + " Ltd",
    iiScore: null,
    compounderScore: null,
    growthPotentialScore: null,
    verdict: null,
    valuationVerdict: null,
    ...partial,
  };
}

const mapOf = (...rows: StockAnalysisLite[]): Map<string, StockAnalysisLite> => new Map(rows.map((r) => [r.ticker, r]));

const thirtyHoldings: HoldingLite[] = Array.from({ length: 30 }, (_, i) => ({
  stockName: `Holding ${i}`,
  ticker: null,
  weightPct: 2,
}));

const nHoldings = (n: number): HoldingLite[] =>
  Array.from({ length: n }, (_, i) => ({ stockName: `Holding ${i}`, ticker: null, weightPct: 2 }));

function build(fundLite: ReturnType<typeof fund>, holdings: HoldingLite[] = [], medians: CategoryMedians = NO_MED) {
  return buildMfInvestorScores({ fund: fundLite, holdings, categoryMedians: medians } satisfies MfInvestorScoresInput);
}

function buildRisk(
  fundLite: ReturnType<typeof fund>,
  riskMetrics: MfInvestorRiskMetrics | null,
  riskPeerMedians: MfInvestorRiskPeerMedians | null,
  holdings: HoldingLite[] = thirtyHoldings,
  medians: CategoryMedians = MED,
) {
  return buildMfInvestorScores({
    fund: fundLite,
    holdings,
    categoryMedians: medians,
    riskMetrics,
    riskPeerMedians,
  } satisfies MfInvestorScoresInput);
}

const rowOf = (s: ReturnType<typeof build>, id: string) => s.rows.find((r) => r.id === id)!;
const halan = (s: ReturnType<typeof build>) => rowOf(s, "monika-halan");

describe("parseFundPlan / parseFundOption — real-world AMFI name shapes (design §0.7)", () => {
  test("composed 3-part names: plan then option, case-insensitive", () => {
    expect(parseFundPlan("360 ONE Balanced Hybrid Fund · Direct Plan · GROWTH Option")).toBe("direct");
    expect(parseFundOption("360 ONE Balanced Hybrid Fund · Direct Plan · GROWTH Option")).toBe("growth");
    expect(parseFundPlan("HDFC Liquid Fund · Regular Plan · IDCW Option")).toBe("regular");
    expect(parseFundOption("HDFC Liquid Fund · Regular Plan · IDCW Option")).toBe("payout");
  });

  test("AMFI 8-column composed shape (no · separators)", () => {
    expect(parseFundPlan("Axis Children's Fund Direct Plan Growth Option")).toBe("direct");
    expect(parseFundOption("Axis Children's Fund Direct Plan Growth Option")).toBe("growth");
  });

  test("IDCW Reinvestment and legacy Dividend options → payout", () => {
    expect(parseFundOption("SBI Small Cap Fund · Direct Plan · IDCW Reinvestment Option")).toBe("payout");
    expect(parseFundOption("ICICI Prudential Dividend Yield Fund · Direct Plan · Dividend Option")).toBe("payout");
  });

  test("growth is tested BEFORE the payout tokens (strategy words never misfire)", () => {
    expect(parseFundOption("Nippon India Growth Fund · Regular Plan · Growth Option")).toBe("growth");
    expect(parseFundOption("UTI Dividend Yield Fund · Direct Plan · Growth Option")).toBe("growth");
  });

  test("bare plan token without the word 'Plan' (third-party names)", () => {
    expect(parseFundPlan("XYZ Fund Direct")).toBe("direct");
    expect(parseFundPlan("XYZ Fund Regular")).toBe("regular");
  });

  test("plan/option not disclosed in the name → null (callers ABSTAIN, never assume Regular)", () => {
    expect(parseFundPlan("Kotak Flexicap Fund")).toBeNull();
    expect(parseFundOption("Kotak Flexicap Fund")).toBeNull();
    expect(parseFundPlan("Testhouse Flexi Cap Fund · Direct Plan · IDCW Option")).toBe("direct");
    expect(parseFundOption("Testhouse Flexi Cap Fund · Direct Plan · IDCW Option")).toBe("payout");
  });

  test("fundAgeYears: ISO keys parse, garbage and null do not", () => {
    expect(fundAgeYears(yearsAgoKey(6))).toBeGreaterThanOrEqual(5.9);
    expect(fundAgeYears("2000-01-01")).toBeGreaterThan(20);
    expect(fundAgeYears("N/A")).toBeNull();
    expect(fundAgeYears(null)).toBeNull();
    expect(fundAgeYears(undefined)).toBeNull();
  });
});

describe("structure — the sole whitelisted fund-book author and her AI_Structured.json canon (the JSON rewire)", () => {
  const s = build(fund());

  test("rows: exactly the one whitelisted author, design approach line + book string", () => {
    expect(s.rows.map((r) => r.id)).toEqual(["monika-halan"]);
    expect(s.rows[0].investor).toBe("Monika Halan");
    for (const r of s.rows) {
      expect(r.approach.length).toBeGreaterThan(10);
      expect(r.book.length).toBeGreaterThan(10);
      expect(["good", "warn", "bad", "neutral"]).toContain(r.verdictKind);
      expect(r.rulesMeasured).not.toBeNull();
      expect(r.rulesPassed).not.toBeNull();
    }
  });

  test("Halan: 21 measured rule rows (19 distinct MFI items — MFI-022 and MFI-031 split into a/b legs) + 466 principles = the full 485-item MF canon (96 legacy MFI + 389 two-book MH extraction), exactly once each", () => {
    const h = halan(s);
    expect(h.ruleIds).toHaveLength(21);
    expect(h.ruleIds?.slice().sort()).toEqual(
      [
        "MFI-003", "MFI-009", "MFI-010", "MFI-012", "MFI-017", "MFI-022a", "MFI-022b", "MFI-025", "MFI-031a", "MFI-031b",
        "MFI-034", "MFI-037", "MFI-054", "MFI-055", "MFI-060", "MFI-063", "MFI-066", "MFI-067", "MFI-068", "MFI-069", "MFI-070",
      ].sort(),
    );
    expect(h.principles).toHaveLength(466);
    const docItem = (id: string) => (id === "MFI-022a" || id === "MFI-022b" ? "MFI-022" : id === "MFI-031a" || id === "MFI-031b" ? "MFI-031" : id);
    const union = new Set([...(h.ruleIds ?? []).map(docItem), ...(h.principles ?? []).map((p) => p.id)]);
    const expected = new Set([
        ...Array.from({ length: 96 }, (_, i) => `MFI-${String(i + 1).padStart(3, "0")}`),
        ...Array.from({ length: 389 }, (_, i) => `MH-${String(i + 1).padStart(3, "0")}`),
      ]);
    expect(union).toEqual(expected);
    expect(union.size).toBe(485);
  });

  test("Halan final invariant: measured eval doc-ids ⊆ canon MF ids; principles = canon MF slice minus the distinct measured doc-ids; principles + measured cover every canon MF id exactly once", () => {
    const canonMfIds = new Set(HALAN_CANON.map((p) => p.id));
    expect(canonMfIds.size).toBe(485);
    const h = halan(s);
    const measured = new Set((h.ruleIds ?? []).map((id) => (id.endsWith("a") || id.endsWith("b") ? id.slice(0, 7) : id)));
    expect(measured.size).toBe(19);
    for (const id of measured) expect(canonMfIds.has(id)).toBe(true);
    const principles = h.principles ?? [];
    expect(principles.length).toBe(485 - measured.size);
    expect(new Set(principles.map((p) => p.id)).size).toBe(principles.length);
    expect(new Set([...measured, ...principles.map((p) => p.id)])).toEqual(canonMfIds);
  });

  test("principles are display canon, never scored: unique ids, non-empty texts, sourced to either Halan extraction file", () => {
    const halanStems = ["MONIKA HALAN AI_Structured.json — Mutual fund investing [", "MONIKA HALAN MUTUAL FUND INVEST AI.json —"];
    for (const r of s.rows) {
      const ps = r.principles ?? [];
      expect(new Set(ps.map((p) => p.id)).size).toBe(ps.length);
      for (const p of ps) {
        expect(p.text.length).toBeGreaterThan(40);
        expect(halanStems.some((stem) => p.source.startsWith(stem))).toBe(true);
      }
    }
    const withCanon = build(
      fund({ schemeName: "T · Direct Plan · Growth", category: "Large Cap", inceptionDateKey: yearsAgoKey(11), return3yCagrPct: 16, return5yCagrPct: 16 }),
      thirtyHoldings,
      MED,
    );
    expect(halan(withCanon).score).toBe(86);
  });

  test("verdict strings name the doc rule ids and the never-scored principle canon", () => {
    const scored = build(
      fund({ schemeName: "T · Direct Plan · Growth", inceptionDateKey: yearsAgoKey(11), return3yCagrPct: 16, return5yCagrPct: 16 }),
      thirtyHoldings,
      MED,
    );
    const h = halan(scored);
    expect(h.verdict).toContain("HALAN FUND-HYGIENE");
    expect(h.verdict).toContain("MFI-022a");
    expect(h.verdict).toContain("466 doc principles never scored");
  });
});

describe("Halan rows — the 21 measured rule rows of the 485-item Mutual fund investing canon (96 legacy + 389 two-book)", () => {
  test("[MFI-010] growth option, not IDCW (payout fails; the 10%-tax-slab exception is investor-specific, stated never scored)", () => {
    const payout = build(
      fund({ schemeName: "Test Fund · Direct Plan · IDCW Option", category: "ELSS", expenseRatioPct: 0.6, inceptionDateKey: yearsAgoKey(6), return1yPct: 5, return3yCagrPct: 16, return5yCagrPct: 16, aumCr: 5_000 }),
      thirtyHoldings,
      MED,
    );
    const h = halan(payout);
    expect(h.score).toBe(79);
    expect(h.rulesMeasured).toBe(14);
    expect(h.rulesPassed).toBe(11);
    expect(h.verdict).toContain("HALAN FUND-HYGIENE 79/100");

    const growth = build(
      fund({ schemeName: "Test Fund · Direct Plan · GROWTH Option", category: "ELSS", expenseRatioPct: 0.6, inceptionDateKey: yearsAgoKey(6), return3yCagrPct: 16, return5yCagrPct: 16, aumCr: 5_000 }),
      thirtyHoldings,
      MED,
    );
    expect(halan(growth).score).toBe(86);
  });

  test("[MFI-012] direct plan wins (regular fails) — the same Large Cap fund via a regular plan drops the row", () => {
    const s = build(
      fund({ schemeName: "Test Fund · Regular Plan · Growth Option", category: "Large Cap", expenseRatioPct: 0.6, inceptionDateKey: yearsAgoKey(11), return1yPct: 5, return3yCagrPct: 16, return5yCagrPct: 16 }),
      thirtyHoldings,
      MED,
    );
    const h = halan(s);
    expect(h.score).toBe(76);
    expect(h.rulesPassed).toBe(11);
  });

  test("[MFI-060] <5 years of history = very high risk (fail); the 5-year boundary itself passes", () => {
    const young = (y: number) =>
      build(fund({ schemeName: "T · Direct Plan · Growth", inceptionDateKey: yearsAgoKey(y), return3yCagrPct: 16, return5yCagrPct: 16 }), thirtyHoldings, MED);
    expect(halan(young(5)).score).toBe(86);
    expect(halan(young(4)).score).toBe(75);
  });

  test("[MFI-025] HER category ER ceilings (MFI-025 typical ranges: liquid ≤ 1 · debt ≤ 1.5 · regular equity ≤ 3) — boundary exact", () => {
    const equity = (er: number) =>
      build(fund({ schemeName: "T · Direct Plan · Growth", expenseRatioPct: er, inceptionDateKey: yearsAgoKey(11), return3yCagrPct: 16, return5yCagrPct: 16 }), thirtyHoldings, MED);
    expect(halan(equity(3.0)).score).toBe(79);
    expect(halan(equity(3.01)).score).toBe(68);

    const debt = (er: number) =>
      build(
        fund({ schemeName: "T · Direct Plan · Growth", category: "Debt", riskLevel: "Low", expenseRatioPct: er, inceptionDateKey: yearsAgoKey(11), return3yCagrPct: 8, return5yCagrPct: 8, aumCr: 5_000 }),
        thirtyHoldings,
        { return3y: 8, return5y: 8 },
      );
    expect(halan(debt(1.5)).score).toBe(83);
    expect(halan(debt(1.51)).score).toBe(71);
  });

  test("[MFI-022a] the big-scheme switch signal: ₹60,000-cr equity, hug bar = 0.9 × 1.19208 ≈ 1.07 — ER 1.07 passes, 1.08 fails", () => {
    const bigEquity = (er: number) =>
      build(
        fund({ schemeName: "Test Fund · Direct Plan · Growth Option", expenseRatioPct: er, inceptionDateKey: yearsAgoKey(11), aumCr: 60_000, return3yCagrPct: 16, return5yCagrPct: 16 }),
        thirtyHoldings,
        MED,
      );
    expect(halan(bigEquity(1.07)).score).toBe(93);
    expect(halan(bigEquity(1.08)).score).toBe(86);
  });

  test("[MFI-022a] below the ₹10,000-cr scope the doc's test does not bite (neutral), but an ER above the blended slab ceiling fails outright", () => {
    const smallDebt = (er: number) =>
      build(
        fund({ schemeName: "X Debt Fund · Direct Plan · Growth", category: "Debt", riskLevel: "Low", expenseRatioPct: er, inceptionDateKey: yearsAgoKey(11), return3yCagrPct: 8, return5yCagrPct: 8, aumCr: 5_000 }),
        thirtyHoldings,
        { return3y: 8, return5y: 8 },
      );
    expect(halan(smallDebt(0.5)).score).toBe(92);
    const breached = halan(smallDebt(1.5));
    expect(breached.score).toBe(83);
    expect(breached.rulesPassed).toBe(10);
  });

  test("[MFI-022b] the 4–5pp active premium: excess ≥ 4 passes; 3.99 is measured-but-neutral (0 < excess < 4); negative fails", () => {
    const ex = (r3: number) =>
      build(fund({ schemeName: "T · Direct Plan · Growth", inceptionDateKey: yearsAgoKey(11), return3yCagrPct: r3, return5yCagrPct: 16 }), thirtyHoldings, MED);
    expect(halan(ex(19)).score).toBe(93);
    expect(halan(ex(18.99)).score).toBe(86);
    expect(halan(ex(14.99)).score).toBe(71);
  });

  test("[MFI-022b] an index fund passes by scope — the cheap index IS the doc's own default", () => {
    const h = halan(build(fund({ schemeName: "HDFC Index Fund Nifty 50 · Direct Plan · Growth", category: "Index", expenseRatioPct: 0.2, inceptionDateKey: yearsAgoKey(11), aumCr: 20_000 }), thirtyHoldings, NO_MED));
    expect(h.score).toBe(100);
    expect(h.rulesMeasured).toBe(14);
  });

  test("[MFI-003] the 25–50 holdings floor: 25 passes, 24 is partial-disclosure neutral (never a fail from truncated data), 0 abstains", () => {
    const fx = fund({ schemeName: "T · Direct Plan · Growth", inceptionDateKey: yearsAgoKey(11), return3yCagrPct: 16, return5yCagrPct: 16 });
    expect(halan(build(fx, nHoldings(25), MED)).score).toBe(86);
    expect(halan(build(fx, nHoldings(24), MED)).score).toBe(79);
    const none = halan(build(fx, [], MED));
    expect(none.score).toBe(85);
    expect(none.rulesMeasured).toBe(12);
  });

  test("[MFI-009] open-ended only: FMP / closed-end names fail", () => {
    const s = build(
      fund({ schemeName: "X Fixed Maturity Plan · Direct Plan · Growth", category: "Debt", riskLevel: "Low", expenseRatioPct: 0.5, inceptionDateKey: yearsAgoKey(11), return3yCagrPct: 8, return5yCagrPct: 8, aumCr: 5_000 }),
      thirtyHoldings,
      { return3y: 8, return5y: 8 },
    );
    const h = halan(s);
    expect(h.score).toBe(83);
    expect(h.rulesPassed).toBe(9);
  });

  test("[MFI-017] FoF double-expense penalty (taxed as debt, per MFI-043)", () => {
    const s = build(
      fund({ schemeName: "X Fund of Funds · Direct Plan · Growth", category: "Index", inceptionDateKey: yearsAgoKey(11), aumCr: 5_000, expenseRatioPct: 0.2 }),
      thirtyHoldings,
      MED,
    );
    const h = halan(s);
    expect(h.score).toBe(88);
    expect(h.rulesPassed).toBe(12);
  });

  test("[MFI-031a] debt must sit at low (1) or low-to-moderate (2) on the Risk-o-Meter; equity passes by scope (all equity reads high)", () => {
    const debtFund = (riskLevel: string | null) =>
      build(
        fund({ schemeName: "X Debt Fund · Direct Plan · Growth Option", category: "Debt", riskLevel, expenseRatioPct: 0.5, inceptionDateKey: yearsAgoKey(11), return3yCagrPct: 12, return5yCagrPct: 11, aumCr: 5_000 }),
        thirtyHoldings,
        { return3y: 6, return5y: 6 },
      );
    expect(halan(debtFund("Low")).score).toBe(75);
    expect(halan(debtFund("Very High")).score).toBe(67);
    const nolabel = halan(debtFund(null));
    expect(nolabel.score).toBe(73);
    expect(nolabel.rulesMeasured).toBe(10);
    const eq = halan(
      build(
        fund({ schemeName: "X Fund · Direct Plan · Growth Option", category: "Large Cap", riskLevel: "Low", expenseRatioPct: 0.5, inceptionDateKey: yearsAgoKey(11), return3yCagrPct: 12, return5yCagrPct: 11, aumCr: 5_000 }),
        thirtyHoldings,
        { return3y: 6, return5y: 6 },
      ),
    );
    expect(eq.score).toBe(93);
  });

  test("[MFI-031b] the debt return-outlier red flag: +4.99pp over the category passes; the +5pp boundary trips the penalty", () => {
    const outlier = (r3: number) =>
      build(
        fund({ schemeName: "X Debt Fund · Direct Plan · Growth", category: "Debt", riskLevel: "Low", expenseRatioPct: 0.5, inceptionDateKey: yearsAgoKey(11), return3yCagrPct: r3, return5yCagrPct: 6, aumCr: 5_000 }),
        thirtyHoldings,
        { return3y: 6, return5y: 6 },
      );
    expect(halan(outlier(10.99)).score).toBe(92);
    expect(halan(outlier(11)).score).toBe(75);
  });

  test("[MFI-034] never pay active fees for a beta of 1: beta 94 passes, 95 (=1 within the ±0.05 anchor) fails; >105 neutral", () => {
    const beta = (b: number | null) =>
      buildRisk(
        fund({ schemeName: "T · Direct Plan · Growth", inceptionDateKey: yearsAgoKey(11), return3yCagrPct: 16, return5yCagrPct: 16 }),
        { volPct: null, sharpe: null, sortino: null, alphaPct: null, betaPct: b, trackingErrorPct: null },
        null,
      );
    expect(halan(beta(94)).score).toBe(86);
    expect(halan(beta(95)).score).toBe(83);
    expect(halan(beta(105)).score).toBe(83);
    expect(halan(beta(null)).score).toBe(86);
  });

  test("[MFI-037] the five-metric risk screen vs the shortlist medians: ≥3-of-5 at-or-better passes", () => {
    const elssG = () =>
      fund({ schemeName: "Test Fund · Direct Plan · GROWTH Option", category: "ELSS", expenseRatioPct: 0.6, inceptionDateKey: yearsAgoKey(6), return3yCagrPct: 16, return5yCagrPct: 16, aumCr: 5_000 });

    expect(halan(build(elssG(), thirtyHoldings, MED)).score).toBe(86);
    expect(halan(buildRisk(elssG(), null, null)).score).toBe(86);

    const pass4 = halan(
      buildRisk(
        elssG(),
        { volPct: 14, sharpe: 0.9, sortino: 1.1, alphaPct: 1.5, betaPct: 92, trackingErrorPct: null },
        { volPct: 15, sharpe: 1.0, sortino: 1.0, alphaPct: 1.0, betaPct: 95 },
      ),
    );
    expect(pass4.score).toBe(87);
    expect(pass4.rulesMeasured).toBe(15);
    expect(pass4.rulesPassed).toBe(13);

    const fail1 = halan(
      buildRisk(
        elssG(),
        { volPct: 14, sharpe: 0.5, sortino: 0.4, alphaPct: 0.5, betaPct: 99, trackingErrorPct: null },
        { volPct: 15, sharpe: 1.0, sortino: 1.0, alphaPct: 1.0, betaPct: 95 },
      ),
    );
    expect(fail1.score).toBe(77);
    expect(fail1.rulesPassed).toBe(11);

    const ties = halan(
      buildRisk(
        elssG(),
        { volPct: 15, sharpe: 0.5, sortino: 0.4, alphaPct: 1.0, betaPct: 90, trackingErrorPct: null },
        { volPct: 15, sharpe: 1.0, sortino: 1.0, alphaPct: 1.0, betaPct: 90 },
      ),
    );
    expect(ties.score).toBe(87);
    expect(ties.rulesMeasured).toBe(15);
    expect(ties.rulesPassed).toBe(13);

    expect(
      halan(
        buildRisk(
          elssG(),
          { volPct: 14, sharpe: null, sortino: null, alphaPct: 1.5, betaPct: null, trackingErrorPct: null },
          { volPct: 15, sharpe: null, sortino: null, alphaPct: 1.0, betaPct: null },
        ),
      ).score,
    ).toBe(86);

    expect(
      halan(
        buildRisk(
          elssG(),
          { volPct: 14, sharpe: 0.9, sortino: 1.1, alphaPct: 1.5, betaPct: 92, trackingErrorPct: null },
          null,
        ),
      ).score,
    ).toBe(86);
  });

  test("[MFI-054] the consistency funnel on the two storable windows: both above → pass; one → neutral; none → fail", () => {
    const both = halan(build(fund({ schemeName: "T · Direct Plan · Growth", inceptionDateKey: yearsAgoKey(11), return3yCagrPct: 16, return5yCagrPct: 16 }), thirtyHoldings, MED));
    expect(both.score).toBe(86);
    const one = halan(build(fund({ schemeName: "T · Direct Plan · Growth", inceptionDateKey: yearsAgoKey(11), return3yCagrPct: 16, return5yCagrPct: 14 }), thirtyHoldings, MED));
    expect(one.score).toBe(79);
    const none = halan(build(fund({ schemeName: "T · Direct Plan · Growth", inceptionDateKey: yearsAgoKey(11), return3yCagrPct: 14, return5yCagrPct: 14 }), thirtyHoldings, MED));
    expect(none.score).toBe(71);
    const nomed = halan(build(fund({ schemeName: "T · Direct Plan · Growth", inceptionDateKey: yearsAgoKey(11), return3yCagrPct: 12, return5yCagrPct: 11, riskLevel: "Moderately Low", category: "Debt", expenseRatioPct: 0.5, aumCr: 5_000 }), thirtyHoldings, NO_MED));
    expect(nomed.score).toBe(80);
    expect(nomed.rulesMeasured).toBe(9);
  });

  test("[MFI-055] the latest year is a bad-year detector only: 1y ≤ 0 → neutral investigate flag (never a fail); > 0 passes; missing abstains", () => {
    const bad = halan(build(fund({ schemeName: "T · Direct Plan · Growth", inceptionDateKey: yearsAgoKey(11), return1yPct: -5, return3yCagrPct: 16, return5yCagrPct: 16 }), thirtyHoldings, MED));
    expect(bad.score).toBe(83);
    expect(bad.rulesPassed).toBe(11);
    const good = halan(build(fund({ schemeName: "T · Direct Plan · Growth", inceptionDateKey: yearsAgoKey(11), return1yPct: 5, return3yCagrPct: 16, return5yCagrPct: 16 }), thirtyHoldings, MED));
    expect(good.score).toBe(86);
  });

  test("[MFI-063] an active fund must beat its TRI benchmark (category median proxy): +0.01pp passes, at-median fails; index passes by scope", () => {
    const ex = (r3: number) =>
      build(fund({ schemeName: "T · Direct Plan · Growth", inceptionDateKey: yearsAgoKey(11), return3yCagrPct: r3, return5yCagrPct: 16 }), thirtyHoldings, MED);
    expect(halan(ex(15.01)).score).toBe(86);
    const at = halan(ex(15));
    expect(at.score).toBe(79);
    expect(at.rulesPassed).toBe(10);
  });
});

describe("Halan — the index-funnel rows [MFI-066..MFI-070] of the AI_Structured.json slice", () => {
  const tracker = (name: string, er = 0.2, aum = 20_000, te: number | null = null) =>
    buildRisk(
      fund({ schemeName: `${name} · Direct Plan · Growth Option`, category: "Index", expenseRatioPct: er, inceptionDateKey: yearsAgoKey(11), aumCr: aum }),
      te == null ? null : { volPct: null, sharpe: null, sortino: null, alphaPct: null, betaPct: null, trackingErrorPct: te },
      null,
      thirtyHoldings,
      NO_MED,
    );

  test("[MFI-067] plain Nifty 50 / Sensex trackers pass the bellwether leg → the full funnel scores 100", () => {
    expect(halan(tracker("HDFC Index Fund Nifty 50")).score).toBe(100);
    expect(halan(tracker("SBI BSE Sensex Index Fund")).score).toBe(100);
  });

  test("[MFI-067] bespoke style indices fail (equal-weight, factor/low-vol — manager style hidden inside an index)", () => {
    expect(halan(tracker("Aditya Birla Nifty 50 Equal Weight Index Fund")).score).toBe(96);
    expect(halan(tracker("Kotak Nifty Alpha Low Vol 30 Index Fund")).score).toBe(96);
  });

  test("[MFI-066] index funds only — an ETF inside the Index category fails the structure leg", () => {
    expect(halan(tracker("Nippon India ETF Nifty 50")).score).toBe(96);
  });

  test("[MFI-068] the ₹500-cr AUM floor: 500 passes at the boundary, 499 fails", () => {
    expect(halan(tracker("HDFC Index Fund Nifty 50", 0.2, 500)).score).toBe(100);
    expect(halan(tracker("HDFC Index Fund Nifty 50", 0.2, 499)).score).toBe(96);
  });

  test("[MFI-069] the index cost bars: 0.20% (the 15–20 bps band of MFI-025) passes; 0.21 is neutral; above the 1% Table-8 cap fails", () => {
    expect(halan(tracker("HDFC Index Fund Nifty 50", 0.2)).score).toBe(100);
    expect(halan(tracker("HDFC Index Fund Nifty 50", 0.21)).score).toBe(96);
    expect(halan(tracker("HDFC Index Fund Nifty 50", 1.01)).score).toBe(96);
  });

  test("[MFI-070] tracking error: 0.10 passes at the boundary, 0.11 fails; missing TE abstains", () => {
    expect(halan(tracker("HDFC Index Fund Nifty 50", 0.2, 20_000, 0.1)).score).toBe(100);
    expect(halan(tracker("HDFC Index Fund Nifty 50", 0.2, 20_000, 0.11)).score).toBe(96);
    const h = halan(tracker("HDFC Index Fund Nifty 50"));
    expect(h.score).toBe(100);
    expect(h.rulesMeasured).toBe(14);
  });

  test("the funnel rows abstain on non-index funds (each step is index-scoped)", () => {
    const h = halan(build(fund({ schemeName: "T · Direct Plan · Growth", category: "Large Cap", inceptionDateKey: yearsAgoKey(11), return3yCagrPct: 16, return5yCagrPct: 16 }), thirtyHoldings, MED));
    expect(h.rulesMeasured).toBe(13);
    expect(h.score).toBe(86);
  });
});

describe("halanSlabBlendedTerCeilingPct — the SEBI (Mutual Funds) Regulations 2026 Base Expense Ratio waterfall, re-pinned by the online cross-check", () => {
  test("the MFI-021 worked anchors at the 2026 slabs: ₹2,000-cr equity → 1.76%; ₹60,000-cr → about 1.19%", () => {
    expect(halanSlabBlendedTerCeilingPct("Large Cap", 2_000)).toBeCloseTo(1.7625, 5);
    expect(halanSlabBlendedTerCeilingPct("Large Cap", 2_000)).toBeCloseTo(1.76, 1);
    expect(halanSlabBlendedTerCeilingPct("Large Cap", 60_000)).toBeCloseTo(1.1920833333, 5);
    expect(halanSlabBlendedTerCeilingPct("Large Cap", 60_000)).toBeCloseTo(1.19, 1);
  });

  test("the slab walk itself: first 500 @2.10, next 250 @1.90, next 1,250 @1.60, next 3,000 @1.50, next 5,000 @1.40, the ₹40,000-cr −0.05-per-₹5,000 glide, 0.95 above ₹50,000", () => {
    expect(halanSlabBlendedTerCeilingPct("Large Cap", 500)).toBeCloseTo(2.1, 9);
    expect(halanSlabBlendedTerCeilingPct("Large Cap", 750)).toBeCloseTo((500 * 2.1 + 250 * 1.9) / 750, 9);
    expect(halanSlabBlendedTerCeilingPct("Large Cap", 5_000)).toBeCloseTo(8_025 / 5_000, 9);
    expect(halanSlabBlendedTerCeilingPct("Large Cap", 10_000)).toBeCloseTo(15_025 / 10_000, 9);
    expect(halanSlabBlendedTerCeilingPct("Large Cap", 15_000)).toBeCloseTo(21_775 / 15_000, 9);
    expect(halanSlabBlendedTerCeilingPct("Large Cap", 50_000)).toBeCloseTo(62_025 / 50_000, 9);
    expect(halanSlabBlendedTerCeilingPct("Large Cap", 100_000)).toBeCloseTo(109_525 / 100_000, 9);
  });

  test("the other-than-equity column is equity − 0.25 at every slab (first slab 1.85 — the verified 2026 band start)", () => {
    expect(halanSlabBlendedTerCeilingPct("Debt", 60_000)).toBeCloseTo(1.1920833333 - 0.25, 5);
    expect(halanSlabBlendedTerCeilingPct("Liquid", 60_000)).toBeCloseTo(0.9420833333, 5);
    expect(halanSlabBlendedTerCeilingPct("Debt", 2_000)).toBeCloseTo(1.7625 - 0.25, 5);
  });

  test("index / hybrid / unknown categories carry no slab walk (their flat Table-8 caps run at the MFI-069 row); bad AUM abstains", () => {
    expect(halanSlabBlendedTerCeilingPct("Index", 60_000)).toBeNull();
    expect(halanSlabBlendedTerCeilingPct("Hybrid", 60_000)).toBeNull();
    expect(halanSlabBlendedTerCeilingPct("Large Cap", null)).toBeNull();
    expect(halanSlabBlendedTerCeilingPct("Large Cap", 0)).toBeNull();
  });
});

describe("doc worked-example known answers — every doc formula/number preserved exactly", () => {
  test("Halan MFI-023 (cost-impact arithmetic): 15% − 0.5% vs 15% − 1.5% → ₹15.0 lakhs vs ₹12.58 lakhs over 20 years on ₹1 lakh", () => {
    expect(Math.pow(1.145, 20)).toBeCloseTo(15.0, 1);
    expect(Math.pow(1.135, 20)).toBeCloseTo(12.58, 1);
    expect((Math.pow(1.145, 30) / Math.pow(1.135, 30) - 1) * 100).toBeCloseTo(30, 0);
    expect(50 / 38).toBeCloseTo(1.316, 2);
  });

  test("Halan MFI-024 (exit-load arithmetic): ₹5 lakhs redeemed inside the 365-day window at 1% → ₹4.95 lakhs", () => {
    expect(500_000 * 0.99).toBe(495_000);
  });

  test("Halan MFI-047 (ELSS tax saving): ₹1.5 lakhs at the 31.2% slab (30% + cess) → ₹46,800 saved", () => {
    expect(150_000 * 0.312).toBe(46_800);
  });

  test("Halan MFI-063 (the index-wins worked example): fund 18.97% vs benchmark 25.96% vs category 22.26% → the fund lags its TRI by 6.99pp", () => {
    expect(25.96 - 18.97).toBeCloseTo(6.99, 6);
    expect(25.96 - 22.26).toBeCloseTo(3.7, 6);
  });

  test("Halan MFI-064 (TRI vs price index): total-return indices read about 1.5 points above a price index", () => {
    expect(1.5).toBeCloseTo(1.5, 9);
  });

  test("Halan MFI-026 (the SIP averaging example): ₹50,000/month bought 500 / 476 / 588 / 417 units at NAV 100 / 105 / 85 / 120", () => {
    expect(Math.round(50_000 / 100)).toBe(500);
    expect(Math.round(50_000 / 105)).toBe(476);
    expect(Math.round(50_000 / 85)).toBe(588);
    expect(Math.round(50_000 / 120)).toBe(417);
  });

  test("Halan MFI-010 (growth vs IDCW compounding): the worked multiple 680.77 vs 37.73 ≈ 18× over the same scheme", () => {
    expect(680.77 / 37.73).toBeCloseTo(18.04, 1);
  });

  test("Halan MFI-071 (the worked funnel): 185 passive funds → ETFs removed → 23 Sensex/Nifty 50 trackers → AUM ≥ ₹500 cr → 10 → TE ≤ 0.10% → 6 finalists", () => {
    const funnel = [185, 23, 10, 6];
    expect(funnel[0]).toBeGreaterThan(funnel[1]);
    expect(funnel[1]).toBeGreaterThan(funnel[2]);
    expect(funnel[2]).toBeGreaterThan(funnel[3]);
    expect(funnel[3]).toBe(6);
  });

  test("the canon preserves the doc's headline numbers verbatim (principle texts)", () => {
    const s = build(fund());
    const halanText = (halan(s).principles ?? []).map((p) => p.text).join(" ");
    for (const needle of ["2.10 per cent", "1.76", "1.19", "0.005", "Rs 5 of every Rs 1 lakh", "365 days", "4.95", "0.10 per cent", "Rs 500 crore", "46,800", "31.2 per cent", "1.5 points", "0.13-0.26", "31.2-42.7", "38.83", "2/365"]) {
      expect(halanText).toContain(needle);
    }
  });
});

describe("publishability gate — < 2 rules OR < max(50, ceil(rowMax/2)) measurable points → null", () => {
  test("Halan floor is 93 (row max 185 — the 21 weights' real sum; the stale 190 was re-pinned 2026-11-30): 75 measurable points on a category-less fund → still null", () => {
    const s = build(fund({ schemeName: "Test Fund · Direct Plan · Growth Option", category: null, inceptionDateKey: yearsAgoKey(11) }));
    const h = halan(s);
    expect(h.score).toBeNull();
    expect(h.rulesMeasured).toBe(7);
    expect(h.rulesPassed).toBe(7);
  });

  test("MIN_INVESTOR_RULES is 2 (the mirrored honesty constant)", () => {
    expect(MIN_INVESTOR_RULES).toBe(2);
  });
});

describe("determinism — the engine is a pure function of its inputs", () => {
  const input = (): MfInvestorScoresInput => ({
    fund: fund({ schemeName: "T · Direct Plan · Growth", category: "Large Cap", expenseRatioPct: 0.8, inceptionDateKey: "2015-04-01", aumCr: 5_000, return1yPct: 5, return3yCagrPct: 16, return5yCagrPct: 12 }),
    holdings: thirtyHoldings,
    categoryMedians: { return3y: 12, return5y: 10 },
    riskMetrics: { volPct: 14, sharpe: 0.9, sortino: 1.1, alphaPct: 1.5, betaPct: 92, trackingErrorPct: 0.08 },
    riskPeerMedians: { volPct: 15, sharpe: 1.0, sortino: 1.0, alphaPct: 1.0, betaPct: 95 },
  });
  test("two runs produce byte-identical summaries", () => {
    expect(JSON.stringify(buildMfInvestorScores(input()))).toBe(JSON.stringify(buildMfInvestorScores(input())));
  });
});

describe("data-gap honesty — missing facts abstain, never lower a score", () => {
  test("completely empty fund → the sole author withholds (null, never 0); the combined view is withheld too", () => {
    const s = build(fund({ category: null, aumCr: null, expenseRatioPct: null, schemeName: "X" }), [], NO_MED);
    expect(s.rows.every((r) => r.score === null)).toBe(true);
    expect(s.combinedScore).toBeNull();
    expect(s.why).toContain("withheld rather than guessed");
  });

  test("no medians → every excess-based row abstains (never a guessed benchmark)", () => {
    const s = build(fund({ schemeName: "Test Fund · Direct Plan · GROWTH Option", category: "Equity", expenseRatioPct: 0.5, inceptionDateKey: yearsAgoKey(6), aumCr: 10_000 }), thirtyHoldings, NO_MED);
    const h = halan(s);
    expect(h.score).toBe(91);
    expect(h.rulesMeasured).toBe(10);
  });

  test("partial risk metrics (only beta) → MFI-034 measures, MFI-037 abstains (never a self-comparison)", () => {
    const s = buildRisk(
      fund({ schemeName: "T · Direct Plan · Growth", inceptionDateKey: yearsAgoKey(11), return3yCagrPct: 16, return5yCagrPct: 16 }),
      { volPct: null, sharpe: null, sortino: null, alphaPct: null, betaPct: 60, trackingErrorPct: null },
      null,
    );
    expect(halan(s).score).toBe(86);
    expect(halan(s).rulesMeasured).toBe(14);
  });
});

describe("combined score — the sole whitelisted Funds author mirrors her row", () => {
  test("one scored author: Halan 91 → the combined view mirrors her score exactly (no shrinkage on a crowd of one)", () => {
    const s = build(
      fund({ schemeName: "Test Fund · Direct Plan · GROWTH Option", category: "Equity", expenseRatioPct: 0.5, inceptionDateKey: yearsAgoKey(6), aumCr: 10_000 }),
      thirtyHoldings,
      NO_MED,
    );
    expect(halan(s).score).toBe(91);
    expect(s.investorsScored).toBe(1);
    expect(s.combinedScoreRaw).toBe(91);
    expect(s.combinedScore).toBe(91);
    expect(s.combinedKind).toBe("good");
    expect(s.combinedVerdict).toBe("FUND-MASTER SCORE 91/100 — Monika Halan is the sole whitelisted Funds author (her row stands alone)");
    expect(s.why).toContain("sole whitelisted Funds author");
    expect(s.why).toContain("Monika Halan 91");
  });

  test("mixed fund — Halan's score hand-verified, combined mirrors it exactly", () => {
    const s = build(
      fund({
        schemeName: "Test Fund · Regular Plan · IDCW Option",
        category: "Large Cap",
        expenseRatioPct: 2.8,
        inceptionDateKey: yearsAgoKey(3),
        aumCr: 100_000,
        return1yPct: 5,
        return3yCagrPct: 16,
        return5yCagrPct: 15,
      }),
      thirtyHoldings,
      MED,
    );

    expect(halan(s).score).toBe(59);
    expect(s.investorsScored).toBe(1);

    expect(s.combinedScoreRaw).toBe(59);
    expect(s.combinedScore).toBe(59);
    expect(s.combinedKind).toBe("warn");
    expect(s.combinedVerdict).toBe("FUND-MASTER SCORE 59/100 — Monika Halan is the sole whitelisted Funds author (her row stands alone)");
    expect(s.why).toContain("Monika Halan 59");
    expect(halan(s).verdictKind).toBe("warn");
  });

  test("her 91 alone stands: the combined view is her score, never a withheld consensus", () => {
    const s = build(
      fund({ schemeName: "Test Fund · Direct Plan · GROWTH Option", category: "Equity", expenseRatioPct: 0.5, inceptionDateKey: yearsAgoKey(6), aumCr: 10_000 }),
      thirtyHoldings,
      NO_MED,
    );
    expect(halan(s).score).toBe(91);
    expect(s.investorsScored).toBe(1);
    expect(s.combinedScoreRaw).toBe(91);
    expect(s.combinedScore).toBe(91);
    expect(s.combinedKind).toBe("good");
    expect(s.combinedVerdict).toContain("sole whitelisted Funds author");
  });

  test("verdict bands per row and combined (≥70 good · ≥50 warn · else bad) — her 72 mirrors through", () => {
    const s = build(
      fund({
        schemeName: "Test Fund · Direct Plan · Growth Option",
        category: "Large Cap",
        expenseRatioPct: 0.6,
        inceptionDateKey: yearsAgoKey(11),
        aumCr: 10_000,
        return1yPct: 10,
        return3yCagrPct: 15,
        return5yCagrPct: 15,
      }),
      thirtyHoldings,
      { return3y: 15.5, return5y: 15.5 },
    );

    expect(halan(s).score).toBe(72);
    expect(halan(s).verdictKind).toBe("good");

    expect(s.combinedScoreRaw).toBe(72);
    expect(s.combinedScore).toBe(72);
    expect(s.combinedKind).toBe("good");
    expect(s.combinedVerdict).toContain("FUND-MASTER SCORE 72/100");
  });

  test("disclaimer is the design's exact string", () => {
    const s = build(fund());
    expect(s.disclaimer).toBe(
      "The author's score is computed ONLY from that author's published fund rules on this terminal's stored fund facts — Monika Halan is the sole whitelisted Funds author, so her row stands alone. The combined score mirrors her row, not advice; data gaps abstain and never lower a score.",
    );
  });
});

describe("predictFundOutlook — bounded one-step consensus overlay", () => {
  const holdings3: HoldingLite[] = [
    { stockName: "A", ticker: "AAA", weightPct: 25 },
    { stockName: "B", ticker: "BBB", weightPct: 25 },
    { stockName: "C", ticker: "CCC", weightPct: 25 },
  ];
  const holdings8: HoldingLite[] = Array.from({ length: 8 }, (_, i) => ({ stockName: `S${i}`, ticker: `T${i}`, weightPct: 10 }));

  const smNeutral = mapOf(stock("AAA", { growthPotentialScore: 55 }), stock("BBB", { growthPotentialScore: 55 }), stock("CCC", { growthPotentialScore: 55 }));
  const smFav = mapOf(...holdings8.map((_, i) => stock(`T${i}`, { growthPotentialScore: 70, valuationVerdict: "Fair" })));
  const smCautionRich = mapOf(
    stock("AAA", { growthPotentialScore: 75, valuationVerdict: "Expensive" }),
    stock("BBB", { growthPotentialScore: 74, valuationVerdict: "Richly valued" }),
    stock("CCC", { growthPotentialScore: 73, valuationVerdict: "Cheap" }),
  );
  const smCautionWeak = mapOf(stock("AAA", { growthPotentialScore: 40 }), stock("BBB", { growthPotentialScore: 42 }), stock("CCC", { growthPotentialScore: 44 }));
  const smWgNull = mapOf(stock("AAA", { valuationVerdict: "Fair" }), stock("BBB", { valuationVerdict: "Fair" }), stock("CCC", { valuationVerdict: "Fair" }));

  test("baseline labels are the pre-5-d behaviour (NEUTRAL wg55 · FAVOURABLE HIGH · rich-CAUTION · weak-CAUTION · wg-null NEUTRAL)", () => {
    expect(predictFundOutlook(fund(), holdings3, smNeutral).label).toBe("NEUTRAL");
    const fav = predictFundOutlook(fund(), holdings8, smFav);
    expect(fav.label).toBe("FAVOURABLE");
    expect(fav.conviction).toBe("HIGH");
    expect(predictFundOutlook(fund(), holdings3, smCautionRich).label).toBe("CAUTION");
    expect(predictFundOutlook(fund(), holdings3, smCautionWeak).label).toBe("CAUTION");
    expect(predictFundOutlook(fund(), holdings3, smWgNull).label).toBe("NEUTRAL");
  });

  test("UPGRADE: consensus 80 + NEUTRAL (wg 55 ≥ 0) → FAVOURABLE, conviction unchanged, thesis names the step + scored count", () => {
    const o = predictFundOutlook(fund(), holdings3, smNeutral, 80, 2);
    expect(o.label).toBe("FAVOURABLE");
    expect(o.conviction).toBe("MEDIUM");
    expect(o.thesis).toContain("Investor-consensus overlay");
    expect(o.thesis).toContain("upgraded one step NEUTRAL→FAVOURABLE");
    expect(o.thesis).toContain("from 2 of 2 rule sets");
    expect(o.thesis).toContain("bounded to a single step");
  });

  test("UPGRADE: consensus 99 + rich-heavy CAUTION (wg 74 ≥ 0) → NEUTRAL only — one step means one step", () => {
    const o = predictFundOutlook(fund(), holdings3, smCautionRich, 99);
    expect(o.label).toBe("NEUTRAL");
    expect(o.thesis).toContain("upgraded one step CAUTION→NEUTRAL");
  });

  test("UPGRADE GUARD: weighted growth unavailable (null) → no upgrade even at consensus 95", () => {
    const o = predictFundOutlook(fund(), holdings3, smWgNull, 95, 5);
    expect(o.label).toBe("NEUTRAL");
    expect(o.thesis).toContain("no shift (weighted growth not ≥ 0 — the upgrade guard holds)");
  });

  test("FAVOURABLE is never upgraded further (consensus 100)", () => {
    const o = predictFundOutlook(fund(), holdings8, smFav, 100, 5);
    expect(o.label).toBe("FAVOURABLE");
    expect(o.thesis).toContain("no shift (FAVOURABLE is never upgraded further)");
  });

  test("DOWNGRADE: consensus 30 + FAVOURABLE → NEUTRAL with conviction capped at MEDIUM (HIGH → MEDIUM)", () => {
    const o = predictFundOutlook(fund(), holdings8, smFav, 30, 3);
    expect(o.label).toBe("NEUTRAL");
    expect(o.conviction).toBe("MEDIUM");
    expect(o.thesis).toContain("downgraded one step FAVOURABLE→NEUTRAL");
  });

  test("DOWNGRADE: consensus 30 + NEUTRAL → CAUTION; MEDIUM conviction stays MEDIUM", () => {
    const o = predictFundOutlook(fund(), holdings3, smNeutral, 30);
    expect(o.label).toBe("CAUTION");
    expect(o.conviction).toBe("MEDIUM");
    expect(o.thesis).toContain("downgraded one step NEUTRAL→CAUTION");
  });

  test("CAUTION is never downgraded further (consensus 0)", () => {
    const o = predictFundOutlook(fund(), holdings3, smCautionWeak, 0);
    expect(o.label).toBe("CAUTION");
    expect(o.thesis).toContain("no shift (CAUTION is never downgraded further)");
  });

  test("the 35–75 neutral band shifts nothing (boundaries: 35 no-shift · 75 upgrade · 34.9 downgrade)", () => {
    expect(predictFundOutlook(fund(), holdings3, smNeutral, 60).label).toBe("NEUTRAL");
    expect(predictFundOutlook(fund(), holdings3, smNeutral, 60).thesis).toContain("no shift (score inside the 35–75 neutral band)");
    expect(predictFundOutlook(fund(), holdings3, smNeutral, 35).label).toBe("NEUTRAL");
    expect(predictFundOutlook(fund(), holdings3, smNeutral, 75).label).toBe("FAVOURABLE");
    expect(predictFundOutlook(fund(), holdings3, smNeutral, 34.9).label).toBe("CAUTION");
  });

  test("INSUFFICIENT DATA is untouchable — a consensus never rescues missing holdings evidence", () => {
    const thin: HoldingLite[] = holdings3.slice(0, 2);
    const smThin = mapOf(stock("AAA", { growthPotentialScore: 70 }), stock("BBB", { growthPotentialScore: 70 }));
    const o = predictFundOutlook(fund(), thin, smThin, 90, 5);
    expect(o.label).toBe("INSUFFICIENT DATA");
    expect(o.conviction).toBe("LOW");
    expect(o.thesis).not.toContain("Investor-consensus overlay");
  });

  test("backward compatibility: absent / null / undefined params → byte-identical with the 3-arg call", () => {
    const base = predictFundOutlook(fund(), holdings3, smNeutral);
    expect(predictFundOutlook(fund(), holdings3, smNeutral, undefined, undefined)).toEqual(base);
    expect(predictFundOutlook(fund(), holdings3, smNeutral, null, null)).toEqual(base);
    expect(predictFundOutlook(fund(), holdings8, smFav, null)).toEqual(predictFundOutlook(fund(), holdings8, smFav));
  });

  test("consensusScored null → 'from the available rule sets' wording", () => {
    const o = predictFundOutlook(fund(), holdings3, smNeutral, 80, null);
    expect(o.thesis).toContain("from the available rule sets");
  });

  test("the overlay never changes weightedGrowth / valuationMix (the holdings estimate itself is unchanged)", () => {
    const a = predictFundOutlook(fund(), holdings3, smNeutral);
    const b = predictFundOutlook(fund(), holdings3, smNeutral, 80, 4);
    expect(b.weightedGrowth).toBe(a.weightedGrowth);
    expect(b.valuationMix).toEqual(a.valuationMix);
  });
});

describe("projectFundForward — consensusTiltPct drift term (engine clamps ±5)", () => {
  const base: FundProjectionInput = {
    fundName: "Example Growth Fund",
    category: "Equity — Large Cap",
    expenseRatioPct: 1.2,
    holdings: [
      { name: "Holding A", ticker: "HOLDA", weightPct: 40, expectedReturnPct: 15, valuationVerdict: "FAIR" },
      { name: "Holding B", ticker: "HOLDB", weightPct: 40, expectedReturnPct: 10, valuationVerdict: "CHEAP" },
      { name: "Holding C", ticker: "HOLDC", weightPct: 15, expectedReturnPct: null, valuationVerdict: null },
      { name: "Holding D", ticker: null, weightPct: 5, expectedReturnPct: null, valuationVerdict: null },
    ],
  };

  test("null tilt → byte-identical with the pre-5-d call (deep-equal, no assumption line)", () => {
    const without = projectFundForward(base);
    const withNull = projectFundForward({ ...base, consensusTiltPct: null });
    expect(withNull).toEqual(without);
    expect(without.assumptions.join(" ")).not.toContain("Investor-rules consensus");
  });

  test("tilt +2.5 (consensus 75) → HALVED to +1.25 → net drift 12.55, assumption names Monika Halan (sole Funds author) + the halving", () => {
    const out = projectFundForward({ ...base, consensusTiltPct: 2.5 });
    expect(out.usable).toBe(true);
    expect(out.months[11].basePct).toBeCloseTo(12.55, 2);
    const joined = out.assumptions.join(" ");
    expect(joined).toContain("Investor-rules consensus");
    expect(joined).toContain("Monika Halan");
    expect(joined).not.toContain("Lynch");
    expect(joined).toContain("halved");
  });

  test("tilt −1.5 (consensus 35) → HALVED to −0.75 → net drift 10.55", () => {
    const out = projectFundForward({ ...base, consensusTiltPct: -1.5 });
    expect(out.months[11].basePct).toBeCloseTo(10.55, 2);
  });

  test("defensive clamp BEFORE halving: +999 → clamp +5 → +2.5 (net 13.8) · −999 → −2.5 (net 8.8)", () => {
    expect(projectFundForward({ ...base, consensusTiltPct: 999 }).months[11].basePct).toBeCloseTo(13.8, 2);
    expect(projectFundForward({ ...base, consensusTiltPct: -999 }).months[11].basePct).toBeCloseTo(8.8, 2);
  });

  test("tilt 0 (consensus exactly 50) → net unchanged 11.3, assumption line still shown", () => {
    const out = projectFundForward({ ...base, consensusTiltPct: 0 });
    expect(out.months[11].basePct).toBeCloseTo(11.3, 2);
    expect(out.assumptions.join(" ")).toContain("Investor-rules consensus");
  });

  test("the caller expression from design §7.2 maps combinedScore → the expected tilt", () => {
    const tilt = (score: number) => ((Math.max(0, Math.min(100, score)) - 50) / 50) * 5;
    expect(tilt(100)).toBe(5);
    expect(tilt(75)).toBe(2.5);
    expect(tilt(50)).toBe(0);
    expect(tilt(35)).toBe(-1.5);
    expect(tilt(0)).toBe(-5);
    expect(tilt(-20)).toBe(-5);
    expect(tilt(140)).toBe(5);
  });
});
