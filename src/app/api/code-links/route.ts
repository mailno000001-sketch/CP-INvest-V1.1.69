import { NextResponse } from "next/server";
import { getCodeLinks, searchLinks, fileDetail, symbolDetail } from "@/lib/code-links";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(req: Request) {
  try {

    const url = new URL(req.url);
    const refresh = url.searchParams.get("refresh") === "1";
    const q = url.searchParams.get("q");
    const file = url.searchParams.get("file");
    const symbol = url.searchParams.get("symbol");

    if (q != null && q.trim() !== "") {
      const g = await getCodeLinks({ refresh });
      return NextResponse.json(searchLinks(g, q));
    }
    if (file != null && file.trim() !== "") {
      const g = await getCodeLinks({ refresh });
      const detail = fileDetail(g, file.trim());
      if (!detail) {
        return NextResponse.json({ ok: false, error: `no scanned file at "${file}"` }, { status: 404 });
      }
      return NextResponse.json(detail);
    }
    if (symbol != null && symbol.trim() !== "") {
      const g = await getCodeLinks({ refresh });
      const detail = symbolDetail(g, symbol.trim());
      if (!detail) {
        return NextResponse.json({ ok: false, error: `no exported symbol named "${symbol}"` }, { status: 404 });
      }
      return NextResponse.json(detail);
    }

    const g = await getCodeLinks({ refresh });
    return NextResponse.json(g.db);
  } catch (e) {
    return NextResponse.json(
      { ok: false, error: (e as Error).message?.slice(0, 200) ?? "code-links scan failed" },
      { status: 500 },
    );
  }
}
