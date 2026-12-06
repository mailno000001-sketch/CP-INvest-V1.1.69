import { describe, expect, test } from "bun:test";
import {
  CUSTOM_METRICS,
  metricDef,
  runCustomScreen,
  describeNode,
  describeCondition,
  validateTree,
} from "../../src/lib/engine/custom-filter";
import type { CustomCondition, CustomNode, ScreenerRow } from "../../src/lib/engine/types";

function row(over: Record<string, unknown>): ScreenerRow {
  return {
    id: "r",
    ticker: "T",
    name: "Test",
    sector: "Information Technology",
    industry: "IT Services",
    companyType: "industrial",
    marketCapCr: 5000,
    revenueCagr10y: 15,
    roce: 20,
    debtToEquity: 0.4,
    cfoToPat: 1.0,
    promoterPledge: 0,
    pe: 25,
    iiScore: 78,
    bqScore: 88,
    coffeeCan: "SAURABH MUKHERJEA PASS",
    coffeeCanYearsPassed: 10,
    coffeeCanYearsTested: 10,
    redFlagHigh: 0,
    redFlagTotal: 5,
    ...over,
  } as ScreenerRow;
}

const goodRow = row({});
const noPeRow = row({ id: "nope", pe: null });
const expensiveRow = row({ id: "exp", pe: 60, roce: 8, debtToEquity: 1.5 });

const cond = (metric: string, op: CustomCondition["op"], value?: number, value2?: number, enumValue?: string): CustomCondition =>
  ({ metric, op, value, value2, enumValue } as CustomCondition);

const leaf = (c: CustomCondition): CustomNode => ({ type: "condition", condition: c });

describe("CUSTOM_METRICS registry", () => {
  test("every metric has key/label/group/kind; enums carry values", () => {
    expect(CUSTOM_METRICS.length).toBeGreaterThan(25);
    for (const m of CUSTOM_METRICS) {
      expect(m.key.length).toBeGreaterThan(0);
      expect(m.label.length).toBeGreaterThan(0);
      expect(m.group.length).toBeGreaterThan(0);
      expect(["numeric", "enum"]).toContain(m.kind);
      if (m.kind === "enum") expect(Array.isArray(m.values)).toBe(true);
    }
  });
  test("metricDef finds by key and returns undefined for unknown", () => {
    expect(metricDef("roce")?.label).toBe("ROCE (latest)");
    expect(metricDef("coffeeCan")?.kind).toBe("enum");
    expect(metricDef("nope")).toBeUndefined();
  });
});

describe("runCustomScreen — leaf operators", () => {
  const rows = [goodRow, expensiveRow];

  test("numeric comparison operators", () => {
    expect(runCustomScreen(rows, leaf(cond("roce", ">", 10))).matched).toBe(1);
    expect(runCustomScreen(rows, leaf(cond("roce", ">=", 8))).matched).toBe(2);
    expect(runCustomScreen(rows, leaf(cond("pe", "<", 30))).matched).toBe(1);
    expect(runCustomScreen(rows, leaf(cond("pe", "<=", 25))).matched).toBe(1);
    expect(runCustomScreen(rows, leaf(cond("pe", "=", 25))).matched).toBe(1);
    expect(runCustomScreen(rows, leaf(cond("pe", "!=", 25))).matched).toBe(1);
  });
  test("between is inclusive and order-insensitive", () => {
    expect(runCustomScreen(rows, leaf(cond("pe", "between", 20, 30))).matched).toBe(1);
    expect(runCustomScreen(rows, leaf(cond("pe", "between", 30, 20))).matched).toBe(1);
    expect(runCustomScreen(rows, leaf(cond("pe", "between", 25, 25))).matched).toBe(1);
    expect(runCustomScreen(rows, leaf(cond("pe", "between", 26, 29))).matched).toBe(0);
  });
  test("enum equality: is / is not", () => {
    expect(runCustomScreen(rows, leaf(cond("coffeeCan", "is", 0, 0, "SAURABH MUKHERJEA PASS"))).matched).toBe(2);
    expect(runCustomScreen(rows, leaf(cond("coffeeCan", "is not", 0, 0, "SAURABH MUKHERJEA PASS"))).matched).toBe(0);
  });
  test("strictMode reads the array field and joins it; empty ⇒ (none)", () => {
    const strictRow = row({ id: "s1", strictModesPassed: ["STRICT DEFENSIVE", "QUALITY COMPOUNDER"] });
    const r = runCustomScreen([strictRow], leaf(cond("strictMode", "is", 0, 0, "STRICT DEFENSIVE · QUALITY COMPOUNDER")));
    expect(r.matched).toBe(1);
    const r2 = runCustomScreen([row({ id: "s2", strictModesPassed: [] })], leaf(cond("strictMode", "is", 0, 0, "(none)")));
    expect(r2.matched).toBe(1);
  });
});

describe("runCustomScreen — missing data never silently passes", () => {
  test("null metric ⇒ DATA UNAVAILABLE leaf, pass null, AND fails", () => {
    const r = runCustomScreen([noPeRow], leaf(cond("pe", "<", 30)));
    expect(r.matched).toBe(0);
    const ev = r.rows[0].evaluations[0];
    expect(ev.pass).toBeNull();
    expect(ev.actual).toBe("DATA UNAVAILABLE");
    expect(r.note).toContain("never silently pass");
  });
  test("a numeric threshold of ANY width cannot match a null metric", () => {
    const r = runCustomScreen([noPeRow], leaf(cond("pe", ">", -1e9)));
    expect(r.matched).toBe(0);
  });
  test("AND fails if any leaf is unavailable; OR passes on a satisfied leaf", () => {
    const andTree: CustomNode = {
      type: "and",
      children: [leaf(cond("roce", ">", 10)), leaf(cond("pe", "<", 30))],
    };
    expect(runCustomScreen([noPeRow], andTree).matched).toBe(0);
    const orTree: CustomNode = {
      type: "or",
      children: [leaf(cond("roce", ">", 10)), leaf(cond("pe", "<", 30))],
    };
    expect(runCustomScreen([noPeRow], orTree).matched).toBe(1);
  });
  test("NOT over all-unavailable data is conservatively NOT-matched (§19)", () => {
    const notTree: CustomNode = { type: "not", child: leaf(cond("pe", "<", 30)) };
    const r = runCustomScreen([noPeRow], notTree);
    expect(r.matched).toBe(0);
    expect(r.note).toContain("treated conservatively");
  });
  test("NOT over genuinely-failing data passes normally", () => {
    const notTree: CustomNode = { type: "not", child: leaf(cond("pe", "<", 30)) };
    expect(runCustomScreen([expensiveRow], notTree).matched).toBe(1);
  });
});

describe("runCustomScreen — composite trees & reporting", () => {
  const rows = [goodRow, expensiveRow, noPeRow];

  test("no tree ⇒ full universe with guidance note", () => {
    const r = runCustomScreen(rows, null);
    expect(r.matched).toBe(3);
    expect(r.expression).toContain("no rules defined");
    expect(r.note).toContain("Add conditions");
  });
  test("matched counts, expression string and per-row evaluations", () => {
    const tree: CustomNode = {
      type: "and",
      children: [leaf(cond("roce", ">", 15)), leaf(cond("debtToEquity", "<", 1))],
    };
    const r = runCustomScreen(rows, tree);

    expect(r.matched).toBe(2);
    expect(r.expression).toBe("(ROCE (latest) > 15% AND Debt / Equity < 1 ×)");
    expect(r.note).toContain("2 of 3 companies match");
    for (const rr of r.rows) {
      expect(rr.evaluations).toHaveLength(2);
    }
  });
  test("describeNode renders nested AND/OR/NOT", () => {
    const tree: CustomNode = {
      type: "or",
      children: [
        { type: "and", children: [leaf(cond("roce", ">", 15)), leaf(cond("pe", "<", 30))] },
        { type: "not", child: leaf(cond("coffeeCan", "is", 0, 0, "FAIL")) },
      ],
    };
    expect(describeNode(tree)).toBe("((ROCE (latest) > 15% AND P/E (trailing) < 30 ×) OR NOT Saurabh Mukherjea verdict is FAIL)");
  });
});

describe("validateTree", () => {
  test("accepts valid numeric, enum, between, and/or/not trees", () => {
    expect(validateTree(leaf(cond("roce", ">", 15)))).toBe(true);
    expect(validateTree(leaf(cond("coffeeCan", "is", 0, 0, "PASS")))).toBe(true);
    expect(validateTree(leaf(cond("pe", "between", 10, 30)))).toBe(true);
    expect(validateTree({ type: "and", children: [leaf(cond("roce", ">", 15)), leaf(cond("pe", "<", 30))] })).toBe(true);
    expect(validateTree({ type: "not", child: leaf(cond("pe", "<", 30)) })).toBe(true);
  });
  test("rejects malformed nodes: unknown metric, missing values, wrong ops", () => {
    expect(validateTree(leaf(cond("unknownMetric", ">", 5)))).toBe(false);
    expect(validateTree(leaf(cond("roce", "between", 5)))).toBe(false);
    expect(validateTree(leaf(cond("coffeeCan", ">", 5)))).toBe(false);
    expect(validateTree(leaf(cond("coffeeCan", "is", 0, 0)))).toBe(false);
    expect(validateTree({ type: "and", children: [] })).toBe(false);
    expect(validateTree({ type: "nonsense" })).toBe(false);
    expect(validateTree(null)).toBe(false);
    expect(validateTree("string")).toBe(false);
  });
  test("depth bound: > 6 nesting levels rejected; breadth bound: > 12 children rejected", () => {
    let deep: CustomNode = leaf(cond("pe", "<", 30));
    for (let i = 0; i < 6; i++) deep = { type: "not", child: deep };
    expect(validateTree(deep)).toBe(true);
    let deeper: CustomNode = leaf(cond("pe", "<", 30));
    for (let i = 0; i < 8; i++) deeper = { type: "not", child: deeper };
    expect(validateTree(deeper)).toBe(false);
    const wide = { type: "or", children: Array.from({ length: 13 }, () => leaf(cond("pe", "<", 30))) };
    expect(validateTree(wide)).toBe(false);
    const okWide = { type: "or", children: Array.from({ length: 12 }, () => leaf(cond("pe", "<", 30))) };
    expect(validateTree(okWide)).toBe(true);
  });
});

describe("describeCondition (human-readable leaf descriptions)", () => {
  test("numeric condition: label, operator, value, and unit suffix", () => {
    expect(describeCondition(cond("roce", ">", 20))).toBe("ROCE (latest) > 20%");
    expect(describeCondition(cond("debtToEquity", "<", 0.5))).toBe("Debt / Equity < 0.5 ×");
    expect(describeCondition(cond("marketCapCr", ">=", 1000))).toBe("Market cap >= 1000 ₹ cr");
    expect(describeCondition(cond("pe", "<", 25))).toBe("P/E (trailing) < 25 ×");
  });
  test("between: both endpoints with units", () => {
    expect(describeCondition(cond("pe", "between", 20, 30))).toBe("P/E (trailing) between 20 × and 30 ×");
  });
  test("enum condition: 'is' / 'is not' with the enum value", () => {
    expect(describeCondition({ metric: "coffeeCan", op: "is", enumValue: "SAURABH MUKHERJEA PASS" })).toBe(
      "Saurabh Mukherjea verdict is SAURABH MUKHERJEA PASS",
    );
    expect(describeCondition({ metric: "coffeeCan", op: "is not", enumValue: "FAIL" })).toBe(
      "Saurabh Mukherjea verdict is not FAIL",
    );
  });
  test("unknown metric falls back to the raw key as the label (never crashes)", () => {
    const s = describeCondition(cond("nonexistentMetric", ">", 1) as CustomCondition);
    expect(s).toContain("nonexistentMetric");
    expect(s).toContain(">");
  });
  test("missing values degrade to 0, never 'undefined' in the text", () => {
    const c: CustomCondition = { metric: "pe", op: ">", value: undefined };
    expect(describeCondition(c)).toBe("P/E (trailing) > 0 ×");
    const between: CustomCondition = { metric: "pe", op: "between", value: undefined, value2: undefined };
    expect(describeCondition(between)).not.toContain("undefined");
  });
  test("descriptions compose through describeNode (AND / OR / NOT)", () => {
    const tree: CustomNode = {
      type: "and",
      children: [
        leaf(cond("roce", ">", 15)),
        { type: "not", child: leaf(cond("debtToEquity", ">", 1)) },
      ],
    };
    const s = describeNode(tree);
    expect(s).toContain("AND");
    expect(s).toContain("NOT");
    expect(s).toContain("ROCE (latest) > 15%");
    expect(s).toContain("Debt / Equity > 1 ×");
  });
});
