import type {
  ScreenerRow,
  CustomCondition,
  CustomConditionEval,
  CustomMetricDef,
  CustomNode,
  CustomScreenRow,
} from "./types";

const CLASSIFICATIONS = [
  "Exceptional Compounder",
  "Quality Compounder",
  "Saurabh Mukherjea Candidate",
  "Quality at Reasonable Price",
  "Value Opportunity",
  "Watchlist",
  "High Risk",
  "Insufficient Data",
];

const STAGES = ["CHEAP", "REASONABLE", "FULLY VALUED", "EXPENSIVE", "EXTREMELY EXPENSIVE", "CANNOT ASSESS"];

export const CUSTOM_METRICS: CustomMetricDef[] = [

  { key: "revenueCagr3y", label: "Revenue CAGR (3Y)", group: "Growth", kind: "numeric", unit: "%" },
  { key: "revenueCagr5y", label: "Revenue CAGR (5Y)", group: "Growth", kind: "numeric", unit: "%" },
  { key: "revenueCagr10y", label: "Revenue CAGR (10Y)", group: "Growth", kind: "numeric", unit: "%" },
  { key: "epsCagr3y", label: "EPS CAGR (3Y)", group: "Growth", kind: "numeric", unit: "%" },
  { key: "epsCagr5y", label: "EPS CAGR (5Y)", group: "Growth", kind: "numeric", unit: "%" },
  { key: "epsCagr10y", label: "EPS CAGR (10Y)", group: "Growth", kind: "numeric", unit: "%" },
  { key: "patCagr5y", label: "PAT CAGR (5Y)", group: "Growth", kind: "numeric", unit: "%" },
  { key: "fcfCagr5y", label: "FCF CAGR (5Y)", group: "Growth", kind: "numeric", unit: "%" },
  { key: "growthPotential", label: "Growth Potential score", group: "Growth", kind: "numeric", unit: "/100" },

  { key: "roe", label: "ROE (latest)", group: "Returns & margins", kind: "numeric", unit: "%" },
  { key: "roce", label: "ROCE (latest)", group: "Returns & margins", kind: "numeric", unit: "%" },
  { key: "roic", label: "ROIC (latest)", group: "Returns & margins", kind: "numeric", unit: "%" },
  { key: "ebitdaMargin", label: "EBITDA margin", group: "Returns & margins", kind: "numeric", unit: "%" },
  { key: "ebitMargin", label: "EBIT margin", group: "Returns & margins", kind: "numeric", unit: "%" },
  { key: "cfoToPat", label: "CFO / PAT", group: "Cash flow", kind: "numeric", unit: "×" },

  { key: "debtToEquity", label: "Debt / Equity", group: "Balance sheet", kind: "numeric", unit: "×" },
  { key: "netDebtToEbitda", label: "Net debt / EBITDA", group: "Balance sheet", kind: "numeric", unit: "×" },
  { key: "interestCoverage", label: "Interest coverage", group: "Balance sheet", kind: "numeric", unit: "×" },

  { key: "promoterHolding", label: "Promoter holding", group: "Shareholding", kind: "numeric", unit: "%" },
  { key: "promoterPledge", label: "Promoter pledge (% of holding)", group: "Shareholding", kind: "numeric", unit: "%" },

  { key: "marketCapCr", label: "Market cap", group: "Valuation & size", kind: "numeric", unit: "₹ cr" },
  { key: "pe", label: "P/E (trailing)", group: "Valuation & size", kind: "numeric", unit: "×" },
  { key: "evEbitda", label: "EV / EBITDA", group: "Valuation & size", kind: "numeric", unit: "×" },
  { key: "pFcf", label: "P / FCF", group: "Valuation & size", kind: "numeric", unit: "×" },
  { key: "fcfYield", label: "FCF yield", group: "Valuation & size", kind: "numeric", unit: "%" },
  { key: "marginOfSafetyPct", label: "Margin of safety (base DCF)", group: "Valuation & size", kind: "numeric", unit: "%" },
  { key: "peVs5yPct", label: "P/E vs own 5Y median", group: "Valuation & size", kind: "numeric", unit: "%" },
  { key: "pbVs5yPct", label: "P/B vs own 5Y median (lenders)", group: "Valuation & size", kind: "numeric", unit: "%" },

  { key: "iiScore", label: "Defensive Strength score", group: "Scores", kind: "numeric", unit: "/100" },
  { key: "bqScore", label: "Business Quality score", group: "Scores", kind: "numeric", unit: "/100" },
  { key: "compounderScore", label: "Compounder score", group: "Scores", kind: "numeric", unit: "/100" },
  { key: "longTermScore", label: "Long-Term Investment score", group: "Scores", kind: "numeric", unit: "/100" },
  { key: "historyYears", label: "Years of history", group: "Scores", kind: "numeric", unit: "years" },
  { key: "redFlagHigh", label: "High-severity red flags", group: "Scores", kind: "numeric", unit: "count" },

  { key: "orderBookCr", label: "Order book", group: "Order book", kind: "numeric", unit: "₹ cr" },
  { key: "obToRevenuePct", label: "Order book / Revenue", group: "Order book", kind: "numeric", unit: "%" },

  {
    key: "coffeeCan", label: "Saurabh Mukherjea verdict", group: "Frameworks", kind: "enum",
    values: ["SAURABH MUKHERJEA PASS", "NEAR PASS", "FAIL", "INSUFFICIENT DATA"],
    hint: "Year-by-year 10% revenue growth + 15% ROCE test",
  },
  {
    key: "defensiveVerdict", label: "Defensive Strength verdict", group: "Frameworks", kind: "enum",
    values: ["PASS", "NEAR PASS", "FAIL", "DATA GAP"],
    hint: "The 0–100 Defensive Strength composite's verdict band (PASS ≥ 70 · NEAR PASS ≥ 55)",
  },
  {
    key: "strictMode", label: "Strict discipline satisfied", group: "Frameworks", kind: "enum",
    values: ["STRICT DEFENSIVE", "STRICT SAURABH MUKHERJEA", "QUALITY COMPOUNDER", "VALUE + QUALITY"],
  },
  {
    key: "classification", label: "Final classification", group: "Frameworks", kind: "enum",
    values: CLASSIFICATIONS,
  },
  {
    key: "valuationStage", label: "Valuation stage", group: "Frameworks", kind: "enum",
    values: STAGES,
  },
  {
    key: "sector", label: "Sector", group: "Universe", kind: "enum",
    values: [],
    hint: "Sector classification",
  },
  {
    key: "companyType", label: "Company type", group: "Universe", kind: "enum",
    values: ["industrial", "financial"],
  },
];

export function metricDef(key: string): CustomMetricDef | undefined {
  return CUSTOM_METRICS.find((m) => m.key === key);
}

type RowLike = Record<string, unknown>;

function readMetric(row: RowLike, key: string): number | string | null | undefined {
  if (key === "strictMode") {
    const modes = (row.strictModesPassed as string[] | undefined) ?? [];
    return modes.length ? modes.join(" · ") : "(none)";
  }
  return row[key] as number | string | null | undefined;
}

function fmt(def: CustomMetricDef, v: number | string | null | undefined): string {
  if (v === null || v === undefined) return "DATA UNAVAILABLE";
  if (typeof v === "number") {
    const unit = def.unit ?? "";
    return `${Math.round(v * 100) / 100}${unit === "%" ? "%" : unit ? ` ${unit}` : ""}`;
  }
  return String(v);
}

function evalCondition(
  row: RowLike,
  cond: CustomCondition
): { pass: boolean | null; actual: string } {
  const def = metricDef(cond.metric);
  if (!def) return { pass: null, actual: "unknown metric" };
  const raw = readMetric(row, cond.metric);

  if (def.kind === "enum") {
    const actual = raw === null || raw === undefined ? null : String(raw);
    if (actual === null) return { pass: null, actual: "DATA UNAVAILABLE" };
    const wants = cond.enumValue ?? "";
    const eq = actual === wants;
    if (cond.op === "is not") return { pass: !eq, actual };
    return { pass: eq, actual };
  }

  const v = typeof raw === "number" ? raw : null;
  if (v === null) return { pass: null, actual: "DATA UNAVAILABLE" };
  const t = typeof cond.value === "number" ? cond.value : 0;
  const t2 = typeof cond.value2 === "number" ? cond.value2 : 0;
  switch (cond.op) {
    case ">": return { pass: v > t, actual: fmt(def, v) };
    case ">=": return { pass: v >= t, actual: fmt(def, v) };
    case "<": return { pass: v < t, actual: fmt(def, v) };
    case "<=": return { pass: v <= t, actual: fmt(def, v) };
    case "=": return { pass: v === t, actual: fmt(def, v) };
    case "!=": return { pass: v !== t, actual: fmt(def, v) };
    case "between": return { pass: v >= Math.min(t, t2) && v <= Math.max(t, t2), actual: fmt(def, v) };
    default: return { pass: null, actual: fmt(def, v) };
  }
}

export function describeCondition(cond: CustomCondition): string {
  const def = metricDef(cond.metric);
  const label = def?.label ?? cond.metric;
  const unitSuffix = (def?.unit === "%" ? "%" : def?.unit ? ` ${def.unit}` : "");
  if (def?.kind === "enum" || cond.op === "is" || cond.op === "is not") {
    return `${label} ${cond.op === "is not" ? "is not" : "is"} ${cond.enumValue ?? "…"}`;
  }
  if (cond.op === "between") {
    return `${label} between ${cond.value ?? 0}${unitSuffix} and ${cond.value2 ?? 0}${unitSuffix}`;
  }
  return `${label} ${cond.op} ${cond.value ?? 0}${unitSuffix}`;
}

export function describeNode(node: CustomNode): string {
  switch (node.type) {
    case "condition": return describeCondition(node.condition);
    case "and": return `(${node.children.map(describeNode).join(" AND ")})`;
    case "or": return `(${node.children.map(describeNode).join(" OR ")})`;
    case "not": return `NOT ${describeNode(node.child)}`;
  }
}

interface NodeEval {
  pass: boolean;

  unavailableLeaves: number;
  leaves: CustomConditionEval[];
}

function evalNode(row: RowLike, node: CustomNode): NodeEval {
  switch (node.type) {
    case "condition": {
      const { pass, actual } = evalCondition(row, node.condition);
      const leaf: CustomConditionEval = {
        condition: node.condition,
        metricLabel: metricDef(node.condition.metric)?.label ?? node.condition.metric,
        actual,
        pass,
      };
      return { pass: pass === true, unavailableLeaves: pass === null ? 1 : 0, leaves: [leaf] };
    }
    case "and": {
      const subs = node.children.map((ch) => evalNode(row, ch));
      return {
        pass: subs.every((s) => s.pass),
        unavailableLeaves: subs.reduce((s, x) => s + x.unavailableLeaves, 0),
        leaves: subs.flatMap((s) => s.leaves),
      };
    }
    case "or": {
      const subs = node.children.map((ch) => evalNode(row, ch));
      return {
        pass: subs.some((s) => s.pass),
        unavailableLeaves: subs.reduce((s, x) => s + x.unavailableLeaves, 0),
        leaves: subs.flatMap((s) => s.leaves),
      };
    }
    case "not": {
      const sub = evalNode(row, node.child);

      const pass = sub.unavailableLeaves > 0 && sub.leaves.every((l) => l.pass === null)
        ? false
        : !sub.pass;
      return { pass, unavailableLeaves: sub.unavailableLeaves, leaves: sub.leaves };
    }
  }
}

export function runCustomScreen(rows: ScreenerRow[], tree: CustomNode | null): {
  rows: CustomScreenRow[];
  matched: number;
  expression: string;
  note: string;
} {
  if (!tree) {
    return {
      rows: rows.map((r) => ({ row: r, matched: true, evaluations: [] })),
      matched: rows.length,
      expression: "(no rules defined — showing the full universe)",
      note: "Add conditions to build a custom rule.",
    };
  }
  const evaluated = rows.map((row) => {
    const e = evalNode(row as unknown as RowLike, tree);
    return { row, matched: e.pass, evaluations: e.leaves };
  });
  const matched = evaluated.filter((e) => e.matched).length;
  const unavailableNote =
    "Companies whose data is unavailable for a condition are shown with DATA UNAVAILABLE and never silently pass. A NOT over unavailable data is treated conservatively as not-matched.";
  return {
    rows: evaluated,
    matched,
    expression: describeNode(tree),
    note:
      `Rule: ${describeNode(tree)}. ${matched} of ${rows.length} companies match. ` +
      "This screen is user-defined; the engine only computes it — a custom rule cannot modify any verdict. " +
      unavailableNote,
  };
}

export function validateTree(node: unknown, depth = 0): node is CustomNode {
  if (depth > 6) return false;
  if (typeof node !== "object" || node === null) return false;
  const n = node as Record<string, unknown>;
  if (n.type === "condition") {
    const cond = n.condition as Record<string, unknown> | undefined;
    if (!cond || typeof cond.metric !== "string") return false;
    if (!metricDef(cond.metric)) return false;
    const def = metricDef(cond.metric)!;
    if (def.kind === "enum") {
      return (cond.op === "is" || cond.op === "is not") && typeof cond.enumValue === "string";
    }
    if (cond.op === "between") {
      return typeof cond.value === "number" && typeof cond.value2 === "number";
    }
    return [">", ">=", "<", "<=", "=", "!="].includes(String(cond.op)) && typeof cond.value === "number";
  }
  if (n.type === "and" || n.type === "or") {
    const ch = n.children;
    return Array.isArray(ch) && ch.length > 0 && ch.length <= 12 && ch.every((c) => validateTree(c, depth + 1));
  }
  if (n.type === "not") {
    return "child" in n && validateTree(n.child, depth + 1);
  }
  return false;
}
