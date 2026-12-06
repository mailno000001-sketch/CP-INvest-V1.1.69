import { NextResponse } from "next/server";
import { readJsonBody, jsonBodyErrorResponse } from "@/lib/api-helpers";
import { db } from "@/lib/db";
import { listPortfolios, createPortfolio, PORTFOLIO_TYPES } from "@/lib/portfolio-service";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const [portfolios, sales] = await Promise.all([
      listPortfolios(),
      db.saleRecord
        .findMany({
          orderBy: [{ dateKey: "desc" }, { createdAt: "desc" }],
          take: 60,
          include: {
            holding: {
              select: {
                company: { select: { ticker: true, name: true } },
                portfolio: { select: { name: true } },
              },
            },
          },
        })
        .catch(() => []),
    ]);
    const salesLedger = sales.map((s) => ({
      id: s.id,
      ticker: s.holding?.company?.ticker ?? "?",
      name: s.holding?.company?.name ?? "?",
      portfolioName: s.holding?.portfolio?.name ?? "—",
      qty: s.qty,
      price: s.price,
      feesInr: s.feesInr,
      realizedPnlInr: s.realizedPnlInr,
      taxLabel: s.taxLabel,
      dateKey: s.dateKey,
    }));
    return NextResponse.json({ portfolios, salesLedger, types: PORTFOLIO_TYPES });
  } catch (error) {
    console.error("portfolios list error", error);
    return NextResponse.json({ ok: false, error: "Failed to load portfolios" }, { status: 500 });
  }
}

export async function POST(request: Request) {
  try {
    const parsed = await readJsonBody<Record<string, unknown>>(request, { fallback: {} });
    if (!parsed.ok) return jsonBodyErrorResponse(parsed);
    const body = parsed.body;
    const name = typeof body?.name === "string" ? body.name.trim() : "";
    const type = typeof body?.type === "string" ? body.type : "custom";
    if (!name) return NextResponse.json({ ok: false, error: "Portfolio name required" }, { status: 400 });
    if (name.length > 80) return NextResponse.json({ ok: false, error: "Name too long" }, { status: 400 });
    if (!(PORTFOLIO_TYPES as readonly string[]).includes(type)) {
      return NextResponse.json({ ok: false, error: `type must be one of ${PORTFOLIO_TYPES.join(", ")}` }, { status: 400 });
    }
    try {
      const created = await createPortfolio({ name, type, note: typeof body?.note === "string" ? body.note : undefined });
      return NextResponse.json({ id: created.id }, { status: 201 });
    } catch (e) {
      const msg = e instanceof Error ? e.message : "create failed";
      if (msg.includes("Unique")) return NextResponse.json({ ok: false, error: "A portfolio with this name already exists." }, { status: 409 });
      throw e;
    }
  } catch (error) {
    console.error("portfolio create error", error);
    return NextResponse.json({ ok: false, error: "Failed to create portfolio" }, { status: 500 });
  }
}
