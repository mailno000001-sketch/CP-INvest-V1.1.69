import { describe, expect, test } from "bun:test";
import { vixPercentile } from "../../src/lib/engine/india-vix";

describe("india-vix — the level inside its own history", () => {
  const hist = Array.from({ length: 100 }, (_, i) => i + 1);

  test("the self-test family passes (the formula audit's own vectors)", () => {
    const r = vixPercentile(30, hist);
    expect(r.percentilePct).toBe(29);
    expect(r.zone).toBe("NORMAL");
  });

  test("the four zones with their boundaries (hand-derived)", () => {
    expect(vixPercentile(25, hist).zone).toBe("CALM");
    expect(vixPercentile(76, hist).zone).toBe("NORMAL");
    expect(vixPercentile(77, hist).zone).toBe("ELEVATED");
    expect(vixPercentile(91, hist).zone).toBe("ELEVATED");
    expect(vixPercentile(92, hist).zone).toBe("PANIC");
  });

  test("ties count once (strictly below), junk history is dropped", () => {
    expect(vixPercentile(100, hist).percentilePct).toBe(99);
    const r = vixPercentile(50, [...hist.slice(0, 30), Number.NaN, 0, -3]);
    expect(r.percentilePct).toBe(100);
  });

  test("honesty: thin history and invalid levels abstain", () => {
    const thin = vixPercentile(15, [10, 12, 14, 16, 18]);
    expect(thin.percentilePct).toBeNull();
    expect(thin.zone).toBeNull();
    expect(thin.note).toContain("5 stored");
    expect(vixPercentile(0, hist).percentilePct).toBeNull();
    expect(vixPercentile(Number.NaN, hist).percentilePct).toBeNull();
  });

  test("the zone notes are history framing, never a forward signal", () => {
    for (const v of [10, 50, 85, 99]) {
      const r = vixPercentile(v, hist);
      expect(r.note).toMatch(/percentile of \d+ stored observations/);
    }
  });
});
