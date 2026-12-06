import { describe, expect, test } from "bun:test";
import {
  psi,
  cusumDetect,
  driftVerdict,
  assessFeatureDrift,
  PSI_MIN_PER_SIDE,
  PSI_SHARE_FLOOR,
  PSI_STABLE_MAX,
  PSI_SEVERE_ABOVE,
  CUSUM_DEFAULT_SLACK,
  CUSUM_DEFAULT_THRESHOLD,
  CUSUM_MIN_N,
  type DriftPoint,
} from "../../src/lib/engine/feature-drift";
import { mulberry32, gauss } from "../helpers/rng";

describe("psi — the known answers", () => {
  test("identical samples ⇒ EXACTLY 0 (every bin term vanishes)", () => {
    const x = gauss(42, 600);
    expect(psi(x, x)).toBe(0);

    const shuffled = [...x].reverse();
    expect(psi(x, shuffled)).toBe(0);

    expect(psi(x, x, 4)).toBe(0);
    expect(psi(x, x, 2)).toBe(0);
  });

  test("a 2σ location shift on normal-ish data ⇒ PSI > 0.25 (the major-shift line)", () => {
    const a = gauss(42, 600);
    const b = gauss(1337, 600).map((v) => v + 2);
    const p = psi(a, b)!;
    expect(p).toBeGreaterThan(PSI_SEVERE_ABOVE);
    expect(p).toBeLessThan(100);
    expect(driftVerdict(p)).toBe("SEVERE");
  });

  test("a small (0.2σ) shift stays on the stable side of the breakpoints", () => {
    const a = gauss(42, 600);
    const b = gauss(1337, 600).map((v) => v + 0.2);
    const p = psi(a, b)!;
    expect(p).toBeLessThan(PSI_STABLE_MAX);
    expect(driftVerdict(p)).toBe("STABLE");
  });

  test("uniform vs bimodal ⇒ a major shift (all the mass left the outer bins)", () => {
    const rng = mulberry32(7);
    const uni = Array.from({ length: 1000 }, () => rng());
    const bim = Array.from({ length: 1000 }, (_, i) =>
      (i % 2 === 0 ? 0.25 : 0.75) + (rng() - 0.5) * 0.1,
    );
    const p = psi(uni, bim)!;
    expect(p).toBeGreaterThan(PSI_SEVERE_ABOVE);
    expect(driftVerdict(p)).toBe("SEVERE");
  });

  test("refusal floors: fewer than 8 finite observations on EITHER side ⇒ null", () => {
    expect(PSI_MIN_PER_SIDE).toBe(8);
    expect(psi([], [])).toBeNull();
    expect(psi([1, 2, 3, 4, 5, 6, 7], [1, 2, 3, 4, 5, 6, 7])).toBeNull();
    expect(psi(Array.from({ length: 12 }, (_, i) => i), Array.from({ length: 7 }, (_, i) => i))).toBeNull();

    const withJunk = [1, 2, 3, 4, Number.NaN, 6, 7, 8, 9, 10, 11, 12];
    expect(psi(withJunk, [1, 2, 3, 4, 5, 6, 7, 8])).toBeTypeOf("number");
  });

  test("degenerate: both sides constant at the SAME value ⇒ exactly 0", () => {
    expect(psi([5, 5, 5, 5, 5, 5, 5, 5], [5, 5, 5, 5, 5, 5, 5, 5])).toBe(0);
  });

  test("degenerate: both sides constant at DIFFERENT values ⇒ the floored total-shift PSI (never 'stable')", () => {
    const p = psi([5, 5, 5, 5, 5, 5, 5, 5], [7, 7, 7, 7, 7, 7, 7, 7])!;

    expect(p).toBeGreaterThan(20);
    expect(driftVerdict(p)).toBe("SEVERE");
    expect(PSI_SHARE_FLOOR).toBe(1e-6);
  });

  test("one side constant, the other spread ⇒ a major shift, honestly measured", () => {

    const p = psi([5, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5], Array.from({ length: 12 }, (_, i) => i + 1))!;
    expect(p).toBeGreaterThan(5);
    expect(driftVerdict(p)).toBe("SEVERE");
  });

  test("determinism: the same inputs give the bit-identical PSI", () => {
    const a = gauss(42, 200);
    const b = gauss(1337, 200);
    expect(psi(a, b)).toBe(psi(a, b));
  });
});

describe("cusumDetect — the change detector", () => {
  test("refusal floors: fewer than 5 finite values ⇒ not detected, honest zeros", () => {
    expect(CUSUM_MIN_N).toBe(5);
    expect(cusumDetect([1, 2, 3, 4])).toEqual({ detected: false, firstIdx: null, maxStat: 0 });
    expect(cusumDetect([])).toEqual({ detected: false, firstIdx: null, maxStat: 0 });
  });

  test("a constant stream ⇒ not detected (zero dispersion — nothing to accumulate)", () => {
    expect(cusumDetect([5, 5, 5, 5, 5, 5])).toEqual({ detected: false, firstIdx: null, maxStat: 0 });
  });

  test("a clean deterministic stream ⇒ not detected, maxStat hand-derived at 0.5", () => {

    const alt = Array.from({ length: 120 }, (_, i) => (i % 2 === 0 ? -1 : 1));
    const r = cusumDetect(alt);
    expect(r.detected).toBe(false);
    expect(r.firstIdx).toBeNull();
    expect(r.maxStat).toBe(0.5);
  });

  test("a clean seeded-noise stream ⇒ not detected (the detector's quiet case)", () => {

    const clean = gauss(1, 120);
    expect(cusumDetect(clean).detected).toBe(false);
  });

  test("a mean shift injected at index k = 20 ⇒ detected with firstIdx ≥ k (hand-derived at 22)", () => {

    const xs = [...Array.from({ length: 20 }, () => 0), ...Array.from({ length: 20 }, () => 3)];
    const r = cusumDetect(xs);
    expect(r.detected).toBe(true);
    expect(r.firstIdx).toBe(22);
    expect(r.firstIdx!).toBeGreaterThanOrEqual(20);
    expect(r.maxStat).toBeCloseTo(30, 10);
  });

  test("a DOWNWARD mean shift is caught by the mirrored accumulator", () => {
    const xs = [...Array.from({ length: 20 }, () => 0), ...Array.from({ length: 20 }, () => -3)];
    const r = cusumDetect(xs);
    expect(r.detected).toBe(true);
    expect(r.firstIdx).toBe(22);
    expect(r.maxStat).toBeCloseTo(30, 10);
  });

  test("a noisy shift at k = 20 ⇒ detected, firstIdx ≥ k (the realistic shape)", () => {
    const rng = mulberry32(99);
    const xs = [
      ...Array.from({ length: 20 }, () => rng() * 2 - 1),
      ...Array.from({ length: 20 }, () => rng() * 2 - 1 + 3),
    ];
    const r = cusumDetect(xs);
    expect(r.detected).toBe(true);
    expect(r.firstIdx!).toBeGreaterThanOrEqual(20);
  });

  test("slack behaviour: a slack that swallows the per-step drift ⇒ nothing accumulates", () => {
    const xs = [...Array.from({ length: 20 }, () => 0), ...Array.from({ length: 20 }, () => 3)];

    const r = cusumDetect(xs, 2.5, 4);
    expect(r).toEqual({ detected: false, firstIdx: null, maxStat: 0 });
  });

  test("slack behaviour: a bigger slack DELAYS the alarm (still detected, later)", () => {
    const xs = [...Array.from({ length: 20 }, () => 0), ...Array.from({ length: 40 }, () => 3)];
    const fast = cusumDetect(xs, 0.5, 4);
    const slow = cusumDetect(xs, 1.5, 4);
    expect(fast.detected).toBe(true);
    expect(slow.detected).toBe(true);
    expect(slow.firstIdx!).toBeGreaterThan(fast.firstIdx!);
  });

  test("threshold behaviour: a higher bar ⇒ the same run stays quiet, but the excursion is still reported", () => {
    const xs = [...Array.from({ length: 20 }, () => 0), ...Array.from({ length: 20 }, () => 3)];
    const r = cusumDetect(xs, 0.5, 100);
    expect(r.detected).toBe(false);
    expect(r.firstIdx).toBeNull();
    expect(r.maxStat).toBeCloseTo(30, 10);
  });

  test("non-finite entries are dropped, never interpolated (indices over the finite subsequence)", () => {

    const xs = [
      ...Array.from({ length: 20 }, (_, i) => (i === 5 ? Number.NaN : 0)),
      ...Array.from({ length: 20 }, () => 3),
    ];
    const r = cusumDetect(xs);
    expect(r.detected).toBe(true);
    expect(r.firstIdx).toBe(22);
  });

  test("determinism: identical runs give identical detections", () => {
    const rng = mulberry32(99);
    const xs = [...Array.from({ length: 20 }, () => rng() * 2 - 1), ...Array.from({ length: 20 }, () => rng() * 2 - 1 + 3)];
    expect(JSON.stringify(cusumDetect(xs))).toBe(JSON.stringify(cusumDetect(xs)));
    expect(CUSUM_DEFAULT_SLACK).toBe(0.5);
    expect(CUSUM_DEFAULT_THRESHOLD).toBe(4);
  });
});

describe("driftVerdict — the industry-standard breakpoints", () => {
  test("the named boundaries: < 0.1 stable · 0.1–0.25 moderate · > 0.25 severe", () => {
    expect(PSI_STABLE_MAX).toBe(0.1);
    expect(PSI_SEVERE_ABOVE).toBe(0.25);
    expect(driftVerdict(null)).toBe("UNKNOWN");
    expect(driftVerdict(Number.NaN)).toBe("UNKNOWN");
    expect(driftVerdict(0)).toBe("STABLE");
    expect(driftVerdict(0.0999)).toBe("STABLE");
    expect(driftVerdict(0.1)).toBe("MODERATE");
    expect(driftVerdict(0.2499)).toBe("MODERATE");
    expect(driftVerdict(0.25)).toBe("MODERATE");
    expect(driftVerdict(0.2501)).toBe("SEVERE");
    expect(driftVerdict(3)).toBe("SEVERE");
  });
});

describe("assessFeatureDrift — the row builder", () => {

  const PATTERN = [-0.5, 0.5, -0.3, 0.3];

  test("a stable series ⇒ PSI 0, STABLE, CUSUM quiet, the note in plain English", () => {
    const series: DriftPoint[] = Array.from({ length: 40 }, (_, i) => ({
      atMs: i * 86_400_000,
      value: 10 + PATTERN[i % 4],
    }));
    const row = assessFeatureDrift(series, "pe");
    expect(row.feature).toBe("pe");
    expect(row.n).toBe(40);
    expect(row.psi).toBe(0);
    expect(row.verdict).toBe("STABLE");
    expect(row.cusumDetected).toBe(false);
    expect(row.cusumFirstIdx).toBeNull();
    expect(row.note).toContain("split at the median timestamp");
    expect(row.note).toContain("20 old / 20 new");
    expect(row.note).toContain("PSI 0.000");
    expect(row.note).toContain("CUSUM quiet");
  });

  test("a shifted series (level +3 after index 20) ⇒ SEVERE + CUSUM alarmed at/after the split", () => {
    const series: DriftPoint[] = Array.from({ length: 40 }, (_, i) => ({
      atMs: i * 86_400_000,
      value: i < 20 ? PATTERN[i % 4] : PATTERN[i % 4] + 3,
    }));
    const row = assessFeatureDrift(series, "momentumScore");
    expect(row.n).toBe(40);
    expect(row.psi!).toBeGreaterThan(PSI_SEVERE_ABOVE);
    expect(row.verdict).toBe("SEVERE");
    expect(row.cusumDetected).toBe(true);
    expect(row.cusumFirstIdx!).toBeGreaterThanOrEqual(20);
    expect(row.note).toContain("CUSUM alarmed at index");
  });

  test("null values are dropped from n (never zeroed, never interpolated)", () => {
    const series: DriftPoint[] = Array.from({ length: 40 }, (_, i) => ({
      atMs: i * 86_400_000,
      value: i % 3 === 0 ? null : PATTERN[i % 4] + 10,
    }));
    expect(assessFeatureDrift(series, "x").n).toBe(26);
  });

  test("a thin series ⇒ PSI abstains (null) and the verdict says UNKNOWN", () => {
    const series: DriftPoint[] = Array.from({ length: 6 }, (_, i) => ({
      atMs: i * 86_400_000,
      value: 10 + PATTERN[i % 4],
    }));
    const row = assessFeatureDrift(series, "pe");
    expect(row.n).toBe(6);
    expect(row.psi).toBeNull();
    expect(row.verdict).toBe("UNKNOWN");
    expect(row.note).toContain("PSI abstains");
    expect(row.note).toContain("fewer than 8 finite observations on a side");
  });

  test("a constant feature ⇒ PSI 0 with the degenerate-constancy note (never a measured stability)", () => {
    const series: DriftPoint[] = Array.from({ length: 40 }, (_, i) => ({
      atMs: i * 86_400_000,
      value: 5,
    }));
    const row = assessFeatureDrift(series, "pe");
    expect(row.psi).toBe(0);
    expect(row.verdict).toBe("STABLE");
    expect(row.cusumDetected).toBe(false);
    expect(row.note).toContain("constant on both halves");
    expect(row.note).toContain("not a measured stability");
  });

  test("a constant feature that CHANGED between the halves ⇒ the total-shift pathway is named", () => {
    const series: DriftPoint[] = Array.from({ length: 40 }, (_, i) => ({
      atMs: i * 86_400_000,
      value: i < 20 ? 5 : 7,
    }));
    const row = assessFeatureDrift(series, "pe");
    expect(row.psi!).toBeGreaterThan(20);
    expect(row.verdict).toBe("SEVERE");
    expect(row.note).toContain("DIFFERENT values");
    expect(row.note).toContain("total location shift");
  });

  test("the split is by TIME, not by array order (a shuffled input gives the same halves)", () => {
    const chronological: DriftPoint[] = Array.from({ length: 40 }, (_, i) => ({
      atMs: i * 86_400_000,
      value: 10 + PATTERN[i % 4],
    }));
    const shuffled = [...chronological].reverse();
    expect(assessFeatureDrift(shuffled, "pe").psi).toBe(0);
    expect(assessFeatureDrift(shuffled, "pe").note).toBe(assessFeatureDrift(chronological, "pe").note);
  });

  test("the default feature name is the empty string (the route passes its own)", () => {
    const series: DriftPoint[] = Array.from({ length: 20 }, (_, i) => ({
      atMs: i * 86_400_000,
      value: PATTERN[i % 4] + 10,
    }));
    expect(assessFeatureDrift(series).feature).toBe("");
  });
});
