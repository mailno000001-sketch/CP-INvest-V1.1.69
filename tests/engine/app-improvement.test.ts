import { describe, expect, test } from "bun:test";
import {
  improvementScore,
  improvementVerdict,
  prioritizeSuggestions,
  suggestionIdentity,
  onDemandFetchEngines,
  enginesWithoutTests,
  autoEngineCensus,
  APP_IMPROVEMENT_DESCRIPTION,
  type SuggestionInput,
} from "@/lib/engine/app-improvement";

const mk = (area: SuggestionInput["area"], key: string, impact: SuggestionInput["impact"], effort: SuggestionInput["effort"]): SuggestionInput =>
    ({ area, key, title: key, detail: "-", impact, effort });

describe("improvementScore — the honest 7-area convergence", () => {
  test("no open suggestions → 100 EXCELLENT", () => {
    expect(improvementScore([])).toBe(100);
    expect(improvementVerdict(100)).toBe("EXCELLENT");
  });

  test("one HIGH suggestion in one area → that area drops 40, others stay 100", () => {
    const s = improvementScore([{ area: "api-health", impact: "high" }]);
    expect(s).toBe(Math.round((60 + 600) / 7));
  });

  test("HIGH + MEDIUM in the SAME area stack (100 − 40 − 20 = 40)", () => {
    const s = improvementScore([
      { area: "api-health", impact: "high" },
      { area: "api-health", impact: "medium" },
    ]);
    expect(s).toBe(Math.round((40 + 600) / 7));
  });

  test("LOW-impact suggestions barely move the score (−5 each)", () => {
    const s = improvementScore([{ area: "feature-gap", impact: "low" }]);
    expect(s).toBe(Math.round((95 + 600) / 7));
  });

  test("every area hammered → floors at 0, verdict IMPROVABLE", () => {
    const areas = ["api-health", "data-completeness", "fetch-reliability", "website-integration", "engine-automation", "test-sync", "feature-gap"] as const;
    const s = improvementScore(areas.flatMap((a) => [
      { area: a, impact: "high" }, { area: a, impact: "high" }, { area: a, impact: "high" },
    ]));
    expect(s).toBe(0);
    expect(improvementVerdict(s)).toBe("IMPROVABLE");
  });

  test("unknown areas do not crash the score (ignored honestly)", () => {
    expect(improvementScore([{ area: "mystery", impact: "high" }])).toBe(100);
  });
});

describe("prioritizeSuggestions — impact first, cheap wins next", () => {

  test("HIGH beats MEDIUM beats LOW regardless of effort", () => {
    const sorted = prioritizeSuggestions([
      mk("data-completeness", "low-but-trivial", "low", "small"),
      mk("api-health", "medium-thing", "medium", "large"),
      mk("fetch-reliability", "high-thing", "high", "large"),
    ]);
    expect(sorted.map((s) => s.key)).toEqual(["high-thing", "medium-thing", "low-but-trivial"]);
  });

  test("same impact → SMALL effort surfaces first (cheap win)", () => {
    const sorted = prioritizeSuggestions([
      mk("api-health", "big-build", "high", "large"),
      mk("api-health", "quick-win", "high", "small"),
    ]);
    expect(sorted[0].key).toBe("quick-win");
  });

  test("ties break deterministically on area/key (stable across passes)", () => {
    const a = prioritizeSuggestions([mk("api-health", "b", "medium", "small"), mk("api-health", "a", "medium", "small")]);
    const b = prioritizeSuggestions([mk("api-health", "a", "medium", "small"), mk("api-health", "b", "medium", "small")]);
    expect(a.map((s) => s.key)).toEqual(b.map((s) => s.key));
  });

  test("the input list is never mutated (pure sort)", () => {
    const input = [mk("api-health", "x", "low", "small"), mk("api-health", "y", "high", "large")];
    const before = input.map((s) => s.key).join();
    prioritizeSuggestions(input);
    expect(input.map((s) => s.key).join()).toBe(before);
  });
});

describe("suggestionIdentity — the (area, key) dedupe the DB unique uses", () => {
  test("area + key form the identity", () => {
    expect(suggestionIdentity(mk("api-health", "route:/api/x", "high", "small"))).toBe("api-health:route:/api/x");
  });
});

describe("engine-coverage detectors — the owner's automation + test-sync rules", () => {
  test("onDemandFetchEngines: only NON-auto engines whose purpose mentions fetching AND are not by-design user-input compute engines", () => {
    const list = onDemandFetchEngines();

    for (const e of list) {
      expect(e.auto).toBe(false);
      expect(/fetch|sweep|track|import|backfill|search|scrape|collector|pipeline/i.test(e.purpose)).toBe(true);
    }

    const ids = new Set(list.map((e) => e.id));
    expect(ids.has("self-heal")).toBe(false);
    expect(ids.has("app-improvement")).toBe(false);

    expect(ids.has("data-rebuild")).toBe(false);

    expect(ids.has("code-links")).toBe(false);
    for (const e of list) {
      expect(/wipe/i.test(e.purpose)).toBe(false);
      expect(/never automatically|owner's explicit confirm|runs on user input/i.test(e.autoNote ?? "")).toBe(false);
      expect(/zero network|zero tokens|pure local read|pure math|no network/i.test(e.purpose)).toBe(false);
      expect(/zero network|zero tokens|pure local read|pure math|no network/i.test(e.autoNote ?? "")).toBe(false);
    }
  });

  test("the 2026-11-23 false-positive fix: the 18 compute engines that run on user input are NOT suggested for scheduling", () => {
    const list = onDemandFetchEngines();
    const ids = new Set(list.map((e) => e.id));
    for (const id of [
      "fund-rolling",
      "fund-overlap",
      "fund-risk-metrics",
      "india-vix",
      "delivery-analysis",
      "macro-event-calendar",
      "event-price-impact",
      "decomposition",
      "cycle-normalization",
      "fund-style-drift",
      "kalman-beta",
      "score-confidence",
      "stacked-ensemble",
      "truth-archive",
      "grade-thresholds",
      "market-impact-cost",
      "cost-of-debt",
      "index-earnings",
    ]) {
      expect(ids.has(id)).toBe(false);
    }
  });

  test("enginesWithoutTests: behavioural engines with no test file are listed; types-only modules are not", () => {
    const list = enginesWithoutTests();
    for (const e of list) {
      expect(e.testFile).toBeNull();
      expect(/pure type|type contract|shared type|manifest/i.test(e.purpose)).toBe(false);
    }
    const ids = new Set(list.map((e) => e.id));
    expect(ids.has("types")).toBe(false);
    expect(ids.has("math")).toBe(false);
  });

  test("autoEngineCensus partitions the registry exactly", () => {
    const c = autoEngineCensus();
    expect(c.total).toBe(c.auto + c.onDemand);
    expect(c.total).toBeGreaterThanOrEqual(57);
    expect(c.auto).toBeGreaterThanOrEqual(25);
  });

  test("the description names the full-app coverage contract", () => {
    expect(APP_IMPROVEMENT_DESCRIPTION).toContain("probes every layer");
    expect(APP_IMPROVEMENT_DESCRIPTION).toContain("Full-app coverage");
  });
});
