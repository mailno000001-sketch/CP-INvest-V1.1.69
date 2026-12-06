import { describe, expect, test } from "bun:test";
import { buildComparison } from "../../src/lib/engine/comparison";
import { buildAnalytics, type SectorCtx } from "../../src/lib/engine/index";
import {
  compounder,
  compounderProfile,
  bankYears,
  bankProfile,
  lossMakerYears,
  profile,
} from "./fixtures";

const NO_CTX = {} as SectorCtx;

function detail(over: Parameters<typeof buildAnalytics>[0]) {
  return buildAnalytics(over, NO_CTX);
}

const quality = detail({ profile: compounderProfile({ id: "q1" }), financials: compounder() });

const weakerCheap = detail({
  profile: compounderProfile({ id: "w1", name: "Weaker But Cheap Ltd", ticker: "WKCH", marketCapCr: 120, price: 12 }),
  financials: compounder({ revenueGrowthPct: 11 }),
});
const troubled = detail({ profile: profile({ id: "t1", name: "Troubled Ltd", ticker: "TRBL", marketCapCr: 100, price: 10 }), financials: lossMakerYears() });

describe("buildComparison — structure", () => {
  const cmp = buildComparison([quality, weakerCheap, troubled]);

  test("companies list preserves identity", () => {
    expect(cmp.companies.map((c) => c.id)).toEqual(["q1", "w1", "t1"]);
    expect(cmp.companies[0].ticker).toBe("CMPND");
  });
  test("~21 documented metric rows with better-direction and aligned values", () => {
    expect(cmp.rows.length).toBeGreaterThanOrEqual(20);
    const keys = cmp.rows.map((r) => r.key);
    for (const k of ["revenue-cagr-10y", "roce", "fcf", "de", "pe", "mos", "saurabh-mukherjea", "ii", "compounder", "flags", "classification"]) {
      expect(keys).toContain(k);
    }
    for (const row of cmp.rows) {
      expect(row.values).toHaveLength(3);
      expect(["high", "low", null]).toContain(row.better);
    }
  });
  test("values come from each company's own engine output (ROCE row = latest computed ROCE)", () => {
    const roceRow = cmp.rows.find((r) => r.key === "roce")!;
    const expected = quality.computed[quality.computed.length - 1]?.rocePct ?? null;
    expect(roceRow.values[0]).toBeCloseTo(expected ?? 0, 4);

    const iiRow = cmp.rows.find((r) => r.key === "ii")!;
    expect(iiRow.values[0]).toBe(quality.intelligentInvestor.total);
  });
  test("coffee-can row is a formatted status string", () => {
    const ccRow = cmp.rows.find((r) => r.key === "saurabh-mukherjea")!;
    expect(String(ccRow.values[0])).toContain("SAURABH MUKHERJEA PASS");
  });
  test("loss-maker FCF cell carries its REAL negative value — displayed, not hidden, zeroed or fabricated", () => {
    const fcfRow = cmp.rows.find((r) => r.key === "fcf")!;
    const v = fcfRow.values[2];
    expect(typeof v).toBe("number");
    expect(v as number).toBeLessThan(0);
  });
});

describe("buildComparison — narrative honesty", () => {
  const cmp = buildComparison([quality, weakerCheap, troubled]);

  test("headline names the compounder-score leader and separates business from price", () => {
    expect(cmp.headline).toContain("Compounder Industries Ltd");
    expect(cmp.headline).toContain("Compounder score");
    expect(cmp.headline).toContain("different questions");
  });
  test("WHY sentence cites growth, returns, cash conversion, flags and Saurabh Mukherjea", () => {
    const why = cmp.narrative[0];
    expect(why).toContain("WHY Compounder Industries Ltd");
    expect(why).toContain("revenue");
    expect(why).toContain("on capital");
    expect(why).toContain("CFO/PAT");
    expect(why).toContain("Saurabh Mukherjea");
  });
  test("BEST PRICE is a different company (the weaker-but-cheap one) and the engine refuses to decide for you", () => {
    const pricePara = cmp.narrative.find((n) => n.includes("BEST PRICE"));
    expect(pricePara).toBeDefined();
    expect(pricePara).toContain("Weaker But Cheap Ltd");
    expect(pricePara).toContain("does not make it for you");
  });
  test("risk asymmetry paragraph names the flagged company", () => {
    const risk = cmp.narrative.find((n) => n.includes("Risk asymmetry"));
    expect(risk).toContain("Troubled Ltd");
  });
  test("bottom line distinguishes stronger BUSINESS from better INVESTMENT", () => {
    const bottom = cmp.narrative[cmp.narrative.length - 1];
    expect(bottom).toContain("stronger BUSINESS");
    expect(bottom).toContain("better INVESTMENT");
    expect(bottom).toContain("margin of safety");
  });
  test("notes explain null semantics and that arrows are heuristics", () => {
    expect(cmp.notes.join(" ")).toContain("never silently passes");
    expect(cmp.notes.join(" ")).toContain("heuristics");
  });
});

describe("buildComparison — lenders and edge cases", () => {
  test("lender shows ROE in the ROCE row and null FCF rows", () => {
    const bank = detail({ profile: bankProfile({ id: "b1" }), financials: bankYears() });
    const cmp = buildComparison([quality, bank]);
    const roceRow = cmp.rows.find((r) => r.key === "roce")!;
    expect(roceRow.values[1]).toBeCloseTo(bank.computed[bank.computed.length - 1]?.roePct ?? 0, 4);
    const fcfRow = cmp.rows.find((r) => r.key === "fcf")!;
    expect(fcfRow.values[1]).toBeNull();
    expect(fcfRow.values[0]).not.toBeNull();
    expect(roceRow.note).toContain("Lenders show ROE");
  });
  test("empty comparison degrades gracefully", () => {
    const cmp = buildComparison([]);
    expect(cmp.headline).toBe("No companies to compare.");
    expect(cmp.companies).toHaveLength(0);
    expect(cmp.narrative).toHaveLength(0);
  });
  test("single company: leader named, no runner-up clause", () => {
    const cmp = buildComparison([quality]);
    expect(cmp.headline).toContain("Compounder Industries Ltd");
    expect(cmp.headline).not.toContain("ahead of");
    expect(cmp.narrative[cmp.narrative.length - 1]).not.toContain("closest challenger");
  });
  test("never throws on a company with empty financials", () => {
    const empty = detail({ profile: profile({ id: "e1", marketCapCr: null, price: null }), financials: [] });
    expect(() => buildComparison([quality, empty])).not.toThrow();
    const cmp = buildComparison([quality, empty]);
    expect(cmp.companies).toHaveLength(2);
  });
});
