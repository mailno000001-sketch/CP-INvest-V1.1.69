import { describe, expect, test } from "bun:test";
import {
  LYNCH_BOOKS_CANON,
  MUKHERJEA_BOOKS_CANON,
  LT_BOOKS_CROSSCHECK,
  ltBooksCrosscheckStats,
  LYNCH_BOOKS_CANON_COUNT,
  MUKHERJEA_BOOKS_CANON_COUNT,
  type LtBooksCrosscheckEntry,
} from "@/lib/engine/lt-books-canon";
import { LYNCH_CANON, MUKHERJEA_CANON, type MasterCanonItem } from "@/lib/engine/masters-canon";
import { longTermRulebookStats } from "@/lib/engine/longterm-ai-engine";
import { peterLynchRules } from "@/lib/engine/peter-lynch";
import { saurabhMukherjeaRules } from "@/lib/engine/saurabh-mukherjea";
import { makeFacts, fy } from "./fixtures";
import type { LynchCtx } from "@/lib/engine/peter-lynch";

describe("lt-books-canon — the two-book Lynch + Mukherjea knowledge-base merge", () => {
  test("the new canon slices carry exactly the crosscheck-pinned counts (44 Lynch + 23 Mukherjea = 67 new items)", () => {
    expect(LYNCH_BOOKS_CANON.length).toBe(44);
    expect(MUKHERJEA_BOOKS_CANON.length).toBe(23);
    expect(LYNCH_BOOKS_CANON_COUNT).toBe(44);
    expect(MUKHERJEA_BOOKS_CANON_COUNT).toBe(23);
    expect(LYNCH_BOOKS_CANON.length + MUKHERJEA_BOOKS_CANON.length).toBe(67);
  });

  test("every new item is Long-term, uniquely ided, fully populated and source-attributed to the uploaded books", () => {
    const seen = new Set<string>();
    for (const item of [...LYNCH_BOOKS_CANON, ...MUKHERJEA_BOOKS_CANON] as MasterCanonItem[]) {
      expect(item.category).toBe("LT");
      expect(item.categoryName).toBe("Long-term investing");
      expect(seen.has(item.id)).toBe(false);
      seen.add(item.id);
      expect(item.id).toMatch(/^(PLB|SMB)-\d{2}$/);
      expect(item.conceptName.length).toBeGreaterThan(10);
      expect(item.text.length).toBeGreaterThan(40);
      expect(item.text.startsWith(item.conceptName)).toBe(true);
      expect(item.section).toMatch(/^lt_(lynch|mukherjea)_/);
      if (item.id.startsWith("PLB-")) {
        expect(item.source).toContain("Peter Lynch LONG TERM INVEST AI.json");
        expect(item.source).toContain("crosscheck 2026-12-06: added-new");
      } else {
        expect(item.source).toContain("Saurabh Mukherjea LONG TERM INVEST AI.json");
        expect(item.source).toContain("crosscheck 2026-12-06: added-new");
      }
    }
  });

  test("no id collides with the existing AI_Structured canon (the two sources stay disjoint)", () => {
    const existing = new Set([...LYNCH_CANON, ...MUKHERJEA_CANON].map((i) => i.id));
    for (const item of [...LYNCH_BOOKS_CANON, ...MUKHERJEA_BOOKS_CANON]) {
      expect(existing.has(item.id)).toBe(false);
    }
  });

  test("the books' own numbers survive verbatim in the new items", () => {
    const byId = new Map(LYNCH_BOOKS_CANON.map((i) => [i.id, i]));
    expect(byId.get("PLB-05")?.formula).toContain("6 percent");
    expect(byId.get("PLB-05")?.formula).toContain("13-14%");
    expect(byId.get("PLB-07")?.formula).toContain("7 million vehicles");
    expect(byId.get("PLB-07")?.formula).toContain("7.8M units");
    expect(byId.get("PLB-08")?.formula).toContain("1.2");
    expect(byId.get("PLB-08")?.exceptions).toContain("62.4%");
    expect(byId.get("PLB-30")?.exceptions).toContain("$308,450");
    expect(byId.get("PLB-33")?.formula).toContain("$349,140");
    expect(byId.get("PLB-35")?.formula).toContain("919.6");
    expect(byId.get("PLB-35")?.formula).toContain("1,565");
    expect(byId.get("PLB-42")?.formula).toContain("~25% return on the down payment");
    const smById = new Map(MUKHERJEA_BOOKS_CANON.map((i) => [i.id, i]));
    expect(smById.get("SMB-02")?.formula).toContain("28% p.a.");
    expect(smById.get("SMB-02")?.formula).toContain("Rs 1,211");
    expect(smById.get("SMB-03")?.formula).toContain("2 to 2.5x");
    expect(smById.get("SMB-03")?.execution).toContain("68%");
    expect(smById.get("SMB-06")?.formula).toContain("9% (FY05) to 13% (FY06)");
    expect(smById.get("SMB-08")?.formula).toContain("46%");
    expect(smById.get("SMB-08")?.formula).toContain("Rs 10 equity per Rs 100 of loans");
    expect(smById.get("SMB-13")?.formula).toContain("Rs 1.5 lakh crore");
    expect(smById.get("SMB-14")?.formula).toContain("-27%");
    expect(smById.get("SMB-19")?.formula).toContain("47% CAGR");
  });

  test("the crosscheck ledger accounts for every knowledge-base item of both uploads (329 entries)", () => {
    const stats = ltBooksCrosscheckStats();
    expect(stats.totalEntries).toBe(329);
    expect(stats.confirmedExisting).toBe(243);
    expect(stats.addedNew).toBe(84);
    expect(stats.mappedIllustration).toBe(2);
    expect(stats.confirmedExisting + stats.addedNew + stats.mappedIllustration).toBe(stats.totalEntries);
    expect(stats.newLynchItems).toBe(44);
    expect(stats.newMukherjeaItems).toBe(23);
  });

  test("the crosscheck covers every section of both uploaded JSONs", () => {
    const sections = new Set(LT_BOOKS_CROSSCHECK.map((e) => `${e.master}:${e.section}`));
    for (const s of [
      "peter-lynch:golden_rules",
      "peter-lynch:peters_principles",
      "peter-lynch:company_categories",
      "peter-lynch:formulas",
      "peter-lynch:core_strategies",
      "peter-lynch:buying_strategies",
      "peter-lynch:selling_strategies",
      "peter-lynch:portfolio_rules",
      "peter-lynch:research_methods",
      "peter-lynch:mistakes_to_avoid",
      "peter-lynch:twelve_silliest_sayings",
      "peter-lynch:fund_investing",
      "peter-lynch:sector_playbooks",
      "peter-lynch:market_psychology",
      "peter-lynch:checklists",
      "saurabh-mukherjea:1_core_screening_rules",
      "saurabh-mukherjea:2_key_formulas",
      "saurabh-mukherjea:3_investment_strategies",
      "saurabh-mukherjea:4_financial_planning_framework",
      "saurabh-mukherjea:5_stock_selection_checklist",
      "saurabh-mukherjea:6_ibas_moat_framework",
      "saurabh-mukherjea:7_mistakes_to_avoid",
      "saurabh-mukherjea:8_red_flags_and_warnings",
      "saurabh-mukherjea:9_valuation_rules",
      "saurabh-mukherjea:10_behavioral_rules",
      "saurabh-mukherjea:11_worked_examples",
      "saurabh-mukherjea:12_company_case_studies",
      "saurabh-mukherjea:13_performance_evidence",
    ]) {
      expect(sections.has(s)).toBe(true);
    }
  });

  test("every added-new crosscheck entry points at a real new canon id, every confirmed entry at a real existing id", () => {
    const newIds = new Set([...LYNCH_BOOKS_CANON, ...MUKHERJEA_BOOKS_CANON].map((i) => i.id));
    const existingIds = new Set([...LYNCH_CANON, ...MUKHERJEA_CANON].map((i) => i.id));
    for (const e of LT_BOOKS_CROSSCHECK as LtBooksCrosscheckEntry[]) {
      expect(e.note.length).toBeGreaterThan(3);
      if (e.status === "added-new") {
        const anchors = (e.newId ?? "").split(" · ").filter((x) => x.length > 0);
        expect(anchors.length).toBeGreaterThan(0);
        for (const a of anchors) expect(newIds.has(a)).toBe(true);
      } else if (e.status === "confirmed-existing") {
        const anchors = (e.existingId ?? "").split(" · ").filter((x) => x.length > 0);
        expect(anchors.length).toBeGreaterThan(0);
        for (const a of anchors) expect(existingIds.has(a)).toBe(true);
      }
    }
  });

  const richFacts = makeFacts({
    epsCagr10y: 20, pe: 10, earningsYieldPct: 5, dividendPayoutLatestPct: 60,
    netDebtCr: -100, debtToEquity: 0.3, workingCapitalCr: 120,
    dividendPayoutAvgPct: 50, dividendRaiseStreakYears: 6, profitableYearsPct: 100,
    priceToTangibleBook: 0.9, revenueCagr10y: 12, dividendYearsPaid: 11, dividendYearsTotal: 11,
    pCfo: 8, inventoryGrowthExcessPp: -2, netMarginPct: 12, netMarginAvg10y: 12,
    sharesCagr10y: 0.4, clientTopPct: 20, fcfMarginPct: 8, grossMarginTrendPp: 1,
    peVs5yPct: -5, sectorMedianPe: 12, promoterHoldingFirst: 50, promoterHoldingLatest: 52,
    price: 100, marketCapCr: 5000,
    latest: fy({ fiscalYear: "FY2025", year: 2025, goodwill: 5, totalAssets: 200, shares: 10, eps: 2 }),
  });

  test("the Peter Lynch engine now emits 34 checks + 203 principles (159 legacy + 44 books), all unique", () => {
    const r = peterLynchRules(richFacts, { institutionalSharePct: 8 } satisfies LynchCtx);
    expect(r.checks).toHaveLength(34);
    expect(r.principles).toHaveLength(203);
    const ids = new Set([...r.checks.map((c) => c.cite ?? ""), ...r.principles.map((p) => p.id)]);
    expect(ids.size).toBe(34 + 203);
    expect(r.principles.slice(0, 159).every((p) => !p.id.startsWith("PLB-"))).toBe(true);
    expect(r.principles.slice(159).every((p) => p.id.startsWith("PLB-"))).toBe(true);
    expect(r.why).toContain("203 unmeasured canon items");
    expect(r.why).toContain("44-item two-book canon merge");
  });

  test("the Saurabh Mukherjea engine now emits 15 checks + 69 principles (46 legacy + 23 books), all unique", () => {
    const cc = {
      status: "SAURABH MUKHERJEA PASS",
      yearsPassed: 10,
      yearsTested: 10,
      stats: { minimumRoce: 17.5, returnMetricName: "ROCE" },
    } as unknown as import("../../src/lib/engine/types").CoffeeCanResult;
    const r = saurabhMukherjeaRules(
      makeFacts({ marketCapCr: 5000, roceAvg10y: 25, rocePct: 25, revenueCagr10y: 15, impliedGrowthPct: 24.5, pe: 50 }),
      cc,
    );
    expect(r.checks).toHaveLength(15);
    expect(r.principles).toHaveLength(69);
    expect(r.principles.slice(0, 46).every((p) => !p.id.startsWith("SMB-"))).toBe(true);
    expect(r.principles.slice(46).every((p) => p.id.startsWith("SMB-"))).toBe(true);
    expect(r.why).toContain("69 unmeasured canon items");
    expect(r.why).toContain("23-item two-book canon merge");
  });

  test("the merged two-master rulebook carries 320 items across 14 families (48 measured, 272 AI-judgment)", () => {
    const stats = longTermRulebookStats();
    expect(stats.totalItems).toBe(320);
    expect(stats.measuredItems).toBe(48);
    expect(stats.aiRequiredItems).toBe(272);
    expect(stats.families).toHaveLength(14);
    expect(stats.families.reduce((s, f) => s + f.items, 0)).toBe(320);
    for (const f of stats.families) expect(f.items).toBeGreaterThan(0);
  });

  test("deterministic across runs", () => {
    const a = ltBooksCrosscheckStats();
    const b = ltBooksCrosscheckStats();
    expect(a).toEqual(b);
    expect(longTermRulebookStats()).toEqual(longTermRulebookStats());
  });
});
