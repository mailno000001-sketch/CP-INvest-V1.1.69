import { describe, expect, test } from "bun:test";
import {
  diffPredictionSnapshots,
  type StoredPredictionEcho,
} from "../../src/lib/engine/prediction-diff";

const prev = (over: Partial<StoredPredictionEcho> = {}): StoredPredictionEcho => ({
  dateKey: "2026-10-01",
  basePct: 18,
  bearPct: 4,
  bullPct: 30,
  confidence: "HIGH",
  driversJson: {
    earningsCagrPct: 14,
    revenueCagrPct: 10,
    pe: 18,
    sectorMedianPe: 20,
    iiScore: 72,
    qualityScore: 68,
    investorConsensusScore: 74,
    consensusForwardGrowthPct: 12,
    orderWins12m: 3,
    momentumScore: 62,
  },
  ...over,
});

const current = (over: Partial<StoredPredictionEcho> = {}): StoredPredictionEcho => ({
  dateKey: "2026-10-11",
  basePct: 18,
  bearPct: 4,
  bullPct: 30,
  confidence: "HIGH",
  driversJson: {
    earningsCagrPct: 14,
    revenueCagrPct: 10,
    pe: 18,
    sectorMedianPe: 20,
    iiScore: 72,
    qualityScore: 68,
    investorConsensusScore: 74,
    consensusForwardGrowthPct: 12,
    orderWins12m: 3,
    momentumScore: 62,
  },
  ...over,
});

describe("diffPredictionSnapshots — the baseline rule", () => {
  test("no previous snapshot → null (never a fabricated 'everything changed')", () => {
    expect(diffPredictionSnapshots(null, current())).toBeNull();
  });

  test("identical echoes → no lines + the honest nothing-moved summary naming the day", () => {
    const d = diffPredictionSnapshots(prev(), current());
    expect(d).not.toBeNull();
    expect(d!.lines).toEqual([]);
    expect(d!.summary).toBe("What changed since 2026-10-01: nothing meaningful moved");
  });
});

describe("diffPredictionSnapshots — driver lines (exact strings, key order)", () => {
  test("earnings CAGR 14 → 11 → 'earnings CAGR 14% → 11%'", () => {
    const d = diffPredictionSnapshots(prev(), current({ driversJson: { ...prev().driversJson, earningsCagrPct: 11 } }))!;
    expect(d.lines).toContain("earnings CAGR 14% → 11%");
  });

  test("P/E 18 → 22 → 'P/E 18 → 22' (no % suffix on multiples)", () => {
    const d = diffPredictionSnapshots(prev(), current({ driversJson: { ...prev().driversJson, pe: 22 } }))!;
    expect(d.lines).toContain("P/E 18 → 22");
  });

  test("II score 72 → 60 → 'II score 72 → 60'; momentum 62 → 55 → 'momentum score 62 → 55'", () => {
    const d = diffPredictionSnapshots(
      prev(),
      current({ driversJson: { ...prev().driversJson, iiScore: 60, momentumScore: 55 } })
    )!;
    expect(d.lines).toContain("II score 72 → 60");
    expect(d.lines).toContain("momentum score 62 → 55");
  });

  test("order wins 3 → 9 → 'order wins (12m) 3 → 9'", () => {
    const d = diffPredictionSnapshots(prev(), current({ driversJson: { ...prev().driversJson, orderWins12m: 9 } }))!;
    expect(d.lines).toContain("order wins (12m) 3 → 9");
  });

  test("one-decimal values render without trailing zeros (14 → 11.5 reads '11.5', not '11.5(0)')", () => {
    const d = diffPredictionSnapshots(prev(), current({ driversJson: { ...prev().driversJson, earningsCagrPct: 11.5 } }))!;
    expect(d.lines).toContain("earnings CAGR 14% → 11.5%");
  });

  test("the documented key order is preserved in the lines", () => {
    const d = diffPredictionSnapshots(
      prev(),
      current({
        basePct: 12,
        confidence: "MEDIUM",
        driversJson: {
          ...prev().driversJson,
          earningsCagrPct: 11,
          pe: 22,
          iiScore: 60,
        },
      })
    )!;

    const idx = (prefix: string) => d.lines.findIndex((l) => l.startsWith(prefix));
    expect(idx("earnings CAGR")).toBeLessThan(idx("P/E"));
    expect(idx("P/E")).toBeLessThan(idx("II score"));
    expect(idx("II score")).toBeLessThan(idx("base case"));
    expect(idx("base case")).toBeLessThan(idx("confidence"));
  });
});

describe("diffPredictionSnapshots — the 0.5 noise bar + null honesty", () => {
  test("delta exactly 0.5 IS a line (≥, not >)", () => {
    const d = diffPredictionSnapshots(prev(), current({ driversJson: { ...prev().driversJson, earningsCagrPct: 13.5 } }))!;
    expect(d.lines).toContain("earnings CAGR 14% → 13.5%");
  });

  test("delta 0.4 is noise — no line", () => {
    const d = diffPredictionSnapshots(prev(), current({ driversJson: { ...prev().driversJson, earningsCagrPct: 13.6 } }))!;
    expect(d.lines.every((l) => !l.startsWith("earnings CAGR"))).toBe(true);
  });

  test("null on either side → never a fake move to/from zero", () => {
    const goneNull = diffPredictionSnapshots(
      prev(),
      current({ driversJson: { ...prev().driversJson, earningsCagrPct: null } })
    )!;
    expect(goneNull.lines.every((l) => !l.startsWith("earnings CAGR"))).toBe(true);
    const wasNull = diffPredictionSnapshots(
      prev({ driversJson: { ...prev().driversJson, earningsCagrPct: null } }),
      current()
    )!;
    expect(wasNull.lines.every((l) => !l.startsWith("earnings CAGR"))).toBe(true);
  });

  test("non-numeric junk in the echo is ignored, never NaN lines", () => {
    const d = diffPredictionSnapshots(
      prev({ driversJson: { ...prev().driversJson, pe: "junk" as unknown as number } }),
      current()
    )!;
    expect(d.lines.every((l) => !l.startsWith("P/E"))).toBe(true);
  });
});

describe("diffPredictionSnapshots — base case + confidence lines", () => {
  test("base case +18 → +12 → 'base case +18% → +12% (-6pp)'", () => {
    const d = diffPredictionSnapshots(prev(), current({ basePct: 12 }))!;
    expect(d.lines).toContain("base case +18% → +12% (-6pp)");
  });

  test("a rising base case keeps its + sign on the delta", () => {
    const d = diffPredictionSnapshots(prev(), current({ basePct: 21 }))!;
    expect(d.lines).toContain("base case +18% → +21% (+3pp)");
  });

  test("a null base on either side → no base line (null ≠ 0)", () => {
    const d = diffPredictionSnapshots(prev(), current({ basePct: null }))!;
    expect(d.lines.every((l) => !l.startsWith("base case"))).toBe(true);
  });

  test("confidence HIGH → MEDIUM → its own line", () => {
    const d = diffPredictionSnapshots(prev(), current({ confidence: "MEDIUM" }))!;
    expect(d.lines).toContain("confidence HIGH → MEDIUM");
  });

  test("summary names the previous day and counts the moved lines", () => {
    const d = diffPredictionSnapshots(
      prev(),
      current({ basePct: 12, confidence: "MEDIUM", driversJson: { ...prev().driversJson, earningsCagrPct: 11 } })
    )!;
    expect(d.summary).toBe("What changed since 2026-10-01: 3 driver(s) moved");
  });
});
