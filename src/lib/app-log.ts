import fs from "node:fs";
import path from "node:path";
import { appLogDir, ensureDir, runtimeDbPath } from "./paths";


const MAX_LOG_BYTES = 4 * 1024 * 1024;
const TAIL_BUDGET_BYTES = 256 * 1024;

export interface AppLogLine {
  at: string;
  kind: string;
  message: string;
  meta?: Record<string, unknown>;
}

const G = globalThis as typeof globalThis & {
  __ccAppLogMem?: { bootedAt: number; bootedAtIso: string; lines: AppLogLine[] };
  __ccConsoleErrorTapInstalled?: boolean;
  __ccAppLogErrorTapState?: { lastSignature: string; lastAt: number; suppressed: number };
};

function logFile(dir: string): string {
  return path.join(dir, "app.log");
}

function rotateIfNeeded(dir: string, file: string): void {
  try {
    const st = fs.statSync(file);
    if (st.size < MAX_LOG_BYTES) return;
    const old = `${file}.1`;
    try {
      fs.rmSync(old, { force: true });
    } catch {
    }
    fs.renameSync(file, old);
  } catch {
  }
}

export function appendAppLog(kind: string, message: string, meta?: Record<string, unknown>): void {
  const line: AppLogLine = {
    at: new Date().toISOString(),
    kind: kind.slice(0, 60),
    message: message.slice(0, 600),
    ...(meta && Object.keys(meta).length > 0 ? { meta } : {}),
  };
  const mem = (G.__ccAppLogMem ??= { bootedAt: Date.now(), bootedAtIso: new Date().toISOString(), lines: [] });
  try {
    mem.lines.push(line);
    if (mem.lines.length > 400) mem.lines.splice(0, mem.lines.length - 400);
  } catch {
  }
  const dir = appLogDir();
  if (!dir) return;
  try {
    ensureDir(dir);
    rotateIfNeeded(dir, logFile(dir));
    fs.appendFileSync(logFile(dir), JSON.stringify(line) + "\n", "utf8");
  } catch {
  }
}

export function logBootEvent(message: string, meta?: Record<string, unknown>): void {
  appendAppLog("boot", message, meta);
}

export function logAppError(where: string, message: string, meta?: Record<string, unknown>): void {
  appendAppLog("error", `${where}: ${message}`.slice(0, 600), meta);
}

export function installConsoleErrorTap(): void {
  if (G.__ccConsoleErrorTapInstalled) return;
  G.__ccConsoleErrorTapInstalled = true;
  const orig = console.error.bind(console);
  console.error = (...args: unknown[]) => {
    orig(...args);
    try {
      const text = args
        .map((a) => (typeof a === "string" ? a : a instanceof Error ? `${a.message}` : ""))
        .filter(Boolean)
        .join(" ")
        .slice(0, 500);
      if (!text) return;
      if (/\bEPIPE\b/.test(text)) return;
      const signature = text.replace(/\s+/g, " ").trim();
      const state = (G.__ccAppLogErrorTapState ??= { lastSignature: "", lastAt: 0, suppressed: 0 });
      const now = Date.now();
      if (signature === state.lastSignature && now - state.lastAt < 5_000) {
        state.suppressed += 1;
        return;
      }
      appendAppLog("server-error", text);
      state.lastSignature = signature;
      state.lastAt = now;
    } catch {
    }
  };
}

export interface BootInfo {
  startedAtIso: string;
  uptimeSec: number;
  nodeEnv: string;
  platform: string;
  nodeVersion: string;
  pid: number;
  cwd: string;
  dbPath: string | null;
  dbExists: boolean | null;
  dbBytes: number | null;
  logsDir: string | null;
  terminalLogBytes: number | null;
  appLogBytes: number | null;
  recentAppErrors: AppLogLine[];
}

export function bootInfo(): BootInfo {
  const mem = (G.__ccAppLogMem ??= { bootedAt: Date.now(), bootedAtIso: new Date().toISOString(), lines: [] });
  const dir = appLogDir();
  let dbExists: boolean | null = null;
  let dbBytes: number | null = null;
  const dbPath = runtimeDbPath();
  if (dbPath) {
    try {
      const st = fs.statSync(dbPath);
      dbExists = true;
      dbBytes = st.size;
    } catch {
      dbExists = false;
    }
  }
  const fileSize = (f: string | null): number | null => {
    if (!f) return null;
    try {
      return fs.statSync(f).size;
    } catch {
      return null;
    }
  };
  return {
    startedAtIso: mem.bootedAtIso,
    uptimeSec: Math.round((Date.now() - mem.bootedAt) / 1000),
    nodeEnv: process.env.NODE_ENV ?? "(unset)",
    platform: `${process.platform} ${process.arch}`,
    nodeVersion: process.version,
    pid: process.pid,
    cwd: process.cwd(),
    dbPath,
    dbExists,
    dbBytes,
    logsDir: dir,
    terminalLogBytes: fileSize(dir ? path.join(dir, "terminal.log") : null),
    appLogBytes: fileSize(dir ? logFile(dir) : null),
    recentAppErrors: mem.lines.filter((l) => l.kind === "server-error" || l.kind === "error" || l.kind === "client-error").slice(-15),
  };
}

function tailFile(file: string, lines: number): string[] {
  const fd = fs.openSync(file, "r");
  try {
    const size = fs.fstatSync(fd).size;
    const readLen = Math.min(size, TAIL_BUDGET_BYTES);
    const buf = Buffer.alloc(readLen);
    fs.readSync(fd, buf, 0, readLen, size - readLen);
    const all = buf.toString("utf8").split("\n");
    if (all.length > 0 && all[all.length - 1] === "") all.pop();
    if (readLen < size && all.length > 0) all.shift();
    return all.slice(-lines);
  } finally {
    fs.closeSync(fd);
  }
}

export function tailAppLog(lines: number): string[] {
  const dir = appLogDir();
  if (!dir) return [];
  try {
    return tailFile(logFile(dir), lines);
  } catch {
    return [];
  }
}

export function tailTerminalLog(lines: number): string[] {
  const dir = appLogDir();
  if (!dir) return [];
  try {
    return tailFile(path.join(dir, "terminal.log"), lines);
  } catch {
    return [];
  }
}

export function clearAppLogs(): { appLogCleared: boolean; terminalLogCleared: boolean; rotatedCleared: boolean } {
  const mem = (G.__ccAppLogMem ??= { bootedAt: Date.now(), bootedAtIso: new Date().toISOString(), lines: [] });
  try {
    mem.lines.length = 0;
  } catch {
  }
  const dir = appLogDir();
  const out = { appLogCleared: false, terminalLogCleared: false, rotatedCleared: false };
  if (!dir) return out;
  try {
    ensureDir(dir);
    fs.writeFileSync(logFile(dir), "", "utf8");
    out.appLogCleared = true;
  } catch {
  }
  try {
    fs.rmSync(`${logFile(dir)}.1`, { force: true });
    out.rotatedCleared = true;
  } catch {
  }
  try {
    fs.writeFileSync(path.join(dir, "terminal.log"), "", "utf8");
    out.terminalLogCleared = true;
  } catch {
  }
  appendAppLog("boot", "logs cleared by the owner — every problem row, heal action and log line before this marker is gone; new errors start from a clean slate");
  return out;
}

export function appendClientError(input: {
  message: string;
  digest?: string | null;
  stack?: string | null;
  view?: string | null;
}): "ok" | "ignored" {
  const message = (input.message ?? "").slice(0, 300);
  if (!message.trim()) return "ignored";
  appendAppLog("client-error", message, {
    ...(input.digest ? { digest: input.digest.slice(0, 40) } : {}),
    ...(input.view ? { view: input.view.slice(0, 60) } : {}),
    ...(input.stack ? { stack: input.stack.slice(0, 800) } : {}),
  });
  return "ok";
}
