import { describe, expect, test } from "bun:test";
import {
  GRADE_BAND_MIN_ROWS,
  GRADE_BANDS,
  GRADE_BOUNDARY_LABELS,
  GRADE_SEPARATION_ALPHA,
  GRADE_THRESHOLDS,
  gradeThresholdsEvidence,
} from "../../src/lib/engine/grade-thresholds";

const separatedRows = () => {
  const rows: Array<{ score: number; realizedForwardPct: number }> = [];
  for (let i = 0; i < 10; i++) rows.push({ score: 86 + i, realizedForwardPct: 40 + i });
  for (let i = 0; i < 10; i++) rows.push({ score: 70 + i, realizedForwardPct: 20 + i });
  for (let i = 0; i < 10; i++) rows.push({ score: 55 + i, realizedForwardPct: 5 + i });
  for (let i = 0; i < 10; i++) rows.push({ score: 40 + i, realizedForwardPct: -10 + i });
  for (let i = 0; i < 10; i++) rows.push({ score: 30 + i, realizedForwardPct: -30 + i });
  return rows;
};

describe("grade-thresholds — the measured boundary evidence", () => {
  test("the hand-set ladder pins exactly (and the house band labels ride along)", () => {
    expect([...GRADE_THRESHOLDS]).toEqual([85, 70, 55, 40]);
    expect(GRADE_BOUNDARY_LABELS[85]).toBe("Excellent");
    expect(GRADE_BOUNDARY_LABELS[70]).toBe("Good");
    expect(GRADE_BOUNDARY_LABELS[55]).toBe("Average");
    expect(GRADE_BOUNDARY_LABELS[40]).toBe("Weak");
    expect(GRADE_BANDS.map((b) => b.label)).toEqual([
      "Excellent (≥85)",
      "Good (70–85)",
      "Average (55–70)",
      "Weak (40–55)",
      "Poor (<40)",
    ]);
    expect(GRADE_BAND_MIN_ROWS).toBe(8);
    expect(GRADE_SEPARATION_ALPHA).toBe(0.1);
  });

  test("cleanly-separated bands: every boundary separates, every median exact by hand", () => {
    const r = gradeThresholdsEvidence({ rows: separatedRows() });
    expect(r.rowsUsable).toBe(50);

    expect(r.bands.map((b) => b.n)).toEqual([10, 10, 10, 10, 10]);
    expect(r.bands.map((b) => b.medianReturnPct)).toEqual([44.5, 24.5, 9.5, -5.5, -25.5]);

    expect(r.boundaries.map((b) => b.current)).toEqual([85, 70, 55, 40]);
    for (const b of r.boundaries) {
      expect(b.evidenceFor).toBe(true);
      expect(b.pValue!).toBeLessThan(0.01);
      expect(b.note).toContain("separate at the 90% level");
    }
    const byLine = new Map(r.boundaries.map((b) => [b.current, b]));
    expect(byLine.get(85)!.medianLow).toBe(24.5);
    expect(byLine.get(85)!.medianHigh).toBe(44.5);
    expect(byLine.get(70)!.medianLow).toBe(9.5);
    expect(byLine.get(70)!.medianHigh).toBe(24.5);
    expect(byLine.get(55)!.medianLow).toBe(-5.5);
    expect(byLine.get(55)!.medianHigh).toBe(9.5);
    expect(byLine.get(40)!.medianLow).toBe(-25.5);
    expect(byLine.get(40)!.medianHigh).toBe(-5.5);
    expect(byLine.get(85)!.nLow).toBe(10);
    expect(byLine.get(85)!.nHigh).toBe(10);

    expect(r.isotonic.fitted).toBe(true);
    expect(r.isotonic.n).toBe(50);
    expect(r.isotonic.flat).toBe(false);
    expect(r.isotonic.knots).toBe(50);
    expect(r.isotonic.knotSpan).toEqual({ lo: 30, hi: 95 });
    expect(r.isotonic.measured.map((m) => [m.boundary, m.measuredScore])).toEqual([
      [85, 90.5],
      [70, 74.5],
      [55, 59.5],
      [40, 44.5],
    ]);

    expect(r.note).toContain("hand-set");
    expect(r.note).toContain("4 of 4");
    expect(r.note).toContain("never a silent change");
    expect(r.note).toContain("delisted losers");
  });

  test("overlapping bands: identical return scatter across bands ⇒ no boundary separates", () => {

    const rows: Array<{ score: number; realizedForwardPct: number }> = [];
    const scores = separatedRows().map((r) => r.score);
    scores.forEach((score, k) => {
      rows.push({ score, realizedForwardPct: ((k * 7) % 11) - 5 });
    });
    const r = gradeThresholdsEvidence({ rows });
    expect(r.rowsUsable).toBe(50);
    for (const b of r.boundaries) {
      expect(b.evidenceFor).toBe(false);
      expect(b.pValue!).toBeGreaterThan(GRADE_SEPARATION_ALPHA);
      expect(b.note).toContain("do not separate");
    }

    expect(r.isotonic.fitted).toBe(true);
    for (const m of r.isotonic.measured) {
      if (m.measuredScore !== null) {
        expect(m.measuredScore).toBeGreaterThanOrEqual(30);
        expect(m.measuredScore).toBeLessThanOrEqual(95);
      }
    }
  });

  test("the per-side floor: a 7-row band ⇒ that boundary ABSTAINS (null, named)", () => {
    const rows = separatedRows();

    const thinned = rows.filter((r) => r.score >= 40).concat(rows.filter((r) => r.score < 40).slice(0, 7));
    expect(thinned.filter((r) => r.score < 40).length).toBe(7);
    const r = gradeThresholdsEvidence({ rows: thinned });
    expect(r.rowsUsable).toBe(47);
    const byLine = new Map(r.boundaries.map((b) => [b.current, b]));
    expect(byLine.get(40)!.evidenceFor).toBeNull();
    expect(byLine.get(40)!.nLow).toBe(7);
    expect(byLine.get(40)!.note).toContain("abstains");
    for (const line of [85, 70, 55]) {
      expect(byLine.get(line)!.evidenceFor).toBe(true);
    }

    const poor = r.bands.find((b) => b.lo === null)!;
    expect(poor.n).toBe(7);
    expect(poor.medianReturnPct).toBe(-27);

    expect(r.isotonic.measured.map((m) => [m.boundary, m.measuredScore])).toEqual([
      [85, 90.5],
      [70, 74.5],
      [55, 59.5],
      [40, 44.5],
    ]);
    expect(r.note).toContain("1 abstains");
  });

  test("flat returns: the U test abstains AND the PAVA map is flat ⇒ every reading null", () => {
    const rows = separatedRows().map((r) => ({ ...r, realizedForwardPct: 5 }));
    const r = gradeThresholdsEvidence({ rows });
    for (const b of r.boundaries) {
      expect(b.evidenceFor).toBeNull();
      expect(b.pValue).toBeNull();
      expect(b.note).toContain("tied");
      expect(b.medianLow).toBe(5);
      expect(b.medianHigh).toBe(5);
    }
    expect(r.isotonic.fitted).toBe(true);
    expect(r.isotonic.flat).toBe(true);
    for (const m of r.isotonic.measured) expect(m.measuredScore).toBeNull();
    expect(r.isotonic.note).toContain("FLAT");
  });

  test("null-honesty: null/NaN/±Infinity cells drop the row; empty input is the honest empty panel", () => {
    const r = gradeThresholdsEvidence({
      rows: [
        { score: 90, realizedForwardPct: 10 },
        { score: null, realizedForwardPct: 5 },
        { score: 80, realizedForwardPct: null },
        { score: Number.NaN, realizedForwardPct: 3 },
        { score: 70, realizedForwardPct: Number.POSITIVE_INFINITY },
      ],
    });
    expect(r.rowsUsable).toBe(1);

    const empty = gradeThresholdsEvidence({ rows: [] });
    expect(empty.rowsUsable).toBe(0);
    for (const b of empty.bands) {
      expect(b.n).toBe(0);
      expect(b.medianReturnPct).toBeNull();
    }
    for (const b of empty.boundaries) {
      expect(b.evidenceFor).toBeNull();
      expect(b.note).toContain("abstains");
    }
    expect(empty.isotonic.fitted).toBe(false);
    expect(empty.isotonic.measured.every((m) => m.measuredScore === null)).toBe(true);
    expect(empty.note).toContain("hand-set");
    expect(empty.note).toContain("0 usable rows");
  });

  test("deterministic: the same rows give byte-identical output", () => {
    const input = { rows: separatedRows() };
    expect(JSON.stringify(gradeThresholdsEvidence(input))).toBe(JSON.stringify(gradeThresholdsEvidence(input)));
  });

  test("an inverted ladder separates but the note names the inverted direction", () => {

    const rows = separatedRows().map((r) => ({
      score: r.score,
      realizedForwardPct: r.score >= 85 ? -40 : r.score >= 70 ? -20 : r.score >= 55 ? -5 : r.score >= 40 ? 10 : 30,
    }));
    const r = gradeThresholdsEvidence({ rows });
    for (const b of r.boundaries) {
      expect(b.evidenceFor).toBe(true);
      expect(b.note).toContain("INVERTED");
    }
  });
});
