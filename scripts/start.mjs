import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { pickPort } from "./port-memory.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SERVER_JS = path.join(ROOT, ".next", "standalone", "server.js");

if (!existsSync(SERVER_JS)) {
  console.error(`[start] ✗ ${path.relative(ROOT, SERVER_JS)} not found — run \`bun run build\` first.`);
  process.exit(1);
}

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
    `[start] ✗ no free port in ${BASE}..${BASE + RANGE - 1} — every candidate is held by another localhost app. Close one (or set PORT=<base> to look elsewhere) and retry.`,
  );
  process.exit(1);
}
if (picked.mode === "remembered") {
  console.log(`[start] remembered port ${port} is free — opening there directly (no scan)`);
} else if (picked.mode === "scanned") {
  console.warn(`[start] port ${BASE} is busy — moving to ${port} (new default saved to db/port-memory.json)`);
} else if (picked.saved) {
  console.log(`[start] default port ${port} saved to db/port-memory.json`);
}
console.log(`[start] ${APP} server starting on http://localhost:${port}`);

const child = spawn(process.execPath, [SERVER_JS], {
  stdio: "inherit",
  cwd: path.dirname(SERVER_JS),
  env: { ...process.env, PORT: String(port), NODE_ENV: "production" },
});

for (const sig of ["SIGINT", "SIGTERM"]) {
  process.on(sig, () => {
    if (process.platform === "win32") {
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
  console.error(`[start] ✗ failed to start the standalone server: ${err.message}`);
  process.exit(1);
});
