import { describe, expect, test } from "bun:test";
import {
  requiredCagrLumpsum,
  lumpsumFvAtRate,
  programFv,
  investedByYear,
  requiredCagrWithProgram,
  requiredStartSip,
  glidePath,
  pathPercentile,
  probAtOrAbove,
  milestoneLadder,
  phaseForYear,
  sleeveGlide,
  fourLeverPanel,
  normalCdf,
  goalSelfTest,
  RUNG_FRACTIONS,
  type GoalMathInput,
} from "../../src/lib/engine/goal-math";

const GOAL: GoalMathInput = {
  startCapital: 1e5,
  monthlySip: 10000,
  stepUpPct: 10,
  horizonYears: 40,
  targetCorpus: 5e9,
  assumedCagrPct: 22,
  volPct: 20,
};

describe("goal-math · lumpsum pace (plan Part 0.2a)", () => {
  test("₹1L → ₹500 Cr required CAGR at 25/30/35/40/45y (plan table, exact)", () => {
    expect(requiredCagrLumpsum(5e9, 1e5, 25)).toBeCloseTo(54.16, 1);
    expect(requiredCagrLumpsum(5e9, 1e5, 30)).toBeCloseTo(43.43, 1);
    expect(requiredCagrLumpsum(5e9, 1e5, 35)).toBeCloseTo(36.22, 1);
    expect(requiredCagrLumpsum(5e9, 1e5, 40)).toBeCloseTo(31.06, 1);
    expect(requiredCagrLumpsum(5e9, 1e5, 45)).toBeCloseTo(27.18, 1);
  });

  test("2dp pins on the headline paces", () => {
    expect(requiredCagrLumpsum(5e9, 1e5, 30)).toBeCloseTo(43.43, 2);
    expect(requiredCagrLumpsum(5e9, 1e5, 40)).toBeCloseTo(31.06, 2);
  });

  test("lumpsum-only outcomes at 40y (plan context rows)", () => {
    expect(lumpsumFvAtRate(1e5, 20, 40)).toBeCloseTo(1.469772e8, -4);
    expect(lumpsumFvAtRate(1e5, 25, 40)).toBeCloseTo(7.523164e8, -4);
    expect(lumpsumFvAtRate(1e5, 28, 40)).toBeCloseTo(1.942669e9, -4);
  });

  test("null-honesty on invalid inputs", () => {
    expect(requiredCagrLumpsum(5e9, 0, 30)).toBeNull();
    expect(requiredCagrLumpsum(0, 1e5, 30)).toBeNull();
    expect(requiredCagrLumpsum(5e9, 1e5, 0)).toBeNull();
    expect(lumpsumFvAtRate(-1, 10, 2)).toBeNull();
    expect(lumpsumFvAtRate(100, -100, 2)).toBeNull();
  });
});

describe("goal-math · program FV (annuity-due monthly loop)", () => {
  test("1-year hand-check: ₹1L + ₹10k/mo @ 12%", () => {

    const fv = programFv({ startCapital: 100000, monthlySip: 10000, stepUpPct: 0 }, 12, 1);
    expect(fv).not.toBeNull();
    expect(fv!).toBeCloseTo(240775.71, 0);
  });

  test("2-year with step-up: SIP year 2 = ₹11,000/mo", () => {

    const fv = programFv({ startCapital: 100000, monthlySip: 10000, stepUpPct: 10 }, 12, 2);
    expect(fv).not.toBeNull();
    expect(fv!).toBeCloseTo(412214.79, -1);
  });

  test("invested ladder: hand-checkable contributions", () => {
    expect(investedByYear({ startCapital: 1e5, monthlySip: 10000, stepUpPct: 10 }, 0)).toBe(100000);
    expect(investedByYear({ startCapital: 1e5, monthlySip: 10000, stepUpPct: 10 }, 1)).toBe(220000);
    expect(investedByYear({ startCapital: 1e5, monthlySip: 10000, stepUpPct: 10 }, 2)).toBe(352000);
  });

  test("FV monotone in rate and SIP; null-honest", () => {
    const a = programFv(GOAL, 20, 40)!;
    const b = programFv(GOAL, 22, 40)!;
    expect(b).toBeGreaterThan(a);
    expect(programFv({ ...GOAL, monthlySip: 20000 }, 22, 40)!).toBeGreaterThan(b);
    expect(programFv({ ...GOAL, startCapital: -1 }, 22, 40)).toBeNull();
    expect(programFv(GOAL, -100, 40)).toBeNull();
  });
});

describe("goal-math · the SIP bridges (plan Part 0.2b/0.2c)", () => {
  test("flat-SIP table rows (₹1L start included, monthly compounding)", () => {

    expect(requiredStartSip(5e9, 1e5, 0, 25, 30)! / 1000).toBeCloseTo(59.0, 0);
    expect(requiredStartSip(5e9, 1e5, 0, 25, 35)! / 1000).toBeCloseTo(15.7, 0);
    expect(requiredStartSip(5e9, 1e5, 0, 22, 40)! / 1000).toBeCloseTo(12.9, 0);
    expect(requiredStartSip(5e9, 1e5, 0, 25, 40)! / 1000).toBeCloseTo(3.1, 0);
  });

  test("10%-step-up table rows (plan Part 0.2c)", () => {

    expect(requiredStartSip(5e9, 1e5, 10, 20, 30)! / 1000).toBeCloseTo(120.8, 0);
    expect(requiredStartSip(5e9, 1e5, 10, 25, 35)! / 1000).toBeCloseTo(10.1, 0);
    expect(requiredStartSip(5e9, 1e5, 10, 20, 40)! / 1000).toBeCloseTo(15.3, 0);
    expect(requiredStartSip(5e9, 1e5, 10, 22, 40)! / 1000).toBeCloseTo(7.7, 0);
  });

  test("step-up needs LESS starting SIP than flat (the strongest early lever)", () => {
    const flat = requiredStartSip(5e9, 1e5, 0, 22, 40)!;
    const stepped = requiredStartSip(5e9, 1e5, 10, 22, 40)!;
    expect(stepped).toBeLessThan(flat * 0.62);
  });

  test("lumpsum that already covers the target ⇒ SIP 0", () => {
    expect(requiredStartSip(1e6, 5e9, 10, 22, 40)).toBe(0);
  });

  test("0% rate: program FV = invested amount (no growth, no loss)", () => {
    expect(programFv({ startCapital: 1e5, monthlySip: 5000, stepUpPct: 0 }, 0, 40)).toBe(1e5 + 5000 * 12 * 40);
  });
});

describe("goal-math · required program CAGR", () => {
  test("₹1L + ₹10k/mo +10%/yr over 40y → ₹500 Cr needs ≈21.3%/yr", () => {
    const r = requiredCagrWithProgram(GOAL);
    expect(r).not.toBeNull();
    expect(r!).toBeGreaterThan(20.5);
    expect(r!).toBeLessThan(22);
  });

  test("unreachable targets return honest null", () => {
    expect(requiredCagrWithProgram({ ...GOAL, targetCorpus: 1e60 })).toBeNull();
  });

  test("adding SIP lowers the required pace (the control loop's premise)", () => {
    const with10k = requiredCagrWithProgram(GOAL)!;
    const with25k = requiredCagrWithProgram({ ...GOAL, monthlySip: 25000 })!;
    expect(with25k).toBeLessThan(with10k);
  });
});

describe("goal-math · glide path & percentiles", () => {
  test("bands widen with √k: p90/p50 = exp(1.2816 × 0.20 × √k)", () => {
    const path = glidePath(GOAL)!;
    expect(path.length).toBe(41);
    const y1 = path.find((p) => p.year === 1)!;
    const y4 = path.find((p) => p.year === 4)!;
    const y16 = path.find((p) => p.year === 16)!;
    expect(y1.p90 / y1.p50).toBeCloseTo(Math.exp(1.2816 * 0.2), 4);
    expect(y4.p90 / y4.p50).toBeCloseTo(Math.exp(1.2816 * 0.4), 4);
    expect(y16.p90 / y16.p50).toBeCloseTo(Math.exp(1.2816 * 0.8), 4);
    expect(y4.p10).toBeLessThan(y4.p50);
    expect(y4.p50).toBeLessThan(y4.p90);
  });

  test("path percentile: median → 50, p10 → ~10, p90 → ~90", () => {
    const e = 1e7;
    expect(pathPercentile(e, e, 20, 4)).toBeCloseTo(50, 0);
    expect(pathPercentile(e, e * Math.exp(-1.2816 * 0.4), 20, 4)!).toBeCloseTo(10, 0);
    expect(pathPercentile(e, e * Math.exp(1.2816 * 0.4), 20, 4)!).toBeCloseTo(90, 0);
  });

  test("k = 0 and invalid inputs → null", () => {
    expect(pathPercentile(1e7, 1e7, 20, 0)).toBeNull();
    expect(pathPercentile(-1, 1e7, 20, 4)).toBeNull();
    expect(pathPercentile(1e7, 1e7, 0, 4)).toBeNull();
  });

  test("normalCdf anchors", () => {
    expect(normalCdf(0)).toBeCloseTo(0.5, 6);
    expect(normalCdf(1.2816)).toBeCloseTo(0.9, 3);
    expect(normalCdf(-1.2816)).toBeCloseTo(0.1, 3);
    expect(normalCdf(1.96)).toBeCloseTo(0.975, 3);
  });
});

describe("goal-math · probabilities & the rung ladder", () => {
  test("threshold at the median → 50%; far-below → ~100%; far-above → ~0%", () => {
    const median = programFv(GOAL, 22, 40)!;
    expect(probAtOrAbove(median, GOAL)).toBeCloseTo(50, 0);
    expect(probAtOrAbove(median / 1000, GOAL)!).toBeGreaterThan(99.9);
    expect(probAtOrAbove(median * 1000, GOAL)!).toBeLessThan(0.1);
  });

  test("₹500 Cr ladder rungs: ₹1 / 5 / 25 / 100 / 500 Cr", () => {
    const ladder = milestoneLadder(GOAL)!;
    expect(ladder.map((r) => r.amountCr)).toEqual([
      ...RUNG_FRACTIONS.map((f) => (5e9 * f) / 1e7),
    ]);
    expect(ladder[0].amountCr).toBeCloseTo(1, 6);
    expect(ladder[4].amountCr).toBeCloseTo(500, 6);
  });

  test("ladder is monotone: later rungs reached later (or never), lower prob", () => {
    const ladder = milestoneLadder(GOAL)!;
    for (let i = 1; i < ladder.length; i++) {
      const prev = ladder[i - 1].medianYearsToRung ?? Infinity;
      const curr = ladder[i].medianYearsToRung ?? Infinity;
      expect(prev).toBeLessThanOrEqual(curr);
      expect(ladder[i].probByHorizonPct!).toBeLessThanOrEqual(ladder[i - 1].probByHorizonPct! + 1e-9);
    }
  });

  test("at a heroic 40%/yr the whole ladder is reached early; the rungs report it", () => {
    const ladder = milestoneLadder({ ...GOAL, assumedCagrPct: 40 })!;
    expect(ladder[4].medianYearsToRung).not.toBeNull();
    expect(ladder[4].medianYearsToRung!).toBeLessThanOrEqual(40);
  });
});

describe("goal-math · phases & sleeve glide (plan Part 4)", () => {
  test("40y journey: year 2 SHIKSHAN · 10 SANCHAY · 20 SURAKSHA · 30 SAMPATTI", () => {
    expect(phaseForYear(2, 40)).toBe("SHIKSHAN");
    expect(phaseForYear(10, 40)).toBe("SANCHAY");
    expect(phaseForYear(20, 40)).toBe("SURAKSHA");
    expect(phaseForYear(30, 40)).toBe("SAMPATTI");
  });

  test("phase boundaries at the plan's fractions of the horizon", () => {
    expect(phaseForYear(7, 40)).toBe("SHIKSHAN");
    expect(phaseForYear(8, 40)).toBe("SANCHAY");
    expect(phaseForYear(15, 40)).toBe("SANCHAY");
    expect(phaseForYear(16, 40)).toBe("SURAKSHA");
    expect(phaseForYear(25, 40)).toBe("SURAKSHA");
    expect(phaseForYear(26, 40)).toBe("SAMPATTI");
  });

  test("sleeve glide table: 60/40 → 50/50 → 35/65 → 20/80", () => {
    expect(sleeveGlide("SHIKSHAN")).toMatchObject({ satellitePct: 60, corePct: 40 });
    expect(sleeveGlide("SANCHAY")).toMatchObject({ satellitePct: 50, corePct: 50 });
    expect(sleeveGlide("SURAKSHA")).toMatchObject({ satellitePct: 35, corePct: 65 });
    expect(sleeveGlide("SAMPATTI")).toMatchObject({ satellitePct: 20, corePct: 80 });
  });

  test("sleeve percentages always sum to 100", () => {
    for (const p of ["SHIKSHAN", "SANCHAY", "SURAKSHA", "SAMPATTI"] as const) {
      const s = sleeveGlide(p);
      expect(s.satellitePct + s.corePct).toBe(100);
    }
  });
});

describe("goal-math · four-lever panel (plan Part 3)", () => {
  test("all levers populated for a sane profile", () => {
    const panel = fourLeverPanel(GOAL)!;
    expect(panel.requiredCagrNowPct).not.toBeNull();
    expect(panel.sipNowForAssumed).not.toBeNull();
    expect(panel.sipPerCagrPoint).toBeGreaterThan(0);
    expect(panel.cagrPointsPer5Years).toBeGreaterThan(0);
    expect(panel.corpusIfPlus2!).toBeGreaterThan(panel.corpusIfMinus2!);
  });

  test("+1 CAGR point saves real SIP money (exchange rate is positive)", () => {
    const panel = fourLeverPanel(GOAL)!;

    expect(panel.sipPerCagrPoint!).toBeGreaterThan(100);
  });

  test("5 more horizon years cut the required CAGR meaningfully", () => {
    const panel = fourLeverPanel(GOAL)!;
    expect(panel.cagrPointsPer5Years!).toBeGreaterThan(1);
  });
});

describe("goal-math · kernel self-audit (formula-audit integration)", () => {
  test("goalSelfTest: every known-answer vector passes", () => {
    const r = goalSelfTest();
    if (!r.allPass) {
      console.error("FAILED CHECKS:", r.checks.filter((c) => !c.pass));
    }
    expect(r.allPass).toBe(true);
    expect(r.checks.length).toBeGreaterThanOrEqual(24);
  });
});
