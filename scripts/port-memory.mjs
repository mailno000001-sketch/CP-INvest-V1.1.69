import net from "node:net";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

function portFree(port) {
  return new Promise((resolve) => {
    const srv = net.createServer();
    const done = (ok) => srv.close(() => resolve(ok));
    srv.once("error", () => resolve(false));
    srv.once("listening", () => done(true));
    srv.listen(port);
  });
}

function readMemory(file) {
  try {
    const raw = JSON.parse(readFileSync(file, "utf8"));
    const port = Number(raw.port);
    return Number.isInteger(port) && port >= 1 && port <= 65535 ? port : null;
  } catch {
    return null;
  }
}

function writeMemory(file, port) {
  try {
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(
      file,
      `${JSON.stringify({ port, savedAt: new Date().toISOString() }, null, 2)}\n`,
      "utf8"
    );
    return true;
  } catch {
    return false;
  }
}

async function pickPort({ memoryFile, base, range, useMemory = true }) {
  const remembered = useMemory ? readMemory(memoryFile) : null;
  if (remembered != null && (await portFree(remembered))) {
    return { port: remembered, mode: "remembered", saved: false };
  }
  for (let p = base; p < base + range; p++) {
    if (await portFree(p)) {
      const saved = p !== remembered && writeMemory(memoryFile, p);
      return { port: p, mode: p === base ? "base" : "scanned", saved };
    }
  }
  return { port: null, mode: "none", saved: false };
}

export { portFree, pickPort, readMemory, writeMemory };
