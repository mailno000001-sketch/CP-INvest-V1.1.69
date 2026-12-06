import { describe, expect, test } from "bun:test";
import {
  computeNeedsDeep,
  isIpoQueuedToday,
  parseDeepSnapshot,
  snapshotVerdict,
  type DeepSnapshot,
} from "../../src/lib/research/daily-engine";

describe("snapshotVerdict — honest metric bands from today's numbers", () => {
  const base = { pe: null, divYieldPct: null, week52PosPct: null, marketCapCr: null };

  test("P/E bands: every documented band fires at its boundary", () => {
    expect(snapshotVerdict({ ...base, pe: null })).toContain("no earnings data");
    expect(snapshotVerdict({ ...base, pe: -5 })).toContain("loss-making (P/E ≤ 0)");
    expect(snapshotVerdict({ ...base, pe: 8 })).toContain("deep value band (P/E ≤ 8)");
    expect(snapshotVerdict({ ...base, pe: 8.01 })).toContain("moderate valuation band");
    expect(snapshotVerdict({ ...base, pe: 15 })).toContain("moderate valuation band");
    expect(snapshotVerdict({ ...base, pe: 15.01 })).toContain("full valuation band");
    expect(snapshotVerdict({ ...base, pe: 25 })).toContain("full valuation band");
    expect(snapshotVerdict({ ...base, pe: 25.01 })).toContain("rich valuation band");
    expect(snapshotVerdict({ ...base, pe: 50 })).toContain("rich valuation band");
    expect(snapshotVerdict({ ...base, pe: 50.01 })).toContain("very rich valuation band");
  });
  test("P/E 0 is loss-adjacent (zero EPS) — never a 'cheap' read", () => {
    expect(snapshotVerdict({ ...base, pe: 0 })).toContain("loss-making");
  });
  test("income band fires at DY ≥ 3 and quotes the yield", () => {
    expect(snapshotVerdict({ ...base, pe: 10, divYieldPct: 3 })).toContain("income (DY 3.0%)");
    expect(snapshotVerdict({ ...base, pe: 10, divYieldPct: 2.9 })).not.toContain("income");
    expect(snapshotVerdict({ ...base, pe: 10, divYieldPct: null })).not.toContain("income");
  });
  test("52-week position bands: ≤25 near low, ≥90 near high, middle says nothing", () => {
    expect(snapshotVerdict({ ...base, pe: 10, week52PosPct: 25 })).toContain("near 52w low");
    expect(snapshotVerdict({ ...base, pe: 10, week52PosPct: 24.9 })).toContain("near 52w low");
    expect(snapshotVerdict({ ...base, pe: 10, week52PosPct: 90 })).toContain("near 52w high");
    expect(snapshotVerdict({ ...base, pe: 10, week52PosPct: 50 })).not.toMatch(/52w/);
  });
  test("small/micro cap flag under ₹500 cr", () => {
    expect(snapshotVerdict({ ...base, pe: 10, marketCapCr: 499 })).toContain("small/micro cap");
    expect(snapshotVerdict({ ...base, pe: 10, marketCapCr: 500 })).not.toContain("small/micro cap");
    expect(snapshotVerdict({ ...base, pe: 10, marketCapCr: null })).not.toContain("small/micro cap");
  });
  test("all-null metrics → exactly the honest 'no earnings data' verdict", () => {
    expect(snapshotVerdict(base)).toBe("no earnings data");
  });
  test("multiple bands join with ' · ' in a fixed order", () => {
    const v = snapshotVerdict({ pe: 12, divYieldPct: 3.5, week52PosPct: 20, marketCapCr: 300 });
    expect(v).toBe("moderate valuation band · income (DY 3.5%) · near 52w low · small/micro cap");
  });
  test("never emits a BUY/SELL word — information, not advice", () => {
    for (const pe of [5, 12, 20, 40, 80, -1, null]) {
      const v = snapshotVerdict({ ...base, pe, divYieldPct: 4, week52PosPct: 95, marketCapCr: 100 });
      expect(v).not.toMatch(/\b(buy|sell|recommend)\b/i);
    }
  });
});

describe("computeNeedsDeep — the deep-refresh queue decision (task 11-d)", () => {

  test("a QUIET IPO-queued row (queue pending, no Company row, no flags) KEEPS its queue", () => {
    expect(
      computeNeedsDeep({
        isNew: false,
        fundamentalFlag: false,
        prevNeedsDeepRefresh: true,
        deep: false,
        parked: false,
        safetyStale: true,
        prevStatus: "ok",
      }),
    ).toBe(true);
  });

  test("the pre-11-d bug, restated: the OLD expression (without the queue term) evaluated false for exactly this row", () => {
    const row = { isNew: false, fundamentalFlag: false, deep: false, parked: false, safetyStale: true, prevStatus: "ok" };

    const pre11d = row.isNew || row.fundamentalFlag || (row.deep && !row.parked && (row.safetyStale || row.prevStatus === "provisional"));
    expect(pre11d).toBe(false);
    expect(computeNeedsDeep({ ...row, prevNeedsDeepRefresh: true })).toBe(true);
  });

  test("an import-SATISFIED row (queue cleared, fresh verified import) goes quiet", () => {
    expect(
      computeNeedsDeep({
        isNew: false,
        fundamentalFlag: false,
        prevNeedsDeepRefresh: false,
        deep: true,
        parked: false,
        safetyStale: false,
        prevStatus: "ok",
      }),
    ).toBe(false);
  });

  test("NEW listing (first universe appearance) → ALWAYS queued", () => {
    expect(
      computeNeedsDeep({
        isNew: true,
        fundamentalFlag: false,
        prevNeedsDeepRefresh: false,
        deep: false,
        parked: false,
        safetyStale: false,
        prevStatus: "ok",
      }),
    ).toBe(true);
  });

  test("fundamental flag (earnings/mcap/profit-flip) queues even snapshot-tier rows", () => {
    expect(
      computeNeedsDeep({
        isNew: false,
        fundamentalFlag: true,
        prevNeedsDeepRefresh: false,
        deep: false,
        parked: false,
        safetyStale: false,
        prevStatus: "ok",
      }),
    ).toBe(true);
  });

  test("monthly safety net (asOf older than 30d) re-queues deep companies", () => {
    expect(
      computeNeedsDeep({
        isNew: false,
        fundamentalFlag: false,
        prevNeedsDeepRefresh: false,
        deep: true,
        parked: false,
        safetyStale: true,
        prevStatus: "ok",
      }),
    ).toBe(true);
  });

  test("provisional rows stay queued (their import is not trustworthy yet)", () => {
    expect(
      computeNeedsDeep({
        isNew: false,
        fundamentalFlag: false,
        prevNeedsDeepRefresh: false,
        deep: true,
        parked: false,
        safetyStale: false,
        prevStatus: "provisional",
      }),
    ).toBe(true);
  });

  test("PARKED rows are not re-queued by the safety net — only a real fundamental flag re-queues them", () => {
    expect(
      computeNeedsDeep({
        isNew: false,
        fundamentalFlag: false,
        prevNeedsDeepRefresh: false,
        deep: true,
        parked: true,
        safetyStale: true,
        prevStatus: "parked",
      }),
    ).toBe(false);
    expect(
      computeNeedsDeep({
        isNew: false,
        fundamentalFlag: true,
        prevNeedsDeepRefresh: false,
        deep: true,
        parked: true,
        safetyStale: true,
        prevStatus: "parked",
      }),
    ).toBe(true);
  });

  test("snapshot-tier quiet row with no queue → NOT queued (no blanket churn)", () => {
    expect(
      computeNeedsDeep({
        isNew: false,
        fundamentalFlag: false,
        prevNeedsDeepRefresh: false,
        deep: false,
        parked: false,
        safetyStale: true,
        prevStatus: "ok",
      }),
    ).toBe(false);
  });
});

describe("isIpoQueuedToday — IPO-queue → NEW report visibility (task 11-d)", () => {
  test("pending queue + the IPO tracker's marker verdict → true (counts as NEW in the day report)", () => {
    expect(isIpoQueuedToday({ needsDeepRefresh: true, verdict: "New IPO listing — deep research queued" })).toBe(true);
  });

  test("an import-satisfied row (flag cleared) → false, even if the verdict text lingers", () => {
    expect(isIpoQueuedToday({ needsDeepRefresh: false, verdict: "New IPO listing — deep research queued" })).toBe(false);
  });

  test("queue pending but verdict replaced by the engine classification → false (the import landed)", () => {
    expect(isIpoQueuedToday({ needsDeepRefresh: true, verdict: "Quality Compounder" })).toBe(false);
  });

  test("null / undefined prev → false", () => {
    expect(isIpoQueuedToday(null)).toBe(false);
    expect(isIpoQueuedToday(undefined)).toBe(false);
  });

  test("null verdict with a pending queue → false (no marker, no fabrication)", () => {
    expect(isIpoQueuedToday({ needsDeepRefresh: true, verdict: null })).toBe(false);
  });
});

describe("parseDeepSnapshot — tolerant read of persisted deepJson", () => {
  const valid: DeepSnapshot = {
    v: 1,
    classification: "Quality Compounder",
    longTermScore: 78,
    iiScore: 74,
    bqScore: 71,
    compounderScore: 76,
    coffeeCan: "NEAR PASS",
    coffeeCanYearsPassed: 8,
    coffeeCanYearsTested: 10,
    redFlagHigh: 0,
    redFlagTotal: 3,
    hardGateCount: 1,
    defensiveVerdict: null,
    valuationVerdict: "Reasonable",
    valuationStage: "Stage 2",
    marginOfSafetyPct: 12.34,
    peVs5yPct: -8.2,
    roe: 21.5,
    roce: 26.1,
    revenueCagr5y: 14.2,
    patCagr5y: 16.8,
    ebitdaMargin: 24.5,
    cfoToPat: 1.05,
    debtToEquity: 0.12,
    promoterHolding: 54.6,
    promoterPledge: 0,
    historyYears: 11,
    sectorEngine: { key: "it", title: "IT", verdict: "Standard" },
    computedAt: "2026-03-01T13:15:00.000Z",
  };

  test("round-trips a valid v1 snapshot", () => {
    const out = parseDeepSnapshot(JSON.stringify(valid));
    expect(out).not.toBeNull();
    expect(out!.classification).toBe("Quality Compounder");
    expect(out!.marginOfSafetyPct).toBeCloseTo(12.34, 6);
    expect(out!.sectorEngine!.key).toBe("it");
  });
  test("null / undefined / empty string → null", () => {
    expect(parseDeepSnapshot(null)).toBeNull();
    expect(parseDeepSnapshot(undefined)).toBeNull();
    expect(parseDeepSnapshot("")).toBeNull();
  });
  test("corrupt JSON → null (one bad row must never 500 a view)", () => {
    expect(parseDeepSnapshot("{not json")).toBeNull();
    expect(parseDeepSnapshot("null")).toBeNull();
    expect(parseDeepSnapshot("42")).toBeNull();
  });
  test("wrong version → null (schema evolution stays honest)", () => {
    expect(parseDeepSnapshot(JSON.stringify({ ...valid, v: 2 }))).toBeNull();
    expect(parseDeepSnapshot(JSON.stringify({ ...valid, v: undefined }))).toBeNull();
  });
  test("v1 with null numeric fields is still valid (partial snapshots survive)", () => {
    const sparse: DeepSnapshot = { ...valid, roe: null, compounderScore: null, sectorEngine: null };
    const out = parseDeepSnapshot(JSON.stringify(sparse));
    expect(out).not.toBeNull();
    expect(out!.roe).toBeNull();
    expect(out!.sectorEngine).toBeNull();
    expect(out!.classification).toBe("Quality Compounder");
  });
});
