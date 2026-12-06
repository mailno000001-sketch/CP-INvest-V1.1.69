import { describe, expect, test } from "bun:test";
import { computeMomentumScore } from "../../src/lib/engine/momentum-score";

function closes253(v231: number, v252: number, base = 100, fill = 100): number[] {
  const c: number[] = new Array(253).fill(fill);
  c[0] = base;
  c[231] = v231;
  c[252] = v252;
  return c;
}

function vols253(prior: number, recent: number): (number | null)[] {
  const v: (number | null)[] = new Array(253).fill(null);
  for (let i = 213; i <= 232; i++) v[i] = prior;
  for (let i = 233; i <= 252; i++) v[i] = recent;
  return v;
}

describe("momentum-score — null paths & partial data", () => {
  test("empty closes → score null, honest note, nothing estimated", () => {
    const r = computeMomentumScore({ closes: [] });
    expect(r.usable).toBe(false);
    expect(r.score).toBeNull();
    expect(r.verdict).toBeNull();
    expect(r.mom12_1Pct).toBeNull();
    expect(r.mom6mPct).toBeNull();
    expect(r.near52wHighPct).toBeNull();
    expect(r.honestyNotes.some((n) => n.includes("No stored closes"))).toBe(true);
  });

  test("252 closes (one short of the 12−1 window) → score null with the counting note", () => {
    const r = computeMomentumScore({ closes: new Array(252).fill(100) });
    expect(r.usable).toBe(false);
    expect(r.score).toBeNull();
    expect(r.honestyNotes.some((n) => n.includes("252 closes"))).toBe(true);

    expect(r.mom6mPct).toBe(0);
    expect(r.mom3mPct).toBe(0);
    expect(r.near52wHighPct).toBe(0);
  });

  test("100 closes → 6m/3m context present, pillar honestly null", () => {
    const c: number[] = new Array(100).fill(100);
    c[99] = 120;
    const r = computeMomentumScore({ closes: c });
    expect(r.mom6mPct).toBeNull();
    expect(r.mom3mPct).toBeCloseTo(20, 5);
    expect(r.mom12_1Pct).toBeNull();
    expect(r.score).toBeNull();
    expect(r.usable).toBe(false);
  });

  test("invalid closes (≤0, NaN) are dropped before any window is measured", () => {
    const r = computeMomentumScore({ closes: [100, -5, Number.NaN, 0, 101] });
    expect(r.mom12_1Pct).toBeNull();
    expect(r.near52wHighPct).not.toBeNull();
    expect(r.components.find((c) => c.key === "mom12_1Pct")?.value).toBeNull();
  });
});

describe("momentum-score — component math", () => {
  test("12−1 momentum uses close[t−21] / close[t−252] (not the latest close)", () => {

    const r = computeMomentumScore({ closes: closes253(150, 120) });
    expect(r.mom12_1Pct).toBeCloseTo(50, 6);
  });

  test("near-52w-high distance honours the live price override and reports fresh highs honestly", () => {

    const r = computeMomentumScore({ closes: closes253(150, 150), price: 200 });
    expect(r.near52wHighPct).toBeCloseTo((200 / 150 - 1) * 100, 2);
    expect(r.scoreBreakdown.near52wHighPts).toBe(10);
    expect(r.components.find((c) => c.key === "near52wHighPct")?.note).toContain("fresh highs");
  });

  test("relative strength = stock 12m return − benchmark 12m return (both need 253)", () => {

    const bench: number[] = new Array(253).fill(100);
    bench[0] = 100 / 1.23;
    const r = computeMomentumScore({ closes: closes253(150, 150), benchmarkCloses: bench });
    expect(r.relStrengthPct).toBeCloseTo(27, 3);
  });

  test("benchmark shorter than 253 → relative strength null + honest note (0 pts, not midpoint)", () => {
    const r = computeMomentumScore({ closes: closes253(150, 150), benchmarkCloses: new Array(252).fill(100) });
    expect(r.relStrengthPct).toBeNull();
    expect(r.scoreBreakdown.relativeStrengthPts).toBe(0);
    expect(r.scoreBreakdown.maxAchievable).toBe(70);
    expect(r.honestyNotes.some((n) => n.includes("benchmark"))).toBe(true);
  });

  test("volume trend = avg last 20 non-null vs prior 20 non-null (≥40 required)", () => {
    const base = closes253(150, 150);
    expect(computeMomentumScore({ closes: base, volumes: vols253(100, 110) }).volumeTrendPct).toBeCloseTo(10, 6);
    expect(computeMomentumScore({ closes: base, volumes: vols253(100, 90) }).volumeTrendPct).toBeCloseTo(-10, 6);

    const v39 = vols253(100, 110);
    v39[213] = null;
    const r = computeMomentumScore({ closes: base, volumes: v39 });
    expect(r.volumeTrendPct).toBeNull();
    expect(r.honestyNotes.some((n) => n.includes("39 stored volume days"))).toBe(true);
  });
});

describe("momentum-score — score assembly & volume confirmation", () => {
  test("full-data positive case: 60 (momentum) + 10 (at high) + 20 (rs) + 5 (volume) = 95 STRONG", () => {
    const bench: number[] = new Array(253).fill(100);
    const r = computeMomentumScore({ closes: closes253(150, 150), volumes: vols253(100, 110), benchmarkCloses: bench });
    expect(r.scoreBreakdown.momentumPts).toBe(60);
    expect(r.scoreBreakdown.near52wHighPts).toBe(10);
    expect(r.scoreBreakdown.relativeStrengthPts).toBe(20);
    expect(r.scoreBreakdown.volumeConfirmPts).toBe(5);
    expect(r.score).toBe(95);
    expect(r.verdict).toBe("STRONG");
    expect(r.usable).toBe(true);
  });

  test("volume confirms positive momentum (rising adds, falling subtracts)", () => {
    const base = closes253(150, 150);
    const rising = computeMomentumScore({ closes: base, volumes: vols253(100, 110) });
    expect(rising.scoreBreakdown.volumeConfirmPts).toBe(5);
    const falling = computeMomentumScore({ closes: base, volumes: vols253(100, 90) });
    expect(falling.scoreBreakdown.volumeConfirmPts).toBe(-5);
    expect(falling.score).toBe(65);
  });

  test("volume vs NEGATIVE momentum: rising = distribution (subtracts), falling = sellers exhausting (adds)", () => {

    const base = closes253(90, 50);
    const rising = computeMomentumScore({ closes: base, volumes: vols253(100, 110) });
    expect(rising.mom12_1Pct).toBeCloseTo(-10, 6);
    expect(rising.scoreBreakdown.volumeConfirmPts).toBe(-5);
    expect(rising.score).toBe(19);
    const falling = computeMomentumScore({ closes: base, volumes: vols253(100, 90) });
    expect(falling.scoreBreakdown.volumeConfirmPts).toBe(5);
    expect(falling.score).toBe(29);
  });

  test("volume confirmation clamps at ±10 (a +80% volume trend still adds only 10)", () => {
    const base = closes253(150, 150);
    const r = computeMomentumScore({ closes: base, volumes: vols253(100, 180) });
    expect(r.volumeTrendPct).toBeCloseTo(80, 6);
    expect(r.scoreBreakdown.volumeConfirmPts).toBe(10);
  });

  test("missing volume data → 0 confirmation points + honest note, score still computed", () => {
    const r = computeMomentumScore({ closes: closes253(150, 150) });
    expect(r.scoreBreakdown.volumeConfirmPts).toBe(0);
    expect(r.honestyNotes.some((n) => n.includes("No stored volumes"))).toBe(true);
    expect(r.score).toBe(70);
    expect(r.scoreBreakdown.maxAchievable).toBe(70);
  });
});

describe("momentum-score — verdict boundaries (pinned)", () => {
  test("score exactly 75 → STRONG (boundary inclusive)", () => {

    const r = computeMomentumScore({ closes: closes253(150, 150), volumes: vols253(100, 110) });
    expect(r.score).toBe(75);
    expect(r.verdict).toBe("STRONG");
  });

  test("score 74 → BUILDING", () => {
    const r = computeMomentumScore({ closes: closes253(150, 150), volumes: vols253(100, 108) });
    expect(r.score).toBe(74);
    expect(r.verdict).toBe("BUILDING");
  });

  test("score exactly 60 → BUILDING (boundary inclusive)", () => {

    const r = computeMomentumScore({ closes: closes253(150, 50) });
    expect(r.score).toBe(60);
    expect(r.verdict).toBe("BUILDING");
  });

  test("score 59 → NEUTRAL", () => {

    const bench: number[] = new Array(253).fill(100);
    bench[0] = 100 / 1.23;
    const r = computeMomentumScore({ closes: closes253(100, 150), benchmarkCloses: bench });
    expect(r.scoreBreakdown.momentumPts).toBe(30);
    expect(r.scoreBreakdown.relativeStrengthPts).toBe(19);
    expect(r.score).toBe(59);
    expect(r.verdict).toBe("NEUTRAL");
  });

  test("score exactly 40 → NEUTRAL (boundary inclusive)", () => {

    const r = computeMomentumScore({ closes: closes253(100, 150) });
    expect(r.score).toBe(40);
    expect(r.verdict).toBe("NEUTRAL");
  });

  test("score 39 → WEAK", () => {

    const r = computeMomentumScore({ closes: closes253(100, 95) });
    expect(r.score).toBe(39);
    expect(r.verdict).toBe("WEAK");
  });

  test("score exactly 25 → WEAK (boundary inclusive)", () => {

    const r = computeMomentumScore({ closes: closes253((100 * 275) / 300, 50) });
    expect(r.scoreBreakdown.momentumPts).toBeCloseTo(25, 5);
    expect(r.verdict).toBe("WEAK");
  });

  test("score 24 → NEGATIVE", () => {

    const r = computeMomentumScore({ closes: closes253(90, 50) });
    expect(r.score).toBe(24);
    expect(r.verdict).toBe("NEGATIVE");
  });

  test("a crash: momentum −50 (0 pts) + far from high (0 pts) → score 0 NEGATIVE", () => {
    const r = computeMomentumScore({ closes: closes253(50, 50) });
    expect(r.mom12_1Pct).toBeCloseTo(-50, 6);
    expect(r.score).toBe(0);
    expect(r.verdict).toBe("NEGATIVE");
  });
});

describe("momentum-score — components array (UI contract)", () => {
  test("every component carries key/label/value/note; missing legs say so", () => {
    const r = computeMomentumScore({ closes: closes253(150, 150) });
    const keys = r.components.map((c) => c.key);
    expect(keys).toEqual(["mom12_1Pct", "mom6mPct", "mom3mPct", "near52wHighPct", "relStrengthPct", "volumeTrendPct"]);
    for (const c of r.components) {
      expect(c.label.length).toBeGreaterThan(0);
      expect(c.note.length).toBeGreaterThan(0);
    }
    expect(r.components.find((c) => c.key === "relStrengthPct")?.value).toBeNull();
    expect(r.components.find((c) => c.key === "relStrengthPct")?.note).toContain("253");
  });
});
