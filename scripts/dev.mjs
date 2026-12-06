import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { pickPort } from "./port-memory.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const BASE = Number.parseInt(process.env.PORT ?? "3000", 10);
const RANGE = 20;
const APP = "CP INvest";
const MEMORY_FILE = path.join(ROOT, "db", "port-memory.json");

const picked = await pickPort({
  memoryFile: MEMORY_FILE,
  base: BASE,
  range: RANGE,
  useMemory: !process.env.PORT,
});
const port = picked.port;
if (port == null) {
  console.error(
    `[dev] ✗ no free port in ${BASE}..${BASE + RANGE - 1} — every candidate is held by another localhost app. Close one (or set PORT=<base> to look elsewhere) and retry.`,
  );
  process.exit(1);
}
if (picked.mode === "remembered") {
  console.log(`[dev] remembered port ${port} is free — opening there directly (no scan)`);
} else if (picked.mode === "scanned") {
  console.warn(`[dev] port ${BASE} is busy — moving to ${port} (new default saved to db/port-memory.json)`);
} else if (picked.saved) {
  console.log(`[dev] default port ${port} saved to db/port-memory.json`);
}
console.log(`[dev] ${APP} dev server starting on http://localhost:${port}`);

const isWin = process.platform === "win32";

const HEAP_MB = Number.parseInt(process.env.CC_DEV_MAX_OLD_SPACE_MB ?? "1024", 10);
const TURBOPACK_MB = Number.parseInt(process.env.CC_DEV_TURBOPACK_MEMORY_LIMIT_MB ?? "1024", 10);
const heapCap = Number.isFinite(HEAP_MB) && HEAP_MB >= 256 ? HEAP_MB : 1024;
const turbopackCap = Number.isFinite(TURBOPACK_MB) && TURBOPACK_MB >= 256 ? TURBOPACK_MB : 1024;

console.log(`[dev] memory caps for this session: node old-space ${heapCap} MB · turbopack ${turbopackCap} MB · rayon threads 2 · uv threadpool 4`);

const child = spawn(isWin ? "next.cmd" : "next", ["dev", "-p", String(port)], {
  stdio: "inherit",
  shell: isWin,
  env: {
    ...process.env,
    NODE_OPTIONS: `--max-old-space-size=${heapCap} --expose-gc`,
    RAYON_NUM_THREADS: "2",
    UV_THREADPOOL_SIZE: "4",
    CC_DEV_TURBOPACK_MEMORY_LIMIT_MB: String(turbopackCap),
  },
});

for (const sig of ["SIGINT", "SIGTERM"]) {
  process.on(sig, () => {
    if (isWin) {
      spawn("taskkill", ["/pid", String(child.pid), "/T", "/F"], { shell: true });
    } else {
      child.kill(sig);
    }
  });
}
child.on("exit", (code, signal) => {
  if (signal != null && code == null) process.exit(130);
  process.exit(code ?? 0);
});
child.on("error", (err) => {
  console.error(`[dev] ✗ failed to start next dev: ${err.message}`);
  process.exit(1);
});
