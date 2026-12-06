import { afterAll, beforeEach, describe, expect, mock, test } from "bun:test";
import type { BrainCard, BrainCardLine } from "../../src/lib/brain-service";

const realBrain = await import("../../src/lib/brain-service");

const TRAIL_FIXTURE: { open: number; graded: number; avgExcess12mPp: number | null; n12m: number } = {
  open: 2,
  graded: 1,
  avgExcess12mPp: 3.4,
  n12m: 1,
};

const CARD_LINE: BrainCardLine = {
  kind: "STOCK",
  symbol: "ITC",
  name: "ITC Limited",
  sleeve: "CORE",
  weightPct: 4,
  amountRs: 4_000,
  expectedCagrPct: 12.5,
  intervalLowPct: -20,
  intervalHighPct: 40,
  surfaceNote: "three views blended (MC p50 · analyst target · trailing 12m)",
  optimizerNotes: ["constitution-constrained fill"],
};

const CARD_FIXTURE: BrainCard = {
  asOfKey: "2026-01-01",
  trancheRs: 100_000,
  trancheMultiplier: 1,
  trancheBand: "0.8x - 1.2x (neutral band)",
  trancheNote: "NIFTY PE rule: the month's SIP rides the neutral tranche",
  lines: [CARD_LINE],
  blendedCagrPct: 12.5,
  cashPct: 0,
  refused: [{ symbol: "RVNL", why: "thin history: no 200-close momentum leg" }],
  swingBoard: [],
  minerviniTiming: null,
  minerviniRulebook: { totalItems: 532, measuredItems: 44, aiRequiredItems: 488, families: [] },
  sectorRotation: null,
  trailOpen: 2,
  trailGraded: 1,
  gaps: ["not enough stored mathematics yet"],
  marketContext: [],
  note: "computed research, never advice - no auto-trading exists anywhere in this terminal",
};

let cardThrows = false;
let trailThrows = false;
let cardCalls = 0;
let trailCalls = 0;

const cloneCard = (): BrainCard => ({
  ...CARD_FIXTURE,
  lines: CARD_FIXTURE.lines.map((l) => ({ ...l, optimizerNotes: [...l.optimizerNotes] })),
  refused: CARD_FIXTURE.refused.map((r) => ({ ...r })),
  swingBoard: [...CARD_FIXTURE.swingBoard],
  gaps: [...CARD_FIXTURE.gaps],
  marketContext: [...CARD_FIXTURE.marketContext],
});

mock.module("@/lib/brain-service", () => ({
  ...realBrain,
  buildBrainCard: async (): Promise<BrainCard> => {
    cardCalls++;
    if (cardThrows) throw new Error("boom: the card assembly exploded");
    return cloneCard();
  },
  getBrainTrailSummary: async (): Promise<{ open: number; graded: number; avgExcess12mPp: number | null; n12m: number }> => {
    trailCalls++;
    if (trailThrows) throw new Error("boom: the paper trail is unreadable");
    return { ...TRAIL_FIXTURE };
  },
}));

const { GET } = await import("../../src/app/api/brain/route");

beforeEach(() => {
  cardThrows = false;
  trailThrows = false;
  cardCalls = 0;
  trailCalls = 0;
});

afterAll(() => {
  mock.restore();
});

describe("GET /api/brain — the month's decision card contract", () => {
  test("200: the card fields and the trail summary merge into ONE body (trail at the top level)", async () => {
    const r = await GET();
    expect(r.status).toBe(200);
    const d = await r.json();

    expect(d.asOfKey).toBe("2026-01-01");
    expect(d.trancheRs).toBe(100_000);
    expect(d.trancheMultiplier).toBe(1);
    expect(d.blendedCagrPct).toBe(12.5);
    expect(d.cashPct).toBe(0);
    expect(d.lines).toHaveLength(1);
    expect(d.lines[0].symbol).toBe("ITC");
    expect(d.lines[0].weightPct).toBe(4);
    expect(d.refused).toEqual([{ symbol: "RVNL", why: "thin history: no 200-close momentum leg" }]);
    expect(d.swingBoard).toEqual([]);
    expect(d.sectorRotation).toBeNull();
    expect(d.gaps).toEqual(["not enough stored mathematics yet"]);
    expect(d.marketContext).toEqual([]);

    expect(d.trail).toEqual({ open: 2, graded: 1, avgExcess12mPp: 3.4, n12m: 1 });

    expect(cardCalls).toBe(1);
    expect(trailCalls).toBe(1);
  });

  test("buildBrainCard rejecting → honest 500 with the generic copy (no internals leaked)", async () => {
    cardThrows = true;
    const r = await GET();
    expect(r.status).toBe(500);
    const d = await r.json();
    expect(d.error).toBe("Failed to build the Brain card");
    expect(JSON.stringify(d)).not.toContain("boom");
  });

  test("getBrainTrailSummary rejecting → the SAME honest 500 (Promise.all — either leg kills the card)", async () => {
    trailThrows = true;
    const r = await GET();
    expect(r.status).toBe(500);
    const d = await r.json();
    expect(d.error).toBe("Failed to build the Brain card");
    expect(JSON.stringify(d)).not.toContain("boom");
  });

  test("determinism: two GETs over the same stubs return byte-identical JSON, each rebuilding the card", async () => {
    const j1 = JSON.stringify(await (await GET()).json());
    const j2 = JSON.stringify(await (await GET()).json());
    expect(j1).toBe(j2);

    expect(cardCalls).toBe(2);
  });
});
