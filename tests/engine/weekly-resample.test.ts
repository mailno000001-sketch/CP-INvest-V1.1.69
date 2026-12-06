import { describe, expect, test } from "bun:test";
import {
  resampleDailyToWeekly,
  weeklyConfluence,
  type DailyBarInput,
  type WeeklyBar,
} from "../../src/lib/engine/weekly-resample";

const DAY_MS = 86_400_000;

function fmtUtc(ms: number): string {
  const d = new Date(ms);
  return (
    `${String(d.getUTCFullYear()).padStart(4, "0")}-` +
    `${String(d.getUTCMonth() + 1).padStart(2, "0")}-` +
    `${String(d.getUTCDate()).padStart(2, "0")}`
  );
}

function mondayKey(weekIndex: number): string {
  return fmtUtc(Date.UTC(2024, 0, 1) + weekIndex * 7 * DAY_MS);
}

function day(
  date: string,
  open: number,
  high: number,
  low: number,
  close: number,
  volume: number | null,
): DailyBarInput {
  return { date, open, high, low, close, volume };
}

function week(weekIndex: number, close: number): WeeklyBar {
  return {
    weekStart: mondayKey(weekIndex),
    open: close,
    high: close,
    low: close,
    close,
    volume: 1000,
    tradingDays: 5,
  };
}

function bullishWeeks(): WeeklyBar[] {
  return Array.from({ length: 45 }, (_, i) => week(i, 100 + i));
}

function bearishWeeks(): WeeklyBar[] {
  return Array.from({ length: 45 }, (_, i) => week(i, 144 - i));
}

function mixedWeeks(): WeeklyBar[] {
  return Array.from({ length: 45 }, (_, i) => week(i, i < 10 ? 100 : 200));
}

function januaryDaily(): DailyBarInput[] {
  return [

    day("2026-01-05", 100, 102, 99, 101, 1000),
    day("2026-01-06", 101, 103, 100, 102, null),
    day("2026-01-07", 102, 104, 101, 103, 1500),
    day("2026-01-08", 103, 105, 102, 104, 2000),
    day("2026-01-09", 104, 106, 103, 105, 2500),

    day("2026-01-12", 105, 107, 104, 106, 3000),
    day("2026-01-13", 106, 108, 105, 107, null),
    day("2026-01-14", 107, 109, 106, 108, 3500),
    day("2026-01-15", 108, 110, 107, 109, 4000),
    day("2026-01-16", 109, 111, 108, 110, 4500),

    day("2026-01-19", 110, 112, 109, 111, 5000),
    day("2026-01-20", 111, 113, 110, 112, null),
    day("2026-01-21", 112, 114, 111, 113, 5500),
    day("2026-01-22", 113, 115, 112, 114, 6000),
    day("2026-01-23", 114, 116, 113, 115, 6500),

    day("2026-01-26", 115, 117, 114, 116, 7000),
    day("2026-01-27", 116, 118, 115, 117, 7500),
  ];
}

describe("resampleDailyToWeekly — ISO-week grouping (Monday start)", () => {
  test("(a) three full weeks hand-aggregate; the 2-bar week is skipped AND counted", () => {
    const r = resampleDailyToWeekly(januaryDaily());
    expect(r.skippedThinWeeks).toBe(1);
    expect(r.weeks).toHaveLength(3);

    expect(r.weeks[0]).toEqual({
      weekStart: "2026-01-05",
      open: 100,
      high: 106,
      low: 99,
      close: 105,
      volume: 1000 + 0 + 1500 + 2000 + 2500,
      tradingDays: 5,
    });
    expect(r.weeks[1]).toEqual({
      weekStart: "2026-01-12",
      open: 105,
      high: 111,
      low: 104,
      close: 110,
      volume: 3000 + 0 + 3500 + 4000 + 4500,
      tradingDays: 5,
    });
    expect(r.weeks[2]).toEqual({
      weekStart: "2026-01-19",
      open: 110,
      high: 116,
      low: 109,
      close: 115,
      volume: 5000 + 0 + 5500 + 6000 + 6500,
      tradingDays: 5,
    });
  });

  test("(b) a week spanning a MONTH boundary stays one ISO week (Mon 2026-03-30 .. Fri 2026-04-03)", () => {

    const r = resampleDailyToWeekly([
      day("2026-03-30", 100, 101, 99, 100, 100),
      day("2026-03-31", 101, 102, 100, 101, 200),
      day("2026-04-01", 102, 103, 101, 102, 300),
      day("2026-04-02", 103, 104, 102, 103, 400),
      day("2026-04-03", 104, 105, 103, 104, 500),
    ]);
    expect(r.skippedThinWeeks).toBe(0);
    expect(r.weeks).toHaveLength(1);
    expect(r.weeks[0]).toEqual({
      weekStart: "2026-03-30",
      open: 100,
      high: 105,
      low: 99,
      close: 104,
      volume: 1500,
      tradingDays: 5,
    });
  });

  test("(b, supplement) the ISO boundary is the MONDAY, never the month: Jan 26–30 + Feb 2 2026 are TWO weeks", () => {

    const r = resampleDailyToWeekly([
      day("2026-01-26", 100, 102, 99, 101, 1000),
      day("2026-01-27", 101, 103, 100, 102, 1100),
      day("2026-01-28", 102, 104, 101, 103, 1200),
      day("2026-01-29", 103, 105, 102, 104, 1300),
      day("2026-01-30", 104, 106, 103, 105, 1400),
      day("2026-02-02", 105, 107, 104, 106, 1500),
    ]);
    expect(r.weeks).toHaveLength(1);
    expect(r.weeks[0]).toEqual({
      weekStart: "2026-01-26",
      open: 100,
      high: 106,
      low: 99,
      close: 105,
      volume: 6000,
      tradingDays: 5,
    });
    expect(r.skippedThinWeeks).toBe(1);
  });

  test("a week spanning the YEAR boundary (and containing a weekend) stays one ISO week", () => {

    const r = resampleDailyToWeekly([
      day("2025-12-29", 50, 52, 49, 51, 100),
      day("2025-12-30", 51, 53, 50, 52, 200),
      day("2025-12-31", 52, 54, 51, 53, 300),
      day("2026-01-01", 53, 55, 52, 54, 400),
      day("2026-01-02", 54, 56, 53, 55, 500),
      day("2026-01-03", 55, 57, 54, 56, 600),
      day("2026-01-04", 56, 58, 55, 57, 700),
    ]);
    expect(r.skippedThinWeeks).toBe(0);
    expect(r.weeks).toHaveLength(1);
    expect(r.weeks[0]).toEqual({
      weekStart: "2025-12-29",
      open: 50,
      high: 58,
      low: 49,
      close: 57,
      volume: 2800,
      tradingDays: 7,
    });
  });

  test("the thin-week floor is exact: 3 trading days are KEPT", () => {
    const r = resampleDailyToWeekly([
      day("2026-01-05", 10, 12, 9, 11, 100),
      day("2026-01-06", 11, 13, 10, 12, 200),
      day("2026-01-07", 12, 14, 11, 13, 300),
    ]);
    expect(r.weeks).toHaveLength(1);
    expect(r.weeks[0].tradingDays).toBe(3);
    expect(r.skippedThinWeeks).toBe(0);
  });

  test("malformed daily bars are dropped before grouping, never guessed over", () => {
    const r = resampleDailyToWeekly([
      day("2026-01-05", 100, 102, 99, 101, 1000),
      day("not-a-date", 999, 999, 999, 999, 999),
      day("2026-01-06", Number.NaN, 103, 100, 102, 1000),
      day("2026-01-07", 102, 104, 101, 103, 1500),
      day("2026-01-08", 103, 101, 102, 104, 2000),
      day("2026-02-30", 103, 105, 102, 104, 2000),
      day("2026-01-09", 104, 106, 103, 105, 2500),
    ]);

    expect(r.skippedThinWeeks).toBe(0);
    expect(r.weeks).toHaveLength(1);
    expect(r.weeks[0]).toEqual({
      weekStart: "2026-01-05",
      open: 100,
      high: 106,
      low: 99,
      close: 105,
      volume: 1000 + 1500 + 2500,
      tradingDays: 3,
    });
  });

  test("null volume counts as 0; a non-finite volume is guarded to 0, never NaN", () => {
    const r = resampleDailyToWeekly([
      day("2026-01-05", 10, 12, 9, 11, null),
      day("2026-01-06", 11, 13, 10, 12, Number.POSITIVE_INFINITY),
      day("2026-01-07", 12, 14, 11, 13, 300),
    ]);
    expect(r.weeks).toHaveLength(1);
    expect(r.weeks[0].volume).toBe(300);
    expect(r.weeks[0]).toEqual({
      weekStart: "2026-01-05",
      open: 10,
      high: 14,
      low: 9,
      close: 13,
      volume: 300,
      tradingDays: 3,
    });
  });

  test("(g) unsorted daily input is sorted on a copy — identical output, input untouched", () => {
    const sorted = resampleDailyToWeekly(januaryDaily());

    const reversedInput = [...januaryDaily()].reverse();
    expect(resampleDailyToWeekly(reversedInput)).toEqual(sorted);
    expect(reversedInput[0].date).toBe("2026-01-27");

    const source = januaryDaily();
    const shuffled = resampleDailyToWeekly([
      ...source.filter((_, i) => i % 2 === 1),
      ...source.filter((_, i) => i % 2 === 0),
    ]);
    expect(shuffled).toEqual(sorted);
  });
});

describe("weeklyConfluence — 30/40-week means and direction", () => {
  test("fixture sanity: the generated weekStarts are true Mondays (2024-01-01 base)", () => {
    const w = bullishWeeks();
    expect(w).toHaveLength(45);
    expect(w[0].weekStart).toBe("2024-01-01");
    expect(w[44].weekStart).toBe("2024-11-04");
  });

  test("(c) sma30/sma40 hand-computed on the 45-week series (closes 100..144)", () => {
    const r = weeklyConfluence(bullishWeeks(), null);

    expect(r.sma40).toBeCloseTo(124.5, 6);

    expect(r.sma30).toBeCloseTo(129.5, 6);

    expect(r.weeklyDirection).toBe("WEEKLY_BULLISH");
    expect(r.note).toContain("WEEKLY_BULLISH");
  });

  test("direction semantics: mirrored bearish series and the mixed edge (close = sma30)", () => {

    const bear = weeklyConfluence(bearishWeeks(), null);
    expect(bear.sma30).toBeCloseTo(114.5, 6);
    expect(bear.sma40).toBeCloseTo(119.5, 6);
    expect(bear.weeklyDirection).toBe("WEEKLY_BEARISH");

    const mixed = weeklyConfluence(mixedWeeks(), null);
    expect(mixed.sma30).toBeCloseTo(200, 6);
    expect(mixed.sma40).toBeCloseTo(187.5, 6);
    expect(mixed.weeklyDirection).toBe("WEEKLY_MIXED");
  });

  test("(f) fewer than 40 weeks → every read null + the INSUFFICIENT WEEKS (<40) note", () => {
    const r = weeklyConfluence(bullishWeeks().slice(0, 39), "BULLISH");
    expect(r.weeklyDirection).toBeNull();
    expect(r.sma30).toBeNull();
    expect(r.sma40).toBeNull();
    expect(r.weeklyRsi14).toBeNull();
    expect(r.confluence).toBeNull();
    expect(r.note).toContain("INSUFFICIENT WEEKS (<40)");
  });

  test("(f) empty weekly input abstains the same way", () => {
    const r = weeklyConfluence([], "BULLISH");
    expect(r.confluence).toBeNull();
    expect(r.weeklyDirection).toBeNull();
    expect(r.note).toContain("INSUFFICIENT WEEKS (<40)");
  });

  test("exactly 40 weeks passes the gate (the gate is < 40, not ≤ 40)", () => {

    const r = weeklyConfluence(bullishWeeks().slice(0, 40), null);
    expect(r.weeklyDirection).toBe("WEEKLY_BULLISH");
    expect(r.sma40).toBeCloseTo(119.5, 6);
    expect(r.sma30).toBeCloseTo(124.5, 6);
  });
});

describe("weeklyConfluence — weekly Wilder RSI(14)", () => {
  test("(d) monotonic weekly closes → RSI exactly 100", () => {

    const r = weeklyConfluence(bullishWeeks(), null);
    expect(r.weeklyRsi14).toBe(100);
  });

  test("(d) hand-derived seed + 26 Wilder RMA steps, pinned exactly", () => {

    const closes: number[] = [];
    for (let k = 0; k < 15; k++) {
      closes.push(k % 2 === 0 ? 100 + k / 2 : 102 + (k - 1) / 2);
    }
    for (let i = 0; i < 26; i++) closes.push(108 + i);
    expect(closes).toHaveLength(41);
    const r = weeklyConfluence(
      closes.map((c, i) => week(i, c)),
      null,
    );

    const changes: number[] = [];
    for (let i = 1; i < closes.length; i++) changes.push(closes[i] - closes[i - 1]);
    let avgGain = changes.slice(0, 14).reduce((s, c) => s + Math.max(c, 0), 0) / 14;
    let avgLoss = changes.slice(0, 14).reduce((s, c) => s + Math.max(-c, 0), 0) / 14;
    expect(avgGain).toBe(1);
    expect(avgLoss).toBe(0.5);
    for (let i = 14; i < changes.length; i++) {
      avgGain = (avgGain * 13 + Math.max(changes[i], 0)) / 14;
      avgLoss = (avgLoss * 13 + Math.max(-changes[i], 0)) / 14;
    }
    expect(avgGain).toBe(1);
    expect(avgLoss).toBeCloseTo(0.5 * Math.pow(13 / 14, 26), 9);
    expect(r.weeklyRsi14).toBe(100 - 100 / (1 + avgGain / avgLoss));

    expect(r.weeklyRsi14).toBeCloseTo(100 - 100 / (1 + 2 * Math.pow(14 / 13, 26)), 6);
  });
});

describe("weeklyConfluence — daily×weekly confluence matrix", () => {
  test("(e) all six known cells + the null-daily abstain + the non-directional MIXED cell", () => {
    const bull = bullishWeeks();
    const bear = bearishWeeks();
    const mixed = mixedWeeks();

    expect(weeklyConfluence(bull, "BULLISH").confluence).toBe("ALIGNED_BULLISH");
    expect(weeklyConfluence(mixed, "BULLISH").confluence).toBe("CONDITIONAL_BULLISH");
    expect(weeklyConfluence(bear, "BULLISH").confluence).toBe("DIVERGENT_BULLISH");
    expect(weeklyConfluence(bear, "BEARISH").confluence).toBe("ALIGNED_BEARISH");
    expect(weeklyConfluence(mixed, "BEARISH").confluence).toBe("CONDITIONAL_BEARISH");
    expect(weeklyConfluence(bull, "BEARISH").confluence).toBe("DIVERGENT_BEARISH");

    const unknown = weeklyConfluence(bull, null);
    expect(unknown.confluence).toBeNull();
    expect(unknown.weeklyDirection).toBe("WEEKLY_BULLISH");
    expect(unknown.note).toContain("daily trend is unknown");

    expect(weeklyConfluence(bull, "SIDEWAYS").confluence).toBe("MIXED");
  });
});

describe("weeklyConfluence — defensive sorting and malformed weekly bars", () => {
  test("(g) unsorted WEEKLY input is sorted on a copy — identical result", () => {
    const sorted = weeklyConfluence(bullishWeeks(), "BULLISH");
    const reversedInput = [...bullishWeeks()].reverse();
    const reversed = weeklyConfluence(reversedInput, "BULLISH");
    expect(reversed).toEqual(sorted);
    expect(reversedInput[0].weekStart).toBe(mondayKey(44));
  });

  test("a malformed weekly bar is dropped and counted in the note; the survivors' means shift exactly as derived", () => {
    const bars = bullishWeeks();
    bars[10] = { ...bars[10], close: Number.NaN };
    const r = weeklyConfluence(bars, null);

    expect(r.weeklyDirection).toBe("WEEKLY_BULLISH");

    expect(r.sma30).toBeCloseTo(129.5, 6);

    expect(r.sma40).toBeCloseTo(124.35, 6);
    expect(r.note).toContain("dropped");
  });
});

describe("integration — resampled weeks feed the confluence read", () => {
  test("45 synthetic daily weeks resample to 45 weekly bars and read WEEKLY_BULLISH", () => {

    const daily: DailyBarInput[] = [];
    for (let w = 0; w < 45; w++) {
      const mondayMs = Date.UTC(2024, 0, 1) + w * 7 * DAY_MS;
      const close = 100 + w;
      for (let d = 0; d < 5; d++) {
        daily.push({
          date: fmtUtc(mondayMs + d * DAY_MS),
          open: close,
          high: close + 1,
          low: close - 1,
          close,
          volume: 100,
        });
      }
    }
    const { weeks, skippedThinWeeks } = resampleDailyToWeekly(daily);
    expect(skippedThinWeeks).toBe(0);
    expect(weeks).toHaveLength(45);
    expect(weeks[0]).toEqual({
      weekStart: "2024-01-01",
      open: 100,
      high: 101,
      low: 99,
      close: 100,
      volume: 500,
      tradingDays: 5,
    });
    expect(weeks[44]).toEqual({
      weekStart: "2024-11-04",
      open: 144,
      high: 145,
      low: 143,
      close: 144,
      volume: 500,
      tradingDays: 5,
    });

    const r = weeklyConfluence(weeks, "BULLISH");
    expect(r.weeklyDirection).toBe("WEEKLY_BULLISH");
    expect(r.sma30).toBeCloseTo(129.5, 6);
    expect(r.sma40).toBeCloseTo(124.5, 6);
    expect(r.weeklyRsi14).toBe(100);
    expect(r.confluence).toBe("ALIGNED_BULLISH");
  });
});
