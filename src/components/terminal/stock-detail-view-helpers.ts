import type { StockDetail } from "@/lib/engine/types";

export const SECTIONS: Array<{ id: string; label: string; group: string }> = [
  { id: "final-card", label: "Stock card", group: "Quick look" },
  { id: "explain", label: "Explain (plain)", group: "Quick look" },
  { id: "overview", label: "Business", group: "Quick look" },
  { id: "rule-engine", label: "Rule engine", group: "Numbers" },
  { id: "ranker", label: "Ranker", group: "Numbers" },
  { id: "growth", label: "Growth", group: "Numbers" },
  { id: "order-book", label: "Order book", group: "Numbers" },
  { id: "growth-potential", label: "Growth potential", group: "Numbers" },
  { id: "returns", label: "Returns", group: "Numbers" },
  { id: "cashflow", label: "Cash flow", group: "Numbers" },
  { id: "balancesheet", label: "Balance sheet", group: "Numbers" },
  { id: "debt", label: "Debt", group: "Numbers" },
  { id: "management", label: "Management", group: "Quality" },
  { id: "promoter", label: "Promoter", group: "Quality" },
  { id: "moat", label: "Moat", group: "Quality" },
  { id: "saurabh-mukherjea", label: "Saurabh Mukherjea Screen", group: "Scores" },
  { id: "ii-score", label: "II score", group: "Scores" },
  { id: "bq-score", label: "BQ score", group: "Scores" },
  { id: "compounder", label: "Compounder", group: "Scores" },
  { id: "red-flags", label: "Red flags", group: "Scores" },
  { id: "factor-scores", label: "Factor scores", group: "Scores" },
  { id: "investor-rules", label: "Investor rules", group: "Scores" },
  { id: "quality-price-map", label: "Quality x Price map", group: "Scores" },
  { id: "valuation", label: "Valuation", group: "Value" },
  { id: "relative-valuation", label: "Relative valuation", group: "Value" },
  { id: "sector-benchmark", label: "Sector benchmark", group: "Value" },
  { id: "valuation-stage", label: "Valuation stage", group: "Value" },
  { id: "price-scenarios", label: "3M/6M scenarios", group: "Value" },
  { id: "dcf-studio", label: "DCF studio", group: "Value" },
  { id: "reverse-dcf", label: "Reverse DCF", group: "Value" },
  { id: "margin-of-safety", label: "Margin of safety", group: "Value" },
  { id: "risk-technicals", label: "Risk & technicals", group: "Risk & tests" },
  { id: "return-decomposition", label: "Return parts", group: "Risk & tests" },
  { id: "compounding-test", label: "10Y test", group: "Risk & tests" },
  { id: "final-report", label: "Final report", group: "Risk & tests" },
  { id: "thesis-breakers", label: "Thesis breakers", group: "Risk & tests" },
  { id: "risks", label: "Risks", group: "Risk & tests" },
];

export const CC_STATUS_LABEL: Record<string, string> = {
  "SAURABH MUKHERJEA PASS": "Saurabh Mukherjea pass",
  "NEAR PASS": "Near pass",
  FAIL: "Fail",
  "INSUFFICIENT DATA": "Insufficient data",
};

export const STAGE_LABEL: Record<string, string> = {
  CHEAP: "Cheap",
  REASONABLE: "Reasonable",
  "FULLY VALUED": "Fully valued",
  EXPENSIVE: "Expensive",
  "EXTREMELY EXPENSIVE": "Extremely expensive",
  "CANNOT ASSESS": "Cannot assess",
};

export const MOAT_DECAY_VERDICT_LABEL: Record<string, string> = {
  DURABLE: "Durable",
  "SLOW FADE": "Slow fade",
  FADING: "Fading",
  COLLAPSING: "Collapsing",
  "DATA THIN": "Data thin",
};

export const MOAT_DECAY_VERDICT_TONE: Record<string, string> = {
  DURABLE: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/40",
  "SLOW FADE": "bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/40",
  FADING: "bg-orange-500/15 text-orange-700 dark:text-orange-300 border-orange-500/40",
  COLLAPSING: "bg-rose-500/15 text-rose-700 dark:text-rose-300 border-rose-500/40",
  "DATA THIN": "bg-term-wash/15 text-term-muted border-term-wash/40",
};

export const CORE_OPEN_IDS = new Set(["overview", "growth", "returns"]);

export function avgOf(values: (number | null | undefined)[]): number | null {
  const v = values.filter((x): x is number => x !== null && x !== undefined);
  if (!v.length) return null;
  return v.reduce((s, x) => s + x, 0) / v.length;
}

export function rsiTone(v: number | null): string | undefined {
  if (v === null) return undefined;
  if (v > 70) return "text-rose-700 dark:text-rose-300";
  if (v < 30) return "text-amber-700 dark:text-amber-300";
  return undefined;
}

export function fmtEstimateRs(v: number | null | undefined): string {
  return v != null && Number.isFinite(v) ? `₹${v.toFixed(2)}` : "—";
}

export function recommendationLabel(key: string | null): string {
  if (!key) return "—";
  return key
    .split("_")
    .map((w) => (w.length > 0 ? w[0].toUpperCase() + w.slice(1) : w))
    .join(" ");
}

export function netDebtOf(d: StockDetail): number | null {
  const lastFy = d.financials[d.financials.length - 1];
  if (!lastFy || lastFy.totalDebt === null || lastFy.totalDebt === undefined) return null;

  if (lastFy.cash === null || lastFy.cash === undefined) return null;
  return lastFy.totalDebt - lastFy.cash;
}

export function governanceEvidenceOf(detail: StockDetail): {
  auditor: string | null;
  auditorFy: string | null;
  qualification: string | null;
  rpt: number | null;
  rptFy: string | null;
} {
  let auditor: string | null = null;
  let auditorFy: string | null = null;
  let qualification: string | null = null;
  let rpt: number | null = null;
  let rptFy: string | null = null;
  for (let i = detail.financials.length - 1; i >= 0; i--) {
    const f = detail.financials[i];
    if (!f) continue;
    if (auditor === null && f.auditor) {
      auditor = f.auditor;
      auditorFy = f.fiscalYear;
    }
    if (qualification === null && f.auditorQualification) {
      qualification = f.auditorQualification;
    }
    if (rpt === null && (f.relatedPartyShare ?? null) !== null) {
      rpt = f.relatedPartyShare ?? null;
      rptFy = f.fiscalYear;
    }
    if (auditor !== null && qualification !== null && rpt !== null) break;
  }
  return { auditor, auditorFy, qualification, rpt, rptFy };
}
