import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";

const ROOT = path.resolve(import.meta.dir, "..");
const BUDGET_PATH = path.join(ROOT, "perf-budget.json");
const ALLOWED_GROWTH = 1.10;

export interface BudgetSection {
  ttfbMs: number;
  pageWeightBytes: number;
  jsChunkCount: number;
  bundleBytes?: number;
}

export type Mode = "live" | "build";

export function parseArgs(argv: string[]): { mode: Mode; updateBaseline: boolean; updateIfMissing: boolean; baseUrl: string } {
  const args = argv.slice(2);
  const modeArg = args.find((a) => a.startsWith("--mode="));
  const mode: Mode = modeArg?.slice("--mode=".length) === "build" ? "build" : "live";
  const baseUrlArg = args.find((a) => a.startsWith("--base-url="));
  const baseUrl = baseUrlArg?.slice("--base-url=".length) ?? process.env.BASE_URL ?? "http://localhost:3000";
  return {
    mode,
    updateBaseline: args.includes("--update-baseline"),
    updateIfMissing: args.includes("--update-baseline-if-missing"),
    baseUrl: baseUrl.replace(/\/$/, ""),
  };
}

export function extractAssetUrls(html: string, baseUrl: string): { scripts: string[]; stylesheets: string[] } {
  const scripts: string[] = [];
  for (const tag of html.match(/<script\b[^>]*>/g) ?? []) {
    const m = tag.match(/\bsrc=["']([^"']+)["']/);
    if (!m || !m[1]) continue;
    scripts.push(m[1]);
  }
  const stylesheets: string[] = [];
  for (const tag of html.match(/<link\b[^>]*>/g) ?? []) {
    if (!/\brel=["']stylesheet["']/.test(tag)) continue;
    const m = tag.match(/\bhref=["']([^"']+)["']/);
    if (!m || !m[1]) continue;
    stylesheets.push(m[1]);
  }
  const resolve = (u: string): string => new URL(u, `${baseUrl}/`).toString();
  return {
    scripts: [...new Set(scripts.filter((u) => !/^(data|blob):/.test(u)).map(resolve))],
    stylesheets: [...new Set(stylesheets.filter((u) => !/^(data|blob):/.test(u)).map(resolve))],
  };
}

export function median(xs: number[]): number {
  if (xs.length === 0) throw new Error("median of an empty list");
  const sorted = [...xs].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
}

export function directoryBytes(dir: string): number | null {
  if (!existsSync(dir)) return null;
  let total = 0;
  const visit = (d: string): void => {
    for (const entry of readdirSync(d, { withFileTypes: true })) {
      const full = path.join(d, entry.name);
      if (entry.isDirectory()) visit(full);
      else if (entry.isFile()) total += statSync(full).size;
    }
  };
  visit(dir);
  return total;
}

export async function measureLive(baseUrl: string): Promise<{ ttfbMs: number; pageWeightBytes: number; jsChunkCount: number }> {
  const ttfbs: number[] = [];
  for (let i = 0; i < 3; i++) {
    const t0 = Date.now();
    const res = await fetch(`${baseUrl}/`);
    if (!res.ok) throw new Error(`GET ${baseUrl}/ returned HTTP ${res.status}`);
    ttfbs.push(Date.now() - t0);
    await res.body?.cancel();
  }
  const htmlRes = await fetch(`${baseUrl}/`);
  if (!htmlRes.ok) throw new Error(`GET ${baseUrl}/ returned HTTP ${htmlRes.status}`);
  const html = await htmlRes.text();
  const { scripts, stylesheets } = extractAssetUrls(html, baseUrl);
  let pageWeightBytes = 0;
  for (const url of [...scripts, ...stylesheets]) {
    const asset = await fetch(url);
    if (!asset.ok) continue;
    const lenHeader = asset.headers.get("content-length");
    if (lenHeader != null && /^\d+$/.test(lenHeader)) {
      pageWeightBytes += Number(lenHeader);
      await asset.body?.cancel();
    } else {
      const buf = await asset.arrayBuffer();
      pageWeightBytes += buf.byteLength;
    }
  }
  return {
    ttfbMs: median(ttfbs),
    pageWeightBytes,
    jsChunkCount: scripts.length,
  };
}

export function measureBundleBytes(): number | null {
  const staticDir = path.join(ROOT, ".next", "static");
  const standaloneStatic = path.join(ROOT, ".next", "standalone", ".next", "static");
  const a = directoryBytes(staticDir);
  const b = directoryBytes(standaloneStatic);
  if (a === null && b === null) return null;
  return (a ?? 0) + (b ?? 0);
}

export function loadBudget(): Record<string, BudgetSection | null> | null {
  if (!existsSync(BUDGET_PATH)) return null;
  try {
    return JSON.parse(readFileSync(BUDGET_PATH, "utf8")) as Record<string, BudgetSection | null>;
  } catch {
    return null;
  }
}

export function saveBudget(budget: Record<string, BudgetSection | null>): void {
  const normalized: Record<string, BudgetSection | null> = {
    live: budget.live ?? null,
    build: budget.build ?? null,
  };
  writeFileSync(BUDGET_PATH, `${JSON.stringify(normalized, null, 2)}\n`);
}

export function metricNames(section: BudgetSection): string[] {
  return section.bundleBytes === undefined
    ? ["ttfbMs", "pageWeightBytes", "jsChunkCount"]
    : ["ttfbMs", "pageWeightBytes", "jsChunkCount", "bundleBytes"];
}

export function enforceBudget(actual: BudgetSection, baseline: BudgetSection): { failures: string[]; lines: string[] } {
  const failures: string[] = [];
  const lines: string[] = [];
  for (const name of metricNames(baseline)) {
    const a = actual[name as keyof BudgetSection] as number | undefined;
    const b = baseline[name as keyof BudgetSection] as number | undefined;
    if (typeof a !== "number" || typeof b !== "number") continue;
    const budget = Math.round(b * ALLOWED_GROWTH);
    const headroomPct = ((budget - a) / budget) * 100;
    if (a > budget) {
      failures.push(`${name}: actual ${a.toLocaleString("en-IN")} vs budget ${budget.toLocaleString("en-IN")} (baseline ${b.toLocaleString("en-IN")} × ${ALLOWED_GROWTH}) — over by ${(a - budget).toLocaleString("en-IN")}`);
    } else {
      lines.push(`perf-budget ${name}: ${a.toLocaleString("en-IN")} (budget ${budget.toLocaleString("en-IN")}, ${headroomPct.toFixed(1)}% headroom)`);
    }
  }
  return { failures, lines };
}

async function main(): Promise<void> {
  const { mode, updateBaseline, updateIfMissing, baseUrl } = parseArgs(process.argv);
  const measured = await measureLive(baseUrl);
  const section: BudgetSection =
    mode === "build"
      ? { ...measured, bundleBytes: measureBundleBytes() ?? 0 }
      : { ...measured };
  if (mode === "build" && section.bundleBytes === 0) {
    console.error("perf-budget FAILED: build mode needs .next/static or .next/standalone/.next/static to exist — run the production build first");
    process.exit(1);
  }

  const budget = loadBudget() ?? {};
  const existing = budget[mode] ?? null;
  if (updateBaseline || (updateIfMissing && existing === null)) {
    if (updateBaseline) {
      const old = existing === null ? null : metricNames(existing).map((k) => `${k}=${existing[k as keyof BudgetSection]}`).join(" ");
      console.log(`perf-budget baseline (${mode}) old: ${old ?? "(none)"} → new: ttfbMs=${section.ttfbMs} pageWeightBytes=${section.pageWeightBytes} jsChunkCount=${section.jsChunkCount}${section.bundleBytes !== undefined ? ` bundleBytes=${section.bundleBytes}` : ""}`);
    } else {
      console.log(`perf-budget note: no ${mode} baseline existed — recorded it now; commit perf-budget.json so later runs enforce it`);
    }
    budget[mode] = section;
    saveBudget(budget);
    process.exit(0);
  }

  if (existing === null) {
    console.error(`perf-budget FAILED: no ${mode} section in ${path.relative(ROOT, BUDGET_PATH)} — record it first with --update-baseline (or --update-baseline-if-missing in CI, then commit the file)`);
    process.exit(1);
  }

  const { failures, lines } = enforceBudget(section, existing);
  if (failures.length > 0) {
    console.error(`perf-budget FAILED (${mode}): ${failures.length} metric(s) over the ${Math.round((ALLOWED_GROWTH - 1) * 100)}% allowance`);
    for (const f of failures) console.error(`  ${f}`);
    process.exit(1);
  }
  for (const line of lines) console.log(line);
  console.log(`perf-budget OK (${mode}) against ${baseUrl}: all metrics within ${Math.round((ALLOWED_GROWTH - 1) * 100)}% of baseline`);
}

if (import.meta.main) {
  await main();
}
