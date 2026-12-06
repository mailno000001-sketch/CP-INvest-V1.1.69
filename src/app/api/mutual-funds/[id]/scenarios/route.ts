import { NextResponse } from "next/server";
import { resolveFundId } from "@/lib/api-helpers";
import { getFundScenarioOutcomes } from "@/lib/market-data/fund-scenario-service";

export const dynamic = "force-dynamic";

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const fund = await resolveFundId(id);
    if (!fund) {
      return NextResponse.json({ ok: false, error: "Fund not found" }, { status: 404 });
    }
    const outcomes = await getFundScenarioOutcomes(fund);
    return NextResponse.json(outcomes);
  } catch (error) {
    console.error("fund scenario outcomes error", error);
    return NextResponse.json({ ok: false, error: "Scenario outcomes read failed" }, { status: 500 });
  }
}
