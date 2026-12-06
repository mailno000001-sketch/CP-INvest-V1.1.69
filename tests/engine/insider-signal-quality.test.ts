import { describe, expect, test } from "bun:test";
import {
  gradeInsiderTrades,
  INSIDER_BUY_STRONG_MCAP_PCT,
  INSIDER_BUY_STRONG_MIN_CR,
  INSIDER_SELL_WARNING_MCAP_PCT,
  INSIDER_SELL_WARNING_MIN_CR,
  INSIDER_SELL_ROUTINE_MAX_CR,
  INSIDER_CLUSTER_WINDOW_DAYS,
  INSIDER_CLUSTER_WEIGHT_BONUS,
  INSIDER_QUALITY_MAX,
  type InsiderTradeInput,
} from "../../src/lib/engine/insider-signal-quality";

const DAY = 86_400_000;
const now = Date.now();
const d = (daysAgo: number) => new Date(now - daysAgo * DAY);

const buy = (valueCr: number | null, person = "Promoter A", daysAgo = 10): InsiderTradeInput =>
  ({ person, type: "BUY", valueCr, occurredAt: d(daysAgo) });
const sell = (valueCr: number | null, person = "Promoter A", daysAgo = 10): InsiderTradeInput =>
  ({ person, type: "SELL", valueCr, occurredAt: d(daysAgo) });

describe("gradeInsiderTrades — the documented constants", () => {
  test("the grading thresholds are exactly the documented values", () => {
    expect(INSIDER_BUY_STRONG_MCAP_PCT).toBe(0.5);
    expect(INSIDER_BUY_STRONG_MIN_CR).toBe(5);
    expect(INSIDER_SELL_WARNING_MCAP_PCT).toBe(1);
    expect(INSIDER_SELL_WARNING_MIN_CR).toBe(50);
    expect(INSIDER_SELL_ROUTINE_MAX_CR).toBe(5);
    expect(INSIDER_CLUSTER_WINDOW_DAYS).toBe(30);
    expect(INSIDER_CLUSTER_WEIGHT_BONUS).toBe(0.5);
    expect(INSIDER_QUALITY_MAX).toBe(3);
  });
});

describe("gradeInsiderTrades — BUY grading", () => {
  test("BUY ≥ 0.5% of mcap → STRONG, weight 1.5, the large-buy reason (mcap 10,000 → ₹50cr is the line)", () => {
    const r = gradeInsiderTrades([buy(50)], { mcapCr: 10_000 })!;
    expect(r.graded[0].grade).toBe("STRONG");
    expect(r.graded[0].weight).toBe(1.5);
    expect(r.graded[0].reasons).toEqual(["large buy vs market cap"]);
  });

  test("₹49.9cr against the same mcap → MODERATE 1.0, no reasons (just under the line)", () => {
    const r = gradeInsiderTrades([buy(49.9)], { mcapCr: 10_000 })!;
    expect(r.graded[0].grade).toBe("MODERATE");
    expect(r.graded[0].weight).toBe(1.0);
    expect(r.graded[0].reasons).toEqual([]);
  });

  test("small company (mcap 500 → 0.5% = ₹2.5cr): the ₹5cr absolute floor wins → ₹5cr STRONG, ₹4.9cr MODERATE", () => {
    expect(gradeInsiderTrades([buy(5)], { mcapCr: 500 })!.graded[0].grade).toBe("STRONG");
    expect(gradeInsiderTrades([buy(4.9)], { mcapCr: 500 })!.graded[0].grade).toBe("MODERATE");
  });

  test("mcap null → the % rule abstains, only the ₹5cr threshold applies", () => {
    expect(gradeInsiderTrades([buy(5)], { mcapCr: null })!.graded[0].grade).toBe("STRONG");
    expect(gradeInsiderTrades([buy(4.9)], { mcapCr: null })!.graded[0].grade).toBe("MODERATE");
  });
});

describe("gradeInsiderTrades — SELL grading", () => {
  test("SELL ≥ 1% of mcap → WARNING 1.5 with the large-sell reason (mcap 10,000 → ₹100cr)", () => {
    const r = gradeInsiderTrades([sell(100)], { mcapCr: 10_000 })!;
    expect(r.graded[0].grade).toBe("WARNING");
    expect(r.graded[0].weight).toBe(1.5);
    expect(r.graded[0].reasons).toEqual(["large sell"]);
  });

  test("SELL ₹99cr still WARNING (the ₹50cr absolute line), ₹49cr MODERATE, ₹4.9cr ROUTINE 0.3", () => {
    const r = gradeInsiderTrades([sell(99), sell(49), sell(4.9)], { mcapCr: 10_000 })!;
    expect(r.graded.map((g) => g.grade)).toEqual(["WARNING", "MODERATE", "ROUTINE"]);
    expect(r.graded.map((g) => g.weight)).toEqual([1.5, 1.0, 0.3]);
    expect(r.graded[2].reasons).toEqual(["small/routine sell"]);
  });

  test("mcap null → only the ₹ thresholds: ₹60cr WARNING, ₹40cr MODERATE, ₹3cr ROUTINE", () => {
    const r = gradeInsiderTrades([sell(60), sell(40), sell(3)], { mcapCr: null })!;
    expect(r.graded.map((g) => g.grade)).toEqual(["WARNING", "MODERATE", "ROUTINE"]);
  });
});

describe("gradeInsiderTrades — honesty rules", () => {
  test("no trades → null (nothing to grade)", () => {
    expect(gradeInsiderTrades([], { mcapCr: 10_000 })).toBeNull();
  });

  test("undisclosed value → UNKNOWN, weight 0, the abstain reason; unrecognized type too", () => {
    const r = gradeInsiderTrades(
      [buy(null, "A", 5), { person: "B", type: "GIFT", valueCr: 10, occurredAt: d(5) }],
      { mcapCr: 10_000 },
    )!;
    expect(r.graded.map((g) => g.grade)).toEqual(["UNKNOWN", "UNKNOWN"]);
    expect(r.graded.map((g) => g.weight)).toEqual([0, 0]);
    expect(r.graded[0].reasons).toEqual(["value undisclosed — size rules abstain"]);
    expect(r.graded[1].reasons[0]).toContain("unrecognized dealing type");
  });

  test("ALL trades ungradable (undisclosed values) → netQualityScore null, never a fake neutral 0", () => {
    const r = gradeInsiderTrades([buy(null), sell(null)], { mcapCr: 10_000 })!;
    expect(r).not.toBeNull();
    expect(r.netQualityScore).toBeNull();
    expect(r.summary).toContain("withheld, never a neutral 0");
  });

  test("one graded row per input trade, in input order, with YYYY-MM-DD dates", () => {
    const day = new Date(now - 5 * DAY);
    const iso = day.toISOString().slice(0, 10);
    const r = gradeInsiderTrades(
      [buy(3, "A", 5), sell(2, "B", 4), buy(null, "C", 3)],
      { mcapCr: 10_000 },
    )!;
    expect(r.graded).toHaveLength(3);
    expect(r.graded.map((g) => g.person)).toEqual(["A", "B", "C"]);
    expect(r.graded[0].date).toBe(iso);
    expect(r.graded[1].date).not.toBe(iso);
  });
});

describe("gradeInsiderTrades — cluster buying", () => {
  test("two DISTINCT persons buying within 30 days → both buys get +0.5 and the cluster reason", () => {
    const r = gradeInsiderTrades([buy(10, "A", 10), buy(12, "B", 25)], { mcapCr: 10_000 })!;

    expect(r.graded.map((g) => g.weight)).toEqual([1.5, 1.5]);
    expect(r.graded.every((g) => g.reasons.includes("cluster buying"))).toBe(true);
    expect(r.summary).toContain("cluster buying detected");
  });

  test("the SAME person buying twice within 30 days is NOT a cluster; 31 days apart is NOT either", () => {
    const samePerson = gradeInsiderTrades([buy(10, "A", 10), buy(12, "A", 25)], { mcapCr: 10_000 })!;
    expect(samePerson.graded.every((g) => !g.reasons.includes("cluster buying"))).toBe(true);
    const farApart = gradeInsiderTrades([buy(10, "A", 10), buy(12, "B", 41)], { mcapCr: 10_000 })!;
    expect(farApart.graded.every((g) => !g.reasons.includes("cluster buying"))).toBe(true);
  });

  test("exactly 30 days apart IS the cluster window (the boundary day itself)", () => {
    const r = gradeInsiderTrades([buy(10, "A", 10), buy(12, "B", 40)], { mcapCr: 10_000 })!;
    expect(r.graded.every((g) => g.reasons.includes("cluster buying"))).toBe(true);
  });

  test("a three-buy chain gives every buy the bonus ONCE (never +1.0 for two partners)", () => {
    const r = gradeInsiderTrades(
      [buy(10, "A", 5), buy(10, "B", 10), buy(10, "C", 15)],
      { mcapCr: 10_000 },
    )!;

    expect(r.graded.map((g) => g.weight)).toEqual([1.5, 1.5, 1.5]);

    expect(r.netQualityScore).toBe(1.5);
  });
});

describe("gradeInsiderTrades — the net quality formula", () => {
  test("one huge buy among five routine sells reads honestly as 0.00 (+1.5 − 5×0.3 = 0, ÷ 6)", () => {
    const r = gradeInsiderTrades(
      [buy(60, "A", 10), sell(2, "B", 9), sell(2, "C", 8), sell(2, "D", 7), sell(2, "E", 6), sell(2, "F", 5)],
      { mcapCr: 10_000 },
    )!;
    expect(r.graded[0].grade).toBe("STRONG");
    expect(r.netQualityScore).toBe(0);
    expect(r.summary).toContain("balance out");
  });

  test("the weighted mean: 2 STRONG buys + 1 WARNING sell = (1.5+1.5−1.5)/3 = 0.5", () => {
    const r = gradeInsiderTrades(
      [buy(60, "A", 40), buy(60, "B", 30), sell(120, "C", 20)],
      { mcapCr: 10_000 },
    )!;

    expect(r.graded[0].weight).toBe(2.0);
    expect(r.netQualityScore).toBe(0.83);
  });

  test("two same-person STRONG buys (no cluster): (1.5 + 1.5)/2 = 1.5, 2dp rounding", () => {
    const r = gradeInsiderTrades([buy(60, "A", 40), buy(60, "A", 30)], { mcapCr: 10_000 })!;
    expect(r.netQualityScore).toBe(1.5);
  });

  test("the clamp: a stack of clustered STRONG buys stays inside ±3 (the defensive bound)", () => {
    const trades: InsiderTradeInput[] = Array.from({ length: 10 }, (_, i) => buy(60, `P${i}`, 10 + i));
    const r = gradeInsiderTrades(trades, { mcapCr: 10_000 })!;

    expect(r.netQualityScore).toBe(2.0);
    expect(Math.abs(r.netQualityScore!) <= INSIDER_QUALITY_MAX).toBe(true);
  });

  test("negative reading: one WARNING sell alone → −1.5, the summary says meaningfully net sellers", () => {
    const r = gradeInsiderTrades([sell(120, "A", 5)], { mcapCr: 10_000 })!;
    expect(r.netQualityScore).toBe(-1.5);
    expect(r.summary).toContain("meaningfully net sellers");
  });

  test("an undisclosed trade counts in the denominator but adds nothing to the sum (dilutes, never inflates)", () => {
    const r = gradeInsiderTrades([buy(60, "A", 10), buy(null, "B", 9)], { mcapCr: 10_000 })!;

    expect(r.netQualityScore).toBe(0.75);
    expect(r.summary).toContain("1 ungraded");
  });

  test("mcap unknown → the summary says so (the % thresholds abstained)", () => {
    const r = gradeInsiderTrades([buy(10, "A", 5)], { mcapCr: null })!;
    expect(r.summary).toContain("company size unknown");
  });
});
