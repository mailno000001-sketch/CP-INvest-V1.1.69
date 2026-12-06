import { afterAll, afterEach, beforeEach, describe, expect, mock, test } from "bun:test";
import { Database } from "bun:sqlite";
import { mkdtempSync, rmSync, writeFileSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

class DatabaseSync {
  private db: Database;
  constructor(path: string, opts?: { readOnly?: boolean }) {
    this.db = new Database(path, { readonly: opts?.readOnly === true, create: opts?.readOnly !== true });
  }
  prepare(sql: string) {
    return this.db.query(sql);
  }
  exec(sql: string) {
    this.db.exec(sql);
  }
  close() {
    this.db.close();
  }
}

mock.module("node:sqlite", () => ({ DatabaseSync }));

let workDir = "/tmp";
let liveDbPath: string | null = null;
let readBackupBytesResult: Buffer | null = null;
let bytesCalls: string[] = [];

const liveCounts = new Map<string, number>();
const executedSql: string[] = [];
const executedValues: Array<Array<unknown>> = [];

function buildUploadDb(): string {
  const p = join(workDir, "upload.db");
  const up = new DatabaseSync(p);
  up.exec("CREATE TABLE Company (id TEXT PRIMARY KEY, ticker TEXT)");
  up.exec("CREATE TABLE FinancialYear (id TEXT PRIMARY KEY, companyId TEXT, fiscalYear INTEGER, currentAssets REAL)");
  up.exec("CREATE TABLE ResearchResult (id TEXT PRIMARY KEY, ticker TEXT)");
  up.exec("CREATE TABLE StockPricePoint (ticker TEXT, dateKey TEXT, close REAL)");
  up.exec("CREATE TABLE MutualFund (id TEXT PRIMARY KEY, amfiCode TEXT, schemeName TEXT)");
  up.exec("CREATE TABLE AppSetting (key TEXT PRIMARY KEY, value TEXT)");
  up.exec("INSERT INTO Company VALUES ('c-b', 'BACKUPCO')");
  up.exec("INSERT INTO Company VALUES ('c-new', 'NEWCO')");
  up.exec("INSERT INTO FinancialYear VALUES ('fy-1', 'c-b', 2025, 120.5)");
  up.exec("INSERT INTO ResearchResult VALUES ('rr-1', 'NEWCO')");
  up.exec("INSERT INTO StockPricePoint VALUES ('BACKUPCO', '2026-01-01', 100.5)");
  up.exec("INSERT INTO MutualFund VALUES ('mf-b', '999', 'Backup Scheme')");
  up.exec("INSERT INTO AppSetting VALUES ('aiApiKey', 'sk-secret')");
  up.close();
  return p;
}

const liveColumns: Record<string, string[]> = {
  Company: ["id", "ticker"],
  FinancialYear: ["id", "companyId", "fiscalYear", "currentAssets"],
  ResearchResult: ["id", "ticker"],
  StockPricePoint: ["ticker", "dateKey", "close"],
  MutualFund: ["id", "amfiCode", "schemeName"],
  AppSetting: ["key", "value"],
};

const liveIndexList: Record<string, Array<{ name: string; unique: number; origin: string }>> = {
  Company: [{ name: "Company_ticker_key", unique: 1, origin: "u" }],
  StockPricePoint: [{ name: "SPP_key", unique: 1, origin: "u" }],
};

const liveIndexInfo: Record<string, Array<{ name: string | null }>> = {
  Company_ticker_key: [{ name: "ticker" }],
  SPP_key: [{ name: "ticker" }, { name: "dateKey" }],
};

const liveCompanyRows: Array<{ id: string; ticker: string }> = [{ id: "c-live", ticker: "BACKUPCO" }];
const liveFundRows: Array<{ id: string; amfiCode: string; schemeName: string }> = [{ id: "mf-live", amfiCode: "999", schemeName: "Backup Scheme" }];

const db = {
  $queryRawUnsafe: async (sql: string): Promise<unknown[]> => {
    if (sql.startsWith("PRAGMA table_info")) {
      const table = /table_info\("([^"]+)"\)/.exec(sql)?.[1] ?? "";
      return (liveColumns[table] ?? []).map((name) => ({ name }));
    }
    if (sql.startsWith("PRAGMA index_list")) {
      const table = /index_list\("([^"]+)"\)/.exec(sql)?.[1] ?? "";
      return liveIndexList[table] ?? [];
    }
    if (sql.startsWith("PRAGMA index_info")) {
      const idx = /index_info\("([^"]+)"\)/.exec(sql)?.[1] ?? "";
      return liveIndexInfo[idx] ?? [];
    }
    if (sql.startsWith("SELECT COUNT(*)")) {
      const table = /FROM "([^"]+)"/.exec(sql)?.[1] ?? "";
      return [{ n: liveCounts.get(table) ?? 0 }];
    }
    if (sql === "SELECT id, ticker FROM Company") {
      return liveCompanyRows.map((r) => ({ ...r }));
    }
    if (sql === "SELECT id, amfiCode, schemeName FROM MutualFund") {
      return liveFundRows.map((r) => ({ ...r }));
    }
    if (sql === "PRAGMA integrity_check") {
      return [{ integrity_check: "ok" }];
    }
    return [];
  },
  $transaction: async (fn: (tx: unknown) => Promise<unknown>) =>
    fn({
      $executeRawUnsafe: async (sql: string, ...values: unknown[]) => {
        executedSql.push(sql);
        executedValues.push(values);
        const table = /INSERT INTO "?([A-Za-z_]+)"? /.exec(sql)?.[1];
        if (table) {
          const rowsInStmt = (sql.match(/\), \(/g)?.length ?? 0) + 1;
          liveCounts.set(table, (liveCounts.get(table) ?? 0) + rowsInStmt);
        }
        return 1;
      },
    }),
};

const realPathsModule = await import("../../src/lib/paths");
const realPathsModuleSnapshot = { ...realPathsModule };
const pathsModule = () => ({
  ...realPathsModule,
  runtimeDbPath: () => liveDbPath,
});

const realBackupService = await import("../../src/lib/backup-service");
const realBackupServiceSnapshot = { ...realBackupService };
const backupService = () => ({
  ...realBackupService,
  readBackupBytes: async (name: string) => {
    bytesCalls.push(name);
    return readBackupBytesResult ? Buffer.from(readBackupBytesResult) : null;
  },
  backupFileFor: async (name: string) => (name ? join(workDir, name) : null),
});

const realAnalyticsModule = await import("../../src/lib/analytics-service");
const realAnalyticsModuleSnapshot = { ...realAnalyticsModule };
const analyticsModule = () => ({
  ...realAnalyticsModule,
  invalidateCache: () => {},
});

mock.module("@/lib/paths", pathsModule);
mock.module(require.resolve("@/lib/paths"), pathsModule);
mock.module("@/lib/backup-service", backupService);
mock.module(require.resolve("@/lib/backup-service"), backupService);
mock.module("@/lib/analytics-service", analyticsModule);
mock.module(require.resolve("@/lib/analytics-service"), analyticsModule);
const realDbModule = await import("../../src/lib/db");
const realDbModuleSnapshot = { ...realDbModule };
mock.module("@/lib/db", () => ({ db }));
mock.module(require.resolve("@/lib/db"), () => ({ db }));

const { POST } = await import("../../src/app/api/backup/restore/route");
afterAll(() => {
  mock.module("@/lib/paths", () => ({ ...realPathsModuleSnapshot }));
  mock.module(require.resolve("@/lib/paths"), () => ({ ...realPathsModuleSnapshot }));
  mock.module("@/lib/backup-service", () => ({ ...realBackupServiceSnapshot }));
  mock.module(require.resolve("@/lib/backup-service"), () => ({ ...realBackupServiceSnapshot }));
  mock.module("@/lib/analytics-service", () => ({ ...realAnalyticsModuleSnapshot }));
  mock.module(require.resolve("@/lib/analytics-service"), () => ({ ...realAnalyticsModuleSnapshot }));
  mock.module("@/lib/db", () => ({ ...realDbModuleSnapshot }));
  mock.module(require.resolve("@/lib/db"), () => ({ ...realDbModuleSnapshot }));
});


const post = (body: unknown, headers?: Record<string, string>): Request =>
  new Request("http://localhost/api/backup/restore", {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(headers ?? {}) },
    body: JSON.stringify(body),
  });

const rawPost = (buf: Buffer, headers?: Record<string, string>): Request =>
  new Request("http://localhost/api/backup/restore", {
    method: "POST",
    headers: { "Content-Type": "application/octet-stream", ...(headers ?? {}) },
    body: new Uint8Array(buf),
  });

beforeEach(() => {
  workDir = mkdtempSync(join(tmpdir(), "cc-restore-api-"));
  liveDbPath = join(workDir, "live.db");
  writeFileSync(liveDbPath, Buffer.alloc(4096, 1));
  readBackupBytesResult = null;
  bytesCalls = [];
  executedSql.length = 0;
  executedValues.length = 0;
  liveCounts.clear();
  liveCompanyRows.length = 0;
  liveFundRows.length = 0;
  process.env.CP_INVEST_ADMIN_TOKEN = "restorer";
});

afterEach(() => {
  rmSync(workDir, { recursive: true, force: true });
  delete process.env.CP_INVEST_ADMIN_TOKEN;
});

describe("POST /api/backup/restore — the admin gate and the pre-flight guards", () => {
  test("no token → 403, nothing was changed", async () => {
    const res = await POST(post({ file: "x.db" }));
    expect(res.status).toBe(403);
    const body = (await res.json()) as { ok: boolean; error: string };
    expect(body.ok).toBe(false);
    expect(body.error).toContain("admin token required");
    expect(body.error).toContain("nothing was changed");
  });

  test("live database path unresolvable → 400 naming the URL problem", async () => {
    liveDbPath = null;
    const res = await POST(post({}, { "x-admin-token": "restorer" }));
    expect(res.status).toBe(400);
    expect((await res.json() as { ok: boolean; error: string }).error).toContain("the live database could not be resolved");
  });

  test("live database file missing on disk → 400", async () => {
    liveDbPath = join(workDir, "missing.db");
    const res = await POST(post({}, { "x-admin-token": "restorer" }));
    expect(res.status).toBe(400);
    expect((await res.json() as { error: string }).error).toContain("the live database could not be resolved");
  });

  test("JSON body without a file → 400 with the two legal shapes", async () => {
    const res = await POST(post({}, { "x-admin-token": "restorer" }));
    expect(res.status).toBe(400);
    const body = (await res.json()) as { ok: boolean; error: string };
    expect(body.error).toContain('send {"file": "<backup name>"} as JSON');
    expect(bytesCalls).toHaveLength(0);
  });

  test("unknown backup name → 404, nothing was changed", async () => {
    readBackupBytesResult = null;
    const res = await POST(post({ file: "cp-invest-2026-12-03T10-00-00Z.db" }, { "x-admin-token": "restorer" }));
    expect(res.status).toBe(404);
    expect((await res.json() as { ok: boolean; error: string }).error).toContain("no valid saved backup named");
  });

  test("raw body too small → 400 refusing a non-database", async () => {
    const res = await POST(rawPost(Buffer.alloc(2048, 1), { "x-admin-token": "restorer" }));
    expect(res.status).toBe(400);
    expect((await res.json() as { error: string }).error).toContain("too small to be a database");
  });

  test("raw body with the wrong signature → 400", async () => {
    const buf = Buffer.alloc(8192, 7);
    buf.write("NotSQLiteStuff", 0, "latin1");
    const res = await POST(rawPost(buf, { "x-admin-token": "restorer" }));
    expect(res.status).toBe(400);
    expect((await res.json() as { error: string }).error).toContain("not a SQLite database");
  });

  test("sidecar hash mismatch → 400, the tampered snapshot refused", async () => {
    const uploadPath = buildUploadDb();
    readBackupBytesResult = readFileSync(uploadPath);
    const name = "cp-invest-2026-12-03T10-00-00Z.db";
    writeFileSync(join(workDir, `${name}.sha256`), "deadbeefdeadbeefdeadbeefdeadbeefdeadbeefdeadbeefdeadbeefdeadbeef  x\n");
    const res = await POST(post({ file: name }, { "x-admin-token": "restorer" }));
    expect(res.status).toBe(400);
    expect((await res.json() as { ok: boolean; error: string }).error).toContain("failed its sha256 check");
    expect(executedSql.length).toBe(0);
  });
});

describe("POST /api/backup/restore — the table-by-table merge", () => {
  test("a real upload db merges into the fresh empty live database", async () => {
    const uploadPath = buildUploadDb();
    readBackupBytesResult = readFileSync(uploadPath);
    const res = await POST(post({ file: "cp-invest-2026-12-03T10-00-00Z.db" }, { "x-admin-token": "restorer" }));
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      ok: boolean;
      message: string;
      totals: { processed: number; added: number; refreshed: number };
      tables: Record<string, { processed: number; added: number; refreshed: number }>;
      liveIntegrity: string;
    };
    expect(body.ok).toBe(true);
    expect(body.liveIntegrity).toBe("ok");
    expect(body.message).toContain("nothing deleted");
    expect(body.tables.Company).toEqual({ processed: 2, added: 2, refreshed: 0 });
    expect(body.tables.FinancialYear).toEqual({ processed: 1, added: 1, refreshed: 0 });
    expect(body.tables.ResearchResult).toEqual({ processed: 1, added: 1, refreshed: 0 });
    expect(body.tables.MutualFund).toEqual({ processed: 1, added: 1, refreshed: 0 });
    expect(body.tables.StockPricePoint).toEqual({ processed: 1, added: 1, refreshed: 0 });
    expect(body.tables.AppSetting).toEqual({ processed: 0, added: 0, refreshed: 0 });
    expect(body.totals).toEqual({ processed: 6, added: 6, refreshed: 0 });
    const fyIndex = executedSql.findIndex((s) => s.includes('INSERT INTO "FinancialYear"'));
    expect(fyIndex).toBeGreaterThanOrEqual(0);
    expect(executedValues[fyIndex]).toContain("c-b");
    const companyIndex = executedSql.findIndex((s) => s.includes('INSERT INTO "Company"'));
    expect(companyIndex).toBeGreaterThanOrEqual(0);
    expect(executedSql.some((s) => s.includes("aiApiKey"))).toBe(false);
  });

  test("existing live company by ticker remaps child rows and refreshes instead of duplicating", async () => {
    const uploadPath = buildUploadDb();
    readBackupBytesResult = readFileSync(uploadPath);
    liveCompanyRows.push({ id: "c-live", ticker: "BACKUPCO" });
    liveFundRows.push({ id: "mf-live", amfiCode: "999", schemeName: "Backup Scheme" });
    liveCounts.set("Company", 1);
    liveCounts.set("MutualFund", 1);
    const res = await POST(post({ file: "cp-invest-2026-12-03T10-00-00Z.db" }, { "x-admin-token": "restorer" }));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { ok: boolean; tables: Record<string, { processed: number; added: number; refreshed: number }> };
    expect(body.ok).toBe(true);
    expect(body.tables.Company).toEqual({ processed: 2, added: 2, refreshed: 0 });
    expect(body.tables.MutualFund).toEqual({ processed: 1, added: 0, refreshed: 1 });
    const fyIndex = executedSql.findIndex((s) => s.includes('INSERT INTO "FinancialYear"'));
    expect(executedValues[fyIndex]).toContain("c-live");
    expect(executedSql.some((s) => s.startsWith("UPDATE MutualFund SET"))).toBe(true);
    expect(executedSql.some((s) => s.includes("aiApiKey"))).toBe(false);
  });

  test("an upload missing the expected tables → 400 naming the missing table", async () => {
    const p = join(workDir, "wrong.db");
    const wrong = new DatabaseSync(p);
    wrong.exec("CREATE TABLE Company (id TEXT)");
    wrong.exec("CREATE TABLE StockPricePoint (ticker TEXT)");
    wrong.close();
    const res = await POST(rawPost(readFileSync(p), { "x-admin-token": "restorer" }));
    expect(res.status).toBe(400);
    const body = (await res.json()) as { ok: boolean; error: string };
    expect(body.error).toContain('has no "FinancialYear" table');
    expect(body.error).toContain("does not look like a CP INvest backup");
  });
});

