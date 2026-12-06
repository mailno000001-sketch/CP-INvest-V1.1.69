import { describe, expect, test } from "bun:test";
import { fDistUpperTail, grangerCausality, grangerMatrix, studentTTwoSidedP } from "../../src/lib/engine/granger";
import { gauss } from "../helpers/rng";

function cumsum(xs: number[]): number[] {
  let s = 0;
  return xs.map((v) => (s += v));
}

function causationPair(): { x: number[]; y: number[] } {
  const x = cumsum(gauss(42, 400));
  const eps = gauss(1337, 400);
  const y: number[] = new Array(400);
  y[0] = eps[0];
  for (let t = 1; t < 400; t++) y[t] = 0.5 * x[t - 1] + eps[t];
  return { x, y };
}

describe("fDistUpperTail — the known answers", () => {
  test("F(1,60) at 4.00 ≈ 0.0503; F(2,100) at 2.76 ≈ 0.0676 (table values, generous tolerances)", () => {

    const p1 = fDistUpperTail(4.0, 1, 60);
    expect(p1).not.toBeNull();
    expect(Math.abs(p1! - 0.0503)).toBeLessThan(0.002);
    const p2 = fDistUpperTail(2.76, 2, 100);
    expect(p2).not.toBeNull();
    expect(Math.abs(p2! - 0.0676)).toBeLessThan(0.003);
  });

  test("f = 0 → exactly 1; f < 0 → null (the F statistic is non-negative by construction)", () => {
    expect(fDistUpperTail(0, 5, 5)).toBe(1);
    expect(fDistUpperTail(-1, 5, 5)).toBeNull();
  });

  test("junk degrees of freedom and non-finite f → null, never a fabricated probability", () => {
    expect(fDistUpperTail(4, 0, 60)).toBeNull();
    expect(fDistUpperTail(4, 1, -2)).toBeNull();
    expect(fDistUpperTail(Number.NaN, 1, 60)).toBeNull();
    expect(fDistUpperTail(Number.POSITIVE_INFINITY, 1, 60)).toBeNull();
  });

  test("the tail is monotone in f and lives in (0, 1]", () => {
    const p1 = fDistUpperTail(1, 2, 100)!;
    const p2 = fDistUpperTail(2, 2, 100)!;
    const p3 = fDistUpperTail(5, 2, 100)!;
    expect(p1).toBeGreaterThan(p2);
    expect(p2).toBeGreaterThan(p3);
    expect(p1).toBeLessThanOrEqual(1);
    expect(p3).toBeGreaterThan(0);
    expect(p3).toBeLessThan(0.01);
  });
});

describe("grangerCausality — true lagged causation (seed 42)", () => {
  test("y built on x's lag: verdict causes, p < 0.05, F pinned at 141.42", () => {
    const { x, y } = causationPair();
    const r = grangerCausality(x, y, 2);
    expect(r.verdict).toBe("causes");
    expect(r.pValue).not.toBeNull();
    expect(r.pValue!).toBeLessThan(0.05);
    expect(r.significant).toBe(true);
    expect(r.lagUsed).toBe(2);
    expect(r.n).toBe(398);
    expect(r.fStat).toBeCloseTo(141.422911, 4);

    expect(r.note).toContain("NOT causation");
  });

  test("the REVERSE direction is honestly no-evidence — precedence runs one way", () => {

    const { x, y } = causationPair();
    const rev = grangerCausality(y, x, 2);
    expect(rev.verdict).toBe("no-evidence");
    expect(rev.pValue!).toBeGreaterThanOrEqual(0.05);
    expect(rev.significant).toBe(false);
  });
});

describe("grangerCausality — independence (seed 7)", () => {
  test("two independent walks from one seeded stream: verdict no-evidence, p ≥ 0.05", () => {

    const g = gauss(7, 800);
    const x2 = cumsum(g.slice(0, 400));
    const y2 = cumsum(g.slice(400));
    const r = grangerCausality(x2, y2, 2);
    expect(r.verdict).toBe("no-evidence");
    expect(r.pValue).not.toBeNull();
    expect(r.pValue!).toBeGreaterThanOrEqual(0.05);
    expect(r.significant).toBe(false);
    expect(r.fStat).not.toBeNull();
    expect(r.n).toBe(398);
  });
});

describe("grangerCausality — the honest abstentions and refusals", () => {
  test("n = 10 at lag 5: below the 3·L+15 floor → insufficient-data, null statistics", () => {
    const xs = Array.from({ length: 10 }, (_, i) => i + 1);
    const ys = xs.map((v) => 2 * v);
    const r = grangerCausality(xs, ys, 5);
    expect(r.verdict).toBe("insufficient-data");
    expect(r.fStat).toBeNull();
    expect(r.pValue).toBeNull();
    expect(r.significant).toBeNull();
    expect(r.lagUsed).toBe(5);
  });

  test("mismatched lengths → insufficient-data (no aligned pairs exist to lag)", () => {
    const r = grangerCausality([1, 2, 3], [1, 2], 1);
    expect(r.verdict).toBe("insufficient-data");
    expect(r.fStat).toBeNull();
    expect(r.note).toContain("differ in length");
  });

  test("a non-finite value fails the pair honestly — never dropped, never bridged", () => {
    const r = grangerCausality([1, Number.NaN, 3, 4, 5, 6], [1, 2, 3, 4, 5, 6], 1);
    expect(r.verdict).toBe("insufficient-data");
    expect(r.fStat).toBeNull();
    expect(r.note).toContain("index 1");
    const r2 = grangerCausality([1, 2, 3, 4, 5, 6], [1, 2, Number.POSITIVE_INFINITY, 4, 5, 6], 1);
    expect(r2.verdict).toBe("insufficient-data");
    expect(r2.note).toContain("EFFECT");
  });

  test("junk maxLag is refused, a fractional one floors — never silently repaired", () => {
    const a = cumsum(gauss(5, 30));
    const b = cumsum(gauss(6, 30));
    expect(grangerCausality(a, b, 0).verdict).toBe("insufficient-data");
    expect(grangerCausality(a, b, -2).verdict).toBe("insufficient-data");
    expect(grangerCausality(a, b, Number.NaN).lagUsed).toBe(0);
    const frac = grangerCausality(a, b, 2.7);
    expect(frac.lagUsed).toBe(2);
  });

  test("the minObs override: 18 design rows abstain under the default 21, run under an explicit 10", () => {
    const a = cumsum(gauss(5, 20));
    const b = cumsum(gauss(6, 20));
    const dflt = grangerCausality(a, b, 2);
    expect(dflt.verdict).toBe("insufficient-data");
    expect(dflt.fStat).toBeNull();
    const over = grangerCausality(a, b, 2, { minObs: 10 });
    expect(over.verdict).not.toBe("insufficient-data");
    expect(over.fStat).not.toBeNull();
    expect(over.pValue).not.toBeNull();
    expect(over.n).toBe(18);

    expect(grangerCausality(a, b, 2, { minObs: Number.NaN }).verdict).toBe("insufficient-data");
  });

  test("a degenerate effect (exactly its own AR) → null statistics, no-evidence, degeneracy named", () => {

    const y: number[] = [1];
    for (let t = 1; t < 40; t++) y.push(0.7 * y[t - 1]);
    const x = cumsum(gauss(10, 40));
    const r = grangerCausality(x, y, 1);
    expect(r.verdict).toBe("no-evidence");
    expect(r.fStat).toBeNull();
    expect(r.pValue).toBeNull();
    expect(r.significant).toBeNull();
    expect(r.note).toContain("machine zero");
  });

  test("determinism: identical inputs → bit-identical results, every field", () => {
    const { x, y } = causationPair();
    expect(JSON.stringify(grangerCausality(x, y, 2))).toBe(JSON.stringify(grangerCausality(x, y, 2)));
  });
});

describe("grangerMatrix — every ordered pair, self skipped, sorted", () => {
  test("3 series with the causation embedded: 6 rows, exactly one causes (macro→sector)", () => {
    const { x, y } = causationPair();
    const z = cumsum(gauss(99, 400));
    const rows = grangerMatrix(
      [
        { key: "macro", values: x },
        { key: "sector", values: y },
        { key: "noise", values: z },
      ],
      2,
    );

    expect(rows.length).toBe(6);
    expect(rows.every((r) => r.from !== r.to)).toBe(true);

    expect(rows.map((r) => `${r.from}->${r.to}`)).toEqual([
      "macro->noise",
      "macro->sector",
      "noise->macro",
      "noise->sector",
      "sector->macro",
      "sector->noise",
    ]);

    const fwd = rows.find((r) => r.from === "macro" && r.to === "sector")!;
    expect(fwd.verdict).toBe("causes");
    expect(fwd.pValue!).toBeLessThan(0.05);
    expect(fwd.significant).toBe(true);
    expect(rows.filter((r) => r.verdict === "causes").length).toBe(1);

    expect(rows.every((r) => r.n === 398 && r.lagUsed === 2 && typeof r.note === "string")).toBe(true);
  });

  test("self-pairs are absent even for duplicate-keyed or single-series input", () => {
    const a = cumsum(gauss(5, 40));
    expect(grangerMatrix([{ key: "solo", values: a }], 2)).toEqual([]);
    const two = grangerMatrix(
      [
        { key: "a", values: a },
        { key: "a", values: cumsum(gauss(6, 40)) },
      ],
      2,
    );
    expect(two.length).toBe(2);
    expect(two.every((r) => r.from === "a" && r.to === "a")).toBe(true);
  });
});

describe("studentTTwoSidedP — the ONE Student-t two-sided tail (I_{ν/(ν+t²)}(ν/2, 1/2))", () => {
  test("pinned against published t-table quantiles (independent literature anchors, not self-computed)", () => {

    expect(studentTTwoSidedP(2.0687, 23)!).toBeCloseTo(0.05, 4);
    expect(studentTTwoSidedP(1.7139, 23)!).toBeCloseTo(0.1, 4);
    expect(studentTTwoSidedP(2.8073, 23)!).toBeCloseTo(0.01, 4);

    expect(studentTTwoSidedP(12.706, 1)!).toBeCloseTo(0.05, 4);

    expect(studentTTwoSidedP(1.96, 1_000_000)!).toBeCloseTo(0.05, 4);
  });

  test("symmetry, boundaries and the honest refusals", () => {
    expect(studentTTwoSidedP(-2.0687, 23)!).toBeCloseTo(studentTTwoSidedP(2.0687, 23)!, 15);
    expect(studentTTwoSidedP(0, 23)).toBe(1);
    expect(studentTTwoSidedP(Number.POSITIVE_INFINITY, 23)).toBe(0);
    expect(studentTTwoSidedP(Number.NEGATIVE_INFINITY, 23)).toBe(0);
    expect(studentTTwoSidedP(Number.NaN, 23)).toBeNull();
    expect(studentTTwoSidedP(2, Number.NaN)).toBeNull();
    expect(studentTTwoSidedP(2, 0)).toBeNull();
    expect(studentTTwoSidedP(2, -5)).toBeNull();

    const p1 = studentTTwoSidedP(1.5, 23)!;
    const p2 = studentTTwoSidedP(2.5, 23)!;
    const p3 = studentTTwoSidedP(4, 23)!;
    expect(p1).toBeGreaterThan(p2);
    expect(p2).toBeGreaterThan(p3);
    expect(p3).toBeGreaterThan(0);
    expect(p1).toBeLessThanOrEqual(1);
  });
});
