import { describe, expect, test } from "bun:test";
import {
  diffFinancialRows,
  mergeDeepResearchDelta,
  planDeltaAction,
  FINANCIAL_DIFF_FIELDS,
  FULL_REWRITE_FIELD_THRESHOLD,
  type DeepResearchLite,
  type FinancialRowsDiff,
} from "../../src/lib/engine/delta";
import { fy } from "./fixtures";

function lite(over: Partial<DeepResearchLite> = {}): DeepResearchLite {
  return {
    moat: null,
    risks: [],
    outlook: null,
    growthDrivers: [],
    quotes: [],
    sources: [],
    ...over,
  };
}

function diffOf(prev: ReturnType<typeof fy>[], next: ReturnType<typeof fy>[]): FinancialRowsDiff {
  return diffFinancialRows(prev, next);
}

describe("DELTA ENGINE — diffFinancialRows", () => {
  test("identical rows → all unchanged, plan skip", () => {
    const prev = [fy({ year: 2023, revenue: 100, pat: 10 }), fy({ year: 2024, revenue: 120, pat: 12 })];
    const d = diffOf(prev, [fy({ year: 2023, revenue: 100, pat: 10 }), fy({ year: 2024, revenue: 120, pat: 12 })]);
    expect(d.added).toHaveLength(0);
    expect(d.changed).toHaveLength(0);
    expect(d.unchangedYears.sort()).toEqual([2023, 2024]);
    expect(d.changedFieldCount).toBe(0);
    expect(d.droppedYears).toHaveLength(0);
    expect(d.perYear.map((p) => p.kind)).toEqual(["unchanged", "unchanged"]);
    expect(planDeltaAction(d)).toBe("skip");
  });

  test("one changed field (null → value) → changed with the field named", () => {
    const prev = [fy({ year: 2024, revenue: 100 })];
    const next = [fy({ year: 2024, revenue: 100, auditor: "Deloitte" })];
    const d = diffOf(prev, next);
    expect(d.added).toHaveLength(0);
    expect(d.changed).toHaveLength(1);
    expect(d.changed[0].auditor).toBe("Deloitte");
    expect(d.perYear[0].kind).toBe("changed");
    expect(d.perYear[0].changedFields).toEqual(["auditor"]);
    expect(d.changedFieldCount).toBe(1);
    expect(planDeltaAction(d)).toBe("partial");
  });

  test("value → null is a change too (withdrawn disclosure)", () => {
    const prev = [fy({ year: 2024, revenue: 100, grossProfit: 40 })];
    const next = [fy({ year: 2024, revenue: 100, grossProfit: null })];
    const d = diffOf(prev, next);
    expect(d.changed).toHaveLength(1);
    expect(d.perYear[0].changedFields).toEqual(["grossProfit"]);
  });

  test("numbers within 1e-9 → unchanged (float noise tolerance)", () => {
    const prev = [fy({ year: 2024, revenue: 100.0000000001 })];
    const next = [fy({ year: 2024, revenue: 100 })];
    const d = diffOf(prev, next);
    expect(d.changed).toHaveLength(0);
    expect(d.unchangedYears).toEqual([2024]);
  });

  test("numbers differing by more than 1e-9 → changed", () => {
    const prev = [fy({ year: 2024, revenue: 100 })];
    const next = [fy({ year: 2024, revenue: 100.001 })];
    const d = diffOf(prev, next);
    expect(d.changed).toHaveLength(1);
    expect(d.perYear[0].changedFields).toEqual(["revenue"]);
  });

  test("null and undefined are equal (never a change)", () => {
    const prev = [fy({ year: 2024, revenue: 100, eps: null })];
    const next = [fy({ year: 2024, revenue: 100, eps: undefined })];
    const d = diffOf(prev, next);
    expect(d.changed).toHaveLength(0);
    expect(planDeltaAction(d)).toBe("skip");
  });

  test("ordering-insensitive: years matched by number, not position", () => {
    const prev = [fy({ year: 2022, revenue: 80 }), fy({ year: 2023, revenue: 90 }), fy({ year: 2024, revenue: 100 })];
    const next = [fy({ year: 2024, revenue: 100 }), fy({ year: 2023, revenue: 95 }), fy({ year: 2022, revenue: 80 })];
    const d = diffOf(prev, next);
    expect(d.added).toHaveLength(0);
    expect(d.changed).toHaveLength(1);
    expect(d.changed[0].year).toBe(2023);
    expect(d.droppedYears).toHaveLength(0);
    expect(planDeltaAction(d)).toBe("partial");
  });

  test("new year → added + structural (plan full)", () => {
    const prev = [fy({ year: 2023, revenue: 90 })];
    const next = [fy({ year: 2023, revenue: 90 }), fy({ year: 2024, revenue: 100 })];
    const d = diffOf(prev, next);
    expect(d.added).toHaveLength(1);
    expect(d.added[0].year).toBe(2024);
    expect(d.unchangedYears).toEqual([2023]);
    expect(d.perYear.find((p) => p.year === 2024)?.kind).toBe("added");
    expect(planDeltaAction(d)).toBe("full");
  });

  test("dropped year → flagged, never silently removed, plan full", () => {
    const prev = [fy({ year: 2022, revenue: 80 }), fy({ year: 2023, revenue: 90 })];
    const next = [fy({ year: 2023, revenue: 90 })];
    const d = diffOf(prev, next);
    expect(d.droppedYears).toEqual([2022]);
    expect(d.added).toHaveLength(0);
    expect(d.changed).toHaveLength(0);

    expect(planDeltaAction(d)).toBe("full");
  });

  test("changed + added together → structural full", () => {
    const prev = [fy({ year: 2023, revenue: 90 })];
    const next = [fy({ year: 2023, revenue: 91 }), fy({ year: 2024, revenue: 100 })];
    expect(planDeltaAction(diffOf(prev, next))).toBe("full");
  });

  test("empty prev → everything added (first import of a company)", () => {
    const d = diffOf([], [fy({ year: 2023, revenue: 90 }), fy({ year: 2024, revenue: 100 })]);
    expect(d.added).toHaveLength(2);
    expect(planDeltaAction(d)).toBe("full");
  });

  test("empty next with non-empty prev → all dropped, flagged", () => {
    const d = diffOf([fy({ year: 2023, revenue: 90 })], []);
    expect(d.droppedYears).toEqual([2023]);
    expect(planDeltaAction(d)).toBe("full");
  });

  test("both empty → skip", () => {
    expect(planDeltaAction(diffOf([], []))).toBe("skip");
  });

  test("string fields compare by trimmed text (auditor churn guard)", () => {
    const prev = [fy({ year: 2024, auditor: "Deloitte Haskin & Sells LLP" })];
    const next = [fy({ year: 2024, auditor: "  Deloitte Haskin & Sells LLP  " })];
    expect(diffOf(prev, next).changed).toHaveLength(0);
  });

  test("changedFieldCount accumulates across years and fields", () => {
    const prev = [fy({ year: 2023, revenue: 90, pat: 9 }), fy({ year: 2024, revenue: 100, pat: 10 })];
    const next = [
      fy({ year: 2023, revenue: 91, pat: 9 }),
      fy({ year: 2024, revenue: 100, pat: 11, eps: 5 }),
    ];
    const d = diffOf(prev, next);
    expect(d.changed).toHaveLength(2);
    expect(d.changedFieldCount).toBe(3);
    expect(d.perYear.find((p) => p.year === 2023)?.changedFields).toEqual(["revenue"]);
    expect(d.perYear.find((p) => p.year === 2024)?.changedFields).toEqual(["pat", "eps"]);
  });

  test("FINANCIAL_DIFF_FIELDS covers every data field of YearlyFinancials", () => {

    const identity = new Set(["fiscalYear", "year", "reportingDate"]);
    const fields = FINANCIAL_DIFF_FIELDS as readonly string[];
    expect(fields).toHaveLength(58);
    expect(new Set(fields).size).toBe(58);
    const covered = new Set(fields);
    const sample = [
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
    ];
    for (const f of sample) {
      expect(covered.has(f)).toBe(true);
      expect(identity.has(f)).toBe(false);
    }
  });
});

describe("DELTA ENGINE — planDeltaAction thresholds", () => {
  test(`exactly ${FULL_REWRITE_FIELD_THRESHOLD - 1} changed fields → partial (below threshold)`, () => {
    const base: Record<string, number | null> = {};
    const edited: Record<string, number | null> = {};
    const numericFields = [
      "revenue",
      "ebitda",
      "ebit",
      "otherIncome",
      "interestExpense",
      "tax",
      "pat",
      "eps",
      "cfo",
      "capex",
    ];
    for (const f of numericFields) {
      base[f] = 1;
      edited[f] = 2;
    }
    const prev = [fy({ year: 2024, ...base })];
    const next = [fy({ year: 2024, ...edited })];
    const d = diffOf(prev, next);
    expect(d.changedFieldCount).toBe(10);

    const fiveEdit: Record<string, number | null> = {};
    for (const f of numericFields.slice(0, 5)) fiveEdit[f] = 2;
    const d5 = diffOf([fy({ year: 2024, ...base })], [fy({ year: 2024, ...base, ...fiveEdit })]);
    expect(d5.changedFieldCount).toBe(5);
    expect(planDeltaAction(d5)).toBe("partial");
  });

  test(`${FULL_REWRITE_FIELD_THRESHOLD}+ changed fields → full (structural rewrite)`, () => {
    const numericFields = [
      "revenue",
      "ebitda",
      "ebit",
      "otherIncome",
      "interestExpense",
      "tax",
    ];
    const base: Record<string, number | null> = {};
    const edited: Record<string, number | null> = {};
    for (const f of numericFields) {
      base[f] = 1;
      edited[f] = 2;
    }
    const d = diffOf([fy({ year: 2024, ...base })], [fy({ year: 2024, ...edited })]);
    expect(d.changedFieldCount).toBe(FULL_REWRITE_FIELD_THRESHOLD);
    expect(planDeltaAction(d)).toBe("full");
  });

  test("6 fields spread across two years also → full", () => {
    const a: Record<string, number | null> = { revenue: 1, ebitda: 1, ebit: 1 };
    const b: Record<string, number | null> = { revenue: 2, ebitda: 2, ebit: 2 };
    const d = diffOf(
      [fy({ year: 2023, ...a }), fy({ year: 2024, ...a })],
      [fy({ year: 2023, ...a, tax: 2 }), fy({ year: 2024, ...b })],
    );
    expect(d.changedFieldCount).toBe(4);

    const d6 = diffOf(
      [fy({ year: 2023, ...a, pat: 1, eps: 1 }), fy({ year: 2024, ...a })],
      [fy({ year: 2023, ...a, tax: 2, pat: 2, eps: 2 }), fy({ year: 2024, ...b })],
    );
    expect(d6.changedFieldCount).toBe(6);
    expect(planDeltaAction(d6)).toBe("full");
    expect(planDeltaAction(d)).toBe("partial");
  });

  test("dropped-only diff → full (never a silent delete)", () => {
    const d = diffOf([fy({ year: 2022, revenue: 80 }), fy({ year: 2023, revenue: 90 })], [
      fy({ year: 2023, revenue: 90 }),
    ]);
    expect(planDeltaAction(d)).toBe("full");
  });

  test("added-only diff → full", () => {
    const d = diffOf([fy({ year: 2023, revenue: 90 })], [fy({ year: 2023, revenue: 90 }), fy({ year: 2024, revenue: 100 })]);
    expect(planDeltaAction(d)).toBe("full");
  });
});

describe("DELTA ENGINE — mergeDeepResearchDelta", () => {
  const NOW = "2026-03-31T10:00:00.000Z";

  test("new risks appended; case-insensitive dedup keeps prev wording", () => {
    const prev = lite({ risks: ["Rising raw-material costs", "Client concentration in Europe"] });
    const delta = lite({
      risks: ["RISING RAW-MATERIAL COSTS", "Regulatory approval delay", "client   concentration in europe"],
    });
    const m = mergeDeepResearchDelta(prev, delta, NOW);
    expect(m.risks).toEqual(["Rising raw-material costs", "Client concentration in Europe", "Regulatory approval delay"]);
  });

  test("growth drivers: prev kept + new appended, dedup normalized", () => {
    const prev = lite({ growthDrivers: ["Export demand recovery", "Capacity expansion"] });
    const delta = lite({ growthDrivers: ["capacity   EXPANSION", "New product launch"] });
    const m = mergeDeepResearchDelta(prev, delta, NOW);
    expect(m.growthDrivers).toEqual(["Export demand recovery", "Capacity expansion", "New product launch"]);
  });

  test("moat replaced when delta non-null, kept when null", () => {
    const prev = lite({ moat: "Old moat narrative" });
    expect(mergeDeepResearchDelta(prev, lite({ moat: "Fresh synthesis on new evidence" }), NOW).moat).toBe(
      "Fresh synthesis on new evidence",
    );

    expect(mergeDeepResearchDelta(prev, lite({ moat: null }), NOW).moat).toBe("Old moat narrative");
  });

  test("outlook replaced when delta non-null, kept when null", () => {
    const prev = lite({ outlook: "Old outlook" });
    expect(mergeDeepResearchDelta(prev, lite({ outlook: "New outlook" }), NOW).outlook).toBe("New outlook");
    expect(mergeDeepResearchDelta(prev, lite({ outlook: null }), NOW).outlook).toBe("Old outlook");
  });

  test("quotes: prev + new, dedup by url + first 60 chars of text", () => {
    const q1 = { text: "We expect double-digit growth over the next three years across segments.", who: "CEO", source: "moneycontrol.com", url: "https://mc.com/a" };
    const q1Dup = { text: "We expect double-digit growth over the next three years across segments. Extra tail ignored.", who: "CEO", source: "moneycontrol.com", url: "https://mc.com/a" };
    const q2 = { text: "Margins will improve with operating leverage.", who: null, source: "et.com", url: "https://et.com/b" };
    const prev = lite({ quotes: [q1] });
    const delta = lite({ quotes: [q1Dup, q2] });
    const m = mergeDeepResearchDelta(prev, delta, NOW);
    expect(m.quotes).toHaveLength(2);
    expect(m.quotes[0].text).toBe(q1.text);
    expect(m.quotes[1].url).toBe("https://et.com/b");
  });

  test("same text on a different URL is NOT a duplicate (kept)", () => {
    const q = (url: string) => ({ text: "Identical quote text.", who: null, source: "h", url });
    const m = mergeDeepResearchDelta(lite({ quotes: [q("https://a.com")] }), lite({ quotes: [q("https://b.com")] }), NOW);
    expect(m.quotes).toHaveLength(2);
  });

  test("sources: prev + new, dedup by url (prev title wins)", () => {
    const prev = lite({ sources: [{ title: "Original title", url: "https://a.com/1" }] });
    const delta = lite({
      sources: [
        { title: "Reworded title for same url", url: "https://a.com/1" },
        { title: "Brand new source", url: "https://b.com/2" },
      ],
    });
    const m = mergeDeepResearchDelta(prev, delta, NOW);
    expect(m.sources).toEqual([
      { title: "Original title", url: "https://a.com/1" },
      { title: "Brand new source", url: "https://b.com/2" },
    ]);
  });

  test("empty delta returns prev intact (shape + content)", () => {
    const prev = lite({
      moat: "Moat",
      risks: ["R1"],
      outlook: "Outlook",
      growthDrivers: ["G1"],
      quotes: [{ text: "Q1", who: "CFO", source: "s.com", url: "https://s.com/1" }],
      sources: [{ title: "S1", url: "https://s.com/1" }],
    });
    const m = mergeDeepResearchDelta(prev, lite(), NOW);
    expect(m).toEqual(prev);
  });

  test("empty prev with a full delta → delta content through", () => {
    const delta = lite({
      moat: "M",
      risks: ["R"],
      outlook: "O",
      growthDrivers: ["G"],
      quotes: [{ text: "Q", who: null, source: "s", url: "https://s.com/1" }],
      sources: [{ title: "S", url: "https://s.com/1" }],
    });
    expect(mergeDeepResearchDelta(lite(), delta, NOW)).toEqual(delta);
  });

  test("prev is never mutated (pure merge)", () => {
    const prev = lite({ risks: ["R1"], growthDrivers: ["G1"], quotes: [{ text: "Q", who: null, source: "s", url: "u" }], sources: [{ title: "T", url: "u" }] });
    const snapshot = JSON.stringify(prev);
    mergeDeepResearchDelta(prev, lite({ risks: ["R2"], growthDrivers: ["G2"] }), NOW);
    expect(JSON.stringify(prev)).toBe(snapshot);
  });

  test("time-independent: different nowIso values produce identical merges", () => {
    const prev = lite({ risks: ["R1"] });
    const delta = lite({ risks: ["R2"] });
    const a = mergeDeepResearchDelta(prev, delta, "2020-01-01T00:00:00.000Z");
    const b = mergeDeepResearchDelta(prev, delta, "2099-12-31T23:59:59.999Z");
    expect(a).toEqual(b);
  });

  test("lists never shrink — dedup is the only removal", () => {
    const prev = lite({
      risks: ["A", "B", "C"],
      growthDrivers: ["X", "Y"],
      quotes: Array.from({ length: 5 }, (_, i) => ({ text: `Q${i}`, who: null, source: "s", url: `u${i}` })),
      sources: Array.from({ length: 5 }, (_, i) => ({ title: `S${i}`, url: `u${i}` })),
    });
    const delta = lite({ risks: ["B", "D"], growthDrivers: [] });
    const m = mergeDeepResearchDelta(prev, delta, NOW);
    expect(m.risks.length).toBeGreaterThanOrEqual(prev.risks.length);
    expect(m.risks).toContain("D");
    expect(m.quotes).toHaveLength(5);
    expect(m.sources).toHaveLength(5);
  });
});
