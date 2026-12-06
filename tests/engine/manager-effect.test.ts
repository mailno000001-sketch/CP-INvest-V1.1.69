import { describe, expect, test } from "bun:test";
import { managerChangeEffect } from "../../src/lib/engine/manager-effect";

describe("manager-effect — did the performance actually change?", () => {
  const nav: Array<{ dateKey: string; nav: number }> = [];
  before_all: {
    let level = 100;
    for (let m = 0; m < 48; m++) {
      const year = 2021 + Math.floor(m / 12);
      level *= (m < 24 ? 1.12 : 1.18) ** (1 / 12);
      nav.push({ dateKey: `${year}-${String((m % 12) + 1).padStart(2, "0")}-01`, nav: level });
    }
  }

  test("the before/after read on a 12%→18% regime change", () => {
    const eff = managerChangeEffect({ navPoints: nav, changeDateKey: "2023-01-01", fromManager: "Old Hand", toManager: "New Star" });
    expect(eff.beforeCagrPct).toBeCloseTo(12, 1);
    expect(eff.afterCagrPct).toBeCloseTo(18, 1);
    expect(eff.deltaPp).toBeCloseTo(6, 0);
    expect(eff.note).toContain("NOT a controlled experiment");
    expect(eff.note).toContain("Old Hand → New Star");
  });

  test("a short after-record abstains — the whole reading, not half of it", () => {
    const short = managerChangeEffect({ navPoints: nav.slice(0, 30), changeDateKey: "2023-01-01", fromManager: "A", toManager: "B" });
    expect(short.afterCagrPct).toBeNull();
    expect(short.beforeCagrPct).toBeNull();
    expect(short.deltaPp).toBeNull();
    expect(short.note).toContain("still being written");
  });

  test("junk dateKeys are dropped, never crash", () => {
    const junk = managerChangeEffect({
      navPoints: [...nav, { dateKey: "garbage", nav: 999 }, { dateKey: "2026-13-45", nav: -1 }],
      changeDateKey: "2023-01-01",
      fromManager: null,
      toManager: null,
    });
    expect(junk.afterCagrPct).toBeCloseTo(18, 0);
  });
});
