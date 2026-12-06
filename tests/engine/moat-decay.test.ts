import { describe, expect, test } from "bun:test";
import {
  computeMoatDecay,
  MOAT_DECAY_HHI_TIP_MARGIN_POINTS,
  MOAT_DECAY_MIN_YEARS,
  MOAT_DECAY_WEIGHTS,
} from "../../src/lib/engine/moat-decay";
import { industryHhiTrend } from "../../src/lib/engine/industry-hhi";

describe("computeMoatDecay — the pinned constants", () => {
  test("the honest-year floor and the frozen weights", () => {
    expect(MOAT_DECAY_MIN_YEARS).toBe(5);
    expect(MOAT_DECAY_WEIGHTS).toEqual({
      fade: 0.45,
      slope: 0.35,
      persistence: 0.2,
    });
  });
});

describe("computeMoatDecay — the durable series (25,26,24,25,26,25)", () => {
  test("DURABLE, score pinned at 95.3", () => {

    const r = computeMoatDecay({ returnsSeriesPct: [25, 26, 24, 25, 26, 25] })!;
    expect(r).not.toBeNull();
    expect(r.honestYears).toBe(6);
    expect(r.fadePp).toBe(0);
    expect(r.slopePpPerYear).toBe(0.03);
    expect(r.persistencePct).toBe(100);
    expect(r.moatDecayScore).toBe(95.3);
    expect(r.verdict).toBe("DURABLE");

    expect(
      r.reasons.some((s) => s.startsWith("Thin window: 6 honest years")),
    ).toBe(true);
  });
});

describe("computeMoatDecay — the fader (30,28,25,22,18,15)", () => {
  test("fadePp pinned at −10.0 (median arithmetic), FADING at 31.7", () => {

    const r = computeMoatDecay({ returnsSeriesPct: [30, 28, 25, 22, 18, 15] })!;
    expect(r).not.toBeNull();
    expect(r.fadePp).toBe(-10);
    expect(r.slopePpPerYear).toBe(-3.09);
    expect(r.persistencePct).toBe(83.3);
    expect(r.moatDecayScore).toBe(31.7);
    expect(r.verdict).toBe("FADING");

    expect(
      r.reasons.some(
        (s) =>
          s.includes("first-3-year median 28.0% vs last-3-year median 18.0%") &&
          s.includes("= -10.0 pp"),
      ),
    ).toBe(true);
  });
});

describe("computeMoatDecay — the collapsor (30,28,20,10,5,2)", () => {
  test("COLLAPSING, score pinned at 0", () => {

    const r = computeMoatDecay({ returnsSeriesPct: [30, 28, 20, 10, 5, 2] })!;
    expect(r).not.toBeNull();
    expect(r.fadePp).toBe(-23);
    expect(r.slopePpPerYear).toBe(-6.26);
    expect(r.persistencePct).toBe(0);
    expect(r.moatDecayScore).toBe(0);
    expect(r.verdict).toBe("COLLAPSING");
  });
});

describe("computeMoatDecay — the DATA THIN refusal (conflicting legs, 5–7 years)", () => {
  test("a V-shape in the thin window certifies no verdict, score still reported", () => {

    const r = computeMoatDecay({ returnsSeriesPct: [30, 28, 4, 3, 22, 40] })!;
    expect(r).not.toBeNull();
    expect(r.fadePp).toBe(-6);
    expect(r.slopePpPerYear).toBe(0.89);
    expect(r.persistencePct).toBe(50);
    expect(r.moatDecayScore).toBe(72);
    expect(r.verdict).toBe("DATA THIN");
    expect(
      r.reasons.some((s) => s.includes("point in OPPOSITE directions")),
    ).toBe(true);
  });

  test("the SAME conflicting shape at 8+ honest years takes the ladder (no DATA THIN past the thin band)", () => {

    const r = computeMoatDecay({
      returnsSeriesPct: [30, 28, 4, 3, 22, 40, 41, 42],
    })!;
    expect(r).not.toBeNull();
    expect(r.verdict).toBe("DURABLE");
    expect(r.fadePp).toBe(13);
    expect(r.slopePpPerYear).toBe(3.29);
    expect(r.persistencePct).toBe(37.5);
    expect(r.moatDecayScore).toBe(87.5);
  });
});

describe("computeMoatDecay — gap years elapse honestly (the x = original index law)", () => {
  test("the fader's VALUES with two hollow years: slope −2.22, not the compressed −3.09", () => {

    const r = computeMoatDecay({
      returnsSeriesPct: [30, NaN, 28, 25, 22, NaN, 18, 15],
      labels: [
        "FY2020",
        "FY2021",
        "FY2022",
        "FY2023",
        "FY2024",
        "FY2025",
        "FY2026",
        "FY2027",
      ],
    })!;
    expect(r).not.toBeNull();
    expect(r.honestYears).toBe(6);
    expect(r.fadePp).toBe(-10);
    expect(r.slopePpPerYear).toBe(-2.22);
    expect(r.persistencePct).toBe(83.3);
    expect(r.moatDecayScore).toBe(39.5);
    expect(r.verdict).toBe("FADING");

    expect(
      r.reasons.some(
        (s) =>
          s.startsWith("Window: 6 honest ROCE years FY2020–FY2027") &&
          s.includes("2 gap years skipped, never interpolated"),
      ),
    ).toBe(true);
  });

  test("mismatched labels are ignored (an untrustworthy mapping is never trusted halfway)", () => {
    const r = computeMoatDecay({
      returnsSeriesPct: [25, 26, 24, 25, 26, 25],
      labels: ["FY2020"],
    })!;
    expect(
      r.reasons.some((s) => s.startsWith("Window: 6 honest ROCE years.")),
    ).toBe(true);
    expect(r.reasons.some((s) => s.includes("FY2020"))).toBe(false);
  });

  test("financial: true names ROE in the window reason", () => {
    const r = computeMoatDecay({
      returnsSeriesPct: [25, 26, 24, 25, 26, 25],
      financial: true,
    })!;
    expect(r.reasons.some((s) => s.includes("honest ROE years"))).toBe(true);
  });
});

describe("computeMoatDecay — the 5-year boundary and the n=5 window overlap", () => {
  test("exactly 5 honest years computes (the floor is < 5, not ≤ 5)", () => {

    const r = computeMoatDecay({ returnsSeriesPct: [25, 26, 24, 25, 26] })!;
    expect(r).not.toBeNull();
    expect(r.honestYears).toBe(5);
    expect(r.fadePp).toBe(0);
    expect(r.slopePpPerYear).toBe(0.1);
    expect(r.persistencePct).toBe(100);
    expect(r.moatDecayScore).toBe(96);
    expect(r.verdict).toBe("DURABLE");

    expect(r.reasons.some((s) => s.includes("share the middle year"))).toBe(
      true,
    );
  });
});

describe("computeMoatDecay — the null persistence leg (median exactly 0)", () => {
  test("weight redistributed, not guessed: (5,−5,0,4,−4) → 82.5", () => {

    const r = computeMoatDecay({ returnsSeriesPct: [5, -5, 0, 4, -4] })!;
    expect(r).not.toBeNull();
    expect(r.persistencePct).toBeNull();
    expect(r.fadePp).toBe(0);
    expect(r.slopePpPerYear).toBe(-0.9);
    expect(r.moatDecayScore).toBe(82.5);
    expect(r.verdict).toBe("DURABLE");
    expect(
      r.reasons.some((s) =>
        s.includes("median is 0.0%, so a ±30% relative band is degenerate"),
      ),
    ).toBe(true);
  });
});

describe("computeMoatDecay — 8-year ladder vectors (past the thin band)", () => {
  test("the 8-year durable: (25,26,24,25,26,25,24,25) → 94.3 DURABLE", () => {

    const r = computeMoatDecay({
      returnsSeriesPct: [25, 26, 24, 25, 26, 25, 24, 25],
    })!;
    expect(r).not.toBeNull();
    expect(r.honestYears).toBe(8);
    expect(r.verdict).toBe("DURABLE");
    expect(r.fadePp).toBe(0);
    expect(r.slopePpPerYear).toBe(-0.07);
    expect(r.persistencePct).toBe(100);
    expect(r.moatDecayScore).toBe(94.3);

    expect(r.reasons.some((s) => s.startsWith("Thin window:"))).toBe(false);
  });

  test("the 8-year fader: (30,28,25,22,18,15,14,13) → 19.0 COLLAPSING", () => {

    const r = computeMoatDecay({
      returnsSeriesPct: [30, 28, 25, 22, 18, 15, 14, 13],
    })!;
    expect(r).not.toBeNull();
    expect(r.fadePp).toBe(-14);
    expect(r.slopePpPerYear).toBe(-2.65);
    expect(r.persistencePct).toBe(62.5);
    expect(r.moatDecayScore).toBe(19);
    expect(r.verdict).toBe("COLLAPSING");
  });
});

describe("computeMoatDecay — hostile inputs (honest refusals)", () => {
  test("all-null series → null", () => {
    expect(
      computeMoatDecay({
        returnsSeriesPct: [null, null, null, null, null, null],
      }),
    ).toBeNull();
  });

  test("4 honest years → null (the floor is 5)", () => {
    expect(computeMoatDecay({ returnsSeriesPct: [25, 26, 24, 25] })).toBeNull();
  });

  test("NaN entries hollow the series below the floor → null", () => {

    expect(
      computeMoatDecay({ returnsSeriesPct: [25, NaN, 26, 24, 25] }),
    ).toBeNull();
  });

  test("empty series → null", () => {
    expect(computeMoatDecay({ returnsSeriesPct: [] })).toBeNull();
  });

  test("nulls plus a valid 5-year core still compute — and the trend leg honours the SHIFTED indices", () => {

    const r = computeMoatDecay({
      returnsSeriesPct: [null, 25, null, 26, 24, 25, 26, null],
    })!;
    expect(r).not.toBeNull();
    expect(r.honestYears).toBe(5);
    expect(r.slopePpPerYear).toBe(0.08);
    expect(r.moatDecayScore).toBe(95.8);
    expect(r.verdict).toBe("DURABLE");
  });
});

describe("computeMoatDecay — the 7-g industry-HHI overlay (optional input)", () => {

  const consolidating = industryHhiTrend([
    { year: 2024, shares: [0.4, 0.35, 0.25] },
    { year: 2025, shares: [0.45, 0.33, 0.22] },
    { year: 2026, shares: [0.5, 0.3, 0.2] },
  ])!;
  const fragmenting = industryHhiTrend([
    { year: 2024, shares: [0.5, 0.3, 0.2] },
    { year: 2025, shares: [0.45, 0.33, 0.22] },
    { year: 2026, shares: [0.4, 0.35, 0.25] },
  ])!;

  test("the pinned fixtures: the margin constant and the two trend vectors", () => {
    expect(MOAT_DECAY_HHI_TIP_MARGIN_POINTS).toBe(5);
    expect(consolidating.verdict).toBe("consolidating");
    expect(consolidating.hhiFirst).toBe(3450);
    expect(consolidating.hhiLast).toBe(3800);
    expect(consolidating.deltaPoints).toBe(350);
    expect(consolidating.slopePerYear).toBe(175);
    expect(fragmenting.verdict).toBe("fragmenting");
    expect(fragmenting.hhiFirst).toBe(3800);
    expect(fragmenting.hhiLast).toBe(3450);
    expect(fragmenting.deltaPoints).toBe(-350);
  });

  test("(a) the optional-input law: absent ≡ null, byte-identical", () => {

    const series = [26, 25, 24, 22, 21, 19];
    const absent = computeMoatDecay({ returnsSeriesPct: series })!;
    const nullInput = computeMoatDecay({ returnsSeriesPct: series, industryHhiTrend: null })!;
    expect(absent).not.toBeNull();
    expect(nullInput).toEqual(absent);
    expect(absent.consolidationRead).toBeNull();
    expect(nullInput.consolidationRead).toBeNull();

    expect(absent.reasons.some((s) => s.startsWith("Industry HHI:"))).toBe(false);
    expect(nullInput.reasons.some((s) => s.startsWith("Industry HHI:"))).toBe(false);

    expect(absent.fadePp).toBe(-4);
    expect(absent.slopePpPerYear).toBe(-1.4);
    expect(absent.persistencePct).toBe(100);
    expect(absent.moatDecayScore).toBe(69);
    expect(absent.verdict).toBe("SLOW FADE");
  });

  test("(b) consolidating + healthy base: the read names consolidation, the verdict never weakens", () => {

    const r = computeMoatDecay({
      returnsSeriesPct: [25, 26, 24, 25, 26, 25],
      industryHhiTrend: consolidating,
    })!;
    expect(r.consolidationRead).not.toBeNull();
    expect(r.consolidationRead).toContain("consolidated");
    expect(r.consolidationRead).toContain("3450");
    expect(r.consolidationRead).toContain("3800");
    expect(r.consolidationRead).toContain("moats strengthening");
    expect(r.verdict).toBe("DURABLE");
    expect(r.moatDecayScore).toBe(95.3);
    expect(r.reasons.some((s) => s.startsWith("Industry HHI:"))).toBe(true);
    expect(r.reasons.some((s) => s.includes("already the top rung"))).toBe(true);
  });

  test("consolidating + MARGINAL slow fade (69.0, within 5 of the 70 bar) tips ONE notch to DURABLE — loudly", () => {

    const r = computeMoatDecay({
      returnsSeriesPct: [26, 25, 24, 22, 21, 19],
      industryHhiTrend: consolidating,
    })!;
    expect(r.verdict).toBe("DURABLE");
    expect(r.moatDecayScore).toBe(69);
    expect(r.consolidationRead).toContain("consolidated");
    expect(r.reasons.some((s) => s.includes("SLOW FADE → DURABLE"))).toBe(true);
    expect(r.reasons.some((s) => s.includes("the ladder alone said SLOW FADE"))).toBe(true);
    expect(r.reasons.some((s) => s.includes("score itself is unchanged"))).toBe(true);
  });

  test("consolidating + DEEP-BAND slow fade (54.7, > 5 pts below the bar) does NOT flip", () => {

    const r = computeMoatDecay({
      returnsSeriesPct: [30, 26, 24, 22, 21, 18],
      industryHhiTrend: consolidating,
    })!;
    expect(r.verdict).toBe("SLOW FADE");
    expect(r.moatDecayScore).toBe(54.7);
    expect(r.consolidationRead).toContain("consolidated");
    expect(r.reasons.some((s) => s.includes("never jumps a deep band"))).toBe(true);
  });

  test("consolidating + weak base: the read is reported, the verdict is NOT rescued", () => {

    const r = computeMoatDecay({
      returnsSeriesPct: [30, 28, 25, 22, 18, 15],
      industryHhiTrend: consolidating,
    })!;
    expect(r.verdict).toBe("FADING");
    expect(r.consolidationRead).toContain("consolidated");
    expect(r.reasons.some((s) => s.includes("never rescues a weak one"))).toBe(true);
  });

  test("(c) fragmenting + weak base: the read says competition intensifying", () => {

    const r = computeMoatDecay({
      returnsSeriesPct: [30, 28, 25, 22, 17, 12],
      industryHhiTrend: fragmenting,
    })!;
    expect(r.consolidationRead).toContain("fragmented");
    expect(r.consolidationRead).toContain("competition intensifying");
    expect(r.verdict).toBe("COLLAPSING");
    expect(r.moatDecayScore).toBe(28.7);
    expect(r.reasons.some((s) => s.includes("FADING → COLLAPSING"))).toBe(true);
  });

  test("fragmenting + DEEP-BAND fading (31.7, > 5 pts above the 25 bar) does NOT flip", () => {
    const r = computeMoatDecay({
      returnsSeriesPct: [30, 28, 25, 22, 18, 15],
      industryHhiTrend: fragmenting,
    })!;
    expect(r.verdict).toBe("FADING");
    expect(r.consolidationRead).toContain("competition intensifying");
    expect(r.reasons.some((s) => s.includes("does not pile on"))).toBe(true);
  });

  test("fragmenting + healthy base: the risk is reported, the verdict is not condemned", () => {
    const r = computeMoatDecay({
      returnsSeriesPct: [25, 26, 24, 25, 26, 25],
      industryHhiTrend: fragmenting,
    })!;
    expect(r.verdict).toBe("DURABLE");
    expect(r.moatDecayScore).toBe(95.3);
    expect(r.consolidationRead).toContain("competition intensifying");
    expect(r.reasons.some((s) => s.includes("does not condemn a healthy read"))).toBe(true);
  });

  test("(d) insufficient-data verdict: consolidationRead null, result byte-identical to the absent call", () => {

    const insufficient = industryHhiTrend([
      { year: 2024, shares: [0.5, 0.3, 0.2] },
      { year: 2025, shares: [0.45, 0.33, 0.22] },
    ])!;
    expect(insufficient.verdict).toBe("insufficient-data");
    const series = [26, 25, 24, 22, 21, 19];
    const base = computeMoatDecay({ returnsSeriesPct: series })!;
    const r = computeMoatDecay({ returnsSeriesPct: series, industryHhiTrend: insufficient })!;
    expect(r.consolidationRead).toBeNull();
    expect(r).toEqual(base);
  });

  test("a directional HHI never un-refuses a DATA THIN verdict", () => {

    const r = computeMoatDecay({
      returnsSeriesPct: [30, 28, 4, 3, 22, 40],
      industryHhiTrend: consolidating,
    })!;
    expect(r.verdict).toBe("DATA THIN");
    expect(r.moatDecayScore).toBe(72);
    expect(r.consolidationRead).toContain("consolidated");
    expect(r.reasons.some((s) => s.includes("DATA THIN refusal stands"))).toBe(true);
  });

  test("a STABLE HHI verdict: the read reports the hold, nothing moves", () => {

    const stable = industryHhiTrend([
      { year: 2024, shares: [0.25, 0.25, 0.25, 0.25] },
      { year: 2025, shares: [0.26, 0.25, 0.25, 0.24] },
      { year: 2026, shares: [0.25, 0.25, 0.26, 0.24] },
    ])!;
    expect(stable.verdict).toBe("stable");
    const r = computeMoatDecay({
      returnsSeriesPct: [26, 25, 24, 22, 21, 19],
      industryHhiTrend: stable,
    })!;
    expect(r.verdict).toBe("SLOW FADE");
    expect(r.moatDecayScore).toBe(69);
    expect(r.consolidationRead).toContain("stable");
    expect(r.reasons.some((s) => s.startsWith("Industry HHI:"))).toBe(true);
  });
});
