import { NextResponse } from "next/server";
import { buildTruthArchiveRead } from "@/lib/market-data/truth-archive-service";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const read = await buildTruthArchiveRead();
    return NextResponse.json(read);
  } catch (e) {
    return NextResponse.json(
      { ok: false, error: `the truth-archive read failed: ${(e as Error)?.message ?? "unknown error"}` },
      { status: 500 },
    );
  }
}
