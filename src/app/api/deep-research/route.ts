import { NextResponse } from "next/server";
import { getDeepResearch, getDeepResearchCached } from "@/lib/market-data/ai-deep-research";
import { readJsonBody, jsonBodyErrorResponse } from "@/lib/api-helpers";

export const dynamic = "force-dynamic";

const TICKER_RE = /^[A-Z0-9.\-&]{1,32}$/;

function normalizeTicker(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const t = raw.trim().toUpperCase();
  return TICKER_RE.test(t) ? t : null;
}

export async function GET(request: Request) {
  try {
    const url = new URL(request.url);
    const ticker = normalizeTicker(url.searchParams.get("ticker"));
    if (!ticker) {
      return NextResponse.json({ ok: false, error: "Missing or invalid ?ticker" }, { status: 400 });
    }
    const cached = await getDeepResearchCached(ticker);
    if (cached.status === "hit" && cached.research) {
      return NextResponse.json({
        ok: true,
        cached: true,
        ageDays: cached.ageDays,
        layer: cached.cacheLayer,
        research: cached.research,
      });
    }
    return NextResponse.json(
      { ok: true, cached: false, ageDays: null, layer: null, research: null },
      { status: 202 },
    );
  } catch (error) {
    console.error("deep-research cached read error", (error as Error).message?.slice(0, 200));
    return NextResponse.json({ ok: false, error: "Deep research read failed" }, { status: 500 });
  }
}

export async function POST(request: Request) {
  try {
    const parsed = await readJsonBody<{ ticker?: unknown }>(request, { fallback: {} });
    if (!parsed.ok) return jsonBodyErrorResponse(parsed);
    const ticker = normalizeTicker(parsed.body.ticker);
    if (!ticker) {
      return NextResponse.json({ ok: false, error: "Missing or invalid body { ticker }" }, { status: 400 });
    }
    const research = await getDeepResearch(ticker);
    return NextResponse.json(research);
  } catch (error) {
    console.error("deep-research error", (error as Error).message?.slice(0, 200));
    return NextResponse.json({ ok: false, error: "Deep research failed" }, { status: 500 });
  }
}
