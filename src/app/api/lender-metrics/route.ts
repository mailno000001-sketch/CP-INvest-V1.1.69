import { NextResponse } from "next/server";
import { readJsonBody, jsonBodyErrorResponse } from "@/lib/api-helpers";
import { db } from "@/lib/db";
import { fetchLenderMetrics, planLenderSweep, readLenderMetrics, sweepLenderMetrics, SWEEP_WAVE_SIZE } from "@/lib/market-data/lender-metrics";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    const url = new URL(request.url);
    const ticker = (url.searchParams.get("ticker") ?? "").trim().toUpperCase();
    if (!ticker) {
      return NextResponse.json({ ok: false, error: "Missing ?ticker= — e.g. /api/lender-metrics?ticker=HDFCBANK" }, { status: 400 });
    }
    const read = await readLenderMetrics(ticker);
    if (!read.latest) {
      return NextResponse.json({
        ticker,
        latest: null,
        history: [],
        note: `No lender-metrics snapshot captured for ${ticker} yet — use the FETCH METRICS button (manual; nothing is ever fetched automatically).`,
      });
    }
    return NextResponse.json(read);
  } catch (err) {
    console.error("[api/lender-metrics] GET failed:", err);
    return NextResponse.json({ ok: false, error: "Could not read the stored lender metrics. Try again in a moment." }, { status: 500 });
  }
}

export async function POST(request: Request) {
  try {
    const parsed = await readJsonBody<{ ticker?: unknown; sweep?: unknown }>(request);
    if (!parsed.ok) return jsonBodyErrorResponse(parsed);
    const body = parsed.body;
    const sweep = body.sweep === true;
    const ticker = typeof body.ticker === "string" ? body.ticker.trim().toUpperCase() : "";

    if (!sweep && !ticker) {
      return NextResponse.json({ ok: false, error: "Send {\"ticker\": \"HDFCBANK\"} (one company) or {\"sweep\": true} (the polite lender wave)." }, { status: 400 });
    }
    if (sweep && ticker) {
      return NextResponse.json({ ok: false, error: "Send either a ticker or sweep:true — not both." }, { status: 400 });
    }

    if (ticker) {

      const result = await fetchLenderMetrics(ticker);
      return NextResponse.json({
        started: true,
        mode: "single",
        result,
        read: await readLenderMetrics(ticker),
      });
    }

    const plan = await planLenderSweep();
    const financialCount = await db.company.count({ where: { companyType: "financial" } });
    const wave = await sweepLenderMetrics();
    return NextResponse.json({
      started: true,
      mode: "sweep",
      universe: { total: plan.total, financialCompanyCount: financialCount },
      waveSize: SWEEP_WAVE_SIZE,
      ...wave,
      note:
        wave.note +
        " This wave ran synchronously and can take a while (one web search + one AI extraction per company, polite gaps) — nothing is ever fetched automatically.",
    });
  } catch (err) {
    console.error("[api/lender-metrics] POST failed:", err);
    return NextResponse.json({ ok: false, error: "The lender fetch failed — see the server log. No data was written." }, { status: 500 });
  }
}
