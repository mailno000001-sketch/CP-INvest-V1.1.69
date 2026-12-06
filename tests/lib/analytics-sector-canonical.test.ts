import { describe, expect, test } from "bun:test";
import { canonicalSector } from "../../src/lib/engine/industry";
import { sectorCtxFor, fyEndMarketCaps } from "../../src/lib/analytics-service";
import type { SectorCtx } from "../../src/lib/engine";
import { fy } from "../engine/fixtures";

const mkCtx = (peers: string[]): SectorCtx =>
  ({ peers: peers.map((p) => ({ name: p, pe: null, evEbitda: null, pb: null })), sectorMedianRevenueCagr5yPct: null }) as unknown as SectorCtx;

describe("sectorCtxFor — v4.16.2 the canonicalized sector-ctx lookup", () => {
  const medians = new Map<string, SectorCtx>([
    ["Information Technology", mkCtx(["TCS", "INFY", "WIPRO"])],
    ["Financials", mkCtx(["HDFCBANK", "SBIN"])],
  ]);

  test("a RAW sector alias finds its canonical medians (the getAllAnalytics bug)", () => {

    expect(canonicalSector("IT")).toBe("Information Technology");
    expect(sectorCtxFor("IT", medians).peers).toHaveLength(3);
    expect(sectorCtxFor("Information Technology", medians).peers).toHaveLength(3);
  });

  test("an unknown sector → honest empty peers (never a crash, never a fabricated median)", () => {
    expect(sectorCtxFor("Quantum Computing", medians).peers).toHaveLength(0);
  });

  test("every canonical alias family resolves to the same ctx as its canonical name", () => {

    expect(sectorCtxFor("IT Services", medians)).toBe(sectorCtxFor("Information Technology", medians));
    expect(sectorCtxFor("it services & consulting", medians)).toBe(sectorCtxFor("Information Technology", medians));
    expect(sectorCtxFor("Software Services", medians).peers).toHaveLength(3);

    expect(sectorCtxFor("Financials", medians).peers).toHaveLength(2);
  });
});

describe("fyEndMarketCaps — v1.9.4 R4-2c the fiscal-year-end cap alignment (pure)", () => {
  const fys = [
    fy({ fiscalYear: "FY2023", year: 2023, shares: 10 }),
    fy({ fiscalYear: "FY2024", year: 2024, shares: 10 }),
    fy({ fiscalYear: "FY2025", year: 2025, shares: 10 }),
    fy({ fiscalYear: "FY2026", year: 2026, shares: null }),
  ];

  test("a close ON the FY-end date wins; the LAST close within the 14-day look-back window wins otherwise", () => {

    const caps = fyEndMarketCaps(fys, [
      { dateKey: "2023-03-20", close: 90 },
      { dateKey: "2023-03-31", close: 100 },
      { dateKey: "2024-03-18", close: 150 },
      { dateKey: "2024-03-28", close: 200 },
    ]);
    expect(caps[0]).toEqual({ year: 2023, marketCapCr: 100 * 10 });
    expect(caps[1]).toEqual({ year: 2024, marketCapCr: 200 * 10 });
  });

  test("a close 15 days before the FY-end is OUTSIDE the window; a close after it is never used — that FY stays null", () => {

    const caps = fyEndMarketCaps(fys, [
      { dateKey: "2025-03-16", close: 300 },
      { dateKey: "2025-04-02", close: 400 },
    ]);
    expect(caps[2]).toBeNull();

    expect(caps[3]).toBeNull();
  });

  test("no closes at all ⇒ every FY null (the engine's proxy path stays untouched)", () => {
    expect(fyEndMarketCaps(fys, []).every((c) => c === null)).toBe(true);
    expect(fyEndMarketCaps([], [{ dateKey: "2024-03-31", close: 100 }])).toEqual([]);
  });

  test("full alignment: a 3-year span with on-date closes caps every shares-disclosed FY", () => {
    const caps = fyEndMarketCaps(
      fys.slice(0, 3),
      [
        { dateKey: "2023-03-31", close: 100 },
        { dateKey: "2024-03-29", close: 150 },
        { dateKey: "2025-03-31", close: 200 },
      ]
    );
    expect(caps).toEqual([
      { year: 2023, marketCapCr: 1000 },
      { year: 2024, marketCapCr: 1500 },
      { year: 2025, marketCapCr: 2000 },
    ]);
  });
});
