#!/usr/bin/env node

import { writeFileSync, mkdirSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

const dirUrl = new URL("../src/lib/market-data/data-source-directory.ts", import.meta.url);

let DIRECTORY;
try {
  const mod = await import(pathToFileURL(dirUrl.pathname).href);
  DIRECTORY = mod.DATA_SOURCE_DIRECTORY;
} catch {
  console.error("Run with bun (bun scripts/scan-sources.mjs) — the directory module is TypeScript.");
  process.exit(1);
}

const TIMEOUT_MS = 10_000;
const results = [];

for (const site of DIRECTORY) {
  const started = Date.now();
  let status = null;
  let latencyMs = null;
  let finalHost = null;
  let error = null;
  let ok = false;
  try {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
    const res = await fetch(site.url, {
      method: "GET",
      redirect: "follow",
      signal: ctrl.signal,
      headers: {

        "User-Agent":
          "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36",
        Accept: "text/html,application/xhtml+xml,application/json;q=0.9,*/*;q=0.8",
      },
    });
    clearTimeout(t);
    status = res.status;
    ok = res.ok;
    finalHost = new URL(res.url).hostname;

    await res.arrayBuffer().catch(() => null);
  } catch (e) {
    error = e instanceof Error ? (e.name === "AbortError" ? `timeout>${TIMEOUT_MS}ms` : e.message) : String(e);
  }
  latencyMs = Date.now() - started;
  results.push({
    id: site.id,
    name: site.name,
    url: site.url,
    category: site.category,
    integration: site.integration,
    httpStatus: status,
    reachable: ok,
    latencyMs,
    finalHost,
    error,
  });
  const mark = ok ? "OK " : status ? `${status}` : "ERR";
  console.log(
    `${String(results.length).padStart(2)}/${DIRECTORY.length} ${mark.padEnd(3)} ${String(latencyMs).padStart(5)}ms  ${site.id.padEnd(22)} ${site.url}${error ? "  — " + error : ""}`,
  );
}

const summary = {
  scannedAt: new Date().toISOString(),
  from: "sandbox datacenter IP",
  total: results.length,
  reachable: results.filter((r) => r.reachable).length,
  blocked: results.filter((r) => r.httpStatus === 403 || r.httpStatus === 401 || r.httpStatus === 419).length,
  unreachable: results.filter((r) => !r.reachable && !r.httpStatus).length,
};

const out = { summary, results };
const jsonArg = process.argv.indexOf("--json");
const outPath = jsonArg >= 0 ? process.argv[jsonArg + 1] : "tool-results/source-scan.json";
mkdirSync(path.dirname(outPath), { recursive: true });
writeFileSync(outPath, JSON.stringify(out, null, 2));
console.log("\n--- SUMMARY ---");
console.log(JSON.stringify(summary, null, 2));
console.log(`written: ${outPath}`);
