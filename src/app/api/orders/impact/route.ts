import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { buildOrderImpact, buildClientConcentration, type ImpactFinancialYear, type ClientConcentration } from "@/lib/engine/order-impact";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    const url = new URL(request.url);
    const id = (url.searchParams.get("id") ?? "").trim();
    if (!id) {
      return NextResponse.json({ ok: false, error: "Missing ?id (order win id)" }, { status: 400 });
    }

    const win = await db.orderWin.findUnique({ where: { id } });
    if (!win) {
      return NextResponse.json({ ok: false, error: "Order win not found" }, { status: 404 });
    }

    let financials: ImpactFinancialYear[] = [];
    let liveMcapCr: number | null = null;
    let livePrice: number | null = null;
    let companyMeta: {
      name: string;
      sector: string | null;
      industry: string | null;
      exchanges: string | null;
      description: string | null;
      hasFundamentals: boolean;
    } | null = null;
    if (win.ticker) {
      const [company, live] = await Promise.all([
        db.company.findUnique({
          where: { ticker: win.ticker },
          include: { financials: { orderBy: { year: "asc" } } },
        }),
        db.liveStock.findUnique({ where: { ticker: win.ticker } }),
      ]);
      liveMcapCr = live?.marketCapCr ?? null;
      livePrice = live?.price ?? null;
      if (company) {
        companyMeta = {
          name: company.name,
          sector: company.sector,
          industry: company.industry,
          exchanges: company.exchanges,
          description: company.description,
          hasFundamentals: company.financials.length > 0,
        };
        financials = company.financials.map((f) => ({
          fiscalYear: f.fiscalYear,
          year: f.year,
          revenue: f.revenue,
          pat: f.pat,
          ebitda: f.ebitda,
          ebit: f.ebit,
          interestExpense: f.interestExpense,
          equity: f.equity,
          totalDebt: f.totalDebt,
          receivables: f.receivables,
          shares: f.shares,
        }));
      } else {

        companyMeta = live
          ? {
              name: live.name,
              sector: live.sector,
              industry: null,
              exchanges: live.exchange,
              description: null,
              hasFundamentals: false,
            }
          : null;
      }
    }

    const marketCapCr = liveMcapCr ?? win.marketCapCr ?? null;

    const impact = buildOrderImpact({
      companyName: win.companyName,
      ticker: win.ticker,
      orderValueCr: win.valueCr,
      receivedMs: win.occurredAt.getTime(),
      executionMonths: win.executionMonths,
      marketCapCr,
      financials,
      clientName: win.clientName,
    });

    let concentration: ClientConcentration | null = null;
    if (win.ticker) {
      const companyWins = await db.orderWin.findMany({
        where: { ticker: win.ticker },
        select: { clientName: true, valueCr: true },
      });
      concentration = buildClientConcentration(companyWins);
    }

    return NextResponse.json({
      impact,
      order: {
        id: win.id,
        title: win.title,
        snippet: win.snippet,
        url: win.url,
        source: win.source,
        dateKey: win.dateKey,
        occurredAt: win.occurredAt.toISOString(),
        valueCr: win.valueCr,
        clientName: win.clientName,
        dueDateKey: win.dueDateKey,
        completedAt: win.completedAt?.toISOString() ?? null,
        completionNote: win.completionNote ?? null,
        completionSourceUrl: win.completionSourceUrl ?? null,
      },
      company: companyMeta,
      live: { price: livePrice, marketCapCr: liveMcapCr },
      ...(concentration ? { concentration } : {}),
    });
  } catch (error) {
    console.error("order impact error", error);
    return NextResponse.json({ ok: false, error: "Order impact analysis failed" }, { status: 500 });
  }
}
