import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";

export interface DbBootstrapResult {

  created: boolean;

  dbPath: string | null;

  note: string;
}

let cached: DbBootstrapResult | null = null;

function schemaDirBase(): string {
  const schemaDir = path.resolve(process.cwd(), "prisma");
  return fs.existsSync(schemaDir) ? schemaDir : process.cwd();
}

export function resolveSqliteFilePath(envVar?: string): string | null {
  const url = (envVar ?? process.env.DATABASE_URL ?? "").trim();
  if (!url.startsWith("file:")) return null;
  let p = url.slice("file:".length).split("?")[0].trim();
  if (!p) return null;

  try {
    p = decodeURIComponent(p);
  } catch {
  }
  return path.resolve(schemaDirBase(), p);
}

export function defaultTemplatePath(): string {
  return path.resolve(process.cwd(), "db", "schema-template.db");
}

export interface DbSchemaPushResult {
  ok: boolean;
  note: string;
}

export function schemaPushEnv(
  dbPath: string,
  base: NodeJS.ProcessEnv = process.env,
): NodeJS.ProcessEnv {

  return { ...base, DATABASE_URL: `file:${dbPath.replace(/\\/g, "/")}` };
}

function defaultSchemaPushCommand(dbPath: string): DbSchemaPushResult {
  const cli = path.resolve(process.cwd(), "node_modules", "prisma", "build", "index.js");
  if (!fs.existsSync(cli)) {
    return { ok: false, note: "no local prisma CLI found — run `bun install` once, then `bun run db:push`" };
  }
  try {
    const res = spawnSync(process.execPath, [cli, "db", "push", "--skip-generate"], {
      cwd: process.cwd(),
      env: schemaPushEnv(dbPath),
      encoding: "utf8",
      timeout: 120_000,
    });
    const tail = ((res.stderr ?? "") + " " + (res.stdout ?? "")).trim().slice(-160);
    if (res.status === 0) {
      return { ok: true, note: "created from prisma/schema.prisma via the local prisma CLI (no data yet; run FETCH ALL DATA to fill it)" };
    }
    return { ok: false, note: `prisma db push failed (exit ${res.status}): ${tail}` };
  } catch (e) {
    return { ok: false, note: `prisma db push could not run: ${(e as Error).message.slice(0, 140)}` };
  }
}

export function ensureDatabaseFile(
  templatePath?: string,
  schemaPushCommand: (dbPath: string) => DbSchemaPushResult = defaultSchemaPushCommand,
): DbBootstrapResult {
  if (cached) return cached;
  const dbPath = resolveSqliteFilePath();
  if (!dbPath) {
    cached = {
      created: false,
      dbPath: null,
      note: "DATABASE_URL is not a SQLite file: URL — bootstrap skipped (external database)",
    };
    return cached;
  }
  if (fs.existsSync(dbPath)) {
    cached = { created: false, dbPath, note: "database file present" };
    return cached;
  }
  const template = templatePath ?? defaultTemplatePath();
  if (fs.existsSync(template)) {
    try {
      fs.mkdirSync(path.dirname(dbPath), { recursive: true });

      for (const sidecar of [`${dbPath}-wal`, `${dbPath}-shm`, `${dbPath}-journal`]) {
        try {
          fs.rmSync(sidecar, { force: true });
        } catch {
        }
      }
      fs.copyFileSync(template, dbPath);
      cached = {
        created: true,
        dbPath,
        note:
          "database file was missing — a fresh schema-only database was created from the template (no data yet; run FETCH ALL DATA to fill it)",
      };
    } catch (e) {
      cached = {
        created: false,
        dbPath,
        note: `database file MISSING and the template copy failed: ${(e as Error).message.slice(0, 140)}`,
      };
    }
    return cached;
  }

  fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  const pushed = schemaPushCommand(dbPath);
  if (pushed.ok && fs.existsSync(dbPath)) {
    cached = { created: true, dbPath, note: `database file was missing — ${pushed.note}` };
  } else {
    cached = {
      created: false,
      dbPath,
      note:
        `database file MISSING, no db/schema-template.db, and the schema push failed — run \`bun run db:push\` once and the app boots into its empty state (${pushed.note})`,
    };
  }
  return cached;
}

export function resetDbBootstrapCache(): void {
  cached = null;
}
