import { beforeEach, describe, expect, mock, test } from "bun:test";

type Uni = { ticker: string; name: string; sector: string | null; marketCapCr: number | null };
let liveUniverse: Uni[] = [];
let deepUniverse: Uni[] = [];

const fakeDb = {
  liveStock: {
    findMany: async () => liveUniverse.map((u) => ({ ...u })),
  },
  company: {
    findMany: async () => deepUniverse.map((u) => ({ ...u })),
  },
};

mock.module("@/lib/db", () => ({ db: fakeDb }));
mock.module(require.resolve("@/lib/db"), () => ({ db: fakeDb }));

const SUT_PATH = require.resolve("../../src/lib/market-data/company-resolver");
const CACHE_PATH = require.resolve("../../src/lib/market-data/cache");

beforeEach(async () => {
  liveUniverse = [];
  deepUniverse = [];
  if (require.cache[SUT_PATH]) delete require.cache[SUT_PATH];
  if (require.cache[CACHE_PATH]) delete require.cache[CACHE_PATH];

  mock.module("@/lib/db", () => ({ db: fakeDb }));
  mock.module(require.resolve("@/lib/db"), () => ({ db: fakeDb }));

  const freshCR = (await import(SUT_PATH + "?iso=cr-test-fresh")) as typeof import("../../src/lib/market-data/company-resolver");
  freshCR.resetResolverCacheForTests();
});

const SUT = (await import(SUT_PATH + "?iso=lint-clean-fresh")) as typeof import("../../src/lib/market-data/company-resolver");

function loadUniverse() {
  liveUniverse = [
    { ticker: "RELIANCE", name: "Reliance Industries Limited", sector: "Energy", marketCapCr: 1_900_000 },
    { ticker: "LT", name: "Larsen & Toubro Limited", sector: "Construction", marketCapCr: 320_000 },
    { ticker: "HDFCBANK", name: "HDFC Bank Limited", sector: "Financials", marketCapCr: 1_400_000 },
    { ticker: "TATAPOWER", name: "The Tata Power Company Limited", sector: "Utilities", marketCapCr: 120_000 },
    { ticker: "DMART", name: "Avenue Supermarts Limited", sector: "Consumer", marketCapCr: 280_000 },
  ];
  deepUniverse = [

    { ticker: "RELIANCE", name: "Reliance Industries Limited", sector: "Energy", marketCapCr: 1_950_000 },
  ];
}

describe("company-resolver · normalizeCompanyName", () => {
  test("suffixes, punctuation and parenthesised text collapse away (the SUFFIXES list: ltd/limited/industries/india/co/corp/plc/inc…)", () => {
    const n = SUT.normalizeCompanyName;
    expect(n("Reliance Industries Limited")).toBe("reliance");
    expect(n("Larsen & Toubro Ltd.")).toBe("larsen toubro");
    expect(n("The Tata Power Company Limited")).toBe("the tata power company");
    expect(n("Avenue Supermarts Pvt Ltd (DMART)")).toBe("avenue supermarts");
  });
});

describe("company-resolver · nameMatchScore", () => {
  test("token overlap with the length penalty (hand-checked on the NORMALIZED forms)", () => {
    const s = SUT.nameMatchScore;

    expect(s("Reliance Industries", "Reliance Industries Limited")).toBe(1);

    expect(s("The Tata Power Company", "HDFC Bank Limited")).toBe(0);
  });
});

describe("company-resolver · isGenericDescriptor (the fabrication guard)", () => {
  test("all-common-noun descriptors stay UNRESOLVED; real names pass", () => {
    const g = SUT.isGenericDescriptor;
    expect(g("civil construction company")).toBe(true);
    expect(g("a leading pharma company")).toBe(false);
    expect(g("Reliance Industries")).toBe(false);
    expect(g("power")).toBe(false);
    expect(g("")).toBe(false);
  });
});

describe("company-resolver · resolveCompanies (in-memory universe)", () => {

  const CR_SUT_PATH = require.resolve("../../src/lib/market-data/company-resolver");
  const resolveFresh = async (names: string[]) =>
    ((await import(CR_SUT_PATH + "?iso=cr-test-fresh")) as typeof import("../../src/lib/market-data/company-resolver")).resolveCompanies(names);
  test("exact normalized match resolves with score 1", async () => {
    loadUniverse();
    const r = await resolveFresh(["Reliance Industries Limited"]);
    expect(r.get("Reliance Industries Limited")).toMatchObject({ ticker: "RELIANCE", score: 1 });
  });

  test("curated short-form aliases resolve exactly (L&T → LT, the misfire cure)", async () => {
    loadUniverse();
    const r = await resolveFresh(["L&T", "Larsen Toubro"]);
    expect(r.get("L&T")).toMatchObject({ ticker: "LT", score: 1 });
    expect(r.get("Larsen Toubro")).toMatchObject({ ticker: "LT", score: 1 });
  });

  test("a bare NSE ticker as the reported name resolves directly (the LLM habit)", async () => {
    loadUniverse();
    const r = await resolveFresh(["RELIANCE"]);
    expect(r.get("RELIANCE")).toMatchObject({ ticker: "RELIANCE", score: 1 });
  });

  test("generic descriptors stay null — never a fabricated attribution", async () => {
    loadUniverse();
    const r = await resolveFresh(["civil construction company"]);
    expect(r.get("civil construction company")).toBeNull();
  });

  test("all-suffix names ('India Inc') normalise to nothing and stay null", async () => {
    loadUniverse();
    const r = await resolveFresh(["India Inc"]);
    expect(r.get("India Inc")).toBeNull();
  });

  test("a fuzzy near-name resolves above the 0.5 bar; a stranger stays null", async () => {
    loadUniverse();
    const r = await resolveFresh(["Tata Power Company", "Zzz Qqq Vvv"]);
    const tp = r.get("Tata Power Company");
    expect(tp).not.toBeNull();
    expect(tp!.ticker).toBe("TATAPOWER");
    expect(tp!.score).toBeGreaterThanOrEqual(0.5);
    expect(r.get("Zzz Qqq Vvv")).toBeNull();
  });

  test("short garbage names (< 3 chars) and an empty list resolve nothing", async () => {
    loadUniverse();
    const r = await resolveFresh(["AB", ""]);
    expect(r.size).toBe(0);
    const none = await resolveFresh([]);
    expect(none.size).toBe(0);
  });
});
