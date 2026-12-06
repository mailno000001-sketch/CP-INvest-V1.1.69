import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { computeShareholderYield } from "@/lib/engine/shareholder-yield";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    const url = new URL(request.url);
    const ticker = (url.searchParams.get("ticker") ?? "").trim().toUpperCase();
    if (!ticker) return NextResponse.json({ ok: false, error: "ticker required" }, { status: 400 });

    const company = await db.company.findUnique({
      where: { ticker },
      select: { price: true, marketCapCr: true },
    });

    const since12m = new Date(Date.now() - 365 * 86_400_000);

    const [dividends, buybacks, shareRows] = await Promise.all([
      db.dividendEvent.findMany({
        where: { ticker, exDateKey: { gte: since12m.toISOString().slice(0, 10) } },
        select: { amount: true },
      }),
      db.corporateActionRow.findMany({
        where: { ticker, kind: "BUYBACK", occurredAt: { gte: since12m } },
        select: { valueCr: true },
      }),
      db.financialYear.findMany({
        where: { company: { ticker } },
        orderBy: { year: "asc" },
        select: { shares: true },
        take: 12,
      }),
    ]);

    const dpsSum12m = dividends.reduce((s, d) => s + d.amount, 0);
    const knownBuybackCr = buybacks
      .filter((b) => b.valueCr != null)
      .reduce((s, b) => s + (b.valueCr ?? 0), 0);
    const unknownBuybackCount = buybacks.filter((b) => b.valueCr == null).length;

    const sharesLatest = shareRows.length > 0 ? shareRows[shareRows.length - 1].shares : null;
    const sharesYearAgo = shareRows.length > 1 ? shareRows[Math.max(0, shareRows.length - 2)].shares : null;

    const result = computeShareholderYield({
      price: company?.price ?? null,
      mcapCr: company?.marketCapCr ?? null,
      dpsSum12m: dividends.length > 0 ? dpsSum12m : null,
      buybackCr12m: buybacks.length > 0 ? knownBuybackCr : null,
      unknownBuybackCount,
      sharesLatest,
      sharesYearAgo,
    });

    return NextResponse.json({ ticker, result });
  } catch (error) {
    console.error("shareholder-yield error", error);
    return NextResponse.json({ ok: false, error: "Shareholder-yield computation failed" }, { status: 500 });
  }
}
