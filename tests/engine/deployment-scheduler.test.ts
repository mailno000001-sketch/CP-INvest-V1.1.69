import { describe, expect, test } from "bun:test";
import { buildDeployPlan, deployBias } from "../../src/lib/engine/deployment-scheduler";

describe("deployment-scheduler — one stated policy, transparently", () => {
  test("the bias ladder (fear beats froth when mixed)", () => {
    expect(deployBias({})).toBe("BASE");
    expect(deployBias({ vixZone: "NORMAL", breadthZone: "NEUTRAL" })).toBe("BASE");
    expect(deployBias({ vixZone: "PANIC" })).toBe("FEAR_SPREAD");
    expect(deployBias({ breadthZone: "FROZEN" })).toBe("FEAR_SPREAD");
    expect(deployBias({ vixZone: "ELEVATED" })).toBe("FEAR_SPREAD");
    expect(deployBias({ vixZone: "CALM", breadthZone: "EUPHORIC" })).toBe("FROTH_SLOW");
    expect(deployBias({ vixZone: "PANIC", breadthZone: "EUPHORIC" })).toBe("FEAR_SPREAD");
  });

  test("the three plans: 4 / 8 / 6 tranches, every sum exactly 100", () => {
    const base = buildDeployPlan({ amountRupees: 100000 });
    expect(base.trancheCount).toBe(4);
    expect(base.tranches[0]!.pctOfAmount).toBe(25);
    const fear = buildDeployPlan({ amountRupees: 100000, vixZone: "PANIC" });
    expect(fear.trancheCount).toBe(8);
    const froth = buildDeployPlan({ amountRupees: 100000, vixZone: "CALM", breadthZone: "BROAD" });
    expect(froth.trancheCount).toBe(6);
    for (const plan of [base, fear, froth]) {
      expect(Math.round(plan.tranches.reduce((s, t) => s + t.pctOfAmount, 0))).toBe(100);
      expect(plan.policyNote).toContain("ADVISORY-ONLY");
    }
  });

  test("the regime-tilt size slope: ±15pp front/back-load, clamped at ±3", () => {
    const bull = buildDeployPlan({ amountRupees: 100000, regimeTiltPct: 3 });
    expect(bull.tranches[0]!.pctOfAmount).toBeCloseTo(32.5, 1);
    expect(bull.tranches[3]!.pctOfAmount).toBeCloseTo(17.5, 1);
    const bear = buildDeployPlan({ amountRupees: 100000, regimeTiltPct: -3 });
    expect(bear.tranches[0]!.pctOfAmount).toBeCloseTo(17.5, 1);
    expect(bear.tranches[3]!.pctOfAmount).toBeCloseTo(32.5, 1);
    expect(buildDeployPlan({ amountRupees: 100000, regimeTiltPct: 99 }).tranches[0]!.pctOfAmount).toBeCloseTo(32.5, 1);
  });

  test("honesty: no positive amount → unusable with the reason", () => {
    const none = buildDeployPlan({ amountRupees: 0 });
    expect(none.usable).toBe(false);
    expect(none.reason).toContain("abstains");
  });
});
