import { beforeEach, afterEach, describe, expect, mock, test } from "bun:test";
import { queryRows, type Row, type Seed } from "../helpers/fake-prisma-db";

let seed: Seed = {};
let deleted: Array<{ table: string; where: Row }> = [];
let clearAppLogsCalls = 0;

function fakeDbOf(): Record<string, unknown> {
  const db: Record<string, Record<string, unknown>> = {};
  for (const t of ["problemLog", "healAction", "improvementSuggestion", "appSetting"]) {
    db[t] = {
      findMany: async (q?: { where?: Row; orderBy?: unknown; take?: number }) =>
        queryRows(seed[t] ?? [], q).map((r) => ({ ...r })),
      findFirst: async (q?: { where?: Row; orderBy?: unknown; take?: number }) =>
        queryRows(seed[t] ?? [], q)[0] ?? null,
      findUnique: async (q?: { where?: Row }) => {
        const w = (q?.where ?? {}) as Row;
        const [k, v] = Object.entries(w)[0] ?? [null, null];
        if (k == null) return null;
        return (seed[t] ?? []).find((r) => r[k] === v) ?? null;
      },
      deleteMany: async (q?: { where?: Row }) => {
        deleted.push({ table: t, where: (q?.where ?? {}) as Row });
        const n = queryRows(seed[t] ?? [], { where: (q?.where ?? {}) as Row }).length;
        seed[t] = [];
        return { count: n };
      },
    };
  }
  return db as Record<string, unknown>;
}

mock.module("@/lib/db", () => ({ db: fakeDbOf() }));
mock.module(require.resolve("@/lib/db"), () => ({ db: fakeDbOf() }));

const SELF_HEAL_STUB = {
  getSelfHealStatus: async () => ({
    health: {
      score: 82,
      verdict: "IMPROVING",
      computedAt: "2026-11-23T10:00:00.000Z",
      checks: [
        { id: "db-integrity", label: "Database integrity", category: "integrity", status: "PASS", detail: "clean", weight: 5 },
        { id: "open-problems", label: "Uncovered problems (outside health checks)", category: "verification", status: "WARN", detail: "3 open problem(s)", weight: 2, problemKind: "engine-error", healRoutine: "integrity-check" },
      ],
      passed: 1,
      info: 0,
      warned: 1,
      failed: 0,
    },
    lastPass: { ranAt: "2026-11-23T09:30:00.000Z", reason: "scheduled" },
    history: [],
    openProblems: [{ id: "p1", kind: "fetch-failure", where: "live-import/importOneCompany:KWIL", detail: "no usable statements parsed", severity: "warn", status: "open", createdAt: new Date(), updatedAt: new Date() }],
    recentActions: [],
    scheduler: { intervalMinutes: 30, note: "runs every 30 minutes" },
    rebuilding: false,
  }),
};

mock.module("@/lib/market-data/self-heal-service", () => SELF_HEAL_STUB);
mock.module(require.resolve("../../src/lib/market-data/self-heal-service"), () => SELF_HEAL_STUB);

const APP_LOG_STUB = {
  tailAppLog: (lines: number) => Array.from({ length: Math.min(lines, 2) }, (_, i) => `{"at":"2026-11-23T10:0${i}:00Z","kind":"boot","message":"stub ${i}"}`),
  tailTerminalLog: () => [],
  clearAppLogs: () => {
    clearAppLogsCalls++;
    return { appLogCleared: true, terminalLogCleared: true, rotatedCleared: true };
  },
  appendAppLog: () => {},
  logBootEvent: () => {},
  logAppError: () => {},
  installConsoleErrorTap: () => {},
  appendClientError: () => "ok" as const,
  bootInfo: () => ({
    startedAtIso: new Date().toISOString(),
    uptimeSec: 0,
    nodeEnv: "test",
    platform: "linux",
    nodeVersion: process.version,
    pid: process.pid,
    cwd: process.cwd(),
    dbPath: null,
    dbExists: null,
    dbBytes: null,
    logsDir: null,
    terminalLogBytes: null,
    appLogBytes: null,
    recentAppErrors: [],
  }),
};

mock.module("@/lib/app-log", () => APP_LOG_STUB);
mock.module(require.resolve("../../src/lib/app-log"), () => APP_LOG_STUB);

const EXPORT_PATH = require.resolve("../../src/app/api/logs-export/route");
if (require.cache[EXPORT_PATH]) delete require.cache[EXPORT_PATH];
const exportRoute = (await import(EXPORT_PATH + "?iso=logs-export-test")) as typeof import("../../src/app/api/logs-export/route");

const CLEAR_PATH = require.resolve("../../src/app/api/logs-clear/route");
if (require.cache[CLEAR_PATH]) delete require.cache[CLEAR_PATH];
const clearRoute = (await import(CLEAR_PATH + "?iso=logs-clear-test")) as typeof import("../../src/app/api/logs-clear/route");

beforeEach(() => {
  seed = {};
  deleted = [];
  clearAppLogsCalls = 0;
  delete process.env.CP_INVEST_ADMIN_TOKEN;
});

afterEach(() => {
  delete process.env.CP_INVEST_ADMIN_TOKEN;
});

describe("GET /api/logs-export — the downloadable log bundles", () => {
  test("?what=errors → attachment JSON with the full problem ledger + counts + log tails", async () => {
    seed.problemLog = [
      {
        id: "p1",
        kind: "fetch-failure",
        where: "live-import/importOneCompany:KWIL",
        detail: "company import failed: no usable statements parsed",
        severity: "warn",
        status: "open",
        fixedBy: null,
        fixedAt: null,
        metaJson: null,
        createdAt: new Date("2026-11-23T10:00:00Z"),
        updatedAt: new Date("2026-11-23T15:00:00Z"),
      },
      {
        id: "p2",
        kind: "rate-limit",
        where: "live-import/importOneCompany:rate-limited",
        detail: "screener.in throttled an import",
        severity: "info",
        status: "fixed",
        fixedBy: "stale-throttle-episode-ended",
        fixedAt: new Date("2026-11-23T12:00:00Z"),
        metaJson: null,
        createdAt: new Date("2026-11-23T08:00:00Z"),
        updatedAt: new Date("2026-11-23T12:00:00Z"),
      },
    ];
    const res = await exportRoute.GET(new Request("http://x/api/logs-export?what=errors"));
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toContain("application/json");
    const disposition = res.headers.get("Content-Disposition") ?? "";
    expect(disposition).toContain("attachment");
    expect(disposition).toMatch(/filename="cp-invest-errors-\d{8}-\d{6}\.json"/);
    const body = (await res.json()) as {
      what: string;
      errors: { counts: { total: number; byStatus: Record<string, number> }; problems: Array<{ where: string; status: string }> };
      repairTargets?: unknown;
      improvements?: unknown;
    };
    expect(body.what).toBe("errors");
    expect(body.errors.counts.total).toBe(2);
    expect(body.errors.counts.byStatus.open).toBe(1);
    expect(body.errors.problems[0]?.where).toBe("live-import/importOneCompany:KWIL");
    expect(body.errors.problems.some((p) => p.status === "fixed")).toBe(true);
    expect(body.repairTargets).toBeUndefined();
    expect(body.improvements).toBeUndefined();
  });

  test("?what=repair-targets → the health engine's failing checks with their repair routines + open problems", async () => {
    const res = await exportRoute.GET(new Request("http://x/api/logs-export?what=repair-targets"));
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      repairTargets: {
        healthScore: number;
        failingChecks: Array<{ checkId: string; status: string; repairRoutine: string | null }>;
        openProblems: Array<{ where: string }>;
      };
      errors?: unknown;
    };
    expect(body.repairTargets.healthScore).toBe(82);
    expect(body.repairTargets.failingChecks).toHaveLength(1);
    expect(body.repairTargets.failingChecks[0]?.checkId).toBe("open-problems");
    expect(body.repairTargets.failingChecks[0]?.repairRoutine).toBe("integrity-check");
    expect(body.repairTargets.openProblems[0]?.where).toBe("live-import/importOneCompany:KWIL");
    expect(body.errors).toBeUndefined();
  });

  test("?what=improvements → every stored suggestion, open first, with parsed evidence", async () => {
    seed.improvementSuggestion = [
      {
        id: "s1",
        area: "api-health",
        key: "route:/api/companies",
        title: "API route not answering: /api/companies",
        detail: "probe failed",
        impact: "high",
        effort: "small",
        status: "open",
        evidenceJson: "{\"path\":\"/api/companies\"}",
        createdAt: new Date("2026-11-23T10:00:00Z"),
        updatedAt: new Date("2026-11-23T10:00:00Z"),
      },
      {
        id: "s2",
        area: "feature-gap",
        key: "peer-benchmark-history",
        title: "Weekly peer-benchmark history layer produced no snapshots yet",
        detail: "zero snapshots",
        impact: "low",
        effort: "small",
        status: "dismissed",
        evidenceJson: null,
        createdAt: new Date("2026-11-22T10:00:00Z"),
        updatedAt: new Date("2026-11-22T10:00:00Z"),
      },
    ];
    const res = await exportRoute.GET(new Request("http://x/api/logs-export?what=improvements"));
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      improvements: { counts: { total: number; byStatus: Record<string, number> }; suggestions: Array<{ key: string; status: string; evidence: unknown }> };
    };
    expect(body.improvements.counts.total).toBe(2);
    expect(body.improvements.counts.byStatus.open).toBe(1);
    expect(body.improvements.counts.byStatus.dismissed).toBe(1);
    const open = body.improvements.suggestions.find((s) => s.key === "route:/api/companies");
    expect(open?.status).toBe("open");
    expect(open?.evidence).toEqual({ path: "/api/companies" });
  });

  test("?what=all (and any unknown value) → every section in one file", async () => {
    const resAll = await exportRoute.GET(new Request("http://x/api/logs-export?what=all"));
    expect(resAll.status).toBe(200);
    const bodyAll = (await resAll.json()) as { errors: unknown; repairTargets: unknown; improvements: unknown };
    expect(bodyAll.errors).toBeDefined();
    expect(bodyAll.repairTargets).toBeDefined();
    expect(bodyAll.improvements).toBeDefined();

    const resDefault = await exportRoute.GET(new Request("http://x/api/logs-export"));
    expect(resDefault.status).toBe(200);
    const bodyDefault = (await resDefault.json()) as { what: string };
    expect(bodyDefault.what).toBe("all");
    expect((resDefault.headers.get("Content-Disposition") ?? "")).toContain("cp-invest-all-");
  });
});

describe("POST /api/logs-clear — the owner's clean-slate wipe", () => {
  test("without the exact confirm word → 400 refusal, nothing deleted", async () => {
    seed.problemLog = [{ id: "p1", kind: "fetch-failure", where: "x", detail: null, severity: "warn", status: "open", createdAt: new Date(), updatedAt: new Date() }];
    const res = await clearRoute.POST(new Request("http://x/api/logs-clear", { method: "POST", body: JSON.stringify({ confirm: "yes" }) }));
    expect(res.status).toBe(400);
    const body = (await res.json()) as { ok: boolean; error: string };
    expect(body.ok).toBe(false);
    expect(body.error).toContain("CLEAR LOGS");
    expect(deleted).toHaveLength(0);
    expect(clearAppLogsCalls).toBe(0);
    expect(seed.problemLog.length).toBe(1);
  });

  test("with confirm=CLEAR LOGS → problem ledger + heal history + log files wiped, counts reported honestly", async () => {
    seed.problemLog = [
      { id: "p1", kind: "fetch-failure", where: "x", detail: null, severity: "warn", status: "open", createdAt: new Date(), updatedAt: new Date() },
      { id: "p2", kind: "engine-error", where: "y", detail: null, severity: "warn", status: "open", createdAt: new Date(), updatedAt: new Date() },
    ];
    seed.healAction = [{ id: "h1", category: "repair", routine: "r", action: "a", rowsAffected: 1, outcome: "ok", createdAt: new Date() }];
    const res = await clearRoute.POST(
      new Request("http://x/api/logs-clear", { method: "POST", body: JSON.stringify({ confirm: "clear logs" }) }),
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      ok: boolean;
      cleared: { problemRows: number; healActionRows: number; appLogFile: boolean; terminalLogFile: boolean };
    };
    expect(body.ok).toBe(true);
    expect(body.cleared.problemRows).toBe(2);
    expect(body.cleared.healActionRows).toBe(1);
    expect(body.cleared.appLogFile).toBe(true);
    expect(body.cleared.terminalLogFile).toBe(true);
    expect(deleted.map((d) => d.table).sort()).toEqual(["healAction", "problemLog"]);
    expect(clearAppLogsCalls).toBe(1);
    expect(seed.problemLog.length).toBe(0);
  });

  test("GET → exposes the confirm word + the honest scope note", async () => {
    const res = await clearRoute.GET();
    expect(res.status).toBe(200);
    const body = (await res.json()) as { ok: boolean; confirmWord: string; note: string };
    expect(body.ok).toBe(true);
    expect(body.confirmWord).toBe("CLEAR LOGS");
    expect(body.note).toContain("ProblemLog");
    expect(body.note).toContain("app.log");
  });

  test("admin gate armed (CP_INVEST_ADMIN_TOKEN set) → missing header is refused with 403", async () => {
    process.env.CP_INVEST_ADMIN_TOKEN = "secret-token";
    const res = await clearRoute.POST(
      new Request("http://x/api/logs-clear", { method: "POST", body: JSON.stringify({ confirm: "CLEAR LOGS" }) }),
    );
    expect(res.status).toBe(403);
    const body = (await res.json()) as { ok: boolean };
    expect(body.ok).toBe(false);
    expect(deleted).toHaveLength(0);
  });
});
