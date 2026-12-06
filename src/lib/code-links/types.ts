export type FileKind = "component" | "route" | "app" | "lib" | "test" | "script";

export type TestStatus = "direct-test" | "reached-by-test" | "no-test";

export type SymbolKind =
  | "function"
  | "async-function"
  | "const"
  | "let"
  | "var"
  | "class"
  | "type"
  | "interface"
  | "enum"
  | "default";

export interface LinkImportEdge {

  specifier: string;

  resolved: string | null;

  external: string | null;

  symbols: string[];

  namespace: boolean;
  typeOnly: boolean;
  line: number;
}

export interface LinkSymbol {
  name: string;
  kind: SymbolKind;
  file: string;
  line: number;
}

export interface LinkFunction {
  name: string;
  file: string;
  line: number;
  loc: number;
  tokens: number;
}

export interface LinkSymbolRow {
  name: string;
  kind: SymbolKind;
  file: string;
  line: number;

  importerCount: number;
  importers: string[];

  sameNameElsewhere: string[];
}

export interface DuplicateCopy {
  file: string;
  name: string;
  line: number;
}

export interface DuplicateCluster {
  id: string;
  match: "exact" | "near";

  similarity: number;
  locPerCopy: number;
  tokens: number;
  copies: DuplicateCopy[];
  crossFile: boolean;

  preview: string;
}

export interface LinkFileRow {
  path: string;
  kind: FileKind;
  loc: number;
  exports: number;
  imports: number;
  externalImports: number;
  functions: number;

  dependents: number;

  transitiveDependents: number;
  testStatus: TestStatus;
}

export interface UncoveredRow {
  path: string;
  kind: FileKind;
  loc: number;
  dependents: number;
}

export interface OrphanRow {
  name: string;
  kind: SymbolKind;
  file: string;
  line: number;
}

export interface LinkStats {
  generatedAt: string;
  scanMs: number;
  files: number;
  srcFiles: number;
  testFiles: number;
  scriptFiles: number;
  functions: number;
  exportedSymbols: number;
  internalEdges: number;
  externalPackages: number;
  unresolvedSpecifiers: number;

  deadExports: number;
  duplicateClusters: number;
  duplicateExact: number;
  duplicateNear: number;
  coverageDirect: number;
  coverageReached: number;
  coverageNone: number;

  coveragePctFiles: number;

  coveragePctLoc: number;
}

export interface LinkDatabase {
  ok: true;
  stats: LinkStats;
  roots: string[];
  duplicates: DuplicateCluster[];
  hubs: LinkSymbolRow[];
  files: LinkFileRow[];
  uncovered: UncoveredRow[];
  orphans: OrphanRow[];
}

export interface LinkSearchResult {
  ok: true;
  query: string;
  symbols: LinkSymbolRow[];
  files: LinkFileRow[];
}

export interface LinkFileDetail {
  ok: true;
  file: LinkFileRow;
  imports: LinkImportEdge[];

  dependents: string[];

  transitiveDependents: number;
  exports: Array<LinkSymbol & { importerCount: number; importers: string[] }>;
  functions: LinkFunction[];

  testedBy: string[];
}

export interface LinkSymbolDetail {
  ok: true;
  name: string;
  definitions: Array<
    LinkSymbol & {
      importerCount: number;
      importers: string[];

      transitiveAffected: number;
    }
  >;
}
