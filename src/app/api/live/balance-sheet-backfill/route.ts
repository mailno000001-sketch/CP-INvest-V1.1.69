import { NextResponse } from "next/server";
import { readJsonBody, jsonBodyErrorResponse } from "@/lib/api-helpers";
import { db } from "@/lib/db";
import { cached, TTL } from "@/lib/market-data/cache";
import { getQuoteSummary, type YahooBalanceSheetYear } from "@/lib/market-data/yahoo";
import { resolveYahooSymbol } from "@/lib/market-data/universe";
import { invalidateCache } from "@/lib/analytics-service";

export const dynamic = "force-dynamic";

async function doRunBackfill(limit: number) {
  const failed: { ticker: string; error: string }[] = [];
  let companiesUpdated = 0;
  let rowsUpdated = 0;
  let processed = 0;

  const G = globalThis as unknown as { __ccBsBackfillExhausted?: Set<string> };
  const exhausted = (G.__ccBsBackfillExhausted ??= new Set<string>());

  const recentFloor = new Date().getUTCFullYear() - 4;
  const candidates = await db.company.findMany({
    where: { financials: { some: { currentAssets: null, year: { gte: recentFloor } } } },
    orderBy: [{ marketCapCr: "desc" }],
    select: { id: true, ticker: true, marketCapCr: true, companyType: true, dataProvenance: true },
  });
  const verified = candidates.filter(
    (c) =>
      ((c.dataProvenance ?? {}) as { confidence?: string }).confidence === "verified" &&

      c.companyType !== "financial",
  );
  const slice = verified.filter((c) => !exhausted.has(c.ticker)).slice(0, limit);

  for (const c of slice) {
    processed++;
    let gotUpdates = false;
    try {
      const resolution = await resolveYahooSymbol(c.ticker).catch(() => null);
      const sym = resolution?.yahooSymbol ?? null;
      if (!sym) {
        failed.push({ ticker: c.ticker, error: "yahoo symbol unresolved" });
        exhausted.add(c.ticker);
      } else {

        const summary = await cached(`sum:${sym}`, TTL.fundamentals, () => getQuoteSummary(sym));
        const bs: YahooBalanceSheetYear[] = summary.value.balanceSheet ?? [];
        if (bs.length) {
          const byYear = new Map<number, YahooBalanceSheetYear>();
          for (const b of bs) byYear.set(b.year, b);

          const nullRows = await db.financialYear.findMany({
            where: { companyId: c.id, currentAssets: null, year: { gte: recentFloor } },
            select: { id: true, year: true, currentAssets: true, currentLiabilities: true, inventory: true, sourceRef: true },
          });
          const updates: Promise<unknown>[] = [];
          for (const row of nullRows) {
            const b = byYear.get(row.year);
            if (!b) continue;
            const data: { currentAssets?: number; currentLiabilities?: number; inventory?: number; sourceRef?: string } = {};
            if (row.currentAssets == null && b.currentAssetsCr != null) data.currentAssets = b.currentAssetsCr;
            if (row.currentLiabilities == null && b.currentLiabilitiesCr != null) data.currentLiabilities = b.currentLiabilitiesCr;
            if (row.inventory == null && b.inventoryCr != null) data.inventory = b.inventoryCr;
            if (!Object.keys(data).length) continue;

            const stamp = "Yahoo balance sheet (CA/CL/inventory)";
            data.sourceRef = row.sourceRef
              ? row.sourceRef.includes(stamp)
                ? row.sourceRef
                : `${row.sourceRef} + ${stamp}`
              : stamp;
            updates.push(db.financialYear.update({ where: { id: row.id }, data }));
          }
          if (updates.length) {
            await Promise.all(updates);
            rowsUpdated += updates.length;
            companiesUpdated++;
            gotUpdates = true;

            const prov = (c.dataProvenance ?? {}) as { methodology?: string };
            const methodology = prov.methodology ?? "";
            if (!methodology.includes("Yahoo Finance balance-sheet history")) {
              await db.company
                .update({
                  where: { id: c.id },
                  data: {
                    dataProvenance: {
                      ...(prov as Record<string, unknown>),
                      methodology:
                        methodology +
                        " Current-asset/liability/inventory split (CA/CL) filled from Yahoo Finance balance-sheet history where screener.in is silent; screener values stay primary.",
                    },
                  },
                })
                .catch(() => undefined);
            }
          }
        } else {
          failed.push({ ticker: c.ticker, error: "no Yahoo balance-sheet data" });
          exhausted.add(c.ticker);
        }
      }
    } catch (e) {
      failed.push({ ticker: c.ticker, error: e instanceof Error ? e.message : String(e) });
      exhausted.add(c.ticker);
    }
    if (!gotUpdates) exhausted.add(c.ticker);

    await new Promise((r) => setTimeout(r, 150));
  }

  if (rowsUpdated > 0) invalidateCache();

  const nullCaRowsAfter = await db.financialYear.count({ where: { currentAssets: null } });
  return {
    ok: true as const,
    processed,
    companiesUpdated,
    rowsUpdated,
    failed,
    failedCount: failed.length,
    companiesRemaining: Math.max(verified.length - exhausted.size, 0),
    nullCaRowsAfter,
  };
}

function runBackfill(limit: number): Promise<Awaited<ReturnType<typeof doRunBackfill>>> {
  const G = globalThis as unknown as { __ccBalanceSheetBackfill?: Promise<Awaited<ReturnType<typeof doRunBackfill>>> | null };
  if (G.__ccBalanceSheetBackfill) return G.__ccBalanceSheetBackfill;
  const run = doRunBackfill(limit);
  G.__ccBalanceSheetBackfill = run.finally(() => {
    G.__ccBalanceSheetBackfill = null;
  });
  return run;
}

export async function GET(request: Request) {
  try {
    const { searchParams } = new URL(request.url);
    const raw = Number(searchParams.get("limit") ?? "150");
    const limit = Number.isFinite(raw) ? Math.min(Math.max(Math.trunc(raw), 1), 400) : 150;
    return NextResponse.json(await runBackfill(limit));
  } catch (error) {
    console.error("balance-sheet backfill error", error);
    return NextResponse.json({ ok: false, error: error instanceof Error ? error.message : String(error) }, { status: 500 });
  }
}

export async function POST(request: Request) {
  try {
    const { searchParams } = new URL(request.url);
    let raw = Number(searchParams.get("limit") ?? "150");
    try {
      const parsed = await readJsonBody<{ limit?: number } | null>(request);
      if (!parsed.ok) return jsonBodyErrorResponse(parsed);
      const body = parsed.body;
      if (body && typeof body.limit === "number") raw = body.limit;
    } catch {
    }
    const limit = Number.isFinite(raw) ? Math.min(Math.max(Math.trunc(raw), 1), 400) : 150;
    return NextResponse.json(await runBackfill(limit));
  } catch (error) {
    console.error("balance-sheet backfill error", error);
    return NextResponse.json({ ok: false, error: error instanceof Error ? error.message : String(error) }, { status: 500 });
  }
}
