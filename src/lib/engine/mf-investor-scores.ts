import { FUND_EQUITY_CATEGORIES, type CategoryMedians, type FundLite, type HoldingLite } from "./mutual-fund";

import type { InvestorPrinciple } from "./peter-lynch";
import { HALAN_CANON, type MasterCanonItem } from "./masters-canon";

export type { InvestorPrinciple };

export interface MfInvestorScoreRow {
  id: string;
  investor: string;
  approach: string;
  book: string;
  score: number | null;
  verdict: string;
  verdictKind: "good" | "warn" | "bad" | "neutral";
  rulesMeasured: number | null;
  rulesPassed: number | null;
  ruleIds?: string[];
  principles?: InvestorPrinciple[];
}

export interface MfInvestorScoresSummary {
  rows: MfInvestorScoreRow[];
  combinedScore: number | null;

  combinedScoreRaw: number | null;
  combinedVerdict: string;
  combinedKind: "good" | "warn" | "bad" | "neutral";
  investorsScored: number;
  why: string;
  disclaimer: string;
}

export interface MfInvestorRiskMetrics {
  volPct: number | null;
  sharpe: number | null;
  sortino: number | null;
  alphaPct: number | null;
  betaPct: number | null;
  trackingErrorPct: number | null;
}

export interface MfInvestorRiskPeerMedians {
  volPct: number | null;
  sharpe: number | null;
  sortino: number | null;
  alphaPct: number | null;
  betaPct: number | null;
}

export interface MfInvestorScoresInput {
  fund: FundLite;
  holdings: HoldingLite[];
  categoryMedians: CategoryMedians;

  riskMetrics?: MfInvestorRiskMetrics | null;
  riskPeerMedians?: MfInvestorRiskPeerMedians | null;
}

export const MIN_INVESTOR_RULES = 2;
const MIN_MEASURABLE_POINTS_FLOOR = 50;

const MF_INVESTOR_DISCLAIMER =
  "The author's score is computed ONLY from that author's published fund rules on this terminal's stored fund facts — Monika Halan is the sole whitelisted Funds author, so her row stands alone. The combined score mirrors her row, not advice; data gaps abstain and never lower a score.";

export function parseFundPlan(schemeName: string): "direct" | "regular" | null {
  if (/\bdirect\s*plan\b/i.test(schemeName)) return "direct";
  if (/\bregular\s*plan\b/i.test(schemeName)) return "regular";

  if (/\bdirect\b/i.test(schemeName)) return "direct";
  if (/\bregular\b/i.test(schemeName)) return "regular";
  return null;
}

export function parseFundOption(schemeName: string): "growth" | "payout" | null {
  if (/\bgrowth\b/i.test(schemeName)) return "growth";
  if (/\bidcw\b|\bdividend\b|\bbonus\b/i.test(schemeName)) return "payout";
  return null;
}

interface RuleEval {
  id: string;
  outcome: "pass" | "fail" | "neutral" | "penalty" | "abstain";

  weight: number;

  penalty?: number;
}

const ROW_MAX: Record<string, number> = {
  "monika-halan": 185,
};

function countPassed(measured: RuleEval[]): number {
  return measured.filter((e) => e.outcome === "pass").length;
}

function scoreRow(rowId: string, evals: RuleEval[]): { score: number | null; rulesMeasured: number; rulesPassed: number } {
  const measured = evals.filter((e) => e.outcome !== "abstain");
  const measurablePoints = measured.reduce((s, e) => s + e.weight, 0);
  const minPoints = Math.max(MIN_MEASURABLE_POINTS_FLOOR, Math.ceil(ROW_MAX[rowId] / 2));
  if (measured.length < MIN_INVESTOR_RULES || measurablePoints < minPoints) {
    return { score: null, rulesMeasured: measured.length, rulesPassed: countPassed(measured) };
  }
  const earned = measured.reduce((s, e) => s + (e.outcome === "pass" ? e.weight : 0), 0);
  const penalties = measured.reduce((s, e) => s + (e.outcome === "penalty" ? (e.penalty ?? 0) : 0), 0);
  const raw = measurablePoints > 0 ? (100 * (earned - penalties)) / measurablePoints : 0;
  const score = Math.round(Math.max(0, Math.min(100, raw)));
  return { score, rulesMeasured: measured.length, rulesPassed: countPassed(measured) };
}

export function fundAgeYears(inceptionDateKey: string | null | undefined): number | null {
  if (!inceptionDateKey) return null;
  const iso = inceptionDateKey.length >= 10 ? inceptionDateKey.slice(0, 10) : inceptionDateKey;
  const t = Date.parse(`${iso}T00:00:00Z`);
  if (Number.isNaN(t)) return null;
  return (Date.now() - t) / (365.25 * 86_400_000);
}

const isEquityCategory = (c: string | null | undefined): boolean =>
  c != null && (FUND_EQUITY_CATEGORIES as readonly string[]).includes(c);

function excessVsMedian(fund: FundLite, medians: CategoryMedians): { excess: number; window: "3y" | "5y" } | null {
  if (fund.return3yCagrPct != null && medians.return3y != null) return { excess: fund.return3yCagrPct - medians.return3y, window: "3y" };
  if (fund.return5yCagrPct != null && medians.return5y != null) return { excess: fund.return5yCagrPct - medians.return5y, window: "5y" };
  return null;
}


function halanErCeiling(category: string | null): number | null {
  if (category === "Liquid") return 1.0;
  if (category === "Debt") return 1.5;
  if (isEquityCategory(category)) return 3.0;
  return null;
}

const EQUITY_TER_SLABS: ReadonlyArray<readonly [number, number]> = [
  [500, 2.1],
  [250, 1.9],
  [1250, 1.6],
  [3000, 1.5],
  [5000, 1.4],
  [5000, 1.35],
  [5000, 1.3],
  [5000, 1.25],
  [5000, 1.2],
  [5000, 1.15],
  [5000, 1.1],
  [5000, 1.05],
  [5000, 1.0],
  [Number.POSITIVE_INFINITY, 0.95],
];

const DEBT_TER_SLABS: ReadonlyArray<readonly [number, number]> = EQUITY_TER_SLABS.map(
  ([width, rate]) => [width, rate - 0.25] as const
);

export function halanSlabBlendedTerCeilingPct(category: string | null, aumCr: number | null): number | null {
  const slabs =
    category === "Debt" || category === "Liquid"
      ? DEBT_TER_SLABS
      : isEquityCategory(category)
        ? EQUITY_TER_SLABS
        : null;
  if (slabs === null) return null;
  if (aumCr === null || aumCr === undefined || !Number.isFinite(aumCr) || aumCr <= 0) return null;
  let remaining = aumCr;
  let weighted = 0;
  for (const [width, rate] of slabs) {
    if (remaining <= 0) break;
    const take = Math.min(remaining, width);
    weighted += take * rate;
    remaining -= take;
  }
  return weighted / aumCr;
}

export const BESPOKE_INDEX_TOKENS =
  /equal[-\s]?weight|\balpha\b|low[-\s]?vol|\bfactor\b|\bquant\b|\bmomentum\b|\bvalue\b|\bquality\b|\bcustom\b|\bbespoke\b|\bcrypto\b|\bblockchain\b/;

export const CLOSED_END_TOKENS = /\bfmp\b|closed[-\s]?end|fixed[-\s]?maturity|fixed[-\s]?tenure|\binterval\b/i;

function monikaHalanRules(
  fund: FundLite,
  holdings: HoldingLite[],
  medians: CategoryMedians,
  riskMetrics?: MfInvestorRiskMetrics | null,
  riskPeerMedians?: MfInvestorRiskPeerMedians | null,
): RuleEval[] {
  const evals: RuleEval[] = [];
  const plan = parseFundPlan(fund.schemeName);
  const option = parseFundOption(fund.schemeName);
  const name = fund.schemeName.toLowerCase();
  const riskLc = fund.riskLevel?.trim().toLowerCase() ?? null;
  const inDebtScope = fund.category === "Liquid" || fund.category === "Debt";
  const isIndex = fund.category === "Index";

  if (holdings.length === 0) {
    evals.push({ id: "MFI-003", outcome: "abstain", weight: 10 });
  } else {
    evals.push({ id: "MFI-003", outcome: holdings.length >= 25 ? "pass" : "neutral", weight: 10 });
  }

  {
    const closedEnd = CLOSED_END_TOKENS.test(fund.schemeName);
    evals.push({ id: "MFI-009", outcome: closedEnd ? "fail" : "pass", weight: 10 });
  }

  evals.push({ id: "MFI-010", outcome: option == null ? "abstain" : option === "growth" ? "pass" : "fail", weight: 10 });

  evals.push({ id: "MFI-012", outcome: plan == null ? "abstain" : plan === "direct" ? "pass" : "fail", weight: 15 });

  {
    const isFof =
      (fund.category ?? "").toLowerCase().includes("fof") ||
      /fund of funds?\b/i.test(fund.schemeName);
    evals.push({ id: "MFI-017", outcome: isFof ? "penalty" : "pass", weight: 5, penalty: 5 });
  }

  {
    const ceiling = halanSlabBlendedTerCeilingPct(fund.category, fund.aumCr);
    if (ceiling == null || isIndex || fund.aumCr == null || fund.expenseRatioPct == null) {
      evals.push({ id: "MFI-022a", outcome: "abstain", weight: 10 });
    } else if (fund.aumCr > 10_000) {
      const huggingCap = fund.expenseRatioPct >= 0.9 * ceiling;
      evals.push({ id: "MFI-022a", outcome: huggingCap ? "fail" : "pass", weight: 10 });
    } else {
      evals.push({
        id: "MFI-022a",
        outcome: fund.expenseRatioPct > ceiling ? "penalty" : "neutral",
        weight: 10,
        penalty: 10,
      });
    }
  }

  if (isIndex) {
    evals.push({ id: "MFI-022b", outcome: "pass", weight: 10 });
  } else if (!isEquityCategory(fund.category)) {
    evals.push({ id: "MFI-022b", outcome: "abstain", weight: 10 });
  } else {
    const ex = excessVsMedian(fund, medians);
    evals.push({
      id: "MFI-022b",
      outcome: ex == null ? "abstain" : ex.excess >= 4 ? "pass" : ex.excess >= 0 ? "neutral" : "fail",
      weight: 10,
    });
  }

  {
    const ceiling = halanErCeiling(fund.category);
    evals.push({
      id: "MFI-025",
      outcome: fund.expenseRatioPct == null || ceiling == null ? "abstain" : fund.expenseRatioPct <= ceiling ? "pass" : "fail",
      weight: 15,
    });
  }

  if (!inDebtScope) {
    evals.push({ id: "MFI-031a", outcome: "pass", weight: 10 });
  } else if (riskLc == null) {
    evals.push({ id: "MFI-031a", outcome: "abstain", weight: 10 });
  } else {
    evals.push({
      id: "MFI-031a",
      outcome: riskLc === "low" || riskLc === "low to moderate" ? "pass" : "fail",
      weight: 10,
    });
  }

  if (!inDebtScope) {
    evals.push({ id: "MFI-031b", outcome: "pass", weight: 10 });
  } else if (fund.return3yCagrPct == null || medians.return3y == null) {
    evals.push({ id: "MFI-031b", outcome: "abstain", weight: 10 });
  } else {
    const ex3 = fund.return3yCagrPct - medians.return3y;
    evals.push({ id: "MFI-031b", outcome: ex3 >= 5 ? "penalty" : "pass", weight: 10, penalty: 10 });
  }

  {
    const beta = riskMetrics?.betaPct ?? null;
    if (isIndex || !isEquityCategory(fund.category) || beta == null) {
      evals.push({ id: "MFI-034", outcome: "abstain", weight: 5 });
    } else if (beta >= 95 && beta <= 105) {
      evals.push({ id: "MFI-034", outcome: "fail", weight: 5 });
    } else if (beta > 105) {
      evals.push({ id: "MFI-034", outcome: "neutral", weight: 5 });
    } else {
      evals.push({ id: "MFI-034", outcome: "pass", weight: 5 });
    }
  }

  {
    const rm = riskMetrics ?? null;
    const rp = riskPeerMedians ?? null;
    if (rm == null || rp == null) {
      evals.push({ id: "MFI-037", outcome: "abstain", weight: 10 });
    } else {
      const legs: Array<{ fund: number | null; median: number | null; lowerIsBetter: boolean }> = [
        { fund: rm.volPct, median: rp.volPct, lowerIsBetter: true },
        { fund: rm.alphaPct, median: rp.alphaPct, lowerIsBetter: false },
        { fund: rm.betaPct, median: rp.betaPct, lowerIsBetter: true },
        { fund: rm.sharpe, median: rp.sharpe, lowerIsBetter: false },
        { fund: rm.sortino, median: rp.sortino, lowerIsBetter: false },
      ];
      const comparable = legs.filter(
        (l): l is { fund: number; median: number; lowerIsBetter: boolean } => l.fund != null && l.median != null,
      );
      const beats = comparable.filter((l) => (l.lowerIsBetter ? l.fund <= l.median : l.fund >= l.median)).length;
      if (comparable.length < 3) {
        evals.push({ id: "MFI-037", outcome: "abstain", weight: 10 });
      } else {
        evals.push({ id: "MFI-037", outcome: beats >= 3 ? "pass" : "fail", weight: 10 });
      }
    }
  }

  if (
    fund.return3yCagrPct == null || medians.return3y == null || fund.return5yCagrPct == null || medians.return5y == null
  ) {
    evals.push({ id: "MFI-054", outcome: "abstain", weight: 10 });
  } else {
    const above3 = fund.return3yCagrPct >= medians.return3y;
    const above5 = fund.return5yCagrPct >= medians.return5y;
    evals.push({
      id: "MFI-054",
      outcome: above3 && above5 ? "pass" : above3 || above5 ? "neutral" : "fail",
      weight: 10,
    });
  }

  if (fund.return1yPct == null) {
    evals.push({ id: "MFI-055", outcome: "abstain", weight: 5 });
  } else {
    evals.push({ id: "MFI-055", outcome: fund.return1yPct <= 0 ? "neutral" : "pass", weight: 5 });
  }

  {
    const age = fundAgeYears(fund.inceptionDateKey);
    evals.push({ id: "MFI-060", outcome: age == null ? "abstain" : age >= 5 ? "pass" : "fail", weight: 15 });
  }

  if (isIndex) {
    evals.push({ id: "MFI-063", outcome: "pass", weight: 10 });
  } else if (!isEquityCategory(fund.category)) {
    evals.push({ id: "MFI-063", outcome: "abstain", weight: 10 });
  } else {
    const ex = excessVsMedian(fund, medians);
    evals.push({ id: "MFI-063", outcome: ex == null ? "abstain" : ex.excess > 0 ? "pass" : "fail", weight: 10 });
  }

  if (!isIndex) {
    evals.push({ id: "MFI-066", outcome: "abstain", weight: 5 });
  } else {
    evals.push({ id: "MFI-066", outcome: /\betf\b/i.test(fund.schemeName) ? "fail" : "pass", weight: 5 });
  }

  if (!isIndex) {
    evals.push({ id: "MFI-067", outcome: "abstain", weight: 5 });
  } else {
    const bellwether =
      (name.includes("nifty 50") || name.includes("nifty50") || name.includes("sensex")) &&
      !BESPOKE_INDEX_TOKENS.test(name);
    evals.push({ id: "MFI-067", outcome: bellwether ? "pass" : "fail", weight: 5 });
  }

  if (!isIndex) {
    evals.push({ id: "MFI-068", outcome: "abstain", weight: 5 });
  } else {
    evals.push({ id: "MFI-068", outcome: fund.aumCr == null ? "abstain" : fund.aumCr >= 500 ? "pass" : "fail", weight: 5 });
  }

  if (!isIndex || fund.expenseRatioPct == null) {
    evals.push({ id: "MFI-069", outcome: "abstain", weight: 5 });
  } else {
    evals.push({
      id: "MFI-069",
      outcome: fund.expenseRatioPct <= 0.2 ? "pass" : fund.expenseRatioPct <= 1 ? "neutral" : "fail",
      weight: 5,
    });
  }

  {
    const tePct = riskMetrics?.trackingErrorPct ?? null;
    if (!isIndex || tePct == null) {
      evals.push({ id: "MFI-070", outcome: "abstain", weight: 5 });
    } else {
      evals.push({ id: "MFI-070", outcome: tePct > 0.1 ? "fail" : "pass", weight: 5 });
    }
  }

  return evals;
}


const AUTHOR_THEME: Record<string, string> = {
  "monika-halan": "HALAN FUND-HYGIENE",
};

const AUTHOR_CANON: Record<string, readonly MasterCanonItem[]> = {
  "monika-halan": HALAN_CANON,
};

const AUTHOR_BOOK_SOURCE: Record<string, string> = {
  "monika-halan": "Let's Talk Money (2018) + Let's Talk Mutual Funds (2023) — MONIKA HALAN AI_Structured.json + MONIKA HALAN MUTUAL FUND INVEST AI.json — the 485-item Mutual fund investing canon (96 legacy + 389 two-book extraction)",
};

function canonDocIdOf(ruleRowId: string): string {
  return /^MFI-\d{3}[ab]$/.test(ruleRowId) ? ruleRowId.slice(0, 7) : ruleRowId;
}

function buildRow(
  id: string,
  investor: string,
  approach: string,
  evals: RuleEval[],
): MfInvestorScoreRow {
  const { score, rulesMeasured, rulesPassed } = scoreRow(id, evals);
  const scoredCount = evals.filter((e) => e.weight > 0).length;
  const canon = AUTHOR_CANON[id] ?? [];
  const measuredCanonIds = new Set(evals.map((e) => canonDocIdOf(e.id)));
  const principles: InvestorPrinciple[] = canon.filter((p) => !measuredCanonIds.has(p.id));
  const ruleIds = evals.map((e) => e.id);
  const book = `${AUTHOR_BOOK_SOURCE[id] ?? ""}, ${canon.length} items (${evals.length} rule rows measured across ${measuredCanonIds.size} distinct items, ${principles.length} principles displayed)`;
  const verdict =
    score === null
      ? `INSUFFICIENT DATA (${rulesMeasured} of ${scoredCount} rules measurable — withheld, never guessed)`
      : `${AUTHOR_THEME[id]} ${score}/100 (${rulesMeasured} of ${scoredCount} doc rules measured, ${rulesPassed} passed · ${ruleIds.join("/")} · ${principles.length} doc principles never scored)`;
  return {
    id,
    investor,
    approach,
    book,
    score,
    verdict,
    verdictKind: score === null ? "neutral" : score >= 70 ? "good" : score >= 50 ? "warn" : "bad",
    rulesMeasured,
    rulesPassed,
    ruleIds,
    principles,
  };
}

export function buildMfInvestorScores(input: MfInvestorScoresInput): MfInvestorScoresSummary {
  const { fund, holdings, categoryMedians, riskMetrics, riskPeerMedians } = input;

  const rows: MfInvestorScoreRow[] = [
    buildRow(
      "monika-halan",
      "Monika Halan",
      "Fund hygiene before fund performance: five-year record, direct plan, growth option, category-fair costs against the SEBI TER slab ceiling, the five-metric risk screen and the index-funnel steps — costs are certain, performance is not.",
      monikaHalanRules(fund, holdings, categoryMedians, riskMetrics, riskPeerMedians),
    ),
  ];

  const scored = rows.filter((r) => r.score !== null);
  const combinedScoreRaw = scored.length >= 1 ? Math.round(scored.reduce((s, r) => s + (r.score ?? 0), 0) / scored.length) : null;
  const combinedScore = combinedScoreRaw;
  const combinedVerdict =
    combinedScore === null
      ? "FUND-MASTER CONSENSUS UNAVAILABLE (no scored author)"
      : `FUND-MASTER SCORE ${combinedScore}/100 — Monika Halan is the sole whitelisted Funds author (her row stands alone)`;
  const combinedKind: MfInvestorScoresSummary["combinedKind"] =
    combinedScore === null ? "neutral" : combinedScore >= 70 ? "good" : combinedScore >= 50 ? "warn" : "bad";

  const scoredNames = scored.map((r) => `${r.investor.split(" (")[0]} ${r.score}`).join(" · ");
  const abstained = rows.length - scored.length;
  const why =
    combinedScore === null
      ? `The ${rows.length} fund-book author rule set produced no score — the combined view is withheld rather than guessed.`
      : `Monika Halan is the sole whitelisted Funds author — her ${combinedScore}/100 fund-hygiene score IS the combined view (no multi-author consensus exists under the 5-master whitelist)${abstained ? `; ${abstained} withheld — insufficient data, never guessed` : ""}. ${scoredNames}.`;

  return {
    rows,
    combinedScore,
    combinedScoreRaw,
    combinedVerdict,
    combinedKind,
    investorsScored: scored.length,
    why,
    disclaimer: MF_INVESTOR_DISCLAIMER,
  };
}
