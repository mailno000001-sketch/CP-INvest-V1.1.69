import { describe, expect, test } from "bun:test";
import { segmentRead } from "../../src/lib/engine/segment-growth";
import type { SegmentObs, SegmentRead } from "../../src/lib/engine/segment-growth";

const QUARTERS = ["2023-09", "2023-12", "2024-03", "2024-06", "2024-09", "2024-12"];

const QUARTERS4 = ["2024-03", "2024-06", "2024-09", "2024-12"];

function row(
  segmentName: string,
  periodKey: string,
  revenueCr: number | null,
  opmPct?: number | null,
  patCr?: number | null,
): SegmentObs {
  return {
    segmentName,
    periodKey,
    revenueCr,
    opmPct: opmPct === undefined ? null : opmPct,
    patCr: patCr === undefined ? null : patCr,
  };
}

function series(
  name: string,
  keys: readonly string[],
  revenues: ReadonlyArray<number | null>,
  opms?: ReadonlyArray<number | null>,
  pats?: ReadonlyArray<number | null>,
): SegmentObs[] {
  return keys.map((key, i) =>
    row(
      name,
      key,
      revenues[i] === undefined ? null : revenues[i],
      opms === undefined || opms[i] === undefined ? null : opms[i],
      pats === undefined || pats[i] === undefined ? null : pats[i],
    ),
  );
}

function mainObs(): SegmentObs[] {
  return [
    ...series(
      "Tractors",
      QUARTERS,
      [100, 110, 121, 133, 146, 200],
      [10, 11, 12, 13, 14, 18],
      [8, 9, 10, 11, 12, 24],
    ),
    ...series(
      "Spares",
      QUARTERS,
      [300, 300, 300, 300, 300, 300],
      [20, 20, 20, 20, 20, 20],
      [60, 60, 60, 60, 60, 60],
    ),
  ];
}

function seg(r: SegmentRead, name: string): SegmentRead["segments"][number] {
  const s = r.segments.find((x) => x.name === name);
  if (s === undefined) throw new Error(`fixture bug: segment "${name}" missing from the read`);
  return s;
}

describe("SEGMENT GROWTH — core contracts", () => {
  test("hand-audited 2×6 fixture: exact CAGR, margin trend, shares, HHI, broad-based note", () => {
    const r = segmentRead(mainObs());
    expect(r.abstain).toBeNull();
    expect(r.segmentCount).toBe(2);
    expect(r.segments.map((s) => s.name)).toEqual(["Tractors", "Spares"]);

    const tractors = seg(r, "Tractors");
    const spares = seg(r, "Spares");

    expect(tractors.periods).toBe(6);
    expect(tractors.revenueCagrPct).toBeCloseTo((Math.pow(200 / 100, 4 / 5) - 1) * 100, 6);

    expect(tractors.marginTrend).toBeCloseTo(8, 6);

    expect(tractors.sharePct).toBeCloseTo(40, 6);

    expect(spares.periods).toBe(6);
    expect(spares.revenueCagrPct).toBeCloseTo(0, 6);
    expect(spares.marginTrend).toBeCloseTo(0, 6);
    expect(spares.sharePct).toBeCloseTo(60, 6);

    expect(r.concentrationHhi).toBeCloseTo(10000 * (0.4 * 0.4 + 0.6 * 0.6), 6);

    expect(r.fastestGrowing?.name).toBe("Tractors");
    expect(r.fastestGrowing?.revenueCagrPct).toBeCloseTo((Math.pow(200 / 100, 4 / 5) - 1) * 100, 6);

    expect(r.growthQualityNote).toContain("broad-based");
    expect(r.growthQualityNote).toContain("Tractors");
  });

  test("input order is never trusted: reversed rows give the same read", () => {
    const a = segmentRead(mainObs());
    const b = segmentRead([...mainObs()].reverse());

    expect(b.abstain).toBeNull();
    expect(b.segmentCount).toBe(2);

    expect(b.segments.map((s) => s.name)).toEqual(["Spares", "Tractors"]);

    for (const name of ["Tractors", "Spares"]) {
      const fromA = seg(a, name);
      const fromB = seg(b, name);
      expect(fromB.periods).toBe(fromA.periods);
      expect(fromB.revenueCagrPct).toBeCloseTo(fromA.revenueCagrPct ?? 0, 6);
      expect(fromB.marginTrend).toBeCloseTo(fromA.marginTrend ?? 0, 6);
      expect(fromB.sharePct).toBeCloseTo(fromA.sharePct ?? 0, 6);
    }
    expect(b.concentrationHhi).toBeCloseTo(a.concentrationHhi ?? 0, 6);
    expect(b.fastestGrowing?.name).toBe("Tractors");
    expect(b.growthQualityNote).toBe(a.growthQualityNote);
  });

  test("duplicate (segment, period) rows collapse last-wins (upsert semantics)", () => {

    const obs = [...mainObs(), row("Tractors", "2024-12", 250, 18, 30)];
    const r = segmentRead(obs);
    const tractors = seg(r, "Tractors");

    expect(tractors.periods).toBe(6);
    expect(tractors.revenueCagrPct).toBeCloseTo((Math.pow(250 / 100, 4 / 5) - 1) * 100, 6);

    expect(tractors.sharePct).toBeCloseTo((250 / 550) * 100, 6);
    expect(r.concentrationHhi).toBeCloseTo(10000 * ((250 / 550) ** 2 + (300 / 550) ** 2), 6);
  });
});

describe("SEGMENT GROWTH — growth-quality note", () => {
  test("fastest segment above 60% of the latest quarter ⇒ single-segment driven", () => {
    const r = segmentRead([
      ...series("Core", QUARTERS, [100, 130, 170, 220, 290, 400], [12, 12, 12, 12, 12, 9]),
      ...series("Other", QUARTERS, [90, 92, 94, 96, 98, 100], [15, 15, 15, 15, 15, 15]),
    ]);
    expect(r.abstain).toBeNull();
    expect(r.fastestGrowing?.name).toBe("Core");

    expect(r.fastestGrowing?.revenueCagrPct).toBeCloseTo((Math.pow(400 / 100, 4 / 5) - 1) * 100, 6);

    expect(seg(r, "Core").marginTrend).toBeCloseTo(-3, 6);
    expect(seg(r, "Core").sharePct).toBeCloseTo(80, 6);
    expect(r.concentrationHhi).toBeCloseTo(10000 * (0.8 * 0.8 + 0.2 * 0.2), 6);
    expect(r.growthQualityNote).toContain("single-segment driven");
    expect(r.growthQualityNote).toContain("Core");
  });

  test("the 60% line is strict: a fastest segment at exactly 60% is still broad-based", () => {
    const r = segmentRead([
      ...series("Leader", QUARTERS4, [100, 150, 200, 300]),
      ...series("Tail", QUARTERS4, [190, 195, 198, 200]),
    ]);
    expect(r.abstain).toBeNull();
    expect(r.fastestGrowing?.name).toBe("Leader");
    expect(seg(r, "Leader").sharePct).toBeCloseTo(60, 6);
    expect(r.growthQualityNote).toContain("broad-based");
  });
});

describe("SEGMENT GROWTH — abstention & honesty", () => {
  test("one segment ⇒ total abstain; judgments null, per-segment ledger kept", () => {
    const r = segmentRead(
      series("Solo", QUARTERS, [100, 110, 121, 133, 146, 200], [10, 11, 12, 13, 14, 18]),
    );
    expect(r.segmentCount).toBe(1);
    expect(r.abstain).toContain("at least 2");
    expect(r.fastestGrowing).toBeNull();
    expect(r.concentrationHhi).toBeNull();
    expect(r.growthQualityNote).toContain("Too little");

    const solo = seg(r, "Solo");
    expect(solo.periods).toBe(6);
    expect(solo.revenueCagrPct).toBeCloseTo((Math.pow(200 / 100, 4 / 5) - 1) * 100, 6);
    expect(solo.marginTrend).toBeCloseTo(8, 6);
    expect(solo.sharePct).toBeCloseTo(100, 6);
  });

  test("fewer than 4 quarters overall ⇒ total abstain even with 2 segments", () => {
    const keys3 = ["2024-03", "2024-06", "2024-09"];
    const r = segmentRead([
      ...series("A", keys3, [100, 120, 140]),
      ...series("B", keys3, [300, 300, 300]),
    ]);
    expect(r.abstain).toContain("3 quarters");
    expect(r.segmentCount).toBe(2);
    expect(r.segments.every((s) => s.periods === 3)).toBe(true);
    expect(r.segments.every((s) => s.revenueCagrPct === null)).toBe(true);
    expect(r.fastestGrowing).toBeNull();
    expect(r.concentrationHhi).toBeNull();
    expect(r.growthQualityNote).toContain("Too little");
  });

  test("empty input ⇒ honest abstain, never a crash", () => {
    const r = segmentRead([]);
    expect(r.segmentCount).toBe(0);
    expect(r.segments).toEqual([]);
    expect(r.fastestGrowing).toBeNull();
    expect(r.concentrationHhi).toBeNull();
    expect(r.abstain).toContain("No segment results");
    expect(r.growthQualityNote).toContain("Too little");
  });

  test("blank latest-period revenue poisons the WHOLE share vector (never renormalised)", () => {
    const r = segmentRead([
      ...series("Tractors", QUARTERS, [100, 110, 121, 133, 146, 200], [10, 11, 12, 13, 14, 18]),

      ...series("Spares", QUARTERS, [300, 300, 300, 300, 300, null], [20, 20, 20, 20, 20, 25]),
    ]);
    expect(r.abstain).toBeNull();

    const spares = seg(r, "Spares");
    expect(spares.revenueCagrPct).toBeNull();
    expect(spares.marginTrend).toBeCloseTo(5, 6);
    expect(spares.sharePct).toBeNull();

    expect(seg(r, "Tractors").sharePct).toBeNull();
    expect(r.concentrationHhi).toBeNull();
    expect(r.fastestGrowing?.name).toBe("Tractors");
    expect(r.growthQualityNote).toContain("cannot be judged");
  });

  test("segment absent from the latest quarter: share null (never 0), HHI refuses", () => {
    const r = segmentRead([
      ...series("Tractors", QUARTERS, [100, 110, 121, 133, 146, 200], [10, 11, 12, 13, 14, 18]),
      ...series("Discontinued", QUARTERS.slice(0, 3), [50, 55, 60], [5, 6, 7]),
    ]);
    expect(r.abstain).toBeNull();

    const d = seg(r, "Discontinued");
    expect(d.periods).toBe(3);
    expect(d.revenueCagrPct).toBeNull();
    expect(d.marginTrend).toBeCloseTo(2, 6);
    expect(d.sharePct).toBeNull();

    expect(seg(r, "Tractors").sharePct).toBeCloseTo(100, 6);
    expect(r.concentrationHhi).toBeNull();
    expect(r.growthQualityNote).toContain("single-segment driven");
  });

  test("anchor honesty: blank or zero earliest revenue ⇒ null CAGR; blank earliest OPM ⇒ null trend", () => {
    const r = segmentRead([
      ...series("Blank-Start", QUARTERS4, [null, 120, 140, 200], [null, 12, 13, 15]),
      ...series("Zero-Start", QUARTERS4, [0, 60, 80, 100], [null, 5, 6, 7]),
      ...series("Flat", QUARTERS4, [300, 300, 300, 300], [20, 20, 20, 20]),
    ]);
    expect(r.abstain).toBeNull();
    expect(seg(r, "Blank-Start").revenueCagrPct).toBeNull();
    expect(seg(r, "Blank-Start").marginTrend).toBeNull();
    expect(seg(r, "Zero-Start").revenueCagrPct).toBeNull();
    expect(seg(r, "Flat").revenueCagrPct).toBeCloseTo(0, 6);
    expect(seg(r, "Flat").marginTrend).toBeCloseTo(0, 6);

    expect(seg(r, "Blank-Start").sharePct).toBeCloseTo((200 / 600) * 100, 6);
    expect(seg(r, "Zero-Start").sharePct).toBeCloseTo((100 / 600) * 100, 6);
    expect(seg(r, "Flat").sharePct).toBeCloseTo(50, 6);

    expect(r.concentrationHhi).toBeCloseTo(10000 * (1 / 9 + 1 / 36 + 1 / 4), 6);

    expect(r.fastestGrowing?.name).toBe("Flat");
    expect(r.fastestGrowing?.revenueCagrPct).toBeCloseTo(0, 6);
    expect(r.growthQualityNote).toContain("broad-based");
  });
});
