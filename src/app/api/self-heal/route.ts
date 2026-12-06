import { NextResponse } from "next/server";
import { getSelfHealStatus, runHealPass, isHealPassRunning, SELF_HEAL_DESCRIPTION } from "@/lib/market-data/self-heal-service";
import { adminGateOk } from "@/lib/admin-gate";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

export async function GET() {
  try {
    const status = await getSelfHealStatus();
    return NextResponse.json({ ok: true, description: SELF_HEAL_DESCRIPTION, ...status });
  } catch (e) {
    return NextResponse.json({ ok: false, error: (e as Error).message.slice(0, 200) }, { status: 500 });
  }
}

export async function POST(req: Request) {
  if (!adminGateOk(req.headers)) {
    return NextResponse.json({ ok: false, error: "admin token required (x-admin-token) — CP_INVEST_ADMIN_TOKEN is set" }, { status: 403 });
  }
  try {
    const result = await runHealPass("manual");

    return NextResponse.json({ ok: true, busy: isHealPassRunning(), result });
  } catch (e) {
    return NextResponse.json({ ok: false, error: (e as Error).message.slice(0, 200) }, { status: 500 });
  }
}
