import { NextResponse } from "next/server";
import { readJsonBody, jsonBodyErrorResponse } from "@/lib/api-helpers";
import { db } from "@/lib/db";
import { matchFifoFragments, realizedThisFY } from "@/lib/trade-ledger-service";
import { sellHolding } from "@/lib/trade-ledger-service";
import { istDateKey } from "@/lib/market-data/market-indicators";

export const dynamic = "force-dynamic";

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const holding = await db.holding.findUnique({
      where: { id },
      include: { company: { select: { ticker: true, name: true, price: true } }, lots: true },
    });
    if (!holding) return NextResponse.json({ ok: false, error: "Holding not found" }, { status: 404 });
    if (holding.archivedAt != null) {
      return NextResponse.json({ ok: false, error: "This holding is archived (fully sold) — its ledger stays readable but accepts no new sales." }, { status: 400 });
    }

    const lots = holding.lots.filter((l) => l.qty > 1e-9).sort((a, b) => (a.dateKey < b.dateKey ? -1 : a.dateKey > b.dateKey ? 1 : 0));
    const openQty = lots.reduce((s, l) => s + l.qty, 0);

    let backfillPlan: { qty: number; price: number; dateKey: string } | null = null;
    if (lots.length === 0 && holding.quantity != null && holding.quantity > 0) {
      backfillPlan = {
        qty: holding.quantity,
        price: holding.purchasePrice,
        dateKey: holding.purchaseDate ?? holding.createdAt.toISOString().slice(0, 10),
      };
    }

    let realizedFY: Awaited<ReturnType<typeof realizedThisFY>> | null = null;
    try {
      realizedFY = await realizedThisFY();
    } catch {
      realizedFY = null;
    }

    const url = new URL(request.url);
    const qty = Number(url.searchParams.get("qty"));
    const price = Number(url.searchParams.get("price"));
    const feesInr = Number(url.searchParams.get("feesInr"));
    let preview: ReturnType<typeof matchFifoFragments> | null = null;
    if (Number.isFinite(qty) && qty > 0 && Number.isFinite(price) && price > 0) {
      const previewLots =
        lots.length > 0
          ? lots
          : backfillPlan
            ? [{ id: "backfill", qty: backfillPlan.qty, price: backfillPlan.price, dateKey: backfillPlan.dateKey }]
            : [];
      if (previewLots.length > 0) {
        preview = matchFifoFragments(
          previewLots.map((l) => ({ id: l.id, qty: l.qty, price: l.price, dateKey: l.dateKey })),
          {
            qty,
            price,
            feeRupees: Number.isFinite(feesInr) && feesInr > 0 ? feesInr : 0,
            saleDateKey: url.searchParams.get("dateKey") ?? istDateKey(new Date()),
          },
        );
      }
    }

    return NextResponse.json({
      holdingId: holding.id,
      ticker: holding.company?.ticker ?? "?",
      name: holding.company?.name ?? "?",
      currentPrice: holding.company?.price ?? null,
      openQty: Math.round(openQty * 1e6) / 1e6,
      lots: lots.map((l) => ({ id: l.id, qty: l.qty, price: l.price, feesInr: l.feesInr, dateKey: l.dateKey })),
      backfillPlan,
      realizedFY,
      preview,
      note: "PREVIEW ONLY — nothing is written until you record the sale. FIFO is the stated method; fees are your actual paid figure; STCG/LTCG by the ONE tax table.",
    });
  } catch (error) {
    console.error("holding sell preview error", error);
    return NextResponse.json({ ok: false, error: "Could not build the sale preview" }, { status: 500 });
  }
}

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const parsed = await readJsonBody<Record<string, unknown>>(request, { fallback: {} });
    if (!parsed.ok) return jsonBodyErrorResponse(parsed);
    const body = parsed.body;
    const qty = Number(body?.qty);
    const price = Number(body?.price);
    if (!Number.isFinite(qty) || qty <= 0) return NextResponse.json({ ok: false, error: "qty must be a positive number of shares" }, { status: 400 });
    if (!Number.isFinite(price) || price <= 0) return NextResponse.json({ ok: false, error: "price must be a positive ₹ per share" }, { status: 400 });
    const feesInr = Number.isFinite(Number(body?.feesInr)) ? Number(body.feesInr) : 0;
    const dateKey = typeof body?.dateKey === "string" ? body.dateKey : undefined;
    const result = await sellHolding(id, { qty, price, dateKey, feesInr });
    return NextResponse.json({
      ...result,
      note: "Recorded in the trade ledger: FIFO across lots, realized P&L net of fees, STCG/LTCG by the ONE tax table. A fully-sold holding is archived (never erased) — its lots and sale records stay forever.",
    });
  } catch (error) {
    const msg = error instanceof Error ? error.message : "Failed to record the sale";
    console.error("holding sell error", error);
    if (msg === "Holding not found") return NextResponse.json({ ok: false, error: msg }, { status: 404 });
    const code = (error as { code?: string })?.code;
    const isValidation = error instanceof Error && (code == null || !code.startsWith("P")) &&
      (/must be positive/i.test(msg) || /^Cannot sell /.test(msg) || /^FIFO could not cover/.test(msg) ||
        /^This holding has no quantity/.test(msg) || /^Lot ledger and holding quantity disagree/.test(msg));
    if (isValidation) return NextResponse.json({ ok: false, error: msg }, { status: 400 });
    return NextResponse.json({ ok: false, error: "Failed to record the sale" }, { status: 500 });
  }
}
