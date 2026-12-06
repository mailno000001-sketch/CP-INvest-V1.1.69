import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import path from "node:path";

const ROOT = path.resolve(import.meta.dir, "..");
const BASELINE_PATH = path.join(ROOT, "assertion-baseline.json");
const PATTERN = /(?<=[\w)\]])!(?![=\w'"`])/g;

export interface AssertionCount {
  total: number;
  byFile: Array<{ file: string; count: number }>;
}

export function countNonNullAssertions(root: string): AssertionCount {
  const srcDir = path.join(root, "src");
  const byFile: Array<{ file: string; count: number }> = [];
  let total = 0;
  const visit = (dir: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        visit(full);
      } else if (/\.(ts|tsx)$/.test(entry.name)) {
        const rel = path.relative(root, full).replace(/\\/g, "/");
        let text: string;
        try {
          text = readFileSync(full, "utf8");
        } catch {
          continue;
        }
        const matches = text.match(PATTERN);
        const count = matches ? matches.length : 0;
        if (count > 0) {
          total += count;
          byFile.push({ file: rel, count });
        }
      }
    }
  };
  if (existsSync(srcDir)) visit(srcDir);
  return { total, byFile: byFile.sort((a, b) => b.count - a.count || a.file.localeCompare(b.file)) };
}

export function loadBaseline(baselinePath: string): number | null {
  if (!existsSync(baselinePath)) return null;
  try {
    const parsed = JSON.parse(readFileSync(baselinePath, "utf8")) as { nonNullAssertions?: unknown };
    return typeof parsed.nonNullAssertions === "number" && Number.isFinite(parsed.nonNullAssertions)
      ? parsed.nonNullAssertions
      : null;
  } catch {
    return null;
  }
}

export function writeBaseline(baselinePath: string, total: number): void {
  writeFileSync(
    baselinePath,
    `${JSON.stringify({ nonNullAssertions: total, frozenAt: new Date().toISOString() }, null, 2)}\n`,
  );
}

function main(): void {
  const args = process.argv.slice(2);
  const updateBaseline = args.includes("--update-baseline");
  const { total, byFile } = countNonNullAssertions(ROOT);

  if (updateBaseline) {
    const prev = loadBaseline(BASELINE_PATH);
    writeBaseline(BASELINE_PATH, total);
    console.log(
      `assertion-watch: baseline ${prev === null ? "(none)" : prev} → ${total} non-null assertion(s) (heuristic count, pinned by assertion-baseline.json)`,
    );
    return;
  }

  const baseline = loadBaseline(BASELINE_PATH);
  if (baseline === null) {
    console.error(
      `assertion-watch FAILED: ${path.relative(ROOT, BASELINE_PATH)} is missing or malformed — freeze it first with: bun scripts/assertion-watch.ts --update-baseline`,
    );
    process.exit(1);
  }

  if (total > baseline) {
    console.error(
      `assertion-watch FAILED: non-null assertions grew ${baseline} → ${total} (+${total - baseline}).`,
    );
    console.error("  Each `!` assertion silences the compiler on a value the runtime may not honour.");
    console.error("  Fix: replace the new assertion(s) with an explicit null check (the codebase's null-honest convention),");
    console.error("  or, if the count genuinely must rise, re-freeze consciously: bun scripts/assertion-watch.ts --update-baseline");
    const top = byFile.slice(0, 8);
    if (top.length > 0) {
      console.error("  heaviest files right now:");
      for (const f of top) console.error(`    ${f.file}: ${f.count}`);
    }
    process.exit(1);
  }

  const trend = total === baseline ? "level" : `-${baseline - total} since freeze`;
  console.log(
    `assertion-watch OK: ${total} non-null assertion(s) (${trend}) — ratchet holds at ${baseline}; top: ${byFile
      .slice(0, 5)
      .map((f) => `${f.file} (${f.count})`)
      .join(", ")}`,
  );
}

if (import.meta.main) {
  main();
}
