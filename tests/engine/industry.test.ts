import { describe, expect, test } from "bun:test";
import { industryGroup, industryNote } from "../../src/lib/engine/industry";
import { profile, bankProfile, cyclicalProfile } from "./fixtures";

describe("industryGroup", () => {
  test("financial companyType wins over everything", () => {
    expect(industryGroup(bankProfile())).toBe("financial");

    expect(industryGroup(bankProfile({ sector: "Materials", industry: "Steel" }))).toBe("financial");
  });
  test("cyclical: sector set (Materials, Automobiles) — except consumer-franchise industries like paints under Materials", () => {
    expect(industryGroup(cyclicalProfile())).toBe("cyclical");
    expect(industryGroup(profile({ sector: "Automobiles", industry: "Passenger Cars" }))).toBe("cyclical");

    expect(industryGroup(profile({ sector: "Materials", industry: "Paints" }))).toBe("consumer");
    expect(industryGroup(profile({ sector: "Materials", industry: "Adhesives & Sealants" }))).toBe("consumer");
  });
  test("cyclical: industry keyword hints (case-insensitive)", () => {
    expect(industryGroup(profile({ sector: " Industrials ", industry: "Capital Goods" }))).toBe("cyclical");
    expect(industryGroup(profile({ sector: "Industrials", industry: "steel castings & forging" }))).toBe("cyclical");
    expect(industryGroup(profile({ sector: "Energy", industry: "Coal Mining" }))).toBe("cyclical");
    expect(industryGroup(profile({ sector: "Consumer Discretionary", industry: "Auto Components" }))).toBe("cyclical");
  });
  test("consumer: sector set + keyword hints", () => {
    expect(industryGroup(profile({ sector: "Consumer", industry: "Packaged Foods" }))).toBe("consumer");
    expect(industryGroup(profile({ sector: "Fast Moving Consumer Goods", industry: "Personal Care" }))).toBe("consumer");
    expect(industryGroup(profile({ sector: "Materials", industry: "Paints" }))).toBe("consumer");
    expect(industryGroup(profile({ sector: "Consumer Discretionary", industry: "Retail" }))).toBe("consumer");
  });
  test("consumer retail under the Consumer sector stays consumer (autos are the cyclical exception)", () => {
    expect(industryGroup(profile({ sector: "Consumer", industry: "Retail Chains" }))).toBe("consumer");
  });
  test("standard: IT, pharma, telecom, energy, services", () => {
    expect(industryGroup(profile())).toBe("standard");
    expect(industryGroup(profile({ sector: "Healthcare", industry: "Pharmaceuticals" }))).toBe("standard");
    expect(industryGroup(profile({ sector: "Telecommunication", industry: "Wireless" }))).toBe("standard");
    expect(industryGroup(profile({ sector: "Industrials", industry: "Aerospace & Defence" }))).toBe("standard");
  });
  test("classification is deterministic across repeated calls", () => {
    const p = profile({ sector: "Materials", industry: "Steel" });
    expect(industryGroup(p)).toBe(industryGroup(p));
  });
});

describe("industryNote", () => {
  test("each group returns a distinct, explanatory note", () => {
    const notes = [
      industryNote(bankProfile()),
      industryNote(cyclicalProfile()),
      industryNote(profile({ sector: "Consumer", industry: "FMCG" })),
      industryNote(profile()),
    ];
    expect(new Set(notes).size).toBe(4);
  });
  test("financial note explains why EBITDA/leverage metrics are not used", () => {
    expect(industryNote(bankProfile())).toContain("not used");
  });
  test("cyclical note explains normalised earnings", () => {
    expect(industryNote(cyclicalProfile())).toContain("normalised");
  });
  test("consumer note explains the quality premium", () => {
    expect(industryNote(profile({ sector: "Consumer", industry: "FMCG" }))).toContain("quality premium");
  });
});
