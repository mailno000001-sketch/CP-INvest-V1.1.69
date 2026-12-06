import { NextResponse } from "next/server";
import { getVerificationStats } from "@/lib/market-data/verification-service";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const stats = await getVerificationStats();
    return NextResponse.json(stats);
  } catch (err) {
    return NextResponse.json({ ok: false, error: (err as Error).message.slice(0, 200) }, { status: 500 });
  }
}
