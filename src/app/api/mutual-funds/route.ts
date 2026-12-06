import { NextResponse } from "next/server";
import { readJsonBody, jsonBodyErrorResponse } from "@/lib/api-helpers";
import type { FundSort } from "@/lib/engine/mutual-fund";
import { registryStats } from "@/lib/market-data/source-registry";
import {
  AMFI_IMPORT_MIN_INTERVAL_MS,
  MF_SWEEP_MIN_INTERVAL_MS,
  countDeepSweepPending,
  ensureMutualFundScheduler,
  getMutualFundSchedule,
  getMutualFundState,
  importAmfiMasterList,
  sweepFundById,
  sweepFundDeepDive,
  type FundSweepResult,
  type MutualFundQuery,
} from "@/lib/market-data/mutual-fund-tracker";

export const dynamic = "force-dynamic";

const SORTS: ReadonlySet<string> = new Set([
  "score", "return3y", "return5y", "aum", "expense", "name", "return1y",
  "nav", "risk", "house", "inception",
]);

export async function GET(request: Request) {
  try {
    ensureMutualFundScheduler();
    const url = new URL(request.url);
    const category = (url.searchParams.get("category") ?? "").trim() || null;
    const search = (url.searchParams.get("search") ?? "").trim() || null;
    const tierRaw = (url.searchParams.get("tier") ?? "all").trim();
    const tier: MutualFundQuery["tier"] = tierRaw === "deep" || tierRaw === "listed" ? tierRaw : "all";
    const sortRaw = (url.searchParams.get("sort") ?? "score").trim();
    const sort = (SORTS.has(sortRaw) ? sortRaw : "score") as FundSort;
    const dir = (url.searchParams.get("dir") ?? "desc").trim().toLowerCase() === "asc" ? "asc" : "desc";
    const limit = Math.min(200, Math.max(10, Number(url.searchParams.get("limit") ?? 50) || 50));
    const page = Math.max(1, Number(url.searchParams.get("page") ?? 1) || 1);

    const numOrNull = (key: string): number | null => {
      const raw = (url.searchParams.get(key) ?? "").trim();
      if (!raw) return null;
      const n = Number(raw);
      return Number.isFinite(n) ? n : null;
    };
    const riskLevel = (url.searchParams.get("risk") ?? "").trim() || null;

    const state = await getMutualFundState({
      category,
      search,
      tier,
      sort,
      dir,
      limit,
      offset: (page - 1) * limit,
      aumMinCr: numOrNull("aumMin"),
      aumMaxCr: numOrNull("aumMax"),
      expenseMaxPct: numOrNull("expMax"),
      return3yMinPct: numOrNull("r3yMin"),
      riskLevel,
    });

    let sourceMap: Awaited<ReturnType<typeof registryStats>> | null = null;
    try {
      sourceMap = await registryStats("mf");
    } catch (error) {
      console.error("mutual-funds registryStats failed", error);
    }

    let universeChanges: { dateKey: string; added: Array<{ schemeName: string; amfiCode: string | null }>; removed: Array<{ schemeName: string; amfiCode: string | null }> } | null = null;
    try {
      const { db } = await import("@/lib/db");
      const latestDay = await db.fundUniverseChange.findFirst({ orderBy: { dateKey: "desc" }, select: { dateKey: true } });
      if (latestDay != null) {
        const rows = await db.fundUniverseChange.findMany({
          where: { dateKey: latestDay.dateKey },
          orderBy: { schemeName: "asc" },
          take: 400,
          select: { change: true, schemeName: true, amfiCode: true },
        });
        universeChanges = {
          dateKey: latestDay.dateKey,
          added: rows.filter((r) => r.change === "ADDED").map((r) => ({ schemeName: r.schemeName, amfiCode: r.amfiCode })),
          removed: rows.filter((r) => r.change === "REMOVED").map((r) => ({ schemeName: r.schemeName, amfiCode: r.amfiCode })),
        };
      }
    } catch (error) {
      console.error("mutual-funds universe diff read failed", error);
    }

    return NextResponse.json({
      rows: state.rows,
      stats: state.stats,
      total: state.total,
      categories: state.categories,
      categoryCounts: state.categoryCounts,
      tierCounts: state.tierCounts,
      median3yDeep: state.median3yDeep,
      lastSweepAt: state.lastSweepAt,
      page,
      pageSize: limit,
      sweepMinIntervalMs: MF_SWEEP_MIN_INTERVAL_MS,
      amfiMinIntervalMs: AMFI_IMPORT_MIN_INTERVAL_MS,
      schedule: getMutualFundSchedule(),
      sourceMap,
      universeChanges,
    });
  } catch (error) {
    console.error("mutual-funds error", error);
    return NextResponse.json({ ok: false, error: "Mutual fund tracker failed" }, { status: 500 });
  }
}

const MANUAL_SWEEP_PER_BATCH = 500;

const MANUAL_SWEEP_FALLBACK_BATCHES = 20;

const MANUAL_SWEEP_MAX_BATCHES = 300;

async function runManualDeepSweep(
  force: boolean,
): Promise<FundSweepResult & { queued: { batches: number; perBatch: number; expectedFunds: number | null; expectedFundsExact: boolean } }> {
  const pending = await countDeepSweepPending().catch(() => null);
  const batches = pending == null
    ? MANUAL_SWEEP_FALLBACK_BATCHES
    : Math.min(MANUAL_SWEEP_MAX_BATCHES, Math.max(1, Math.ceil(pending.total / MANUAL_SWEEP_PER_BATCH)));
  const deep = await sweepFundDeepDive({ force, batches, limit: MANUAL_SWEEP_PER_BATCH });
  return {
    ...deep,
    queued: {
      batches,
      perBatch: MANUAL_SWEEP_PER_BATCH,
      expectedFunds: pending?.total ?? null,
      expectedFundsExact: pending != null,
    },
  };
}

export async function POST(request: Request) {
  try {
    let action: "amfi" | "deep" | "fund" | "both" = "both";
    let force = false;
    let fundId: string | null = null;
    try {
      const parsed = await readJsonBody<{ action?: string; force?: boolean; id?: string } | null>(request);
      if (!parsed.ok) return jsonBodyErrorResponse(parsed);
      const body = parsed.body;
      if (body?.action === "amfi" || body?.action === "deep" || body?.action === "fund" || body?.action === "both") {
        action = body.action;
      }
      force = body?.force === true;
      fundId = typeof body?.id === "string" && body.id.length > 0 ? body.id : null;
    } catch (err) {
      console.debug("mutual-funds body defaults:", err);
    }

    if (action === "amfi") {
      const amfi = await importAmfiMasterList({ force });
      return NextResponse.json({ action, amfi });
    }
    if (action === "deep") {

      const deep = await runManualDeepSweep(force);
      return NextResponse.json({ action, deep });
    }
    if (action === "fund") {
      if (!fundId) {
        return NextResponse.json({ ok: false, error: "Missing fund id" }, { status: 400 });
      }
      const fund = await sweepFundById(fundId);
      return NextResponse.json({ action, fund });
    }

    const amfi = await importAmfiMasterList({ force });

    const deep = await runManualDeepSweep(force);
    return NextResponse.json({ action, amfi, deep });
  } catch (error) {
    console.error("mutual-funds sweep error", error);
    return NextResponse.json({ ok: false, error: "Mutual fund sweep failed" }, { status: 500 });
  }
}
