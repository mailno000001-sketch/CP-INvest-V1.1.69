import { describe, expect, test } from "bun:test";
import { scanFile, FRAMEWORK_EXPORTS, fileKindOf } from "../../src/lib/code-links/scanner";
import { buildLinkGraph, searchLinks, fileDetail, symbolDetail } from "../../src/lib/code-links/graph";

const SRC_TYPES = `
export type Year = number;
export interface Reader { read(): string }
`;

const SRC_NESTED_INDEX = `
export function helper(x: string): string {
  return x.trim().toLowerCase();
}
`;

const SRC_TWO = `
import { alpha, BETA } from "./one";
import { useState } from "react";
import type { Year } from "./types";

export function twoUses(y: number): number {
  return y + BETA + alpha(y);
}

export function twinOriginal(input: number): number {
  const doubled = input * 2;
  const offset = doubled + 10;
  const rounded = Math.round(offset * 100) / 100;
  const clamped = Math.min(999, Math.max(0, rounded));
  const adjusted = clamped - 1;
  const finalValue = adjusted * 3;
  return finalValue + 7;
}
`;

const SRC_THREE = `
export function twinCopy(input: number): number {
  const doubled = input * 2;
  const offset = doubled + 10;
  const rounded = Math.round(offset * 100) / 100;
  const clamped = Math.min(999, Math.max(0, rounded));
  const adjusted = clamped - 1;
  const finalValue = adjusted * 3;
  return finalValue + 7;
}

export function tinyOne(): number {
  return 1;
}
`;

const SRC_FOUR = `
export function nearA(count: number): number {
  const doubled = count * 2;
  const offset = doubled + 10;
  const rounded = Math.round(offset * 100) / 100;
  const clamped = Math.min(999, Math.max(0, rounded));
  const adjusted = clamped - 1;
  const finalValue = adjusted * 3;
  return finalValue + 7;
}
`;

const SRC_FIVE = `
export function nearB(count: number): number {
  const doubled = count * 2;
  const offset = doubled + 10;
  const rounded = Math.round(offset * 100) / 100;
  const clamped = Math.min(999, Math.max(0, rounded));
  const adjusted = clamped - 1;
  const result = adjusted * 3;
  return result + 7;
}
`;

const SRC_ONE = `
import type { Year } from "./types";

export function alpha(x: Year): Year {
  return Math.round(x * 100) / 100;
}
export const BETA = 42;
export default alpha;
export { helper as sharedHelper } from "./nested/index";
`;

const SRC_NS_USER = `
import * as ONE from "./one";
export function usesNamespace(): number {
  return ONE.BETA;
}
`;

const SRC_ORPHAN = `
export const NEVER_USED = 1;
export function deadCode(a: number, b: number): number {
  const total = a + b;
  const scaled = total * 2;
  const shifted = scaled + 5;
  return shifted;
}
`;

const SRC_PING_ROUTE = `
import { twoUses } from "@/lib/two";

export const dynamic = "force-dynamic";

export async function GET() {
  const value = twoUses(1);
  return new Response(String(value));
}
`;

const SRC_DYN_ROUTE = `
export async function GET() {
  const { late } = await import("@/lib/late-load");
  return new Response(String(late()));
}
`;

const SRC_LATE_LOAD = `
export function late(): number {
  return 99;
}
`;

const SRC_APP_PAGE = `
export default function Home() {
  return null;
}
export const metadata = { title: "t" };
`;

const SRC_UI_CARD = `
export function UnusedCard(): number {
  const a = 1;
  const b = 2;
  const c = a + b;
  const d = c * 3;
  const e = d + 4;
  return e;
}
`;

const SRC_ALIVE = `
import { helper } from "./nested/index";
import { BETA } from "./one";
import { late } from "./late-load";

export const USED_IN_FILE = 41;
export function user(): number {
  return USED_IN_FILE + (helper("X").length > 0 ? 1 : 0) + BETA;
}
export { helper, BETA };
export { late };
`;

const SRC_LOADED_BY_QUERY = `
export function loadedByQuery(): number {
  const a = 2;
  const b = 3;
  const c = a * b;
  const d = c + 1;
  return d;
}
`;

const SRC_QUERY_TEST = `
const { loadedByQuery } = (await import(
  require.resolve("../../src/lib/loaded-by-query") + "?iso=code-links-test"
)) as typeof import("../../src/lib/loaded-by-query");

test("query-imported fn works", () => {
  expect(loadedByQuery()).toBe(7);
});
`;

const PRISMA_SEED = `
import { USED_IN_FILE } from "../src/lib/alive";

export async function main(): Promise<void> {
  void USED_IN_FILE;
}
`;

const TEST_ONE = `
import { alpha } from "../src/lib/one";
import { helper } from "../src/lib/nested/index";

test("alpha", () => {
  expect(alpha(1.234)).toBe(1.23);
  expect(helper(" X ")).toBe("x");
});
`;

function scan(abs: string, rel: string, text: string) {
  return scanFile(abs, rel, text);
}

function buildFixtures() {
  return [
    scan("/tmp/src/lib/types.ts", "src/lib/types.ts", SRC_TYPES),
    scan("/tmp/src/lib/nested/index.ts", "src/lib/nested/index.ts", SRC_NESTED_INDEX),
    scan("/tmp/src/lib/one.ts", "src/lib/one.ts", SRC_ONE),
    scan("/tmp/src/lib/two.ts", "src/lib/two.ts", SRC_TWO),
    scan("/tmp/src/lib/three.ts", "src/lib/three.ts", SRC_THREE),
    scan("/tmp/src/lib/four.ts", "src/lib/four.ts", SRC_FOUR),
    scan("/tmp/src/lib/five.ts", "src/lib/five.ts", SRC_FIVE),
    scan("/tmp/src/lib/ns-user.ts", "src/lib/ns-user.ts", SRC_NS_USER),
    scan("/tmp/src/lib/orphan.ts", "src/lib/orphan.ts", SRC_ORPHAN),
    scan("/tmp/src/app/api/ping/route.ts", "src/app/api/ping/route.ts", SRC_PING_ROUTE),
    scan("/tmp/src/app/api/dyn/route.ts", "src/app/api/dyn/route.ts", SRC_DYN_ROUTE),
    scan("/tmp/src/lib/late-load.ts", "src/lib/late-load.ts", SRC_LATE_LOAD),
    scan("/tmp/src/app/page.tsx", "src/app/page.tsx", SRC_APP_PAGE),
    scan("/tmp/src/components/ui/cardish.tsx", "src/components/ui/cardish.tsx", SRC_UI_CARD),
    scan("/tmp/src/lib/alive.ts", "src/lib/alive.ts", SRC_ALIVE),
    scan("/tmp/src/lib/loaded-by-query.ts", "src/lib/loaded-by-query.ts", SRC_LOADED_BY_QUERY),
    scan("/tmp/tests/query.test.ts", "tests/query.test.ts", SRC_QUERY_TEST),
    scan("/tmp/prisma/seed.ts", "prisma/seed.ts", PRISMA_SEED),
    scan("/tmp/tests/one.test.ts", "tests/one.test.ts", TEST_ONE),
  ];
}

describe("scanner — import extraction (AST, not regex)", () => {
  test("named, default-less, external, type-only and re-export edges", () => {
    const two = scan("/tmp/src/lib/two.ts", "src/lib/two.ts", SRC_TWO);
    const specs = two.imports.map((i) => i.specifier);
    expect(specs).toContain("./one");
    expect(specs).toContain("react");
    expect(specs).toContain("./types");
    const typeEdge = two.imports.find((i) => i.specifier === "./types")!;
    expect(typeEdge.typeOnly).toBe(true);
    expect(typeEdge.symbols).toContain("Year");
    const namedEdge = two.imports.find((i) => i.specifier === "./one")!;
    expect(namedEdge.symbols).toEqual(["alpha", "BETA"]);
    expect(namedEdge.namespace).toBe(false);
  });

  test("namespace and dynamic import edges", () => {
    const ns = scan("/tmp/src/lib/ns-user.ts", "src/lib/ns-user.ts", SRC_NS_USER);
    const nsEdge = ns.imports.find((i) => i.specifier === "./one")!;
    expect(nsEdge.namespace).toBe(true);

    const dyn = scan("/tmp/src/app/api/dyn/route.ts", "src/app/api/dyn/route.ts", SRC_DYN_ROUTE);
    const dynEdge = dyn.imports.find((i) => i.specifier === "@/lib/late-load")!;
    expect(dynEdge).toBeDefined();
    expect(dynEdge.namespace).toBe(true);

    const one = scan("/tmp/src/lib/one.ts", "src/lib/one.ts", SRC_ONE);
    const reExport = one.imports.find((i) => i.specifier === "./nested/index")!;
    expect(reExport.symbols).toEqual(["helper"]);
  });

  test("export kinds: function, const, default, type, interface", () => {
    const one = scan("/tmp/src/lib/one.ts", "src/lib/one.ts", SRC_ONE);
    const kinds = new Map(one.exports.map((e) => [e.name, e.kind]));
    expect(kinds.get("alpha")).toBe("function");
    expect(kinds.get("BETA")).toBe("const");
    expect(kinds.get("default")).toBe("default");
    expect(kinds.get("sharedHelper")).toBe("var");

    const types = scan("/tmp/src/lib/types.ts", "src/lib/types.ts", SRC_TYPES);
    const tKinds = new Map(types.exports.map((e) => [e.name, e.kind]));
    expect(tKinds.get("Year")).toBe("type");
    expect(tKinds.get("Reader")).toBe("interface");

    const route = scan("/tmp/src/app/api/ping/route.ts", "src/app/api/ping/route.ts", SRC_PING_ROUTE);
    const rKinds = new Map(route.exports.map((e) => [e.name, e.kind]));
    expect(rKinds.get("GET")).toBe("async-function");
    expect(rKinds.get("dynamic")).toBe("const");
  });

  test("function bodies collected with loc + tokens (trivial bodies skipped)", () => {
    const three = scan("/tmp/src/lib/three.ts", "src/lib/three.ts", SRC_THREE);
    const names = three.functions.map((f) => f.name);
    expect(names).toContain("twinCopy");
    expect(names).not.toContain("tinyOne");
    const twin = three.functions.find((f) => f.name === "twinCopy")!;
    expect(twin.loc).toBeGreaterThanOrEqual(3);
    expect(twin.tokenCount).toBeGreaterThanOrEqual(30);
    expect(twin.normalized.startsWith("{")).toBe(true);
  });

  test("v4.16.3 identifierCounts — declarations, import bindings and body uses count; export-clause names never do", () => {
    const alive = scan("/tmp/src/lib/alive.ts", "src/lib/alive.ts", SRC_ALIVE);
    expect(alive.identifierCounts.get("USED_IN_FILE")).toBe(2);
    expect(alive.identifierCounts.get("helper")).toBe(2);
    expect(alive.identifierCounts.get("BETA")).toBe(2);
    expect(alive.identifierCounts.get("late")).toBe(1);
    expect(alive.identifierCounts.get("user")).toBe(1);

  });

  test("v4.16.3 query-import pattern — require.resolve literals inside import() are file-level edges", () => {
    const q = scan("/tmp/tests/query.test.ts", "tests/query.test.ts", SRC_QUERY_TEST);
    const edge = q.imports.find((i) => i.specifier === "../../src/lib/loaded-by-query")!;
    expect(edge).toBeDefined();
    expect(edge.namespace).toBe(true);
  });

  test("fileKindOf + FRAMEWORK_EXPORTS", () => {
    expect(fileKindOf("src/components/terminal/x.tsx")).toBe("component");
    expect(fileKindOf("src/app/api/x/route.ts")).toBe("route");
    expect(fileKindOf("src/app/page.tsx")).toBe("app");
    expect(fileKindOf("src/lib/x.ts")).toBe("lib");
    expect(fileKindOf("tests/x.test.ts")).toBe("test");
    expect(fileKindOf("scripts/x.mjs")).toBe("script");
    expect(fileKindOf("prisma/seed.ts")).toBe("script");
    expect(fileKindOf("src/app/page.tsx")).toBe("app");
    expect(fileKindOf("src/instrumentation.ts")).toBe("app");
    expect(FRAMEWORK_EXPORTS.has("GET")).toBe(true);
    expect(FRAMEWORK_EXPORTS.has("generateMetadata")).toBe(true);
  });
});

describe("graph — the link system over synthetic files", () => {
  const g = buildLinkGraph(buildFixtures());

  test("resolves @/ alias, relative, ../ and index imports; counts externals", () => {
    const ping = fileDetail(g, "src/app/api/ping/route.ts")!;
    expect(ping.imports.find((i) => i.resolved === "src/lib/two.ts")).toBeDefined();

    const two = fileDetail(g, "src/lib/two.ts")!;
    expect(two.imports.find((i) => i.resolved === "src/lib/one.ts")).toBeDefined();
    expect(two.imports.find((i) => i.external === "react")).toBeDefined();

    const test = fileDetail(g, "tests/one.test.ts")!;
    expect(test.imports.find((i) => i.resolved === "src/lib/one.ts")).toBeDefined();
    expect(test.imports.find((i) => i.resolved === "src/lib/nested/index.ts")).toBeDefined();

    expect(g.db.stats.externalPackages).toBeGreaterThanOrEqual(1);
    expect(g.db.stats.unresolvedSpecifiers).toBe(0);
  });

  test("symbol impact: importers attributed to the RIGHT home file", () => {
    const alpha = symbolDetail(g, "alpha")!;
    expect(alpha.definitions).toHaveLength(1);
    const def = alpha.definitions[0];
    expect(def.file).toBe("src/lib/one.ts");
    expect(def.importers).toContain("src/lib/two.ts");
    expect(def.importers).toContain("tests/one.test.ts");

    expect(def.transitiveAffected).toBeGreaterThanOrEqual(3);
  });

  test("file impact: direct + transitive dependents", () => {
    const one = fileDetail(g, "src/lib/one.ts")!;
    expect(one.dependents).toContain("src/lib/two.ts");
    expect(one.dependents).toContain("src/lib/ns-user.ts");
    expect(one.transitiveDependents).toBeGreaterThanOrEqual(3);
    const row = g.db.files.find((f) => f.path === "src/lib/one.ts")!;
    expect(row.dependents).toBeGreaterThanOrEqual(3);
  });

  test("test coverage map: direct, reached-through, no-test", () => {
    const one = g.db.files.find((f) => f.path === "src/lib/one.ts")!;
    expect(one.testStatus).toBe("direct-test");
    const nested = g.db.files.find((f) => f.path === "src/lib/nested/index.ts")!;
    expect(nested.testStatus).toBe("direct-test");

    const types = g.db.files.find((f) => f.path === "src/lib/types.ts")!;
    expect(types.testStatus).toBe("reached-by-test");

    const orphan = g.db.files.find((f) => f.path === "src/lib/orphan.ts")!;
    expect(orphan.testStatus).toBe("no-test");

    const ping = g.db.files.find((f) => f.path === "src/app/api/ping/route.ts")!;
    expect(ping.testStatus).toBe("no-test");
  });

  test("duplicate clusters: exact cross-file + near (renamed identifier)", () => {
    const exact = g.db.duplicates.find(
      (c) => c.match === "exact" && c.copies.some((x) => x.name === "twinOriginal"),
    )!;
    expect(exact).toBeDefined();
    expect(exact.similarity).toBe(1);
    expect(exact.crossFile).toBe(true);
    expect(exact.copies.map((c) => c.name).sort()).toEqual(["twinCopy", "twinOriginal"]);
    expect(exact.preview.startsWith("{")).toBe(true);

    const near = g.db.duplicates.find(
      (c) => c.match === "near" && c.copies.some((x) => x.name === "nearA"),
    )!;
    expect(near).toBeDefined();
    expect(near.similarity).toBeGreaterThanOrEqual(0.85);
    expect(near.copies.map((c) => c.name).sort()).toEqual(["nearA", "nearB"]);

    const nearNames = g.db.duplicates.filter((c) => c.match === "near").flatMap((c) => c.copies.map((x) => x.name));
    expect(nearNames).not.toContain("twinOriginal");

    const allDupFiles = g.db.duplicates.flatMap((c) => c.copies.map((x) => x.file));
    expect(allDupFiles.some((f) => f.startsWith("src/components/ui/"))).toBe(false);
  });

  test("dead export candidates: the v4.16.3 honest definition", () => {
    const orphanNames = g.db.orphans.map((o) => o.name);
    expect(orphanNames).toContain("NEVER_USED");
    expect(orphanNames).toContain("deadCode");

    expect(orphanNames).not.toContain("USED_IN_FILE");

    expect(orphanNames).not.toContain("helper");
    expect(orphanNames).not.toContain("BETA");

    expect(orphanNames).toContain("late");

    expect(orphanNames).not.toContain("alpha");

    expect(orphanNames).not.toContain("GET");
    expect(orphanNames).not.toContain("dynamic");

    expect(orphanNames).not.toContain("Home");
    expect(orphanNames).not.toContain("metadata");

    expect(orphanNames).not.toContain("UnusedCard");

    expect(orphanNames).not.toContain("loadedByQuery");

    expect(g.db.stats.deadExports).toBe(g.db.orphans.length);

    expect(g.db.stats.deadExports).toBeGreaterThanOrEqual(3);
  });

  test("hubs ranked by importer count", () => {
    expect(g.db.hubs.length).toBeGreaterThan(0);
    const counts = g.db.hubs.map((h) => h.importerCount);
    const sorted = [...counts].sort((a, b) => b - a);
    expect(counts).toEqual(sorted);
    const alpha = g.db.hubs.find((h) => h.name === "alpha")!;
    expect(alpha.importerCount).toBe(2);
    expect(alpha.sameNameElsewhere).toEqual([]);
  });

  test("search: symbols (with impact) + file paths", () => {
    const s = searchLinks(g, "twin");
    expect(s.symbols.map((x) => x.name)).toContain("twinOriginal");
    expect(s.symbols.map((x) => x.name)).toContain("twinCopy");
    const byPath = searchLinks(g, "three");
    expect(byPath.files.map((f) => f.path)).toContain("src/lib/three.ts");
    const byDir = searchLinks(g, "nested");
    expect(byDir.files.map((f) => f.path)).toContain("src/lib/nested/index.ts");
    const empty = searchLinks(g, "zzz-nothing");
    expect(empty.symbols).toHaveLength(0);
    expect(empty.files).toHaveLength(0);
  });

  test("stats are internally consistent", () => {
    const s = g.db.stats;
    expect(s.files).toBe(19);
    expect(s.srcFiles).toBe(16);
    expect(s.testFiles).toBe(2);
    expect(s.scriptFiles).toBe(1);
    expect(s.unresolvedSpecifiers).toBe(0);
    expect(s.coverageDirect + s.coverageReached + s.coverageNone).toBe(s.srcFiles);
    expect(s.duplicateExact).toBe(1);
    expect(s.duplicateNear).toBe(1);
    expect(s.duplicateClusters).toBe(2);
    expect(s.internalEdges).toBeGreaterThanOrEqual(8);
  });
});
