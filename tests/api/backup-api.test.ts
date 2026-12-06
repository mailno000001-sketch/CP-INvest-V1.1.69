import { afterAll, afterEach, beforeEach, describe, expect, mock, test } from "bun:test";
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

let dir = "/tmp/cc-backups";
let backupsFixture: Array<Record<string, unknown>> = [];
let lastBackupAtFixture: string | null = null;
let statusFixture: { configured: string | null; default: string; lastBackupDir: string | null } = { configured: null, default: "/tmp/cc-backups", lastBackupDir: null };
let createResult: { ok: boolean; file?: string; error?: string } = { ok: true, file: "backup.db" };
let deleteResult: { ok: boolean; error?: string } = { ok: true };
let setLocationResult: { ok: boolean; dir?: string; error?: string } = { ok: true, dir: "/new/dir" };
let createCalls: Array<string | null> = [];
let deleteCalls: string[] = [];
let setCalls: Array<string | null> = [];

const realBackupService = await import("../../src/lib/backup-service");
const realBackupServiceSnapshot = { ...realBackupService };
const backupService = () => ({
  ...realBackupService,
  isBackupName: (name: string | null) => typeof name === "string" && /^cp-invest-\d{4}-\d{2}-\d{2}T[\d-]+Z\.db$/.test(name),
  backupFileFor: async (name: string) => (createResult.ok ? join(dir, name) : null),
  listBackups: async () => ({
    dir,
    backups: [...backupsFixture],
    lastBackupAt: lastBackupAtFixture,
    locations: ["/tmp/cc-backups"],
  }),
  backupLocationStatus: async () => ({ ...statusFixture, default: statusFixture.default }),
  createBackup: async (target: string | null) => {
    createCalls.push(target);
    return { ...createResult };
  },
  deleteBackup: async (name: string) => {
    deleteCalls.push(name);
    return { ...deleteResult };
  },
  setBackupLocation: async (target: string | null) => {
    setCalls.push(target);
    return { ...setLocationResult };
  },
});

mock.module("@/lib/backup-service", backupService);
mock.module(require.resolve("@/lib/backup-service"), backupService);

const { GET, POST, PUT, DELETE } = await import("../../src/app/api/backup/route");
afterAll(() => {
  mock.module("@/lib/backup-service", () => ({ ...realBackupServiceSnapshot }));
  mock.module(require.resolve("@/lib/backup-service"), () => ({ ...realBackupServiceSnapshot }));
});


const withToken = (headers?: Record<string, string>): Record<string, string> => ({ "x-admin-token": "keeper", ...(headers ?? {}) });

const req = (url: string, method: string, body?: unknown, headers?: Record<string, string>): Request =>
  new Request(url, {
    method,
    headers: { "Content-Type": "application/json", ...(headers ?? {}) },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "cc-backup-api-"));
  backupsFixture = [{ name: "cp-invest-2026-12-03T10-00-00Z.db", bytes: 1024 }];
  lastBackupAtFixture = "2026-12-03T10:00:00Z";
  statusFixture = { configured: null, default: dir, lastBackupDir: null };
  createResult = { ok: true, file: "cp-invest-2026-12-04T10-00-00Z.db" };
  deleteResult = { ok: true };
  setLocationResult = { ok: true, dir: "/new/dir" };
  createCalls = [];
  deleteCalls = [];
  setCalls = [];
  process.env.CP_INVEST_ADMIN_TOKEN = "keeper";
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
  delete process.env.CP_INVEST_ADMIN_TOKEN;
});

describe("GET /api/backup — the admin-gated snapshot list", () => {
  test("no token while the gate is armed → 403, nothing listed", async () => {
    const res = await GET(req("http://localhost/api/backup", "GET"));
    expect(res.status).toBe(403);
    const body = (await res.json()) as { ok: boolean; error: string };
    expect(body.ok).toBe(false);
    expect(body.error).toContain("admin token required");
  });

  test("token present → dir + backups + keep 10 + the default-location note", async () => {
    const res = await GET(req("http://localhost/api/backup", "GET", undefined, withToken()));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { ok: boolean; dir: string; backups: Array<Record<string, unknown>>; lastBackupAt: string | null; locations: string[]; configured: string | null; defaultDir: string; keep: number; note: string };
    expect(body.ok).toBe(true);
    expect(body.dir).toBe(dir);
    expect(body.backups).toHaveLength(1);
    expect(body.lastBackupAt).toBe("2026-12-03T10:00:00Z");
    expect(body.keep).toBe(10);
    expect(body.note).toContain("backups default to the app-data folder");
  });

  test("configured location → the your-chosen-location note", async () => {
    statusFixture = { configured: "/chosen", default: dir, lastBackupDir: "/chosen" };
    const res = await GET(req("http://localhost/api/backup", "GET", undefined, withToken()));
    const body = (await res.json()) as { configured: string | null; note: string };
    expect(body.configured).toBe("/chosen");
    expect(body.note).toContain("YOUR chosen location");
  });

  test("download=1 without a valid name → 400", async () => {
    const res = await GET(req("http://localhost/api/backup?download=1&file=evil.exe", "GET", undefined, withToken()));
    expect(res.status).toBe(400);
    expect((await res.json() as { error: string }).error).toBe("file parameter must name a saved backup");
  });

  test("download=1 with an unknown name → 404", async () => {
    createResult = { ok: false };
    const res = await GET(req("http://localhost/api/backup?download=1&file=cp-invest-2026-12-03T10-00-00Z.db", "GET", undefined, withToken()));
    expect(res.status).toBe(404);
    expect((await res.json() as { error: string }).error).toBe("no backup with that name exists");
  });

  test("download=1 with a real file → the sqlite attachment stream", async () => {
    const name = "cp-invest-2026-12-03T10-00-00Z.db";
    const path = join(dir, name);
    writeFileSync(path, Buffer.from("SQLite format 3\0" + "x".repeat(64)));
    createResult = { ok: true, file: name };
    const res = await GET(req(`http://localhost/api/backup?download=1&file=${encodeURIComponent(name)}`, "GET", undefined, withToken()));
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("application/x-sqlite3");
    expect(res.headers.get("content-disposition")).toBe(`attachment; filename="${name}"`);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(res.headers.get("content-length")).toBe(String(readFileSync(path).byteLength));
    expect(await res.text()).toBe(readFileSync(path, "utf8"));
  });
});

describe("POST /api/backup — create", () => {
  test("403 without the token", async () => {
    const res = await POST(req("http://localhost/api/backup", "POST", { dir: "/x" }));
    expect(res.status).toBe(403);
    expect(createCalls).toHaveLength(0);
  });

  test("creation refused → 500 with the service error", async () => {
    createResult = { ok: false, error: "disk full" };
    const res = await POST(req("http://localhost/api/backup", "POST", {}, withToken()));
    expect(res.status).toBe(500);
    expect((await res.json() as { ok: boolean; error: string }).error).toBe("disk full");
  });

  test("creation ok → result + the refreshed list", async () => {
    const res = await POST(req("http://localhost/api/backup", "POST", { dir: null }, withToken()));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { ok: boolean; file: string; dir: string; backups: Array<Record<string, unknown>> };
    expect(body.ok).toBe(true);
    expect(body.file).toBe("cp-invest-2026-12-04T10-00-00Z.db");
    expect(body.dir).toBe(dir);
    expect(createCalls).toEqual([null]);
  });
});

describe("PUT /api/backup — set the location", () => {
  test("403 without the token", async () => {
    const res = await PUT(req("http://localhost/api/backup", "PUT", { dir: "/x" }));
    expect(res.status).toBe(403);
    expect(setCalls).toHaveLength(0);
  });

  test("refused location → 400 with the refusal", async () => {
    setLocationResult = { ok: false, error: "folder not writable" };
    const res = await PUT(req("http://localhost/api/backup", "PUT", { dir: "/x" }, withToken()));
    expect(res.status).toBe(400);
    expect((await res.json() as { error: string }).error).toBe("folder not writable");
  });

  test("accepted location → ok + the list again", async () => {
    const res = await PUT(req("http://localhost/api/backup", "PUT", { dir: "/chosen" }, withToken()));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { ok: boolean; dir: string; backups: Array<Record<string, unknown>> };
    expect(body.ok).toBe(true);
    expect(body.dir).toBe(dir);
    expect(setCalls).toEqual(["/chosen"]);
  });
});

describe("DELETE /api/backup — remove a snapshot", () => {
  test("403 without the token", async () => {
    const res = await DELETE(req("http://localhost/api/backup?file=x.db", "DELETE"));
    expect(res.status).toBe(403);
    expect(deleteCalls).toHaveLength(0);
  });

  test("invalid name → 400", async () => {
    const res = await DELETE(req("http://localhost/api/backup?file=../../etc/passwd", "DELETE", undefined, withToken()));
    expect(res.status).toBe(400);
    expect((await res.json() as { error: string }).error).toBe("file parameter must name a saved backup");
  });

  test("unknown snapshot → 404", async () => {
    deleteResult = { ok: false, error: "no backup with that name" };
    const res = await DELETE(req("http://localhost/api/backup?file=cp-invest-2026-12-03T10-00-00Z.db", "DELETE", undefined, withToken()));
    expect(res.status).toBe(404);
    expect((await res.json() as { error: string }).error).toBe("no backup with that name");
  });

  test("existing snapshot → { ok: true } + refreshed list", async () => {
    const res = await DELETE(req("http://localhost/api/backup?file=cp-invest-2026-12-03T10-00-00Z.db", "DELETE", undefined, withToken()));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { ok: boolean; backups: Array<Record<string, unknown>> };
    expect(body.ok).toBe(true);
    expect(deleteCalls).toEqual(["cp-invest-2026-12-03T10-00-00Z.db"]);
  });
});

