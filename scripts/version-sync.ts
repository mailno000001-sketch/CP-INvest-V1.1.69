import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

const ROOT = path.resolve(import.meta.dir, "..");

const ZIP_RE = /^CP INvest V(\d+\.\d+\.\d+)\.zip$/;

type Surface = { name: string; version: string | null; present: boolean };

function packageJsonVersion(): Surface {
  try {
    const pkg = JSON.parse(readFileSync(path.join(ROOT, "package.json"), "utf8"));
    return { name: "package.json", version: typeof pkg.version === "string" ? pkg.version : null, present: true };
  } catch {
    return { name: "package.json", version: null, present: false };
  }
}

function tauriConfVersion(): Surface {
  try {
    const conf = JSON.parse(readFileSync(path.join(ROOT, "src-tauri", "tauri.conf.json"), "utf8"));
    return {
      name: "src-tauri/tauri.conf.json",
      version: typeof conf.version === "string" ? conf.version : null,
      present: true,
    };
  } catch {
    return { name: "src-tauri/tauri.conf.json", version: null, present: false };
  }
}

function cargoVersion(): Surface {
  try {
    const lines = readFileSync(path.join(ROOT, "src-tauri", "Cargo.toml"), "utf8").split(/\r?\n/);
    let inPackage = false;
    for (const raw of lines) {
      const line = raw.trim();
      if (line.startsWith("[") && line.endsWith("]")) {
        inPackage = line === "[package]";
        continue;
      }
      if (!inPackage) continue;
      const m = line.match(/^version\s*=\s*"([^"]*)"$/);
      if (m) return { name: "src-tauri/Cargo.toml", version: m[1], present: true };
    }
    return { name: "src-tauri/Cargo.toml", version: null, present: true };
  } catch {
    return { name: "src-tauri/Cargo.toml", version: null, present: false };
  }
}

function cargoLockVersion(): Surface {
  try {
    const lines = readFileSync(path.join(ROOT, "src-tauri", "Cargo.lock"), "utf8").split(/\r?\n/);
    let inCpInvest = false;
    for (const raw of lines) {
      const line = raw.trim();
      if (line === "[[package]]") {
        inCpInvest = false;
        continue;
      }
      if (!inCpInvest) {
        if (line === 'name = "cp-invest"') inCpInvest = true;
        continue;
      }
      const m = line.match(/^version\s*=\s*"([^"]*)"$/);
      if (m) return { name: "src-tauri/Cargo.lock", version: m[1], present: true };
    }
    return { name: "src-tauri/Cargo.lock", version: null, present: true };
  } catch {
    return { name: "src-tauri/Cargo.lock", version: null, present: false };
  }
}

function zipVersion(): Surface {
  try {
    const publicDir = path.join(ROOT, "public");
    const zips = readdirSync(publicDir)
      .filter((f) => ZIP_RE.test(f))
      .map((f) => ({ f, mtime: statSync(path.join(publicDir, f)).mtimeMs }))
      .sort((a, b) => b.mtime - a.mtime);
    if (zips.length === 0) return { name: "public/ (no zip)", version: null, present: false };
    const m = zips[0].f.match(ZIP_RE);
    return { name: `public/${zips[0].f}`, version: m ? m[1] : null, present: true };
  } catch {
    return { name: "public/ (no zip)", version: null, present: false };
  }
}

const surfaces: Surface[] = [packageJsonVersion(), tauriConfVersion(), cargoVersion(), cargoLockVersion()];
const zip = zipVersion();

const reference = surfaces.find((s) => s.version !== null)?.version ?? null;

if (reference === null) {
  console.error(
    "version-sync FAILED: package.json, src-tauri/tauri.conf.json, src-tauri/Cargo.toml and src-tauri/Cargo.lock all unreadable or missing a version — fix: bump all five surfaces together (package.json, src-tauri/tauri.conf.json, src-tauri/Cargo.toml, src-tauri/Cargo.lock via cd src-tauri && cargo update -w, public zip name) to the same version.",
  );
  process.exit(1);
}

const problems = new Map<string, string | null>();
for (const s of surfaces) {
  if (!s.present || s.version === null) problems.set(s.name, s.version);
  else if (s.version !== reference) problems.set(s.name, s.version);
}
if (zip.present && zip.version !== reference) problems.set(zip.name, zip.version);

if (problems.size > 0) {
  const parts = [...problems.entries()].map(([name, v]) => `${name}=${v ?? "unreadable"}`);
  console.error(
    `version-sync FAILED: ${parts.join("; ")} — expected ${reference} everywhere — fix: bump all five surfaces together (package.json, src-tauri/tauri.conf.json, src-tauri/Cargo.toml, src-tauri/Cargo.lock via cd src-tauri && cargo update -w, public zip name) to the same version.`,
  );
  process.exit(1);
}

if (zip.present) {
  console.log(`version-sync OK: ${reference} across package.json, tauri.conf.json, Cargo.toml, Cargo.lock, ${zip.name}`);
} else {
  console.log(`version-sync OK: ${reference} across package.json, tauri.conf.json, Cargo.toml, Cargo.lock`);
  console.log(`note: no release zip in public/ yet (nothing to check there)`);
}
process.exit(0);
