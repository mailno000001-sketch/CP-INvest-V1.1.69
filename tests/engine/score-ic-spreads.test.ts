import { describe, expect, test } from "bun:test";
import {
  IC_TERM_STRUCTURE_DEAD_BAND,
  icTermStructure,
  MASTER_EVIDENCE_SETTING_KEY,
  MASTER_RULE_ID_BY_COLUMN,
  computeScoreEvidence,
  deriveMasterEvidenceStore,
  SCORE_EVIDENCE_MIN_ROWS,
  SCORE_EVIDENCE_SURVIVORSHIP_CAVEAT,
  type MasterEvidenceStudyColumn,
  type ScoreEvidenceResult,
  type ScoreEvidenceRow,
} from "../../src/lib/engine/score-ic-spreads";

const row = (ticker: string, score: number | null, fwd: number | null): ScoreEvidenceRow => ({
  ticker,
  dateKey: "2026-01-10",
  score,
  forwardReturnPct: fwd,
});

describe("computeScoreEvidence — the honesty floor", () => {
  test("SCORE_EVIDENCE_MIN_ROWS is 8 (a correlation from seven points is a story)", () => {
    expect(SCORE_EVIDENCE_MIN_ROWS).toBe(8);
  });

  test("fewer than 8 usable rows → null; unusable rows (null score / null return) never count", () => {
    expect(computeScoreEvidence([])).toBeNull();
    expect(computeScoreEvidence(undefined as never)).toBeNull();
    expect(computeScoreEvidence(Array.from({ length: 7 }, (_, i) => row(`T${i}`, i, i)))).toBeNull();

    expect(
      computeScoreEvidence([
        ...Array.from({ length: 7 }, (_, i) => row(`T${i}`, i, i)),
        row("J1", null, 5),
        row("J2", 5, null),
        row("J3", Number.NaN, 5),
      ]),
    ).toBeNull();
  });

  test("8 usable + junk → n = 8 (the junk never inflates the sample)", () => {
    const r = computeScoreEvidence([
      ...Array.from({ length: 8 }, (_, i) => row(`T${i}`, i + 1, i)),
      row("J1", null, 50),
      row("J2", 99, null),
    ])!;
    expect(r.n).toBe(8);
  });
});

describe("computeScoreEvidence — the monotone fixture (hand-computed)", () => {
  const MONOTONE = Array.from({ length: 8 }, (_, i) => row(`T${i}`, i + 1, 10 + 2 * i));

  test("a perfect ranking: rank IC exactly +1.000, top/bottom decile medians 24/10, spread 14, win rate 1.0", () => {
    const r = computeScoreEvidence(MONOTONE)!;
    expect(r.n).toBe(8);
    expect(r.rankIc).toBe(1);
    expect(r.topDecileMedianPct).toBe(24);
    expect(r.bottomDecileMedianPct).toBe(10);
    expect(r.decileSpreadPct).toBe(14);

    expect(r.topVsBottomWinRate).toBe(1);
    expect(r.note).toContain("rank IC 1.000");
    expect(r.note).toContain("top-beats-bottom 100% of pairs");
    expect(r.note).toContain("higher scores tended to be followed by higher forward returns");
  });

  test("a perfectly WRONG ranking: rank IC exactly −1.000, spread −14, win rate 0.0, the note says the ranking points the wrong way", () => {
    const r = computeScoreEvidence(MONOTONE.map((x, i) => ({ ...x, forwardReturnPct: 24 - 2 * i })))!;
    expect(r.rankIc).toBe(-1);
    expect(r.decileSpreadPct).toBe(-14);

    expect(r.topVsBottomWinRate).toBe(0);
    expect(r.note).toContain("rank IC -1.000");
    expect(r.note).toContain("the ranking points the wrong way");
  });

  test("a constant score series carries no correlation — IC 0 (never a division by zero)", () => {
    const r = computeScoreEvidence(Array.from({ length: 8 }, (_, i) => row(`T${i}`, 50, i)))!;
    expect(r.rankIc).toBe(0);
    expect(r.note).toContain("no clear ranking power");
  });
});

describe("computeScoreEvidence — ties use AVERAGE ranks (hand-computed)", () => {
  test("four 5s and four 10s vs returns 1..8 → Spearman = 32/√(32×42) = 0.873", () => {
    const rows: ScoreEvidenceRow[] = [
      row("A", 5, 1), row("B", 5, 2), row("C", 5, 3), row("D", 5, 4),
      row("E", 10, 5), row("F", 10, 6), row("G", 10, 7), row("H", 10, 8),
    ];
    const r = computeScoreEvidence(rows)!;
    expect(r.rankIc).toBeCloseTo(0.872873, 3);
    expect(r.rankIc).toBe(0.873);
  });
});

describe("computeScoreEvidence — decile buckets & determinism", () => {
  test("n = 20 → k = 2 at each end; medians average the two rows (spread hand-computed); a perfect ramp wins all 4 pairs", () => {

    const rows = Array.from({ length: 20 }, (_, i) => row(`T${i}`, i + 1, (i + 1) * 2));
    const r = computeScoreEvidence(rows)!;
    expect(r.bottomDecileMedianPct).toBe(3);
    expect(r.topDecileMedianPct).toBe(39);
    expect(r.decileSpreadPct).toBe(36);

    expect(r.topVsBottomWinRate).toBe(1);
  });

  test("topVsBottomWinRate hand-derived at 0.5: top {10, 12} vs bottom {8, 15} → wins 2 of 4 pairs", () => {

    const fwd = [8, 15, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 10, 12];
    const rows = Array.from({ length: 20 }, (_, i) => row(`T${i}`, i + 1, fwd[i]));
    const r = computeScoreEvidence(rows)!;

    expect(r.topVsBottomWinRate).toBe(0.5);
  });

  test("ties count half: top {10, 10} vs bottom {10, 8} → (1 + 0.5 + 1 + 0.5) / 4 = 0.75", () => {
    const fwd = [10, 8, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 10, 10];
    const rows = Array.from({ length: 20 }, (_, i) => row(`T${i}`, i + 1, fwd[i]));
    const r = computeScoreEvidence(rows)!;

    expect(r.topVsBottomWinRate).toBe(0.75);
  });

  test("ties inside a decile break deterministically by ticker then dateKey", () => {
    const mk = (ticker: string, score: number, fwd: number): ScoreEvidenceRow => ({ ticker, dateKey: "2026-01-10", score, forwardReturnPct: fwd });
    const a = computeScoreEvidence([
      mk("Z", 1, 5), mk("A", 1, 5), mk("B", 2, 7), mk("C", 3, 9), mk("D", 4, 11),
      mk("E", 5, 13), mk("F", 6, 15), mk("G", 7, 17), mk("H", 8, 19), mk("I", 9, 21),
    ])!;
    const b = computeScoreEvidence([
      mk("A", 1, 5), mk("Z", 1, 5), mk("B", 2, 7), mk("C", 3, 9), mk("D", 4, 11),
      mk("E", 5, 13), mk("F", 6, 15), mk("G", 7, 17), mk("H", 8, 19), mk("I", 9, 21),
    ])!;

    expect(a.decileSpreadPct).toBe(b.decileSpreadPct);
    expect(a.rankIc).toBe(b.rankIc);
  });
});

describe("computeScoreEvidence — the survivorship caveat", () => {
  test("the caveat string is baked into every served note (verbatim)", () => {
    const r = computeScoreEvidence(MONOTONE_FIXTURE())!;
    expect(SCORE_EVIDENCE_SURVIVORSHIP_CAVEAT).toContain("delisted losers are absent");
    expect(r.note).toContain(SCORE_EVIDENCE_SURVIVORSHIP_CAVEAT);
  });
});

describe("deriveMasterEvidenceStore — the G-2 writer's pure half", () => {
  const ev = (n: number, rankIc: number, winRate: number): ScoreEvidenceResult => ({
    n,
    decileSpreadPct: 4,
    rankIc,
    topDecileMedianPct: 12,
    bottomDecileMedianPct: 8,
    topVsBottomWinRate: winRate,
    note: "fixture",
  });

  test("MASTER_EVIDENCE_SETTING_KEY + MASTER_RULE_ID_BY_COLUMN (the store's key space; mukherjeaScore → coffee-can, greenblattScore → greenblatt-magic)", () => {
    expect(MASTER_EVIDENCE_SETTING_KEY).toBe("master-evidence");
    expect(MASTER_RULE_ID_BY_COLUMN).toEqual({
      lynchScore: "peter-lynch",
      mukherjeaScore: "coffee-can",
      greenblattScore: "greenblatt-magic",
    });
  });

  test("records are EXACTLY { hitRate, n } keyed by the rowId; the 12m horizon is preferred over 6m", () => {
    const store = deriveMasterEvidenceStore([
      { master: "mukherjeaScore", rowId: "coffee-can", evidence: { "6m": ev(20, 0.1, 0.55), "12m": ev(34, 0.2, 0.62) } },
    ]);

    expect(store).toEqual({ "coffee-can": { hitRate: 0.62, n: 34 } });
  });

  test("the 6m fallback when 12m is below the floor; a master below BOTH horizons is ABSENT (neutral factor 1, never a guess)", () => {
    const store = deriveMasterEvidenceStore([
      { master: "mukherjeaScore", rowId: "coffee-can", evidence: { "6m": ev(9, 0.1, 0.6), "12m": null } },
      { master: "lynchScore", rowId: "peter-lynch", evidence: { "6m": null, "12m": null } },
    ]);
    expect(store).toEqual({ "coffee-can": { hitRate: 0.6, n: 9 } });
  });

  test("the rowId resolution: rowId first, then ruleId (the Phase-5 service's name), then MASTER_RULE_ID_BY_COLUMN[master]; unknown columns never land", () => {
    const cols: MasterEvidenceStudyColumn[] = [
      { master: "mukherjeaScore", rowId: "coffee-can", evidence: { "12m": ev(10, 0.2, 0.7) } },
      { master: "lynchScore", ruleId: "peter-lynch", evidence: { "12m": ev(10, 0.2, 0.7) } },
      { master: "not-a-column", evidence: { "12m": ev(10, 0.2, 0.7) } },
      { master: "mukherjeaScore", rowId: null, ruleId: null, evidence: { "12m": ev(10, 0.2, 0.7) } },
    ];
    expect(deriveMasterEvidenceStore(cols)).toEqual({
      "coffee-can": { hitRate: 0.7, n: 10 },
      "peter-lynch": { hitRate: 0.7, n: 10 },
    });
  });

  test("empty input / empty evidence maps / junk entries contribute nothing", () => {
    expect(deriveMasterEvidenceStore([])).toEqual({});
    expect(deriveMasterEvidenceStore(undefined as never)).toEqual({});
    expect(deriveMasterEvidenceStore([{ master: "lynchScore", rowId: "peter-lynch", evidence: {} }])).toEqual({});
    expect(
      deriveMasterEvidenceStore([
        null as never,
        { master: "lynchScore", rowId: "peter-lynch", evidence: { "12m": ev(10, 0.2, 0.7) } },
      ]),
    ).toEqual({ "peter-lynch": { hitRate: 0.7, n: 10 } });
  });
});

function MONOTONE_FIXTURE(): ScoreEvidenceRow[] {
  return Array.from({ length: 8 }, (_, i) => row(`T${i}`, i + 1, 10 + 2 * i));
}

describe("score-ic-spreads · icTermStructure (D16)", () => {
  test("hand-derived pin: IC .12/.08/.03 at 3/6/12m → DECAYING, spread .09, best 3m", () => {
    const res = icTermStructure([
      { horizonMonths: 3, rankIc: 0.12, n: 20 },
      { horizonMonths: 6, rankIc: 0.08, n: 20 },
      { horizonMonths: 12, rankIc: 0.03, n: 20 },
    ])!;
    expect(res).not.toBeNull();
    expect(res.shape).toBe("DECAYING");
    expect(res.icSpread).toBeCloseTo(0.09, 10);
    expect(res.bestHorizonMonths).toBe(3);
    expect(res.worstHorizonMonths).toBe(12);
    expect(res.horizonsMeasured).toBe(3);
    expect(res.note).toContain("decaying");
  });

  test("RISING: IC .03/.08/.12 → the market takes months to price what the score sees", () => {
    const res = icTermStructure([
      { horizonMonths: 3, rankIc: 0.03, n: 20 },
      { horizonMonths: 6, rankIc: 0.08, n: 20 },
      { horizonMonths: 12, rankIc: 0.12, n: 20 },
    ])!;
    expect(res.shape).toBe("RISING");
    expect(res.bestHorizonMonths).toBe(12);
  });

  test("FLAT inside the ±0.02 dead band; INCONSISTENT when a material step fights the direction", () => {
    expect(icTermStructure([
      { horizonMonths: 3, rankIc: 0.05, n: 20 },
      { horizonMonths: 6, rankIc: 0.06, n: 20 },
      { horizonMonths: 12, rankIc: 0.05, n: 20 },
    ])!.shape).toBe("FLAT");

    expect(icTermStructure([
      { horizonMonths: 3, rankIc: 0.10, n: 20 },
      { horizonMonths: 6, rankIc: 0.00, n: 20 },
      { horizonMonths: 12, rankIc: 0.06, n: 20 },
    ])!.shape).toBe("INCONSISTENT");
  });

  test("guards: thin horizons (n < 8) are dropped; < 2 valid → null; negative ICs are real information", () => {
    expect(icTermStructure([
      { horizonMonths: 3, rankIc: 0.1, n: 7 },
      { horizonMonths: 6, rankIc: 0.08, n: 20 },
      { horizonMonths: 12, rankIc: 0.03, n: 20 },
    ])!.horizonsMeasured).toBe(2);
    expect(icTermStructure([{ horizonMonths: 3, rankIc: 0.1, n: 20 }])).toBeNull();
    expect(icTermStructure([])).toBeNull();

    const neg = icTermStructure([
      { horizonMonths: 3, rankIc: -0.12, n: 20 },
      { horizonMonths: 6, rankIc: -0.08, n: 20 },
      { horizonMonths: 12, rankIc: -0.03, n: 20 },
    ])!;
    expect(neg.shape).toBe("RISING");
    expect(neg.icSpread).toBeCloseTo(-0.09, 10);
    expect(IC_TERM_STRUCTURE_DEAD_BAND).toBe(0.02);
  });

  test("unsorted input is sorted by horizon (the first→last reading is order-safe)", () => {
    const res = icTermStructure([
      { horizonMonths: 12, rankIc: 0.03, n: 20 },
      { horizonMonths: 3, rankIc: 0.12, n: 20 },
      { horizonMonths: 6, rankIc: 0.08, n: 20 },
    ])!;
    expect(res.shape).toBe("DECAYING");
    expect(res.points.map((p) => p.horizonMonths)).toEqual([3, 6, 12]);
  });
});

describe("score-ic-spreads · deriveMasterEvidenceStore scoreVariance pass-through (C12)", () => {
  const evidence = {
    "12m": { n: 20, decileSpreadPct: 5, rankIc: 0.2, topDecileMedianPct: 10, bottomDecileMedianPct: 5, topVsBottomWinRate: 0.6, note: "x" },
  };
  test("a study column with scoreVariance writes it; without → the legacy { hitRate, n } shape", () => {
    const store = deriveMasterEvidenceStore([
      { master: "mukherjeaScore", rowId: "coffee-can", evidence: evidence as never, scoreVariance: 12.5 },
      { master: "lynchScore", rowId: "peter-lynch", evidence: evidence as never },
    ]);
    expect(store["coffee-can"]).toEqual({ hitRate: 0.6, n: 20, scoreVariance: 12.5 });
    expect(store["peter-lynch"]).toEqual({ hitRate: 0.6, n: 20 });
  });
  test("junk scoreVariance (0/NaN/negative) is dropped, never written", () => {
    const store = deriveMasterEvidenceStore([
      { master: "mukherjeaScore", rowId: "coffee-can", evidence: evidence as never, scoreVariance: 0 },
      { master: "lynchScore", rowId: "peter-lynch", evidence: evidence as never, scoreVariance: Number.NaN },
    ]);
    expect(store["coffee-can"]).toEqual({ hitRate: 0.6, n: 20 });
    expect(store["peter-lynch"]).toEqual({ hitRate: 0.6, n: 20 });
  });
});

import {
  scoreBandCalibration,
  compositeOverlap,
  capSensitivityStudy,
  intervalCoverageBacktest,
  HEADLINE_SCORE_COLUMNS,
} from "@/lib/engine/score-ic-spreads";

describe("B4 3.2 — scoreBandCalibration (the published score→return table)", () => {
  const BANDS = [
    { lo: 0, hi: 50, label: "0–49" },
    { lo: 50, hi: 60, label: "50–59" },
    { lo: 60, hi: 70, label: "60–69" },
    { lo: 70, hi: 80, label: "70–79" },
    { lo: 80, hi: 101, label: "80–100" },
  ];
  test("hand-derived medians/means per band; thin bands abstain (null, never a number)", () => {

    const rows = [
      { score: 10, realizedPct: -5 }, { score: 20, realizedPct: -2 }, { score: 30, realizedPct: -1 },
      { score: 40, realizedPct: 0 }, { score: 5, realizedPct: 1 }, { score: 35, realizedPct: 2 },
      { score: 25, realizedPct: 3 }, { score: 15, realizedPct: 4 }, { score: 45, realizedPct: 5 }, { score: 50, realizedPct: 8 },
    ];

    const cal = scoreBandCalibration(rows, BANDS);
    const b0 = cal.rows[0]!;
    expect(b0.n).toBe(9);
    expect(b0.medianReturnPct).toBe(1);
    expect(b0.meanReturnPct).toBeCloseTo(0.78, 2);

    expect(b0.positiveShare).toBeCloseTo(5 / 9, 3);

    const b1 = cal.rows[1]!;
    expect(b1.n).toBe(1);
    expect(b1.medianReturnPct).toBeNull();

    expect(cal.rows[2]!.medianReturnPct).toBeNull();
    expect(cal.rows[4]!.n).toBe(0);
    expect(cal.note).toContain("1 of 5");
  });

  test("junk rows (null score / null return) never enter a band", () => {
    const cal = scoreBandCalibration(
      [
        { score: null, realizedPct: 10 }, { score: 85, realizedPct: null },
        { score: Number.NaN, realizedPct: 10 }, ...Array.from({ length: 8 }, (_, i) => ({ score: 85, realizedPct: i })),
      ],
      BANDS,
    );
    expect(cal.rows[4]!.n).toBe(8);
    expect(cal.rows[4]!.medianReturnPct).toBe(3.5);
  });
});

describe("B4 3.5 — compositeOverlap (the double-counting deflation)", () => {
  test("perfect clones: all pairwise ρ = 1 → n_eff = 1 (one signal counted four times)", () => {
    const cross = Array.from({ length: 12 }, (_, i) => ({ ii: i, quality: i, compounder: i, ltis: i }));
    const o = compositeOverlap(cross);
    expect(o.avgAbsCorrelation).toBe(1);
    expect(o.effectiveCount).toBe(1);
    expect(o.deflation).toBeCloseTo(0.25, 2);
    expect(o.note).toContain("INDEPENDENT");
  });
  test("independent scores: ρ ≈ 0 → n_eff = 4 (four real signals)", () => {

    const cross = Array.from({ length: 40 }, (_, i) => ({
      ii: Math.sin(i),
      quality: Math.cos(i),
      compounder: Math.sin(2 * i),
      ltis: Math.cos(2 * i),
    }));
    const o = compositeOverlap(cross);
    expect(o.avgAbsCorrelation!).toBeLessThan(0.35);
    expect(o.effectiveCount!).toBeGreaterThan(2.5);
    expect(o.nCompanies).toBe(40);
  });
  test("thin cross-section (below the floor) abstains honestly", () => {
    const o = compositeOverlap([{ ii: 1, quality: 2, compounder: 3, ltis: 4 }]);
    expect(o.effectiveCount).toBeNull();
    expect(o.note).toContain("stays unsaid");
  });
  test("rows missing one score are excluded from the usable set", () => {
    const cross = Array.from({ length: 12 }, (_, i) => ({
      ii: i, quality: i, compounder: i, ltis: i,
    })).map((r, i) => (i === 0 ? { ...r, ltis: null } : r));
    const o = compositeOverlap(cross);
    expect(o.nCompanies).toBe(11);
  });
});

describe("B4 3.6 — capSensitivityStudy (do the discipline lines sit at the breaks?)", () => {
  test("hand-derived separation per level; the floor honest per side", () => {

    const rows = [
      ...Array.from({ length: 10 }, () => ({ score: 90, realizedPct: 10 })),
      ...Array.from({ length: 10 }, () => ({ score: 30, realizedPct: 0 })),
    ];
    const study = capSensitivityStudy(rows, [45, 80]);
    const l45 = study.rows[0]!;
    expect(l45.aboveN).toBe(10);
    expect(l45.belowN).toBe(10);
    expect(l45.aboveMedianPct).toBe(10);
    expect(l45.belowMedianPct).toBe(0);
    expect(l45.separationPp).toBe(10);
    const l80 = study.rows[1]!;
    expect(l80.separationPp).toBe(10);
    expect(study.note).toContain("strongest above-vs-below break");
  });
  test("a level whose below-side is below the floor reads separation null (never a half-said break)", () => {
    const rows = [
      ...Array.from({ length: 10 }, () => ({ score: 90, realizedPct: 10 })),
      { score: 30, realizedPct: 0 },
    ];
    const study = capSensitivityStudy(rows, [80]);
    expect(study.rows[0]!.belowN).toBe(1);
    expect(study.rows[0]!.separationPp).toBeNull();
    expect(study.note).toContain("stays unsaid");
  });
});

describe("B4 3.7 — intervalCoverageBacktest (does the ± cover the moves?)", () => {
  test("CALIBRATED at 2/3–95% coverage; the p90 implied width named", () => {

    const moves = [2, 3, 4, 5, 6, 7, 8, 9, 12, 40];
    const r = intervalCoverageBacktest(moves.map((m) => ({ moveAbsPct: m, halfWidthPct: 10 })));
    expect(r.n).toBe(10);
    expect(r.coveragePct).toBe(80);
    expect(r.verdict).toBe("CALIBRATED");
    expect(r.impliedWidthPct).toBe(12);
    expect(r.note).toContain("80% of 10");
  });
  test("TOO NARROW below 2/3 (the constants must widen — the note says so)", () => {
    const moves = [20, 21, 22, 23, 24, 25, 26, 27, 28, 29];
    const r = intervalCoverageBacktest(moves.map((m) => ({ moveAbsPct: m, halfWidthPct: 10 })));
    expect(r.coveragePct).toBe(0);
    expect(r.verdict).toBe("TOO NARROW");
  });
  test("TOO WIDE above 95% (the intervals are padded — tighten)", () => {
    const moves = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
    const r = intervalCoverageBacktest(moves.map((m) => ({ moveAbsPct: m, halfWidthPct: 500 })));
    expect(r.coveragePct).toBe(100);
    expect(r.verdict).toBe("TOO WIDE");
  });
  test("below the floor → UNMEASURED, never a guessed coverage", () => {
    const r = intervalCoverageBacktest([{ moveAbsPct: 5, halfWidthPct: 10 }]);
    expect(r.verdict).toBe("UNMEASURED");
    expect(r.coveragePct).toBeNull();
  });
});

describe("B4 3.1 — the headline columns map", () => {
  test("the four ScoreSnapshotRow columns carry their labels + engine ids", () => {
    expect(Object.keys(HEADLINE_SCORE_COLUMNS).sort()).toEqual(["compounderScore", "iiScore", "ltis", "qualityScore"]);
    expect(HEADLINE_SCORE_COLUMNS.iiScore.id).toBe("ii-score");
    expect(HEADLINE_SCORE_COLUMNS.ltis.label).toContain("Long-Term");
  });
});
