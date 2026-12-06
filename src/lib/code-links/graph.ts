import type {
  DuplicateCluster,
  LinkDatabase,
  LinkFileDetail,
  LinkFileRow,
  LinkFunction,
  LinkImportEdge,
  LinkSearchResult,
  LinkStats,
  LinkSymbol,
  LinkSymbolDetail,
  LinkSymbolRow,
  OrphanRow,
  TestStatus,
  UncoveredRow,
} from "./types";
import { FRAMEWORK_EXPORTS, type RawFile, type RawFunction } from "./scanner";

const MAX_IMPORTERS_SHOWN = 30;
const MAX_DUPLICATE_CLUSTERS = 120;
const NEAR_SIMILARITY_THRESHOLD = 0.85;
const NEAR_SIGNATURE_SIZE = 8;
const NEAR_SHARED_SIGNATURE_TOKENS = 3;

export interface CodeLinksGraph {
  db: LinkDatabase;
  rawByPath: Map<string, RawFile>;
  resolvedImports: Map<string, LinkImportEdge[]>;
  fwd: Map<string, Set<string>>;
  rev: Map<string, Set<string>>;

  usage: Map<string, Map<string, Set<string>>>;
  exportIndex: Map<string, LinkSymbol[]>;
  transitiveDependents: Map<string, number>;
  coveredSet: Set<string>;
  directSet: Set<string>;
}

function resolveModule(spec: string, importerPath: string): { resolved: string | null; external: string | null } {
  if (!spec.startsWith(".") && !spec.startsWith("@/")) {

    const external = spec.startsWith("@") ? spec.split("/").slice(0, 2).join("/") : spec.split("/")[0];
    return { resolved: null, external };
  }
  let base: string;
  if (spec.startsWith("@/")) base = `src/${spec.slice(2)}`;
  else {
    const dir = importerPath.includes("/") ? importerPath.slice(0, importerPath.lastIndexOf("/")) : "";
    base = dir ? `${dir}/${spec}` : spec;
  }

  const parts = base.split("/");
  const stack: string[] = [];
  for (const p of parts) {
    if (p === "." || p === "") continue;
    if (p === "..") stack.pop();
    else stack.push(p);
  }
  base = stack.join("/");
  return { resolved: base, external: null };
}

interface DupUnit extends RawFunction {
  file: string;
}

function multisetJaccard(a: string[], b: string[]): number {

  let inter = 0;
  let i = 0;
  let j = 0;
  while (i < a.length && j < b.length) {
    const cmp = a[i] < b[j] ? -1 : a[i] > b[j] ? 1 : 0;
    if (cmp === 0) {
      inter++;
      i++;
      j++;
    } else if (cmp < 0) i++;
    else j++;
  }
  const union = a.length + b.length - inter;
  return union === 0 ? 0 : inter / union;
}

function findDuplicateClusters(units: DupUnit[]): { clusters: DuplicateCluster[]; totalExact: number; totalNear: number; duplicatedUnitCount: number; totalClusters: number } {

  const byHash = new Map<string, DupUnit[]>();
  for (const u of units) {
    const list = byHash.get(u.bodyHash);
    if (list) list.push(u);
    else byHash.set(u.bodyHash, [u]);
  }
  const exactGroups = [...byHash.values()].filter((g) => g.length >= 2);
  const exactReported = new Set(exactGroups.flat().map((u) => `${u.file}::${u.line}::${u.name}`));

  const nearUnits = units.filter((u) => !exactReported.has(`${u.file}::${u.line}::${u.name}`));
  const df = new Map<string, number>();
  for (const u of nearUnits) {
    for (const t of new Set(u.tokens)) df.set(t, (df.get(t) ?? 0) + 1);
  }
  const sigs = nearUnits.map((u) => {
    const uniq = [...new Set(u.tokens)];
    uniq.sort((a, b) => (df.get(a)! - df.get(b)!) || (a < b ? -1 : a > b ? 1 : 0));
    return uniq.slice(0, NEAR_SIGNATURE_SIZE);
  });
  const sigIndex = new Map<string, number[]>();
  sigs.forEach((sig, i) => {
    for (const t of sig) {
      const list = sigIndex.get(t);
      if (list) list.push(i);
      else sigIndex.set(t, [i]);
    }
  });

  const pairShares = new Map<number, number>();
  sigs.forEach((sig, i) => {
    for (const t of sig) {
      for (const j of sigIndex.get(t) ?? []) {
        if (j <= i) continue;
        const key = i * nearUnits.length + j;
        pairShares.set(key, (pairShares.get(key) ?? 0) + 1);
      }
    }
  });

  const parent = nearUnits.map((_, i) => i);
  const find = (x: number): number => (parent[x] === x ? x : (parent[x] = find(parent[x])));
  const sortedTokensCache = nearUnits.map((u) => [...u.tokens].sort());
  for (const [key, shares] of pairShares) {
    if (shares < NEAR_SHARED_SIGNATURE_TOKENS) continue;
    const i = Math.floor(key / nearUnits.length);
    const j = key % nearUnits.length;
    const a = nearUnits[i];
    const b = nearUnits[j];
    const ratio = a.tokenCount / b.tokenCount;
    if (ratio < 0.7 || ratio > 1 / 0.7) continue;
    const sim = multisetJaccard(sortedTokensCache[i], sortedTokensCache[j]);
    if (sim < NEAR_SIMILARITY_THRESHOLD) continue;
    parent[find(i)] = find(j);
  }
  const nearGroups = new Map<number, number[]>();
  nearUnits.forEach((_, i) => {
    const root = find(i);
    const list = nearGroups.get(root);
    if (list) list.push(i);
    else nearGroups.set(root, [i]);
  });

  const clusters: DuplicateCluster[] = [];
  const toCluster = (group: DupUnit[], match: "exact" | "near", similarity: number): DuplicateCluster => {
    const copies = group
      .map((u) => ({ file: u.file, name: u.name, line: u.line }))
      .sort((a, b) => (a.file < b.file ? -1 : a.file > b.file ? 1 : a.line - b.line));
    const preview = group[0].normalized.slice(0, 200);
    return {
      id: "",
      match,
      similarity: Math.round(similarity * 100) / 100,
      locPerCopy: group[0].loc,
      tokens: group[0].tokenCount,
      copies,
      crossFile: new Set(group.map((u) => u.file)).size > 1,
      preview: preview.length < group[0].normalized.length ? `${preview}…` : preview,
    };
  };

  for (const g of exactGroups) clusters.push(toCluster(g, "exact", 1));
  for (const idxs of nearGroups.values()) {
    if (idxs.length < 2) continue;

    let minSim = 1;
    for (let x = 0; x < idxs.length; x++) {
      for (let y = x + 1; y < idxs.length; y++) {
        minSim = Math.min(minSim, multisetJaccard(sortedTokensCache[idxs[x]], sortedTokensCache[idxs[y]]));
      }
    }
    const group = idxs.map((i) => nearUnits[i]);
    clusters.push(toCluster(group, "near", minSim));
  }

  clusters.sort((a, b) => {
    if (a.match !== b.match) return a.match === "exact" ? -1 : 1;
    if (b.copies.length !== a.copies.length) return b.copies.length - a.copies.length;
    return b.locPerCopy - a.locPerCopy || a.copies[0].file.localeCompare(b.copies[0].file);
  });
  const total = clusters.length;
  const shown = clusters.slice(0, MAX_DUPLICATE_CLUSTERS).map((c, i) => ({ ...c, id: `${c.match}-${i + 1}` }));
  return {
    clusters: shown,
    totalExact: clusters.filter((c) => c.match === "exact").length,
    totalNear: clusters.filter((c) => c.match === "near").length,
    duplicatedUnitCount: clusters.reduce((n, c) => n + c.copies.length, 0),
    totalClusters: total,
  };
}

export function buildLinkGraph(rawFiles: RawFile[]): CodeLinksGraph {
  const rawByPath = new Map(rawFiles.map((r) => [r.path, r]));

  const resolvedImports = new Map<string, LinkImportEdge[]>();
  const fwd = new Map<string, Set<string>>();
  const rev = new Map<string, Set<string>>();
  const externalPackages = new Set<string>();
  const unresolved: Array<{ from: string; spec: string }> = [];
  const dynamicTargets = new Set<string>();
  const usage = new Map<string, Map<string, Set<string>>>();

  for (const raw of rawFiles) {
    const edges: LinkImportEdge[] = [];
    for (const imp of raw.imports) {
      const { resolved, external } = resolveModule(imp.specifier, raw.path);
      let finalResolved: string | null = null;
      if (resolved && !external) {

        const baseNoJs = /\.(js|mjs|cjs)$/.test(resolved) ? resolved.replace(/\.(js|mjs|cjs)$/, "") : resolved;
        const candidates = [
          resolved,
          `${baseNoJs}.ts`, `${baseNoJs}.tsx`,
          `${resolved}.ts`, `${resolved}.tsx`, `${resolved}.js`, `${resolved}.jsx`, `${resolved}.mjs`, `${resolved}.cjs`,
          `${resolved}/index.ts`, `${resolved}/index.tsx`, `${resolved}/index.js`,
        ];
        finalResolved = candidates.find((c) => rawByPath.has(c)) ?? null;
      }
      if (external) externalPackages.add(external);
      if (imp.namespace && finalResolved) dynamicTargets.add(finalResolved);
      const edge: LinkImportEdge = {
        specifier: imp.specifier,
        resolved: finalResolved,
        external,
        symbols: imp.symbols,
        namespace: imp.namespace,
        typeOnly: imp.typeOnly,
        line: imp.line,
      };
      edges.push(edge);
      if (finalResolved) {
        let fromSet = fwd.get(raw.path);
        if (!fromSet) fwd.set(raw.path, (fromSet = new Set()));
        fromSet.add(finalResolved);
        let revSet = rev.get(finalResolved);
        if (!revSet) rev.set(finalResolved, (revSet = new Set()));
        revSet.add(raw.path);
        for (const sym of imp.symbols) {
          if (!sym || sym === "default") continue;
          let byHome = usage.get(sym);
          if (!byHome) usage.set(sym, (byHome = new Map()));
          let importers = byHome.get(finalResolved);
          if (!importers) byHome.set(finalResolved, (importers = new Set()));
          importers.add(raw.path);
        }
      } else if (!external) {
        unresolved.push({ from: raw.path, spec: imp.specifier });
      }
    }
    resolvedImports.set(raw.path, edges);
  }

  const exportIndex = new Map<string, LinkSymbol[]>();
  for (const raw of rawFiles) {
    for (const ex of raw.exports) {
      const defs = exportIndex.get(ex.name);
      const sym: LinkSymbol = { name: ex.name, kind: ex.kind, file: raw.path, line: ex.line };
      if (defs) defs.push(sym);
      else exportIndex.set(ex.name, [sym]);
    }
  }

  const transitiveDependents = new Map<string, number>();
  for (const raw of rawFiles) {
    const seen = new Set<string>([raw.path]);
    const queue = [...(rev.get(raw.path) ?? [])];
    for (const s of queue) seen.add(s);
    while (queue.length) {
      const cur = queue.shift()!;
      for (const next of rev.get(cur) ?? []) {
        if (!seen.has(next)) {
          seen.add(next);
          queue.push(next);
        }
      }
    }
    transitiveDependents.set(raw.path, seen.size - 1);
  }

  const testFiles = rawFiles.filter((r) => r.kind === "test");
  const directSet = new Set<string>();
  for (const t of testFiles) {
    for (const e of resolvedImports.get(t.path) ?? []) if (e.resolved) directSet.add(e.resolved);
  }
  const coveredSet = new Set<string>(directSet);
  {
    const queue = [...directSet];
    while (queue.length) {
      const cur = queue.shift()!;
      for (const next of fwd.get(cur) ?? []) {
        if (!coveredSet.has(next)) {
          coveredSet.add(next);
          queue.push(next);
        }
      }
    }
  }

  const testStatusOf = (path: string, kind: RawFile["kind"]): TestStatus => {
    if (kind === "test") return "direct-test";
    if (kind === "script") return "no-test";
    if (directSet.has(path)) return "direct-test";
    if (coveredSet.has(path)) return "reached-by-test";
    return "no-test";
  };

  const fileRows = rawFiles.map<LinkFileRow>((raw) => {
    const edges = resolvedImports.get(raw.path) ?? [];
    return {
      path: raw.path,
      kind: raw.kind,
      loc: raw.loc,
      exports: raw.exports.length,
      imports: edges.filter((e) => e.resolved).length,
      externalImports: edges.filter((e) => e.external).length,
      functions: raw.functions.length,
      dependents: (rev.get(raw.path) ?? new Set()).size,
      transitiveDependents: transitiveDependents.get(raw.path) ?? 0,
      testStatus: testStatusOf(raw.path, raw.kind),
    };
  });
  fileRows.sort((a, b) => a.path.localeCompare(b.path));

  const dupUnits: DupUnit[] = [];
  for (const raw of rawFiles) {
    if (raw.path.startsWith("src/components/ui/")) continue;
    for (const f of raw.functions) dupUnits.push({ ...f, file: raw.path });
  }
  const dup = findDuplicateClusters(dupUnits);

  const allSymbolRows: LinkSymbolRow[] = [];
  for (const [name, defs] of exportIndex) {
    for (const def of defs) {
      const importers = [...(usage.get(name)?.get(def.file) ?? [])].sort();
      const sameNameElsewhere = defs.filter((d) => d.file !== def.file).map((d) => d.file).slice(0, 8);
      allSymbolRows.push({
        name,
        kind: def.kind,
        file: def.file,
        line: def.line,
        importerCount: importers.length,
        importers: importers.slice(0, MAX_IMPORTERS_SHOWN),
        sameNameElsewhere,
      });
    }
  }
  const hubs = allSymbolRows
    .filter((r) => r.importerCount > 0)
    .sort((a, b) => b.importerCount - a.importerCount || a.name.localeCompare(b.name) || a.file.localeCompare(b.file))
    .slice(0, 50);

  const orphans: OrphanRow[] = [];
  for (const [name, defs] of exportIndex) {
    for (const def of defs) {
      if (!def.file.startsWith("src/")) continue;
      if (def.file.startsWith("src/components/ui/")) continue;
      if (dynamicTargets.has(def.file)) continue;
      const importerCount = usage.get(name)?.get(def.file)?.size ?? 0;
      if (importerCount > 0) continue;
      const row = rawByPath.get(def.file);
      if (row?.kind === "app") continue;
      const identCount = row?.identifierCounts.get(name) ?? 0;
      if (identCount > 1) continue;
      const isFrameworkFile = row?.kind === "route";
      if (isFrameworkFile && (FRAMEWORK_EXPORTS.has(name) || name === "default")) continue;
      orphans.push({ name, kind: def.kind, file: def.file, line: def.line });
    }
  }
  orphans.sort((a, b) => b.file.localeCompare(a.file) || a.name.localeCompare(b.name));

  const srcFiles = rawFiles.filter((r) => r.path.startsWith("src/"));
  const uncovered: UncoveredRow[] = srcFiles
    .filter((r) => testStatusOf(r.path, r.kind) === "no-test")
    .map((r) => {
      const row = fileRows.find((f) => f.path === r.path)!;
      return { path: r.path, kind: r.kind, loc: r.loc, dependents: row.dependents };
    })
    .sort((a, b) => b.dependents - a.dependents || b.loc - a.loc || a.path.localeCompare(b.path))
    .slice(0, 60);

  const coveredSrc = srcFiles.filter((r) => testStatusOf(r.path, r.kind) !== "no-test");
  const srcLoc = srcFiles.reduce((n, r) => n + r.loc, 0);
  const coveredLoc = coveredSrc.reduce((n, r) => n + r.loc, 0);

  const stats: LinkStats = {
    generatedAt: new Date().toISOString(),
    scanMs: 0,
    files: rawFiles.length,
    srcFiles: srcFiles.length,
    testFiles: rawFiles.filter((r) => r.kind === "test").length,
    scriptFiles: rawFiles.filter((r) => r.kind === "script").length,
    functions: dupUnits.length,
    exportedSymbols: [...exportIndex.values()].reduce((n, defs) => n + defs.length, 0),
    internalEdges: [...resolvedImports.values()].reduce((n, es) => n + es.filter((e) => e.resolved).length, 0),
    externalPackages: externalPackages.size,
    unresolvedSpecifiers: unresolved.length,
    deadExports: orphans.length,
    duplicateClusters: dup.totalClusters,
    duplicateExact: dup.totalExact,
    duplicateNear: dup.totalNear,
    coverageDirect: srcFiles.filter((r) => testStatusOf(r.path, r.kind) === "direct-test").length,
    coverageReached: srcFiles.filter((r) => testStatusOf(r.path, r.kind) === "reached-by-test").length,
    coverageNone: srcFiles.filter((r) => testStatusOf(r.path, r.kind) === "no-test").length,
    coveragePctFiles: srcFiles.length ? Math.round((coveredSrc.length / srcFiles.length) * 100) : 0,
    coveragePctLoc: srcLoc ? Math.round((coveredLoc / srcLoc) * 100) : 0,
  };

  const db: LinkDatabase = {
    ok: true,
    stats,
    roots: ["src/", "tests/", "scripts/", "prisma/"],
    duplicates: dup.clusters,
    hubs,
    files: fileRows,
    uncovered,
    orphans: orphans.slice(0, 60),
  };

  return { db, rawByPath, resolvedImports, fwd, rev, usage, exportIndex, transitiveDependents, coveredSet, directSet };
}

function symbolRowOf(g: CodeLinksGraph, name: string, def: LinkSymbol): LinkSymbolRow {
  const importers = [...(g.usage.get(name)?.get(def.file) ?? [])].sort();
  const defs = g.exportIndex.get(name) ?? [];
  return {
    name,
    kind: def.kind,
    file: def.file,
    line: def.line,
    importerCount: importers.length,
    importers: importers.slice(0, MAX_IMPORTERS_SHOWN),
    sameNameElsewhere: defs.filter((d) => d.file !== def.file).map((d) => d.file).slice(0, 8),
  };
}

export function searchLinks(g: CodeLinksGraph, query: string): LinkSearchResult {
  const q = query.trim().toLowerCase();
  if (!q) return { ok: true, query, symbols: [], files: [] };
  const symbols: LinkSymbolRow[] = [];
  for (const [name, defs] of g.exportIndex) {
    if (!name.toLowerCase().includes(q)) continue;
    for (const def of defs) symbols.push(symbolRowOf(g, name, def));
  }
  symbols.sort((a, b) => b.importerCount - a.importerCount || a.name.localeCompare(b.name) || a.file.localeCompare(b.file));
  const files = g.db.files
    .filter((f) => f.path.toLowerCase().includes(q))
    .sort((a, b) => b.dependents - a.dependents || a.path.localeCompare(b.path))
    .slice(0, 15);
  return { ok: true, query, symbols: symbols.slice(0, 25), files };
}

export function fileDetail(g: CodeLinksGraph, path: string): LinkFileDetail | null {
  const raw = g.rawByPath.get(path);
  const row = g.db.files.find((f) => f.path === path);
  if (!raw || !row) return null;
  const testedBy = [...(g.rev.get(path) ?? [])].filter((p) => p.startsWith("tests/")).sort();
  const exports = raw.exports.map((ex) => {
    const importers = [...(g.usage.get(ex.name)?.get(path) ?? [])].sort();
    return { name: ex.name, kind: ex.kind, file: path, line: ex.line, importerCount: importers.length, importers: importers.slice(0, MAX_IMPORTERS_SHOWN) };
  });
  const functions: LinkFunction[] = raw.functions.map((f) => ({
    name: f.name,
    file: path,
    line: f.line,
    loc: f.loc,
    tokens: f.tokenCount,
  }));
  return {
    ok: true,
    file: row,
    imports: g.resolvedImports.get(path) ?? [],
    dependents: [...(g.rev.get(path) ?? [])].sort(),
    transitiveDependents: g.transitiveDependents.get(path) ?? 0,
    exports,
    functions,
    testedBy,
  };
}

export function symbolDetail(g: CodeLinksGraph, name: string): LinkSymbolDetail | null {
  const defs = g.exportIndex.get(name);
  if (!defs || defs.length === 0) return null;
  const definitions = defs.map((def) => {
    const importers = [...(g.usage.get(name)?.get(def.file) ?? [])].sort();
    const blast = new Set<string>(importers);
    for (const imp of importers) {

      const seen = new Set<string>([imp]);
      const queue = [...(g.rev.get(imp) ?? [])];
      for (const s of queue) seen.add(s);
      while (queue.length) {
        const cur = queue.shift()!;
        for (const next of g.rev.get(cur) ?? []) {
          if (!seen.has(next)) {
            seen.add(next);
            queue.push(next);
          }
        }
      }
      for (const s of seen) blast.add(s);
    }
    return {
      name,
      kind: def.kind,
      file: def.file,
      line: def.line,
      importerCount: importers.length,
      importers: importers.slice(0, MAX_IMPORTERS_SHOWN),
      transitiveAffected: blast.size,
    };
  });
  definitions.sort((a, b) => b.importerCount - a.importerCount || a.file.localeCompare(b.file));
  return { ok: true, name, definitions };
}
