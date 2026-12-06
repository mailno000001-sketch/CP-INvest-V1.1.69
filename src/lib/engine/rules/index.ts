import type {
  CompanyProfile,
  YearlyFinancials,
  RuleReport,
  RuleGroup,
  RuleReportSummary,
  CoffeeCanResult,
  CategoryPass,
} from "../types";
import { saurabhMukherjeaTest } from "../saurabh-mukherjea";
import { buildRuleFacts, type SectorPeersCtx, type RuleFacts, type ConsensusCtx, type LenderCtx, type QuarterlyEpsWindow } from "./facts";
import { DATA_SOURCE, tally } from "./helpers";
import {
  RULE_ENGINE_VERSION,
  DEFAULT_RULE_CONFIG,
  withRuleConfigOverrides,
  type RuleEngineConfig,
} from "./config";
import { saurabhMukherjeaTwinFilterRules, saurabhMukherjeaTwinFilterGroup } from "./saurabh-mukherjea-rules";
import { compounderRules, compounderGroup } from "./compounder-rules";
import { financialStrengthRules, financialStrengthGroup } from "./financial-strength";
import { earningsQualityRules, earningsQualityGroup } from "./earnings-quality";
import { profitabilityRules, profitabilityGroup } from "./profitability";
import { growthRules, growthGroup } from "./growth";
import { valuationRules, valuationGroup } from "./valuation";
import { managementRules, managementGroup } from "./management";
import { competitiveAdvantageRules, competitiveAdvantageGroup } from "./competitive-advantage";
import { cashFlowRules, cashFlowGroup } from "./cash-flow";
import { marginOfSafetyRules, marginOfSafetyGroup, type MosFacts } from "./margin-of-safety-rules";
import { riskRules, riskGroup } from "./risk-rules";
import { sectorRulesFor } from "./sector-rules";

import { passPctExReturnsOnCapital } from "./ranker";

export interface RuleEngineInput {
  profile: CompanyProfile;
  financials: YearlyFinancials[];
  sector?: SectorPeersCtx;

  overrides?: Record<string, unknown>;

  mos?: MosFacts;

  consensus?: ConsensusCtx;

  lender?: LenderCtx;

  quarterlyEps?: ReadonlyArray<QuarterlyEpsWindow> | null;
}

export interface RuleReportBundle {
  report: RuleReport;
  facts: RuleFacts;
  coffeeCan: CoffeeCanResult;
}

const CATEGORY_LETTERS: { key: string; letter: string }[] = [
  { key: "coffee-can", letter: "A" },
  { key: "financial-strength", letter: "B" },
  { key: "earnings-quality", letter: "C" },
  { key: "growth", letter: "D" },
  { key: "profitability", letter: "E" },
  { key: "cash-flow", letter: "F" },
  { key: "management", letter: "G" },
  { key: "competitive-advantage", letter: "H" },
  { key: "valuation", letter: "I" },
  { key: "margin-of-safety", letter: "J" },
  { key: "risk", letter: "K" },
];

function categoriesOf(groups: RuleGroup[]): CategoryPass[] {
  return CATEGORY_LETTERS.map(({ key, letter }) => {
    const g = groups.find((x) => x.key === key);
    if (!g) return { key, letter, title: key, passed: 0, failed: 0, testable: 0, passPct: null, passPctExReturnsOnCapital: null, verdict: "NOT ASSESSABLE", verdictKind: "neutral" as const };
    const testable = g.counts.passed + g.counts.failed;
    return {
      key,
      letter,
      title: g.title,
      passed: g.counts.passed,
      failed: g.counts.failed,
      testable,
      passPct: testable > 0 ? Math.round((g.counts.passed / testable) * 100) : null,

      passPctExReturnsOnCapital: passPctExReturnsOnCapital(g.rules),
      verdict: g.verdict,
      verdictKind: g.verdictKind,
    };
  });
}

export function buildRuleReport(input: RuleEngineInput): RuleReportBundle {
  const cfg: RuleEngineConfig = withRuleConfigOverrides(input.overrides);
  const facts = buildRuleFacts(input.profile, input.financials, input.sector, input.consensus, input.lender, input.quarterlyEps);
  const coffeeCan = saurabhMukherjeaTest(input.profile, input.financials);

  const groups: RuleGroup[] = [];

  const ccRules = saurabhMukherjeaTwinFilterRules(input.profile, input.financials, coffeeCan, cfg.coffeeCan);
  groups.push(saurabhMukherjeaTwinFilterGroup(ccRules, coffeeCan, facts));

  const fsRules = financialStrengthRules(facts, cfg.financialStrength);
  groups.push(financialStrengthGroup(fsRules));

  const eqRules = earningsQualityRules(facts, cfg.earningsQuality);
  groups.push(earningsQualityGroup(eqRules));

  const grRules = growthRules(facts, cfg.growth);
  groups.push(growthGroup(grRules));

  const prRules = profitabilityRules(facts, cfg.profitability);
  groups.push(profitabilityGroup(prRules));

  const cfRules = cashFlowRules(facts, cfg.cashFlow);
  groups.push(cashFlowGroup(cfRules));

  const mgRules = managementRules(facts, cfg.management);
  groups.push(managementGroup(mgRules));

  const caRules = competitiveAdvantageRules(facts, cfg.competitiveAdvantage);
  groups.push(competitiveAdvantageGroup(caRules));

  const vRules = valuationRules(facts, cfg.valuation);
  groups.push(valuationGroup(vRules));

  const msRules = marginOfSafetyRules(facts, input.mos, cfg.marginOfSafety);
  groups.push(marginOfSafetyGroup(msRules));

  const rsRules = riskRules(facts, cfg.risk);
  groups.push(riskGroup(rsRules));

  const cpRules = compounderRules(facts, cfg.compounder);
  groups.push(compounderGroup(cpRules));

  const sector = sectorRulesFor(facts, cfg);
  groups.push(sector.group);

  const allRules = groups.flatMap((g) => g.rules);

  {
    const prov = input.profile?.dataProvenance;
    const liveSource =
      prov && prov.confidence === "verified"
        ? `FinancialYear rows — live import (${prov.source}), asOf ${prov.asOf || "unknown"}`
        : prov?.source
          ? `FinancialYear rows — ${prov.source}, asOf ${prov.asOf || "unknown"}`
          : DATA_SOURCE;
    for (const r of allRules) r.dataSource = liveSource;
  }
  const counts = tally(allRules);
  const cp = groups.find((g) => g.key === "compounder")!;
  const fs = groups.find((g) => g.key === "financial-strength")!;
  const eq = groups.find((g) => g.key === "earnings-quality")!;
  const mg = groups.find((g) => g.key === "management")!;
  const ca = groups.find((g) => g.key === "competitive-advantage")!;
  const cf = groups.find((g) => g.key === "cash-flow")!;
  const ms = groups.find((g) => g.key === "margin-of-safety")!;
  const rs = groups.find((g) => g.key === "risk")!;

  const categories = categoriesOf(groups);

  const summary: RuleReportSummary = {
    totalRules: allRules.length,
    passed: counts.passed,
    failed: counts.failed,
    notApplicable: counts.notApplicable,
    dataUnavailable: counts.dataUnavailable,
    coffeeCan: coffeeCan.status,
    compounderProfile: cp.verdict as RuleReportSummary["compounderProfile"],
    financialStrength: fs.verdict as RuleReportSummary["financialStrength"],
    earningsQuality: eq.verdict as RuleReportSummary["earningsQuality"],
    categories,
    management: mg.verdict as RuleReportSummary["management"],
    competitiveAdvantage: ca.verdict as RuleReportSummary["competitiveAdvantage"],
    cashFlow: cf.verdict as RuleReportSummary["cashFlow"],
    marginOfSafety: ms.verdict as RuleReportSummary["marginOfSafety"],
    risk: rs.verdict as RuleReportSummary["risk"],
    sectorEngine: { key: facts.sectorEngineKey, title: facts.sectorEngineTitle, verdict: sector.group.verdict },
    banner: `Rule engine v${RULE_ENGINE_VERSION} — ${groups.length} engines (${CATEGORY_LETTERS.length} A–K categories + compounder profile + ${facts.sectorEngineTitle} sector engine): ${counts.passed} rules passed · ${counts.failed} failed · ${counts.notApplicable} not applicable · ${counts.dataUnavailable} data unavailable. Deterministic: the engine decides PASS/FAIL; thresholds are version-controlled and shown in the methodology panel.`,
  };

  return {
    report: {
      version: RULE_ENGINE_VERSION,
      determinismNote:
        "Same financial data + same rule-engine version ⇒ identical results. Rules are deterministic and version-controlled; narrative layers may only EXPLAIN outcomes, never change them. Missing inputs yield DATA UNAVAILABLE — never a guess, never a hidden company.",
      groups,
      summary,
      configUsed: cfg as unknown as Record<string, unknown>,
    },
    facts,
    coffeeCan,
  };
}

export { RULE_ENGINE_VERSION, DEFAULT_RULE_CONFIG, withRuleConfigOverrides };
export type { RuleEngineConfig, ConsensusCtx, LenderCtx };
