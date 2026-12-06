import { NextResponse } from "next/server";
import { archiveFundPosition } from "@/lib/fund-position-service";

export const dynamic = "force-dynamic";

export async function DELETE(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const result = await archiveFundPosition(id);
    return NextResponse.json({
      ...result,
      note:
        result.openUnits > 0
          ? `Archived with ${result.openUnits} units still open — the lots and redemption records stay in the ledger (history is never erased). Record the redemption instead to keep the P&L truthful.`
          : "Archived — the position, its lots and its redemption records stay in the ledger forever (history is never erased).",
    });
  } catch (error) {
    const msg = error instanceof Error ? error.message : "Failed to archive the position";
    console.error("[api/fund-positions/[id]] DELETE failed:", error);
    if (msg === "Fund position not found") return NextResponse.json({ ok: false, error: msg }, { status: 404 });
    return NextResponse.json({ ok: false, error: msg }, { status: 400 });
  }
}
