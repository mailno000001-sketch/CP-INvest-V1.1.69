import { NextResponse } from "next/server";
import { fundSwitchMath, type FundSwitchInput } from "@/lib/engine/fund-switch";
import { readJsonBody, jsonBodyErrorResponse } from "@/lib/api-helpers";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  try {

    const parsed = await readJsonBody<Partial<FundSwitchInput>>(request, { fallback: {} });
    if (!parsed.ok) return jsonBodyErrorResponse(parsed);
    const body = parsed.body;
    const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
    const input: FundSwitchInput = {
      currentValueRupees: num(body.currentValueRupees) ?? 0,
      costRupees: num(body.costRupees) ?? 0,
      holdingMonths: num(body.holdingMonths) ?? 0,
      currentExpensePct: num(body.currentExpensePct) ?? 0,
      targetExpensePct: num(body.targetExpensePct) ?? 0,
      expectedReturnDeltaPct: num(body.expectedReturnDeltaPct) ?? 0,
      exitLoadPct: num(body.exitLoadPct) ?? 0,
      todayKey: typeof body.todayKey === "string" ? body.todayKey : undefined,
      ltcgHeadroomRupees: num(body.ltcgHeadroomRupees) ?? undefined,
    };
    if (input.currentValueRupees <= 0 || input.costRupees < 0) {
      return NextResponse.json({ ok: false, error: "currentValueRupees must be positive and costRupees non-negative" }, { status: 400 });
    }
    return NextResponse.json(fundSwitchMath(input));
  } catch (error) {
    console.error("fund-switch error", error);
    return NextResponse.json({ ok: false, error: "Failed to run the switch arithmetic" }, { status: 500 });
  }
}
