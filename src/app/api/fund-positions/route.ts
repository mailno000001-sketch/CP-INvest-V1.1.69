import { NextResponse } from "next/server";
import { buyFundUnits, getFundPositions, recentFundSales, type BuyFundInput } from "@/lib/fund-position-service";
import { readJsonBody, jsonBodyErrorResponse } from "@/lib/api-helpers";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const [summary, sales] = await Promise.all([getFundPositions(), recentFundSales(50)]);
    return NextResponse.json({ ...summary, recentSales: sales });
  } catch (error) {
    console.error("[api/fund-positions] GET failed:", error);
    return NextResponse.json({ ok: false, error: "Could not read the fund positions ledger — nothing is fabricated." }, { status: 500 });
  }
}

export async function POST(request: Request) {
  try {

    const parsed = await readJsonBody<BuyFundInput & { action?: string }>(request, { fallback: {} as BuyFundInput & { action?: string } });
    if (!parsed.ok) return jsonBodyErrorResponse(parsed);
    const body = parsed.body;
    if (body?.action !== "buy") {
      return NextResponse.json({ ok: false, error: 'Missing or unknown action — expected { action: "buy", amfiCode, units, navRs, … }' }, { status: 400 });
    }
    const result = await buyFundUnits({
      amfiCode: body.amfiCode,
      units: body.units,
      navRs: body.navRs,
      feesInr: body.feesInr,
      dateKey: body.dateKey,
      note: typeof body.note === "string" && body.note.trim() ? body.note.trim() : undefined,
    });
    return NextResponse.json({
      ...result,
      note: "Recorded in the fund ledger: one lot per purchase (FIFO on redemption, realized P&L net of fees, STCG/LTCG by the ONE tax table's equity holding-period rule — debt-fund slab taxation is not modeled, stated never guessed).",
    });
  } catch (error) {
    const msg = error instanceof Error ? error.message : "Failed to record the purchase";
    console.error("[api/fund-positions] POST failed:", error);
    const code = (error as { code?: string })?.code;
    const isValidation = error instanceof Error && (code == null || !code.startsWith("P")) &&
      (/must be (a )?positive/i.test(msg) || /^No scheme with that AMFI code/.test(msg));
    if (isValidation) return NextResponse.json({ ok: false, error: msg }, { status: 400 });
    return NextResponse.json({ ok: false, error: "Failed to record the purchase" }, { status: 500 });
  }
}
