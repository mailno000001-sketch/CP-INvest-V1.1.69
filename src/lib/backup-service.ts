import { Prisma, PrismaClient } from "@prisma/client";
import { closeSync, existsSync, mkdirSync, openSync, readdirSync, readFileSync, rmSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import path from "node:path";
import { db } from "@/lib/db";
import { appendAppLog } from "@/lib/app-log";
import { backupsDir, ensureDir } from "@/lib/paths";


const AI_KEY_ROW = "aiApiKey";
const SETTING_BACKUP_DIR = "backupDir";
const SETTING_LAST_BACKUP_DIR = "lastBackupDir";

const NAME_RE = /^(?:cp-invest-backup|coffee-can-backup)-\d{8}-\d{4}(-\d{1,7})?\.db$/;

const KEEP_BACKUPS = 10;

export interface BackupMeta {
  name: string;
  bytes: number;
  createdAt: string;
  dir: string;
}

function stamp(): string {
  const ist = new Date(Date.now() + (5 * 60 + 30) * 60 * 1000);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${ist.getUTCFullYear()}${p(ist.getUTCMonth() + 1)}${p(ist.getUTCDate())}-${p(ist.getUTCHours())}${p(ist.getUTCMinutes())}`;
}

function defaultBackupsDir(): string | null {
  return backupsDir();
}

function validDirCandidate(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const t = raw.trim();
  if (t.length === 0) return null;
  if (t.includes("\0")) return null;
  if (!path.isAbsolute(t)) return null;
  return t;
}

async function readSetting(key: string): Promise<string | null> {
  try {
    const row = await db.appSetting.findUnique({ where: { key } });
    const v = row?.value;
    return typeof v === "string" && v.trim().length > 0 ? v.trim() : null;
  } catch {
    return null;
  }
}

async function writeSetting(key: string, value: string | null): Promise<void> {
  await db.appSetting.upsert({
    where: { key },
    create: { key, value: value ?? "" },
    update: { value: value ?? "" },
  });
}

async function configuredBackupDir(): Promise<string | null> {
  return validDirCandidate(await readSetting(SETTING_BACKUP_DIR));
}

export async function lastBackupDir(): Promise<string | null> {
  return validDirCandidate(await readSetting(SETTING_LAST_BACKUP_DIR));
}

async function resolveBackupDir(): Promise<string | null> {
  return (await configuredBackupDir()) ?? defaultBackupsDir();
}

export interface BackupLocationStatus {
  configured: string | null;
  default: string | null;
  resolved: string | null;
  lastBackupDir: string | null;
}

export async function backupLocationStatus(): Promise<BackupLocationStatus> {
  const configured = await configuredBackupDir();
  const fallback = defaultBackupsDir();
  const last = await lastBackupDir();
  return { configured, default: fallback, resolved: configured ?? fallback, lastBackupDir: last };
}

async function settingSettersDirList(): Promise<string[]> {
  const dirs: string[] = [];
  const last = await lastBackupDir();
  if (last) dirs.push(last);
  const configured = await configuredBackupDir();
  if (configured) dirs.push(configured);
  const fallback = defaultBackupsDir();
  if (fallback) dirs.push(fallback);
  return [...new Set(dirs.filter((d) => validDirCandidate(d) != null))];
}

export function isBackupName(name: unknown): name is string {
  return typeof name === "string" && NAME_RE.test(name) && !name.includes("/") && !name.includes("\\") && !name.includes("..");
}

export async function backupFileFor(name: string): Promise<string | null> {
  if (!isBackupName(name)) return null;
  for (const dir of await settingSettersDirList()) {
    const file = path.join(dir, name);
    if (existsSync(file)) return file;
  }
  return null;
}

export async function listBackups(): Promise<{
  dir: string | null;
  backups: BackupMeta[];
  lastBackupAt: string | null;
  locations: string[];
}> {
  const dirs = await settingSettersDirList();
  const resolved = await resolveBackupDir();
  if (dirs.length === 0) return { dir: resolved, backups: [], lastBackupAt: null, locations: [] };
  const byName = new Map<string, BackupMeta>();
  try {
    for (const dir of dirs) {
      let entries: string[] = [];
      try {
        entries = readdirSync(dir);
      } catch {
        continue;
      }
      for (const f of entries) {
        if (!isBackupName(f)) continue;
        try {
          const file = path.join(dir, f);
          const st = statSync(file);
          if (!st.isFile()) continue;
          const meta: BackupMeta = { name: f, bytes: st.size, createdAt: new Date(st.mtimeMs).toISOString(), dir };
          const prior = byName.get(f);
          if (prior == null || meta.createdAt > prior.createdAt) byName.set(f, meta);
        } catch {
        }
      }
    }
    const out = [...byName.values()].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    return {
      dir: resolved,
      backups: out,
      lastBackupAt: out.length > 0 ? out[0].createdAt : null,
      locations: dirs,
    };
  } catch {
    return { dir: resolved, backups: [], lastBackupAt: null, locations: dirs };
  }
}

const KEY_TABLES = ["Company", "FinancialYear", "LiveStock", "ResearchResult", "MutualFund", "FundNavPoint", "StockPricePoint", "WatchlistItem", "Announcement", "DeepResearchRow", "ScoreSnapshotRow", "ScoreChangelog", "FundStyleSnapshot", "WeightLearnLog"] as const;

async function tableCount(name: string): Promise<number> {
  try {
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) return -1;
    const r = await db.$queryRaw<Array<{ n: bigint }>>(Prisma.sql`SELECT COUNT(*) AS n FROM ${Prisma.raw(name)}`);
    return Number(r[0]?.n ?? 0);
  } catch {
    return -1;
  }
}

function ensureDirWritable(dir: string): { ok: boolean; error?: string } {
  try {
    mkdirSync(dir, { recursive: true });
    const probe = path.join(dir, ".cp-invest-backup-probe");
    const fd = openSync(probe, "w");
    closeSync(fd);
    unlinkSync(probe);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: (e as Error).message };
  }
}

export async function setBackupLocation(
  dir: string | null,
): Promise<{ ok: true; status: BackupLocationStatus; note: string } | { ok: false; error: string }> {
  if (dir == null || dir.trim() === "") {
    await writeSetting(SETTING_BACKUP_DIR, null);
    const status = await backupLocationStatus();
    appendAppLog("backup", "default backup location reset to the app data folder");
    return { ok: true, status, note: `Backup location reset to the built-in folder (${status.resolved ?? "app data dir"}) — existing snapshots stay restorable from wherever they were saved.` };
  }
  const candidate = validDirCandidate(dir);
  if (candidate == null) {
    return { ok: false, error: "the path must be absolute (e.g. D:\\CP INvest Backups on Windows) — nothing was changed" };
  }
  const writable = ensureDirWritable(candidate);
  if (!writable.ok) {
    return { ok: false, error: `that location could not be created or written (${writable.error}) — nothing was changed` };
  }
  await writeSetting(SETTING_BACKUP_DIR, candidate);
  const status = await backupLocationStatus();
  appendAppLog("backup", `default backup location set to ${candidate}`);
  return {
    ok: true,
    status,
    note: `Backup location set to ${candidate} — future BACK UP NOW snapshots are saved there, and it is created if missing. Snapshots saved earlier stay restorable from their own locations.`,
  };
}

export async function createBackup(
  dirOverride?: string | null,
): Promise<{ ok: true; backup: BackupMeta; rows: string; note: string } | { ok: false; error: string }> {
  let dir: string | null;
  if (dirOverride != null && dirOverride.trim() !== "") {
    const candidate = validDirCandidate(dirOverride);
    if (candidate == null) return { ok: false, error: "the one-time backup location must be an absolute path — nothing was changed" };
    const writable = ensureDirWritable(candidate);
    if (!writable.ok) return { ok: false, error: `that location could not be created or written (${writable.error}) — nothing was changed` };
    dir = candidate;
  } else {
    dir = await resolveBackupDir();
  }
  if (!dir) return { ok: false, error: "the backup location could not be resolved (DATABASE_URL must be a SQLite file: URL)" };
  try {
    ensureDir(dir);
    const integrity = await db.$queryRawUnsafe<Array<{ integrity_check?: string }>>("PRAGMA integrity_check");
    if ((integrity[0]?.integrity_check ?? "") !== "ok") {
      throw new Error("the live database failed its integrity check — refusing to back up until it is healthy");
    }
    const name = `cp-invest-backup-${stamp()}-${process.pid}.db`;
    const file = path.join(dir, name);
    if (existsSync(file)) throw new Error("a backup with this exact timestamp already exists — wait a minute and try again");
    await db.$executeRawUnsafe(`VACUUM INTO '${file.replace(/'/g, "''")}'`);
    const st = statSync(file);
    if (st.size < 1024) throw new Error("the snapshot file is suspiciously small — refusing to keep it");

    try {
      const snap = new PrismaClient({ datasources: { db: { url: `file:${file.replace(/\\/g, "/")}` } } });
      try {
        const r = await snap.appSetting.deleteMany({ where: { key: AI_KEY_ROW } });
        if (r.count > 0) console.log(`[backup] stripped ${r.count} aiApiKey row(s) from the snapshot`);
      } finally {
        await snap.$disconnect();
      }
    } catch (e) {
      rmSync(file, { force: true });
      throw new Error(`aiApiKey strip failed (${(e as Error).message}) — the snapshot was discarded rather than kept with a secret inside`);
    }

    const head = readFileSync(file).subarray(0, 15).toString("latin1");
    if (head !== "SQLite format 3") {
      rmSync(file, { force: true });
      throw new Error("the snapshot failed the SQLite header check — refusing to keep a bad backup");
    }

    const counts: string[] = [];
    for (const t of KEY_TABLES) {
      const n = await tableCount(t);
      if (n >= 0) counts.push(`${t}=${n}`);
    }
    try {
      writeFileSync(`${file}.sha256`, `${createHash("sha256").update(readFileSync(file)).digest("hex")}  ${name}\n`, "utf-8");
    } catch {
    }
    const backup: BackupMeta = { name, bytes: st.size, createdAt: new Date(st.mtimeMs).toISOString(), dir };
    appendAppLog("backup", `snapshot saved: ${name} (${st.size} bytes, ${dir}) — ${counts.slice(0, 6).join(" · ")}`);
    await writeSetting(SETTING_LAST_BACKUP_DIR, dir);

    try {
      const existing = (await listBackups()).backups.filter((b) => b.dir === dir);
      for (const old of existing.slice(KEEP_BACKUPS)) {
        try {
          rmSync(path.join(dir, old.name), { force: true });
          rmSync(`${path.join(dir, old.name)}.sha256`, { force: true });
          appendAppLog("backup", `pruned old snapshot ${old.name} (keeping the newest ${KEEP_BACKUPS} in ${dir})`);
        } catch {
        }
      }
    } catch {
    }

    return {
      ok: true,
      backup,
      rows: counts.join(" · "),
      note: `Backup saved to ${dir} (${(st.size / 1024 / 1024).toFixed(1)} MB) — it survives reinstalls and updates, and appears in the list below for one-click restore (restore follows the last backup's location).`,
    };
  } catch (err) {
    appendAppLog("error", `backup failed: ${(err as Error).message}`);
    return { ok: false, error: `Backup failed — ${(err as Error).message}. Nothing was changed; the live database is safe.` };
  }
}

export async function deleteBackup(name: string): Promise<{ ok: boolean; error?: string }> {
  const file = await backupFileFor(name);
  if (!file) return { ok: false, error: "no backup with that name exists" };
  try {
    rmSync(file);
    try { rmSync(`${file}.sha256`, { force: true }); } catch { }
    appendAppLog("backup", `snapshot deleted: ${name} (manual delete, ${path.dirname(file)})`);
    return { ok: true };
  } catch (err) {
    return { ok: false, error: (err as Error).message };
  }
}

export async function readBackupBytes(name: string): Promise<Buffer | null> {
  const file = await backupFileFor(name);
  if (!file) return null;
  try {
    const buf = readFileSync(file);
    if (buf.length < 4096) return null;
    if (buf.subarray(0, 15).toString("latin1") !== "SQLite format 3") return null;
    return buf;
  } catch {
    return null;
  }
}
