import { describe, expect, test } from "bun:test";
import { formulaAudit, formulaAuditVerdictLine } from "@/lib/engine/formula-audit";

describe("formula-audit — the app-wide formula self-test", () => {
  const r = formulaAudit();

  test("every formula check passes (a FAIL = a drifted formula)", () => {
    expect(r.failed).toBe(0);
    expect(r.allPass).toBe(true);
  });

  test("the audit ledger is self-consistent (kernel + engine checks = the reported total)", () => {
    expect(r.kernel.formulas).toBe(190);

    expect(r.formulas).toBe(r.kernel.formulas + r.engines.reduce((n, e) => n + e.checks.length, 0));
    expect(r.formulas).toBe(1745);
    expect(r.enginesAudited).toBe(104);
    expect(r.enginesAudited).toBe(r.engines.length);
    expect(r.engines.length).toBeGreaterThanOrEqual(90);
  });

  test("every engine group contributes ≥ 3 checks — no empty stubs", () => {
    for (const e of r.engines) {
      expect(e.checks.length).toBeGreaterThanOrEqual(3);
    }
  });

  test("the owner's headline engines are all audited", () => {
    const ids = new Set(r.engines.map((e) => e.engine));
    for (const expected of [
      "metrics", "planner-math",
      "coffee-can", "forward-prediction", "fund-projection",
      "technical-analysis", "risk-analytics", "exit-signals", "dcf", "scenarios",
      "dividend-consistency", "relative-valuation", "scores-and-parsers",

      "peter-lynch", "joel-greenblatt", "compounder-score", "pead",
      "promoter-behaviour", "growth-potential", "sector-benchmark", "insider-tracking",
      "order-impact", "score-history", "compounder-lab", "backtest",
      "market-regime", "analyst-revision", "position-sizing",

      "saurabh-mukherjea",
      "swing-patterns",
      "momentum-score", "shareholder-yield", "red-flags",
      "mf-investor-scores", "prediction-accuracy",

      "scoring-honesty", "score-changelog",

      "long-horizon-projection", "analogue-engine", "prediction-diff",

      "fund-style-drift",

      "self-learning-weights",

      "band-calibration", "event-tilt-calibration", "expectations-gap",
      "pead-event-risk", "decomposition", "cycle-normalization",

      "error-taxonomy", "skill-score", "walk-forward-backfill", "score-ic-spreads",
      "cross-sectional-audit", "froth-gauge", "drawdown-expectation",
      "decision-journal",

      "prediction-v3-math",

      "joint-coefficient-fit", "probability-calibration",
    ]) {
      expect(ids.has(expected)).toBe(true);
    }
  });

  test("pinned known answers stay pinned (a change is a decision, never an accident)", () => {
    const byEngine = new Map(r.engines.map((e) => [e.engine, e.checks]));

    expect(byEngine.get("planner-math")!.find((c) => c.expected === 121000)?.pass).toBe(true);

    const d = byEngine.get("dividend-consistency")!;
    expect(d.find((c) => c.expected === 70)?.pass).toBe(true);
    expect(d.find((c) => c.expected === 100)?.pass).toBe(true);
    expect(d.find((c) => c.expected === 25)?.pass).toBe(true);

    const x = byEngine.get("exit-signals")!;
    expect(x.find((c) => c.input.includes("expected EXIT REVIEW"))?.pass).toBe(true);
    expect(x.find((c) => c.expected === 24)?.pass).toBe(true);

    const ly = byEngine.get("peter-lynch")!;

    expect(ly.find((c) => c.expected === 34)?.pass).toBe(true);
    expect(ly.find((c) => c.expected === 203)?.pass).toBe(true);
    expect(ly.find((c) => c.expected === 237)?.pass).toBe(true);
    const gb = byEngine.get("joel-greenblatt")!;
    expect(gb.find((c) => c.expected === 375)?.pass).toBe(true);
    expect(gb.find((c) => c.expected === 10)?.pass).toBe(true);
    expect(gb.find((c) => c.expected === 50)?.pass).toBe(true);
    expect(gb.find((c) => c.expected === 100)?.pass).toBe(true);
    expect(gb.find((c) => c.expected === 25)?.pass).toBe(true);
    const mf2 = byEngine.get("mf-investor-scores")!;
    expect(mf2.find((c) => c.input.includes("85 ÷ 1 (identity)"))?.pass).toBe(true);
    expect(mf2.find((c) => c.input.includes("Halan 85 ⇒ 85"))?.pass).toBe(true);
    expect(mf2.find((c) => c.expected === 85)?.pass).toBe(true);
    expect(mf2.find((c) => c.expected === 21)?.pass).toBe(true);
    expect(mf2.find((c) => c.expected === 466)?.pass).toBe(true);
    const sp = byEngine.get("swing-patterns")!;
    expect(sp.find((c) => c.expected === 8)?.pass).toBe(true);
    expect(sp.find((c) => Math.abs((c.expected ?? 0) - 92.92) < 1e-6)?.pass).toBe(true);
    expect(byEngine.get("pead")!.find((c) => c.expected === 21)?.pass).toBe(true);
    expect(byEngine.get("promoter-behaviour")!.find((c) => c.expected === 21)?.pass).toBe(true);
    expect(byEngine.get("promoter-behaviour")!.find((c) => c.expected === -99)?.pass).toBe(true);
    expect(byEngine.get("insider-tracking")!.find((c) => c.expected === 72)?.pass).toBe(true);
    expect(byEngine.get("backtest")!.find((c) => c.expected === 41.42)?.pass).toBe(true);
    expect(byEngine.get("compounder-lab")!.find((c) => c.expected === 17.895080879)?.pass).toBe(true);

    expect(byEngine.get("saurabh-mukherjea")!.find((c) => c.expected === 198.59)?.pass).toBe(true);
    expect(byEngine.get("saurabh-mukherjea")!.find((c) => c.expected === 18.92)?.pass).toBe(true);
    expect(byEngine.get("momentum-score")!.find((c) => c.expected === 44.18)?.pass).toBe(true);
    expect(byEngine.get("momentum-score")!.find((c) => c.expected === 70)?.pass).toBe(true);
    expect(byEngine.get("shareholder-yield")!.find((c) => c.expected === 5)?.pass).toBe(true);
    expect(byEngine.get("mf-investor-scores")!.find((c) => c.input.includes("expected monika-halan"))?.pass).toBe(true);
    expect(byEngine.get("prediction-accuracy")!.find((c) => c.expected === 2630016000)?.pass).toBe(true);

    expect(byEngine.get("scoring-honesty")!.find((c) => c.expected === 45)?.pass).toBe(true);
    expect(byEngine.get("scoring-honesty")!.find((c) => c.expected === 4.4721359550)?.pass).toBe(true);
    expect(byEngine.get("score-changelog")!.find((c) => c.input.includes("LYNCH \u221216"))?.pass).toBe(true);

    expect(byEngine.get("long-horizon-projection")!.find((c) => c.expected === 14)?.pass).toBe(true);
    expect(byEngine.get("long-horizon-projection")!.find((c) => c.expected === 162.6210432)?.pass).toBe(true);
    expect(byEngine.get("long-horizon-projection")!.find((c) => c.expected === 0)?.pass).toBe(true);
    expect(byEngine.get("analogue-engine")!.find((c) => c.expected === 17)?.pass).toBe(true);
    expect(byEngine.get("analogue-engine")!.find((c) => c.expected === 14.5)?.pass).toBe(true);
    expect(byEngine.get("prediction-diff")!.find((c) => c.expected === 3)?.pass).toBe(true);

    expect(byEngine.get("fund-style-drift")!.find((c) => c.expected === 548)?.pass).toBe(true);
    expect(byEngine.get("fund-style-drift")!.find((c) => c.expected === 38)?.pass).toBe(true);
    expect(byEngine.get("fund-style-drift")!.find((c) => c.expected === 2000)?.pass).toBe(true);
    expect(byEngine.get("fund-projection")!.find((c) => c.expected === 19)?.pass).toBe(true);
    expect(byEngine.get("fund-projection")!.find((c) => c.expected === 2942)?.pass).toBe(true);

    expect(byEngine.get("froth-gauge")!.find((c) => c.expected === 87)?.pass).toBe(true);
    expect(byEngine.get("froth-gauge")!.find((c) => c.expected === -3)?.pass).toBe(true);
    expect(byEngine.get("drawdown-expectation")!.find((c) => c.expected === 650)?.pass).toBe(true);
    expect(byEngine.get("drawdown-expectation")!.find((c) => c.expected === 38)?.pass).toBe(true);
    expect(byEngine.get("position-sizing")!.find((c) => c.expected === 4.2)?.pass).toBe(true);
    expect(byEngine.get("market-regime")!.find((c) => c.expected === -0.375)?.pass).toBe(true);

    expect(byEngine.get("decision-journal")!.find((c) => c.expected === 21.550625)?.pass).toBe(true);
    expect(byEngine.get("decision-journal")!.find((c) => c.expected === -7.763184)?.pass).toBe(true);
    expect(byEngine.get("decision-journal")!.find((c) => c.expected === 29)?.pass).toBe(true);
    expect(byEngine.get("decision-journal")!.find((c) => c.expected === 53.9)?.pass).toBe(true);

    expect(byEngine.get("prediction-accuracy")!.find((c) => c.expected === 25)?.pass).toBe(true);
    expect(byEngine.get("prediction-accuracy")!.find((c) => c.expected === 50)?.pass).toBe(true);
    expect(byEngine.get("prediction-accuracy")!.find((c) => c.expected === -5)?.pass).toBe(true);
    expect(byEngine.get("self-learning-weights")!.find((c) => c.expected === 1.3)?.pass).toBe(true);
    expect(byEngine.get("self-learning-weights")!.find((c) => c.expected === 0.8)?.pass).toBe(true);
    expect(byEngine.get("self-learning-weights")!.find((c) => c.expected === 4.48)?.pass).toBe(true);
    expect(byEngine.get("self-learning-weights")!.find((c) => c.expected === 0)?.pass).toBe(true);

    expect(byEngine.get("decomposition")!.find((c) => c.expected === 20)?.pass).toBe(true);
    expect(byEngine.get("decomposition")!.find((c) => c.expected === 4.5)?.pass).toBe(true);
    expect(byEngine.get("cycle-normalization")!.find((c) => c.expected === 87.5)?.pass).toBe(true);
    expect(byEngine.get("cycle-normalization")!.find((c) => c.expected === 16)?.pass).toBe(true);

    expect(byEngine.get("prediction-v3-math")!.find((c) => c.expected === 8)?.pass).toBe(true);
    expect(byEngine.get("prediction-v3-math")!.find((c) => c.expected === 23.34)?.pass).toBe(true);

    expect(byEngine.get("prediction-v3-math")!.find((c) => c.expected === 6.25)?.pass).toBe(true);
    expect(byEngine.get("prediction-v3-math")!.find((c) => c.expected === 13.68)?.pass).toBe(true);
  });

  test("null-honesty checks exist (missing data is never a fabricated 0)", () => {
    const nullChecks = r.engines.flatMap((e) => e.checks).filter((c) => c.expected === null);
    expect(nullChecks.length).toBeGreaterThanOrEqual(20);
    expect(nullChecks.every((c) => c.pass)).toBe(true);
  });

  test("invariant checks are labelled (ordering / bounds / null-honesty)", () => {
    const invariants = r.engines.flatMap((e) => e.checks).filter((c) => c.input.includes("(invariant)"));
    expect(invariants.length).toBeGreaterThanOrEqual(10);
    expect(invariants.every((c) => c.pass)).toBe(true);
  });

  test("the verdict line quotes the real totals for logs and health checks", () => {
    const line = formulaAuditVerdictLine(r);

    expect(line).toContain(`${r.formulas} formula checks GREEN`);
    expect(line).toContain(`across ${r.enginesAudited + 1} engine groups (kernel + ${r.enginesAudited} formula engines)`);
    expect(line).toContain("GREEN");
  });
});

describe("formula-audit — deterministic across runs", () => {
  test("two runs produce identical totals", () => {
    const a = formulaAudit();
    const b = formulaAudit();
    expect(b.formulas).toBe(a.formulas);
    expect(b.passed).toBe(a.passed);
    expect(b.allPass).toBe(true);
  });
});
