import { NextResponse } from "next/server";
import { readJsonBody, jsonBodyErrorResponse } from "@/lib/api-helpers";
import { db } from "@/lib/db";
import { ensureResearchScheduler } from "@/lib/research/daily-engine";

export const dynamic = "force-dynamic";

export interface WatchRow {
  ticker: string;
  name: string;
  note: string | null;
  addedAt: string;

  price: number | null;
  changePct: number | null;
  marketCapCr: number | null;
  pe: number | null;
  depth: "deep" | "snapshot" | null;
  verdict: string | null;
  score: number | null;
  flags: string[];

  latestAnnouncement: { category: string; title: string; dateKey: string } | null;
}

export interface WatchFundRow {
  id: string;
  schemeName: string;
  fundHouse: string | null;
  category: string | null;
  tier: "deep" | "listed";
  nav: number | null;
  navDate: string | null;
  return1yPct: number | null;
  return3yCagrPct: number | null;
  return5yCagrPct: number | null;
  aumCr: number | null;
  fundScore: number | null;
  note: string | null;
  addedAt: string;
}

export async function GET() {
  try {
    void ensureResearchScheduler().catch(() => {});
    const items = await db.watchlistItem.findMany({ orderBy: { addedAt: "asc" } });
    if (items.length === 0) return NextResponse.json({ rows: [] as WatchRow[], fundRows: [] as WatchFundRow[] });

    const stockItems = items.filter((i) => i.kind !== "FUND");
    const fundItems = items.filter((i) => i.kind === "FUND");

    const tickers = stockItems.map((i) => i.ticker);

    const [research, announcements] = await Promise.all([
      db.researchResult.findMany({ where: { ticker: { in: tickers } } }),
      db.announcement.findMany({
        where: { ticker: { in: tickers } },
        orderBy: { occurredAt: "desc" },
        distinct: ["ticker"],
        select: { ticker: true, category: true, title: true, dateKey: true },
      }),
    ]);
    const researchByTicker = new Map(research.map((r) => [r.ticker, r] as const));
    const latestAnnByTicker = new Map<string, { category: string; title: string; dateKey: string; ticker: string }>();
    for (const a of announcements) {
      if (!latestAnnByTicker.has(a.ticker)) latestAnnByTicker.set(a.ticker, a);
    }

    const rows: WatchRow[] = stockItems.map((i) => {
      const r = researchByTicker.get(i.ticker);
      let flags: string[] = [];
      if (r?.flagsJson) {
        try {
          flags = JSON.parse(r.flagsJson) as string[];
        } catch {
        }
      }
      const ann = latestAnnByTicker.get(i.ticker) ?? null;
      return {
        ticker: i.ticker,
        name: i.name,
        note: i.note,
        addedAt: i.addedAt.toISOString(),
        price: r?.price ?? null,
        changePct: r?.changePct ?? null,
        marketCapCr: r?.marketCapCr ?? null,
        pe: r?.pe ?? null,
        depth: (r?.depth as "deep" | "snapshot" | undefined) ?? null,
        verdict: r?.verdict ?? null,
        score: r?.score ?? null,
        flags,
        latestAnnouncement: ann ? { category: ann.category, title: ann.title, dateKey: ann.dateKey } : null,
      };
    });

    let fundRows: WatchFundRow[] = [];
    if (fundItems.length) {
      const funds = await db.mutualFund.findMany({
        where: { id: { in: fundItems.map((i) => i.ticker) } },
      });
      const fundById = new Map<string, (typeof funds)[number]>(funds.map((f) => [f.id, f] as const));
      const noteById = new Map(fundItems.map((i) => [i.ticker, i]));
      fundRows = fundItems
        .map((i) => {
          const f = fundById.get(i.ticker);
          if (!f) return null;
          const note = noteById.get(i.ticker);
          return {
            id: f.id,
            schemeName: f.schemeName,
            fundHouse: f.fundHouse ?? null,
            category: f.category ?? null,
            tier: (f.tier === "deep" ? "deep" : "listed") as "deep" | "listed",
            nav: f.nav ?? null,
            navDate: f.navDate ?? null,
            return1yPct: f.return1yPct ?? null,
            return3yCagrPct: f.return3yCagrPct ?? null,
            return5yCagrPct: f.return5yCagrPct ?? null,
            aumCr: f.aumCr ?? null,
            fundScore: f.fundScore ?? null,
            note: note?.note ?? null,
            addedAt: i.addedAt.toISOString(),
          } satisfies WatchFundRow;
        })
        .filter((r): r is WatchFundRow => r != null);
    }
    return NextResponse.json({ rows, fundRows });
  } catch (error) {
    console.error("watchlist error", error);
    return NextResponse.json({ ok: false, error: "Watchlist load failed" }, { status: 500 });
  }
}

export async function POST(request: Request) {
  try {
    const parsed = await readJsonBody<{
      ticker?: string;
      name?: string;
      note?: string;
      kind?: "STOCK" | "FUND";
      id?: string;
    }>(request, { fallback: {} });
    if (!parsed.ok) return jsonBodyErrorResponse(parsed);
    const body = parsed.body;

    if (body.kind === "FUND") {
      const fundId = (body.id ?? "").trim();
      if (!fundId) return NextResponse.json({ ok: false, error: "fund id required" }, { status: 400 });

      if (body.name != null && typeof body.name !== "string") {
        return NextResponse.json({ ok: false, error: "name must be a string" }, { status: 400 });
      }
      if (body.note != null && typeof body.note !== "string") {
        return NextResponse.json({ ok: false, error: "note must be a string" }, { status: 400 });
      }
      const fund = await db.mutualFund.findUnique({ where: { id: fundId } });
      if (!fund) {
        return NextResponse.json({ ok: false, error: "fund not in the fund universe" }, { status: 404 });
      }
      const name = (body.name?.trim() || fund.schemeName).slice(0, 200);
      const note = body.note?.trim().slice(0, 2000);
      const item = await db.watchlistItem.upsert({
        where: { ticker: fund.id },
        create: { ticker: fund.id, name, note: note || null, kind: "FUND" },
        update: { name, note: note === undefined ? undefined : note || null, kind: "FUND" },
      });
      return NextResponse.json({ ok: true, item });
    }

    const ticker = (body.ticker ?? "").trim().toUpperCase().slice(0, 32);
    if (!ticker) return NextResponse.json({ ok: false, error: "ticker required" }, { status: 400 });
    if (!/^[A-Z0-9][A-Z0-9&\-. ]{0,31}$/.test(ticker)) {
      return NextResponse.json({ ok: false, error: "ticker format not recognized (letters, digits, &, -, . only)" }, { status: 400 });
    }

    if (body.name != null && typeof body.name !== "string") {
      return NextResponse.json({ ok: false, error: "name must be a string" }, { status: 400 });
    }
    if (body.note != null && typeof body.note !== "string") {
      return NextResponse.json({ ok: false, error: "note must be a string" }, { status: 400 });
    }

    const research = await db.researchResult.findUnique({ where: { ticker } });
    const name = (body.name?.trim() || research?.name || ticker).slice(0, 200);

    if (!research && !body.name) {
      return NextResponse.json({ ok: false, error: "ticker not in the research universe" }, { status: 404 });
    }

    const item = await db.watchlistItem.upsert({
      where: { ticker },
      create: { ticker, name, note: body.note?.trim().slice(0, 2000) || null, kind: "STOCK" },
      update: { name, note: body.note != null ? (body.note.trim().slice(0, 2000) || null) : undefined, kind: "STOCK" },
    });
    return NextResponse.json({ ok: true, item });
  } catch (error) {
    console.error("watchlist add error", error);
    return NextResponse.json({ ok: false, error: "Watchlist add failed" }, { status: 500 });
  }
}

export async function DELETE(request: Request) {
  try {
    const url = new URL(request.url);
    const ticker = (url.searchParams.get("ticker") ?? "").trim();
    if (!ticker) return NextResponse.json({ ok: false, error: "ticker required" }, { status: 400 });

    await db.watchlistItem.deleteMany({ where: { OR: [{ ticker }, { ticker: ticker.toUpperCase() }] } });
    return NextResponse.json({ ok: true });
  } catch (error) {
    console.error("watchlist remove error", error);
    return NextResponse.json({ ok: false, error: "Watchlist remove failed" }, { status: 500 });
  }
}
