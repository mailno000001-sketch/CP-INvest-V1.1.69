import { readdirSync } from "node:fs";
import { join } from "node:path";

const BASE = "http://localhost:3000";
const API_ROOT = "src/app/api";

function walkRoutes(dir: string, acc: string[] = []): string[] {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) walkRoutes(p, acc);
    else if (e.isFile() && e.name === "route.ts") acc.push(p);
  }
  return acc;
}

function urlFor(routeFile: string): string {
  let rel = routeFile.slice(routeFile.indexOf(API_ROOT) + API_ROOT.length).replace(/\/route\.ts$/, "");

  rel = rel.replace(/\[([^\]]+)\]/g, (_m, name: string) => {
    const n = String(name).toLowerCase();
    if (n.includes("symbol") || n.includes("ticker")) return "RELIANCE";
    return "1";
  });
  return rel === "" ? "/api" : `/api${rel}`;
}

interface Row {
  route: string;
  url: string;
  status: number | null;
  ms: number;
  bodyBytes: number;
  verdict: "PASS" | "ALIVE-405" | "ALIVE-4XX" | "FAIL-5XX" | "FAIL-CONN";
  note: string;
}

async function probeOnce(url: string, timeoutMs: number): Promise<{ res: Response | null; ms: number }> {
  const ac = new AbortController();
  const t = setTimeout(() => ac.abort(), timeoutMs);
  const start = performance.now();
  try {
    const res = await fetch(BASE + url, { signal: ac.signal, redirect: "manual" });
    return { res, ms: Math.round(performance.now() - start) };
  } catch {
    return { res: null, ms: Math.round(performance.now() - start) };
  } finally {
    clearTimeout(t);
  }
}

async function main() {
  const routes = walkRoutes(API_ROOT).sort();
  console.log(`[api-smoke] ${routes.length} route files discovered`);
  const rows: Row[] = [];
  const t0 = Date.now();

  for (let i = 0; i < routes.length; i++) {
    const url = urlFor(routes[i]);
    let { res, ms } = await probeOnce(url, 25_000);

    if (!res) {
      await new Promise((r) => setTimeout(r, 3500));
      ({ res, ms } = await probeOnce(url, 25_000));
    }
    let bodyBytes = 0;
    let note = "";
    let status: number | null = res ? res.status : null;
    if (res) {
      try {
        const text = await res.text();
        bodyBytes = text.length;
        note = text.slice(0, 60).replace(/\s+/g, " ");
      } catch {
        note = "body-read-error";
      }
    } else {
      note = "connection failed after retry";
      status = null;
    }
    let verdict: Row["verdict"] = "FAIL-CONN";
    if (status == null) verdict = "FAIL-CONN";
    else if (status < 400 || status === 405) verdict = status === 405 ? "ALIVE-405" : "PASS";
    else if (status < 500) verdict = "ALIVE-4XX";
    else verdict = "FAIL-5XX";

    rows.push({ route: routes[i].slice(routes[i].indexOf(API_ROOT)), url, status, ms, bodyBytes, verdict, note });
    const tag = verdict === "PASS" ? "ok" : verdict === "FAIL-CONN" || verdict === "FAIL-5XX" ? "!!" : "~~";
    console.log(`[${tag}] ${String(status ?? "----").padStart(4)} ${String(ms).padStart(7)}ms ${String(bodyBytes).padStart(8)}B ${url}`);

    if (i % 10 === 9) await new Promise((r) => setTimeout(r, 700));
  }

  const summary = {
    scannedAt: new Date().toISOString(),
    totalMs: Date.now() - t0,
    routes: rows.length,
    pass: rows.filter((r) => r.verdict === "PASS").length,
    alive405: rows.filter((r) => r.verdict === "ALIVE-405").length,
    alive4xx: rows.filter((r) => r.verdict === "ALIVE-4XX").length,
    fail5xx: rows.filter((r) => r.verdict === "FAIL-5XX").length,
    failConn: rows.filter((r) => r.verdict === "FAIL-CONN").length,
    rows,
  };
  await Bun.write("/tmp/api-smoke.json", JSON.stringify(summary, null, 2));
  console.log("\n=== API SMOKE SUMMARY ===");
  console.log(
    `total=${summary.routes} PASS=${summary.pass} ALIVE-405=${summary.alive405} ALIVE-4XX=${summary.alive4xx} FAIL-5XX=${summary.fail5xx} FAIL-CONN=${summary.failConn} in ${((Date.now() - t0) / 1000).toFixed(0)}s`,
  );
  const bad = rows.filter((r) => r.verdict === "FAIL-5XX" || r.verdict === "FAIL-CONN");
  if (bad.length) {
    console.log("FAILING ROUTES:");
    for (const r of bad) console.log(`  ${r.verdict} ${r.status ?? "--"} ${r.url} :: ${r.note}`);
  }
}

main().catch((e) => {
  console.error("[api-smoke] fatal:", e);
  process.exit(1);
});
