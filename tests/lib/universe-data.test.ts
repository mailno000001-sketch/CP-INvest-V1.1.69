import { describe, expect, test } from "bun:test";
import { UNIVERSE_PART1 } from "../../src/lib/market-data/universe-part1";
import { UNIVERSE_PART2 } from "../../src/lib/market-data/universe-part2";
import { UNIVERSE_PART3 } from "../../src/lib/market-data/universe-part3";

const ALL = [...UNIVERSE_PART1, ...UNIVERSE_PART2, ...UNIVERSE_PART3];

const SEED_SECTORS = new Set([
  "Agrochemicals", "Automobile", "Aviation", "Beverages", "Cement", "Chemicals",
  "Consumer Durables", "Consumer Services", "Consumer Tech", "Defence",
  "Electronics", "FMCG", "Financials", "Healthcare", "Hospitality",
  "Industrials", "Information Technology", "Infrastructure", "Logistics",
  "Media", "Metals & Mining", "Oil & Gas", "Packaging", "Paper",
  "Pharmaceuticals", "Power", "Realty", "Restaurants", "Retail", "Shipping",
  "Telecom", "Textiles", "Trading",
]);

describe("curated universe — entry integrity", () => {
  test("every entry has a non-empty ticker, name and sector", () => {
    const bad = ALL.filter((e) => !e.ticker?.trim() || !e.name?.trim() || !e.sector?.trim());
    expect(bad).toEqual([]);
  });
  test("tickers are uppercase NSE-style symbols (no spaces/lowercase)", () => {
    const bad = ALL.filter((e) => e.ticker !== e.ticker.trim().toUpperCase() || /\s/.test(e.ticker));
    expect(bad).toEqual([]);
  });
  test("cap buckets use only LARGE / MID / SMALL", () => {
    const bad = ALL.filter((e) => !["LARGE", "MID", "SMALL"].includes(e.cap));
    expect(bad).toEqual([]);
  });
  test("tickers are UNIQUE across the whole curated set", () => {
    const seen = new Set<string>();
    const dupes: string[] = [];
    for (const e of ALL) {
      if (seen.has(e.ticker)) dupes.push(e.ticker);
      seen.add(e.ticker);
    }
    expect(dupes).toEqual([]);
  });
  test("sector taxonomy is the exact 33-sector seed vocabulary (version-controlled)", () => {
    const rogue = [...new Set(ALL.map((e) => e.sector))].filter((s) => !SEED_SECTORS.has(s));
    expect(rogue).toEqual([]);

    const used = new Set(ALL.map((e) => e.sector));
    expect([...SEED_SECTORS].filter((s) => !used.has(s))).toEqual([]);
  });
  test("no case-variant duplicates in the taxonomy (would silently split peer groups)", () => {
    const sectors = [...new Set(ALL.map((e) => e.sector))];
    const lower = new Set<string>();
    const dupes: string[] = [];
    for (const s of sectors) {
      const k = s.toLowerCase();
      if (lower.has(k)) dupes.push(s);
      lower.add(k);
    }
    expect(dupes).toEqual([]);
  });
  test("the curated set covers a meaningful slice of the market (sanity size)", () => {

    expect(ALL.length).toBeGreaterThanOrEqual(400);
    expect(UNIVERSE_PART1.length).toBeGreaterThan(150);
    expect(UNIVERSE_PART2.length).toBeGreaterThan(100);
    expect(UNIVERSE_PART3.length).toBeGreaterThan(50);
  });
  test("company names are non-degenerate (not equal to the ticker, not empty-ish)", () => {
    const bad = ALL.filter((e) => e.name.length < 3 || e.name === e.ticker);
    expect(bad.length).toBe(0);
  });
  test("the three parts are disjoint by construction (no overlap between parts)", () => {
    const s1 = new Set(UNIVERSE_PART1.map((e) => e.ticker));
    const overlap12 = UNIVERSE_PART2.filter((e) => s1.has(e.ticker));
    expect(overlap12).toEqual([]);
    const s2 = new Set(UNIVERSE_PART2.map((e) => e.ticker));
    const overlap13 = UNIVERSE_PART3.filter((e) => s1.has(e.ticker));
    const overlap23 = UNIVERSE_PART3.filter((e) => s2.has(e.ticker));
    expect(overlap13).toEqual([]);
    expect(overlap23).toEqual([]);
  });
  test("every major NSE index heavyweight is present (spot-check anchors)", () => {
    for (const t of ["RELIANCE", "TCS", "HDFCBANK", "ICICIBANK", "INFY", "SBIN", "BHARTIARTL", "ITC", "LT", "HINDUNILVR"]) {
      expect(ALL.some((e) => e.ticker === t)).toBe(true);
    }
  });
});
