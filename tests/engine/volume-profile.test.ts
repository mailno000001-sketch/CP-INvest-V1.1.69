import { describe, expect, test } from "bun:test";
import { volumeProfile } from "../../src/lib/engine/volume-profile";
import type { VolumeProfileBar, VolumeProfileResult } from "../../src/lib/engine/volume-profile";

function bars(rows: ReadonlyArray<readonly [number, number, number, number | null]>): VolumeProfileBar[] {
  return rows.map((r, i) => ({
    date: `bar-${String(i).padStart(2, "0")}`,
    high: r[0],
    low: r[1],
    close: r[2],
    volume: r[3],
  }));
}

const CASE_A_SHAPES: ReadonlyArray<readonly [number, number, number, number]> = [
  [104, 100, 102, 40],
  [105, 101, 103, 40],
  [108, 104, 106, 30],
  [110, 108, 109, 10],
  [108, 102, 105, 24],
  [102, 100, 101, 6],
  [106, 104, 105, 12],
  [108, 106, 107, 6],
  [104, 102, 103, 4],
  [110, 100, 107, 10],
];

function caseA(): VolumeProfileBar[] {
  return bars([...CASE_A_SHAPES, ...CASE_A_SHAPES, ...CASE_A_SHAPES]);
}

function caseAWithLastClose(close: number): VolumeProfileBar[] {
  const rows = [...CASE_A_SHAPES, ...CASE_A_SHAPES, ...CASE_A_SHAPES];
  rows[rows.length - 1] = [110, 100, close, 10];
  return bars(rows);
}

describe("VOLUME-PROFILE — hand-audited arithmetic", () => {
  test("(a) ten hand-computed shapes (×3 for the 30-bar minimum): distribution, POC and 70% VA to 6 decimals", () => {

    const r: VolumeProfileResult = volumeProfile(caseA(), { bins: 5 });
    expect(r.pocPrice).toBeCloseTo(103, 6);
    expect(r.valueAreaLow).toBeCloseTo(100, 6);
    expect(r.valueAreaHigh).toBeCloseTo(106, 6);
    expect(r.closePosition).toBe("ABOVE_VA");
    expect(r.pivotQualityNote).toBe("NO_PIVOT_SUPPLIED");
    expect(r.binsUsed).toBe(5);
    expect(r.barsUsed).toBe(30);
    expect(r.note).toContain("30 volume-carrying bars");
    expect(r.note).toContain("70% value area");
  });

  test("(a, close edges) on-edge closes are INSIDE_VA; the stored close is read verbatim", () => {

    expect(volumeProfile(caseAWithLastClose(107), { bins: 5 }).closePosition).toBe("ABOVE_VA");
    expect(volumeProfile(caseAWithLastClose(106), { bins: 5 }).closePosition).toBe("INSIDE_VA");
    expect(volumeProfile(caseAWithLastClose(100), { bins: 5 }).closePosition).toBe("INSIDE_VA");
    expect(volumeProfile(caseAWithLastClose(99.5), { bins: 5 }).closePosition).toBe("BELOW_VA");
  });

  test("(a, corrupt close) a non-finite latest close leaves closePosition null; the profile still computes", () => {
    const r = volumeProfile(caseAWithLastClose(NaN), { bins: 5 });
    expect(r.pocPrice).toBeCloseTo(103, 6);
    expect(r.valueAreaLow).toBeCloseTo(100, 6);
    expect(r.valueAreaHigh).toBeCloseTo(106, 6);
    expect(r.closePosition).toBeNull();
    expect(r.note).toContain("not a finite number");
  });

  test("POC tie → the LOWER bin; a one-sided value-area expansion takes the only side", () => {

    const rows: Array<readonly [number, number, number, number]> = [];
    for (let i = 0; i < 15; i++) rows.push([102, 100, 101, 10]);
    for (let i = 0; i < 15; i++) rows.push([104, 102, 103, 10]);
    const r = volumeProfile(bars(rows), { bins: 2 });
    expect(r.pocPrice).toBeCloseTo(101, 6);
    expect(r.valueAreaLow).toBeCloseTo(100, 6);
    expect(r.valueAreaHigh).toBeCloseTo(104, 6);
    expect(r.binsUsed).toBe(2);
    expect(r.barsUsed).toBe(30);
    expect(r.closePosition).toBe("INSIDE_VA");
  });

  test("value-area neighbour tie → BELOW (the tie rule changes the VA edges)", () => {

    const rows: Array<readonly [number, number, number, number]> = [];
    for (let copy = 0; copy < 6; copy++) {
      rows.push([202, 200, 201, 12], [204, 202, 203, 10], [206, 204, 205, 20]);
      rows.push([208, 206, 207, 10], [210, 208, 209, 3]);
    }
    const r = volumeProfile(bars(rows), { bins: 5 });
    expect(r.pocPrice).toBeCloseTo(205, 6);
    expect(r.valueAreaLow).toBeCloseTo(200, 6);
    expect(r.valueAreaHigh).toBeCloseTo(206, 6);
    expect(r.barsUsed).toBe(30);
    expect(r.closePosition).toBe("ABOVE_VA");
  });

  test("the value area stops the moment cumulative ≥ 70% (exactly 70% stops)", () => {

    const rows: Array<readonly [number, number, number, number]> = [];
    for (let copy = 0; copy < 6; copy++) {
      rows.push([202, 200, 201, 30], [204, 202, 203, 40], [206, 204, 205, 20]);
      rows.push([208, 206, 207, 5], [210, 208, 209, 5]);
    }
    const r = volumeProfile(bars(rows), { bins: 5 });
    expect(r.pocPrice).toBeCloseTo(203, 6);
    expect(r.valueAreaLow).toBeCloseTo(200, 6);
    expect(r.valueAreaHigh).toBeCloseTo(204, 6);
  });

  test("default window 120 and default bins 50; single-print bars; a POC bin alone ≥ 70% → one-bin VA", () => {

    const rows: Array<readonly [number, number, number, number]> = [];
    for (let i = 0; i < 10; i++) rows.push([92, 90, 91, 10]);
    for (let i = 0; i < 90; i++) rows.push([105, 105, 105, 10]);
    for (let i = 0; i < 30; i++) rows.push([101, 100, 100.5, 10]);
    const r = volumeProfile(bars(rows));
    expect(r.barsUsed).toBe(120);
    expect(r.binsUsed).toBe(50);
    expect(r.pocPrice).toBeCloseTo(104.95, 6);
    expect(r.valueAreaLow).toBeCloseTo(104.9, 6);
    expect(r.valueAreaHigh).toBe(105);
    expect(r.closePosition).toBe("BELOW_VA");
    expect(r.note).toContain("120-bar window");
    expect(r.note).toContain("50 price bins");
    expect(r.note).toContain("from ₹100.00 to ₹105.00");
  });
});

describe("VOLUME-PROFILE — pivot quality notes", () => {
  test("(d) every branch, the 1% boundary, the else catch-all, and NO_PIVOT_SUPPLIED", () => {

    expect(volumeProfile(caseA(), { bins: 5, pivotPrice: 103 }).pivotQualityNote)
      .toBe("PIVOT_AT_HIGH_VOLUME_NODE (heavy supply/demand zone)");
    expect(volumeProfile(caseA(), { bins: 5, pivotPrice: 104 }).pivotQualityNote)
      .toBe("PIVOT_AT_HIGH_VOLUME_NODE (heavy supply/demand zone)");
    expect(volumeProfile(caseA(), { bins: 5, pivotPrice: 104.04 }).pivotQualityNote)
      .toBe("PIVOT_INSIDE_VALUE_AREA");
    expect(volumeProfile(caseA(), { bins: 5, pivotPrice: 105 }).pivotQualityNote)
      .toBe("PIVOT_INSIDE_VALUE_AREA");
    expect(volumeProfile(caseA(), { bins: 5, pivotPrice: 106 }).pivotQualityNote)
      .toBe("PIVOT_INSIDE_VALUE_AREA");

    expect(volumeProfile(caseA(), { bins: 5, pivotPrice: 108 }).pivotQualityNote)
      .toBe("CLEAN BREAKOUT ABOVE VALUE (thin shelf above VA)");

    expect(volumeProfile(caseAWithLastClose(103), { bins: 5, pivotPrice: 108 }).pivotQualityNote)
      .toBe("PIVOT_BELOW_VALUE");
    expect(volumeProfile(caseA(), { bins: 5, pivotPrice: 95 }).pivotQualityNote)
      .toBe("PIVOT_BELOW_VALUE");

    expect(volumeProfile(caseA(), { bins: 5 }).pivotQualityNote).toBe("NO_PIVOT_SUPPLIED");
    expect(volumeProfile(caseA(), { bins: 5, pivotPrice: undefined }).pivotQualityNote)
      .toBe("NO_PIVOT_SUPPLIED");
  });
});

describe("VOLUME-PROFILE — guards and honesty", () => {
  test("(b) all-null volumes: every profile level null, INSUFFICIENT VOLUME DATA, honest zero counts", () => {
    const rows: Array<readonly [number, number, number, number | null]> = [];
    for (let i = 0; i < 35; i++) rows.push([104, 100, 102, null]);
    const r = volumeProfile(bars(rows));
    expect(r.pocPrice).toBeNull();
    expect(r.valueAreaHigh).toBeNull();
    expect(r.valueAreaLow).toBeNull();
    expect(r.closePosition).toBeNull();
    expect(r.binsUsed).toBe(0);
    expect(r.barsUsed).toBe(0);
    expect(r.pivotQualityNote).toBe("NO_PIVOT_SUPPLIED");
    expect(r.note).toContain("INSUFFICIENT VOLUME DATA");
    expect(r.note).toContain("0 usable bars remain");

    expect(volumeProfile(bars(rows), { pivotPrice: 102 }).pivotQualityNote)
      .toBe("PIVOT_NOT_EVALUATED (insufficient volume data)");

    const empty = volumeProfile([]);
    expect(empty.pocPrice).toBeNull();
    expect(empty.barsUsed).toBe(0);
    expect(empty.note).toContain("INSUFFICIENT VOLUME DATA");
  });

  test("(c) constant prices: the profile collapses to one bin (POC = VA = that price)", () => {

    const rows: Array<readonly [number, number, number, number]> = [];
    for (let i = 0; i < 30; i++) rows.push([100, 100, 100, 5]);
    const r = volumeProfile(bars(rows), { bins: 5 });
    expect(r.pocPrice).toBeCloseTo(100, 6);
    expect(r.valueAreaHigh).toBeCloseTo(100, 6);
    expect(r.valueAreaLow).toBeCloseTo(100, 6);
    expect(r.closePosition).toBe("INSIDE_VA");
    expect(r.binsUsed).toBe(1);
    expect(r.barsUsed).toBe(30);
    expect(r.note).toContain("single price");

    expect(volumeProfile(bars(rows), { bins: 5, pivotPrice: 99 }).pivotQualityNote)
      .toBe("PIVOT_AT_HIGH_VOLUME_NODE (heavy supply/demand zone)");

    expect(volumeProfile(bars(rows), { bins: 5, pivotPrice: 98.9 }).pivotQualityNote)
      .toBe("PIVOT_BELOW_VALUE");

    const upRows = rows.slice();
    upRows[upRows.length - 1] = [100, 100, 100.5, 5];
    expect(volumeProfile(bars(upRows), { bins: 5 }).closePosition).toBe("ABOVE_VA");
  });

  test("(e) 29 usable bars after skipping null/zero/negative volumes → INSUFFICIENT VOLUME DATA", () => {

    const rows: Array<readonly [number, number, number, number | null]> = [];
    for (let i = 0; i < 4; i++) rows.push([104, 100, 102, null]);
    for (let i = 0; i < 4; i++) rows.push([104, 100, 102, 0]);
    for (let i = 0; i < 3; i++) rows.push([104, 100, 102, -25]);
    for (let i = 0; i < 29; i++) rows.push([104, 100, 102, 10]);
    const r = volumeProfile(bars(rows));
    expect(r.pocPrice).toBeNull();
    expect(r.valueAreaHigh).toBeNull();
    expect(r.valueAreaLow).toBeNull();
    expect(r.closePosition).toBeNull();
    expect(r.binsUsed).toBe(0);
    expect(r.barsUsed).toBe(0);
    expect(r.note).toContain("INSUFFICIENT VOLUME DATA");
    expect(r.note).toContain("29 usable bars remain");

    expect(volumeProfile(bars(rows), { pivotPrice: 102 }).pivotQualityNote)
      .toBe("PIVOT_NOT_EVALUATED (insufficient volume data)");
  });

  test("(e) the window applies BEFORE the minimum: 40 usable bars, window 25 → INSUFFICIENT", () => {
    const rows: Array<readonly [number, number, number, number]> = [];
    for (let i = 0; i < 40; i++) rows.push([104, 100, 102, 10]);
    const r = volumeProfile(bars(rows), { window: 25 });
    expect(r.pocPrice).toBeNull();
    expect(r.valueAreaHigh).toBeNull();
    expect(r.barsUsed).toBe(0);
    expect(r.note).toContain("INSUFFICIENT VOLUME DATA");
    expect(r.note).toContain("25-bar window kept only the most recent 25");
  });

  test("skipped bars never consume window slots: 0- and negative-volume bars excluded, profile unchanged", () => {

    const rows: Array<readonly [number, number, number, number | null]> = [
      [104, 100, 102, 0],
      [104, 100, 102, -50],
      ...CASE_A_SHAPES,
      ...CASE_A_SHAPES,
      ...CASE_A_SHAPES,
    ];
    const r = volumeProfile(bars(rows), { bins: 5 });
    expect(r.barsUsed).toBe(30);
    expect(r.pocPrice).toBeCloseTo(103, 6);
    expect(r.valueAreaLow).toBeCloseTo(100, 6);
    expect(r.valueAreaHigh).toBeCloseTo(106, 6);
    expect(r.note).toContain("2 of 32 bars carried null or non-positive volume");
  });

  test("the latest stored close is read even when its own bar's volume is null", () => {

    const rows: Array<readonly [number, number, number, number | null]> = [
      ...CASE_A_SHAPES,
      ...CASE_A_SHAPES,
      ...CASE_A_SHAPES,
      [110, 100, 103, null],
    ];
    const r = volumeProfile(bars(rows), { bins: 5 });
    expect(r.barsUsed).toBe(30);
    expect(r.pocPrice).toBeCloseTo(103, 6);
    expect(r.valueAreaLow).toBeCloseTo(100, 6);
    expect(r.valueAreaHigh).toBeCloseTo(106, 6);
    expect(r.closePosition).toBe("INSIDE_VA");
    expect(r.note).toContain("1 of 31 bars carried null or non-positive volume");
  });
});
