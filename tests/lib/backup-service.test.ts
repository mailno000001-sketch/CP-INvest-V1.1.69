import { describe, expect, mock, test } from "bun:test";
import { mkdtempSync, writeFileSync, mkdirSync, utimesSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const settings = new Map<string, string>();
let fakeBackupsDir: string | null = null;

const dbFactory = () => ({
  db: {
    appSetting: {
      findUnique: async ({ where }: { where: { key: string } }) =>
        settings.has(where.key) ? { key: where.key, value: settings.get(where.key)! } : null,
      upsert: async ({ where, create }: { where: { key: string }; create: { value: string } }) => {
        settings.set(where.key, create.value);
        return { key: where.key, value: create.value };
      },
    },
  },
});
mock.module("@/lib/db", dbFactory);
mock.module(require.resolve("@/lib/db"), dbFactory);

const pathsFactory = () => ({
  backupsDir: () => fakeBackupsDir,
  ensureDir: (d: string) => {
    mkdirSync(d, { recursive: true });
    return d;
  },
});
mock.module("@/lib/paths", pathsFactory);
mock.module(require.resolve("@/lib/paths"), pathsFactory);

const appLogFactory = () => ({ appendAppLog: async () => {} });
mock.module("@/lib/app-log", appLogFactory);
mock.module(require.resolve("@/lib/app-log"), appLogFactory);

const SUT: typeof import("../../src/lib/backup-service") = await import(
  require.resolve("../../src/lib/backup-service") + "?iso=backup-service-test"
);

function freshDir(): string {
  const d = mkdtempSync(join(tmpdir(), "bk-"));
  fakeBackupsDir = d;
  return d;
}

describe("isBackupName — the backup filename gate (path traversal guard)", () => {
  test("valid canonical names pass (both brand prefixes, optional sequence suffix)", () => {
    expect(SUT.isBackupName("cp-invest-backup-20261204-0930.db")).toBe(true);
    expect(SUT.isBackupName("coffee-can-backup-20251231-2359.db")).toBe(true);
    expect(SUT.isBackupName("cp-invest-backup-20261204-0930-7.db")).toBe(true);
    expect(SUT.isBackupName("cp-invest-backup-20261204-0930-9999999.db")).toBe(true);
  });

  test("traversal, separators, parent refs and non-strings are rejected", () => {
    expect(SUT.isBackupName("../etc/passwd")).toBe(false);
    expect(SUT.isBackupName("cp-invest-backup-20261204-0930.db/../../x")).toBe(false);
    expect(SUT.isBackupName("a/b.db")).toBe(false);
    expect(SUT.isBackupName("a\\b.db")).toBe(false);
    expect(SUT.isBackupName("..")).toBe(false);
    expect(SUT.isBackupName(123)).toBe(false);
    expect(SUT.isBackupName(null)).toBe(false);
  });

  test("wrong prefix / extension / stamp shape / 8-digit sequence are rejected", () => {
    expect(SUT.isBackupName("evil-backup-20261204-0930.db")).toBe(false);
    expect(SUT.isBackupName("cp-invest-backup-20261204-0930.txt")).toBe(false);
    expect(SUT.isBackupName("cp-invest-backup-20261204.db")).toBe(false);
    expect(SUT.isBackupName("cp-invest-backup-2026120-0930.db")).toBe(false);
    expect(SUT.isBackupName("cp-invest-backup-20261204-0930-12345678.db")).toBe(false);
    expect(SUT.isBackupName("CP-INVEST-BACKUP-20261204-0930.db")).toBe(false);
  });
});

describe("backupFileFor / listBackups — directory scan + resolution order", () => {
  test("only files that pass the name gate and exist under a known dir resolve", async () => {
    const d = freshDir();
    settings.clear();
    writeFileSync(join(d, "cp-invest-backup-20261204-0930.db"), "x");
    writeFileSync(join(d, "not-a-backup.txt"), "x");
    writeFileSync(join(d, "cp-invest-backup-20261204-0931-1.db"), "x");

    expect(await SUT.backupFileFor("cp-invest-backup-20261204-0930.db")).toBe(join(d, "cp-invest-backup-20261204-0930.db"));
    expect(await SUT.backupFileFor("cp-invest-backup-20261204-0931-1.db")).toBe(join(d, "cp-invest-backup-20261204-0931-1.db"));
    expect(await SUT.backupFileFor("not-a-backup.txt")).toBeNull();
    expect(await SUT.backupFileFor("cp-invest-backup-20261204-9999.db")).toBeNull();
    expect(await SUT.backupFileFor("../" + "cp-invest-backup-20261204-0930.db")).toBeNull();
  });

  test("lastBackupDir wins over configured over default when several dirs hold the name", async () => {
    const dDefault = freshDir();
    const dConfig = mkdtempSync(join(tmpdir(), "bk-cfg-"));
    const dLast = mkdtempSync(join(tmpdir(), "bk-last-"));
    settings.clear();
    settings.set("backupDir", dConfig);
    settings.set("lastBackupDir", dLast);
    const name = "cp-invest-backup-20260101-0000.db";
    writeFileSync(join(dDefault, name), "default");
    writeFileSync(join(dConfig, name), "config");
    writeFileSync(join(dLast, name), "last");

    const resolved = await SUT.backupFileFor(name);
    expect(resolved).toBe(join(dLast, name));
  });

  test("listBackups reports locations, mtime newest-first ordering, honest empty state", async () => {
    const d = freshDir();
    settings.clear();
    const n1 = "cp-invest-backup-20261204-0930.db";
    const n2 = "cp-invest-backup-20261204-0931.db";
    const n3 = "cp-invest-backup-20261203-1200.db";
    writeFileSync(join(d, n1), "a");
    writeFileSync(join(d, n2), "bb");
    writeFileSync(join(d, n3), "c");
    const base = Date.parse("2026-12-04T09:30:00.000Z");
    utimesSync(join(d, n1), new Date(base), new Date(base));
    utimesSync(join(d, n2), new Date(base + 60_000), new Date(base + 60_000));
    utimesSync(join(d, n3), new Date(base - 86_400_000), new Date(base - 86_400_000));

    const res = await SUT.listBackups();
    expect(res.dir).toBe(d);
    expect(res.locations).toContain(d);
    expect(res.backups.length).toBe(3);
    expect(res.backups[0]!.name).toBe(n2);
    expect(res.backups[1]!.name).toBe(n1);
    expect(res.backups[2]!.name).toBe(n3);
    expect(res.backups[0]!.bytes).toBe(2);
    expect(res.lastBackupAt).toBe(res.backups[0]!.createdAt);
  });

  test("no dirs at all → honest empty list, never a throw", async () => {
    fakeBackupsDir = null;
    settings.clear();
    const res = await SUT.listBackups();
    expect(res.backups).toEqual([]);
    expect(res.locations).toEqual([]);
    expect(res.dir).toBeNull();
  });

  test("invalid configured dirs (relative, NUL, empty) are ignored, not fatal", async () => {
    freshDir();
    settings.clear();
    settings.set("backupDir", "relative/path");
    settings.set("lastBackupDir", "has\u0000nul");
    const status = await SUT.backupLocationStatus();
    expect(status.configured).toBeNull();
    expect(status.lastBackupDir).toBeNull();
    expect(status.default).toBe(fakeBackupsDir);
    expect(status.resolved).toBe(fakeBackupsDir);
  });
});
