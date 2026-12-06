import type { YearlyFinancials } from "./types";

export const FINANCIAL_DIFF_FIELDS = [

  "revenue",
  "ebitda",
  "ebit",
  "otherIncome",
  "exceptionalItems",
  "interestExpense",
  "tax",
  "pat",
  "eps",

  "cfo",
  "capex",
  "fcf",

  "equity",
  "totalDebt",
  "cash",
  "shares",
  "receivables",
  "inventory",
  "goodwill",
  "currentAssets",
  "currentLiabilities",
  "totalAssets",
  "grossProfit",

  "researchSpend",

  "promoterHolding",
  "promoterPledge",

  "promoterRemunerationCr",
  "kmpTotalPayCr",
  "dividendPerShare",
  "auditor",
  "auditorQualification",
  "relatedPartyShare",

  "histPe",
  "histPb",

  "nimPct",
  "gnpaPct",
  "nnpaPct",
  "creditCostPct",
  "crarPct",
  "casaPct",
  "provisionCoveragePct",
  "loanBook",
  "deposits",
  "costOfFundsPct",
  "employeeCostPct",
  "clientTopPct",

  "depreciation",
  "fixedAssets",
  "grossBlock",
  "accumulatedDepreciation",
  "totalLiabilities",
  "otherCostPct",
  "materialCostPct",
  "manufacturingCostPct",
  "tradePayables",
  "shortTermDebt",
  "longTermDebt",

  "cwip",
] as const;

export type DiffField = (typeof FINANCIAL_DIFF_FIELDS)[number];

type YearlyIdentityFields = "fiscalYear" | "year" | "reportingDate";
type YearlyDataFields = Exclude<keyof YearlyFinancials, YearlyIdentityFields>;

type _DiffFieldsExact =
  Exclude<DiffField, YearlyDataFields> extends never
    ? Exclude<YearlyDataFields, DiffField> extends never
      ? true
      : never
    : never;

const _diffFieldsExact: _DiffFieldsExact = true;

const NUMERIC_DIFF_EPS = 1e-9;

export const FULL_REWRITE_FIELD_THRESHOLD = 6;

export interface YearDiff {
  year: number;
  kind: "added" | "changed" | "unchanged";

  changedFields: string[];
}

export interface FinancialRowsDiff {

  added: YearlyFinancials[];

  changed: YearlyFinancials[];

  unchangedYears: number[];

  perYear: YearDiff[];

  changedFieldCount: number;

  droppedYears: number[];
}

function isAbsent(v: unknown): boolean {
  if (v == null) return true;
  if (typeof v === "number") return Number.isNaN(v);
  if (typeof v === "string") return v.trim().length === 0;
  return false;
}

function valuesDiffer(va: unknown, vb: unknown): boolean {
  const aAbsent = isAbsent(va);
  const bAbsent = isAbsent(vb);
  if (aAbsent && bAbsent) return false;
  if (aAbsent !== bAbsent) return true;
  if (typeof va === "number" && typeof vb === "number") {
    return Math.abs(va - vb) > NUMERIC_DIFF_EPS;
  }
  if (typeof va === "string" && typeof vb === "string") {
    return va.trim() !== vb.trim();
  }
  return va !== vb;
}

export function diffFinancialRows(
  prev: readonly YearlyFinancials[],
  next: readonly YearlyFinancials[],
): FinancialRowsDiff {
  const prevByYear = new Map<number, YearlyFinancials>();
  for (const row of prev) {
    if (row == null || !Number.isFinite(row.year)) continue;
    if (!prevByYear.has(row.year)) prevByYear.set(row.year, row);
  }

  const added: YearlyFinancials[] = [];
  const changed: YearlyFinancials[] = [];
  const unchangedYears: number[] = [];
  const perYear: YearDiff[] = [];
  const seenYears = new Set<number>();
  let changedFieldCount = 0;

  for (const row of next) {
    if (row == null || !Number.isFinite(row.year)) continue;
    seenYears.add(row.year);
    const before = prevByYear.get(row.year);
    if (!before) {
      added.push(row);
      perYear.push({ year: row.year, kind: "added", changedFields: [] });
      continue;
    }
    const changedFields: string[] = [];
    for (const field of FINANCIAL_DIFF_FIELDS) {
      if (valuesDiffer(before[field], row[field])) changedFields.push(field);
    }
    if (changedFields.length > 0) {
      changed.push(row);
      changedFieldCount += changedFields.length;
      perYear.push({ year: row.year, kind: "changed", changedFields });
    } else {
      unchangedYears.push(row.year);
      perYear.push({ year: row.year, kind: "unchanged", changedFields: [] });
    }
  }

  const droppedYears: number[] = [];
  for (const year of prevByYear.keys()) {
    if (!seenYears.has(year)) droppedYears.push(year);
  }

  return { added, changed, unchangedYears, perYear, changedFieldCount, droppedYears };
}

export function planDeltaAction(diff: FinancialRowsDiff): "skip" | "partial" | "full" {
  if (diff.added.length === 0 && diff.changed.length === 0 && diff.droppedYears.length === 0) {
    return "skip";
  }
  if (
    diff.added.length > 0 ||
    diff.droppedYears.length > 0 ||
    diff.changedFieldCount >= FULL_REWRITE_FIELD_THRESHOLD
  ) {
    return "full";
  }
  return "partial";
}

export interface DeepResearchLite {
  moat: string | null;
  risks: string[];
  outlook: string | null;
  growthDrivers: string[];
  quotes: Array<{ text: string; who: string | null; source: string; url: string }>;
  sources: Array<{ title: string; url: string }>;
}

function normalizedText(s: string): string {
  return s.trim().toLowerCase().replace(/\s+/g, " ");
}

function quoteKey(q: { text: string; url: string }): string {
  return `${q.url}\n${q.text.slice(0, 60)}`;
}

export function mergeDeepResearchDelta(
  prev: DeepResearchLite,
  delta: DeepResearchLite,
  _nowIso: string,
): DeepResearchLite {

  const mergeTextList = (prevList: readonly string[], deltaList: readonly string[]): string[] => {
    const seen = new Set<string>();
    for (const item of prevList) seen.add(normalizedText(item));
    const merged = [...prevList];
    for (const item of deltaList) {
      const key = normalizedText(item);
      if (seen.has(key)) continue;
      seen.add(key);
      merged.push(item);
    }
    return merged;
  };

  const quoteKeys = new Set<string>();
  const quotes: DeepResearchLite["quotes"] = [];
  for (const q of [...prev.quotes, ...delta.quotes]) {
    if (!q || typeof q.text !== "string" || typeof q.url !== "string") continue;
    const key = quoteKey(q);
    if (quoteKeys.has(key)) continue;
    quoteKeys.add(key);
    quotes.push({
      text: q.text,
      who: q.who ?? null,
      source: q.source,
      url: q.url,
    });
  }

  const sourceUrls = new Set<string>();
  const sources: DeepResearchLite["sources"] = [];
  for (const s of [...prev.sources, ...delta.sources]) {
    if (!s || typeof s.url !== "string" || !s.url) continue;
    if (sourceUrls.has(s.url)) continue;
    sourceUrls.add(s.url);
    sources.push({ title: s.title, url: s.url });
  }

  return {
    moat: delta.moat != null && delta.moat.trim().length > 0 ? delta.moat : prev.moat,
    risks: mergeTextList(prev.risks, delta.risks),
    outlook: delta.outlook != null && delta.outlook.trim().length > 0 ? delta.outlook : prev.outlook,
    growthDrivers: mergeTextList(prev.growthDrivers, delta.growthDrivers),
    quotes,
    sources,
  };
}
