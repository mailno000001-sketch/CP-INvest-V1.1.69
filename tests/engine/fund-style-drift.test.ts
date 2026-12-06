import { describe, expect, test } from "bun:test";
import {
  assessFundStyleDrift,
  buildStyleFacts,
  describeStyleDays,
  MANAGER_UNPROVEN_WINDOW_DAYS,
  DRIFT_MCAP_SHIFT_PCT,
  DRIFT_MCAP_SEVERE_PCT,
  DRIFT_TOP10_PP,
  DRIFT_SECTOR_PP,
  STYLE_WATCH_WIDENING,
  type FundStyleSnapshotLite,
} from "../../src/lib/engine/fund-style-drift";

const NOW = Date.parse("2026-10-11T00:00:00Z");

function snap(asOfKey: string, over: Partial<FundStyleSnapshotLite> = {}): FundStyleSnapshotLite {
  return {
    asOfKey,
    managerName: "Jane Doe",
    category: "Flexi Cap",
    style: {
      medianHoldingMcapCr: 80_000,
      top10WeightPct: 40,
      resolvedWeightPct: 60,
      topSectors: [
        { sector: "Financials", weightPct: 25 },
        { sector: "IT", weightPct: 18 },
        { sector: "Consumer", weightPct: 12 },
      ],
    },
    ...over,
  };
}

describe("assessFundStyleDrift — statuses", () => {
  test("zero snapshots → NO HISTORY YET with the honest how-it-fills note", () => {
    const w = assessFundStyleDrift([], NOW);
    expect(w.status).toBe("NO HISTORY YET");
    expect(w.managerChanges).toEqual([]);
    expect(w.managerSinceKey).toBeNull();
    expect(w.managerTenureDays).toBeNull();
    expect(w.driftFindings).toEqual([]);
    expect(w.bandWideningPp).toBe(0);
    expect(w.notes.join(" ")).toContain("NO HISTORY YET");
    expect(w.notes.join(" ")).toContain("second snapshot");
  });

  test("one snapshot → the manager line is known, drift honestly waits", () => {
    const w = assessFundStyleDrift([snap("2026-10-01")], NOW);
    expect(w.status).toBe("STABLE");
    expect(w.driftFindings).toEqual([]);
    expect(w.managerSinceKey).toBe("2026-10-01");
    expect(w.managerTenureDays).toBe(10);
    expect(w.notes.join(" ")).toContain("starts with the next sweep");
  });

  test("two identical snapshots → STABLE, full findings, zero widening", () => {
    const w = assessFundStyleDrift([snap("2026-07-01"), snap("2026-10-01")], NOW);
    expect(w.status).toBe("STABLE");
    expect(w.bandWideningPp).toBe(0);
    expect(w.driftFindings.length).toBe(3);
    expect(w.driftFindings.every((f) => f.verdict === "STABLE")).toBe(true);
    expect(w.notes.join(" ")).toContain("stable across the last two snapshots");
  });

  test("caller-supplied order is never trusted — snapshots are sorted by asOfKey", () => {
    const unsorted = [snap("2026-10-01"), snap("2025-10-01", { managerName: "Old Manager" })];
    const w = assessFundStyleDrift(unsorted, NOW);
    expect(w.managerChanges.length).toBe(1);
    expect(w.managerChanges[0]!.onKey).toBe("2026-10-01");
  });
});

describe("assessFundStyleDrift — manager changes + the unproven window", () => {
  test("a real change is recorded with from/to/onKey", () => {
    const w = assessFundStyleDrift(
      [snap("2026-01-01", { managerName: "John Smith" }), snap("2026-03-01")],
      NOW,
    );
    expect(w.managerChanges).toEqual([{ from: "John Smith", to: "Jane Doe", onKey: "2026-03-01" }]);
    expect(w.managerSinceKey).toBe("2026-03-01");
  });

  test("MANAGER UNPROVEN inside the window (224 days) → +3pp widening", () => {
    const w = assessFundStyleDrift(
      [snap("2026-01-01", { managerName: "John Smith" }), snap("2026-03-01")],
      NOW,
    );
    expect(w.status).toBe("MANAGER UNPROVEN");
    expect(w.bandWideningPp).toBe(3);
    expect(w.notes.join(" ")).toContain("John Smith → Jane Doe");
    expect(w.notes.join(" ")).toContain("unproven manager deserves wider bands");
  });

  test("boundary: exactly 548 days after the change (re-observed twice) → STILL unproven; 549 → STABLE", () => {
    const hist = [
      snap("2024-06-01", { managerName: "Old Manager" }),
      snap("2025-01-01"),
      snap("2025-10-01"),
      snap("2026-06-01"),
    ];
    const atEdge = assessFundStyleDrift(hist, Date.parse("2025-01-01T00:00:00Z") + MANAGER_UNPROVEN_WINDOW_DAYS * 86_400_000);
    expect(atEdge.status).toBe("MANAGER UNPROVEN");
    const pastEdge = assessFundStyleDrift(hist, Date.parse("2025-01-01T00:00:00Z") + (MANAGER_UNPROVEN_WINDOW_DAYS + 1) * 86_400_000);
    expect(pastEdge.status).toBe("STABLE");
    expect(pastEdge.notes.join(" ")).toContain("no longer flagged unproven");
  });

  test("sparse sweeps: the change at the LATEST snapshot → unproven regardless of the day window", () => {

    const w = assessFundStyleDrift(
      [snap("2024-01-01", { managerName: "Old Manager" }), snap("2024-06-01")],
      NOW,
    );
    expect(w.status).toBe("MANAGER UNPROVEN");
  });

  test("null → name is the FIRST KNOWN NAME — noted, never a change", () => {
    const w = assessFundStyleDrift(
      [snap("2026-01-01", { managerName: null }), snap("2026-03-01")],
      NOW,
    );
    expect(w.managerChanges).toEqual([]);
    expect(w.status).toBe("STABLE");
    const joined = w.notes.join(" ");
    expect(joined).toContain("first recorded");
    expect(joined).toContain("NOT counted as a change");
  });

  test("name → null (source stops disclosing) → honest note, no manager line", () => {
    const w = assessFundStyleDrift(
      [snap("2026-01-01"), snap("2026-03-01", { managerName: null })],
      NOW,
    );
    expect(w.managerChanges).toEqual([]);
    expect(w.managerSinceKey).toBeNull();
    expect(w.managerTenureDays).toBeNull();
    expect(w.notes.join(" ")).toContain("no manager name");
  });

  test("the manager-run walk-back: [A, B, B, B] → since the FIRST B snapshot", () => {
    const w = assessFundStyleDrift(
      [snap("2025-01-01", { managerName: "A" }), snap("2025-06-01"), snap("2026-01-01"), snap("2026-10-01")],
      NOW,
    );
    expect(w.managerSinceKey).toBe("2025-06-01");
  });

  test("MANAGER UNPROVEN wins over DRIFTING (both surfaces still listed)", () => {
    const w = assessFundStyleDrift(
      [
        snap("2026-01-01", { managerName: "John Smith" }),
        snap("2026-07-01"),

        snap("2026-10-01", {
          style: {
            medianHoldingMcapCr: 30_000,
            top10WeightPct: 48,
            resolvedWeightPct: 60,
            topSectors: snap("x").style.topSectors,
          },
        }),
      ],
      NOW,
    );
    expect(w.status).toBe("MANAGER UNPROVEN");
    expect(w.bandWideningPp).toBe(3);
    expect(w.driftFindings.filter((f) => f.verdict === "DRIFT").length).toBe(2);
  });
});

describe("assessFundStyleDrift — style drift thresholds", () => {
  test("median cap −51% → a DRIFT finding, but ONE non-severe finding does not flip the status", () => {
    const w = assessFundStyleDrift(
      [snap("2026-07-01"), snap("2026-10-01", { style: { ...snap("x").style, medianHoldingMcapCr: 39_200 } })],
      NOW,
    );
    expect(w.status).toBe("STABLE");
    const mcap = w.driftFindings.find((f) => f.metric === "Median holding market cap")!;
    expect(mcap.verdict).toBe("DRIFT");
    expect(mcap.deltaNote).toContain("−51%");
    expect(w.notes.join(" ")).toContain("drifting down the size curve");
  });

  test("median cap drifts UP too — a small-cap fund buying large-caps is the same drift (+65%)", () => {
    const w = assessFundStyleDrift(
      [snap("2026-07-01", { style: { ...snap("x").style, medianHoldingMcapCr: 20_000 } }), snap("2026-10-01")],
      NOW,
    );
    const mcap = w.driftFindings.find((f) => f.metric === "Median holding market cap")!;
    expect(mcap.verdict).toBe("DRIFT");
    expect(mcap.deltaNote).toContain("+300%");
    expect(w.notes.join(" ")).toContain("up the size curve");
  });

  test("exactly −50% is NOT a drift (strictly greater than)", () => {
    const w = assessFundStyleDrift(
      [snap("2026-07-01"), snap("2026-10-01", { style: { ...snap("x").style, medianHoldingMcapCr: 40_000 } })],
      NOW,
    );
    expect(w.status).toBe("STABLE");
    expect(w.driftFindings.every((f) => f.verdict === "STABLE")).toBe(true);
  });

  test("median cap −76% (> 75%) is SEVERE → DRIFTING on that one finding (+2pp)", () => {
    const w = assessFundStyleDrift(
      [snap("2026-07-01"), snap("2026-10-01", { style: { ...snap("x").style, medianHoldingMcapCr: 19_200 } })],
      NOW,
    );
    expect(w.status).toBe("DRIFTING");
    expect(w.bandWideningPp).toBe(2);
  });

  test("top-10 +5.5pp → DRIFT finding; exactly +5.0pp → not", () => {
    const over = (top10: number) => [snap("2026-07-01"), snap("2026-10-01", { style: { ...snap("x").style, top10WeightPct: top10 } })];
    const drift = assessFundStyleDrift(over(40 + DRIFT_TOP10_PP + 0.5), NOW);
    expect(drift.driftFindings.find((f) => f.metric === "Top-10 holdings weight")!.verdict).toBe("DRIFT");
    const exact = assessFundStyleDrift(over(40 + DRIFT_TOP10_PP), NOW);
    expect(exact.driftFindings.find((f) => f.metric === "Top-10 holdings weight")!.verdict).toBe("STABLE");
  });

  test("a sector entering at exactly 10pp AND another leaving at 12pp → 2 events → DRIFTING", () => {
    const w = assessFundStyleDrift(
      [
        snap("2026-07-01"),
        snap("2026-10-01", {
          style: {
            medianHoldingMcapCr: 80_000,
            top10WeightPct: 40,
            resolvedWeightPct: 60,
            topSectors: [
              { sector: "Financials", weightPct: 25 },
              { sector: "PSU Banks", weightPct: DRIFT_SECTOR_PP },
              { sector: "IT", weightPct: 18 },
            ],
          },
        }),
      ],
      NOW,
    );
    const events = w.driftFindings.filter((f) => f.metric === "Sector mix");
    expect(events.length).toBe(2);
    expect(events.every((f) => f.verdict === "DRIFT")).toBe(true);
    expect(w.status).toBe("DRIFTING");
  });

  test("a sector entering at 9.9pp (below the bar) → not an event, the STABLE sector line", () => {
    const w = assessFundStyleDrift(
      [
        snap("2026-07-01"),
        snap("2026-10-01", {
          style: {
            medianHoldingMcapCr: 80_000,
            top10WeightPct: 40,
            resolvedWeightPct: 60,
            topSectors: [
              { sector: "Financials", weightPct: 25 },
              { sector: "IT", weightPct: 18 },
              { sector: "PSU Banks", weightPct: 9.9 },
            ],
          },
        }),
      ],
      NOW,
    );

    expect(w.driftFindings.filter((f) => f.metric === "Sector mix" && f.verdict === "DRIFT").length).toBe(1);
    expect(w.status).toBe("STABLE");
  });

  test("non-comparable mcap (previous null) → skipped with the honest note, never guessed", () => {
    const w = assessFundStyleDrift(
      [
        snap("2026-07-01", { style: { medianHoldingMcapCr: null, top10WeightPct: 40, resolvedWeightPct: 60, topSectors: [] } }),
        snap("2026-10-01"),
      ],
      NOW,
    );
    expect(w.driftFindings.find((f) => f.metric === "Median holding market cap")).toBeUndefined();
    expect(w.notes.join(" ")).toContain("not comparable");
  });

  test("category re-label is REPORTED, never counted as drift", () => {
    const w = assessFundStyleDrift(
      [snap("2026-07-01", { category: "Large Cap" }), snap("2026-10-01", { category: "Flexi Cap" })],
      NOW,
    );
    expect(w.categoryChanges).toEqual([{ from: "Large Cap", to: "Flexi Cap", onKey: "2026-10-01" }]);
    expect(w.status).toBe("STABLE");
    expect(w.notes.join(" ")).toContain("re-labelled");
    expect(w.notes.join(" ")).toContain("never counted as style drift");
  });
});

describe("assessFundStyleDrift — the widening map + band note", () => {
  test("STYLE_WATCH_WIDENING: 3 / 2 / 0 / 0 exactly", () => {
    expect(STYLE_WATCH_WIDENING["MANAGER UNPROVEN"]).toBe(3);
    expect(STYLE_WATCH_WIDENING["DRIFTING"]).toBe(2);
    expect(STYLE_WATCH_WIDENING["STABLE"]).toBe(0);
    expect(STYLE_WATCH_WIDENING["NO HISTORY YET"]).toBe(0);
  });

  test("widening > 0 → the plain-English band note", () => {
    const w = assessFundStyleDrift(
      [snap("2026-01-01", { managerName: "John Smith" }), snap("2026-03-01")],
      NOW,
    );
    expect(w.notes.some((n) => n.includes("Projection bands widen +3pp"))).toBe(true);
    expect(w.notes.some((n) => n.includes("BOTH the bear and the bull edge"))).toBe(true);
  });

  test("the exported thresholds are the documented numbers", () => {
    expect(MANAGER_UNPROVEN_WINDOW_DAYS).toBe(548);
    expect(DRIFT_MCAP_SHIFT_PCT).toBe(50);
    expect(DRIFT_MCAP_SEVERE_PCT).toBe(75);
    expect(DRIFT_TOP10_PP).toBe(5);
    expect(DRIFT_SECTOR_PP).toBe(10);
  });
});

describe("describeStyleDays — the shared plain-English age", () => {
  test("days → months → years exactly as the notes print them", () => {
    expect(describeStyleDays(0)).toBe("0 days");
    expect(describeStyleDays(1)).toBe("1 day");
    expect(describeStyleDays(30)).toBe("30 days");
    expect(describeStyleDays(44)).toBe("44 days");
    expect(describeStyleDays(45)).toBe("1 months");
    expect(describeStyleDays(120)).toBe("4 months");
    expect(describeStyleDays(731)).toBe("2.0 years");
  });
});

describe("buildStyleFacts — one sweep's style facts (pure, hand-computed)", () => {
  const companies = new Map<string, { sector: string | null; marketCapCr: number | null }>([
    ["AAA", { sector: "IT", marketCapCr: 1_000 }],
    ["BBB", { sector: "IT", marketCapCr: 3_000 }],
    ["CCC", { sector: null, marketCapCr: null }],
    ["DDD", { sector: "Financials", marketCapCr: 90_000 }],
    ["EEE", { sector: "Consumer", marketCapCr: 200_000 }],
  ]);

  test("median = plain median of resolved non-null caps (documented choice)", () => {

    const f = buildStyleFacts(
      [
        { ticker: "AAA", weightPct: 10 },
        { ticker: "BBB", weightPct: 20 },
        { ticker: "DDD", weightPct: 30 },
        { ticker: "EEE", weightPct: 5 },
      ],
      companies,
    );
    expect(f.medianHoldingMcapCr).toBe(46_500);
  });

  test("top-10 weight sums the 10 LARGEST disclosed weights — unresolved included", () => {
    const holdings = [
      { ticker: "AAA", weightPct: 9 },
      { ticker: null, weightPct: 8 },
      { ticker: "BBB", weightPct: 7 },
      { ticker: "CCC", weightPct: 6 },
      { ticker: "DDD", weightPct: 5 },
      { ticker: "EEE", weightPct: 4 },
      { ticker: null, weightPct: 3 },
      { ticker: null, weightPct: 2 },
      { ticker: null, weightPct: 1 },
      { ticker: null, weightPct: 0.5 },
      { ticker: null, weightPct: 40 },
    ];
    const f = buildStyleFacts(holdings, companies);

    expect(f.top10WeightPct).toBe(85);
    expect(f.resolvedWeightPct).toBe(31);
  });

  test("top sectors: Σ weight per sector over resolved holdings, null → Unclassified, top-3 only", () => {
    const f = buildStyleFacts(
      [
        { ticker: "AAA", weightPct: 10 },
        { ticker: "BBB", weightPct: 20 },
        { ticker: "CCC", weightPct: 5 },
        { ticker: "DDD", weightPct: 12 },
        { ticker: null, weightPct: 50 },
      ],
      companies,
    );
    expect(f.topSectors).toEqual([
      { sector: "IT", weightPct: 30 },
      { sector: "Financials", weightPct: 12 },
      { sector: "Unclassified", weightPct: 5 },
    ]);
  });

  test("empty holdings → honest empty facts (null median, 0 weights, no sectors)", () => {
    const f = buildStyleFacts([], companies);
    expect(f.medianHoldingMcapCr).toBeNull();
    expect(f.top10WeightPct).toBe(0);
    expect(f.resolvedWeightPct).toBe(0);
    expect(f.topSectors).toEqual([]);
  });

  test("no company coverage → median null, resolved weight still counted, everything Unclassified", () => {
    const f = buildStyleFacts([{ ticker: "ZZZ", weightPct: 7 }], companies);
    expect(f.medianHoldingMcapCr).toBeNull();
    expect(f.resolvedWeightPct).toBe(7);
    expect(f.topSectors).toEqual([{ sector: "Unclassified", weightPct: 7 }]);
  });
});
