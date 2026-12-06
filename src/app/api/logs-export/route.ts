import { NextResponse } from "next/server";
import fs from "node:fs";
import path from "node:path";
import { db } from "@/lib/db";
import { getSelfHealStatus } from "@/lib/market-data/self-heal-service";
import { httpCircuitSnapshot } from "@/lib/market-data/http";
import { circleSnapshot } from "@/lib/market-data/fetch-circle";
import { tailAppLog, tailTerminalLog } from "@/lib/app-log";
import { appLogDir, ensureDir } from "@/lib/paths";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const PROBLEM_ROWS_CAP = 5000;

const EXPORTS_KEEP_MAX = 20;

function saveServerCopy(filename: string, body: string): string | null {
  try {
    const dir = appLogDir();
    if (!dir) return null;
    const exportsDir = path.join(dir, "exports");
    ensureDir(exportsDir);
    const target = path.join(exportsDir, filename);
    fs.writeFileSync(target, body, "utf8");
    try {
      const files = fs
        .readdirSync(exportsDir)
        .filter((f) => f.startsWith("cp-invest-"))
        .sort();
      for (const old of files.slice(0, Math.max(0, files.length - EXPORTS_KEEP_MAX))) {
        try {
          fs.rmSync(path.join(exportsDir, old), { force: true });
        } catch {
        }
      }
    } catch {
    }
    return target;
  } catch {
    return null;
  }
}

type ExportWhat = "errors" | "repair-targets" | "improvements" | "all";

function parseWhat(raw: string | null): ExportWhat {
  if (raw === "errors" || raw === "repair-targets" || raw === "improvements" || raw === "all") return raw;
  return "all";
}

function stamp(now: Date): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${now.getUTCFullYear()}${p(now.getUTCMonth() + 1)}${p(now.getUTCDate())}-${p(now.getUTCHours())}${p(now.getUTCMinutes())}${p(now.getUTCSeconds())}`;
}

function parseJsonSafe(raw: string | null): unknown {
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return raw;
  }
}

async function errorsSection(): Promise<Record<string, unknown>> {
  const rows = await db.problemLog
    .findMany({ orderBy: { updatedAt: "desc" }, take: PROBLEM_ROWS_CAP })
    .catch(() => []);
  const byStatus = new Map<string, number>();
  const byKind = new Map<string, number>();
  for (const r of rows) {
    byStatus.set(r.status, (byStatus.get(r.status) ?? 0) + 1);
    byKind.set(r.kind, (byKind.get(r.kind) ?? 0) + 1);
  }
  return {
    what: "error logs — the self-heal engine's problem ledger + the on-disk log tails",
    counts: {
      total: rows.length,
      byStatus: Object.fromEntries([...byStatus.entries()].sort()),
      byKind: Object.fromEntries([...byKind.entries()].sort((a, b) => b[1] - a[1])),
      note: rows.length >= PROBLEM_ROWS_CAP ? `capped at the newest ${PROBLEM_ROWS_CAP} rows` : "complete ledger",
    },
    problems: rows.map((r) => ({
      kind: r.kind,
      where: r.where,
      detail: r.detail,
      severity: r.severity,
      status: r.status,
      fixedBy: r.fixedBy,
      fixedAt: r.fixedAt ? r.fixedAt.toISOString() : null,
      meta: parseJsonSafe(r.metaJson),
      createdAt: r.createdAt.toISOString(),
      updatedAt: r.updatedAt.toISOString(),
    })),
    appLogTail: tailAppLog(200),
    terminalLogTail: tailTerminalLog(100),
    httpCircuitsOpen: httpCircuitSnapshot().filter((c) => c.openForMsLeft != null),
    sourceCircle: circleSnapshot(),
  };
}

async function repairTargetsSection(): Promise<Record<string, unknown>> {
  const status = await getSelfHealStatus().catch(() => null);
  if (!status) return { what: "repair targets", error: "the self-heal status could not be read right now" };
  const failingChecks = status.health.checks
    .filter((c) => c.status !== "PASS")
    .map((c) => ({
      checkId: c.id,
      label: c.label,
      category: c.category,
      status: c.status,
      detail: c.detail,
      problemKind: c.problemKind ?? null,
      repairRoutine: c.healRoutine ?? null,
    }));
  return {
    what: "health-engine auto-repair targets — the checks the self-heal engine is working on and the open problems it retries",
    healthScore: status.health.score,
    healthVerdict: status.health.verdict,
    failingChecks,
    openProblems: status.openProblems,
    recentRepairs: status.recentActions,
    lastPass: status.lastPass,
    scheduler: status.scheduler,
    scoreHistory: status.history,
  };
}

async function improvementsSection(): Promise<Record<string, unknown>> {
  const rows = await db.improvementSuggestion
    .findMany({ orderBy: [{ status: "asc" }, { updatedAt: "desc" }] })
    .catch(() => []);
  const byStatus = new Map<string, number>();
  for (const r of rows) byStatus.set(r.status, (byStatus.get(r.status) ?? 0) + 1);
  return {
    what: "improve-engine suggestions — the open improvement list first, then the dismissed history",
    counts: { total: rows.length, byStatus: Object.fromEntries([...byStatus.entries()].sort()) },
    suggestions: rows.map((r) => ({
      area: r.area,
      key: r.key,
      title: r.title,
      detail: r.detail,
      impact: r.impact,
      effort: r.effort,
      status: r.status,
      evidence: parseJsonSafe(r.evidenceJson),
      createdAt: r.createdAt.toISOString(),
      updatedAt: r.updatedAt.toISOString(),
    })),
  };
}

export async function GET(request: Request) {
  try {
    const what = parseWhat(new URL(request.url).searchParams.get("what"));
    const now = new Date();
    const payload: Record<string, unknown> = {
      exportedAt: now.toISOString(),
      app: "CP INvest",
      what,
      note:
        "read-only export for bug reports and review — every row is exactly what the engine recorded, newest first (nothing is filtered or edited)",
    };
    if (what === "errors" || what === "all") payload.errors = await errorsSection();
    if (what === "repair-targets" || what === "all") payload.repairTargets = await repairTargetsSection();
    if (what === "improvements" || what === "all") payload.improvements = await improvementsSection();

    const filename = `cp-invest-${what}-${stamp(now)}.json`;
    const body = JSON.stringify(payload, null, 2);
    const serverCopy = saveServerCopy(filename, body);
    return new NextResponse(body, {
      status: 200,
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "Content-Disposition": `attachment; filename="${filename}"`,
        "Cache-Control": "no-store",
        ...(serverCopy ? { "X-Export-Path": encodeURIComponent(serverCopy) } : {}),
      },
    });
  } catch (err) {
    return NextResponse.json({ ok: false, error: (err as Error).message.slice(0, 200) }, { status: 500 });
  }
}
