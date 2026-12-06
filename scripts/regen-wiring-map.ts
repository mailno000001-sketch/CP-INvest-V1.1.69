import fs from "node:fs";
import path from "node:path";

const CHECK = process.argv.includes("--check");
const ROOT = path.resolve(import.meta.dir, "..");
const MAP_PATH = path.join(ROOT, "WIRING-MAP.md");

const read = (rel: string): string =>
  fs.readFileSync(path.join(ROOT, rel), "utf8");

const exists = (rel: string): boolean =>
  fs.existsSync(path.join(ROOT, rel));

function walk(dir: string, suffix: string, out: string[] = []): string[] {
  for (const name of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, name.name);
    if (name.isDirectory()) walk(p, suffix, out);
    else if (name.name.endsWith(suffix)) out.push(p);
  }
  return out;
}

const toPosix = (p: string): string => p.split(path.sep).join("/");

const unescape = (s: string): string =>
  s.replace(/\\"/g, '"').replace(/\\\\/g, "\\").replace(/\\n/g, "\n");

interface EngineEntry {
  id: string;
  name: string;
  category: string;
}

function scanEngines(): { version: string; engines: EngineEntry[] } {
  const src = read("src/lib/engine/registry.ts");
  const version = /export const ENGINE_REGISTRY_VERSION = "([^"]+)"/.exec(src)?.[1] ?? "unknown";
  const start = src.indexOf("export const ENGINES");
  const end = src.indexOf("export function getEngine", start);
  if (start < 0 || end < 0) throw new Error("ENGINES array not found in src/lib/engine/registry.ts");
  const block = src.slice(start, end);
  const re = /\{\s*\n\s*id: "((?:[^"\\]|\\.)+)",\s*\n\s*name: "((?:[^"\\]|\\.)+)",\s*\n\s*category: "([^"]+)",/g;
  const engines: EngineEntry[] = [];
  for (const m of block.matchAll(re)) {
    engines.push({ id: m[1], name: unescape(m[2]), category: m[3] });
  }

  const idLines = block.match(/^\s{4}id: "/gm)?.length ?? 0;
  if (engines.length !== idLines) {
    throw new Error(
      `engine parse mismatch: ${engines.length} structured entries vs ${idLines} id lines — repair the parser before trusting the map`
    );
  }
  return { version, engines };
}

function scanModels(): string[] {
  const src = read("prisma/schema.prisma");
  const out: string[] = [];
  for (const m of src.matchAll(/^model (\w+) \{/gm)) out.push(m[1]);
  return out;
}

interface SourceEntry {
  id: string;
  name: string;
  category: string;
  integration: string;
}

function scanSources(): SourceEntry[] {
  const src = read("src/lib/market-data/data-source-directory.ts");
  const start = src.indexOf("export const DATA_SOURCE_DIRECTORY");
  if (start < 0) throw new Error("DATA_SOURCE_DIRECTORY not found");
  const block = src.slice(start);
  const anchors = [...block.matchAll(/^\s+id: "([^"]+)",$/gm)].map((m) => ({ id: m[1], at: m.index ?? 0 }));
  const out: SourceEntry[] = [];
  for (let i = 0; i < anchors.length; i++) {
    const from = anchors[i].at;
    const to = i + 1 < anchors.length ? anchors[i + 1].at : block.length;
    const region = block.slice(from, to);
    const name = /name: "((?:[^"\\]|\\.)+)",/.exec(region)?.[1] ?? "?";
    const category = /category:\s*(?:\|\s*)?"([^"]+)"/.exec(region)?.[1] ?? "?";
    const integration = /integration: "([^"]+)"/.exec(region)?.[1] ?? "?";
    out.push({ id: anchors[i].id, name: unescape(name), category, integration });
  }
  return out;
}

type Tier = "DIRECT" | "URL-ONLY" | "NONE";

interface RouteEntry {
  path: string;
  methods: string[];
  libDeps: string[];
  tier: Tier;
}

function scanRoutes(testCorpus: Map<string, string>): RouteEntry[] {
  const files = walk(path.join(ROOT, "src/app/api"), "route.ts");
  const out: RouteEntry[] = [];
  for (const f of files) {
    const rel = toPosix(path.relative(path.join(ROOT, "src/app/api"), f));
    const p = rel.slice(0, -"/route.ts".length);
    const src = fs.readFileSync(f, "utf8");
    const methods = new Set<string>();
    for (const m of src.matchAll(/export (?:async )?function (GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)/g)) {
      methods.add(m[1]);
    }
    const deps = new Set<string>();
    for (const m of src.matchAll(/from "@\/lib\/([^"]+)"/g)) deps.add(m[1]);

    const modNeedle = `src/app/api/${p}/route`;
    const urlNeedle = `/api/${p}`;
    let tier: Tier = "NONE";
    for (const c of testCorpus.values()) {
      if (c.includes(modNeedle)) {
        tier = "DIRECT";
        break;
      }
      if (tier === "NONE") {
        let idx = c.indexOf(urlNeedle);
        while (idx !== -1) {
          const after = c[idx + urlNeedle.length];
          if (after === undefined || "/?&\"'`\\ \n\t)".includes(after)) {
            tier = "URL-ONLY";
            break;
          }
          idx = c.indexOf(urlNeedle, idx + 1);
        }
      }
    }
    out.push({
      path: p,
      methods: [...methods].sort(),
      libDeps: [...deps].sort(),
      tier,
    });
  }
  out.sort((a, b) => a.path.localeCompare(b.path));
  return out;
}

function scanOrphanLibs(): string[] {
  const allFiles = new Set<string>([
    ...walk(path.join(ROOT, "src"), ".ts"),
    ...walk(path.join(ROOT, "src"), ".tsx"),
  ]);
  const importRe = /(?:from\s+|import\s*\(\s*|require\s*\(\s*)["']([^"']+)["']/g;
  const adj = new Map<string, Set<string>>();
  for (const f of allFiles) {
    const src = fs.readFileSync(f, "utf8");
    const deps = new Set<string>();
    for (const m of src.matchAll(importRe)) {
      const spec = m[1];
      if (spec.startsWith("bun:") || spec.startsWith("node:")) continue;
      const base = spec.startsWith("@/")
        ? path.normalize(path.join(ROOT, "src", spec.slice(2)))
        : path.normalize(path.join(path.dirname(f), spec));
      for (const cand of [base, `${base}.ts`, `${base}.tsx`, path.join(base, "index.ts")]) {
        if (allFiles.has(cand)) deps.add(cand);
      }
    }
    adj.set(f, deps);
  }

  const roots = [...allFiles].filter(
    (f) =>
      f.startsWith(path.join(ROOT, "src/app")) ||
      f.startsWith(path.join(ROOT, "src/components")) ||
      f === path.join(ROOT, "src/instrumentation.ts")
  );
  const seen = new Set<string>(roots);
  const queue = [...roots];
  while (queue.length) {
    const f = queue.shift() as string;
    for (const d of adj.get(f) ?? []) {
      if (!seen.has(d)) {
        seen.add(d);
        queue.push(d);
      }
    }
  }
  const libRoot = path.join(ROOT, "src/lib");
  return walk(libRoot, ".ts")
    .filter((f) => !seen.has(f))
    .map((f) => toPosix(path.relative(ROOT, f)))
    .sort();
}

function scanTestCorpus(): Map<string, string> {
  const corpus = new Map<string, string>();
  for (const f of walk(path.join(ROOT, "tests"), ".test.ts")) {
    corpus.set(toPosix(path.relative(ROOT, f)), fs.readFileSync(f, "utf8"));
  }
  return corpus;
}

const BLOCKS = [
  "SUMMARY",
  "ROUTES",
  "UNTESTED-ROUTES",
  "ORPHAN-LIBS",
  "PRISMA-MODELS",
  "DATA-SOURCES",
] as const;
type BlockName = (typeof BLOCKS)[number];

const today = (): string => new Date().toISOString().slice(0, 10);

function renderSummary(
  engines: EngineEntry[],
  version: string,
  models: string[],
  routes: RouteEntry[],
  sources: SourceEntry[],
  orphans: string[],
  testCounts: { engine: number; api: number; lib: number }
): string {
  const byCat = new Map<string, number>();
  for (const e of engines) byCat.set(e.category, (byCat.get(e.category) ?? 0) + 1);
  const census = [...byCat.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  const direct = routes.filter((r) => r.tier === "DIRECT").length;
  const urlOnly = routes.filter((r) => r.tier === "URL-ONLY").length;
  const none = routes.filter((r) => r.tier === "NONE").length;
  const lines: string[] = [];
  lines.push("| Surface | Count | Source of truth (statically scanned) |");
  lines.push("|---|---|---|");
  lines.push(`| Engine registry entries | ${engines.length} | \`src/lib/engine/registry.ts\` (ENGINE_REGISTRY_VERSION \`${version}\`) |`);
  lines.push(`| Database models (Prisma) | ${models.length} | \`prisma/schema.prisma\` |`);
  lines.push(`| API routes | ${routes.length} | \`src/app/api/**/route.ts\` |`);
  lines.push(`| Data source directory entries | ${sources.length} | \`src/lib/market-data/data-source-directory.ts\` |`);
  lines.push(
    `| Test files | ${testCounts.engine} engine + ${testCounts.api} api + ${testCounts.lib} lib = ${testCounts.engine + testCounts.api + testCounts.lib} | \`tests/**\` |`
  );
  lines.push("");
  lines.push(`**Engine census by category:** ${census.map(([c, n]) => `${c} ${n}`).join(" · ")}`);
  lines.push("");
  lines.push(
    `**Route test tiers:** DIRECT ${direct} (the handler module runs inside a test) · URL-ONLY ${urlOnly} (the \`/api/<path>\` URL is referenced but the handler never runs) · NONE ${none} (§3 — the wiring backlog).`
  );
  lines.push("");
  lines.push(`**Product-orphan lib files:** ${orphans.length} (§4 — no import chain reaches them from \`src/app\` or \`src/components\`).`);
  lines.push("");
  lines.push(`*Regenerated ${today()} by \`bun scripts/regen-wiring-map.ts\` (AGENTS.md R26 — same-task regeneration).*`);
  return lines.join("\n");
}

function renderRoutes(routes: RouteEntry[]): string {
  const lines: string[] = [];
  lines.push("| Route | Methods | Direct `@/lib` imports | Test tier |");
  lines.push("|---|---|---|---|");
  for (const r of routes) {
    const deps = r.libDeps.length ? r.libDeps.map((d) => `\`${d}\``).join(", ") : "—";
    lines.push(`| \`/api/${r.path}\` | ${r.methods.length ? r.methods.join(", ") : "—"} | ${deps} (${r.libDeps.length}) | ${r.tier} |`);
  }
  lines.push("");
  lines.push(
    `*${routes.length} routes total · sorted by path · the import column lists every \`@/lib/*\` specifier appearing in the route file (relative imports into \`src/lib\` are not used by routes — the alias is the house convention).*`
  );
  return lines.join("\n");
}

function renderUntested(routes: RouteEntry[]): string {
  const none = routes.filter((r) => r.tier === "NONE");
  const lines: string[] = [];
  if (none.length === 0) {
    lines.push("*None — every route is at least URL-referenced by a test.*");
    return lines.join("\n");
  }
  lines.push(
    `The wiring backlog (AGENTS.md R26): ${none.length} routes have NO test reference at all — neither the handler module nor the \`/api/<path>\` URL string appears in any test file. Each row: methods · direct lib deps.`
  );
  lines.push("");
  for (const r of none) {
    const deps = r.libDeps.length ? r.libDeps.join(", ") : "no direct lib imports";
    lines.push(`- \`/api/${r.path}\` — ${r.methods.length ? r.methods.join(", ") : "no exported handlers"} · ${r.libDeps.length} lib dep(s): ${deps}`);
  }
  lines.push("");
  lines.push(
    "*This list is regenerated from the tree on every scan — closing a gap (writing the test) removes the row automatically. It is the official backlog, not a shame list: many of these are thin read-only views whose engines and services carry their own lib-group tests.*"
  );
  return lines.join("\n");
}

function renderOrphans(orphans: string[]): string {
  const lines: string[] = [];
  if (orphans.length === 0) {
    lines.push("*None — every lib file is reachable from product code.*");
    return lines.join("\n");
  }
  lines.push(
    `${orphans.length} files under \`src/lib\` are NOT transitively reachable from any product root (\`src/app/**\`, \`src/components/**\`). Tests may still import them (the reference doctrine — built + tested, kept on disk); what they lack is a PRODUCT consumer. This is the v1.0.80 retirement doctrine's measuring stick: an engine with zero product consumers is a candidate for retirement from the registry; a helper with zero product consumers is dead weight or a waiting wiring task.`
  );
  lines.push("");
  for (const o of orphans) lines.push(`- \`${o}\``);
  return lines.join("\n");
}

function renderModels(models: string[]): string {
  const lines: string[] = [];
  const sorted = [...models].sort((a, b) => a.localeCompare(b));
  lines.push(
    `${models.length} models in \`prisma/schema.prisma\` (alphabetical, \` · \` separated — the persistence surface every engine writes through):`
  );
  lines.push("");
  const perLine = 5;
  for (let i = 0; i < sorted.length; i += perLine) {
    lines.push(sorted.slice(i, i + perLine).map((m) => `\`${m}\``).join(" · "));
  }
  return lines.join("\n");
}

function renderSources(sources: SourceEntry[]): string {
  const lines: string[] = [];
  lines.push("| # | id | Source | Category | Integration |");
  lines.push("|---|---|---|---|---|");
  sources.forEach((s, i) => {
    lines.push(`| ${i + 1} | \`${s.id}\` | ${s.name} | ${s.category} | ${s.integration} |`);
  });
  lines.push("");
  const byIntegration = new Map<string, number>();
  for (const s of sources) byIntegration.set(s.integration, (byIntegration.get(s.integration) ?? 0) + 1);
  const tally = [...byIntegration.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  lines.push(
    `*${sources.length} entries · integration tally: ${tally.map(([k, n]) => `${k} ${n}`).join(" · ")} · LIVE-FETCH = a fetcher exists in \`src/lib/market-data\` · SEARCH-ANGLE = the AI web-search angle queries it · AI-SOURCED = facts arrive through AI research passes · DOCUMENTED = known, not yet wired.*`
  );
  return lines.join("\n");
}

const SKELETON = `# WIRING-MAP.md — The CP INvest App Wiring Archive

> **MAINTENANCE LAW — AGENTS.md R26.** This file is the single source of truth
> for how the app's surfaces, routes, engines, models, data sources and tests are
> wired together. Six generated blocks (§1–§6) are rebuilt by pure static analysis
> of the tree — they are never hand-edited. Handwritten prose lives only between
> the blocks. Every wiring task follows the loop: read the map first, change the
> code, regenerate the map in the same task (\`bun scripts/regen-wiring-map.ts\`),
> pass the \`--check\` gate, and commit map + code in the same unit.

This archive exists because of the 2026-11-09 lesson: two container rebuilds in
one day rolled the repository back past an entire session's wiring documentation,
and the only recovery was "regenerate it — it was pure static analysis anyway."
That regeneration is now automated, committed, and gated. The map answers, at a
glance: which routes exist and what they import; which routes have never seen a
test; which lib files no product code can reach; how many engines, models,
sources and test files the tree carries; and where each of those truths is
scanned from.

## How to read this map

- **Generated blocks** are delimited by \`<!-- GEN:NAME ... -->\` … \`<!-- /GEN:NAME -->\`
  markers. Everything inside is machine-written on every regeneration; everything
  outside is human territory the script never touches.
- **Route test tiers** (§1/§2): **DIRECT** — a test file imports the route's
  handler module, so the App-Router contract \`(Request) → Response\` actually
  executes under test. **URL-ONLY** — a test references the \`/api/<path>\` URL
  string (mock target, fetch stub, or comment) but the handler never runs.
  **NONE** — no test mentions the route at all (§3).
- **Product-orphan** (§4) means no import chain from \`src/app/**\` or
  \`src/components/**\` reaches the file — the v1.0.80 "zero product consumers"
  doctrine, measured by transitive reachability, not by grep luck.
- All counts are regenerated from the tree at scan time; the date stamp in §1
  records the last regeneration. A stale stamp alone is not drift (the \`--check\`
  gate normalizes it) — a differing block is.

## §1 Summary

<!-- GEN:SUMMARY -->
<!-- /GEN:SUMMARY -->

## §2 Route wiring — every API route, its imports, its test tier

<!-- GEN:ROUTES -->
<!-- /GEN:ROUTES -->

## §3 Untested routes — the wiring backlog

<!-- GEN:UNTESTED-ROUTES -->
<!-- /GEN:UNTESTED-ROUTES -->

## §4 Product-orphan library files

<!-- GEN:ORPHAN-LIBS -->
<!-- /GEN:ORPHAN-LIBS -->

## §5 Database models (Prisma)

<!-- GEN:PRISMA-MODELS -->
<!-- /GEN:PRISMA-MODELS -->

## §6 Data source directory

<!-- GEN:DATA-SOURCES -->
<!-- /GEN:DATA-SOURCES -->

## §7 How the test suite maps to the tree

The suite runs as three groups (PROJECT-STRUCTURE.md §17): \`tests/engine/\` pins every
engine's math against hand-derived known answers; \`tests/api/\` invokes route
handlers directly as functions with the dependency layer module-mocked;
\`tests/lib/\` covers the services and market-data lanes. The counts per group
live in §1. Thirteen lib fixtures skip under the \`SANDBOX_NO_NET\` guard (live
network from the datacenter is rate-limited; they are green on the owner's
machine). In this container's bun 1.3.14 the lib group sometimes needs chunked
execution — a runtime instability, not a test failure; the figures are the
summed green walk.

## §8 How to regenerate

- **Rebuild the blocks:** \`bun scripts/regen-wiring-map.ts\` (from the project
  root). Rewrites only the six generated blocks; the date stamp in §1 refreshes.
  If the file is missing entirely, the full document is recreated from the
  skeleton embedded in the script — the container-rebuild failure mode costs
  one command, not a session.
- **Drift gate:** \`bun scripts/regen-wiring-map.ts --check\` writes nothing.
  Exit 0 = every block matches a fresh scan (date stamps normalized). Exit 1 =
  the file is missing, a marker was removed, or blocks differ — the drifted
  block names are printed. This gate belongs in every wiring task's post-flight
  (AGENTS.md R26) and in the release-zip verification pass.
- **Marker law:** never delete or rename a \`GEN:\` marker. The script errors
  honestly if one is missing instead of guessing where content belongs.

## §9 The maintenance law — AGENTS.md R26, restated

1. **Start from the map.** Any task that adds, removes, or rewires a route,
   engine, model, source, or test reads this map first.
2. **Regenerate in the same task.** The wiring change and the map regeneration
   land together — a map that lags its code is a map lying to its reader.
3. **The \`--check\` gate is part of the post-flight.** A drifted map fails the
   task's verification exactly like a failing test would.
4. **The gap lists are the backlog.** §3 (untested routes) and §4
   (product-orphan libs) are the official, machine-measured backlog — closing a
   gap removes the row on the next scan.
5. **Code wins conflicts.** If the map and the code disagree, the code is the
   truth; the map is repaired by regeneration, never by trusting stale blocks.
6. **Same-unit commit.** Map changes ride the same git commit as the wiring
   change they describe — uncommitted documentation is work the sandbox can eat.
`;

function buildBlocks(): Record<BlockName, string> {
  const { version, engines } = scanEngines();
  const models = scanModels();
  const sources = scanSources();
  const corpus = scanTestCorpus();
  const routes = scanRoutes(corpus);
  const orphans = scanOrphanLibs();
  const testCounts = {
    engine: walk(path.join(ROOT, "tests/engine"), ".test.ts").length,
    api: walk(path.join(ROOT, "tests/api"), ".test.ts").length,
    lib: walk(path.join(ROOT, "tests/lib"), ".test.ts").length,
  };
  return {
    SUMMARY: renderSummary(engines, version, models, routes, sources, orphans, testCounts),
    ROUTES: renderRoutes(routes),
    "UNTESTED-ROUTES": renderUntested(routes),
    "ORPHAN-LIBS": renderOrphans(orphans),
    "PRISMA-MODELS": renderModels(models),
    "DATA-SOURCES": renderSources(sources),
  };
}

const markerRe = (name: string): RegExp =>
  new RegExp(`(<!-- GEN:${name}[^>]*-->\\n)([\\s\\S]*?)(<!-- /GEN:${name} -->)`);

const noStamp = (s: string): string =>
  s.replace(/\*Regenerated \d{4}-\d{2}-\d{2} by/g, "*Regenerated <date> by");

function replaceBlock(doc: string, name: string, content: string): string {
  const re = markerRe(name);
  if (!re.test(doc)) {
    throw new Error(`GEN:${name} marker missing from WIRING-MAP.md — never delete a GEN marker (repair by hand or re-create from the skeleton)`);
  }
  return doc.replace(re, (_m, open: string, _body: string, close: string) => `${open}${content}\n${close}`);
}

function extractBlock(doc: string, name: string): string | null {
  const m = markerRe(name).exec(doc);
  return m ? m[2] : null;
}

function main(): void {
  const blocks = buildBlocks();
  const missing = !exists("WIRING-MAP.md");

  if (missing) {
    if (CHECK) {
      console.error("WIRING-MAP.md --check: MISSING — regenerate with: bun scripts/regen-wiring-map.ts");
      process.exit(1);
    }
    let doc = SKELETON;
    for (const name of BLOCKS) doc = replaceBlock(doc, name, blocks[name]);
    fs.writeFileSync(MAP_PATH, doc, "utf8");
    console.log(`WIRING-MAP.md: created from skeleton + fresh scan (${BLOCKS.length} blocks)`);
    return;
  }

  const original = fs.readFileSync(MAP_PATH, "utf8");

  if (CHECK) {
    const drifted: string[] = [];
    for (const name of BLOCKS) {
      const current = extractBlock(original, name);
      if (current === null) {
        drifted.push(`${name} (marker missing)`);
        continue;
      }
      if (noStamp(current.trimEnd()) !== noStamp(blocks[name].trimEnd())) drifted.push(name);
    }
    if (drifted.length) {
      console.error(`WIRING-MAP.md --check: DRIFT — block(s) out of date: ${drifted.join(", ")}`);
      console.error("Regenerate with: bun scripts/regen-wiring-map.ts");
      process.exit(1);
    }
    console.log(`WIRING-MAP.md --check: IN SYNC (${BLOCKS.length} blocks, date stamp normalized, prose untouched)`);
    return;
  }

  let doc = original;
  for (const name of BLOCKS) doc = replaceBlock(doc, name, blocks[name]);
  if (doc === original) {
    console.log("WIRING-MAP.md: already in sync — no write");
    return;
  }
  fs.writeFileSync(MAP_PATH, doc, "utf8");
  console.log(`WIRING-MAP.md: regenerated (${BLOCKS.length} blocks rewritten, prose preserved)`);
}

main();
