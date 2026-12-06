import { describe, expect, test } from "bun:test";
import {
  fpiFlowTilt,
  FPI_WINDOW_FORTNIGHTS,
  FPI_MIN_FORTNIGHTS,
  FPI_MIN_ABS_TILT,
  type FpiFlowObs,
} from "../../src/lib/engine/fpi-flow-tilt";

const AS_OF = "2026-04-05";

const FN = ["2026-01-15", "2026-01-31", "2026-02-15", "2026-02-28", "2026-03-15", "2026-03-31"];

describe("fpi-flow-tilt — the sign-persistence arithmetic", () => {
  test("6-of-6 buying fortnights → tilt exactly +1.0, the ₹ sum cited", () => {
    const obs: FpiFlowObs[] = FN.map((d, i) => ({ dateKey: d, equityNetCr: [500, 300, 100, 50, 800, 200][i], aucEquityCr: 900_000 }));
    const read = fpiFlowTilt("Financial Services", obs, AS_OF);
    expect(read.tilt).toBe(1);
    expect(read.sampleCount).toBe(6);
    expect(read.windowNetCr).toBe(1950);
    expect(read.latestAucCr).toBe(900_000);
    expect(read.verdict).toContain("persistent foreign BUYING");
    expect(read.verdict).toContain("6 buying");
    expect(read.verdict).toContain("1,950");
  });

  test("6-of-6 selling → tilt exactly −1.0", () => {
    const obs: FpiFlowObs[] = FN.map((d) => ({ dateKey: d, equityNetCr: -250 }));
    const read = fpiFlowTilt("Metals and Mining", obs, AS_OF);
    expect(read.tilt).toBe(-1);
    expect(read.verdict).toContain("persistent foreign SELLING");
  });

  test("5-of-6 buying → tilt 4/6 ≈ +0.667 (sign-only — magnitudes never enter)", () => {
    const obs: FpiFlowObs[] = FN.map((d, i) => ({ dateKey: d, equityNetCr: i === 0 ? -9_999 : 1 }));
    const read = fpiFlowTilt("Healthcare", obs, AS_OF);
    expect(read.tilt).toBeCloseTo(4 / 6, 10);
    expect(read.windowNetCr).toBe(5 - 9_999);
  });

  test("4-of-6 (persistence 0.33) sits INSIDE the ±0.34 two-sided band → ABSTAIN, never a fake lean", () => {
    const obs: FpiFlowObs[] = FN.map((d, i) => ({ dateKey: d, equityNetCr: i < 4 ? 100 : -100 }));
    const read = fpiFlowTilt("Realty", obs, AS_OF);
    expect(read.tilt).toBeNull();
    expect(read.sampleCount).toBe(6);
    expect(read.verdict).toContain("two-sided");
    expect(read.notes.some((n) => n.includes("two-sided"))).toBe(true);
    expect(FPI_MIN_ABS_TILT).toBeGreaterThan(2 / 6);
  });

  test("3-of-3 split evenly → persistence 0.00 → ABSTAIN", () => {
    const obs: FpiFlowObs[] = FN.slice(0, 6).map((d, i) => ({ dateKey: d, equityNetCr: i < 3 ? 100 : -100 }));
    const read = fpiFlowTilt("Capital Goods", obs, AS_OF);
    expect(read.tilt).toBeNull();
  });
});

describe("fpi-flow-tilt — window honesty", () => {
  test("only the 6 most recent at-or-before-as-of fortnights count (older rows carry zero weight)", () => {
    const obs: FpiFlowObs[] = [

      { dateKey: "2025-11-30", equityNetCr: -5_000 },
      { dateKey: "2025-12-15", equityNetCr: -5_000 },
      ...FN.map((d) => ({ dateKey: d, equityNetCr: 100 })),
    ];
    const read = fpiFlowTilt("Financial Services", obs, AS_OF);
    expect(read.sampleCount).toBe(6);
    expect(read.tilt).toBe(1);
    expect(read.windowNetCr).toBe(600);
  });

  test("rows dated AFTER the as-of are excluded — no look-ahead", () => {
    const obs: FpiFlowObs[] = [
      ...FN.map((d) => ({ dateKey: d, equityNetCr: 100 })),
      { dateKey: "2026-06-30", equityNetCr: -99_999 },
    ];
    const read = fpiFlowTilt("Financial Services", obs, AS_OF);
    expect(read.tilt).toBe(1);
    expect(read.notes.some((n) => n.includes("after the as-of date"))).toBe(true);
  });

  test("duplicate dateKey → the later row (most recent revision) wins", () => {
    const obs: FpiFlowObs[] = [
      ...FN.slice(0, 5).map((d) => ({ dateKey: d, equityNetCr: 100 })),
      { dateKey: FN[5]!, equityNetCr: 100 },
      { dateKey: FN[5]!, equityNetCr: -400 },
    ];
    const read = fpiFlowTilt("Financial Services", obs, AS_OF);
    expect(read.sampleCount).toBe(6);

    expect(read.tilt).toBeCloseTo(4 / 6, 10);
    expect(read.windowNetCr).toBe(100);
  });

  test("fewer than the 4-fortnight floor → abstain (persistence from fewer reads is decoration)", () => {
    const obs: FpiFlowObs[] = FN.slice(0, FPI_MIN_FORTNIGHTS - 1).map((d) => ({ dateKey: d, equityNetCr: 100 }));
    const read = fpiFlowTilt("Telecommunication", obs, AS_OF);
    expect(read.tilt).toBeNull();
    expect(read.sampleCount).toBe(3);
    expect(read.verdict).toContain("ABSTAIN");
  });

  test("every net-flow cell blank (NSDL's own blanks) → abstain, never zero-filled", () => {
    const obs: FpiFlowObs[] = FN.map((d) => ({ dateKey: d, equityNetCr: null, aucEquityCr: 500_000 }));
    const read = fpiFlowTilt("Energy", obs, AS_OF);
    expect(read.tilt).toBeNull();
    expect(read.notes.some((n) => n.includes("NULL net-flow cell"))).toBe(true);
  });

  test("a blank cell contributes 0 and is counted (a mixed window stays honest)", () => {
    const obs: FpiFlowObs[] = FN.map((d, i) => ({ dateKey: d, equityNetCr: i === 2 ? null : 100 }));
    const read = fpiFlowTilt("Energy", obs, AS_OF);

    expect(read.tilt).toBeCloseTo(5 / 6, 10);
    expect(read.notes.some((n) => n.includes("1 of 6"))).toBe(true);
  });

  test("no rows at all → the stale-window abstain", () => {
    const read = fpiFlowTilt("Services", [], AS_OF);
    expect(read.tilt).toBeNull();
    expect(read.sampleCount).toBe(0);
    expect(read.verdict).toContain("ABSTAIN");
  });

  test("an invalid as-of key abstains (no window can be formed)", () => {
    const read = fpiFlowTilt("Services", FN.map((d) => ({ dateKey: d, equityNetCr: 100 })), "31-02-2026");
    expect(read.tilt).toBeNull();
    expect(read.verdict).toContain("ABSTAIN");
  });

  test("an unparseable dateKey drops the row entirely (counted in notes)", () => {
    const obs: FpiFlowObs[] = [
      ...FN.map((d) => ({ dateKey: d, equityNetCr: 100 })),
      { dateKey: "garbage", equityNetCr: -50_000 },
    ];
    const read = fpiFlowTilt("Services", obs, AS_OF);
    expect(read.tilt).toBe(1);
    expect(read.notes.some((n) => n.includes("unparseable dateKey"))).toBe(true);
  });

  test("the window constant is the documented 6 fortnights (≈ 90 days)", () => {
    expect(FPI_WINDOW_FORTNIGHTS).toBe(6);
    expect(FPI_MIN_FORTNIGHTS).toBe(4);
  });
});
