import type { RuleResult, RuleGroup } from "../types";
import type { RuleFacts } from "./facts";
import type {
  BankEngineConfig,
  NbfcEngineConfig,
  InsuranceEngineConfig,
  ManufacturingEngineConfig,
  ItEngineConfig,
  ConsumerEngineConfig,
  RuleEngineConfig,
} from "./config";
import { tally, numericRule, rule, fmtPct, fmtX, fmtCr } from "./helpers";

import { median } from "../math";

export function bankRules(f: RuleFacts, c: BankEngineConfig): RuleResult[] {
  const engine = "Sector Engine — Banks";
  const L = f.latestLabel;
  return [
    numericRule({
      ruleId: "BK-1",
      ruleName: "Return on assets",
      engine,
      formula: "PAT ÷ total assets ≥ threshold",
      inputs: [`PAT ${L}`, `Total assets ${L}: ${f.latest?.totalAssets != null ? fmtCr(f.latest.totalAssets) : "unavailable"}`],
      bound: "min",
      threshold: c.minRoaPct,
      actualValue: f.roaPct,
      format: fmtPct,
      reasonPass: (v) => `ROA ${v.toFixed(2)}% — a productive balance sheet (1% is a strong bank, 0.5% is mediocre).`,
      reasonFail: (v) => `ROA ${v.toFixed(2)}% — the balance sheet is not productive enough for a franchise lender.`,
      dataPeriod: L,
    }),
    numericRule({
      ruleId: "BK-2",
      ruleName: "Return on equity",
      engine,
      formula: "PAT ÷ average net worth ≥ threshold",
      inputs: [`PAT ${L}`, `Average equity`],
      bound: "min",
      threshold: c.minRoePct,
      actualValue: f.roePct,
      format: fmtPct,
      reasonPass: (v) => `ROE ${v.toFixed(1)}% — above the cost of equity; the book compounds at a premium.`,
      reasonFail: (v) => `ROE ${v.toFixed(1)}% — at or below the cost of equity; growth dilutes rather than creates value.`,
      dataPeriod: L,
    }),
    numericRule({
      ruleId: "BK-3",
      ruleName: "Net interest margin",
      engine,
      formula: "Net interest income ÷ average earning assets ≥ threshold",
      inputs: [`NIM ${L}: reported regulatory metric`],
      bound: "min",
      threshold: c.minNimPct,
      actualValue: f.nimPct,
      format: fmtPct,
      reasonPass: (v) => `NIM ${v.toFixed(2)}% — the spread engine is healthy.`,
      reasonFail: (v) => `NIM ${v.toFixed(2)}% — the spread is too thin to absorb credit costs and still earn a return on equity.`,
      dataPeriod: L,
    }),
    numericRule({
      ruleId: "BK-4",
      ruleName: "Gross NPAs contained",
      engine,
      formula: "Gross non-performing assets ÷ gross advances ≤ threshold",
      inputs: [`GNPA ${L}: reported regulatory metric`, `Loan book ${L}: ${f.loanBookCr !== null ? fmtCr(f.loanBookCr) : "unavailable"}`],
      bound: "max",
      threshold: c.maxGnpaPct,
      actualValue: f.gnpaPct,
      format: fmtPct,
      reasonPass: (v) => `GNPA ${v.toFixed(2)}% — clean book.`,
      reasonFail: (v) => `GNPA ${v.toFixed(2)}% — a significant share of the book is not performing.`,
      dataPeriod: L,
    }),
    numericRule({
      ruleId: "BK-5",
      ruleName: "Net NPAs contained",
      engine,
      formula: "Net NPAs (after provisions) ÷ net advances ≤ threshold",
      inputs: [`NNPA ${L}: reported regulatory metric`],
      bound: "max",
      threshold: c.maxNnpaPct,
      actualValue: f.nnpaPct,
      format: fmtPct,
      reasonPass: (v) => `NNPA ${v.toFixed(2)}% — provisions absorb the problem book.`,
      reasonFail: (v) => `NNPA ${v.toFixed(2)}% — even after provisions, problem assets remain on the books.`,
      dataPeriod: L,
    }),
    numericRule({
      ruleId: "BK-6",
      ruleName: "Credit cost controlled",
      engine,
      formula: "Provisions ÷ average advances ≤ threshold",
      inputs: [`Credit cost ${L}: reported metric`],
      bound: "max",
      threshold: c.maxCreditCostPct,
      actualValue: f.creditCostPct,
      format: fmtPct,
      reasonPass: (v) => `Credit cost ${v.toFixed(2)}% — the annual toll of bad loans is manageable.`,
      reasonFail: (v) => `Credit cost ${v.toFixed(2)}% — provisioning consumes too much of the spread.`,
      dataPeriod: L,
    }),
    numericRule({
      ruleId: "BK-7",
      ruleName: "Capital adequacy (CRAR)",
      engine,
      formula: "Capital-to-risk-weighted-assets ratio ≥ threshold (regulatory floor ≈ 11.5%; a franchise buffer demands more)",
      inputs: [`CRAR ${L}: reported regulatory metric`, `5Y minimum: ${f.crarMin5y !== null ? fmtPct(f.crarMin5y) : "unavailable"}`],
      bound: "min",
      threshold: c.minCrarPct,
      actualValue: f.crarPct,
      format: fmtPct,
      reasonPass: (v) => `CRAR ${v.toFixed(1)}% — capital comfortably above the regulatory floor.`,
      reasonFail: (v) => `CRAR ${v.toFixed(1)}% — too close to the floor; growth will need dilution.`,
      dataPeriod: L,
    }),
    numericRule({
      ruleId: "BK-8",
      ruleName: "Loan book growth",
      engine,
      formula: "5Y CAGR of gross advances ≥ threshold",
      inputs: [`Loan book ${L}: ${f.loanBookCr !== null ? fmtCr(f.loanBookCr) : "unavailable"}`],
      bound: "min",
      threshold: c.minLoanGrowthPct,
      actualValue: f.loanGrowth5yPct,
      format: fmtPct,
      reasonPass: (v) => `Advances compound at ${v.toFixed(1)}%/yr — the franchise grows.`,
      reasonFail: (v) => `Advances compound at ${v.toFixed(1)}%/yr — the balance sheet is stagnant or shrinking.`,
      dataPeriod: f.periodLabel,
    }),
    numericRule({
      ruleId: "BK-9",
      ruleName: "Deposit growth",
      engine,
      formula: "5Y CAGR of total deposits ≥ threshold",
      inputs: [`Deposits ${L}: ${f.depositsCr !== null ? fmtCr(f.depositsCr) : "unavailable"}`],
      bound: "min",
      threshold: c.minDepositGrowthPct,
      actualValue: f.depositGrowth5yPct,
      format: fmtPct,
      reasonPass: (v) => `Deposits compound at ${v.toFixed(1)}%/yr — funding keeps pace with lending.`,
      reasonFail: (v) => `Deposits compound at only ${v.toFixed(1)}%/yr — funding growth is the constraint (or confidence).`,
      dataPeriod: f.periodLabel,
    }),
    numericRule({
      ruleId: "BK-10",
      ruleName: "Low-cost CASA franchise",
      engine,
      formula: "Current + savings deposits ÷ total deposits ≥ threshold",
      inputs: [`CASA ${L}: reported metric`],
      bound: "min",
      threshold: c.minCasaPct,
      actualValue: f.casaPct,
      format: fmtPct,
      reasonPass: (v) => `CASA ${v.toFixed(1)}% — cheap, sticky deposits fund the book (the classic bank moat).`,
      reasonFail: (v) => `CASA ${v.toFixed(1)}% — the deposit base skews expensive/wholesale; margins and stability suffer.`,
      dataPeriod: L,
    }),
    numericRule({
      ruleId: "BK-11",
      ruleName: "Provision coverage",
      engine,
      formula: "Provisions held ÷ gross NPAs ≥ threshold",
      inputs: [`PCR ${L}: reported metric`],
      bound: "min",
      threshold: c.minProvisionCoveragePct,
      actualValue: f.provisionCoveragePct,
      format: fmtPct,
      reasonPass: (v) => `Provision coverage ${v.toFixed(0)}% — the problem book is already paid for.`,
      reasonFail: (v) => `Provision coverage ${v.toFixed(0)}% — future earnings will absorb the uncovered NPAs.`,
      dataPeriod: L,
    }),
    numericRule({
      ruleId: "BK-12",
      ruleName: "Asset quality direction (3Y)",
      engine,
      formula: "GNPA (latest) − GNPA (3 years ago) ≤ 0 — the book must be improving, not deteriorating",
      inputs: [`GNPA ${L}: ${f.gnpaPct !== null ? fmtPct(f.gnpaPct) : "unavailable"}`, `GNPA 3Y ago: ${f.gnpa3yAgo !== null ? fmtPct(f.gnpa3yAgo) : "unavailable"}`],
      bound: "max",
      threshold: 0,
      actualValue: f.gnpaTrendPp,
      format: (v) => `${v >= 0 ? "+" : ""}${v.toFixed(1)} pp`,
      reasonPass: (v) => `GNPA is ${Math.abs(v).toFixed(1)}pp ${v <= 0 ? "below" : "above"} its level 3 years ago — asset quality is ${v <= 0 ? "improving" : "still elevated"}.`,
      reasonFail: (v) => `GNPA is ${v.toFixed(1)}pp HIGHER than 3 years ago — the book is deteriorating.`,
      dataPeriod: f.periodLabel,
    }),
  ];
}

export function nbfcRules(f: RuleFacts, c: NbfcEngineConfig): RuleResult[] {
  const engine = "Sector Engine — NBFC";
  const L = f.latestLabel;
  return [
    numericRule({
      ruleId: "NB-1",
      ruleName: "Return on assets",
      engine,
      formula: "PAT ÷ total assets ≥ threshold",
      inputs: [`PAT ${L}`, `Total assets ${L}`],
      bound: "min",
      threshold: c.minRoaPct,
      actualValue: f.roaPct,
      format: fmtPct,
      reasonPass: (v) => `ROA ${v.toFixed(2)}% — productive assets.`,
      reasonFail: (v) => `ROA ${v.toFixed(2)}% — insufficient asset productivity for a spread business.`,
      dataPeriod: L,
    }),
    numericRule({
      ruleId: "NB-2",
      ruleName: "Return on equity",
      engine,
      formula: "PAT ÷ average net worth ≥ threshold",
      inputs: [`PAT ${L}`, `Average equity`],
      bound: "min",
      threshold: c.minRoePct,
      actualValue: f.roePct,
      format: fmtPct,
      reasonPass: (v) => `ROE ${v.toFixed(1)}% — the book compounds above its cost of equity.`,
      reasonFail: (v) => `ROE ${v.toFixed(1)}% — leverage-heavy model not earning its keep.`,
      dataPeriod: L,
    }),
    numericRule({
      ruleId: "NB-3",
      ruleName: "Interest spread (NIM)",
      engine,
      formula: "Net interest income ÷ average assets ≥ threshold (NBFC spreads exceed bank NIMs by design)",
      inputs: [`NIM ${L}: reported metric`],
      bound: "min",
      threshold: c.minNimPct,
      actualValue: f.nimPct,
      format: fmtPct,
      reasonPass: (v) => `Spread ${v.toFixed(2)}% — risk-pricing power in the chosen niches.`,
      reasonFail: (v) => `Spread ${v.toFixed(2)}% — pricing does not compensate for the credit risk taken.`,
      dataPeriod: L,
    }),
    numericRule({
      ruleId: "NB-4",
      ruleName: "Cost of funds contained",
      engine,
      formula: "Interest expense ÷ average borrowings ≤ threshold",
      inputs: [`Cost of funds ${L}: reported metric`],
      bound: "max",
      threshold: c.maxCostOfFundsPct,
      actualValue: f.costOfFundsPct,
      format: fmtPct,
      reasonPass: (v) => `Cost of funds ${v.toFixed(1)}% — competitive funding access.`,
      reasonFail: (v) => `Cost of funds ${v.toFixed(1)}% — expensive funding squeezes the model's economics.`,
      dataPeriod: L,
    }),
    numericRule({
      ruleId: "NB-5",
      ruleName: "Gross NPAs contained",
      engine,
      formula: "Gross NPAs ÷ gross advances ≤ threshold",
      inputs: [`GNPA ${L}`],
      bound: "max",
      threshold: c.maxGnpaPct,
      actualValue: f.gnpaPct,
      format: fmtPct,
      reasonPass: (v) => `GNPA ${v.toFixed(2)}% — granular book with contained stress.`,
      reasonFail: (v) => `GNPA ${v.toFixed(2)}% — stress is building in the book.`,
      dataPeriod: L,
    }),
    numericRule({
      ruleId: "NB-6",
      ruleName: "Net NPAs contained",
      engine,
      formula: "Net NPAs ÷ net advances ≤ threshold",
      inputs: [`NNPA ${L}`],
      bound: "max",
      threshold: c.maxNnpaPct,
      actualValue: f.nnpaPct,
      format: fmtPct,
      reasonPass: (v) => `NNPA ${v.toFixed(2)}% — provisions absorb stress.`,
      reasonFail: (v) => `NNPA ${v.toFixed(2)}% — unresolved problem assets.`,
      dataPeriod: L,
    }),
    numericRule({
      ruleId: "NB-7",
      ruleName: "Credit cost controlled",
      engine,
      formula: "Provisions ÷ average advances ≤ threshold",
      inputs: [`Credit cost ${L}`],
      bound: "max",
      threshold: c.maxCreditCostPct,
      actualValue: f.creditCostPct,
      format: fmtPct,
      reasonPass: (v) => `Credit cost ${v.toFixed(2)}% — underwriting holds.`,
      reasonFail: (v) => `Credit cost ${v.toFixed(2)}% — expected losses eat the spread.`,
      dataPeriod: L,
    }),
    numericRule({
      ruleId: "NB-8",
      ruleName: "Capital adequacy (CRAR)",
      engine,
      formula: "CRAR ≥ threshold",
      inputs: [`CRAR ${L}`],
      bound: "min",
      threshold: c.minCrarPct,
      actualValue: f.crarPct,
      format: fmtPct,
      reasonPass: (v) => `CRAR ${v.toFixed(1)}% — growth is funded without leverage creep.`,
      reasonFail: (v) => `CRAR ${v.toFixed(1)}% — growth requires fresh capital.`,
      dataPeriod: L,
    }),
    numericRule({
      ruleId: "NB-9",
      ruleName: "AUM growth",
      engine,
      formula: "5Y CAGR of assets under management / loan book ≥ threshold",
      inputs: [`AUM ${L}: ${f.loanBookCr !== null ? fmtCr(f.loanBookCr) : "unavailable"}`],
      bound: "min",
      threshold: c.minAumGrowthPct,
      actualValue: f.loanGrowth5yPct,
      format: fmtPct,
      reasonPass: (v) => `The book compounds at ${v.toFixed(1)}%/yr — the origination machine works.`,
      reasonFail: (v) => `The book compounds at only ${v.toFixed(1)}%/yr — origination is the constraint.`,
      dataPeriod: f.periodLabel,
    }),
    numericRule({
      ruleId: "NB-10",
      ruleName: "Asset quality direction (3Y)",
      engine,
      formula: "GNPA (latest) − GNPA (3 years ago) ≤ 0",
      inputs: [`GNPA ${L}`, `GNPA 3Y ago`],
      bound: "max",
      threshold: 0,
      actualValue: f.gnpaTrendPp,
      format: (v) => `${v >= 0 ? "+" : ""}${v.toFixed(1)} pp`,
      reasonPass: (v) => `GNPA ${v <= 0 ? "improved" : "elevated"} by ${Math.abs(v).toFixed(1)}pp over 3 years.`,
      reasonFail: (v) => `GNPA worsened ${v.toFixed(1)}pp over 3 years — the cycle is turning against the book.`,
      dataPeriod: f.periodLabel,
    }),
  ];
}

export function insuranceRules(f: RuleFacts, c: InsuranceEngineConfig): RuleResult[] {
  const engine = "Sector Engine — Insurance";
  const L = f.lenderSnapshot?.quarterLabel ?? f.latestLabel;

  const prov = f.lenderSnapshot
    ? `Source: lender-metrics snapshot ${f.lenderSnapshot.quarterLabel} (AI-extracted from results coverage${f.lenderSnapshot.sourceUrl ? `, ${f.lenderSnapshot.sourceUrl}` : ""})`
    : "No lender-metrics snapshot on record for this insurer — run the manual lender sweep (SWEEP ALL LENDERS) to capture one";
  const naRule = (ruleId: string, ruleName: string, formula: string, threshold: string, metric: string): RuleResult =>
    rule({
      ruleId,
      ruleName,
      engine,
      formula,
      inputs: [prov, `${metric}: not disclosed in the captured snapshot`],
      threshold,
      actual: "Data unavailable",
      status: "DATA UNAVAILABLE",
      reason:
        "The insurance engine is implemented with version-controlled thresholds, but this metric is not present in the captured data (not disclosed by the source or no snapshot captured yet). It evaluates the moment a snapshot carrying the disclosure exists — until then it is labelled, never guessed.",
      dataPeriod: L,
    });
  return [

    (() => {
      if (f.evGrowthPct === null || f.evGrowthPct === undefined) {
        return naRule("INS-1", "Embedded value growth", "Annualized growth of embedded value between the two most recent quarterly snapshots", `≥ ${fmtPct(c.minPremiumGrowthPct)}`, "Embedded value");
      }
      const v = f.evGrowthPct;
      const pass = v >= c.minPremiumGrowthPct;
      return rule({
        ruleId: "INS-1",
        ruleName: "Embedded value growth",
        engine,
        formula: "((EV latest ÷ EV prior)^(1 ÷ years between snapshots) − 1) × 100 ≥ threshold",
        inputs: [prov, `Embedded value: ${fmtCr(f.embeddedValueCr)}`],
        threshold: `≥ ${fmtPct(c.minPremiumGrowthPct)}`,
        thresholdValue: c.minPremiumGrowthPct,
        actual: fmtPct(v),
        actualValue: v,
        status: pass ? "PASS" : "FAIL",
        reason: pass
          ? `Embedded value compounds at ${v.toFixed(1)}%/yr — the life book's economic engine is growing above the ${fmtPct(c.minPremiumGrowthPct)} bar.`
          : v < 0
            ? `Embedded value SHRANK ${Math.abs(v).toFixed(1)}%/yr — the life book's economic value is deteriorating.`
            : `Embedded value grows only ${v.toFixed(1)}%/yr — positive but below the ${fmtPct(c.minPremiumGrowthPct)} compounding bar.`,
        dataPeriod: L,
      });
    })(),

    (() => {
      if (f.vnbMarginPct === null || f.vnbMarginPct === undefined) {
        return naRule("INS-2", "Value of new business (VNB) margin", "VNB ÷ new business premium", `≥ ${fmtPct(c.minVnbMarginPct)} (strong) · < ${fmtPct(c.weakVnbMarginPct)} (weak)`, "VNB margin");
      }
      const v = f.vnbMarginPct;
      const pass = v >= c.minVnbMarginPct;
      return rule({
        ruleId: "INS-2",
        ruleName: "Value of new business (VNB) margin",
        engine,
        formula: "Value of new business ÷ new business premium ≥ threshold",
        inputs: [prov, `VNB margin: ${fmtPct(v)}`],
        threshold: `≥ ${fmtPct(c.minVnbMarginPct)} (strong) · < ${fmtPct(c.weakVnbMarginPct)} (weak)`,
        thresholdValue: c.minVnbMarginPct,
        actual: fmtPct(v),
        actualValue: v,
        status: pass ? "PASS" : "FAIL",
        reason: pass
          ? `VNB margin ${v.toFixed(1)}% — new business is written at franchise economics (≥ ${fmtPct(c.minVnbMarginPct)}).`
          : v < c.weakVnbMarginPct
            ? `VNB margin only ${v.toFixed(1)}% — new business barely creates value (below the ${fmtPct(c.weakVnbMarginPct)} weak-franchise line).`
            : `VNB margin ${v.toFixed(1)}% — positive but below the ${fmtPct(c.minVnbMarginPct)} franchise bar; growth is bought, not earned.`,
        dataPeriod: L,
      });
    })(),

    (() => {
      if (f.bookGrowthPct === null || f.bookGrowthPct === undefined) {
        return naRule("INS-3", "Premium growth (AUM/book-growth proxy)", "Annualized growth of the disclosed loan book / AUM between the two most recent quarterly snapshots ≥ threshold (a labelled PROXY — gross written premium itself is not captured)", `≥ ${fmtPct(c.minPremiumGrowthPct)}`, "Loan book / AUM on two consecutive snapshots");
      }
      const v = f.bookGrowthPct;
      const pass = v >= c.minPremiumGrowthPct;
      return rule({
        ruleId: "INS-3",
        ruleName: "Premium growth (AUM/book-growth proxy)",
        engine,
        formula: "((Book latest ÷ Book prior)^(1 ÷ years between snapshots) − 1) × 100 ≥ threshold — a labelled PROXY for premium growth (GWP is not captured)",
        inputs: [prov, `Book growth: ${fmtPct(v)}`],
        threshold: `≥ ${fmtPct(c.minPremiumGrowthPct)}`,
        thresholdValue: c.minPremiumGrowthPct,
        actual: fmtPct(v),
        actualValue: v,
        status: pass ? "PASS" : "FAIL",
        reason: pass
          ? `The book compounds at ${v.toFixed(1)}%/yr (annualized between snapshots) — demand keeps pace with the ${fmtPct(c.minPremiumGrowthPct)} bar. Proxy, honestly labelled: gross written premium is not captured.`
          : `The book compounds at only ${v.toFixed(1)}%/yr — below the ${fmtPct(c.minPremiumGrowthPct)} demand bar. Proxy, honestly labelled: gross written premium is not captured.`,
        dataPeriod: L,
      });
    })(),

    (() => {
      if (f.combinedRatioPct === null || f.combinedRatioPct === undefined) {
        return naRule("INS-4", "Combined ratio (general insurance)", "Incurred losses + expenses ÷ earned premium ≤ threshold", `≤ ${fmtPct(c.maxCombinedRatio)}`, "Combined ratio (general insurers disclose it; life insurers do not)");
      }
      const v = f.combinedRatioPct;
      const pass = v <= c.maxCombinedRatio;
      return rule({
        ruleId: "INS-4",
        ruleName: "Combined ratio (general insurance)",
        engine,
        formula: "(Incurred losses + operating expenses) ÷ earned premium ≤ threshold — under 100% means the underwriting itself earns money",
        inputs: [prov, `Combined ratio: ${fmtPct(v)}`],
        threshold: `≤ ${fmtPct(c.maxCombinedRatio)}`,
        thresholdValue: c.maxCombinedRatio,
        actual: fmtPct(v),
        actualValue: v,
        status: pass ? "PASS" : "FAIL",
        reason: pass
          ? `Combined ratio ${v.toFixed(1)}% — the underwriting account earns money before any investment income.`
          : v >= 110
            ? `Combined ratio ${v.toFixed(1)}% — underwriting loses more than 10 paise per rupee of premium; the business depends on investment income.`
            : `Combined ratio ${v.toFixed(1)}% — marginally above the 100% line; underwriting is close to break-even.`,
        dataPeriod: L,
      });
    })(),

    (() => {
      if (f.solvencyRatioPct === null || f.solvencyRatioPct === undefined) {
        return naRule("INS-5", "Solvency ratio", "Available solvency margin ÷ required solvency margin (IRDAI regulatory floor 150%)", `≥ ${fmtPct(c.minSolvencyRatio * 100)}`, "Solvency ratio");
      }
      const v = f.solvencyRatioPct;
      const pass = v >= c.minSolvencyRatio * 100;
      return rule({
        ruleId: "INS-5",
        ruleName: "Solvency ratio",
        engine,
        formula: "Available solvency margin ÷ required solvency margin ≥ threshold (IRDAI regulatory floor 150%; the versioned bar demands a management buffer above it)",
        inputs: [prov, `Solvency ratio: ${fmtPct(v)} (IRDAI floor: 150%)`],
        threshold: `≥ ${fmtPct(c.minSolvencyRatio * 100)}`,
        thresholdValue: c.minSolvencyRatio * 100,
        actual: fmtPct(v),
        actualValue: v,
        status: pass ? "PASS" : "FAIL",
        reason: pass
          ? `Solvency ${v.toFixed(0)}% — comfortably above the IRDAI 150% floor with a management buffer (≥ ${fmtPct(c.minSolvencyRatio * 100)}).`
          : v <= 150
            ? `Solvency ${v.toFixed(0)}% — at or near the IRDAI 150% regulatory floor; no buffer for shocks or growth.`
            : `Solvency ${v.toFixed(0)}% — above the IRDAI floor but below the ${fmtPct(c.minSolvencyRatio * 100)} buffer bar.`,
        dataPeriod: L,
      });
    })(),
  ];
}

export function manufacturingRules(f: RuleFacts, c: ManufacturingEngineConfig): RuleResult[] {
  const engine = "Sector Engine — Manufacturing & Asset-Based";
  const L = f.latestLabel;

  const fcfDisclosed = f.fcfDisclosedYears ?? f.yearsCount;
  return [
    numericRule({
      ruleId: "MF-1",
      ruleName: "ROCE on the asset base",
      engine,
      formula: "EBIT ÷ average capital employed ≥ threshold",
      inputs: [`EBIT ${L}`, `Capital employed (equity + debt)`],
      bound: "min",
      threshold: c.minRocePct,
      actualValue: f.rocePct,
      format: fmtPct,
      reasonPass: (v) => `ROCE ${v.toFixed(1)}% — the asset base earns a real return.`,
      reasonFail: (v) => `ROCE ${v.toFixed(1)}% — capital tied up in plants is not earning its keep.`,
      dataPeriod: L,
    }),
    numericRule({
      ruleId: "MF-2",
      ruleName: "ROIC after tax",
      engine,
      formula: "EBIT × (1 − tax) ÷ invested capital ≥ threshold",
      inputs: [`EBIT ${L}`, `Invested capital`],
      bound: "min",
      threshold: c.minRoicPct,
      actualValue: f.roicPct,
      format: fmtPct,
      reasonPass: (v) => `ROIC ${v.toFixed(1)}% — value is created per unit of reinvestment.`,
      reasonFail: (v) => `ROIC ${v.toFixed(1)}% — growth consumes capital without creating proportional value.`,
      dataPeriod: L,
    }),
    numericRule({
      ruleId: "MF-3",
      ruleName: "Asset turnover retained",
      engine,
      formula: "Latest (revenue ÷ total assets) ÷ 5Y average ≥ threshold",
      inputs: [`Asset turnover ${L}: ${f.assetTurnoverLatest !== null ? fmtX(f.assetTurnoverLatest) : "unavailable"}`, `5Y average: ${f.assetTurnoverAvg5y !== null ? fmtX(f.assetTurnoverAvg5y) : "unavailable"}`],
      bound: "min",
      threshold: c.minAssetTurnoverRetention,
      actualValue: f.assetTurnoverLatest !== null && f.assetTurnoverAvg5y !== null && f.assetTurnoverAvg5y > 0
        ? f.assetTurnoverLatest / f.assetTurnoverAvg5y
        : null,
      format: fmtX,
      reasonPass: (v) => `Asset turnover at ${v.toFixed(2)}× its own 5Y average — the base is being sweated, not bloating.`,
      reasonFail: (v) => `Asset turnover at only ${v.toFixed(2)}× its average — capital intensity is creeping up while revenue lags.`,
      dataPeriod: f.periodLabel,
    }),
    numericRule({
      ruleId: "MF-4",
      ruleName: "Debt contained",
      engine,
      formula: "Total debt ÷ equity ≤ threshold",
      inputs: [`Debt ${L}`, `Equity ${L}`],
      bound: "max",
      threshold: c.maxDebtToEquity,
      actualValue: f.debtToEquity,
      format: fmtX,
      reasonPass: (v) => `D/E ${v.toFixed(2)}× — the asset base is not hostage to lenders.`,
      reasonFail: (v) => `D/E ${v.toFixed(2)}× — a cyclical downturn plus this leverage is how manufacturers die.`,
      dataPeriod: L,
    }),
    numericRule({
      ruleId: "MF-5",
      ruleName: "Working capital adequate",
      engine,
      formula: "Current assets ÷ current liabilities ≥ threshold",
      inputs: [`Current assets ${L}`, `Current liabilities ${L}`],
      bound: "min",
      threshold: c.minCurrentRatio,
      actualValue: f.currentRatio,
      format: fmtX,
      reasonPass: (v) => `Current ratio ${v.toFixed(2)}× — the operating cycle self-funds.`,
      reasonFail: (v) => `Current ratio ${v.toFixed(2)}× — working capital needs external funding.`,
      dataPeriod: L,
    }),
    numericRule({
      ruleId: "MF-6",
      ruleName: "FCF-positive years",
      engine,
      formula: `Years with FCF > 0 ≥ ${c.minFcfPositiveYears} of the disclosed-FCF window (a record that never disclosed FCF abstains rather than accuse)`,
      inputs: [
        `FCF > 0 in ${f.fcfPositiveYears} of ${fcfDisclosed} disclosed FCF years`,
        fcfDisclosed === f.yearsCount
          ? `FCF disclosed in every year of ${f.periodLabel}`
          : `FCF disclosed in ${fcfDisclosed} of ${f.yearsCount} years on record — the count reflects disclosed years only`,
      ],
      bound: "min",
      threshold: c.minFcfPositiveYears,
      actualValue: f.fcfPositiveYears,
      format: (v) => `${Math.round(v)} of ${fcfDisclosed} disclosed yrs`,
      reasonPass: (v) => `FCF positive in ${Math.round(v)} years — capex cycles are funded from operations.`,
      reasonFail: (v) => `FCF positive in only ${Math.round(v)} years — capex repeatedly outruns the P&L.`,
      notApplicable: fcfDisclosed === 0,
      reasonNa: "Free cash flow was never disclosed in the stored record — abstain rather than accuse (the persistence count would be a vacuous 0).",
      dataPeriod: f.periodLabel,
    }),
    numericRule({
      ruleId: "MF-7",
      ruleName: "Interest coverage",
      engine,
      formula: "EBIT ÷ interest expense ≥ 3× (manufacturing cyclical buffer)",
      inputs: [`EBIT ${L}`, `Interest ${L}`],
      bound: "min",
      threshold: 3,
      actualValue: f.interestCoverage,
      format: fmtX,
      reasonPass: (v) => `Coverage ${v.toFixed(1)}× — the cycle can turn without breaking debt service.`,
      reasonFail: (v) => `Coverage ${v.toFixed(1)}× — a normal cycle would stress debt service.`,
      dataPeriod: L,
    }),
  ];
}

export function itRules(f: RuleFacts, c: ItEngineConfig): RuleResult[] {
  const engine = "Sector Engine — IT Services";
  const L = f.latestLabel;

  const fcfDisclosed = f.fcfDisclosedYears ?? f.yearsCount;
  return [
    numericRule({
      ruleId: "IT-1",
      ruleName: "Revenue growth",
      engine,
      formula: "5Y revenue CAGR ≥ threshold",
      inputs: [`Revenue ${f.periodLabel}`],
      bound: "min",
      threshold: c.minRevenueCagr5yPct,
      actualValue: f.revenueCagr5y,
      format: fmtPct,
      reasonPass: (v) => `Revenue compounds at ${v.toFixed(1)}%/yr — demand and pricing hold.`,
      reasonFail: (v) => `Revenue compounds at only ${v.toFixed(1)}%/yr — the machine is slowing.`,
      dataPeriod: f.periodLabel,
    }),
    numericRule({
      ruleId: "IT-2",
      ruleName: "EBIT margin",
      engine,
      formula: "EBIT ÷ revenue ≥ threshold",
      inputs: [`EBIT ${L}`, `Revenue ${L}`],
      bound: "min",
      threshold: c.minEbitMarginPct,
      actualValue: f.ebitMarginPct,
      format: fmtPct,
      reasonPass: (v) => `EBIT margin ${v.toFixed(1)}% — pricing holds above people-cost inflation.`,
      reasonFail: (v) => `EBIT margin ${v.toFixed(1)}% — the commoditization grind is visible.`,
      dataPeriod: L,
    }),
    numericRule({
      ruleId: "IT-3",
      ruleName: "ROIC (asset-light discipline)",
      engine,
      formula: "EBIT × (1 − tax) ÷ invested capital ≥ threshold (asset-light ⇒ should be high)",
      inputs: [`EBIT ${L}`, `Invested capital`],
      bound: "min",
      threshold: c.minRoicPct,
      actualValue: f.roicPct,
      format: fmtPct,
      reasonPass: (v) => `ROIC ${v.toFixed(1)}% — capital-light economics at work.`,
      reasonFail: (v) => `ROIC ${v.toFixed(1)}% — for an asset-light model, capital efficiency is underwhelming.`,
      dataPeriod: L,
    }),
    numericRule({
      ruleId: "IT-4",
      ruleName: "Client concentration contained",
      engine,
      formula: "Largest client's share of revenue ≤ threshold",
      inputs: [`Top client share ${L}: reported concentration metric`],
      bound: "max",
      threshold: c.maxClientTopPct,
      actualValue: f.clientTopPct,
      format: fmtPct,
      reasonPass: (v) => `Top client at ${v.toFixed(1)}% of revenue — no single account can wound the business.`,
      reasonFail: (v) => `Top client at ${v.toFixed(1)}% of revenue — one relationship materially steers the P&L.`,
      dataPeriod: L,
    }),
    numericRule({
      ruleId: "IT-5",
      ruleName: "Employee cost contained",
      engine,
      formula: "Employee costs ÷ revenue ≤ threshold",
      inputs: [`Employee cost share ${L}: reported metric`],
      bound: "max",
      threshold: c.maxEmployeeCostPct,
      actualValue: f.employeeCostPct,
      format: fmtPct,
      reasonPass: (v) => `People costs at ${v.toFixed(1)}% of revenue — pyramid and utilisation work.`,
      reasonFail: (v) => `People costs at ${v.toFixed(1)}% of revenue — the delivery model absorbs too much.`,
      dataPeriod: L,
    }),
    numericRule({
      ruleId: "IT-6",
      ruleName: "Cash conversion",
      engine,
      formula: "5Y average CFO ÷ PAT ≥ threshold",
      inputs: [`CFO/PAT: last 5 years`],
      bound: "min",
      threshold: c.minCfoToPat,
      actualValue: f.cfoPatAvg5y,
      format: fmtX,
      reasonPass: (v) => `CFO/PAT averages ${v.toFixed(2)}× — services billing converts to cash cleanly.`,
      reasonFail: (v) => `CFO/PAT averages ${v.toFixed(2)}× — receivables (or unbilled work) are building.`,
      dataPeriod: f.periodLabel,
    }),
    numericRule({
      ruleId: "IT-7",
      ruleName: "FCF consistency",
      engine,
      formula: `FCF-positive years ≥ ${c.minFcfPositiveYearsPct}% of the disclosed-FCF window (a record that never disclosed FCF abstains rather than accuse)`,
      inputs: [
        `FCF > 0 in ${f.fcfPositiveYears} of ${fcfDisclosed} disclosed FCF years`,
        fcfDisclosed === f.yearsCount
          ? `FCF disclosed in every year of ${f.periodLabel}`
          : `FCF disclosed in ${fcfDisclosed} of ${f.yearsCount} years on record — the ratio reflects disclosed years only`,
      ],
      bound: "min",
      threshold: c.minFcfPositiveYearsPct,
      actualValue: fcfDisclosed > 0 ? (f.fcfPositiveYears / fcfDisclosed) * 100 : null,
      format: (v) => `${fmtPct(v)} of years`,
      reasonPass: (v) => `FCF positive ${v.toFixed(0)}% of disclosed-FCF years — a structurally cash-generative model.`,
      reasonFail: (v) => `FCF positive only ${v.toFixed(0)}% of disclosed-FCF years — unusual for services; investigate capex classification.`,
      notApplicable: fcfDisclosed === 0,
      reasonNa: "Free cash flow was never disclosed in the stored record — abstain rather than accuse (the persistence ratio would be a vacuous 0%).",
      dataPeriod: f.periodLabel,
    }),
    numericRule({
      ruleId: "IT-8",
      ruleName: "FCF margin",
      engine,
      formula: "FCF ÷ revenue ≥ 10% (services economics)",
      inputs: [`FCF ${L}`, `Revenue ${L}`],
      bound: "min",
      threshold: 10,
      actualValue: f.fcfMarginPct,
      format: fmtPct,
      reasonPass: (v) => `FCF margin ${v.toFixed(1)}% — after all capex, cash still gushes.`,
      reasonFail: (v) => `FCF margin only ${v.toFixed(1)}% — thin for an asset-light model.`,
      dataPeriod: L,
    }),
  ];
}

export function consumerRules(f: RuleFacts, c: ConsumerEngineConfig): RuleResult[] {
  const engine = "Sector Engine — Consumer";
  const L = f.latestLabel;

  const cn2Series = f.marginSeriesPct?.ebitda;
  const cn2Robust = cn2Series !== undefined;
  const cn2Norm = cn2Robust ? median(cn2Series) : null;
  const cn2Stability = cn2Robust
    ? f.ebitdaMarginPct !== null && cn2Norm !== null && cn2Norm > 0
      ? f.ebitdaMarginPct / cn2Norm
      : null
    : f.ebitdaMarginRetention;
  const na = (ruleId: string, ruleName: string, why: string): RuleResult =>
    rule({
      ruleId,
      ruleName,
      engine,
      formula: "Volume growth = unit sales growth (requires a volume/price split of revenue)",
      inputs: ["Volume and price components: not split in this dataset"],
      threshold: "—",
      actual: "Data unavailable",
      status: "DATA UNAVAILABLE",
      reason: why,
      dataPeriod: L,
    });
  return [
    numericRule({
      ruleId: "CN-1",
      ruleName: "Revenue growth (10Y)",
      engine,
      formula: "10Y revenue CAGR ≥ threshold",
      inputs: [`Revenue ${f.periodLabel}`],
      bound: "min",
      threshold: c.minRevenueCagr10yPct,
      actualValue: f.revenueCagr10y,
      format: fmtPct,
      reasonPass: (v) => `Revenue compounds at ${v.toFixed(1)}%/yr — brand + distribution + pricing all work.`,
      reasonFail: (v) => `Revenue compounds at only ${v.toFixed(1)}%/yr — the franchise is not compounding demand.`,
      dataPeriod: f.periodLabel,
    }),
    numericRule({
      ruleId: "CN-2",
      ruleName: "Margin stability",
      engine,

      formula: cn2Robust
        ? "Latest EBITDA margin ÷ 10Y MEDIAN EBITDA margin (the outlier-proof norm — one shock year cannot move it) ≥ threshold"
        : "Latest EBITDA margin ÷ 10Y average ≥ threshold",
      inputs: [
        `EBITDA margin ${L}: ${f.ebitdaMarginPct !== null ? fmtPct(f.ebitdaMarginPct) : "unavailable"}`,
        cn2Robust
          ? `10Y median (outlier-proof norm): ${cn2Norm !== null ? fmtPct(cn2Norm) : "unavailable"}`
          : "10Y average",
      ],
      bound: "min",
      threshold: c.minMarginStability,
      actualValue: cn2Stability,
      format: fmtX,
      reasonPass: (v) =>
        cn2Robust
          ? `Margins at ${v.toFixed(2)}× their own decade MEDIAN (the outlier-proof norm — one shock year cannot swing this leg) — brand equity holds pricing.`
          : `Margins at ${v.toFixed(2)}× their own average — brand equity holds pricing.`,
      reasonFail: (v) =>
        cn2Robust
          ? `Margins at ${v.toFixed(2)}× their decade MEDIAN (the outlier-proof norm) — competition or input costs are eating the brand premium.`
          : `Margins at ${v.toFixed(2)}× their average — competition or input costs are eating the brand premium.`,
      dataPeriod: f.periodLabel,
    }),
    numericRule({
      ruleId: "CN-3",
      ruleName: "ROCE (brand economics)",
      engine,
      formula: "EBIT ÷ average capital employed ≥ threshold (brands should be capital-light and high-return)",
      inputs: [`EBIT ${L}`, `Capital employed`],
      bound: "min",
      threshold: c.minRocePct,
      actualValue: f.rocePct,
      format: fmtPct,
      reasonPass: (v) => `ROCE ${v.toFixed(1)}% — the brand earns a premium on capital.`,
      reasonFail: (v) => `ROCE ${v.toFixed(1)}% — for a consumer franchise, capital efficiency is the tell; this is weak.`,
      dataPeriod: L,
    }),
    numericRule({
      ruleId: "CN-4",
      ruleName: "FCF conversion",
      engine,
      formula: "5Y average FCF ÷ PAT ≥ threshold",
      inputs: [`FCF/PAT: last 5 years`],
      bound: "min",
      threshold: c.minFcfConversion,
      actualValue: f.fcfPatAvg5y,
      format: fmtX,
      reasonPass: (v) => `FCF/PAT ${v.toFixed(2)}× — profits are cash; distribution is real.`,
      reasonFail: (v) => `FCF/PAT only ${v.toFixed(2)}× — growth capex or working capital absorbs the franchise's cash.`,
      dataPeriod: f.periodLabel,
    }),
    rule({
      ruleId: "CN-5",
      ruleName: "Brand & distribution indicator",
      engine,
      formula: "Documented moat score (0–10) — an INPUT, curated and labelled, not computed",
      inputs: [`moatScore on profile: ${f.moatScore !== null ? `${f.moatScore}/10` : "not documented"}`, "Source: profile.moatNotes"],
      threshold: `≥ ${c.minMoatScore}/10`,
      thresholdValue: c.minMoatScore,
      actual: f.moatScore !== null ? `${f.moatScore}/10` : "not documented",
      actualValue: f.moatScore,
      status: f.moatScore === null ? "DATA UNAVAILABLE" : f.moatScore >= c.minMoatScore ? "PASS" : "FAIL",
      reason:
        f.moatScore === null
          ? "No documented moat assessment on the profile."
          : f.moatScore >= c.minMoatScore
            ? `Documented brand/distribution strength ${f.moatScore}/10 — challengeable, labelled as a curated input.`
            : `Documented brand/distribution strength only ${f.moatScore}/10 — the qualitative franchise case is weak.`,
      dataPeriod: "Company profile (as of dataset date)",
    }),
    na(
      "CN-6",
      "Volume growth (where available)",
      "This dataset does not split revenue into volume and price, so volume growth cannot be computed. The rule exists and reads DATA UNAVAILABLE — never a guess, never silently dropped."
    ),
    na(
      "CN-7",
      "Pricing realization (where available)",
      "Pricing realization requires the same volume/price split; unavailable here. Revenue growth + margin stability (CN-1, CN-2) carry the burden until such data exists."
    ),
  ];
}

export function sectorRulesFor(f: RuleFacts, c: RuleEngineConfig): { rules: RuleResult[]; group: RuleGroup } {
  switch (f.sectorEngineKey) {
    case "bank": {
      const rules = bankRules(f, c.bank);
      return { rules, group: sectorGroup("bank", "Sector Engine — Banks", rules) };
    }
    case "nbfc": {
      const rules = nbfcRules(f, c.nbfc);
      return { rules, group: sectorGroup("nbfc", "Sector Engine — NBFC", rules) };
    }
    case "insurance": {

      const rules = insuranceRules(f, c.insurance);
      return { rules, group: sectorGroup("insurance", "Sector Engine — Insurance", rules) };
    }
    case "it": {
      const rules = itRules(f, c.it);
      return { rules, group: sectorGroup("it", "Sector Engine — IT Services", rules) };
    }
    case "consumer": {
      const rules = consumerRules(f, c.consumer);
      return { rules, group: sectorGroup("consumer", "Sector Engine — Consumer", rules) };
    }
    case "manufacturing":
    default: {
      const rules = manufacturingRules(f, c.manufacturing);
      return { rules, group: sectorGroup("manufacturing", "Sector Engine — Manufacturing & Asset-Based", rules) };
    }
  }
}

const SECTOR_METHODOLOGY: Record<string, string> = {
  bank: "Banks are judged on the metrics a bank balance sheet actually exposes: ROA, ROE, NIM, GNPA, NNPA, credit cost, CRAR (capital adequacy), loan growth, deposit growth, CASA and provision coverage, plus the 3-year direction of asset quality. Ratios that mislead for banks (current ratio, D/E on deposits, EBITDA) are excluded HERE by design — they run in the general engines with NOT APPLICABLE markers.",
  nbfc: "NBFCs get the lender lens with NBFC economics: ROA, ROE, NIM (spread), cost of funds, GNPA/NNPA, credit cost, CRAR and AUM growth. Higher spreads and higher leverage than banks are expected — the thresholds encode that.",
  insurance: "Insurers are judged on the metrics their disclosures actually expose: embedded value growth and the VNB margin (life), the combined ratio (general), the solvency ratio against the IRDAI 150% floor, and book growth as a labelled premium-growth proxy. These metrics live in quarterly lender-metrics snapshots (AI-extracted from results coverage, sanity-banded, manual sweep) — without a snapshot every rule reads DATA UNAVAILABLE by name; with one, every threshold is version-controlled and shown.",
  it: "IT services are judged as people-businesses with asset-light economics: revenue growth, EBIT margin, ROIC (must be HIGH — capital-light), client concentration, employee-cost share, cash conversion (CFO/PAT), FCF consistency and FCF margin.",
  consumer: "Consumer franchises are judged on demand compounding (revenue growth), pricing power (margin stability — T3.3: CN-2 judges the latest EBITDA margin against the outlier-proof 10-year MEDIAN, so one shock year cannot swing the verdict), brand economics (ROCE, FCF conversion) and the documented brand/distribution indicator. Volume growth and pricing realization are evaluated ONLY where available — here they read DATA UNAVAILABLE by name.",
  manufacturing: "Manufacturing and asset-based businesses (incl. energy, materials, autos, pharma, telecom, industrials in this dataset) are judged on capital productivity: ROCE, ROIC, asset-turnover retention, debt, working capital, FCF-positive years and interest coverage with a cyclical buffer.",
};

function sectorGroup(key: string, engine: string, rules: RuleResult[]): RuleGroup {
  const counts = tally(rules);
  const evaluable = counts.passed + counts.failed;
  const verdict = (() => {
    if (evaluable === 0) return "NOT ASSESSABLE";
    if (counts.failed === 0) return "STRONG FOR SECTOR";
    if (counts.failed <= Math.max(1, Math.floor(evaluable * 0.25))) return "ADEQUATE FOR SECTOR";
    return "WEAK FOR SECTOR";
  })();
  const verdictKind =
    verdict === "STRONG FOR SECTOR" ? "good" : verdict === "ADEQUATE FOR SECTOR" ? "warn" : verdict === "NOT ASSESSABLE" ? "neutral" : "bad";
  return {
    key: "sector-engine",
    engine,
    title: engine,
    methodology: SECTOR_METHODOLOGY[key] ?? SECTOR_METHODOLOGY.manufacturing,
    verdict,
    verdictKind,
    verdictWhy:
      verdict === "STRONG FOR SECTOR"
        ? `All ${evaluable} sector-specific tests pass.`
        : verdict === "ADEQUATE FOR SECTOR"
          ? `${counts.failed} of ${evaluable} sector tests fail — the business is adequate for its industry with visible weak spots.`
          : verdict === "WEAK FOR SECTOR"
            ? `${counts.failed} of ${evaluable} sector tests fail — the business underperforms its own industry's bar.`
            : "No sector-specific inputs measurable on this record.",
    rules,
    counts,
  };
}
