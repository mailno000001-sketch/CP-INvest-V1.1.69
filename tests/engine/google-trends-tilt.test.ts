import { describe, expect, test } from "bun:test";
import {
  googleTrendsTilt,
  TRENDS_WINDOW_DAYS,
  TRENDS_STEP,
  TRENDS_TILT_CAP,
  TRENDS_MIN_HIT_DAYS,
  type TrendDayObs,
} from "../../src/lib/engine/google-trends-tilt";

const AS_OF = "2026-04-30";

const day = (d: string, queries: string[]): TrendDayObs => ({ dateKey: d, queries });

describe("google-trends-tilt — the presence-momentum arithmetic", () => {
  test("rising presence: 3 recent hit days vs 1 prior → tilt exactly (3−1)×0.25 = +0.50", () => {
    const read = googleTrendsTilt("Tata Motors", [
      day("2026-04-10", ["tata motors share price", "ipl 2026"]),
      day("2026-04-15", ["tata motors ev launch"]),
      day("2026-04-20", ["tata motors results", "sensex today"]),
      day("2026-03-10", ["tata motors demerger"]),
      day("2026-03-12", ["unrelated query"]),
    ], AS_OF);
    expect(read.recentDays).toBe(3);
    expect(read.priorDays).toBe(1);
    expect(read.sampleCount).toBe(4);
    expect(read.tilt).toBeCloseTo(2 * TRENDS_STEP, 10);
    expect(read.tilt).toBe(0.5);
    expect(read.verdict).toContain("RISING");
    expect(read.matchedQueries.length).toBeGreaterThanOrEqual(3);
  });

  test("a surge caps at +0.75: 6 recent vs 0 prior → 6×0.25 = 1.50 clamped to the cap", () => {
    const read = googleTrendsTilt("Zomato", [
      ...["2026-04-02", "2026-04-05", "2026-04-09", "2026-04-14", "2026-04-21", "2026-04-28"].map((d) => day(d, ["zomato q4 results"])),
    ], AS_OF);
    expect(read.recentDays).toBe(6);
    expect(read.priorDays).toBe(0);
    expect(read.tilt).toBe(TRENDS_TILT_CAP);
    expect(read.tilt).toBe(0.75);
  });

  test("fading presence caps at −0.75: 0 recent vs 4 prior", () => {
    const read = googleTrendsTilt("Vodafone Idea", [
      ...["2026-03-04", "2026-03-09", "2026-03-16", "2026-03-25"].map((d) => day(d, ["vodafone idea fpo"])),
    ], AS_OF);
    expect(read.tilt).toBe(-TRENDS_TILT_CAP);
    expect(read.verdict).toContain("FADING");
  });

  test("steady presence: recent = prior = 2 → an honest computed 0.00 (never an abstain)", () => {
    const read = googleTrendsTilt("IRFC", [
      ...["2026-04-03", "2026-04-17"].map((d) => day(d, ["irfc share price"])),
      ...["2026-03-05", "2026-03-19"].map((d) => day(d, ["irfc rally"])),
    ], AS_OF);
    expect(read.recentDays).toBe(2);
    expect(read.priorDays).toBe(2);
    expect(read.tilt).toBe(0);
    expect(read.verdict).toContain("STEADY");
  });
});

describe("google-trends-tilt — the ≥ 4-char name-word law", () => {
  test("rank is NOT weighted: a rank-19 presence counts exactly like a rank-1 presence", () => {

    const read = googleTrendsTilt("HDFC Bank", [day("2026-04-10", ["hdfc bank"]), day("2026-03-10", ["hdfc bank"])], AS_OF);
    expect(read.sampleCount).toBe(2);
    expect(read.tilt).toBe(0);
  });

  test("queries that match NO name word never count", () => {
    const read = googleTrendsTilt("Maruti Suzuki", [
      day("2026-04-10", ["tata motors", "hyundai ipo"]),
      day("2026-04-12", ["sensex crash"]),
    ], AS_OF);
    expect(read.sampleCount).toBe(0);
    expect(read.tilt).toBeNull();
  });

  test("parenthesised suffixes are stripped before the word split (the house law)", () => {
    const read = googleTrendsTilt("State Bank of India (SBI)", [day("2026-04-10", ["state bank of india results"])], AS_OF);

    expect(read.sampleCount).toBe(1);
    expect(read.tilt).toBeNull();
  });

  test("a name with no ≥ 4-char word abstains (nothing matchable)", () => {
    const read = googleTrendsTilt("M&M", [day("2026-04-10", ["m&m tractor sales"])], AS_OF);
    expect(read.tilt).toBeNull();
    expect(read.verdict).toContain("no matchable word");
  });
});

describe("google-trends-tilt — window honesty", () => {
  test("the presence floor: 1 hit day in 60 → ABSTAIN (no attention story to read)", () => {
    const read = googleTrendsTilt("IRFC", [day("2026-04-10", ["irfc share price"])], AS_OF);
    expect(read.tilt).toBeNull();
    expect(read.notes.some((n) => n.includes("presence floor"))).toBe(true);
    expect(TRENDS_MIN_HIT_DAYS).toBe(2);
  });

  test("never present at all → ABSTAIN with the from-silence verdict", () => {
    const read = googleTrendsTilt("IRFC", [day("2026-04-10", ["ipl"])], AS_OF);
    expect(read.tilt).toBeNull();
    expect(read.sampleCount).toBe(0);
    expect(read.verdict).toContain("invented from silence");
  });

  test("future day-rows are excluded — no look-ahead", () => {
    const read = googleTrendsTilt("Zomato", [
      day("2026-04-10", ["zomato"]),
      day("2026-03-10", ["zomato"]),
      day("2026-06-01", ["zomato", "zomato q4"]),
    ], AS_OF);
    expect(read.sampleCount).toBe(2);
    expect(read.notes.some((n) => n.includes("after the as-of date"))).toBe(true);
  });

  test(`rows older than the ${TRENDS_WINDOW_DAYS}-day window carry zero weight`, () => {
    const read = googleTrendsTilt("Zomato", [
      day("2026-04-10", ["zomato"]),
      day("2026-03-10", ["zomato"]),
      day("2026-02-20", ["zomato"]),
      day("2025-12-01", ["zomato"]),
    ], AS_OF);
    expect(read.sampleCount).toBe(2);
    expect(read.notes.some((n) => n.includes("predate"))).toBe(true);
  });

  test("an invalid as-of key abstains (no window can be formed)", () => {
    const read = googleTrendsTilt("Zomato", [day("2026-04-10", ["zomato"])], "april-30");
    expect(read.tilt).toBeNull();
    expect(read.verdict).toContain("ABSTAIN");
  });

  test("unparseable day rows drop entirely (counted in notes)", () => {
    const read = googleTrendsTilt("Zomato", [
      day("2026-04-10", ["zomato"]),
      day("2026-03-10", ["zomato"]),
      { dateKey: "not-a-date", queries: ["zomato"] },
    ], AS_OF);
    expect(read.sampleCount).toBe(2);
    expect(read.notes.some((n) => n.includes("unparseable dateKey"))).toBe(true);
  });
});
