export type HealthStatus = "PASS" | "INFO" | "WARN" | "FAIL";

export interface HealthCheck {
  id: string;
  label: string;
  category: "integrity" | "engines" | "data" | "sources" | "verification";
  status: HealthStatus;
  detail: string;
  weight: number;
  problemKind?: ProblemKind;
  healRoutine?: HealRoutineId;
}

export interface HealthReport {
  score: number;
  verdict: "HEALTHY" | "IMPROVING" | "NEEDS ATTENTION" | "CRITICAL";
  checks: HealthCheck[];
  passed: number;
  info: number;
  warned: number;
  failed: number;
  computedAt: string;
}

export type ProblemKind =
  | "fetch-failure"
  | "engine-error"
  | "data-gap"
  | "stale-data"
  | "rate-limit"
  | "integrity"
  | "import-parked";

export type ProblemSeverity = "info" | "warn" | "high";

export interface ProblemInput {
  kind: ProblemKind;
  where: string;
  detail: string;
  severity?: ProblemSeverity;

  routine?: HealRoutineId;
}

export interface HealPlanStep {
  routine: HealRoutineId;
  label: string;
  reason: string;
  order: number;
}

export type HealRoutineId =
  | "integrity-check"
  | "nav-backfill"
  | "price-backfill"
  | "unpark-research"
  | "universe-resync"
  | "quote-refresh"
  | "orphan-sweep"
  | "deep-history-extend"
  | "tracker-sweep"
  | "order-sweep"
  | "improvement-pass"
  | "boot-stagger";

export const HEAL_ROUTINES: Record<HealRoutineId, { label: string; repairs: string }> = {
  "boot-stagger": {
    label: "Boot-stagger defer",
    repairs: "not a repair: the honest placeholder a scheduled heal pass returns while its boot-grace window is still open (the heartbeat retries after the window; manual passes never defer)",
  },
  "integrity-check": {
    label: "Database integrity check",
    repairs: "verifies the SQLite file is structurally sound (PRAGMA integrity_check) — a failure is escalated, never silently ignored",
  },
  "nav-backfill": {
    label: "Fund NAV history backfill",
    repairs: "fetches real NAV history (MFAPI, crosschecked vs AMFI) for funds whose history is too thin",
  },
  "price-backfill": {
    label: "Price history backfill",
    repairs: "fetches real daily closes (Yahoo) for tickers that lack the 30+ points the risk/technical engines need",
  },
  "unpark-research": {
    label: "Re-queue parked research",
    repairs: "gives parked/given-up companies a fresh retry window in the auto-import pilot (their problem is re-logged if it recurs)",
  },
  "universe-resync": {
    label: "Universe re-sync",
    repairs: "rebuilds the live universe from static lists + feeds when the symbol tables look broken",
  },
  "quote-refresh": {
    label: "Quote + NAV refresh",
    repairs: "re-syncs stale live quotes (tickertape/yahoo batch) for tracked rows AND stale fund NAVs (AMFI master import — v4.7.1: the routine previously never touched fund NAVs, so the stale-navs problem could never close)",
  },
  "orphan-sweep": {
    label: "Orphan cleanup",
    repairs: "deletes rows whose parent is gone (financial years without a company, holdings without a fund) — pure referential hygiene",
  },
  "deep-history-extend": {
    label: "Deep history extend",
    repairs: "extends thin company histories (fewer than 5 fiscal years) from Yahoo's deep annual statements (create-only, screener stays primary)",
  },
  "tracker-sweep": {
    label: "Insider + corporate-actions sweep",
    repairs: "re-runs the market-wide insider/SAST and corporate-actions news sweeps (force, once per 2h guard) when the trackers have no recent rows — a sweep that produced nothing stays honestly visible, never fabricated",
  },
  "order-sweep": {
    label: "Order sweep re-trigger",
    repairs: "v4.15.1: an order-extraction collapse (many raw-text rejections with no implemented records over 7 days) is repaired by re-running the ORDER sweep itself — the old routing sent it to the insider/CA sweeps, which could never fix it and left the verification-health problem open until the rejected rows aged out; the next pass re-verifies and closes the problem only when real records land",
  },
  "improvement-pass": {
    label: "Self app improvement pass",
    repairs: "runs the self app improvement engine's detect → suggest → auto-apply cycle when its heartbeat is stale (v4.8: the improvement engine also arms itself at boot and ticks hourly)",
  },
};

const PROBLEM_ROUTINE: Record<ProblemKind, HealRoutineId> = {
  integrity: "integrity-check",
  "data-gap": "nav-backfill",
  "stale-data": "quote-refresh",
  "fetch-failure": "unpark-research",
  "engine-error": "integrity-check",
  "rate-limit": "unpark-research",
  "import-parked": "unpark-research",
};

const PROBLEM_SEVERITY: Record<ProblemKind, ProblemSeverity> = {
  integrity: "high",
  "engine-error": "warn",
  "fetch-failure": "warn",
  "rate-limit": "info",
  "data-gap": "warn",
  "stale-data": "warn",
  "import-parked": "info",
};

export function classifyProblem(kind: ProblemKind): { routine: HealRoutineId; severity: ProblemSeverity } {
  return { routine: PROBLEM_ROUTINE[kind], severity: PROBLEM_SEVERITY[kind] };
}

export function scoreHealth(checks: HealthCheck[]): {
  score: number;
  verdict: HealthReport["verdict"];
  passed: number;
  info: number;
  warned: number;
  failed: number;
} {
  const total = checks.reduce((s, c) => s + Math.max(1, c.weight), 0);
  const earned = checks.reduce((s, c) => {
    const w = Math.max(1, c.weight);
    if (c.status === "FAIL") return s;
    if (c.status === "WARN") return s + w / 2;
    return s + w;
  }, 0);
  const score = total === 0 ? 100 : Math.round((earned / total) * 100);
  const failed = checks.filter((c) => c.status === "FAIL").length;
  const warned = checks.filter((c) => c.status === "WARN").length;
  const info = checks.filter((c) => c.status === "INFO").length;
  const verdict: HealthReport["verdict"] =
    failed >= 2 ? "CRITICAL" : failed === 1 ? "NEEDS ATTENTION" : warned > 0 ? "IMPROVING" : "HEALTHY";
  return { score, verdict, passed: checks.length - failed - warned - info, info, warned, failed };
}

export function buildHealthReport(checks: HealthCheck[]): HealthReport {
  const { score, verdict, passed, info, warned, failed } = scoreHealth(checks);
  return {
    score,
    verdict,
    checks,
    passed,
    info,
    warned,
    failed,
    computedAt: new Date().toISOString(),
  };
}

const ROUTINE_ORDER: HealRoutineId[] = [
  "integrity-check",
  "orphan-sweep",
  "universe-resync",
  "quote-refresh",
  "unpark-research",
  "deep-history-extend",
  "price-backfill",
  "nav-backfill",
  "tracker-sweep",
  "order-sweep",
  "improvement-pass",
];

export function planHealActions(problems: ProblemInput[]): HealPlanStep[] {
  const seen = new Map<HealRoutineId, string[]>();
  for (const p of problems) {
    const routine = p.routine ?? classifyProblem(p.kind).routine;
    const list = seen.get(routine) ?? [];
    if (list.length < 5) list.push(`${p.kind}: ${p.detail.slice(0, 120)}`);
    seen.set(routine, list);
  }
  const steps: HealPlanStep[] = [];
  let order = 0;
  for (const routine of ROUTINE_ORDER) {
    const reasons = seen.get(routine);
    if (!reasons?.length) continue;
    steps.push({
      routine,
      label: HEAL_ROUTINES[routine].label,
      reason: reasons.join(" · "),
      order: order++,
    });
  }
  return steps;
}

export function healingConvergence(opts: {
  openBefore: number;
  openAfter: number;
  found: number;
  fixed: number;
}): number {
  const denom = Math.max(opts.openBefore + opts.found, 1);
  return Math.round((Math.max(0, denom - opts.openAfter) / denom) * 100);
}

export const SELF_HEAL_DESCRIPTION =
  "Self-heal engine — real errors only (v4.12 owner rule): import/fetch failures, engine crashes, formula drift, " +
  "database integrity problems, orphans and stalled schedulers land in the ProblemLog, are auto-repaired by the " +
  "matching routine in dependency order, and every change is written to the HealAction change log. Data that is " +
  "merely not-yet-imported or stale-while-paused is NOT a problem — it is shown as an honest status line and never " +
  "counts against the 0–100 health score, so a defect-free terminal reads 100 even while the universe is still " +
  "being filled on your schedule.";
