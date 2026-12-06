import type { RuleResult, RuleStatus } from "../types";
import { softPass } from "../math";

export const DATA_SOURCE =
  "FinancialYear rows on record — import lineage not attached (per-company provenance is stamped by the rule report builder)";

export interface RuleSpec {
  ruleId: string;
  ruleName: string;
  engine: string;
  formula: string;
  inputs: string[];
  threshold: string;
  thresholdValue?: number | null;
  actual: string;
  actualValue?: number | null;
  status: RuleStatus;
  reason: string;
  dataPeriod: string;

  cite?: string;

  soft?: number | null;
}

export function rule(spec: RuleSpec): RuleResult {
  return {
    ruleId: spec.ruleId,
    ruleName: spec.ruleName,
    engine: spec.engine,
    formula: spec.formula,
    inputs: spec.inputs,
    threshold: spec.threshold,
    thresholdValue: spec.thresholdValue ?? null,
    actual: spec.actual,
    actualValue: spec.actualValue ?? null,
    status: spec.status,
    reason: spec.reason,
    dataPeriod: spec.dataPeriod,
    dataSource: DATA_SOURCE,
    ...(spec.cite !== undefined ? { cite: spec.cite } : {}),
    ...(spec.soft !== undefined ? { soft: spec.soft } : {}),
  };
}

export function numericRule(opts: {
  ruleId: string;
  ruleName: string;
  engine: string;
  formula: string;
  inputs: string[];
  bound: "min" | "max";
  threshold: number;
  actualValue: number | null;
  format: (v: number) => string;
  reasonPass: (v: number) => string;
  reasonFail: (v: number) => string;
  reasonNa?: string;
  notApplicable?: boolean;
  dataPeriod: string;

  cite?: string;
}): RuleResult {
  const { actualValue, threshold, bound, format } = opts;
  const thresholdLabel = `${bound === "min" ? "≥" : "≤"} ${format(threshold)}`;
  if (opts.notApplicable) {
    return rule({
      ...opts,
      threshold: thresholdLabel,

      thresholdValue: threshold,
      actual: "—",
      status: "NOT APPLICABLE",
      reason:
        opts.reasonNa ??
        "This metric is not meaningful for this company type (documented exclusion — the company is NOT hidden; the reason is stated).",
    });
  }
  if (actualValue === null || actualValue === undefined || Number.isNaN(actualValue)) {
    return rule({
      ...opts,
      threshold: thresholdLabel,
      thresholdValue: threshold,
      actual: "Data unavailable",
      status: "DATA UNAVAILABLE",
      reason: "A required input is missing from the dataset — the rule is not evaluated rather than guessed.",
    });
  }
  const pass = bound === "min" ? actualValue >= threshold : actualValue <= threshold;
  return rule({
    ...opts,
    threshold: thresholdLabel,
    thresholdValue: threshold,
    actual: format(actualValue),
    actualValue,
    status: pass ? "PASS" : "FAIL",
    reason: pass ? opts.reasonPass(actualValue) : opts.reasonFail(actualValue),

    soft: softPass(actualValue, threshold, { direction: bound === "max" ? "max" : "min" }),
  });
}

export const fmtX = (v: number | null | undefined): string => (v != null ? `${v.toFixed(2)}×` : "—");
export const fmtPct = (v: number | null | undefined): string => (v != null ? `${v.toFixed(1)}%` : "—");
export const fmtCr = (v: number | null | undefined): string => (v != null ? `₹${Math.round(v).toLocaleString("en-IN")} cr` : "—");
export const fmtRs = (v: number | null | undefined): string => (v != null ? `₹${v.toFixed(1)}` : "—");
export const fmtN = (v: number | null | undefined): string => (v != null ? String(v) : "—");
export const fmtYears = (v: number | null | undefined): string => (v != null ? `${v.toFixed(1)} yrs` : "—");

export function tally(rules: RuleResult[]): { passed: number; failed: number; notApplicable: number; dataUnavailable: number } {
  return {
    passed: rules.filter((r) => r.status === "PASS").length,
    failed: rules.filter((r) => r.status === "FAIL").length,
    notApplicable: rules.filter((r) => r.status === "NOT APPLICABLE").length,
    dataUnavailable: rules.filter((r) => r.status === "DATA UNAVAILABLE").length,
  };
}
