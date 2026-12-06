#!/usr/bin/env node

import { existsSync, readFileSync, readdirSync } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const CHECK = process.argv.includes("--check");
const TARGET = process.env.TAURI_TARGET ?? "x86_64-pc-windows-msvc";

const APP_DIR = path.join(ROOT, "src-tauri", "app");
const BIN_DIR = path.join(ROOT, "src-tauri", "binaries");
const SIDECAR = path.join(
  BIN_DIR,
  `app-server-${TARGET}${process.platform === "win32" || TARGET.includes("windows") ? ".exe" : ""}`,
);
const WEBVIEW2_DIR = path.join(ROOT, "src-tauri", "webview2-fixed-runtime");
const TAURI_CONF = path.join(ROOT, "src-tauri", "tauri.conf.json");
const CRATE_DIR = path.join(ROOT, "src-tauri");

const STANDALONE = path.join(ROOT, ".next", "standalone", "server.js");
const NEXT_STATIC = path.join(ROOT, ".next", "static");
const PUBLIC_DIR = path.join(ROOT, "public");
const PRISMA_GEN = path.join(ROOT, "node_modules", ".prisma");
const PRISMA_CLIENT = path.join(ROOT, "node_modules", "@prisma", "client");
const DB_SOURCE = process.env.DESKTOP_DB
  ? path.resolve(process.env.DESKTOP_DB)
  : path.join(ROOT, "db", "custom.db");
const NODE_EXE = process.env.NODE_EXE ? path.resolve(process.env.NODE_EXE) : null;

const log = (...a) => console.log("[assemble]", ...a);
const die = (code, msg) => {
  console.error(`[assemble] ${msg}`);
  process.exit(code);
};
const mb = (n) => `${(n / 1024 / 1024).toFixed(1)} MB`;
const rel = (p) => path.relative(ROOT, p);

let WEBVIEW2_SRC = null;
{
  const i = process.argv.indexOf("--webview2");
  if (i !== -1) {
    const v = process.argv[i + 1];
    if (!v || v.startsWith("--")) {
      die(1, "--webview2 requires a directory argument (the extracted WebView2 fixed-version runtime)");
    }
    WEBVIEW2_SRC = path.resolve(v);
  }
}

const IS_WIN = process.platform === "win32";
const LONG_PREFIX = "\\\\?\\";
const fsPath = (p) => {
  if (!IS_WIN) return p;
  const abs = path.isAbsolute(p) ? p : path.resolve(p);
  return abs.startsWith(LONG_PREFIX) ? abs : LONG_PREFIX + abs;
};
const fsx = {
  exists: (p) => existsSync(fsPath(p)),
  stat: (p) => fs.stat(fsPath(p)),
  mkdir: (p) => fs.mkdir(fsPath(p), { recursive: true }),
  rm: (p) => fs.rm(fsPath(p), { recursive: true, force: true }),
  readdir: (p, opts) => fs.readdir(fsPath(p), opts),
  readFile: (p) => fs.readFile(fsPath(p), "utf8"),
  copyFile: (s, d) => fs.copyFile(fsPath(s), fsPath(d)),
  cpDir: (s, d) => fs.cp(fsPath(s), fsPath(d), { recursive: true, errorOnExist: false, force: true }),
};

async function dirSize(p) {
  let total = 0;
  const walk = async (d) => {
    for (const e of await fsx.readdir(d, { withFileTypes: true })) {
      const full = path.join(d, e.name);
      if (e.isDirectory()) await walk(full);
      else total += (await fsx.stat(full)).size;
    }
  };
  await walk(p);
  return total;
}

async function copyDir(src, dest) {
  await fsx.mkdir(path.dirname(dest));
  await fsx.rm(dest);
  try {
    await fsx.cpDir(src, dest);
  } catch (err) {
    die(
      1,
      `failed to copy ${rel(src)} -> ${rel(dest)}: ${err.message}\n` +
        `         common causes: path length > 260 chars without the \\\\?\\ prefix (should not happen —` +
        ` report if it does), a file locked by antivirus, or a stale read-only target.`,
    );
  }
  const size = await dirSize(dest);
  log(`copied ${rel(src)} -> ${rel(dest)} (${mb(size)})`);
  return size;
}

function readResourcePatterns() {
  try {
    const conf = JSON.parse(readFileSync(TAURI_CONF, "utf8"));
    const resources = conf?.bundle?.resources;
    return Array.isArray(resources) ? resources.filter((p) => typeof p === "string") : null;
  } catch {
    return null;
  }
}

function resourcePatternIssues(patterns) {
  const issues = [];
  for (const p of patterns) {
    const normalized = p.replace(/\\/g, "/");
    const last = normalized.split("/").filter(Boolean).pop() ?? "";
    if (last === "**") {
      issues.push(
        `"${p}" ends in a bare /** — the glob crate matches DIRECTORIES ONLY for a trailing ` +
          `**, and tauri skips directories, so this pattern can NEVER match a file: the build ` +
          `fails with \`glob pattern ${p} path not found or didn't match any files\` even with ` +
          `the payload assembled. Use "${normalized.replace(/\/\*\*$/, "")}/**/*" instead.`,
      );
    }
  }
  return issues;
}

async function countFilesRecursively(dir) {
  let total = 0;
  for (const e of await fsx.readdir(dir, { withFileTypes: true })) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) total += await countFilesRecursively(full);
    else if (e.isFile()) total += 1;
  }
  return total;
}

async function countTauriFileResources(patterns) {
  let files = 0;
  let modeled = true;
  for (const p of patterns) {
    const normalized = p.replace(/\\/g, "/");
    const recursive = normalized.match(/^(.+?)\/?\*\*\/\*$/);
    if (recursive) {
      const base = path.join(CRATE_DIR, recursive[1]);
      if (fsx.exists(base)) files += await countFilesRecursively(base);
    } else if (!/[*?[\]{}]/.test(normalized)) {
      const abs = path.join(CRATE_DIR, normalized);
      if (fsx.exists(abs)) files += 1;
    } else {
      modeled = false;
    }
  }
  return { files, modeled };
}

function checkTauriConfig() {
  let conf;
  try {
    conf = JSON.parse(readFileSync(TAURI_CONF, "utf8"));
  } catch (err) {
    die(1, `cannot parse ${rel(TAURI_CONF)}: ${err.message}`);
  }
  const resources = conf?.bundle?.resources;
  if (resources && !Array.isArray(resources)) {
    die(
      1,
      `${rel(TAURI_CONF)} bundle.resources must be the LIST form ["app/**/*"], not a map.\n` +
        `         the map form {"app/**": "app/"} flattens every globbed file into one directory\n` +
        `         (structure lost, name collisions) and hard-fails on an empty src-tauri/app/ —\n` +
        `         see the V1.1.20 Windows CI fix notes in log/ (session records).`,
    );
  }
  const coversApp =
    Array.isArray(resources) &&
    resources.some((p) => typeof p === "string" && p.replace(/\\/g, "/").startsWith("app/"));
  if (!coversApp) {
    die(
      1,
      `${rel(TAURI_CONF)} bundle.resources must include an "app/**/*"-style entry —\n` +
        `         src-tauri/src/main.rs boots resource_dir()/app/server.js; without the bundle\n` +
        `         entry the installed app cannot find its embedded server.`,
    );
  }
  const externalBin = conf?.bundle?.externalBin;
  if (
    !Array.isArray(externalBin) ||
    !externalBin.some((b) => typeof b === "string" && b.replace(/\\/g, "/") === "binaries/app-server")
  ) {
    die(
      1,
      `${rel(TAURI_CONF)} bundle.externalBin must include "binaries/app-server" —\n` +
        `         src-tauri/src/main.rs spawns that sidecar to run the embedded server.`,
    );
  }
  const patternIssues = resourcePatternIssues(resources);
  if (patternIssues.length > 0) {
    die(
      1,
      `${rel(TAURI_CONF)} bundle.resources has a pattern the Tauri build can never match:\n` +
        patternIssues.map((i) => `         ✗ ${i}`).join("\n") +
        `\n         (verified end-to-end against tauri-utils 2.10.4 and the glob crate: a trailing **\n` +
        `         yields DIRECTORIES ONLY, and tauri skips directories — the V1.1.24 Windows CI\n` +
        `         failure. src-tauri/build.rs preflights the same iterator before cargo can fail\n` +
        `         opaquely — see the V1.1.25 note in log/ (session records).)`,
    );
  }
  log(
    `tauri.conf.json: resources LIST form with ${resources.filter((r) => typeof r === "string").join(", ")} + app-server sidecar — OK`,
  );
}

if (CHECK) {
  log("check mode — validating build inputs (nothing is copied)");
  checkTauriConfig();
  let ok = true;
  const need = (label, p, hint) => {
    const present = fsx.exists(p);
    console.log(`  ${present ? "OK " : "MISSING"}  ${label} — ${rel(p)}`);
    if (!present) {
      ok = false;
      if (hint) console.log(`         ↳ ${hint}`);
    }
  };
  need("Next standalone server", STANDALONE, "run `bunx next build` first");
  need("Next static assets", NEXT_STATIC, "produced by `bunx next build`");
  need("public/ assets", PUBLIC_DIR, "committed in the repository");
  need("Prisma generated client", PRISMA_GEN, "run `bunx prisma generate` first");
  need("@prisma/client package", PRISMA_CLIENT, "run `bun install` first");
  need(
    "seeded database" + (process.env.DESKTOP_DB ? " (DESKTOP_DB)" : ""),
    DB_SOURCE,
    "create it: `bun run db:push && bun run db:seed`, or set DESKTOP_DB=<path>",
  );
  if (NODE_EXE) {
    need("portable node.exe (NODE_EXE)", NODE_EXE, "download Node v22.14.0 win-x64 zip");
  } else if (fsx.exists(SIDECAR)) {
    console.log(`  OK       sidecar already assembled — ${rel(SIDECAR)} (${mb((await fsx.stat(SIDECAR)).size)})`);
  } else {
    console.log(`  OPTIONAL sidecar missing — ${rel(SIDECAR)}`);
    console.log("         ↳ set NODE_EXE=<path to node.exe> to bundle it (CI downloads portable Node)");
  }
  if (fsx.exists(WEBVIEW2_DIR)) {
    console.log("  NOTE     src-tauri/webview2-fixed-runtime present — an offline installer build will embed it");
  }
  if (!ok) process.exit(1);
  {
    const patterns = readResourcePatterns();
    if (patterns) {
      if (fsx.exists(APP_DIR)) {
        const pre = await countTauriFileResources(patterns);
        if (pre.files === 0) {
          console.log(
            `  MISSING  tauri file resources — 0 files match ${patterns.join(", ")} under ${rel(CRATE_DIR)}`,
          );
          process.exit(1);
        }
        console.log(`  OK       tauri resources glob preflight — ${pre.files} file resources match ${patterns.join(", ")}`);
        if (!pre.modeled) {
          console.log("  NOTE     preflight only models '<dir>/**/*' and literal patterns — others unchecked");
        }
      } else {
        console.log("  NOTE     src-tauri/app/ not assembled yet — the file-resource count is verified after assembly");
      }
    }
  }
  log("check passed — ready to assemble (run without --check)");
  process.exit(0);
}

log("assembling desktop payload into src-tauri/");

checkTauriConfig();

if (!fsx.exists(STANDALONE)) {
  die(
    1,
    `.next/standalone/server.js not found — run \`bunx next build\` first (next.config.ts already sets output: "standalone").`,
  );
}
log(`found Next standalone server — ${rel(STANDALONE)}`);

const standaloneDir = path.dirname(STANDALONE);
await copyDir(standaloneDir, APP_DIR);

if (!fsx.exists(path.join(APP_DIR, "server.js"))) {
  die(
    1,
    `copy reported success but ${rel(path.join(APP_DIR, "server.js"))} is missing —\n` +
      `         the standalone copy did not land. Re-run and read the copy error above, or file\n` +
      `         this as a bug: fs.cp must not succeed without copying server.js.`,
  );
}

if (!fsx.exists(NEXT_STATIC)) die(1, `.next/static not found — run \`bunx next build\` first.`);
await copyDir(NEXT_STATIC, path.join(APP_DIR, ".next", "static"));
if (fsx.exists(PUBLIC_DIR)) {
  await copyDir(PUBLIC_DIR, path.join(APP_DIR, "public"));
  const bundled = path.join(APP_DIR, "public");
  for (const f of await fsx.readdir(bundled)) {
    if (f.endsWith(".zip") || f.endsWith(".sha256")) {
      await fsx.rm(path.join(bundled, f));
      log(`excluded ${f} from the desktop bundle (release artifact, not an app asset)`);
    }
  }
} else {
  log("no public/ directory found — skipping (optional)");
}

if (!fsx.exists(PRISMA_GEN)) {
  die(1, "node_modules/.prisma not found — run `bunx prisma generate` first.");
}
await copyDir(PRISMA_GEN, path.join(APP_DIR, "node_modules", ".prisma"));
await copyDir(PRISMA_CLIENT, path.join(APP_DIR, "node_modules", "@prisma", "client"));
try {
  const engines = readdirSync(fsPath(path.join(APP_DIR, "node_modules", ".prisma", "client"))).filter((f) =>
    f.startsWith("libquery_engine"),
  );
  log(`prisma query engine bundled: ${engines.join(", ") || "NONE FOUND (check prisma generate)"}`);
} catch {
  log("could not list prisma engine files (non-fatal)");
}

if (!fsx.exists(DB_SOURCE)) {
  die(
    1,
    `database not found at ${rel(DB_SOURCE)} — create it first: \`bun run db:push && bun run db:seed\`, or point DESKTOP_DB at a pristine db.`,
  );
}
await fsx.mkdir(path.join(APP_DIR, "db"));
try {
  await fsx.copyFile(DB_SOURCE, path.join(APP_DIR, "db", "custom.db"));
} catch (err) {
  die(1, `failed to copy the database ${rel(DB_SOURCE)} -> app/db/custom.db: ${err.message}`);
}
log(`copied database ${rel(DB_SOURCE)} -> app/db/custom.db (${mb((await fsx.stat(DB_SOURCE)).size)})`);

for (const f of readdirSync(fsPath(APP_DIR)).filter((f) => f === ".env" || f.startsWith(".env."))) {
  await fsx.rm(path.join(APP_DIR, f));
  log(`removed ${rel(path.join(APP_DIR, f))} (machine-local env must not ship)`);
}

await fsx.mkdir(BIN_DIR);
let sidecarOk = false;
if (NODE_EXE) {
  if (!fsx.exists(NODE_EXE)) die(1, `NODE_EXE is set but ${rel(NODE_EXE)} does not exist.`);
  try {
    await fsx.copyFile(NODE_EXE, SIDECAR);
  } catch (err) {
    die(1, `failed to copy the sidecar ${rel(NODE_EXE)} -> ${rel(SIDECAR)}: ${err.message}`);
  }
  log(`copied ${rel(NODE_EXE)} -> ${rel(SIDECAR)} (${mb((await fsx.stat(SIDECAR)).size)})`);
  sidecarOk = true;
} else if (fsx.exists(SIDECAR)) {
  log(`sidecar already present — keeping ${rel(SIDECAR)} (${mb((await fsx.stat(SIDECAR)).size)})`);
  sidecarOk = true;
} else {
  log(`no sidecar binary yet (${rel(SIDECAR)}).`);
  log("  To bundle it locally: download https://nodejs.org/dist/v22.14.0/node-v22.14.0-win-x64.zip");
  log("  and re-run with NODE_EXE=<extracted>/node-v22.14.0-win-x64/node.exe");
  log("  (GitHub Actions does this automatically — see .github/workflows/build-windows.yml)");
  log("  NOTE: `tauri build` WILL fail without the sidecar (bundle.externalBin).");
}

if (WEBVIEW2_SRC) {
  if (!fsx.exists(WEBVIEW2_SRC)) {
    die(1, `--webview2 directory not found: ${rel(WEBVIEW2_SRC)} — download the fixed-version runtime cab and extract it first`);
  }
  await copyDir(WEBVIEW2_SRC, WEBVIEW2_DIR);
  const webview2Count = await countFilesRecursively(WEBVIEW2_DIR);
  log(`copied WebView2 fixed runtime ${rel(WEBVIEW2_SRC)} -> ${rel(WEBVIEW2_DIR)} (${webview2Count} files)`);
}

log("verifying the assembled payload");
let payloadOk = true;
const verify = (label, p, hint) => {
  const present = fsx.exists(p);
  console.log(`  ${present ? "OK " : "MISSING"}  ${label} — ${rel(p)}`);
  if (!present) {
    payloadOk = false;
    if (hint) console.log(`         ↳ ${hint}`);
  }
  return present;
};
verify("server bundle", path.join(APP_DIR, "server.js"), "the standalone copy failed — see the copy errors above");
verify("package manifest", path.join(APP_DIR, "package.json"), "standalone builds always carry one; the copy is incomplete");
const staticOk = verify("static assets dir", path.join(APP_DIR, ".next", "static"), "step 3 did not land");
if (staticOk) {
  const staticEntries = await fsx.readdir(path.join(APP_DIR, ".next", "static"));
  if (staticEntries.length === 0) {
    payloadOk = false;
    console.log(`  EMPTY    static assets dir has no entries — ${rel(path.join(APP_DIR, ".next", "static"))}`);
  }
}
verify("prisma client", path.join(APP_DIR, "node_modules", ".prisma", "client"), "step 4 did not land");
verify("bundled database", path.join(APP_DIR, "db", "custom.db"), "step 5 did not land");
if (sidecarOk) {
  verify("sidecar binary", SIDECAR, "step 7 did not land");
} else {
  console.log(`  WARN     sidecar binary missing — ${rel(SIDECAR)} (local build; \`tauri build\` needs it)`);
}
const payloadSize = await dirSize(APP_DIR);
if (payloadSize < 1024 * 1024) {
  payloadOk = false;
  console.log(`  EMPTY    payload is only ${mb(payloadSize)} — a working standalone server is > 1 MB`);
}
{
  const patterns = readResourcePatterns();
  if (patterns) {
    const pre = await countTauriFileResources(patterns);
    if (pre.files === 0) {
      payloadOk = false;
      console.log(
        `  MISSING  tauri file resources — 0 files match ${patterns.join(", ")} under ${rel(CRATE_DIR)}`,
      );
    } else {
      console.log(`  OK       tauri resources glob preflight — ${pre.files} file resources match ${patterns.join(", ")}`);
    }
    if (!pre.modeled) {
      console.log("  NOTE     preflight only models '<dir>/**/*' and literal patterns — others unchecked");
    }
  }
}
if (!payloadOk) {
  die(
    1,
    `payload verification FAILED — fix the MISSING/EMPTY entries above and re-run.\n` +
      `         do NOT run \`tauri build\` with an incomplete src-tauri/app/ — the Tauri\n` +
      `         bundler only reports "glob pattern … path not found or didn't match any files"\n` +
      `         at that point.`,
  );
}

const top = (await fsx.readdir(APP_DIR, { withFileTypes: true }))
  .filter((e) => e.isDirectory())
  .map((e) => e.name)
  .sort();
log(`app payload top-level dirs: ${top.join(", ")}`);
log(`done. app payload: ${mb(payloadSize)} at ${rel(APP_DIR)}`);
console.log(`[assemble] produced:`);
console.log(`[assemble]   ${rel(APP_DIR)}${path.sep}                       (verified payload)`);
console.log(`[assemble]   ${rel(SIDECAR)}  (${sidecarOk ? "sidecar, ready" : "MISSING — see warning"})`);
console.log(
  `[assemble]   src-tauri${path.sep}target${path.sep}${TARGET}${path.sep}release${path.sep}bundle${path.sep}nsis${path.sep}`,
  `(produced by the next step — tauri scopes a --target build under target/<triple>/;`,
);
console.log(
  `              a build WITHOUT --target lands in src-tauri${path.sep}target${path.sep}release${path.sep}bundle${path.sep}nsis instead)`,
);
log(`next: bunx tauri build --target ${TARGET} --bundles nsis`);
