import { describe, expect, test } from "bun:test";
import {
  scoreHealth,
  buildHealthReport,
  classifyProblem,
  planHealActions,
  healingConvergence,
  HEAL_ROUTINES,
  type HealthCheck,
  type ProblemInput,
} from "../../src/lib/engine/self-heal";

function check(over: Partial<HealthCheck> = {}): HealthCheck {
  return {
    id: "test-check",
    label: "Test check",
    category: "data",
    status: "PASS",
    detail: "ok",
    weight: 5,
    ...over,
  };
}

function problem(over: Partial<ProblemInput> = {}): ProblemInput {
  return {
    kind: "data-gap",
    where: "check:test",
    detail: "gap detected",
    ...over,
  };
}

describe("scoreHealth", () => {
  test("all PASS → 100, HEALTHY", () => {
    const r = scoreHealth([check(), check({ id: "b", weight: 10 })]);
    expect(r.score).toBe(100);
    expect(r.verdict).toBe("HEALTHY");
    expect(r.passed).toBe(2);
    expect(r.warned).toBe(0);
    expect(r.failed).toBe(0);
  });

  test("v4.12: INFO earns FULL weight — incomplete data is status, never a defect", () => {

    const r = scoreHealth([check({ weight: 10 }), check({ id: "b", weight: 10, status: "INFO" })]);
    expect(r.score).toBe(100);
    expect(r.verdict).toBe("HEALTHY");
    expect(r.info).toBe(1);
    expect(r.passed).toBe(1);
  });

  test("v4.12: INFO never drags the verdict down — only WARN/FAIL do", () => {
    const r = scoreHealth([check({ status: "INFO" }), check({ id: "b", status: "INFO" }), check({ id: "c", status: "INFO" })]);
    expect(r.verdict).toBe("HEALTHY");
    expect(r.score).toBe(100);
    expect(r.info).toBe(3);
  });

  test("WARN earns exactly half its weight", () => {

    const r = scoreHealth([check({ weight: 10 }), check({ id: "b", weight: 10, status: "WARN" })]);
    expect(r.score).toBe(75);
    expect(r.verdict).toBe("IMPROVING");
  });

  test("FAIL earns zero — single FAIL is NEEDS ATTENTION", () => {
    const r = scoreHealth([check({ weight: 10, status: "FAIL" }), check({ id: "b", weight: 10 }), check({ id: "c", weight: 10, status: "WARN" })]);
    expect(r.score).toBe(50);
    expect(r.verdict).toBe("NEEDS ATTENTION");
    expect(r.failed).toBe(1);
  });

  test("two or more FAILs → CRITICAL", () => {
    const r = scoreHealth([check({ status: "FAIL" }), check({ id: "b", status: "FAIL" })]);
    expect(r.verdict).toBe("CRITICAL");
  });

  test("empty check list is honestly 100 (nothing to fail)", () => {
    const r = scoreHealth([]);
    expect(r.score).toBe(100);
    expect(r.verdict).toBe("HEALTHY");
  });

  test("weight floor: a zero-weight check still counts as weight 1", () => {
    const r = scoreHealth([check({ weight: 0, status: "FAIL" }), check({ id: "b", weight: 0 })]);

    expect(r.score).toBe(50);
  });

  test("v4.12 owner goal: a defect-free app scores 100 even with pending imports (all INFO)", () => {
    const r = scoreHealth([
      check({ id: "universe", weight: 8, status: "INFO" }),
      check({ id: "fundamentals", weight: 8, status: "INFO" }),
      check({ id: "deep-research", weight: 5, status: "INFO" }),
      check({ id: "stale-quotes", weight: 4, status: "INFO" }),
      check({ id: "integrity", weight: 10, status: "PASS" }),
      check({ id: "math", weight: 10, status: "PASS" }),
    ]);
    expect(r.score).toBe(100);
    expect(r.verdict).toBe("HEALTHY");
  });
});

describe("buildHealthReport", () => {
  test("carries counts + ISO timestamp", () => {
    const rep = buildHealthReport([check(), check({ id: "b", status: "WARN" })]);
    expect(rep.checks.length).toBe(2);
    expect(rep.passed).toBe(1);
    expect(rep.warned).toBe(1);
    expect(rep.info).toBe(0);
    expect(new Date(rep.computedAt).getFullYear()).toBeGreaterThan(2020);
  });

  test("INFO checks are counted as info, not passed", () => {
    const rep = buildHealthReport([check({ status: "INFO" }), check({ id: "b" })]);
    expect(rep.info).toBe(1);
    expect(rep.passed).toBe(1);
    expect(rep.warned).toBe(0);
  });
});

describe("classifyProblem", () => {
  test("every problem kind has exactly one owning routine", () => {
    for (const kind of ["fetch-failure", "engine-error", "data-gap", "stale-data", "rate-limit", "integrity", "import-parked"] as const) {
      const { routine, severity } = classifyProblem(kind);
      expect(HEAL_ROUTINES[routine]).toBeDefined();
      expect(["info", "warn", "high"]).toContain(severity);
    }
  });

  test("integrity problems are high severity", () => {
    expect(classifyProblem("integrity").severity).toBe("high");
  });
});

describe("planHealActions — dependency order + dedupe", () => {
  test("repairs run in fixed dependency order regardless of input order", () => {
    const plan = planHealActions([
      problem({ kind: "data-gap", routine: "nav-backfill", detail: "thin NAV" }),
      problem({ kind: "integrity", detail: "orphans" }),
      problem({ kind: "stale-data", detail: "quotes stale" }),
    ]);

    expect(plan.map((s) => s.routine)).toEqual(["integrity-check", "quote-refresh", "nav-backfill"]);
    expect(plan[0].order).toBe(0);
    expect(plan.every((s, i) => (i === 0 ? true : s.order === plan[i - 1].order + 1))).toBe(true);
  });

  test("one routine per problem class (dedupe) with merged reasons", () => {
    const plan = planHealActions([
      problem({ kind: "data-gap", routine: "price-backfill", detail: "gap A" }),
      problem({ kind: "data-gap", routine: "price-backfill", detail: "gap B" }),
      problem({ kind: "data-gap", routine: "price-backfill", detail: "gap C" }),
    ]);
    expect(plan.length).toBe(1);
    expect(plan[0].reason).toContain("gap A");
    expect(plan[0].reason).toContain("gap B");
  });

  test("per-problem routine override beats the kind default", () => {

    const plan = planHealActions([problem({ routine: "price-backfill" })]);
    expect(plan[0].routine).toBe("price-backfill");
  });

  test("no problems → empty plan (nothing to repair)", () => {
    expect(planHealActions([])).toEqual([]);
  });

  test("reason strings cap at 5 problems per routine", () => {
    const plan = planHealActions(
      Array.from({ length: 9 }, (_, i) => problem({ routine: "nav-backfill", detail: `nav gap ${i}` })),
    );
    expect(plan.length).toBe(1);
    expect(plan[0].reason.split(" · ").length).toBe(5);
  });
});

describe("healingConvergence", () => {
  test("all open problems closed → 100", () => {
    expect(healingConvergence({ openBefore: 4, openAfter: 0, found: 3, fixed: 7 })).toBe(100);
  });

  test("nothing closed → 0 (honest failure)", () => {
    expect(healingConvergence({ openBefore: 4, openAfter: 4, found: 0, fixed: 0 })).toBe(0);
  });

  test("unresolved problems count against convergence", () => {

    expect(healingConvergence({ openBefore: 7, openAfter: 4, found: 3, fixed: 6 })).toBe(60);
  });

  test("empty log never divides by zero", () => {
    expect(healingConvergence({ openBefore: 0, openAfter: 0, found: 0, fixed: 0 })).toBe(100);
  });
});
