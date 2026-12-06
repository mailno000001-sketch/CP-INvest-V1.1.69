import { describe, expect, test } from "bun:test";
import {
  elasticity,
  rankTornado,
  TORNADO_PARETO_CUT_PCT,
  type PerturbationRow,
} from "../../src/lib/engine/sensitivity";

describe("sensitivity — the documented constants", () => {
  test("the Pareto cut is 80% (the classic 80/20 boundary)", () => {

    expect(TORNADO_PARETO_CUT_PCT).toBe(80);
  });
});

describe("rankTornado — the docblock worked example, hand-computed", () => {

  const rows: PerturbationRow[] = [
    {
      label: "Beta",
      baseValue: 1,
      lowValue: 0.98,
      highValue: 1.02,
      resultLow: 48,
      resultHigh: 52,
    },
    {
      label: "PE multiple",
      baseValue: 20,
      lowValue: 18,
      highValue: 22,
      resultLow: 40,
      resultHigh: 60,
    },
    {
      label: "Growth",
      baseValue: 12,
      lowValue: 11.4,
      highValue: 12.6,
      resultLow: 35,
      resultHigh: 65,
    },
  ];

  test("deltas, bars, shares, cumulative — exact hand values", () => {
    const t = rankTornado(rows, 50)!;
    expect(t).not.toBeNull();
    expect(t.baseResult).toBe(50);
    expect(t.totalAbsDelta).toBe(27);
    expect(t.rows).toHaveLength(3);

    expect(t.rows.map((r) => r.label)).toEqual(["Growth", "PE multiple", "Beta"]);

    const [growth, pe, beta] = t.rows;
    expect(growth.deltaLow).toBe(-15);
    expect(growth.deltaHigh).toBe(15);
    expect(growth.maxAbsDelta).toBe(15);
    expect(pe.deltaLow).toBe(-10);
    expect(pe.deltaHigh).toBe(10);
    expect(pe.maxAbsDelta).toBe(10);
    expect(beta.deltaLow).toBe(-2);
    expect(beta.deltaHigh).toBe(2);
    expect(beta.maxAbsDelta).toBe(2);

    expect(growth.shareOfTotalPct).toBeCloseTo((15 / 27) * 100, 12);
    expect(pe.shareOfTotalPct).toBeCloseTo((10 / 27) * 100, 12);
    expect(beta.shareOfTotalPct).toBeCloseTo((2 / 27) * 100, 12);

    expect(growth.cumulativeSharePct).toBeCloseTo(growth.shareOfTotalPct, 12);
    expect(pe.cumulativeSharePct).toBeCloseTo(growth.shareOfTotalPct + pe.shareOfTotalPct, 12);
    expect(beta.cumulativeSharePct).toBeCloseTo(100, 10);
  });

  test("the Pareto cut: Growth + PE carry 92.59% ≥ 80 — Beta excluded", () => {
    const t = rankTornado(rows, 50)!;
    expect(t.drivers80Pct).toEqual(["Growth", "PE multiple"]);
  });

  test("elasticity notes: |base| convention, tie → high leg, roundTo only in strings", () => {
    const t = rankTornado(rows, 50)!;

    expect(t.elasticityNotes).toEqual([
      "Growth — high-leg elasticity 6.00 (driver +5.0%, result +30.0%)",
      "PE multiple — high-leg elasticity 2.00 (driver +10.0%, result +20.0%)",
      "Beta — high-leg elasticity 2.00 (driver +2.0%, result +4.0%)",
    ]);

    expect(t.droppedRows).toEqual([]);
  });

  test("deterministic: the same input reruns to the identical output", () => {
    expect(rankTornado(rows, 50)).toEqual(rankTornado(rows, 50));
  });
});

describe("rankTornado — the leg-choice rule (wider |%Δdriver| wins)", () => {
  test("an asymmetric perturbation takes its note from the wider leg", () => {

    const t = rankTornado(
      [
        {
          label: "Sales growth",
          baseValue: 100,
          lowValue: 50,
          highValue: 110,
          resultLow: 90,
          resultHigh: 130,
        },
      ],
      100
    )!;
    expect(t.elasticityNotes).toEqual(["Sales growth — low-leg elasticity 0.20 (driver -50.0%, result -10.0%)"]);
  });
});

describe("rankTornado — one-sided, dropped, and junk rows (never silent)", () => {
  test("a one-sided row still ranks on the available leg", () => {

    const t = rankTornado(
      [
        {
          label: "Beta",
          baseValue: 1,
          lowValue: 0.9,
          highValue: 1.1,
          resultLow: null,
          resultHigh: 120,
        },
      ],
      100
    )!;
    expect(t.rows).toHaveLength(1);
    expect(t.rows[0].deltaLow).toBeNull();
    expect(t.rows[0].deltaHigh).toBe(20);
    expect(t.rows[0].maxAbsDelta).toBe(20);
    expect(t.rows[0].shareOfTotalPct).toBe(100);
    expect(t.rows[0].cumulativeSharePct).toBe(100);
    expect(t.totalAbsDelta).toBe(20);
    expect(t.drivers80Pct).toEqual(["Beta"]);
    expect(t.elasticityNotes).toEqual(["Beta — high-leg elasticity 2.00 (driver +10.0%, result +20.0%)"]);
    expect(t.droppedRows).toEqual(["Beta — ranked on the high leg only (low result leg null)"]);
  });

  test("a non-finite leg is a missing leg, and the ledger says so", () => {

    const t = rankTornado(
      [
        {
          label: "Margin floor",
          baseValue: 8,
          lowValue: 7.2,
          highValue: 8.8,
          resultLow: 44,
          resultHigh: Number.POSITIVE_INFINITY,
        },
      ],
      50
    )!;
    expect(t.rows).toHaveLength(1);
    expect(t.rows[0].deltaHigh).toBeNull();
    expect(t.rows[0].deltaLow).toBe(-6);
    expect(t.droppedRows).toEqual([
      "Margin floor — ranked on the low leg only (high result leg non-finite)",
    ]);
  });

  test("a row with BOTH legs null is dropped and named", () => {
    const t = rankTornado(
      [
        {
          label: "Growth",
          baseValue: 12,
          lowValue: 11.4,
          highValue: 12.6,
          resultLow: 35,
          resultHigh: 65,
        },
        {
          label: "Unknowable driver",
          baseValue: null,
          lowValue: null,
          highValue: null,
          resultLow: null,
          resultHigh: null,
        },
      ],
      50
    )!;
    expect(t.rows.map((r) => r.label)).toEqual(["Growth"]);
    expect(t.rows[0].shareOfTotalPct).toBe(100);
    expect(t.droppedRows).toContain("Unknowable driver — both result legs null: row dropped");
  });
});

describe("rankTornado — the degenerate cases (null-honest, never fabricated)", () => {
  test("empty input: total 0, no rows, the honest ledger note", () => {
    const t = rankTornado([], 42)!;
    expect(t.rows).toEqual([]);
    expect(t.baseResult).toBe(42);
    expect(t.totalAbsDelta).toBe(0);
    expect(t.drivers80Pct).toEqual([]);
    expect(t.elasticityNotes).toEqual([]);
    expect(t.droppedRows).toEqual(["empty perturbation table — no drivers tested, nothing to rank"]);
  });

  test("non-finite baseResult → null (no number to attribute movement to)", () => {
    const row: PerturbationRow = {
      label: "Growth",
      baseValue: 12,
      lowValue: 11.4,
      highValue: 12.6,
      resultLow: 35,
      resultHigh: 65,
    };
    expect(rankTornado([row], Number.NaN)).toBeNull();
    expect(rankTornado([row], Number.POSITIVE_INFINITY)).toBeNull();
    expect(rankTornado([], Number.NaN)).toBeNull();
  });

  test("zero total movement: shares 0, no Pareto cut, the insensitivity note", () => {

    const t = rankTornado(
      [
        {
          label: "Growth",
          baseValue: 12,
          lowValue: 11.4,
          highValue: 12.6,
          resultLow: 50,
          resultHigh: 50,
        },
        {
          label: "Beta",
          baseValue: 1,
          lowValue: 0.9,
          highValue: 1.1,
          resultLow: 50,
          resultHigh: 50,
        },
      ],
      50
    )!;
    expect(t.totalAbsDelta).toBe(0);
    expect(t.rows).toHaveLength(2);
    expect(t.rows.every((r) => r.shareOfTotalPct === 0)).toBe(true);
    expect(t.rows.every((r) => r.cumulativeSharePct === 0)).toBe(true);
    expect(t.drivers80Pct).toEqual([]);
    expect(t.droppedRows).toContain(
      "every tested driver moved the result by exactly 0 — no Pareto cut exists (the call is insensitive to the tested assumptions)"
    );
    expect(t.elasticityNotes).toEqual([
      "Beta — high-leg elasticity 0.00 (driver +10.0%, result +0.0%)",
      "Growth — high-leg elasticity 0.00 (driver +5.0%, result +0.0%)",
    ]);
  });

  test("baseResult 0: rows still rank, elasticity notes suppressed with one note", () => {

    const t = rankTornado(
      [
        {
          label: "Growth",
          baseValue: 12,
          lowValue: 11.4,
          highValue: 12.6,
          resultLow: -10,
          resultHigh: 10,
        },
      ],
      0
    )!;
    expect(t.rows).toHaveLength(1);
    expect(t.rows[0].deltaLow).toBe(-10);
    expect(t.rows[0].deltaHigh).toBe(10);
    expect(t.rows[0].shareOfTotalPct).toBe(100);
    expect(t.elasticityNotes).toEqual([]);
    expect(t.droppedRows).toContain(
      "baseResult is 0 — %Δresult is undefined for every driver; elasticity notes suppressed"
    );
  });
});

describe("rankTornado — elasticity not computable: every reason named", () => {
  test("driver base value missing or zero", () => {

    const t = rankTornado(
      [
        {
          label: "Net margin",
          baseValue: 0,
          lowValue: -0.02,
          highValue: 0.02,
          resultLow: 40,
          resultHigh: 60,
        },
      ],
      50
    )!;
    expect(t.elasticityNotes).toEqual([]);
    expect(t.droppedRows).toContain(
      "Net margin — elasticity not computable (driver base value missing or zero — %Δdriver undefined)"
    );

    const t2 = rankTornado(
      [
        {
          label: "Missing base",
          baseValue: null,
          lowValue: 1,
          highValue: 2,
          resultLow: 40,
          resultHigh: 60,
        },
      ],
      50
    )!;
    expect(t2.droppedRows).toContain(
      "Missing base — elasticity not computable (driver base value missing or zero — %Δdriver undefined)"
    );
  });

  test("perturbed values equal the base — no %Δdriver to divide by", () => {
    const t = rankTornado(
      [
        {
          label: "Frozen driver",
          baseValue: 5,
          lowValue: 5,
          highValue: 5,
          resultLow: 40,
          resultHigh: 60,
        },
      ],
      50
    )!;
    expect(t.elasticityNotes).toEqual([]);
    expect(t.droppedRows).toContain(
      "Frozen driver — elasticity not computable (perturbed driver values missing or equal to the base — no %Δdriver)"
    );
  });

  test("a perturbed value with no matching result leg", () => {

    const t = rankTornado(
      [
        {
          label: "Half-tested driver",
          baseValue: 5,
          lowValue: 4,
          highValue: 5,
          resultLow: null,
          resultHigh: 60,
        },
      ],
      50
    )!;
    expect(t.elasticityNotes).toEqual([]);
    expect(t.droppedRows).toContain(
      "Half-tested driver — elasticity not computable (the perturbed driver values have no matching result legs)"
    );
  });
});

describe("rankTornado — deterministic sort with ties", () => {
  test("equal bars: label asc (code-unit) breaks the tie", () => {

    const t = rankTornado(
      [
        {
          label: "Z-driver",
          baseValue: 10,
          lowValue: 9,
          highValue: 11,
          resultLow: 40,
          resultHigh: 60,
        },
        {
          label: "A-driver",
          baseValue: 20,
          lowValue: 18,
          highValue: 22,
          resultLow: 42,
          resultHigh: 62,
        },
      ],
      50
    )!;
    expect(t.rows.map((r) => r.label)).toEqual(["A-driver", "Z-driver"]);
    expect(t.drivers80Pct).toEqual(["A-driver", "Z-driver"]);
  });
});

describe("elasticity — the ONE division, sign cases and guards", () => {
  test("signs: (%Δresult)/(%Δdriver) in all four quadrants", () => {
    expect(elasticity(50, 10, 25)).toBe(2.5);
    expect(elasticity(50, 10, -25)).toBe(-2.5);
    expect(elasticity(50, -10, 25)).toBe(-2.5);
    expect(elasticity(50, -10, -25)).toBe(2.5);
  });

  test("null-honest guards: zero/missing/junk inputs", () => {
    expect(elasticity(0, 10, 25)).toBeNull();
    expect(elasticity(null, 10, 25)).toBeNull();
    expect(elasticity(Number.NaN, 10, 25)).toBeNull();
    expect(elasticity(50, 0, 25)).toBeNull();
    expect(elasticity(50, null, 25)).toBeNull();
    expect(elasticity(50, Number.NaN, 25)).toBeNull();
    expect(elasticity(50, 10, null)).toBeNull();
    expect(elasticity(50, 10, Number.POSITIVE_INFINITY)).toBeNull();
  });

  test("a zero %Δresult is a legitimate elasticity of 0 (driver moved, result didn't)", () => {
    expect(elasticity(50, 10, 0)).toBe(0);
  });

  test("|%Δdriver| under the safeDiv floor (1e−9) → null (rounding dust, not a slope)", () => {
    expect(elasticity(50, 1e-12, 25)).toBeNull();
    expect(elasticity(50, 1e-8, 25)).toBe(2.5e9);
  });
});
