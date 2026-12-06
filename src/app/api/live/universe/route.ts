import { NextResponse } from "next/server";
import { getLiveUniverse, getUniverseSectors, mcapBucket } from "@/lib/market-data/universe";
import { cacheStats } from "@/lib/market-data/cache";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET(req: Request) {
  const url = new URL(req.url);
  const q = (url.searchParams.get("q") ?? "").trim().toUpperCase();
  const sector = url.searchParams.get("sector") ?? "";
  const cap = url.searchParams.get("cap") ?? "";
  const type = url.searchParams.get("type") ?? "";
  const sort = url.searchParams.get("sort") ?? "mcap";
  const dir = url.searchParams.get("dir") === "asc" ? 1 : -1;
  const limit = Math.max(1, Math.min(Number(url.searchParams.get("limit")) || 100, 500));
  const offset = Math.max(Number(url.searchParams.get("offset")) || 0, 0);
  const movers = url.searchParams.get("movers") ?? "";

  const withQuotesParam = url.searchParams.get("withQuotes");
  const withQuotes = withQuotesParam === null ? false : withQuotesParam !== "false";
  const refresh = url.searchParams.get("refresh") === "1";

  try {
    const data = await getLiveUniverse({ force: refresh });
    let rows = data.rows;

    if (q) rows = rows.filter((r) => r.ticker.includes(q) || r.name.toUpperCase().includes(q));
    if (sector) rows = rows.filter((r) => r.sector === sector);
    if (type === "stock" || type === "etf") rows = rows.filter((r) => r.type === type);
    if (cap) rows = rows.filter((r) => mcapBucket(r.marketCapCr) === cap);
    if (movers === "gainers") rows = rows.filter((r) => (r.changePct ?? 0) > 0);
    if (movers === "losers") rows = rows.filter((r) => (r.changePct ?? 0) < 0);
    if (movers === "active") rows = rows.filter((r) => (r.volume ?? 0) > 0);
    if (withQuotes) rows = rows.filter((r) => r.price != null);

    const isNullish = (v: number | string | null | undefined): boolean =>
      v == null || (typeof v === "string" && !v.trim());
    const numVal = (r: (typeof rows)[number]): number | null => {
      switch (sort) {
        case "pe":
          return r.pe ?? null;
        case "change":
          return r.changePct ?? null;
        case "price":
          return r.price ?? null;
        case "volume":
          return r.volume ?? null;
        case "w52pos": {
          if (r.price == null || r.week52High == null || r.week52Low == null || r.week52High <= r.week52Low) return null;
          return ((r.price - r.week52Low) / (r.week52High - r.week52Low)) * 100;
        }
        default:
          return r.marketCapCr ?? null;
      }
    };
    const strVal = (r: (typeof rows)[number]): string | null => {
      switch (sort) {
        case "name":
          return r.name;
        case "sector":
          return r.sector ?? null;
        case "exchange":
          return r.exchange ?? null;
        case "type":
          return r.type ?? null;
        default:
          return null;
      }
    };
    const useStr = sort === "name" || sort === "sector" || sort === "exchange" || sort === "type";
    const tie = (a: (typeof rows)[number], b: (typeof rows)[number]): number =>
      a.ticker.localeCompare(b.ticker, "en");
    rows = [...rows].sort((a, b) => {

      const na = isNullish(useStr ? strVal(a) : numVal(a));
      const nb = isNullish(useStr ? strVal(b) : numVal(b));
      if (na && !nb) return 1;
      if (!na && nb) return -1;
      if (na && nb) return tie(a, b);

      let c: number;
      if (useStr) {
        c = (strVal(a) as string).trim().localeCompare((strVal(b) as string).trim(), "en");
      } else {
        const va = numVal(a) as number;
        const vb = numVal(b) as number;
        c = va < vb ? -1 : va > vb ? 1 : 0;
      }
      if (c === 0) return tie(a, b);
      return dir === 1 ? c : -c;
    });

    const total = rows.length;
    const page = rows.slice(offset, offset + limit);

    return NextResponse.json({
      ok: true,
      rows: page,
      total,
      offset,
      limit,
      sectors: getUniverseSectors(),
      fetchedAt: data.fetchedAt,
      withQuotes: data.withQuotes,
      universeTotal: data.total,
      sync: data.sync,
      cache: cacheStats(),
    });
  } catch (err) {
    console.error("[api/live/universe]", (err as Error).message);
    return NextResponse.json({ ok: false, error: "Live universe fetch failed. Try again." }, { status: 502 });
  }
}
