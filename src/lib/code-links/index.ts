import { readdir, readFile, stat } from "node:fs/promises";
import { createHash } from "node:crypto";
import * as nodePath from "node:path";
import { scanFile } from "./scanner";
import { buildLinkGraph, type CodeLinksGraph } from "./graph";

export type { CodeLinksGraph } from "./graph";
export {
  searchLinks,
  fileDetail,
  symbolDetail,
} from "./graph";
export * from "./types";

const PROJECT_ROOT = process.cwd();

const SCAN_DIRS = ["src", "tests", "scripts", "prisma"];
const CODE_EXTENSIONS = new Set([".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs"]);

interface ScannableFile {
  abs: string;
  rel: string;
  size: number;
  mtimeMs: number;
}

async function walkCodeFiles(dirRel: string): Promise<ScannableFile[]> {
  const out: ScannableFile[] = [];
  const absDir = nodePath.join(PROJECT_ROOT, dirRel);
  let entries;
  try {
    entries = await readdir(absDir, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const entry of entries) {
    if (entry.name === "node_modules" || entry.name.startsWith(".")) continue;
    const rel = `${dirRel}/${entry.name}`;
    if (entry.isDirectory()) {
      out.push(...(await walkCodeFiles(rel)));
    } else if (entry.isFile() && CODE_EXTENSIONS.has(nodePath.extname(entry.name))) {
      const abs = nodePath.join(absDir, entry.name);
      try {
        const st = await stat(abs);
        out.push({ abs, rel, size: st.size, mtimeMs: Math.floor(st.mtimeMs) });
      } catch {
        out.push({ abs, rel, size: 0, mtimeMs: 0 });
      }
    }
  }
  return out;
}

async function collectAll(): Promise<ScannableFile[]> {
  const all: ScannableFile[] = [];
  for (const dir of SCAN_DIRS) all.push(...(await walkCodeFiles(dir)));
  all.sort((a, b) => a.rel.localeCompare(b.rel));
  return all;
}

function signatureOf(files: ScannableFile[]): string {
  const h = createHash("sha256");
  for (const f of files) h.update(`${f.rel}:${f.size}:${f.mtimeMs}\n`);
  return h.digest("hex");
}

let cache: { sig: string; graph: CodeLinksGraph } | null = null;

export async function getCodeLinks(opts?: { refresh?: boolean }): Promise<CodeLinksGraph> {
  const files = await collectAll();
  const sig = signatureOf(files);
  if (!opts?.refresh && cache && cache.sig === sig) return cache.graph;

  const t0 = Date.now();
  const raws = await Promise.all(
    files.map(async (f) => {
      let text = "";
      try {
        text = await readFile(f.abs, "utf8");
      } catch {
        text = "";
      }
      return scanFile(f.abs, f.rel, text);
    }),
  );
  const graph = buildLinkGraph(raws);
  graph.db.stats.scanMs = Date.now() - t0;
  cache = { sig, graph };
  return graph;
}
