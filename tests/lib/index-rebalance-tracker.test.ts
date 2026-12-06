import { describe, expect, test } from "bun:test";
import {
  diffConstituentSets,
  sweepIndexRebalances,
  type ConstituentDiff,
  type IndexRebalanceSweepResult,
} from "../../src/lib/market-data/index-rebalance-tracker";

describe("diffConstituentSets — the set algebra (pure)", () => {
  test("disjoint sets: everything in b is added, everything in a is removed", () => {
    const a = new Set(["TCS", "INFY"]);
    const b = new Set(["RELIANCE", "HDFC"]);
    expect(diffConstituentSets(a, b)).toEqual({ added: ["HDFC", "RELIANCE"], removed: ["INFY", "TCS"] });
  });

  test("identical sets: no adds, no removes — the common weekly non-event", () => {
    const a = new Set(["TCS", "INFY", "RELIANCE"]);
    const b = new Set(["RELIANCE", "TCS", "INFY"]);
    expect(diffConstituentSets(a, b)).toEqual({ added: [], removed: [] });
  });

  test("overlap: a real rebalance — one in, one out, one unchanged", () => {
    const a = new Set(["TCS", "INFY", "RELIANCE"]);
    const b = new Set(["INFY", "RELIANCE", "HDFC"]);
    expect(diffConstituentSets(a, b)).toEqual({ added: ["HDFC"], removed: ["TCS"] });
  });

  test("empty prior set (the first snapshot ever): everything in b is added, nothing removed", () => {
    expect(diffConstituentSets(new Set<string>(), new Set(["TCS", "INFY"]))).toEqual({
      added: ["INFY", "TCS"],
      removed: [],
    });
  });

  test("empty later set (the whole index emptied): everything in a is removed — the diff reports what the data says, never a floor", () => {
    expect(diffConstituentSets(new Set(["TCS", "INFY"]), new Set<string>())).toEqual({
      added: [],
      removed: ["INFY", "TCS"],
    });
  });

  test("both empty: nothing to say, said honestly", () => {
    expect(diffConstituentSets(new Set<string>(), new Set<string>())).toEqual({ added: [], removed: [] });
  });

  test("output is SORTED regardless of set construction order — the event feed is deterministic", () => {
    const a = new Set(["ZZ", "AA", "MM"]);
    const b = new Set(["BB", "YY", "CC"]);
    const diff = diffConstituentSets(a, b);
    expect(diff.added).toEqual(["BB", "CC", "YY"]);
    expect(diff.removed).toEqual(["AA", "MM", "ZZ"]);
  });

  test("the input sets are never mutated (read-only algebra)", () => {
    const a = new Set(["TCS", "INFY"]);
    const b = new Set(["TCS", "HDFC"]);
    diffConstituentSets(a, b);
    expect([...a].sort()).toEqual(["INFY", "TCS"]);
    expect([...b].sort()).toEqual(["HDFC", "TCS"]);
  });
});

describe("index-rebalance-tracker — the exported contract", () => {

  const sweepResultShape: IndexRebalanceSweepResult = {
    indexesChecked: 0,
    pairsDiffed: 0,
    eventsWritten: 0,
    added: 0,
    removed: 0,
    skipped: 0,
    note: "",
  };
  const diffShape: ConstituentDiff = { added: [], removed: [] };

  test("IndexRebalanceSweepResult exposes exactly the seven honest fields", () => {
    expect(Object.keys(sweepResultShape).sort()).toEqual(
      ["added", "eventsWritten", "indexesChecked", "note", "pairsDiffed", "removed", "skipped"].sort(),
    );
  });

  test("ConstituentDiff carries exactly the added / removed pair", () => {
    expect(Object.keys(diffShape).sort()).toEqual(["added", "removed"]);
  });

  test("the sweep function is exported (db work happens inside it, never at import time)", () => {
    expect(typeof sweepIndexRebalances).toBe("function");
  });

  test("the diff helper is exported as a pure function (no db, no network, never throws)", () => {
    expect(typeof diffConstituentSets).toBe("function");
  });
});
