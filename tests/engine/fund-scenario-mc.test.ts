import { describe, expect, test } from "bun:test";
import {
  simulateFundScenarioOutcomes,
  FUND_SCENARIO_METHOD,
  FUND_SCENARIO_HORIZON_YEARS,
  FUND_SCENARIO_MIN_MONTH_ENDS,
  FUND_SCENARIO_MIN_REGIME_MONTHS,
  FUND_SCENARIO_TRANSITION_PRIOR_MONTHS,
  FUND_SCENARIO_MIN_PATHS,
  FUND_SCENARIO_DEFAULT_PATHS,
  FUND_SCENARIO_DEFAULT_SEED,
  FUND_SCENARIO_REGIME_DEFAULTS,
  FUND_SCENARIO_DEFAULT_TRANSITION,
  FUND_SCENARIO_DISCLAIMER,
  type FundScenarioNavPoint,
} from "../../src/lib/engine/fund-scenario-mc";
import { PROJECTION_HORIZON_YEARS } from "../../src/lib/engine/fund-projection";

function monthEndKey(year: number, month1based: number): string {
  const lastDay = new Date(Date.UTC(year, month1based, 0)).getUTCDate();
  return `${year}-${String(month1based).padStart(2, "0")}-${String(lastDay).padStart(2, "0")}`;
}

function monthEndSeries(
  nMonths: number,
  y0: number,
  m0: number,
  factor: (i: number) => number,
  startNav = 100,
): FundScenarioNavPoint[] {
  const pts: FundScenarioNavPoint[] = [];
  let nav = startNav;
  let y = y0;
  let m = m0;
  for (let i = 0; i < nMonths; i++) {
    if (i > 0) nav *= factor(i);
    pts.push({ dateKey: monthEndKey(y, m), nav });
    m += 1;
    if (m > 12) {
      m = 1;
      y += 1;
    }
  }
  return pts;
}

const WIGGLE = [0.03, 0.005, -0.02, 0.012, -0.008, 0.018, -0.004, 0.022, -0.014, 0.002, -0.024, 0.009];

function healthySeries(): FundScenarioNavPoint[] {
  return monthEndSeries(120, 2015, 1, (i) => 1.011 * (1 + WIGGLE[i % 12]));
}

const constGrowthSeries = (): FundScenarioNavPoint[] => monthEndSeries(120, 2015, 1, () => 1.01);

const bearEndingSeries = (): FundScenarioNavPoint[] => monthEndSeries(75, 2015, 1, (i) => (i >= 60 ? 0.98 : 1.01));

describe("the stated constants (the assumptions the output names)", () => {
  test("method label, the honest floors, and the default seed/paths", () => {
    expect(FUND_SCENARIO_METHOD).toBe("regime-mc");
    expect(FUND_SCENARIO_MIN_MONTH_ENDS).toBe(37);
    expect(FUND_SCENARIO_MIN_REGIME_MONTHS).toBe(12);
    expect(FUND_SCENARIO_MIN_PATHS).toBe(500);
    expect(FUND_SCENARIO_DEFAULT_PATHS).toBe(2000);
    expect(FUND_SCENARIO_DEFAULT_SEED).toBe(7);
  });

  test("the horizon ladder IS the Rule-8 set re-exported from fund-projection (one list, never a copy)", () => {
    expect([...FUND_SCENARIO_HORIZON_YEARS]).toEqual([...PROJECTION_HORIZON_YEARS]);
    expect([...FUND_SCENARIO_HORIZON_YEARS]).toEqual([5, 10, 15, 20, 25, 30, 35, 40, 45, 50]);
  });

  test("the Indian-market regime defaults and default transition matrix are exactly the documented values", () => {
    expect(FUND_SCENARIO_REGIME_DEFAULTS).toEqual({
      bull: { driftPct: 24, volPct: 12 },
      base: { driftPct: 13, volPct: 10 },
      bear: { driftPct: -18, volPct: 22 },
    });
    expect(FUND_SCENARIO_DEFAULT_TRANSITION).toEqual([
      [0.97, 0.02, 0.01],
      [0.02, 0.96, 0.02],
      [0.03, 0.07, 0.9],
    ]);
    expect(FUND_SCENARIO_TRANSITION_PRIOR_MONTHS).toBe(60);
  });

  test("the disclaimer is scenario wording, never a promise", () => {
    expect(FUND_SCENARIO_DISCLAIMER.toLowerCase()).toContain("not a forecast");
    expect(FUND_SCENARIO_DISCLAIMER.toLowerCase()).toContain("p10");
  });
});

describe("seeded determinism", () => {
  const baseInput = {
    navPoints: healthySeries(),
    basePct: 13.5,
    horizons: [5, 10] as const,
    nPaths: 600,
    seed: 123,
  };

  test("same seed + same inputs → byte-identical results (the whole object, notes included)", () => {
    const a = simulateFundScenarioOutcomes(baseInput);
    const b = simulateFundScenarioOutcomes(baseInput);
    expect(a.usable).toBe(true);
    expect(a).toEqual(b);
  });

  test("input row ORDER never matters — a reversed series collapses to the same month-ends", () => {
    const ordered = simulateFundScenarioOutcomes(baseInput);
    const reversed = simulateFundScenarioOutcomes({ ...baseInput, navPoints: [...baseInput.navPoints].reverse() });
    expect(reversed.usable).toBe(true);

    expect(reversed.navFirstKey).toBe("2015-01-31");
    expect(reversed.navLastKey).toBe("2024-12-31");
    expect(reversed.outcomes).toEqual(ordered.outcomes);
  });

  test("a different seed → a different draw stream (different percentiles)", () => {
    const seed123 = simulateFundScenarioOutcomes(baseInput);
    const seed124 = simulateFundScenarioOutcomes({ ...baseInput, seed: 124 });
    expect(seed124.usable).toBe(true);
    expect(JSON.stringify(seed124.outcomes)).not.toBe(JSON.stringify(seed123.outcomes));
  });

  test("omitting the seed uses the documented default (7)", () => {
    const noSeed = simulateFundScenarioOutcomes({ navPoints: healthySeries(), basePct: 13.5, horizons: [5], nPaths: 500 });
    const seed7 = simulateFundScenarioOutcomes({
      navPoints: healthySeries(),
      basePct: 13.5,
      horizons: [5],
      nPaths: 500,
      seed: FUND_SCENARIO_DEFAULT_SEED,
    });
    expect(noSeed.usable).toBe(true);
    expect(noSeed.outcomes).toEqual(seed7.outcomes);
  });
});

describe("LUMPSUM vs SIP — different distributions on the SAME series", () => {
  test("the two modes disagree, and the SIP band is NARROWER (sequencing risk is damped)", () => {
    const result = simulateFundScenarioOutcomes({
      navPoints: healthySeries(),
      basePct: 13.5,
      horizons: [5, 10],
      nPaths: 600,
      seed: 123,
    });
    expect(result.usable).toBe(true);
    for (const h of [5, 10]) {
      const lump = result.outcomes.find((o) => o.horizonYears === h && o.mode === "LUMPSUM")!;
      const sip = result.outcomes.find((o) => o.horizonYears === h && o.mode === "SIP")!;

      expect(JSON.stringify(sip)).not.toBe(JSON.stringify(lump));
      expect(sip.p50FinalPct).not.toBe(lump.p50FinalPct);

      const lumpSpread = lump.p90FinalPct! - lump.p10FinalPct!;
      const sipSpread = sip.p90FinalPct! - sip.p10FinalPct!;
      expect(sipSpread).toBeLessThan(lumpSpread);
    }
  });
});

describe("thin-data abstention (the house honesty rule)", () => {
  test("36 month-ends (one short of the floor) with NO pool supplied → the EXACT abstention shape, never a guessed percentile", () => {
    const result = simulateFundScenarioOutcomes({
      navPoints: monthEndSeries(36, 2020, 1, () => 1.01),
      basePct: 12,
      horizons: [5],
      nPaths: 500,
    });
    expect(result).toEqual({
      usable: false,
      insufficientReason:
        "insufficient NAV history: only 36 month-end NAVs stored (needs 37 — three years of monthly returns) and no qualifying same-category pool was supplied (needs ≥ 3 peer funds over ≥ 37 pooled months); a regime model on less would be noise dressed as math",
      method: FUND_SCENARIO_METHOD,
      modelSource: null,
      pooled: null,
      navMonths: 0,
      navFirstKey: null,
      navLastKey: null,
      navSpanYears: null,
      regimes: [],
      transitionMatrix: [],
      transitionDataSharePct: 0,
      startRegime: "base",
      outcomes: [],
      notes: [],
      disclaimer: FUND_SCENARIO_DISCLAIMER,
    });
  });

  test("37 month-ends (the boundary) IS usable — 36 monthly returns enter the model", () => {
    const result = simulateFundScenarioOutcomes({
      navPoints: monthEndSeries(37, 2020, 1, () => 1.01),
      basePct: 12,
      horizons: [5],
      nPaths: 500,
    });
    expect(result.usable).toBe(true);
    expect(result.navMonths).toBe(36);
    expect(result.outcomes).toHaveLength(2);
  });

  test("malformed dateKeys and non-positive NAVs never count as month-ends", () => {

    const junk: FundScenarioNavPoint[] = [
      ...monthEndSeries(36, 2020, 1, () => 1.01),
      { dateKey: "not-a-date", nav: 500 },
      { dateKey: "2020-1-31", nav: 500 },
      { dateKey: "2021-06-30", nav: -3 },
      { dateKey: "2021-07-31", nav: 0 },
    ];
    const result = simulateFundScenarioOutcomes({ navPoints: junk, basePct: 12, horizons: [5], nPaths: 500 });
    expect(result.usable).toBe(false);

    expect(result.insufficientReason).toContain("only 36 month-end NAVs stored");
  });

  test("no deterministic base case → abstain (percentiles 'as % of base' are meaningless without the base)", () => {
    const result = simulateFundScenarioOutcomes({ navPoints: healthySeries(), basePct: null, horizons: [5], nPaths: 500 });
    expect(result.usable).toBe(false);
    expect(result.insufficientReason).toContain("no deterministic base case to measure against");
    expect(result.outcomes).toHaveLength(0);
  });

  test("a degenerate base case (≤ −99.5%/yr) → abstain with its own stated reason", () => {
    const result = simulateFundScenarioOutcomes({ navPoints: healthySeries(), basePct: -100, horizons: [5], nPaths: 500 });
    expect(result.usable).toBe(false);
    expect(result.insufficientReason).toContain("at or below −99.5%/yr");
  });

  test("too few paths, or no valid horizon → abstain (tails from fewer are noise)", () => {
    const fewPaths = simulateFundScenarioOutcomes({ navPoints: healthySeries(), basePct: 12, horizons: [5], nPaths: 499 });
    expect(fewPaths.usable).toBe(false);
    expect(fewPaths.insufficientReason).toContain("too few simulation paths (499; needs ≥ 500)");
    const noHorizon = simulateFundScenarioOutcomes({ navPoints: healthySeries(), basePct: 12, horizons: [0, -1, 2.5], nPaths: 500 });
    expect(noHorizon.usable).toBe(false);
    expect(noHorizon.insufficientReason).toContain("no valid horizon requested");
  });
});

describe("month-end collapsing (the AMFI last-published-of-the-month convention)", () => {
  test("the LAST NAV of each month wins — mid-month garbage never enters the math", () => {

    const pts: FundScenarioNavPoint[] = [];
    let y = 2015;
    let m = 1;
    let nav = 100;
    for (let i = 0; i < 40; i++) {
      if (i > 0) nav *= 1.01;
      pts.push({ dateKey: `${y}-${String(m).padStart(2, "0")}-15`, nav: 1_000_000 });
      pts.push({ dateKey: monthEndKey(y, m), nav });
      m += 1;
      if (m > 12) {
        m = 1;
        y += 1;
      }
    }
    const result = simulateFundScenarioOutcomes({ navPoints: pts, basePct: 12, horizons: [5], nPaths: 500 });
    expect(result.usable).toBe(true);
    expect(result.navMonths).toBe(39);

    expect(result.navFirstKey).toBe("2015-01-31");
    expect(result.navLastKey).toBe("2018-04-30");
    const base = result.regimes.find((r) => r.regime === "base")!;
    expect(base.source).toBe("fitted");
    expect(base.monthsObserved).toBe(28);
    expect(base.driftPct).toBe(Math.round((Math.pow(1.01, 12) - 1) * 100 * 100) / 100);
    expect(base.volPct).toBe(0);
  });
});

describe("horizon coverage", () => {
  test("default horizons → the FULL Rule-8 ladder × both modes (20 outcome points)", () => {
    const result = simulateFundScenarioOutcomes({ navPoints: healthySeries(), basePct: 13.5, nPaths: 500, seed: 5 });
    expect(result.usable).toBe(true);
    expect(result.outcomes).toHaveLength(20);
    const keys = result.outcomes.map((o) => `${o.horizonYears}:${o.mode}`);
    const expectedKeys: string[] = [];
    for (const h of FUND_SCENARIO_HORIZON_YEARS) {
      expectedKeys.push(`${h}:LUMPSUM`, `${h}:SIP`);
    }
    expect(keys).toEqual(expectedKeys);
  });

  test("custom horizons are honoured; invalid ones are filtered and duplicates collapse", () => {
    const custom = simulateFundScenarioOutcomes({ navPoints: healthySeries(), basePct: 12, horizons: [7], nPaths: 500 });
    expect(custom.outcomes.map((o) => `${o.horizonYears}:${o.mode}`)).toEqual(["7:LUMPSUM", "7:SIP"]);
    const filtered = simulateFundScenarioOutcomes({
      navPoints: healthySeries(),
      basePct: 12,
      horizons: [0, -1, 2.5, 3, 3],
      nPaths: 500,
    });
    expect(filtered.outcomes.map((o) => `${o.horizonYears}:${o.mode}`)).toEqual(["3:LUMPSUM", "3:SIP"]);
  });

  test("percentile ordering holds on every healthy outcome point: p10 ≤ p50 ≤ p90, all finite", () => {
    const result = simulateFundScenarioOutcomes({ navPoints: healthySeries(), basePct: 13.5, nPaths: 500, seed: 11 });
    expect(result.outcomes.length).toBeGreaterThan(0);
    for (const o of result.outcomes) {
      expect(Number.isFinite(o.p10FinalPct)).toBe(true);
      expect(Number.isFinite(o.p50FinalPct)).toBe(true);
      expect(Number.isFinite(o.p90FinalPct)).toBe(true);
      expect(o.p10FinalPct!).toBeLessThanOrEqual(o.p50FinalPct!);
      expect(o.p50FinalPct!).toBeLessThanOrEqual(o.p90FinalPct!);
    }
  });
});

describe("regime parameters + labels (fitted or default — never a default dressed as a fit)", () => {
  test("all-base constant growth: BASE is FITTED with its own exact annualised stats; BULL/BEAR keep the stated defaults, labelled", () => {
    const result = simulateFundScenarioOutcomes({
      navPoints: constGrowthSeries(),
      basePct: 12,
      horizons: [5],
      nPaths: 500,
    });
    expect(result.usable).toBe(true);

    expect(result.navMonths).toBe(119);
    expect(result.navSpanYears).toBe(9.9);
    expect(result.startRegime).toBe("base");
    expect(result.regimes).toEqual([
      { regime: "bull", monthsObserved: 0, driftPct: 24, volPct: 12, source: "default" },
      {
        regime: "base",
        monthsObserved: 108,
        driftPct: Math.round((Math.pow(1.01, 12) - 1) * 100 * 100) / 100,
        volPct: 0,
        source: "fitted",
      },
      { regime: "bear", monthsObserved: 0, driftPct: -18, volPct: 22, source: "default" },
    ]);
  });

  test("the transition matrix is the observed blend, re-derived independently here (the engine's real arithmetic)", () => {
    const result = simulateFundScenarioOutcomes({ navPoints: constGrowthSeries(), basePct: 12, horizons: [5], nPaths: 500 });

    const T = 107;
    const K = FUND_SCENARIO_TRANSITION_PRIOR_MONTHS;
    const observed: number[][] = [
      [0, 0, 0],
      [0, T, 0],
      [0, 0, 0],
    ];
    const rowTotal = (from: number) => observed[from]!.reduce((s, c) => s + c, 0);
    const expected = FUND_SCENARIO_DEFAULT_TRANSITION.map((row, from) =>
      row.map(
        (_, to) =>
          Math.round(
            ((observed[from]![to]! + K * FUND_SCENARIO_DEFAULT_TRANSITION[from]![to]!) / (rowTotal(from) + K)) * 10000,
          ) / 10000,
      ),
    );
    expect(result.transitionMatrix).toEqual(expected);
    expect(result.transitionDataSharePct).toBe(Math.round((T / (T + K)) * 1000) / 10);

    for (const row of result.transitionMatrix) expect(row.reduce((s, v) => s + v, 0)).toBeCloseTo(1, 4);
  });

  test("a bear-ending series: the simulation STARTS from the fund's LAST observed regime (BEAR), and the thin bear regime keeps its default", () => {
    const result = simulateFundScenarioOutcomes({ navPoints: bearEndingSeries(), basePct: 12, horizons: [5], nPaths: 500 });
    expect(result.usable).toBe(true);
    expect(result.startRegime).toBe("bear");
    const byRegime = new Map(result.regimes.map((r) => [r.regime, r]));

    expect(byRegime.get("bear")).toMatchObject({ monthsObserved: 8, driftPct: -18, volPct: 22, source: "default" });

    expect(byRegime.get("base")).toMatchObject({ monthsObserved: 55, source: "fitted" });
    expect(byRegime.get("bull")).toMatchObject({ monthsObserved: 0, source: "default" });
  });

  test("the honesty notes name every fit, every default, the blend share and the start regime", () => {
    const result = simulateFundScenarioOutcomes({ navPoints: constGrowthSeries(), basePct: 12, horizons: [5], nPaths: 500 });
    const joined = result.notes.join(" ");
    expect(joined).toContain("BASE regime FITTED");
    expect(joined).toContain("BULL regime uses the INDIAN-MARKET DEFAULT");
    expect(joined).toContain("BEAR regime uses the INDIAN-MARKET DEFAULT");
    expect(joined).toContain("64.1% of the blend is this fund's own data");
    expect(joined).toContain("LAST observed regime (BASE)");
    expect(joined).toContain("deterministic");
  });
});

describe("goal honesty (a goal is never invented)", () => {
  test("no goal set → successProbPct stays null on every outcome (never a fabricated probability)", () => {
    const result = simulateFundScenarioOutcomes({ navPoints: healthySeries(), basePct: 13.5, horizons: [5], nPaths: 500 });
    expect(result.outcomes.length).toBeGreaterThan(0);
    for (const o of result.outcomes) {
      expect(o.successProbPct).toBeNull();
    }
  });

  test("a goal every path clears (₹1) → exactly 100; a goal no path reaches (₹10^15) → exactly 0", () => {
    const trivial = simulateFundScenarioOutcomes({
      navPoints: healthySeries(),
      basePct: 13.5,
      horizons: [5],
      nPaths: 500,
      goalFinalValue: 1,
    });
    for (const o of trivial.outcomes) {
      expect(o.successProbPct).toBe(100);
    }
    const unreachable = simulateFundScenarioOutcomes({
      navPoints: healthySeries(),
      basePct: 13.5,
      horizons: [5],
      nPaths: 500,
      goalFinalValue: 1e15,
    });
    for (const o of unreachable.outcomes) {
      expect(o.successProbPct).toBe(0);
    }
  });
});

describe("the pooled regime MC (Wave 4.3 — borrow strength across the cross-section when a single fund is thin)", () => {

  const PEERS: FundScenarioNavPoint[][] = [0, 1, 2, 3].map((k) =>
    monthEndSeries(48, 2021, 1, (i) => 1.012 * (1 + (WIGGLE[(i + k) % 12] ?? 0) * 0.5)),
  );

  test("a 24-month fund (too thin for its own fit) + a qualifying pool → the POOLED run, named honestly", () => {
    const result = simulateFundScenarioOutcomes({
      navPoints: monthEndSeries(24, 2024, 1, (i) => 1.011 * (1 + WIGGLE[i % 12])),
      basePct: 12,
      horizons: [5],
      nPaths: 500,
      pooledPeerNavPoints: PEERS,
    });
    expect(result.usable).toBe(true);
    expect(result.modelSource).toBe("category-pooled");

    expect(result.pooled).toEqual({ funds: 4, months: 47, firstYm: "2021-02", lastYm: "2024-12" });

    expect(result.navMonths).toBe(23);
    expect(result.navFirstKey).toBe("2024-01-31");
    expect(result.outcomes).toHaveLength(2);
    for (const o of result.outcomes) {
      expect(o.p10FinalPct).not.toBeNull();
      expect(o.p50FinalPct).not.toBeNull();
      expect(o.p90FinalPct).not.toBeNull();
      expect(o.p10FinalPct!).toBeLessThanOrEqual(o.p50FinalPct!);
      expect(o.p50FinalPct!).toBeLessThanOrEqual(o.p90FinalPct!);
    }

    const pooledNote = result.notes.find((n) => n.startsWith("POOLED regime model"));
    expect(pooledNote).toBeDefined();
    expect(pooledNote).toContain("4 same-category peer funds over 47 pooled months");
    expect(pooledNote).toContain("never dressed as this fund's own fit");
    expect(pooledNote).toContain("(2024-01-31 → 2025-12-31");
  });

  test("the start regime comes from the FUND's own history, not the pool (a bear-ending thin fund starts BEAR)", () => {

    const thinBear = monthEndSeries(24, 2024, 1, (i) => (i >= 12 ? 0.98 : 1.01));
    const result = simulateFundScenarioOutcomes({
      navPoints: thinBear,
      basePct: 12,
      horizons: [5],
      nPaths: 500,
      pooledPeerNavPoints: PEERS,
    });
    expect(result.usable).toBe(true);
    expect(result.startRegime).toBe("bear");
    const startNote = result.notes.find((n) => n.includes("LAST observed regime"));
    expect(startNote).toContain("the label comes from the fund's own 24 month-ends, not the pool");
  });

  test("a sufficient fund (≥ 37 month-ends) IGNORES the pool — its OWN fit wins, byte-identically", () => {
    const own = simulateFundScenarioOutcomes({
      navPoints: healthySeries(),
      basePct: 13.5,
      horizons: [5, 10],
      nPaths: 500,
    });
    const withPool = simulateFundScenarioOutcomes({
      navPoints: healthySeries(),
      basePct: 13.5,
      horizons: [5, 10],
      nPaths: 500,
      pooledPeerNavPoints: PEERS,
    });
    expect(withPool.modelSource).toBe("fund-own");
    expect(withPool.pooled).toBeNull();
    expect(withPool).toEqual(own);
  });

  test("fewer than 13 own month-ends → the abstention STANDS even with a qualifying pool (no honest starting regime)", () => {
    const result = simulateFundScenarioOutcomes({
      navPoints: monthEndSeries(12, 2024, 1, () => 1.01),
      basePct: 12,
      horizons: [5],
      nPaths: 500,
      pooledPeerNavPoints: PEERS,
    });
    expect(result.usable).toBe(false);
    expect(result.modelSource).toBeNull();
    expect(result.insufficientReason).toContain("even the category-pooled fallback needs 13");
  });

  test("a pool of only 2 funds does not qualify → the abstention stands (below 3 an average is one manager's luck)", () => {
    const result = simulateFundScenarioOutcomes({
      navPoints: monthEndSeries(24, 2024, 1, () => 1.01),
      basePct: 12,
      horizons: [5],
      nPaths: 500,
      pooledPeerNavPoints: PEERS.slice(0, 2),
    });
    expect(result.usable).toBe(false);
    expect(result.insufficientReason).toContain("no qualifying same-category pool was supplied");
  });

  test("a pool with fewer than 37 pooled months does not qualify → the abstention stands (the same three-year floor)", () => {
    const shortPeers = [0, 1, 2].map((k) => monthEndSeries(20, 2023, 1, (i) => 1.012 * (1 + (WIGGLE[(i + k) % 12] ?? 0) * 0.5)));
    const result = simulateFundScenarioOutcomes({
      navPoints: monthEndSeries(24, 2024, 1, () => 1.01),
      basePct: 12,
      horizons: [5],
      nPaths: 500,
      pooledPeerNavPoints: shortPeers,
    });
    expect(result.usable).toBe(false);
    expect(result.insufficientReason).toContain("no qualifying same-category pool was supplied");
  });

  test("the pooled run is deterministic — the same inputs reproduce byte-identical percentiles", () => {
    const run = (seed: number) =>
      simulateFundScenarioOutcomes({
        navPoints: monthEndSeries(24, 2024, 1, (i) => 1.011 * (1 + WIGGLE[i % 12])),
        basePct: 12,
        horizons: [5],
        nPaths: 500,
        seed,
        pooledPeerNavPoints: PEERS,
      });
    expect(run(11)).toEqual(run(11));
    expect(run(11).outcomes).not.toEqual(run(12).outcomes);
  });

  test("the pooled composite is the EQUAL-WEIGHT mean per month — a bull-only peer set fits a BULL regime from the pool", () => {

    const bullPeers = [0, 1, 2].map(() => monthEndSeries(40, 2021, 1, () => 1.025));
    const result = simulateFundScenarioOutcomes({
      navPoints: monthEndSeries(24, 2024, 1, (i) => (i >= 12 ? 1.02 : 1.01)),
      basePct: 12,
      horizons: [5],
      nPaths: 500,
      pooledPeerNavPoints: bullPeers,
    });
    expect(result.usable).toBe(true);
    expect(result.modelSource).toBe("category-pooled");
    const bull = result.regimes.find((r) => r.regime === "bull");
    expect(bull).toBeDefined();
    expect(bull!.source).toBe("fitted");
    expect(bull!.driftPct).toBeCloseTo((Math.pow(1.025, 12) - 1) * 100, 1);

    expect(bull!.volPct).toBeCloseTo(0, 6);
  });

  test("absent pooledPeerNavPoints (the pre-4.3 callers) → the plain own-history engine, byte-identical", () => {
    const legacy = simulateFundScenarioOutcomes({
      navPoints: healthySeries(),
      basePct: 13.5,
      horizons: [5],
      nPaths: 500,
    });
    const nullPool = simulateFundScenarioOutcomes({
      navPoints: healthySeries(),
      basePct: 13.5,
      horizons: [5],
      nPaths: 500,
      pooledPeerNavPoints: null,
    });
    expect(nullPool).toEqual(legacy);
    expect(nullPool.modelSource).toBe("fund-own");
  });
});
