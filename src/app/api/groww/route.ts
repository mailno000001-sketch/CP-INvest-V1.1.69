import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { getGrowwProfile } from "@/lib/market-data/groww";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    const url = new URL(request.url);
    const ticker = (url.searchParams.get("ticker") ?? "").trim().toUpperCase();
    if (!ticker) return NextResponse.json({ ok: false, error: "Missing ?ticker" }, { status: 400 });

    let name = url.searchParams.get("name")?.trim() || null;
    if (!name) {
      try {
        const company = await db.company.findUnique({ where: { ticker }, select: { name: true } });
        name = company?.name ?? null;
      } catch {
        name = null;
      }
    }

    const profile = await getGrowwProfile(ticker, name);
    return NextResponse.json(profile);
  } catch (error) {
    console.error("groww error", error);
    return NextResponse.json({ ok: false, error: "Groww source failed" }, { status: 500 });
  }
}
