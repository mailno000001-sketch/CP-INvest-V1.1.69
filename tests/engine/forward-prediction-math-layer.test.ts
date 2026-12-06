import { describe, expect, test } from "bun:test";
import { predictForward, type ForwardPredictionInput } from "@/lib/engine/forward-prediction";
import { computeLearnedWeights, type LearningFactorRow } from "@/lib/engine/self-learning-weights";

function baseInput(): ForwardPredictionInput {
  return {
    ticker: "TEST",
    name: "Test Co",
    price: 100,
    earningsCagrPct: 15,
    revenueCagrPct: 12,
    rocePct: 22,
    pe: 20,
    sectorMedianPe: 26,
    iiScore: 68,
    qualityScore: 64,
    orderMomentumPct: 4,
    orderWins12m: 6,
    scoreTrendPct: 5,
    technicalMomentumPct: 3,
    momentumScore: 70,
    regimeTiltPct: 2,
    consensusForwardGrowthPct: 18,
    liquidityTier: "large",
    earningsVolatilityPct: 12,
    niftyRealizedVolPct: 14,
  };
}

describe("forward-prediction math layer — the byte-compat boundary", () => {
  test("every new input ABSENT → byte-identical with the v1.9.3 engine", () => {
    const a = predictForward(baseInput());
    const b = predictForward({ ...baseInput() });
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));

    expect((a as unknown as Record<string, unknown>).monteCarlo).toBeUndefined();

    const valRow = a.factorContributions.find((r) => r.factor.includes("P/E vs sector"));
    expect(valRow?.contributionPct).toBe(12);
  });

  test("junk math inputs (NaN / ±Infinity) are dropped, never propagated", () => {
    const junk = predictForward({
      ...baseInput(),
      garchVolPct: Number.NaN,
      hurstExponent: Number.POSITIVE_INFINITY,
      ouHalfLifeYears: Number.NaN,
      markovRegimeExpectedTiltPct: Number.NEGATIVE_INFINITY,
      kalmanConsensusGrowthPct: Number.NaN,
      monteCarloEnabled: true,
    });
    const clean = predictForward(baseInput());

    expect(junk.fundamentalsRatePct).toBe(clean.fundamentalsRatePct);
    expect(junk.months[11].basePct).toBe(clean.months[11].basePct);
  });
});

describe("forward-prediction math layer — the Kalman consensus anchor", () => {
  test("kalmanConsensusGrowthPct present → the Y1 leg of the anchor uses it (labelled)", () => {

    const withKalman = predictForward({ ...baseInput(), kalmanConsensusGrowthPct: 12 });
    const without = predictForward(baseInput());
    expect(withKalman.fundamentalsRatePct).not.toBe(without.fundamentalsRatePct);
    expect(
      withKalman.assumptions.some((s) => s.startsWith("KALMAN-SMOOTHED CONSENSUS") && s.includes("12") && s.includes("18")),
    ).toBe(true);

    expect(withKalman.fundamentalsRatePct).toBeCloseTo(13.08, 6);
  });

  test("the Y2 averaging still applies ON TOP of the smoothed Y1", () => {

    const withBoth = predictForward({
      ...baseInput(),
      kalmanConsensusGrowthPct: 12,
      consensusGrowthY2Pct: 20,
    });

    expect(withBoth.fundamentalsRatePct).toBeCloseTo(14.68, 6);
  });
});

describe("forward-prediction math layer — the OU reversion speed", () => {
  test("ouHalfLifeYears = 1 reproduces the legacy 0.5 EXACTLY (the special case)", () => {
    const legacy = predictForward(baseInput());
    const hl1 = predictForward({ ...baseInput(), ouHalfLifeYears: 1 });
    const valLegacy = legacy.factorContributions.find((r) => r.factor.includes("P/E vs sector"))?.contributionPct;
    const valHl1 = hl1.factorContributions.find((r) => r.factor.includes("P/E vs sector"))?.contributionPct;
    expect(valHl1).toBe(valLegacy);
  });

  test("a SLOW reverter (HL 3y) prices less gap-closing — the term shrinks by 1 − 2^(−1/3)", () => {

    const slow = predictForward({ ...baseInput(), ouHalfLifeYears: 3 });
    const valRow = slow.factorContributions.find((r) => r.factor.includes("P/E vs sector"));
    expect(valRow?.contributionPct).toBeCloseTo(30 * (1 - Math.pow(2, -1 / 3)), 6);
    expect(slow.assumptions.some((s) => s.includes("OU reversion speed") && s.includes("half-life 3y"))).toBe(true);
  });

  test("a FAST reverter (HL 0.5y) prices MORE gap-closing (fraction 0.75)", () => {

    const fast = predictForward({ ...baseInput(), ouHalfLifeYears: 0.5 });
    const valRow = fast.factorContributions.find((r) => r.factor.includes("P/E vs sector"));
    expect(valRow?.contributionPct).toBe(12);
  });
});

describe("forward-prediction math layer — the GARCH band multiplier", () => {
  test("a calm forecast (garch 20) never widens — ×1.0, byte-identical bands", () => {
    const calm = predictForward({ ...baseInput(), garchVolPct: 20 });
    const plain = predictForward(baseInput());
    expect(calm.bandComposition?.finalHalfWidthPct).toBe(plain.bandComposition?.finalHalfWidthPct);
  });

  test("a hot forecast (garch 45) widens the final width ×(1 + 15/50) = 1.3", () => {
    const hot = predictForward({ ...baseInput(), garchVolPct: 45 });
    const plain = predictForward(baseInput());
    const plainW = plain.bandComposition?.finalHalfWidthPct ?? 0;
    const hotW = hot.bandComposition?.finalHalfWidthPct ?? 0;
    expect(hotW).toBeCloseTo(Math.round(plainW * 1.3 * 10) / 10, 9);

    const row = hot.bandComposition?.multipliers.find((m) => m.reason.startsWith("GARCH(1,1)"));
    expect(row?.factor).toBeCloseTo(1.3, 9);
    expect(hot.assumptions.some((s) => s.startsWith("GARCH VOLATILITY FORECAST"))).toBe(true);
  });

  test("the GARCH cap: garch 70 → ×1.4, never more", () => {
    const very = predictForward({ ...baseInput(), garchVolPct: 70 });
    const row = very.bandComposition?.multipliers.find((m) => m.reason.startsWith("GARCH(1,1)"));
    expect(row?.factor).toBeCloseTo(1.4, 9);
  });
});

describe("forward-prediction math layer — the Hurst momentum damping", () => {
  test("H = 0.4 (MEAN-REVERTING) damps the momentum + technical terms ×0.75 (the rows carry the full annual tilt)", () => {
    const damped = predictForward({ ...baseInput(), hurstExponent: 0.4 });

    const momRow = damped.factorContributions.find((r) => r.factor.startsWith("Momentum"));
    expect(momRow?.contributionPct).toBeCloseTo(1.6 * 0.75, 9);

    const techRow = damped.factorContributions.find((r) => r.factor.toLowerCase().includes("technical"));
    expect(techRow?.contributionPct).toBeCloseTo(3 * 0.75, 9);
    expect(damped.assumptions.some((s) => s.includes("HURST PERSISTENCE") && s.includes("H = 0.4"))).toBe(true);

    const plain = predictForward(baseInput());
    const momPlain = plain.factorContributions.find((r) => r.factor.startsWith("Momentum"));
    expect(momPlain?.contributionPct).toBeCloseTo(1.6, 9);
    expect((momRow?.contributionPct ?? 0) / (momPlain?.contributionPct ?? 1)).toBeCloseTo(0.75, 9);
  });

  test("H = 0.6 (trending) changes NOTHING — penalty-first, never a boost", () => {
    const trending = predictForward({ ...baseInput(), hurstExponent: 0.6 });
    const plain = predictForward(baseInput());
    expect(trending.fundamentalsRatePct).toBe(plain.fundamentalsRatePct);
    expect(trending.months[11].basePct).toBe(plain.months[11].basePct);
    expect(trending.assumptions.some((s) => s.includes("HURST PERSISTENCE"))).toBe(false);
  });
});

describe("forward-prediction math layer — the Markov expected regime tilt", () => {
  test("the expected tilt replaces the raw today-tilt inside the same ±3 clamp", () => {

    const markov = predictForward({ ...baseInput(), markovRegimeExpectedTiltPct: 1.2 });
    const regRow = markov.factorContributions.find((r) => r.factor.toLowerCase().includes("regime"));
    expect(regRow?.contributionPct).toBeCloseTo(1.2, 9);
    expect(markov.assumptions.some((s) => s.includes("MARKOV REGIME") && s.includes("today's tilt +2%/yr") && s.includes("1.2%/yr expected"))).toBe(true);
  });

  test("the raw tilt stands when the markov input is absent", () => {
    const plain = predictForward(baseInput());
    const regRow = plain.factorContributions.find((r) => r.factor.toLowerCase().includes("regime"));
    expect(regRow?.contributionPct).toBe(2);
  });
});

describe("forward-prediction math layer — the Monte Carlo block", () => {
  test("monteCarloEnabled → the distribution block with deterministic per-ticker paths", () => {
    const a = predictForward({ ...baseInput(), monteCarloEnabled: true });
    const b = predictForward({ ...baseInput(), monteCarloEnabled: true });
    expect(a.monteCarlo).toBeDefined();
    expect(b.monteCarlo).toBeDefined();
    expect(JSON.stringify(a.monteCarlo)).toBe(JSON.stringify(b.monteCarlo));

    const mc = a.monteCarlo!;
    expect(mc.p10Pct).toBeLessThan(mc.p25Pct);
    expect(mc.p25Pct).toBeLessThan(mc.p50Pct);
    expect(mc.p50Pct).toBeLessThan(mc.p75Pct);
    expect(mc.p75Pct).toBeLessThan(mc.p90Pct);
    expect(mc.paths).toBe(10000);
    expect(mc.volSource).toBe("band-half-width");
    expect(mc.pLoss).toBeGreaterThan(0);
    expect(mc.pLoss).toBeLessThan(1);
    expect(a.assumptions.some((s) => s.startsWith("MONTE CARLO DISTRIBUTION"))).toBe(true);
  });

  test("a DIFFERENT ticker → a different seed → different (but still valid) paths", () => {
    const x = predictForward({ ...baseInput(), ticker: "XXXX", monteCarloEnabled: true });
    const y = predictForward({ ...baseInput(), ticker: "YYYY", monteCarloEnabled: true });
    expect(x.monteCarlo?.seed).not.toBe(y.monteCarlo?.seed);
    expect(x.monteCarlo?.p50Pct).not.toBe(y.monteCarlo?.p50Pct);
  });

  test("the garch vol drives the MC when present (volSource garch11)", () => {
    const g = predictForward({ ...baseInput(), garchVolPct: 30, monteCarloEnabled: true });
    expect(g.monteCarlo?.volSource).toBe("garch11");
    expect(g.monteCarlo?.volPct).toBe(30);
  });
});

describe("self-learning-weights — the FDR gate (the multiple-testing discipline)", () => {
  const NOW = Date.parse("2026-10-13T00:00:00.000Z");
  const REAL = "Momentum — 12-1 + relative strength + 52w-high + volume";
  const NOISE = "Insiders — promoter net buying";

  function rows(factor: string, n: number, agree: number, realizedPct = 6): LearningFactorRow[] {
    return Array.from({ length: n }, (_, i) => ({
      factor,
      contributionPct: i < agree ? 4 : -4,
      realizedPct,
      snapshotKey: `S${i}`,
    }));
  }

  test("a REAL factor (30/40 = 75% agreement, p ≈ 0.0027) survives BH and moves", () => {
    const { changes, next } = computeLearnedWeights(null, rows(REAL, 40, 30), NOW);
    const c = changes.find((x) => x.factor === REAL)!;
    expect(c.fdrBlocked ?? false).toBe(false);

    expect(next.weights[REAL]).toBeCloseTo(1.25, 9);
  });

  test("a NOISE factor (22/40 = 55%, p ≈ 0.63) is BLOCKED — the weight does not move", () => {
    const { changes, next } = computeLearnedWeights(null, rows(NOISE, 40, 22), NOW);
    const c = changes.find((x) => x.factor === NOISE)!;
    expect(c.fdrBlocked).toBe(true);
    expect(next.weights[NOISE]).toBe(1);

    const summary = computeLearnedWeights(null, rows(NOISE, 40, 22), NOW).summary;
    expect(summary).toContain("FDR gate");
  });

  test("the family discipline: REAL + NOISE together → the real one moves, the noise one blocks", () => {
    const { changes, next } = computeLearnedWeights(null, [...rows(REAL, 40, 30), ...rows(NOISE, 40, 22)], NOW);
    expect(changes.find((x) => x.factor === REAL)?.fdrBlocked ?? false).toBe(false);
    expect(changes.find((x) => x.factor === NOISE)?.fdrBlocked).toBe(true);
    expect(next.weights[REAL]).toBeCloseTo(1.25, 9);
    expect(next.weights[NOISE]).toBe(1);
  });

  test("n < 30 keeps the legacy regime — the FDR gate never engages (existing pins untouched)", () => {

    const { next, changes } = computeLearnedWeights(null, rows(REAL, 10, 8), NOW);
    expect(next.weights[REAL]).toBeCloseTo(1.3, 9);
    expect(changes.find((x) => x.factor === REAL)?.fdrBlocked ?? false).toBe(false);
  });
});
