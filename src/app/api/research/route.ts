import { NextResponse } from "next/server";
import {
  ensureResearchScheduler,
  getResearchStatus,
  getResearchDays,
  getResearchRows,
  getResearchSectors,
  getResearchCompany,
  runDailyResearch,
  type ResearchRowsQuery,
} from "@/lib/research/daily-engine";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    void ensureResearchScheduler().catch(() => {});
    const url = new URL(request.url);
    const view = url.searchParams.get("view") ?? "status";

    if (view === "rows") {

      const depth = url.searchParams.get("depth");
      if (depth != null && depth !== "deep" && depth !== "snapshot") {
        return NextResponse.json({ ok: false, error: "depth must be 'deep' or 'snapshot'" }, { status: 400 });
      }
      const sort = url.searchParams.get("sort");
      const SORTS = ["mcap", "changed", "pe", "dy", "name", "price", "score", "verdict", "change", "w52"] as const;
      if (sort != null && !SORTS.includes(sort as (typeof SORTS)[number])) {
        return NextResponse.json({ ok: false, error: `sort must be one of ${SORTS.join("|")}` }, { status: 400 });
      }
      const dirRaw = url.searchParams.get("dir");
      if (dirRaw != null && dirRaw !== "asc" && dirRaw !== "desc") {
        return NextResponse.json({ ok: false, error: "dir must be asc|desc" }, { status: 400 });
      }
      const q: ResearchRowsQuery = {
        page: Number(url.searchParams.get("page") ?? 1) || 1,
        pageSize: Number(url.searchParams.get("pageSize") ?? 50) || 50,
        search: url.searchParams.get("search") ?? undefined,
        depth: (depth as "deep" | "snapshot" | null) ?? undefined,
        sector: url.searchParams.get("sector") ?? undefined,
        changedOnly: url.searchParams.get("changedOnly") === "1",
        flags: url.searchParams.get("flags") ?? undefined,
        sort: (sort as ResearchRowsQuery["sort"]) ?? undefined,
        dir: (dirRaw as "asc" | "desc" | null) ?? undefined,
      };
      const data = await getResearchRows(q);
      return NextResponse.json(data);
    }

    if (view === "sectors") {
      const sectors = await getResearchSectors();
      return NextResponse.json({ sectors });
    }

    if (view === "company") {
      const ticker = url.searchParams.get("ticker") ?? "";
      if (!ticker) return NextResponse.json({ ok: false, error: "ticker required" }, { status: 400 });
      const row = await getResearchCompany(ticker);
      if (!row) return NextResponse.json({ ok: false, error: "not in research universe" }, { status: 404 });
      return NextResponse.json({ company: row });
    }

    const [status, days] = await Promise.all([getResearchStatus(), getResearchDays(10)]);
    const today = days.find((d) => d.dateKey === status.lastRunDateKey) ?? null;
    return NextResponse.json({ status, today, days });
  } catch (error) {
    console.error("research status error", error);
    return NextResponse.json({ ok: false, error: "Research engine status failed" }, { status: 500 });
  }
}

export async function POST() {
  try {
    void ensureResearchScheduler().catch(() => {});
    const status = await runDailyResearch(true);
    return NextResponse.json({ status });
  } catch (error) {
    console.error("research run error", error);
    return NextResponse.json({ ok: false, error: "Research run failed" }, { status: 500 });
  }
}
