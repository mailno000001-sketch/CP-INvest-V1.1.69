import { NextResponse } from "next/server";
import { db } from "@/lib/db";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    const url = new URL(request.url);
    const ticker = (url.searchParams.get("ticker") ?? "").trim().toUpperCase();
    if (!ticker) return NextResponse.json({ ok: false, error: "Missing ?ticker" }, { status: 400 });
    const company = await db.company.findUnique({ where: { ticker }, select: { name: true } });
    if (!company) {
      return NextResponse.json({ ok: false, error: `Unknown ticker: ${ticker} — no company stored locally.` }, { status: 404 });
    }
    const rows = await db.legalProceedingRow.findMany({
      where: { ticker },
      orderBy: [{ dateKey: "desc" }, { createdAt: "desc" }],
      take: 40,
    });
    return NextResponse.json({
      ticker,
      count: rows.length,
      rows: rows.map((r) => ({
        body: r.body,
        stage: r.stage,
        caseNumber: r.caseNumber,
        dateKey: r.dateKey,
        summary: r.summary,
        partyName: r.partyName,
        sourceUrl: r.sourceUrl,
        sourceName: r.sourceName,
      })),
      note: "Reads the terminal's own LegalProceedingRow table (the weekly Monday 21:50 ibbi.gov.in + sat.gov.in sweep). Zero rows = no stored order names this company among the parties — for a leveraged name that is the good news.",
    });
  } catch (error) {
    console.error("legal-proceedings read failed", error);
    return NextResponse.json({ ok: false, error: "Legal proceedings read failed" }, { status: 500 });
  }
}
