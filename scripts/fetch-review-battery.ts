import { db } from "../src/lib/db";
import { getFetchAllStatus } from "../src/lib/market-data/data-actions-service";
import { getAutoImportStatus, getSyncStatus } from "../src/lib/market-data/live-import";

function n(x: number): string {
  return x.toLocaleString("en-IN");
}

async function count(model: keyof typeof db): Promise<number | null> {
  try {
    return await (db[model] as { count: (a?: unknown) => Promise<number> }).count();
  } catch {
    return null;
  }
}

async function zombieCheck(
  table: string,
  tickerCol: string,
  allowTickers: string[] = [],
): Promise<{ rows: number; zombies: number; preImport: number; sample: string[] }> {
  try {
    const allowList = allowTickers.length ? `AND "${tickerCol}" NOT IN (${allowTickers.map((t) => `'${t}'`).join(",")})` : "";

    const rows = (await db.$queryRawUnsafe(
      `SELECT COUNT(*) c FROM "${table}" WHERE "${tickerCol}" IS NOT NULL AND "${tickerCol}" <> '' ${allowList} AND "${tickerCol}" NOT IN (SELECT ticker FROM Company) AND "${tickerCol}" NOT IN (SELECT ticker FROM LiveStock)`,
    )) as Array<{ c: number }>;
    const pre = (await db.$queryRawUnsafe(
      `SELECT COUNT(*) c FROM "${table}" WHERE "${tickerCol}" IS NOT NULL AND "${tickerCol}" <> '' ${allowList} AND "${tickerCol}" NOT IN (SELECT ticker FROM Company) AND "${tickerCol}" IN (SELECT ticker FROM LiveStock)`,
    )) as Array<{ c: number }>;
    let sample: string[] = [];
    if (Number(rows[0].c) > 0) {
      sample = (
        (await db.$queryRawUnsafe(
          `SELECT DISTINCT "${tickerCol}" t FROM "${table}" WHERE "${tickerCol}" IS NOT NULL AND "${tickerCol}" <> '' ${allowList} AND "${tickerCol}" NOT IN (SELECT ticker FROM Company) AND "${tickerCol}" NOT IN (SELECT ticker FROM LiveStock) LIMIT 5`,
        )) as Array<{ t: string }>
      ).map((r) => r.t);
    }
    const total = (await db.$queryRawUnsafe(`SELECT COUNT(*) c FROM "${table}"`)) as Array<{ c: number }>;
    return { rows: Number(total[0].c), zombies: Number(rows[0].c), preImport: Number(pre[0].c), sample };
  } catch {
    return { rows: -1, zombies: -1, preImport: -1, sample: [] };
  }
}

async function main(): Promise<void> {
  const st = await getFetchAllStatus();
  console.log("=== FETCH ALL stage snapshot ===");
  console.log(`status=${st.status} stage=${st.stage} startedAt=${st.startedAt} finishedAt=${st.finishedAt}`);
  for (const s of st.stages) {
    console.log(`  ${s.id.padEnd(16)} ${s.status.padEnd(9)} ${s.note ?? ""}`);
  }

  console.log("\n=== AUTO-IMPORT pilot ===");

  console.log("  (process-local view — the detached runner's live sweep is visible in its log heartbeats, not here)");
  const auto = getAutoImportStatus();
  console.log(
    `mode=${auto.mode} cycles=${auto.cycles} companies=${n(auto.companyCount)} verified=${n(auto.verifiedCount)} remaining=${n(auto.remainingCandidates)} givenUp=${auto.givenUp.length}`,
  );
  if (auto.givenUp.length) {
    auto.givenUp.slice(0, 5).forEach((g) => console.log(`  gave up: ${g.ticker} ×${g.attempts} — ${g.error?.slice(0, 80)}`));
  }
  const sync = getSyncStatus();
  console.log(`live-sync: running=${sync.running} phase=${sync.phase} done=${sync.done}/${sync.total} imported=${sync.imported} failed=${sync.failed} lastError=${sync.lastError?.slice(0, 80) ?? "-"}`);

  console.log("\n=== Census ===");
  const models = [
    "liveStock",
    "company",
    "mutualFund",
    "fundNavPoint",
    "stockPricePoint",
    "analystEstimateSnapshot",
    "quarterlyResult",
    "quarterlyBalanceSheetRow",
    "shareholdingSnapshot",
    "marketIndicatorPoint",
    "announcement",
    "sastTrade",
    "corporateActionRow",
    "ipoEvent",
    "bseDeliveryRow",
    "orderWin",
    "ratingActionRow",
    "legalProceedingRow",
    "indexMembershipRow",
    "bulkBlockDeal",
    "fdaApprovalRow",
    "verificationLog",
    "problemLog",
  ] as const;
  for (const m of models) {
    const c = await count(m);
    console.log(`  ${String(m).padEnd(20)} ${c === null ? "(absent)" : n(c)}`);
  }

  console.log("\n=== Zombie crosscheck (rows without a parent Company) ===");
  const zTables: Array<[string, string]> = [
    ["QuarterlyResult", "ticker"],
    ["ShareholdingSnapshot", "ticker"],
    ["AnalystEstimateSnapshot", "ticker"],
    ["StockPricePoint", "ticker"],
    ["SastTrade", "ticker"],
  ];

  for (const [t, col] of zTables) {
    const z = await zombieCheck(t, col, ["NIFTYBEES"]);
    if (z.rows >= 0) {

      const flag = z.zombies > 0 ? "  ← ZOMBIES" : "";
      const preNote = z.preImport > 0 ? ` pre-import=${n(z.preImport)} (sweep backlog)` : "";
      console.log(`  ${t.padEnd(20)} rows=${n(z.rows)} zombies=${n(z.zombies)}${preNote}${z.sample.length ? ` sample=${z.sample.join(",")}` : ""}${flag}`);
    }
  }

  console.log("\n=== Unresolved ProblemLog (grouped) ===");
  try {
    const open = await db.problemLog.findMany({ where: { status: "open" } });
    const groups = new Map<string, number>();
    for (const p of open) {
      const k = `${p.kind} @ ${p.where}`;
      groups.set(k, (groups.get(k) ?? 0) + 1);
    }
    const sorted = [...groups.entries()].sort((a, b) => b[1] - a[1]).slice(0, 15);
    if (!sorted.length) console.log("  (none)");
    for (const [k, c] of sorted) console.log(`  ${String(c).padStart(5)} × ${k}`);
  } catch (e) {
    console.log("  (query failed:", String(e).slice(0, 80), ")");
  }

  console.log("\n=== Fresh problem details (latest 8) ===");
  try {
    const recent = await db.problemLog.findMany({ where: { status: "open" }, orderBy: { createdAt: "desc" }, take: 8 });
    for (const p of recent) {
      console.log(`  ${p.createdAt.toISOString()} [${p.kind}] @ ${p.where} (${p.severity}) — ${p.detail?.slice(0, 140) ?? ""}`);
    }
  } catch {
    console.log("  (none)");
  }
  process.exit(0);
}

void main();
