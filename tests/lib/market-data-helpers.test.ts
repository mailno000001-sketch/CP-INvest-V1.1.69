import { beforeAll, afterAll, describe, expect, test } from "bun:test";
import { engineSectorFor } from "../../src/lib/market-data/live-import";
import { exchangeOf } from "../../src/lib/market-data/yahoo";
import { sanitizeFilename } from "../../src/lib/export/export-utils";

const Q = "?real=" + Date.now();
const realUniverse = await import(require.resolve("../../src/lib/market-data/universe") + Q);
const realTickertape = await import(require.resolve("../../src/lib/market-data/tickertape") + Q);
const { symbolFor, sectorPeers, mcapBucket, getUniverseSectors, getUniverseEntries } = realUniverse;
const { mapConcurrent } = realTickertape;

describe("engineSectorFor — live taxonomy → engine taxonomy", () => {
  test("documented alias families map to their engine sector", () => {
    const cases: [string, string][] = [
      ["Financial Services", "Financials"],
      ["Banking", "Financials"],
      ["Insurance", "Financials"],
      ["Technology", "IT"],
      ["Software", "IT"],
      ["IT Services & Consulting", "IT"],
      ["Consumer Cyclical", "Consumer"],
      ["Consumer Defensive", "Consumer"],
      ["Aerospace & Defense", "Industrials"],
      ["Oil & Gas", "Energy"],
      ["Basic Materials", "Materials"],
      ["Metals & Mining", "Materials"],
      ["Steel", "Metals"],
      ["Pharmaceuticals", "Pharma"],
      ["Auto Components", "Automobiles"],
      ["Utilities", "Power"],
      ["Telecom", "Telecom"],
      ["Specialty Chemicals", "Chemicals"],
      ["Railroad", "Railways"],
      ["Airlines", "Aviation"],
      ["Logistics", "Logistics"],
      ["Realty", "Real Estate"],
      ["Defence", "Defence"],
    ];
    for (const [raw, expected] of cases) expect(engineSectorFor(raw)).toBe(expected);
  });
  test("matching is case-insensitive and whitespace-tolerant", () => {
    expect(engineSectorFor("  technology ")).toBe("IT");
    expect(engineSectorFor("FINANCIAL SERVICES")).toBe("Financials");
  });
  test("junk labels honestly map to null", () => {
    for (const junk of [null, undefined, "", "   ", "unclassified", "UNCLASSIFIED", "BSE Listed (No Feed)", "unknown"]) {
      expect(engineSectorFor(junk)).toBeNull();
    }
  });
  test("unmapped sectors pass through trimmed — never force-fit to a wrong family", () => {
    expect(engineSectorFor("Textiles")).toBe("Textiles");
    expect(engineSectorFor("  New Space Economy  ")).toBe("New Space Economy");
  });
});

describe("exchangeOf — Yahoo symbol suffix detection", () => {
  test(".NS → NSE, .BO → BSE, anything else → OTHER", () => {
    expect(exchangeOf("RELIANCE.NS")).toBe("NSE");
    expect(exchangeOf("RELIANCE.BO")).toBe("BSE");
    expect(exchangeOf("RELIANCE")).toBe("OTHER");
    expect(exchangeOf("AAPL.US")).toBe("OTHER");
    expect(exchangeOf("")).toBe("OTHER");
  });
});

describe("universe helpers — deterministic on the cold, unsynced store", () => {

  const G = globalThis as unknown as { __liveUniverseStore?: unknown };
  const savedStore = G.__liveUniverseStore;
  beforeAll(() => {
    G.__liveUniverseStore = undefined;
  });
  afterAll(() => {
    G.__liveUniverseStore = savedStore;
  });

  test("symbolFor falls back to the exchange default when no Yahoo resolution exists", () => {
    expect(symbolFor("TCS")).toBe("TCS.NS");
    expect(symbolFor("tcs")).toBe("TCS.NS");
    expect(symbolFor("TCS", "BSE")).toBe("TCS.BO");
    expect(symbolFor("MARUTI", "NSE")).toBe("MARUTI.NS");
  });
  test("sectorPeers is empty for an unknown ticker (no crash, no invention)", () => {
    expect(sectorPeers("NOSUCH")).toEqual([]);
    expect(sectorPeers("NOSUCH", 5)).toEqual([]);
  });
  test("getUniverseSectors / getUniverseEntries are safe on the empty store", () => {
    expect(Array.isArray(getUniverseSectors())).toBe(true);
    expect(Array.isArray(getUniverseEntries())).toBe(true);
  });
});

describe("mcapBucket — ₹ Cr size bands (LARGE ≥ 100k, MID ≥ 25k, SMALL below)", () => {
  test("band boundaries are inclusive at the floor", () => {
    expect(mcapBucket(null)).toBeNull();
    expect(mcapBucket(0)).toBe("SMALL");
    expect(mcapBucket(24_999)).toBe("SMALL");
    expect(mcapBucket(25_000)).toBe("MID");
    expect(mcapBucket(99_999)).toBe("MID");
    expect(mcapBucket(100_000)).toBe("LARGE");
    expect(mcapBucket(1_000_000)).toBe("LARGE");
  });
});

describe("mapConcurrent — bounded concurrency with order preserved", () => {
  test("results come back in input order regardless of completion order", async () => {
    const items = [1, 2, 3, 4, 5, 6, 7, 8];
    const out = await mapConcurrent(items, 3, async (n: number) => {
      await new Promise((r) => setTimeout(r, (9 - n) * 5));
      return n * 10;
    });
    expect(out).toEqual([10, 20, 30, 40, 50, 60, 70, 80]);
  });
  test("never exceeds the concurrency bound", async () => {
    let running = 0;
    let peak = 0;
    const items = Array.from({ length: 20 }, (_, i) => i);
    await mapConcurrent(items, 4, async () => {
      running++;
      peak = Math.max(peak, running);
      await new Promise((r) => setTimeout(r, 5));
      running--;
      return null;
    });
    expect(peak).toBeLessThanOrEqual(4);
    expect(peak).toBeGreaterThan(1);
  });
  test("empty input → empty output; concurrency ≥ 1 even when passed 0", async () => {
    expect(await mapConcurrent([], 5, async (n: number) => n)).toEqual([]);
    expect(await mapConcurrent([1, 2], 0, async (n: number) => n)).toEqual([1, 2]);
  });
  test("propagates the first worker error (no silent drops)", async () => {
    await expect(
      mapConcurrent([1, 2, 3], 2, async (n: number) => {
        if (n === 2) throw new Error("boom");
        return n;
      }),
    ).rejects.toThrow("boom");
  });
});

describe("sanitizeFilename — download-name safety", () => {
  test("keeps word characters, dashes and spaces (spaces → dashes)", () => {
    expect(sanitizeFilename("Saurabh Mukherjea Terminal Report")).toBe("Saurabh-Mukherjea-Terminal-Report");
    expect(sanitizeFilename("RELIANCE.NS")).toBe("RELIANCE-NS");
  });
  test("strips path separators and other unsafe characters", () => {
    expect(sanitizeFilename("../../../etc/passwd")).not.toContain("/");
    expect(sanitizeFilename("a/b\\c:d*e?f")).toBe("a-b-c-d-e-f");
  });
  test("collapses runs of dashes and trims edges", () => {
    expect(sanitizeFilename("---  messy  ---")).toBe("messy");
    expect(sanitizeFilename("a---b")).toBe("a-b");
  });
  test("everything-unsafe input falls back to 'export' (never an empty filename)", () => {
    expect(sanitizeFilename("///")).toBe("export");
    expect(sanitizeFilename("   ")).toBe("export");
  });
});
