import fs from "node:fs";
import path from "node:path";
import { resolveSqliteFilePath } from "./db-bootstrap";


export function runtimeDbPath(): string | null {
  return resolveSqliteFilePath();
}

function runtimeDbDir(): string | null {
  const db = runtimeDbPath();
  return db ? path.dirname(db) : null;
}

export function appLogDir(): string | null {
  const dir = runtimeDbDir();
  return dir ? path.join(dir, "logs") : null;
}

export function backupsDir(): string | null {
  const dir = runtimeDbDir();
  return dir ? path.join(dir, "backups") : null;
}

export function ensureDir(dir: string): void {
  try {
    fs.mkdirSync(dir, { recursive: true });
  } catch {
  }
}
