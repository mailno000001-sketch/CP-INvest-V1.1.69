import { describe, expect, test } from "bun:test";
import { insuranceRules, bankRules, sectorRulesFor } from "../../src/lib/engine/rules/sector-rules";
import { buildRuleFacts, resolveSectorEngine, type LenderCtx } from "../../src/lib/engine/rules/facts";
import { DEFAULT_RULE_CONFIG, RULE_ENGINE_VERSION } from "../../src/lib/engine/rules/config";
import { makeFacts, profile, bankProfile, bankYears, fy } from "./fixtures";
import type { RuleResult, RuleStatus } from "../../src/lib/engine/types";

const byId = (rules: RuleResult[], id: string): RuleResult => {
  const r = rules.find((x) => x.ruleId === id);
  if (!r) throw new Error(`rule ${id} not found`);
  return r;
};

const PROV = {
  quarterLabel: "Q2 FY27",
  sourceUrl: "https://results.example/q2-fy27",
  capturedAt: "2026-10-20T04:00:00.000Z",
  filledKeys: [],
};

describe("INS rules — every zone of every check (owner's wave-3 bands)", () => {
  const c = DEFAULT_RULE_CONFIG.insurance;

  test("config carries the versioned VNB bands (20 strong / 10 weak) and the version bumped", () => {
    expect(c.minVnbMarginPct).toBe(20);
    expect(c.weakVnbMarginPct).toBe(10);
    expect(c.minSolvencyRatio).toBe(1.8);
    expect(c.maxCombinedRatio).toBe(100);
    expect(c.minPremiumGrowthPct).toBe(10);

    expect(RULE_ENGINE_VERSION).toBe("2.6.1");
  });

  test("a strong insurer passes every check (life: EV growth + VNB; solvency)", () => {
    const facts = makeFacts({
      sectorEngineKey: "insurance",
      lenderSnapshot: PROV,
      embeddedValueCr: 42000,
      vnbMarginPct: 28,
      combinedRatioPct: null,
      solvencyRatioPct: 210,
      evGrowthPct: 12,
      bookGrowthPct: 15,
    });
    const rules = insuranceRules(facts, c);
    expect(rules).toHaveLength(5);
    expect(byId(rules, "INS-1").status).toBe("PASS");
    expect(byId(rules, "INS-2").status).toBe("PASS");
    expect(byId(rules, "INS-3").status).toBe("PASS");
    expect(byId(rules, "INS-4").status).toBe("DATA UNAVAILABLE");
    expect(byId(rules, "INS-5").status).toBe("PASS");

    for (const id of ["INS-1", "INS-2", "INS-3", "INS-5"]) {
      expect(byId(rules, id).inputs.some((i) => i.includes("lender-metrics snapshot Q2 FY27"))).toBe(true);
    }

    const ins4 = byId(rules, "INS-4");
    expect(ins4.reason).toContain("not present in the captured data");
    expect(ins4.inputs.some((i) => i.includes("life insurers do not"))).toBe(true);
  });

  test("a strong GENERAL insurer passes on combined ratio + solvency (EV/VNB honestly absent)", () => {
    const facts = makeFacts({
      sectorEngineKey: "insurance",
      lenderSnapshot: PROV,
      embeddedValueCr: null,
      vnbMarginPct: null,
      combinedRatioPct: 94,
      solvencyRatioPct: 195,
      evGrowthPct: null,
      bookGrowthPct: null,
    });
    const rules = insuranceRules(facts, c);
    expect(byId(rules, "INS-4").status).toBe("PASS");
    expect(byId(rules, "INS-5").status).toBe("PASS");
    expect(byId(rules, "INS-1").status).toBe("DATA UNAVAILABLE");
    expect(byId(rules, "INS-2").status).toBe("DATA UNAVAILABLE");
    expect(byId(rules, "INS-3").status).toBe("DATA UNAVAILABLE");
  });

  test("INS-1 EV growth zones: ≥10 pass · 0–10 soft fail (growing, below the bar) · negative the harsh fail", () => {
    const zones: Array<[number, RuleStatus, string]> = [
      [10, "PASS", ""],
      [12, "PASS", ""],
      [9.9, "FAIL", "below the 10.0% compounding bar"],
      [4, "FAIL", "below the 10.0% compounding bar"],
      [-2, "FAIL", "deteriorating"],
    ];
    for (const [v, status, reasonBit] of zones) {
      const rules = insuranceRules(makeFacts({ sectorEngineKey: "insurance", lenderSnapshot: PROV, embeddedValueCr: 42000, evGrowthPct: v }), c);
      const r = byId(rules, "INS-1");
      expect(r.status).toBe(status);
      expect(r.actualValue).toBe(v);
      if (reasonBit) expect(r.reason).toContain(reasonBit);
    }
  });

  test("INS-2 VNB margin zones: ≥20 pass · 10–20 the franchise-bar fail · <10 the weak-franchise fail", () => {
    const zones: Array<[number, RuleStatus, string]> = [
      [20, "PASS", "franchise economics"],
      [24, "PASS", ""],
      [15, "FAIL", "below the 20.0% franchise bar"],
      [9.9, "FAIL", "weak-franchise line"],
      [5, "FAIL", "weak-franchise line"],
    ];
    for (const [v, status, reasonBit] of zones) {
      const rules = insuranceRules(makeFacts({ sectorEngineKey: "insurance", lenderSnapshot: PROV, vnbMarginPct: v }), c);
      const r = byId(rules, "INS-2");
      expect(r.status).toBe(status);
      expect(r.threshold).toContain("≥ 20.0% (strong) · < 10.0% (weak)");
      if (reasonBit) expect(r.reason).toContain(reasonBit);
    }
  });

  test("INS-3 book-growth proxy zones + the labelled-proxy honesty", () => {
    const pass = insuranceRules(makeFacts({ sectorEngineKey: "insurance", lenderSnapshot: PROV, bookGrowthPct: 10 }), c);
    expect(byId(pass, "INS-3").status).toBe("PASS");
    expect(byId(pass, "INS-3").ruleName).toContain("AUM/book-growth proxy");
    expect(byId(pass, "INS-3").formula).toContain("PROXY");
    const fail = insuranceRules(makeFacts({ sectorEngineKey: "insurance", lenderSnapshot: PROV, bookGrowthPct: 6 }), c);
    const r = byId(fail, "INS-3");
    expect(r.status).toBe("FAIL");
    expect(r.reason).toContain("gross written premium is not captured");
  });

  test("INS-4 combined ratio zones: ≤100 pass · 100–110 soft fail · ≥110 the loss-making-underwriting fail", () => {
    const zones: Array<[number, RuleStatus, string]> = [
      [100, "PASS", ""],
      [96, "PASS", ""],
      [100.5, "FAIL", "close to break-even"],
      [105, "FAIL", "close to break-even"],
      [110, "FAIL", "loses more than 10 paise"],
      [125, "FAIL", "loses more than 10 paise"],
    ];
    for (const [v, status, reasonBit] of zones) {
      const rules = insuranceRules(makeFacts({ sectorEngineKey: "insurance", lenderSnapshot: PROV, combinedRatioPct: v }), c);
      const r = byId(rules, "INS-4");
      expect(r.status).toBe(status);
      if (reasonBit) expect(r.reason).toContain(reasonBit);
    }
  });

  test("INS-5 solvency zones: ≥180 (config 1.8×100) pass · 150–180 thin-buffer fail · <150 the IRDAI-floor fail", () => {
    const zones: Array<[number, RuleStatus, string]> = [
      [180, "PASS", ""],
      [210, "PASS", ""],
      [175, "FAIL", "below the 180.0% buffer bar"],
      [150, "FAIL", "regulatory floor; no buffer"],
      [140, "FAIL", "regulatory floor; no buffer"],
    ];
    for (const [v, status, reasonBit] of zones) {
      const rules = insuranceRules(makeFacts({ sectorEngineKey: "insurance", lenderSnapshot: PROV, solvencyRatioPct: v }), c);
      const r = byId(rules, "INS-5");
      expect(r.status).toBe(status);
      expect(r.threshold).toBe("≥ 180.0%");
      if (reasonBit) expect(r.reason).toContain(reasonBit);
    }
  });

  test("without ANY snapshot facts: every rule reads DATA UNAVAILABLE with the honest wording + the sweep hint", () => {
    const rules = insuranceRules(makeFacts({ sectorEngineKey: "insurance" }), c);
    for (const r of rules) {
      expect(r.status).toBe("DATA UNAVAILABLE");
      expect(r.reason).toContain("not present in the captured data");
      expect(r.inputs.some((i) => i.includes("No lender-metrics snapshot on record"))).toBe(true);
      expect(r.inputs.some((i) => i.includes("SWEEP ALL LENDERS"))).toBe(true);
    }
  });
});

describe("insuranceGroup via sectorRulesFor — the verdict ladder now assesses", () => {
  test("all-pass insurer → STRONG FOR SECTOR (was permanently NOT ASSESSABLE before Task 25-c)", () => {
    const facts = makeFacts({
      sectorEngineKey: "insurance",
      lenderSnapshot: PROV,
      embeddedValueCr: 42000,
      vnbMarginPct: 28,
      solvencyRatioPct: 210,
      evGrowthPct: 12,
      bookGrowthPct: 15,
    });
    const { group } = sectorRulesFor(facts, DEFAULT_RULE_CONFIG);
    expect(group.verdict).toBe("STRONG FOR SECTOR");
    expect(group.methodology).toContain("lender-metrics snapshots");
  });

  test("no snapshot → NOT ASSESSABLE with the generic nothing-measurable wording (no insurer-specific lie)", () => {
    const { group } = sectorRulesFor(makeFacts({ sectorEngineKey: "insurance" }), DEFAULT_RULE_CONFIG);
    expect(group.verdict).toBe("NOT ASSESSABLE");
    expect(group.verdictWhy).toContain("No sector-specific inputs measurable");
    expect(group.verdict).not.toContain("NO INSURERS");
  });

  test("mixed record → ADEQUATE / WEAK FOR SECTOR like every other sector engine", () => {

    const weak = makeFacts({
      sectorEngineKey: "insurance", lenderSnapshot: PROV,
      embeddedValueCr: 42000, vnbMarginPct: 5, solvencyRatioPct: 140, evGrowthPct: 12,
    });
    expect(sectorRulesFor(weak, DEFAULT_RULE_CONFIG).group.verdict).toBe("WEAK FOR SECTOR");

    const adequate = makeFacts({
      sectorEngineKey: "insurance", lenderSnapshot: PROV,
      embeddedValueCr: 42000, vnbMarginPct: 25, solvencyRatioPct: 170, evGrowthPct: 12,
    });
    expect(sectorRulesFor(adequate, DEFAULT_RULE_CONFIG).group.verdict).toBe("ADEQUATE FOR SECTOR");
  });
});

function lenderCtx(over: Partial<LenderCtx> = {}): LenderCtx {
  return {
    quarterLabel: "Q2 FY27",
    nimPct: null, casaPct: null, crarPct: null, provisionCoveragePct: null,
    costOfFundsPct: null, creditCostPct: null, loanBookCr: null, aumCr: null, depositCr: null,
    embeddedValueCr: null, vnbMarginPct: null, combinedRatioPct: null, solvencyRatioPct: null,
    prevEmbeddedValueCr: null, prevBookCr: null, gapYears: null,
    sourceUrl: "https://results.example/q2-fy27", capturedAt: "2026-10-20T04:00:00.000Z",
    ...over,
  };
}

describe("buildRuleFacts — the LenderCtx fill-only fallback", () => {
  const bank = bankProfile();

  const fullYears = bankYears();
  const lightYears = fullYears.map((y) =>
    fy({
      ...y,
      nimPct: null, crarPct: null, casaPct: null, provisionCoveragePct: null,
      costOfFundsPct: null, creditCostPct: null, loanBook: null,
    }),
  );

  test("FY cell present → FY WINS (the snapshot never overwrites a served value)", () => {

    const facts = buildRuleFacts(bank, fullYears, undefined, undefined, lenderCtx({ nimPct: 9.9, crarPct: 29, casaPct: 74, depositCr: 9999 }));
    expect(facts.nimPct).toBe(4.2);
    expect(facts.crarPct).toBe(16);
    expect(facts.casaPct).toBe(45);

    const expectedDeposits: number | null = fullYears[fullYears.length - 1].deposits ?? null;
    expect(facts.depositsCr).toBe(expectedDeposits);
    expect(facts.lenderSnapshot?.filledKeys).toEqual([]);
  });

  test("FY cell null (the login-walled cells) → the snapshot FILLS it, and filledKeys names it", () => {
    const facts = buildRuleFacts(bank, lightYears, undefined, undefined, lenderCtx({ nimPct: 3.6, crarPct: 18.5, casaPct: 45, provisionCoveragePct: 72, costOfFundsPct: 4.9, creditCostPct: 0.6, loanBookCr: 260000 }));
    expect(facts.nimPct).toBe(3.6);
    expect(facts.crarPct).toBe(18.5);
    expect(facts.casaPct).toBe(45);
    expect(facts.provisionCoveragePct).toBe(72);
    expect(facts.costOfFundsPct).toBe(4.9);
    expect(facts.creditCostPct).toBe(0.6);
    expect(facts.loanBookCr).toBe(260000);

    expect(facts.gnpaPct).toBe(1.5);
    expect(facts.nnpaPct).toBe(0.6);
    expect(facts.depositsCr).toBe(fullYears[fullYears.length - 1].deposits ?? null);
    expect(facts.lenderSnapshot?.quarterLabel).toBe("Q2 FY27");
    expect(facts.lenderSnapshot?.sourceUrl).toBe("https://results.example/q2-fy27");
    for (const key of ["nimPct", "crarPct", "casaPct", "provisionCoveragePct", "costOfFundsPct", "creditCostPct", "loanBookCr"]) {
      expect(facts.lenderSnapshot?.filledKeys).toContain(key);
    }

    expect(facts.nimAvg5y).toBeNull();
    expect(facts.casaAvg5y).toBeNull();
  });

  test("both null (no snapshot value, no FY cell) → honest null; no ctx at all → exactly the old behaviour", () => {
    const noSnapshotValue = buildRuleFacts(bank, lightYears, undefined, undefined, lenderCtx({ nimPct: 3.6 }));
    expect(noSnapshotValue.crarPct).toBeNull();
    expect(noSnapshotValue.lenderSnapshot?.filledKeys).toEqual(["nimPct"]);
    const noCtx = buildRuleFacts(bank, lightYears);
    expect(noCtx.nimPct).toBeNull();
    expect(noCtx.lenderSnapshot).toBeNull();
  });

  test("NBFC AUM fills the loan-book fact when loanBookCr is absent (the documented equivalent)", () => {
    const nbfc = bankProfile({ industry: "NBFC", ticker: "NBFCX" });
    const facts = buildRuleFacts(nbfc, lightYears, undefined, undefined, lenderCtx({ aumCr: 95000 }));
    expect(facts.loanBookCr).toBe(95000);
    expect(facts.lenderSnapshot?.filledKeys).toContain("loanBookCr");
  });

  test("insurance facts arrive from the ctx and growth annualizes over the parsed gap", () => {
    const insurer = bankProfile({ name: "Star Health and Allied Insurance Company Ltd", industry: "Financials", ticker: "STARHEALTH" });
    const ctx = lenderCtx({
      embeddedValueCr: 42000, vnbMarginPct: 28, solvencyRatioPct: 210,
      prevEmbeddedValueCr: 40500, prevBookCr: 5000000, loanBookCr: 5200000, gapYears: 0.25,
    });
    const facts = buildRuleFacts(insurer, fullYears, undefined, undefined, ctx);
    expect(facts.embeddedValueCr).toBe(42000);
    expect(facts.vnbMarginPct).toBe(28);
    expect(facts.solvencyRatioPct).toBe(210);
    expect(facts.sectorEngineKey).toBe("insurance");

    expect(facts.evGrowthPct).toBeCloseTo((Math.pow(42000 / 40500, 4) - 1) * 100, 6);

    expect(facts.bookGrowthPct).toBeCloseTo((Math.pow(5200000 / 5000000, 4) - 1) * 100, 6);
  });

  test("growth facts abstain without a parsable gap (never an assumed exponent)", () => {
    const insurer = bankProfile({ name: "New India Assurance Company Ltd", industry: "Financials", ticker: "NIACL" });
    const facts = buildRuleFacts(insurer, fullYears, undefined, undefined, lenderCtx({ embeddedValueCr: 42000, prevEmbeddedValueCr: 40500, gapYears: null }));
    expect(facts.embeddedValueCr).toBe(42000);
    expect(facts.evGrowthPct).toBeNull();
    expect(facts.bookGrowthPct).toBeNull();
  });
});

describe("resolveSectorEngine — the insurer NAME backstop (coarse 'Financials' industry strings)", () => {
  test("industry still wins when it carries the signal", () => {
    expect(resolveSectorEngine(profile({ companyType: "financial", industry: "Life Insurance" })).key).toBe("insurance");
    expect(resolveSectorEngine(profile({ companyType: "financial", industry: "Banks - Regional" })).key).toBe("bank");
    expect(resolveSectorEngine(profile({ companyType: "financial", industry: "Credit Services" })).key).toBe("nbfc");
  });
  test("coarse 'Financials' industry + insurance/assurance NAME → the insurance engine (DB reality: LICI, STARHEALTH, NIACL)", () => {
    expect(resolveSectorEngine(profile({ companyType: "financial", industry: "Financials", name: "Life Insurance Corporation Of India" })).key).toBe("insurance");
    expect(resolveSectorEngine(profile({ companyType: "financial", industry: "Financials", name: "Star Health and Allied Insurance Company Ltd" })).key).toBe("insurance");
    expect(resolveSectorEngine(profile({ companyType: "financial", industry: "Financials", name: "New India Assurance Company Ltd" })).key).toBe("insurance");

    expect(resolveSectorEngine(profile({ companyType: "financial", industry: "Financials", name: "Muthoot Finance Ltd" })).key).toBe("nbfc");
    expect(resolveSectorEngine(profile({ companyType: "financial", industry: "Financials", name: "HDFC Bank Limited" })).key).toBe("nbfc");
  });
});

describe("BANK rules compute on snapshot-filled facts (the starved engine wakes up)", () => {
  test("BK-3/7/10/11 move from DATA UNAVAILABLE to real verdicts when the snapshot fills the login-walled cells", () => {
    const c = DEFAULT_RULE_CONFIG.bank;

    const starving = makeFacts({ financial: true, sectorEngineKey: "bank" });
    for (const id of ["BK-3", "BK-7", "BK-10", "BK-11"]) {
      expect(byId(bankRules(starving, c), id).status).toBe("DATA UNAVAILABLE");
    }

    const fed = makeFacts({
      financial: true, sectorEngineKey: "bank", lenderSnapshot: PROV,
      roaPct: 1.2, roePct: 15, nimPct: 3.6, crarPct: 18.5, casaPct: 45, provisionCoveragePct: 72,
      gnpaPct: 1.2, nnpaPct: 0.4, creditCostPct: 0.5, loanGrowth5yPct: 12, depositGrowth5yPct: 14, gnpaTrendPp: -0.3,
    });
    const rules = bankRules(fed, c);
    expect(byId(rules, "BK-3").status).toBe("PASS");
    expect(byId(rules, "BK-7").status).toBe("PASS");
    expect(byId(rules, "BK-10").status).toBe("PASS");
    expect(byId(rules, "BK-11").status).toBe("PASS");

    expect(byId(rules, "BK-3").inputs.some((i) => i.includes("reported regulatory metric"))).toBe(true);

    const weak = makeFacts({
      financial: true, sectorEngineKey: "bank", lenderSnapshot: PROV,
      roaPct: 1.2, roePct: 15, nimPct: 2.5, crarPct: 13, casaPct: 30, provisionCoveragePct: 45,
      gnpaPct: 1.2, nnpaPct: 0.4, creditCostPct: 0.5, loanGrowth5yPct: 12, depositGrowth5yPct: 14, gnpaTrendPp: -0.3,
    });
    const weakRules = bankRules(weak, c);
    expect(byId(weakRules, "BK-3").status).toBe("FAIL");
    expect(byId(weakRules, "BK-7").status).toBe("FAIL");
    expect(byId(weakRules, "BK-10").status).toBe("FAIL");
    expect(byId(weakRules, "BK-11").status).toBe("FAIL");
  });
});
