import { describe, expect, test } from "bun:test";
import {
  classifyActionKind,
  looksLikeCorporateAction,
  parseActionRatio,
  sanitizeActionRatio,
  extractCompanyFromActionTitle,
  actionImpactNote,
  computeActionStats,
  CORPORATE_ACTION_KINDS,
  type CorporateAction,
} from "../../src/lib/engine/corporate-actions";

const NOW = Date.parse("2026-03-30T12:00:00Z");
const DAY = 86_400_000;

function action(partial: Partial<CorporateAction>): CorporateAction {
  return {
    id: "a1",
    ticker: "TCS",
    companyName: "Tata Consultancy Services",
    kind: "BUYBACK",
    dateMs: NOW - DAY,
    valueCr: null,
    ratio: null,
    title: "TCS board approves buyback",
    sourceUrl: "https://example.com/filing",
    ...partial,
  };
}

describe("classifyActionKind — kind detection", () => {
  test("buyback variants", () => {
    expect(classifyActionKind("TCS board approves ₹16,000-crore buyback")).toBe("BUYBACK");
    expect(classifyActionKind("Company announces share repurchase programme")).toBe("BUYBACK");
  });
  test("bonus issue", () => {
    expect(classifyActionKind("Infosys announces bonus issue of 1:1")).toBe("BONUS");
    expect(classifyActionKind("Board recommends bonus shares")).toBe("BONUS");
  });
  test("stock split / sub-division", () => {
    expect(classifyActionKind("Kalyan Jewellers approves sub-division of shares")).toBe("SPLIT");
    expect(classifyActionKind("Company announces stock split of face value")).toBe("SPLIT");
  });
  test("dividend", () => {
    expect(classifyActionKind("Infosys declares interim dividend of ₹28 per share")).toBe("DIVIDEND");
  });
  test("rights issue", () => {
    expect(classifyActionKind("Board approves rights issue of ₹3,000 crore")).toBe("RIGHTS");
  });
  test("task 25-a kinds: delisting / name change / AGM / acquisition / divestment", () => {
    expect(classifyActionKind("Voluntary delisting: board approves delist proposal")).toBe("DELISTING");
    expect(classifyActionKind("Company renamed to Zydus Lifesciences")).toBe("NAME-CHANGE");
    expect(classifyActionKind("Notice of annual general meeting (AGM) on Sept 30")).toBe("AGM");
    expect(classifyActionKind("Bansal Wire acquires a copper plant for ₹500 crore")).toBe("ACQUISITION");
    expect(classifyActionKind("Adani firm to divest its cement division")).toBe("DIVESTMENT");
  });
  test("the allowed kind set is the full 10-kind union (schema kind is a free String)", () => {
    expect(CORPORATE_ACTION_KINDS).toEqual([
      "BUYBACK", "BONUS", "SPLIT", "DIVIDEND", "RIGHTS",
      "DELISTING", "NAME-CHANGE", "AGM", "ACQUISITION", "DIVESTMENT",
    ]);
  });
  test("not a corporate action → null", () => {
    expect(classifyActionKind("KPIT bags ₹250 crore order from Bosch")).toBeNull();
    expect(classifyActionKind("Q3 results: PAT up 18%")).toBeNull();
    expect(classifyActionKind("")).toBeNull();
  });
});

describe("looksLikeCorporateAction — announcement pre-filter", () => {
  test("kind + board verb", () => {
    expect(looksLikeCorporateAction("TCS board approves ₹16,000-crore buyback")).toBe(true);
    expect(looksLikeCorporateAction("Infosys declares special dividend")).toBe(true);
  });
  test("kind without an announcement verb → false", () => {
    expect(looksLikeCorporateAction("buyback was completed last year")).toBe(false);
  });
  test("announcement verb without a kind → false", () => {
    expect(looksLikeCorporateAction("Board approves Q3 results publication")).toBe(false);
  });
  test("empty → false", () => {
    expect(looksLikeCorporateAction("")).toBe(false);
  });
  test("task 25-a kinds pass the pre-filter with their own announcement verbs", () => {
    expect(looksLikeCorporateAction("Company to delist from NSE and BSE")).toBe(true);
    expect(looksLikeCorporateAction("Firm renamed after board approval")).toBe(true);
    expect(looksLikeCorporateAction("AGM scheduled for September 30")).toBe(true);
    expect(looksLikeCorporateAction("Board approves acquisition of a rival firm")).toBe(true);
    expect(looksLikeCorporateAction("Company divests stake in subsidiary, board informed")).toBe(true);
  });
});

describe("parseActionRatio — ratios as reported", () => {
  test("1:2 bonus", () => {
    expect(parseActionRatio("bonus issue in the ratio of 1:2")).toBe("1:2");
  });
  test("2:1 split", () => {
    expect(parseActionRatio("stock split in the ratio 2:1")).toBe("2:1");
  });
  test("1:10 sub-division", () => {
    expect(parseActionRatio("sub-division of face value 1:10")).toBe("1:10");
  });
  test("no ratio → null (never derived)", () => {
    expect(parseActionRatio("bonus issue announced")).toBeNull();
  });
});

describe("sanitizeActionRatio — the timestamp guard (live bug: ratio 10:36)", () => {
  test("well-formed ratios pass through untouched", () => {
    expect(sanitizeActionRatio("1:2", "bonus issue 1:2")).toBe("1:2");
    expect(sanitizeActionRatio("2:1", "stock split 2:1")).toBe("2:1");
    expect(sanitizeActionRatio(" 1:5 ", "rights entitlement 1:5")).toBe("1:5");
  });
  test("non digit:digit forms → null", () => {
    expect(sanitizeActionRatio("abc", "bonus")).toBeNull();
    expect(sanitizeActionRatio("1-2", "bonus")).toBeNull();
    expect(sanitizeActionRatio("1 : 2", "bonus")).toBeNull();
    expect(sanitizeActionRatio(null, "bonus")).toBeNull();
    expect(sanitizeActionRatio("", "bonus")).toBeNull();
  });
  test("either part > 100 → null (no real ratio is bigger)", () => {
    expect(sanitizeActionRatio("1:200", "split")).toBeNull();
    expect(sanitizeActionRatio("150:1", "split")).toBeNull();
  });
  test("HH:MM-shaped pair + an IST/am-pm marker nearby → null (the live 10:36 bug)", () => {
    expect(sanitizeActionRatio("10:36", "Cairn board meeting held at 10:36 IST, buyback discussed")).toBeNull();
    expect(sanitizeActionRatio("4:45", "filing submitted 4:45 pm on Tuesday")).toBeNull();
  });
  test("small second part stays a ratio even with a time marker present", () => {

    expect(sanitizeActionRatio("1:2", "AGM notice issued 10:36 IST, bonus 1:2")).toBe("1:2");
  });
  test("time-shaped pair WITHOUT any time marker stays (no evidence it is a clock)", () => {
    expect(sanitizeActionRatio("10:36", "bonus issue in the ratio 10:36")).toBe("10:36");
  });
});

describe("extractCompanyFromActionTitle — whose announcement", () => {
  test("'<Company> board approves …'", () => {
    expect(extractCompanyFromActionTitle("TCS board approves ₹16,000-crore buyback")).toBe("TCS");
  });
  test("'<Company> approves sub-division'", () => {
    expect(extractCompanyFromActionTitle("Kalyan Jewellers approves sub-division of shares")).toBe("Kalyan Jewellers");
  });
  test("'Board of <Company> has approved …'", () => {
    expect(extractCompanyFromActionTitle("Board of Tata Motors has approved rights issue")).toBe("Tata Motors");
  });
  test("noise prefix stripped", () => {
    expect(extractCompanyFromActionTitle("Corporate actions: Mphasis announces bonus issue")).toBe("Mphasis");
  });
  test("no company named → null", () => {
    expect(extractCompanyFromActionTitle("Board approves buyback of shares")).toBeNull();
  });
});

describe("actionImpactNote — honest significance per kind", () => {
  test("BUYBACK ≥ 1% of mcap → MATERIAL with the % quoted", () => {
    const r = actionImpactNote(action({ kind: "BUYBACK", valueCr: 16000 }), 100000);
    expect(r.significance).toBe("MATERIAL");
    expect(r.note).toContain("16,000");
    expect(r.note).toContain("16.00%");
  });
  test("BUYBACK 0.2%–1% → NOTABLE", () => {
    const r = actionImpactNote(action({ kind: "BUYBACK", valueCr: 500 }), 100000);
    expect(r.significance).toBe("NOTABLE");
  });
  test("BUYBACK below 0.2% → COSMETIC (token size)", () => {
    const r = actionImpactNote(action({ kind: "BUYBACK", valueCr: 100 }), 100000);
    expect(r.significance).toBe("COSMETIC");
  });
  test("BUYBACK undisclosed value → UNKNOWN", () => {
    const r = actionImpactNote(action({ kind: "BUYBACK", valueCr: null }), 100000);
    expect(r.significance).toBe("UNKNOWN");
    expect(r.note).toContain("undisclosed");
  });
  test("DIVIDEND ≥ 1% of mcap → MATERIAL special-dividend territory", () => {
    const r = actionImpactNote(action({ kind: "DIVIDEND", valueCr: 5000 }), 100000);
    expect(r.significance).toBe("MATERIAL");
    expect(r.note).toContain("special");
  });
  test("DIVIDEND small → COSMETIC with the trend caveat", () => {
    const r = actionImpactNote(action({ kind: "DIVIDEND", valueCr: 50 }), 100000);
    expect(r.significance).toBe("COSMETIC");
    expect(r.note).toContain("trend");
  });
  test("RIGHTS ≥ 5% of mcap → MATERIAL and says capital is RAISED", () => {
    const r = actionImpactNote(action({ kind: "RIGHTS", valueCr: 10000 }), 100000);
    expect(r.significance).toBe("MATERIAL");
    expect(r.note).toContain("RAISED");
  });
  test("RIGHTS small but known → NOTABLE", () => {
    const r = actionImpactNote(action({ kind: "RIGHTS", valueCr: 1000, ratio: "1:4" }), 100000);
    expect(r.significance).toBe("NOTABLE");
    expect(r.note).toContain("1:4");
  });
  test("BONUS is always COSMETIC — capital-structure action", () => {
    const r = actionImpactNote(action({ kind: "BONUS", ratio: "1:1", valueCr: null }), 100000);
    expect(r.significance).toBe("COSMETIC");
    expect(r.note).toContain("capital-structure");
    expect(r.note).toContain("1:1");
  });
  test("SPLIT is always COSMETIC — face value divided", () => {
    const r = actionImpactNote(action({ kind: "SPLIT", ratio: "1:10" }), null);
    expect(r.significance).toBe("COSMETIC");
    expect(r.note).toContain("face value");
  });
  test("value with unknown mcap → UNKNOWN (never guessed)", () => {
    const r = actionImpactNote(action({ kind: "DIVIDEND", valueCr: 500 }), null);
    expect(r.significance).toBe("UNKNOWN");
  });
  test("task 25-a kinds: DELISTING is always at least NOTABLE (an exit event)", () => {
    const r = actionImpactNote(action({ kind: "DELISTING", valueCr: null }), null);
    expect(r.significance).toBe("NOTABLE");
    expect(r.note).toContain("EXIT route");
  });
  test("task 25-a kinds: NAME-CHANGE and AGM are COSMETIC with honest notes", () => {
    expect(actionImpactNote(action({ kind: "NAME-CHANGE" }), 100_000).significance).toBe("COSMETIC");
    expect(actionImpactNote(action({ kind: "AGM" }), 100_000).significance).toBe("COSMETIC");
  });
  test("task 25-a kinds: ACQUISITION sized vs mcap — MATERIAL ≥5%, NOTABLE ≥1%, else COSMETIC", () => {
    expect(actionImpactNote(action({ kind: "ACQUISITION", valueCr: 10_000 }), 100_000).significance).toBe("MATERIAL");
    expect(actionImpactNote(action({ kind: "ACQUISITION", valueCr: 2_000 }), 100_000).significance).toBe("NOTABLE");
    expect(actionImpactNote(action({ kind: "ACQUISITION", valueCr: 100 }), 100_000).significance).toBe("COSMETIC");
    expect(actionImpactNote(action({ kind: "ACQUISITION", valueCr: null }), 100_000).significance).toBe("UNKNOWN");
  });
  test("task 25-a kinds: DIVESTMENT unknown size → UNKNOWN with the use-of-proceeds note", () => {
    const r = actionImpactNote(action({ kind: "DIVESTMENT", valueCr: null }), 100_000);
    expect(r.significance).toBe("UNKNOWN");
    expect(r.note).toContain("USE OF PROCEEDS");
  });
});

describe("computeActionStats — dashboard aggregates", () => {
  test("counts by kind + last 7 days", () => {
    const stats = computeActionStats(
      [
        action({ kind: "BUYBACK", dateMs: NOW - DAY }),
        action({ id: "a2", kind: "BONUS", dateMs: NOW - 2 * DAY }),
        action({ id: "a3", kind: "BUYBACK", dateMs: NOW - 30 * DAY }),
        action({ id: "a4", kind: "DIVIDEND", dateMs: NOW - 3 * DAY }),
      ],
      NOW,
    );
    expect(stats.total).toBe(4);
    expect(stats.byKind["BUYBACK"]).toBe(2);
    expect(stats.byKind["BONUS"]).toBe(1);
    expect(stats.byKind["DIVIDEND"]).toBe(1);
    expect(stats.last7d).toBe(3);
  });
  test("empty input → zeroed stats", () => {
    const stats = computeActionStats([], NOW);
    expect(stats.total).toBe(0);
    expect(stats.byKind).toEqual({});
    expect(stats.last7d).toBe(0);
  });
});
