import { NextResponse } from "next/server";
import { readJsonBody, jsonBodyErrorResponse } from "@/lib/api-helpers";
import { db } from "@/lib/db";
import { getScreenerData, persistShareholdingSnapshots, type ParsedShareholdingSnapshot } from "@/lib/market-data/screener";

export const dynamic = "force-dynamic";

interface ShareholdingRow {
  quarterLabel: string;
  promoterPct: number | null;
  fiiPct: number | null;
  diiPct: number | null;

  mutualFundsPct: number | null;
  govtPct: number | null;
  publicPct: number | null;
  pledgePct: number | null;
  shareholdersCount: number | null;
  sourceUrl: string | null;
  capturedAt: string;
}

const MONTH_NUM: Record<string, number> = {
  jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6,
  jul: 7, aug: 8, sep: 9, sept: 9, oct: 10, nov: 11, dec: 12,
};

function quarterSortKey(label: string): string | null {
  const m = label.trim().match(/^([A-Za-z]{3,4})[\s'’]*(\d{4})$/);
  if (!m) return null;
  const month = MONTH_NUM[m[1]!.toLowerCase()];
  if (!month) return null;
  return `${m[2]}-${String(month).padStart(2, "0")}`;
}

async function readState(ticker: string) {
  const rows = await db.shareholdingSnapshot.findMany({
    where: { ticker },
    orderBy: { capturedAt: "asc" },
  });

  const sorted = [...rows].sort((a, b) => {
    const ka = quarterSortKey(a.quarterLabel) ?? "0000-00";
    const kb = quarterSortKey(b.quarterLabel) ?? "0000-00";
    return ka.localeCompare(kb);
  });
  const history: ShareholdingRow[] = sorted.map((r) => ({
    quarterLabel: r.quarterLabel,
    promoterPct: r.promoterPct,
    fiiPct: r.fiiPct,
    diiPct: r.diiPct,
    mutualFundsPct: r.mutualFundsPct,
    govtPct: r.govtPct,
    publicPct: r.publicPct,
    pledgePct: r.pledgePct,
    shareholdersCount: r.shareholdersCount,
    sourceUrl: r.sourceUrl,
    capturedAt: r.capturedAt.toISOString(),
  }));
  const latest = history.length ? history[history.length - 1]! : null;

  const back = Math.min(4, history.length - 1);
  let deltas: Record<string, number | null> | null = null;
  if (latest && back >= 1) {
    const prev = history[history.length - 1 - back]!;
    const fields: Array<keyof ParsedShareholdingSnapshot> = [
      "promoterPct", "fiiPct", "diiPct", "mutualFundsPct", "govtPct", "publicPct", "shareholdersCount",
    ];
    deltas = {};
    for (const f of fields) {
      const a = latest[f as keyof ShareholdingRow] as number | null;
      const b = prev[f as keyof ShareholdingRow] as number | null;
      deltas[f] = a != null && b != null ? Math.round(((a - b) + Number.EPSILON) * 100) / 100 : null;
    }
  }
  return { history, latest, deltas, quartersCompared: history.length >= 2 ? back : null };
}

export async function GET(request: Request) {
  try {
    const url = new URL(request.url);
    const ticker = (url.searchParams.get("ticker") ?? "").trim().toUpperCase();
    if (!ticker) return NextResponse.json({ ok: false, error: "Missing ?ticker" }, { status: 400 });
    const company = await db.company.findUnique({ where: { ticker }, select: { name: true } });
    if (!company) {
      return NextResponse.json({ ok: false, error: `Unknown ticker: ${ticker} — no company stored locally.` }, { status: 404 });
    }
    const state = await readState(ticker);
    return NextResponse.json({
      ticker,
      companyName: company.name,
      ...state,
      note:
        state.history.length === 0
          ? "No shareholding quarters stored yet — click REFRESH to fetch this company's screener.in shareholding pattern (one page fetch)."
          : null,
    });
  } catch (error) {
    console.error("shareholding GET error", error);
    return NextResponse.json({ ok: false, error: "Shareholding read failed" }, { status: 500 });
  }
}

export async function POST(request: Request) {
  try {
    const parsed = await readJsonBody<{ ticker?: string }>(request, { fallback: {} });
    if (!parsed.ok) return jsonBodyErrorResponse(parsed);
    const body = parsed.body;
    const ticker = (body.ticker ?? "").trim().toUpperCase();
    if (!ticker) return NextResponse.json({ ok: false, error: "Missing {ticker}" }, { status: 400 });
    const company = await db.company.findUnique({ where: { ticker }, select: { name: true } });
    if (!company) {
      return NextResponse.json({ ok: false, error: `Unknown ticker: ${ticker} — no company stored locally.` }, { status: 404 });
    }

    const sd = await getScreenerData(ticker);
    if (!sd.shareholding) {
      return NextResponse.json(
        {
          ticker,
          companyName: company.name,
          ...(await readState(ticker)),
          fetch: { ok: false, reason: `screener.in served no shareholding table for ${ticker} this pass.` },
        },
        { status: 200 },
      );
    }
    const persist = await persistShareholdingSnapshots(ticker, sd.shareholding, sd.url);
    return NextResponse.json({
      ticker,
      companyName: company.name,
      ...(await readState(ticker)),
      fetch: {
        ok: persist.ok,
        quartersOnPage: sd.shareholding.periods.length,
        written: persist.written,
        updated: persist.updated,
        unchanged: persist.unchanged,
        promoterPledgeApplied: persist.promoterPledgeApplied,
      },
    });
  } catch (error) {
    console.error("shareholding POST error", error);
    return NextResponse.json(
      { ok: false, error: `Shareholding refresh failed: ${(error as Error).message?.slice(0, 160) ?? "unknown error"}` },
      { status: 502 },
    );
  }
}
