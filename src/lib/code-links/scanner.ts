import * as ts from "typescript";
import { createHash } from "node:crypto";
import type { FileKind, SymbolKind } from "./types";

export interface RawImport {
  specifier: string;
  symbols: string[];
  namespace: boolean;
  typeOnly: boolean;
  line: number;
}

export interface RawExport {
  name: string;
  kind: SymbolKind;
  line: number;
}

export interface RawFunction {
  name: string;
  line: number;
  loc: number;
  tokenCount: number;
  bodyHash: string;
  normalized: string;
  tokens: string[];
}

export interface RawFile {
  path: string;
  kind: FileKind;
  loc: number;
  imports: RawImport[];
  exports: RawExport[];
  functions: RawFunction[];

  identifierCounts: Map<string, number>;
}

const ASSET_EXTENSIONS = /\.(css|scss|sass|less|png|jpe?g|gif|svg|ico|woff2?|ttf|eot|mp4|webm)$/i;

export const FRAMEWORK_EXPORTS = new Set([
  "GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS",
  "dynamic", "revalidate", "runtime", "preferredRegion", "maxDuration",
  "fetchCache", "dynamicParams", "generateStaticParams", "metadata",
  "generateMetadata", "generateViewport", "viewport", "title", "description",
]);

export function fileKindOf(path: string): FileKind {
  if (path.startsWith("tests/")) return "test";
  if (path.startsWith("scripts/")) return "script";
  if (path.startsWith("prisma/")) return "script";

  if (path === "src/instrumentation.ts" || path === "src/proxy.ts") return "app";
  if (path.startsWith("src/components/")) return "component";
  if (path.startsWith("src/app/api/")) return "route";
  if (path.startsWith("src/app/")) return "app";
  return "lib";
}

function scriptKindOf(path: string): ts.ScriptKind {
  if (path.endsWith(".tsx")) return ts.ScriptKind.TSX;
  if (path.endsWith(".js") || path.endsWith(".mjs") || path.endsWith(".cjs")) return ts.ScriptKind.JS;
  return ts.ScriptKind.TS;
}

const printer = ts.createPrinter({ newLine: ts.NewLineKind.LineFeed, removeComments: true });
const TOKEN_RE = /[A-Za-z_$][A-Za-z0-9_$]*|\d+(?:\.\d+)?/g;

function normalizeBody(body: ts.Block, sf: ts.SourceFile): string {
  const printed = printer.printNode(ts.EmitHint.Unspecified, body, sf);
  return printed.replace(/\s+/g, " ").trim();
}

function tokensOf(normalized: string): string[] {
  return normalized.match(TOKEN_RE) ?? [];
}

function lineOf(node: ts.Node, sf: ts.SourceFile): number {
  return sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1;
}

const MIN_DUP_TOKENS = 30;
const MIN_DUP_LOC = 3;

export function scanFile(absPath: string, relPath: string, text: string): RawFile {
  const sf = ts.createSourceFile(absPath, text, ts.ScriptTarget.Latest, true, scriptKindOf(relPath));
  const imports: RawImport[] = [];
  const exports: RawExport[] = [];
  const functions: RawFunction[] = [];
  const identifierCounts = new Map<string, number>();
  const seenImports = new Set<string>();

  const bumpIdent = (name: string) => {
    identifierCounts.set(name, (identifierCounts.get(name) ?? 0) + 1);
  };

  const collectRequireResolveLiterals = (expr: ts.Expression): string[] => {
    const out: string[] = [];
    const walk = (n: ts.Node) => {
      if (
        ts.isCallExpression(n) &&
        ts.isPropertyAccessExpression(n.expression) &&
        n.expression.expression.kind === ts.SyntaxKind.Identifier &&
        (n.expression.expression as ts.Identifier).text === "require" &&
        n.expression.name.text === "resolve" &&
        n.arguments.length >= 1 &&
        ts.isStringLiteral(n.arguments[0])
      ) {
        out.push(n.arguments[0].text);
      }
      ts.forEachChild(n, walk);
    };
    walk(expr);
    return out;
  };

  const addImport = (spec: string, names: string[], namespace: boolean, typeOnly: boolean, node: ts.Node) => {
    if (ASSET_EXTENSIONS.test(spec)) return;
    const key = `${spec}::${names.join(",")}::${namespace}::${typeOnly}`;
    if (seenImports.has(key)) return;
    seenImports.add(key);
    imports.push({ specifier: spec, symbols: names, namespace, typeOnly, line: lineOf(node, sf) });
  };

  const collectExportedNames = (node: ts.Node, kind: SymbolKind, name: string) => {
    exports.push({ name, kind, line: lineOf(node, sf) });
  };

  const hasExportModifier = (node: ts.Node): boolean =>
    ts.canHaveModifiers(node) && !!node.modifiers?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword);

  const collectFunction = (node: ts.FunctionLikeDeclaration, name: string) => {
    if (!node.body || !ts.isBlock(node.body)) return;
    const normalized = normalizeBody(node.body, sf);
    const tokens = tokensOf(normalized);
    const startLine = lineOf(node, sf);
    const endLine = sf.getLineAndCharacterOfPosition(node.body.getEnd()).line + 1;
    const loc = endLine - startLine + 1;
    if (tokens.length < MIN_DUP_TOKENS || loc < MIN_DUP_LOC) return;
    functions.push({
      name,
      line: startLine,
      loc,
      tokenCount: tokens.length,
      bodyHash: createHash("sha256").update(normalized).digest("hex").slice(0, 16),
      normalized,
      tokens,
    });
  };

  const visit = (node: ts.Node, prefix: string) => {

    if (ts.isIdentifier(node)) bumpIdent(node.text);

    if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
      const spec = node.moduleSpecifier.text;
      const names: string[] = [];
      let namespace = false;
      let typeOnly = !!node.importClause?.isTypeOnly;
      const clause = node.importClause;
      if (clause) {
        if (clause.name) names.push(clause.name.text);
        const bindings = clause.namedBindings;
        if (bindings) {
          if (ts.isNamespaceImport(bindings)) {
            namespace = true;
            names.push(bindings.name.text);
          } else if (ts.isNamedImports(bindings)) {
            for (const spec2 of bindings.elements) {
              names.push((spec2.propertyName ?? spec2.name).text);
              if (spec2.isTypeOnly) typeOnly = true;
            }
          }
        }
      }

      for (const n of names) bumpIdent(n);
      addImport(spec, names, namespace, typeOnly, node);
      return;
    }

    if (ts.isExportDeclaration(node)) {
      const spec = node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier) ? node.moduleSpecifier.text : null;
      if (spec) {
        const names: string[] = [];
        if (node.exportClause && ts.isNamedExports(node.exportClause)) {
          for (const es of node.exportClause.elements) {

            names.push((es.propertyName ?? es.name).text);
            exports.push({ name: es.name.text, kind: "var", line: lineOf(es, sf) });
          }
        }
        addImport(spec, names, !!(node.exportClause && !ts.isNamedExports(node.exportClause)), !!node.isTypeOnly, node);
      } else if (node.exportClause && ts.isNamedExports(node.exportClause)) {
        for (const es of node.exportClause.elements) {
          exports.push({ name: (es.propertyName ?? es.name).text, kind: "var", line: lineOf(es, sf) });
        }
      }
      return;
    }

    if (ts.isImportTypeNode(node) && ts.isStringLiteral(node.argument)) {
      addImport(node.argument.text, [], false, true, node);
      return;
    }

    if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) {
      const arg = node.arguments[0];
      if (arg && ts.isStringLiteral(arg)) {
        addImport(arg.text, [], true, false, node);
      } else if (arg) {
        for (const lit of collectRequireResolveLiterals(arg)) {
          addImport(lit, [], true, false, node);
        }
      }
      return;
    }

    if (ts.isFunctionDeclaration(node)) {
      const exported = hasExportModifier(node);
      const isAsync = ts.canHaveModifiers(node) && !!node.modifiers?.some((m) => m.kind === ts.SyntaxKind.AsyncKeyword);
      const name = node.name?.text ?? (exported ? "default" : null);
      if (exported && name) {
        collectExportedNames(node, isAsync ? "async-function" : "function", name);
      }
      if (name) {
        collectFunction(node, prefix ? `${prefix}.${name}` : name);
        ts.forEachChild(node, (c) => visit(c, prefix ? `${prefix}.${name}` : name));
        return;
      }
    }

    if (ts.isClassDeclaration(node) || ts.isClassExpression(node)) {
      const name = node.name?.text ?? "";
      const exported = hasExportModifier(node);
      if (exported && name) collectExportedNames(node, "class", name);
      const nextPrefix = prefix ? `${prefix}.${name}` : name;
      for (const member of node.members) {
        if (ts.isMethodDeclaration(member) && member.body) {
          const mname = member.name.getText(sf);
          collectFunction(member, nextPrefix ? `${nextPrefix}.${mname}` : mname);
          ts.forEachChild(member, (c) => visit(c, nextPrefix));
        } else {
          ts.forEachChild(member, (c) => visit(c, nextPrefix));
        }
      }
      return;
    }

    if (ts.isVariableStatement(node)) {
      const exported = hasExportModifier(node);
      for (const decl of node.declarationList.declarations) {

        if (ts.isIdentifier(decl.name)) {
          const kind: SymbolKind = node.declarationList.flags & ts.NodeFlags.Let ? "let" : node.declarationList.flags & ts.NodeFlags.Const ? "const" : "var";
          if (exported) collectExportedNames(decl, kind, decl.name.text);

          if (decl.initializer && (ts.isArrowFunction(decl.initializer) || ts.isFunctionExpression(decl.initializer)) && decl.initializer.body) {
            const fname = prefix ? `${prefix}.${decl.name.text}` : decl.name.text;
            if (ts.isBlock(decl.initializer.body)) {
              collectFunction(decl.initializer as ts.FunctionLikeDeclaration, fname);
            }
          }
        } else if ((ts.isObjectBindingPattern(decl.name) || ts.isArrayBindingPattern(decl.name)) && exported) {
          for (const el of decl.name.elements) {
            if (ts.isBindingElement(el) && ts.isIdentifier(el.name)) {
              exports.push({ name: el.name.text, kind: "const", line: lineOf(el, sf) });
            }
          }
        }
      }

      ts.forEachChild(node, (c) => visit(c, prefix));
      return;
    }

    if (ts.isInterfaceDeclaration(node)) {
      if (hasExportModifier(node) && node.name) collectExportedNames(node, "interface", node.name.text);
    } else if (ts.isTypeAliasDeclaration(node)) {
      if (hasExportModifier(node) && node.name) collectExportedNames(node, "type", node.name.text);
    } else if (ts.isEnumDeclaration(node)) {
      if (hasExportModifier(node) && node.name) collectExportedNames(node, "enum", node.name.text);
    } else if (ts.isExportAssignment(node)) {

      exports.push({ name: "default", kind: "default", line: lineOf(node, sf) });
      if (node.expression && (ts.isArrowFunction(node.expression) || ts.isFunctionExpression(node.expression))) {
        collectFunction(node.expression, "default");
      }
    }

    ts.forEachChild(node, (c) => visit(c, prefix));
  };

  visit(sf, "");

  const seenExports = new Set<string>();
  const dedupedExports = exports.filter((e) => {
    const k = `${e.name}::${e.line}`;
    if (seenExports.has(k)) return false;
    seenExports.add(k);
    return true;
  });

  return {
    path: relPath,
    kind: fileKindOf(relPath),
    loc: text.split("\n").length,
    imports,
    exports: dedupedExports,
    functions,
    identifierCounts,
  };
}
