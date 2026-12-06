import { describe, expect, test } from "bun:test";
import {
  validateReportedCompany,
  looksLikeCompanyInPerson,
  looksLikeCompanyName,
  looksLikePersonName,
  guardInsiderPersonCompany,
} from "../../src/lib/engine/company-name-guard";

describe("validateReportedCompany — real names pass", () => {
  test("plain names", () => {
    expect(validateReportedCompany("Tata Consultancy Services")).toEqual({ ok: true, name: "Tata Consultancy Services", reason: null });
    expect(validateReportedCompany("Kalyan Jewellers")).toEqual({ ok: true, name: "Kalyan Jewellers", reason: null });
    expect(validateReportedCompany("Delta Corp Ltd")).toEqual({ ok: true, name: "Delta Corp Ltd", reason: null });
  });
  test("whitespace/quotes trimmed", () => {
    expect(validateReportedCompany("  Man Infra  ").name).toBe("Man Infra");
    expect(validateReportedCompany('"Bansal Wire"').name).toBe("Bansal Wire");
  });
  test("trailing headline-verb junk is trimmed (the '… announced' live bug)", () => {
    expect(validateReportedCompany("Salem Erode Investments Limited announced").name).toBe("Salem Erode Investments Limited");
    expect(validateReportedCompany("Ratnaveer Precision Engineering said").name).toBe("Ratnaveer Precision Engineering");
  });
});

describe("validateReportedCompany — garbage is rejected, never written", () => {
  test("single headline descriptors ('The' live bug)", () => {
    expect(validateReportedCompany("The").ok).toBe(false);
    expect(validateReportedCompany("Board").ok).toBe(false);
    expect(validateReportedCompany("Company").ok).toBe(false);
  });
  test("names ending in a news-fragment word ('… Share Price Jumps After' live bug)", () => {
    const r = validateReportedCompany("Man Infraconstruction Share Price Jumps After");
    expect(r.ok).toBe(false);
    expect(r.reason).toContain("fragment");
  });
  test("names carrying TWO+ fragment words anywhere are headline phrases", () => {
    expect(validateReportedCompany("Man Infraconstruction Share Price Jumps After Deal").ok).toBe(false);
    expect(validateReportedCompany("Stock Surges After Buyback").ok).toBe(false);
  });
  test("too short / non-alphabetic", () => {
    expect(validateReportedCompany("AB").ok).toBe(false);
    expect(validateReportedCompany("   ").ok).toBe(false);
    expect(validateReportedCompany("123").ok).toBe(false);
  });
  test("implausibly long strings are rejected", () => {
    expect(validateReportedCompany("X".repeat(200)).ok).toBe(false);
  });
  test("Ltd suffix is legitimate — NOT a fragment word", () => {
    expect(validateReportedCompany("Pipan Oils Ltd").ok).toBe(true);
  });
});

describe("looksLikeCompanyInPerson — the containment guard", () => {
  test("person === company (the Happiest Minds live bug)", () => {
    expect(looksLikeCompanyInPerson("Happiest Minds", "Happiest Minds")).toBe(true);
  });
  test("person contains the company", () => {
    expect(looksLikeCompanyInPerson("Happiest Minds Technologies Ltd", "Happiest Minds")).toBe(true);
  });
  test("person is a fragment of the company", () => {
    expect(looksLikeCompanyInPerson("Happiest", "Happiest Minds")).toBe(true);
  });
  test("person carries company markers", () => {
    expect(looksLikeCompanyInPerson("Ashok Soota Technologies", "Happiest Minds")).toBe(true);
  });
  test("a real person vs a real company → false", () => {
    expect(looksLikeCompanyInPerson("Rajiv Singh", "Delta Corp")).toBe(false);
    expect(looksLikeCompanyInPerson("Anil Rao", "KPIT Technologies")).toBe(false);
    expect(looksLikeCompanyInPerson("Ratan Tata", "Tata Motors")).toBe(false);
  });
});

describe("looksLikeCompanyName / looksLikePersonName — shape heuristics", () => {
  test("company-like text", () => {
    expect(looksLikeCompanyName("Happiest Minds Technologies Ltd")).toBe(true);
    expect(looksLikeCompanyName("Three Capital Word Managers Fund")).toBe(true);
    expect(looksLikeCompanyName("Ashok Soota")).toBe(false);
  });
  test("person-like text", () => {
    expect(looksLikePersonName("Ashok Soota")).toBe(true);
    expect(looksLikePersonName("Rajiv Singh")).toBe(true);
    expect(looksLikePersonName("Happiest Minds")).toBe(true);
    expect(looksLikePersonName("Happiest Minds Technologies Ltd")).toBe(false);
    expect(looksLikePersonName("One")).toBe(false);
  });
});

describe("guardInsiderPersonCompany — the row-level guard", () => {
  test("clean pair passes through untouched", () => {
    const g = guardInsiderPersonCompany("Rajiv Singh", "Delta Corp");
    expect(g.person).toBe("Rajiv Singh");
    expect(g.company).toBe("Delta Corp");
    expect(g.swapped).toBe(false);
    expect(g.note).toBeNull();
  });

  test("person === company → person nulled with the honest note (live bug)", () => {
    const g = guardInsiderPersonCompany("Happiest Minds", "Happiest Minds");
    expect(g.person).toBeNull();
    expect(g.company).toBe("Happiest Minds");
    expect(g.swapped).toBe(false);
    expect(g.note).toContain("no honest person");
  });

  test("company text in person + person text in company → fields swapped back", () => {
    const g = guardInsiderPersonCompany("Happiest Minds Technologies Ltd", "Ashok Soota");
    expect(g.swapped).toBe(true);
    expect(g.person).toBe("Ashok Soota");
    expect(g.company).toBe("Happiest Minds Technologies Ltd");
  });

  test("person that merely contains the company (LLM fragment) → nulled, row dropped by caller", () => {
    const g = guardInsiderPersonCompany("Delta Corp promoter group", "Delta Corp");
    expect(g.person).toBeNull();
    expect(g.company).toBe("Delta Corp");
  });
});

describe("company-name-guard — v4.6 live-data hardening", () => {
  test("generic-only phrase \"The company's\" is rejected (possessive stripped)", () => {
    expect(validateReportedCompany("The company's").ok).toBe(false);
    expect(validateReportedCompany("The company").ok).toBe(false);
    expect(validateReportedCompany("Board of the company").ok).toBe(false);
  });
  test("possessive suffix on real names survives", () => {
    expect(validateReportedCompany("Tavexia Lifecare Limited's").ok).toBe(true);
  });
  test("real company names still pass", () => {
    expect(validateReportedCompany("Gland Pharma").ok).toBe(true);
    expect(validateReportedCompany("Bata India").ok).toBe(true);
    expect(validateReportedCompany("Novartis India").ok).toBe(true);
  });
});
