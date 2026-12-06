import { describe, expect, test } from "bun:test";
import { buildSeasonalityAtlas, MIN_MONTH_OBS, SEASONALITY_FDR_Q } from "../../src/lib/engine/seasonality";

describe("seasonality — the FDR-gated month atlas", () => {
  const threeMonths = () => {
    const series: Array<{ yearMonth: string; returnPct: number }> = [];
    for (let year = 2017; year <= 2026; year++) {
      series.push({ yearMonth: `${year}-01`, returnPct: 5 });
      series.push({ yearMonth: `${year}-02`, returnPct: 0 });
      series.push({ yearMonth: `${year}-03`, returnPct: -5 });
    }
    return series;
  };

  test("the constants are the plan's own numbers", () => {
    expect(MIN_MONTH_OBS).toBe(8);
    expect(SEASONALITY_FDR_Q).toBe(0.1);
  });

  test("constant months are PERFECT information: Jan +5 and Mar −5 both survive; Feb 0 does not", () => {
    const atlas = buildSeasonalityAtlas(threeMonths());
    const jan = atlas.months.find((m) => m.month === 1)!;
    const feb = atlas.months.find((m) => m.month === 2)!;
    const mar = atlas.months.find((m) => m.month === 3)!;
    expect(jan.meanPct).toBe(5);
    expect(jan.significant).toBe(true);
    expect(mar.meanPct).toBe(-5);
    expect(mar.significant).toBe(true);
    expect(feb.tStat).toBe(0);
    expect(feb.significant).toBe(false);
    expect(atlas.significantCount).toBe(2);
    expect(atlas.note).toContain("2 of 3");
  });

  test("pure noise never survives (alternating ±1 everywhere)", () => {
    const noise: Array<{ yearMonth: string; returnPct: number }> = [];
    for (let year = 2017; year <= 2026; year++) {
      for (let m = 1; m <= 12; m++) noise.push({ yearMonth: `${year}-${String(m).padStart(2, "0")}`, returnPct: (year + m) % 2 === 0 ? 1 : -1 });
    }
    expect(buildSeasonalityAtlas(noise).significantCount).toBe(0);
  });

  test("one strong month among 11 noise months survives alone", () => {
    const mixed: Array<{ yearMonth: string; returnPct: number }> = [];
    for (let year = 2017; year <= 2026; year++) {
      mixed.push({ yearMonth: `${year}-11`, returnPct: year % 2 === 0 ? 6 : 4 });
      for (let m = 1; m <= 12; m++) {
        if (m === 11) continue;
        mixed.push({ yearMonth: `${year}-${String(m).padStart(2, "0")}`, returnPct: (year + m) % 2 === 0 ? 1 : -1 });
      }
    }
    const atlas = buildSeasonalityAtlas(mixed);
    expect(atlas.months.find((m) => m.month === 11)!.significant).toBe(true);
    expect(atlas.significantCount).toBe(1);
  });

  test("honesty: thin months abstain; malformed keys + NaN are skipped", () => {
    const atlas = buildSeasonalityAtlas(threeMonths());
    expect(atlas.months.find((m) => m.month === 4)!.meanPct).toBeNull();
    const junk = buildSeasonalityAtlas([
      { yearMonth: "2026-01", returnPct: 1 },
      { yearMonth: "garbage", returnPct: 2 },
      { yearMonth: "2026-13", returnPct: 3 },
      { yearMonth: "2026-01", returnPct: Number.NaN },
    ]);
    expect(junk.months.find((m) => m.month === 1)!.meanPct).toBeNull();
  });
});
