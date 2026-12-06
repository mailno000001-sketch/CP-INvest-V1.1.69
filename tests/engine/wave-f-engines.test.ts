import { describe, expect, test } from "bun:test";
import {
  sectorRelativeScore,
  percentileRanks,
  sectorRelativeSelfTest,
  SECTOR_RELATIVE_MIN_ROWS,
} from "../../src/lib/engine/sector-relative-score";
import {
  scoreEnsemble,
  ensembleSelfTest,
  ENSEMBLE_MIN_EVIDENCE_N,
} from "../../src/lib/engine/score-ensemble";
import {
  scoreRiskOverlay,
  scoreRiskSelfTest,
  FLAG_PENALTY_PCT,
} from "../../src/lib/engine/score-risk-overlay";
import {
  compositeWeightPromotion,
  compositeWeightFit,
  COMPOSITE_MULTIPLIERS_SETTING_KEY,
  parseAppliedMultipliers,
  serializeAppliedMultipliers,
  appliedMultipliersFromPayload,
  compositeMultipliersSelfTest,
  type AppliedCompositeMultipliers,
} from "../../src/lib/engine/composite-weight-fit";
import { buildAnalytics } from "../../src/lib/engine";
import { compounder, compounderProfile } from "./fixtures";

describe("Wave F1 — sector-relative-score (pure)", () => {
  test("percentileRanks: best/worst of 5, ties share the mean, single value = 50, nulls stay null", () => {
    const p = percentileRanks([1, 2, 3, 4, 5]);
    expect(p[0]).toBe(0);
    expect(p[4]).toBe(100);
    expect(percentileRanks([5, 5, 5])[0]).toBe(50);
    expect(percentileRanks([7])[0]).toBe(50);
    expect(percentileRanks([1, null, 3])[1]).toBeNull();
  });

  test("the within-sector percentile: a mediocre-absolute bank that is its sector's best reads 100", () => {

    const mk = (sector: string, roces: number[], des: number[], pes: number[]) =>
      roces.map((roce, i) => ({
        ticker: `${sector.slice(0, 3).toUpperCase()}${i}`,
        sector,
        rocePct: roce,
        epsCagr3yPct: (roce / 12) * 8,
        ebitdaMarginPct: roce + 18,
        debtToEquity: des[i]!,
        pe: pes[i]!,
      }));
    const rows = [
      ...mk("Banks", [12, 10, 8, 9], [1.0, 1.2, 1.4, 1.1], [12, 14, 16, 13]),
      ...mk("Commodities", [30, 25, 18, 22], [0.4, 0.6, 0.8, 0.5], [8, 10, 12, 9]),
      ...mk("FMCG", [20, 18, 15, 16], [0.2, 0.3, 0.4, 0.25], [30, 32, 34, 31]),
    ];
    const r = sectorRelativeScore(rows);
    expect(r.usable).toBe(true);
    const bank0 = r.rows.find((x) => x.ticker === "BAN0")!;
    const com0 = r.rows.find((x) => x.ticker === "COM0")!;

    expect(bank0.percentiles.roce).toBe(100);
    expect(com0.percentiles.roce).toBe(100);

    expect(bank0.sectorRelativeScore).toBe(com0.sectorRelativeScore);

    expect(bank0.percentiles.balanceSheet).toBe(100);
    expect(bank0.percentiles.valuation).toBe(100);
  });

  test("thin sectors (< 3 names) pass through unranked, named", () => {
    const rows = [
      { ticker: "A", sector: "S1", rocePct: 10, epsCagr3yPct: 5, ebitdaMarginPct: 20, debtToEquity: 0.5, pe: 10 },
      { ticker: "B", sector: "S1", rocePct: 12, epsCagr3yPct: 6, ebitdaMarginPct: 22, debtToEquity: 0.4, pe: 9 },
      { ticker: "C", sector: "S1", rocePct: 14, epsCagr3yPct: 7, ebitdaMarginPct: 24, debtToEquity: 0.3, pe: 8 },
      { ticker: "D", sector: "S1", rocePct: 11, epsCagr3yPct: 5.5, ebitdaMarginPct: 21, debtToEquity: 0.45, pe: 9.5 },
      { ticker: "E", sector: "S2", rocePct: 20, epsCagr3yPct: 9, ebitdaMarginPct: 25, debtToEquity: 0.5, pe: 11 },
      { ticker: "F", sector: "S2", rocePct: 22, epsCagr3yPct: 10, ebitdaMarginPct: 26, debtToEquity: 0.4, pe: 10 },
      { ticker: "G", sector: "S2", rocePct: 24, epsCagr3yPct: 11, ebitdaMarginPct: 27, debtToEquity: 0.3, pe: 9 },
      { ticker: "H", sector: "S2", rocePct: 21, epsCagr3yPct: 9.5, ebitdaMarginPct: 25.5, debtToEquity: 0.45, pe: 10.5 },
      { ticker: "I", sector: "S3", rocePct: 30, epsCagr3yPct: 12, ebitdaMarginPct: 28, debtToEquity: 0.2, pe: 8 },
      { ticker: "J", sector: "S3", rocePct: 32, epsCagr3yPct: 13, ebitdaMarginPct: 29, debtToEquity: 0.25, pe: 8.5 },
      { ticker: "K", sector: "S3", rocePct: 34, epsCagr3yPct: 14, ebitdaMarginPct: 30, debtToEquity: 0.3, pe: 9 },
      { ticker: "L1", sector: "Lonely", rocePct: 50, epsCagr3yPct: 50, ebitdaMarginPct: 50, debtToEquity: 0.1, pe: 5 },
    ];
    const r = sectorRelativeScore(rows);
    const lonely = r.rows.find((x) => x.ticker === "L1")!;
    expect(lonely.status).toBe("sector-too-thin");
    expect(lonely.sectorRelativeScore).toBeNull();
    expect(r.rowsThinSector).toBe(1);
    expect(r.note).toContain("passed through unranked");
  });

  test("below the 10-row floor the reading abstains honestly", () => {
    const r = sectorRelativeScore([
      { ticker: "A", sector: "S", rocePct: 1, epsCagr3yPct: 1, ebitdaMarginPct: 1, debtToEquity: 1, pe: 1 },
      { ticker: "B", sector: "S", rocePct: 2, epsCagr3yPct: 2, ebitdaMarginPct: 2, debtToEquity: 1, pe: 1 },
    ]);
    expect(r.usable).toBe(false);
    expect(r.note).toContain(String(SECTOR_RELATIVE_MIN_ROWS));
  });

  test("null pillar inputs abstain per leg with renormalization (never guessed)", () => {
    const rows = [
      { ticker: "A", sector: "S", rocePct: 40, epsCagr3yPct: null, ebitdaMarginPct: 40, debtToEquity: 0.2, pe: 6 },
      { ticker: "B", sector: "S", rocePct: 30, epsCagr3yPct: 10, ebitdaMarginPct: 30, debtToEquity: 0.4, pe: 8 },
      { ticker: "C", sector: "S", rocePct: 20, epsCagr3yPct: 5, ebitdaMarginPct: 20, debtToEquity: 0.6, pe: 10 },
      { ticker: "D", sector: "S", rocePct: 25, epsCagr3yPct: 7, ebitdaMarginPct: 25, debtToEquity: 0.5, pe: 9 },
      { ticker: "E", sector: "S", rocePct: 35, epsCagr3yPct: 12, ebitdaMarginPct: 35, debtToEquity: 0.3, pe: 7 },
      { ticker: "F", sector: "T", rocePct: 15, epsCagr3yPct: 4, ebitdaMarginPct: 15, debtToEquity: 0.7, pe: 12 },
      { ticker: "G", sector: "T", rocePct: 18, epsCagr3yPct: 6, ebitdaMarginPct: 18, debtToEquity: 0.55, pe: 11 },
      { ticker: "H", sector: "T", rocePct: 12, epsCagr3yPct: 3, ebitdaMarginPct: 12, debtToEquity: 0.8, pe: 13 },
      { ticker: "I", sector: "T", rocePct: 14, epsCagr3yPct: 4.5, ebitdaMarginPct: 14, debtToEquity: 0.75, pe: 12.5 },
      { ticker: "J", sector: "T", rocePct: 16, epsCagr3yPct: 5, ebitdaMarginPct: 16, debtToEquity: 0.65, pe: 11.5 },
    ];
    const r = sectorRelativeScore(rows);
    const a = r.rows.find((x) => x.ticker === "A")!;
    expect(a.percentiles.growth).toBeNull();

    expect(a.sectorRelativeScore).not.toBeNull();
    expect(r.pillarsAbstained).toBe(1);
  });

  test("the engine's self-check passes", () => {
    const st = sectorRelativeSelfTest();
    expect(st.allPass).toBe(true);
  });
});

describe("Wave F2 — score-ensemble (pure)", () => {
  test("earned weights follow the measured ICs; a negative-IC member is weighted OUT and named", () => {
    const r = scoreEnsemble({
      rows: [
        { ticker: "A", scores: { ii: 80, bq: 60, compounder: 70 } },
        { ticker: "B", scores: { ii: 40, bq: 90, compounder: 55 } },
      ],
      evidence: [
        { member: "ii", ic: 0.4, n: 200 },
        { member: "bq", ic: -0.2, n: 200 },
        { member: "compounder", ic: 0.2, n: 100 },
      ],
    });
    const ii = r.weights.find((w) => w.member === "ii")!;
    const bq = r.weights.find((w) => w.member === "bq")!;
    expect(ii.status).toBe("earned");
    expect(ii.rawWeight).toBe(1.5);
    expect(bq.weight).toBe(0);
    expect(bq.status).toBe("zero-negative-ic");
    expect(bq.note).toContain("backwards");

    const a = r.rows[0]!;
    expect(a.carried.map((c) => c.member)).toEqual(["ii", "compounder"]);
  });

  test("the equal-weights floor fires below the 30-row total evidence floor", () => {
    const r = scoreEnsemble({
      rows: [{ ticker: "A", scores: { ii: 50 } }],
      evidence: [{ member: "ii", ic: 0.9, n: ENSEMBLE_MIN_EVIDENCE_N - 1 }],
    });
    expect(r.equalWeightFloor).toBe(true);
    expect(r.note).toContain("equal-weights floor");
  });

  test("a row carrying no member at all reads null (never fabricated)", () => {
    const r = scoreEnsemble({
      rows: [{ ticker: "X", scores: { momentum: null } }],
      evidence: [{ member: "ii", ic: 0.3, n: 100 }],
    });
    expect(r.rows[0]!.ensembleScore).toBeNull();
  });

  test("weights normalize to 1 across the carrying members (4dp rounding tolerance)", () => {
    const r = scoreEnsemble({
      rows: [],
      evidence: [
        { member: "ii", ic: 0.3, n: 100 },
        { member: "bq", ic: 0.3, n: 100 },
        { member: "compounder", ic: 0.3, n: 100 },
      ],
    });
    const sum = r.weights.filter((w) => w.weight > 0).reduce((s, w) => s + w.weight, 0);
    expect(sum).toBeCloseTo(1, 3);
  });

  test("the engine's self-check passes", () => {
    const st = ensembleSelfTest();
    expect(st.allPass).toBe(true);
  });
});

describe("Wave F4 — score-risk-overlay (pure)", () => {
  test("the clean largecap keeps its headline; the risky smallcap loses the disclosed 3 × 5", () => {
    const r = scoreRiskOverlay({
      rows: [
        { ticker: "CLEAN", sector: "FMCG", marketCapCr: 200_000, volPct: 18, beta: 0.8, headlineScore: 80 },
        { ticker: "RISKY", sector: "Banks", marketCapCr: 4_000, volPct: 60, beta: 1.8, headlineScore: 80 },
      ],
      sectorShares: {
        listSectorCounts: { Banks: 10, FMCG: 2 },
        universeSectorCounts: { Banks: 50, FMCG: 150 },
      },
    });
    const clean = r.rows[0]!;
    const risky = r.rows[1]!;
    expect(clean.flags).toHaveLength(0);
    expect(clean.overlayScore).toBe(80);
    expect(clean.sizeTier).toBe("LARGE");
    expect(risky.flags).toHaveLength(3);
    expect(risky.overlayScore).toBe(80 - 3 * FLAG_PENALTY_PCT);
    expect(risky.sizeTier).toBe("SMALL");
    expect(r.note).toContain("disclosed arithmetic");
  });

  test("the overlay never compounds below 0 and null headline stays null", () => {
    const r = scoreRiskOverlay({
      rows: [
        { ticker: "LOW", sector: "Banks", marketCapCr: 4_000, volPct: 60, beta: 1.8, headlineScore: 10 },
        { ticker: "NOSCORE", sector: "Banks", marketCapCr: 4_000, volPct: 60, beta: 1.8, headlineScore: null },
      ],
      sectorShares: { listSectorCounts: { Banks: 4 }, universeSectorCounts: { Banks: 100 } },
    });
    expect(r.rows[0]!.overlayScore).toBe(0);
    expect(r.rows[1]!.overlayScore).toBeNull();
  });

  test("missing inputs abstain per leg, counted and named", () => {
    const r = scoreRiskOverlay({
      rows: [{ ticker: "X", sector: null, marketCapCr: null, volPct: null, beta: null, headlineScore: 50 }],
    });
    expect(r.rows[0]!.flags).toHaveLength(0);
    expect(r.rows[0]!.sizeTier).toBe("UNKNOWN");
    expect(r.legsAbstained.volatility).toBe(1);
    expect(r.legsAbstained.beta).toBe(1);
    expect(r.legsAbstained.crowding).toBe(1);
    expect(r.legsAbstained.size).toBe(1);
  });

  test("the engine's self-check passes", () => {
    const st = scoreRiskSelfTest();
    expect(st.allPass).toBe(true);
  });
});

const mkRows = (n: number, iiPred: number) =>
  Array.from({ length: n }, (_, i) => {
    const ret = (i / Math.max(1, n - 1)) * 40 - 20;
    const noise = ((i * 37) % 11) - 5;
    return {
      ii: 50 + iiPred * (ret / 2) + noise,
      quality: 50 + noise,
      compounder: 50 - (iiPred * ret) / 8,
      ltis: 50,
      realizedForwardPct: ret,
    };
  });

describe("Wave F3 — the composite weight-fit PROMOTION GATE (pure)", () => {

  test("HOLD below the 30-row floor (the gate refuses to judge a thin cross-section)", () => {
    const p = compositeWeightPromotion({ rows: mkRows(20, 1) });
    expect(p.verdict).toBe("HOLD");
    expect(p.note).toContain("refuses to judge");
  });

  test("when every multiplier is 1.000 (no FDR survivor), the challenger IS the champion → HOLD", () => {

    const rows = mkRows(120, 0.05);
    const fit = compositeWeightFit({ rows });
    expect(fit.usable).toBe(true);
    const p = compositeWeightPromotion({ rows });
    expect(p.verdict).toBe("HOLD");
    expect(p.payload).toBeNull();
  });

  test("a strong winning re-weighting can PROMOTE, with the payload as a PROPOSAL (never applied)", () => {

    const rows = mkRows(150, 1);
    const p = compositeWeightPromotion({ rows });
    if (p.verdict === "PROMOTE") {
      expect(p.payload).not.toBeNull();
      expect(p.payload!.multipliers.length).toBe(4);
      expect(p.note).toContain("application stays the owner's explicit order");

      const ii = p.payload!.multipliers.find((m) => m.component === "II")!;
      expect(ii.multiplier).toBeGreaterThan(1);
    } else {

      expect(p.note).toBeTruthy();
      expect(p.payload).toBeNull();
    }
  });
});

describe("Wave K1 — the APPLY bridge: the pure store helpers (parse/serialize/payload)", () => {
  const payload: AppliedCompositeMultipliers = {
    ii: 1.2,
    quality: 0.9,
    compounder: 1,
    ltis: 0.75,
    appliedAtKey: "2026-10-28",
    reason: "owner applied from the methodology panel",
  };

  test("the setting key pins ONE store, ONE writer (the apply bridge)", () => {
    expect(COMPOSITE_MULTIPLIERS_SETTING_KEY).toBe("scoring-composite-multipliers");
  });

  test("serialize → parse round-trips the exact payload; the serialization is deterministic", () => {
    const s1 = serializeAppliedMultipliers(payload);
    const s2 = serializeAppliedMultipliers(payload);
    expect(s1).toBe(s2);
    const back = parseAppliedMultipliers(s1);
    expect(back).not.toBeNull();
    expect(JSON.stringify(back)).toBe(JSON.stringify(payload));
  });

  test("parse refuses EVERYTHING malformed: null/empty/not-JSON/wrong-shape/out-of-band/non-finite (hand-enumerated)", () => {

    expect(parseAppliedMultipliers(null)).toBeNull();
    expect(parseAppliedMultipliers("")).toBeNull();
    expect(parseAppliedMultipliers("not json")).toBeNull();
    expect(parseAppliedMultipliers("null")).toBeNull();
    expect(parseAppliedMultipliers("[]")).toBeNull();
    expect(parseAppliedMultipliers("{}")).toBeNull();

    expect(parseAppliedMultipliers('{"ii":1,"quality":1,"compounder":1,"ltis":1}')).toBeNull();

    expect(parseAppliedMultipliers('{"ii":1,"quality":1,"compounder":1,"ltis":1,"appliedAtKey":"","reason":"x"}')).toBeNull();

    expect(parseAppliedMultipliers('{"ii":1,"quality":1,"compounder":1,"ltis":1,"appliedAtKey":"2026-10-28"}')).toBeNull();

    expect(parseAppliedMultipliers('{"ii":"1.2","quality":1,"compounder":1,"ltis":1,"appliedAtKey":"2026-10-28","reason":"x"}')).toBeNull();

    expect(parseAppliedMultipliers('{"ii":0.4,"quality":1,"compounder":1,"ltis":1,"appliedAtKey":"2026-10-28","reason":"x"}')).toBeNull();
    expect(parseAppliedMultipliers('{"ii":1,"quality":1.6,"compounder":1,"ltis":1,"appliedAtKey":"2026-10-28","reason":"x"}')).toBeNull();

    expect(parseAppliedMultipliers('{"ii":0.5,"quality":1.5,"compounder":1,"ltis":1,"appliedAtKey":"2026-10-28","reason":"x"}')).not.toBeNull();

    expect(parseAppliedMultipliers('{"ii":1,"quality":1,"compounder":1,"ltis":1e400,"appliedAtKey":"2026-10-28","reason":"x"}')).toBeNull();
  });

  test("appliedMultipliersFromPayload: the promotion payload (II/BQ/Compounder/LTS) reduces to the fit's own row keys", () => {
    const reduced = appliedMultipliersFromPayload(
      [
        { component: "II", multiplier: 1.2 },
        { component: "BQ", multiplier: 0.9 },
        { component: "Compounder", multiplier: 1 },
        { component: "LTS", multiplier: 0.75 },
      ],
      "2026-10-28",
      "test",
    );
    expect(reduced).not.toBeNull();

    expect(reduced).toEqual({ ii: 1.2, quality: 0.9, compounder: 1, ltis: 0.75, appliedAtKey: "2026-10-28", reason: "test" });

    expect(
      appliedMultipliersFromPayload(
        [
          { component: "II", multiplier: 1.2 },
          { component: "BQ", multiplier: 0.9 },
          { component: "Compounder", multiplier: 1 },
        ],
        "2026-10-28",
        "test",
      ),
    ).toBeNull();

    expect(
      appliedMultipliersFromPayload(
        [
          { component: "II", multiplier: 2 },
          { component: "BQ", multiplier: 0.9 },
          { component: "Compounder", multiplier: 1 },
          { component: "LTS", multiplier: 0.75 },
        ],
        "2026-10-28",
        "test",
      ),
    ).toBeNull();

    expect(appliedMultipliersFromPayload({ II: 1.2 }, "2026-10-28", "test")).toBeNull();
    expect(
      appliedMultipliersFromPayload(
        [
          { component: "II", multiplier: 1.2 },
          { component: "BQ", multiplier: 0.9 },
          { component: "Compounder", multiplier: 1 },
          { component: "LTS", multiplier: 0.75 },
          { component: "FOO", multiplier: 1 },
        ],
        "2026-10-28",
        "test",
      ),
    ).toBeNull();
  });

  test("the engine's self-check passes (the formula-audit convention)", () => {
    const st = compositeMultipliersSelfTest();
    expect(st.allPass).toBe(true);
    expect(st.passed).toBe(6);
    expect(st.failed).toBe(0);
  });
});

describe("Wave K1 — the apply-then-serve threading (buildAnalytics, pure)", () => {
  const bundle = { profile: compounderProfile(), financials: compounder() };
  const sectorCtx = { peers: [] };

  test("byte-identity when the store is absent: no opts vs { appliedCompositeMultipliers: null } are deep-equal", () => {

    const a = buildAnalytics(bundle, sectorCtx, {});
    const b = buildAnalytics(bundle, sectorCtx, { appliedCompositeMultipliers: null });
    expect(JSON.stringify(b)).toBe(JSON.stringify(a));
    expect(a.compositeRead).toBeDefined();
    expect(a.compositeRead!.note).not.toContain("multipliers applied");

    expect(JSON.stringify(buildAnalytics(bundle, sectorCtx, {}))).toBe(JSON.stringify(a));
  });

  test("APPLIED multipliers multiply the member scores before the precision combine (hand-derived from the same read's weights)", () => {
    const base = buildAnalytics(bundle, sectorCtx, {});
    const applied: AppliedCompositeMultipliers = {
      ii: 1.2,
      quality: 0.9,
      compounder: 1,
      ltis: 1.1,
      appliedAtKey: "2026-10-28",
      reason: "test vector",
    };
    const served = buildAnalytics(bundle, sectorCtx, { appliedCompositeMultipliers: applied });
    expect(served.compositeRead).toBeDefined();

    const multByLabel: Record<string, number> = {
      "Defensive Strength": applied.ii,
      "Business Quality": applied.quality,
      "Compounder": applied.compounder,
      "Long-Term score": applied.ltis,
    };
    const expectedRaw = base.compositeRead!.weights.reduce(
      (s, w) => s + w.weight * w.score * (multByLabel[w.label] ?? 1),
      0,
    );
    expect(served.compositeRead!.combined).toBe(Math.round(expectedRaw * 10) / 10);

    expect(served.compositeRead!.weights.map((w) => w.label)).toEqual(base.compositeRead!.weights.map((w) => w.label));
    served.compositeRead!.weights.forEach((w, i) => {
      expect(w.weight).toBe(base.compositeRead!.weights[i]!.weight);
      expect(w.halfWidth).toBe(base.compositeRead!.weights[i]!.halfWidth);

      expect(w.score).toBeCloseTo(base.compositeRead!.weights[i]!.score * (multByLabel[w.label] ?? 1), 9);
    });

    expect(served.compositeRead!.note).toContain("composite multipliers applied (Wave K1, owner order");
    expect(served.compositeRead!.note).toContain("applied at 2026-10-28");
    expect(served.compositeRead!.note).toContain("II ×1.200, BQ ×0.900, CMPD ×1.000, LTS ×1.100");
  });

  test("the apply bridge is a BUTTON, never automatic — the engine only ever PROPOSES (the C8 rule, pinned)", () => {

    const rows = mkRows(150, 1);
    const p = compositeWeightPromotion({ rows });
    if (p.verdict === "PROMOTE") {
      expect(p.note).toContain("application stays the owner's explicit order");
    }
    const plain = buildAnalytics(bundle, sectorCtx, {});
    expect(plain.compositeRead!.note).not.toContain("multipliers applied");
    expect(plain.compositeRead!.note).not.toContain("Wave K1, owner order");
  });
});
