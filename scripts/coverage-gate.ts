import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";

const ROOT = path.resolve(import.meta.dir, "..");
const COVERAGE_DIR = path.join(ROOT, ".coverage");
const DEFAULT_LCOV = path.join(COVERAGE_DIR, "lcov.info");
const BASELINE_PATH = path.join(ROOT, "coverage-baseline.json");
const SUMMARY_PATH = path.join(COVERAGE_DIR, "summary.json");
const THRESHOLD_PCT = 80;
const DEFAULT_GROUPS = "tests/engine/,tests/api/,tests/lib/";

export interface FileCoverage {
  file: string;
  linesFound: number;
  linesHit: number;
}

export interface LcovRecord extends FileCoverage {
  lineHits: Map<number, number>;
}

export function normalizeRepoPath(raw: string, root: string): string {
  let p = raw.replace(/\\/g, "/").trim();
  p = p.replace(/^\.\//, "");
  const rootPrefix = `${root.replace(/\\/g, "/").replace(/\/$/, "")}/`;
  if (p.startsWith(rootPrefix)) p = p.slice(rootPrefix.length);
  if (p.startsWith("/")) p = p.replace(/^\/+/, "");
  return p;
}

export function parseLcov(text: string, root: string): LcovRecord[] {
  const records: LcovRecord[] = [];
  const chunks = text.split("end_of_record");
  for (const chunk of chunks) {
    const sf = chunk.match(/^SF:(.*)$/m);
    if (!sf || !sf[1]) continue;
    const file = normalizeRepoPath(sf[1], root);
    const lineHits = new Map<number, number>();
    const das = chunk.match(/^DA:\d+,\d+$/gm) ?? [];
    for (const da of das) {
      const [lineRaw, hitsRaw] = da.slice(3).split(",");
      const line = Number(lineRaw);
      const hits = Number(hitsRaw);
      if (Number.isFinite(line) && Number.isFinite(hits)) {
        lineHits.set(line, Math.max(lineHits.get(line) ?? 0, hits));
      }
    }
    let linesFound: number;
    let linesHit: number;
    if (lineHits.size > 0) {
      linesFound = lineHits.size;
      linesHit = 0;
      for (const hits of lineHits.values()) if (hits > 0) linesHit++;
    } else {
      const lf = chunk.match(/^LF:(\d+)$/m);
      const lh = chunk.match(/^LH:(\d+)$/m);
      if (!lf || !lh) continue;
      linesFound = Number(lf[1]);
      linesHit = Number(lh[1]);
    }
    records.push({ file, linesFound, linesHit, lineHits });
  }
  return records;
}

export function mergeRecords(recordLists: LcovRecord[][]): LcovRecord[] {
  const byFile = new Map<string, LcovRecord>();
  for (const list of recordLists) {
    for (const rec of list) {
      const prev = byFile.get(rec.file);
      if (!prev) {
        byFile.set(rec.file, { ...rec, lineHits: new Map(rec.lineHits) });
        continue;
      }
      for (const [line, hits] of rec.lineHits) {
        prev.lineHits.set(line, Math.max(prev.lineHits.get(line) ?? 0, hits));
      }
      if (prev.lineHits.size > 0) {
        prev.linesFound = prev.lineHits.size;
        prev.linesHit = 0;
        for (const hits of prev.lineHits.values()) if (hits > 0) prev.linesHit++;
      } else {
        prev.linesFound = Math.max(prev.linesFound, rec.linesFound);
        prev.linesHit = Math.max(prev.linesHit, rec.linesHit);
      }
    }
  }
  return [...byFile.values()].sort((a, b) => a.file.localeCompare(b.file));
}

export interface GateResult {
  filesChecked: number;
  newFilesGated: number;
  averagePct: number | null;
  failures: { file: string; pct: number; linesHit: number; linesFound: number }[];
}

export function gateCoverage(
  records: FileCoverage[],
  exempt: string[],
  thresholdPct: number,
): GateResult {
  const exemptSet = new Set(exempt);
  const srcRecords = records.filter((r) => r.file.startsWith("src/"));
  const gated = srcRecords.filter((r) => !exemptSet.has(r.file));
  const failures: GateResult["failures"] = [];
  let pctSum = 0;
  for (const rec of gated) {
    const pct = rec.linesFound > 0 ? (rec.linesHit / rec.linesFound) * 100 : 100;
    pctSum += pct;
    if (pct < thresholdPct) {
      failures.push({ file: rec.file, pct, linesHit: rec.linesHit, linesFound: rec.linesFound });
    }
  }
  return {
    filesChecked: srcRecords.length,
    newFilesGated: gated.length,
    averagePct: gated.length > 0 ? pctSum / gated.length : null,
    failures: failures.sort((a, b) => a.pct - b.pct),
  };
}

export function loadBaseline(baselinePath: string): string[] | null {
  if (!existsSync(baselinePath)) return null;
  try {
    const parsed = JSON.parse(readFileSync(baselinePath, "utf8")) as { exempt?: unknown };
    if (!Array.isArray(parsed.exempt)) return null;
    return parsed.exempt.filter((x): x is string => typeof x === "string");
  } catch {
    return null;
  }
}

export function writeBaseline(baselinePath: string, exempt: string[]): void {
  const sorted = [...new Set(exempt)].sort();
  writeFileSync(baselinePath, `${JSON.stringify({ exempt: sorted }, null, 2)}\n`);
}

function runGroups(groups: string[]): { records: LcovRecord[]; ran: string[] } {
  const recordLists: LcovRecord[][] = [];
  const ran: string[] = [];
  for (const group of groups) {
    const trimmed = group.trim();
    if (!trimmed) continue;
    const target = path.join(ROOT, trimmed);
    if (!existsSync(target)) {
      console.log(`coverage-gate note: group "${trimmed}" not found — skipped`);
      continue;
    }
    console.log(`coverage-gate: running bun test ${trimmed} with coverage`);
    const res = spawnSync(
      "bun",
      ["test", trimmed, "--coverage", "--coverage-dir=.coverage", "--coverage-reporter=lcov"],
      { cwd: ROOT, encoding: "utf8" },
    );
    if (res.error) {
      console.log(`coverage-gate note: group "${trimmed}" could not run (${res.error.message})`);
      continue;
    }
    if (res.status !== 0) {
      const tail = (res.stderr ?? "").trim().split(/\r?\n/).pop() ?? "";
      console.log(`coverage-gate note: group "${trimmed}" exited ${res.status} — coverage still parsed (test failures fail the test job, not this gate)${tail ? ` (${tail})` : ""}`);
    }
    if (!existsSync(DEFAULT_LCOV)) {
      console.log(`coverage-gate note: group "${trimmed}" produced no lcov file`);
      continue;
    }
    recordLists.push(parseLcov(readFileSync(DEFAULT_LCOV, "utf8"), ROOT));
    ran.push(trimmed);
  }
  return { records: mergeRecords(recordLists), ran };
}

function writeMergedLcov(records: LcovRecord[]): void {
  const lines: string[] = [];
  for (const rec of records) {
    lines.push("TN:");
    lines.push(`SF:${rec.file}`);
    for (const [line, hits] of [...rec.lineHits.entries()].sort((a, b) => a[0] - b[0])) {
      lines.push(`DA:${line},${hits}`);
    }
    lines.push(`LF:${rec.linesFound}`);
    lines.push(`LH:${rec.linesHit}`);
    lines.push("end_of_record");
  }
  mkdirSync(COVERAGE_DIR, { recursive: true });
  writeFileSync(DEFAULT_LCOV, `${lines.join("\n")}\n`);
}

function writeSummary(payload: Record<string, unknown>): void {
  mkdirSync(COVERAGE_DIR, { recursive: true });
  writeFileSync(SUMMARY_PATH, `${JSON.stringify(payload, null, 2)}\n`);
}

function printGate(result: GateResult, thresholdPct: number): void {
  if (result.failures.length > 0) {
    console.error(`coverage-gate FAILED: ${result.failures.length} file(s) below the ${thresholdPct}% line floor`);
    for (const f of result.failures) {
      console.error(`  ${f.file} — ${f.pct.toFixed(1)}% lines (${f.linesHit}/${f.linesFound} hit) — floor is ${thresholdPct}%`);
    }
    console.error("fix: add tests for the file(s) above, or re-freeze with --update-baseline if the low coverage is intentional for now");
    process.exit(1);
  }
  const avg = result.averagePct === null ? "n/a (no new files gated)" : `${result.averagePct.toFixed(1)}%`;
  console.log(`coverage-gate OK: ${result.filesChecked} src file(s) checked, ${result.newFilesGated} new file(s) gated, average ${avg} — floor ${thresholdPct}%`);
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const updateBaseline = args.includes("--update-baseline");
  const replaceBaseline = args.includes("--replace-baseline");
  const groupsEnv = process.env.COVERAGE_GROUPS ?? DEFAULT_GROUPS;
  const groups = groupsEnv.split(",").filter((g) => g.trim().length > 0);
  const lcovOverride = process.env.COVERAGE_LCOV_PATH;
  const skipRun = process.env.COVERAGE_SKIP_RUN === "1" || Boolean(lcovOverride);

  let records: LcovRecord[];
  let ranGroups: string[] = [];
  if (skipRun) {
    const lcovPath = lcovOverride ?? DEFAULT_LCOV;
    if (!existsSync(lcovPath)) {
      console.error(`coverage-gate FAILED: lcov file not found at ${lcovPath} — run the suite with coverage first (or set COVERAGE_LCOV_PATH)`);
      process.exit(1);
    }
    records = parseLcov(readFileSync(lcovPath, "utf8"), ROOT);
  } else {
    const run = runGroups(groups);
    records = run.records;
    ranGroups = run.ran;
    if (records.length === 0) {
      console.error("coverage-gate FAILED: no lcov records were produced by the coverage run(s)");
      process.exit(1);
    }
    writeMergedLcov(records);
  }

  if (updateBaseline || replaceBaseline) {
    const current = loadBaseline(BASELINE_PATH) ?? [];
    const currentSet = new Set(current);
    const coveredSrc = records.filter((r) => r.file.startsWith("src/")).map((r) => r.file);
    if (updateBaseline) {
      const next = [...new Set([...current, ...coveredSrc])].sort();
      const added = next.filter((f) => !currentSet.has(f));
      writeBaseline(BASELINE_PATH, next);
      console.log(`coverage-gate baseline updated: ${current.length} → ${next.length} exempt file(s)${added.length > 0 ? ` — added ${added.length}: ${added.join(", ")}` : ""}`);
    } else {
      const next = [...new Set(coveredSrc)].sort();
      const dropped = current.filter((f) => !next.includes(f));
      writeBaseline(BASELINE_PATH, next);
      console.log(`coverage-gate baseline replaced: ${current.length} → ${next.length} exempt file(s) — now exactly the lcov-covered src file(s)`);
      if (dropped.length > 0) {
        console.log(`  dropped ${dropped.length} previously-exempt file(s): ${dropped.join(", ")}`);
      } else {
        console.log("  nothing dropped — every previous exemption is still covered");
      }
    }
  }

  const exempt = loadBaseline(BASELINE_PATH);
  if (exempt === null) {
    console.error(`coverage-gate FAILED: ${path.relative(ROOT, BASELINE_PATH)} is missing or malformed — freeze it first with: bun scripts/coverage-gate.ts --update-baseline`);
    process.exit(1);
  }

  const result = gateCoverage(records, exempt, THRESHOLD_PCT);
  writeSummary({
    generatedAt: new Date().toISOString(),
    thresholdPct: THRESHOLD_PCT,
    groups: skipRun ? ["(parsed existing lcov)"] : ranGroups,
    filesChecked: result.filesChecked,
    newFilesGated: result.newFilesGated,
    averagePct: result.averagePct === null ? null : Number(result.averagePct.toFixed(2)),
    exemptCount: exempt.length,
    failures: result.failures.map((f) => ({
      file: f.file,
      pct: Number(f.pct.toFixed(2)),
      linesHit: f.linesHit,
      linesFound: f.linesFound,
    })),
  });
  printGate(result, THRESHOLD_PCT);
}

if (import.meta.main) {
  await main();
}
