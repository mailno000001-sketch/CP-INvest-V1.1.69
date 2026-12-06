import { NextResponse } from "next/server";
import { buildBrainCard, getBrainTrailSummary } from "@/lib/brain-service";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const [card, trail] = await Promise.all([buildBrainCard(), getBrainTrailSummary()]);
    return NextResponse.json({ ...card, trail });
  } catch (error) {
    console.error("brain error", error);
    return NextResponse.json({ ok: false, error: "Failed to build the Brain card" }, { status: 500 });
  }
}
