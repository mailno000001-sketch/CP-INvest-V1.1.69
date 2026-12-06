import { describe, expect, test } from "bun:test";
import {
  looksLikeInsiderTrade,
  parseInsiderPerson,
  parseInsiderType,
  parseSharesLakh,
  extractInsiderCompany,
  classifyInsiderSignificance,
  insiderNetScore,
  insiderSeniorityScore,
  INSIDER_ROLE_WEIGHTS,
  computeInsiderStats,
  type InsiderTrade,
} from "../../src/lib/engine/insider-tracking";

const NOW = Date.parse("2026-03-30T12:00:00Z");
const DAY = 86_400_000;

function trade(partial: Partial<InsiderTrade>): InsiderTrade {
  return {
    id: "t1",
    ticker: "DELTA",
    companyName: "Delta Corp",
    person: "Rajiv Singh",
    role: "Promoter",
    type: "BUY",
    valueCr: 10,
    dateMs: NOW - DAY,
    sharesLakh: null,
    sourceUrl: "https://example.com/filing",
    ...partial,
  };
}

describe("looksLikeInsiderTrade — pre-filter", () => {
  test("promoter + bought", () => {
    expect(looksLikeInsiderTrade("Promoter Rajiv Singh bought 12 lakh shares of Delta Corp")).toBe(true);
  });
  test("insider + sold", () => {
    expect(looksLikeInsiderTrade("Insider selling detected at KPIT Technologies")).toBe(true);
  });
  test("SAST + acquired", () => {
    expect(looksLikeInsiderTrade("SAST disclosure: designated person acquired equity shares")).toBe(true);
  });
  test("director + disposed", () => {
    expect(looksLikeInsiderTrade("Director disposed shares of the company")).toBe(true);
  });
  test("order-win news is NOT an insider trade", () => {
    expect(looksLikeInsiderTrade("KPIT bags ₹250 crore order from Bosch")).toBe(false);
  });
  test("results chatter → false (noun without dealing verb)", () => {
    expect(looksLikeInsiderTrade("Promoter holding unchanged in Q3 shareholding pattern")).toBe(false);
  });
  test("empty → false", () => {
    expect(looksLikeInsiderTrade("")).toBe(false);
  });
});

describe("parseInsiderPerson — person + role extraction", () => {
  test("honorific stripped, default role Other", () => {
    const r = parseInsiderPerson("Mr. Rajiv Singh buys Delta Corp shares");
    expect(r.person).toBe("Rajiv Singh");
    expect(r.role).toBe("Other");
  });
  test("promoter keyword → role Promoter", () => {
    const r = parseInsiderPerson("Promoter Snehal Mehta sold shares of ABC Ltd");
    expect(r.person).toBe("Snehal Mehta");
    expect(r.role).toBe("Promoter");
  });
  test("chairman → Director band", () => {
    const r = parseInsiderPerson("Chairman and Managing Director Anil Gupta purchased shares of Sun Pharma");
    expect(r.person).toBe("Anil Gupta");
    expect(r.role).toBe("Director");
  });
  test("CFO → Officer band", () => {
    const r = parseInsiderPerson("CFO Priya Nair sold 5,000 shares");
    expect(r.person).toBe("Priya Nair");
    expect(r.role).toBe("Officer");
  });
  test("KMP → Officer band", () => {
    const r = parseInsiderPerson("KMP Vipul Shah bought shares under ESOP");
    expect(r.role).toBe("Officer");
  });
  test("no name before the verb → null person (never guessed)", () => {
    const r = parseInsiderPerson("Shares of the company were sold");
    expect(r.person).toBeNull();
  });
  test("role words alone are never a person", () => {
    const r = parseInsiderPerson("Promoter bought 2% stake from open market");
    expect(r.person).toBeNull();
  });
});

describe("parseInsiderType — dealing direction", () => {
  test("bought → BUY", () => {
    expect(parseInsiderType("Mr. X bought shares")).toBe("BUY");
  });
  test("offloaded → SELL", () => {
    expect(parseInsiderType("Promoter offloaded 12 lakh shares")).toBe("SELL");
  });
  test("no direction word → null", () => {
    expect(parseInsiderType("Promoter stake at 54%")).toBeNull();
  });
});

describe("parseSharesLakh — share counts in lakh", () => {
  test("'12.5 lakh shares' → 12.5", () => {
    expect(parseSharesLakh("bought 12.5 lakh shares of the company")).toBe(12.5);
  });
  test("'1,00,000 equity shares' → 1 lakh", () => {
    expect(parseSharesLakh("acquired 1,00,000 equity shares")).toBe(1);
  });
  test("no count → null", () => {
    expect(parseSharesLakh("acquired shares of the company")).toBeNull();
  });

  test("'…shares worth ₹2 crore in 2026' → null (year, not a count)", () => {
    expect(parseSharesLakh("Anil Ambani sold shares worth ₹2 crore in 2026")).toBeNull();
  });
  test("'on March 5, 2026 shares of Reliance were sold' → null (date year)", () => {
    expect(parseSharesLakh("on March 5, 2026 shares of Reliance were sold")).toBeNull();
  });
  test("'shares were sold in FY 2026' → null (fiscal year)", () => {
    expect(parseSharesLakh("shares were sold in FY 2026")).toBeNull();
  });
  test("'allotted 5000 shares' still parses (bare 4-digit REAL count, no date context)", () => {
    expect(parseSharesLakh("allotted 5000 shares under ESOP")).toBe(0.05);
  });
  test("'allotted 5,000 shares' still parses (comma keeps it out of the year shape)", () => {
    expect(parseSharesLakh("allotted 5,000 shares under ESOP")).toBe(0.05);
  });
  test("'shares acquired: 89,000' survives a rejected year elsewhere (pattern B)", () => {

    expect(parseSharesLakh("FY 2026 shares acquired: 89,000")).toBe(0.89);
  });
});

describe("extractInsiderCompany — whose shares were dealt", () => {
  test("'… shares of KPIT Technologies' pattern", () => {
    expect(extractInsiderCompany("Rajiv Singh bought 2 lakh shares of KPIT Technologies")).toBe("KPIT Technologies");
  });
  test("'<Company> shares bought by <person>' pattern", () => {
    expect(extractInsiderCompany("Delta Corp shares bought by promoter group")).toBe("Delta Corp");
  });
  test("no company named → null", () => {
    expect(extractInsiderCompany("Promoter bought shares from open market purchases")).toBeNull();
  });
});

describe("classifyInsiderSignificance — value vs market cap bands", () => {
  test("≥ 0.1% of mcap → MATERIAL (boundary included)", () => {
    expect(classifyInsiderSignificance(100, 100_000)).toBe("MATERIAL");
    expect(classifyInsiderSignificance(200, 100_000)).toBe("MATERIAL");
  });
  test("≥ 0.01% of mcap → NOTABLE", () => {
    expect(classifyInsiderSignificance(10, 100_000)).toBe("NOTABLE");
    expect(classifyInsiderSignificance(50, 100_000)).toBe("NOTABLE");
  });
  test("below → MINOR (routine disclosures)", () => {
    expect(classifyInsiderSignificance(1, 100_000)).toBe("MINOR");
  });
  test("unknown value or mcap → UNKNOWN (never guessed)", () => {
    expect(classifyInsiderSignificance(null, 100_000)).toBe("UNKNOWN");
    expect(classifyInsiderSignificance(100, null)).toBe("UNKNOWN");
    expect(classifyInsiderSignificance(null, null)).toBe("UNKNOWN");
  });
  test("non-positive inputs → UNKNOWN", () => {
    expect(classifyInsiderSignificance(0, 100_000)).toBe("UNKNOWN");
    expect(classifyInsiderSignificance(-5, 100_000)).toBe("UNKNOWN");
    expect(classifyInsiderSignificance(10, 0)).toBe("UNKNOWN");
  });
});

describe("insiderNetScore — net pressure over the 90-day window", () => {
  test("no trades → NO DATA, score 0", () => {
    const r = insiderNetScore([], NOW);
    expect(r.score).toBe(0);
    expect(r.label).toBe("NO DATA");
  });
  test("all buying with values → STRONG NET BUYING at the top", () => {
    const r = insiderNetScore(
      [trade({ valueCr: 100 }), trade({ id: "t2", valueCr: 100 }), trade({ id: "t3", valueCr: 100 })],
      NOW,
    );
    expect(r.score).toBe(100);
    expect(r.label).toBe("STRONG NET BUYING");
  });
  test("all selling → STRONG NET SELLING at the bottom", () => {
    const r = insiderNetScore(
      [trade({ type: "SELL", valueCr: 100 }), trade({ id: "t2", type: "SELL", valueCr: 100 })],
      NOW,
    );
    expect(r.score).toBe(-100);
    expect(r.label).toBe("STRONG NET SELLING");
  });
  test("balanced single buy + single sell of equal value → BALANCED OR QUIET", () => {
    const r = insiderNetScore([trade({ valueCr: 100 }), trade({ id: "t2", type: "SELL", valueCr: 100 })], NOW);
    expect(r.score).toBe(0);
    expect(r.label).toBe("BALANCED OR QUIET");
  });
  test("trades older than 90 days are excluded from the window", () => {
    const r = insiderNetScore([trade({ dateMs: NOW - 120 * DAY, valueCr: 999 })], NOW);
    expect(r.label).toBe("NO DATA");
    expect(r.score).toBe(0);
  });
  test("no ₹ values anywhere → count-only score (weaker, capped at 60)", () => {
    const r = insiderNetScore([trade({ valueCr: null }), trade({ id: "t2", valueCr: null }), trade({ id: "t3", valueCr: null })], NOW);
    expect(r.score).toBe(60);
    expect(r.label).toBe("STRONG NET BUYING");
    expect(r.why).toContain("no ₹ values disclosed");
  });
  test("why-text always carries the honest selling caveat", () => {
    const r = insiderNetScore([trade({ valueCr: 50 })], NOW);
    expect(r.why).toContain("NOT automatically negative");
  });
  test("future-dated trades are excluded (clock sanity)", () => {
    const r = insiderNetScore([trade({ dateMs: NOW + 30 * DAY, valueCr: 100 })], NOW);
    expect(r.label).toBe("NO DATA");
  });
});

describe("computeInsiderStats — dashboard aggregates", () => {
  test("totals, direction counts, net value", () => {
    const stats = computeInsiderStats(
      [
        trade({ valueCr: 100 }),
        trade({ id: "t2", valueCr: 200 }),
        trade({ id: "t3", type: "SELL", valueCr: 50 }),
      ],
      NOW,
    );
    expect(stats.total).toBe(3);
    expect(stats.buys).toBe(2);
    expect(stats.sells).toBe(1);
    expect(stats.netValueCr).toBe(250);
  });
  test("no valued trades → netValueCr null (never 0-pretend)", () => {
    const stats = computeInsiderStats([trade({ valueCr: null })], NOW);
    expect(stats.total).toBe(1);
    expect(stats.netValueCr).toBeNull();
  });
  test("last7d counts only the fresh trades", () => {
    const stats = computeInsiderStats(
      [trade({ dateMs: NOW - DAY }), trade({ id: "t2", dateMs: NOW - 20 * DAY })],
      NOW,
    );
    expect(stats.last7d).toBe(1);
    expect(stats.total).toBe(2);
  });
});

describe("looksLikeInsiderTrade — v1.7.7 NON-TRADE negative (regulator penalties are not dealings)", () => {
  test("a SEBI FINE headline with dealing verbs in its case history is NOT a trade", () => {

    expect(
      looksLikeInsiderTrade(
        "SEBI imposes Rs.27 crores fine on NDTV promoter for violation of insider trading norms — he had sold shares without making disclosure",
      ),
    ).toBe(false);
  });
  test("penalty / disgorgement / show-cause vocabulary disqualifies too", () => {
    expect(looksLikeInsiderTrade("SEBI slaps Rs 1 crore penalty on promoter; disgorgement ordered, debarment for 2 years — he had earlier offloaded shares")).toBe(false);
    expect(looksLikeInsiderTrade("Show cause notice to director over insider trading violation; he had purchased shares earlier")).toBe(false);
  });
  test("a REAL dealing disclosure still passes (no false negatives)", () => {
    expect(looksLikeInsiderTrade("Promoter Rajiv Singh bought 2 lakh shares of Delta Corp — SAST disclosure")).toBe(true);
    expect(looksLikeInsiderTrade("insider sold shares of KPIT Technologies; designated person dealing disclosed")).toBe(true);
  });
});

describe("insiderSeniorityScore — the OU-1 seniority-weighted net pressure (Task 6-a)", () => {
  test("no trades in the window → NO DATA, honest nulls", () => {
    const r = insiderSeniorityScore([], NOW);
    expect(r.label).toBe("NO DATA");
    expect(r.score).toBe(0);
    expect(r.weightedBuyValCr).toBeNull();
    expect(r.weightedSellValCr).toBeNull();
    expect(r.promoterBuys).toBe(0);
  });

  test("promoter buys outweigh officer sells of equal raw value (the design's L4 core)", () => {

    const r = insiderSeniorityScore(
      [trade({ role: "Promoter", valueCr: 100 }), trade({ id: "t2", role: "Officer", type: "SELL", valueCr: 100 })],
      NOW,
    );

    expect(r.score).toBe(33);
    expect(r.label).toBe("SENIORITY-WEIGHTED NET BUYING");
    expect(r.weightedBuyValCr).toBe(100);
    expect(r.weightedSellValCr).toBe(50);
    expect(r.promoterBuys).toBe(1);

    expect(insiderNetScore([trade({ role: "Promoter", valueCr: 100 }), trade({ id: "t2", role: "Officer", type: "SELL", valueCr: 100 })], NOW).score).toBe(0);
  });

  test("same roles, same values ⇒ identical to the plain net score (weights cancel)", () => {
    const trades = [
      trade({ role: "Promoter", valueCr: 90 }),
      trade({ id: "t2", role: "Promoter", type: "SELL", valueCr: 90 }),
    ];
    expect(insiderSeniorityScore(trades, NOW).score).toBe(0);
    expect(insiderSeniorityScore(trades, NOW).label).toBe("BALANCED OR QUIET");
  });

  test("single-trade windows carry the seniority in the WEIGHTED values (weights cancel at 100% share)", () => {
    const officerSell = insiderSeniorityScore([trade({ role: "Officer", type: "SELL", valueCr: 100 })], NOW);
    const promoterSell = insiderSeniorityScore([trade({ role: "Promoter", type: "SELL", valueCr: 100 })], NOW);

    expect(officerSell.score).toBe(-100);
    expect(promoterSell.score).toBe(-100);
    expect(officerSell.weightedSellValCr).toBe(50);
    expect(promoterSell.weightedSellValCr).toBe(100);
    expect(officerSell.label).toBe("STRONG SENIORITY-WEIGHTED SELLING");
    expect(INSIDER_ROLE_WEIGHTS.Promoter).toBeGreaterThan(INSIDER_ROLE_WEIGHTS.Director);
    expect(INSIDER_ROLE_WEIGHTS.Director).toBeGreaterThan(INSIDER_ROLE_WEIGHTS.Officer);
    expect(INSIDER_ROLE_WEIGHTS.Officer).toBeGreaterThan(INSIDER_ROLE_WEIGHTS.Other);
  });

  test("value-weighted ladder: strong promoter-led buying hits the top band", () => {
    const r = insiderSeniorityScore(
      [
        trade({ role: "Promoter", valueCr: 400 }),
        trade({ id: "t2", role: "Director", valueCr: 100 }),
      ],
      NOW,
    );

    expect(r.score).toBe(100);
    expect(r.label).toBe("STRONG SENIORITY-WEIGHTED BUYING");
    expect(r.why).toContain("2.3 shares");
    expect(r.why).toContain("4:1");
    expect(r.why).toContain("NOT automatically negative");
  });

  test("no ₹ values → seniority-weighted count-only score (capped at 60)", () => {
    const r = insiderSeniorityScore(
      [trade({ role: "Promoter", valueCr: null }), trade({ id: "t2", role: "Other", type: "SELL", valueCr: null })],
      NOW,
    );

    expect(r.score).toBe(36);
    expect(r.weightedBuyValCr).toBeNull();
    expect(r.why).toContain("no ₹ values disclosed");
  });

  test("the 90-day window discipline matches the plain engine", () => {
    expect(insiderSeniorityScore([trade({ dateMs: NOW - 120 * DAY, valueCr: 999 })], NOW).label).toBe("NO DATA");
    expect(insiderSeniorityScore([trade({ dateMs: NOW + 30 * DAY, valueCr: 100 })], NOW).label).toBe("NO DATA");
  });
});
