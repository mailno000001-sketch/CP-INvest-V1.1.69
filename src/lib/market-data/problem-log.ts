import { db } from "@/lib/db";
import type { ProblemKind, ProblemSeverity } from "@/lib/engine/self-heal";

const CAP = {
  where: 180,
  detail: 400,
  routine: 80,
  problem: 300,
  action: 400,
  note: 300,
  metaJson: 900,
};

function cap(s: string | null | undefined, n: number): string | null {
  if (s == null) return null;
  const t = String(s).trim();
  return t.length <= n ? t : t.slice(0, n - 1) + "…";
}

export function errBrief(err: unknown, max = 360): string {
  const msg = err instanceof Error ? err.message : String(err);
  if (msg.length <= max) return msg;
  const head = 60;
  const keep = Math.max(80, max - head - 30);
  return `${msg.slice(0, head)}…[${msg.length - head - keep} chars omitted]…${msg.slice(-keep)}`;
}

export interface LogProblemInput {
  kind: ProblemKind;
  where: string;
  detail: string;
  severity?: ProblemSeverity;
  meta?: Record<string, unknown> | null;
}

export async function logProblem(input: LogProblemInput): Promise<"created" | "refreshed"> {
  try {
    const where = cap(input.where, CAP.where) ?? "unknown";
    const kind = input.kind;
    const existing = await db.problemLog.findFirst({
      where: { kind, where, status: "open" },
      orderBy: { createdAt: "desc" },
    });
    const data = {
      detail: cap(input.detail, CAP.detail),
      severity: input.severity ?? "warn",
      metaJson: input.meta ? cap(JSON.stringify(input.meta), CAP.metaJson) : null,
      updatedAt: new Date(),
    };
    if (existing) {
      await db.problemLog.update({ where: { id: existing.id }, data });
      return "refreshed";
    }
    await db.problemLog.create({ data: { kind, where, ...data } });
    return "created";
  } catch (e) {
    console.warn("[problem-log] failed to record problem:", (e as Error).message);
    return "refreshed";
  }
}

export interface HealActionInput {
  category: "heal-pass" | "repair" | "detect" | "rebuild" | "problem-log";
  routine: string;
  problem?: string | null;
  action: string;
  detail?: Record<string, unknown> | null;
  rowsAffected?: number;
  outcome?: "ok" | "no-op" | "partial" | "error";
  note?: string | null;
}

export async function logHealAction(input: HealActionInput): Promise<void> {
  try {
    await db.healAction.create({
      data: {
        category: input.category,
        routine: cap(input.routine, CAP.routine) ?? "unknown",
        problem: cap(input.problem ?? null, CAP.problem),
        action: cap(input.action, CAP.action) ?? "",
        detailJson: input.detail ? cap(JSON.stringify(input.detail), 900) : null,
        rowsAffected: input.rowsAffected ?? 0,
        outcome: input.outcome ?? "ok",
        note: cap(input.note ?? null, CAP.note),
      },
    });
  } catch (e) {
    console.warn("[heal-log] failed to record heal action:", (e as Error).message);
  }
}

export async function getOpenProblems(limit = 25): Promise<
  Array<{ id: string; kind: string; where: string; detail: string | null; severity: string; status: string; createdAt: Date; updatedAt: Date }>
> {
  try {
    const rows = await db.problemLog.findMany({
      where: { status: "open" },
      orderBy: [{ updatedAt: "desc" }],
      take: Math.max(limit, 5) * 3,
      select: { id: true, kind: true, where: true, detail: true, severity: true, status: true, createdAt: true, updatedAt: true },
    });
    return rows
      .sort((a, b) => (SEVERITY_RANK[b.severity] ?? 0) - (SEVERITY_RANK[a.severity] ?? 0) || b.updatedAt.getTime() - a.updatedAt.getTime())
      .slice(0, limit);
  } catch {
    return [];
  }
}

export async function countOpenProblems(excludeWherePrefix?: string): Promise<number> {
  try {
    return await db.problemLog.count({
      where: excludeWherePrefix
        ? { status: "open", where: { not: { startsWith: excludeWherePrefix } } }
        : { status: "open" },
    });
  } catch {
    return 0;
  }
}

export async function countUncoveredProblems(): Promise<number> {
  try {
    return await db.problemLog.count({
      where: { status: "open", where: { not: { startsWith: "check:" } } },
    });
  } catch {
    return 0;
  }
}

export async function getUncoveredProblems(limit = 3): Promise<
  Array<{ where: string; detail: string | null }>
> {
  try {
    return await db.problemLog.findMany({
      where: { status: "open", where: { not: { startsWith: "check:" } } },
      orderBy: { updatedAt: "desc" },
      take: limit,
      select: { where: true, detail: true },
    });
  } catch {
    return [];
  }
}

const SEVERITY_RANK: Record<string, number> = { high: 2, warn: 1, info: 0 };

export async function getRecentHealActions(limit = 25): Promise<
  Array<{ id: string; category: string; routine: string; problem: string | null; action: string; rowsAffected: number; outcome: string; note: string | null; createdAt: Date }>
> {
  try {
    return await db.healAction.findMany({
      orderBy: { createdAt: "desc" },
      take: limit,
      select: { id: true, category: true, routine: true, problem: true, action: true, rowsAffected: true, outcome: true, note: true, createdAt: true },
    });
  } catch {
    return [];
  }
}

export async function markProblemsFixed(whereLike: string, routine: string): Promise<number> {
  try {
    const res = await db.problemLog.updateMany({
      where: { status: "open", where: { startsWith: whereLike } },
      data: { status: "fixed", fixedBy: routine, fixedAt: new Date(), updatedAt: new Date() },
    });
    return res.count;
  } catch {
    return 0;
  }
}

export async function retireLegacyStatusRows(whereLike: string): Promise<number> {
  try {
    const res = await db.problemLog.updateMany({
      where: { status: "open", kind: { in: ["data-gap", "stale-data"] }, where: { startsWith: whereLike } },
      data: { status: "fixed", fixedBy: "reclassified-as-status", fixedAt: new Date(), updatedAt: new Date() },
    });
    return res.count;
  } catch {
    return 0;
  }
}

const RATE_LIMIT_STALE_MS = 6 * 3_600_000;

export async function retireStaleRateLimits(nowMs: number = Date.now()): Promise<number> {
  try {
    const cutoff = new Date(nowMs - RATE_LIMIT_STALE_MS);
    const res = await db.problemLog.updateMany({
      where: { status: "open", kind: "rate-limit", updatedAt: { lt: cutoff } },
      data: {
        status: "fixed",
        fixedBy: "stale-throttle-episode-ended",
        fixedAt: new Date(),
        updatedAt: new Date(),
      },
    });
    return res.count;
  } catch {
    return 0;
  }
}

export async function pruneHealLogs(keepProblems = 3000, keepActions = 8000): Promise<void> {
  try {
    const pc = await db.problemLog.count();
    if (pc > keepProblems) {
      const cutoff = await db.problemLog.findFirst({ orderBy: { createdAt: "desc" }, skip: keepProblems, select: { createdAt: true } });
      if (cutoff) await db.problemLog.deleteMany({ where: { createdAt: { lt: cutoff.createdAt } } });
    }
    const ac = await db.healAction.count();
    if (ac > keepActions) {
      const cutoff = await db.healAction.findFirst({ orderBy: { createdAt: "desc" }, skip: keepActions, select: { createdAt: true } });
      if (cutoff) await db.healAction.deleteMany({ where: { createdAt: { lt: cutoff.createdAt } } });
    }
  } catch (err) {
    console.warn("heal-logs prune skip:", err);
  }
}
