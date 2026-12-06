import { describe, expect, test } from "bun:test";
import {
  bearEvidence,
  SHORT_LOOKBACK_DAYS,
  SHORT_RISING_PCT,
  SLB_HIGH_UTIL_PCT,
  SLB_MODERATE_UTIL_PCT,
  type ShortInterestObs,
  type SlbObs,
  type LegalObs,
} from "../../src/lib/engine/bear-evidence";

import type { SubsidiaryFinancialRow } from "../../src/lib/engine/subsidiary-stress";

const AS_OF = "2026-02-25";

const call = (over: {
  shortInterest?: ShortInterestObs[];
  slb?: SlbObs[];
  subsidiaries?: SubsidiaryFinancialRow[];
  consolidated?: { pat: number | null; revenue: number | null };
  asOfKey?: string;
  legal?: LegalObs[];
}) =>
  bearEvidence({
    companyName: "Test Industries",
    shortInterest: over.shortInterest ?? [],
    slb: over.slb ?? [],
    consolidated: over.consolidated ?? { pat: null, revenue: null },
    subsidiaries: over.subsidiaries ?? [],
    legal: over.legal ?? [],
    asOfKey: over.asOfKey ?? AS_OF,
  });

describe("bear-evidence — leg 1: short interest (the NSE disclosure)", () => {
  test("a +30% build over ~30 days reads RISING with both quantities cited", () => {
    const read = call({
      shortInterest: [
        { dateKey: "2026-01-05", shortQty: 100_000 },
        { dateKey: "2026-02-20", shortQty: 130_000, pctOfEquity: 1.75 },
      ],
    });
    expect(read.shortInterest.reading).toBe("RISING");
    expect(read.shortInterest.latestShortQty).toBe(130_000);
    expect(read.shortInterest.priorShortQty).toBe(100_000);
    expect(read.shortInterest.risingPct).toBeCloseTo(30, 6);
    expect(read.shortInterest.pctOfEquity).toBe(1.75);
    expect(read.shortInterest.note).toContain("RISING");
    expect(read.shortInterest.note).toContain("1.75");
  });

  test("the exact +20% boundary reads RISING (≥ the band edge)", () => {
    const read = call({
      shortInterest: [
        { dateKey: "2026-01-05", shortQty: 100_000 },
        { dateKey: "2026-02-20", shortQty: 120_000 },
      ],
    });
    expect(read.shortInterest.reading).toBe("RISING");
    expect(SHORT_RISING_PCT).toBe(20);
  });

  test("a −20% unwind reads EASING; a +10% drift reads STEADY", () => {
    const easing = call({
      shortInterest: [
        { dateKey: "2026-01-05", shortQty: 100_000 },
        { dateKey: "2026-02-20", shortQty: 80_000 },
      ],
    });
    expect(easing.shortInterest.reading).toBe("EASING");
    const steady = call({
      shortInterest: [
        { dateKey: "2026-01-05", shortQty: 100_000 },
        { dateKey: "2026-02-20", shortQty: 110_000 },
      ],
    });
    expect(steady.shortInterest.reading).toBe("STEADY");
  });

  test("no row at/before the 30-day cutoff → ABSTAIN (no honest comparison pair)", () => {
    const read = call({
      shortInterest: [
        { dateKey: "2026-02-10", shortQty: 100_000 },
        { dateKey: "2026-02-24", shortQty: 150_000 },
      ],
    });
    expect(read.shortInterest.reading).toBe("ABSTAIN");
    expect(read.shortInterest.risingPct).toBeNull();
    expect(read.shortInterest.note).toContain("no honest rise/fall read");
    expect(SHORT_LOOKBACK_DAYS).toBe(30);
  });

  test("no rows at all → ABSTAIN naming the sweep", () => {
    const read = call({});
    expect(read.shortInterest.reading).toBe("ABSTAIN");
    expect(read.shortInterest.note).toContain("short-selling disclosure");
  });
});

describe("bear-evidence — leg 2: SLB utilization (the borrow tape)", () => {
  test("600k of 1M lendable on loan → 60% HIGH utilization, the fee carried", () => {
    const read = call({
      slb: [{ dateKey: "2026-02-24", lendableQty: 1_000_000, borrowedQty: 600_000, lendingFeePct: 12.5 }],
    });
    expect(read.slb.reading).toBe("HIGH");
    expect(read.slb.utilizationPct).toBe(60);
    expect(read.slb.lendingFeePct).toBe(12.5);
    expect(read.slb.note).toContain("60.0% utilization");
    expect(read.verdict).toContain("borrow is hard");
    expect(SLB_HIGH_UTIL_PCT).toBe(50);
  });

  test("30% → MODERATE; 10% → LIGHT (the engine's own bands)", () => {
    const mod = call({ slb: [{ dateKey: "2026-02-24", lendableQty: 1_000_000, borrowedQty: 300_000, lendingFeePct: null }] });
    expect(mod.slb.reading).toBe("MODERATE");
    expect(SLB_MODERATE_UTIL_PCT).toBe(20);
    const light = call({ slb: [{ dateKey: "2026-02-24", lendableQty: 1_000_000, borrowedQty: 100_000, lendingFeePct: null }] });
    expect(light.slb.reading).toBe("LIGHT");
  });

  test("the LATEST session with a computable pair wins (an older pair is honest fallback)", () => {
    const read = call({
      slb: [
        { dateKey: "2026-01-20", lendableQty: 1_000_000, borrowedQty: 900_000, lendingFeePct: null },
        { dateKey: "2026-02-24", lendableQty: 800_000, borrowedQty: null, lendingFeePct: null },
        { dateKey: "2026-02-23", lendableQty: 500_000, borrowedQty: 400_000, lendingFeePct: null },
      ],
    });
    expect(read.slb.asOfKey).toBe("2026-02-23");
    expect(read.slb.utilizationPct).toBe(80);
  });

  test("rows but no lendable/borrowed pair anywhere → ABSTAIN (not computable, never guessed)", () => {
    const read = call({ slb: [{ dateKey: "2026-02-24", lendableQty: null, borrowedQty: null, lendingFeePct: 3 }] });
    expect(read.slb.reading).toBe("ABSTAIN");
    expect(read.slb.note).toContain("not computable");
  });
});

describe("bear-evidence — leg 3: subsidiary stress (the engine's first consumer)", () => {
  const subs: SubsidiaryFinancialRow[] = [
    { subsidiaryName: "Bleeding Retail Pvt Ltd", patCr: -500, revenueCr: 2_500, ownershipPct: 100 },
    { subsidiaryName: "Healthy Logistics Pvt Ltd", patCr: 120, revenueCr: 800, ownershipPct: 100 },
  ];

  test("loss-makers at 50% of consolidated PAT → stressScore 2 (loss leg 2 + revenue leg 1, capped)", () => {
    const read = call({ consolidated: { pat: 1_000, revenue: 5_000 }, subsidiaries: subs });
    expect(read.subsidiary.stressScore).toBe(2);
    expect(read.subsidiary.lossPct).toBe(50);
    expect(read.subsidiary.revenueShare).toBe(50);
    expect(read.subsidiary.lossMakers).toContain("Bleeding Retail Pvt Ltd");
  });

  test("consolidated PAT missing/non-positive → the stress read abstains (never a bent ratio)", () => {
    const read = call({ consolidated: { pat: null, revenue: 5_000 }, subsidiaries: subs });
    expect(read.subsidiary.stressScore).toBeNull();
    const lossParent = call({ consolidated: { pat: -200, revenue: 5_000 }, subsidiaries: subs });
    expect(lossParent.subsidiary.stressScore).toBeNull();
  });

  test("no subsidiary rows → NO_SUBSIDIARY_DATA abstain", () => {
    const read = call({ consolidated: { pat: 1_000, revenue: 5_000 }, subsidiaries: [] });
    expect(read.subsidiary.stressScore).toBeNull();
    expect(read.subsidiary.note).toContain("NO_SUBSIDIARY_DATA");
  });
});

describe("bear-evidence — the assembled read (display-only, never a score)", () => {
  test("all four legs bearish: measuredLegs 4 and the verdict assembles the bits", () => {
    const read = call({
      shortInterest: [
        { dateKey: "2026-01-05", shortQty: 100_000 },
        { dateKey: "2026-02-20", shortQty: 150_000 },
      ],
      slb: [{ dateKey: "2026-02-24", lendableQty: 1_000_000, borrowedQty: 700_000, lendingFeePct: null }],
      consolidated: { pat: 1_000, revenue: 5_000 },
      subsidiaries: [{ subsidiaryName: "Bleeding Unit", patCr: -600, revenueCr: 1_000 }],

      legal: [
        { dateKey: "2026-01-15", forum: "NCLT", label: "LIQUIDATION" },
        { dateKey: "2026-02-10", forum: "NCLAT", label: "APPEAL" },
      ],
    });
    expect(read.measuredLegs).toBe(4);
    expect(read.verdict).toContain("BEAR EVIDENCE");
    expect(read.verdict).toContain("short interest RISING");
    expect(read.verdict).toContain("SLB utilization");
    expect(read.verdict).toContain("SEVERE");
    expect(read.verdict).toContain("2 legal proceeding(s) active (NCLAT/NCLT)");
    expect(read.verdict).toContain("4/4 legs measured");

    expect("tilt" in read).toBe(false);
  });

  test("nothing bearish: the honest none-of-the-legs verdict with each leg's state", () => {
    const read = call({
      shortInterest: [
        { dateKey: "2026-01-05", shortQty: 100_000 },
        { dateKey: "2026-02-20", shortQty: 105_000 },
      ],
      slb: [{ dateKey: "2026-02-24", lendableQty: 1_000_000, borrowedQty: 100_000, lendingFeePct: null }],
      consolidated: { pat: 1_000, revenue: 5_000 },
      subsidiaries: [{ subsidiaryName: "Solid Unit", patCr: 200, revenueCr: 900 }],
    });
    expect(read.measuredLegs).toBe(3);
    expect(read.verdict).toContain("none of the four legs reads bearish");
  });

  test("the legal leg (LEG 4): no rows ⇒ ABSTAIN with the coverage wording; older-than-window rows ⇒ ABSTAIN with the window wording; undated rows drop", () => {
    const none = call({
      shortInterest: [],
      slb: [],
      subsidiaries: [],
      consolidated: { pat: null, revenue: null },
    });
    expect(none.legal.reading).toBe("ABSTAIN");
    expect(none.legal.activeCount).toBe(0);
    expect(none.legal.note).toContain("tracker has not stored it");
    expect(none.legal.note).toContain("never a claim of legal cleanliness");

    const old = call({
      shortInterest: [],
      slb: [],
      subsidiaries: [],
      consolidated: { pat: null, revenue: null },
      asOfKey: "2026-06-01",
      legal: [{ dateKey: "2024-06-01", forum: "SAT", label: "APPEAL" }],
    });
    expect(old.legal.reading).toBe("ABSTAIN");
    expect(old.legal.note).toContain("none inside the trailing 365-day window");

    const mixed = call({
      shortInterest: [],
      slb: [],
      subsidiaries: [],
      consolidated: { pat: null, revenue: null },
      asOfKey: "2026-06-01",
      legal: [
        { dateKey: "not-a-date", forum: "NCLT", label: "X" },
        { dateKey: "2026-03-01", forum: "nclt", label: "Y" },
      ],
    });
    expect(mixed.legal.reading).toBe("ACTIVE");
    expect(mixed.legal.activeCount).toBe(1);
    expect(mixed.legal.forums).toEqual(["NCLT"]);
    expect(mixed.legal.note).toContain("1 undated/future row(s) dropped");
  });

  test("future rows never enter: an asOf before every row → all legs abstain on the dated reads", () => {
    const read = call({
      shortInterest: [{ dateKey: "2026-02-20", shortQty: 150_000 }],
      slb: [{ dateKey: "2026-02-24", lendableQty: 1_000_000, borrowedQty: 700_000, lendingFeePct: null }],
      asOfKey: "2026-01-01",
    });
    expect(read.shortInterest.reading).toBe("ABSTAIN");
    expect(read.slb.reading).toBe("ABSTAIN");
    expect(read.measuredLegs).toBe(0);
  });

  test("an invalid asOfKey degrades to row order — the prior leg is a strictly older row, never a self-pair", () => {
    const read = call({
      shortInterest: [
        { dateKey: "2026-01-05", shortQty: 100_000 },
        { dateKey: "2026-02-20", shortQty: 130_000 },
      ],
      asOfKey: "garbage",
    });

    expect(read.shortInterest.reading).toBe("RISING");
    expect(read.shortInterest.priorShortQty).toBe(100_000);
    expect(read.notes.some((n) => n.includes("not a valid YYYY-MM-DD"))).toBe(true);
  });
});
