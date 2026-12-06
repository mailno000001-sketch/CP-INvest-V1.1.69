import { NextResponse } from "next/server";
import { sellFundUnits } from "@/lib/fund-position-service";
import { readJsonBody, jsonBodyErrorResponse } from "@/lib/api-helpers";

export const dynamic = "force-dynamic";

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const parsed = await readJsonBody<Record<string, unknown>>(request, { fallback: {} });
    if (!parsed.ok) return jsonBodyErrorResponse(parsed);
    const body = parsed.body;
    const units = Number(body?.units);
    const navRs = Number(body?.navRs);
    if (!Number.isFinite(units) || units <= 0) {
      return NextResponse.json({ ok: false, error: "units must be a positive number of fund units" }, { status: 400 });
    }
    if (!Number.isFinite(navRs) || navRs <= 0) {
      return NextResponse.json({ ok: false, error: "navRs must be a positive ₹ NAV per unit" }, { status: 400 });
    }
    const feesInr = Number.isFinite(Number(body?.feesInr)) ? Number(body.feesInr) : 0;
    const result = await sellFundUnits(id, {
      units,
      navRs,
      feesInr,
      dateKey: typeof body?.dateKey === "string" ? body.dateKey : undefined,
    });
    return NextResponse.json({
      ...result,
      note: "Recorded in the fund ledger: FIFO across lots, realized P&L net of fees, STCG/LTCG by the ONE tax table's equity holding-period rule. A fully-redeemed position is archived (never erased) — its lots and redemption records stay forever.",
    });
  } catch (error) {
    const msg = error instanceof Error ? error.message : "Failed to record the redemption";
    console.error("[api/fund-positions/[id]/sell] POST failed:", error);
    if (msg === "Fund position not found") return NextResponse.json({ ok: false, error: msg }, { status: 404 });
    const code = (error as { code?: string })?.code;
    const isValidation = error instanceof Error && (code == null || !code.startsWith("P")) &&
      (/must be (a )?positive/i.test(msg) || /^Cannot redeem /.test(msg) || /^FIFO could not cover/.test(msg));
    if (isValidation) return NextResponse.json({ ok: false, error: msg }, { status: 400 });
    return NextResponse.json({ ok: false, error: "Failed to record the redemption" }, { status: 500 });
  }
}
