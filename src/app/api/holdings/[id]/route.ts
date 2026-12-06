import { NextResponse } from "next/server";
import { readJsonBody, jsonBodyErrorResponse } from "@/lib/api-helpers";
import { updateHolding, type HoldingInput } from "@/lib/portfolio-service";
import { db } from "@/lib/db";

export const dynamic = "force-dynamic";

export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const parsed = await readJsonBody<Record<string, unknown>>(request, { fallback: {} });
    if (!parsed.ok) return jsonBodyErrorResponse(parsed);
    const body = parsed.body;
    const patch: Partial<HoldingInput> = {};
    if (typeof body?.allocationPct === "number") patch.allocationPct = body.allocationPct;
    if (typeof body?.purchasePrice === "number") patch.purchasePrice = body.purchasePrice;
    if (typeof body?.purchaseDate === "string" || body?.purchaseDate === null) patch.purchaseDate = body.purchaseDate;
    if (typeof body?.quantity === "number" || body?.quantity === null) patch.quantity = body.quantity;
    if (typeof body?.thesis === "string") patch.thesis = body.thesis;
    if (Object.keys(patch).length === 0) return NextResponse.json({ ok: false, error: "Nothing to update" }, { status: 400 });
    const updated = await updateHolding(id, patch);
    return NextResponse.json({ id: updated.id });
  } catch (error) {
    const msg = error instanceof Error ? error.message : "Failed to update holding";
    console.error("holding patch error", error);

    const code = (error as { code?: string })?.code;
    if (code === "P2025") return NextResponse.json({ ok: false, error: "Holding not found" }, { status: 404 });

    if (msg.includes("Thesis") || msg.includes("Quantity") || msg.includes("Allocation") || msg.includes("Purchase date"))
      return NextResponse.json({ ok: false, error: msg }, { status: 400 });
    return NextResponse.json({ ok: false, error: "Failed to update holding" }, { status: 500 });
  }
}

export async function DELETE(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const existing = await db.holding.findUnique({ where: { id }, select: { id: true, archivedAt: true } });
    if (!existing) return NextResponse.json({ ok: false, error: "Holding not found" }, { status: 404 });
    if (existing.archivedAt) return NextResponse.json({ ok: true, alreadyArchived: true });
    await db.holding.update({ where: { id }, data: { archivedAt: new Date() } });
    return NextResponse.json({
      ok: true,
      archived: true,
      note: "Archived, never erased — the holding, its lots, sale records and thesis stay in the ledger (history is never silently destroyed). Use POST /api/holdings/[id]/sell to record an actual sale with realized P&L.",
    });
  } catch (error) {
    console.error("holding archive error", error);
    return NextResponse.json({ ok: false, error: "Failed to archive holding" }, { status: 500 });
  }
}
